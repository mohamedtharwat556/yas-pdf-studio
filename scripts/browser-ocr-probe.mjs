#!/usr/bin/env node
// Live verification for the local OCR engine. The static checks can see the maths of the layout code
// and the shape of the store, but they cannot answer the only question that matters: does a page that
// no search can read become searchable once a reader asks for it to be read?
//
// The probe drives the built app in real Chrome over CDP, against `test-files/test-scan-text.pdf` —
// two pages whose letters are painted as strokes, so the file carries no text layer at all:
//   • searching the word finds nothing and the viewer says the pages carry no text;
//   • the toolbar offers an OCR button, pressing it shows a run in progress and then the read count;
//   • the recognised text lands in the `ocrText` store shaped like a text layer, boxes and all;
//   • the same query now finds the scan and the hit is highlighted on the page;
//   • the read survives a reload, because what a search reads back is the store.
//
//   npm run build && npm run preview
//   node scripts/browser-ocr-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
// Evidence lands in probe-out/: screenshots and ocr-results.json.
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
const CDP_PORT = Number(arg('port', 9346));
const SCAN_PDF = path.resolve(ROOT, 'test-files/test-scan-text.pdf');
// The word `make-test-pdfs.mjs` paints into the scan. It is the only text in the file, so finding it is
// the whole proof that the page was read rather than guessed at.
const WORD = 'TEXT';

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

// Buttons in this app answer a plain click, so a DOM click is enough to press one.
const clickSelector = (selector, index = 0) => sync(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!el) return null; el.click(); return true; })()`);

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

// The search box is a controlled input, so the value is set through the native setter and announced
// with an input event — assigning `.value` alone would leave React holding the old query.
const SEARCH_MESSAGE = '.pdf__search-msg';
const setSearchQuery = (term) =>
  sync(`(() => {
    const input = document.querySelector('.pdf__input');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(term)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);

async function openSearch() {
  await clickSelector('.pdf__toolbar .pdf__group button', 0);
  await waitFor(`document.querySelector('.pdf__input')`, { label: 'the search box' });
}

// The toolbar shows either the search form or the document tools, so the OCR button only exists while
// the search is closed.
async function closeSearch() {
  await sync(`(() => { const form = document.querySelector('.pdf__search'); if (!form) return false;
    const buttons = [...form.querySelectorAll('button')]; buttons[buttons.length - 1].click(); return true; })()`);
  await sleep(300);
}

const OCR_BUTTON = `[...document.querySelectorAll('.pdf__toolbar .pdf__group button')].find((b) => /OCR|تعرّف/.test(b.textContent || ''))`;
const readOcrButton = () => sync(`(() => { const el = ${OCR_BUTTON}; return el ? { label: el.textContent.trim(), disabled: el.disabled } : null; })()`);
const pressOcrButton = () => sync(`(() => { const el = ${OCR_BUTTON}; if (!el || el.disabled) return false; el.click(); return true; })()`);

const readSearchState = () =>
  sync(`(() => {
    const message = document.querySelector('${SEARCH_MESSAGE}');
    const pager = document.querySelector('.pdf__search-count');
    return message ? { message: message.textContent.trim(), warn: message.classList.contains('pdf__msg--warn'), count: pager ? pager.textContent.trim() : null } : null;
  })()`);

// The stored row is the evidence: it is what a search reads back and what a reload restores, so the
// recognised text and the boxes it carries are read straight out of IndexedDB.
async function readOcrRows() {
  const raw = await evaluate(`(async () => {
    try {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('yas-pdf-studio');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (!db.objectStoreNames.contains('ocrText')) { db.close(); return '[]'; }
      const rows = await new Promise((resolve, reject) => {
        const request = db.transaction('ocrText', 'readonly').objectStore('ocrText').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return JSON.stringify(rows.map((row) => ({
        pageNumber: row.pageNumber,
        charCount: row.charCount,
        language: row.language,
        lines: (row.lines || []).length,
        text: String(row.text || '').slice(0, 120),
      })));
    } catch (error) { return JSON.stringify({ error: String(error && error.message || error) }); }
  })()`);
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [];
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-ocr-'));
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
    fs.writeFileSync(path.join(OUT_DIR, 'ocr-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} OCR browser checks passed`);
    if (failed.length) process.exitCode = 1;
  };

  try {
    await connectBrowser();
    session = await openPageSession();
    await session.send('Page.enable');
    await session.send('DOM.enable');
    await session.send('Runtime.enable');
    await session.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    await openDocument(SCAN_PDF);
    await waitFor(`document.querySelector('.pdf__page[data-page="1"] canvas.pdf__canvas')`, { label: 'page 1 painted', timeout: 30000 });
    await sleep(400);

    // ---- a scan the search cannot read ---------------------------------------------------------------
    await openSearch();
    await setSearchQuery(WORD);
    await waitFor(`(() => { const m = document.querySelector('${SEARCH_MESSAGE}'); return !!m && m.classList.contains('pdf__msg--warn'); })()`, {
      label: 'the no-text-layer answer',
      timeout: 20000,
    });
    const before = await readSearchState();
    check('searching a scan finds nothing and says the pages carry no text', Boolean(before && before.warn && !before.count), before);
    await screenshot(path.join(OUT_DIR, 'ocr-01-no-text-layer.png'));

    // ---- the toolbar offers to read it ---------------------------------------------------------------
    await closeSearch();
    const ocrButton = await readOcrButton();
    check('the toolbar offers an enabled OCR button while pages are unread', Boolean(ocrButton && ocrButton.disabled === false), ocrButton);
    check('no read is claimed before one has run', (await sync(`document.querySelectorAll('.pdf__status--ocr').length`)) === 0);

    check('pressing it starts a run', (await pressOcrButton()) === true);
    await waitFor(`document.querySelector('.pdf__status--ocr')`, { label: 'the OCR status line', timeout: 15000 });
    const running = await sync(`(() => { const el = document.querySelector('.pdf__status--ocr'); return el ? { text: el.textContent.trim(), cancellable: !!el.querySelector('button') } : null; })()`);
    check('the status line shows the run in progress and offers to stop it', Boolean(running && running.cancellable), running);
    await screenshot(path.join(OUT_DIR, 'ocr-02-running.png'));

    // Loading a language model and reading two pages is seconds of work, not milliseconds.
    await waitFor(`(() => { const el = document.querySelector('.pdf__status--ocr'); return !!el && !el.querySelector('button') && /read|قراءة/.test(el.textContent); })()`, {
      label: 'the read pages count',
      timeout: 240000,
      every: 500,
    });
    const done = await sync(`document.querySelector('.pdf__status--ocr')?.textContent.trim()`);
    check('the status line reports the pages it read', /2/.test(done || ''), done);
    await screenshot(path.join(OUT_DIR, 'ocr-03-read.png'));

    const repaired = await sync(`document.querySelectorAll('.pdf__retry').length`);
    check('no page reported a read failure', repaired === 0, repaired);

    // ---- the recognised text is stored like a text layer ---------------------------------------------
    const rows = await readOcrRows();
    const read = rows.filter((row) => Number(row.charCount) > 0);
    check('a stored record was written for each of the two pages', read.length === 2, rows);
    const recognised = read.map((row) => row.text).join(' \n ');
    check('the painted word was read back out of the strokes', /TEXT/i.test(recognised), recognised.slice(0, 200));
    check('every recognised page carries boxes the viewer can highlight', read.length > 0 && read.every((row) => Number(row.lines) > 0), rows);
    check('the read is stored under the language set the engine was asked for', read.every((row) => row.language === 'ara+eng'), read.map((row) => row.language));

    // ---- the same query now finds the scan -----------------------------------------------------------
    await openSearch();
    await setSearchQuery(WORD);
    await waitFor(`document.querySelector('.pdf__search-count')`, { label: 'the search results', timeout: 30000 });
    const after = await readSearchState();
    check('the same query now finds the scan', Boolean(after && after.count), after);
    const marks = await sync(`document.querySelectorAll('.pdf__mark').length`);
    check('the hit is highlighted on the page', Number(marks) > 0, marks);
    await screenshot(path.join(OUT_DIR, 'ocr-04-found.png'));

    // ---- the read survives a reload -------------------------------------------------------------------
    await session.send('Page.reload');
    await waitFor(`document.querySelector('.pdf__stage')`, { label: 'the workspace after a reload', timeout: 30000 });
    await waitFor(`(() => { const el = document.querySelector('.pdf__status--ocr'); return !!el && /read|قراءة/.test(el.textContent); })()`, {
      label: 'the stored read count after a reload',
      timeout: 30000,
    });
    const reloadedButton = await readOcrButton();
    check('the stored read is claimed again after a reload, with nothing left to read', Boolean(reloadedButton && reloadedButton.disabled === true), reloadedButton);
    await screenshot(path.join(OUT_DIR, 'ocr-05-reloaded.png'));

    check('nothing threw in the page while the OCR ran', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));
  } catch (error) {
    check('the OCR browser run completed', false, error?.stack || error?.message || String(error));
  } finally {
    finish();
  }
}

main();
