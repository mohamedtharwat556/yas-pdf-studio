import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_URL = 'http://localhost:4173';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const CDP_PORT = 9401;
const SOURCE_PDF = path.resolve(ROOT, 'test-files/test-20p.pdf');
const OUT = path.resolve(ROOT, 'probe-out');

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
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-dbg-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--window-size=1440,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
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
    await sleep(400);

    // ---- reproduce the probe: pick the pen and draw a stroke before opening the rail --------------
    await clickNode('.ws__rail-group button', 1);
    const tool = await sync(`document.querySelector('.ink__layer')?.dataset.tool`);
    console.log('activeTool', tool);
    await sync(`(() => { const el = [...document.querySelectorAll('.pdf__zoom button')].find((b) => /fit page|ملاءمة الصفحة/i.test(b.textContent || '')); if (el) el.click(); return true; })()`);
    await sleep(300);
    const box = await sync(`(() => { const el = document.querySelector('.pdf__page[data-page="1"]'); const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`);
    const at = (fx, fy) => ({ x: Math.round(box.left + box.width * fx), y: Math.round(box.top + box.height * fy) });
    const line = [at(0.18, 0.2), at(0.3, 0.22), at(0.42, 0.24), at(0.54, 0.26), at(0.66, 0.28), at(0.76, 0.3)];
    await mouse('mousePressed', line[0].x, line[0].y, { button: 'left', buttons: 1, pointerType: 'mouse' });
    for (const p of line.slice(1)) { await mouse('mouseMoved', p.x, p.y, { buttons: 1, pointerType: 'mouse' }); await sleep(16); }
    await mouse('mouseReleased', line[line.length - 1].x, line[line.length - 1].y, { button: 'left', buttons: 0, pointerType: 'mouse' });
    await sleep(800);
    const strokeCount = await sync(`document.querySelectorAll('.pdf__page[data-page="1"] .ink__svg path').length`);
    console.log('strokeCountBeforeRail', strokeCount);

    // open rail
    const idx = await sync(`(() => [...document.querySelectorAll('.pdf__toolbar button')].findIndex((el) => /pages|الصفحات/i.test(el.textContent || '')))()`);
    await clickNode('.pdf__toolbar button', idx);
    await waitFor(`document.querySelectorAll('.pdf__thumbs [data-slot]').length > 0`, 'tiles');
    await waitFor(`document.querySelector('.pdf__thumbs .pdf__thumb--pending') === null`, 'measured', 45000);
    await sleep(300);

    // ---- reproduce the probe: rotate, duplicate, then remove a sheet before the drag ----------------
    await clickNode('.pdf__thumb[data-slot="1"] .pdf__thumb-tools button:nth-child(1)');
    await sleep(500);
    await clickNode('.pdf__thumb[data-slot="1"] .pdf__thumb-tools button:nth-child(2)');
    await sleep(500);
    await clickNode('.pdf__thumb[data-slot="2"] .pdf__thumb-tools button:nth-child(3)');
    await sleep(500);
    const preDrag = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((n) => Number(n.dataset.page)).slice(0, 4))()`);
    console.log('railPagesBeforeDrag', JSON.stringify(preDrag));

    await sync(`(() => {
      window.__dbg = { events: [], liftedSeen: false, overSeen: false };
      const rail = document.querySelector('.pdf__thumbs');
      ['pointerdown','pointermove','pointerup','pointercancel','mousedown'].forEach((t) => {
        rail.addEventListener(t, (e) => {
          window.__dbg.events.push({ t, cls: (e.target && e.target.className || '').toString().slice(0, 40), pt: e.pointerType || null, btn: e.button, buttons: e.buttons, id: e.pointerId || null });
        }, true);
      });
      const mo = new MutationObserver(() => {
        if (document.querySelector('.pdf__thumb--lifted')) window.__dbg.liftedSeen = true;
        if (document.querySelector('.pdf__thumb--over')) window.__dbg.overSeen = true;
      });
      mo.observe(rail, { subtree: true, attributes: true, attributeFilter: ['class'] });
      return true;
    })()`);

    const rects = await sync(`(() => { const read = (slot) => { const el = document.querySelector('.pdf__thumb[data-slot="' + slot + '"]'); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; }; return { from: read(1), to: read(2), rail: (() => { const r = document.querySelector('.pdf__thumbs').getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; })() }; })()`);
    console.log('rects', JSON.stringify(rects));

    const probe = await sync(`(() => {
      const rail = document.querySelector('.pdf__thumbs');
      const head = document.querySelector('.pdf__thumbs-head');
      const t1 = document.querySelector('.pdf__thumb[data-slot="1"]');
      const r = t1.getBoundingClientRect();
      const h = head ? head.getBoundingClientRect() : null;
      const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
      const top = document.elementFromPoint(x, y);
      return { scrollTop: rail.scrollTop, tile1Top: Math.round(r.top), tile1Bottom: Math.round(r.bottom), headBottom: h ? Math.round(h.bottom) : null, hitAtCenter: (top && top.className || '').toString().slice(0, 40) };
    })()`);
    console.log('overlap', JSON.stringify(probe));

    await mouse('mousePressed', rects.from.x, rects.from.y, { button: 'left', buttons: 1, pointerType: 'mouse' });
    await mouse('mouseMoved', rects.from.x, rects.from.y + 24, { buttons: 1, pointerType: 'mouse' });
    await sleep(50);
    await mouse('mouseMoved', Math.round((rects.from.x + rects.to.x) / 2), Math.round((rects.from.y + rects.to.y) / 2), { buttons: 1, pointerType: 'mouse' });
    await sleep(50);
    await mouse('mouseMoved', rects.to.x, rects.to.y, { buttons: 1, pointerType: 'mouse' });
    await sleep(70);
    await mouse('mouseReleased', rects.to.x, rects.to.y, { button: 'left', buttons: 0, pointerType: 'mouse' });
    await sleep(400);

    const dbg = await evaluate('window.__dbg');
    console.log('liftedSeen', dbg.liftedSeen, 'overSeen', dbg.overSeen, 'eventCount', dbg.events.length);
    console.log('events', JSON.stringify(dbg.events.slice(0, 25)));
    const rail = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((n) => Number(n.dataset.page)))()`);
    console.log('railPagesAfterDrag', JSON.stringify(rail.slice(0, 5)));
    console.log('exceptions', JSON.stringify(session.exceptions.slice(0, 3)));
  } finally {
    try { await session?.send('Browser.close'); } catch {}
    chrome.kill();
  }
}

main().catch((e) => { console.error('DBG ERROR:', e.message); process.exitCode = 1; });
