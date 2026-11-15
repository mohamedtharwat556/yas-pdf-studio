#!/usr/bin/env node
// Phase 05 browser verification: drive the real workspace in Chrome over CDP and prove the geometry
// engine where it actually lives — snapping, angle measurement, regular polygons, the four constructions,
// the grid, the ruler and the protractor — then export through the toolbar and read the written bytes back
// so the proof is that the shapes and the degree number are inside the PDF and the aids are not.
//
//   npm run preview
//   node scripts/browser-geometry-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
// Evidence lands in probe-out/: screenshots, the exported PDF, the ink rows read from IndexedDB and
// results.json.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { createPageFrame } from '../src/engines/export/pageSpace.js';
import { directionGap, normalizeDirection } from '../src/engines/geometry/snap.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : fallback;
};
const BASE_URL = arg('url', 'http://localhost:4173');
const OUT_DIR = path.resolve(ROOT, arg('out', 'probe-out'));
const CHROME = arg('chrome', process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const CDP_PORT = Number(arg('port', 9333));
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
    // A rejected CDP call names the request it came from, otherwise an evaluate that hands back something
    // Chrome refuses to serialise dies with a message that says which page query failed nowhere useful.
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

async function mouse(type, x, y, { clickCount = 1, modifiers, buttons } = {}) {
  await session.send('Input.dispatchMouseEvent', {
    type,
    x: Math.round(x),
    y: Math.round(y),
    button: type === 'mouseMoved' ? 'none' : 'left',
    buttons: buttons ?? (type === 'mouseReleased' || type === 'mouseMoved' ? 0 : 1),
    clickCount,
    pointerType: 'mouse',
    ...(modifiers ? { modifiers } : {}),
  });
}

// The browser hit-tests a press against the pointer position it already knows, not against the coordinates
// in the press itself. After a control in the rail has been clicked the known position sits over the rail,
// and at the very start of a run it is nowhere useful at all, so a press can land on something other than
// the sheet and leave no stroke behind. Moving the pointer onto the target first is what makes the gesture
// reach the page every time.
async function moveTo(x, y) {
  await mouse('mouseMoved', x, y);
}

async function drag(points) {
  const [first, ...rest] = points;
  await moveTo(first.x, first.y);
  await mouse('mousePressed', first.x, first.y);
  for (const point of rest) await mouse('mouseMoved', point.x, point.y, { buttons: 1 });
  await mouse('mouseReleased', rest[rest.length - 1].x, rest[rest.length - 1].y);
}

async function tap(x, y) {
  await moveTo(x, y);
  await mouse('mousePressed', x, y);
  await mouse('mouseReleased', x, y);
}

async function doubleTap(x, y) {
  await moveTo(x, y);
  await mouse('mousePressed', x, y);
  await mouse('mouseReleased', x, y);
  await mouse('mousePressed', x, y, { clickCount: 2 });
  await mouse('mouseReleased', x, y, { clickCount: 2 });
}

async function clickAt(selector, index = 0) {
  const read = () => sync(
    `(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, disabled: el.disabled,
               hit: (() => { const h = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
                 return h ? (el === h || el.contains(h) || h.contains(el)) : false; })() }; })()`
  );
  let box = await read();
  if (!box) throw new Error(`no element for ${selector}[${index}]`);
  if (box.disabled) throw new Error(`${selector}[${index}] is disabled and cannot be pressed`);
  // A control the pointer cannot reach is a control the teacher cannot press either, so the position is
  // read again after the scroll has settled instead of being guessed from the frame the scroll started in.
  if (!box.hit) {
    await sleep(150);
    box = await read();
    if (!box.hit) throw new Error(`${selector}[${index}] is covered by another element at ${box.x},${box.y}`);
  }
  await mouse('mousePressed', box.x, box.y);
  await mouse('mouseReleased', box.x, box.y);
  await remeasure();
  return box;
}

async function screenshot(file) {
  const shot = await session.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
}

async function pressKey(key, code, vk) {
  for (const type of ['keyDown', 'keyUp']) {
    await session.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  }
}

// The rail is the app's own surface: nine ink buttons in the first group, eight geometry tiles in the
// second, then the snap and grid toggles and the sides stepper in the rows.
async function pickTool(selector, index, id) {
  await clickAt(selector, index);
  const active = await sync(`document.querySelector('.ink__layer')?.dataset.tool`);
  if (active !== id) throw new Error(`the ${id} tool never became active (got ${active})`);
}

async function measurePage(pageSelector) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const geometry = await sync(
      `(() => { const el = document.querySelector(${JSON.stringify(pageSelector)} + ' .ink__svg');
        if (!el) return null; const r = el.getBoundingClientRect(); const vb = el.getAttribute('viewBox').split(/\\s+/).map(Number);
        return { left: r.left, top: r.top, width: r.width, height: r.height,
                 vw: vb[2], vh: vb[3], inView: r.top >= -1 && r.bottom <= window.innerHeight + 1 }; })()`
    );
    if (!geometry) throw new Error(`no overlay for ${pageSelector}`);
    if (geometry.inView) return geometry;
    await sync(`document.querySelector(${JSON.stringify(pageSelector)})?.scrollIntoView({ block: 'center' })`);
    await sleep(400);
  }
  throw new Error(`${pageSelector} never fits inside the viewport`);
}

const PAGE_SELECTOR = '.pdf__page[data-page="1"]';
// The page can move under the pointer: a rail button that changes the layout, an export notice that pushes
// the canvas down, a zoom the app re-applies. Every gesture therefore aims at the sheet as it is right now,
// measured again after anything that clicks a control.
let sheet = null;
async function remeasure() {
  const mounted = await sync(`!!document.querySelector('${PAGE_SELECTOR} .ink__svg')`);
  // Controls clicked before a page is on screen (the import screen) have no sheet to aim at.
  if (!mounted) return sheet;
  sheet = await measurePage(PAGE_SELECTOR);
  return sheet;
}

function projector() {
  return ([x, y]) => {
    const geometry = sheet;
    const screen = {
      x: Math.round(geometry.left + (x * geometry.width) / geometry.vw),
      y: Math.round(geometry.top + (y * geometry.height) / geometry.vh),
    };
    return { screen, display: [((screen.x - geometry.left) / geometry.width) * geometry.vw, ((screen.y - geometry.top) / geometry.height) * geometry.vh] };
  };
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

// The ink row for the page is what a reload would read back, so the stored shape is the real evidence.
async function readInk() {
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
    const settings = await new Promise((resolve, reject) => {
      const request = db.transaction('settings', 'readonly').objectStore('settings').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    const page = rows.filter((row) => row.pageNumber === 1).reduce((sum, row) => sum.concat(row.items || []), []);
    // The page hands back a string rather than the object: a stored row is exactly the kind of structure a
    // serialising devtools call can choke on, and the probe should report the ink, not the transport.
    return JSON.stringify({ items: page, settings: Object.fromEntries(settings.map((row) => [row.key, row.value])), rows: rows.length });
  })()`);
  return JSON.parse(raw);
}

// The ink row is written once the pen stops moving (a 400 ms debounce inside the app), so the probe waits
// for the row to grow instead of guessing how long a save takes. A gesture that adds nothing is a failure on
// its own, and this says so at the gesture rather than three sections later.
async function inkUntil(predicate, label) {
  const deadline = Date.now() + 5000;
  for (;;) {
    const ink = await readInk();
    if (predicate(ink.items)) return ink;
    if (Date.now() > deadline) throw new Error(`${label}: the stored row never settled (${ink.items.length} items in ${ink.rows} rows)`);
    await sleep(150);
  }
}

async function inkAfter(previous, label) {
  return inkUntil((items) => items.length > previous, label);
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

function shownText(content) {
  const parts = [];
  for (const match of content.matchAll(/<([0-9A-Fa-f\s]+)>\s*Tj/g)) parts.push(Buffer.from(match[1].replace(/\s+/g, ''), 'hex').toString('latin1'));
  for (const match of content.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)) parts.push(match[1].replace(/\\([()\\])/g, '$1'));
  return parts.join('\n');
}

// Each painted line is one `m` followed by one `l`; drawSvgPath writes its operands inside a scale(1,-1),
// so a raw y is the negated user-space height. For a page the reader sees unrotated, display y is what is
// left after undoing the MediaBox flip.
function paintedSegments(content, frame) {
  const pairs = [...content.matchAll(/(-?[\d.]+)\s+(-?[\d.]+)\s+m\s+(-?[\d.]+)\s+(-?[\d.]+)\s+l\b/g)];
  return pairs.map((match) => {
    const from = { x: Number(match[1]), y: -Number(match[2]) };
    const to = { x: Number(match[3]), y: -Number(match[4]) };
    return { a: userToDisplay(from, frame), b: userToDisplay(to, frame) };
  });
}

function userToDisplay(point, frame) {
  if (frame.rotation === 0) return { x: point.x - frame.originX, y: frame.height - (point.y - frame.originY) };
  if (frame.rotation === 90) return { x: point.y - frame.originY, y: point.x - frame.originX };
  if (frame.rotation === 180) return { x: frame.width - (point.x - frame.originX), y: point.y - frame.originY };
  return { x: frame.height - (point.y - frame.originY), y: frame.width - (point.x - frame.originX) };
}

const segmentOf = (item) => ({ a: item.points[0], b: item.points[item.points.length - 1] });
const directionOf = (segment) => normalizeDirection(Math.atan2(segment.b.y - segment.a.y, segment.b.x - segment.a.x));
const same = (a, b, tolerance = 0.75) => Math.abs(a.x - b.x) <= tolerance && Math.abs(a.y - b.y) <= tolerance;
const closeEnough = (list, point, tolerance = 1.5) => list.some((item) => Math.hypot(item.x - point.x, item.y - point.y) <= tolerance);

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-geometry-'));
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
    fs.writeFileSync(path.join(OUT_DIR, 'geometry-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} geometry browser checks passed`);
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
    await waitFor(`document.querySelector('.pdf__page[data-page="1"] canvas.pdf__canvas')`, { label: 'page 1 painted', timeout: 30000 });
    const zoomLabel = await fitToPage();
    await remeasure();
    check('the worksheet is offered whole to the teacher', Math.round(sheet.vw) === 595 && Math.round(sheet.vh) === 842 && sheet.inView, `${zoomLabel} ${JSON.stringify(sheet)}`);
    const at = projector();
    const rail = '.ws__rail-group button';
    const tiles = '.ws__rail-grid button';
    const toggles = '.ws__rail-row button';

    // ---- 1. a base line, and the magnet that finds its end ---------------------------------------------
    await pickTool(rail, 3, 'line');
    await drag([at([100, 260]).screen, at([380, 260]).screen]);
    let ink = await inkAfter(0, 'the line drag');
    const base = ink.items[0];
    let made = ink.items.length;
    check('the line tool commits one straight item', made === 1 && base.tool === 'line' && base.points.length === 2, JSON.stringify(ink.items));

    await drag([at([374, 254]).screen, at([374, 330]).screen]);
    ink = await inkAfter(made, 'the magnet drag');
    const magnet = ink.items[made];
    made = ink.items.length;
    check(
      'a drag that starts beside an endpoint lands exactly on it',
      same(segmentOf(magnet).a, segmentOf(base).b),
      JSON.stringify({ wanted: segmentOf(base).b, got: segmentOf(magnet).a })
    );

    // ---- 2. the two constructions that need a reference -------------------------------------------------
    await pickTool(tiles, 2, 'parallel');
    await drag([at([200, 260]).screen, at([200, 340]).screen]);
    ink = await inkAfter(made, 'the parallel construction');
    const parallel = ink.items[made];
    made = ink.items.length;
    await pickTool(tiles, 3, 'perpendicular');
    await drag([at([300, 260]).screen, at([300, 430]).screen]);
    ink = await inkAfter(made, 'the perpendicular drop');
    const drop = ink.items[made];
    made = ink.items.length;
    check('the parallel tool commits a line as long as its reference', Math.abs(Math.abs(segmentOf(parallel).b.x - segmentOf(parallel).a.x) - 280) < 3, JSON.stringify(segmentOf(parallel)));
    check('a parallel really is parallel on the page', parallel && directionGap(directionOf(segmentOf(base)), directionOf(segmentOf(parallel))) < 0.001, parallel ? JSON.stringify({ a: directionOf(segmentOf(base)), b: directionOf(segmentOf(parallel)) }) : 'no parallel item');
    check(
      'a perpendicular dropped from a point meets its reference at a right angle',
      directionGap(directionOf(segmentOf(base)) + Math.PI / 2, directionOf(segmentOf(drop))) < 0.001,
      JSON.stringify({ drop: segmentOf(drop) })
    );
    check('a construction is stored as an ordinary line', drop.tool === 'line' && drop.points.length === 2, JSON.stringify(drop));
    await screenshot(path.join(OUT_DIR, 'geometry-01-constructions.png'));

    // ---- 3. the midpoint tick ---------------------------------------------------------------------------
    await pickTool(tiles, 5, 'midpoint');
    await tap(at([240, 262]).screen.x, at([240, 262]).screen.y);
    ink = await inkAfter(made, 'the midpoint tick');
    const tick = ink.items[made];
    made = ink.items.length;
    const middle = { x: (segmentOf(base).a.x + segmentOf(base).b.x) / 2, y: (segmentOf(base).a.y + segmentOf(base).b.y) / 2 };
    check(
      'the midpoint tool marks the true centre of the segment',
      closeEnough([segmentOf(tick).a, segmentOf(tick).b], middle, 8) && tick.points.length === 2,
      JSON.stringify({ middle, tick: segmentOf(tick) })
    );

    // ---- 4. a measured angle and its bisector ------------------------------------------------------------
    await pickTool(tiles, 0, 'angle');
    for (const point of [[120, 620], [320, 620], [120, 480]]) await tap(at(point).screen.x, at(point).screen.y);
    ink = await inkAfter(made, 'the three taps of an angle');
    const angle = ink.items.filter((item) => item.tool === 'angle').pop();
    made = ink.items.length;
    check('three taps become one angle of exactly three points', Boolean(angle) && angle.points.length === 3, JSON.stringify(angle));
    const label = await sync(`document.querySelector('.ink__angle')?.textContent || null`);
    check('the angle is numbered on the board', /^([0-9]+)°$/.test(String(label)), label);

    await pickTool(tiles, 4, 'bisector');
    await tap(at([200, 620]).screen.x, at([200, 620]).screen.y);
    ink = await inkAfter(made, 'the bisector');
    const bisector = ink.items[made];
    made = ink.items.length;
    const arms = angle.points;
    const half = (Math.atan2(arms[1].y - arms[0].y, arms[1].x - arms[0].x) + Math.atan2(arms[2].y - arms[0].y, arms[2].x - arms[0].x)) / 2;
    check(
      'one tap on an angle splits it in two equal halves',
      bisector && same(segmentOf(bisector).a, arms[0]) && directionGap(directionOf(segmentOf(bisector)), half) < 0.002,
      JSON.stringify({ bisector: bisector && segmentOf(bisector), half })
    );
    await screenshot(path.join(OUT_DIR, 'geometry-02-angle.png'));

    // ---- 5. a regular polygon, and the sides stepper -----------------------------------------------------
    await pickTool(tiles, 1, 'polygon');
    await drag([at([470, 700]).screen, at([520, 700]).screen]);
    ink = await inkAfter(made, 'the hexagon drag');
    const hexagon = ink.items[made];
    made = ink.items.length;
    check('a polygon stores its centre, its corner and six sides', hexagon.tool === 'polygon' && hexagon.points.length === 2 && hexagon.sides === 6, JSON.stringify(hexagon));
    await clickAt(toggles, 4);
    await clickAt(toggles, 4);
    check('the rail counts the sides up to eight', (await sync(`document.querySelector('.ws__rail-value')?.firstChild?.textContent.trim() || null`)) === '8');
    await drag([at([470, 780]).screen, at([520, 780]).screen]);
    ink = await inkAfter(made, 'the octagon drag');
    const octagon = ink.items[made];
    made = ink.items.length;
    check('the rail changes the number of sides the next shape gets', octagon.tool === 'polygon' && octagon.sides === 8 && octagon !== hexagon, JSON.stringify(octagon));
    const corners = await sync(
      `(() => { const path = [...document.querySelectorAll('.ink__svg path')].map((el) => el.getAttribute('d')).filter((d) => d && /Z$/.test(d));
        return { closed: path.length, longest: path.sort((a, b) => b.length - a.length)[0] || null }; })()`
    );
    check('the polygon is painted as a closed figure', corners.closed >= 2 && /Z$/.test(String(corners.longest)), JSON.stringify(corners));

    // The rail is read at arm's length on a board, so a caption broken in the middle of a word is a defect,
    // not a typographic taste: every word has to fit the box it was given.
    const broken = await sync(
      `(() => { const worst = [];
        for (const el of document.querySelectorAll('.ws__rail-caption')) {
          const style = getComputedStyle(el);
          const probe = document.createElement('span');
          probe.style.cssText = 'position:absolute;left:-9999px;visibility:hidden;white-space:nowrap;'
            + 'font-family:' + style.fontFamily + ';font-size:' + style.fontSize + ';font-weight:' + style.fontWeight
            + ';letter-spacing:' + style.letterSpacing;
          const words = (el.textContent || '').trim().split(/\\s+/);
          probe.textContent = words.reduce((longest, word) => (word.length > longest.length ? word : longest), '');
          document.body.appendChild(probe);
          const width = probe.getBoundingClientRect().width;
          document.body.removeChild(probe);
          const box = el.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
          if (width > box + 0.5) worst.push({ text: el.textContent.trim(), word: Math.round(width), box: Math.round(box) });
        }
        return worst; })()`
    );
    check('no rail caption is broken in the middle of a word', broken.length === 0, JSON.stringify(broken));

    // ---- 6. undo takes the last shape away ---------------------------------------------------------------
    const before = ink.items.length;
    for (const type of ['keyDown', 'keyUp']) {
      await session.send('Input.dispatchKeyEvent', { type, key: 'z', code: 'KeyZ', modifiers: 2, windowsVirtualKeyCode: 90, nativeVirtualKeyCode: 90 });
    }
    ink = await inkUntil((items) => items.length === before - 1, 'undo to take the octagon away');
    made = ink.items.length;
    check('undo removes the construction just made', ink.items.length === before - 1, JSON.stringify({ before, after: ink.items.length }));

    // ---- 7. the grid: seen, obeyed, never printed --------------------------------------------------------
    await clickAt(toggles, 1);
    await waitFor(`document.querySelector('.ink__grid')`, { label: 'the grid' });
    const gridInfo = await sync(
      `(() => { const g = document.querySelector('.ink__grid'); if (!g) return null;
        const paths = [...g.querySelectorAll('path')].map((el) => el.getAttribute('d'));
        return { paths: paths.length, vertical: (paths[0].match(/M/g) || []).length, horizontal: (paths[1].match(/M/g) || []).length }; })()`
    );
    check('switching the grid on lays graph paper over the page', gridInfo && gridInfo.paths === 2 && gridInfo.vertical >= 20 && gridInfo.horizontal >= 30, JSON.stringify(gridInfo));
    await pickTool(rail, 4, 'rectangle');
    await drag([at([123, 743]).screen, at([247, 789]).screen]);
    ink = await inkAfter(made, 'the rectangle over the grid');
    const box = ink.items[made];
    made = ink.items.length;
    const onGrid = (point) => Math.abs(point.x % 20) < 0.01 && Math.abs(point.y % 20) < 0.01;
    check('a shape dragged over the grid lands on the crossing it was aimed at', box.tool === 'rectangle' && box.points.every(onGrid), JSON.stringify(box && box.points));

    // ---- 8. the magnet can be switched off, and the grid stays up -----------------------------------------
    await clickAt(toggles, 0);
    await sleep(200);
    await pickTool(rail, 3, 'line');
    // Aimed four points beside the parallel's own end: with the magnet on that end wins, with it off the
    // finger does — which is what this section is about. The grid stays visible for the export below.
    const aim = at([104, 342]);
    await drag([aim.screen, at([170, 430]).screen]);
    ink = await inkAfter(made, 'the free line with snapping off');
    const free = ink.items[made];
    made = ink.items.length;
    const parallelEnd = segmentOf(parallel).a;
    check(
      'with snapping off the page keeps the point the finger chose',
      !same(segmentOf(free).a, parallelEnd, 0.9) && Math.abs(segmentOf(free).a.x - aim.display[0]) <= 1.5 && Math.abs(segmentOf(free).a.y - aim.display[1]) <= 1.5,
      JSON.stringify({ aimed: aim.display, got: segmentOf(free).a, wouldHaveBeen: parallelEnd })
    );
    const storedSettings = (await readInk()).settings;
    check('the geometry choices are stored as settings', storedSettings.geometrySnap === false && storedSettings.geometryGrid === true, JSON.stringify(storedSettings));

    // ---- 9. the ruler and the protractor -----------------------------------------------------------------
    await pickTool(tiles, 6, 'ruler');
    await tap(at([200, 520]).screen.x, at([200, 520]).screen.y);
    await sleep(300);
    const ruler = await sync(
      `(() => { const aid = document.querySelector('.ink__aid--ruler'); if (!aid) return null;
        const body = aid.querySelector('.ink__aid-body');
        return { width: Number(body.getAttribute('width')), ticks: aid.querySelectorAll('.ink__aid-tick').length,
                 majors: aid.querySelectorAll('.ink__aid-tick--major').length, transform: aid.getAttribute('transform') }; })()`
    );
    check('the ruler is a true fifteen centimetres of page', ruler && Math.abs(ruler.width - 425.2) < 1.5, JSON.stringify(ruler));
    check('the ruler is graduated in millimetres with numbered centimetres', ruler && ruler.ticks === 151 && ruler.majors === 16, ruler && JSON.stringify({ ticks: ruler.ticks, majors: ruler.majors }));
    const rp = at([200, 520]).screen;
    await drag([rp, at([260, 560]).screen]);
    await sleep(300);
    const movedRuler = await sync(`document.querySelector('.ink__aid--ruler')?.getAttribute('transform') || null`);
    check('the ruler follows the finger', movedRuler && movedRuler !== ruler.transform, JSON.stringify({ before: ruler.transform, after: movedRuler }));

    await pickTool(rail, 1, 'pen');
    await drag([at([150, 560]).screen, at([300, 560]).screen]);
    ink = await inkAfter(made, 'the pen stroke beside the ruler');
    made = ink.items.length;
    check('a pen stroke still draws beside a laid-down ruler', ink.items[made - 1].tool === 'pen' && Boolean(await sync(`!!document.querySelector('.ink__aid--ruler')`)), JSON.stringify(segmentOf(ink.items[made - 1])));

    await pickTool(tiles, 6, 'ruler');
    await sleep(200);
    await doubleTap(at([260, 560]).screen.x, at([260, 560]).screen.y);
    await sleep(300);
    check('a double tap puts the ruler away', (await sync(`!!document.querySelector('.ink__aid--ruler')`)) === false);

    await pickTool(tiles, 7, 'protractor');
    await tap(at([300, 640]).screen.x, at([300, 640]).screen.y);
    await sleep(300);
    const protractor = await sync(
      `(() => { const aid = document.querySelector('.ink__aid--protractor'); if (!aid) return null;
        const labels = [...aid.querySelectorAll('.ink__aid-label')].map((el) => el.textContent);
        return { marks: aid.querySelectorAll('.ink__aid-tick').length, majors: aid.querySelectorAll('.ink__aid-tick--major').length,
                 arc: /A\\s110\\s110/.test(aid.querySelector('path').getAttribute('d')),
                 ninety: labels.includes('90'), zero: labels.includes('0'), oneEighty: labels.includes('180') }; })()`
    );
    // Thirty-seven graduations every five degrees plus the baseline the scale is read from, and the ten
    // numbered majors of a real protractor (0/10 … 180) counted with it.
    check('the protractor is a graduated half turn', protractor && protractor.marks === 38 && protractor.majors === 20 && protractor.arc && protractor.ninety && protractor.zero && protractor.oneEighty, JSON.stringify(protractor));
    await screenshot(path.join(OUT_DIR, 'geometry-03-aids.png'));
    await pickTool(tiles, 7, 'protractor');
    await sleep(200);
    await doubleTap(at([300, 640]).screen.x, at([300, 640]).screen.y);
    await sleep(300);
    check('the protractor is put away the same way', (await sync(`!!document.querySelector('.ink__aid--protractor')`)) === false);

    // ---- 10. keyboard shortcuts --------------------------------------------------------------------------
    await sync(`document.activeElement?.blur?.()`);
    await pressKey('g', 'KeyG', 71);
    await sleep(250);
    check('the angle tool answers its letter', (await sync(`document.querySelector('.ink__layer')?.dataset.tool`)) === 'angle');
    await tap(at([500, 300]).screen.x, at([500, 300]).screen.y);
    const midTap = await sync(`!!document.querySelector('.ink__vertex')`);
    await pressKey('Escape', 'Escape', 27);
    await sleep(250);
    check('a half-built angle is thrown away by Escape', midTap === true && (await sync(`!!document.querySelector('.ink__vertex')`)) === false, JSON.stringify({ midTap }));
    await pickTool(rail, 0, 'select');

    // ---- 11. exporting the board ------------------------------------------------------------------------
    const blobsBefore = await sync('window.__sniff.blobs.length');
    await clickExport();
    await waitFor(`window.__sniff.blobs.length > ${blobsBefore}`, { label: 'the exported file', timeout: 60000, every: 250 });
    const dump = await evaluate('window.__dumpPdf()');
    const bytes = Buffer.from(dump.base64, 'base64');
    fs.writeFileSync(path.join(OUT_DIR, 'test-20p-geometry.pdf'), bytes);
    const exported = await PDFDocument.load(bytes, { updateMetadata: false });
    const content = contentStreams(exported, 0);
    const frame = createPageFrame(exported.getPage(0));
    const segments = paintedSegments(content, frame);
    const inkAtExport = (await readInk()).items;
    check('no coordinate reaches the file as NaN or Infinity', !/NaN|Infinity/.test(content), content.slice(0, 140));
    check(
      'the measured degree is written as real, selectable text',
      shownText(content).includes(`${Math.round(Number(String(label).replace('°', '')))}°`),
      JSON.stringify(shownText(content).slice(0, 80))
    );
    check('nothing of the geometry was flattened into a picture', !/\S\s+Do\b/.test(content), content.slice(0, 80));
    check('the polygon is closed in the file too', (content.match(/\bh\b/g) || []).length >= 2, JSON.stringify((content.match(/\bh\b/g) || []).length));
    const printedBase = segments.find((segment) => same(segment.a, segmentOf(base).a, 1.2) && same(segment.b, segmentOf(base).b, 1.2));
    const printedParallel = segments.find((segment) => same(segment.a, segmentOf(parallel).a, 1.2) && same(segment.b, segmentOf(parallel).b, 1.2));
    const printedDrop = segments.find((segment) => Math.abs(segment.a.x - segmentOf(drop).a.x) <= 1.2 && Math.abs(segment.b.x - segmentOf(drop).b.x) <= 1.2);
    check('the constructions survive the page mapping', Boolean(printedBase && printedParallel && printedDrop), JSON.stringify({ base: Boolean(printedBase), parallel: Boolean(printedParallel), drop: Boolean(printedDrop), count: segments.length }));
    check('a printed parallel is still parallel', printedBase && printedParallel && directionGap(directionOf(printedBase), directionOf(printedParallel)) < 0.002, printedBase && printedParallel ? JSON.stringify({ a: directionOf(printedBase), b: directionOf(printedParallel) }) : null);
    check('a printed perpendicular is still perpendicular', printedBase && printedDrop && directionGap(directionOf(printedBase) + Math.PI / 2, directionOf(printedDrop)) < 0.002, printedBase && printedDrop ? JSON.stringify({ a: directionOf(printedBase), b: directionOf(printedDrop) }) : null);
    const moveToCount = (content.match(/\bm\b/g) || []).length;
    check('the aids and the grid stay on the screen and out of the file', moveToCount < 40 && moveToCount > 8, JSON.stringify({ moves: moveToCount, items: inkAtExport.length }));

    // ---- 12. the eraser knows the new shapes -------------------------------------------------------------
    // The export notice has pushed the canvas down since the last aim, so the sheet is measured again.
    await remeasure();
    await pickTool(rail, 8, 'eraser');
    await drag([at([200, 620]).screen, at([240, 620]).screen]);
    ink = await inkUntil((items) => !items.some((item) => item.tool === 'angle'), 'the eraser to take the angle');
    check('the eraser takes the whole angle, arc and number with it', !ink.items.some((item) => item.tool === 'angle'), JSON.stringify(ink.items.map((item) => item.tool)));
    check('no orphan angle number is left on the board', (await sync(`document.querySelectorAll('.ink__angle').length`)) === 0);
    await screenshot(path.join(OUT_DIR, 'geometry-04-erased.png'));

    check('nothing threw in the page while drawing geometry', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));
  } catch (error) {
    check('the geometry browser run completed', false, error?.stack || error?.message || String(error));
  } finally {
    finish();
  }
}

main();
