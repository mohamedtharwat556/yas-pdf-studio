import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// PDF.js resolves base-14 fonts (Helvetica, Times, Courier) from standardFontDataUrl at runtime.
// Without those files a smart board substitutes a system font, which changes line widths and can
// shift text. The fonts are copied out of node_modules so the offline shell serves them itself.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts');
const TARGET = join(ROOT, 'public', 'pdfjs', 'standard_fonts');
const NOTICES = join(ROOT, 'THIRD-PARTY-NOTICES.md');
const LICENSE_FILES = ['LICENSE_FOXIT', 'LICENSE_LIBERATION'];

if (!existsSync(SOURCE)) {
  console.error('pdfjs-dist/standard_fonts is missing — run npm install first.');
  process.exit(1);
}

mkdirSync(TARGET, { recursive: true });

let copied = 0;
let bytes = 0;
for (const entry of readdirSync(SOURCE)) {
  const from = join(SOURCE, entry);
  if (!statSync(from).isFile()) continue;
  cpSync(from, join(TARGET, entry));
  copied += 1;
  bytes += statSync(from).size;
}

const notices = [
  '# Third-party notices',
  '',
  '## PDF.js (`pdfjs-dist`) — Apache License 2.0',
  '',
  'Copyright Mozilla Foundation. <https://github.com/mozilla/pdf.js>',
  '',
  'The Apache 2.0 text in `node_modules/pdfjs-dist/LICENSE` must ship with every distribution',
  'of YAS PDF Studio, together with this notice file.',
  '',
  '## Base-14 font data in `public/pdfjs/standard_fonts`',
  '',
  'Font programs and their license files are copied verbatim from `pdfjs-dist/standard_fonts`',
  'so that PDFs referencing non-embedded Helvetica/Times/Courier render with the intended metrics',
  'on devices that do not carry those fonts.',
  '',
  ...LICENSE_FILES.filter((name) => existsSync(join(SOURCE, name))).map(
    (name) => `### ${name}\n\n${readFileSync(join(SOURCE, name), 'utf8').trim()}\n`,
  ),
  '## React, React DOM, React Router — MIT',
  '',
  'Bundled into the application JavaScript; license texts are available in `node_modules`.',
  '',
].join('\n');

writeFileSync(NOTICES, notices);

console.log(`vendor: ${copied} files, ${(bytes / 1024).toFixed(0)} KB -> ./public/pdfjs/standard_fonts`);
console.log('vendor: THIRD-PARTY-NOTICES.md written');
