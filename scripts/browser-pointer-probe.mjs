#!/usr/bin/env node
// Phase B browser verification: drive the ink overlay in real Chrome over CDP with trusted touch input
// and prove the pointer state machine where it actually lives — a finger stroke still commits, a
// browser-cancelled touch writes nothing, a stolen capture writes nothing, and a second finger cannot
// hijack a stroke that is already in flight.
//
//   npm run preview
//   node scripts/browser-pointer-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
// Evidence lands in probe-out/: screenshots and pointer-results.json.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : fallback;
};
const BASE_URL = arg('url', 'http://localhost:4173');
const OUT_DIR = path.resolve(ROOT, arg('out', 'probe-out'));
const CHROME = arg('chrome', process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const CDP_PORT = Number(arg('port', 9335));
const SOURCE_PDF = path.resolve(ROOT, 'test-files/test-20p.pdf');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail === undefined ? null : detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `\n      ${detail}`}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Session {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.exceptions = [];
    socket.addEventListener('message', (event) => this.receive(JSON.parse(event.data)));
  }

  receive(message) {
    if (message.id && this.pending.has(message.id)) {
      const { resolve, reject, method, hint } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(`${method}: ${message.error.message}${hint ? ` — in ${hint}` : ''}`));
      else resolve(message.result);
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params?.exceptionDetails;
      this.exceptions.push(details?.exception?.description || details?.text || 'page exception');
    }
  }

  send(method, params = {}) {
    const id = this.nextId++;
    const hint = typeof params.expression === 'string' ? params.expression.replace(/\s+/g, ' ').trim().slice(0, 120) : null;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method, hint });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
}

async function connectBrowser() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (response.ok) return await response.json();
    } catch {
      // Chrome has not opened the port yet.
    }
    await sleep(250);
  }
  throw new Error(`Chrome's devtools port ${CDP_PORT} never answered`);
}

function launchChrome(profileDir) {
  return spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--hide-scrollbars',
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
}

async function openPageSession() {
  const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  let target = list.find((entry) => entry.type === 'page');
  if (!target) {
    await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' });
    const again = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    target = again.find((entry) => entry.type === 'page');
  }
  if (!target) throw new Error('Chrome offered no page target');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('the page websocket failed')), { once: true });
  });
  return new Session(socket);
}

let session = null;
async function evaluate(expression, { awaitPromise = true } = {}) {
  const response = await session.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'evaluation failed');
  }
  return response.result?.value;
}
const sync = (expression) => evaluate(expression, { awaitPromise: false });

async function waitFor(expression, { timeout = 20000, label = expression, every = 200 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await sync(`(${expression}) ? true : false`).catch(() => false);
    if (value) return true;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(every);
  }
}

async function screenshot(file) {
  const shot = await session.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
}

async function clickAt(selector, index = 0) {
  const box = await sync(
    `(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, disabled: el.disabled }; })()`
  );
  if (!box) throw new Error(`no element for ${selector}[${index}]`);
  if (box.disabled) throw new Error(`${selector}[${index}] is disabled and cannot be pressed`);
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(box.x), y: Math.round(box.y), button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' });
  await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(box.x), y: Math.round(box.y), button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' });
  await remeasure();
  return box;
}

const PAGE_SELECTOR = '.pdf__page[data-page="1"]';
let sheet = null;
async function measurePage() {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const geometry = await sync(
      `(() => { const el = document.querySelector('${PAGE_SELECTOR} .ink__svg');
        if (!el) return null; const r = el.getBoundingClientRect(); const vb = el.getAttribute('viewBox').split(/\\s+/).map(Number);
        return { left: r.left, top: r.top, width: r.width, height: r.height,
                 vw: vb[2], vh: vb[3], inView: r.top >= -1 && r.bottom <= window.innerHeight + 1 }; })()`
    );
    if (!geometry) throw new Error('no overlay on page 1');
    if (geometry.inView) return geometry;
    await sync(`document.querySelector('${PAGE_SELECTOR}')?.scrollIntoView({ block: 'center' })`);
    await sleep(400);
  }
  throw new Error('page 1 never fits inside the viewport');
}
async function remeasure() {
  const mounted = await sync(`!!document.querySelector('${PAGE_SELECTOR} .ink__svg')`);
  if (!mounted) return sheet;
  sheet = await measurePage();
  return sheet;
}
// Page-relative fractions become screen pixels through the overlay's own box, so the probe survives a
// different sidebar width, a different zoom, or a different test page aspect.
const at = (fx, fy) => ({ x: Math.round(sheet.left + sheet.width * fx), y: Math.round(sheet.top + sheet.height * fy) });

async function fitToPage() {
  const box = await sync(
    `(() => { const el = [...document.querySelectorAll('.pdf__zoom button')].find(b => /fit page|الصفحة/i.test(b.textContent || ''));
      if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: el.textContent.trim() }; })()`
  );
  if (!box) throw new Error('no Fit page control in the zoom bar');
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(box.x), y: Math.round(box.y), button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' });
  await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(box.x), y: Math.round(box.y), button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' });
  await sleep(700);
  return box.label;
}

async function openDocument(filePath) {
  await session.send('Page.navigate', { url: `${BASE_URL}/open` });
  await waitFor(`document.querySelector('#pdf-file-input')`, { label: 'the file picker' });
  const doc = await session.send('DOM.getDocument', { depth: -1 });
  const node = await session.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#pdf-file-input' });
  if (!node.nodeId) throw new Error('the file input is not reachable in the DOM');
  await session.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [filePath] });
  await waitFor(`document.querySelector('.open__info')`, { label: 'the import summary', timeout: 30000 });
  await clickAt('.screen__actions button', 0);
  await waitFor(`document.querySelector('.pdf__stage')`, { label: 'the workspace' });
  await sleep(400);
}

// ---- trusted touch input ---------------------------------------------------------------------------
// A touch point is `{x, y, id}`; CDP turns the sequence into the pointerdown/move/up/cancel the page
// would see from a real finger, which is why this probe can assert on cancellation at all.
const touch = async (type, touchPoints) => {
  try {
    return await session.send('Input.dispatchTouchEvent', { type, touchPoints });
  } catch (error) {
    // Chrome's own message says nothing about which dispatch it refused, so the call is named here.
    throw new Error(`${type} ${JSON.stringify(touchPoints)} → ${error.message}`);
  }
};
const tp = (id, point) => ({ x: point.x, y: point.y, id });

async function touchStart(points) {
  await touch('touchStart', points);
  await sleep(40);
}
async function touchMove(id, point) {
  await touch('touchMove', [tp(id, point)]);
  await sleep(14);
}
const touchEnd = (points) => touch('touchEnd', points);
// Chrome refuses a cancel that still carries points, so a cancelled sequence is dispatched with none.
const touchCancel = () => touch('touchCancel', []);

// ---- readers ---------------------------------------------------------------------------------------
// Everything the layer draws sits inside one group that carries the sheet's own rotation, so the strokes
// on the sheet are read there: a line the pen drew is a path, while the guide line, the handles and the
// selection box that share the group are not lines the reader drew.
const INK_TAGS = `(() => {
  const svg = document.querySelector('${PAGE_SELECTOR} .ink__svg');
  const group = svg?.querySelector(':scope > g');
  if (!svg || !group) return null;
  return [...group.children]
    .filter((n) => n.tagName.toLowerCase() === 'path' && !n.classList.contains('ink__reference'))
    .map((n) => n.tagName.toLowerCase());
})()`;

// The stored row is the real evidence: it is what a reload reads back, and it is written only after the
// gesture has been committed rather than while it is being previewed.
async function readStoredInk() {
  const raw = await evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('yas-pdf-studio');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const rows = await new Promise((resolve, reject) => {
      const request = db.transaction('annotations', 'readonly').objectStore('annotations').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    const items = rows.filter((row) => row.pageNumber === 1).reduce((all, row) => all.concat(row.items || []), []);
    return JSON.stringify(items.map((item) => ({ tool: item.tool, points: item.points || [] })));
  })()`);
  return JSON.parse(raw);
}

// The ink row is written once the pen stops moving (a debounce inside the app), so the probe lets the
// debounce settle before it reads instead of racing it.
const settle = () => sleep(1100);

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-pointer-'));
  const chrome = launchChrome(profileDir);
  let finished = false;

  const finish = () => {
    if (finished) return;
    finished = true;
    try {
      session?.send('Browser.close').catch(() => null);
    } catch {
      /* the socket may already be closed */
    }
    chrome.kill();
    fs.writeFileSync(path.join(OUT_DIR, 'pointer-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} pointer browser checks passed`);
    if (failed.length) process.exitCode = 1;
  };

  try {
    await connectBrowser();
    session = await openPageSession();
    await session.send('Page.enable');
    await session.send('DOM.enable');
    await session.send('Runtime.enable');
    await session.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    await openDocument(SOURCE_PDF);
    await waitFor(`document.querySelector('${PAGE_SELECTOR} canvas.pdf__canvas')`, { label: 'page 1 painted', timeout: 30000 });
    const zoomLabel = await fitToPage();
    await remeasure();
    check('the sheet is on screen and measured before any finger touches it', Boolean(sheet) && sheet.inView, `${zoomLabel} ${JSON.stringify(sheet)}`);

    // Touch emulation is turned on so dispatchTouchEvent produces real pointer events of type touch.
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await sleep(300);

    // A page-side tally proves the gesture under test really reached the overlay as the event the check
    // names, instead of passing because nothing was delivered at all.
    await evaluate(`(() => {
      window.__pt = { down: [], up: [], cancel: [], lost: 0 };
      for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
        window.addEventListener(type, (event) => {
          window.__pt[type === 'pointerdown' ? 'down' : type === 'pointerup' ? 'up' : 'cancel'].push(event.pointerType + ':' + event.pointerId);
        }, true);
      }
      window.addEventListener('lostpointercapture', () => { window.__pt.lost += 1; }, true);
      return true;
    })()`);
    const tally = () => sync('JSON.parse(JSON.stringify(window.__pt))');
    // The identifier Chrome gave the finger is what a synthetic event must carry to be treated as the
    // same pointer; a guessed id would be ignored by the guard and the check would prove nothing.
    const lastTouchId = (t) => {
      const entry = [...t.down].reverse().find((name) => name.startsWith('touch:'));
      return entry ? Number(entry.split(':')[1]) : 2;
    };

    // The rail is pressed through the DOM so no stray pointer event lands in the tally.
    const pickTool = async (index, id) => {
      await sync(`document.querySelectorAll('.ws__rail-group')[0].children[${index}].click()`);
      await sleep(120);
      const active = await sync(`document.querySelector('.ink__layer')?.dataset.tool`);
      if (active !== id) throw new Error(`the ${id} tool never became active (got ${active})`);
    };
    await pickTool(1, 'pen');

    // ---- 1. a finger stroke still commits (the control for everything below) --------------------------
    const line = [at(0.2, 0.2), at(0.3, 0.22), at(0.4, 0.24), at(0.5, 0.26), at(0.6, 0.28)];
    await touchStart([tp(1, line[0])]);
    for (const point of line.slice(1)) await touchMove(1, point);
    await touchEnd([tp(1, line[line.length - 1])]);
    await settle();
    let stored = await readStoredInk();
    let onScreen = await sync(INK_TAGS);
    check('a finger stroke is committed and stored', stored.length === 1 && stored[0].tool === 'pen' && stored[0].points.length >= 2, JSON.stringify(stored));
    check('the committed stroke is painted on the sheet', Array.isArray(onScreen) && onScreen.length === 1, JSON.stringify(onScreen));
    await screenshot(path.join(OUT_DIR, 'pointer-01-touch-stroke.png'));

    // ---- 2. a browser-cancelled touch commits nothing -------------------------------------------------
    const before = await tally();
    const cancelled = [at(0.2, 0.5), at(0.35, 0.52), at(0.5, 0.54)];
    await touchStart([tp(1, cancelled[0])]);
    for (const point of cancelled.slice(1)) await touchMove(1, point);
    const draftWhileDrawing = await sync(INK_TAGS);
    await touchCancel();
    const midCancel = await tally();
    await settle();
    stored = await readStoredInk();
    onScreen = await sync(INK_TAGS);
    check('the cancelled gesture really delivered a pointercancel to the page', midCancel.cancel.length > before.cancel.length, JSON.stringify({ before: before.cancel, after: midCancel.cancel }));
    check('the cancelled stroke was previewed on the sheet while the finger moved', draftWhileDrawing.length === 2, JSON.stringify(draftWhileDrawing));
    check('a cancelled touch writes nothing to the document', stored.length === 1, JSON.stringify(stored.map((item) => item.tool)));
    check('the cancelled preview is taken off the screen', Array.isArray(onScreen) && onScreen.length === 1, JSON.stringify(onScreen));
    await screenshot(path.join(OUT_DIR, 'pointer-02-touch-cancelled.png'));

    // ---- 3. the state machine is not stuck after a cancellation ---------------------------------------
    const after = [at(0.2, 0.7), at(0.4, 0.72), at(0.6, 0.74)];
    await touchStart([tp(1, after[0])]);
    for (const point of after.slice(1)) await touchMove(1, point);
    await touchEnd([tp(1, after[after.length - 1])]);
    await settle();
    stored = await readStoredInk();
    check('a stroke drawn after a cancellation is committed normally', stored.length === 2, JSON.stringify(stored.map((item) => item.tool)));

    // ---- 4. a capture taken away mid-stroke commits nothing -------------------------------------------
    // Chromium fires lostpointercapture when the captured element goes away or the pointer is re-routed;
    // the event is dispatched here rather than provoked, and the control in section 1 is what makes the
    // result meaningful: the same stroke commits, this one must not.
    const lost = [at(0.2, 0.84), at(0.4, 0.86), at(0.6, 0.88)];
    await touchStart([tp(1, lost[0])]);
    for (const point of lost.slice(1)) await touchMove(1, point);
    const lostId = lastTouchId(await tally());
    await sync(`(() => { const svg = document.querySelector('${PAGE_SELECTOR} .ink__svg');
      svg.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: ${lostId}, pointerType: 'touch' }));
      return true; })()`);
    await sleep(120);
    await touchEnd([tp(1, lost[lost.length - 1])]);
    await settle();
    stored = await readStoredInk();
    onScreen = await sync(INK_TAGS);
    check('a capture taken mid-stroke writes nothing to the document', stored.length === 2, JSON.stringify(stored.map((item) => item.tool)));
    check('a capture taken mid-stroke takes the preview off the screen', Array.isArray(onScreen) && onScreen.length === 2, JSON.stringify(onScreen));

    // ---- 5. a second finger cannot hijack the stroke in flight ----------------------------------------
    const first = [at(0.2, 0.12), at(0.35, 0.12), at(0.5, 0.12)];
    const stray = at(0.85, 0.9);
    await touchStart([tp(1, first[0])]);
    await touchMove(1, first[1]);
    // A second contact lands beside the drawing hand while the stroke is live. Chrome names only the new
    // point on a start, then expects every live point on the moves that follow.
    await touch('touchStart', [tp(2, stray)]);
    await sleep(60);
    await touch('touchMove', [tp(1, first[2]), tp(2, stray)]);
    await sleep(40);
    // The stray finger lifts first; the drawing finger keeps going and only then finishes.
    await touch('touchEnd', [tp(1, first[2])]);
    await sleep(60);
    await touchEnd([]);
    await settle();
    stored = await readStoredInk();
    const stroke = stored[stored.length - 1];
    const strayed = Boolean(stroke && stroke.points.some((point) => point.y > sheet.vh * 0.5));
    const keptTheLine = Boolean(stroke && stroke.points.every((point) => Math.abs(point.y - stroke.points[0].y) <= 6));
    check('only one stroke is committed when a second finger lands', stored.length === 3, JSON.stringify(stored.map((item) => item.tool)));
    check('the committed stroke follows the finger that started it, not the stray one', keptTheLine && !strayed, JSON.stringify(stroke ? { points: stroke.points.length, y: stroke.points.map((p) => Math.round(p.y)), stray: [stray.x, stray.y] } : null));
    await screenshot(path.join(OUT_DIR, 'pointer-03-second-finger.png'));

    // ---- 6. nothing threw -----------------------------------------------------------------------------
    check('nothing threw in the page while the pointer machine ran', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));
  } catch (error) {
    check('the pointer browser run completed', false, error?.stack || error?.message || String(error));
  } finally {
    await session?.send('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => null);
    finish();
  }
}

main();
