// WP-3 — the global custom-OBJECT store (server/assets.js), the custom-materials twin carrying
// assetspec payloads. Covers: sanitize-on-store (every spec through sanitizeAssetSpec) + id
// allocation, the delete-refusal reference scan against placed {kind:'custom',assetId} props, disk
// round-trip persistence, the owner-gated add/rename/delete path with name moderation, and that a
// stamped prop record round-trips byte-stable through levelformat (no LEVEL_FORMAT_VERSION bump).
// Run: node test/assets.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'assets-test-'));

const persistence = await import('../server/persistence.js');
const assets = await import('../server/assets.js');
const { S } = await import('../server/state.js');
const { validateAssetSpec } = await import('../shared/assetspec.js');
const { serializeDungeon, deserializeDungeon, stringifyLevel } = await import('../shared/levelformat.js');

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } else { console.log(`  ✓ ${msg}`); } };

const { sanitizeStore, allocId, referencedBy, MAX_CUSTOM_ASSETS, _setStore } = assets._internal;
const specOf = (parts) => ({ name: 'x', parts });
const boxPart = { prim: 'box', pos: [0, 0, 0], size: [1, 1, 1], rot: [0, 0, 0], color: '#aabbcc' };

// --- sanitize-on-store: every stored spec passes sanitizeAssetSpec; malformed → safe box ---------
{
  const cleaned = sanitizeStore([
    { id: 0, name: 'good', spec: specOf([boxPart]) },
    { id: 1, name: 'evilprim', spec: specOf([{ prim: 'banana' }]) }, // bad prim dropped → safe fallback box
    { id: 1, name: 'dupe', spec: specOf([boxPart]) },                // duplicate id → dropped
    { id: -3, name: 'neg', spec: specOf([boxPart]) },                // negative id → dropped
    { name: 'no id', spec: specOf([boxPart]) },                      // id-less → dropped
    { id: 2 },                                                       // no spec → sanitizes to safe box
  ]);
  ok(cleaned.length === 3, 'sanitizeStore drops duplicate / negative / id-less entries (kept 3)');
  ok(cleaned.every((a) => validateAssetSpec(a.spec).ok), 'every stored spec is a valid (sanitized) assetspec');
  ok(cleaned.find((a) => a.id === 1).spec.parts.length === 1, 'a spec with only a bad prim sanitizes to the safe single box');
  ok(cleaned.find((a) => a.id === 2).spec.parts.length >= 1, 'a spec-less entry sanitizes to a safe box (never throws)');
  ok(cleaned.every((a) => typeof a.key === 'string' && a.key), 'every entry gets a key');

  // cap
  const many = [];
  for (let i = 0; i < MAX_CUSTOM_ASSETS + 10; i++) many.push({ id: i, name: 'm' + i, spec: specOf([boxPart]) });
  ok(sanitizeStore(many).length === MAX_CUSTOM_ASSETS, `sanitizeStore caps the store at ${MAX_CUSTOM_ASSETS}`);
}

// --- id allocation fills gaps -------------------------------------------------------------------
{
  _setStore([{ id: 0, name: 'a', spec: specOf([boxPart]) }, { id: 2, name: 'c', spec: specOf([boxPart]) }]);
  ok(allocId() === 1, 'allocId fills the lowest free gap');
  _setStore([]);
  ok(allocId() === 0, 'allocId starts a fresh store at 0');
}

// --- delete-refusal reference scan against placed stamps ----------------------------------------
{
  const savedZones = S.zones;
  S.zones = new Map([['z', { id: 'z', def: { name: 'Stamped Map' }, dungeon: { props: [{ id: 'p1', kind: 'custom', assetId: 7, tx: 1, ty: 1 }, { id: 'p2', kind: 'tree', tx: 2, ty: 2 }] } }]]);
  ok(referencedBy(7) === 'Stamped Map', 'referencedBy finds a placed {kind:custom,assetId} stamp');
  ok(referencedBy(99) === null, 'referencedBy returns null for an unplaced object id');
  S.zones = savedZones;
}

// --- disk round-trip ----------------------------------------------------------------------------
{
  const wanted = [{ id: 0, key: 'lamp-0', name: 'Lamp', spec: { v: 1, name: 'Lamp', parts: [boxPart] } }];
  persistence.saveCustomAssets(wanted);
  const back = persistence.loadCustomAssets();
  ok(JSON.stringify(back) === JSON.stringify(wanted), 'saveCustomAssets → loadCustomAssets round-trips byte-equal');
  ok(fs.existsSync(path.join(process.env.DATA_DIR, 'assets.json')), 'the store is written to DATA_DIR/assets.json');
  assets.loadAssets();
  ok(assets.getCustomAssets().some((a) => a.id === 0 && a.name === 'Lamp'), 'loadAssets sanitizes + loads the persisted store');
}

// --- end-to-end owner-gated edits via handleAssetEdit + a fake socket ---------------------------
{
  const sent = [];
  const sock = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s) => sent.push(JSON.parse(s)) };
  const owner = { id: 'p-owner', isOwner: true };
  const stranger = { id: 'p-str', isOwner: false };
  S.sockets.set(owner.id, sock);
  S.sockets.set(stranger.id, sock);
  const savedZones = S.zones;
  S.zones = new Map();
  _setStore([]);
  persistence.saveCustomAssets([]);

  // non-owner refused
  sent.length = 0;
  assets.handleAssetEdit(stranger, { action: 'add', name: 'Nope', spec: specOf([boxPart]) });
  ok(sent[0] && sent[0].t === 'assets' && sent[0].ok === false, 'a non-owner save is refused');

  // owner add — sanitized + persisted + id allocated
  sent.length = 0;
  assets.handleAssetEdit(owner, { action: 'add', name: 'Bench', spec: specOf([boxPart, { prim: 'evil' }]) });
  const added = assets.getCustomAssets()[0];
  ok(added && added.id === 0 && added.name === 'Bench', 'owner add allocates id 0 + keeps the name');
  ok(validateAssetSpec(added.spec).ok && added.spec.parts.length === 1, 'the stored spec is sanitized (the bad prim dropped)');
  ok(sent.some((m) => m.t === 'assets' && m.ok === true), 'owner add replies ok:true');
  ok(persistence.loadCustomAssets().some((a) => a.id === 0), 'owner add persisted to disk');

  // a rude name is refused (moderation gate)
  sent.length = 0;
  assets.handleAssetEdit(owner, { action: 'add', name: 'shit', spec: specOf([boxPart]) });
  ok(sent[0] && sent[0].ok === false, 'a name that fails moderation is refused');
  ok(assets.getCustomAssets().length === 1, 'the refused save did not add an entry');

  // rename
  assets.handleAssetEdit(owner, { action: 'rename', id: 0, name: 'Park Bench' });
  ok(assets.getCustomAssets()[0].name === 'Park Bench', 'owner rename mutates the entry');

  // delete refused while placed
  S.zones = new Map([['z', { id: 'z', def: { name: 'In-Use Map' }, dungeon: { props: [{ id: 'p', kind: 'custom', assetId: 0, tx: 0, ty: 0 }] } }]]);
  sent.length = 0;
  assets.handleAssetEdit(owner, { action: 'delete', id: 0 });
  ok(sent[0] && sent[0].ok === false && /In-Use Map/.test(sent[0].reason), 'delete is refused while the object is still placed');
  ok(assets.getCustomAssets().some((a) => a.id === 0), 'the referenced object survives the refused delete');

  // delete allowed once unplaced
  S.zones = new Map();
  sent.length = 0;
  assets.handleAssetEdit(owner, { action: 'delete', id: 0 });
  ok(sent.some((m) => m.ok === true), 'delete succeeds once nothing places the object');
  ok(!assets.getCustomAssets().some((a) => a.id === 0), 'the object is gone after a successful delete');

  // --- PERF-2: the SERVED json is memoized, not re-stringified per request ---------------------
  // Same proof as palette.js: OBJECT IDENTITY. GET /shared/assets-custom.json used to run
  // JSON.stringify over the whole store on every unauthenticated request — a re-stringify could
  // not possibly return the same object, so `a === b` can only hold if the memo was reused.
  const memoA = assets.getCustomAssetsJson();
  ok(memoA === assets.getCustomAssetsJson(), 'PERF-2: getCustomAssetsJson returns the SAME memo object on a repeat call (no per-request stringify)');
  ok(Array.isArray(JSON.parse(memoA.json)) && /^W\/"/.test(memoA.etag), 'PERF-2: the memo carries the serialized store + a weak content ETag');
  sent.length = 0;
  assets.handleAssetEdit(owner, { action: 'add', name: 'Memo Stamp', spec: specOf([boxPart]) });
  const memoB = assets.getCustomAssetsJson();
  ok(memoB !== memoA && memoB.etag !== memoA.etag, 'PERF-2: an owner edit invalidates the memo (fresh object + fresh ETag)');
  ok(JSON.parse(memoB.json).some((a) => a.name === 'Memo Stamp'), 'PERF-2: the refreshed memo reflects the edit — a stale store can never be served');

  S.zones = savedZones;
}

// --- a stamped prop record round-trips byte-stable through levelformat (no format bump) ---------
{
  const dungeon = deserializeDungeon({
    id: 'z', W: 4, H: 4, tiles: ['0,4', '0,4', '0,4', '0,4'],
    spawn: { tx: 1, ty: 1 }, rooms: [], exits: [], pois: {},
    props: [{ id: 'p1', kind: 'custom', assetId: 3, tx: 2, ty: 2, rot: 0, scale: 1 }],
  });
  const once = stringifyLevel(serializeDungeon(dungeon));
  const twice = stringifyLevel(serializeDungeon(deserializeDungeon(JSON.parse(once))));
  ok(once === twice, 'a {kind:custom,assetId} stamp serializes byte-stably (verbatim props path)');
  const round = JSON.parse(once).props[0];
  ok(round.kind === 'custom' && round.assetId === 3, 'the assetId survives the round-trip verbatim');
}

if (failures) { console.log(`\nASSETS: ${failures} failure(s)`); process.exit(1); }
console.log('\nASSETS PASS');
