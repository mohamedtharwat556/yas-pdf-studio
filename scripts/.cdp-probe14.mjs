// Scratch probe 14: (A) render-failure recovery with a real injected canvas failure,
// (B) frame rate + page-paint throughput while scrolling a 1000-page document at CPU throttling 1x/4x/6x.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.YAS_CDP_PORT || 9350);
const ORIGIN = process.env.YAS_ORIGIN || 'http://localhost:4173';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe14-'));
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
  const ws = new WebSocket(url); let id = 0; const pending = new Map(); const events = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') events.push(m.params.exceptionDetails?.exception?.description || m.params.text);
  });
  return new Promise((resolve) => ws.addEventListener('open', () => resolve({
    send: (method, params = {}) => new Promise((res, rej) => { const mid = (id += 1); pending.set(mid, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: mid, method, params })); }),
    events,
    close: () => ws.close(),
  })));
}
const cdp = await connect((await findPageTarget()).webSocketDebuggerUrl);
const send = (m, p) => cdp.send(m, p);
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page eval: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
};
const wait = async (expr, { timeout = 60000, label = 'condition' } = {}) => {
  const t0 = Date.now();
  for (;;) {
    if (await evaluate(`(async () => Boolean(${expr}))()`)) return Date.now() - t0;
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`);
    await sleep(120);
  }
};
const nav = async (url) => { await send('Page.navigate', { url }); await sleep(900); await wait(`document.readyState === 'complete'`, { label: 'load', timeout: 20000 }); };
const importPdf = async (file, name) => {
  await nav(`${ORIGIN}/open`);
  await evaluate(`(async () => {
    const input = document.querySelector('#pdf-file-input');
    const bytes = Uint8Array.from(atob(${JSON.stringify(b64(file))}), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], ${JSON.stringify(name)}, { type: 'application/pdf' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await wait(`document.querySelector('.screen__actions button')`, { label: 'import panel', timeout: 30000 });
  await evaluate(`document.querySelector('.screen__actions button').click()`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'first paint', timeout: 30000 });
};
const key = async (keyName, code) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code, windowsVirtualKeyCode: keyName.length === 1 ? keyName.toUpperCase().charCodeAt(0) : undefined });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code });
};

const report = { origin: ORIGIN };
try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  // Injected before any document exists: fail getContext only on the full-res canvas of an armed page slot.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__failPage = null;
    const __origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (...args) {
      const armed = window.__failPage;
      if (armed && this.classList.contains('pdf__canvas') && this.parentElement?.dataset?.page === String(armed)) return null;
      return __origGetContext.apply(this, args);
    };
  ` });
  await nav(`${ORIGIN}/open`);
  await evaluate(`(async () => { const rs = await navigator.serviceWorker?.getRegistrations() || []; await Promise.all(rs.map((r) => r.unregister())); return true; })()`);
  await nav(`${ORIGIN}/open`);

  report.renderer = await evaluate(`(() => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl');
    if (!gl) return null;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return { vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : null, renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null };
  })()`);

  // ---------- A. render failure -> visible error -> retry recovers ----------
  await importPdf('test-100p.pdf', 'retry-100p.pdf');
  await evaluate(`window.__failPage = 100`);
  await key('End', 'End');
  const errored = await wait(`document.querySelector('.pdf__page--error')`, { label: 'error phase', timeout: 30000 });
  report.retry = {
    errorAppearedAfterMs: errored,
    errorPage: await evaluate(`(() => {
      const el = document.querySelector('.pdf__page--error');
      if (!el) return null;
      const state = el.querySelector('.pdf__page-state--error');
      return {
        page: el.dataset.page,
        text: (state?.textContent || '').trim(),
        hasRetryButton: Boolean(el.querySelector('.pdf__retry')),
        canvasBackling: (() => { const c = el.querySelector('canvas'); return c ? [c.width, c.height] : null; })(),
        otherPagesDone: document.querySelectorAll('.pdf__page--done').length,
      };
    })()`),
  };
  const { data: errShot } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, '37-render-error-retry.png'), Buffer.from(errShot, 'base64'));

  await evaluate(`window.__failPage = null`);
  await evaluate(`document.querySelector('.pdf__page--error .pdf__retry').click()`);
  const recoveredMs = await wait(`document.querySelectorAll('.pdf__page--error').length === 0 && document.querySelector('.pdf__page[data-page="100"]')?.classList.contains('pdf__page--done')`, { label: 'retry recovery', timeout: 30000 });
  report.retry.recoveredAfterMs = recoveredMs;
  report.retry.afterRetry = await evaluate(`(() => {
    const el = document.querySelector('.pdf__page[data-page="100"]');
    const c = el.querySelector('canvas');
    let ink = null;
    if (c.width && c.height) {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) n += 1;
      ink = Math.round((10000 * n) / (d.length / 4)) / 100;
    }
    return { classes: el.className, backing: [c.width, c.height], inkPercent: ink, errorCount: document.querySelectorAll('.pdf__page--error').length };
  })()`);
  const { data: okShot } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, '38-retry-recovered.png'), Buffer.from(okShot, 'base64'));

  // ---------- B. frame rate + paint throughput while scrolling a 1000-page document ----------
  await importPdf('test-1000p.pdf', 'fps-1000p.pdf');
  await wait(`!(/geometry:\\s*[\\d,]+\\s*\\/\\s*[\\d,]+/.test(document.querySelector('.pdf__status')?.innerText || ''))`, { label: 'geometry sweep', timeout: 120000 });
  await sleep(2000);
  await wait(`!(/geometry:\\s*[\\d,]+\\s*\\/\\s*[\\d,]+/.test(document.querySelector('.pdf__status')?.innerText || ''))`, { label: 'geometry sweep quiet', timeout: 30000 });
  await evaluate(`document.querySelector('.pdf__scroll').scrollTop = 0`);
  await sleep(600);

  const churn = async (label, rate) => {
    await send('Emulation.setCPUThrottlingRate', { rate });
    await sleep(400);
    await evaluate(`(() => {
      window.__f = { ts: [performance.now()], on: true, done: 0 };
      const obs = new MutationObserver((records) => {
        for (const r of records) {
          const el = r.type === 'attributes' ? r.target : null;
          if (el && el.classList && el.classList.contains('pdf__page--done') && el.dataset.page) window.__f.done += 1;
        }
      });
      obs.observe(document.querySelector('.pdf__scroll'), { subtree: true, attributes: true, attributeFilter: ['class'] });
      window.__fObs = obs;
      const step = () => { if (!window.__f.on) return; window.__f.ts.push(performance.now()); requestAnimationFrame(step); };
      requestAnimationFrame(step);
      return true;
    })()`);
    const rail = { x: 720, y: 500 };
    const started = Date.now();
    for (let i = 0; i < 60; i += 1) {
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: rail.x, y: rail.y, deltaX: 0, deltaY: 300, deltaMode: 0 });
      await sleep(45);
    }
    const wall = Date.now() - started;
    const stats = await evaluate(`(() => {
      window.__f.on = false;
      window.__fObs?.disconnect();
      const ts = window.__f.ts;
      const gaps = [];
      for (let i = 1; i < ts.length; i += 1) gaps.push(ts[i] - ts[i - 1]);
      gaps.sort((a, b) => a - b);
      const pct = (p) => (gaps.length ? Math.round(10 * gaps[Math.min(gaps.length - 1, Math.floor(p * gaps.length))]) / 10 : null);
      const sc = document.querySelector('.pdf__scroll');
      const active = sc ? sc.dataset.activePage : null;
      return {
        frames: gaps.length,
        wallMs: ${wall},
        avgFps: Math.round((1000 * gaps.length) / (ts[ts.length - 1] - ts[0])),
        medianGap: pct(0.5),
        p95Gap: pct(0.95),
        maxGap: gaps.length ? Math.round(gaps[gaps.length - 1]) : null,
        framesOver50ms: gaps.filter((g) => g > 50).length,
        framesOver100ms: gaps.filter((g) => g > 100).length,
        pagesPainted: window.__f.done,
        scrollTop: Math.round(sc.scrollTop),
        activePage: active,
        slots: document.querySelectorAll('.pdf__page').length,
        blank: [...document.querySelectorAll('.pdf__page--done')].filter((el) => { const c = el.querySelector('canvas'); return !c.width || !c.height; }).length,
        status: (document.querySelector('.pdf__status')?.textContent || '').trim(),
      };
    })()`);
    report[label] = stats;
    return stats;
  };

  await churn('fpsRate1', 1);
  await evaluate(`document.querySelector('.pdf__scroll').scrollTop = 0`);
  await sleep(500);
  await churn('fpsRate4', 4);
  await evaluate(`document.querySelector('.pdf__scroll').scrollTop = 0`);
  await sleep(500);
  await churn('fpsRate6', 6);
  await send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await sleep(800);
  report.afterChurn = await evaluate(`(() => {
    const done = [...document.querySelectorAll('.pdf__page--done')];
    return {
      slots: document.querySelectorAll('.pdf__page').length,
      done: done.length,
      blank: done.filter((el) => { const c = el.querySelector('canvas'); return !c.width || !c.height; }).length,
      errors: document.querySelectorAll('.pdf__page--error').length,
    };
  })()`);
  const { data: churnShot } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, '39-fps-churn.png'), Buffer.from(churnShot, 'base64'));

  report.exceptionCount = cdp.events.length;
  report.exceptions = cdp.events.slice(0, 5);
} catch (err) {
  report.fatal = String(err?.message || err);
  report.exceptionCount = cdp.events.length;
  report.exceptions = cdp.events.slice(0, 5);
}
writeFileSync(join(OUT, 'report14.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
cdp.close();
chrome.kill();
process.exit(0);
