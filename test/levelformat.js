// Level (de)serialization + baked-loader invariants:
//  - round-trip: generateZone -> serialize -> deserialize reconstructs the dungeon
//  - byte-stability: serialize(deserialize(serialize(d))) is identical bytes (so
//    bake -> commit -> re-bake yields zero git diff)
//  - reachability preserved across the round-trip
//  - loader-equivalence: empty registry === legacy generators; a registered baked
//    level reproduces the original dungeon; clearing restores legacy behavior
// Run: node test/levelformat.js
import {
  generateZone, ZONE_DEFS, registerBakedLevel, clearBakedLevels, hasBakedLevel,
} from '../shared/dungeon.js';
import { serializeDungeon, deserializeDungeon, stringifyLevel } from '../shared/levelformat.js';
import { checkZoneReachable, checkSaveGate } from '../shared/reachability.js';

let failures = 0;
const fail = (msg) => { console.log(`  ✗ ${msg}`); failures++; };

function typedEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
const jsonEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const SEEDS = [12345, 2026];

for (const worldSeed of SEEDS) {
  console.log(`world seed ${worldSeed}:`);
  for (const zoneId of Object.keys(ZONE_DEFS)) {
    clearBakedLevels();
    const d = generateZone(zoneId, worldSeed);

    // round-trip through the on-disk string form
    const onDisk = stringifyLevel(serializeDungeon(d));
    const d2 = deserializeDungeon(JSON.parse(onDisk));

    if (d.W !== d2.W || d.H !== d2.H) fail(`${zoneId}: W/H mismatch`);
    if (!typedEqual(d.tiles, d2.tiles)) fail(`${zoneId}: tiles differ after round-trip`);
    if (!typedEqual(d.heights, d2.heights)) fail(`${zoneId}: heights differ after round-trip`);
    if (!typedEqual(d.bridges, d2.bridges)) fail(`${zoneId}: bridges differ after round-trip`);
    if (!jsonEqual(d.spawn, d2.spawn)) fail(`${zoneId}: spawn differs`);
    if (!jsonEqual(d.exits, d2.exits)) fail(`${zoneId}: exits differ`);
    if (!jsonEqual(d.pois, d2.pois)) fail(`${zoneId}: pois differ`);
    if (!jsonEqual(d.rooms || [], d2.rooms || [])) fail(`${zoneId}: rooms differ`);

    // byte-stability: re-serializing the deserialized dungeon is identical bytes
    const onDisk2 = stringifyLevel(serializeDungeon(d2));
    if (onDisk !== onDisk2) fail(`${zoneId}: not byte-stable across round-trip`);

    // reachability is preserved (and the original is actually beatable)
    // (feat/trees-into-crown: the climb-aware save gate, as test/flows.js holds it. A crown tree's
    // boughs are decks only a climb reaches, so the walker alone may fall short on decks, ramps and
    // floor share, never on a door or a marker.)
    const r1 = checkZoneReachable(d);
    const r2 = checkZoneReachable(d2);
    const g1 = checkSaveGate(d, { full: true });
    const g2 = checkSaveGate(d2, { full: true });
    if (!g1.ok) fail(`${zoneId}: generated zone fails the save gate (${g1.failures.map((f) => f.kind)})`);
    const walkMiss = r1.failures.filter((f) => f.kind !== 'deck' && f.kind !== 'ramp' && f.kind !== 'floor');
    if (walkMiss.length) fail(`${zoneId}: the walker misses a door or marker (${walkMiss.map((f) => f.kind)})`);
    if (r1.ok !== r2.ok || r1.pct !== r2.pct || g1.ok !== g2.ok) fail(`${zoneId}: reachability changed across round-trip`);

    // loader-equivalence: a registered baked level reproduces the original dungeon
    registerBakedLevel(zoneId, JSON.parse(onDisk));
    if (!hasBakedLevel(zoneId)) fail(`${zoneId}: registerBakedLevel did not register`);
    const dBaked = generateZone(zoneId, worldSeed);
    if (!typedEqual(d.tiles, dBaked.tiles)) fail(`${zoneId}: baked tiles differ from generated`);
    if (!typedEqual(d.heights, dBaked.heights)) fail(`${zoneId}: baked heights differ`);
    if (!typedEqual(d.bridges, dBaked.bridges)) fail(`${zoneId}: baked bridges differ`);
    if (!jsonEqual(d.exits, dBaked.exits)) fail(`${zoneId}: baked exits differ`);
    if (!jsonEqual(d.pois, dBaked.pois)) fail(`${zoneId}: baked pois differ`);
    if (dBaked.id !== zoneId || !dBaked.def) fail(`${zoneId}: baked clone not re-tagged (id/def)`);
    clearBakedLevels();
  }
}

// verbatim-contract round-trip (W6-B WP-C): an optional prop.elev and a custom pois.npcs entry
// must survive serialize → deserialize unchanged (they ride the deep-cloned props/pois with
// no format bump). Locks the contract WP-C (elev) and WP-F (custom NPC) both depend on.
{
  const d = generateZone('meadow', 4242);
  d.props = [{ id: 'px', kind: 'lamp', tx: 5, ty: 5, rot: 0, scale: 1, elev: 6.25 }];
  d.pois = { ...(d.pois || {}), npcs: { ...((d.pois && d.pois.npcs) || {}), yarnly: { tx: 7, ty: 8, custom: { name: 'Yarnly', title: 'the Weaver', look: { fur: 3, scarf: 1 }, idle: 'Mind the thread.', kind: 'townsfolk' } } } };
  // WP-5B: an authored loot anchor (pois.loot list) must round-trip verbatim too — the pois passthrough
  // is what lets the custom-item loot injection ride in the draft with no LEVEL_FORMAT bump.
  d.pois.loot = [{ tx: 9, ty: 10, item: { b: 'custom-3', r: 2 } }];
  const d2 = deserializeDungeon(JSON.parse(stringifyLevel(serializeDungeon(d))));
  if (!jsonEqual(d.props, d2.props)) fail('prop.elev does not round-trip verbatim');
  if (!jsonEqual(d.pois, d2.pois)) fail('custom pois.npcs / pois.loot entry does not round-trip verbatim');
  if (d2.props[0].elev !== 6.25) fail('prop.elev value lost across round-trip');
  if (!d2.pois.npcs.yarnly.custom || d2.pois.npcs.yarnly.custom.name !== 'Yarnly') fail('custom NPC def lost across round-trip');
  if (!d2.pois.loot || d2.pois.loot[0].item.b !== 'custom-3') fail('pois.loot anchor lost across round-trip');
}

// Authored spawn ANCHORS (pois.spawns): the editor's enemy/node/chest anchors ride the
// deep-cloned pois verbatim (no format bump), so they must round-trip exactly and byte-stable.
{
  const d = generateZone('meadow', 4242);
  d.pois = { ...(d.pois || {}), spawns: [
    { id: 'dummy0', kind: 'enemy', type: 'dummy', tx: 9, ty: 9 },
    { id: 's1', kind: 'enemy', type: 'fieldmouse', tx: 12, ty: 14 },
    { id: 's2', kind: 'node', type: 'berrybush', tx: 20, ty: 21 },
    { id: 's3', kind: 'chest', type: 'chest', tx: 22, ty: 22, tier: 3 },
  ] };
  const onDisk = stringifyLevel(serializeDungeon(d));
  const d2 = deserializeDungeon(JSON.parse(onDisk));
  if (!jsonEqual(d.pois, d2.pois)) fail('pois.spawns anchors do not round-trip verbatim');
  if (!Array.isArray(d2.pois.spawns) || d2.pois.spawns.length !== 4) fail('pois.spawns lost across round-trip');
  if (d2.pois.spawns[0].type !== 'dummy' || d2.pois.spawns[3].tier !== 3) fail('pois.spawns fields lost across round-trip');
  const onDisk2 = stringifyLevel(serializeDungeon(d2));
  if (onDisk !== onDisk2) fail('a level with pois.spawns is not byte-stable');
  // a zone with no spawns serializes no spawns key (stay sparse)
  const plain = generateZone('cellar', 4242);
  delete plain.pois.spawns;
  if (serializeDungeon(plain).pois.spawns !== undefined && (serializeDungeon(plain).pois.spawns || []).length) fail('a zone with no anchors should not carry a spawns key');
}

// WP-F: an author-defined custom NPC (pois.npcs[k].custom) and a prop ride in the level
// JSON VERBATIM (deep-cloned pois/props), so they must round-trip exactly and stay
// byte-stable — this is what locks the "no PROTO/format bump" contract for custom NPCs.
{
  clearBakedLevels();
  const d = generateZone('drey', 12345);
  d.pois = d.pois || {};
  d.pois.npcs = d.pois.npcs || {};
  d.pois.npcs.custom_rowan_x = { tx: d.spawn.tx, ty: d.spawn.ty, custom: { name: 'Rowan', title: 'Baker', idle: 'Fresh bread!', kind: 'townsfolk', look: { fur: 4, belly: 1, eyes: 0, ears: 2, tail: 1, patch: 0, hat: 'apron' } } };
  d.props = d.props || [];
  d.props.push({ id: 'p_test_1', kind: 'tree', tx: d.spawn.tx + 1, ty: d.spawn.ty, rot: 0, scale: 1 });

  const onDisk = stringifyLevel(serializeDungeon(d));
  const d2 = deserializeDungeon(JSON.parse(onDisk));
  if (!jsonEqual(d.pois, d2.pois)) fail('custom-NPC pois not preserved verbatim across round-trip');
  if (!jsonEqual(d.props, d2.props)) fail('props not preserved verbatim across round-trip');
  const custom = d2.pois.npcs.custom_rowan_x && d2.pois.npcs.custom_rowan_x.custom;
  if (!custom || custom.name !== 'Rowan' || custom.idle !== 'Fresh bread!' || custom.look.hat !== 'apron') fail('custom def fields lost across round-trip');
  const onDisk2 = stringifyLevel(serializeDungeon(d2));
  if (onDisk !== onDisk2) fail('custom-NPC level is not byte-stable across round-trip');
  // format version is the current bundle version (5). Custom NPCs still add no key of their
  // own — they ride verbatim in pois/props — but the on-disk version reflects the bundle.
  if (JSON.parse(onDisk).format !== 5) fail('custom NPC level did not carry the current format version (5)');
  clearBakedLevels();
}

// WP-A: an editor-painted floor material (floorStyle) is sparse, optional, and defaulted on
// load — the bridgeStyle contract, for the floor band. It must round-trip exactly and stay
// byte-stable, and a zone that never painted floor must emit NO floorStyle key at all.
{
  clearBakedLevels();
  const d = generateZone('meadow', 909);
  // paint a few floor cells with distinct materials
  d.floorStyle = d.floorStyle || new Uint8Array(d.W * d.H);
  const at = (tx, ty) => ty * d.W + tx;
  d.floorStyle[at(d.spawn.tx, d.spawn.ty)] = 4; // sand
  d.floorStyle[at(d.spawn.tx + 1, d.spawn.ty)] = 1; // grass
  const onDisk = stringifyLevel(serializeDungeon(d));
  const parsed = JSON.parse(onDisk);
  if (!parsed.floorStyle) fail('floorStyle key missing after painting floor materials');
  if (parsed.format !== 5) fail('floorStyle level is not format 5');
  const d2 = deserializeDungeon(parsed);
  if (!typedEqual(d.floorStyle, d2.floorStyle)) fail('floorStyle differs after round-trip');
  const onDisk2 = stringifyLevel(serializeDungeon(d2));
  if (onDisk !== onDisk2) fail('floorStyle level is not byte-stable across round-trip');
  // a zone with no painted floor emits no floorStyle key (byte-identical to a format:1 body)
  const clean = generateZone('meadow', 909);
  if (JSON.parse(stringifyLevel(serializeDungeon(clean))).floorStyle !== undefined) fail('an unpainted zone unexpectedly serialized a floorStyle key');
  clearBakedLevels();
}

// WP-B: a custom tile-type registry (tileTypes) + per-cell tags (tileType) are sparse,
// optional, defaulted on load, and byte-stable. A zone that never used the tool emits neither
// key, and loader-equivalence holds so a baked typed level reproduces the original.
{
  clearBakedLevels();
  const d = generateZone('meadow', 1717);
  d.tileTypes = [{ id: 1, key: 'water', label: 'Water', walkable: false, heightDelta: 0, materialId: 0, hex: 0x2f6f9f }];
  d.tileType = new Uint8Array(d.W * d.H);
  d.tileType[d.spawn.ty * d.W + d.spawn.tx + 3] = 1;
  d.tileType[d.spawn.ty * d.W + d.spawn.tx + 4] = 1;
  const onDisk = stringifyLevel(serializeDungeon(d));
  const parsed = JSON.parse(onDisk);
  if (!parsed.tileTypes || !parsed.tileType) fail('tileTypes/tileType keys missing after tagging cells');
  if (parsed.format !== 5) fail('typed level is not format 5');
  const d2 = deserializeDungeon(parsed);
  if (!typedEqual(d.tileType, d2.tileType)) fail('tileType differs after round-trip');
  if (!jsonEqual(d.tileTypes, d2.tileTypes)) fail('tileTypes registry differs after round-trip');
  if (onDisk !== stringifyLevel(serializeDungeon(d2))) fail('typed level is not byte-stable across round-trip');
  // loader-equivalence: a baked typed level reproduces the tags + registry
  registerBakedLevel('meadow', parsed);
  const dBaked = generateZone('meadow', 1717);
  if (!typedEqual(d.tileType, dBaked.tileType)) fail('baked tileType differs from source');
  if (!jsonEqual(d.tileTypes, dBaked.tileTypes)) fail('baked tileTypes differs from source');
  clearBakedLevels();
  const clean = generateZone('depths:1', 1717);
  const cj = JSON.parse(stringifyLevel(serializeDungeon(clean)));
  if (cj.tileType !== undefined || cj.tileTypes !== undefined) fail('an untyped zone unexpectedly serialized tileType/tileTypes keys');
}

// Locomotion Phase 1: a climbable tile type's optional climbable/climbTop fields ride the
// verbatim tileTypes clone with NO serializer change and NO format bump. They must round-trip
// exactly and stay byte-stable, AND a registry of only non-climbable types must serialize
// byte-identically to a pre-climb registry (the sparse contract — climbable:false is never
// written, so an old typed level and a new one carry the same bytes).
{
  clearBakedLevels();
  const d = generateZone('meadow', 3131);
  d.tileTypes = [
    { id: 1, key: 'bark', label: 'Tree bark', walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true },
    { id: 2, key: 'vine', label: 'Vine', walkable: false, heightDelta: 0, materialId: 0, hex: 0x4c7a3a, climbable: true, climbTop: 6 },
  ];
  d.tileType = new Uint8Array(d.W * d.H);
  d.tileType[d.spawn.ty * d.W + d.spawn.tx + 3] = 1;
  const onDisk = stringifyLevel(serializeDungeon(d));
  const parsed = JSON.parse(onDisk);
  if (parsed.format !== 5) fail('climb registry level did not carry the current format version (5)');
  const d2 = deserializeDungeon(parsed);
  if (!jsonEqual(d.tileTypes, d2.tileTypes)) fail('climbable/climbTop fields differ after round-trip');
  if (d2.tileTypes[0].climbable !== true) fail('climbable flag lost across round-trip');
  if (d2.tileTypes[1].climbTop !== 6) fail('climbTop value lost across round-trip');
  if (onDisk !== stringifyLevel(serializeDungeon(d2))) fail('climb registry is not byte-stable across round-trip');
  // sparse contract: a registry of only NON-climbable types serializes with no climb keys at
  // all (byte-identical to how the same registry serialized before climbing existed).
  const plain = generateZone('meadow', 3131);
  plain.tileTypes = [{ id: 1, key: 'water', label: 'Water', walkable: false, heightDelta: 0, materialId: 0, hex: 0x2f6f9f }];
  const plainJson = JSON.parse(stringifyLevel(serializeDungeon(plain)));
  if ('climbable' in plainJson.tileTypes[0] || 'climbTop' in plainJson.tileTypes[0]) fail('a non-climbable type unexpectedly serialized climb keys');
  clearBakedLevels();
}

// WP-C1: the DAMAGE + SLOW gameplay-flag fields (damage/slowMult) ride the SAME verbatim
// tileTypes clone with NO serializer change and NO format bump. They must round-trip exactly and
// stay byte-stable, AND a registry of types that set NEITHER flag must serialize byte-identically
// to a pre-WP-C registry (the sparse contract — damage:0 / slowMult:1 is never written).
{
  clearBakedLevels();
  const d = generateZone('meadow', 4646);
  d.tileTypes = [
    { id: 1, key: 'ember', label: 'Embers', walkable: true, heightDelta: 0, materialId: 0, hex: 0xc23a1f, damage: 8 },
    { id: 2, key: 'honey', label: 'Honey', walkable: true, heightDelta: 0, materialId: 0, hex: 0xd79a24, slowMult: 0.5 },
  ];
  d.tileType = new Uint8Array(d.W * d.H);
  d.tileType[d.spawn.ty * d.W + d.spawn.tx + 3] = 1;
  d.tileType[d.spawn.ty * d.W + d.spawn.tx + 4] = 2;
  const onDisk = stringifyLevel(serializeDungeon(d));
  const parsed = JSON.parse(onDisk);
  if (parsed.format !== 5) fail('hazard registry level did not carry the current format version (5)');
  const d2 = deserializeDungeon(parsed);
  if (!jsonEqual(d.tileTypes, d2.tileTypes)) fail('damage/slowMult fields differ after round-trip');
  if (d2.tileTypes[0].damage !== 8) fail('damage value lost across round-trip');
  if (d2.tileTypes[1].slowMult !== 0.5) fail('slowMult value lost across round-trip');
  if (onDisk !== stringifyLevel(serializeDungeon(d2))) fail('hazard registry is not byte-stable across round-trip');
  // sparse contract: a type that sets NEITHER flag serializes with no damage/slowMult keys at all
  // (byte-identical to how the same registry serialized before WP-C existed).
  const plain = generateZone('meadow', 4646);
  plain.tileTypes = [{ id: 1, key: 'rubble', label: 'Rubble', walkable: true, heightDelta: 0.25, materialId: 0, hex: 0x7c756b }];
  const plainJson = JSON.parse(stringifyLevel(serializeDungeon(plain)));
  if ('damage' in plainJson.tileTypes[0] || 'slowMult' in plainJson.tileTypes[0]) fail('a plain type unexpectedly serialized damage/slowMult keys');
  clearBakedLevels();
}

// Locomotion Phase 1: climbColumnAt/isClimbable resolve the shared climb-column geometry the
// server validates against and the client predicts with — assert base/top/mantle directly.
{
  const { climbColumnAt, isClimbable, worldToTile, tileToWorld } = await import('../shared/dungeon.js');
  clearBakedLevels();
  const d = generateZone('meadow', 5252);
  const s = d.spawn;
  // Lay a 1.5-high deck one tile east of a foot cell, then a climbable bark cell at the foot.
  const at = (tx, ty) => ty * d.W + tx;
  const footTx = s.tx; const footTy = s.ty;
  d.tiles[at(footTx, footTy)] = 1; d.heights[at(footTx, footTy)] = 0;
  d.tiles[at(footTx + 1, footTy)] = 1; d.heights[at(footTx + 1, footTy)] = 1.5; // an adjacent raised deck
  d.tileTypes = [{ id: 1, key: 'bark', label: 'Bark', walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true }];
  d.tileType = new Uint8Array(d.W * d.H);
  d.tileType[at(footTx, footTy)] = 1;
  if (!isClimbable(d, footTx, footTy)) fail('isClimbable false on a painted bark cell');
  if (isClimbable(d, footTx + 1, footTy)) fail('isClimbable true on a plain deck cell');
  const col = climbColumnAt(d, footTx, footTy);
  if (!col) fail('climbColumnAt null on a climbable cell');
  else {
    if (col.base !== 0) fail(`climb base wrong (${col.base})`);
    if (Math.abs(col.top - 1.5) > 1e-6) fail(`climb top should auto-resolve to the adjacent deck (1.5), got ${col.top}`);
    if (!col.mantle || Math.abs(col.mantle.elev - 1.5) > 1e-6) fail('climb mantle should target the adjacent 1.5 deck');
    const mc = tileToWorld(footTx + 1, footTy);
    if (!col.mantle || Math.abs(col.mantle.x - mc.x) > 1e-6 || Math.abs(col.mantle.z - mc.z) > 1e-6) fail('climb mantle x/z should be the neighbour deck centre');
  }
  // a free-standing bark column (no adjacent deck above a step) rises DEFAULT_CLIMB_HEIGHT and offers no mantle
  const d2 = generateZone('meadow', 5252);
  d2.tiles[at(footTx, footTy)] = 1; d2.heights[at(footTx, footTy)] = 0;
  d2.tileTypes = [{ id: 1, key: 'bark', label: 'Bark', walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true }];
  d2.tileType = new Uint8Array(d2.W * d2.H);
  d2.tileType[at(footTx, footTy)] = 1;
  const col2 = climbColumnAt(d2, footTx, footTy);
  if (!col2 || col2.mantle !== null) fail('a free-standing bark column should offer no mantle');
  if (!col2 || Math.abs(col2.top - 3) > 1e-6) fail(`a free-standing bark column should rise the default 3, got ${col2 && col2.top}`);
  clearBakedLevels();
}

// P12-2 BRICKS: the new sparse top-level `bricks` key. Unlike every addition since format 1
// this one is not cosmetic — it CHANGES COLLISION — so the round-trip has to hold at the cap,
// not just for a handful of records. 3,000 bricks are inserted in RANDOMIZED order and the file
// must still be byte-stable, because the serializer sorts rather than trusting the order the
// editor appended in. A zone that never placed a brick must emit no key at all, which is what
// keeps every shipped level's bake byte-identical.
{
  clearBakedLevels();
  const { addBrick, BRICK_MAX, latticeIndex } = await import('../shared/bricks.js');
  const d = generateZone('meadow', 8181);
  // Deterministic shuffle (mulberry32 is already the repo's PRNG) over legal grounded slots:
  // one course per cell, so every record is supported and none is dropped.
  const { mulberry32 } = await import('../shared/dungeon.js');
  const rand = mulberry32(8181);
  const slots = [];
  for (let ty = 1; ty < d.H - 1 && slots.length < BRICK_MAX; ty++) {
    for (let tx = 1; tx < d.W - 1 && slots.length < BRICK_MAX; tx++) {
      const k = latticeIndex(d.heights[ty * d.W + tx]);
      if (k !== null && d.tiles[ty * d.W + tx] === 1) slots.push([ty * d.W + tx, k]);
    }
  }
  for (let n = slots.length - 1; n > 0; n--) { const j = Math.floor(rand() * (n + 1)); [slots[n], slots[j]] = [slots[j], slots[n]]; }
  let placed = 0;
  for (const [i, k] of slots) if (addBrick(d, i, k, 'b', placed % 6)) placed++;
  if (placed !== BRICK_MAX) fail(`brick stress: expected ${BRICK_MAX} placed bricks, got ${placed}`);

  const onDisk = stringifyLevel(serializeDungeon(d));
  const parsed = JSON.parse(onDisk);
  if (parsed.format !== 5) fail('a bricked level did not carry the current format version (5)');
  if (!Array.isArray(parsed.bricks) || parsed.bricks.length !== BRICK_MAX) fail(`bricks key missing or short (${parsed.bricks && parsed.bricks.length})`);
  const d2 = deserializeDungeon(parsed);
  if ((d2.bricks || []).length !== BRICK_MAX) fail('bricks lost across the round-trip');
  const onDisk2 = stringifyLevel(serializeDungeon(d2));
  if (onDisk !== onDisk2) fail(`a ${BRICK_MAX}-brick level is not byte-stable across the round-trip (sort determinism)`);
  // insertion order must not matter: the same set built back-to-front produces the same bytes
  const rev = generateZone('meadow', 8181);
  for (const [i, k] of slots.slice().reverse()) addBrick(rev, i, k, 'b', 0);
  const revSorted = serializeDungeon(rev).bricks.map((s) => s.split(':').slice(0, 2).join(':'));
  const fwdSorted = parsed.bricks.map((s) => s.split(':').slice(0, 2).join(':'));
  if (JSON.stringify(revSorted) !== JSON.stringify(fwdSorted)) fail('brick line order depends on insertion order — the round-trip is not deterministic');
  // reachability survives the round-trip with bricks in play (they are collision, after all)
  const rb1 = checkZoneReachable(d);
  const rb2 = checkZoneReachable(d2);
  if (rb1.ok !== rb2.ok || rb1.pct !== rb2.pct) fail('brick reachability changed across the round-trip');
  // and an unbricked zone still emits nothing
  const clean = generateZone('meadow', 8181);
  if (serializeDungeon(clean).bricks !== undefined) fail('an unbricked zone unexpectedly serialized a bricks key');
  clearBakedLevels();
}

// empty-registry sanity: generateZone with no baked levels equals itself across calls
for (const zoneId of Object.keys(ZONE_DEFS)) {
  const a = stringifyLevel(serializeDungeon(generateZone(zoneId, 7)));
  const b = stringifyLevel(serializeDungeon(generateZone(zoneId, 7)));
  if (a !== b) fail(`${zoneId}: generator is non-deterministic at seed 7`);
}

console.log(failures === 0 ? 'LEVELFORMAT PASS' : `LEVELFORMAT FAIL (${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
