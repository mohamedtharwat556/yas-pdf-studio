#!/usr/bin/env node
// Phase D (slice 2) browser verification: drive the page rail in real Chrome over CDP and prove the three
// powers it adds to a copy of a file the reader brings in — a blank page can be put into the sequence, a
// picture from this device can become a page of it, and either can be taken back out — together with the
// promises underneath them: an added page is laid out, painted, turned and written on by exactly the same
// machinery as a page of the file; its number is never handed to another page; and when it leaves, its
// ink and its bytes leave with it.
//
//   npm run preview
//   node scripts/browser-added-pages-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
// Evidence lands in probe-out/: screenshots, the stored rows read from IndexedDB and added-pages-results.json.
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
const CDP_PORT = Number(arg('port', 9369));
const SOURCE_PDF = path.resolve(ROOT, 'test-files/test-20p.pdf');
const RAIL_WIDTH = 128;
const ADDED_PAGE_BASE = 1_000_000;
// A page is measured in points and a picture in pixels, at 96 pixels to the inch: the same picture keeps
// the same physical size on the sheet as it had in the file it came from.
const POINTS_PER_PIXEL = 72 / 96;
const PICTURE = { width: 60, height: 30, rgb: [220, 30, 30] };

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail === undefined ? null : detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `\n      ${detail}`}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const close = (a, b, tolerance = 0.01) => Math.abs(Number(a) - Number(b)) <= tolerance;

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

async function clickNode(selector, index = 0) {
  const done = await sync(
    `(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!el || el.disabled) return false; el.scrollIntoView({ block: 'center' }); el.click(); return true; })()`
  );
  if (!done) throw new Error(`no pressable element for ${selector}[${index}]`);
}

const mouseButton = (type, x, y, extra = {}) =>
  session.send('Input.dispatchMouseEvent', { type, x, y, clickCount: 1, ...extra });

// A real mouse is already over the spot it is about to press: the browser only hands a pointer capture to
// a pointer it has seen move onto the element, so the stroke below is preceded by the move that brings the
// pointer onto the sheet.
async function movePointerTo(x, y) {
  await mouseButton('mouseMoved', x, y, { button: 'none', buttons: 0, pointerType: 'mouse' });
  await sleep(40);
}

async function setFileOnInput(selector, filePath) {
  const doc = await session.send('DOM.getDocument', { depth: -1 });
  const node = await session.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
  if (!node.nodeId) throw new Error(`the picker ${selector} is not reachable in the DOM`);
  await session.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [filePath] });
}

async function openDocument(filePath) {
  await session.send('Page.navigate', { url: `${BASE_URL}/open` });
  await waitFor(`document.querySelector('#pdf-file-input')`, { label: 'the file picker' });
  await setFileOnInput('#pdf-file-input', filePath);
  await waitFor(`document.querySelector('.open__info')`, { label: 'the import summary', timeout: 30000 });
  await clickNode('.screen__actions button', 0);
  await waitFor(`document.querySelector('.pdf__stage')`, { label: 'the workspace' });
  await sleep(400);
}

// ---- readers ---------------------------------------------------------------------------------------
// The stored rows are the real evidence: they are what a reload reads back.
async function withDb(expression) {
  return evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('yas-pdf-studio');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const ask = (store, mode, run) => new Promise((resolve, reject) => {
      const request = run(db.transaction(store, mode).objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const answer = await (async () => { ${expression} })();
    db.close();
    return JSON.stringify(answer);
  })()`).then((raw) => JSON.parse(raw));
}

const readStoredSheets = (documentId) =>
  withDb(`const row = await ask('settings', 'readonly', (store) => store.get(${JSON.stringify('sheets:')} + ${JSON.stringify(documentId)}));
    return row ? row.value.sheets : null;`);

const readStoredInk = (pageNumber) =>
  withDb(`const rows = await ask('annotations', 'readonly', (store) => store.getAll());
    const items = rows.filter((row) => row.pageNumber === ${pageNumber}).reduce((all, row) => all.concat(row.items || []), []);
    return items.map((item) => ({ tool: item.tool, points: (item.points || []).length }));`);

const readAssets = (documentId) =>
  withDb(`const rows = await ask('assets', 'readonly', (store) => store.index('byDocumentId').getAll(IDBKeyRange.only(${JSON.stringify(documentId)})));
    return rows.map((row) => ({ id: row.id, type: row.type, sizeBytes: row.sizeBytes, width: row.width, height: row.height, source: row.source, bytes: row.blob ? row.blob.size : 0 }));`);

const readPageMetric = (documentId, pageNumber) =>
  withDb(`const row = await ask('pages', 'readonly', (store) => store.index('byDocumentPage').get([${JSON.stringify(documentId)}, ${pageNumber}]));
    return row ? { width: row.width, height: row.height } : null;`);

// One entry per tile the rail has actually drawn, read in rail order: the slot it sits in, the page it
// shows and the box the metric gave it.
const railState = () =>
  sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((node) => {
    const rect = node.getBoundingClientRect();
    return { slot: Number(node.dataset.slot), page: Number(node.dataset.page), height: Math.round(rect.height), width: Math.round(rect.width) };
  }))()`);

const addedTiles = async () => (await railState()).filter((tile) => tile.page >= ADDED_PAGE_BASE);

async function openRail() {
  await clickNode('.pdf__toolbar button', await sync(`(() => [...document.querySelectorAll('.pdf__toolbar button')].findIndex((el) => /pages|الصفحات/i.test(el.textContent || '')))()`));
  await waitFor(`document.querySelector('.pdf__thumbs')`, { label: 'the thumbnail rail' });
  await waitFor(`document.querySelectorAll('.pdf__thumbs [data-slot]').length > 0`, { label: 'the first tiles' });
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

// A pixel read straight out of a page's own backing store: white paper for a blank sheet, the picture for
// a page that holds one. The canvas is painted from same-origin bytes only, so reading it back is allowed.
const pagePixel = (page, fx, fy) =>
  sync(`(() => { const el = document.querySelector('.pdf__page[data-page="${page}"] canvas.pdf__canvas');
    if (!el) return null;
    const ctx = el.getContext('2d');
    const d = ctx.getImageData(Math.floor(el.width * ${fx}), Math.floor(el.height * ${fy}), 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3] }; })()`);

const pageBox = (page) =>
  sync(`(() => { const el = document.querySelector('.pdf__page[data-page="${page}"]');
    if (!el) return null; const r = el.getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height) }; })()`);

const tileSlotShowing = (page) =>
  sync(`(() => { const el = document.querySelector('.pdf__thumb[data-page="${page}"]'); return el ? Number(el.dataset.slot) : null; })()`);

async function clickTileTool(page, nth) {
  const slot = await tileSlotShowing(page);
  if (!slot) throw new Error(`no tile shows page ${page}`);
  await clickNode(`.pdf__thumb[data-slot="${slot}"] .pdf__thumb-tools button:nth-child(${nth})`);
  return slot;
}

// ---- trusted mouse input ---------------------------------------------------------------------------
const PAGE_SELECTOR = (page) => `.pdf__page[data-page="${page}"]`;

async function fitToPage() {
  await clickNode('.pdf__zoom button', await sync(`(() => [...document.querySelectorAll('.pdf__zoom button')].findIndex((b) => /fit page|ملاءمة الصفحة/i.test(b.textContent || '')))()`));
  await sleep(800);
}

// A sheet that has just been added, then fitted to the window, is still being laid out: the stack
// reflows and the slot slides under the pointer. The frame is read until two reads agree, and the point
// the stroke starts from is checked to belong to the page being written on, so a stroke can never be
// dispatched at coordinates the sheet has already left — or land on the neighbour that took its place.
async function measurePage(selector, expectedPage) {
  let previous = null;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const geometry = await sync(
      `(() => { const el = document.querySelector('${selector} .ink__svg');
        if (!el) return null; const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height,
                 inView: r.top >= -1 && r.bottom <= window.innerHeight + 1 }; })()`
    );
    if (geometry) {
      const steady =
        previous &&
        Math.abs(geometry.left - previous.left) < 0.5 &&
        Math.abs(geometry.top - previous.top) < 0.5 &&
        Math.abs(geometry.width - previous.width) < 0.5;
      const mine = await sync(
        `(() => { const el = document.elementFromPoint(${Math.round(geometry.left + geometry.width * 0.2)}, ${Math.round(geometry.top + geometry.height * 0.24)});
          return el ? String(el.closest('.pdf__page')?.dataset.page || '') === ${JSON.stringify(String(expectedPage))} : false; })()`
      );
      if (geometry.inView && steady && mine) return geometry;
      previous = geometry;
      if (!geometry.inView) await sync(`document.querySelector('${selector}')?.scrollIntoView({ block: 'center' })`);
    }
    await sleep(150);
  }
  throw new Error(`${selector} never settled inside the viewport`);
}

const strokeCount = (selector) =>
  sync(`(() => { const g = document.querySelector('${selector} .ink__svg > g');
    if (!g) return null; return [...g.children].filter((n) => n.tagName.toLowerCase() === 'path' && !n.classList.contains('ink__reference')).length; })()`);

// A 24-bit bitmap is the shortest way to hand the page a real picture: no compressor, no encoder, just a
// header and the pixels the probe then looks for on the sheet.
function writeBmp(file, { width, height, rgb }) {
  const [r, g, b] = rgb;
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixels = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * rowSize + x * 3;
      pixels[at] = b;
      pixels[at + 1] = g;
      pixels[at + 2] = r;
    }
  }
  const header = Buffer.alloc(54);
  header.write('BM', 0, 'ascii');
  header.writeUInt32LE(54 + pixels.length, 2);
  header.writeUInt32LE(54, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(width, 18);
  header.writeInt32LE(height, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  header.writeUInt32LE(pixels.length, 34);
  header.writeInt32LE(2835, 38);
  header.writeInt32LE(2835, 42);
  fs.writeFileSync(file, Buffer.concat([header, pixels]));
  return 54 + pixels.length;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const pictureFile = path.join(OUT_DIR, 'added-page-picture.bmp');
  const pictureBytes = writeBmp(pictureFile, PICTURE);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-added-'));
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
    fs.writeFileSync(path.join(OUT_DIR, 'added-pages-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} added-page browser checks passed`);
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
    await waitFor(`document.querySelector('${PAGE_SELECTOR(1)} canvas.pdf__canvas')`, { label: 'page 1 painted', timeout: 30000 });
    await sleep(400);

    const docId = await documentId();
    if (!docId) throw new Error('the workspace has no document id in its address');

    // ---- 0. the rail offers both ways to add a page ----------------------------------------------------
    const first = await openRail();
    const pageCount = first.length;
    const uprightHeights = first.map((tile) => tile.height);
    const addLabels = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs-head button')].map((el) => el.textContent.trim()))()`);
    check(
      'the rail offers buttons to add blank page, picture page, and import from PDF',
      addLabels.length >= 3 && /blank|فارغة/i.test(addLabels[0]) && /picture|صورة/i.test(addLabels[1]) && /pdf/i.test(addLabels[2]),
      JSON.stringify({ addLabels, pageCount })
    );
    await screenshot(path.join(OUT_DIR, 'added-01-rail.png'));

    // ---- 1. a blank page, put after the page on screen ---------------------------------------------------
    await clickNode('.pdf__thumbs-head button', 0);
    await waitFor(`document.querySelectorAll('.pdf__thumbs [data-slot]').length === ${pageCount + 1}`, { label: 'the blank page in the rail', timeout: 15000 });
    await asleep();
    let rail = await railState();
    let stored = await readStoredSheets(docId);
    const blankTile = rail.find((tile) => tile.page >= ADDED_PAGE_BASE);
    const blankSheet = (stored || []).find((sheet) => sheet.source >= ADDED_PAGE_BASE);
    const neighbour = await readPageMetric(docId, 1);
    const focusing = await waitFor(`document.querySelector('.pdf__scroll')?.dataset.activePage === '${blankTile?.slot}'`, {
      label: 'the reader to be taken to the new page',
      timeout: 10000,
    }).catch(() => false);
    // The page the reader added is named by a number no page of any file can reach, so it can never be
    // mistaken for a page of the document it was put into.
    check(
      'the blank page lands directly after the page on screen, and the reader is taken to it',
      blankTile?.slot === 2 && rail.length === pageCount + 1 && focusing,
      JSON.stringify({ blankTile, slots: rail.slice(0, 3), focusing })
    );
    check(
      'the blank sheet is stored as a page of its own, the size of the page it lands beside',
      blankSheet?.kind === 'blank' &&
        blankSheet.source === blankTile?.page &&
        close(blankSheet.rotation, 0) &&
        close(blankSheet.width, neighbour?.width) &&
        close(blankSheet.height, neighbour?.height),
      JSON.stringify({ blankSheet, neighbour })
    );
    check(
      'the blank sheet is drawn in the rail and in the stack at that size, as white paper',
      Math.abs(blankTile.height - Math.round((RAIL_WIDTH * neighbour.height) / neighbour.width)) <= 2 &&
        (await sync(`document.querySelector('.pdf__page[data-page="${blankTile.page}"] .pdf__page-number') === null`)) &&
        (await pageBox(blankTile.page)) !== null &&
        (await pagePixel(blankTile.page, 0.5, 0.5)).r === 255 &&
        (await pagePixel(blankTile.page, 0.5, 0.5)).a === 255,
      JSON.stringify({
        tileHeight: blankTile.height,
        expected: Math.round((RAIL_WIDTH * neighbour.height) / neighbour.width),
        box: await pageBox(blankTile.page),
        pixel: await pagePixel(blankTile.page, 0.5, 0.5),
      })
    );
    await screenshot(path.join(OUT_DIR, 'added-02-blank.png'));

    // ---- 2. writing on the page the reader added ---------------------------------------------------------
    await clickNode('.ws__rail-group button', 1);
    const tool = await sync(`document.querySelector('.ink__layer')?.dataset.tool`);
    if (tool !== 'pen') throw new Error(`the pen never became active (got ${tool})`);
    await fitToPage();
    const sheetBox = await measurePage(PAGE_SELECTOR(blankTile.page), blankTile.page);
    const at = (fx, fy) => ({ x: Math.round(sheetBox.left + sheetBox.width * fx), y: Math.round(sheetBox.top + sheetBox.height * fy) });
    const line = [at(0.2, 0.24), at(0.34, 0.27), at(0.48, 0.3), at(0.62, 0.33), at(0.74, 0.36)];
    await movePointerTo(line[0].x, line[0].y);
    await mouseButton('mousePressed', line[0].x, line[0].y, { button: 'left', buttons: 1, pointerType: 'mouse' });
    for (const point of line.slice(1)) {
      await mouseButton('mouseMoved', point.x, point.y, { buttons: 1, pointerType: 'mouse' });
      await sleep(16);
    }
    await mouseButton('mouseReleased', line[line.length - 1].x, line[line.length - 1].y, { button: 'left', buttons: 0, pointerType: 'mouse' });
    await sleep(1200);
    const blankInk = await readStoredInk(blankTile.page);
    const blankStrokes = await strokeCount(PAGE_SELECTOR(blankTile.page));
    check(
      'a stroke written on the page the reader added is stored against that page and painted on it',
      blankInk.length === 1 && blankInk[0].points >= 2 && blankStrokes === 1,
      JSON.stringify({ blankInk, blankStrokes })
    );
    await screenshot(path.join(OUT_DIR, 'added-03-ink.png'));

    // ---- 3. the added page survives a reload --------------------------------------------------------------
    await reloadWorkspace(`${BASE_URL}/workspace/${docId}`);
    await openRail();
    const reloadedTiles = await addedTiles();
    const reloadedStored = (await readStoredSheets(docId))?.find((sheet) => sheet.source >= ADDED_PAGE_BASE);
    const reloadedInk = await readStoredInk(blankTile.page);
    check(
      'the page the reader added is read back unchanged, with its own ink, after a reload',
      reloadedTiles.length === 1 &&
        reloadedTiles[0].page === blankTile.page &&
        Math.abs(reloadedTiles[0].height - blankTile.height) <= 2 &&
        JSON.stringify(reloadedStored) === JSON.stringify(blankSheet) &&
        reloadedInk.length === 1,
      JSON.stringify({ reloadedTiles, reloadedStored, reloadedInk })
    );
    await screenshot(path.join(OUT_DIR, 'added-04-reloaded.png'));

    // ---- 4. a picture becomes a page of its own ------------------------------------------------------------
    await setFileOnInput('.pdf__thumbs-head input[type="file"]', pictureFile);
    await waitFor(`document.querySelectorAll('.pdf__thumbs [data-page]').length > ${reloadedTiles.length + pageCount - 1}`, {
      label: 'the picture page in the rail',
      timeout: 15000,
    });
    await asleep();
    rail = await railState();
    stored = await readStoredSheets(docId);
    const pictureTile = rail.find((tile) => tile.page > blankTile.page);
    const pictureSheet = (stored || []).find((sheet) => sheet.kind === 'image');
    const assets = await readAssets(docId);
    check(
      'a picture from this device becomes a page of its own, at the picture\'s own size',
      pictureSheet?.source === pictureTile?.page &&
        pictureSheet.kind === 'image' &&
        close(pictureSheet.width, PICTURE.width * POINTS_PER_PIXEL) &&
        close(pictureSheet.height, PICTURE.height * POINTS_PER_PIXEL) &&
        typeof pictureSheet.assetId === 'string' &&
        pictureSheet.assetId.length > 0,
      JSON.stringify({ pictureSheet, pictureTile })
    );
    check(
      'the bytes behind the picture are kept in the assets store, filed against this document',
      assets.length === 1 &&
        assets[0].id === pictureSheet?.assetId &&
        assets[0].type === 'image/bmp' &&
        assets[0].sizeBytes === pictureBytes &&
        assets[0].bytes === pictureBytes,
      JSON.stringify({ assets, pictureBytes })
    );
    check(
      'the picture page paints the picture, in the rail and in the stack',
      Math.abs(pictureTile.height - Math.round((RAIL_WIDTH * PICTURE.height) / PICTURE.width)) <= 2 &&
        (await pagePixel(pictureTile.page, 0.5, 0.5)).r === PICTURE.rgb[0] &&
        (await pagePixel(pictureTile.page, 0.5, 0.5)).g === PICTURE.rgb[1] &&
        (await pagePixel(pictureTile.page, 0.9, 0.9)).r === PICTURE.rgb[0],
      JSON.stringify({
        tileHeight: pictureTile.height,
        expected: Math.round((RAIL_WIDTH * PICTURE.height) / PICTURE.width),
        pixel: await pagePixel(pictureTile.page, 0.5, 0.5),
      })
    );
    check(
      'two pages the reader added are never handed the same number',
      (await addedTiles()).length === 2 && pictureSheet.source !== blankSheet.source && pictureSheet.source > blankSheet.source,
      JSON.stringify({ blank: blankSheet.source, picture: pictureSheet?.source })
    );
    await screenshot(path.join(OUT_DIR, 'added-05-picture.png'));

    // ---- 5. taking an added page back out ------------------------------------------------------------------
    const blankSlot = await clickTileTool(blankTile.page, 3);
    await waitFor(`document.querySelector('.pdf__thumb[data-page="${blankTile.page}"]') === null`, { label: 'the blank page to leave the rail', timeout: 10000 });
    await asleep();
    stored = await readStoredSheets(docId);
    check(
      'taking the blank page out drops its slot, its number and the ink written on it',
      blankSlot === 2 &&
        !(stored || []).some((sheet) => sheet.source === blankTile.page) &&
        (await readStoredInk(blankTile.page)).length === 0,
      JSON.stringify({ blankSlot, stored: (stored || []).length, ink: await readStoredInk(blankTile.page) })
    );

    await clickTileTool(pictureTile.page, 3);
    await waitFor(`document.querySelector('.pdf__thumb[data-page="${pictureTile.page}"]') === null`, { label: 'the picture page to leave the rail', timeout: 10000 });
    await asleep();
    stored = await readStoredSheets(docId);
    const assetsAfter = await readAssets(docId);
    check(
      'taking the picture page out takes its bytes with it, because nothing points at them any more',
      assetsAfter.length === 0 && !(stored || []).some((sheet) => sheet.assetId === pictureSheet.assetId),
      JSON.stringify({ assetsAfter, stored: (stored || []).length })
    );
    await screenshot(path.join(OUT_DIR, 'added-06-removed.png'));

    // ---- 6. a number that has been handed out is never handed out again ------------------------------------
    await clickNode('.pdf__thumbs-head button', 0);
    // The page that comes next is a new page with a new number, never the number the removed page held.
    await waitFor(`[...document.querySelectorAll('.pdf__thumbs [data-page]')].some((el) => Number(el.dataset.page) > ${pictureSheet.source})`, {
      label: 'the next blank page',
      timeout: 15000,
    });
    await asleep();
    stored = await readStoredSheets(docId);
    const nextSheet = (stored || []).find((sheet) => sheet.source >= ADDED_PAGE_BASE);
    check(
      'the number of a page that was taken out is never handed to the page that comes next',
      nextSheet?.source > pictureSheet.source && (await readStoredInk(nextSheet.source)).length === 0,
      JSON.stringify({ next: nextSheet?.source, blank: blankSheet.source, picture: pictureSheet.source, ink: await readStoredInk(nextSheet?.source) })
    );

    // ---- 7. "Original order" puts the file back and takes the added pages with it --------------------------
    const beforeReset = await railState();
    await clickNode('.pdf__thumbs-reset');
    await waitFor(`document.querySelectorAll('.pdf__thumbs [data-slot]').length === ${pageCount}`, { label: 'the file\'s own pages', timeout: 15000 });
    await asleep();
    const afterReset = await railState();
    check(
      '"Original order" puts the file back as it was imported and takes the added pages with them',
      beforeReset.length === pageCount + 1 &&
        afterReset.every((tile, index) => tile.slot === index + 1 && tile.page === index + 1 && tile.height === uprightHeights[index]) &&
        (await readStoredSheets(docId)) === null &&
        (await readStoredInk(nextSheet.source)).length === 0 &&
        (await readAssets(docId)).length === 0,
      JSON.stringify({
        beforeReset: beforeReset.length,
        heights: afterReset.slice(0, 2).map((tile) => tile.height),
        stored: await readStoredSheets(docId),
        assets: await readAssets(docId),
      })
    );
    await screenshot(path.join(OUT_DIR, 'added-07-original-order.png'));

    // ---- 8. nothing threw ------------------------------------------------------------------------------------
    check('nothing threw in the page while the added pages were driven', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));

    // ---- D3: Import pages from another PDF -------------------------------------------------------------------
    // Prepare test PDF with different content
    const SOURCE_PDF_3P = path.resolve(ROOT, 'test-files/test-100p.pdf');
    const beforeImport = await railState();
    
    // Check if PDF import button exists
    const buttonLabels = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs-head button')].map((el) => el.textContent.trim()))()`);
    const hasPdfButton = buttonLabels.some((label) => /pdf|PDF/i.test(label));
    
    check(
      'the rail offers buttons to add blank page, picture page, and import from PDF',
      hasPdfButton && buttonLabels.length >= 3,
      JSON.stringify({ buttonLabels, count: buttonLabels.length })
    );
    
    if (hasPdfButton) {
      // Open import dialog by clicking the PDF button
      const addPdfButtonIndex = buttonLabels.findIndex((label) => /pdf|PDF/i.test(label));
      await clickNode('.pdf__thumbs-head button', addPdfButtonIndex);
      await sleep(200);
      
      // Set the PDF file directly without checking
      try {
        await setFileOnInput('input[type="file"]:last-of-type', SOURCE_PDF_3P);
        await sleep(500);
        
        // Wait for import UI to appear
        const hasImportUI = await waitFor(`document.querySelector('.pdf__thumbs-import-row') !== null`, {
          label: 'import UI with range inputs',
          timeout: 10000
        }).catch(() => false);
        
        check(
          'the import dialog appears after selecting a PDF file',
          hasImportUI,
          'import UI not found'
        );
        
        if (hasImportUI) {
          // Get the PDF page count
          const importData = await sync(`(() => {
            const row = document.querySelector('.pdf__thumbs-import-row');
            if (!row) return null;
            const inputs = [...row.querySelectorAll('input[type="number"]')];
            const buttons = [...row.querySelectorAll('button')];
            return {
              from: parseInt(inputs[0]?.value || '1'),
              to: parseInt(inputs[1]?.value || '1'),
              maxTo: parseInt(inputs[1]?.max || '1'),
              buttonCount: buttons.length
            };
          })()`);
          
          check(
            'the PDF import dialog shows the page range of the foreign PDF',
            importData !== null && importData.from === 1 && importData.maxTo >= 2,
            JSON.stringify(importData)
          );
          
          // Modify range to import only 1 page (first page) to speed up test. The range lives in the
          // dialog's own state, so the value is written through the setter React watches and announced
          // with the event it listens for; writing straight onto the node leaves the state untouched.
          if (importData && importData.to > 1) {
            await sync(`(() => {
              const row = document.querySelector('.pdf__thumbs-import-row');
              const inputs = [...row?.querySelectorAll('input[type="number"]') || []];
              const node = inputs[1];
              if (!node) return false;
              const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
              setter.call(node, '1');
              node.dispatchEvent(new Event('input', { bubbles: true }));
              return true;
            })()`);
            await sleep(100);
            const narrowed = await sync(`(() => { const el = document.querySelectorAll('.pdf__thumbs-import-row input[type="number"]')[1]; return el ? el.value : null; })()`);
            if (narrowed !== '1') throw new Error(`the range would not narrow to one page (got ${narrowed})`);
          }
          
          // Click the confirm button to import pages 1-1
          const confirmClicked = await sync(`(() => {
            const row = document.querySelector('.pdf__thumbs-import-row');
            const buttons = [...row?.querySelectorAll('button') || []];
            const confirmBtn = buttons.find((btn) => btn.textContent.includes('Insert') || btn.textContent.includes('إدراج'));
            if (confirmBtn) {
              confirmBtn.click();
              return true;
            }
            return false;
          })()`);
          
          check(
            'the import confirmation button can be clicked',
            confirmClicked,
            'confirm button not found'
          );
          
          if (confirmClicked) {
            await waitFor(`document.querySelectorAll('.pdf__thumbs [data-page]').length > ${beforeImport.length}`, {
              label: 'imported pages in the rail',
              timeout: 120000
            });
            await asleep();
            
            // Verify the imported pages. "Original order" has just dropped the arrangement and the pages
            // that were added to it, so the imported page is the only added page in the sequence now and
            // its number is read against the sequence it actually landed in, not a number from before.
            const afterImport = await railState();
            const importStored = (await readStoredSheets(docId)) || [];
            const importedTiles = afterImport.filter((tile) => tile.page >= ADDED_PAGE_BASE);
            const importedSheets = importStored.filter((sheet) => sheet.kind === 'image' && sheet.source >= ADDED_PAGE_BASE);
            const importAssets = await readAssets(docId);
            const sources = afterImport.map((tile) => tile.page);
            
            check(
              'the imported PDF pages are inserted as image pages at the current position',
              importedTiles.length === 1 && afterImport.length === beforeImport.length + 1,
              JSON.stringify({ tiles: importedTiles.length, total: afterImport.length, before: beforeImport.length })
            );
            
            check(
              'each imported page is stored as a rasterized image asset',
              importedSheets.length === 1 && 
              importedSheets.every((sheet) => sheet.kind === 'image' && sheet.assetId) &&
              importAssets.length >= 1 &&
              importAssets.every((asset) => asset.type.includes('image')),
              JSON.stringify({ sheets: importedSheets.length, assets: importAssets.length })
            );
            
            check(
              'the imported page is given a number of its own, held by no other page in the sequence',
              new Set(sources).size === sources.length &&
                importedSheets.length === 1 &&
                importedSheets[0].source === importedTiles[0]?.page,
              JSON.stringify({ imported: importedSheets[0]?.source, tile: importedTiles[0]?.page, sources })
            );
            
            await screenshot(path.join(OUT_DIR, 'added-08-import.png'));
          }
        }
      } catch (error) {
        check('PDF import file upload works', false, error?.message || 'File upload failed');
      }
    }
    
    check('nothing threw in the page during PDF import', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));
  } catch (error) {
    check('the added-page browser run completed', false, error?.stack || error?.message || String(error));
  } finally {
    finish();
  }
}

const asleep = () => sleep(300);

main();
