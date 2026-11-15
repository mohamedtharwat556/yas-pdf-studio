#!/usr/bin/env node
// Phase C browser verification: drive the presentation tools in real Chrome over CDP and prove the three
// promises the rail makes without a word — a laser light follows the pointer and goes out the moment it is
// let go, a spotlight dims the whole sheet except the circle the teacher is pointing at, a curtain covers the
// page from the line they pulled down and is pushed further with each drag — and, above all, that none of
// the three can reach the exported file. The screen shows them; the PDF does not.
//
//   npm run preview
//   node scripts/browser-present-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
// Evidence lands in probe-out/: screenshots, the two exported PDFs, the ink rows read from IndexedDB and
// present-results.json.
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
  // pointer being let go and the gesture the press opened is closed before the sheet ever sees the move.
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
  // A press is hit-tested against the pointer position the browser already knows, so the pointer is put on
  // the target first: after a control in the rail has been clicked that position still sits over the rail.
  await mouse('mouseMoved', first.x, first.y);
  await mouse('mousePressed', first.x, first.y);
  for (const point of rest) await mouse('mouseMoved', point.x, point.y, { held: true });
  await mouse('mouseReleased', rest[rest.length - 1].x, rest[rest.length - 1].y);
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
  await remeasure();
  return box;
}

// The presentation tiles live in the second `.ws__rail-grid` on the rail, after the eight geometry tiles.
async function clickTile(groupIndex, tileIndex) {
  const read = () => sync(
    `(() => { const group = document.querySelectorAll('.ws__rail-grid')[${groupIndex}];
      const el = group && group.querySelectorAll('button')[${tileIndex}];
      if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
      const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
      return { x: cx, y: cy, disabled: el.disabled,
               hit: (() => { const h = document.elementFromPoint(cx, cy); return h ? (el === h || el.contains(h) || h.contains(el)) : false; })() }; })()`
  );
  let box = await read();
  if (!box) throw new Error(`no tile ${groupIndex}/${tileIndex}`);
  if (box.disabled) throw new Error(`tile ${groupIndex}/${tileIndex} is disabled`);
  if (!box.hit) {
    await sleep(150);
    box = await read();
    if (!box.hit) throw new Error(`tile ${groupIndex}/${tileIndex} is covered`);
  }
  await mouse('mousePressed', box.x, box.y);
  await mouse('mouseReleased', box.x, box.y);
  await remeasure();
  return box;
}

async function pickPresent(index, id) {
  await clickTile(1, index);
  const active = await sync(`document.querySelector('.ink__layer')?.dataset.tool`);
  if (active !== id) throw new Error(`the ${id} tool never became active (got ${active})`);
}

async function screenshot(file) {
  const shot = await session.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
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
let sheet = null;
async function remeasure() {
  const mounted = await sync(`!!document.querySelector('${PAGE_SELECTOR} .ink__svg')`);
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
    db.close();
    const page = rows.filter((row) => row.pageNumber === 1).reduce((sum, row) => sum.concat(row.items || []), []);
    return JSON.stringify({ items: page, rows: rows.length });
  })()`);
  return JSON.parse(raw);
}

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

// Two exports of the same board have to write the same paint. Counting the PDF operators is the blunt,
// reliable reading: any curtain rectangle, spotlight mask or laser dot that leaked into the page would move
// one of these numbers, so equality is the proof that the presentation tools stayed on the screen.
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

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-present-'));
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
    fs.writeFileSync(path.join(OUT_DIR, 'present-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} presentation browser checks passed`);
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

    // ---- 0. the rail says, without a word, that this group is not ink --------------------------------------
    const rail = await sync(
      `(() => { const groups = document.querySelectorAll('.ws__rail-grid'); const group = groups[1]; if (!group) return null;
        const labels = [...document.querySelectorAll('.ws__sidebar-label--group')].map((el) => el.textContent.trim());
        const tiles = [...group.querySelectorAll('button')].map((b) => ({ caption: (b.querySelector('.ws__rail-caption')?.textContent || '').trim(),
          title: b.title, icon: !!b.querySelector('svg'), pressed: b.getAttribute('aria-pressed') }));
        return { groupCount: groups.length, labels, tiles }; })()`
    );
    check('the rail grows a third group for the presentation tools', rail && rail.groupCount >= 2 && rail.tiles.length === 3, JSON.stringify(rail));
    check(
      'every presentation tile carries a glyph, a caption and its own hint',
      rail && rail.tiles.every((tile) => tile.icon && tile.caption.length > 0 && tile.title.length > 0),
      JSON.stringify(rail && rail.tiles)
    );
    check('the group is headed as its own thing, not as more pens', rail && rail.labels.length === 2 && rail.labels[1] !== rail.labels[0] && rail.labels[1].length > 0, JSON.stringify(rail && rail.labels));

    // ---- 1. a baseline stroke, so the export has real ink to compare against -------------------------------
    await clickAt('.ws__rail-group button', 1);
    await drag([at([120, 200]).screen, at([220, 240]).screen, at([320, 200]).screen]);
    let ink = await inkAfter(0, 'the baseline pen stroke');
    check('the baseline stroke is stored before the presentation tools are touched', ink.items.length === 1 && ink.items[0].tool === 'pen', JSON.stringify(ink.items.map((i) => i.tool)));
    const baseline = await exportPdf('test-20p-present-before.pdf');
    const baselineContent = contentStreams(await PDFDocument.load(baseline, { updateMetadata: false }), 0);

    // ---- 2. the laser: a light that only exists while it is being pointed -----------------------------------
    await pickPresent(0, 'laser');
    check('picking the laser makes it the active tool', (await sync(`document.querySelector('.ink__layer')?.dataset.tool`)) === 'laser');

    await mouse('mouseMoved', at([200, 300]).screen.x, at([200, 300]).screen.y);
    await sleep(80);
    const lit = await sync(`(() => { const d = document.querySelector('.ink__laser-dot'); const h = document.querySelector('.ink__laser-halo');
      return d ? { cx: Number(d.getAttribute('cx')), cy: Number(d.getAttribute('cy')), r: Number(d.getAttribute('r')), halo: h ? Number(h.getAttribute('r')) : 0 } : null; })()`);
    check('the laser lights up the point the pointer is on', lit && Math.abs(lit.cx - 200) <= 2 && Math.abs(lit.cy - 300) <= 2 && lit.r > 0, JSON.stringify(lit));
    check('the dot carries a wider halo, so the light reads at the back of a room', lit && lit.halo > lit.r, JSON.stringify({ dot: lit && lit.r, halo: lit && lit.halo }));

    await mouse('mouseMoved', at([380, 520]).screen.x, at([380, 520]).screen.y);
    await sleep(80);
    const moved = await sync(`(() => { const d = document.querySelector('.ink__laser-dot');
      return d ? { cx: Number(d.getAttribute('cx')), cy: Number(d.getAttribute('cy')) } : null; })()`);
    check('the light follows the pointer across the sheet', moved && Math.abs(moved.cx - 380) <= 2 && Math.abs(moved.cy - 520) <= 2, JSON.stringify({ lit, moved }));

    await mouse('mouseMoved', 4, 4);
    await sleep(100);
    check('the light goes out the moment the pointer leaves the sheet', (await sync(`!document.querySelector('.ink__laser-dot')`)) === true);

    await mouse('mousePressed', at([260, 380]).screen.x, at([260, 380]).screen.y);
    await sleep(60);
    check('holding through a stroke keeps the light on', (await sync(`!!document.querySelector('.ink__laser-dot')`)) === true);
    await mouse('mouseReleased', at([260, 380]).screen.x, at([260, 380]).screen.y);
    await sleep(100);
    check('the laser is momentary — letting go puts it out', (await sync(`!document.querySelector('.ink__laser-dot')`)) === true);
    await screenshot(path.join(OUT_DIR, 'present-01-laser.png'));

    // ---- 3. the spotlight: everything dimmed but the circle being pointed at --------------------------------
    await pickPresent(1, 'spotlight');
    check('picking the spotlight makes it the active tool', (await sync(`document.querySelector('.ink__layer')?.dataset.tool`)) === 'spotlight');
    check('no point, no light — the spotlight is dark until the teacher points', (await sync(`!document.querySelector('.ink__spot-dim')`)) === true);

    await mouse('mouseMoved', at([300, 420]).screen.x, at([300, 420]).screen.y);
    await sleep(100);
    const spot = await sync(
      `(() => { const dim = document.querySelector('.ink__spot-dim'); const ring = document.querySelector('.ink__spot-ring');
        const mask = document.querySelector('.ink__spot mask'); if (!dim || !ring || !mask) return null;
        const hole = mask.querySelector('circle'); const full = mask.querySelector('rect');
        return { maskId: dim.getAttribute('mask'), dimWidth: Number(dim.getAttribute('width')), dimHeight: Number(dim.getAttribute('height')),
                 ring: { cx: Number(ring.getAttribute('cx')), cy: Number(ring.getAttribute('cy')), r: Number(ring.getAttribute('r')) },
                 hole: hole ? { cx: Number(hole.getAttribute('cx')), cy: Number(hole.getAttribute('cy')), r: Number(hole.getAttribute('r')) } : null,
                 white: full ? full.getAttribute('fill') : null }; })()`
    );
    check('pointing the spotlight dims the whole sheet', spot && spot.dimWidth >= 594 && spot.dimHeight >= 841, JSON.stringify(spot));
    check('the lit circle is a real hole in the dim, not a second sheet', spot && spot.maskId === 'url(#ink-spot-1)' && spot.white === '#ffffff' && spot.hole && spot.hole.r === spot.ring.r && spot.hole.r > 0, JSON.stringify(spot));
    check('the circle sits exactly where the pointer is', spot && Math.abs(spot.ring.cx - 300) <= 2 && Math.abs(spot.ring.cy - 420) <= 2, JSON.stringify(spot && spot.ring));

    await mouse('mouseMoved', at([180, 640]).screen.x, at([180, 640]).screen.y);
    await sleep(100);
    const spotMoved = await sync(`(() => { const ring = document.querySelector('.ink__spot-ring');
      return ring ? { cx: Number(ring.getAttribute('cx')), cy: Number(ring.getAttribute('cy')) } : null; })()`);
    check('the lit circle follows the pointer', spotMoved && Math.abs(spotMoved.cx - 180) <= 2 && Math.abs(spotMoved.cy - 640) <= 2, JSON.stringify(spotMoved));

    await mouse('mouseMoved', 4, 4);
    await sleep(100);
    check('stepping away from the sheet puts the spotlight out', (await sync(`!document.querySelector('.ink__spot-dim')`)) === true);
    await mouse('mouseMoved', at([300, 420]).screen.x, at([300, 420]).screen.y);
    await sleep(80);
    await screenshot(path.join(OUT_DIR, 'present-02-spotlight.png'));

    // ---- 4. the curtain: a cover pulled down the sheet, line by line ---------------------------------------
    await pickPresent(2, 'curtain');
    check('picking the curtain makes it the active tool', (await sync(`document.querySelector('.ink__layer')?.dataset.tool`)) === 'curtain');
    check('the sheet starts uncovered, so the curtain only appears once it is pulled', (await sync(`!document.querySelector('.ink__curtain-shade')`)) === true);

    const quarter = at([300, 210]);
    await mouse('mousePressed', quarter.screen.x, quarter.screen.y);
    await sleep(80);
    const first = await sync(
      `(() => { const shade = document.querySelector('.ink__curtain-shade'); const edge = document.querySelector('.ink__curtain-edge');
        const grab = document.querySelector('.ink__curtain-grab'); if (!shade || !edge || !grab) return null;
        return { top: Number(shade.getAttribute('y')), height: Number(shade.getAttribute('height')),
                 edge: Number(edge.getAttribute('y1')), grab: Number(grab.getAttribute('cy')) }; })()`
    );
    check('pressing pulls the curtain down to the line under the finger', first && Math.abs(first.top - 210) <= 4 && Math.abs(first.edge - first.top) <= 0.01, JSON.stringify(first));
    check('the cover runs from that line to the bottom of the sheet', first && Math.abs(first.top + first.height - 842) <= 2, JSON.stringify(first));
    check('the edge carries a grab the teacher can see and drag', first && Math.abs(first.grab - first.top) <= 2, JSON.stringify(first));

    const deep = at([300, 500]);
    await mouse('mouseMoved', deep.screen.x, deep.screen.y, { held: true });
    await sleep(80);
    const second = await sync(`(() => { const shade = document.querySelector('.ink__curtain-shade'); const edge = document.querySelector('.ink__curtain-edge');
      return { top: Number(shade.getAttribute('y')), edge: Number(edge.getAttribute('y1')) }; })()`);
    check('dragging pushes the line further down the sheet', second && second.top > first.top + 100 && Math.abs(second.top - 500) <= 4, JSON.stringify({ first: first && first.top, second }));

    await mouse('mouseReleased', deep.screen.x, deep.screen.y);
    await sleep(120);
    const held = await sync(`(() => { const shade = document.querySelector('.ink__curtain-shade'); return shade ? Number(shade.getAttribute('y')) : null; })()`);
    check('letting go leaves the curtain where it was left', held !== null && Math.abs(held - second.top) <= 0.01, JSON.stringify({ second: second.top, held }));
    await screenshot(path.join(OUT_DIR, 'present-03-curtain.png'));

    // ---- 5. the one promise that matters: none of it is in the document ------------------------------------
    ink = await readInk();
    check('pointing with the three tools wrote nothing to the document', ink.items.length === 1 && ink.items[0].tool === 'pen', JSON.stringify(ink.items.map((i) => i.tool)));
    const onScreen = await sync(`(() => { const present = document.querySelector('.ink__present');
      return present ? { curtain: !!present.querySelector('.ink__curtain-shade'), parts: present.children.length } : null; })()`);
    check('the effects really are on the screen at the moment of export', onScreen && onScreen.curtain && onScreen.parts > 0, JSON.stringify(onScreen));

    await mouse('mouseMoved', at([300, 300]).screen.x, at([300, 300]).screen.y);
    await sleep(80);
    const litBeforeExport = await sync(`!!document.querySelector('.ink__spot-ring, .ink__curtain-shade')`);
    const after = await exportPdf('test-20p-present-after.pdf');
    const exported = await PDFDocument.load(after, { updateMetadata: false });
    const afterContent = contentStreams(exported, 0);
    const before = fingerprint(baselineContent);
    const now = fingerprint(afterContent);
    check('the exported file still holds every page', exported.getPageCount() === 20, String(exported.getPageCount()));
    check('no coordinate reaches the file as NaN or Infinity', !/NaN|Infinity/.test(afterContent), afterContent.slice(0, 140));
    check('using the presentation tools left the file byte-for-byte the same paint', JSON.stringify(before) === JSON.stringify(now), JSON.stringify({ before, after: now }));
    check('the exported page stream is identical with the tools on screen and off it', baselineContent === afterContent, JSON.stringify({ before: before.move + 'm/' + before.rect + 're', after: now.move + 'm/' + now.rect + 're', onScreen: litBeforeExport }));
    check('not one of the three names reaches the file', !/laser|spotlight|curtain/i.test(afterContent), afterContent.slice(0, 120));

    check('nothing threw in the page while using the presentation tools', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));
  } catch (error) {
    check('the presentation browser run completed', false, error?.stack || error?.message || String(error));
  } finally {
    finish();
  }
}

main();
