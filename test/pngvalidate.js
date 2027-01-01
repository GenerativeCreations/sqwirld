// WP-3 / HZ-PNG — the security core. A miss in this pipeline is stored XSS = session compromise for
// every viewer, so this exercises every rejection path with REAL bytes: a valid PNG passes and is
// chunk-STRIPPED (ancillary gone, no tail); an SVG/HTML/JPEG renamed .png dies at the magic-byte
// gate (bytes decide, never Content-Type); a 50000²-claim dies at IHDR before any decode
// (decompression bomb); >64KB is refused; a payload after IEND is refused (polyglot); a bad CRC /
// truncated chunk is refused. Plus: the served-file storage refuses a traversal id, and the iconHtml
// render degrades a missing/custom icon to the emoji fallback (never a broken glyph).
// Run: node test/pngvalidate.js
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'png-test-'));

const { validateIconPng, MAX_ICON_BYTES, MAX_ICON_DIM } = await import('../server/pngvalidate.js');
const persistence = await import('../server/persistence.js');
const { iconHtml, itemIconUrl, ICONS } = await import('../shared/itemicon.js');
const { BASES, applyCustomItems } = await import('../shared/items.js');

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } else { console.log(`  ✓ ${msg}`); } };

// --- PNG builders (a real, valid PNG via zlib — the same encoder shape a browser produces) --------
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'latin1');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function ihdr(w, h) { const d = Buffer.alloc(13); d.writeUInt32BE(w, 0); d.writeUInt32BE(h, 4); d[8] = 8; d[9] = 0; d[10] = 0; d[11] = 0; d[12] = 0; return chunk('IHDR', d); } // 8-bit greyscale
function idat(w, h) { return chunk('IDAT', zlib.deflateSync(Buffer.alloc(h * (1 + w)))); } // zero scanlines (filter 0 + pixels)
function makePng(w, h, { extra = [], trailing = null, declW, declH } = {}) {
  let out = Buffer.concat([PNG_SIG, ihdr(declW ?? w, declH ?? h), ...extra, idat(w, h), chunk('IEND', Buffer.alloc(0))]);
  if (trailing) out = Buffer.concat([out, trailing]);
  return out;
}

// --- a valid PNG passes, and comes back chunk-STRIPPED -------------------------------------------
{
  const good = makePng(16, 16);
  const r = validateIconPng(good);
  ok(r.ok && Buffer.isBuffer(r.bytes), 'a valid PNG passes validation');
  ok(r.bytes.subarray(0, 8).equals(PNG_SIG) && r.width === 16 && r.height === 16, 'the stored bytes are a PNG with the reported dimensions');

  const withMeta = makePng(16, 16, { extra: [chunk('tEXt', Buffer.from('Comment\x00hello')), chunk('gAMA', Buffer.from([0, 0, 0, 1]))] });
  ok(withMeta.includes(Buffer.from('tEXt')), 'the source PNG contains a tEXt metadata chunk');
  const rs = validateIconPng(withMeta);
  ok(rs.ok, 'a PNG with ancillary chunks still validates');
  ok(!rs.bytes.includes(Buffer.from('tEXt')) && !rs.bytes.includes(Buffer.from('gAMA')), 'chunk-strip removes ALL ancillary chunks (tEXt + gAMA gone from stored bytes)');
}

// --- SVG / HTML / JPEG renamed .png die at the magic-byte gate (bytes decide, not Content-Type) ---
{
  ok(validateIconPng(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')).ok === false, 'an SVG (the stored-XSS vector) is rejected at magic bytes — SVG is banned by construction');
  ok(validateIconPng(Buffer.from('<!DOCTYPE html><script>alert(1)</script>')).ok === false, 'an HTML file renamed .png is rejected at magic bytes');
  ok(validateIconPng(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46])).ok === false, 'a JPEG (valid image, wrong format) is rejected — a Content-Type:image/png spoof is irrelevant, bytes decide');
  // A PNG signature followed by garbage (no valid IHDR) is still rejected.
  ok(validateIconPng(Buffer.concat([PNG_SIG, Buffer.alloc(40)])).ok === false, 'a PNG signature with a garbage body is rejected at IHDR');
}

// --- the decompression-bomb guard: a tiny file CLAIMING 50000² is rejected at IHDR, pre-decode -----
{
  const bomb = makePng(1, 1, { declW: 50000, declH: 50000 });
  ok(bomb.length < 1000, 'the bomb file is tiny on disk (a ~50KB claim would bloat to GBs on decode)');
  const r = validateIconPng(bomb);
  ok(r.ok === false && /pixels|256/.test(r.reason), `a 50000×50000 claim is rejected at IHDR before any decode (${r.reason})`);
  ok(validateIconPng(makePng(MAX_ICON_DIM + 1, 8)).ok === false, `> ${MAX_ICON_DIM}px wide is rejected`);
  ok(validateIconPng(makePng(MAX_ICON_DIM, MAX_ICON_DIM)).ok === true, `exactly ${MAX_ICON_DIM}×${MAX_ICON_DIM} is accepted`);
}

// --- size cap: > 64KB is refused before anything else -------------------------------------------
{
  const big = Buffer.alloc(MAX_ICON_BYTES + 1); PNG_SIG.copy(big, 0);
  const r = validateIconPng(big);
  ok(r.ok === false && /KB|large/.test(r.reason), `> ${MAX_ICON_BYTES / 1024}KB is rejected on size (${r.reason})`);
}

// --- the polyglot guard: a payload after IEND is refused (not merely stripped) -------------------
{
  const poly = makePng(8, 8, { trailing: Buffer.from('<?php system($_GET[0]); ?>') });
  const r = validateIconPng(poly);
  ok(r.ok === false && /end-of-image|IEND|after/i.test(r.reason), `a payload after IEND is rejected outright (${r.reason})`);
}

// --- integrity: a corrupted chunk CRC / a truncated file are refused -----------------------------
{
  const good = makePng(8, 8);
  const tampered = Buffer.from(good); tampered[tampered.length - 6] ^= 0xff; // flip a byte inside the IEND-area data/crc region
  ok(validateIconPng(tampered).ok === false, 'a byte-flipped PNG fails the chunk CRC check');
  ok(validateIconPng(good.subarray(0, good.length - 8)).ok === false, 'a truncated PNG is rejected');
  ok(validateIconPng(Buffer.alloc(0)).ok === false && validateIconPng(null).ok === false, 'empty / non-buffer input is rejected');
}

// --- served-file storage: the traversal guard + the round-trip -----------------------------------
{
  const good = validateIconPng(makePng(12, 12)).bytes;
  ok(persistence.saveItemIcon('../../etc/passwd', good) === false, 'saveItemIcon refuses a path-traversal id');
  ok(persistence.saveItemIcon('a/b', good) === false, 'saveItemIcon refuses an id with a slash');
  ok(persistence.readItemIcon('../../etc/passwd') === null, 'readItemIcon refuses a path-traversal id');
  ok(persistence.saveItemIcon('custom-1', good) === true, 'saveItemIcon accepts a valid custom id');
  ok(fs.existsSync(path.join(process.env.DATA_DIR, 'itemicons', 'custom-1.png')), 'the icon is written under DATA_DIR/itemicons/');
  ok(Buffer.isBuffer(persistence.readItemIcon('custom-1')), 'readItemIcon returns the stored bytes for a valid id');
  persistence.deleteItemIcon('custom-1');
  ok(persistence.readItemIcon('custom-1') === null, 'deleteItemIcon removes the served file');
}

// --- render: iconHtml routes built-in emoji + custom PNG, with an emoji fallback ------------------
{
  ok(iconHtml({ b: 'twigSword' }) === ICONS.twigSword, 'a built-in with no custom icon renders its emoji/SVG');
  ok(iconHtml({ b: 'ghost' }) === '❓', 'an unknown base renders the ❓ fallback (never a crash)');
  ok(itemIconUrl('custom-1', 3) === '/shared/itemicons/custom-1.png?v=3', 'itemIconUrl is cache-busted by iconV');

  applyCustomItems([{ id: 'custom-1', slot: 'weapon', name: 'Iconned Blade', tier: 1, dmg: 5, spd: 1, iconV: 2, fallbackEmoji: '⚔️' }]);
  const html = iconHtml({ b: 'custom-1' });
  ok(html.includes('<img') && html.includes('src="/shared/itemicons/custom-1.png?v=2"'), 'a custom item with an icon renders a served <img> (cache-busted)');
  // SEC-XSS: the fallback is now driven by a delegated 'error' listener in public/js/ui.js keyed on
  // the class + data-fb (an inline onerror= can't run under the hardened CSP). Assert BOTH halves of
  // that contract: the hook attributes are present, and no inline handler sneaks back in.
  ok(html.includes('class="item-icon-img"') && html.includes('data-fb="⚔️"'), 'the <img> carries the .item-icon-img + data-fb hook the delegated error listener uses (missing icon → emoji, not a broken glyph)');
  ok(!/\son[a-z]+\s*=/i.test(html), 'iconHtml emits NO inline event handler (CSP script-src has no \'unsafe-inline\')');

  // a custom def WITHOUT an uploaded icon falls back to its emoji directly (no <img>).
  applyCustomItems([{ id: 'custom-2', slot: 'weapon', name: 'Plain Blade', tier: 1, dmg: 5, spd: 1, fallbackEmoji: '🗡️' }]);
  ok(iconHtml({ b: 'custom-2' }) === '🗡️', 'a custom item without an uploaded PNG renders its chosen fallback emoji');
  applyCustomItems([]); // reset
}

// --- CX-ART-5: EVERY built-in base resolves to a real glyph ---------------------------------------
// `dawnstone`, `stormfeather`, `boughmarketScroll` and `summitScroll` shipped in BASES with no ICONS
// entry and no fallbackEmoji, so iconHtml handed back ❓ in the inventory, the tooltip, the hotbar
// and the loot list — for, among others, the two summit trophies the whole crown chain pays out.
// Nothing caught it because nothing looked: ❓ is a legitimate answer for an UNKNOWN base (asserted
// above) and there was no assertion that a KNOWN one never reaches it. This is that assertion. It is
// deliberately scoped to built-ins — a custom base is allowed to arrive without an icon and degrade,
// which is the whole point of the fallback chain.
{
  const missing = Object.keys(BASES).filter((b) => iconHtml({ b }) === '❓');
  ok(missing.length === 0, `every built-in BASES key resolves to a non-❓ icon (missing: ${missing.join(', ') || 'none'})`);
  // And the entries are glyphs, not markup that would land raw in innerHTML — the one built-in
  // exception is acornSling's inline SVG, which is authored here and is not user input.
  const stray = Object.entries(ICONS).filter(([k, v]) => k !== 'acornSling' && /[<>]/.test(v));
  ok(stray.length === 0, `ICONS holds emoji, not markup (offenders: ${stray.map(([k]) => k).join(', ') || 'none'})`);
}

if (failures) { console.log(`\nPNGVALIDATE: ${failures} failure(s)`); process.exit(1); }
console.log('\nPNGVALIDATE PASS');
