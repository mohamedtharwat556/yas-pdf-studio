// Scratch probe 11: keyboard driving, thumbnail rail lazy rendering, chrome hiding, fullscreen and
// search highlights, all through trusted input events in the production bundle.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.YAS_CDP_PORT || 9346);
const ORIGIN = process.env.YAS_ORIGIN || 'http://localhost:4173';
const FILE = process.env.YAS_PDF || 'test-100p.pdf';
const TAG = process.env.YAS_TAG || 'prod';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe11-'));
mkdirSync(OUT, { recursive: true });
const b64 = (name) => readFileSync(join(process.cwd(), 'test-files', name)).toString('base64');

const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1440,900', `${ORIGIN}/open`], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function findPageTarget() {
  for (let i = 0; i < 60; i += 1) {
    try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) return p; } catch { /* wait */ }
    await sleep(500);
  }
  throw new Error('no page target');
}
function connect(url) {
  const ws = new WebSocket(url); let id = 0; const pending = new Map(); const events = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } else if (m.method) (events.get(m.method) || []).forEach((cb) => cb(m.params)); });
  return new Promise((resolve) => ws.addEventListener('open', () => resolve({
    send: (method, params = {}) => new Promise((res, rej) => { const mid = (id += 1); pending.set(mid, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: mid, method, params })); }),
    on: (m, cb) => { if (!events.has(m)) events.set(m, []); events.get(m).push(cb); },
    close: () => ws.close(),
  })));
}
const cdp = await connect((await findPageTarget()).webSocketDebuggerUrl);
const send = (m, p) => cdp.send(m, p);
const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(`page eval: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`); return r.result.value; };
const wait = async (expr, { timeout = 60000, label = 'condition' } = {}) => { const t0 = Date.now(); for (;;) { if (await evaluate(`(async () => Boolean(${expr}))()`)) return Date.now() - t0; if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`); await sleep(150); } };
const nav = async (url) => { await send('Page.navigate', { url }); await sleep(900); await wait(`document.readyState === 'complete'`, { label: 'load', timeout: 20000 }); };
const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64')); return `${name}.png`; };

const KEYCODES = { ArrowRight: 39, ArrowLeft: 37, ArrowDown: 40, ArrowUp: 38, PageDown: 34, PageUp: 33, Home: 36, End: 35, Escape: 27, ' ': 32 };
async function press(key, modifiers = 0) {
  const code = KEYCODES[key] ? (key === ' ' ? 'Space' : key) : `Key${key.toUpperCase()}`;
  const vk = KEYCODES[key] || key.toUpperCase().charCodeAt(0);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  if (key.length === 1) {
    await send('Input.dispatchKeyEvent', { type: 'char', key, text: key, code, windowsVirtualKeyCode: vk });
  }
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  await sleep(320);
}
async function clickAt(x, y) {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, buttons: type === 'mousePressed' ? 1 : 0 });
  }
  await sleep(250);
}

const exceptions = [];
cdp.on('Runtime.exceptionThrown', (p) => exceptions.push(String(p.exceptionDetails.exception?.description || p.exceptionDetails.text || '').split('\n')[0]));
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

const STATE = `(() => ({
  active: Number(document.querySelector('.pdf__scroll')?.dataset.activePage || 0),
  slots: document.querySelectorAll('.pdf__page').length,
  thumbs: document.querySelectorAll('.pdf__thumb').length,
  thumbCanvases: document.querySelectorAll('.pdf__thumb canvas').length,
  thumbReady: document.querySelectorAll('.pdf__thumb canvas[data-state="ready"]').length,
  thumbPixels: [...document.querySelectorAll('.pdf__thumb canvas')].reduce((sum, c) => sum + c.width * c.height, 0),
  pagePixels: [...document.querySelectorAll('.pdf__canvas')].reduce((sum, c) => sum + c.width * c.height, 0),
  marks: document.querySelectorAll('.pdf__mark').length,
  activeMarks: document.querySelectorAll('.pdf__mark--active').length,
  chromeHidden: Boolean([...document.querySelectorAll('button')].find((b) => /show controls|إظهار أدوات/i.test(b.textContent))),
  fullscreen: Boolean(document.fullscreenElement),
  searchOpen: Boolean(document.querySelector('.pdf__search')),
  searchInfo: (document.querySelector('.pdf__search')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 90),
}))()`;

const report = { origin: ORIGIN, file: FILE };
try {
  await nav(`${ORIGIN}/open`);
  await evaluate(`(async () => {
    const rs = await navigator.serviceWorker?.getRegistrations() || [];
    await Promise.all(rs.map((r) => r.unregister()));
    const keys = (await caches?.keys()) || [];
    await Promise.all(keys.map((k) => caches.delete(k)));
    return true;
  })()`);
  await nav(`${ORIGIN}/open`);
  await evaluate(`(async () => {
    const input = document.querySelector('#pdf-file-input');
    const bytes = Uint8Array.from(atob(${JSON.stringify(b64(FILE))}), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'keys.pdf', { type: 'application/pdf' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await wait(`document.querySelector('.screen__actions button')`, { label: 'import panel' });
  await evaluate(`document.querySelector('.screen__actions button').click()`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'first paint' });
  report.start = await evaluate(STATE);

  // trusted click inside the scroll container so the keys are not swallowed by a focused field
  const box = await evaluate(`(() => { const r = document.querySelector('.pdf__scroll').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  await clickAt(box.x, box.y);
  report.focus = await evaluate(`document.activeElement?.className || document.activeElement?.tagName`);

  report.keys = {};
  const steps = ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'PageDown', 'ArrowUp'];
  for (let i = 0; i < steps.length; i += 1) {
    await press(steps[i]);
    report.keys[`${i + 1}:${steps[i]}`] = (await evaluate(STATE)).active;
  }
  await press('End');
  await wait(`Number(document.querySelector('.pdf__scroll')?.dataset.activePage) === 100`, { label: 'End reached last page', timeout: 20000 });
  report.keys.End = (await evaluate(STATE)).active;
  await press('Home');
  report.keys.Home = (await evaluate(STATE)).active;

  // zoom keys change the painted size of the current page
  report.zoomBefore = await evaluate(`Math.round(document.querySelector('.pdf__canvas')?.getBoundingClientRect().width || 0)`);
  await press('+');
  await press('+');
  report.zoomAfterIn = await evaluate(`Math.round(document.querySelector('.pdf__canvas')?.getBoundingClientRect().width || 0)`);
  await press('w');
  report.zoomFitWidth = await evaluate(`Math.round(document.querySelector('.pdf__canvas')?.getBoundingClientRect().width || 0)`);

  // thumbnail rail: items exist long before their canvases are painted
  await press('t');
  await wait(`document.querySelectorAll('.pdf__thumb').length > 0`, { label: 'thumb rail', timeout: 20000 });
  await sleep(1200);
  report.thumbsInitial = await evaluate(STATE);
  await shot(`28-${TAG}-thumbs`);
  await evaluate(`(() => { const rail = document.querySelector('.pdf__thumbs'); if (rail) rail.scrollTop = 4000; return Boolean(rail); })()`);
  await sleep(1800);
  report.thumbsScrolled = await evaluate(STATE);

  // chrome hiding and the "Show controls" affordance that comes back
  await press('h');
  await sleep(600);
  report.chromeHidden = await evaluate(STATE);
  await shot(`29-${TAG}-chrome-hidden`);
  report.escapeWhileChromeHidden = (await evaluate(STATE)).chromeHidden;
  await press('h');
  await sleep(600);
  report.chromeRestored = await evaluate(STATE);
  await press('t');
  await sleep(400);

  // search: trusted Ctrl+F, a term that exists, then cycle matches
  await press('f', 2);
  await wait(`document.querySelector('.pdf__search input')`, { label: 'search panel', timeout: 20000 });
  await evaluate(`(() => {
    const input = document.querySelector('.pdf__search input');
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    setter.call(input, 'Page 4');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await wait(`document.querySelectorAll('.pdf__mark').length > 0`, { label: 'search marks', timeout: 40000 });
  await sleep(2500);
  report.searchFound = await evaluate(STATE);
  await shot(`30-${TAG}-search-marks`);
  await evaluate(`(() => { const b = [...document.querySelectorAll('.pdf__search button')].find((x) => /next|التالي/i.test((x.getAttribute('aria-label') || '') + x.textContent)); if (b) b.click(); return Boolean(b); })()`);
  await sleep(900);
  report.searchNext = await evaluate(STATE);
  await press('Escape');
  await sleep(700);
  report.searchClosed = await evaluate(STATE);

  // fullscreen through a trusted click on the toolbar control
  const fsButton = await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /present|fullscreen|عرض تقديمي/i.test((x.getAttribute('aria-label') || '') + x.textContent));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), label: b.textContent.trim() };
  })()`);
  if (fsButton) {
    await clickAt(fsButton.x, fsButton.y);
    await sleep(1200);
    report.fullscreen = { ...(await evaluate(STATE)), clickedLabel: fsButton.label };
    await shot(`31-${TAG}-fullscreen`);
    await clickAt(fsButton.x, fsButton.y);
    await sleep(900);
    report.fullscreenExit = await evaluate(STATE);
  } else {
    report.fullscreen = 'no fullscreen button';
  }
} catch (err) {
  report.fatal = String(err?.message || err);
}
report.exceptionCount = exceptions.length;
report.exceptions = exceptions;
writeFileSync(join(OUT, `report11-${TAG}.json`), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
chrome.kill();
process.exit(0);
