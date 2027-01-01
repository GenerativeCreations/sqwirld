// png8.mjs: an 8-bit RGB or RGBA PNG in, the same picture out with a palette of at most 256 colours. A lit scene with painted
// grass is the worst thing a true-colour PNG can be asked to hold; on a palette it is a third of the size and looks the
// same on a guide card. No dependency, no randomness: the same bytes in give the same bytes out.
import zlib from 'node:zlib';

export function readPng(buf) {
  let at = 8, w = 0, h = 0, ch = 4; const idat = [];
  while (at < buf.length) {
    const n = buf.readUInt32BE(at), type = buf.toString('latin1', at + 4, at + 8), d = buf.subarray(at + 8, at + 8 + n); at += 12 + n;
    if (type === 'IHDR') {
      w = d.readUInt32BE(0); h = d.readUInt32BE(4); ch = { 2: 3, 6: 4 }[d[9]];
      if (d[8] !== 8 || !ch || d[12]) throw new Error('png8 reads 8-bit, non-interlaced RGB and RGBA only');
    } else if (type === 'IDAT') idat.push(d); else if (type === 'IEND') break;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), row = w * ch, px = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)];
    for (let i = 0; i < row; i++) {
      const a = i >= ch ? px[y * row + i - ch] : 0, b = y ? px[(y - 1) * row + i] : 0, c = y && i >= ch ? px[(y - 1) * row + i - ch] : 0;
      let p = 0; if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * row + i] = raw[y * (row + 1) + 1 + i] + p;
    }
  }
  return { w, h, ch, px };
}
const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function chunk(type, data) {
  const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
  let c = 0xffffffff; for (let i = 4; i < 8 + data.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8);
  b.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + data.length); return b;
}
// Median cut over the colours at 5 bits a channel: split the box that holds the most spread-out pixels until there are enough.
export function palettize(buf, colours = 256) {
  const { w, h, ch, px } = readPng(buf), n = w * h, cells = new Map();
  for (let i = 0; i < n; i++) {
    const r = px[i * ch], g = px[i * ch + 1], b = px[i * ch + 2], k = (r >> 3) << 10 | (g >> 3) << 5 | b >> 3; let c = cells.get(k);
    if (!c) cells.set(k, c = { k, n: 0, s: [0, 0, 0] }); c.n++; c.s[0] += r; c.s[1] += g; c.s[2] += b;
  }
  const box = (list) => { let best = -1, axis = 0, count = 0; for (const c of list) count += c.n;
    for (let a = 0; a < 3; a++) { let m = 0, v = 0; for (const c of list) m += c.s[a]; m /= count; for (const c of list) v += c.n * (c.s[a] / c.n - m) ** 2; if (v > best) { best = v; axis = a; } }
    return { list, axis, count, spread: list.length > 1 ? best : -1 }; };
  const boxes = [box([...cells.values()].sort((a, b) => a.k - b.k))];
  while (boxes.length < colours) {
    let at = 0; for (let i = 1; i < boxes.length; i++) if (boxes[i].spread > boxes[at].spread) at = i;
    const B = boxes[at]; if (B.spread <= 0) break;
    const list = [...B.list].sort((p, q) => p.s[B.axis] / p.n - q.s[B.axis] / q.n || p.k - q.k); let mean = 0; for (const c of list) mean += c.s[B.axis]; mean /= B.count;
    let cut = list.findIndex((c) => c.s[B.axis] / c.n > mean); if (cut < 1) cut = list.length >> 1;
    boxes.splice(at, 1, box(list.slice(0, cut)), box(list.slice(cut)));
  }
  const pal = Buffer.alloc(boxes.length * 3), of = new Map();
  boxes.forEach((B, i) => { for (let a = 0; a < 3; a++) { let m = 0; for (const c of B.list) m += c.s[a]; pal[i * 3 + a] = Math.round(m / B.count); } for (const c of B.list) of.set(c.k, i); });
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * ch; raw[y * (w + 1) + 1 + x] = of.get((px[i] >> 3) << 10 | (px[i + 1] >> 3) << 5 | px[i + 2] >> 3); }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 3;
  return Buffer.concat([buf.subarray(0, 8), chunk('IHDR', head), chunk('PLTE', pal), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
