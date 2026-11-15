#!/usr/bin/env node
// Phase 04 browser verification: drive the real workspace in Chrome over CDP, draw ink through trusted
// pointer events, export through the toolbar button, read the bytes back with pdf-lib, then reopen the
// exported file in the same browser and sample the rendered pixels — so the proof is that the ink and the
// shaped Arabic are inside the PDF, not only on the screen.
//
//   npm run preview
//   node scripts/browser-export-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
// Evidence lands in probe-out/: the exported PDFs, screenshots, pixel counts and results.json.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { createPageFrame, displayToUser } from '../src/engines/export/pageSpace.js';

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
const CORPUS = path.resolve(ROOT, 'test-files');

const results = [];
function check(name, ok, detail) {
  const line = { name, ok: Boolean(ok), detail: detail === undefined ? null : detail };
  results.push(line);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `\n      ${detail}`}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- a small CDP client -------------------------------------------------------------------------------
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
      const { resolve, reject, method } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(`${method}: ${message.error.message}`));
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
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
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

// ---- page helpers -------------------------------------------------------------------------------------
async function evaluate(session, expression, { awaitPromise = true } = {}) {
  const response = await session.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'evaluation failed');
  }
  return response.result?.value;
}

const sync = (expression) => evaluate(sessionGlobal, expression, { awaitPromise: false });
let sessionGlobal = null;

async function waitFor(expression, { timeout = 20000, label = expression, every = 200 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await sync(`(${expression}) ? true : false`).catch(() => false);
    if (value) return true;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(every);
  }
}

async function mouse(type, x, y, { modifiers } = {}) {
  await sessionGlobal.send('Input.dispatchMouseEvent', {
    type,
    x: Math.round(x),
    y: Math.round(y),
    button: type === 'mouseMoved' ? 'none' : 'left',
    buttons: type === 'mouseReleased' || type === 'mouseMoved' ? 0 : 1,
    clickCount: 1,
    pointerType: 'mouse',
    ...(modifiers ? { modifiers } : {}),
  });
}

async function drag(points) {
  const [first, ...rest] = points;
  await mouse('mousePressed', first.x, first.y);
  for (const point of rest) await mouse('mouseMoved', point.x, point.y);
  await mouse('mouseReleased', rest[rest.length - 1].x, rest[rest.length - 1].y);
}

async function clickAt(selector, { index = 0 } = {}) {
  // Scroll first: a control below the fold reports a centre the synthetic pointer cannot reach.
  const box = await sync(
    `(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`
  );
  if (!box) throw new Error(`no element for ${selector}[${index}]`);
  await mouse('mousePressed', box.x, box.y);
  await mouse('mouseReleased', box.x, box.y);
  return box;
}

async function screenshot(file, clip) {
  const params = { format: 'png' };
  if (clip) params.clip = { ...clip, scale: 1 };
  const shot = await sessionGlobal.send('Page.captureScreenshot', params);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
}

async function setTool(index, id) {
  await clickAt('.ws__rail-group button', { index });
  const active = await sync(`document.querySelector('.ink__layer')?.dataset.tool`);
  if (active !== id) throw new Error(`the ${id} tool never became active (got ${active})`);
}

async function writeNote(at, text) {
  await mouse('mousePressed', at.x, at.y);
  await mouse('mouseReleased', at.x, at.y);
  await waitFor(`document.querySelector('.ink__editor')`, { label: 'the note editor' });
  await sessionGlobal.send('Input.insertText', { text });
  await sleep(150);
  const committed = await sync(`document.querySelector('.ink__editor')?.value || null`);
  if (committed !== text) throw new Error(`the editor holds ${JSON.stringify(committed)} instead of ${JSON.stringify(text)}`);
  // Ctrl+Enter commits the note; the editor also commits on blur, and this keeps focus out of the gesture.
  for (const type of ['keyDown', 'keyUp']) {
    await sessionGlobal.send('Input.dispatchKeyEvent', {
      type,
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
      modifiers: 2,
    });
  }
  await waitFor(`!document.querySelector('.ink__editor')`, { label: 'the note committed' });
}

// The viewer opens at fit-width, which on a board-scale window puts a tall page's lower half outside the
// viewport — and a synthetic pointer cannot click outside the window. Zoom to one whole page instead, so
// every gesture and the screenshot see the same sheet.
async function fitToPage() {
  const box = await sync(
    `(() => { const el = [...document.querySelectorAll('.pdf__zoom button')].find(b => /fit page|اضبط الصفحة|الصفحة/i.test(b.textContent || ''));
      if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: el.textContent.trim() }; })()`
  );
  if (!box) throw new Error('no Fit page control in the zoom bar');
  await mouse('mousePressed', box.x, box.y);
  await mouse('mouseReleased', box.x, box.y);
  await sleep(600);
  return box.label;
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

// The pointer arrives in whole CSS pixels, so the point the app actually receives is the rounded one. The
// expectation is measured from that point instead of the nominal one, otherwise the check would blame the
// exporter for the pointer's own rounding.
function projector(geometry) {
  return ([x, y]) => {
    const screen = {
      x: Math.round(geometry.left + (x * geometry.width) / geometry.vw),
      y: Math.round(geometry.top + (y * geometry.height) / geometry.vh),
    };
    return {
      screen,
      exact: [
        ((screen.x - geometry.left) / geometry.width) * geometry.vw,
        ((screen.y - geometry.top) / geometry.height) * geometry.vh,
      ],
    };
  };
}

// Only the pages near the scroll position are mounted, so a page far down the file has to be walked to
// before it exists in the DOM at all. The walk offers the two things a board user does — a wheel and a
// PageDown — and never touches `scrollTop`, because which element scrolls is the app's business.
async function revealPage(pageSelector) {
  const wanted = Number(/data-page="(\d+)"/.exec(pageSelector)?.[1] || 0);
  const mounted = () => sync(`!!document.querySelector(${JSON.stringify(pageSelector)})`);
  const centre = (selector) =>
    sync(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`
    );
  const click = async (selector) => {
    const box = await centre(selector);
    if (!box) return false;
    await mouse('mousePressed', box.x, box.y);
    await mouse('mouseReleased', box.x, box.y);
    await sleep(320);
    return true;
  };

  if (wanted > 0) {
    // The page field is how a teacher crosses a long file, so the probe types into it and then leaves it —
    // the viewer commits on blur, and a synthetic Enter key does not submit a form.
    const field = await centre('input[inputmode="numeric"][aria-label]');
    if (field) {
      await mouse('mousePressed', field.x, field.y);
      await mouse('mouseReleased', field.x, field.y);
      await sleep(150);
      await sessionGlobal.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 });
      await sessionGlobal.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 });
      await sessionGlobal.send('Input.insertText', { text: String(wanted) });
      if (await click('.pdf__nav-total')) await sleep(400);
      if (await mounted()) {
        await sync(`document.querySelector(${JSON.stringify(pageSelector)}).scrollIntoView({ block: 'center' })`);
        await sleep(300);
        return true;
      }
    }
    // Stepping with the next-page arrow is the second way a reader gets there, and it moves the scroll
    // through the viewer's own code instead of the probe's.
    await sync('document.activeElement?.blur?.()');
    for (let step = 0; step < Math.max(1, wanted); step += 1) {
      if (await mounted()) break;
      await click('.pdf__nav-next');
    }
    if (await mounted()) {
      await sync(`document.querySelector(${JSON.stringify(pageSelector)}).scrollIntoView({ block: 'center' })`);
      await sleep(300);
      return true;
    }
  }

  await sync('(() => { document.activeElement?.blur?.(); })()');
  const scrollCentre = await sync(
    `(() => { const el = document.querySelector('.pdf__scroll') || document.querySelector('.pdf__stage');
      if (!el) return null; const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(Math.min(r.top + r.height / 2, window.innerHeight - 40)) }; })()`
  );
  if (!scrollCentre) throw new Error('no viewer stage to scroll over');
  const trace = [];
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await mounted()) {
      await sync(`document.querySelector(${JSON.stringify(pageSelector)}).scrollIntoView({ block: 'center' })`);
      await sleep(250);
      return true;
    }
    // A board user scrolls with a wheel and pages with a key, so the walk offers both.
    await sessionGlobal.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: scrollCentre.x, y: scrollCentre.y });
    await sessionGlobal.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: scrollCentre.x, y: scrollCentre.y, deltaX: 0, deltaY: 700 });
    await sessionGlobal.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 });
    await sessionGlobal.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 });
    await sleep(200);
    if (attempt < 3) trace.push(await sync(`(() => { const s = document.querySelector('.pdf__scroll'); return [s && s.scrollTop, document.querySelectorAll('.pdf__page').length]; })()`));
  }
  const state = await sync(
    `(() => { const s = document.querySelector('.pdf__scroll');
      return { top: s && s.scrollTop, max: s && s.scrollHeight - s.clientHeight,
               pages: [...document.querySelectorAll('.pdf__page')].map((el) => el.dataset.page).join(','),
               active: s && s.dataset.activePage,
               focus: document.activeElement ? document.activeElement.tagName + '.' + document.activeElement.className : null }; })()`
  );
  throw new Error(`${pageSelector} never mounted: ${JSON.stringify(state)} walk ${JSON.stringify(trace)} at ${JSON.stringify(scrollCentre)}`);
}

// The printed words of a page are read from the canvas, so their left-to-right profile is measured here in
// twelve bins. An interface that flipped the canvas direction would reverse this profile.
async function textProfile(vw) {
  return sync(`(() => {
    const c = document.querySelector('.pdf__page[data-page="1"] canvas.pdf__canvas');
    const ctx = c.getContext('2d');
    const box = c.getBoundingClientRect();
    const k = (box.width / ${vw}) * (c.width / box.width);
    const x = Math.round(48 * k), y = Math.round(100 * k), w = Math.max(1, Math.round(452 * k)), h = Math.max(1, Math.round(60 * k));
    const data = ctx.getImageData(x, y, w, h).data;
    const bins = new Array(12).fill(0);
    for (let column = 0; column < w; column += 1) {
      let dark = 0;
      for (let row = 0; row < h; row += 1) {
        const at = (row * w + column) * 4;
        if (data[at + 3] > 0 && data[at] + data[at + 1] + data[at + 2] < 600) dark += 1;
      }
      bins[Math.min(11, Math.floor((column * 12) / w))] += dark;
    }
    return bins; })()`);
}

function profilesMatch(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  const total = a.reduce((sum, value) => sum + value, 0);
  const other = b.reduce((sum, value) => sum + value, 0);
  if (total < 50 || other < 50) return false;
  // The two profiles come from canvases of different sizes — a wider rail fits the sheet at a different
  // zoom — so what has to agree is the share of the ink in each column, not how many dark pixels a bin
  // happened to hold. A mirrored page still fails this, because its ink sits in the mirrored bins.
  return a.every((value, index) => {
    const share = value / total;
    return Math.abs(share - b[index] / other) <= Math.max(0.01, share * 0.35);
  });
}

// The toolbar button opens a dialog where the format is chosen and the file is written only once the
// dialog is confirmed, so pressing the button and confirming it are one action for everything below.
async function clickExport() {
  const box = await sync(
    `(() => { const el = [...document.querySelectorAll('button')].find(b => /Export PDF|تصدير/i.test((b.textContent || '') + ' ' + (b.title || '')));
      if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: el.textContent.trim() }; })()`
  );
  if (!box) throw new Error('no Export button in the toolbar');
  await mouse('mousePressed', box.x, box.y);
  await mouse('mouseReleased', box.x, box.y);
  await waitFor(`document.querySelector('.export-dialog__export')`, { label: 'the export dialog', timeout: 10000 });
  await clickAt('.export-dialog__export');
  return box;
}

async function openDocument(filePath, { expectViewer = true } = {}) {
  await sessionGlobal.send('Page.navigate', { url: `${BASE_URL}/open` });
  await waitFor(`document.querySelector('#pdf-file-input')`, { label: 'the file picker' });
  const doc = await sessionGlobal.send('DOM.getDocument', { depth: -1 });
  const node = await sessionGlobal.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#pdf-file-input' });
  if (!node.nodeId) throw new Error('the file input is not reachable in the DOM');
  await sessionGlobal.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [filePath] });
  if (!expectViewer) {
    await sleep(1800);
    return;
  }
  await waitFor(`document.querySelector('.open__info')`, { label: `the summary for ${path.basename(filePath)}`, timeout: 30000 });
  await clickAt('.screen__actions button', { index: 0 });
  await waitFor(`document.querySelector('.pdf__stage')`, { label: 'the workspace' });
  await sleep(400);
}

// ---- reading a written file back ----------------------------------------------------------------------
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

// drawSvgPath wraps its path in scale(1,-1), so a path operand is the landed point with y flipped back.
function pathStarts(content) {
  return [...content.matchAll(/(-?[\d.]+)\s+(-?[\d.]+)\s+m\b/g)].map((match) => ({ x: Number(match[1]), y: -Number(match[2]) }));
}

function declaredLanguage(doc) {
  const entry = doc.catalog.get(PDFName.of('Lang'));
  return entry && typeof entry.decodeText === 'function' ? entry.decodeText() : null;
}

// ---- the gestures, in display units of a 595 x 842 page -----------------------------------------------
// Everything sits under the printed text block (which ends near display y 170) and inside the drawn frame,
// so a dark pixel in the sampled region can only be the ink.
const STROKES = {
  pen: [[70, 260], [130, 300], [200, 340]],
  highlighter: [[70, 400], [280, 400]],
  rectangle: [[300, 240], [470, 330]],
};
const NOTES = {
  arabic: { at: [70, 480], text: 'مرحبا بالصف السادس' },
  latin: { at: [70, 560], text: 'Answer question 4' },
};
const REGIONS = {
  pen: { x: 70, y: 260, w: 140, h: 90 },
  highlighter: { x: 70, y: 392, w: 212, h: 18 },
  rectangle: { x: 300, y: 236, w: 172, h: 8 },
  arabic: { x: 70, y: 474, w: 230, h: 36 },
  latin: { x: 70, y: 554, w: 190, h: 32 },
  blank: { x: 300, y: 630, w: 100, h: 50 },
};

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-export-'));
  const chrome = launchChrome(profileDir);
  let session = null;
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
    fs.writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} browser export checks passed`);
    if (failed.length) process.exitCode = 1;
  };

  try {
    await connectBrowser();
    session = await openPageSession();
    sessionGlobal = session;
    await session.send('Page.enable');
    await session.send('DOM.enable');
    await session.send('Runtime.enable');
    await session.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    // Sniff the blob the export hands to the download anchor: the bytes this probe reads back are exactly
    // the bytes the teacher would be given.
    await session.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        const original = URL.createObjectURL.bind(URL);
        window.__sniff = { blobs: [], downloads: [] };
        URL.createObjectURL = (blob) => {
          if (blob && blob.type === 'application/pdf') window.__sniff.blobs.push(blob);
          return original(blob);
        };
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function patched() {
          if (this.download) window.__sniff.downloads.push(this.download);
          return click.apply(this, arguments);
        };
        window.__dumpPdf = async () => {
          const blob = window.__sniff.blobs[window.__sniff.blobs.length - 1];
          if (!blob) return null;
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = '';
          for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
          return { size: blob.size, type: blob.type, base64: btoa(binary) };
        };
      })();`,
    });

    // ---- A. an English worksheet annotated in Arabic ----------------------------------------------------
    await openDocument(path.join(CORPUS, 'test-20p.pdf'));
    await waitFor(`document.querySelector('.pdf__page[data-page="1"] canvas.pdf__canvas')`, { label: 'page 1 painted', timeout: 30000 });
    await sleep(500);

    const zoomLabel = await fitToPage();
    const svg = await measurePage('.pdf__page[data-page="1"]');
    check('the sheet is offered whole to the teacher', svg && Math.round(svg.vw) === 595 && Math.round(svg.vh) === 842 && svg.inView, `${zoomLabel} ${JSON.stringify(svg)}`);
    const project = projector(svg);

    const pen = STROKES.pen.map(project);
    const marker = STROKES.highlighter.map(project);
    const box = STROKES.rectangle.map(project);
    const arabicNote = project(NOTES.arabic.at);
    const latinNote = project(NOTES.latin.at);

    await setTool(1, 'pen');
    await drag(pen.map((p) => p.screen));
    await setTool(2, 'highlighter');
    await drag(marker.map((p) => p.screen));
    await setTool(4, 'rectangle');
    await drag(box.map((p) => p.screen));
    await setTool(7, 'text');
    await writeNote(arabicNote.screen, NOTES.arabic.text);
    await writeNote(latinNote.screen, NOTES.latin.text);
    await setTool(0, 'select');
    await sleep(700);

    const overlay = await sync(
      `(() => { const svg = document.querySelector('.pdf__page[data-page="1"] .ink__svg');
        return { paths: svg.querySelectorAll('path').length,
                 rects: svg.querySelectorAll('rect').length,
                 texts: [...svg.querySelectorAll('text')].map((t) => t.textContent.replace(/\\s+/g, ' ').trim()) }; })()`
    );
    // The rectangle is an SVG <rect>, the pen and the highlighter are <path>s, so two paths plus one rect is
    // the whole gesture set.
    check('three gestures and two notes sit on the overlay', overlay.paths >= 2 && overlay.rects >= 1 && overlay.texts.length === 2, JSON.stringify(overlay));
    check('the overlay shows both languages as written', overlay.texts.join(' | ').includes(NOTES.arabic.text) && overlay.texts.join(' | ').includes(NOTES.latin.text), JSON.stringify(overlay.texts));
    const ltrProfile = await textProfile(svg.vw);
    const noteLeft = await sync(
      `(() => { const svg = document.querySelector('.pdf__page[data-page="1"] .ink__svg');
        const el = [...svg.querySelectorAll('text')].find((t) => (t.textContent || '').includes(${JSON.stringify(NOTES.latin.text)}));
        return el ? Math.round(el.getBBox().x) : null; })()`
    );
    await screenshot(path.join(OUT_DIR, 'export-01-overlay.png'));

    const beforeBlobs = await sync('window.__sniff.blobs.length');
    const started = Date.now();
    await clickExport();
    await waitFor(`window.__sniff.blobs.length > ${beforeBlobs}`, { label: 'the exported file', timeout: 60000, every: 250 });
    const elapsed = Date.now() - started;

    const notice = await sync(
      `(() => { const el = document.querySelector('.ws__export'); return el ? el.textContent.replace(/\\s+/g, ' ').trim() : null; })()`
    );
    check('the toolbar names the saved file, the inked pages and Arabic', /annotated/.test(String(notice)) && /Arabic/i.test(String(notice)) && /20/.test(String(notice)), notice);
    const downloads = await sync('window.__sniff.downloads.join(",")');
    check('the download is offered under a legal derived name', /^test-20p \(annotated\)\.pdf$/.test(String(downloads)), downloads);

    const dump = await evaluate(session, 'window.__dumpPdf()');
    const bytes = Buffer.from(dump.base64, 'base64');
    fs.writeFileSync(path.join(OUT_DIR, 'test-20p-annotated.pdf'), bytes);
    check('the export is a PDF of plausible size and type', dump.type === 'application/pdf' && bytes.slice(0, 5).toString('latin1') === '%PDF-', `${dump.type} ${dump.size} bytes`);
    check('the export of 20 pages with ink on one finished quickly', elapsed < 20000, `${elapsed} ms`);

    const exported = await PDFDocument.load(bytes, { updateMetadata: false });
    const source = await PDFDocument.load(fs.readFileSync(path.join(CORPUS, 'test-20p.pdf')));
    const content = contentStreams(exported, 0);
    check('every page of the worksheet survives', exported.getPageCount() === source.getPageCount(), `${exported.getPageCount()} of ${source.getPageCount()}`);
    check('the file declares Arabic as its language', declaredLanguage(exported) === 'ar-EG', declaredLanguage(exported));
    const producer = (typeof exported.getProducer === 'function' ? exported.getProducer() : exported.getInfo()?.Producer) || '';
    check('the file says which product wrote it', producer === 'YAS PDF Studio', producer);
    check('no coordinate reaches the file as NaN or Infinity', !/NaN|Infinity/.test(content), content.slice(0, 120));

    const frame = createPageFrame(exported.getPage(0));
    const starts = pathStarts(content);
    const expectStart = (point) => displayToUser(point[0], point[1], frame);
    const close = (a, b) => Math.abs(a.x - b.x) < 0.6 && Math.abs(a.y - b.y) < 0.6;
    check('the pen stroke is written where the teacher drew it', starts.some((s) => close(s, expectStart(pen[0].exact))), `wanted ${JSON.stringify(expectStart(pen[0].exact))}, got ${JSON.stringify(starts.slice(0, 8))}`);
    check('the highlighter band is written there too', starts.some((s) => close(s, expectStart(marker[0].exact))), JSON.stringify(starts.slice(0, 8)));
    check('the rectangle closes its box', /\S[\s\n]h[\s\n]/.test(content), content.slice(0, 120));
    check('the English note is real text in the file', shownText(content).includes(NOTES.latin.text), JSON.stringify(shownText(content).slice(0, 120)));
    check('the Arabic note is never pushed through a Latin font', !shownText(content).includes(NOTES.arabic.text), JSON.stringify(shownText(content).slice(0, 120)));
    check('the Arabic note arrives as a painted image', /\S\s+Do\b/.test(content), content.slice(0, 120));
    const untouched = shownText(contentStreams(exported, 7));
    check(
      'a page nobody drew on keeps its own stream',
      untouched.includes('YAS Test - Page 8') && !/\S\s+Do\b/.test(contentStreams(exported, 7)),
      JSON.stringify(untouched.slice(0, 60))
    );
    fs.writeFileSync(path.join(OUT_DIR, 'export-a.json'), JSON.stringify({ elapsed, notice, downloads, overlay, size: dump.size }, null, 2));

    // ---- B. reopen the exported file: the ink has to be inside it ---------------------------------------
    await openDocument(path.join(OUT_DIR, 'test-20p-annotated.pdf'));
    await waitFor(`document.querySelector('.pdf__page[data-page="1"] canvas.pdf__canvas')`, { label: 'the reopened page', timeout: 30000 });
    await fitToPage();
    await sleep(900);
    const reopen = await measurePage('.pdf__page[data-page="1"]');
    const baked = await sync(`(() => {
      const canvas = document.querySelector('.pdf__page[data-page="1"] canvas.pdf__canvas');
      const ctx = canvas.getContext('2d');
      const box = canvas.getBoundingClientRect();
      const dpr = canvas.width / box.width;
      const k = box.width / ${reopen.vw};
      const count = (region) => {
        const data = ctx.getImageData(Math.round(region.x * k * dpr), Math.round(region.y * k * dpr),
                                      Math.max(1, Math.round(region.w * k * dpr)), Math.max(1, Math.round(region.h * k * dpr))).data;
        let ink = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] > 0 && data[i] + data[i + 1] + data[i + 2] < 600) ink += 1;
        }
        return ink;
      };
      const regions = ${JSON.stringify(REGIONS)};
      const out = {};
      for (const name of Object.keys(regions)) out[name] = count(regions[name]);
      out.whole = count({ x: 0, y: 0, w: ${reopen.vw}, h: ${reopen.vh} });
      out.fileLabel = (document.querySelector('.pdf__viewer') || {}).dataset?.file || null;
      out.overlayItems = document.querySelectorAll('.pdf__page[data-page="1"] .ink__svg path, .pdf__page[data-page="1"] .ink__svg text, .pdf__page[data-page="1"] .ink__svg rect').length;
      return out;
    })()`);
    check('the reopened sheet is painted at all', baked.whole > 500, JSON.stringify({ whole: baked.whole, file: baked.fileLabel }));
    check('the reopened document carries no overlay ink of its own', baked.overlayItems === 0, JSON.stringify(baked));
    check('the pen stroke is painted into the page', baked.pen > 40, baked.pen);
    check('the highlighter band is painted into the page', baked.highlighter > 30, baked.highlighter);
    check('the rectangle edge is painted into the page', baked.rectangle > 12, baked.rectangle);
    check('the Arabic sentence is legible inside the file', baked.arabic > 120, baked.arabic);
    check('the English sentence is legible inside the file', baked.latin > 40, baked.latin);
    check('a region nobody drew on stays white', baked.blank < 4, baked.blank);
    await screenshot(path.join(OUT_DIR, 'export-02-reopened.png'));
    fs.writeFileSync(path.join(OUT_DIR, 'export-b-pixels.json'), JSON.stringify(baked, null, 2));

    // ---- C. a rotated sheet keeps the gesture under the finger ------------------------------------------
    await openDocument(path.join(CORPUS, 'test-mixed.pdf'));
    // The fit is measured against the page under the reader's eyes, so page 5 has to be reached first:
    // fitting page 1 would leave the taller rotated sheet taller than the window and the gestures off it.
    const revealed = await revealPage('.pdf__page[data-page="5"]');
    if (!revealed) throw new Error('page 5 of the mixed corpus never mounted');
    await fitToPage();
    await waitFor(`document.querySelector('.pdf__page[data-page="5"] .ink__svg')`, { label: 'the rotated page painted', timeout: 30000 });
    await sleep(500);
    const rotated = await measurePage('.pdf__page[data-page="5"]');
    check('the rotated sheet is offered to the teacher as 842 wide', Math.round(rotated.vw) === 842 && Math.round(rotated.vh) === 1191, JSON.stringify(rotated));
    const projectRotated = projector(rotated);
    const rotatedPen = [[60, 900], [180, 960], [300, 1020]].map(projectRotated);
    await setTool(1, 'pen');
    await drag(rotatedPen.map((p) => p.screen));
    await setTool(7, 'text');
    await writeNote(projectRotated([80, 1080]).screen, 'ورقة مُائلة');
    await sleep(500);
    const beforeRotated = await sync('window.__sniff.blobs.length');
    await clickExport();
    await waitFor(`window.__sniff.blobs.length > ${beforeRotated}`, { label: 'the rotated export', timeout: 60000, every: 250 });
    const rotatedDump = await evaluate(session, 'window.__dumpPdf()');
    const rotatedBytes = Buffer.from(rotatedDump.base64, 'base64');
    fs.writeFileSync(path.join(OUT_DIR, 'test-mixed-annotated.pdf'), rotatedBytes);
    const rotatedDoc = await PDFDocument.load(rotatedBytes, { updateMetadata: false });
    const rotatedFrame = createPageFrame(rotatedDoc.getPage(4));
    const rotatedContent = contentStreams(rotatedDoc, 4);
    const wanted = displayToUser(rotatedPen[0].exact[0], rotatedPen[0].exact[1], rotatedFrame);
    check('the exporter reads the /Rotate the viewer showed', rotatedFrame.rotation === 90, JSON.stringify(rotatedFrame));
    check('ink on a rotated sheet lands in rotated user space', pathStarts(rotatedContent).some((s) => close(s, wanted)), `wanted ${JSON.stringify(wanted)}, got ${JSON.stringify(pathStarts(rotatedContent))}`);
    check('a rotated sheet still receives the Arabic note', /\S\s+Do\b/.test(rotatedContent), rotatedContent.slice(0, 120));
    check('the untouched first page keeps its own content', !/Do\b/.test(contentStreams(rotatedDoc, 0)), contentStreams(rotatedDoc, 0).slice(0, 80));
    await sync(`document.querySelector('.pdf__page[data-page="5"]')?.scrollIntoView({block:'center'})`);
    await sleep(400);
    await screenshot(path.join(OUT_DIR, 'export-03-rotated.png'));

    // ---- D. a protected file is answered with a sentence --------------------------------------------------
    // Both doors are tested, in this order, because the teacher meets them in this order: the library has to
    // say what the file needs, and the export — the last door, reachable with a protected file that is
    // already stored — has to refuse rather than hand back a copy whose pages are still ciphertext.
    await openDocument(path.join(CORPUS, 'test-encrypted.pdf'), { expectViewer: false });
    const told = await sync(
      `(() => { const parts = [document.querySelector('.notice, .pdf__notice')?.textContent, document.querySelector('.open__info')?.textContent];
        const text = parts.filter(Boolean).join(' · ').replace(/\\s+/g, ' ').trim(); return text || null; })()`
    );
    check('the library says that a protected file needs its password', /password|protected|محمي/i.test(String(told)), told);
    await clickAt('.screen__actions button', { index: 0 });
    await waitFor(`document.querySelector('.pdf__page, .pdf__empty, .notice')`, { label: 'the protected workspace', timeout: 20000 });
    const blobs = await sync('window.__sniff.blobs.length');
    await clickExport();
    await sleep(3000);
    const after = await sync('window.__sniff.blobs.length');
    const note = await sync(
      `(() => { const el = document.querySelector('.ws__export, .notice'); return el ? el.textContent.replace(/\\s+/g,' ').trim() : null; })()`
    );
    check('a protected file never produces a broken PDF', after === blobs, `export: ${note} (blobs ${blobs} → ${after})`);
    check('the protected worksheet is explained instead of crashing', /password|protected|محمي/i.test(`${note} ${told}`), `export: ${note} | open: ${told}`);

    // ---- E. the same export through the Arabic interface -------------------------------------------------
    // A teacher on a board in Egypt reads the toolbar in Arabic, so the confirmation, the file name and the
    // language written into the PDF all have to arrive from that side of the interface too.
    await sessionGlobal.send('Page.navigate', { url: `${BASE_URL}/settings` });
    await sleep(1500);
    const languageBox = await sync(
      `(() => { const el = [...document.querySelectorAll('button')].find(b => /العربية/.test(b.textContent || ''));
        if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`
    );
    check('the Arabic interface can be chosen from settings', Boolean(languageBox), JSON.stringify(languageBox));
    if (languageBox) {
      await mouse('mousePressed', languageBox.x, languageBox.y);
      await mouse('mouseReleased', languageBox.x, languageBox.y);
      await sleep(700);
      const switched = await sync('document.documentElement.lang + ":" + document.documentElement.dir');
      check('the whole interface turns right-to-left', /^ar:rtl$/.test(String(switched)), switched);

      await openDocument(path.join(CORPUS, 'test-20p.pdf'));
      await waitFor(`document.querySelector('.pdf__page[data-page="1"] canvas.pdf__canvas')`, { label: 'page 1 in the Arabic interface', timeout: 30000 });
      await fitToPage();
      const arabicSheet = await measurePage('.pdf__page[data-page="1"]');
      const projectArabic = projector(arabicSheet);
      await setTool(7, 'text');
      await writeNote(projectArabic(NOTES.arabic.at).screen, NOTES.arabic.text);
      await sleep(400);

      const rtlProfile = await textProfile(arabicSheet.vw);
      check(
        'the Arabic interface leaves the page’s own words in the right order',
        profilesMatch(ltrProfile, rtlProfile),
        JSON.stringify({ ltr: ltrProfile, rtl: rtlProfile })
      );
      const rtlNoteLeft = await sync(
        `(() => { const svg = document.querySelector('.pdf__page[data-page="1"] .ink__svg');
          const el = [...svg.querySelectorAll('text')].find((t) => (t.textContent || '').includes(${JSON.stringify(NOTES.latin.text)}));
          return el ? Math.round(el.getBBox().x) : null; })()`
      );
      check(
        'a note keeps the same edge of the sheet in either interface',
        Number.isFinite(noteLeft) && Number.isFinite(rtlNoteLeft) && Math.abs(noteLeft - rtlNoteLeft) <= 1,
        JSON.stringify({ ltr: noteLeft, rtl: rtlNoteLeft })
      );

      const beforeArabic = await sync('window.__sniff.blobs.length');
      await clickExport();
      await waitFor(`window.__sniff.blobs.length > ${beforeArabic}`, { label: 'the Arabic-interface export', timeout: 60000, every: 250 });
      const arabicNotice = await sync(
        `(() => { const el = document.querySelector('.ws__export'); return el ? el.textContent.replace(/\\s+/g, ' ').trim() : null; })()`
      );
      check(
        'the confirmation is written in Arabic',
        /حُفظ/.test(String(arabicNotice)) && /العربية/.test(String(arabicNotice)),
        arabicNotice
      );
      const arabicDownloads = await sync('window.__sniff.downloads[window.__sniff.downloads.length - 1]');
      check(
        'the file is offered with the Arabic suffix',
        /^test-20p \(مُعلَّم عليه\)\.pdf$/.test(String(arabicDownloads)),
        String(arabicDownloads)
      );
      const arabicDump = await evaluate(session, 'window.__dumpPdf()');
      const arabicBytes = Buffer.from(arabicDump.base64, 'base64');
      fs.writeFileSync(path.join(OUT_DIR, 'test-20p-arabic-ui.pdf'), arabicBytes);
      const arabicDoc = await PDFDocument.load(arabicBytes, { updateMetadata: false });
      const arabicContent = contentStreams(arabicDoc, 0);
      check('the file written from the Arabic interface still declares Arabic', declaredLanguage(arabicDoc) === 'ar-EG', declaredLanguage(arabicDoc));
      check(
        'its Arabic note is shaped, not squeezed into a Latin font',
        /\S\s+Do\b/.test(arabicContent) && !shownText(arabicContent).includes(NOTES.arabic.text),
        arabicContent.slice(0, 100)
      );
      await screenshot(path.join(OUT_DIR, 'export-04-arabic-ui.png'));
    }

    check('nothing threw in the page while exporting', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));
  } catch (error) {
    check('the browser run completed', false, error?.stack || error?.message || String(error));
  } finally {
    finish();
  }
}

main();
