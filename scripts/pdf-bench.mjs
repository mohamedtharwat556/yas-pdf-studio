#!/usr/bin/env node
// Engine-level benchmark over the test corpus (npm run bench:pdf).
// Node has no canvas, so "render" is measured as page.getOperatorList() — the decode + parse work
// PDF.js does before rasterising. Browser paint times are recorded separately in the report.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLayout } from '../src/engines/pdf/pdfNavigation.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = path.resolve(here, '../test-files');

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

const FILES = [
  'test-20p.pdf',
  'test-100p.pdf',
  'test-500p.pdf',
  'test-1000p.pdf',
  'test-mixed.pdf',
  'test-scanned.pdf',
  'test-encrypted.pdf',
  'test-corrupt.pdf',
  'test-garbage.pdf',
  'test-not-pdf.pdf',
];

const ROUND = (value) => Math.round(value * 100) / 100;
const now = () => Number(process.hrtime.bigint() / 1000n) / 1000;

// fs buffers are pooled, so their views share a big ArrayBuffer with a non-zero byteOffset and
// PDF.js's transferable hand-off throws DataCloneError. A standalone copy keeps the worker happy.
async function readBytes(file) {
  const raw = await fs.readFile(path.join(corpus, file));
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  return copy;
}

function memory() {
  const { heapUsed, rss } = process.memoryUsage();
  return { heapMb: ROUND(heapUsed / 1048576), rssMb: ROUND(rss / 1048576) };
}

async function openDocument(data, password = null) {
  const started = now();
  const task = pdfjs.getDocument({
    data,
    password: password || undefined,
    isEvalSupported: false,
    useSystemFonts: false,
    disableAutoFetch: true,
    rangeChunkSize: 128 * 1024,
    verbosity: 0,
  });
  const doc = await task.promise;
  return { doc, task, openMs: ROUND(now() - started) };
}

// Mirrors readPageMetrics(): one page at a time, proxy released, chunked yields.
async function measureGeometry(doc, { yieldEvery = 6 } = {}) {
  const started = now();
  const metrics = new Array(doc.numPages);
  let sinceYield = 0;
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    let page = null;
    try {
      page = await doc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      metrics[pageNumber - 1] = { width: ROUND(viewport.width), height: ROUND(viewport.height), rotation: ((page.rotate % 360) + 360) % 360 };
    } finally {
      page?.cleanup();
    }
    sinceYield += 1;
    if (sinceYield >= yieldEvery) {
      sinceYield = 0;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return { metrics, measureMs: ROUND(now() - started) };
}

async function decodePages(doc, pages) {
  const per = [];
  for (const pageNumber of pages) {
    const started = now();
    const page = await doc.getPage(pageNumber);
    await page.getOperatorList();
    per.push(ROUND(now() - started));
    page.cleanup();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const sorted = [...per].sort((a, b) => a - b);
  return {
    pagesDecoded: per.length,
    totalMs: ROUND(per.reduce((sum, value) => sum + value, 0)),
    medianMs: sorted.length ? ROUND(sorted[Math.floor(sorted.length / 2)]) : 0,
    slowestMs: sorted.length ? ROUND(sorted.at(-1)) : 0,
  };
}

async function textScan(doc, term) {
  const started = now();
  let hits = 0;
  let pagesWithText = 0;
  let chars = 0;
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const text = content.items.map((item) => item.str || '').join(' ');
    chars += text.length;
    if (text.trim()) pagesWithText += 1;
    if (term && text.toLowerCase().includes(term)) hits += 1;
    page.cleanup();
    if (pageNumber % 4 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { scanMs: ROUND(now() - started), hits, pagesWithText, chars };
}

const rows = [];
const notes = [];

if (process.argv.includes('--quick')) {
  notes.push('quick mode: operator-list sampling limited');
}
const quick = process.argv.includes('--quick');

for (const file of FILES) {
  const data = await readBytes(file);
  const row = { file, bytes: data.length };
  const before = memory();
  const password = file === 'test-encrypted.pdf' ? 'yas2026' : null;
  let opened = null;
  try {
    opened = await openDocument(data, password);
    const info = await opened.doc.getMetadata();
    row.openMs = opened.openMs;
    row.numPages = opened.doc.numPages;
    row.encrypted = Boolean(opened.doc.isEncrypted);
    row.producer = (info.info?.Producer || '').slice(0, 28);

    const geometry = await measureGeometry(opened.doc);
    row.measureMs = geometry.measureMs;
    row.perPageMeasureMs = ROUND(geometry.measureMs / Math.max(1, geometry.metrics.length));
    const layout = buildLayout({ metrics: geometry.metrics, scale: 1 });
    row.layoutTotal = Math.round(layout.total);
    row.distinctPageSizes = new Set(geometry.metrics.map((m) => `${m.width}x${m.height}`)).size;

    const sample = [];
    const count = opened.doc.numPages;
    const wanted = quick ? 3 : count <= 20 ? count : count <= 100 ? 12 : 25;
    for (let i = 0; i < wanted; i += 1) sample.push(1 + Math.floor((i * count) / wanted));
    row.decode = await decodePages(opened.doc, sample);

    const term = file === 'test-scanned.pdf' ? 'lorem' : 'page';
    row.text = await textScan(opened.doc, term);

    await opened.task.destroy();
  } catch (error) {
    row.error = `${error.name || 'Error'}: ${String(error.message).slice(0, 90)}`;
    if (opened?.task) await opened.task.destroy().catch(() => null);
  }
  const after = memory();
  row.heapBeforeMb = before.heapMb;
  row.heapAfterMb = after.heapMb;
  row.rssPeakMb = Math.max(before.rssMb, after.rssMb);
  if (global.gc) global.gc();
  rows.push(row);
}

// A second open of the same bytes must not accumulate: this is what the workspace does when a
// cached document is reopened while its page geometry comes from IndexedDB instead.
// Each cycle reads its own copy because getDocument transfers (and detaches) the buffer it is given.
const cycleStart = memory();
for (let i = 0; i < 6; i += 1) {
  const { doc, task } = await openDocument(await readBytes('test-20p.pdf'));
  const page = await doc.getPage(1 + (i % 20));
  await page.getOperatorList();
  page.cleanup();
  await task.destroy();
}
const cycleEnd = memory();
notes.push(`six open/decode/destroy cycles: heap ${cycleStart.heapMb} -> ${cycleEnd.heapMb} MB, rss ${cycleStart.rssMb} -> ${cycleEnd.rssMb} MB`);

// Wrong password must surface as a PasswordException the app maps to its own prompt.
try {
  await openDocument(await readBytes('test-encrypted.pdf'), 'wrong-pass');
  notes.push('WRONG PASSWORD: open unexpectedly succeeded');
} catch (error) {
  notes.push(`wrong password -> ${error.name}: ${error.code || error.message}`);
}

console.log(JSON.stringify({ version: pdfjs.version, node: process.version, rows, notes }, null, 2));
