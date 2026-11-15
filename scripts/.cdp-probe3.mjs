// Scratch probe 3: teardown-error attribution, thumbnail lazy gate at scale, resource release, page jumps, fullscreen.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9335;
const ORIGIN = 'http://localhost:5199';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe3-'));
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
const wait = async (expr, { timeout = 40000, label = 'condition' } = {}) => { const t0 = Date.now(); for (;;) { if (await evaluate(`(async () => Boolean(${expr}))()`)) return Date.now() - t0; if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`); await sleep(200); } };
const nav = async (url) => { await send('Page.navigate', { url }); await sleep(1200); await wait(`document.readyState === 'complete'`, { label: 'load', timeout: 15000 }); };
const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64')); return `${name}.png`; };
const key = async (k, code, text, modifiers = 0) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, text, modifiers }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers }); };
const clickAt = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); };

const cdpExceptions = [];
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
cdp.on('Runtime.exceptionThrown', (p) => cdpExceptions.push({ message: (p.exceptionDetails.exception?.description || p.exceptionDetails.text || '').split('\n')[0], stack: String(p.exceptionDetails.exception?.stack || '').split('\n').slice(0, 4).join(' <- ') }));
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1.5, mobile: false });

// page-side recorder for the exact teardown signals
const RECORDER = `(() => {
  window.__sig = { unhandledRejection: [], windowError: [], counts: {} };
  window.addEventListener('unhandledrejection', (e) => {
    const reason = e.reason;
    window.__sig.unhandledRejection.push({ message: String(reason?.message || reason).split('\\n')[0], preventable: 'preventDefault' in e, stack: String(reason?.stack || '').split('\\n').slice(0, 3).join(' <- ') });
  });
  window.addEventListener('error', (e) => { window.__sig.windowError.push({ message: String(e.message), filename: (e.filename || '').split('/').pop(), isPromiseRejection: !!e.promiseRejectionEvent }); });
  return true;
})()`;

const report = {};
try {
  await nav(`${ORIGIN}/open`);
  const ids = await evaluate(`(async () => {
    const m = await import('/src/services/db/documents.js');
    const load = async (name, b) => { const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0)); return (await m.addDocument(new File([bytes], name, { type: 'application/pdf' }))).id; };
    return { p20: await load('test-20p.pdf', ${JSON.stringify(b64('test-20p.pdf'))}), p1000: await load('test-1000p.pdf', ${JSON.stringify(b64('test-1000p.pdf'))}) };
  })()`);

  // ---------- 1. teardown error attribution ----------
  await nav(`${ORIGIN}/workspace/${ids.p1000}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '1000p first paint' });
  await evaluate(RECORDER);
  await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    for (let i = 0; i < 5; i += 1) { sc.scrollTo({ top: sc.scrollTop + 3000 }); await new Promise((r) => setTimeout(r, 50)); }
    return true;
  })()`);
  // leave the viewer while paints and getPage requests are in flight, using the app's own client-side exit
  const exitBtn = await evaluate(`(() => {
    const b = [...document.querySelectorAll('button, a')].find((x) => /خروج|exit/i.test((x.getAttribute('aria-label') || '') + x.textContent));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), label: b.getAttribute('aria-label') || b.textContent.trim() };
  })()`);
  await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    sc.scrollTo({ top: 900000 });
    await new Promise((r) => setTimeout(r, 40));
    const thumbs = document.querySelector('.pdf__thumb');
    if (thumbs) thumbs.click();
    await new Promise((r) => setTimeout(r, 120));
    return true;
  })()`);
  if (exitBtn) await clickAt(exitBtn.x, exitBtn.y);
  await sleep(3500);
  report.teardownExitButton = exitBtn;
  report.teardownSignals1 = await evaluate(`window.__sig ? { unhandled: window.__sig.unhandledRejection, error: window.__sig.windowError, url: location.pathname } : 'recorder lost'`);
  report.teardownCdpExceptions = cdpExceptions.slice();

  // ---------- 2. thumbnail lazy gate on 20 pages, with nothing focused ----------
  await nav(`${ORIGIN}/workspace/${ids.p20}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '20p paint' });
  await key('t', 'KeyT', 't');
  await sleep(1500);
  report.thumbs20 = await evaluate(`(() => {
    const rail = document.querySelector('.pdf__thumbs');
    if (!rail) return { rail: null };
    const items = [...document.querySelectorAll('.pdf__thumb')];
    const rr = rail.getBoundingClientRect();
    const ready = items.filter((b) => b.querySelector('canvas').dataset.state === 'ready');
    return {
      mounted: items.length, rail: { w: Math.round(rr.width), h: Math.round(rr.height), clientH: rail.clientHeight, scrollH: rail.scrollHeight },
      readyCount: ready.length, readyPages: ready.map((b) => Number(b.getAttribute('data-page'))),
      belowFoldReady: ready.filter((b) => b.getBoundingClientRect().top > rr.bottom + 260).length,
      states: items.reduce((a, b) => { const k = b.querySelector('canvas').dataset.state || 'none'; a[k] = (a[k] || 0) + 1; return a; }, {}),
    };
  })()`);

  // ---------- 3. the rail on 1000 pages ----------
  await nav(`${ORIGIN}/workspace/${ids.p1000}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '1000p paint' });
  await key('t', 'KeyT', 't');
  await sleep(2500);
  report.thumbs1000 = await evaluate(`(() => {
    const rail = document.querySelector('.pdf__thumbs');
    const items = [...document.querySelectorAll('.pdf__thumb')];
    const ready = items.filter((b) => b.querySelector('canvas').dataset.state === 'ready');
    return {
      mounted: items.length, clientH: rail.clientHeight, scrollH: rail.scrollHeight,
      readyCount: ready.length, readyPages: ready.map((b) => Number(b.getAttribute('data-page'))).slice(0, 14),
      farAwayReady: ready.filter((b) => Math.abs(b.getBoundingClientRect().top - rail.getBoundingClientRect().top) > 900 + 260).length,
      zeroCanvases: items.filter((b) => !b.querySelector('canvas').width).length,
      domNodes: document.getElementsByTagName('*').length,
      mainSlots: document.querySelectorAll('.pdf__slot').length,
    };
  })()`);
  await shot('13-thumbs-1000p');
  // scroll the rail deep and watch the gate follow
  await evaluate(`document.querySelector('.pdf__thumbs').scrollTo(0, 400000)`);
  await sleep(2500);
  report.thumbs1000AfterScroll = await evaluate(`(() => {
    const items = [...document.querySelectorAll('.pdf__thumb')];
    const ready = items.filter((b) => b.querySelector('canvas').dataset.state === 'ready');
    return { readyCount: ready.length, readyPages: ready.map((b) => Number(b.getAttribute('data-page'))), railScrollTop: Math.round(document.querySelector('.pdf__thumbs').scrollTop) };
  })()`);

  // ---------- 4. resource release for pages that left the window ----------
  report.resourceRelease = await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    const seen = new Set();
    const snap = () => [...document.querySelectorAll('.pdf__canvas')].map((c) => ({ w: c.width, h: c.height }));
    sc.scrollTo({ top: 0 }); await new Promise((r) => setTimeout(r, 800));
    const at0 = snap();
    sc.scrollTo({ top: 300000 }); await new Promise((r) => setTimeout(r, 1200));
    const at300k = snap();
    return { canvasesAtTop: at0, canvasesAfterJump: at300k, slotsAfterJump: document.querySelectorAll('.pdf__slot').length };
  })()`);

  // ---------- 5. page jumps once geometry is complete ----------
  report.jumps = await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    const status = () => document.querySelector('.pdf__status')?.innerText.replace(/\\s+/g, ' ');
    const stack = () => Math.round(document.querySelector('.pdf__stack').getBoundingClientRect().height);
    const input = document.querySelector('.pdf__nav-field input');
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    const go = async (value) => {
      setter.call(input, String(value)); input.dispatchEvent(new Event('input', { bubbles: true }));
      input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 900));
      return { scrollTop: Math.round(sc.scrollTop), active: sc.dataset.activePage, slots: [...document.querySelectorAll('.pdf__slot')].map((s) => s.querySelector('.pdf__page-number')?.innerText.trim()), done: [...document.querySelectorAll('.pdf__page--done')].length };
    };
    return { status: status(), stackHeight: stack(), scrollHeight: Math.round(sc.scrollHeight), to500: await go(500), to1000: await go(1000), to7: await go(7), toBad: await go('abc'), finalActive: sc.dataset.activePage };
  })()`);

  // ---------- 6. fullscreen: enter, Escape, button toggle ----------
  await nav(`${ORIGIN}/workspace/${ids.p20}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '20p paint' });
  const fsBtn = await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Present|ملء|fullscreen|عرض/i.test((x.getAttribute('aria-label') || '') + x.textContent)); const r = b.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), label: b.getAttribute('aria-label') || b.textContent.trim() }; })()`);
  await clickAt(fsBtn.x, fsBtn.y);
  await sleep(900);
  report.fullscreen = { button: fsBtn.label, entered: await evaluate(`document.fullscreenElement ? (document.fullscreenElement.className || document.fullscreenElement.tagName) : null`), chromeVisible: await evaluate(`Boolean(document.querySelector('.pdf__toolbar'))`) };
  await shot('14-fullscreen');
  await key('Escape', 'Escape', undefined);
  await sleep(900);
  report.fullscreen.afterEscape = await evaluate(`document.fullscreenElement ? 'still-fullscreen' : 'exited'`);
  await clickAt(fsBtn.x, fsBtn.y);
  await sleep(700);
  report.fullscreen.reEntered = await evaluate(`Boolean(document.fullscreenElement)`);
  await clickAt(fsBtn.x, fsBtn.y);
  await sleep(700);
  report.fullscreen.afterButtonExit = await evaluate(`document.fullscreenElement ? 'still-fullscreen' : 'exited'`);
} catch (err) {
  report.fatal = String(err?.message || err);
}
report.cdpExceptions = cdpExceptions;
writeFileSync(join(OUT, 'report3.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
chrome.kill();
process.exit(0);
