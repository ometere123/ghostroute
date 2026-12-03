// Generates original placeholder GhostRoute icons (a friendly ghost on warm cream).
// Usage: npm run gen:icons -w apps/web
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const CREAM = [0xff, 0xf8, 0xe7];
const PURPLE = [0x90, 0x61, 0xd9];
const INK = [0x26, 0x32, 0x38];
const WHITE = [0xff, 0xff, 0xff];

// Ghost geometry in unit space (0..1), before scaling for the safe zone.
function inCircle(x, y, cx, cy, r) {
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function inGhost(x, y) {
  if (inCircle(x, y, 0.5, 0.44, 0.27)) return true;
  if (x >= 0.23 && x <= 0.77 && y >= 0.44 && y <= 0.74) return true;
  // three scallops along the hem
  for (const cx of [0.32, 0.5, 0.68]) if (inCircle(x, y, cx, 0.74, 0.09)) return true;
  return false;
}
function colorAt(ux, uy, scale) {
  // map pixel to ghost space; scale < 1 shrinks the ghost toward the centre
  const x = (ux - 0.5) / scale + 0.5;
  const y = (uy - 0.5) / scale + 0.5;
  if (inCircle(x, y, 0.42, 0.44, 0.035) || inCircle(x, y, 0.58, 0.44, 0.035)) return INK;
  if (inCircle(x, y, 0.5, 0.55, 0.04) && y > 0.55) return INK;
  if (inGhost(x, y)) return PURPLE;
  // ink-charcoal outline ring around the ghost via a slightly larger test
  return null;
}

function render(size, scale, fullBleed) {
  const ss = 3; // supersampling for smooth edges
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0; // filter: none
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const ux = (px + (sx + 0.5) / ss) / size;
          const uy = (py + (sy + 0.5) / ss) / size;
          let c = colorAt(ux, uy, scale);
          let alpha = 255;
          if (!c) {
            // background: rounded-square cream tile for "any"; full bleed for maskable
            const inTile = fullBleed || roundedSquare(ux, uy, 0.18);
            c = inTile ? CREAM : WHITE;
            alpha = inTile ? 255 : 0;
          }
          r += c[0] * alpha; g += c[1] * alpha; b += c[2] * alpha; a += alpha;
        }
      }
      const n = ss * ss;
      const o = py * (size * 4 + 1) + 1 + px * 4;
      if (a === 0) {
        raw[o] = raw[o + 1] = raw[o + 2] = raw[o + 3] = 0;
      } else {
        raw[o] = Math.round(r / a);
        raw[o + 1] = Math.round(g / a);
        raw[o + 2] = Math.round(b / a);
        raw[o + 3] = Math.round(a / n);
      }
    }
  }
  return raw;
}

function roundedSquare(x, y, radius) {
  const dx = Math.max(radius - x, x - (1 - radius), 0);
  const dy = Math.max(radius - y, y - (1 - radius), 0);
  return dx * dx + dy * dy <= radius * radius;
}

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, scale, fullBleed) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(render(size, scale, fullBleed))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

writeFileSync(join(outDir, 'icon-192.png'), png(192, 1, false));
writeFileSync(join(outDir, 'icon-512.png'), png(512, 1, false));
writeFileSync(join(outDir, 'icon-maskable-512.png'), png(512, 0.8, true));

writeFileSync(
  join(outDir, 'icon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="GhostRoute ghost">
  <rect width="512" height="512" rx="92" fill="#FFF8E7"/>
  <path d="M118 225a138 138 0 0 1 276 0v154a46 46 0 0 1-92 0 46 46 0 0 1-92 0 46 46 0 0 1-92 0z" fill="#9061D9"/>
  <circle cx="215" cy="225" r="18" fill="#263238"/>
  <circle cx="297" cy="225" r="18" fill="#263238"/>
  <path d="M236 282a20 20 0 0 0 40 0z" fill="#263238"/>
</svg>
`,
);
console.log('Icons written to', outDir);
