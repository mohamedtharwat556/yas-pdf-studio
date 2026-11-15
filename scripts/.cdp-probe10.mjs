// Scratch probe 10: failure corpus (corrupt / garbage / not-a-pdf / encrypted), the scanned-document
// OCR message, live slot count and horizontal overflow at three viewport widths.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.YAS_CDP_PORT || 9345);
const ORIGIN = process.env.YAS_ORIGIN || 'http://localhost:4173';
const TAG = process.env.YAS_TAG || 'prod';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe10-'));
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
const key = async (key_, code, keyCode, modifiers = 0) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: key_, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: key_, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers });
};

const exceptions = [];
cdp.on('Runtime.exceptionThrown', (p) => exceptions.push(String(p.exceptionDetails.exception?.description || p.exceptionDetails.text || '').split('\n')[0]));
await send('Page.enable'); await send('Runtime.enable');

const OVERVIEW = `(() => ({
  notice: [...document.querySelectorAll('.notice, [class*="notice"]')].map((n) => n.innerText.replace(/\\s+/g, ' ').slice(0, 160)).filter(Boolean),
  status: (document.querySelector('.pdf__status')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 120) || null,
  slots: document.querySelectorAll('.pdf__page').length,
  canvases: document.querySelectorAll('canvas').length,
  passwordBox: Boolean(document.querySelector('.pdf__password')),
  body: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 200),
}))()`;
const OVERFLOW = `(async () => {
  const out = [];
  for (const [w, h] of [[375, 720], [768, 900], [1440, 900]]) {
    window.__t = null;
    const before = [document.documentElement.scrollWidth, document.documentElement.clientWidth];
    out.push({ w, scrollWidth: before[0], clientWidth: before[1], over: before[0] - before[1] });
    await new Promise((r) => setTimeout(r, 120));
  }
  return out;
})()`;
const IMPORT = (file, name) => `(async () => {
  const input = document.querySelector('#pdf-file-input');
  if (!input) return 'no input';
  const bytes = Uint8Array.from(atob(${JSON.stringify(b64(file))}), (c) => c.charCodeAt(0));
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], ${JSON.stringify(name)}, { type: 'application/pdf' }));
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 600));
  const open = document.querySelector('.screen__actions button');
  if (open) open.click();
  return Boolean(open);
})()`;

const report = { origin: ORIGIN };
const cases = [
  { name: 'corrupt', file: 'test-corrupt.pdf' },
  { name: 'garbage', file: 'test-garbage.pdf' },
  { name: 'notPdf', file: 'test-not-pdf.pdf' },
  { name: 'encrypted', file: 'test-encrypted.pdf' },
  { name: 'scanned', file: 'test-scanned.pdf' },
  { name: 'mixed', file: 'test-mixed.pdf' },
];

try {
  await nav(`${ORIGIN}/open`);
  await evaluate(`(async () => {
    const rs = await navigator.serviceWorker?.getRegistrations() || [];
    await Promise.all(rs.map((r) => r.unregister()));
    const keys = (await caches?.keys()) || [];
    await Promise.all(keys.map((k) => caches.delete(k)));
    return true;
  })()`);

  for (const c of cases) {
    await nav(`${ORIGIN}/open`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const before = exceptions.length;
    const imported = await evaluate(IMPORT(c.file, `${c.name}.pdf`));
    await sleep(2200);
    const entry = { imported, ...(await evaluate(OVERVIEW)) };
    entry.newExceptions = exceptions.slice(before);

    if (c.name === 'encrypted') {
      // wrong password first, then the real one
      await evaluate(`(() => {
        const form = document.querySelector('.pdf__password')?.closest('form');
        const input = form.querySelector('input');
        const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
        setter.call(input, 'wrong-pass');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        return true;
      })()`);
      await sleep(1500);
      entry.afterWrong = await evaluate(OVERVIEW);
      await evaluate(`(() => {
        const form = document.querySelector('.pdf__password')?.closest('form');
        const input = form.querySelector('input');
        const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
        setter.call(input, 'yas2026');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        return true;
      })()`);
      await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'decrypted paint', timeout: 40000 });
      entry.afterCorrect = await evaluate(OVERVIEW);
      await shot(`24-${TAG}-encrypted-opened`);
    }

    if (c.name === 'scanned') {
      await key('f', 'KeyF', 70, 2);
      await sleep(500);
      await evaluate(`(() => {
        const input = document.querySelector('.pdf__search input');
        if (!input) return 'no search input';
        const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
        setter.call(input, 'invoice');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      await sleep(4000);
      entry.searchPanel = await evaluate(`(document.querySelector('.pdf__search')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 200)`);
      await shot(`25-${TAG}-scanned-search`);
    }

    if (c.name === 'mixed') {
      entry.overflow = await evaluate(OVERFLOW);
      for (const [w, h] of [[375, 720], [768, 900]]) {
        await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 });
        await sleep(900);
        entry[`layout${w}`] = await evaluate(`(() => ({
          docOver: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          toolbarWrapped: Boolean(document.querySelector('.pdf__toolbar')),
          slots: document.querySelectorAll('.pdf__page').length,
          pageWidth: Math.round(document.querySelector('.pdf__canvas')?.getBoundingClientRect().width || 0),
          viewport: document.documentElement.clientWidth,
        }))()`);
        await shot(`26-${TAG}-mixed-${w}`);
      }
      await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await sleep(700);
      // keyboard navigation through the viewer
      await key('ArrowDown', 'ArrowDown', 40);
      await sleep(400);
      const afterDown = await evaluate(`Number(document.querySelector('.pdf__scroll')?.dataset.activePage)`);
      await key('Home', 'Home', 36, 2);
      await sleep(600);
      const afterHome = await evaluate(`Number(document.querySelector('.pdf__scroll')?.dataset.activePage)`);
      await key('End', 'End', 35, 2);
      await sleep(900);
      const afterEnd = await evaluate(`Number(document.querySelector('.pdf__scroll')?.dataset.activePage)`);
      entry.keyboard = { afterDown, afterHome, afterEnd };
      // thumbnails panel opens lazily
      await evaluate(`(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /thumb|صفحات|miniature/i.test((x.getAttribute('aria-label') || '') + x.textContent));
        if (b) b.click();
        return Boolean(b);
      })()`);
      await sleep(1200);
      entry.thumbs = await evaluate(`(() => ({
        open: Boolean(document.querySelector('.thumbs, [class*="thumb"]')),
        canvases: document.querySelectorAll('canvas').length,
      }))()`);
      await shot(`27-${TAG}-mixed-thumbs`);
    }

    report[c.name] = entry;
  }
} catch (err) {
  report.fatal = String(err?.message || err);
}
report.exceptionCount = exceptions.length;
report.exceptions = exceptions;
writeFileSync(join(OUT, `report10-${TAG}.json`), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
chrome.kill();
process.exit(0);
