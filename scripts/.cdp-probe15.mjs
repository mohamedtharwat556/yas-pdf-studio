// Scratch probe 15: Phase 03 ink, driven with trusted input in real Chrome over CDP.
// Every rail tool is used the way a reader uses it, then the ink is read back out of IndexedDB,
// re-opened after a reload, and proved on screen with PNG hashes and screenshots.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = Number(process.env.YAS_CDP_PORT || 9361);
const ORIGIN = process.env.YAS_ORIGIN || 'http://localhost:4173';
const VIEW = { width: 1440, height: 1000 };
const OUT = join(process.cwd(), 'scripts', '.verify-out');
const profile = mkdtempSync(join(tmpdir(), 'yaspdf-probe15-'));
mkdirSync(OUT, { recursive: true });
const b64 = (name) => readFileSync(join(process.cwd(), 'test-files', name)).toString('base64');

const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', `--window-size=${VIEW.width},${VIEW.height + 40}`, `${ORIGIN}/open`], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findPageTarget() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const p = l.find((t) => t.type === 'page');
      if (p) return p;
    } catch { /* wait */ }
    await sleep(500);
  }
  throw new Error('no page target');
}

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') events.push(m.params.exceptionDetails?.exception?.description || m.params.text);
  });
  return new Promise((resolve) => ws.addEventListener('open', () => resolve({
    send: (method, params = {}) => new Promise((res, rej) => {
      const mid = (id += 1);
      pending.set(mid, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id: mid, method, params }));
    }),
    events,
  })));
}

const cdp = await connect((await findPageTarget()).webSocketDebuggerUrl);
const send = (m, p = {}) => cdp.send(m, p);
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page eval: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
};
const wait = async (expr, { timeout = 60000, label = 'condition' } = {}) => {
  const t0 = Date.now();
  for (;;) {
    if (await evaluate(`(async () => Boolean(${expr}))()`)) return Date.now() - t0;
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`);
    await sleep(120);
  }
};
const nav = async (url) => {
  await send('Page.navigate', { url });
  await sleep(800);
  await wait('document.readyState === \'complete\'', { label: 'load', timeout: 20000 });
};
const shot = async (name) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  const buf = Buffer.from(data, 'base64');
  writeFileSync(join(OUT, name), buf);
  return createHash('sha1').update(buf).digest('hex').slice(0, 12);
};
const key = async (keyName, code, modifiers = 0) => {
  const vk = keyName.length === 1 ? keyName.toUpperCase().charCodeAt(0) : undefined;
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: keyName, code, windowsVirtualKeyCode: vk, modifiers });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(70);
};
const CTRL = 2, SHIFT = 8;
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...extra });
const click = async (x, y) => {
  await mouse('mousePressed', x, y, { button: 'left', clickCount: 1, buttons: 1 });
  await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1, buttons: 0 });
  await sleep(90);
};
const drag = async (x1, y1, x2, y2, { steps = 12, shift = false, curve = 0 } = {}) => {
  const modifiers = shift ? SHIFT : 0;
  await mouse('mousePressed', x1, y1, { button: 'left', clickCount: 1, buttons: 1, modifiers });
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const x = x1 + (x2 - x1) * t;
    const y = y1 + (y2 - y1) * t + Math.sin(t * Math.PI) * curve;
    await mouse('mouseMoved', x, y, { button: 'left', buttons: 1, modifiers });
  }
  await mouse('mouseReleased', x2, y2, { button: 'left', clickCount: 1, buttons: 0, modifiers });
  await sleep(110);
};

// ---- page-side readers ---------------------------------------------------------------------------
// Ink children are every direct child of the overlay except the selection group, so a count and a tag
// list are enough to compare what is on screen with what was written to the database.
const INK_TAGS = (page) => `(() => {
  const svg = document.querySelector('.pdf__page[data-page="${page}"] svg.ink__svg');
  if (!svg) return null;
  return [...svg.children].filter((n) => !n.classList.contains('ink__selection')).map((n) => n.tagName.toLowerCase());
})()`;
const INK_COUNT = (page) => `(${INK_TAGS(page)} || []).length`;
const tagsOn = (page) => evaluate(INK_TAGS(page));
const countOn = async (page) => (await tagsOn(page))?.length ?? -1;
const pathDs = (page = 1) => evaluate(`[...document.querySelectorAll('.pdf__page[data-page="${page}"] svg.ink__svg > path')].map((p) => p.getAttribute('d'))`);
// A freehand stroke is a curve, so asking SVG for the middle of its own geometry is the only reliable
// way to aim a pointer at it: fractions of the page box land beside the bulge, not on the ink.
const midOfStroke = (page = 1) => evaluate(`(() => {
  const svg = document.querySelector('.pdf__page[data-page="${page}"] svg.ink__svg');
  const path = svg.querySelector(':scope > path');
  if (!path || typeof path.getPointAtLength !== 'function') return null;
  const p = path.getPointAtLength(path.getTotalLength() / 2);
  const r = svg.getBoundingClientRect();
  const vb = svg.viewBox.baseVal;
  return { x: Math.round(r.left + (p.x / vb.width) * r.width), y: Math.round(r.top + (p.y / vb.height) * r.height) };
})()`);

const rectOf = async (selector) => evaluate(`(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height, bottom: r.bottom, right: r.right };
})()`);
const pageRect = (page) => rectOf(`.pdf__page[data-page="${page}"]`);

const inkRows = () => evaluate(`(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('yas-pdf-studio'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const rows = await new Promise((res, rej) => { const q = db.transaction('annotations', 'readonly').objectStore('annotations').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  db.close();
  return rows.map((row) => ({
    page: row.pageNumber,
    keys: Object.keys(row.items[0] || {}),
    items: (row.items || []).map((i) => ({ id: i.id, tool: i.tool, points: (i.points || []).length, text: i.text === undefined ? null : i.text, color: i.color, width: i.width, opacity: i.opacity, x: i.x, y: i.y, fontSize: i.fontSize })),
  }));
})()`);

// ---- rail -----------------------------------------------------------------------------------------
const pressTool = async (index) => {
  await evaluate(`document.querySelectorAll('.ws__rail-group')[0].children[${index}].click()`);
  await sleep(80);
};
const pressHistory = async (index) => {
  await evaluate(`document.querySelectorAll('.ws__rail-group--history .ws__rail-btn')[${index}].click()`);
  await sleep(110);
};
const pressedToolIndex = () => evaluate(`[...document.querySelectorAll('.ws__rail-group')[0].children].findIndex((b) => b.getAttribute('aria-pressed') === 'true')`);
const fitToPage = async () => {
  await evaluate(`document.querySelectorAll('.pdf__zoom button')[3].click()`);
  await sleep(450);
};
const zoomStep = async () => {
  await evaluate(`document.querySelectorAll('.pdf__zoom button')[1].click()`);
  await sleep(450);
};

const report = { origin: ORIGIN, view: VIEW, steps: [], notes: {} };
const record = (name, ok, detail = null) => {
  report.steps.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${JSON.stringify(detail)}` : ''}`);
};
const expect = (name, condition, detail) => record(name, Boolean(condition), detail);

let page1 = null;
// Every gesture is placed as a fraction of the page's own box, so the probe survives a different
// sidebar width, a different test page aspect, or a zoom change.
const point = (fx, fy) => ({ x: Math.round(page1.x + page1.width * fx), y: Math.round(page1.y + page1.height * fy) });

async function anchorPage1() {
  await evaluate(`(() => { const el = document.querySelector('.pdf__scroll'); el.scrollTop = 0; return true; })()`);
  await sleep(300);
  page1 = await pageRect(1);
  return page1;
}

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { ...VIEW, deviceScaleFactor: 1, mobile: false });
  await nav(`${ORIGIN}/open`);
  await evaluate('(async () => { const rs = await navigator.serviceWorker?.getRegistrations() || []; await Promise.all(rs.map((r) => r.unregister())); return true; })()');

  // ---- import a 20-page document and land in the workspace -------------------------------
  await nav(`${ORIGIN}/open`);
  await evaluate(`(async () => {
    const input = document.querySelector('#pdf-file-input');
    const bytes = Uint8Array.from(atob(${JSON.stringify(b64('test-20p.pdf'))}), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'ink-worksheet.pdf', { type: 'application/pdf' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await wait('document.querySelector(\'.screen__actions button\')', { label: 'import panel', timeout: 30000 });
  await evaluate('document.querySelector(\'.screen__actions button\').click()');
  await wait('document.querySelectorAll(\'.pdf__page--done\').length > 0', { label: 'first paint', timeout: 40000 });
  const docId = await evaluate('location.pathname.split(\'/\').filter(Boolean).pop()');
  report.notes.docId = docId;
  await fitToPage();
  await anchorPage1();
  report.notes.page1 = page1;
  report.notes.fullyVisible = page1 && page1.y >= 0 && page1.bottom <= VIEW.height;

  // ---- the rail is real now --------------------------------------------------------------
  const rail = await evaluate(`(() => {
    const tools = [...document.querySelectorAll('.ws__rail-group')[0].children];
    const history = [...document.querySelectorAll('.ws__rail-group--history .ws__rail-btn')];
    return { tools: tools.length, toolsDisabled: tools.filter((b) => b.disabled).length, historyDisabled: history.filter((b) => b.disabled).length, swatches: document.querySelectorAll('.ws__swatch').length, widths: document.querySelectorAll('.ws__width').length, groups: document.querySelectorAll('.ws__rail-group').length };
  })()`);
  expect('all nine drawing tools are enabled', rail.tools === 9 && rail.toolsDisabled === 0, rail);
  expect('undo and redo start disabled on a fresh session', rail.historyDisabled === 2, rail);
  expect('palette offers six colours and four thicknesses', rail.swatches === 6 && rail.widths === 4, rail);
  await pressTool(1);
  expect('picking the pen presses exactly one rail button', (await evaluate('document.querySelectorAll(\'.ws__rail-btn[aria-pressed="true"]\').length')) === 1 && (await pressedToolIndex()) === 1);

  // ---- pen ------------------------------------------------------------------------------
  const beforePen = await shot('ink-00-before.png');
  await pressTool(1);
  const a = point(0.12, 0.1), b = point(0.62, 0.2);
  await drag(a.x, a.y, b.x, b.y, { steps: 30, curve: 45 });
  await sleep(700);
  const penState = await evaluate(`(() => {
    const svg = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg');
    const path = svg.querySelector('path');
    const d = path ? path.getAttribute('d') : null;
    return { items: (${INK_TAGS(1)} || []).length, d, q: d ? (d.match(/Q/g) || []).length : 0, stroke: path?.getAttribute('stroke'), width: path?.getAttribute('stroke-width') };
  })()`);
  expect('the pen leaves one smoothed stroke', penState.items === 1 && penState.q > 3, penState);
  const afterPen = await shot('ink-01-pen.png');
  expect('the painted page changed on screen', beforePen !== afterPen, { beforePen, afterPen });
  let rows = await inkRows();
  expect('the stroke is written to IndexedDB', rows.length === 1 && rows[0].page === 1 && rows[0].items.length === 1 && rows[0].items[0].tool === 'pen', rows[0]);
  expect('stored items carry no internal marker', rows.length === 1 && !rows[0].keys.includes('__normalised'), rows[0]?.keys);

  // ---- highlighter ----------------------------------------------------------------------
  await pressTool(2);
  const h1 = point(0.12, 0.3), h2 = point(0.66, 0.33);
  await drag(h1.x, h1.y, h2.x, h2.y, { steps: 16 });
  const hi = await evaluate(`(() => {
    const svg = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg');
    const paths = [...svg.querySelectorAll(':scope > path')];
    const last = paths[paths.length - 1];
    return { items: (${INK_TAGS(1)} || []).length, opacity: last?.getAttribute('stroke-opacity'), blend: last?.style?.mixBlendMode, cap: last?.getAttribute('stroke-linecap'), width: last?.getAttribute('stroke-width') };
  })()`);
  expect('the highlighter paints a translucent multiply band', hi.items === 2 && hi.opacity === '0.4' && hi.blend === 'multiply' && hi.cap === 'butt', hi);

  // ---- line, rectangle, ellipse, arrow ---------------------------------------------------
  await pressTool(3);
  const l1 = point(0.72, 0.06), l2 = point(0.94, 0.16);
  await drag(l1.x, l1.y, l2.x, l2.y, { steps: 8 });
  const lineState = await evaluate(`(() => {
    const svg = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg');
    const last = [...svg.querySelectorAll(':scope > path')].pop();
    const d = last.getAttribute('d');
    return { items: (${INK_TAGS(1)} || []).length, d, straight: /^M [-\\d.]+ [-\\d.]+ L [-\\d.]+ [-\\d.]+$/.test(d), q: (d.match(/Q/g) || []).length };
  })()`);
  expect('the line tool makes a two-point straight path', lineState.items === 3 && lineState.straight && lineState.q === 0, lineState);

  await pressTool(4);
  const r1 = point(0.08, 0.44), r2 = point(0.34, 0.58);
  await drag(r1.x, r1.y, r2.x, r2.y, { steps: 10 });
  const rectShape = await evaluate(`(() => {
    const svg = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg');
    const rect = [...svg.querySelectorAll(':scope > rect')].pop();
    return { items: (${INK_TAGS(1)} || []).length, x: rect?.getAttribute('x'), y: rect?.getAttribute('y'), w: rect?.getAttribute('width'), h: rect?.getAttribute('height'), fill: rect?.getAttribute('fill') };
  })()`);
  expect('the rectangle drags out an open box', rectShape.items === 4 && Number(rectShape.w) > 0 && Number(rectShape.h) > 0 && rectShape.fill === 'none', rectShape);

  await drag(r1.x, r1.y, point(0.36, 0.62).x, point(0.36, 0.62).y, { steps: 8, shift: true });
  const square = await evaluate(`(() => {
    const rects = [...document.querySelectorAll('.pdf__page[data-page="1"] svg.ink__svg > rect')];
    const last = rects[rects.length - 1];
    return { count: rects.length, w: Number(last.getAttribute('width')), h: Number(last.getAttribute('height')) };
  })()`);
  expect('shift squares the rectangle', Math.abs(square.w - square.h) < 1.5 && square.count === 2, square);

  await pressTool(5);
  const e1 = point(0.58, 0.42), e2 = point(0.86, 0.56);
  await drag(e1.x, e1.y, e2.x, e2.y, { steps: 8 });
  await pressTool(6);
  const g1 = point(0.14, 0.68), g2 = point(0.44, 0.72);
  await drag(g1.x, g1.y, g2.x, g2.y, { steps: 6 });
  const shapes = await evaluate(`(() => {
    const svg = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg');
    const arrow = [...svg.querySelectorAll(':scope > g')].filter((n) => !n.classList.contains('ink__selection'))[0];
    return { items: (${INK_TAGS(1)} || []).length, ellipses: svg.querySelectorAll(':scope > ellipse').length, arrowGroups: arrow ? 1 : 0, arrowPaths: arrow ? arrow.querySelectorAll('path').length : 0 };
  })()`);
  expect('ellipse and arrow both commit', shapes.items === 7 && shapes.ellipses === 1 && shapes.arrowGroups === 1 && shapes.arrowPaths === 2, shapes);
  await shot('ink-02-shapes.png');

  // ---- text ------------------------------------------------------------------------------
  await pressTool(7);
  const t1 = point(0.6, 0.74);
  await click(t1.x, t1.y);
  await sleep(150);
  expect('the text tool opens an editor on the page', await evaluate('Boolean(document.querySelector(\'.pdf__page[data-page="1"] textarea.ink__editor\'))'));
  await evaluate('(() => { document.querySelector(\'.pdf__page[data-page="1"] textarea.ink__editor\').focus(); return true; })()');
  await send('Input.insertText', { text: 'لاحظ القلم هنا\nسطر ثانٍ' });
  await sleep(100);
  await key('Escape', 'Escape');
  await sleep(150);
  const afterEscape = await evaluate('({ editor: Boolean(document.querySelector(\'.pdf__page[data-page="1"] textarea\')), tags: (' + INK_TAGS(1) + ' || []) })');
  expect('escape cancels a note without saving it', !afterEscape.editor && afterEscape.tags.filter((t) => t === 'text').length === 0, afterEscape);
  await click(t1.x, t1.y);
  await evaluate('(() => { document.querySelector(\'.pdf__page[data-page="1"] textarea.ink__editor\').focus(); return true; })()');
  await send('Input.insertText', { text: 'لاحظ القلم هنا' });
  await sleep(100);
  await evaluate('document.querySelector(\'.pdf__page[data-page="1"] textarea.ink__editor\').blur()');
  await sleep(700);
  const textState = await evaluate(`(() => {
    const svg = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg');
    const text = svg.querySelector(':scope > text');
    return { items: (${INK_TAGS(1)} || []).length, spans: text ? text.querySelectorAll('tspan').length : 0, fill: text?.getAttribute('fill'), lines: text ? [...text.querySelectorAll('tspan')].map((s) => s.textContent) : [], dir: text?.parentElement?.getAttribute('dir') ?? null };
  })()`);
  expect('the Arabic note is painted as ink', textState.items === 8 && textState.lines[0] === 'لاحظ القلم هنا' && textState.spans === 1, textState);

  // ---- select: handle, move, resize -------------------------------------------------------
  await pressTool(0);
  const mid = await midOfStroke(1);
  await click(mid.x, mid.y);
  const sel = await evaluate(`(() => {
    const g = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg g.ink__selection');
    return { box: Boolean(g?.querySelector('.ink__box')), handles: g ? g.querySelectorAll('.ink__handle').length : 0, chip: Boolean(document.querySelector('.pdf__page[data-page="1"] .ink__delete')), action: getComputedStyle(document.querySelector('.pdf__page[data-page="1"] .ink__layer')).touchAction };
  })()`);
  expect('tapping ink selects it with four handles and a delete chip', sel.box && sel.handles === 4 && sel.chip, sel);
  expect('a live selection stops the page from scrolling under a finger', sel.action === 'none', sel);
  await shot('ink-03-selected.png');

  const firstPoint = () => evaluate(`(() => {
    const path = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg > path');
    return path.getAttribute('d').split(/[^-\\d.]+/).filter((s) => s !== '' && s !== '-').slice(0, 2).map(Number);
  })()`);
  const geomBefore = await firstPoint();
  await drag(mid.x, mid.y, mid.x, mid.y + 70, { steps: 14 });
  const geomAfter = await firstPoint();
  expect('dragging the selection moves the stroke', geomAfter[1] > geomBefore[1] + 25 && Math.abs(geomAfter[0] - geomBefore[0]) < 0.01, { geomBefore, geomAfter });
  expect('a move leaves the item count alone', (await countOn(1)) === 8, { count: await countOn(1) });

  const handle = await evaluate(`(() => {
    const h = [...document.querySelectorAll('.pdf__page[data-page="1"] .ink__handle')].pop();
    const r = h.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  const sizeBefore = await evaluate('(() => { const b = document.querySelector(\'.pdf__page[data-page="1"] .ink__box\').getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; })()');
  await drag(handle.x, handle.y, handle.x + 110, handle.y + 55, { steps: 12 });
  const sizeAfter = await evaluate('(() => { const b = document.querySelector(\'.pdf__page[data-page="1"] .ink__box\').getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; })()');
  expect('a corner handle resizes the stroke', sizeAfter.w > sizeBefore.w + 40 && sizeAfter.h > sizeBefore.h + 15, { sizeBefore, sizeAfter });
  await shot('ink-04-resized.png');

  // ---- undo / redo ------------------------------------------------------------------------
  const undoable = await evaluate('[...document.querySelectorAll(\'.ws__rail-group--history .ws__rail-btn\')].map((b) => b.disabled)');
  expect('undo becomes available after editing', undoable[0] === false, { undoable });
  const historyProbe = [];
  for (let i = 0; i < 20; i += 1) {
    historyProbe.push(await countOn(1));
    await pressHistory(0);
  }
  report.notes.historyProbe = historyProbe;
  expect('undo walks the whole session back to an empty page', historyProbe[historyProbe.length - 1] === 0, historyProbe.slice(-6));
  expect('undo is monotonic: one step per gesture, never two', historyProbe.every((n, i) => i === 0 || n <= historyProbe[i - 1]), historyProbe);
  await pressHistory(1);
  expect('redo puts one step back', (await countOn(1)) === 1, { count: await countOn(1) });

  // ---- keyboard chords ---------------------------------------------------------------------
  await key('z', 'KeyZ', CTRL);
  expect('Ctrl+Z undoes from the keyboard', (await countOn(1)) === 0, { count: await countOn(1) });
  await key('z', 'KeyZ', CTRL | SHIFT);
  expect('Ctrl+Shift+Z redoes from the keyboard', (await countOn(1)) === 1);
  await key('z', 'KeyZ', CTRL);
  await key('b', 'KeyB');
  expect('the b key picks the pen', (await pressedToolIndex()) === 1, { pressed: await pressedToolIndex() });
  const ka = point(0.14, 0.1), kb = point(0.6, 0.14);
  await drag(ka.x, ka.y, kb.x, kb.y, { steps: 10 });
  expect('a keyboard-picked pen still paints', (await countOn(1)) === 1, { count: await countOn(1) });
  await key('v', 'KeyV');
  const kMid = await midOfStroke(1);
  await click(kMid.x, kMid.y);
  await key('Delete', 'Delete');
  await sleep(150);
  expect('Delete removes the selected item', (await countOn(1)) === 0, { count: await countOn(1) });

  // ---- eraser, one undo step for a whole drag ---------------------------------------------
  await pressTool(1);
  const ea = point(0.12, 0.26), eb = point(0.62, 0.3);
  await drag(ea.x, ea.y, eb.x, eb.y, { steps: 12 });
  await pressTool(1);
  const na = point(0.12, 0.78), nb = point(0.62, 0.84);
  await drag(na.x, na.y, nb.x, nb.y, { steps: 12 });
  const dsBefore = await pathDs(1);
  await pressTool(8);
  await drag(ea.x, ea.y - 8, eb.x + 10, eb.y + 8, { steps: 26 });
  await sleep(250);
  const dsAfter = await pathDs(1);
  const erased = await evaluate(`({ items: (${INK_TAGS(1)} || []).length, warn: Boolean(document.querySelector('.notice--warn')) })`);
  expect('the eraser removes what the finger passes over', dsAfter.length === 1 && dsBefore.length === 2 && dsAfter[0] === dsBefore[1], { before: dsBefore.length, after: dsAfter.length, items: erased.items });
  expect('the stroke the finger never touched is untouched', dsAfter[0] === dsBefore[1], { wanted: dsBefore[1], got: dsAfter[0] });
  await key('z', 'KeyZ', CTRL);
  const dsRestored = await pathDs(1);
  expect('one Ctrl+Z brings a whole erase drag back', dsRestored.length === dsBefore.length && dsRestored[0] === dsBefore[0], { restored: dsRestored.length, wanted: dsBefore.length });

  // ---- ink lives on its own page ------------------------------------------------------------
  await pressTool(1);
  await drag(point(0.15, 0.46).x, point(0.15, 0.46).y, point(0.55, 0.5).x, point(0.55, 0.5).y, { steps: 12 });
  await sleep(600);
  const onepage1 = await countOn(1);
  await evaluate('(() => { const el = document.querySelector(\'.pdf__page[data-page="2"]\'); if (el) el.scrollIntoView({ block: \'center\' }); return true; })()');
  await sleep(600);
  let page2 = await pageRect(2);
  if (!page2) {
    await evaluate('(() => { const el = document.querySelector(\'.pdf__scroll\'); el.scrollTop += 700; return true; })()');
    await sleep(600);
    page2 = await pageRect(2);
  }
  report.notes.page2 = page2;
  if (page2) {
    await drag(Math.round(page2.x + page2.width * 0.2), Math.round(page2.y + page2.height * 0.2), Math.round(page2.x + page2.width * 0.7), Math.round(page2.y + page2.height * 0.3), { steps: 14 });
  }
  await sleep(800);
  rows = await inkRows();
  expect('each page keeps its own ink row', Boolean(page2) && rows.length === 2 && rows.some((r) => r.page === 2 && r.items.length === 1) && rows.some((r) => r.page === 1 && r.items.length === onepage1), rows.map((r) => ({ page: r.page, n: r.items.length })));

  // ---- persistence across a reload --------------------------------------------------------
  await anchorPage1();
  const beforeReload = await tagsOn(1);
  // The rail's colour and thickness are one settings row of their own, so they have to walk back in with
  // the page ink rather than leaving the teacher to pick green again every lesson.
  await evaluate('(() => { document.querySelectorAll(\'.ws__swatch\')[3].click(); document.querySelectorAll(\'.ws__width\')[3].click(); return true; })()');
  await sleep(400);
  await nav(`${ORIGIN}/workspace/${docId}`);
  await wait('document.querySelectorAll(\'.pdf__page--done\').length > 0', { label: 'reopen paint', timeout: 40000 });
  await sleep(1200);
  const afterReload = await evaluate(`(() => {
    const svg = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg');
    return { tags: (${INK_TAGS(1)} || []), geometry: svg?.querySelector('path')?.getAttribute('d') || null };
  })()`);
  expect('ink survives a full reload of the document', JSON.stringify(beforeReload) === JSON.stringify(afterReload.tags), { beforeReload, after: afterReload.tags });
  report.notes.reloadedGeometry = afterReload.geometry;
  const styleAfterReload = await evaluate('(() => { const c = document.querySelector(\'.ws__swatch[aria-pressed="true"]\'); const w = document.querySelector(\'.ws__width[aria-pressed="true"]\'); return { color: c ? c.title : null, width: w ? w.title : null }; })()');
  expect('the chosen colour and thickness come back after a reload', styleAfterReload.color === '#43a047' && /12$/.test(styleAfterReload.width || ''), styleAfterReload);
  await shot('ink-05-after-reload.png');

  // ---- ink follows the zoom, not the pixels --------------------------------------------------
  await fitToPage();
  const zoomProbe = await evaluate(`(() => {
    const svg = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg');
    const box = svg.getBoundingClientRect();
    return { viewBox: svg.getAttribute('viewBox'), d: svg.querySelector('path')?.getAttribute('d'), screen: { w: Math.round(box.width), h: Math.round(box.height) } };
  })()`);
  await zoomStep();
  const zoomProbe2 = await evaluate(`(() => {
    const svg = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg');
    const box = svg.getBoundingClientRect();
    return { viewBox: svg.getAttribute('viewBox'), d: svg.querySelector('path')?.getAttribute('d'), screen: { w: Math.round(box.width), h: Math.round(box.height) } };
  })()`);
  expect('zoom keeps the ink geometry and grows the box', zoomProbe.d === zoomProbe2.d && zoomProbe.viewBox === zoomProbe2.viewBox && zoomProbe2.screen.w > zoomProbe.screen.w, { before: zoomProbe.screen, after: zoomProbe2.screen });
  await shot('ink-06-zoomed.png');

  // ---- a stroke painted while the reader scrolls is not lost ----------------------------------
  await pressTool(1);
  await evaluate('(() => { const el = document.querySelector(\'.pdf__page[data-page="3"]\'); if (el) el.scrollIntoView({ block: \'center\' }); return true; })()');
  await sleep(700);
  let page3 = await pageRect(3);
  if (!page3) {
    await evaluate('(() => { const el = document.querySelector(\'.pdf__scroll\'); el.scrollTop += 700; return true; })()');
    await sleep(700);
    page3 = await pageRect(3);
  }
  if (page3) {
    await drag(Math.round(page3.x + page3.width * 0.15), Math.round(page3.y + page3.height * 0.15), Math.round(page3.x + page3.width * 0.7), Math.round(page3.y + page3.height * 0.25), { steps: 18, curve: 25 });
  }
  await sleep(800);
  const third = await inkRows();
  expect('drawing on a page reached by scrolling is stored', third.some((r) => r.page === 3), third.map((r) => ({ page: r.page, n: r.items.length })));

  // ---- touch gestures --------------------------------------------------------------------------
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(800);
  // The zoom checks left the sheet at a manual zoom, which a phone cannot show sideways, so fit it the
  // way a reader would before aiming a finger at the page.
  await fitToPage();
  await sleep(600);
  // On a phone the rail is a capped band that scrolls on its own (workspace.css, max-width 620px), so the
  // question is not whether eleven controls fit at once — they cannot — but whether every one of them can
  // be brought fully into view by scrolling. Counting buttons left below the fold measured the band's cap
  // rather than a defect and failed on a layout that behaves exactly as its own stylesheet describes.
  const mobileRail = await evaluate('(() => { const el = document.querySelector(\'.ws__sidebar\'); const sheet = document.querySelector(\'.pdf__scroll\').getBoundingClientRect(); const buttons = [...document.querySelectorAll(\'.ws__rail-btn\')]; const unreachable = buttons.filter((b) => { const band = el.getBoundingClientRect(); const start = el.scrollTop + (b.getBoundingClientRect().top - band.top); el.scrollTop = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, start - (el.clientHeight - b.offsetHeight) / 2)); const box = el.getBoundingClientRect(); const r = b.getBoundingClientRect(); return !(r.top >= box.top - 1 && r.bottom <= box.bottom + 1); }).length; el.scrollTop = 0; return { railScroll: el.scrollWidth - el.clientWidth, docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, buttons: document.querySelectorAll(\'.ws__rail-btn:not(:disabled)\').length, swatches: document.querySelectorAll(\'.ws__swatch:not(:disabled)\').length, unreachable, sheetHeight: Math.round(sheet.height) }; })()');
  expect('the touch rail keeps every tool reachable without sideways overflow', mobileRail.buttons >= 9 && mobileRail.docOverflow <= 0 && mobileRail.unreachable === 0, mobileRail);
  expect('the phone still leaves a drawable sheet under the tool bands', mobileRail.sheetHeight >= 200, mobileRail);
  await shot('ink-07-mobile-rail.png');
  // A phone shows one page and the viewer keeps the reader's place, so the finger has to aim at the
  // page that is actually on screen rather than at page 1 wherever it happens to sit in the document.
  // The aim is the overlap of the page with the sheet's own window, because on a small screen the tool
  // bars cover the top of the viewport and a point there would land on a button, never on the ink.
  const visible = await evaluate(`(() => {
    const sheet = document.querySelector('.pdf__scroll').getBoundingClientRect();
    const cands = [...document.querySelectorAll('.pdf__page')].map((el) => {
      const svg = el.querySelector('svg.ink__svg');
      if (!svg) return null;
      const r = svg.getBoundingClientRect();
      const top = Math.max(r.top, sheet.top);
      const bottom = Math.min(r.bottom, sheet.bottom);
      const left = Math.max(r.left, sheet.left);
      const right = Math.min(r.right, sheet.right);
      const visibleHeight = Math.max(0, bottom - top);
      const target = { x: Math.round((Math.max(left, sheet.left) + Math.min(right, sheet.right)) / 2), y: Math.round((top + bottom) / 2) };
      return { page: Number(el.dataset.page), done: el.className.includes('done'), x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), visible: Math.round(visibleHeight), target };
    }).filter((c) => c && c.visible > 120);
    cands.sort((a, b) => b.visible - a.visible);
    return cands[0] || null;
  })()`);
  report.notes.visibleAtPhoneSize = visible;
  report.notes.sheetAtPhoneSize = await evaluate('(() => { const r = document.querySelector(\'.pdf__scroll\').getBoundingClientRect(); return { t: Math.round(r.top), h: Math.round(r.height), w: Math.round(r.width) }; })()');
  await pressTool(1);
  await sleep(200);
  const touchPage = visible?.page ?? 1;
  const touchBefore = await countOn(touchPage);
  const touchLog = await evaluate(`(() => {
    window.__tl = [];
    const note = (e) => window.__tl.push(e.type + ':' + (e.pointerType || 'touch'));
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      window.addEventListener(type, note, { capture: true, passive: true });
    }
    const aim = ${JSON.stringify(visible?.target ?? null)};
    if (!aim) return null;
    const hit = document.elementFromPoint(aim.x, aim.y);
    return { x: aim.x, y: aim.y, inView: true, hit: (hit && (hit.className.baseVal ?? hit.className)) || hit?.tagName || null };
  })()`);
  const touchPath = async (x1, y1, x2, y2) => {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1, id: 1 }] });
    for (let i = 1; i <= 12; i += 1) {
      await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + ((x2 - x1) * i) / 12, y: y1 + ((y2 - y1) * i) / 12, id: 1 }] });
    }
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: x2, y: y2, id: 1 }] });
  };
  if (visible && touchLog?.inView) {
    await touchPath(touchLog.x - 55, touchLog.y, touchLog.x + 55, touchLog.y + 24);
  }
  await sleep(700);
  const touchResult = await evaluate(`(() => {
    const svg = document.querySelector('.pdf__page[data-page="${touchPage}"] svg.ink__svg');
    return { items: svg ? ([...svg.children].filter((n) => !n.classList.contains('ink__selection')).length) : -1, action: getComputedStyle(document.querySelector('.pdf__page[data-page="${touchPage}"] .ink__layer')).touchAction, scroll: Math.round(document.querySelector('.pdf__scroll').scrollTop), seen: window.__tl.slice(0, 7), count: window.__tl.length };
  })()`);
  expect('a finger stroke draws ink instead of scrolling the page', Boolean(visible) && Boolean(touchLog?.inView) && touchResult.items === touchBefore + 1 && touchResult.action === 'none', { page: touchPage, before: touchBefore, hit: touchLog?.hit, at: [touchLog?.x, touchLog?.y], ...touchResult });
  await shot('ink-08-finger-stroke.png');
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await send('Emulation.setDeviceMetricsOverride', { ...VIEW, deviceScaleFactor: 1, mobile: false });
  await sleep(400);

  // ---- Arabic interface (RTL) ----------------------------------------------------------------------
  await evaluate(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('yas-pdf-studio'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res, rej) => { const q = db.transaction('settings', 'readwrite').objectStore('settings').put({ key: 'language', value: 'ar' }); q.onsuccess = res; q.onerror = () => rej(q.error); });
    db.close();
    return true;
  })()`);
  await nav(`${ORIGIN}/workspace/${docId}`);
  await wait('document.querySelectorAll(\'.pdf__page--done\').length > 0', { label: 'arabic reload', timeout: 40000 });
  await sleep(1200);
  await fitToPage();
  await anchorPage1();
  const rtl = await evaluate(`(() => {
    const el = document.querySelector('.pdf__page[data-page="1"]');
    const svg = el.querySelector('svg.ink__svg');
    const page = el.getBoundingClientRect();
    const rail = document.querySelector('.ws__sidebar')?.getBoundingClientRect();
    const first = svg.querySelector('path')?.getBoundingClientRect();
    return { dir: document.documentElement.dir, lang: document.documentElement.lang, items: (${INK_TAGS(1)} || []).length, inside: Boolean(first && first.left >= page.left - 2 && first.right <= page.right + 2 && first.top >= page.top - 2 && first.bottom <= page.bottom + 2), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, railLeft: rail ? Math.round(rail.left) : -1, pageLeft: Math.round(page.left) };
  })()`);
  expect('Arabic interface keeps the ink in the page box with no overflow', rtl.dir === 'rtl' && rtl.items >= 1 && rtl.inside && rtl.overflow <= 0, rtl);
  expect('the rail flips to the right edge in RTL', rtl.railLeft > rtl.pageLeft, { railLeft: rtl.railLeft, pageLeft: rtl.pageLeft });
  await shot('ink-09-arabic.png');

  // ---- offline --------------------------------------------------------------------------------------
  await send('Network.enable');
  await anchorPage1();
  await pressTool(1);
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const beforeOffline = await countOn(1);
  const o1 = point(0.15, 0.9), o2 = point(0.65, 0.93);
  await drag(o1.x, o1.y, o2.x, o2.y, { steps: 14 });
  await sleep(900);
  const afterOffline = await evaluate(`(() => {
    const svg = document.querySelector('.pdf__page[data-page="1"] svg.ink__svg');
    return { items: (${INK_TAGS(1)} || []).length, failure: Boolean(document.querySelector('.notice--warn')) };
  })()`);
  const offlineRows = await inkRows();
  expect('ink keeps painting with the network off', afterOffline.items === beforeOffline + 1 && !afterOffline.failure, { beforeOffline, ...afterOffline });
  expect('ink written offline reaches IndexedDB', offlineRows.reduce((n, r) => n + r.items.length, 0) >= afterOffline.items, offlineRows.map((r) => ({ page: r.page, n: r.items.length })));
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await shot('ink-10-offline.png');

  // ---- a refused write keeps the ink and says so ------------------------------------------------
  await anchorPage1();
  await pressTool(1);
  // Only annotation rows are refused, so what is being tested is the app's answer to losing a page of
  // ink rather than the database itself; everything else still writes normally.
  await evaluate(`(() => {
    const put = IDBObjectStore.prototype.put;
    window.__restorePut = () => { IDBObjectStore.prototype.put = put; };
    IDBObjectStore.prototype.put = function (value, key) {
      if (value && value.documentId && Number.isFinite(value.pageNumber) && Array.isArray(value.items)) {
        throw new DOMException('simulated storage failure', 'UnknownError');
      }
      return put.call(this, value, key);
    };
    return true;
  })()`);
  const beforeFailure = await countOn(1);
  const w1 = point(0.1, 0.5), w2 = point(0.6, 0.56);
  await drag(w1.x, w1.y, w2.x, w2.y, { steps: 12 });
  await sleep(1400);
  const refused = await evaluate(`(() => {
    const notice = document.querySelector('.notice--warn');
    return { items: (${INK_TAGS(1)} || []).length, notice: Boolean(notice), text: notice ? notice.textContent.replace(/\\s+/g, ' ').trim() : null, retry: notice ? Boolean(notice.querySelector('button')) : false };
  })()`);
  expect('a refused write keeps the stroke on the page', refused.items === beforeFailure + 1, { beforeFailure, ...refused });
  expect('a refused write says so with a working retry', refused.notice && refused.retry, refused);
  await shot('ink-11-storage-failure.png');
  await evaluate('(() => { window.__restorePut(); document.querySelector(\'.notice--warn button\').click(); return true; })()');
  await sleep(1400);
  const recovered = await evaluate('(() => ({ notice: Boolean(document.querySelector(\'.notice--warn\')) }))()');
  const failureRows = await inkRows();
  expect('retrying a refused write stores the ink and clears the notice', !recovered.notice && failureRows.reduce((n, r) => n + r.items.length, 0) >= refused.items, { ...recovered, stored: failureRows.reduce((n, r) => n + r.items.length, 0), onScreen: refused.items });

  // ---- a long stroke stays smooth ---------------------------------------------------------------------
  await nav(`${ORIGIN}/workspace/${docId}`);
  await wait('document.querySelectorAll(\'.pdf__page--done\').length > 0', { label: 'reload for the sweep', timeout: 40000 });
  await sleep(1000);
  await fitToPage();
  await anchorPage1();
  await pressTool(1);
  await evaluate(`(() => {
    window.__frames = 0;
    let stop = false;
    const tick = () => { window.__frames += 1; if (!stop) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    window.__stopFrames = () => { stop = true; };
    return true;
  })()`);
  const s1 = point(0.06, 0.62), s2 = point(0.94, 0.68);
  await drag(s1.x, s1.y, s2.x, s2.y, { steps: 120, curve: 55 });
  const sweepResult = await evaluate('(() => { window.__stopFrames(); const svg = document.querySelector(\'.pdf__page[data-page="1"] svg.ink__svg\'); const last = [...svg.querySelectorAll(\':scope > path\')].pop(); return { frames: window.__frames, stored: ((last.getAttribute(\'d\').match(/Q/g) || []).length) + 2 }; })()');
  report.notes.sweep = sweepResult;
  expect('a 120-sample sweep keeps the shape but stores a fraction of the samples', sweepResult.frames > 30 && sweepResult.stored >= 5 && sweepResult.stored < 60, sweepResult);

  report.uncaught = cdp.events.length;
  report.uncaughtSamples = cdp.events.slice(0, 4);
  expect('no uncaught exceptions during the ink session', cdp.events.length === 0, cdp.events.slice(0, 3));
} catch (error) {
  report.fatal = error.message;
  report.fatalStack = error.stack;
  console.log('FATAL', error.message);
  console.log(error.stack);
}

const failed = report.steps.filter((s) => !s.ok);
writeFileSync(join(OUT, 'probe15-ink.json'), JSON.stringify(report, null, 1));
console.log(`\n${report.steps.length - failed.length}/${report.steps.length} ink checks passed`);
if (report.uncaught) console.log('uncaught exceptions:', report.uncaught, report.uncaughtSamples);
chrome.kill();
process.exitCode = failed.length || report.fatal ? 1 : 0;
