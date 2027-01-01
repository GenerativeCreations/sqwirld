// WP-E — the global custom-materials palette editor. Covers: the shared merge/fallback
// (applyCustomMaterials + materialHex/floorHex unknown-id degrade), server sanitization + id
// allocation, deletion-refusal reference scanning, disk round-trip persistence, and the full
// owner-gated handlePaletteEdit add/rename/recolor/delete path against a fake socket.
// Run: node test/palette.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'palette-test-'));

const materials = await import('../shared/materials.js');
const persistence = await import('../server/persistence.js');
const palette = await import('../server/palette.js');
const { S } = await import('../server/state.js');

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } else { console.log(`  ✓ ${msg}`); } };

const { STRUCT_MATERIALS, FLOOR_MATERIALS, STRUCT_BUILTIN_COUNT, FLOOR_BUILTIN_COUNT, materialHex, floorHex, applyCustomMaterials } = materials;
const { sanitizeStore, sanitizeHex, sanitizeLabel, allocId, referencedBy, MAX_CUSTOM_PER_TABLE, _setStore } = palette._internal;

// --- shared merge: custom entries append over built-ins, indexed by id ---------------------
{
  applyCustomMaterials({ floor: [{ id: FLOOR_BUILTIN_COUNT, key: 'lava', label: '🌋 Lava', hex: 0xd83a12 }], struct: [{ id: STRUCT_BUILTIN_COUNT, key: 'glass', label: 'Glass', hex: 0x99ccff }] });
  ok(FLOOR_MATERIALS.length === FLOOR_BUILTIN_COUNT + 1, 'applyCustomMaterials appends a custom floor material');
  ok(STRUCT_MATERIALS.length === STRUCT_BUILTIN_COUNT + 1, 'applyCustomMaterials appends a custom struct material');
  ok(floorHex(FLOOR_BUILTIN_COUNT) === 0xd83a12, 'floorHex resolves a custom floor id to its hex');
  ok(materialHex(STRUCT_BUILTIN_COUNT) === 0x99ccff, 'materialHex resolves a custom struct id to its hex');
  ok(FLOOR_MATERIALS[FLOOR_BUILTIN_COUNT].custom === true, 'a custom entry is tagged custom:true (for the picker ✎ + read-only gate)');
  // built-ins survive untouched
  ok(FLOOR_MATERIALS[0].key === 'default' && STRUCT_MATERIALS[0].key === 'plank', 'built-ins are unchanged by a merge');
  // a merge never overwrites a built-in even if handed a low id
  applyCustomMaterials({ floor: [{ id: 1, label: 'HAX', hex: 0x000000 }] });
  ok(FLOOR_MATERIALS[1].label === '🌿 Grass', 'a custom entry with a built-in id is ignored (built-ins read-only)');
}

// --- unknown-id fallback (the desync-proofing): a stale client never crashes / never black ---
{
  applyCustomMaterials({}); // reset to pristine built-ins
  ok(FLOOR_MATERIALS.length === FLOOR_BUILTIN_COUNT && STRUCT_MATERIALS.length === STRUCT_BUILTIN_COUNT, 'applyCustomMaterials({}) resets to the built-in set (idempotent)');
  const f = floorHex(999);
  const m = materialHex(999);
  ok(typeof f === 'number' && f !== 0x000000, `unknown floor id degrades to a safe non-black color (got ${f.toString(16)})`);
  ok(typeof m === 'number', `unknown struct id degrades to a safe color (got ${m.toString(16)})`);
  ok(floorHex(0) === FLOOR_MATERIALS[0].hex, 'floorHex(0) still returns the id-0 sentinel (callers guard it)');
  ok(materialHex(0) === STRUCT_MATERIALS[0].hex, 'materialHex(0) still returns plank');
}

// --- sanitization -------------------------------------------------------------------------
{
  ok(sanitizeHex('#ff8800') === 0xff8800, 'sanitizeHex parses a #rrggbb string');
  ok(sanitizeHex(0x123456) === 0x123456, 'sanitizeHex passes a number through');
  ok(sanitizeHex(0x1000000 + 0x30) === 0x30, 'sanitizeHex clamps an out-of-range value into 24 bits');
  ok(sanitizeHex('garbage') === 0x888888, 'sanitizeHex falls back for an unparseable value');
  const longLabel = 'x'.repeat(200);
  ok(sanitizeLabel(longLabel, 'fb').length <= 40, 'sanitizeLabel caps length at 40');
  ok(sanitizeLabel('🪨 Stone', 'fb') === '🪨 Stone', 'sanitizeLabel preserves spaces + emoji');
  ok(sanitizeLabel('a'+String.fromCharCode(7)+'bc','fb')==='abc','sanitizeLabel strips control chars');
  ok(sanitizeLabel('   ', 'fallback') === 'fallback', 'sanitizeLabel uses the fallback for an empty result');

  const cleaned = sanitizeStore({
    floor: [
      { id: FLOOR_BUILTIN_COUNT, label: 'ok', hex: 0x111111 },
      { id: 2, label: 'builtin-collision', hex: 0x222222 }, // below builtin range → dropped
      { id: FLOOR_BUILTIN_COUNT, label: 'dupe', hex: 0x333333 }, // duplicate id → dropped
      { id: FLOOR_BUILTIN_COUNT + 1 }, // no label/hex → defaulted, kept
      { label: 'no id' }, // no id → dropped
    ],
    struct: [],
  });
  ok(cleaned.floor.length === 2, 'sanitizeStore drops built-in-range, duplicate and id-less entries');
  ok(cleaned.floor.every((m) => m.id >= FLOOR_BUILTIN_COUNT), 'sanitizeStore keeps only ids at/above the built-in range');

  // cap at MAX_CUSTOM_PER_TABLE
  const many = { floor: [], struct: [] };
  for (let i = 0; i < MAX_CUSTOM_PER_TABLE + 20; i++) many.floor.push({ id: FLOOR_BUILTIN_COUNT + i, label: 'm' + i, hex: 0 });
  ok(sanitizeStore(many).floor.length === MAX_CUSTOM_PER_TABLE, `sanitizeStore caps a table at ${MAX_CUSTOM_PER_TABLE}`);
}

// --- id allocation fills gaps above the built-in range -------------------------------------
{
  _setStore({ floor: [{ id: FLOOR_BUILTIN_COUNT, label: 'a', hex: 0 }, { id: FLOOR_BUILTIN_COUNT + 2, label: 'c', hex: 0 }], struct: [] });
  ok(allocId('floor') === FLOOR_BUILTIN_COUNT + 1, 'allocId fills the lowest free gap above the built-in range');
  ok(allocId('struct') === STRUCT_BUILTIN_COUNT, 'allocId starts a fresh table at the built-in count');
}

// --- deletion-refusal reference scan -------------------------------------------------------
{
  const W = 4, H = 4;
  const dungeon = {
    W, H,
    floorStyle: new Uint8Array(W * H),
    bridgeStyle: new Uint8Array(W * H),
    tileTypes: [{ id: 1, materialId: FLOOR_BUILTIN_COUNT + 5 }],
  };
  dungeon.floorStyle[3] = FLOOR_BUILTIN_COUNT + 1;
  dungeon.bridgeStyle[2] = STRUCT_BUILTIN_COUNT + 1;
  const savedZones = S.zones;
  S.zones = new Map([['testzone', { id: 'testzone', def: { name: 'Test Zone' }, dungeon }]]);
  ok(referencedBy('floor', FLOOR_BUILTIN_COUNT + 1) === 'Test Zone', 'referencedBy finds a floor id painted via floorStyle');
  ok(referencedBy('struct', STRUCT_BUILTIN_COUNT + 1) === 'Test Zone', 'referencedBy finds a struct id painted via bridgeStyle');
  ok(referencedBy('floor', FLOOR_BUILTIN_COUNT + 5) === 'Test Zone', 'referencedBy finds a floor id borrowed by a tile type materialId');
  ok(referencedBy('floor', FLOOR_BUILTIN_COUNT + 99) === null, 'referencedBy returns null for an unpainted id');
  S.zones = savedZones;
}

// --- disk round-trip persistence ------------------------------------------------------------
{
  const wanted = { floor: [{ id: FLOOR_BUILTIN_COUNT, key: 'lava-8', label: '🌋 Lava', hex: 0xd83a12 }], struct: [{ id: STRUCT_BUILTIN_COUNT, key: 'glass-6', label: 'Glass', hex: 0x99ccff }] };
  persistence.saveCustomMaterials(wanted);
  const back = persistence.loadCustomMaterials();
  ok(JSON.stringify(back) === JSON.stringify(wanted), 'saveCustomMaterials → loadCustomMaterials round-trips byte-equal');
  ok(fs.existsSync(path.join(process.env.DATA_DIR, 'materials.json')), 'the store is written to DATA_DIR/materials.json');

  // loadPalette sanitizes + merges the on-disk store over the built-ins
  palette.loadPalette();
  ok(FLOOR_MATERIALS.some((m) => m.id === FLOOR_BUILTIN_COUNT && m.custom), 'loadPalette merges the persisted custom floor material into the live table');
  ok(floorHex(FLOOR_BUILTIN_COUNT) === 0xd83a12, 'loadPalette makes the persisted custom color resolvable');
}

// --- end-to-end owner-gated edits via handlePaletteEdit + a fake socket --------------------
{
  const sent = [];
  const sock = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s) => sent.push(JSON.parse(s)) };
  const owner = { id: 'p-owner', isOwner: true, char: { name: 'QAcorn' } };
  const stranger = { id: 'p-str', isOwner: false, char: { name: 'Rando' } };
  S.sockets.set(owner.id, sock);
  S.sockets.set(stranger.id, sock);
  const savedZones = S.zones;
  S.zones = new Map(); // no zones → nothing references anything (deletion allowed)
  palette._internal._setStore({ floor: [], struct: [] });
  persistence.saveCustomMaterials({ floor: [], struct: [] });

  // non-owner refused
  sent.length = 0;
  palette.handlePaletteEdit(stranger, { action: 'add', table: 'floor', label: 'Nope', hex: 0x111111 });
  ok(sent[0] && sent[0].t === 'palette' && sent[0].ok === false, 'a non-owner add is refused');

  // owner add
  sent.length = 0;
  palette.handlePaletteEdit(owner, { action: 'add', table: 'floor', label: '🔥 Ember', hex: 0xcc4422 });
  const added = palette.getCustomMaterials().floor[0];
  ok(added && added.id === FLOOR_BUILTIN_COUNT && added.label === '🔥 Ember', 'owner add allocates a custom floor id + label');
  ok(sent.some((m) => m.t === 'palette' && m.ok === true), 'owner add replies ok:true');
  ok(FLOOR_MATERIALS.some((m) => m.id === FLOOR_BUILTIN_COUNT && m.label === '🔥 Ember'), 'owner add is merged into the live picker table');
  // it persisted
  ok(persistence.loadCustomMaterials().floor.some((m) => m.id === FLOOR_BUILTIN_COUNT), 'owner add persisted to disk');

  // rename + recolor
  palette.handlePaletteEdit(owner, { action: 'rename', table: 'floor', id: FLOOR_BUILTIN_COUNT, label: 'Cinder' });
  palette.handlePaletteEdit(owner, { action: 'recolor', table: 'floor', id: FLOOR_BUILTIN_COUNT, hex: 0x00ff00 });
  const cur = palette.getCustomMaterials().floor.find((m) => m.id === FLOOR_BUILTIN_COUNT);
  ok(cur.label === 'Cinder' && cur.hex === 0x00ff00, 'owner rename + recolor mutate the entry');
  ok(floorHex(FLOOR_BUILTIN_COUNT) === 0x00ff00, 'a recolor is reflected in the live floorHex lookup');

  // editing a built-in id is refused
  sent.length = 0;
  palette.handlePaletteEdit(owner, { action: 'recolor', table: 'floor', id: 1, hex: 0x000000 });
  ok(sent[0] && sent[0].ok === false, 'editing a built-in id is refused (read-only)');

  // deletion refusal when referenced
  const dungeon = { W: 2, H: 2, floorStyle: new Uint8Array(4) };
  dungeon.floorStyle[0] = FLOOR_BUILTIN_COUNT;
  S.zones = new Map([['z', { id: 'z', def: { name: 'Painted Map' }, dungeon }]]);
  sent.length = 0;
  palette.handlePaletteEdit(owner, { action: 'delete', table: 'floor', id: FLOOR_BUILTIN_COUNT });
  ok(sent[0] && sent[0].ok === false && /Painted Map/.test(sent[0].reason), 'delete is refused while the id is still painted');
  ok(palette.getCustomMaterials().floor.some((m) => m.id === FLOOR_BUILTIN_COUNT), 'the referenced material survives the refused delete');

  // deletion allowed once unreferenced
  S.zones = new Map();
  sent.length = 0;
  palette.handlePaletteEdit(owner, { action: 'delete', table: 'floor', id: FLOOR_BUILTIN_COUNT });
  ok(sent.some((m) => m.ok === true), 'delete succeeds once nothing references the id');
  ok(!palette.getCustomMaterials().floor.some((m) => m.id === FLOOR_BUILTIN_COUNT), 'the material is gone after a successful delete');

  // --- PERF-2: the SERVED json is memoized, not re-stringified per request ---------------------
  // GET /shared/materials-custom.json used to call JSON.stringify(store) on every single
  // unauthenticated request. Object identity is the proof: a re-stringify would necessarily hand
  // back a different object, so `a === b` can only hold if the memo was reused.
  const memoA = palette.getCustomMaterialsJson();
  const memoB = palette.getCustomMaterialsJson();
  ok(memoA === memoB, 'PERF-2: getCustomMaterialsJson returns the SAME memo object on a repeat call (no per-request stringify)');
  ok(typeof memoA.json === 'string' && JSON.parse(memoA.json).floor !== undefined, 'PERF-2: the memo carries the serialized store');
  ok(/^W\/"/.test(memoA.etag), 'PERF-2: …and a weak content ETag, so a repeat visitor can 304 it away');

  sent.length = 0;
  palette.handlePaletteEdit(owner, { action: 'add', table: 'floor', label: 'Memo Test', hex: 0x123456 });
  const memoC = palette.getCustomMaterialsJson();
  ok(memoC !== memoA && memoC.etag !== memoA.etag, 'PERF-2: an owner edit invalidates the memo (fresh object + fresh ETag)');
  ok(JSON.parse(memoC.json).floor.some((m) => m.label === 'Memo Test'), 'PERF-2: the refreshed memo reflects the edit — a stale palette can never be served');
  palette.handlePaletteEdit(owner, { action: 'delete', table: 'floor', id: JSON.parse(memoC.json).floor.find((m) => m.label === 'Memo Test').id });

  S.zones = savedZones;
}

if (failures) { console.log(`\nPALETTE: ${failures} failure(s)`); process.exit(1); }
console.log('\nPALETTE PASS');
