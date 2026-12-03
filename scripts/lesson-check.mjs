#!/usr/bin/env node
// Deterministic checks for the reading half of the lesson package: the ZIP walk, the entry lookup and the
// refusals. Every case here uses bytes built inside this file, so a failure points at the reader and not at
// whatever a previous run left on disk. Run with `npm run check:lesson`.
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { createLessonPackage } from '../src/engines/export/lessonPackage.js';
import { LESSON_READ_ERROR, readLessonPackage } from '../src/engines/export/lessonReader.js';

const results = [];
async function checkAsync(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, message: error.message });
  }
}

async function failureCode(fn) {
  try {
    await fn();
    return null;
  } catch (error) {
    return error?.code || 'no-code';
  }
}

async function makePdf(text = 'YAS PDF Studio') {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 595]);
  page.drawText(text, { x: 40, y: 500, size: 18 });
  return new Blob([await doc.save()], { type: 'application/pdf' });
}

const INK = [
  { id: 'ink_a', tool: 'pen', pageNumber: 1, color: '#111111', width: 3, opacity: 1, points: [{ x: 10, y: 20 }], createdAt: 1 },
  { id: 'ink_b', tool: 'line', pageNumber: 3, color: '#e53935', width: 3, opacity: 1, points: [{ x: 1, y: 2 }, { x: 30, y: 40 }], createdAt: 2 },
  { id: 'ink_c', tool: 'text', pageNumber: 3, color: '#1a73e8', width: 3, opacity: 1, x: 5, y: 5, text: '١٥', fontSize: 22, createdAt: 3 },
];

// ---- a ZIP builder the writer does not share --------------------------------------------------------------
// The writer only ever stores entries, so the reader's other branch — an archive that has been deflated by
// some other tool — has to be produced here. It is the smallest thing that can make a readable archive.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// `rename` lets a case store the document under a name the manifest does not mention, which is how the
// reader's second and third lookups are reached.
function buildZip(entries, { deflate = false, rename = null } = {}) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [index, entry] of entries.entries()) {
    const name = Buffer.from(rename?.[entry.name] || entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const data = deflate ? zlib.deflateRawSync(raw) : raw;
    const method = deflate ? 8 : 0;
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(method, 10);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(raw.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);

    parts.push(local, name, data);
    directory.push(Buffer.concat([header, name]));
    offset += local.length + name.length + data.length;
    assert.ok(index >= 0);
  }
  const body = Buffer.concat(parts);
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(body.length, 16);
  return new Blob([Buffer.concat([body, central, end])], { type: 'application/zip' });
}

const json = (value) => JSON.stringify(value);
const manifestFor = (name, overrides = {}) => ({
  version: '1.0',
  format: 'yas-lesson-package',
  created: '2026-01-01T00:00:00.000Z',
  document: { name, bytes: 0, pages: 3, language: 'ar-EG' },
  ink: { items: INK.length, pages: 2 },
  ...overrides,
});

// ---- the round trip --------------------------------------------------------------------------------------
await checkAsync('a package written here reads back with the same document, ink and manifest', async () => {
  const pdf = await makePdf();
  const pkg = await createLessonPackage({
    pdfBlob: pdf,
    pdfName: 'درس.pdf',
    ink: INK,
    metadata: { pageCount: 4, language: 'ar-EG' },
  });
  const read = await readLessonPackage(pkg.blob);

  assert.equal(read.manifest.format, 'yas-lesson-package');
  assert.equal(read.manifest.document.pages, 4);
  assert.equal(read.manifest.document.language, 'ar-EG');
  assert.equal(read.documentName, 'درس.pdf');
  assert.equal(read.documentBytes, pdf.size);
  assert.deepEqual(read.pages, [1, 3]);
  assert.equal(read.items.length, 3);
  assert.deepEqual(read.entries, ['metadata.json', 'ink.json', 'درس.pdf']);
});

await checkAsync('the document comes back byte for byte, so it is the same sheet the teacher marked', async () => {
  const pdf = await makePdf('round trip');
  const pkg = await createLessonPackage({ pdfBlob: pdf, pdfName: 'sheet.pdf', ink: INK, metadata: { pageCount: 3 } });
  const read = await readLessonPackage(pkg.blob);
  const original = new Uint8Array(await pdf.arrayBuffer());
  const restored = new Uint8Array(await read.documentBlob.arrayBuffer());
  assert.deepEqual(restored, original);
  assert.equal(read.documentBlob.type, 'application/pdf');
});

await checkAsync('an item keeps every field the studio will need to draw it again', async () => {
  const pdf = await makePdf();
  const pkg = await createLessonPackage({ pdfBlob: pdf, pdfName: 'a.pdf', ink: INK, metadata: {} });
  const read = await readLessonPackage(pkg.blob);
  const text = read.items.find((item) => item.tool === 'text');
  assert.equal(text.text, '١٥');
  assert.equal(text.fontSize, 22);
  assert.equal(text.pageNumber, 3);
  assert.deepEqual(read.items.find((item) => item.id === 'ink_b').points, [{ x: 1, y: 2 }, { x: 30, y: 40 }]);
});

await checkAsync('reading accepts a blob, an ArrayBuffer and a view of one alike', async () => {
  const pdf = await makePdf();
  const pkg = await createLessonPackage({ pdfBlob: pdf, pdfName: 'a.pdf', ink: [], metadata: {} });
  const bytes = new Uint8Array(await pkg.blob.arrayBuffer());
  assert.equal((await readLessonPackage(pkg.blob)).documentBytes, pdf.size);
  assert.equal((await readLessonPackage(bytes.buffer)).documentBytes, pdf.size);
  assert.equal((await readLessonPackage(bytes)).documentBytes, pdf.size);
  assert.equal((await readLessonPackage(bytes.subarray(0))).documentBytes, pdf.size);
});

await checkAsync('a lesson with no ink still reads, and reports no inked pages', async () => {
  const pdf = await makePdf();
  const pkg = await createLessonPackage({ pdfBlob: pdf, pdfName: 'a.pdf', ink: [], metadata: { pageCount: 2 } });
  const read = await readLessonPackage(pkg.blob);
  assert.deepEqual(read.pages, []);
  assert.deepEqual(read.items, []);
  assert.equal(read.documentBytes, pdf.size);
});

// ---- archives from elsewhere -----------------------------------------------------------------------------
await checkAsync('a deflated archive is read as readily as a stored one', async () => {
  const pdf = await makePdf();
  const docBytes = Buffer.from(await pdf.arrayBuffer());
  const zip = buildZip(
    [
      { name: 'metadata.json', data: json(manifestFor('sheet.pdf')) },
      { name: 'ink.json', data: json({ version: '1.0', pages: [1, 3], items: INK }) },
      { name: 'sheet.pdf', data: docBytes },
    ],
    { deflate: true },
  );
  const read = await readLessonPackage(zip);
  assert.equal(read.items.length, 3);
  assert.deepEqual(new Uint8Array(await read.documentBlob.arrayBuffer()), new Uint8Array(docBytes));
});

await checkAsync('a document renamed inside the archive is still found by its extension', async () => {
  const pdf = await makePdf();
  const docBytes = Buffer.from(await pdf.arrayBuffer());
  const zip = buildZip(
    [
      { name: 'metadata.json', data: json(manifestFor('sheet.pdf')) },
      { name: 'ink.json', data: json({ version: '1.0', pages: [1], items: [INK[0]] }) },
      { name: 'sheet.pdf', data: docBytes },
    ],
    { rename: { 'sheet.pdf': 'scan-0042.pdf' } },
  );
  const read = await readLessonPackage(zip);
  assert.equal(read.documentName, 'scan-0042.pdf');
  assert.equal(read.documentBytes, docBytes.length);
});

await checkAsync('a document whose name says nothing is found by its own header', async () => {
  const pdf = await makePdf();
  const docBytes = Buffer.from(await pdf.arrayBuffer());
  const zip = buildZip(
    [
      { name: 'metadata.json', data: json(manifestFor('gone.pdf')) },
      { name: 'ink.json', data: json({ version: '1.0', pages: [1], items: [INK[0]] }) },
      { name: 'payload.bin', data: docBytes },
    ],
  );
  const read = await readLessonPackage(zip);
  assert.equal(read.documentName, 'payload.bin');
  assert.equal(read.documentBytes, docBytes.length);
});

await checkAsync('a manifest that lists no pages takes them from the ink instead', async () => {
  const pdf = await makePdf();
  const docBytes = Buffer.from(await pdf.arrayBuffer());
  const manifest = manifestFor('sheet.pdf');
  delete manifest.document.pages;
  const zip = buildZip([
    { name: 'metadata.json', data: json(manifest) },
    { name: 'ink.json', data: json({ version: '1.0', items: INK }) },
    { name: 'sheet.pdf', data: docBytes },
  ]);
  const read = await readLessonPackage(zip);
  assert.deepEqual(read.pages, [1, 3]);
  assert.equal(read.manifest.document.pages, undefined);
});

// ---- the refusals ----------------------------------------------------------------------------------------
await checkAsync('a file that is not an archive is refused before anything is written', async () => {
  assert.equal(await failureCode(() => readLessonPackage(new Blob([new Uint8Array(4096)], { type: 'application/pdf' }))), LESSON_READ_ERROR.NOT_ZIP);
  assert.equal(await failureCode(() => readLessonPackage(new Blob([new Uint8Array(3)]))), LESSON_READ_ERROR.NOT_ZIP);
  assert.equal(await failureCode(() => readLessonPackage(null)), LESSON_READ_ERROR.NOT_ZIP);
});

await checkAsync('a ZIP that is not a lesson package says so rather than importing nothing', async () => {
  const zip = buildZip([{ name: 'readme.txt', data: 'hello' }]);
  assert.equal(await failureCode(() => readLessonPackage(zip)), LESSON_READ_ERROR.NOT_LESSON);
});

await checkAsync('a ZIP carrying a stranger manifest is refused as a stranger', async () => {
  const zip = buildZip([
    { name: 'metadata.json', data: json({ format: 'something-else', version: '1.0' }) },
    { name: 'ink.json', data: json({ items: [] }) },
  ]);
  assert.equal(await failureCode(() => readLessonPackage(zip)), LESSON_READ_ERROR.NOT_LESSON);
});

await checkAsync('a package whose local headers are damaged reports damage, not a wrong file type', async () => {
  const pdf = await makePdf();
  const pkg = await createLessonPackage({ pdfBlob: pdf, pdfName: 'a.pdf', ink: [], metadata: {} });
  const bytes = new Uint8Array(await pkg.blob.arrayBuffer());
  bytes[0] = 0;
  assert.equal(await failureCode(() => readLessonPackage(new Blob([bytes]))), LESSON_READ_ERROR.CORRUPT);
});

await checkAsync('a lesson with ink but no document is refused, because ink needs a sheet', async () => {
  const zip = buildZip([
    { name: 'metadata.json', data: json(manifestFor('missing.pdf')) },
    { name: 'ink.json', data: json({ version: '1.0', pages: [1], items: [INK[0]] }) },
  ]);
  assert.equal(await failureCode(() => readLessonPackage(zip)), LESSON_READ_ERROR.NO_DOCUMENT);
});

await checkAsync('an entry that claims to start past the end of the file is refused', async () => {
  const zip = buildZip([{ name: 'readme.txt', data: 'hello' }]);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  // The central directory starts at 30 + 8 + 5 = 43 in this archive; its local-header offset field sits 42
  // bytes into the record.
  const at = 43 + 42;
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(at, true), 0);
  view.setUint32(at, 0x00100000, true);
  assert.ok(await failureCode(() => readLessonPackage(new Blob([bytes]))));
});

for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.message}`}`);
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} lesson package checks passed`);
process.exitCode = failed.length ? 1 : 0;
