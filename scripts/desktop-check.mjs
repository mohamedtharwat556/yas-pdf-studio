#!/usr/bin/env node
// Desktop shell verification: the built studio opens in Electron and everything that depends on a real
// origin still works there. A window loaded from `file://` would render the same screens and still be
// useless — no IndexedDB, no worker, no secure context — so the probe checks the things that would fail
// silently: the origin `yas://app` is a standard secure one, the library database opens on it, and a PDF is
// imported and painted all the way to the workspace.
//
//   npm run build
//   node scripts/desktop-check.mjs [--out probe-out]
//
// Evidence lands in probe-out/desktop-*.png and desktop-results.json.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : fallback;
};
const OUT_DIR = path.resolve(ROOT, arg('out', 'probe-out'));
const ELECTRON = path.resolve(ROOT, arg('electron', 'node_modules/electron/dist/electron.exe'));
const CDP_PORT = Number(arg('port', 9400));
const PROFILE = path.resolve(ROOT, '.electron-profile');
const SOURCE_PDF = path.resolve(ROOT, 'test-files/test-20p.pdf');
const ORIGIN = 'yas://app';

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
    this.console = [];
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
    if (message.method === 'Runtime.consoleAPICalled') {
      this.console.push((message.params?.args || []).map((arg) => arg.value ?? arg.description ?? '').join(' '));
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

async function connectTarget() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      const target = list.find((entry) => entry.type === 'page' && String(entry.url).startsWith(ORIGIN));
      if (target) return target;
    } catch {
      // Electron has not opened the port yet.
    }
    await sleep(250);
  }
  throw new Error(`no ${ORIGIN} window appeared on the devtools port ${CDP_PORT}`);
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

async function waitFor(expression, { timeout = 30000, label = expression, every = 200 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await sync(`(${expression}) ? true : false`).catch(() => false);
    if (value) return true;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(every);
  }
}

// A page can be remounted a moment after it was painted, and a fresh canvas is a zero-sized one, so the
// measurement is taken in the same evaluation that accepted it rather than one round trip later.
async function waitForValue(expression, { timeout = 30000, label = expression, every = 150 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await sync(expression).catch(() => null);
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(every);
  }
}

async function screenshot(file) {
  const shot = await session.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
}

// The window is driven the way the app is written rather than by loading a URL: a route change here is the
// app's own router answering a click, which is also what proves the router works without a web server.
async function clickLink(href) {
  const pressed = await sync(`(() => {
    const link = document.querySelector('a[href="${href}"]');
    if (!link) return false;
    link.click();
    return true; })()`);
  if (!pressed) throw new Error(`no link to ${href} on this screen`);
  await sleep(400);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let electron = null;
  let finished = false;

  const finish = () => {
    if (finished) return;
    finished = true;
    try {
      session?.send('Browser.close').catch(() => null);
    } catch {
      /* the socket may already be closed */
    }
    electron?.kill();
    fs.writeFileSync(path.join(OUT_DIR, 'desktop-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} desktop checks passed`);
    if (failed.length) process.exitCode = 1;
  };

  try {
    if (!fs.existsSync(ELECTRON)) throw new Error(`no Electron binary at ${ELECTRON} — run npm install first`);
    if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) throw new Error('no dist/index.html — run npm run build first');

    // The profile is wiped first so every run starts on an empty library: the checks below count what the
    // app filed, and a profile left over from the last run would be counted with it.
    fs.rmSync(PROFILE, { recursive: true, force: true });

    electron = spawn(
      ELECTRON,
      [
        ROOT,
        `--remote-debugging-port=${CDP_PORT}`,
        // The profile is kept beside the project so the run leaves nothing in the user's own folders.
        `--user-data-dir=${PROFILE}`,
        '--no-first-run',
        '--disable-background-timer-throttling',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], cwd: ROOT }
    );
    const stderr = [];
    electron.stderr.on('data', (chunk) => stderr.push(String(chunk)));

    const target = await connectTarget();
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('the window websocket failed')), { once: true });
    });
    session = new Session(socket);
    await session.send('Page.enable');
    await session.send('DOM.enable');
    await session.send('Runtime.enable');

    // ---- 1. the origin the window is given ---------------------------------------------------------------
    const origin = await sync(`({ origin: location.origin, protocol: location.protocol, secure: window.isSecureContext,
      isolated: typeof require === 'undefined' && typeof process === 'undefined' })`);
    check('the window opens on the app protocol rather than a file path', origin.protocol === 'yas:' && origin.origin === ORIGIN, origin);
    check('the window is a secure context, as the app expects', origin.secure === true, origin);
    check('the renderer has no node access of its own', origin.isolated === true, origin);

    // ---- 2. the library, which a file URL would refuse ----------------------------------------------------
    await waitFor(`document.querySelector('#root')?.children.length > 0`, { label: 'the app to render' });
    const library = await evaluate(`(async () => {
      const databases = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : null;
      const open = await new Promise((resolve) => {
        const request = indexedDB.open('yas-pdf-studio');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve({ error: String(request.error) });
      });
      if (!open || open.error) return { error: open?.error || 'open failed' };
      const stores = [...open.objectStoreNames];
      const version = open.version;
      open.close();
      return { version, stores, listed: databases?.map((db) => db.name) || null };
    })()`);
    check(
      'the library opens on this origin with its stores in place',
      library.stores?.includes('documents') && library.stores?.includes('annotations') && library.stores?.includes('assets'),
      library
    );

    const rendered = await sync(`({ title: document.title, mounted: document.querySelectorAll('.screen, .xs, .xo, .pdf__stage').length })`);
    check('the studio is on the screen, not a blank document', rendered.mounted > 0, rendered);

    // ---- 3. a document, all the way to the painted page ---------------------------------------------------
    // The home screen carries the file picker itself now.
    await waitFor(`document.querySelector('#pdf-file-input')`, { label: 'the file picker' });
    const doc = await session.send('DOM.getDocument', { depth: -1 });
    const node = await session.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#pdf-file-input' });
    if (!node.nodeId) throw new Error('the file input is not reachable in the DOM');
    await session.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [SOURCE_PDF] });
    // Picking a file opens it straight in the workspace: the teacher never has to look for a second button.
    await waitFor(`location.pathname.startsWith('/workspace/')`, { label: 'the workspace after import', timeout: 30000 });
    const opened = await sync(`location.pathname`);
    await waitFor(`document.querySelector('.pdf__stage')`, { label: 'the workspace', timeout: 30000 });
    await screenshot(path.join(OUT_DIR, 'desktop-01-imported.png'));
    const painted = await waitForValue(
      `(() => { const canvas = document.querySelector('.pdf__page[data-page="1"] canvas.pdf__canvas');
        if (!canvas || !(canvas.width > 0) || !(canvas.height > 0)) return null;
        return { width: canvas.width, height: canvas.height, mounted: document.querySelectorAll('.pdf__page').length }; })()`,
      { label: 'the first page painted', timeout: 30000 }
    );
    // Only the pages on the screen are mounted, so the painted canvas is the evidence here and the whole
    // document is read back from the library instead.
    check('a PDF opens in the shell and its first page is painted', painted.mounted >= 1, `${opened} ${JSON.stringify(painted)}`);

    const filed = await evaluate(`(async () => {
      const db = await new Promise((resolve) => {
        const request = indexedDB.open('yas-pdf-studio');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      });
      if (!db) return null;
      const rows = await new Promise((resolve) => {
        const request = db.transaction('documents', 'readonly').objectStore('documents').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve([]);
      });
      db.close();
      return rows.map((row) => ({ name: row.name, numPages: row.numPages, hasBlob: Boolean(row.blob || row.file) }));
    })()`);
    check(
      'the whole document was filed in the library, local copy and all',
      filed?.length === 1 && filed[0].numPages === 20 && filed[0].hasBlob,
      filed
    );

    // pdf.js still paints when its worker cannot start — it falls back to a worker on the main thread and
    // says so on the console — so the render alone does not prove the worker ran. A module worker on a
    // custom scheme is exactly the thing that can fail quietly here, and this is what would say so.
    const fakeWorker = session.console.filter((line) => /fake worker/i.test(line));
    check('pdf.js painted with its real worker, not the in-page fallback', fakeWorker.length === 0, fakeWorker.slice(0, 2));

    // The same absolute paths a board browser would use: the font programs and the worker are asked for by
    // path, and the shell has to answer them from the built folder.
    const served = await evaluate(`(async () => { const response = await fetch('/pdfjs/standard_fonts/LiberationSans-Regular.ttf');
      return { status: response.status, bytes: (await response.arrayBuffer()).byteLength }; })()`);
    check('an absolute app path is served from the built folder', served.status === 200 && served.bytes > 0, served);
    await screenshot(path.join(OUT_DIR, 'desktop-02-workspace.png'));

    check('nothing threw in the window while the app was driven', session.exceptions.length === 0, session.exceptions.slice(0, 3));
    if (stderr.length) check('the shell started without an error on stderr', !/Error:|Unhandled/i.test(stderr.join('')), stderr.join('').slice(0, 400));
  } catch (error) {
    check('the desktop run completed', false, error?.stack || error?.message || String(error));
  } finally {
    finish();
  }
}

main();
