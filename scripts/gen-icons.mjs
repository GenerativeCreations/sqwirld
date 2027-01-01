// SQWIRLD PWA icon generator — dependency-free (node stdlib only).
// Draws the SQWIRLD acorn mark and emits the manifest icon set as PNGs plus an
// SVG favicon. Rasterizes with 4x supersampling for smooth edges, then hand-encodes
// PNG (zlib deflate + CRC32 chunks) so there is no image-library dependency.
//
// Run: node scripts/gen-icons.mjs   (writes to public/icons/)
//
// THE MARK: a centered acorn on the game's dark-bark background (--bg #160f08).
//   • nut  — a rounded body in warm amber (--accent-deep #c2861f) with a soft top sheen
//   • cap  — a leaf-green dome (--accent #74af4c) seated over the nut, with a darker brim
//   • stem — a short dark-bark nub on top
// The acorn is sized to ~0.6 of the canvas and centered so it lives well inside the
// maskable safe zone (inner 80%); the full-bleed background makes circle/squircle masks clean.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, '..', 'public', 'icons');

// --- palette (exact landing tokens) ---
const BG = [0x16, 0x0f, 0x08];      // --bg dark bark
const NUT = [0xc2, 0x86, 0x1f];     // --accent-deep amber
const CAP = [0x74, 0xaf, 0x4c];     // --accent leaf green
const CAP_DK = [0x53, 0x82, 0x33];  // darker green brim
const STEM = [0x5a, 0x3d, 0x18];    // dark-bark stem

const mix = (a, b, t) => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

// Colour of the acorn art at normalized coords (u,v) in [0,1], v pointing down.
// Returns [r,g,b] or null for "background here".
function acornColor(u, v) {
  const dx = u - 0.5;

  // stem: short rounded nub at the very top-center
  if (v >= 0.15 && v <= 0.235 && Math.abs(dx) <= 0.028) return STEM;

  // nut body: rounded ellipse, amber, with a soft vertical sheen and a small pointed tip
  const cyN = 0.565, rxN = 0.190, ryN = 0.215;
  const en = (dx / rxN) ** 2 + ((v - cyN) / ryN) ** 2;
  const tip = v > cyN && Math.abs(dx) <= rxN * 0.5 * Math.max(0, 1 - (v - cyN) / (ryN + 0.05)) && v <= cyN + ryN + 0.05;
  let nut = null;
  if (en <= 1 || tip) {
    // top sheen: lighten toward the top of the nut
    const sheen = Math.max(0, (cyN - v) / ryN) * 0.18;
    nut = mix(NUT, [255, 255, 255], sheen);
  }

  // cap: green dome seated over the nut top; drawn on top of the nut
  const cyC = 0.42, rxC = 0.235, ryC = 0.190;
  const ec = (dx / rxC) ** 2 + ((v - cyC) / ryC) ** 2;
  if (ec <= 1 && v <= 0.465) {
    // darker brim along the lower lip so the cap reads as sitting ON the nut
    const brim = v > 0.40 ? Math.min(1, (v - 0.40) / 0.065) : 0;
    return mix(CAP, CAP_DK, brim * 0.85);
  }

  return nut; // may be null (background)
}

// --- rasterize NxN with SS supersampling ---
function render(N, SS = 4) {
  const hi = N * SS;
  const px = Buffer.alloc(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (x * SS + sx + 0.5) / hi;
          const v = (y * SS + sy + 0.5) / hi;
          const c = acornColor(u, v) || BG;
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const n = SS * SS;
      const i = (y * N + x) * 4;
      px[i] = Math.round(r / n);
      px[i + 1] = Math.round(g / n);
      px[i + 2] = Math.round(b / n);
      px[i + 3] = 255; // fully opaque (iOS apple-touch requires no alpha; maskable wants full bleed)
    }
  }
  return px;
}

// --- minimal PNG encoder (RGBA, 8-bit, no interlace) ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePNG(px, N) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // colour type RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  // raw scanlines with filter byte 0 per row
  const raw = Buffer.alloc(N * (N * 4 + 1));
  for (let y = 0; y < N; y++) {
    raw[y * (N * 4 + 1)] = 0;
    px.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// --- SVG favicon (crisp vector acorn, same mark) ---
function svgFavicon() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
  <rect width="100" height="100" rx="22" fill="#160f08"/>
  <rect x="46.5" y="15" width="7" height="10" rx="3" fill="#5a3d18"/>
  <ellipse cx="50" cy="56.5" rx="19" ry="21.5" fill="#c2861f"/>
  <path d="M50 74 Q46 80 50 82 Q54 80 50 74 Z" fill="#c2861f"/>
  <path d="M27 42 A23.5 19 0 0 1 73 42 L73 44 Q50 50 27 44 Z" fill="#74af4c"/>
  <path d="M27 43 Q50 49 73 43 L73 45.5 Q50 51 27 45.5 Z" fill="#538233"/>
</svg>
`;
}

fs.mkdirSync(OUT, { recursive: true });
for (const N of [192, 512, 180]) {
  const px = render(N);
  const name = N === 180 ? 'apple-touch-icon.png' : `icon-${N}.png`;
  fs.writeFileSync(path.join(OUT, name), encodePNG(px, N));
  console.log(`wrote public/icons/${name} (${N}x${N})`);
}
fs.writeFileSync(path.join(OUT, 'favicon.svg'), svgFavicon());
console.log('wrote public/icons/favicon.svg');
