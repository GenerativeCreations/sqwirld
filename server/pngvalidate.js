// WP-3 / HZ-PNG — the security-critical PNG validator. The one axis with no precedent in the
// codebase: untrusted BINARY from the network. Owner-gating is necessary but NOT sufficient (a
// compromised owner session, or a polyglot file that is a valid image AND a valid script), so this
// trusts BYTES ONLY — never Content-Type, never the filename/extension — and emits an INERT raster
// with only the safe chunks kept.
//
// The pipeline (each layer maps to a real attack; a miss here is stored XSS = session compromise for
// every viewer, not a mere bug):
//   1. size cap (64KB decoded)                          — bounds the store + the wire
//   2. PNG magic bytes (89 50 4E 47 0D 0A 1A 0A)        — SVG/HTML/any non-PNG dies here (SVG banned
//                                                          by construction: it never passes this gate)
//   3. IHDR dimensions ≤ 256×256, > 0                   — the decompression-bomb guard (a 50KB file can
//                                                          CLAIM 50000² and bloat to GBs on decode) —
//                                                          caught BEFORE any decode
//   4. bit-depth / colour-type sanity                   — reject a malformed IHDR
//   5. chunk-strip: walk len/type/data/CRC32, verify    — keep ONLY {IHDR,PLTE,tRNS,IDAT,IEND}; drop
//      every CRC, keep the safe critical/renderable        all ancillary (tEXt/zTXt/iTXt/eXIf/…) so
//      chunks, REJECT any byte after IEND                   metadata + polyglot tails are gone, and a
//                                                           trailing payload after IEND is refused
// No image-library dependency — pure byte walking + a CRC32 table. Returns { ok:true, bytes:<clean
// re-serialized PNG Buffer> } or { ok:false, reason:<player-facing string> }.

export const MAX_ICON_BYTES = 64 * 1024;   // 64KB decoded cap
export const MAX_ICON_DIM = 256;           // 256×256 ceiling (the decompression-bomb guard)
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Critical + the two renderable ancillary chunks a legit icon needs. Everything else is dropped.
const KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);

// Standard PNG CRC-32 (poly 0xEDB88320) over [type||data]. Table built once.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf, start, end) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Valid (colourType → allowed bitDepths) per the PNG spec — the ④ sanity check.
const BITDEPTHS = {
  0: [1, 2, 4, 8, 16], // greyscale
  2: [8, 16],          // truecolour
  3: [1, 2, 4, 8],     // indexed (needs PLTE)
  4: [8, 16],          // greyscale + alpha
  6: [8, 16],          // truecolour + alpha
};

export function validateIconPng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return { ok: false, reason: 'No image data.' };
  // 1. size cap — reject the decompression-bomb-by-filesize + bound the store/wire.
  if (buf.length > MAX_ICON_BYTES) return { ok: false, reason: `Icon too large — keep it under ${Math.floor(MAX_ICON_BYTES / 1024)}KB.` };
  // Need at least the signature + a full IHDR (8 + 4 len + 4 type + 13 data + 4 crc = 33).
  if (buf.length < 33) return { ok: false, reason: 'Not a valid PNG.' };
  // 2. magic bytes — the SVG/HTML/polyglot gate. Content-Type + filename are IGNORED by design.
  if (!buf.subarray(0, 8).equals(PNG_SIG)) return { ok: false, reason: 'Only PNG images are allowed (bytes are not a PNG).' };

  // 3/4. IHDR must be the first chunk: length 13, type 'IHDR', dims ≤ 256², valid depth/colour.
  if (buf.readUInt32BE(8) !== 13 || buf.toString('latin1', 12, 16) !== 'IHDR') return { ok: false, reason: 'Malformed PNG (bad IHDR).' };
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width <= 0 || height <= 0 || width > MAX_ICON_DIM || height > MAX_ICON_DIM) {
    return { ok: false, reason: `Icon must be ${MAX_ICON_DIM}×${MAX_ICON_DIM} pixels or smaller.` };
  }
  const bitDepth = buf[24];
  const colourType = buf[25];
  const compression = buf[26];
  const filter = buf[27];
  const interlace = buf[28];
  if (!BITDEPTHS[colourType] || !BITDEPTHS[colourType].includes(bitDepth) || compression !== 0 || filter !== 0 || interlace > 1) {
    return { ok: false, reason: 'Unsupported PNG format.' };
  }

  // 5. Walk chunks: verify each CRC, keep only the safe set, reject any byte AFTER IEND (polyglot
  // tail). Every length/offset is bounds-checked so a hostile length can never read past the buffer.
  const kept = [PNG_SIG];
  let off = 8;
  let sawIEND = false;
  let sawIDAT = false;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    if (len > MAX_ICON_BYTES) return { ok: false, reason: 'Malformed PNG (chunk length).' };
    const dataStart = off + 8;
    const crcStart = dataStart + len;
    const chunkEnd = crcStart + 4;
    if (chunkEnd > buf.length) return { ok: false, reason: 'Malformed PNG (truncated chunk).' };
    const type = buf.toString('latin1', off + 4, off + 8);
    const wantCrc = buf.readUInt32BE(crcStart);
    if (crc32(buf, off + 4, crcStart) !== wantCrc) return { ok: false, reason: 'Malformed PNG (bad chunk checksum).' };
    if (KEEP.has(type)) kept.push(buf.subarray(off, chunkEnd)); // copy the verified chunk verbatim
    if (type === 'IDAT') sawIDAT = true;
    if (type === 'IEND') {
      sawIEND = true;
      // The polyglot guard: NOTHING may follow IEND. A trailing payload (a PHP/HTML tail on an
      // otherwise-valid PNG) is refused outright rather than merely stripped.
      if (chunkEnd !== buf.length) return { ok: false, reason: 'Malformed PNG (data after end-of-image).' };
      break;
    }
    off = chunkEnd;
  }
  if (!sawIEND) return { ok: false, reason: 'Malformed PNG (no end-of-image marker).' };
  if (!sawIDAT) return { ok: false, reason: 'Malformed PNG (no image data).' };

  // Re-serialize the signature + kept chunks — the stored PNG is now metadata-free and tail-free.
  return { ok: true, bytes: Buffer.concat(kept), width, height };
}
