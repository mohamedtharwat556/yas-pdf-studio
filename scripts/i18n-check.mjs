import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The workspace root is derived from this file's own location. A hard-coded path silently checked a
// different tree and reported green while the code under review was never read.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { dictionary } = await import(pathToFileURL(path.join(ROOT, 'src/utils/i18n/dictionary.js')).href);

const keys = (o) => Object.keys(o);
const en = keys(dictionary.en);
const ar = keys(dictionary.ar);

console.log('en', en.length, 'ar', ar.length);
console.log('missing in ar:', en.filter((k) => !dictionary.ar[k]).join(', ') || 'none');
console.log('missing in en:', ar.filter((k) => !dictionary.en[k]).join(', ') || 'none');

const used = new Set();
const literals = new Set();
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'scripts' || e.name === 'dist') continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(jsx?|mjs)$/.test(e.name) && !p.endsWith('dictionary.js')) {
      const src = fs.readFileSync(p, 'utf8');
      let m;
      const reT = /\bt\(\s*'([^']+)'/g;
      while ((m = reT.exec(src))) used.add(m[1]);
      const reLit = /'([a-z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+)'/g;
      while ((m = reLit.exec(src))) literals.add(m[1]);
    }
  }
};
walk(path.join(ROOT, 'src'));

const all = new Set([...en, ...ar]);
const defined = (k) => Boolean(dictionary.en[k]) || Boolean(dictionary.ar[k]);
console.log('t() used but undefined:', [...used].filter((k) => !defined(k)).join(', ') || 'none');
console.log('literal refs not in dict:', [...literals].filter((k) => !all.has(k)).join(', ') || 'none');
console.log(
  'defined but never referenced:',
  [...all].filter((k) => !used.has(k) && !literals.has(k)).join(', ') || 'none',
);
