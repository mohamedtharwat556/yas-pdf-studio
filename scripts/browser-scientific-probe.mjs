#!/usr/bin/env node
// Phase 06 browser verification: drive the real workspace in Chrome over CDP and prove the scientific panel
// where it actually lives — the keypad, the angle mode, fractions, percentages, proportions, units, the
// answer landing on the page as ink, that ink surviving a reload from IndexedDB, and the written line
// reaching the exported PDF as real selectable text. Then the same panel in Arabic, because a mirrored
// keypad and untranslated buttons are the two ways a "bilingual" calculator lies to a class.
//
//   npm run preview
//   node scripts/browser-scientific-probe.mjs [--url http://localhost:4173] [--out probe-out]
//
// Evidence lands in probe-out/: screenshots, the exported PDF and scientific-results.json.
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
const CDP_PORT = Number(arg('port', 9335));
const SOURCE_PDF = path.resolve(ROOT, 'test-files/test-20p.pdf');

// The five blocks on the fractions tab are the only honest way to aim at one of them: their titles are
// translated, so a check that looked them up by English words would pass in London and fail in Cairo.
const BLOCK = (n) => `.calc__body fieldset:nth-of-type(${n})`;

// A translation that never landed leaves its dotted key on the button, and the way to tell an Arabic word
// from a key path is that one of them is written in Arabic.
const ARABIC_SCRIPT = /[؀-ۿ]/;
const TRANSLATION_KEY = /calc\.[a-z]/i;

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

async function mouse(type, x, y) {
  await session.send('Input.dispatchMouseEvent', {
    type,
    x: Math.round(x),
    y: Math.round(y),
    button: type === 'mouseMoved' ? 'none' : 'left',
    buttons: type === 'mouseReleased' || type === 'mouseMoved' ? 0 : 1,
    clickCount: 1,
    pointerType: 'mouse',
  });
}

async function clickBox(box) {
  await mouse('mousePressed', box.x, box.y);
  await mouse('mouseReleased', box.x, box.y);
}

// Every click goes through the element's own box, re-read, and is refused if something else is on top: a
// panel button that a teacher cannot actually reach is exactly what this probe exists to catch.
async function boxOf(selector, index = 0) {
  const box = await sync(
    `(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(Math.round(x), Math.round(y));
      return { x, y, text: (el.textContent || '').trim(), value: el.value || null,
               disabled: Boolean(el.disabled), covered: !(el === hit || el.contains(hit) || hit.contains(el)) }; })()`
  );
  if (!box) throw new Error(`no element for ${selector}[${index}]`);
  return box;
}

async function clickAt(selector, index = 0) {
  let box = await boxOf(selector, index);
  if (box.disabled) throw new Error(`${selector}[${index}] is disabled and cannot be pressed`);
  if (box.covered) {
    await sleep(180);
    box = await boxOf(selector, index);
    if (box.covered) throw new Error(`${selector}[${index}] is covered by another element at ${box.x},${box.y}`);
  }
  await clickBox(box);
  await sleep(140);
  return box;
}

async function clickWhere(haystack, needle) {
  const box = await sync(
    `(() => { const want = ${JSON.stringify(needle)}.toLowerCase();
      const el = [...document.querySelectorAll(${JSON.stringify(haystack)})].find((b) => ((b.textContent || '') + ' ' + (b.title || '') + ' ' + (b.ariaLabel || '')).toLowerCase().includes(want));
      if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: (el.textContent || el.title || el.ariaLabel || '').trim() }; })()`
  );
  if (!box) throw new Error(`nothing in ${haystack} says "${needle}"`);
  await clickBox(box);
  await sleep(150);
  return box.label;
}

// Each block's answer row is [calculate, put on page] in that order, in both languages, so pressing by
// position says nothing about which locale the panel is in.
const runBlock = (n, row = 0) => clickAt(`${BLOCK(n)} .calc__result button`, row * 2);
const putBlock = (n, row = 0) => clickAt(`${BLOCK(n)} .calc__result button`, row * 2 + 1);
const blockText = (n, row = 0) =>
  sync(`(() => { const out = document.querySelectorAll(${JSON.stringify(`${BLOCK(n)} .calc__output`)})[${row}];
    return out ? out.textContent.trim() : null; })()`);

async function typeInto(selector, value, index = 0) {
  const written = await sync(
    `(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!el) return null; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event('input', { bubbles: true }));
      return el.value; })()`
  );
  if (written === null) throw new Error(`no input for ${selector}[${index}]`);
  await sleep(60);
  return written;
}

async function screenshot(file) {
  const shot = await session.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
}

// A keyDown without `text` fires the page's handlers but inserts nothing, which is exactly what a shortcut
// is. Typing into a field needs the character as well, or the check would be testing a key that no keyboard
// can produce.
async function pressKey(key, code, vk, { text } = {}) {
  for (const type of ['keyDown', 'keyUp']) {
    await session.send('Input.dispatchKeyEvent', {
      type,
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      ...(type === 'keyDown' && text ? { text } : {}),
    });
  }
}

// The panel focuses its own expression box when it opens, and a letter typed into that box belongs to the
// expression, not to the shortcut map. The keyboard checks therefore step out of the field first, the way a
// teacher does when they finish typing and press the key.
const blurField = () => sync('document.activeElement && document.activeElement.blur()');
async function pressY() {
  await blurField();
  await pressKey('y', 'KeyY', 89);
  await sleep(260);
}
const panelOpen = () => sync('!!document.querySelector(".calc")');

// The stored layer for page 1 is the real evidence: what the exporter is handed and what a reload reads
// back. Text items come with their page coordinates, so placement can be asserted in PDF points.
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
    return JSON.stringify({ items: page, settings: Object.fromEntries(settings.map((row) => [row.key, row.value])), rows: rows.length });
  })()`);
  return JSON.parse(raw);
}

async function inkUntil(predicate, label, timeout = 6000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const ink = await readInk();
    if (predicate(ink.items)) return ink;
    if (Date.now() > deadline) throw new Error(`${label}: the stored row never settled (${ink.items.length} items)`);
    await sleep(150);
  }
}

const linesOn = (items) => items.filter((item) => item.tool === 'text').map((item) => item.text);
const onPage = (item) => item.x >= 0 && item.y >= 0 && item.x < 595 && item.y < 842;

async function openDocument(filePath) {
  await session.send('Page.navigate', { url: `${BASE_URL}/open` });
  await waitFor("document.querySelector('#pdf-file-input')", { label: 'the file picker' });
  const doc = await session.send('DOM.getDocument', { depth: -1 });
  const node = await session.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#pdf-file-input' });
  if (!node.nodeId) throw new Error('the file input is not reachable in the DOM');
  await session.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [filePath] });
  await waitFor("document.querySelector('.open__info')", { label: 'the import summary', timeout: 30000 });
  await clickAt('.screen__actions button', 0);
  await waitFor("document.querySelector('.pdf__stage')", { label: 'the workspace' });
  await sleep(400);
}

async function fitToPage() {
  return clickWhere('.pdf__zoom button', 'fit page');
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

const xobjectCount = (content) => (content.match(/\/\w+\s+Do\b/g) || []).length;

// Nothing in the app may make the window scroll sideways: a board-mounted panel that clips its own keypad is
// unusable, and the only honest test is the document's own box.
async function horizontalOverflow() {
  return sync('({ wide: document.documentElement.scrollWidth - document.documentElement.clientWidth, panel: document.querySelector(".calc") ? Math.round(document.querySelector(".calc").getBoundingClientRect().right) : null })');
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yas-scientific-'));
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
    fs.writeFileSync(path.join(OUT_DIR, 'scientific-results.json'), JSON.stringify(results, null, 2));
    const failed = results.filter((entry) => !entry.ok);
    console.log(`\n${results.length - failed.length}/${results.length} scientific browser checks passed`);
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

    // A previous run's service worker would serve a bundle from before this phase exists, and it can only be
    // unregistered from the app's own origin — on about:blank there is no navigator.serviceWorker at all. The
    // page is loaded once to get onto that origin, the registrations and the cache are dropped, then the page
    // is loaded again so the second navigation is the one that fetches the build under test.
    await session.send('Page.navigate', { url: `${BASE_URL}/open` });
    await waitFor('!!navigator.serviceWorker', { label: 'the app origin' });
    await evaluate(
      `(async () => { const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
        return JSON.stringify({ workers: regs.length, caches: keys.length }); })()`
    );

    await openDocument(SOURCE_PDF);
    await waitFor('document.querySelector(\'.pdf__page[data-page="1"] canvas.pdf__canvas\')', { label: 'page 1 painted', timeout: 30000 });
    const zoomLabel = await fitToPage();
    check(`the sheet is offered whole before anything is written (${zoomLabel})`, (await sync('!!document.querySelector(".pdf__page[data-page=\'1\'] canvas")')) === true);

    // ---- 1. opening, and the letter that is not a shortcut ----------------------------------------------
    const toggleLabel = await clickWhere('.ws__toolbar button', 'calculator');
    await waitFor('document.querySelector(\'.calc__input\')', { label: 'the calculator panel' });
    check(`the toolbar opens the panel (${toggleLabel})`, (await panelOpen()) === true);
    const afterOpen = await horizontalOverflow();
    check('opening the panel does not make the window scroll sideways', afterOpen.wide <= 0, JSON.stringify(afterOpen));

    for (const key of ['sin', '3', '0', ')']) await clickWhere('.calc__key', key);
    const expression = await sync('document.querySelector(".calc__input").value');
    check('the keypad builds the expression it was pressed for', expression === 'sin(30)', expression);
    await clickWhere('.calc__row--actions button', 'calculate');
    const answer = await sync('document.querySelector(".calc__answer").textContent.trim()');
    check('sin(30) answers 0.5 in degree mode', answer === '0.5', answer);

    await pressY();
    check('Y puts the panel away when the teacher is not typing', (await panelOpen()) === false);
    await pressKey('y', 'KeyY', 89);
    await sleep(260);
    check('and Y brings it back', (await panelOpen()) === true);
    await clickAt('.calc__input');
    await pressKey('y', 'KeyY', 89, { text: 'y' });
    await sleep(200);
    const typed = await sync('document.querySelector(".calc__input").value');
    check('but a y typed into the expression box stays a character', (await panelOpen()) === true && String(typed || '').includes('y'), JSON.stringify({ typed }));
    await clickAt('.calc__key', 35);
    check('and the clear key takes it back off again', (await sync('document.querySelector(".calc__input").value')) === '');

    // ---- 2. the answer reaches the page ------------------------------------------------------------------
    for (const key of ['sin', '3', '0', ')']) await clickWhere('.calc__key', key);
    await clickWhere('.calc__row--actions button', 'calculate');
    await clickWhere('.calc__row--actions button', 'put on page');
    let ink = await inkUntil((items) => items.some((item) => item.tool === 'text'), 'the calculator answer to reach the page');
    let written = ink.items.filter((item) => item.tool === 'text');
    check('the line on the page is the line on the panel', written.length === 1 && written[0].text === 'sin(30) = 0.5', JSON.stringify(written));
    const first = written[0];
    check('the answer is inside the page, not off the sheet', onPage(first), JSON.stringify(first));
    check('the answer is painted on the overlay', (await sync('document.querySelectorAll(".ink__svg text").length')) >= 1);

    // ---- 3. the angle mode is a choice, and a remembered one ---------------------------------------------
    await clickWhere('.calc .segmented__item', 'rad');
    await sleep(300);
    await clickWhere('.calc__row--actions button', 'calculate');
    const radian = await sync('document.querySelector(".calc__answer").textContent.trim()');
    check('in radians the same expression gives the sine of thirty radians', Math.abs(Number(radian) - Math.sin(30)) < 1e-6, `${radian} vs ${Math.sin(30)}`);
    check('the expression itself was not rewritten by the mode', (await sync('document.querySelector(".calc__input").value')) === 'sin(30)');
    const storedSettings = (await readInk()).settings;
    check('the angle mode is kept as a setting', storedSettings.calcAngleMode === 'rad', JSON.stringify(storedSettings));
    await clickWhere('.calc .segmented__item', 'deg');
    await sleep(300);
    await clickWhere('.calc__row--actions button', 'calculate');
    check('and back in degrees the class gets the answer it expects', (await sync('document.querySelector(".calc__answer").textContent.trim()')) === '0.5');

    // ---- 4. a second line lands below the first, in the same column ---------------------------------------
    await typeInto('.calc__input', '18*4+7');
    await clickWhere('.calc__row--actions button', 'calculate');
    await clickWhere('.calc__row--actions button', 'put on page');
    ink = await inkUntil((items) => linesOn(items).length === 2, 'the second answer');
    written = ink.items.filter((item) => item.tool === 'text');
    const second = written.find((item) => item.text === '18*4+7 = 79');
    check('the sum reads as it was written on the sheet', Boolean(second), JSON.stringify(linesOn(written)));
    check(
      'the next answer goes below the last one and not over it',
      second && second.y > first.y + 20 && Math.abs(second.x - first.x) <= 1 && onPage(second),
      JSON.stringify({ first: { x: first.x, y: first.y }, second: { x: second?.x, y: second?.y } })
    );

    // ---- 5. fractions ------------------------------------------------------------------------------------
    await clickWhere('.calc__tab', 'fraction');
    await waitFor('document.querySelector(".calc__frac-box")', { label: 'the fraction boxes' });
    await typeInto('.calc__frac-box', '1', 0);
    await typeInto('.calc__frac-box', '2', 1);
    await typeInto('.calc__frac-box', '1', 2);
    await typeInto('.calc__frac-box', '3', 3);
    await runBlock(1);
    const fractionLine = await blockText(1);
    check('one half plus one third is five sixths', fractionLine === '1/2 + 1/3 = 5/6', fractionLine);
    await putBlock(1);
    ink = await inkUntil((items) => linesOn(items).includes('1/2 + 1/3 = 5/6'), 'the fraction answer');
    check('the fraction reaches the page as text ink', ink.items.some((item) => item.tool === 'text' && item.text === '1/2 + 1/3 = 5/6'));

    await typeInto('.calc__frac-box', '', 0);
    await runBlock(1);
    const refusal = await blockText(1);
    check('an empty numerator is refused with a sentence, not answered as zero', Boolean(refusal) && refusal !== '0' && !/= 0$/.test(refusal) && refusal.length > 6, refusal);

    // ---- 6. percentages ----------------------------------------------------------------------------------
    await typeInto(`${BLOCK(5)} .calc__number`, '3', 0);
    await typeInto(`${BLOCK(5)} .calc__number`, '4', 1);
    await runBlock(5);
    const percentLine = await blockText(5);
    check('three out of four reads as seventy five per cent', percentLine === '3 / 4 = 75%', percentLine);
    await putBlock(5);
    ink = await inkUntil((items) => linesOn(items).includes('3 / 4 = 75%'), 'the percentage answer');
    check('and the percentage reaches the page', ink.items.some((item) => item.text === '3 / 4 = 75%'));

    // ---- 7. proportions ----------------------------------------------------------------------------------
    await typeInto(`${BLOCK(4)} .calc__slots input`, '2', 0);
    await typeInto(`${BLOCK(4)} .calc__slots input`, '6', 2);
    await typeInto(`${BLOCK(4)} .calc__slots input`, '4', 3);
    await runBlock(4);
    const proportionLine = await blockText(4);
    check('a proportion solves for the letter the child left out', proportionLine === '2/x = 6/4, x = 4/3 (1 1/3)', proportionLine);

    // ---- 8. units ----------------------------------------------------------------------------------------
    await clickWhere('.calc__tab', 'unit');
    await waitFor('document.querySelector(".calc__dims .segmented__item")', { label: 'the unit dimensions' });
    await typeInto('.calc__number', '5');
    await clickAt('.calc__body .calc__result button', 0);
    const unitLine = await sync('document.querySelector(".calc__body .calc__output").textContent.trim()');
    check('five metres are five thousand millimetres on the panel', unitLine === '5 m = 5000 mm', unitLine);
    await clickAt('.calc__body .calc__result button', 1);
    ink = await inkUntil((items) => linesOn(items).includes('5 m = 5000 mm'), 'the unit conversion');
    check('and the conversion reaches the page', ink.items.some((item) => item.text === '5 m = 5000 mm'));

    await clickWhere('.calc__body button', 'swap');
    await clickAt('.calc__body .calc__result button', 0);
    const swapped = await sync('document.querySelector(".calc__body .calc__output").textContent.trim()');
    check('swapping the two units reads the table back the other way', swapped === '5 mm = 0.005 m', swapped);
    const overflowUnits = await horizontalOverflow();
    check('the widest tab in the panel still does not overflow sideways', overflowUnits.wide <= 0, JSON.stringify(overflowUnits));
    await screenshot(path.join(OUT_DIR, 'scientific-01-panel.png'));

    // ---- 9. the ink survives a reload ---------------------------------------------------------------------
    const before = (await readInk()).items;
    const workspaceUrl = await sync('location.href');
    await session.send('Page.navigate', { url: workspaceUrl });
    await waitFor('document.querySelector(\'.pdf__page[data-page="1"] canvas.pdf__canvas\')', { label: 'the page after a reload', timeout: 30000 });
    await sleep(900);
    const after = await readInk();
    check('every written line comes back from storage', JSON.stringify(linesOn(after.items)) === JSON.stringify(linesOn(before)), JSON.stringify({ before: linesOn(before), after: linesOn(after.items) }));
    check('the angle mode comes back too', after.settings.calcAngleMode === 'deg', JSON.stringify(after.settings));
    const reloadedText = await sync('document.querySelectorAll(\'.ink__svg text\').length');
    check('the reloaded page shows its answers again', reloadedText >= 5, JSON.stringify(reloadedText));

    // ---- 10. the export carries real text -------------------------------------------------------------------
    const blobsBefore = await sync('window.__sniff.blobs.length');
    const exportLabel = await clickWhere('.ws__toolbar button', 'export');
    // The button opens a dialog where the format is chosen; the file is written when it is confirmed.
    await waitFor(`document.querySelector('.export-dialog__export')`, { label: 'the export dialog', timeout: 10000 });
    await clickAt('.export-dialog__export');
    await waitFor(`window.__sniff.blobs.length > ${blobsBefore}`, { label: 'the exported file', timeout: 60000, every: 250 });
    const dump = await evaluate('window.__dumpPdf()');
    const bytes = Buffer.from(dump.base64, 'base64');
    fs.writeFileSync(path.join(OUT_DIR, 'test-20p-scientific.pdf'), bytes);
    const exported = await PDFDocument.load(bytes, { updateMetadata: false });
    const content = contentStreams(exported, 0);
    const printed = shownText(content);
    const wanted = ['sin(30) = 0.5', '18*4+7 = 79', '1/2 + 1/3 = 5/6', '3 / 4 = 75%', '5 m = 5000 mm'];
    const missing = wanted.filter((line) => !printed.includes(line));
    check(`every answer is selectable text in the file (${exportLabel})`, missing.length === 0, JSON.stringify({ missing, printed: printed.slice(0, 220) }));
    const sourceContent = contentStreams(await PDFDocument.load(fs.readFileSync(SOURCE_PDF), { updateMetadata: false }), 0);
    check('nothing of the calculation was flattened into a picture', xobjectCount(content) === xobjectCount(sourceContent), JSON.stringify({ exported: xobjectCount(content), source: xobjectCount(sourceContent) }));
    check('no coordinate reaches the file as NaN or Infinity', !/NaN|Infinity/.test(content), content.slice(0, 140));

    // ---- 11. the same panel in Arabic ----------------------------------------------------------------------
    await evaluate(
      `(async () => { const db = await new Promise((resolve) => { const r = indexedDB.open('yas-pdf-studio'); r.onsuccess = () => resolve(r.result); });
        await new Promise((resolve, reject) => { const t = db.transaction('settings', 'readwrite'); t.objectStore('settings').put({ key: 'language', value: 'ar' }); t.oncomplete = resolve; t.onerror = () => reject(t.error); });
        db.close(); return true; })()`
    );
    await session.send('Page.navigate', { url: workspaceUrl });
    await waitFor('document.querySelector(\'.pdf__page[data-page="1"] canvas.pdf__canvas\')', { label: 'the Arabic workspace', timeout: 30000 });
    await sleep(700);
    await pressKey('y', 'KeyY', 89);
    await sleep(350);
    const arabicPanel = await sync(
      `(() => { const calc = document.querySelector('.calc'); if (!calc) return null;
        const keys = [...document.querySelectorAll('.calc__key')].map((b) => b.textContent.trim());
        return { chrome: getComputedStyle(document.documentElement).direction,
                 keypad: getComputedStyle(document.querySelector('.calc__keys')).direction,
                 answer: getComputedStyle(document.querySelector('.calc__answer')).direction,
                 digits: keys.slice(0, 3).join(''),
                 run: (document.querySelector('.calc__row--actions button') || {}).textContent || '',
                 arabic: /[\\u0600-\\u06FF]/.test(document.querySelector('.calc__tabs').textContent) }; })()`
    );
    check('the panel chrome is right to left in Arabic', arabicPanel && arabicPanel.chrome === 'rtl', JSON.stringify(arabicPanel));
    check('but the keypad still runs left to right, as arithmetic does', arabicPanel && arabicPanel.keypad === 'ltr' && arabicPanel.digits === '789', JSON.stringify(arabicPanel));
    check('and an answer reads left to right whatever the interface does', arabicPanel && arabicPanel.answer === 'ltr', JSON.stringify(arabicPanel));
    check(
      'the buttons carry Arabic words, not raw translation keys',
      Boolean(arabicPanel) && arabicPanel.arabic === true && ARABIC_SCRIPT.test(arabicPanel.run) && !TRANSLATION_KEY.test(arabicPanel.run),
      JSON.stringify(arabicPanel)
    );
    const overflowArabic = await horizontalOverflow();
    check('the Arabic panel does not overflow sideways either', overflowArabic.wide <= 0, JSON.stringify(overflowArabic));

    // The line an Arabic panel writes is the same ASCII the exporter puts on the page, because the engine's
    // own output is Latin: an Arabic interface does not make the arithmetic right to left.
    await clickWhere('.calc__tab', 'كسور');
    await typeInto('.calc__frac-box', '3', 0);
    await typeInto('.calc__frac-box', '4', 1);
    await typeInto('.calc__frac-box', '1', 2);
    await typeInto('.calc__frac-box', '4', 3);
    await runBlock(1);
    const arabicFraction = await blockText(1);
    check('the Arabic panel computes and spells the same line', arabicFraction === '3/4 + 1/4 = 1', arabicFraction);
    await putBlock(1);
    await inkUntil((items) => linesOn(items).includes('3/4 + 1/4 = 1'), 'the Arabic answer on the page');
    check('and writes it into the page as ink', (await readInk()).items.some((item) => item.text === '3/4 + 1/4 = 1'));
    await screenshot(path.join(OUT_DIR, 'scientific-02-arabic.png'));

    check('nothing threw in the page while using the panel', session.exceptions.length === 0, JSON.stringify(session.exceptions.slice(0, 3)));
  } catch (error) {
    check('the scientific browser run completed', false, error?.stack || error?.message || String(error));
  } finally {
    finish();
  }
}

main();
