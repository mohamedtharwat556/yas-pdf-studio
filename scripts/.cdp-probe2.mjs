// Scratch follow-up probe: search truth, thumbnail lazy gate at scale, page jump after full geometry, fullscreen exit.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9334;
const ORIGIN = 'http://localhost:5199';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe2-'));
mkdirSync(OUT, { recursive: true });
const b64 = (name) => readFileSync(join(process.cwd(), 'test-files', name)).toString('base64');

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1440,900', `${ORIGIN}/open`,
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function findPageTarget() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch { /* wait */ }
    await sleep(500);
  }
  throw new Error('no page target');
}
function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const events = new Map();
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
    else if (msg.method) (events.get(msg.method) || []).forEach((cb) => cb(msg.params));
  });
  return new Promise((resolve) => {
    ws.addEventListener('open', () => resolve({
      send: (method, params = {}) => new Promise((res, rej) => { const mid = (id += 1); pending.set(mid, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: mid, method, params })); }),
      on: (m, cb) => { if (!events.has(m)) events.set(m, []); events.get(m).push(cb); },
      close: () => ws.close(),
    }));
  });
}
const consoleErrors = [];
const exceptions = [];
const cdp = await connect((await findPageTarget()).webSocketDebuggerUrl);
const send = (m, p) => cdp.send(m, p);
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page eval: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
};
const wait = async (expr, { timeout = 30000, label = 'condition' } = {}) => {
  const t0 = Date.now();
  for (;;) {
    if (await evaluate(`(async () => Boolean(${expr}))()`)) return Date.now() - t0;
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`);
    await sleep(200);
  }
};
const nav = async (url) => { await send('Page.navigate', { url }); await sleep(1200); await wait(`document.readyState === 'complete'`, { label: 'load', timeout: 15000 }); };
const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64')); return `${name}.png`; };
const key = async (k, code, text, modifiers = 0) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, text, modifiers });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers });
};

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
cdp.on('Log.entryAdded', (p) => { if (p.entry.level === 'error') consoleErrors.push(`${p.entry.source}: ${p.entry.text}`); });
cdp.on('Runtime.exceptionThrown', (p) => exceptions.push((p.exceptionDetails.exception?.description || p.exceptionDetails.text).split('\n')[0]));
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1.5, mobile: false });

const report = {};
try {
  // seed the library with the 20-page and 1000-page documents
  await nav(`${ORIGIN}/open`);
  const ids = await evaluate(`(async () => {
    const m = await import('/src/services/db/documents.js');
    const load = async (name, b64) => { const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); return (await m.addDocument(new File([bytes], name, { type: 'application/pdf' }))).id; };
    return { p20: await load('test-20p.pdf', ${JSON.stringify(b64('test-20p.pdf'))}), p1000: await load('test-1000p.pdf', ${JSON.stringify(b64('test-1000p.pdf'))}) };
  })()`);

  // ---------- A. engine truth: what does the page text actually contain ----------
  report.engineText = await evaluate(`(async () => {
    const db = await import('/src/services/db/documents.js');
    const pdf = await import('/src/engines/pdf/index.js');
    const blob = await db.readDocumentBlob('${ids.p20}');
    const doc = await pdf.loadDocument({ source: blob });
    const page1 = await pdf.extractPageText(doc, 1);
    const res = {};
    for (const q of ['page', 'Phase', 'Phase 02', 'YAS', 'zzzz']) {
      const r = await pdf.searchDocument({ doc, query: q, numPages: doc.numPages });
      res[q] = { status: r.status, matches: r.matches?.length ?? null, scanned: r.scanned, truncated: r.truncated };
    }
    await pdf.closeDocument(doc);
    return { page1Chars: page1?.items?.length ?? 0, page1Sample: (page1?.str || page1?.items?.map((i) => i.str).join(' ') || '').slice(0, 120), searches: res };
  })()`);

  // ---------- B. UI search with a term that exists (trusted Enter) ----------
  await nav(`${ORIGIN}/workspace/${ids.p20}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '20p paint' });
  await key('f', 'KeyF', 'f', 2);
  await sleep(300);
  report.uiSearch = await evaluate(`(async () => {
    const input = document.querySelector('.pdf__search input');
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    setter.call(input, 'page');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 60; i += 1) { await new Promise((r) => setTimeout(r, 200)); if (document.querySelectorAll('.pdf__mark, .pdf__match-rect, [data-match-index]').length) break; }
    const counts = {};
    for (const sel of ['.pdf__mark', '.pdf__match-rect', '[data-match-index]', '.pdf__search svg rect', 'rect']) counts[sel] = document.querySelectorAll(sel).length;
    const readout = document.querySelector('.pdf__search')?.innerText.replace(/\\s+/g, ' ').slice(0, 120);
    return { counts, readout, status: document.querySelector('.pdf__status')?.innerText.replace(/\\s+/g, ' ') };
  })()`);
  report.uiSearchShot = await shot('10-ui-search');

  // ---------- C. thumbnail lazy gate on a short document: geometry vs state ----------
  await key('t', 'KeyT', 't');
  await sleep(1500);
  report.thumbs20 = await evaluate(`(() => {
    const rail = document.querySelector('.pdf__thumbs');
    const items = [...document.querySelectorAll('.pdf__thumb')];
    const rr = rail.getBoundingClientRect();
    return {
      mounted: items.length,
      railBox: { w: Math.round(rr.width), h: Math.round(rr.height), scrollH: rail.scrollHeight, scrollTop: Math.round(rail.scrollTop) },
      ready: items.filter((b) => b.querySelector('canvas').dataset.state === 'ready').map((b) => Number(b.getAttribute('data-page'))).slice(0, 30),
      belowFoldReady: items.filter((b) => { const r = b.getBoundingClientRect(); return r.top > rr.bottom + 260 && b.querySelector('canvas').dataset.state === 'ready'; }).length,
      states: items.reduce((a, b) => { const k = b.querySelector('canvas').dataset.state || 'none'; a[k] = (a[k] || 0) + 1; return a; }, {}),
    };
  })()`);

  // ---------- D. the same rail on a 1000-page document ----------
  await nav(`${ORIGIN}/workspace/${ids.p1000}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '1000p paint', timeout: 45000 });
  await key('t', 'KeyT', 't');
  const t0 = Date.now();
  await sleep(3500);
  report.thumbs1000 = await evaluate(`(() => {
    const rail = document.querySelector('.pdf__thumbs');
    const items = [...document.querySelectorAll('.pdf__thumb')];
    const states = items.reduce((a, b) => { const k = b.querySelector('canvas').dataset.state || 'none'; a[k] = (a[k] || 0) + 1; return a; }, {});
    const rr = rail.getBoundingClientRect();
    return {
      mounted: items.length, railH: Math.round(rr.height), railScrollH: rail.scrollHeight,
      states, readyCount: items.filter((b) => b.querySelector('canvas').dataset.state === 'ready').length,
      readyPages: items.filter((b) => b.querySelector('canvas').dataset.state === 'ready').map((b) => Number(b.getAttribute('data-page'))).slice(0, 12),
      zeroSizedCanvases: items.filter((b) => !b.querySelector('canvas').width).length,
      domNodes: document.querySelectorAll('*').length,
    };
  })()`);
  report.thumbs1000Shot = await shot('11-thumbs-1000p');

  // ---------- E. page jump after geometry is complete ----------
  report.jumpAfterGeometry = await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    const status = () => document.querySelector('.pdf__status')?.innerText.replace(/\\s+/g, ' ');
    const stackHeight = () => document.querySelector('.pdf__stack')?.getBoundingClientRect().height;
    const before = { status: status(), stack: Math.round(sc.scrollHeight) };
    const input = document.querySelector('.pdf__nav-field input');
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    setter.call(input, '500');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 1500));
    const at500 = { scrollTop: Math.round(sc.scrollTop), active: sc.dataset.activePage, slots: [...document.querySelectorAll('.pdf__slot')].map((s) => s.querySelector('.pdf__page-number')?.innerText.trim()), done: [...document.querySelectorAll('.pdf__page--done')].length };
    setter.call(input, '1000'); input.dispatchEvent(new Event('input', { bubbles: true }));
    input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 1200));
    const atLast = { scrollTop: Math.round(sc.scrollTop), active: sc.dataset.activePage };
    setter.call(input, '7'); input.dispatchEvent(new Event('input', { bubbles: true }));
    input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 1000));
    return { before, at500, atLast, at7: { scrollTop: Math.round(sc.scrollTop), active: sc.dataset.activePage }, status: status() };
  })()`);

  // ---------- F. fullscreen enter/exit cleanly ----------
  await nav(`${ORIGIN}/workspace/${ids.p20}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '20p paint again' });
  const fsBtn = await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /Present|ملء|fullscreen|عرض/i.test((x.getAttribute('aria-label') || '') + x.textContent));
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), label: b.getAttribute('aria-label') || b.textContent.trim() };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fsBtn.x, y: fsBtn.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fsBtn.x, y: fsBtn.y, button: 'left', clickCount: 1 });
  await sleep(900);
  report.fullscreenClean = { button: fsBtn.label, entered: await evaluate(`document.fullscreenElement ? (document.fullscreenElement.className || document.fullscreenElement.tagName) : null`) };
  await shot('12-fullscreen-clean');
  await key('Escape', 'Escape', undefined);
  await sleep(900);
  report.fullscreenClean.afterEscape = await evaluate(`document.fullscreenElement ? 'still-fullscreen' : 'exited'`);
  // re-enter and exit with the same toolbar button
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fsBtn.x, y: fsBtn.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fsBtn.x, y: fsBtn.y, button: 'left', clickCount: 1 });
  await sleep(700);
  report.fullscreenClean.reEntered = await evaluate(`Boolean(document.fullscreenElement)`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fsBtn.x, y: fsBtn.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fsBtn.x, y: fsBtn.y, button: 'left', clickCount: 1 });
  await sleep(700);
  report.fullscreenClean.afterButtonExit = await evaluate(`document.fullscreenElement ? 'still-fullscreen' : 'exited'`);

  // ---------- G. exceptions while switching documents mid-paint ----------
  const before = exceptions.length;
  await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    for (let i = 0; i < 6; i += 1) { sc.scrollTo({ top: sc.scrollTop + 2000 }); await new Promise((r) => setTimeout(r, 60)); }
    location.href = '/workspace/${ids.p1000}';
    return true;
  })()`);
  await sleep(4000);
  report.workerDestroy = { newExceptions: exceptions.length - before, samples: exceptions.slice(before, before + 3) };
} catch (err) {
  report.fatal = String(err?.message || err);
}
report.consoleErrors = consoleErrors;
report.exceptions = exceptions;
writeFileSync(join(OUT, 'report2.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
chrome.kill();
process.exit(0);
