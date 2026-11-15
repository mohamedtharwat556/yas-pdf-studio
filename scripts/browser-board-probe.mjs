#!/usr/bin/env node
// Phase C browser verification for the whiteboard: drive the board switch in real Chrome over CDP and prove
// the four promises it makes — the board is a surface of its own laid over the page, the page underneath is
// never torn down so "back to the page" lands exactly where the teacher stopped, the strokes written on the
// board are kept with the document under a key of their own, and none of them can reach the exported file.
//
//   npm run preview
//   node scripts/browser-board-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
// Evidence lands in probe-out/: screenshots, the two exported PDFs, the ink rows read from IndexedDB and
// board-results.json.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : fallback;
};
const BASE_URL = arg('url', 'http://localhost:4173');
const OUT_DIR = path.resolve(ROOT, arg('out', 'probe-out'));
const CHROME = arg('chrome', process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const CDP_PORT = Number(arg('port', 9361));
const SOURCE_PDF = path.resolve(ROOT, 'test-files/test-20p.pdf');

// The board draws its ink under a page number no real page of a file can carry, so the two surfaces never
// share a row. That number is the whole of the separation, and it is asserted from both ends here: the board
// row reads back at 0, the sheet's row still reads back at 1.
const BOARD_PAGE = 0;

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

async function mouse(type, x, y, { clickCount = 1, modifiers, held = false } = {}) {
  // A move that is part of a drag has to say the button is still down, otherwise Chrome reads it as the
  // pointer being let go and the gesture the press opened is closed before the board ever sees the move.
  const isMove = type === 'mouseMoved';
  const isRelease = type === 'mouseReleased';
  await session.send('Input.dispatchMouseEvent', {
    type,
    x: Math.round(x),
    y: Math.round(y),
    button: isMove ? (held ? 'left' : 'none') : 'left',
    buttons: isRelease ? 0 : isMove ? (held ? 1 : 0) : 1,
    clickCount,
    pointerType: 'mouse',
    ...(modifiers ? { modifiers } : {}),
  });
}

async function drag(points) {
  const [first, ...rest] = points;
  await mouse('mousePressed', first.x, first.y);
  for (const point of rest) await mouse('mouseMoved', point.x, point.y, { held: true });
  await mouse('mouseReleased', rest[rest.length - 1].x, rest[rest.length - 1].y);
}

// A key is sent raw: none of the keys here produce text, and a raw keydown is the one Chrome translates
// straight into the DOM event the viewer listens for.
async function sendKey(key, code, keyCode, modifiers = 0) {
  const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers };
  await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await sleep(150);
}

async function clickAt(selector, index = 0) {
  const read = () => sync(
    `(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
      const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
      return { x: cx, y: cy, disabled: el.disabled,
               hit: (() => { const h = document.elementFromPoint(cx, cy); return h ? (el === h || el.contains(h) || h.contains(el)) : false; })() }; })()`
  );
  let box = await read();
  if (!box) throw new Error(`no element for ${selector}[${index}]`);
  if (box.disabled) throw new Error(`${selector}[${index}] is disabled and cannot be pressed`);
  if (!box.hit) {
    await sleep(150);
    box = await read();
    if (!box.hit) throw new Error(`${selector}[${index}] is covered by another element at ${box.x},${box.y}`);
  }
  await mouse('mousePressed', box.x, box.y);
  await mouse('mouseReleased', box.x, box.y);
  await remeasurePage();
  return box;
}

async function screenshot(file) {
  const shot = await session.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
}

// ---- measuring ---------------------------------------------------------------------------------------------

const PAGE_SELECTOR = '.pdf__page[data-page="1"]';

async function surfaceGeometry(selector) {
  const geometry = await sync(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)} + ' .ink__svg');
      if (!el) return null; const r = el.getBoundingClientRect(); const vb = el.getAttribute('viewBox').split(/\\s+/).map(Number);
      return { left: r.left, top: r.top, width: r.width, height: r.height, vw: vb[2], vh: vb[3] }; })()`
  );
  if (!geometry) throw new Error(`no overlay for ${selector}`);
  return geometry;
}

// A projector turns a point in the page's own coordinates into the pixel the pointer has to sit on.
function projectOn(geometry) {
  return ([x, y]) => ({
    screen: {
      x: Math.round(geometry.left + (x * geometry.width) / geometry.vw),
      y: Math.round(geometry.top + (y * geometry.height) / geometry.vh),
    },
  });
}

const BOARD_SELECTOR = '.ws__board-surface';
let pageSheet = null;
let boardSheet = null;

async function measurePage() {
  const geometry = await surfaceGeometry(PAGE_SELECTOR);
  pageSheet = geometry;
  return geometry;
}

async function remeasurePage() {
  const mounted = await sync(`!!document.querySelector('${PAGE_SELECTOR} .ink__svg')`);
  if (mounted) pageSheet = await surfaceGeometry(PAGE_SELECTOR);
  return pageSheet;
}

async function remeasureBoard() {
  const mounted = await sync(`!!document.querySelector('${BOARD_SELECTOR} .ink__svg')`);
  if (mounted) boardSheet = await surfaceGeometry(BOARD_SELECTOR);
  return boardSheet;
}

async function fitToPage() {
  const box = await sync(
    `(() => { const el = [...document.querySelectorAll('.pdf__zoom button')].find(b => /fit page|الصفحة/i.test(b.textContent || ''));
      if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: el.textContent.trim() }; })()`
  );
  if (!box) throw new Error('no Fit page control in the zoom bar');
  await mouse('mousePressed', box.x, box.y);
  await mouse('mouseReleased', box.x, box.y);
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

async function clickExport() {
  const box = await sync(
    `(() => { const el = [...document.querySelectorAll('button')].find(b => /Export PDF|تصدير/i.test((b.textContent || '') + ' ' + (b.title || '')));
      if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`
  );
  if (!box) throw new Error('no Export button in the toolbar');
  await mouse('mousePressed', box.x, box.y);
  await mouse('mouseReleased', box.x, box.y);
  // The button opens a dialog where the format is chosen; the file is written when it is confirmed.
  await waitFor(`document.querySelector('.export-dialog__export')`, { label: 'the export dialog', timeout: 10000 });
  await clickAt('.export-dialog__export');
}

// ---- reading the store -------------------------------------------------------------------------------------

async function readInk(pageNumber) {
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
    const page = rows.filter((row) => row.pageNumber === ${Number(pageNumber)}).reduce((sum, row) => sum.concat(row.items || []), []);
    const others = rows.filter((row) => row.pageNumber === ${Number(pageNumber)}).length;
    return JSON.stringify({ items: page, rows: rows.length, matching: others });
  })()`);
  return JSON.parse(raw);
}

async function inkUntil(pageNumber, predicate, label) {
  const deadline = Date.now() + 6000;
  for (;;) {
    const ink = await readInk(pageNumber);
    if (predicate(ink)) return ink;
    if (Date.now() > deadline) throw new Error(`${label}: the row for page ${pageNumber} never settled (${ink.items.length} items in ${ink.rows} rows)`);
    await sleep(150);
  }
}

const inkAfter = (pageNumber, previous, label) => inkUntil(pageNumber, (ink) => ink.items.length > previous, label);
const inkCount = (pageNumber, expected, label) => inkUntil(pageNumber, (ink) => ink.items.length === expected, label);

// ---- exporting ---------------------------------------------------------------------------------------------

async function exportPdf(name) {
  const blobsBefore = await sync('window.__sniff.blobs.length');
  await clickExport();
  await waitFor(`window.__sniff.blobs.length > ${blobsBefore}`, { label: 'the exported file', timeout: 60000, every: 250 });
  const dump = await evaluate('window.__dumpPdf()');
  const bytes = Buffer.from(dump.base64, 'base64');
  fs.writeFileSync(path.join(OUT_DIR, name), bytes);
  return bytes;
}

function contentStreams(doc, pageIndex) {
  const entry = doc.getPage(pageIndex).node.Contents();
  const refs = entry instanceof PDFArray ? entry.asArray() : entry ? [entry] : [];
  const chunks = [];
  for (const refOrStream of refs) {
    const stream = refOrStream instanceof PDFRawStream ? refOrStream : doc.context.lookup(refOrStream);
    if (!stream) continue;
    const raw = Buffer.from(stream.getContents());
    try {
      chunks.push(stream.dict.lookup(PDFName.of('Filter')) ? zlib.inflateSync(raw) : raw);
    } catch {
      chunks.push(raw);
    }
  }
  return Buffer.concat(chunks).toString('latin1');
}

// Counting the PDF operators is the blunt, reliable reading: a board stroke that leaked past the exporter
// would move one of these numbers, so equality is the proof that the board stayed on the screen.
function fingerprint(content) {
  const count = (re) => (content.match(re) || []).length;
  return {
    move: count(/\bm\b/g),
    line: count(/\bl\b/g),
    curve: count(/\bc\b/g),
    rect: count(/\bre\b/g),
    close: count(/\bh\b/g),
    stroke: count(/\bS\b/g),
    fill: count(/\bf\b/g),
    image: count(/\bDo\b/g),
    text: count(/\bTj\b/g),
  };
}

// ---- board helpers -----------------------------------------------------------------------------------------

const readReader = () => sync(
  `(() => { const el = document.querySelector('.pdf__scroll'); if (!el) return null;
    return { page: Number(el.dataset.activePage), top: Math.round(el.scrollTop) }; })()`
);
const boardOnScreen = () => sync(`!!document.querySelector('.ws__board')`);
const boardTool = () => sync(`document.querySelector('.ws__board-surface .ink__layer')?.dataset.tool`);

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-board-'));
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
    fs.writeFileSync(path.join(OUT_DIR, 'board-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} board browser checks passed`);
    if (failed.length) process.exitCode = 1;
  };

  try {
    await connectBrowser();
    session = await openPageSession();
    await session.send('Page.enable');
    await session.send('DOM.enable');
    await session.send('Runtime.enable');
    await session.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await session.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        const original = URL.createObjectURL.bind(URL);
        window.__sniff = { blobs: [] };
        URL.createObjectURL = (blob) => {
          if (blob && blob.type === 'application/pdf') window.__sniff.blobs.push(blob);
          return original(blob);
        };
        window.__dumpPdf = async () => {
          const blob = window.__sniff.blobs[window.__sniff.blobs.length - 1];
          if (!blob) return null;
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = '';
          for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
          return { size: blob.size, base64: btoa(binary) };
        };
      })();`,
    });

    await openDocument(SOURCE_PDF);
    await waitFor(`document.querySelector('${PAGE_SELECTOR} canvas.pdf__canvas')`, { label: 'page 1 painted', timeout: 30000 });
    const zoomLabel = await fitToPage();
    await remeasurePage();
    check('the worksheet is offered whole to the teacher', Math.round(pageSheet.vw) === 595 && Math.round(pageSheet.vh) === 842, `${zoomLabel} ${JSON.stringify(pageSheet)}`);
    const atPage = projectOn(pageSheet);

    // ---- 1. the rail offers the board as a switch beside the pointing tools, not as another pen ------------
    const rail = await sync(
      `(() => { const el = document.querySelector('.ws__board-switch'); if (!el) return null;
        return { icon: !!el.querySelector('svg'), caption: (el.querySelector('.ws__rail-caption')?.textContent || '').trim(),
                 title: el.title, disabled: el.disabled, inGrid: !!el.closest('.ws__rail-grid'),
                 pressed: el.getAttribute('aria-pressed'),
                 tiles: document.querySelectorAll('.ws__rail-grid')[1].querySelectorAll('button').length }; })()`
    );
    check('the rail offers the board, and offers it outside the pointing-tool group', rail && !rail.inGrid && rail.tiles === 3, JSON.stringify(rail));
    check('the board switch reads as a choice, not a place to write ink', rail && rail.icon && rail.caption.length > 0 && rail.title.length > 0 && !rail.disabled && rail.pressed === 'false', JSON.stringify(rail));

    // ---- 2. a baseline stroke on the sheet, so the export has real ink to compare against ------------------
    await clickAt('.ws__rail-group button', 1);
    await drag([atPage([120, 200]).screen, atPage([220, 240]).screen, atPage([320, 200]).screen]);
    let ink = await inkAfter(1, 0, 'the baseline pen stroke');
    check('the baseline stroke is stored on page 1 before the board is touched', ink.items.length === 1 && ink.items[0].tool === 'pen', JSON.stringify(ink.items.map((i) => i.tool)));
    const baseline = await exportPdf('test-20p-board-before.pdf');
    const baselineContent = contentStreams(await PDFDocument.load(baseline, { updateMetadata: false }), 0);
    const baselineFp = fingerprint(baselineContent);
    check('the flat file really carries the page ink, so the later comparison means something', baselineFp.curve > 0 || baselineFp.line > 0, JSON.stringify(baselineFp));

    // ---- 3. hand over the pen: a blank sheet has nothing to select -----------------------------------------
    await clickAt('.ws__rail-group button', 0);
    await sleep(150);
    const armed = await sync(`document.querySelector('${PAGE_SELECTOR} .ink__layer')?.dataset.tool`);
    check('the teacher can stand on the select tool before opening the board', armed === 'select', String(armed));

    // The reader is moved on purpose, so "nothing moved" is a claim with something behind it.
    await sync(`document.querySelector('.pdf__scroll').scrollTop = 160`);
    await sleep(300);
    const beforeBoard = await readReader();
    check('the reader is parked somewhere non-trivial first', beforeBoard && beforeBoard.top > 0, JSON.stringify(beforeBoard));

    // ---- 4. the switch lifts a board over the page ----------------------------------------------------------
    await clickAt('.ws__board-switch', 0);
    await waitFor(`document.querySelector('${BOARD_SELECTOR} .ink__svg')`, { label: 'the board surface', timeout: 10000 });
    await sleep(200);
    await remeasureBoard();

    check('pressing the switch lays the board over the sheet', (await boardOnScreen()) === true);
    check('a blank board with nothing to select hands over the pen', (await boardTool()) === 'pen', String(await boardTool()));
    check('the board is measured in its own points, not the page the reader left', Math.round(boardSheet.vw) === 960 && Math.round(boardSheet.vh) === 600, JSON.stringify(boardSheet));

    const covers = await sync(
      `(() => { const area = document.querySelector('.ws__canvas-area'); const board = document.querySelector('.ws__board');
        if (!area || !board) return null; const a = area.getBoundingClientRect(); const b = board.getBoundingClientRect();
        return { area: [Math.round(a.width), Math.round(a.height)], board: [Math.round(b.width), Math.round(b.height)] }; })()`
    );
    check('the board covers exactly the canvas it was laid over', covers && Math.abs(covers.area[0] - covers.board[0]) <= 1 && Math.abs(covers.area[1] - covers.board[1]) <= 1, JSON.stringify(covers));
    check('the sheet underneath is still mounted, so nothing had to be rebuilt', (await sync(`!!document.querySelector('${PAGE_SELECTOR} .ink__svg')`)) === true);

    const afterOpen = await readReader();
    check('lifting the board does not move the reader', afterOpen && afterOpen.page === beforeBoard.page && afterOpen.top === beforeBoard.top, JSON.stringify({ beforeBoard, afterOpen }));
    await screenshot(path.join(OUT_DIR, 'board-01-open.png'));

    // ---- 5. writing on the board is kept under a key of its own ---------------------------------------------
    const atBoard = projectOn(boardSheet);
    await drag([atBoard([160, 150]).screen, atBoard([320, 240]).screen, atBoard([520, 190]).screen]);
    const boardInk = await inkAfter(BOARD_PAGE, 0, 'the board stroke');
    check('the board stroke is stored under page 0, a page this file does not have', boardInk.items.length === 1 && boardInk.matching === 1 && boardInk.items[0].tool === 'pen', JSON.stringify({ items: boardInk.items.length, matching: boardInk.matching, tools: boardInk.items.map((i) => i.tool) }));

    ink = await readInk(1);
    check('writing on the board leaves the page ink untouched', ink.items.length === 1 && ink.items[0].tool === 'pen', JSON.stringify(ink.items.map((i) => i.tool)));
    const painted = await sync(`document.querySelectorAll('${BOARD_SELECTOR} .ink__svg path').length`);
    check('the stroke is painted on the board as a path of its own', painted >= 1, `paths: ${painted}`);
    await screenshot(path.join(OUT_DIR, 'board-02-stroke.png'));

    // ---- 6. the board is over the sheet, not over the keyboard ---------------------------------------------
    await sendKey('PageDown', 'PageDown', 34);
    const paged = await readReader();
    check('PageDown cannot walk the hidden document out from under the board', paged && paged.page === beforeBoard.page && paged.top === beforeBoard.top, JSON.stringify({ beforeBoard, paged }));

    await sendKey('ArrowDown', 'ArrowDown', 40);
    const arrowed = await readReader();
    check('the arrow keys cannot scroll the hidden document either', arrowed && arrowed.page === beforeBoard.page && arrowed.top === beforeBoard.top, JSON.stringify({ beforeBoard, arrowed }));

    await sendKey('z', 'KeyZ', 90, 2);
    const undone = await inkCount(BOARD_PAGE, 0, 'the board stroke undone');
    check('undo still belongs to the hand that is writing: the board stroke comes off', undone.items.length === 0, JSON.stringify(undone.items.length));
    ink = await readInk(1);
    check('undoing the board does not reach into the sheet', ink.items.length === 1, JSON.stringify(ink.items.length));

    await sendKey('y', 'KeyY', 89, 2);
    const redone = await inkCount(BOARD_PAGE, 1, 'the board stroke redone');
    check('redo brings the board stroke back, so the history is the ink history', redone.items.length === 1, JSON.stringify(redone.items.length));
    await screenshot(path.join(OUT_DIR, 'board-03-history.png'));

    // ---- 7. the one promise that matters: the board never reaches the file ----------------------------------
    const onScreen = await sync(
      `(() => { const svg = document.querySelector('${BOARD_SELECTOR} .ink__svg');
        return svg ? { viewBox: svg.getAttribute('viewBox'), paths: svg.querySelectorAll('path').length } : null; })()`
    );
    const after = await exportPdf('test-20p-board-after.pdf');
    const exported = await PDFDocument.load(after, { updateMetadata: false });
    const afterContent = contentStreams(exported, 0);
    const afterFp = fingerprint(afterContent);
    check('the exported file still holds every page', exported.getPageCount() === 20, String(exported.getPageCount()));
    check('no coordinate reaches the file as NaN or Infinity', !/NaN|Infinity/.test(afterContent), afterContent.slice(0, 140));
    check('the board is on screen at the moment of export', onScreen && onScreen.paths >= 1 && onScreen.viewBox === '0 0 960 600', JSON.stringify(onScreen));
    check('writing a whole page on the board added nothing to the exported paint', JSON.stringify(baselineFp) === JSON.stringify(afterFp), JSON.stringify({ before: baselineFp, after: afterFp }));
    check('the exported page stream is byte-for-byte the one written before the board existed', baselineContent === afterContent, JSON.stringify({ before: baselineFp.move + 'm/' + baselineFp.curve + 'c', after: afterFp.move + 'm/' + afterFp.curve + 'c' }));

    // ---- 8. coming back lands exactly where the teacher stopped ---------------------------------------------
    await clickAt('.ws__board-exit', 0);
    await sleep(250);
    check('the exit control takes the board away', (await boardOnScreen()) === false);
    const afterExit = await readReader();
    check('back to the page is instant and lands on the same page at the same offset', afterExit && afterExit.page === beforeBoard.page && afterExit.top === beforeBoard.top, JSON.stringify({ beforeBoard, afterExit }));
    const stillThere = await readInk(BOARD_PAGE);
    check('the board ink is kept with the document after leaving the board', stillThere.items.length === 1, JSON.stringify(stillThere.items.length));
    check('the page ink is exactly as it was before the whole board exercise', (await readInk(1)).items.length === 1, JSON.stringify((await readInk(1)).items.length));
    await screenshot(path.join(OUT_DIR, 'board-04-closed.png'));

    // ---- 9. and it is still there after a reload ------------------------------------------------------------
    await session.send('Page.reload');
    await waitFor(`document.querySelector('${PAGE_SELECTOR} canvas.pdf__canvas')`, { label: 'the workspace after a reload', timeout: 30000 });
    await waitFor(`document.querySelector('.ws__board-switch') && !document.querySelector('.ws__board-switch').disabled`, { label: 'the enabled board switch' });
    const reloaded = await readInk(BOARD_PAGE);
    check('the board ink survives a reload with the document', reloaded.items.length === 1, JSON.stringify(reloaded.items.length));

    await clickAt('.ws__board-switch', 0);
    await waitFor(`document.querySelectorAll('${BOARD_SELECTOR} .ink__svg path').length >= 1`, { label: 'the board stroke painted after a reload', timeout: 15000 });
    const repainted = await sync(`document.querySelectorAll('${BOARD_SELECTOR} .ink__svg path').length`);
    check('reopening the board after a reload paints the stroke back', repainted >= 1, `paths: ${repainted}`);
    check('the reloaded page ink is still on page 1, not on the board', (await readInk(1)).items.length === 1, JSON.stringify((await readInk(1)).items.length));
    await screenshot(path.join(OUT_DIR, 'board-05-reloaded.png'));

    check('nothing threw in the page while using the board', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));
  } catch (error) {
    check('the board browser run completed', false, error?.stack || error?.message || String(error));
  } finally {
    finish();
  }
}

main();
