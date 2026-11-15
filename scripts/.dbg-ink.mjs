import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_URL = 'http://localhost:4173';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const CDP_PORT = 9412;
const SOURCE_PDF = path.resolve(ROOT, 'test-files/test-20p.pdf');
const PAGE_SELECTOR = '.pdf__page[data-page="1"]';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Session {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.exceptions = [];
    socket.addEventListener('message', (e) => this.receive(JSON.parse(e.data)));
  }
  receive(m) {
    if (m.id && this.pending.has(m.id)) {
      const { resolve, reject } = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message));
      else resolve(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') this.exceptions.push(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text);
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
}

async function connect() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (r.ok) return r.json();
    } catch {}
    await sleep(250);
  }
  throw new Error('no devtools port');
}

async function pageSession() {
  const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  let target = list.find((e) => e.type === 'page');
  if (!target) {
    await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' });
    const again = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    target = again.find((e) => e.type === 'page');
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    socket.addEventListener('open', res, { once: true });
    socket.addEventListener('error', () => rej(new Error('ws failed')), { once: true });
  });
  return new Session(socket);
}

let session;
const sync = async (expr) => (await session.send('Runtime.evaluate', { expression: expr, awaitPromise: false, returnByValue: true })).result?.value;
const evaluate = async (expr) => {
  const r = await session.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
};
async function waitFor(expr, label, timeout = 20000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await sync(`(${expr}) ? true : false`).catch(() => false)) return;
    if (Date.now() > deadline) throw new Error('timeout: ' + label);
    await sleep(150);
  }
}
async function clickNode(selector, index = 0) {
  const done = await sync(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!el) return false; el.scrollIntoView({block:'center'}); el.click(); return true; })()`);
  if (!done) throw new Error('no element ' + selector);
}
const mouse = (type, x, y, extra = {}) => session.send('Input.dispatchMouseEvent', { type, x, y, clickCount: 1, ...extra });

async function main() {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-ink-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--hide-scrollbars', '--window-size=1440,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  try {
    await connect();
    session = await pageSession();
    await session.send('Page.enable');
    await session.send('DOM.enable');
    await session.send('Runtime.enable');
    await session.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    await session.send('Page.navigate', { url: `${BASE_URL}/open` });
    await waitFor(`document.querySelector('#pdf-file-input')`, 'picker');
    const doc = await session.send('DOM.getDocument', { depth: -1 });
    const node = await session.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#pdf-file-input' });
    await session.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [SOURCE_PDF] });
    await waitFor(`document.querySelector('.open__info')`, 'import');
    await clickNode('.screen__actions button', 0);
    await waitFor(`document.querySelector('.pdf__stage')`, 'workspace');
    await waitFor(`document.querySelector('${PAGE_SELECTOR} canvas.pdf__canvas')`, 'page 1 painted', 30000);
    await sleep(400);

    // ---- pick the pen, exactly as the sheets probe does ----------------------------------------------
    await clickNode('.ws__rail-group button', 1);
    const tool = await sync(`document.querySelector('.ink__layer')?.dataset.tool`);
    console.log('activeTool', tool);
    if (tool !== 'pen') throw new Error('the pen never became active (got ' + tool + ')');
    const zoom = await sync(`(() => { const el = [...document.querySelectorAll('.pdf__zoom button')].find((b) => /fit page|ملاءمة الصفحة/i.test(b.textContent || '')); if (!el) return null; el.click(); return el.textContent.trim(); })()`);
    console.log('fit', zoom);
    await sleep(800);

    const sheet = await sync(`(() => { const els = [...document.querySelectorAll('${PAGE_SELECTOR}')];
      return { matches: els.length, pagesInDom: document.querySelectorAll('.pdf__page').length,
        layer: (() => { const el = document.querySelector('${PAGE_SELECTOR} .ink__svg'); if (!el) return null; const r = el.getBoundingClientRect();
          return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), inView: r.top >= -1 && r.bottom <= window.innerHeight + 1 }; })(),
        vw: window.innerWidth, vh: window.innerHeight }; })()`);
    console.log('sheet', JSON.stringify(sheet));
    if (!sheet.layer) throw new Error('no ink svg');

    const at = (fx, fy) => ({ x: Math.round(sheet.layer.left + sheet.layer.width * fx), y: Math.round(sheet.layer.top + sheet.layer.height * fy) });
    const line = [at(0.18, 0.2), at(0.3, 0.22), at(0.42, 0.24), at(0.54, 0.26), at(0.66, 0.28), at(0.76, 0.3)];
    const hit = await sync(`(() => { const el = document.elementFromPoint(${line[0].x}, ${line[0].y}); return el ? el.tagName + '|' + (el.getAttribute('class') || '') : null; })()`);
    console.log('pressPoint', JSON.stringify(line[0]), 'elementFromPoint', hit);

    await sync(`(() => { window.__ink = []; window.__cap = []; window.__svgLive = []; window.__mut = [];
      const svg = document.querySelector('${PAGE_SELECTOR} .ink__svg');
      const label = (n) => (n.getAttribute && n.getAttribute('class')) || n.tagName;
      ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture','gotpointercapture'].forEach((t) => svg.addEventListener(t, (e) => window.__ink.push({ t: Math.round(performance.now()), id: e.pointerId, sameNode: e.currentTarget === document.querySelector('${PAGE_SELECTOR} .ink__svg'), connected: e.currentTarget.isConnected }), true));
      const proto = Element.prototype;
      const set = proto.setPointerCapture;
      const rel = proto.releasePointerCapture;
      proto.setPointerCapture = function (id) { window.__cap.push({ t: Math.round(performance.now()), call: 'set', id, live: this.isConnected, cls: label(this) }); try { return set.apply(this, arguments); } catch (err) { window.__cap.push({ call: 'set-threw', message: String(err && err.message) }); throw err; } };
      proto.releasePointerCapture = function (id) { window.__cap.push({ t: Math.round(performance.now()), call: 'release', id, live: this.isConnected, cls: label(this) }); return rel.apply(this, arguments); };
      const mo = new MutationObserver((records) => { for (const r of records) {
        if (r.target !== svg && !(r.target.closest && r.target.closest('.pdf__page'))) continue;
        window.__mut.push({ t: Math.round(performance.now()), target: label(r.target), attr: r.attributeName || null, from: r.oldValue === null ? null : String(r.oldValue).slice(0, 40), to: r.attributeName ? String(r.target.getAttribute(r.attributeName)).slice(0, 40) : 'childList' });
      } });
      mo.observe(document.querySelector('.pdf__stage'), { attributes: true, subtree: true, attributeOldValue: true, childList: true });

      // The one spec reason the browser lets go of a capture by itself is the captured element leaving the
      // document, so every DOM call that could move it is traced.
      window.__dom = [];
      const touchesSvg = (n) => n && (n === svg || (typeof n.contains === 'function' && n.contains(svg)));
      const methods = [['Node.prototype', Node.prototype, ['removeChild', 'appendChild', 'insertBefore', 'replaceChild']],
        ['Element.prototype', Element.prototype, ['remove', 'append', 'prepend', 'before', 'after', 'replaceWith', 'replaceChildren', 'insertAdjacentElement']]];
      for (const [owner, proto, names] of methods) for (const name of names) {
        const original = proto[name];
        if (typeof original !== 'function') continue;
        proto[name] = function (...args) {
          if (touchesSvg(this) || args.some(touchesSvg)) window.__dom.push({ t: Math.round(performance.now()), call: name, on: label(this), args: args.map((a) => label(a)) });
          return original.apply(this, args);
        };
      }
      return true; })()`);

    await mouse('mouseMoved', line[0].x, line[0].y, { button: 'none', buttons: 0, pointerType: 'mouse' });
    await sleep(40);
    await mouse('mousePressed', line[0].x, line[0].y, { button: 'left', buttons: 1, pointerType: 'mouse' });
    for (const p of line.slice(1)) { await mouse('mouseMoved', p.x, p.y, { buttons: 1, pointerType: 'mouse' }); await sleep(16); }
    await mouse('mouseReleased', line[line.length - 1].x, line[line.length - 1].y, { button: 'left', buttons: 0, pointerType: 'mouse' });
    await sleep(1000);

    const events = await evaluate('window.__ink');
    console.log('inkEvents', JSON.stringify(events.slice(0, 12)));
    console.log('captureCalls', JSON.stringify(await evaluate('window.__cap')));
    console.log('mutations', JSON.stringify((await evaluate('window.__mut')).slice(0, 30)));
    console.log('domCalls', JSON.stringify((await evaluate('window.__dom')).slice(0, 30)));
    const counts = {};
    for (const e of events) counts[e.t] = (counts[e.t] || 0) + 1;
    console.log('inkEventCounts', JSON.stringify(counts));

    const painted = await sync(`(() => { const g = document.querySelector('${PAGE_SELECTOR} .ink__svg > g'); if (!g) return null;
      return { children: g.children.length, tags: [...g.children].map((n) => n.tagName.toLowerCase() + (n.getAttribute('class') ? '.' + n.getAttribute('class') : '')) }; })()`);
    console.log('painted', JSON.stringify(painted));

    const stored = await evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open('yas-pdf-studio'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const rows = await new Promise((resolve, reject) => { const request = db.transaction('annotations', 'readonly').objectStore('annotations').getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      db.close();
      return JSON.stringify(rows.map((r) => ({ page: r.pageNumber, items: (r.items || []).length })));
    })()`);
    console.log('storedRows', stored);
    console.log('exceptions', JSON.stringify(session.exceptions.slice(0, 3)));
  } finally {
    try { await session?.send('Browser.close'); } catch {}
    chrome.kill();
  }
}

main().catch((e) => { console.error('DBG ERROR:', e.message); process.exitCode = 1; });
