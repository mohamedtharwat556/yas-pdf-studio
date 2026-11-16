import { deflateSync } from 'node:zlib';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const BLUE = [15, 76, 129];
const WHITE = [255, 255, 255];
const SURFACE = [244, 246, 249];

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (const byte of buffer) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, pixels) {
  return encodePngRect(size, size, pixels);
}

function encodePngRect(width, height, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    pixels.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function readPngSize(file) {
  const header = readFileSync(file).subarray(16, 24);
  return { width: header.readUInt32BE(0), height: header.readUInt32BE(4) };
}

// An ICO is a small directory followed by the images it lists. Windows accepts a PNG payload for an
// entry, so the file stays tiny while still being a valid 256x256 icon.
function encodeIco(size, { padding }) {
  const png = encodePng(size, drawMark(size, { padding }));
  const directory = Buffer.alloc(6 + 16);
  directory.writeUInt16LE(0, 0);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(1, 4);
  directory[6] = size >= 256 ? 0 : size;
  directory[7] = size >= 256 ? 0 : size;
  directory[8] = 0;
  directory[9] = 0;
  directory.writeUInt16LE(1, 10);
  directory.writeUInt16LE(32, 12);
  directory.writeUInt32LE(png.length, 14);
  directory.writeUInt32LE(directory.length, 18);
  return Buffer.concat([directory, png]);
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function drawMark(size, { padding }) {
  const pixels = Buffer.alloc(size * size * 4);
  const inset = Math.round(size * padding);
  const span = size - inset * 2;
  const stroke = span * 0.105;
  const edges = {
    left: [inset + span * 0.2, inset + span * 0.16, inset + span * 0.5, inset + span * 0.52],
    right: [inset + span * 0.8, inset + span * 0.16, inset + span * 0.5, inset + span * 0.52],
    stem: [inset + span * 0.5, inset + span * 0.52, inset + span * 0.5, inset + span * 0.78],
  };
  const barTop = inset + span * 0.84;
  const barBottom = inset + span * 0.92;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const inSquare = x >= inset && y >= inset && x < size - inset && y < size - inset;
      let color = BLUE;
      let alpha = inSquare ? 255 : 0;

      const coverage = Math.max(
        stroke - distanceToSegment(x, y, ...edges.left),
        stroke - distanceToSegment(x, y, ...edges.right),
        stroke - distanceToSegment(x, y, ...edges.stem)
      );
      const inBar = x >= inset + span * 0.14 && x <= inset + span * 0.86 && y >= barTop && y <= barBottom;
      const markStrength = Math.max(coverage / (stroke * 0.55), inBar ? 1 : 0);

      if (markStrength > 0 && inSquare) {
        const strength = Math.min(1, markStrength);
        color = [
          Math.round(BLUE[0] + (WHITE[0] - BLUE[0]) * strength),
          Math.round(BLUE[1] + (WHITE[1] - BLUE[1]) * strength),
          Math.round(BLUE[2] + (WHITE[2] - BLUE[2]) * strength),
        ];
        alpha = 255;
      }

      const offset = (y * size + x) * 4;
      pixels[offset] = color[0];
      pixels[offset + 1] = color[1];
      pixels[offset + 2] = color[2];
      pixels[offset + 3] = alpha;
    }
  }
  return pixels;
}

function svgIcon(size) {
  const inset = Math.round(size * 0.06);
  const span = size - inset * 2;
  const stroke = (span * 0.21).toFixed(1);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect x="${inset}" y="${inset}" width="${span}" height="${span}" rx="${(span * 0.16).toFixed(1)}" fill="rgb(${BLUE.join(',')})"/>
  <g stroke="rgb(${WHITE.join(',')})" stroke-width="${stroke}" stroke-linecap="round" fill="none">
    <path d="M${(inset + span * 0.28).toFixed(1)} ${(inset + span * 0.24).toFixed(1)} L${(inset + span * 0.5).toFixed(1)} ${(inset + span * 0.55).toFixed(1)} L${(inset + span * 0.72).toFixed(1)} ${(inset + span * 0.24).toFixed(1)}"/>
    <path d="M${(inset + span * 0.5).toFixed(1)} ${(inset + span * 0.55).toFixed(1)} L${(inset + span * 0.5).toFixed(1)} ${(inset + span * 0.78).toFixed(1)}"/>
  </g>
</svg>
`;
}

const targets = [
  { file: 'icon-192.png', size: 192, padding: 0.04 },
  { file: 'icon-512.png', size: 512, padding: 0.04 },
  { file: 'icon-512-maskable.png', size: 512, padding: 0.18 },
];

for (const target of targets) {
  writeFileSync(join(outDir, target.file), encodePng(target.size, drawMark(target.size, { padding: target.padding })));
}
writeFileSync(join(outDir, 'icon.svg'), svgIcon(512));
writeFileSync(join(root, 'public', 'favicon.svg'), svgIcon(64));

// electron-builder reads the Windows application icon from its build resources directory. Shipping a
// ready-made .ico there keeps packaging offline: without one it downloads and runs a converter tool.
const buildDir = join(root, 'build');
mkdirSync(buildDir, { recursive: true });
writeFileSync(join(buildDir, 'icon.png'), encodePng(512, drawMark(512, { padding: 0.04 })));
writeFileSync(join(buildDir, 'icon.ico'), encodeIco(256, { padding: 0.04 }));

// The Android launcher keeps the mark on the app's own background rather than cropping the tile art, and
// it hands the launcher one image per density instead of scaling a single file.
const androidRes = join(root, 'android', 'app', 'src', 'main', 'res');

// The Android splash is a full-screen bitmap, so the mark is painted into the middle of the surface colour
// at every orientation and density Capacitor asked for.
function drawSplash(width, height) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    pixels[index * 4] = SURFACE[0];
    pixels[index * 4 + 1] = SURFACE[1];
    pixels[index * 4 + 2] = SURFACE[2];
    pixels[index * 4 + 3] = 255;
  }
  const markSize = Math.round(Math.min(width, height) * 0.22);
  const mark = drawMark(markSize, { padding: 0.04 });
  const offsetX = Math.round((width - markSize) / 2);
  const offsetY = Math.round((height - markSize) / 2);
  for (let y = 0; y < markSize; y += 1) {
    for (let x = 0; x < markSize; x += 1) {
      const source = (y * markSize + x) * 4;
      if (mark[source + 3] === 0) continue;
      const target = ((offsetY + y) * width + offsetX + x) * 4;
      pixels[target] = mark[source];
      pixels[target + 1] = mark[source + 1];
      pixels[target + 2] = mark[source + 2];
      pixels[target + 3] = 255;
    }
  }
  return pixels;
}

if (existsSync(androidRes)) {
  const densities = [
    { name: 'mdpi', legacy: 48, adaptive: 108 },
    { name: 'hdpi', legacy: 72, adaptive: 162 },
    { name: 'xhdpi', legacy: 96, adaptive: 216 },
    { name: 'xxhdpi', legacy: 144, adaptive: 324 },
    { name: 'xxxhdpi', legacy: 192, adaptive: 432 },
  ];
  for (const density of densities) {
    const dir = join(androidRes, `mipmap-${density.name}`);
    mkdirSync(dir, { recursive: true });
    const legacy = encodePng(density.legacy, drawMark(density.legacy, { padding: 0.04 }));
    writeFileSync(join(dir, 'ic_launcher.png'), legacy);
    writeFileSync(join(dir, 'ic_launcher_round.png'), legacy);
    // 108dp canvas with the mark held inside the central 72dp, otherwise a round launcher clips the Y.
    writeFileSync(join(dir, 'ic_launcher_foreground.png'), encodePng(density.adaptive, drawMark(density.adaptive, { padding: 0.17 })));
  }
  writeFileSync(
    join(androidRes, 'values', 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0F4C81</color>\n</resources>\n`
  );
  for (const folder of ['drawable', 'drawable-land-mdpi', 'drawable-land-hdpi', 'drawable-land-xhdpi', 'drawable-land-xxhdpi', 'drawable-land-xxxhdpi', 'drawable-port-mdpi', 'drawable-port-hdpi', 'drawable-port-xhdpi', 'drawable-port-xxhdpi', 'drawable-port-xxxhdpi']) {
    const file = join(androidRes, folder, 'splash.png');
    if (!existsSync(file)) continue;
    const { width, height } = readPngSize(file);
    writeFileSync(file, encodePngRect(width, height, drawSplash(width, height)));
  }
  console.log(`android icons written to ${androidRes}`);
}

console.log(`icons written to ${outDir} and ${buildDir}`);
