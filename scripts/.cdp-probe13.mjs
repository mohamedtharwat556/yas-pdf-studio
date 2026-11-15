// Scratch probe 13: are the thumbnail rail items really painted? Geometry, state and ink per item.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.YAS_CDP_PORT || 9349);
const ORIGIN = process.env.YAS_ORIGIN || 'http://localhost:4173';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe13-'));
mkdirSync(OUT, { recursive: true });
const b64 = readFileSync(join(process.cwd(), 'test-files', 'test-100p.pdf')).toString('base64');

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
  const ws = new WebSocket(url); let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } });
  return new Promise((resolve) => ws.addEventListener('open', () => resolve({
    send: (method, params = {}) => new Promise((res, rej) => { const mid = (id += 1); pending.set(mid, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: mid, method, params })); }),
    close: () => ws.close(),
  })));
}
const cdp = await connect((await findPageTarget()).webSocketDebuggerUrl);
const send = (m, p) => cdp.send(m, p);
const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(`page eval: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`); return r.result.value; };
const wait = async (expr, { timeout = 60000, label = 'condition' } = {}) => { const t0 = Date.now(); for (;;) { if (await evaluate(`(async () => Boolean(${expr}))()`)) return Date.now() - t0; if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`); await sleep(150); } };
const nav = async (url) => { await send('Page.navigate', { url }); await sleep(900); await wait(`document.readyState === 'complete'`, { label: 'load', timeout: 20000 }); };

const report = {};
try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await nav(`${ORIGIN}/open`);
  await evaluate(`(async () => { const rs = await navigator.serviceWorker?.getRegistrations() || []; await Promise.all(rs.map((r) => r.unregister())); return true; })()`);
  await nav(`${ORIGIN}/open`);
  await evaluate(`(async () => {
    const input = document.querySelector('#pdf-file-input');
    const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'thumbs-ink.pdf', { type: 'application/pdf' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await wait(`document.querySelector('.screen__actions button')`, { label: 'import panel' });
  await evaluate(`document.querySelector('.screen__actions button').click()`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'first paint' });
  await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /thumbnail/i.test(x.getAttribute('title') || '')); if (b) b.click(); return Boolean(b); })()`);
  await wait(`document.querySelectorAll('.pdf__thumb').length > 0`, { label: 'rail', timeout: 20000 });
  await sleep(2500);
  report.rail = await evaluate(`(() => {
    const rail = document.querySelector('.pdf__thumbs');
    const items = [...rail.querySelectorAll('.pdf__thumb')];
    const inkOf = (c) => {
      if (!c.width || !c.height) return null;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let ink = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) ink += 1;
      return Math.round((10000 * ink) / (d.length / 4)) / 100;
    };
    const first = items.slice(0, 4).map((el) => {
      const c = el.querySelector('canvas');
      return {
        page: el.dataset.page,
        cssHeight: Math.round(el.getBoundingClientRect().height),
        cssWidth: Math.round(el.getBoundingClientRect().width),
        state: c?.dataset.state || null,
        backing: c ? [c.width, c.height] : null,
        styleBox: c ? [c.style.width, c.style.height] : null,
        inkPercent: c ? inkOf(c) : null,
      };
    });
    const ready = items.filter((el) => el.querySelector('canvas')?.dataset.state === 'ready');
    const painted = ready.filter((el) => inkOf(el.querySelector('canvas')) > 0.05);
    return {
      railBox: (() => { const r = rail.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })(),
      railScrollHeight: rail.scrollHeight,
      items: items.length,
      ready: ready.length,
      withInk: painted.length,
      first,
    };
  })()`);
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 120, y: 200, width: 220, height: 700, scale: 1 } });
  writeFileSync(join(OUT, '36-thumbs-rail-crop.png'), Buffer.from(data, 'base64'));
} catch (err) {
  report.fatal = String(err?.message || err);
}
writeFileSync(join(OUT, 'report13.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
chrome.kill();
process.exit(0);
