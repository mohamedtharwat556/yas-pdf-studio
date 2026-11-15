import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The workspace root is derived from this file's own location. A hard-coded path silently checked a
// different tree and reported green while the code under review was never read.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const EXTS = ['', '.js', '.jsx', '.mjs', '/index.js', '/index.jsx'];

const bad = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(jsx?|mjs)$/.test(e.name)) {
      const src = fs.readFileSync(p, 'utf8');
      const re = /(?:^|\n)\s*(?:import|export)[\s\S]{0,200}?from\s+'(\.[^']+)'/g;
      const reDyn = /\bimport\(\s*'(\.[^']+)'\s*\)/g;
      let m;      for (const rx of [re, reDyn]) {
        rx.lastIndex = 0;
        while ((m = rx.exec(src))) {
          const spec = m[1];
          const base = path.resolve(path.dirname(p), spec);
          const hit = EXTS.some((x) => fs.existsSync(base + x) && fs.statSync(base + x).isFile());
          if (!hit) bad.push(`${path.relative(ROOT, p)}  ->  ${spec}`);
        }
      }
    }
  }
};
walk(SRC);
console.log(bad.length ? bad.join('\n') : 'all relative imports resolve');
console.log('count', bad.length);
