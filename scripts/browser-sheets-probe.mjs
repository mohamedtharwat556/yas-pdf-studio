#!/usr/bin/env node
// Phase D browser verification: drive the page rail in real Chrome over CDP and prove the four powers it
// gives the reader — a sheet can be turned, copied, dropped into another slot and taken out of the
// sequence — together with the two promises underneath them: the arrangement is stored per document and
// survives a reload, and a page keeps its own ink when it moves, because ink belongs to the page of the
// file and not to the slot it happens to sit in.
//
//   npm run preview
//   node scripts/browser-sheets-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
// Evidence lands in probe-out/: screenshots, the sheets row read from IndexedDB and sheets-results.json.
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
const CDP_PORT = Number(arg('port', 9367));
const SOURCE_PDF = path.resolve(ROOT, 'test-files/test-20p.pdf');
const RAIL_WIDTH = 128;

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

// A control is pressed through the DOM. The rail re-renders under the pointer while the sequence changes,
// so a real mouse press aimed at a rectangle read one frame earlier would land on whatever moved into it.
async function clickNode(selector, index = 0) {
  const done = await sync(
    `(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!el || el.disabled) return false; el.scrollIntoView({ block: 'center' }); el.click(); return true; })()`
  );
  if (!done) throw new Error(`no pressable element for ${selector}[${index}]`);
}

const mouseButton = (type, x, y, extra = {}) =>
  session.send('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    clickCount: 1,
    ...extra,
  });

// A real mouse is already over the spot it is about to press: the browser only hands a pointer capture to
// a pointer it has seen move onto the element, and a press that arrives from nowhere is dropped by the
// capture and read by the page as a stroke that was taken away mid-flight. Every press below is therefore
// preceded by the move that brings the pointer there.
async function movePointerTo(x, y) {
  await mouseButton('mouseMoved', x, y, { button: 'none', buttons: 0, pointerType: 'mouse' });
  await sleep(40);
}

async function openDocument(filePath) {
  await session.send('Page.navigate', { url: `${BASE_URL}/open` });
  await waitFor(`document.querySelector('#pdf-file-input')`, { label: 'the file picker' });
  const doc = await session.send('DOM.getDocument', { depth: -1 });
  const node = await session.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#pdf-file-input' });
  if (!node.nodeId) throw new Error('the file input is not reachable in the DOM');
  await session.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [filePath] });
  await waitFor(`document.querySelector('.open__info')`, { label: 'the import summary', timeout: 30000 });
  await clickNode('.screen__actions button', 0);
  await waitFor(`document.querySelector('.pdf__stage')`, { label: 'the workspace' });
  await sleep(400);
}

// ---- readers ---------------------------------------------------------------------------------------
// The stored row is the real evidence: it is what a reload reads back. `null` and `[]` are different
// answers here — "never arranged" against "the reader removed every page" — so the probe keeps them apart.
async function readStoredSheets(documentId) {
  const raw = await evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('yas-pdf-studio');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const row = await new Promise((resolve, reject) => {
      const request = db.transaction('settings', 'readonly').objectStore('settings').get(${JSON.stringify('sheets:' + documentId)});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return JSON.stringify(row ? row.value.sheets : null);
  })()`);
  return JSON.parse(raw);
}

async function readStoredInk(pageNumber) {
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
    const items = rows.filter((row) => row.pageNumber === ${pageNumber}).reduce((all, row) => all.concat(row.items || []), []);
    return JSON.stringify(items.map((item) => ({ tool: item.tool, points: (item.points || []).length })));
  })()`);
  return JSON.parse(raw);
}

// One entry per tile the rail has actually drawn, read in rail order: the slot it sits in, the page of the
// file it shows and the box the turned metric gave it.
const railState = () =>
  sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((node) => {
    const rect = node.getBoundingClientRect();
    return { slot: Number(node.dataset.slot), page: Number(node.dataset.page), height: Math.round(rect.height), width: Math.round(rect.width) };
  }))()`);

const pendingTiles = () => sync(`document.querySelectorAll('.pdf__thumbs .pdf__thumb--pending').length`);

async function openRail() {
  await clickNode('.pdf__toolbar button', await sync(`(() => [...document.querySelectorAll('.pdf__toolbar button')].findIndex((el) => /pages|الصفحات/i.test(el.textContent || '')))()`));
  await waitFor(`document.querySelector('.pdf__thumbs')`, { label: 'the thumbnail rail' });
  await waitFor(`document.querySelectorAll('.pdf__thumbs [data-slot]').length > 0`, { label: 'the first tiles' });
  // A tile with no measurement yet is drawn as a placeholder and is invisible to the rail reader, so the
  // probe waits until every slot has a real tile before it starts counting them.
  await waitFor(`document.querySelector('.pdf__thumbs .pdf__thumb--pending') === null`, { label: 'every tile to be measured', timeout: 45000 });
  await sleep(250);
  return railState();
}

async function reloadWorkspace(url) {
  await session.send('Page.navigate', { url });
  await waitFor(`document.querySelector('.pdf__stage')`, { label: 'the workspace after a reload', timeout: 30000 });
  await waitFor(`document.querySelector('.pdf__page[data-page] canvas.pdf__canvas')`, { label: 'a page painted after a reload', timeout: 30000 });
  await sleep(350);
}

const documentId = () => sync(`location.pathname.split('/').filter(Boolean).pop()`);

// ---- trusted mouse input ---------------------------------------------------------------------------
// Mouse events rather than DOM clicks, because the rail decides what a press means from the pointer's own
// travel: whether it stays a tap or becomes a lift is the whole of the drag, and only real input shows it.
async function dragTile(from, to) {
  const rects = await sync(
    `(() => { const read = (slot) => { const el = document.querySelector('.pdf__thumb[data-slot="' + slot + '"]');
        if (!el) return null; const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; };
      return { from: read(${from}), to: read(${to}) }; })()`
  );
  if (!rects.from || !rects.to) throw new Error('the tiles to drag are not on screen');
  await movePointerTo(rects.from.x, rects.from.y);
  await mouseButton('mousePressed', rects.from.x, rects.from.y, { button: 'left', buttons: 1, pointerType: 'mouse' });
  // The first move crosses the lift threshold; the rest walk the sheet onto the slot it is let go over.
  await mouseButton('mouseMoved', rects.from.x, rects.from.y + 24, { buttons: 1, pointerType: 'mouse' });
  await sleep(50);
  await mouseButton('mouseMoved', Math.round((rects.from.x + rects.to.x) / 2), Math.round((rects.from.y + rects.to.y) / 2), { buttons: 1, pointerType: 'mouse' });
  await sleep(50);
  await mouseButton('mouseMoved', rects.to.x, rects.to.y, { buttons: 1, pointerType: 'mouse' });
  await sleep(70);
  await mouseButton('mouseReleased', rects.to.x, rects.to.y, { button: 'left', buttons: 0, pointerType: 'mouse' });
  await sleep(300);
}

const PAGE_SELECTOR = '.pdf__page[data-page="1"]';
// The pen writes in the page's own coordinates, so the stroke has to be laid inside a page that is wholly
// on screen. Fit page is the control that guarantees it whatever the viewer's width happens to be.
async function fitToPage() {
  const pressed = await sync(
    `(() => { const el = [...document.querySelectorAll('.pdf__zoom button')].find((b) => /fit page|ملاءمة الصفحة/i.test(b.textContent || ''));
      if (!el) return null; el.click(); return el.textContent.trim(); })()`
  );
  if (!pressed) throw new Error('no Fit page control in the zoom bar');
  await sleep(800);
  return pressed;
}

let sheetBox = null;
async function measurePage(selector) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const geometry = await sync(
      `(() => { const el = document.querySelector('${selector} .ink__svg');
        if (!el) return null; const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height,
                 inView: r.top >= -1 && r.bottom <= window.innerHeight + 1 }; })()`
    );
    if (!geometry) throw new Error(`no ink overlay on ${selector}`);
    if (geometry.inView) return geometry;
    await sync(`document.querySelector('${selector}')?.scrollIntoView({ block: 'center' })`);
    await sleep(400);
  }
  throw new Error(`${selector} never fits inside the viewport`);
}

// A committed pen stroke is a bare path under the overlay group; the group also holds the grid, the
// reference line and the selection handles, so the count is narrowed to the paint the pen wrote.
const strokeCount = (selector) =>
  sync(`(() => { const g = document.querySelector('${selector} .ink__svg > g');
    if (!g) return null; return [...g.children].filter((n) => n.tagName.toLowerCase() === 'path' && !n.classList.contains('ink__reference')).length; })()`);

const asleep = () => sleep(300);

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-sheets-'));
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
    fs.writeFileSync(path.join(OUT_DIR, 'sheets-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} sheets browser checks passed`);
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
    await sleep(400);

    const docId = await documentId();
    if (!docId) throw new Error('the workspace has no document id in its address');

    // ---- 0. a page gets some ink, so the move below has something to keep or lose --------------------
    // The pen is picked from the tool rail and the stroke is written with real mouse input, because the
    // claim under test is that ink survives a reorder — a row planted in the store would prove nothing.
    await clickNode('.ws__rail-group button', 1);
    const tool = await sync(`document.querySelector('.ink__layer')?.dataset.tool`);
    if (tool !== 'pen') throw new Error(`the pen never became active (got ${tool})`);
    const zoomLabel = await fitToPage();
    sheetBox = await measurePage(PAGE_SELECTOR);
    const at = (fx, fy) => ({ x: Math.round(sheetBox.left + sheetBox.width * fx), y: Math.round(sheetBox.top + sheetBox.height * fy) });
    const line = [at(0.18, 0.2), at(0.3, 0.22), at(0.42, 0.24), at(0.54, 0.26), at(0.66, 0.28), at(0.76, 0.3)];
    await movePointerTo(line[0].x, line[0].y);
    await mouseButton('mousePressed', line[0].x, line[0].y, { button: 'left', buttons: 1, pointerType: 'mouse' });
    for (const point of line.slice(1)) {
      await mouseButton('mouseMoved', point.x, point.y, { buttons: 1, pointerType: 'mouse' });
      await sleep(16);
    }
    await mouseButton('mouseReleased', line[line.length - 1].x, line[line.length - 1].y, { button: 'left', buttons: 0, pointerType: 'mouse' });
    await sleep(1200);
    let ink = await readStoredInk(1);
    let strokes = await strokeCount(PAGE_SELECTOR);
    check('a stroke drawn on page 1 is stored against page 1', ink.length === 1 && ink[0].points >= 2, JSON.stringify(ink));
    check('the stroke is painted on the first sheet', strokes === 1, JSON.stringify({ strokes }));

    // ---- 1. the rail reads the file's own order -------------------------------------------------------
    const first = await openRail();
    const pageCount = first.length;
    const uprightHeights = first.map((tile) => tile.height);
    check(
      'the rail opens with one tile per page, in the order the file was imported in',
      pageCount > 1 && first.every((tile, index) => tile.slot === index + 1 && tile.page === index + 1),
      JSON.stringify({ pageCount, pending: await pendingTiles() })
    );
    await screenshot(path.join(OUT_DIR, 'sheets-01-rail.png'));

    // ---- 2. turning a sheet ----------------------------------------------------------------------------
    const uprightHeight = first[0].height;
    await clickNode('.pdf__thumb[data-slot="1"] .pdf__thumb-tools button:nth-child(1)');
    await asleep();
    let stored = await readStoredSheets(docId);
    let rail = await railState();
    // The measurement is untouched; only the frame is turned, so the tile that was tall by the page's own
    // aspect is now short by the same ratio flipped.
    const expectedHeight = Math.round((RAIL_WIDTH * RAIL_WIDTH) / uprightHeight);
    check(
      'turning a sheet stores a quarter turn for its page',
      Array.isArray(stored) && stored[0]?.source === 1 && stored[0]?.rotation === 90,
      JSON.stringify(stored?.slice(0, 3))
    );
    check(
      'the turned sheet is drawn on its side, in the rail and in the stack',
      Math.abs(rail[0].height - expectedHeight) <= 2 &&
        rail[0].height !== uprightHeight &&
        (await sync(`(() => { const el = document.querySelector('${PAGE_SELECTOR}'); const r = el.getBoundingClientRect(); return r.width > r.height; })()`)),
      JSON.stringify({ uprightHeight, turnedHeight: rail[0].height, expectedHeight })
    );
    await screenshot(path.join(OUT_DIR, 'sheets-02-turned.png'));

    // ---- 3. copying a sheet ----------------------------------------------------------------------------
    await clickNode('.pdf__thumb[data-slot="1"] .pdf__thumb-tools button:nth-child(2)');
    await asleep();
    stored = await readStoredSheets(docId);
    rail = await railState();
    check(
      'copying a sheet inserts the same page beside it and stores the repeat',
      rail.length === pageCount + 1 &&
        rail[1].page === rail[0].page &&
        stored.length === pageCount + 1 &&
        stored[1].source === stored[0].source &&
        stored[1].rotation === 90,
      JSON.stringify({ tiles: rail.slice(0, 3), stored: stored.slice(0, 3) })
    );
    await screenshot(path.join(OUT_DIR, 'sheets-03-copied.png'));

    // ---- 4. taking a sheet out -------------------------------------------------------------------------
    await clickNode('.pdf__thumb[data-slot="2"] .pdf__thumb-tools button:nth-child(3)');
    await asleep();
    stored = await readStoredSheets(docId);
    rail = await railState();
    check(
      'taking a sheet out drops that slot from the sequence and from the store',
      rail.length === pageCount &&
        rail.every((tile, index) => tile.slot === index + 1 && tile.page === index + 1) &&
        stored.length === pageCount,
      JSON.stringify({ tiles: rail.length, stored: stored.length })
    );

    // ---- 5. dropping a sheet into another slot ----------------------------------------------------------
    await dragTile(1, 2);
    stored = await readStoredSheets(docId);
    rail = await railState();
    check(
      'dragging a sheet onto another slot reorders the sequence and the store',
      rail[0]?.page === 2 &&
        rail[1]?.page === 1 &&
        stored[0]?.source === 2 &&
        stored[1]?.source === 1 &&
        stored[1]?.rotation === 90,
      JSON.stringify({ tiles: rail.slice(0, 3), stored: stored.slice(0, 3) })
    );
    await screenshot(path.join(OUT_DIR, 'sheets-04-reordered.png'));

    // ---- 6. the moved page keeps its own ink --------------------------------------------------------------
    // Slot 2 now holds page 1. Taking the reader there is what a reader would do, and the sheet that opens
    // is the same page of the file — turned, drawn on, and carrying the stroke that was written on it.
    await clickNode('.pdf__thumb[data-slot="2"] .pdf__thumb-hit');
    await waitFor(`document.querySelector('${PAGE_SELECTOR} .ink__svg')`, { label: 'page 1 in its new slot', timeout: 15000 });
    await sleep(400);
    strokes = await strokeCount(PAGE_SELECTOR);
    ink = await readStoredInk(1);
    // The stack is read in the order it is laid out rather than in the order the DOM happens to hold it,
    // so the answer holds whatever range of slots the reader's scroll left mounted.
    const stackOrder = await sync(`(() => [...document.querySelectorAll('.pdf__stack .pdf__slot')]
      .map((slot) => ({ top: parseFloat(slot.style.top) || 0, page: Number(slot.querySelector('.pdf__page')?.dataset.page) }))
      .sort((a, b) => a.top - b.top)
      .map((entry) => entry.page))()`);
    const stillTurned = await sync(`(() => { const r = document.querySelector('${PAGE_SELECTOR}').getBoundingClientRect(); return r.width > r.height; })()`);
    check(
      'a moved page keeps its own ink and is drawn in its new slot',
      strokes === 1 && ink.length === 1 && stackOrder[0] === 2 && stackOrder[1] === 1 && stillTurned,
      JSON.stringify({ strokes, ink, stackOrder: stackOrder.slice(0, 3), stillTurned })
    );
    await screenshot(path.join(OUT_DIR, 'sheets-05-moved-page.png'));

    // ---- 7. the arrangement survives a reload -------------------------------------------------------------
    const beforeReload = { stored, rail };
    await reloadWorkspace(`${BASE_URL}/workspace/${docId}`);
    const afterReload = await openRail();
    const reloadedStored = await readStoredSheets(docId);
    check(
      'the arrangement is read back unchanged after a reload',
      JSON.stringify(afterReload.map((tile) => tile.page)) === JSON.stringify(beforeReload.rail.map((tile) => tile.page)) &&
        JSON.stringify(reloadedStored) === JSON.stringify(beforeReload.stored),
      JSON.stringify({ order: afterReload.slice(0, 3).map((tile) => tile.page), heights: afterReload.slice(0, 2).map((tile) => tile.height) })
    );
    await screenshot(path.join(OUT_DIR, 'sheets-06-reloaded.png'));

    // ---- 8. "Original order" ------------------------------------------------------------------------------
    const resetVisible = await sync(`!!document.querySelector('.pdf__thumbs-reset')`);
    await clickNode('.pdf__thumbs-reset');
    await asleep();
    const afterReset = await railState();
    const resetStored = await readStoredSheets(docId);
    check(
      '"Original order" drops the stored arrangement and puts the pages back as the file has them',
      resetVisible &&
        resetStored === null &&
        afterReset.length === pageCount &&
        afterReset.every((tile, index) => tile.slot === index + 1 && tile.page === index + 1 && tile.height === uprightHeights[index]),
      JSON.stringify({ resetVisible, stored: resetStored, heights: afterReset.slice(0, 2).map((tile) => tile.height), uprightHeights: uprightHeights.slice(0, 2) })
    );
    await screenshot(path.join(OUT_DIR, 'sheets-07-reset.png'));

    // ---- 9. the last sheet stays -------------------------------------------------------------------------
    for (let guard = 0; guard < pageCount + 2; guard += 1) {
      const left = await sync(`document.querySelectorAll('.pdf__thumbs [data-slot]').length`);
      if (left <= 1) break;
      await clickNode('.pdf__thumb[data-slot="1"] .pdf__thumb-tools button:nth-child(3)');
      await waitFor(`document.querySelectorAll('.pdf__thumbs [data-slot]').length === ${left - 1}`, { label: 'a sheet to leave the rail', timeout: 8000 });
    }
    const lastTiles = await railState();
    const lastRemoveDisabled = await sync(`(() => { const el = document.querySelector('.pdf__thumb[data-slot="1"] .pdf__thumb-tools button:nth-child(3)');
      return el ? Boolean(el.disabled) : null; })()`);
    check(
      'the last sheet cannot be removed, so a document always keeps a page to read and draw on',
      lastTiles.length === 1 && lastRemoveDisabled === true,
      JSON.stringify({ tiles: lastTiles.length, removeDisabled: lastRemoveDisabled })
    );
    await screenshot(path.join(OUT_DIR, 'sheets-08-last-sheet.png'));

    // ---- 10. nothing threw --------------------------------------------------------------------------------
    check('nothing threw in the page while the rail was driven', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));
  } catch (error) {
    check('the sheets browser run completed', false, error?.stack || error?.message || String(error));
  } finally {
    finish();
  }
}

main();
