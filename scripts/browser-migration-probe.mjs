#!/usr/bin/env node
// Phase B verification: a library written by schema version 1 opens on the schema version the app ships
// with — 3 — with every row and every stroke still in place. The probe builds a real version-1 database in
// the browser — the same stores, the same indexes, the same `documentId:pageNumber` keys the old code used
// — then lets the app open it, and reads back what the migration left behind.
//
//   npm run preview
//   node scripts/browser-migration-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
// Evidence lands in probe-out/: screenshots and migration-results.json.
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
const CDP_PORT = Number(arg('port', 9336));
const SOURCE_PDF = path.resolve(ROOT, 'test-files/test-20p.pdf');
// A page of a static asset is the same origin as the app but runs none of its code, so the version-1
// database can be built before anything opens it.
const ORIGIN_ONLY_PATH = '/favicon.svg';

const OPENED = 'doc_openable';
const UNTOUCHED = 'doc_untouched';
const UNTOUCHED_PAGES = [
  { pageNumber: 1, width: 595.28, height: 841.89, rotation: 0 },
  { pageNumber: 2, width: 612, height: 792, rotation: 90 },
  { pageNumber: 3, width: 420, height: 595, rotation: 0 },
];
const SEEDED_INK = [
  { documentId: UNTOUCHED, pageNumber: 1, tool: 'pen', points: 3 },
  { documentId: UNTOUCHED, pageNumber: 2, tool: 'highlighter', points: 2 },
  { documentId: OPENED, pageNumber: 1, tool: 'pen', points: 4 },
];
// The identity version 1 gave a row: the document and the position the page held at the time.
const legacyId = (documentId, pageNumber) => `${documentId}:${pageNumber}`;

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
}
async function evaluateValue(expression) {
  const response = await session.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'evaluation failed');
  }
  return response.result?.value;
}
const sync = async (expression) => {
  const response = await session.send('Runtime.evaluate', { expression, awaitPromise: false, returnByValue: true });
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || 'evaluation failed');
  return response.result?.value;
};

async function waitFor(expression, { timeout = 30000, label = expression, every = 200 } = {}) {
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

// ---- the seeded version-1 library ------------------------------------------------------------------
// Everything below mirrors what schema version 1 wrote: the same object stores, the same indexes, and a
// row key of `documentId:pageNumber`. Nothing here imports the app, so a bug in the app cannot hide.
function buildSeedScript(pdfBase64) {
  const pages = UNTOUCHED_PAGES.map((page) => ({
    id: legacyId(UNTOUCHED, page.pageNumber),
    documentId: UNTOUCHED,
    pageNumber: page.pageNumber,
    width: page.width,
    height: page.height,
    rotation: page.rotation,
    label: null,
    source: 'pdfjs',
    updatedAt: 1700000000000,
  }));
  pages.push({
    id: legacyId(OPENED, 1),
    documentId: OPENED,
    pageNumber: 1,
    width: 612,
    height: 792,
    rotation: 0,
    label: null,
    source: 'pdfjs',
    updatedAt: 1700000000000,
  });
  const ink = SEEDED_INK.map((row, index) => ({
    id: legacyId(row.documentId, row.pageNumber),
    documentId: row.documentId,
    pageNumber: row.pageNumber,
    items: [
      {
        id: `ink_seed${index}`,
        tool: row.tool,
        pageNumber: row.pageNumber,
        color: row.tool === 'highlighter' ? '#f9a825' : '#111111',
        width: row.tool === 'highlighter' ? 14 : 3,
        opacity: row.tool === 'highlighter' ? 0.4 : 1,
        points: Array.from({ length: row.points }, (unused, step) => ({ x: 120 + step * 60, y: 140 + step * 30 })),
        createdAt: 1700000000000,
      },
    ],
    updatedAt: 1700000000000,
  }));
  return `(async () => {
    const NAME = 'yas-pdf-studio';
    await new Promise((resolve) => {
      const request = indexedDB.deleteDatabase(NAME);
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(NAME, 1);
      request.onupgradeneeded = () => {
        const fresh = request.result;
        const documents = fresh.createObjectStore('documents', { keyPath: 'id' });
        documents.createIndex('byLastOpenedAt', 'lastOpenedAt');
        documents.createIndex('byAddedAt', 'addedAt');
        documents.createIndex('byName', 'name');
        const pagesStore = fresh.createObjectStore('pages', { keyPath: 'id' });
        pagesStore.createIndex('byDocumentId', 'documentId');
        pagesStore.createIndex('byDocumentPage', ['documentId', 'pageNumber']);
        const annotations = fresh.createObjectStore('annotations', { keyPath: 'id' });
        annotations.createIndex('byDocumentId', 'documentId');
        annotations.createIndex('byDocumentPage', ['documentId', 'pageNumber']);
        fresh.createObjectStore('settings', { keyPath: 'key' });
        fresh.createObjectStore('probes', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const binary = atob(${JSON.stringify(pdfBase64)});
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const base = {
      mimeType: 'application/pdf',
      fileLastModified: null,
      numPages: null,
      fingerprint: null,
      pdfVersion: null,
      requiresPassword: false,
      title: null,
      author: null,
      producer: null,
      creator: null,
      metricsCached: false,
    };
    const documents = [
      { ...base, id: ${JSON.stringify(OPENED)}, name: 'legacy-worksheet.pdf', sizeBytes: blob.size, addedAt: 1700000000000, lastOpenedAt: 1700000001000, blob },
      { ...base, id: ${JSON.stringify(UNTOUCHED)}, name: 'untouched-geometry.pdf', sizeBytes: 4096, addedAt: 1699990000000, lastOpenedAt: 1699990001000, numPages: 3, metricsCached: true },
    ];
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['documents', 'pages', 'annotations'], 'readwrite');
      for (const row of documents) tx.objectStore('documents').put(row);
      for (const row of ${JSON.stringify(pages)}) tx.objectStore('pages').put(row);
      for (const row of ${JSON.stringify(ink)}) tx.objectStore('annotations').put(row);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    const version = db.version;
    db.close();
    return version;
  })()`;
}

// ---- reading the library back ----------------------------------------------------------------------
const READ_STATE = `(async () => {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('yas-pdf-studio');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const version = db.version;
  const stores = { pagesKeyPath: db.transaction('pages').objectStore('pages').keyPath,
                   annotationsKeyPath: db.transaction('annotations').objectStore('annotations').keyPath };
  const rows = {};
  for (const name of ['documents', 'pages', 'annotations']) {
    rows[name] = await new Promise((resolve, reject) => {
      const request = db.transaction(name, 'readonly').objectStore(name).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  db.close();
  return JSON.stringify({
    version,
    keyPaths: stores,
    documents: rows.documents.map((row) => ({ id: row.id, name: row.name, numPages: row.numPages, metricsCached: row.metricsCached, hasBlob: Boolean(row.blob), hasPageId: Object.prototype.hasOwnProperty.call(row, 'pageId') })),
    pages: rows.pages.map((row) => ({ pageId: row.pageId, id: row.id, documentId: row.documentId, pageNumber: row.pageNumber, width: row.width, height: row.height, rotation: row.rotation })),
    annotations: rows.annotations.map((row) => ({ pageId: row.pageId, id: row.id, documentId: row.documentId, pageNumber: row.pageNumber, items: (row.items || []).map((item) => ({ tool: item.tool, points: (item.points || []).length, color: item.color, width: item.width })) })),
  });
})()`;

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-migration-'));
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
    fs.writeFileSync(path.join(OUT_DIR, 'migration-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} migration browser checks passed`);
    if (failed.length) process.exitCode = 1;
  };

  try {
    await connectBrowser();
    session = await openPageSession();
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await session.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    // ---- build the version-1 library before the app is ever loaded ----
    await session.send('Page.navigate', { url: `${BASE_URL}${ORIGIN_ONLY_PATH}` });
    await waitFor(`document.readyState === 'complete'`, { label: 'the seed page' });
    const seededVersion = await evaluateValue(buildSeedScript(fs.readFileSync(SOURCE_PDF).toString('base64')));
    check('the probe built a version-1 library without the app', seededVersion === 1, { version: seededVersion });
    const before = JSON.parse(await evaluateValue(`(async () => {
      const db = await new Promise((resolve, reject) => { const r = indexedDB.open('yas-pdf-studio'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      const read = (name) => new Promise((resolve, reject) => { const q = db.transaction(name, 'readonly').objectStore(name).getAll(); q.onsuccess = () => resolve(q.result); q.onerror = () => reject(q.error); });
      const documents = await read('documents');
      const pages = await read('pages');
      const annotations = await read('annotations');
      db.close();
      return JSON.stringify({ documents: documents.length, pages: pages.length, annotations: annotations.length,
        pageIds: pages.map((row) => row.id), legacyRowHasNoPageId: pages.every((row) => !('pageId' in row)) });
    })()`));
    check('version 1 stored one row per document, page and ink layer, keyed by position', before.documents === 2 && before.pages === 4 && before.annotations === 3 && before.legacyRowHasNoPageId, before);

    // ---- let the app open the library ----
    await session.send('Page.navigate', { url: `${BASE_URL}/workspace/${OPENED}` });
    await waitFor(`document.querySelector('.pdf__page--done')`, { label: 'the workspace', timeout: 45000 });
    await screenshot(path.join(OUT_DIR, 'migration-01-opened.png'));

    const after = JSON.parse(await evaluateValue(READ_STATE));
    check('the app upgraded the library to the version it ships with', after.version === 3, { version: after.version });
    check('pages and ink are both keyed by the page identity', after.keyPaths.pagesKeyPath === 'pageId' && after.keyPaths.annotationsKeyPath === 'pageId', after.keyPaths);

    const docs = after.documents;
    check('both documents survived the upgrade', docs.length === 2 && docs.some((row) => row.id === OPENED) && docs.some((row) => row.id === UNTOUCHED), docs);
    check('the opened document kept its local copy and its name', docs.some((row) => row.id === OPENED && row.hasBlob && row.name === 'legacy-worksheet.pdf'), docs.find((row) => row.id === OPENED));

    const untouchedPages = after.pages.filter((row) => row.documentId === UNTOUCHED).sort((a, b) => a.pageNumber - b.pageNumber);
    const geometryKept = untouchedPages.length === UNTOUCHED_PAGES.length
      && untouchedPages.every((row, index) => row.pageNumber === UNTOUCHED_PAGES[index].pageNumber
        && row.width === UNTOUCHED_PAGES[index].width && row.height === UNTOUCHED_PAGES[index].height
        && row.rotation === UNTOUCHED_PAGES[index].rotation);
    check('every page row survived with its geometry', geometryKept, untouchedPages);
    check('a page row no longer carries the old position-derived key', untouchedPages.every((row) => row.id === undefined && typeof row.pageId === 'string' && row.pageId.length > 0), untouchedPages.map((row) => row.pageId));

    const inkByDocument = {};
    for (const row of after.annotations) {
      inkByDocument[row.documentId] = inkByDocument[row.documentId] || new Map();
      inkByDocument[row.documentId].set(row.pageNumber, row);
    }
    const untouchedInk = SEEDED_INK.filter((row) => row.documentId === UNTOUCHED);
    const inkKept = untouchedInk.every((seeded) => {
      const row = inkByDocument[UNTOUCHED]?.get(seeded.pageNumber);
      const item = row?.items?.[0];
      return Boolean(row) && row.items.length === 1 && item.tool === seeded.tool && item.points === seeded.points;
    });
    check('every ink row survived with its strokes, page for page', after.annotations.length === SEEDED_INK.length && inkKept, after.annotations.map((row) => ({ documentId: row.documentId, pageNumber: row.pageNumber, items: row.items })));

    // The whole point of the identity: a page row and the ink drawn on that page have to agree on which
    // page they are talking about, without either of them going through the page number again.
    // Only the pages that actually carry ink can be compared: page three was left blank on purpose.
    const inkedPages = untouchedPages.filter((page) => inkByDocument[UNTOUCHED]?.has(page.pageNumber));
    const shared = inkedPages.length === untouchedInk.length
      && inkedPages.every((page) => inkByDocument[UNTOUCHED]?.get(page.pageNumber)?.pageId === page.pageId);
    check('a page and its ink share one identity', shared, untouchedPages.map((page) => ({ page: page.pageNumber, pageId: page.pageId, inkPageId: inkByDocument[UNTOUCHED]?.get(page.pageNumber)?.pageId })));

    // ---- the ink is not merely stored, it is drawn ----
    await waitFor(`document.querySelector('.pdf__page[data-page="1"] svg.ink__svg path')`, { label: 'the stored ink painted', timeout: 30000 });
    const painted = await sync(`(() => {
      const svg = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg');
      const path = svg ? svg.querySelector('path') : null;
      return { paths: svg ? svg.querySelectorAll('path').length : 0, stroke: path ? path.getAttribute('stroke') : null, d: path ? path.getAttribute('d') : null };
    })()`);
    check('the migrated ink is painted on the page', painted.paths === 1 && painted.stroke === '#111111' && /M\s*[\d.-]/.test(painted.d || ''), painted);
    await screenshot(path.join(OUT_DIR, 'migration-02-migrated-ink.png'));

    // Measuring the file again writes the page rows a second time; the page that already had ink must
    // come out of that write with the same identity it went in with.
    const reopened = JSON.parse(await evaluateValue(READ_STATE));
    const openedPageOne = reopened.pages.find((row) => row.documentId === OPENED && row.pageNumber === 1);
    check('re-measuring a page does not renumber it', openedPageOne?.pageId === legacyId(OPENED, 1), openedPageOne);
    check('the opened document is fully measured after the upgrade', reopened.pages.filter((row) => row.documentId === OPENED).length === 20, { rows: reopened.pages.filter((row) => row.documentId === OPENED).length });
    const openedInk = reopened.annotations.find((row) => row.documentId === OPENED);
    check('the ink of the opened page still belongs to page one', openedInk?.pageId === openedPageOne?.pageId && openedInk?.pageNumber === 1, openedInk);

    check('nothing threw in the page while the library was upgraded', session.exceptions.length === 0, session.exceptions.slice(0, 3));
  } catch (error) {
    check('the migration browser run completed', false, error?.stack || error?.message || String(error));
  } finally {
    await evaluate(`(async () => { const rs = await navigator.serviceWorker?.getRegistrations() || []; await Promise.all(rs.map((r) => r.unregister())); return true; })()`).catch(() => null);
    finish();
  }
}

main();
