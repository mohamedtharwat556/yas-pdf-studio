// The lesson package file format: one ZIP holding the document as it came in, the ink as data, and a small
// manifest. The entries are stored rather than deflated on purpose — the document inside is already
// compressed, the two JSON files beside it are a few kilobytes, and a store-only archive needs no
// compression API at all, which is what keeps it working on the older WebViews found in school boards.
//
// `createLessonPackage` is the only export: the ZIP bytes are an implementation detail of the format.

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

// MS-DOS date and time, which is the only timestamp a ZIP header has room for.
function dosStamp(when) {
  const year = Math.max(1980, when.getFullYear());
  return {
    time: (when.getHours() << 11) | (when.getMinutes() << 5) | Math.floor(when.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
  };
}

// Entry names are written with the UTF-8 flag set, so a document named in Arabic survives the round trip.
export async function buildStoredZip(entries, when = new Date()) {
  const encoder = new TextEncoder();
  const stamp = dosStamp(when);
  const body = [];
  const directory = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = new Uint8Array(await entry.blob.arrayBuffer());
    const crc = crc32(data);

    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, stamp.time, true);
    localView.setUint16(12, stamp.date, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, 0, true);
    local.set(name, 30);

    const header = new Uint8Array(46 + name.length);
    const headerView = new DataView(header.buffer);
    headerView.setUint32(0, 0x02014b50, true);
    headerView.setUint16(4, 20, true);
    headerView.setUint16(6, 20, true);
    headerView.setUint16(8, 0x0800, true);
    headerView.setUint16(10, 0, true);
    headerView.setUint16(12, stamp.time, true);
    headerView.setUint16(14, stamp.date, true);
    headerView.setUint32(16, crc, true);
    headerView.setUint32(20, data.length, true);
    headerView.setUint32(24, data.length, true);
    headerView.setUint16(28, name.length, true);
    headerView.setUint32(42, offset, true);
    header.set(name, 46);

    body.push(local, data);
    directory.push(header);
    offset += local.length + data.length;
  }

  const directorySize = directory.reduce((sum, chunk) => sum + chunk.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, directorySize, true);
  endView.setUint32(16, offset, true);

  return new Blob([...body, ...directory, end], { type: 'application/zip' });
}

// A lesson package is the lesson rather than a picture of it: the document untouched, so any other tool can
// still open it; the ink as data, so the studio can pick the lesson up again; and a manifest that says what
// the other two are. The entry names are fixed so a reader never has to guess.
export async function createLessonPackage({ pdfBlob, pdfName, ink, metadata = {} }) {
  if (!pdfBlob || !pdfName) return null;

  const items = Array.isArray(ink) ? ink : [];
  const pages = Array.from(
    new Set(items.map((item) => Number(item?.pageNumber)).filter((page) => Number.isFinite(page)))
  ).sort((a, b) => a - b);
  const created = new Date().toISOString();

  const manifest = {
    version: '1.0',
    format: 'yas-lesson-package',
    created,
    document: {
      name: pdfName,
      bytes: pdfBlob.size,
      pages: Number(metadata.pageCount) || 0,
      language: metadata.language || 'en-US',
    },
    ink: { items: items.length, pages: pages.length },
  };
  const inkData = { version: '1.0', created, pages, items };

  const json = (value) => new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const blob = await buildStoredZip([
    { name: 'metadata.json', blob: json(manifest) },
    { name: 'ink.json', blob: json(inkData) },
    { name: pdfName, blob: pdfBlob },
  ]);

  return { blob, manifest, inkData, entries: ['metadata.json', 'ink.json', pdfName] };
}

export default createLessonPackage;
