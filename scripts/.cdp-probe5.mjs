// Scratch probe 5: attribute every "Worker was destroyed" exception to a stack and a phase
// (steady-state browsing vs document teardown).
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9337;
const ORIGIN = 'http://localhost:5199';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe5-'));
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
const wait = async (expr, { timeout = 60000, label = 'condition' } = {}) => { const t0 = Date.now(); for (;;) { if (await evaluate(`(async () => Boolean(${expr}))()`)) return Date.now() - t0; if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`); await sleep(200); } };
const nav = async (url) => { await send('Page.navigate', { url }); await sleep(1200); await wait(`document.readyState === 'complete'`, { label: 'load', timeout: 15000 }); };
const key = async (k, code, text, modifiers = 0) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, text, modifiers }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers }); };
const clickAt = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); };

const contexts = new Map();
cdp.on('Runtime.executionContextCreated', (p) => contexts.set(p.context.id, { name: p.context.name, origin: p.context.origin }));
const exceptions = [];
let phase = 'load';
cdp.on('Runtime.exceptionThrown', (p) => {
  const d = p.exceptionDetails;
  exceptions.push({
    phase,
    at: Date.now(),
    context: contexts.get(p.contextId) || { id: p.contextId },
    message: String(d.exception?.description || d.text || '').split('\n').slice(0, 2).join(' | '),
    stack: (() => {
      const frames = d.stackTrace?.callFrames;
      if (frames && frames.length) return frames.slice(0, 8).map((f) => `${(f.url || '').split('/').pop()}:${f.lineNumber}:${f.columnNumber} ${f.functionName || 'anon'}`).join('\n    ');
      return String(d.exception?.description || '').split('\n').slice(0, 6).join('\n    ');
    })(),
  });
});
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1.5, mobile: false });

const report = {};
try {
  await nav(`${ORIGIN}/open`);
  const ids = await evaluate(`(async () => {
    const m = await import('/src/services/db/documents.js');
    const load = async (name, b) => { const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0)); return (await m.addDocument(new File([bytes], name, { type: 'application/pdf' }))).id; };
    return { p1000: await load('test-1000p.pdf', ${JSON.stringify(b64('test-1000p.pdf'))}), p20: await load('test-20p.pdf', ${JSON.stringify(b64('test-20p.pdf'))}) };
  })()`);

  // A: steady-state churn on 20 pages, rail open, no teardown at all
  phase = 'steady-20p';
  await nav(`${ORIGIN}/workspace/${ids.p20}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '20p paint' });
  await key('t', 'KeyT', 't');
  await sleep(800);
  report.steady20 = await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    const rail = document.querySelector('.pdf__thumbs');
    for (let i = 0; i < 24; i += 1) {
      sc.scrollTo({ top: (i * 900) % Math.max(1, sc.scrollHeight - sc.clientHeight) });
      await new Promise((r) => setTimeout(r, 70));
      if (rail) { rail.scrollTo(0, (i * 240) % rail.scrollHeight); await new Promise((r) => setTimeout(r, 70)); }
    }
    return { done: document.querySelectorAll('.pdf__page--done').length, status: document.querySelector('.pdf__status')?.innerText.replace(/\\s+/g, ' ') };
  })()`);
  await sleep(2500);
  report.exceptionsAfterSteady20 = exceptions.length;

  // B: same on 1000 pages with search running concurrently
  phase = 'steady-1000p';
  await nav(`${ORIGIN}/workspace/${ids.p1000}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '1000p paint' });
  await key('t', 'KeyT', 't');
  await sleep(400);
  await key('f', 'KeyF', 'f', 2);
  await sleep(500);
  report.searchField = await evaluate(`(() => {
    const s = document.querySelector('.pdf__search input');
    if (!s) return null;
    const setter = Object.getOwnPropertyDescriptor(s.constructor.prototype, 'value').set;
    setter.call(s, 'YAS'); s.dispatchEvent(new Event('input', { bubbles: true }));
    s.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    return 'submitted';
  })()`);
  report.steady1000 = await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    const rail = document.querySelector('.pdf__thumbs');
    const max = Math.max(1, sc.scrollHeight - sc.clientHeight);
    for (let i = 0; i < 30; i += 1) {
      sc.scrollTo({ top: (i * 7919) % max });
      await new Promise((r) => setTimeout(r, 60));
      if (rail && i % 3 === 0) { rail.scrollTo(0, (i * 21000) % rail.scrollHeight); }
    }
    return { status: document.querySelector('.pdf__status')?.innerText.replace(/\\s+/g, ' '), search: document.querySelector('.pdf__search')?.innerText.replace(/\\s+/g, ' ').slice(0, 90) };
  })()`);
  await sleep(4000);
  report.exceptionsBeforeTeardown = exceptions.filter((e) => e.phase !== 'load').length;

  // C: teardown while in flight
  phase = 'teardown';
  const exitBtn = await evaluate(`(() => { const b = [...document.querySelectorAll('button, a')].find((x) => /خروج|exit|home/i.test((x.getAttribute('aria-label') || '') + x.textContent)); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), label: (b.getAttribute('aria-label') || b.textContent).trim().slice(0, 24) }; })()`);
  await evaluate(`(async () => { const sc = document.querySelector('.pdf__scroll'); for (let i = 0; i < 5; i += 1) { sc.scrollTo({ top: i * 120000 }); await new Promise((r) => setTimeout(r, 40)); } return true; })()`);
  if (exitBtn) await clickAt(exitBtn.x, exitBtn.y);
  await sleep(4000);
  phase = 'after-teardown';
  report.teardown = { button: exitBtn?.label, path: await evaluate(`location.pathname`) };
} catch (err) {
  report.fatal = String(err?.message || err);
}
report.exceptionCount = exceptions.length;
report.workerDestroyed = exceptions.filter((e) => /Worker was destroyed/.test(e.message));
report.allExceptions = exceptions;
writeFileSync(join(OUT, 'report5.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ exceptionCount: exceptions.length, workerDestroyedPhases: report.workerDestroyed.map((e) => e.phase), steady20: report.steady20, steady1000: report.steady1000, fatal: report.fatal }, null, 2));
console.log('--- stacks ---');
for (const e of exceptions) console.log(`[${e.phase}] ${e.message}\n    ${e.stack}\n    context=${JSON.stringify(e.context)}`);
cdp.close();
chrome.kill();
process.exit(0);
