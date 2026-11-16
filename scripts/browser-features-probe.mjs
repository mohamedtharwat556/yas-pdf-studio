#!/usr/bin/env node
// Live verification for the two features added after the Phase 02 viewer: the floating quick palette and
// the palm-erase preference. Both are pointer/preference behaviour, so the browser probe that already
// drives trusted input is the right place to prove them — the static checks can only see their maths.
//
// The probe drives the built app in real Chrome over CDP:
//   • the quick palette opens, offers the same colours and widths as the rail, marks the choice, closes on
//     Escape and on an outside press, and the colour it set is the colour the pen actually writes;
//   • touch contacts draw normally by default, while explicitly enabled palm erase recognizes only a broad
//     contact and shows its ring only while the hand is down;
//   • the settings screen exposes the palm switch and its three sensitivity levels, hides the levels when
//     the switch is off, and remembers both across a reload.
//
//   npm run build && npm run preview
//   node scripts/browser-features-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
// Evidence lands in probe-out/: screenshots and features-results.json.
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
const CDP_PORT = Number(arg('port', 9345));
const SOURCE_PDF = path.resolve(ROOT, 'test-files/test-20p.pdf');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail === undefined ? null : detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `\n      ${JSON.stringify(detail)}`}`);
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
      if (response.ok) return response.json();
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

// Buttons in this app answer a plain click, so the DOM click is enough to press one; only the page itself
// and the pointer machine need real input events, and those are dispatched through CDP below.
const clickSelector = (selector, index = 0) => sync(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!el) return null; el.click(); return true; })()`);

const PAGE_SELECTOR = '.pdf__page[data-page="1"]';
let sheet = null;
async function measurePage() {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const geometry = await sync(
      `(() => { const el = document.querySelector('${PAGE_SELECTOR} .ink__svg');
        if (!el) return null; const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height,
                 inView: r.top >= -1 && r.bottom <= window.innerHeight + 1 }; })()`
    );
    if (!geometry) throw new Error('no overlay on page 1');
    if (geometry.inView) return geometry;
    await sync(`document.querySelector('${PAGE_SELECTOR}')?.scrollIntoView({ block: 'center' })`);
    await sleep(400);
  }
  throw new Error('page 1 never fits inside the viewport');
}
const at = (fx, fy) => ({ x: Math.round(sheet.left + sheet.width * fx), y: Math.round(sheet.top + sheet.height * fy) });

// A page at the default zoom is taller than the window, so the probe fits it first: the geometry checks
// below measure the overlay against the viewport and need the whole sheet on screen.
async function fitToPage() {
  const clicked = await sync(
    `(() => { const el = [...document.querySelectorAll('.pdf__zoom button')].find((b) => /fit page|الصفحة/i.test(b.textContent || ''));
      if (!el) return null; el.click(); return el.textContent.trim(); })()`
  );
  if (!clicked) throw new Error('no Fit page control in the zoom bar');
  await sleep(800);
  return clicked;
}

async function openDocument(filePath) {
  await session.send('Page.navigate', { url: `${BASE_URL}/open` });
  await waitFor(`document.querySelector('#pdf-file-input')`, { label: 'the file picker' });
  const doc = await session.send('DOM.getDocument', { depth: -1 });
  const node = await session.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#pdf-file-input' });
  if (!node.nodeId) throw new Error('the file input is not reachable in the DOM');
  await session.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [filePath] });
  await waitFor(`document.querySelector('.open__info')`, { label: 'the import summary', timeout: 30000 });
  await clickSelector('.screen__actions button', 0);
  await waitFor(`document.querySelector('.pdf__stage')`, { label: 'the workspace' });
  await sleep(500);
}

// A trusted mouse stroke over the page-1 overlay: the ink machine treats a mouse like any other pointer.
async function mouseStroke(points) {
  const first = points[0];
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: first.x, y: first.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' });
  for (const point of points.slice(1)) {
    await sleep(16);
    await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'left', buttons: 1, pointerType: 'mouse' });
  }
  const last = points[points.length - 1];
  await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: last.x, y: last.y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' });
}

// A synthetic pointer carries a contact size the browser's own touch dispatch cannot be relied on to set, so
// the palm path (which is gated on that size) is driven with the exact width the check wants to prove.
async function synthPointer(phase, points, { pointerType = 'touch', width = 4, height = width, id = 77 } = {}) {
  await sync(
    `(() => {
      const svg = document.querySelector('${PAGE_SELECTOR} .ink__svg');
      if (!svg) throw new Error('no overlay on page 1');
      const base = { bubbles: true, cancelable: true, composed: true, pointerId: ${id}, pointerType: '${pointerType}', isPrimary: true, width: ${width}, height: ${height} };
      const pts = ${JSON.stringify(points)};
      const list = '${phase}' === 'down' ? [pts[0]] : pts;
      for (const point of list) {
        const type = '${phase}' === 'down' ? 'pointerdown' : '${phase}' === 'move' ? 'pointermove' : 'pointerup';
        svg.dispatchEvent(new PointerEvent(type, { ...base, button: 0, buttons: '${phase}' === 'up' ? 0 : 1, clientX: point.x, clientY: point.y }));
      }
      return true;
    })()`
  );
  await sleep(40);
}

// The stored row is the evidence: it is what a reload reads back and it is written only after the gesture
// has been committed, so a debounce is allowed to settle before the layer is read.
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
    return JSON.stringify(items.map((item) => ({ tool: item.tool, color: item.color, width: item.width })));
  })()`);
  return JSON.parse(raw);
}
const settle = () => sleep(1100);

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-features-'));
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
    fs.writeFileSync(path.join(OUT_DIR, 'features-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} feature browser checks passed`);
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
    const zoom = await fitToPage();
    sheet = await measurePage();
    check('the sheet is on screen and measured', Boolean(sheet) && sheet.inView, { zoom, w: Math.round(sheet.width), h: Math.round(sheet.height) });

    // ---- the floating quick palette -------------------------------------------------------------------
    const fabs = await sync(`document.querySelectorAll('.ws__fab').length`);
    const quickFab = await sync(`!!document.querySelector('.ws__quick .ws__fab')`);
    check('the workspace floats the quick palette beside the calculator', fabs === 2 && quickFab, { fabs, quickFab });

    check('the quick palette arrives closed', (await sync(`document.querySelectorAll('.ws__quick-panel').length === 0 && document.querySelector('.ws__quick .ws__fab').getAttribute('aria-expanded') === 'false'`)) === true);

    await clickSelector('.ws__quick .ws__fab');
    await sleep(200);
    const opened = await sync(`(() => { const panel = document.querySelector('.ws__quick-panel');
      return panel ? { swatches: panel.querySelectorAll('.ws__swatch').length, widths: panel.querySelectorAll('.ws__width').length,
                        expanded: document.querySelector('.ws__quick .ws__fab').getAttribute('aria-expanded') } : null; })()`);
    check('pressing it opens a panel of colours and widths', Boolean(opened) && opened.swatches === 6 && opened.widths === 4 && opened.expanded === 'true', opened);
    await screenshot(path.join(OUT_DIR, 'features-01-quick-open.png'));

    const before = await sync(`(() => { const p = document.querySelector('.ws__quick-panel');
      return { swatch: [...p.querySelectorAll('.ws__swatch')].findIndex((b) => b.classList.contains('ws__swatch--on')),
               width: [...p.querySelectorAll('.ws__width')].findIndex((b) => b.getAttribute('aria-pressed') === 'true') }; })()`);
    await clickSelector('.ws__quick-panel .ws__swatch', 1);
    await clickSelector('.ws__quick-panel .ws__width', 3);
    await sleep(200);
    const chosen = await sync(`(() => { const p = document.querySelector('.ws__quick-panel');
      const on = [...p.querySelectorAll('.ws__swatch')].findIndex((b) => b.classList.contains('ws__swatch--on'));
      const pressed = [...p.querySelectorAll('.ws__width')].findIndex((b) => b.getAttribute('aria-pressed') === 'true');
      return { on, pressed, dot: getComputedStyle(document.querySelector('.ws__quick-dot')).backgroundColor }; })()`);
    check('choosing a colour and a width marks them in the panel', chosen.on === 1 && chosen.pressed === 3, { before, chosen });
    check('the floating button carries the chosen colour', chosen.dot === 'rgb(229, 57, 53)', chosen.dot);

    // Escape closes the panel without undoing the choice, which is what a keyboard user expects.
    await session.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await session.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
    await sleep(250);
    const afterEscape = await sync(`({ panel: document.querySelectorAll('.ws__quick-panel').length, dot: getComputedStyle(document.querySelector('.ws__quick-dot')).backgroundColor })`);
    check('Escape closes the panel and keeps the choice', afterEscape.panel === 0 && afterEscape.dot === 'rgb(229, 57, 53)', afterEscape);

    // A tool button must receive the same press that closes an open palette.
    await clickSelector('.ws__quick .ws__fab');
    const toolPointer = await sync(`(() => {
      const button = document.querySelectorAll('.ws__rail-group .ws__rail-btn')[8];
      let reached = false;
      button.addEventListener('pointerdown', () => { reached = true; }, { once: true });
      button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 900, pointerType: 'touch' }));
      return reached;
    })()`);
    await sleep(150);
    await clickSelector('.ws__rail-group .ws__rail-btn', 8);
    await sleep(150);
    const toolPress = await sync(`({ reached: ${toolPointer}, tool: document.querySelector('.ink__layer')?.dataset.tool,
                                    panel: document.querySelectorAll('.ws__quick-panel').length })`);
    check('a tool can be selected on the same press that closes the palette', toolPress.reached && toolPress.tool === 'eraser' && toolPress.panel === 0, toolPress);

    // The pen is the tool that will write; the palette's choice has to reach it.
    await sync(`document.querySelectorAll('.ws__rail-group .ws__rail-btn')[1].click()`);
    await sleep(150);
    const penTool = await sync(`document.querySelector('.ink__layer')?.dataset.tool`);
    check('the pen tool is the one the stroke will use', penTool === 'pen', penTool);

    // An open panel must swallow the press that dismisses it, so closing it does not also mark the page.
    await clickSelector('.ws__quick .ws__fab');
    await sleep(200);
    await synthPointer('down', [at(0.5, 0.42)], { pointerType: 'mouse', width: 1, id: 41 });
    await synthPointer('move', [at(0.62, 0.42)], { pointerType: 'mouse', width: 1, id: 41 });
    await synthPointer('up', [at(0.62, 0.42)], { pointerType: 'mouse', width: 1, id: 41 });
    await settle();
    const afterDismiss = await sync(`document.querySelectorAll('.ws__quick-panel').length`);
    let stored = await readStoredInk();
    check('a press on the sheet dismisses the panel and writes nothing', afterDismiss === 0 && stored.length === 0, { panel: afterDismiss, ink: stored.length });

    // ---- the choice reaches the ink --------------------------------------------------------------------
    await mouseStroke([at(0.3, 0.5), at(0.4, 0.52), at(0.5, 0.55), at(0.6, 0.58), at(0.7, 0.6)]);
    await settle();
    stored = await readStoredInk();
    const painted = stored.filter((item) => item.tool === 'pen');
    check('the pen writes with the colour and width the palette set', painted.length === 1 && painted[0].color === '#e53935' && painted[0].width === 12, stored);
    await screenshot(path.join(OUT_DIR, 'features-02-pen-red.png'));

    // ---- safe touch defaults ---------------------------------------------------------------------------
    // Boards that report large contact patches for ordinary fingers must not silently erase or suppress ink.
    const narrow = [at(0.3, 0.78), at(0.45, 0.8), at(0.6, 0.82), at(0.72, 0.84)];
    await synthPointer('down', [narrow[0]], { width: 4, id: 61 });
    await synthPointer('move', narrow.slice(1), { width: 4, id: 61 });
    await synthPointer('up', [narrow[narrow.length - 1]], { width: 4, id: 61 });
    await settle();
    stored = await readStoredInk();
    check('a narrow touch draws like any finger', stored.length === 2, stored.map((item) => item.tool));

    // Palm erasing is opt-in: a wide contact still draws and never leaves a persistent ring by default.
    const broad = [at(0.3, 0.7), at(0.45, 0.72), at(0.6, 0.74), at(0.72, 0.76)];
    await synthPointer('down', [broad[0]], { width: 40, id: 62 });
    const defaultRingWhileDown = await sync(`document.querySelectorAll('${PAGE_SELECTOR} .ink__erase-hint').length`);
    await synthPointer('move', broad.slice(1), { width: 40, id: 62 });
    await synthPointer('up', [broad[broad.length - 1]], { width: 40, id: 62 });
    const defaultRingAfterUp = await sync(`document.querySelectorAll('${PAGE_SELECTOR} .ink__erase-hint').length`);
    await settle();
    stored = await readStoredInk();
    check('a broad touch draws normally while palm erase is off', stored.length === 3, stored.map((item) => item.tool));
    check('palm erase is visually absent by default', defaultRingWhileDown === 0 && defaultRingAfterUp === 0, { down: defaultRingWhileDown, up: defaultRingAfterUp });

    // ---- the palm-erase preference in settings ---------------------------------------------------------
    const workspaceUrl = await sync('location.href');
    await sync(`new Promise((resolve, reject) => {
      const request = indexedDB.open('yas-pdf-studio');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('settings', 'readwrite');
        const settings = transaction.objectStore('settings');
        settings.put({ key: 'palmErase', value: true });
        settings.delete('palmEraseSafetyVersion');
        transaction.oncomplete = () => { db.close(); resolve(true); };
        transaction.onerror = () => reject(transaction.error);
      };
    })`);
    await session.send('Page.navigate', { url: `${BASE_URL}/settings` });
    await waitFor(`document.querySelectorAll('.switch').length >= 2`, { label: 'the settings switches' });
    await sleep(400);

    const palmSwitch = `document.querySelectorAll('.switch')[1]`;
    const initialPalm = await sync(`(() => { const s = ${palmSwitch};
      return { checked: s.getAttribute('aria-checked'), segs: document.querySelectorAll('.segmented').length,
               levels: [...document.querySelectorAll('.segmented')].pop().querySelectorAll('.segmented__item').length }; })()`);
    check('an old saved palm-erase setting is disabled on upgrade', initialPalm.checked === 'false' && initialPalm.segs === 3, initialPalm);
    check('palm sensitivity is hidden while the switch is off', initialPalm.segs === 3, initialPalm);
    await screenshot(path.join(OUT_DIR, 'features-05-settings.png'));

    await sync(`${palmSwitch}.click()`);
    await sleep(250);
    const on = await sync(`(() => { const groups = [...document.querySelectorAll('.segmented')];
      return { checked: ${palmSwitch}.getAttribute('aria-checked'), segs: groups.length,
               levels: groups.at(-1)?.querySelectorAll('.segmented__item').length }; })()`);
    check('turning palm erase on reveals its three sensitivity levels', on.checked === 'true' && on.segs === 4 && on.levels === 3, on);

    await sync(`${palmSwitch}.click()`);
    await sleep(250);
    const off = await sync(`({ checked: ${palmSwitch}.getAttribute('aria-checked'), segs: document.querySelectorAll('.segmented').length })`);
    check('turning palm erase off hides the sensitivity control', off.checked === 'false' && off.segs === 3, off);

    await sync(`${palmSwitch}.click()`);
    await sleep(250);
    const enabled = await sync(`({ checked: ${palmSwitch}.getAttribute('aria-checked'), segs: document.querySelectorAll('.segmented').length })`);
    check('turning it back on restores the control', enabled.checked === 'true' && enabled.segs === 4, enabled);

    // The most sensitive level still requires a broad contact in both dimensions, not a long thin fingertip.
    await sync(`(() => { const group = [...document.querySelectorAll('.segmented')].pop();
      group.querySelectorAll('.segmented__item')[2].click(); return true; })()`);
    await settle();
    await session.send('Page.reload');
    await waitFor(`document.querySelectorAll('.segmented').length >= 4`, { label: 'the settings after a reload' });
    await sleep(600);
    const reloaded = await sync(`(() => { const group = [...document.querySelectorAll('.segmented')].pop();
      const pressed = [...group.querySelectorAll('.segmented__item')].findIndex((b) => b.getAttribute('aria-pressed') === 'true');
      return { checked: ${palmSwitch}.getAttribute('aria-checked'), pressed }; })()`);
    check('the chosen sensitivity survives a reload', reloaded.checked === 'true' && reloaded.pressed === 2, reloaded);
    await screenshot(path.join(OUT_DIR, 'features-06-settings-reloaded.png'));

    // ---- explicit palm erase ---------------------------------------------------------------------------
    await session.send('Page.navigate', { url: workspaceUrl });
    await waitFor(`document.querySelector('${PAGE_SELECTOR} canvas.pdf__canvas')`, { label: 'the page after returning from settings', timeout: 30000 });
    await fitToPage();
    sheet = await measurePage();
    await clickSelector('.ws__rail-group .ws__rail-btn', 1);
    await sleep(200);
    await settle();
    const thin = [at(0.31, 0.72), at(0.38, 0.73)];
    await synthPointer('down', [thin[0]], { width: 40, height: 4, id: 63 });
    const thinRing = await sync(`document.querySelectorAll('${PAGE_SELECTOR} .ink__erase-hint').length`);
    await synthPointer('move', [thin[1]], { width: 40, height: 4, id: 63 });
    await synthPointer('up', [thin[1]], { width: 40, height: 4, id: 63 });
    await settle();
    stored = await readStoredInk();
    check('a long thin touch is not mistaken for a palm, even at high sensitivity', thinRing === 0 && stored.length === 4, { ring: thinRing, ink: stored.length });
    const beforePalm = stored.length;

    const palm = at(0.5, 0.72);
    const trail = at(0.55, 0.73);
    await synthPointer('down', [palm], { width: 40, id: 62 });
    const ringWhileDown = await sync(`document.querySelectorAll('${PAGE_SELECTOR} .ink__erase-hint').length`);
    await screenshot(path.join(OUT_DIR, 'features-03-palm-ring.png'));
    await synthPointer('move', [trail], { width: 40, id: 62 });
    await synthPointer('up', [trail], { width: 40, id: 62 });
    const ringAfterUp = await sync(`document.querySelectorAll('${PAGE_SELECTOR} .ink__erase-hint').length`);
    await settle();
    stored = await readStoredInk();
    check('an explicitly enabled broad palm contact erases under it', stored.length === beforePalm - 1, { before: beforePalm, after: stored.length });
    check('the erase ring is shown only while the hand is down', ringWhileDown === 1 && ringAfterUp === 0, { down: ringWhileDown, up: ringAfterUp });
    await screenshot(path.join(OUT_DIR, 'features-04-palm-erased.png'));

    // ---- the calculator still shares the corner --------------------------------------------------------
    await clickSelector('.ws__fab', 1);
    await sleep(400);
    const calcOpen = await sync(`!!document.querySelector('.calc')`);
    check('the calculator button beside the palette still opens the calculator', calcOpen, calcOpen);
    await clickSelector('.ws__fab', 1);
    await sleep(300);

    check('nothing threw in the page while the features ran', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));
  } catch (error) {
    check('the feature browser run completed', false, error?.stack || error?.message || String(error));
  } finally {
    finish();
  }
}

main();
