// Scratch probe 7: reading position persists per document (leave and reopen, and hard reload).
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9339;
const ORIGIN = 'http://localhost:4173';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe7-'));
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
const nav = async (url) => { await send('Page.navigate', { url }); await sleep(1200); await wait(`document.readyState === 'complete'`, { label: 'load', timeout: 15000 }); };
const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64')); return `${name}.png`; };

const exceptions = [];
cdp.on('Runtime.exceptionThrown', (p) => exceptions.push(String(p.exceptionDetails.exception?.description || p.exceptionDetails.text || '').split('\n')[0]));
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1.5, mobile: false });

const POSITION_ROW = `(async () => {
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open('yas-pdf-studio'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const tx = db.transaction('settings', 'readonly');
  const rows = await new Promise((resolve, reject) => { const req = tx.objectStore('settings').getAll(); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  return rows.filter((row) => String(row.key || '').startsWith('position:')).map((row) => ({ key: row.key, value: row.value }));
})()`;
const SNAPSHOT = `(() => {
  const sc = document.querySelector('.pdf__scroll');
  const active = sc ? Number(sc.dataset.activePage) : null;
  const top = sc ? Math.round(sc.scrollTop) : null;
  const shown = document.querySelector('.pdf__nav-field input')?.value ?? null;
  return { active, top, shown, done: document.querySelectorAll('.pdf__page--done').length };
})()`;

const report = {};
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
    const bytes = Uint8Array.from(atob(${JSON.stringify(b64('test-20p.pdf'))}), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'resume-20p.pdf', { type: 'application/pdf' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await wait(`document.querySelector('.screen__actions button')`, { label: 'import panel', timeout: 60000 });
  await evaluate(`document.querySelector('.screen__actions button').click()`);
  await wait(`location.pathname.includes('/workspace/')`, { label: 'workspace', timeout: 30000 });
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'first paint', timeout: 60000 });
  report.freshOpen = await evaluate(SNAPSHOT);
  report.positionsAfterFreshOpen = await evaluate(POSITION_ROW);

  // jump to page 14 and let the debounce settle
  await evaluate(`(() => {
    const input = document.querySelector('.pdf__nav-field input');
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    setter.call(input, '14');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    return true;
  })()`);
  await sleep(1800);
  report.leftAt = await evaluate(SNAPSHOT);
  await shot('17-resume-left');
  report.storedRow = await evaluate(POSITION_ROW);

  // leave through the app and come back: same page session
  await evaluate(`(() => { const a = [...document.querySelectorAll('a')].find((x) => /recent|السجل/i.test((x.getAttribute('aria-label') || '') + x.textContent)); if (a) a.click(); return Boolean(a); })()`);
  await sleep(1200);
  report.recentRows = await evaluate(`document.querySelectorAll('.list li').length`);
  await evaluate(`(() => { const row = document.querySelector('.list li'); const b = row && row.querySelector('button'); if (b) b.click(); return Boolean(b); })()`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'reopen paint', timeout: 60000 });
  await sleep(1200);
  report.afterReopen = await evaluate(SNAPSHOT);
  await shot('18-resume-after-reopen');

  // hard reload of the same route
  const wsPath = await evaluate(`location.pathname`);
  await nav(`${ORIGIN}${wsPath}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'reload paint', timeout: 60000 });
  await sleep(1200);
  report.afterReload = await evaluate(SNAPSHOT);

  // scrolling back to the very top must be remembered too, not treated as "no position"
  await evaluate(`document.querySelector('.pdf__scroll').scrollTo(0, 0)`);
  await sleep(1600);
  report.afterTopScroll = await evaluate(SNAPSHOT);
  report.topStored = await evaluate(POSITION_ROW);
  await nav(`${ORIGIN}${wsPath}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'reload paint 2', timeout: 60000 });
  await sleep(1000);
  report.afterTopReload = await evaluate(SNAPSHOT);

  // delete the document: its position must go with it
  const LIBRARY_ROW = `(async () => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('yas-pdf-studio'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const tx = db.transaction(['documents', 'settings'], 'readonly');
    const all = (name) => new Promise((resolve, reject) => { const req = tx.objectStore(name).getAll(); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
    const [docs, settings] = await Promise.all([all('documents'), all('settings')]);
    return { documents: docs.map((d) => d.id), settingsKeys: settings.map((s) => s.key) };
  })()`;
  report.deleteDone = await evaluate(`(async () => {
    const a = [...document.querySelectorAll('a')].find((x) => /recent|السجل/i.test((x.getAttribute('aria-label') || '') + x.textContent));
    if (a) a.click();
    await new Promise((r) => setTimeout(r, 1200));
    const row = document.querySelector('.list li');
    if (!row) return 'no row';
    const trash = [...row.querySelectorAll('button')].find((b) => /delete|حذف/i.test((b.getAttribute('aria-label') || '') + b.textContent));
    if (!trash) return 'no delete button';
    trash.click();
    await new Promise((r) => setTimeout(r, 400));
    const confirm = [...document.querySelectorAll('.list li button')].find((b) => /delete|حذف/i.test(b.textContent) && !/cancel|إلغاء/i.test(b.textContent));
    if (!confirm) return 'no confirm button';
    confirm.click();
    await new Promise((r) => setTimeout(r, 1500));
    return { clicked: confirm.textContent.trim().slice(0, 20), rowsLeft: document.querySelectorAll('.list li').length, empty: Boolean(document.querySelector('.empty, [class*="empty"]')) };
  })()`);
  report.afterDeleteLibrary = await evaluate(LIBRARY_ROW);
  report.positionsAfterDelete = await evaluate(POSITION_ROW);
} catch (err) {
  report.fatal = String(err?.message || err);
}
report.exceptionCount = exceptions.length;
report.exceptions = exceptions;
writeFileSync(join(OUT, 'report7.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
chrome.kill();
process.exit(0);
