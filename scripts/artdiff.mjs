#!/usr/bin/env node
// artdiff.mjs — per-pixel comparison of two PNGs for the art quality loop.
//
// Usage:
//   node scripts/artdiff.mjs <a.png> <b.png> [--out diff.png]
//
// Prints the changed-pixel count (pixels differing in ANY channel after decode) and the
// percentage of the frame. With --out, writes a visualization PNG: unchanged pixels
// dimmed to 25 % grey luma, changed pixels solid red.
//
// Exit codes: 0 = pixel-identical, 1 = pixels differ, 2 = error (unreadable /
// unsupported / dimension mismatch).
//
// Dependency-free: decodes PNG with node:zlib (8-bit greyscale/RGB/palette/GA/RGBA,
// non-interlaced — everything Chrome's toDataURL and this repo's tooling emit).

import fs from 'node:fs';
import zlib from 'node:zlib';

function die(msg) { console.error('artdiff: ' + msg); process.exit(2); }

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outFile = outIdx >= 0 ? args[outIdx + 1] : null;
if (outIdx >= 0) args.splice(outIdx, 2);
const [fileA, fileB] = args;
if (!fileA || !fileB) die('usage: node scripts/artdiff.mjs <a.png> <b.png> [--out diff.png]');

// ── Minimal PNG decode → { w, h, rgba: Uint8Array } ────────────────────────────────────
function decodePng(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) die(file + ': not a PNG');
  let pos = 8;
  let w = 0, h = 0, bitDepth = 0, colorType = 0, interlace = 0;
  let palette = null, trns = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!w || !h) die(file + ': no IHDR');
  if (bitDepth !== 8) die(file + ': unsupported bit depth ' + bitDepth + ' (only 8)');
  if (interlace !== 0) die(file + ': interlaced PNGs unsupported');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) die(file + ': unsupported color type ' + colorType);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  if (raw.length < (stride + 1) * h) die(file + ': truncated image data');

  // Un-filter scanlines (filters 0–4 per the PNG spec).
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = y * stride, prev = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[out + x - channels] : 0; // left
      const b = y > 0 ? px[prev + x] : 0;                   // up
      const c = x >= channels && y > 0 ? px[prev + x - channels] : 0; // up-left
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) { // Paeth
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) die(file + ': bad filter ' + filter);
      px[out + x] = v & 255;
    }
  }

  // Expand to RGBA.
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const s = i * channels, d = i * 4;
    if (colorType === 0) { rgba[d] = rgba[d + 1] = rgba[d + 2] = px[s]; rgba[d + 3] = 255; }
    else if (colorType === 2) { rgba[d] = px[s]; rgba[d + 1] = px[s + 1]; rgba[d + 2] = px[s + 2]; rgba[d + 3] = 255; }
    else if (colorType === 3) {
      const pi = px[s] * 3;
      rgba[d] = palette[pi]; rgba[d + 1] = palette[pi + 1]; rgba[d + 2] = palette[pi + 2];
      rgba[d + 3] = trns && px[s] < trns.length ? trns[px[s]] : 255;
    } else if (colorType === 4) { rgba[d] = rgba[d + 1] = rgba[d + 2] = px[s]; rgba[d + 3] = px[s + 1]; }
    else { rgba[d] = px[s]; rgba[d + 1] = px[s + 1]; rgba[d + 2] = px[s + 2]; rgba[d + 3] = px[s + 3]; }
  }
  return { w, h, rgba };
}

// ── Minimal PNG encode (RGB, filter 0) for the --out visualization. ────────────────────
function encodePng(w, h, rgb) {
  const crcTable = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c;
  }
  const crc = (buf) => {
    let c = -1;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── Compare. ───────────────────────────────────────────────────────────────────────────
const A = decodePng(fileA);
const B = decodePng(fileB);
if (A.w !== B.w || A.h !== B.h) die(`dimension mismatch: ${A.w}x${A.h} vs ${B.w}x${B.h}`);

const n = A.w * A.h;
let changed = 0;
const vis = outFile ? Buffer.alloc(n * 3) : null;
for (let i = 0; i < n; i++) {
  const d = i * 4;
  const same = A.rgba[d] === B.rgba[d] && A.rgba[d + 1] === B.rgba[d + 1]
    && A.rgba[d + 2] === B.rgba[d + 2] && A.rgba[d + 3] === B.rgba[d + 3];
  if (!same) changed++;
  if (vis) {
    if (same) {
      const grey = Math.round((0.2126 * A.rgba[d] + 0.7152 * A.rgba[d + 1] + 0.0722 * A.rgba[d + 2]) * 0.25);
      vis[i * 3] = vis[i * 3 + 1] = vis[i * 3 + 2] = grey;
    } else { vis[i * 3] = 255; vis[i * 3 + 1] = 32; vis[i * 3 + 2] = 32; }
  }
}
if (vis) fs.writeFileSync(outFile, encodePng(A.w, A.h, vis));

const pct = ((changed / n) * 100).toFixed(3);
console.log(`${changed} of ${n} pixels changed (${pct}%) ${A.w}x${A.h}`);
process.exit(changed === 0 ? 0 : 1);
