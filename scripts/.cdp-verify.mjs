// Scratch verification driver: launches real Chrome (visible surface, so rAF and IntersectionObserver work),
// drives the app over the DevTools protocol, captures screenshots and measurements. Deleted after use.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9333;
const ORIGIN = 'http://localhost:5199';
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-verify-'));
mkdirSync(OUT, { recursive: true });

const b64 = (name) => readFileSync(join(process.cwd(), 'test-files', name)).toString('base64');

const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  '--remote-allow-origins=*',
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-features=Translate',
  '--window-size=1440,900',
  `${ORIGIN}/open`,
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findPageTarget() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch { /* chrome not up yet */ }
    await sleep(500);
  }
  throw new Error('no chrome page target');
}

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const events = new Map();
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) {
      (events.get(msg.method) || []).forEach((cb) => cb(msg.params));
    }
  });
  return new Promise((resolve) => {
    ws.addEventListener('open', () => resolve({
      send: (method, params = {}) => new Promise((res, rej) => {
        const mid = (id += 1);
        pending.set(mid, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id: mid, method, params }));
      }),
      on: (method, cb) => {
        if (!events.has(method)) events.set(method, []);
        events.get(method).push(cb);
      },
      close: () => ws.close(),
    }));
  });
}

const consoleErrors = [];
const exceptions = [];

const cdp = await connect((await findPageTarget()).webSocketDebuggerUrl);
const send = (m, p) => cdp.send(m, p);
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page eval: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
};
const wait = async (predicateExpr, { timeout = 30000, label = 'condition' } = {}) => {
  const started = Date.now();
  for (;;) {
    const ok = await evaluate(`(async () => { return Boolean(${predicateExpr}); })()`);
    if (ok) return Date.now() - started;
    if (Date.now() - started > timeout) throw new Error(`timeout waiting for ${label}`);
    await sleep(250);
  }
};
const nav = async (url) => {
  await send('Page.navigate', { url });
  await sleep(1500);
  await wait(`document.readyState === 'complete'`, { label: `load ${url}`, timeout: 15000 });
  return true;
};
const shot = async (name) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
  return `${name}.png`;
};
const key = async (k, code, text, modifiers = 0) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, text, windowsVirtualKeyCode: text ? undefined : k.toUpperCase().charCodeAt(0), modifiers });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers });
};
const clickAt = async (x, y) => {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
};

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
cdp.on('Log.entryAdded', (p) => { if (p.entry.level === 'error') consoleErrors.push(`${p.entry.source}: ${p.entry.text}`); });
cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') consoleErrors.push(p.args.map((a) => a.value ?? a.description).join(' ')); });
cdp.on('Runtime.exceptionThrown', (p) => exceptions.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1.5, mobile: false });

const report = {};
try {
  // ---------- 1. environment sanity: does a visible Chrome paint and deliver intersections? ----------
  await nav(`${ORIGIN}/open`);
  report.environment = await evaluate(`(async () => {
    const raf = await new Promise((res) => { let done = false; requestAnimationFrame(() => { done = true; res('raf'); }); setTimeout(() => { if (!done) res('frozen'); }, 1500); });
    const io = await new Promise((res) => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;left:20px;top:20px;width:40px;height:40px';
      document.body.appendChild(probe);
      let fired = false;
      new IntersectionObserver((entries) => { fired = true; res(entries[0].isIntersecting); }, { rootMargin: '260px 0px' }).observe(probe);
      setTimeout(() => { if (!fired) res('io-not-delivered'); }, 2000);
    });
    probeCleanup: document.querySelectorAll('body > div[style*="position:fixed;left:20px"]').forEach((n) => n.remove());
    return { visibility: document.visibilityState, raf, io, dpr: window.devicePixelRatio, viewport: [innerWidth, innerHeight] };
  })()`);
  report.openScreenShot = await shot('01-open-screen');

  // ---------- 2. import the 20-page PDF through the real file input ----------
  await evaluate(`(async () => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(b64('test-20p.pdf'))}), (c) => c.charCodeAt(0));
    const input = document.querySelector('#pdf-file-input');
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'test-20p.pdf', { type: 'application/pdf' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await wait(`document.body.innerText.includes('test-20p.pdf')`, { label: 'import card', timeout: 20000 });
  report.importShot = await shot('02-imported-info');
  const docId = await evaluate(`(async () => { const m = await import('/src/services/db/documents.js'); const rows = await m.listDocuments(); return rows[0] && rows[0].id; })()`);

  // ---------- 3. viewer in a real surface: pages painted, thumbnails under the real lazy gate ----------
  await nav(`${ORIGIN}/workspace/${docId}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'first page paint', timeout: 30000 });
  await sleep(1500);
  report.viewer = await evaluate(`(() => {
    const c = [...document.querySelectorAll('.pdf__canvas')].map((n) => ({ w: n.width, h: n.height, css: n.style.width }));
    return { status: document.querySelector('.pdf__status')?.innerText.replace(/\\s+/g, ' ') || null, pageCanvases: c, scrollHeight: document.querySelector('.pdf__scroll')?.scrollHeight, mountedSlots: document.querySelectorAll('.pdf__slot').length };
  })()`);
  report.viewerShot = await shot('03-viewer-painted');

  await key('t', 'KeyT', 't');
  await wait(`document.querySelectorAll('.pdf__thumb').length > 0`, { label: 'thumbnail rail', timeout: 10000 });
  await sleep(1800);
  report.thumbsRealIO = await evaluate(`(() => {
    const items = [...document.querySelectorAll('.pdf__thumb')];
    const state = {};
    for (const b of items) { const k = b.querySelector('canvas').dataset.state || 'none'; state[k] = (state[k] || 0) + 1; }
    const readyPages = items.filter((b) => b.querySelector('canvas').dataset.state === 'ready').map((b) => b.getAttribute('data-page'));
    return { mounted: items.length, states: state, readyPages, railWidth: Math.round(document.querySelector('.pdf__thumbs').getBoundingClientRect().width) };
  })()`);
  report.thumbsShot = await shot('04-thumbnails-rail');

  // scroll the rail down and confirm the gate paints further pages (lazy, not all at once)
  await evaluate(`document.querySelector('.pdf__thumbs').scrollTo(0, 1200)`);
  await sleep(1800);
  report.thumbsAfterRailScroll = await evaluate(`(() => {
    const items = [...document.querySelectorAll('.pdf__thumb')];
    const readyPages = items.filter((b) => b.querySelector('canvas').dataset.state === 'ready').map((b) => Number(b.getAttribute('data-page')));
    return { ready: readyPages.length, first: readyPages[0], last: readyPages[readyPages.length - 1] };
  })()`);

  // ---------- 4. jump to page 500 and measure real paint time ----------
  const doc1000 = await evaluate(`(async () => {
    const m = await import('/src/services/db/documents.js');
    const bytes = Uint8Array.from(atob(${JSON.stringify(b64('test-1000p.pdf'))}), (c) => c.charCodeAt(0));
    const rec = await m.addDocument(new File([bytes], 'test-1000p.pdf', { type: 'application/pdf' }));
    return rec.id;
  })()`);
  await nav(`${ORIGIN}/workspace/${doc1000}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '1000p first paint', timeout: 40000 });
  report.jump500 = await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    const start = performance.now();
    const input = document.querySelector('.pdf__nav-field input');
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    setter.call(input, '500');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    let painted = 0;
    for (let i = 0; i < 120; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      painted = [...document.querySelectorAll('.pdf__slot')].filter((s) => {
        const c = s.querySelector('.pdf__canvas');
        return s.querySelector('.pdf__page--done') && c && c.width > 300;
      }).length;
      if (painted >= 2) break;
    }
    return { scrollTop: Math.round(sc.scrollTop), activePage: sc.dataset.activePage, slots: [...document.querySelectorAll('.pdf__slot')].map((s) => s.querySelector('.pdf__page-number')?.innerText.trim()), paintedAfterMs: Math.round(performance.now() - start) };
  })()`);
  report.jump500Shot = await shot('05-page-500');

  // ---------- 5. frame intervals while scrolling a 1000-page document ----------
  report.frameProbe = await evaluate(`(async () => {
    const sc = document.querySelector('.pdf__scroll');
    const deltas = [];
    let last = null;
    let stop = false;
    const tick = (t) => { if (last !== null) deltas.push(t - last); last = t; if (!stop) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    for (let i = 0; i < 24; i += 1) {
      sc.scrollTo({ top: sc.scrollTop + 900, behavior: 'auto' });
      await new Promise((r) => setTimeout(r, 40));
    }
    await new Promise((r) => setTimeout(r, 900));
    stop = true;
    deltas.sort((a, b) => a - b);
    const pct = (p) => (deltas.length ? +deltas[Math.floor(deltas.length * p)].toFixed(1) : null);
    return { frames: deltas.length, medianMs: pct(0.5), p95Ms: pct(0.95), worstMs: deltas[deltas.length - 1], over32ms: deltas.filter((d) => d > 32).length, mountedSlots: document.querySelectorAll('.pdf__slot').length };
  })()`);

  // ---------- 6. search with real highlights, in the Arabic UI ----------
  await nav(`${ORIGIN}/workspace/${docId}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: '20p viewer', timeout: 30000 });
  await key('f', 'KeyF', 'f', 2);
  await sleep(400);
  report.search = await evaluate(`(async () => {
    const input = document.querySelector('.pdf__search input[type="search"]') || document.querySelector('.pdf__search input');
    if (!input) return { focused: false };
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set;
    setter.call(input, 'Phase 02');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 2500));
    const marks = document.querySelectorAll('.pdf__mark, .pdf__match, [data-match]').length;
    const status = [...document.querySelectorAll('.pdf__search *, .pdf__status')].map((n) => n.innerText).filter(Boolean).join(' | ').slice(0, 160);
    return { focused: document.activeElement === input, marks, status };
  })()`);
  report.searchShot = await shot('06-search-marks');

  // ---------- 7. fullscreen from a trusted click ----------
  const fsBox = await evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /ملء الشاشة|fullscreen|present|عرض/i.test((b.getAttribute('aria-label') || '') + b.textContent));
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), label: btn.getAttribute('aria-label') || btn.textContent.trim() };
  })()`);
  if (fsBox) {
    await clickAt(fsBox.x, fsBox.y);
    await sleep(1200);
    report.fullscreen = { button: fsBox.label, element: await evaluate(`document.fullscreenElement ? document.fullscreenElement.className || document.fullscreenElement.tagName : null`), error: await evaluate(`window.__fsError || null`), viewport: await evaluate(`[innerWidth, innerHeight]`) };
    report.fullscreenShot = await shot('07-fullscreen');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await sleep(800);
    report.fullscreen.afterExit = await evaluate(`document.fullscreenElement ? 'still-fullscreen' : 'exited'`);
  } else {
    report.fullscreen = { button: null };
  }

  // ---------- 8. landscape + touch, and overflow check ----------
  await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 600, deviceScaleFactor: 1.5, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await nav(`${ORIGIN}/workspace/${docId}`);
  await wait(`document.querySelectorAll('.pdf__page--done').length > 0`, { label: 'landscape paint', timeout: 30000 });
  await sleep(1000);
  report.landscape = await evaluate(`(() => {
    const offenders = [...document.querySelectorAll('body *')].filter((n) => n.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(n).position !== 'fixed').map((n) => n.className + ':' + Math.round(n.getBoundingClientRect().right)).slice(0, 6);
    const btns = [...document.querySelectorAll('.pdf__toolbar button, .pdf__zoom button, .pdf__nav button')].map((b) => { const r = b.getBoundingClientRect(); return Math.round(Math.max(r.width, 24)) + 'x' + Math.round(Math.max(r.height, 24)); });
    return { dir: document.documentElement.dir, scrollW: document.documentElement.scrollWidth, innerW: innerWidth, offenders, touchTargets: btns.slice(0, 10), mountedSlots: document.querySelectorAll('.pdf__slot').length };
  })()`);
  report.landscapeShot = await shot('08-landscape-touch');

  // ---------- 9. English LTR screenshot for the design-system check ----------
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1.5, mobile: false });
  await nav(`${ORIGIN}/settings`);
  await sleep(800);
  report.englishSwitched = await evaluate(`(async () => {
    const btn = [...document.querySelectorAll('button')].find((b) => /^EN$|English|الإنجليزية/i.test((b.textContent || '').trim()));
    if (!btn) return 'no language control';
    btn.click();
    await new Promise((r) => setTimeout(r, 800));
    return document.documentElement.dir + ' / ' + document.documentElement.lang;
  })()`);
  report.englishShot = await shot('09-settings-english');
} catch (err) {
  report.fatal = String(err && err.message ? err.message : err);
}

report.consoleErrors = consoleErrors;
report.exceptions = exceptions;
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));

cdp.close();
chrome.kill();
process.exit(0);
