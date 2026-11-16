import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Generates the Phase 02 verification corpus: real PDFs of controlled size, plus deliberately broken
// files and a genuinely password-protected one. Hand-written, byte-exact PDFs keep the corpus free
// of third-party generator dependencies, and every file here is valid enough for PDF.js to parse.

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'test-files');

// The 32-byte password padding string from ISO 32000-1 Table 3.4 (the same bytes PDF.js uses).
const PAD = Buffer.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

const TOKENS = ['photosynthesis', 'triangle', 'democracy', 'fraction', 'heroine', 'sediment', 'vertex', 'colonies'];

// RC4 is disabled in modern OpenSSL providers, so the keystream is generated directly.
function rc4(key, data) {
  const schedule = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) schedule[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i += 1) {
    j = (j + schedule[i] + key[i % key.length]) % 256;
    const swap = schedule[i];
    schedule[i] = schedule[j];
    schedule[j] = swap;
  }
  const out = Buffer.alloc(data.length);
  let a = 0;
  let b = 0;
  for (let i = 0; i < data.length; i += 1) {
    a = (a + 1) % 256;
    b = (b + schedule[a]) % 256;
    const swap = schedule[a];
    schedule[a] = schedule[b];
    schedule[b] = swap;
    out[i] = data[i] ^ schedule[(schedule[a] + schedule[b]) % 256];
  }
  return out;
}

function escapeText(value) {
  return String(value).replace(/([\\()])/g, '\\$1');
}

function padPassword(value) {
  // The spec pads a password to exactly 32 bytes with the standard padding string.
  return Buffer.concat([Buffer.from(value, 'utf8'), PAD]).subarray(0, 32);
}

class PdfWriter {
  constructor() {
    this.objects = [];
  }

  add(body) {
    this.objects.push(body);
    return this.objects.length;
  }

  build({ catalog, info, idHex, encrypt }) {
    const idPart = `[<${idHex}> <${idHex}>]`;
    const trailerExtra = encrypt ? ` /Encrypt ${encrypt} 0 R` : '';
    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const offsets = [];
    this.objects.forEach((body, index) => {
      offsets.push(Buffer.byteLength(out, 'binary'));
      out += `${index + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xrefStart = Buffer.byteLength(out, 'binary');
    const count = offsets.length + 1;
    out += `xref\n0 ${count}\n0000000000 65535 f \n`;
    for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
    out +=
      `trailer\n<< /Root ${catalog} 0 R /Info ${info} 0 R /Size ${count} /ID ${idPart}${trailerExtra} >>\n` +
      `startxref\n${xrefStart}\n%%EOF\n`;
    return Buffer.from(out, 'binary');
  }
}

function pageContent({ width, height, lines, title, drawOnly = false }) {
  const margin = 48;
  let body = `q\n0.06 0.30 0.51 RG\n3 w\n${margin} ${margin} ${width - margin * 2} ${height - margin * 2} re S\nQ\n`;
  if (drawOnly) return body;
  let y = height - margin - 8;
  let text = 'BT\n';
  if (title) {
    text += `/F2 20 Tf\n1 0 0 1 ${margin} ${y} Tm\n(${escapeText(title)}) Tj\n`;
    y -= 34;
  }
  text += '/F1 12 Tf\n';
  for (const line of lines) {
    text += `1 0 0 1 ${margin} ${y} Tm\n(${escapeText(line)}) Tj\n`;
    y -= 18;
  }
  text += 'ET\n';
  return `${body}${text}`;
}

// A page that a search cannot read but a recogniser can: the letters are painted as stroked paths, so
// the file carries no text layer at all. It is the fixture the OCR probe reads a known word back out
// of, which is the only way to prove that a scanned page has really become searchable.
//
// Every letter is built from straight strokes only, so the whole shape set is a handful of polylines.
const SCANNED_LETTERS = {
  T: (w, h) => [[0, h, w, h], [w / 2, h, w / 2, 0]],
  E: (w, h) => [[0, 0, 0, h], [0, h, w, h], [0, h / 2, w * 0.78, h / 2], [0, 0, w, 0]],
  X: (w, h) => [[0, 0, w, h], [w, 0, 0, h]],
};

function scannedWordContent({ width, height, word = 'TEXT' }) {
  const size = 110;
  const letterWidth = 70;
  const advance = 130;
  const baseY = Math.round((height - size) / 2);
  const startX = Math.round((width - (advance * (word.length - 1) + letterWidth)) / 2);
  let strokes = '';
  for (const [index, letter] of [...word].entries()) {
    const shape = SCANNED_LETTERS[letter];
    if (!shape) continue;
    const x = startX + index * advance;
    for (const [x1, y1, x2, y2] of shape(letterWidth, size)) {
      strokes += `${x + x1} ${baseY + y1} m ${x + x2} ${baseY + y2} l S\n`;
    }
  }
  // A heavy round-ended stroke is what a marker leaves on paper, and it is the shape the recogniser
  // has seen most of: square caps on a thin line read as a diagram rather than as writing.
  return `q\n0 0 0 RG\n15 w\n1 J\n1 j\n${strokes}Q\n`;
}

function makeDocument({ pages, title, producer, requireUserPassword = null }) {
  const idHex = createHash('md5').update(`${title}|${pages.length}|${producer}`).digest('hex').slice(0, 32);
  const w = new PdfWriter();
  const fontRegular = w.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fontBold = w.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  const streams = pages.map((spec) => ({
    body: spec.body,
    id: w.add(`<< /Length ${Buffer.byteLength(spec.body, 'binary')} >>\nstream\n${spec.body}\nendstream`),
  }));

  const pageIds = pages.map((spec, index) =>
    w.add(
      `<< /Type /Page /Parent PAGES_REF /MediaBox [${spec.mediaBox}]` +
        ` /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >>` +
        ` /Contents ${streams[index].id} 0 R${spec.rotate ? ` /Rotate ${spec.rotate}` : ''} >>`,
    ),
  );

  const pagesId = w.add(
    `<< /Type /Pages /Kids [${pageIds.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
  );
  for (const n of pageIds) w.objects[n - 1] = w.objects[n - 1].replace('PAGES_REF', `${pagesId} 0 R`);

  const infoId = w.add(
    `<< /Title (${escapeText(title)}) /Producer (${escapeText(producer)}) /Creator (scripts/make-test-pdfs.mjs)` +
      ` /CreationDate (D:20261104120000+02'00') >>`,
  );
  const catalogId = w.add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  if (!requireUserPassword) {
    return w.build({ catalog: catalogId, pages: pagesId, info: infoId, idHex, encrypt: null });
  }

  // Standard security handler, V1/R2 40-bit: the user password is required to open the file.
  // /P is -519, and the same four bytes must feed the key derivation or every password fails.
  const pValue = -519;
  const permissions = Buffer.alloc(4);
  permissions.writeInt32LE(pValue, 0);
  // O = RC4(MD5(padded owner password)[0..4], padded user password); an empty owner password still pads.
  const ownerKey = createHash('md5').update(padPassword('')).digest().subarray(0, 5);
  const oValue = rc4(ownerKey, padPassword(requireUserPassword));
  // Rev 2 file key: padded user password + O + P + document ID. PDF.js hashes the ID for every
  // revision, so the corpus file has to match that derivation.
  const idBytes = Buffer.from(idHex, 'hex');
  const fileKey = createHash('md5')
    .update(Buffer.concat([padPassword(requireUserPassword), oValue, permissions, idBytes]))
    .digest()
    .subarray(0, 5);
  // U = RC4(fileKey, padding string) for rev 2.
  const uValue = rc4(fileKey, PAD);

  const encryptId = w.add(
    `<< /Filter /Standard /V 1 /R 2 /Length 40 /P ${pValue} ` +
      `/O (${escapeText(oValue.toString('binary'))}) /U (${escapeText(uValue.toString('binary'))}) >>`,
  );

  // Object key = the first min(keyLength + 5, 16) bytes of MD5(fileKey + object number + generation).
  const objectKeyFor = (id) =>
    createHash('md5')
      .update(
        Buffer.concat([
          fileKey,
          Buffer.from([id & 0xff, (id >> 8) & 0xff, (id >> 16) & 0xff, 0, 0]),
        ]),
      )
      .digest()
      .subarray(0, 10);

  for (const stream of streams) {
    const cipherBody = rc4(objectKeyFor(stream.id), Buffer.from(stream.body, 'binary'));
    w.objects[stream.id - 1] =
      `<< /Length ${cipherBody.length} >>\nstream\n${cipherBody.toString('binary')}\nendstream`;
  }

  // Rev 2 encrypts every string in the file except those inside /Encrypt, and PDF.js runs the /Info
  // strings back through the same RC4 key. Leaving them plain makes the metadata read as garbage.
  const infoKey = objectKeyFor(infoId);
  const cipherText = (value) => escapeText(rc4(infoKey, Buffer.from(value, 'binary')).toString('binary'));
  w.objects[infoId - 1] =
    `<< /Title (${cipherText(title)}) /Producer (${cipherText(producer)})` +
    ` /Creator (${cipherText('scripts/make-test-pdfs.mjs')})` +
    ` /CreationDate (${cipherText("D:20261104120000+02'00'")}) >>`;

  return w.build({ catalog: catalogId, pages: pagesId, info: infoId, idHex, encrypt: encryptId });
}

function pageSpecs(count, size = { width: 595, height: 842 }) {
  const specs = [];
  for (let pageNumber = 1; pageNumber <= count; pageNumber += 1) {
    const token = TOKENS[pageNumber % TOKENS.length];
    const body = pageContent({
      ...size,
      title: `YAS Test - Page ${pageNumber}`,
      lines: [
        `Page ${pageNumber} of ${count}`,
        `Section ${Math.ceil(pageNumber / 10)} - topic: ${token}`,
        `The learner identifies the role of ${token} in the lesson plan.`,
        `Exercise ${pageNumber}: describe why ${token} matters, then explain it in your own words.`,
        `Key term: ${token.toUpperCase()}  |  Reference: YAS-PDF-STUDIO-${String(pageNumber).padStart(4, '0')}`,
      ],
    });
    specs.push({ body, mediaBox: `0 0 ${size.width} ${size.height}` });
  }
  return specs;
}

function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const corpus = [];
  const emit = (name, buffer, pages) => {
    writeFileSync(join(OUT_DIR, name), buffer);
    corpus.push({ name, pages, bytes: buffer.length });
  };

  for (const count of [20, 100, 500, 1000]) {
    emit(
      `test-${count}p.pdf`,
      makeDocument({ pages: pageSpecs(count), title: `YAS Phase 02 - ${count} page document`, producer: `generator ${count}p` }),
      count,
    );
  }

  const mixedBoxes = [
    { width: 595, height: 842 },
    { width: 842, height: 595 },
    { width: 612, height: 792 },
    { width: 200, height: 200 },
    { width: 1191, height: 842, rotate: 90 },
  ];
  emit(
    'test-mixed.pdf',
    makeDocument({
      pages: mixedBoxes.map((box, index) => ({
        body: pageContent({
          ...box,
          title: 'Mixed geometry',
          lines: [
            `Mixed page ${index + 1}: ${box.width} x ${box.height} points`,
            box.rotate ? `Rotated ${box.rotate} degrees` : 'No rotation',
            'Zoom fit-width and fit-page must respect this page box.',
          ],
        }),
        mediaBox: `0 0 ${box.width} ${box.height}`,
        rotate: box.rotate || 0,
      })),
      title: 'Mixed page geometry document',
      producer: 'generator mixed',
    }),
    mixedBoxes.length,
  );

  emit(
    'test-scanned.pdf',
    makeDocument({
      pages: Array.from({ length: 5 }, () => ({
        body: pageContent({ width: 595, height: 842, drawOnly: true, lines: [] }),
        mediaBox: '0 0 595 842',
      })),
      title: 'No text layer document',
      producer: 'generator scanned',
    }),
    5,
  );

  emit(
    'test-scan-text.pdf',
    makeDocument({
      pages: Array.from({ length: 2 }, () => ({
        body: scannedWordContent({ width: 595, height: 842 }),
        mediaBox: '0 0 595 842',
      })),
      title: 'Scanned pages with a painted word',
      producer: 'generator scan-text',
    }),
    2,
  );

  emit(
    'test-encrypted.pdf',
    makeDocument({
      pages: pageSpecs(3),
      title: 'Password protected document',
      producer: 'generator encrypted',
      requireUserPassword: 'yas2026',
    }),
    3,
  );

  writeFileSync(join(OUT_DIR, 'test-corrupt.pdf'), Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog ', 'binary'));
  corpus.push({ name: 'test-corrupt.pdf', pages: null, bytes: 35 });

  writeFileSync(join(OUT_DIR, 'test-garbage.pdf'), Buffer.from('%PDF-1.4\nnot a pdf structure at all\n%%EOF\n', 'binary'));
  corpus.push({ name: 'test-garbage.pdf', pages: null, bytes: 43 });

  writeFileSync(
    join(OUT_DIR, 'test-not-pdf.pdf'),
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]),
  );
  corpus.push({ name: 'test-not-pdf.pdf', pages: null, bytes: 22 });

  writeFileSync(
    join(OUT_DIR, 'corpus.json'),
    `${JSON.stringify({ generatedBy: 'scripts/make-test-pdfs.mjs', passwordForEncrypted: 'yas2026', corpus }, null, 2)}\n`,
  );

  for (const entry of corpus) {
    console.log(`${entry.name.padEnd(20)} pages=${String(entry.pages).padEnd(6)} bytes=${entry.bytes}`);
  }
}

main();
