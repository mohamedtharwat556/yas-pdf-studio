// The reading half of the lesson package format. `lessonPackage.js` writes a ZIP whose entry names are
// fixed, so this walks the archive's central directory instead of guessing at the byte stream: the
// directory is the one part of a ZIP that is always complete and never compressed.
//
// A store-only archive is the common case — the writer makes nothing else — but a package that has been
// through another tool may come back deflated, so both methods are read. Nothing here touches the DOM, so
// the round trip can be checked in Node.

const EOCD_SIGNATURE = 0x06054b50;
const DIRECTORY_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_SIZE = 22;
const DIRECTORY_ENTRY_SIZE = 46;
const LOCAL_HEADER_SIZE = 30;
const MAX_COMMENT = 0xffff;

const MANIFEST_ENTRY = 'metadata.json';
const INK_ENTRY = 'ink.json';
const PACKAGE_FORMAT = 'yas-lesson-package';

export const LESSON_READ_ERROR = {
  NOT_ZIP: 'notZip',
  CORRUPT: 'corrupt',
  NOT_LESSON: 'notLesson',
  NO_DOCUMENT: 'noDocument',
};

function readError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function toBytes(input) {
  if (!input) return null;
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof input.arrayBuffer === 'function') return new Uint8Array(await input.arrayBuffer());
  return null;
}

function decodeName(bytes, at, length) {
  return new TextDecoder('utf-8').decode(bytes.subarray(at, at + length));
}

// The end-of-directory record sits at the very end of the file unless a comment follows it, and a comment
// may be up to 64 KiB. The signature is searched backwards over exactly that window.
function findDirectoryEnd(view) {
  const lowest = Math.max(0, view.byteLength - EOCD_SIZE - MAX_COMMENT);
  for (let at = view.byteLength - EOCD_SIZE; at >= lowest; at -= 1) {
    if (view.getUint32(at, true) === EOCD_SIGNATURE) return at;
  }
  return -1;
}

function readDirectory(bytes, view, endAt) {
  const count = view.getUint16(endAt + 10, true);
  let at = view.getUint32(endAt + 16, true);
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    if (at + DIRECTORY_ENTRY_SIZE > view.byteLength) return null;
    if (view.getUint32(at, true) !== DIRECTORY_SIGNATURE) return null;
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    entries.push({
      name: decodeName(bytes, at + DIRECTORY_ENTRY_SIZE, nameLength),
      method: view.getUint16(at + 10, true),
      compressedSize: view.getUint32(at + 20, true),
      localAt: view.getUint32(at + 42, true),
    });
    at += DIRECTORY_ENTRY_SIZE + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function inflateRaw(raw) {
  if (typeof DecompressionStream !== 'function') {
    throw readError(LESSON_READ_ERROR.CORRUPT, 'This package is deflated and this device cannot open it.');
  }
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readEntry(bytes, view, entry) {
  const at = entry.localAt;
  if (at + LOCAL_HEADER_SIZE > view.byteLength) throw readError(LESSON_READ_ERROR.CORRUPT, 'A package entry points past the end of the file.');
  if (view.getUint32(at, true) !== LOCAL_SIGNATURE) throw readError(LESSON_READ_ERROR.CORRUPT, 'A package entry has no local header.');
  const nameLength = view.getUint16(at + 26, true);
  const extraLength = view.getUint16(at + 28, true);
  const start = at + LOCAL_HEADER_SIZE + nameLength + extraLength;
  const end = start + entry.compressedSize;
  if (end > view.byteLength) throw readError(LESSON_READ_ERROR.CORRUPT, 'A package entry is truncated.');
  const raw = bytes.slice(start, end);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return inflateRaw(raw);
  throw readError(LESSON_READ_ERROR.CORRUPT, `A package entry uses compression method ${entry.method}, which no reader here understands.`);
}

function parseJson(bytes, what) {
  try {
    return JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch {
    throw readError(LESSON_READ_ERROR.CORRUPT, `${what} inside the package is not readable JSON.`);
  }
}

function looksLikePdf(bytes) {
  return bytes && bytes.byteLength > 4 && String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-';
}

// The document is looked for in three passes: by the name the manifest recorded, then among the entries
// named as PDFs, then by each remaining entry's own header. A package built by this studio hits the first
// rule; one that has been renamed, or whose document was named oddly, still opens.
function documentCandidates(entries, manifest) {
  const wanted = String(manifest?.document?.name || '');
  const named = wanted ? entries.find((entry) => entry.name === wanted) : null;
  const ranked = [];
  if (named) ranked.push(named);
  for (const entry of entries) {
    if (ranked.includes(entry) || entry.name === MANIFEST_ENTRY || entry.name === INK_ENTRY) continue;
    if (/\.pdf$/i.test(entry.name)) ranked.push(entry);
  }
  for (const entry of entries) {
    if (ranked.includes(entry) || entry.name === MANIFEST_ENTRY || entry.name === INK_ENTRY) continue;
    ranked.push(entry);
  }
  return ranked;
}

export async function readLessonPackage(input) {
  const bytes = await toBytes(input);
  if (!bytes || bytes.byteLength < EOCD_SIZE) throw readError(LESSON_READ_ERROR.NOT_ZIP, 'That file is not a lesson package.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const endAt = findDirectoryEnd(view);
  if (endAt === -1) throw readError(LESSON_READ_ERROR.NOT_ZIP, 'That file is not a ZIP archive.');

  const entries = readDirectory(bytes, view, endAt);
  if (!entries) throw readError(LESSON_READ_ERROR.CORRUPT, 'The package directory could not be read.');

  const manifestEntry = entries.find((entry) => entry.name === MANIFEST_ENTRY);
  const inkEntry = entries.find((entry) => entry.name === INK_ENTRY);
  if (!manifestEntry || !inkEntry) {
    throw readError(LESSON_READ_ERROR.NOT_LESSON, 'That archive is a ZIP but it is not a lesson package.');
  }

  const manifestBytes = await readEntry(bytes, view, manifestEntry);
  const manifest = parseJson(manifestBytes, 'The manifest');
  if (manifest?.format !== PACKAGE_FORMAT) {
    throw readError(LESSON_READ_ERROR.NOT_LESSON, 'That ZIP was not written by this studio.');
  }

  const inkData = parseJson(await readEntry(bytes, view, inkEntry), 'The ink data');
  const items = Array.isArray(inkData?.items) ? inkData.items.filter((item) => item && typeof item === 'object') : [];
  const pages = Array.from(
    new Set(
      (Array.isArray(inkData?.pages) ? inkData.pages : items.map((item) => item.pageNumber)).filter((page) =>
        Number.isFinite(Number(page))
      )
    )
  )
    .map(Number)
    .sort((a, b) => a - b);

  for (const entry of documentCandidates(entries, manifest)) {
    const candidate = await readEntry(bytes, view, entry);
    if (!looksLikePdf(candidate)) continue;
    return {
      manifest,
      inkData,
      items,
      pages,
      entries: entries.map((item) => item.name),
      documentName: entry.name,
      documentBlob: new Blob([candidate], { type: 'application/pdf' }),
      documentBytes: candidate.byteLength,
    };
  }

  // A package with no document of its own is not a lesson this reader can open: the ink would have
  // nothing to sit on. The caller says so rather than importing a layer that belongs to no sheet.
  throw readError(LESSON_READ_ERROR.NO_DOCUMENT, 'The package carries no document.');
}

export default readLessonPackage;

// Every entry of a ZIP as { name, bytes }: the backup archive is a ZIP of lesson packages, and this is how
// it is opened again without a second ZIP reader.
export async function readZipEntries(input) {
  const bytes = await toBytes(input);
  if (!bytes || bytes.byteLength < EOCD_SIZE) throw readError(LESSON_READ_ERROR.NOT_ZIP, 'That file is not a ZIP archive.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const endAt = findDirectoryEnd(view);
  if (endAt === -1) throw readError(LESSON_READ_ERROR.NOT_ZIP, 'That file is not a ZIP archive.');
  const entries = readDirectory(bytes, view, endAt);
  if (!entries) throw readError(LESSON_READ_ERROR.CORRUPT, 'The archive directory could not be read.');
  const out = [];
  for (const entry of entries) out.push({ name: entry.name, bytes: await readEntry(bytes, view, entry) });
  return out;
}
