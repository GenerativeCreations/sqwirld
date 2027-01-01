// THE ROUND TRIP: does a level survive being opened in the editor and saved again?
//
// The editor never re-parses a file. It edits the LIVE `dungeon` the client is standing in —
// which for a baked zone is `deserializeDungeon(<the committed json>)` put through
// generateZone's cloneDungeon — and Save is `serializeDungeon(that object)`. So the editor's
// load/save path is exactly
//
//     committed json  ->  deserializeDungeon  ->  cloneDungeon (generateZone)  ->  serializeDungeon
//
// and anything cloneDungeon forgets, or the serializer never writes, is data an owner loses by
// opening the editor and pressing Save — silently, on a file they may not have authored. That is
// the single most dangerous failure this editor can have, so it is pinned here FIELD BY FIELD for
// every shipped level rather than by one whole-document equality that would say only "different".
//
// `id`, `gen` and `seed` are META, written by server/leveledit.js's writer and deliberately not
// serialized (levelformat.js's header says why: the loader re-tags them from the zone id, so the
// file stays content-only). `format` is the version stamp. Neither is level CONTENT, so both are
// excluded from the comparison and asserted separately.
//
// Run: node test/editorroundtrip.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateZone, registerBakedLevel, clearBakedLevels } from '../shared/dungeon.js';
import { serializeDungeon, deserializeDungeon, LEVEL_FORMAT_VERSION } from '../shared/levelformat.js';
import { setExitFields, exitAt, addExit, setEntity, addHut, moveHut, setHutShape, removeHut, addLanternString, moveLanternEnd, nudgeLanternEnd, removeLanternString, addPoiPoint, movePoiPoint, removePoiPoint, setPoiMarker, setPoiArea, poiHandles, movePoiHandle, removePoiHandle, addTileType, updateTileType, auditSlopes, fillDeck, setBridge } from '../shared/leveledit.js';
import { STEP_MAX } from '../shared/dungeon.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } };

// `name` joined META with the editor-e2e branch (M10): a map made with ＋ New map is exported with its
// display name, which server/levels.js committedCustomZones reads straight off the committed file to
// define the map at boot. Like `id`, it names the level rather than being part of it. (Tree world v2
// commits the first such export, The Gnarled Oaks, which is what put a `name` key in shared/levels/.)
const META = new Set(['id', 'gen', 'seed', 'format', 'name']);
// Every content key the serializer can emit. A level that carries a key NOT in this set would
// be data the round trip drops on the floor, so the set is asserted against too.
const CONTENT_KEYS = new Set(['W', 'H', 'spawn', 'tiles', 'heights', 'bridges', 'rooms', 'exits',
  'pois', 'props', 'bridgeStyle', 'floorStyle', 'tileType', 'tileTypes', 'bricks', 'decks2', 'decor']);

const levelFiles = fs.readdirSync(path.join(ROOT, 'shared/levels'))
  .filter((f) => f.endsWith('.json') && f !== 'index.json');
ok(levelFiles.length > 0, 'there are committed levels to check');

// --- 1. every shipped level, field by field --------------------------------
for (const file of levelFiles) {
  const zoneId = file.replace(/\.json$/, '');
  const original = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/levels', file), 'utf8'));
  clearBakedLevels();
  registerBakedLevel(zoneId, original);           // the boot loader's door
  const live = generateZone(zoneId, 12345);        // what the client/editor actually holds
  const saved = serializeDungeon(live);            // what Save sends

  for (const key of Object.keys(original)) {
    if (META.has(key)) continue;
    ok(CONTENT_KEYS.has(key), `${zoneId}: key "${key}" is one the serializer knows about`);
    ok(JSON.stringify(original[key]) === JSON.stringify(saved[key]),
      `${zoneId}: "${key}" survives load -> save unchanged`);
  }
  // …and nothing invented on the way out.
  for (const key of Object.keys(saved)) {
    if (META.has(key)) continue;
    ok(key in original || JSON.stringify(saved[key]) === JSON.stringify(original[key]),
      `${zoneId}: save adds no "${key}" the file did not have`);
  }
  ok(saved.format === LEVEL_FORMAT_VERSION, `${zoneId}: save stamps the current format version`);
}

// --- 2. the Treehouse Drey in detail ---------------------------------------
// The newest and richest town: per-cell heights, the bridge layer with per-cell heights,
// bridgeStyle tags, a tileTypes registry with climbable bark, and a pois tree the renderer
// reads (huts, lanternStrings, groveTrees, climbTrees, trunk anchors, market, NPC/station
// anchors with patrol paths). Every one of those is named here, so a regression says WHICH.
{
  const original = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/levels/drey.json'), 'utf8'));
  clearBakedLevels();
  registerBakedLevel('drey', original);
  const saved = serializeDungeon(generateZone('drey', 12345));
  const poiKinds = ['huts', 'lanternStrings', 'groveTrees', 'climbTrees', 'ways', 'boles', 'crowns', 'wayFloor', 'trunk', 'trunk2',
    'plazaR', 'market', 'npcs', 'stations', 'cellarHatch', 'meadowGate'];
  for (const k of poiKinds) {
    ok(original.pois[k] !== undefined, `drey: the committed level still has pois.${k} (test is current)`);
    ok(JSON.stringify(original.pois[k]) === JSON.stringify(saved.pois[k]),
      `drey: pois.${k} survives the editor round trip`);
  }
  // The patrol data hanging off an NPC anchor is the deepest nesting in the tree.
  ok(JSON.stringify(original.pois.npcs.bramble) === JSON.stringify(saved.pois.npcs.bramble),
    'drey: an NPC anchor keeps its path, speed, dwell and wander');
  // Exits carry elev / toTile / toElev / flagGate — the fields a whitelist is most likely to drop.
  ok(JSON.stringify(original.exits) === JSON.stringify(saved.exits),
    'drey: every exit keeps elev, toTile, toElev and its gate flags');
  const bark = (original.tileTypes || []).find((t) => t.climbable);
  ok(!!bark, 'drey: the committed registry still has a climbable type (test is current)');
  ok(JSON.stringify(original.tileTypes) === JSON.stringify(saved.tileTypes),
    'drey: the tileTypes registry survives, climb flags included');
  ok(JSON.stringify(original.bridgeStyle) === JSON.stringify(saved.bridgeStyle) && JSON.stringify(original.floorStyle) === JSON.stringify(saved.floorStyle),
    'drey: every bridgeStyle and floorStyle tag survives');
  ok(original.floorStyle && JSON.stringify(original.floorStyle).length > 200, 'drey: the level carries the floor tags its ways are drawn by (test is current)');
}

// --- 3. climbTop is sparse and survives ------------------------------------
// The one climb field the editor could not author before this pass. It has to round trip
// BOTH ways: set, and cleared back to auto (absent, not `climbTop: null`).
{
  const d = deserializeDungeon({
    format: LEVEL_FORMAT_VERSION, W: 6, H: 6, spawn: { tx: 1, ty: 1 },
    tiles: ['0,6', '0,6', '0,6', '0,6', '0,6', '0,6'], heights: [], bridges: [],
    rooms: [], exits: [], pois: {}, props: [],
  });
  const id = addTileType(d, { key: 'bark', label: 'Bark', walkable: false, climbable: true });
  ok(!('climbTop' in d.tileTypes[0]), 'a climbable type with no top is sparse (no climbTop key)');
  updateTileType(d, id, { climbTop: 9 });
  ok(serializeDungeon(d).tileTypes[0].climbTop === 9, 'an authored climbTop serializes');
  ok(deserializeDungeon(serializeDungeon(d)).tileTypes[0].climbTop === 9, 'and comes back');
  updateTileType(d, id, { climbTop: null });
  ok(!('climbTop' in serializeDungeon(d).tileTypes[0]), 'clearing climbTop removes the key (back to auto)');
}

// --- 4. the new POI ops write data the round trip keeps ---------------------
{
  const mk = () => deserializeDungeon({
    format: LEVEL_FORMAT_VERSION, W: 8, H: 8, spawn: { tx: 1, ty: 1 },
    tiles: ['0,8', '0,8', '0,8', '0,8', '0,8', '0,8', '0,8', '0,8'], heights: [], bridges: [],
    rooms: [], exits: [], pois: {}, props: [],
  });
  const round = (d) => deserializeDungeon(serializeDungeon(d));

  const d = mk();
  const hi = addHut(d, 3, 3, { w: 3, axis: 'z', h: 6, roof: 'domed' });
  ok(d.pois.huts.length === 1, 'addHut appends to pois.huts');
  ok(d.pois.huts[0].w === 3 && d.pois.huts[0].axis === 'z' && d.pois.huts[0].roof === 'domed',
    'addHut keeps the authored width, axis and roof');
  ok(JSON.stringify(round(d).pois.huts) === JSON.stringify(d.pois.huts), 'a hut round-trips');
  moveHut(d, hi, 5, 4);
  ok(d.pois.huts[0].tx === 5 && d.pois.huts[0].ty === 4, 'moveHut relocates it');
  removeHut(d, hi);
  ok(d.pois.huts.length === 0, 'removeHut drops it');
  ok(round(d).pois.huts === undefined || round(d).pois.huts.length === 0, 'an emptied hut list round-trips');

  const li = addLanternString(d, 2, 2, 6, 2, { ah: 11, bh: 12 });
  ok(d.pois.lanternStrings[0].ax === 2 && d.pois.lanternStrings[0].bh === 12, 'addLanternString stores both ends');
  ok(JSON.stringify(round(d).pois.lanternStrings) === JSON.stringify(d.pois.lanternStrings), 'a lantern string round-trips');
  moveLanternEnd(d, li, 'b', 7, 5);
  ok(d.pois.lanternStrings[0].bx === 7 && d.pois.lanternStrings[0].by === 5, 'moveLanternEnd moves one end only');
  ok(d.pois.lanternStrings[0].ax === 2, '…and leaves the other end alone');
  removeLanternString(d, li);
  ok(d.pois.lanternStrings.length === 0, 'removeLanternString drops it');

  const gi = addPoiPoint(d, 'groveTrees', 4, 4);
  ok(d.pois.groveTrees.length === 1, 'addPoiPoint appends to a generic point list');
  movePoiPoint(d, 'groveTrees', gi, 6, 6);
  ok(d.pois.groveTrees[0].tx === 6, 'movePoiPoint relocates it');
  ok(JSON.stringify(round(d).pois.groveTrees) === JSON.stringify(d.pois.groveTrees), 'a grove tree round-trips');
  removePoiPoint(d, 'groveTrees', gi);
  ok(d.pois.groveTrees.length === 0, 'removePoiPoint drops it');

  // A station anchor authored through the existing entity op has to survive too.
  setEntity(d, 'stations', 'bell', 2, 5);
  ok(JSON.stringify(round(d).pois.stations) === JSON.stringify(d.pois.stations), 'a station anchor round-trips');
}

// --- 5. the handle list the editor grabs POIs by ---------------------------
// The handle walk is what makes a merged-geometry set-piece editable at all, so it is pinned
// against the real Treehouse Drey rather than a synthetic tree.
{
  const original = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/levels/drey.json'), 'utf8'));
  const d = deserializeDungeon(original);
  const hs = poiHandles(d);
  const byPath = (p) => hs.filter((h) => h.path === p);
  ok(byPath('huts').length === original.pois.huts.length, `every hut gets a handle (${byPath('huts').length}/${original.pois.huts.length})`);
  ok(byPath('lanternStrings').length === original.pois.lanternStrings.length * 2,
    'a lantern string gets TWO handles, one per end (that is how it is aimed)');
  ok(byPath('groveTrees').length === original.pois.groveTrees.length, 'every grove tree gets a handle');
  ok(byPath('market.stalls').length === original.pois.market.stalls.length, 'nested lists are walked (market.stalls)');
  ok(byPath('trunk').some((h) => h.kind === 'area'), 'the great tree anchor is a handle, tagged as an area');
  ok(hs.some((h) => h.path === 'cellarHatch' && h.kind === 'marker'), 'a named single-point anchor gets a marker handle');
  // NPCs, stations, spawns and loot already have their own pins: two handles on one thing is
  // worse than none, so the walk must NOT duplicate them.
  ok(!hs.some((h) => h.path.startsWith('npcs')), 'NPC anchors are left to their own pins');
  ok(!hs.some((h) => h.path.startsWith('stations')), 'station anchors are left to their own pins');

  // One handle, moved and deleted through the generic verbs, with everything else untouched.
  const hut0 = hs.find((h) => h.kind === 'hut');
  const before = JSON.stringify(d.pois.groveTrees);
  movePoiHandle(d, hut0, 7, 9);
  ok(d.pois.huts[hut0.i].tx === 7 && d.pois.huts[hut0.i].ty === 9, 'movePoiHandle relocates a hut');
  ok(JSON.stringify(d.pois.groveTrees) === before, 'and touches nothing else in the tree');
  const lanternEnd = poiHandles(d).find((h) => h.kind === 'lantern' && h.end === 'b');
  const otherEnd = { ...d.pois.lanternStrings[lanternEnd.i] };
  movePoiHandle(d, lanternEnd, 11, 12);
  ok(d.pois.lanternStrings[lanternEnd.i].bx === 11, 'movePoiHandle moves the B end of a string');
  ok(d.pois.lanternStrings[lanternEnd.i].ax === otherEnd.ax, 'and leaves the A end where it was');
  const nHuts = d.pois.huts.length;
  removePoiHandle(d, hut0);
  ok(d.pois.huts.length === nHuts - 1, 'removePoiHandle deletes a hut');
  // …and the whole thing still serializes.
  ok(!!serializeDungeon(d).pois.huts, 'the edited pois tree still serializes');
}

// --- 6. hut shape and lantern height ---------------------------------------
{
  const d = deserializeDungeon({
    format: LEVEL_FORMAT_VERSION, W: 8, H: 8, spawn: { tx: 1, ty: 1 },
    tiles: ['0,8', '0,8', '0,8', '0,8', '0,8', '0,8', '0,8', '0,8'], heights: [], bridges: [],
    rooms: [], exits: [], pois: {}, props: [],
  });
  const i = addHut(d, 3, 3);
  setHutShape(d, i, { w: 4, axis: 'z', roof: 'flat' });
  ok(d.pois.huts[0].w === 4 && d.pois.huts[0].axis === 'z' && d.pois.huts[0].roof === 'flat', 'setHutShape writes width, axis and roof');
  setHutShape(d, i, { w: 99, roof: 'thatched' });
  ok(d.pois.huts[0].w === 6, 'an absurd width is clamped, not stored');
  ok(d.pois.huts[0].roof === 'flat', 'an unknown roof is refused, leaving the old one');
  const li = addLanternString(d, 1, 1, 5, 1, { ah: 10, bh: 10 });
  nudgeLanternEnd(d, li, 'a', 0.75);
  ok(d.pois.lanternStrings[0].ah === 10.75, 'nudgeLanternEnd raises one end');
  ok(d.pois.lanternStrings[0].bh === 10, 'and only that end');
  nudgeLanternEnd(d, li, 'a', -100);
  ok(d.pois.lanternStrings[0].ah === 0, 'a string end never goes below the ground');
  setPoiMarker(d, 'market.well', 4, 4);
  ok(d.pois.market.well.tx === 4, 'setPoiMarker creates a nested single-point anchor');
  setPoiArea(d, 'trunk', 4, 5, 3.5);
  ok(d.pois.trunk.cx === 4 && d.pois.trunk.r === 3.5, 'setPoiArea writes a centre and a radius');
  setPoiArea(d, 'trunk', 6, 7);
  ok(d.pois.trunk.r === 3.5, 'moving an area anchor keeps the radius it had');
}

// --- 7. the save guard's slope audit ---------------------------------------
// The guard has to be SILENT on everything that ships, or owners learn to click through it.
{
  for (const file of levelFiles) {
    const d = deserializeDungeon(JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/levels', file), 'utf8')));
    const bad = auditSlopes(d);
    ok(bad.length === 0, `${file.replace(/\.json$/, '')}: no stranded platform cells (the guard stays quiet on shipped content)`);
  }
  // …and loud on a ramp step nobody can walk up.
  const d = deserializeDungeon({
    format: LEVEL_FORMAT_VERSION, W: 10, H: 10, spawn: { tx: 1, ty: 1 },
    tiles: Array(10).fill('0,10'), heights: [], bridges: [],
    rooms: [], exits: [], pois: {}, props: [],
  });
  fillDeck(d, 2, 2, 4, 4, 0.75);
  ok(auditSlopes(d).length === 0, 'a deck one step off the ground is fine');
  setBridge(d, 7, 7, 6);
  const bad = auditSlopes(d);
  ok(bad.length === 1, `a lone platform cell six units up is stranded (got ${bad.length})`);
  ok(bad[0].tx === 7 && bad[0].ty === 7, 'and the audit names the cell');
  ok(STEP_MAX === 0.75, 'the audit is measured against the real STEP_MAX');
  setBridge(d, 7, 6, 5.5);
  ok(auditSlopes(d).length === 0, 'giving it a neighbour within one step clears both');
}

// --- 8. door settings: every authored exit field, editable and sparse ------
{
  const d = deserializeDungeon({
    format: LEVEL_FORMAT_VERSION, W: 8, H: 8, spawn: { tx: 1, ty: 1 },
    tiles: ['0,8', '0,8', '0,8', '0,8', '0,8', '0,8', '0,8', '0,8'], heights: [], bridges: [],
    rooms: [], exits: [], pois: {}, props: [],
  });
  addExit(d, { tx: 4, ty: 4, to: 'cellar', label: 'A hatch' });
  ok(Object.keys(d.exits[0]).join(',') === 'tx,ty,to,label', 'a plain door carries only its four fields');
  setExitFields(d, 4, 4, { elev: 6, toElev: 4, toTile: { tx: 14, ty: 6 }, flagGate: 'cellarFound' });
  const ex = exitAt(d, 4, 4);
  ok(ex.elev === 6 && ex.toElev === 4, 'the editor can author elev and toElev');
  ok(ex.toTile.tx === 14 && ex.toTile.ty === 6, '…and the exact arrival tile');
  ok(ex.flagGate === 'cellarFound', '…and a character-flag gate');
  ok(JSON.stringify(deserializeDungeon(serializeDungeon(d)).exits) === JSON.stringify(d.exits),
    'a fully gated door round-trips');
  setExitFields(d, 4, 4, { elev: null, toTile: null, flagGate: '', sealed: false, bossGate: false });
  ok(!('elev' in ex) && !('toTile' in ex) && !('flagGate' in ex),
    'clearing a field DELETES the key, so a plain door stays byte-identical to one authored before this existed');
  ok(!('sealed' in ex) && !('bossGate' in ex), 'an unticked gate writes nothing at all');
  setExitFields(d, 4, 4, { sealed: true, sealMsg: 'Not yet.', bossGate: true });
  ok(exitAt(d, 4, 4).sealed === true && exitAt(d, 4, 4).sealMsg === 'Not yet.' && exitAt(d, 4, 4).bossGate === true,
    'the two boolean gates and the refusal message all author');
  ok(setExitFields(d, 0, 0, { elev: 3 }) === null, 'editing a door that is not there is a no-op, not a crash');
  // The real thing: the Drey's own gated doors survive being read and rewritten by this path.
  const drey = deserializeDungeon(JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/levels/drey.json'), 'utf8')));
  const hatch = drey.exits.find((e) => e.flagGate);
  ok(!!hatch, 'the Drey still has a flag-gated door (test is current)');
  const before = JSON.stringify(hatch);
  setExitFields(drey, hatch.tx, hatch.ty, { label: hatch.label });
  ok(JSON.stringify(exitAt(drey, hatch.tx, hatch.ty)) === before,
    'a no-op edit of a shipped gated door changes nothing about it');
}

console.log(failures === 0 ? 'EDITOR ROUND TRIP PASS' : `EDITOR ROUND TRIP FAIL (${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
