// Scratch probe 12: Arabic RTL reading path and offline reading with the service worker installed.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.YAS_CDP_PORT || 9347);
const ORIGIN = process.env.YAS_ORIGIN || 'http://localhost:4173';
const TAG = process.env.YAS_TAG || 'prod';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe12-'));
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
async function press(key, modifiers = 0) {
  const named = { ArrowRight: 39, ArrowLeft: 37, Home: 36, End: 35 };
  const vk = named[key] || key.toUpperCase().charCodeAt(0);
  const code = named[key] ? key : `Key${key.toUpperCase()}`;
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  if (key.length === 1) await send('Input.dispatchKeyEvent', { type: 'char', key, text: key, code, windowsVirtualKeyCode: vk });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  await sleep(350);
}

const exceptions = [];
cdp.on('Runtime.exceptionThrown', (p) => exceptions.push(String(p.exceptionDetails.exception?.description || p.exceptionDetails.text || '').split('\n')[0]));
await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');

const RTL_STATE = `(() => ({
  dir: document.documentElement.dir,
  lang: document.documentElement.lang,
  docOver: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  railOver: (() => { const s = document.querySelector('.pdf__scroll'); return s ? s.scrollWidth - s.clientWidth : null; })(),
  active: Number(document.querySelector('.pdf__scroll')?.dataset.activePage || 0),
  slots: document.querySelectorAll('.pdf__page').length,
  pageLeft: Math.round(document.querySelector('.pdf__canvas')?.getBoundingClientRect().left || 0),
  viewport: document.documentElement.clientWidth,
  heading: (document.querySelector('.pdf__status')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 90),
}))()`;

const report = { origin: ORIGIN };
try {
  await nav(`${ORIGIN}/open`);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  // switch the interface to Arabic before importing, so the whole reading path runs in RTL
  report.langToggle = await evaluate(`(() => {
    const b = [...document.querySelectorAll('header button, button')].find((x) => x.textContent.trim() === 'ع');
    if (!b) return 'no language button';
    b.click();
    return true;
  })()`);
  await sleep(600);
  report.rtlChrome = await evaluate(`({ dir: document.documentElement.dir, lang: document.documentElement.lang })`);

  await evaluate(`(async () => {
    const input = document.querySelector('#pdf-file-input');
    const bytes = Uint8Array.from(atob(${JSON.stringify(b64('test-100p.pdf'))}), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'rtl-100p.pdf', { type: 'application/pdf' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 700));
    const open = document.querySelector('.screen__actions button');
    if (open) open.click();
    return Boolean(open);
  })()`);
  await wait(`location.pathname.includes('/workspace/')`, { label: 'workspace (rtl)', timeout: 30000 });
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'first paint (rtl)' });
  report.rtlOpen = await evaluate(RTL_STATE);

  // in RTL the forward page key is ArrowLeft
  await evaluate(`document.querySelector('.pdf__scroll').focus()`);
  await press('ArrowLeft');
  report.rtlForward = (await evaluate(RTL_STATE)).active;
  await press('ArrowRight');
  report.rtlBack = (await evaluate(RTL_STATE)).active;

  // reading position has to survive a reload in RTL too
  await evaluate(`(() => {
    const input = document.querySelector('.pdf__nav-field input');
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    setter.call(input, '60');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    return true;
  })()`);
  await sleep(2000);
  report.rtlLeftAt = await evaluate(RTL_STATE);
  await shot(`32-${TAG}-rtl-page60`);
  const wsPath = await evaluate(`location.pathname`);
  await nav(`${ORIGIN}${wsPath}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'reload paint (rtl)' });
  await sleep(2500);
  report.rtlAfterReload = await evaluate(RTL_STATE);
  report.rtlStored = await evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('yas-pdf-studio'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const tx = db.transaction('settings', 'readonly');
    const rows = await new Promise((resolve, reject) => { const req = tx.objectStore('settings').getAll(); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
    return rows.filter((row) => String(row.key || '').startsWith('position:')).map((row) => row.value);
  })()`);

  // narrow RTL viewport must not scroll sideways
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 2, mobile: true });
  await sleep(1400);
  report.rtlNarrow = await evaluate(RTL_STATE);
  await shot(`33-${TAG}-rtl-narrow`);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(900);

  // install the service worker, then cut the network and reopen the same document
  report.sw = await evaluate(`(async () => {
    if (!('serviceWorker' in navigator)) return 'no service worker';
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    const entries = [];
    for (const name of keys) {
      const cache = await caches.open(name);
      entries.push({ name, count: (await cache.keys()).length });
    }
    return { scope: reg.scope, cacheNames: keys, entries };
  })()`);
  await nav(`${ORIGIN}${wsPath}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'online paint before offline' });
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await sleep(400);
  const beforeOffline = exceptions.length;
  await nav(`${ORIGIN}${wsPath}`);
  report.offlinePaintMs = await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'offline paint', timeout: 40000 });
  await sleep(1500);
  report.offline = {
    ...(await evaluate(RTL_STATE)),
    onLine: await evaluate(`navigator.onLine`),
    url: await evaluate(`location.pathname`),
    notices: await evaluate(`[...document.querySelectorAll('.notice')].map((n) => n.innerText.replace(/\\s+/g, ' ').slice(0, 110))`),
    resumeActive: await evaluate(`Number(document.querySelector('.pdf__scroll')?.dataset.activePage || 0)`),
  };
  await shot(`34-${TAG}-offline-workspace`);
  report.offlineNewExceptions = exceptions.slice(beforeOffline);

  // the shell must also serve a different route while offline
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await nav(`${ORIGIN}/recent`);
  await sleep(1200);
  report.offlineRecent = {
    loaded: await evaluate(`Boolean(document.querySelector('.list, .empty, [class*="empty"]'))`),
    rows: await evaluate(`document.querySelectorAll('.list li').length`),
    title: await evaluate(`document.title`),
  };
  await shot(`35-${TAG}-offline-recent`);
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
} catch (err) {
  report.fatal = String(err?.message || err);
}
report.exceptionCount = exceptions.length;
report.exceptions = exceptions;
writeFileSync(join(OUT, `report12-${TAG}.json`), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
chrome.kill();
process.exit(0);
