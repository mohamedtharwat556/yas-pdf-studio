// Scratch probe 4: stress the shared page-proxy lease (rapid jumps + thumbnails + search at once)
// and look for "Worker was destroyed" exceptions or sized-but-blank canvases.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9336;
const ORIGIN = 'http://localhost:5199';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe4-'));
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
const clickAt = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); };

const exceptions = [];
await send('Page.enable'); await send('Runtime.enable');
cdp.on('Runtime.exceptionThrown', (p) => exceptions.push({ message: (p.exceptionDetails.exception?.description || p.exceptionDetails.text || '').split('\n')[0] }));
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1.5, mobile: false });

const RECORDER = `(() => {
  window.__sig = { unhandled: [], error: [] };
  window.addEventListener('unhandledrejection', (e) => window.__sig.unhandled.push(String(e.reason?.message || e.reason).split('\\n')[0]));
  window.addEventListener('error', (e) => window.__sig.error.push(String(e.message)));
  return true;
})()`;

const BLANK_SCAN = `(() => {
  const inkOf = (c) => {
    if (!c.width || !c.height) return null;
    const g = c.getContext('2d');
    let d;
    try { d = g.getImageData(0, 0, c.width, c.height).data; } catch { return 'tainted'; }
    let ink = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) ink += 1;
    return Math.round((1000 * ink) / (d.length / 4)) / 10;
  };
  return [...document.querySelectorAll('.pdf__page')].map((p) => ({
    page: p.querySelector('.pdf__page-number')?.innerText.trim(),
    phase: [...p.classList].find((x) => x.startsWith('pdf__page--'))?.slice(10),
    ink: inkOf(p.querySelector('.pdf__canvas')),
    w: p.querySelector('.pdf__canvas')?.width || 0,
  })).filter((r) => r.phase === 'done' && (r.ink === 0 || r.ink === 'tainted'));
})()`;

const report = {};
try {
  await nav(`${ORIGIN}/open`);
  const ids = await evaluate(`(async () => {
    const m = await import('/src/services/db/documents.js');
    const load = async (name, b) => { const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0)); return (await m.addDocument(new File([bytes], name, { type: 'application/pdf' }))).id; };
    return { p1000: await load('test-1000p.pdf', ${JSON.stringify(b64('test-1000p.pdf'))}) };
  })()`);

  await nav(`${ORIGIN}/workspace/${ids.p1000}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '1000p first paint' });
  report.statusBefore = await evaluate(`document.querySelector('.pdf__status')?.innerText.replace(/\\s+/g, ' ') || null`);
  await wait(`document.querySelector('.pdf__status')?.innerText.toLowerCase().includes('cached')`, { label: 'geometry cached', timeout: 90000 })
    .then((ms) => { report.geometryCachedMs = ms; })
    .catch((e) => { report.geometryCached = String(e.message); });
  await evaluate(RECORDER);

  // thumbnails open, so the rail and the visible pages fight for the same proxies
  await key('t', 'KeyT', 't');
  await sleep(600);

  // hammer: far jumps, tiny steps and thumbnail picks interleaved, ~90 s of churn
  report.stress = await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    const rail = document.querySelector('.pdf__thumbs');
    const input = document.querySelector('.pdf__nav-field input');
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    const jump = (v) => { setter.call(input, String(v)); input.dispatchEvent(new Event('input', { bubbles: true })); input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); };
    const targets = [900, 3, 450, 12, 777, 210, 999, 1, 500, 260, 888, 44, 601, 7, 350, 950];
    let ticks = 0;
    for (const page of targets) {
      jump(page);
      await new Promise((r) => setTimeout(r, 120));
      sc.scrollBy(0, 1200);
      await new Promise((r) => setTimeout(r, 90));
      if (rail) { rail.scrollTo(0, (ticks * 37000) % rail.scrollHeight); }
      const thumb = rail ? rail.querySelector('.pdf__thumb[data-page="' + page + '"]') : null;
      if (thumb) thumb.click();
      await new Promise((r) => setTimeout(r, 110));
      sc.scrollBy(0, -2000);
      await new Promise((r) => setTimeout(r, 90));
      ticks += 1;
    }
    return { iterations: ticks, active: sc.dataset.activePage };
  })()`);

  // search runs getTextContent over every page while the visible pages keep repainting
  await evaluate(`(() => {
    const s = document.querySelector('.pdf__search input[type="search"], .pdf__search input');
    if (!s) return 'no search field';
    const setter = Object.getOwnPropertyDescriptor(s.constructor.prototype, 'value').set;
    setter.call(s, 'page'); s.dispatchEvent(new Event('input', { bubbles: true }));
    s.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    return 'submitted';
  })()`);
  await wait(`document.querySelectorAll('.pdf__mark').length > 0`, { label: 'search marks', timeout: 60000 }).catch((e) => { report.searchWait = String(e.message); });
  await sleep(4000);
  report.search = await evaluate(`(() => ({ marks: document.querySelectorAll('.pdf__mark').length, summary: document.querySelector('.pdf__search')?.innerText.replace(/\\s+/g, ' ').slice(0, 80) }))()`);

  // keep scrolling during the search so renders, thumbnails and text extraction overlap
  report.stress2 = await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    for (let i = 0; i < 30; i += 1) { sc.scrollBy(0, i % 3 === 0 ? 2600 : -1400); await new Promise((r) => setTimeout(r, 100)); }
    return { active: sc.dataset.activePage, done: document.querySelectorAll('.pdf__page--done').length };
  })()`);
  await sleep(2500);

  report.blankDoneCanvases = await evaluate(BLANK_SCAN);
  report.failedCanvases = await evaluate(`[...document.querySelectorAll('.pdf__page--error')].map((p) => p.innerText.replace(/\\s+/g, ' ').slice(0, 90))`);
  report.phaseCounts = await evaluate(`[...document.querySelectorAll('.pdf__page')].reduce((a, p) => { const k = [...p.classList].find((x) => x.startsWith('pdf__page--')) || 'none'; a[k] = (a[k] || 0) + 1; return a; }, {})`);
  report.thumbStates = await evaluate(`[...document.querySelectorAll('.pdf__thumb canvas')].reduce((a, c) => { const k = c.dataset.state || 'none'; a[k] = (a[k] || 0) + 1; return a; }, {})`);
  await shot('15-stress-after');

  // leave through the app's own exit control, mid-flight, so the page-side recorder survives the route change
  report.exitSpike = await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    for (let i = 0; i < 4; i += 1) { sc.scrollTo({ top: 20000 + i * 60000 }); await new Promise((r) => setTimeout(r, 60)); }
    return true;
  })()`);
  const exitBtn = await evaluate(`(() => {
    const b = [...document.querySelectorAll('button, a')].find((x) => /خروج|exit|مكتبة|library|home/i.test((x.getAttribute('aria-label') || '') + x.textContent));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), label: (b.getAttribute('aria-label') || b.textContent).trim().slice(0, 30) };
  })()`);
  if (exitBtn) await clickAt(exitBtn.x, exitBtn.y);
  await sleep(3000);
  report.teardown = { button: exitBtn, path: await evaluate(`location.pathname`) };
  report.signals = await evaluate(`window.__sig ? { unhandled: window.__sig.unhandled, error: window.__sig.error } : 'recorder lost'`);
  report.teardownWorkerDestroyed = exceptions.filter((e) => /Worker was destroyed/i.test(e.message)).length;
  await nav(`${ORIGIN}/workspace/${ids.p1000}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'reopen paint' });
  report.reopenBlank = await evaluate(BLANK_SCAN);
  await sleep(1500);
} catch (err) {
  report.fatal = String(err?.message || err);
}
report.workerDestroyedCount = exceptions.filter((e) => /Worker was destroyed/i.test(e.message)).length;
report.pageProxyErrors = exceptions.filter((e) => /no page proxy|Transport is destroyed|set page cache/i.test(e.message)).length;
report.cdpExceptions = exceptions;
writeFileSync(join(OUT, 'report4.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
chrome.kill();
process.exit(0);
