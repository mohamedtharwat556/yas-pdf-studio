// Scratch probe 8: reading position on the 1000-page document (leave, reopen, hard reload) in the
// same run that measures geometry, so the resume has to survive a layout that keeps growing.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.YAS_CDP_PORT || 9341);
const ORIGIN = process.env.YAS_ORIGIN || 'http://localhost:4173';
const FILE = process.env.YAS_PDF || 'test-1000p.pdf';
const TARGET = Number(process.env.YAS_PAGE || 700);
const TAG = process.env.YAS_TAG || 'prod';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe8-'));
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
const wait = async (expr, { timeout = 90000, label = 'condition' } = {}) => { const t0 = Date.now(); for (;;) { if (await evaluate(`(async () => Boolean(${expr}))()`)) return Date.now() - t0; if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`); await sleep(200); } };
const nav = async (url) => { await send('Page.navigate', { url }); await sleep(1200); await wait(`document.readyState === 'complete'`, { label: 'load', timeout: 20000 }); };
const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64')); return `${name}.png`; };

const exceptions = [];
cdp.on('Runtime.exceptionThrown', (p) => exceptions.push(String(p.exceptionDetails.exception?.description || p.exceptionDetails.text || '').split('\n')[0]));
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1.5, mobile: false });

const POSITION_ROW = `(async () => {
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open('yas-pdf-studio'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const tx = db.transaction('settings', 'readonly');
  const rows = await new Promise((resolve, reject) => { const req = tx.objectStore('settings').getAll(); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  return rows.filter((row) => String(row.key || '').startsWith('position:')).map((row) => row.value);
})()`;
const SNAPSHOT = `(() => {
  const sc = document.querySelector('.pdf__scroll');
  return {
    active: sc ? Number(sc.dataset.activePage) : null,
    top: sc ? Math.round(sc.scrollTop) : null,
    shown: document.querySelector('.pdf__nav-field input')?.value ?? null,
    done: document.querySelectorAll('.pdf__page--done').length,
    status: (document.querySelector('.pdf__status')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 120),
  };
})()`;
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
    css: p.querySelector('.pdf__canvas') ? [p.querySelector('.pdf__canvas').width, p.querySelector('.pdf__canvas').height] : null,
  })).filter((r) => r.phase === 'done' && (r.ink === 0 || r.ink === 'tainted'));
})()`;
const IMPORT = `(async () => {
  const input = document.querySelector('#pdf-file-input');
  const bytes = Uint8Array.from(atob(${JSON.stringify(b64(FILE))}), (c) => c.charCodeAt(0));
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], 'resume-${TARGET}p.pdf', { type: 'application/pdf' }));
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`;
const JUMP = `(async () => {
  const input = document.querySelector('.pdf__nav-field input');
  const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
  setter.call(input, '${TARGET}');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  return true;
})()`;
const LEAVE_AND_REOPEN = `(async () => {
  const a = [...document.querySelectorAll('a')].find((x) => /recent|السجل/i.test((x.getAttribute('aria-label') || '') + x.textContent));
  if (!a) return 'no recent link';
  a.click();
  await new Promise((r) => setTimeout(r, 1200));
  const row = document.querySelector('.list li');
  if (!row) return 'no row';
  row.querySelector('button')?.click();
  return true;
})()`;

const report = { origin: ORIGIN, file: FILE, targetPage: TARGET };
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
  await evaluate(IMPORT);
  await wait(`document.querySelector('.screen__actions button')`, { label: 'import panel', timeout: 90000 });
  await evaluate(`document.querySelector('.screen__actions button').click()`);
  await wait(`location.pathname.includes('/workspace/')`, { label: 'workspace', timeout: 60000 });
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'first paint', timeout: 90000 });
  report.freshOpen = await evaluate(SNAPSHOT);
  report.positionsAfterFreshOpen = await evaluate(POSITION_ROW);

  // geometry has to finish before a far jump is meaningful: while measuring, the stack is still growing
  report.measureMs = await wait(
    `!(/geometry:\\s*[\\d,]+\\s*\\/\\s*[\\d,]+/.test(document.querySelector('.pdf__status')?.innerText || ''))`,
    { label: 'geometry complete', timeout: 120000 }
  );
  report.settledBeforeJump = await evaluate(SNAPSHOT);

  await evaluate(JUMP);
  await wait(`Number(document.querySelector('.pdf__nav-field input')?.value) === ${TARGET}`, { label: 'jump applied', timeout: 60000 });
  await sleep(3000);
  report.leftAt = await evaluate(SNAPSHOT);
  report.leftBlank = await evaluate(BLANK_SCAN);
  await shot(`19-${TAG}-stress-left`);
  report.storedRow = await evaluate(POSITION_ROW);

  // leave through the app and reopen the same document
  report.reopenNav = await evaluate(LEAVE_AND_REOPEN);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'reopen paint', timeout: 90000 });
  // sample the landing so the trajectory is visible: does it climb, stall, or arrive and fall back?
  report.reopenTrajectory = [];
  for (let i = 0; i < 24; i += 1) {
    report.reopenTrajectory.push(await evaluate(`(() => {
      const sc = document.querySelector('.pdf__scroll');
      return [Math.round(performance.now() / 100) / 10, sc ? Number(sc.dataset.activePage) : null, sc ? Math.round(sc.scrollTop) : null, sc ? Math.round(sc.scrollHeight) : null, sc ? sc.clientHeight : null, (document.querySelector('.pdf__status')?.innerText || '').replace(/\\s+/g, ' ').slice(-40)];
    })()`));
    await sleep(400);
  }
  await sleep(1500);
  report.afterReopen = await evaluate(SNAPSHOT);
  report.storedAfterReopen = await evaluate(POSITION_ROW);
  report.reopenBlank = await evaluate(BLANK_SCAN);
  await shot(`20-${TAG}-resume-reopen`);

  // hard reload of the workspace route
  const wsPath = await evaluate(`location.pathname`);
  await nav(`${ORIGIN}${wsPath}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'reload paint', timeout: 90000 });
  await sleep(3500);
  report.afterReload = await evaluate(SNAPSHOT);
  report.reloadBlank = await evaluate(BLANK_SCAN);
  await shot(`21-${TAG}-resume-reload`);
  report.stillStored = await evaluate(POSITION_ROW);
} catch (err) {
  report.fatal = String(err?.message || err);
}
report.exceptionCount = exceptions.length;
report.exceptions = exceptions;
writeFileSync(join(OUT, `report8-${TAG}.json`), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
chrome.kill();
process.exit(0);
