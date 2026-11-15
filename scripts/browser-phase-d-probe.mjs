#!/usr/bin/env node
// Phase D extended probe: multi-select → cut → paste → split → merge → undo/redo
// Tests d4-d9: checkbox selection, clipboard cut/paste, document split, PDF merge, history undo/redo
//
//   npm run preview
//   node scripts/browser-phase-d-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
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
const CDP_PORT = Number(arg('port', 9368));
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

async function openRail() {
  await clickNode('.pdf__toolbar button', await sync(`(() => [...document.querySelectorAll('.pdf__toolbar button')].findIndex((el) => /pages|الصفحات/i.test(el.textContent || '')))()`));
  await waitFor(`document.querySelector('.pdf__thumbs')`, { label: 'the thumbnail rail' });
  await waitFor(`document.querySelectorAll('.pdf__thumbs [data-slot]').length > 0`, { label: 'the first tiles' });
  await waitFor(`document.querySelector('.pdf__thumbs .pdf__thumb--pending') === null`, { label: 'every tile to be measured', timeout: 45000 });
  await sleep(250);
  return await sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((node) => ({
    slot: Number(node.dataset.slot), page: Number(node.dataset.page)
  })))()`);
}

const documentId = () => sync(`location.pathname.split('/').filter(Boolean).pop()`);

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-phase-d-'));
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
    fs.writeFileSync(path.join(OUT_DIR, 'phase-d-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} Phase D checks passed`);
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
    const docId = await documentId();
    if (!docId) throw new Error('the workspace has no document id in its address');

    // ---- d4: Multi-select checkboxes ---------------------------------------------------------------
    const rails = await openRail();
    const initialCount = rails.length;
    check('page rail opens with multiple pages', initialCount > 2, JSON.stringify({ pages: initialCount }));

    // Click select-all checkbox
    await clickNode('.pdf__thumbs-select-all');
    await sleep(150);
    const selectedAfterAll = await sync(`document.querySelectorAll('.pdf__thumb-checkbox:checked').length`);
    check('select-all checkbox selects all tiles', selectedAfterAll === initialCount, JSON.stringify({ selected: selectedAfterAll, total: initialCount }));
    await screenshot(path.join(OUT_DIR, 'phase-d-01-select-all.png'));

    // Click select-none via deselecting the select-all
    await clickNode('.pdf__thumbs-select-all');
    await sleep(150);
    const selectedAfterNone = await sync(`document.querySelectorAll('.pdf__thumb-checkbox:checked').length`);
    check('deselecting select-all unselects all', selectedAfterNone === 0, JSON.stringify({ selected: selectedAfterNone }));

    // Select pages 2-4 manually
    await clickNode('.pdf__thumb-checkbox', 1);
    await clickNode('.pdf__thumb-checkbox', 2);
    await clickNode('.pdf__thumb-checkbox', 3);
    await sleep(150);
    const manualSelected = await sync(`document.querySelectorAll('.pdf__thumb-checkbox:checked').length`);
    check('individual checkbox toggle works', manualSelected === 3, JSON.stringify({ selected: manualSelected }));

    // ---- d5: Cut pages to clipboard ---------------------------------------------------------------
    const cutButton = await sync(`!!document.querySelector('.pdf__thumbs-cut')`);
    check('cut button appears when pages selected', cutButton, '');
    
    const beforeCut = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((n) => Number(n.dataset.page)))()`);
    await clickNode('.pdf__thumbs-cut');
    await sleep(300);
    const afterCut = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((n) => Number(n.dataset.page)))()`);
    // The three tiles that were ticked are the three that leave; every other tile keeps the page it was
    // showing, and the survivors close up in the order they were already in.
    const survivors = beforeCut.filter((_, index) => index < 1 || index > 3);
    check('cut removes selected pages', afterCut.length === initialCount - 3, JSON.stringify({ before: initialCount, after: afterCut.length }));
    check('cut keeps unselected pages', JSON.stringify(afterCut) === JSON.stringify(survivors), JSON.stringify({ order: afterCut.slice(0, 5), expected: survivors.slice(0, 5) }));
    await screenshot(path.join(OUT_DIR, 'phase-d-02-cut.png'));

    // ---- d6: Paste clipboard --------------------------------------------------------------
    const pasteButton = await sync(`!!document.querySelector('.pdf__thumbs-paste')`);
    check('paste button appears after cut', pasteButton, '');
    
    await clickNode('.pdf__thumbs-paste');
    await sleep(300);
    const afterPaste = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((n) => Number(n.dataset.page)))()`);
    check('paste restores cut pages at end', afterPaste.length === initialCount, JSON.stringify({ after: afterPaste.length, expected: initialCount }));
    await screenshot(path.join(OUT_DIR, 'phase-d-03-paste.png'));

    // ---- d7: Split document at page -----------------------------------------------
    // Navigate to page 5
    await clickNode('.pdf__thumb[data-slot="5"] .pdf__thumb-hit');
    await sleep(200);
    
    const splitButton = await sync(`!!document.querySelector('.pdf__thumbs-split')`);
    check('split button appears for middle pages', splitButton, '');

    // The split is made at the page on screen, so what stays is the four tiles that were in front of it,
    // holding whatever pages the cut and the paste left there.
    const beforeSplit = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((n) => Number(n.dataset.page)))()`);
    await clickNode('.pdf__thumbs-split');
    await sleep(300);
    const afterSplit = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((n) => Number(n.dataset.page)))()`);
    check('split keeps first 4 pages', JSON.stringify(afterSplit) === JSON.stringify(beforeSplit.slice(0, 4)), 
          JSON.stringify({ kept: afterSplit.slice(0, 4), expected: beforeSplit.slice(0, 4) }));
    check('split moves later pages to clipboard', afterSplit.length === 4, JSON.stringify({ after: afterSplit.length }));
    await screenshot(path.join(OUT_DIR, 'phase-d-04-split.png'));

    // ---- d8: Merge via paste -----------------------------------------------
    await clickNode('.pdf__thumbs-paste');
    await sleep(300);
    const afterMerge = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((n) => Number(n.dataset.page)))()`);
    check('paste after split rejoins document', afterMerge.length === initialCount, JSON.stringify({ restored: afterMerge.length, expected: initialCount }));
    await screenshot(path.join(OUT_DIR, 'phase-d-05-merge.png'));

    // ---- d9: Undo/Redo history -----------------------------------------------
    const undoButton = await sync(`!!document.querySelector('.pdf__thumbs-undo')`);
    check('undo button exists', undoButton, '');

    await clickNode('.pdf__thumbs-undo');
    await sleep(300);
    const afterUndo = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((n) => Number(n.dataset.page)))()`);
    check('undo reverses last action', afterUndo.length === 4, JSON.stringify({ undone: afterUndo.length }));

    const redoButton = await sync(`!!document.querySelector('.pdf__thumbs-redo')`);
    check('redo button appears after undo', redoButton, '');

    await clickNode('.pdf__thumbs-redo');
    await sleep(300);
    const afterRedo = await sync(`(() => [...document.querySelectorAll('.pdf__thumbs [data-slot]')].map((n) => Number(n.dataset.page)))()`);
    check('redo replays undone action', afterRedo.length === initialCount, JSON.stringify({ redone: afterRedo.length }));
    await screenshot(path.join(OUT_DIR, 'phase-d-06-undo-redo.png'));

    // ---- finish -----------------------------------------------
    check('nothing threw during Phase D tests', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));
  } catch (error) {
    check('the Phase D probe completed', false, error?.stack || error?.message || String(error));
  } finally {
    finish();
  }
}

main();
