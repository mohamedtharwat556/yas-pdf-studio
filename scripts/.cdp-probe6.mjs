// Scratch probe 6: the same churn against the PRODUCTION bundle (no StrictMode double-mount),
// to separate a dev-only pdf.js worker-handshake rejection from a real defect.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9338;
const ORIGIN = 'http://localhost:4173';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe6-'));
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
const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64')); return `${name}.png`; };
const key = async (k, code, text, modifiers = 0) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, text, modifiers }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers }); };

const exceptions = [];
let phase = 'load';
cdp.on('Runtime.exceptionThrown', (p) => {
  const d = p.exceptionDetails;
  exceptions.push({ phase, message: String(d.exception?.description || d.text || '').split('\n').slice(0, 2).join(' | ') });
});
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1.5, mobile: false });

const BLANK_SCAN = `(() => {
  const inkOf = (c) => {
    if (!c.width || !c.height) return null;
    let d;
    try { d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; } catch { return 'tainted'; }
    let ink = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) ink += 1;
    return Math.round((1000 * ink) / (d.length / 4)) / 10;
  };
  return [...document.querySelectorAll('.pdf__page')].map((p) => ({
    page: p.querySelector('.pdf__page-number')?.innerText.trim(),
    phase: [...p.classList].find((x) => x.startsWith('pdf__page--'))?.slice(10),
    ink: inkOf(p.querySelector('.pdf__canvas')),
  })).filter((r) => r.phase === 'done' && (r.ink === 0 || r.ink === 'tainted'));
})()`;

const report = {};
try {
  await nav(`${ORIGIN}/open`);
  report.swCleared = await evaluate(`(async () => {
    const rs = await navigator.serviceWorker?.getRegistrations() || [];
    await Promise.all(rs.map((r) => r.unregister()));
    const keys = (await caches?.keys()) || [];
    await Promise.all(keys.map((k) => caches.delete(k)));
    return { unregistered: rs.length, caches: keys.length };
  })()`);
  await nav(`${ORIGIN}/open`);

  // import through the real file input
  report.imported = await evaluate(`(async () => {
    const input = document.querySelector('#pdf-file-input');
    if (!input) return 'no file input';
    const bytes = Uint8Array.from(atob(${JSON.stringify(b64('test-1000p.pdf'))}), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'stress-1000p.pdf', { type: 'application/pdf' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    window.__t0 = performance.now();
    return 'dispatched';
  })()`);
  report.importToInfoMs = await wait(`document.querySelector('.screen__actions button')`, { label: 'import result panel', timeout: 120000 });
  report.importSummary = await evaluate(`(() => {
    const s = document.querySelector('.screen__actions')?.closest('section');
    return { text: (s?.innerText || '').replace(/\\s+/g, ' ').slice(0, 220), buttons: [...document.querySelectorAll('.screen__actions button')].map((b) => b.textContent.trim()) };
  })()`);
  await shot('16-prod-imported');
  report.openClick = await evaluate(`(() => { const b = document.querySelector('.screen__actions button'); if (!b) return null; b.click(); return b.textContent.trim().slice(0, 30); })()`);
  await wait(`location.pathname.includes('/workspace/')`, { label: 'workspace route', timeout: 30000 });
  report.route = await evaluate(`location.pathname`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'first paint', timeout: 90000 });
  await key('t', 'KeyT', 't');
  await sleep(600);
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

  phase = 'steady';
  report.churn = await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    const rail = document.querySelector('.pdf__thumbs');
    const max = Math.max(1, sc.scrollHeight - sc.clientHeight);
    for (let i = 0; i < 40; i += 1) {
      sc.scrollTo({ top: (i * 7919) % max });
      await new Promise((r) => setTimeout(r, 60));
      if (rail && i % 3 === 0) rail.scrollTo(0, (i * 21000) % rail.scrollHeight);
    }
    return { active: sc.dataset.activePage, status: document.querySelector('.pdf__status')?.innerText.replace(/\\s+/g, ' ') };
  })()`);
  await sleep(3000);
  report.exceptionsDuringSteady = exceptions.length;
  report.blank = await evaluate(BLANK_SCAN);
  report.phases = await evaluate(`[...document.querySelectorAll('.pdf__page')].reduce((a, p) => { const k = [...p.classList].find((x) => x.startsWith('pdf__page--')) || 'none'; a[k] = (a[k] || 0) + 1; return a; }, {})`);
  report.thumbs = await evaluate(`[...document.querySelectorAll('.pdf__thumb canvas')].reduce((a, c) => { const k = c.dataset.state || 'none'; a[k] = (a[k] || 0) + 1; return a; }, {})`);
  report.search = await evaluate(`document.querySelector('.pdf__search')?.innerText.replace(/\\s+/g, ' ').slice(0, 90) || null`);
  report.marks = await evaluate(`document.querySelectorAll('.pdf__mark').length`);
  await shot('16-prod-stress');

  // let the geometry measurement and the search run to completion, untouched
  phase = 'settle';
  await wait(`(() => { const s = (document.querySelector('.pdf__status')?.innerText || '').replace(/\\s+/g, ' '); return /geometry:/.test(s) && !s.includes(' / '); })()`, { label: 'geometry measurement finished', timeout: 120000 })
    .then((ms) => { report.geometryFinishedMs = ms; })
    .catch((e) => { report.geometryCached = String(e.message); });
  report.settledStatus = await evaluate(`document.querySelector('.pdf__status')?.innerText.replace(/\\s+/g, ' ')`);
  report.settledSearch = await evaluate(`document.querySelector('.pdf__search')?.innerText.replace(/\\s+/g, ' ').slice(0, 90) || null`);
  report.settledBlank = await evaluate(BLANK_SCAN);

  // reopen the same document from the library: a second worker lifecycle inside one page session
  phase = 'reopen';
  report.leftAt = await evaluate(`(() => { const sc = document.querySelector('.pdf__scroll'); return { active: sc?.dataset.activePage, top: Math.round(sc?.scrollTop || 0) }; })()`);
  report.reopenNav = await evaluate(`(() => {
    const a = [...document.querySelectorAll('a')].find((x) => /recent|history|السجل|الأخيرة/i.test((x.getAttribute('aria-label') || '') + x.textContent));
    if (!a) return null;
    a.click();
    return (a.getAttribute('aria-label') || a.textContent).trim().slice(0, 24);
  })()`);
  await sleep(1500);
  report.reopenPath1 = await evaluate(`({ path: location.pathname, rows: document.querySelectorAll('.list li').length })`);
  report.reopenCard = await evaluate(`(() => {
    const row = document.querySelector('.list li');
    if (!row) return null;
    const b = row.querySelector('button');
    if (!b) return null;
    b.click();
    return (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 30);
  })()`);
  await sleep(1200);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'reopen paint', timeout: 90000 });
  report.afterReopen = await evaluate(`(() => {
    const sc = document.querySelector('.pdf__scroll');
    return {
      path: location.pathname,
      done: document.querySelectorAll('.pdf__page--done').length,
      active: sc?.dataset.activePage,
      top: Math.round(sc?.scrollTop || 0),
      status: document.querySelector('.pdf__status')?.innerText.replace(/\\s+/g, ' '),
      blank: ${BLANK_SCAN}.length,
    };
  })()`);
  await sleep(2500);
} catch (err) {
  report.fatal = String(err?.message || err);
}
report.exceptionCount = exceptions.length;
report.workerDestroyed = exceptions.filter((e) => /Worker was destroyed/.test(e.message));
report.allExceptions = exceptions;
writeFileSync(join(OUT, 'report6.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
chrome.kill();
process.exit(0);
