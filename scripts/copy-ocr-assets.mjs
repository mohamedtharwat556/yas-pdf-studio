import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// tesseract.js looks for three things over the network by default: the worker script, the wasm core
// and the language traineddata. All three default to jsdelivr, which a classroom board without a
// connection can never reach. This script copies them out of node_modules into `public/ocr` so the
// app serves its own copies and OCR behaves identically online and offline.
//
// Only the LSTM cores are shipped. tesseract.js v5 deleted the legacy engine, so `lstmOnly` is
// always true and `getCore` can only ever ask for one of the three `*-lstm` builds. Each of those
// `*.wasm.js` files carries its `.wasm` binary as an embedded base64 string (an emscripten
// SINGLE_FILE build), so the loader never fetches a separate `.wasm` file and none is copied.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODULES = join(ROOT, 'node_modules');
const TARGET = join(ROOT, 'public', 'ocr');
const NOTICES = join(ROOT, 'THIRD-PARTY-NOTICES.md');
const MARKER = '<!-- ocr-assets -->';

const WORKER_SOURCE = join(MODULES, 'tesseract.js', 'dist', 'worker.min.js');
const WORKER_LICENSE = join(MODULES, 'tesseract.js', 'dist', 'worker.min.js.LICENSE.txt');
const CORE_SOURCE = join(MODULES, 'tesseract.js-core');
const CORE_LICENSE = join(CORE_SOURCE, 'LICENSE');
const CORES = [
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm.js',
];
const LANG_VERSION = '4.0.0_best_int';
const LANGS = [
  { pack: '@tesseract.js-data/eng', file: 'eng.traineddata.gz' },
  { pack: '@tesseract.js-data/ara', file: 'ara.traineddata.gz' },
];

if (!existsSync(WORKER_SOURCE) || !existsSync(CORE_SOURCE)) {
  console.error('tesseract.js is missing — run npm install first.');
  process.exit(1);
}

for (const core of CORES) {
  if (!existsSync(join(CORE_SOURCE, core))) {
    console.error(`tesseract.js-core is missing ${core} — run npm install first.`);
    process.exit(1);
  }
}

const coreTarget = join(TARGET, 'core');
const langTarget = join(TARGET, 'lang');
mkdirSync(coreTarget, { recursive: true });
mkdirSync(langTarget, { recursive: true });

let copied = 0;
let bytes = 0;
const copy = (from, to) => {
  copyFileSync(from, to);
  copied += 1;
  bytes += statSync(from).size;
};

copy(WORKER_SOURCE, join(TARGET, 'worker.min.js'));
if (existsSync(WORKER_LICENSE)) copy(WORKER_LICENSE, join(TARGET, 'worker.min.js.LICENSE.txt'));
if (existsSync(CORE_LICENSE)) copy(CORE_LICENSE, join(coreTarget, 'LICENSE'));
for (const core of CORES) copy(join(CORE_SOURCE, core), join(coreTarget, core));
for (const { pack, file } of LANGS) {
  const from = join(MODULES, pack, LANG_VERSION, file);
  if (!existsSync(from)) {
    console.error(`${pack}/${LANG_VERSION}/${file} is missing — run npm install first.`);
    process.exit(1);
  }
  copy(from, join(langTarget, file));
}

// The traineddata is redistributed from the tessdata project; its licence travels with it rather
// than being duplicated into the notices, which only has to point at where the text lives.
const notices = [
  MARKER,
  '## Tesseract OCR (`tesseract.js`, `tesseract.js-core`, `@tesseract.js-data/*`) — Apache License 2.0',
  '',
  'Copyright the Tesseract OCR authors and contributors. <https://github.com/naptha/tesseract.js>',
  '',
  'The engine, its WebAssembly core and the English/Arabic traineddata are copied verbatim into',
  '`public/ocr` so that OCR runs without a network. `public/ocr/core/LICENSE` holds the full',
  'Apache 2.0 text and must ship with every distribution, together with the bundled-dependency',
  'notices in `public/ocr/worker.min.js.LICENSE.txt` (MIT, BSD-3-Clause and zlib components).',
  '',
  `Language models: ${LANGS.map(({ file }) => file).join(', ')} from \`${LANG_VERSION}\` of the`,
  'tessdata packages, redistributed under the Apache License 2.0.',
  '',
].join('\n');

const existing = existsSync(NOTICES) ? readFileSync(NOTICES, 'utf8') : '# Third-party notices\n';
const trimmed = existing.split(MARKER)[0].replace(/\s+$/, '');
writeFileSync(NOTICES, `${trimmed}\n\n${notices}`);

console.log(`vendor: ${copied} files, ${(bytes / (1024 * 1024)).toFixed(1)} MB -> ./public/ocr`);
console.log('vendor: THIRD-PARTY-NOTICES.md updated');
