// Pure edit-operation checks: deck fill/select/move/raise/clear on a synthetic grid,
// plus a real-Drey integration check that selectDeck grabs a whole platform.
// Run: node test/leveledit.js
import { generateZone, tileSlowMultAt, tileToWorld, layersAt } from '../shared/dungeon.js';
import { TILE_DAMAGE_MAX, TILE_SLOW_MIN } from '../shared/tiletypes.js';
import { fillDeck, clearDeckRect, selectDeck, moveDeck, raiseDeck, resizeDeck, removeDeckCell, removeDeckCells, layStair, layRamp, rampArea, addSpan, laySwitchback, tierDown, clearStairCells, moveTiles, setBridgeStyle, setFloorStyle, setTileType, addTileType, updateTileType, brushTiles, floodFillTile, setHeightArea, smoothHeights, setTile, setHeight, setSpawn, addExit, removeExitNear, addProp, removePropById, movePropTo, rotateProp, scaleProp, setPropElev, nudgeProp, addSpawn, moveSpawn, removeSpawn, findSpawn, addDecor, ensureDecor, removeDecorById, moveDecorTo, rotateDecor, setEntity, rotateEntity, addLootAnchor, removeLootAnchorAt, lootAnchorAt, moveLootAnchor, bumpHeight, pathDeck, pathCells, idx, lineCells, applyDerivedDecorDiff, decorOnRegion } from '../shared/leveledit.js';
import { checkZoneReachable } from '../shared/reachability.js';
import { serializeDungeon, deserializeDungeon, stringifyLevel, MAX_LEVEL_CELLS } from '../shared/levelformat.js';

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } };

function blankGrid(W, H) {
  return {
    W, H,
    tiles: new Uint8Array(W * H).fill(1),
    heights: new Float32Array(W * H),
    bridges: new Float32Array(W * H).fill(-1),
    rooms: [], spawn: { tx: 1, ty: 1 }, exits: [], pois: {},
  };
}

// --- synthetic deck mechanics ---
{
  const d = blankGrid(12, 12);
  fillDeck(d, 2, 2, 4, 4, 3); // 3x3 deck at height 3
  ok(d.bridges[idx(d, 2, 2)] === 3, 'fillDeck sets corner bridge');
  ok(d.bridges[idx(d, 4, 4)] === 3, 'fillDeck sets far corner bridge');
  ok(d.bridges[idx(d, 5, 5)] === -1, 'fillDeck leaves outside untouched');
  ok(d.tiles[idx(d, 3, 3)] === 1, 'fillDeck keeps walk-under floor');

  const region = selectDeck(d, 3, 3);
  ok(region.length === 9, `selectDeck grabs the whole 3x3 deck (got ${region.length})`);

  moveDeck(d, region, 1, 0); // shift east by 1
  ok(d.bridges[idx(d, 2, 2)] === -1, 'moveDeck vacates the old west edge');
  ok(d.bridges[idx(d, 3, 2)] === 3, 'moveDeck lays planks one tile east');
  ok(d.bridges[idx(d, 5, 4)] === 3, 'moveDeck carries the far corner east');

  const moved = selectDeck(d, 4, 3);
  raiseDeck(d, moved, 3); // 3 -> 6
  ok(d.bridges[idx(d, 4, 3)] === 6, 'raiseDeck lifts the whole platform');
  raiseDeck(d, selectDeck(d, 4, 3), -100); // clamp test
  ok(d.bridges[idx(d, 4, 3)] === 0, 'raiseDeck clamps height to >= 0');

  fillDeck(d, 3, 2, 5, 4, 3);
  clearDeckRect(d, 3, 2, 5, 4);
  ok(d.bridges[idx(d, 4, 3)] === -1, 'clearDeckRect removes the plank layer');
  ok(d.tiles[idx(d, 4, 3)] === 1, 'clearDeckRect keeps the ground floor');

  // per-tile height: bumps the deck if present, else the ground; clamps at 0
  bumpHeight(d, 4, 3, 0.75); // no deck here now → ground
  ok(d.heights[idx(d, 4, 3)] === 0.75, 'bumpHeight raises ground when no deck');
  bumpHeight(d, 4, 3, -100);
  ok(d.heights[idx(d, 4, 3)] === 0, 'bumpHeight clamps ground to >= 0');
  fillDeck(d, 1, 1, 1, 1, 3);
  bumpHeight(d, 1, 1, 0.75);
  ok(d.bridges[idx(d, 1, 1)] === 3.75, 'bumpHeight raises the deck layer when present');
}

// --- deck resize + stairs ---
{
  const d = blankGrid(12, 12);
  fillDeck(d, 3, 3, 5, 5, 3); // a 3x3 deck at height 3
  let reg = selectDeck(d, 4, 4);
  ok(reg.length === 9, 'resize setup: 3x3 deck');
  reg = resizeDeck(d, reg, 'e', true);
  ok(d.bridges[idx(d, 6, 4)] === 3, 'resizeDeck grows the east edge at the deck height');
  ok(reg.length === 12, `resizeDeck returns the grown region (got ${reg.length})`);
  reg = resizeDeck(d, reg, 'e', false);
  ok(d.bridges[idx(d, 6, 4)] === -1, 'resizeDeck shrinks the east edge back');
  ok(reg.length === 9, 'resizeDeck returns the shrunk region');
  reg = resizeDeck(d, reg, 's', true);
  ok(d.bridges[idx(d, 4, 6)] === 3, 'resizeDeck grows the south edge (depth)');

  const oneCol = blankGrid(8, 8);
  fillDeck(oneCol, 4, 2, 4, 5, 2); // a 1-wide strip
  const strip = selectDeck(oneCol, 4, 3);
  const after = resizeDeck(oneCol, strip, 'e', false);
  ok(after.length === strip.length, 'resizeDeck refuses to shrink a 1-wide deck to nothing');

  const st = blankGrid(10, 10);
  fillDeck(st, 2, 2, 2, 2, 3); // a high pad
  layStair(st, 2, 2, 2, 6); // ramp down toward ground level
  ok(st.bridges[idx(st, 2, 2)] >= 0 && st.bridges[idx(st, 2, 6)] >= 0, 'layStair lays a plank line end to end');
  ok(st.bridges[idx(st, 2, 4)] < st.bridges[idx(st, 2, 2)], 'layStair interpolates downward');
  ok(st.tiles[idx(st, 2, 4)] === 1, 'layStair keeps floor underneath (walk-under)');

  // per-cell materials: lazy-allocated, round-trips through serialize, plank is a no-op
  const mz = blankGrid(8, 8);
  fillDeck(mz, 2, 2, 4, 4, 3);
  ok(!mz.bridgeStyle, 'a fresh deck has no bridgeStyle (renders as plank)');
  setBridgeStyle(mz, selectDeck(mz, 3, 3), 1); // stone
  ok(mz.bridgeStyle && mz.bridgeStyle[idx(mz, 3, 3)] === 1, 'setBridgeStyle tags the deck stone');
  const round = deserializeDungeon(serializeDungeon(mz));
  ok(round.bridgeStyle && round.bridgeStyle[idx(mz, 3, 3)] === 1, 'bridgeStyle survives serialize → deserialize');
  const plain = blankGrid(8, 8);
  fillDeck(plain, 2, 2, 3, 3, 2);
  setBridgeStyle(plain, [{ tx: 2, ty: 2 }], 0); // plank on a clean zone
  ok(!plain.bridgeStyle, 'setBridgeStyle(plank) on a never-styled zone stays a no-op');
  ok(serializeDungeon(plain).bridgeStyle === undefined, 'an all-plank zone serializes no bridgeStyle key');
}

// WP-A per-cell FLOOR materials (floorStyle) — the exact mirror of bridgeStyle above:
// lazy-allocated, round-trips through serialize, default(0) is a no-op, moves with the tile.
{
  const fz = blankGrid(8, 8);
  for (let ty = 2; ty <= 5; ty++) for (let tx = 2; tx <= 5; tx++) setTile(fz, tx, ty, 1);
  ok(!fz.floorStyle, 'a fresh floor patch has no floorStyle (renders as palette floor)');
  setFloorStyle(fz, [{ tx: 3, ty: 3 }, { tx: 4, ty: 3 }], 3); // stone
  ok(fz.floorStyle && fz.floorStyle[idx(fz, 3, 3)] === 3, 'setFloorStyle tags the floor stone');
  const fround = deserializeDungeon(serializeDungeon(fz));
  ok(fround.floorStyle && fround.floorStyle[idx(fz, 3, 3)] === 3, 'floorStyle survives serialize → deserialize');
  // a moved floor cell carries its material (moveTiles snapshots floorStyle)
  moveTiles(fz, [{ tx: 3, ty: 3 }], 2, 0);
  ok(fz.floorStyle[idx(fz, 5, 3)] === 3, 'moveTiles carries floorStyle to the new cell');
  ok(fz.floorStyle[idx(fz, 3, 3)] === 0, 'moveTiles clears floorStyle at the vacated source');
  // default(0) on a never-styled zone stays a no-op and serializes no key
  const fplain = blankGrid(8, 8);
  setTile(fplain, 2, 2, 1);
  setFloorStyle(fplain, [{ tx: 2, ty: 2 }], 0);
  ok(!fplain.floorStyle, 'setFloorStyle(default) on a never-styled zone stays a no-op');
  ok(serializeDungeon(fplain).floorStyle === undefined, 'a default-floor zone serializes no floorStyle key');
}

// WP-B custom tile TYPES — registry ops + per-cell tags + carry-on-move + round-trip.
{
  const tz = blankGrid(8, 8);
  for (let ty = 2; ty <= 5; ty++) for (let tx = 2; tx <= 5; tx++) setTile(tz, tx, ty, 1);
  // add two types; ids are stable, start at 1, never 0
  const water = addTileType(tz, { key: 'water', label: 'Water', walkable: false, hex: 0x2f6f9f });
  const rubble = addTileType(tz, { key: 'rubble', label: 'Rubble', walkable: true, heightDelta: 0.5, hex: 0x7c756b });
  ok(water === 1 && rubble === 2, 'addTileType assigns stable 1-based ids');
  ok(tz.tileTypes.length === 2 && tz.tileTypes[0].walkable === false, 'addTileType records the def (walkable:false)');
  // paint a cell; a non-zero type forces ground even on a wall
  setTile(tz, 6, 6, 0); // a wall
  setTileType(tz, [{ tx: 6, ty: 6 }], water);
  ok(tz.tileType && tz.tileType[idx(tz, 6, 6)] === water, 'setTileType tags the cell with the type id');
  ok(tz.tiles[idx(tz, 6, 6)] === 1, 'setTileType forces ground on the tagged cell (water needs floor to render)');
  // update a type (recolor / retune) — id/key stay fixed
  updateTileType(tz, rubble, { label: 'Scree', heightDelta: 0.75, walkable: true });
  ok(tz.tileTypes[1].label === 'Scree' && tz.tileTypes[1].heightDelta === 0.75 && tz.tileTypes[1].id === rubble, 'updateTileType patches label/heightDelta, keeps the id');
  // Locomotion Phase 1: climb fields are sparse — never present unless set, and toggling off deletes them
  const bark = addTileType(tz, { key: 'bark', label: 'Bark', walkable: false, hex: 0x6b4a2b, climbable: true, climbTop: 5 });
  ok(tz.tileTypes[2].climbable === true && tz.tileTypes[2].climbTop === 5, 'addTileType records climbable + climbTop');
  ok(!('climbable' in tz.tileTypes[0]), 'a non-climbable type carries no climbable key (sparse)');
  updateTileType(tz, bark, { climbable: false });
  ok(!('climbable' in tz.tileTypes[2]), 'toggling climbable off deletes the key (stays sparse)');
  updateTileType(tz, bark, { climbable: true, climbTop: null });
  ok(tz.tileTypes[2].climbable === true && !('climbTop' in tz.tileTypes[2]), 'climbTop null clears to auto; climbable back on');
  // a moved typed tile carries its type (moveTiles snapshots tileType)
  setTileType(tz, [{ tx: 3, ty: 3 }], rubble);
  moveTiles(tz, [{ tx: 3, ty: 3 }], 1, 0);
  ok(tz.tileType[idx(tz, 4, 3)] === rubble, 'moveTiles carries tileType to the new cell');
  ok(tz.tileType[idx(tz, 3, 3)] === 0, 'moveTiles clears tileType at the vacated source');
  // round-trip
  const tround = deserializeDungeon(serializeDungeon(tz));
  ok(tround.tileType && tround.tileType[idx(tz, 6, 6)] === water, 'tileType survives serialize → deserialize');
  ok(tround.tileTypes && tround.tileTypes.length === 3 && tround.tileTypes[1].label === 'Scree', 'tileTypes registry survives serialize → deserialize');
  ok(tround.tileTypes[2].climbable === true && !('climbTop' in tround.tileTypes[2]), 'climbable (auto climbTop) survives serialize → deserialize');
  // WP-C: DAMAGE + SLOW gameplay flags — sparse, clamped, deletable (same discipline as climbable).
  // Added after the round-trip assertions above so the length===3 check stays valid.
  const ember = addTileType(tz, { key: 'ember', label: 'Embers', walkable: true, hex: 0xc23a1f, damage: 8, slowMult: 0.5 });
  ok(tz.tileTypes[3].damage === 8 && tz.tileTypes[3].slowMult === 0.5, 'addTileType records damage + slowMult');
  ok(!('damage' in tz.tileTypes[0]) && !('slowMult' in tz.tileTypes[0]), 'a plain type carries no damage/slowMult keys (sparse)');
  addTileType(tz, { key: 'lava', label: 'Lava', walkable: true, hex: 0xff2000, damage: 999, slowMult: 0.001 });
  ok(tz.tileTypes[4].damage === 25 && tz.tileTypes[4].slowMult === 0.1, 'addTileType clamps damage to TILE_DAMAGE_MAX (25) and slowMult to TILE_SLOW_MIN (0.1)');
  addTileType(tz, { key: 'grass', label: 'Grass', walkable: true, damage: 0, slowMult: 1 });
  ok(!('damage' in tz.tileTypes[5]) && !('slowMult' in tz.tileTypes[5]), 'default values (0 dmg / 1× speed) write no keys (sparse)');
  addTileType(tz, { key: 'zoom', label: 'Zoom', walkable: true, slowMult: 1.5 });
  ok(!('slowMult' in tz.tileTypes[6]), 'a slowMult >= 1 (a speed-up) is rejected — hazards only slow');
  updateTileType(tz, ember, { damage: 0, slowMult: 0.7 });
  ok(!('damage' in tz.tileTypes[3]) && tz.tileTypes[3].slowMult === 0.7, 'updateTileType deletes damage back to sparse and retunes slowMult');
  updateTileType(tz, ember, { slowMult: 1 });
  ok(!('slowMult' in tz.tileTypes[3]), 'updateTileType(slowMult:1) clears the slow back to sparse');
  // clearing on a never-typed zone is a no-op and serializes no key
  const tplain = blankGrid(8, 8);
  setTileType(tplain, [{ tx: 2, ty: 2 }], 0);
  ok(!tplain.tileType, 'setTileType(0) on a never-typed zone stays a no-op');
  ok(serializeDungeon(tplain).tileType === undefined && serializeDungeon(tplain).tileTypes === undefined, 'an untyped zone serializes no tileType/tileTypes keys');
}

// --- advanced structures: spans, switchbacks, tiers ---
{
  const d = blankGrid(20, 20);
  // span: flat rope-and-plank walkway + a spanBridge record
  const rec = addSpan(d, 3, 3, 9, 3, 4);
  ok(rec.type === 'spanBridge' && rec.h === 4, 'addSpan returns a spanBridge record at the given height');
  ok(d.bridges[idx(d, 3, 3)] === 4 && d.bridges[idx(d, 9, 3)] === 4, 'addSpan lays a flat walkway end to end');
  ok(d.bridges[idx(d, 6, 3)] === 4, 'span walkway is level across the gap');
  ok(d.bridgeStyle && d.bridgeStyle[idx(d, 6, 3)] === 4, 'span walkway is the rope & plank material');

  // ── A SPAN OVER A CHASM IS A SPAN (B2) ────────────────────────────────────────────────
  // layRamp used to write `tiles = 1` as well as the bridge, so every addSpan planted a floor
  // along the whole floor of the gap it crossed. The bridge was fine; the CHASM stopped being
  // one. Three consequences, and all three delete the feature: you land on the planted floor
  // instead of one tier down, `canLeap` (airborne && a fall target, over VOID) can never arm on
  // the span, and void that touches floor renders as a wall — so masonry grows along the gap
  // under the bridge. bridgeStyle 4 appears zero times in twelve baked levels; the tool could
  // not build the thing it is named after.
  //
  // Asserted over REAL void rather than on the solid grid above, because the solid grid is
  // exactly the case where the old behaviour was invisible.
  {
    const gap = blankGrid(20, 20);
    for (let tx = 4; tx <= 12; tx++) for (let ty = 2; ty <= 6; ty++) gap.tiles[idx(gap, tx, ty)] = 0; // the chasm
    const before = gap.tiles.reduce((n, t) => n + t, 0);
    addSpan(gap, 3, 4, 13, 4, 6);
    ok(gap.bridges[idx(gap, 8, 4)] === 6, 'a span over a chasm lays its walkway at the authored height');
    ok(gap.tiles[idx(gap, 8, 4)] === 0, 'PROVEN: …and leaves TRUE VOID under it — the chasm is still a chasm');
    ok(gap.tiles.reduce((n, t) => n + t, 0) === before, '…and plants not one new ground cell anywhere along the run');
    ok(layersAt(gap, 8, 4).length === 1 && layersAt(gap, 8, 4)[0] === 6,
      'the mid-span cell offers exactly ONE walkable layer, the plank — not a walk-under deck over a floor nobody authored');
    // …while a span over ground still keeps the ground: the two cases must not trade places.
    const solid = blankGrid(20, 20);
    addSpan(solid, 3, 4, 13, 4, 6);
    ok(solid.tiles[idx(solid, 8, 4)] === 1 && layersAt(solid, 8, 4).length === 2,
      'a span over solid ground is still a walk-under deck (layStair and the stair tool are unchanged)');
  }

  // switchback: a zig-zag climbing ramp
  const s = blankGrid(20, 20);
  s.heights[idx(s, 14, 4)] = 6; // a high point to climb to
  const legs = laySwitchback(s, 2, 4, 14, 4);
  ok(legs >= 2, 'laySwitchback splits into multiple legs');
  ok(s.bridges[idx(s, 2, 4)] >= 0 && s.bridges[idx(s, 14, 4)] >= 0, 'switchback lays plank cells at both ends');
  ok(s.bridges[idx(s, 14, 4)] > s.bridges[idx(s, 2, 4)], 'switchback climbs from low to high');

  // tier: a lower clone to the east + a connecting stair
  const t = blankGrid(24, 16);
  fillDeck(t, 3, 3, 6, 6, 6); // a 4x4 deck at height 6
  const lower = tierDown(t, selectDeck(t, 4, 4), 3);
  ok(lower.length === 16, `tierDown clones the footprint one tier down (got ${lower.length})`);
  ok(lower[0].h === 3, 'the new tier sits one step (3) lower');
  ok(lower[0].tx > 6, 'the new tier is placed east of the original');

  // clearStairCells removes a stair's planks (delete-as-object)
  const cs = blankGrid(10, 10);
  layStair(cs, 2, 2, 2, 6);
  ok(cs.bridges[idx(cs, 2, 4)] >= 0, 'stair cell present before clear');
  clearStairCells(cs, 2, 2, 2, 6);
  ok(cs.bridges[idx(cs, 2, 4)] === -1, 'clearStairCells removes the stair planks');

  // moveTiles (region stamp): translate terrain + clear the source
  const rg = blankGrid(12, 12);
  rg.heights[idx(rg, 3, 3)] = 2.25;
  const moved = moveTiles(rg, [{ tx: 3, ty: 3 }], 4, 0);
  ok(rg.heights[idx(rg, 3, 3)] === 0, 'moveTiles clears the source cell');
  ok(rg.heights[idx(rg, 7, 3)] === 2.25 && moved[0].tx === 7, 'moveTiles stamps the cell at the offset');
}

// --- deck removal over floorless ground: restore floor, never a phantom wall ---
// A deck can sit over cells whose ground tiles are 0 (a wall band painted beneath it, or a
// generated elevated-only ramp). Deleting / erasing / shrinking it must not leave tiles==0
// with no bridge — the renderer draws that as a full-height wall slab. removeDeckCells
// restores ground (tiles=1, heights=0) on removed cells connected to existing floor, and
// leaves disconnected cells (e.g. a deck overhanging the map hedge) as void.
{
  const overWall = (W, H) => { // floor grid with a 3x3 deck at h=3 over a carved wall patch
    const d = blankGrid(W, H);
    for (let ty = 3; ty <= 5; ty++) for (let tx = 3; tx <= 5; tx++) {
      d.tiles[idx(d, tx, ty)] = 0; d.heights[idx(d, tx, ty)] = 2; d.bridges[idx(d, tx, ty)] = 3;
    }
    return d;
  };

  // single-cell verb: plank-only cell next to floor → ground restored, flat
  const d = overWall(12, 12);
  removeDeckCell(d, 3, 3);
  ok(d.bridges[idx(d, 3, 3)] === -1, 'removeDeckCell clears the plank');
  ok(d.tiles[idx(d, 3, 3)] === 1 && d.heights[idx(d, 3, 3)] === 0, 'removeDeckCell restores flat ground under a floorless cell');
  removeDeckCell(d, 1, 1); // plain ground, no bridge — must change nothing
  ok(d.tiles[idx(d, 1, 1)] === 1 && d.heights[idx(d, 1, 1)] === 0, 'removeDeckCell is a no-op on plain ground');

  // batch delete (editor deleteSelection struct branch): whole footprint becomes ground,
  // including the centre cell that touches no outside floor directly
  const del = overWall(12, 12);
  removeDeckCells(del, selectDeck(del, 4, 4));
  ok(del.bridges[idx(del, 4, 4)] === -1, 'batch removal clears every plank');
  ok(del.tiles[idx(del, 4, 4)] === 1 && del.heights[idx(del, 4, 4)] === 0, 'batch removal floods ground to the footprint centre (no slab)');

  // erase tool: clearDeckRect over the same deck restores ground too
  const e = overWall(12, 12);
  clearDeckRect(e, 3, 3, 5, 5);
  ok(e.bridges[idx(e, 4, 4)] === -1 && e.tiles[idx(e, 4, 4)] === 1, 'clearDeckRect leaves walkable ground, not a wall');

  // shrink: the cleared edge row is restored as one batch
  const r = overWall(12, 12);
  resizeDeck(r, selectDeck(r, 4, 4), 'e', false);
  ok(r.bridges[idx(r, 5, 4)] === -1, 'shrink clears the east edge');
  ok(r.tiles[idx(r, 5, 4)] === 1 && r.heights[idx(r, 5, 4)] === 0, 'shrink restores ground on the cleared edge (no slab)');
  ok(r.bridges[idx(r, 4, 4)] === 3 && r.tiles[idx(r, 4, 4)] === 0, 'shrink leaves the remaining deck cells untouched');

  // a deck segment connected to no floor (overhanging the hedge) stays void — no hole opened
  const h = blankGrid(12, 12);
  h.tiles.fill(0); // an all-wall corner of the map
  for (let tx = 2; tx <= 4; tx++) h.bridges[idx(h, tx, 2)] = 3; // a plank strip over the void
  removeDeckCells(h, [{ tx: 2, ty: 2 }, { tx: 3, ty: 2 }, { tx: 4, ty: 2 }]);
  ok(h.bridges[idx(h, 3, 2)] === -1, 'overhang removal clears the planks');
  ok(h.tiles[idx(h, 3, 2)] === 0, 'a removed deck connected to no floor stays void (no hole in the hedge)');

  // material tags are dropped with the plank
  const m = overWall(12, 12);
  setBridgeStyle(m, selectDeck(m, 4, 4), 2);
  removeDeckCells(m, selectDeck(m, 4, 4));
  ok(m.bridgeStyle[idx(m, 4, 4)] === 0, 'removal clears the stale material tag');

  // moveDeck of an elevated-only deck: the vacated source must restore ground, not slabs
  // (the repro: moving a generated ramp used to leave tiles==0/bridges==-1 at the old spot)
  const mv = overWall(14, 12);
  moveDeck(mv, selectDeck(mv, 4, 4), 4, 0);
  ok(mv.bridges[idx(mv, 4, 4)] === -1 && mv.tiles[idx(mv, 4, 4)] === 1 && mv.heights[idx(mv, 4, 4)] === 0,
    'moveDeck restores flat ground on the vacated elevated-only source (no phantom slab)');
  ok(mv.bridges[idx(mv, 8, 4)] === 3 && mv.tiles[idx(mv, 8, 4)] === 1, 'moveDeck lays the deck at the offset');
  let slabs = 0; // a slab candidate is any floorless cell left with no plank
  for (let ty = 0; ty < 12; ty++) for (let tx = 0; tx < 14; tx++) {
    if (mv.tiles[idx(mv, tx, ty)] === 0 && mv.bridges[idx(mv, tx, ty)] === -1) slabs++;
  }
  ok(slabs === 0, 'moveDeck leaves zero floorless plankless cells anywhere');

  // walk-under deck move: untouched ground keeps its sculpted height at the source
  const wu = blankGrid(14, 12);
  setHeight(wu, 3, 3, 0.5);
  fillDeck(wu, 3, 3, 5, 5, 3);
  moveDeck(wu, selectDeck(wu, 4, 4), 4, 0);
  ok(wu.bridges[idx(wu, 3, 3)] === -1 && wu.tiles[idx(wu, 3, 3)] === 1 && wu.heights[idx(wu, 3, 3)] === 0.5,
    'moveDeck keeps existing ground (and its height) at a walk-under source');

  // overlapping move (dtx=1): the re-covered cells keep planks, the trailing edge is ground
  const ov = overWall(14, 12);
  moveDeck(ov, selectDeck(ov, 4, 4), 1, 0);
  ok(ov.bridges[idx(ov, 3, 4)] === -1 && ov.tiles[idx(ov, 3, 4)] === 1, 'overlapping move restores ground on the trailing edge');
  ok(ov.bridges[idx(ov, 4, 4)] === 3 && ov.bridges[idx(ov, 6, 4)] === 3, 'overlapping move keeps planks across the overlap and leading edge');

  // material rides along with the moved deck
  const mm = overWall(14, 12);
  setBridgeStyle(mm, selectDeck(mm, 4, 4), 2);
  moveDeck(mm, selectDeck(mm, 4, 4), 4, 0);
  ok(mm.bridgeStyle[idx(mm, 8, 4)] === 2, 'moveDeck carries the material tag to the destination');
  ok(mm.bridgeStyle[idx(mm, 4, 4)] === 0, 'moveDeck clears the stale material tag at the source');
}

// --- prop elevation + vertical-aware move phantom-slab safety (WP-C) ---
{
  // a 3x3 deck at h=3 over a carved wall patch, with a prop resting on the deck
  const d = blankGrid(14, 12);
  for (let ty = 3; ty <= 5; ty++) for (let tx = 3; tx <= 5; tx++) { d.tiles[idx(d, tx, ty)] = 0; d.heights[idx(d, tx, ty)] = 2; d.bridges[idx(d, tx, ty)] = 3; }
  addProp(d, { id: 'e1', kind: 'lamp', tx: 4, ty: 4, rot: 0, scale: 1 });
  ok(d.props[0].elev === undefined, 'a fresh prop has no elev (rests on the surface)');
  nudgeProp(d, 'e1', 0.75); // surface is the deck top (3) → floats to 3.75
  ok(Math.abs(d.props.find((p) => p.id === 'e1').elev - 3.75) < 1e-9, 'nudgeProp floats a prop above its surface');
  nudgeProp(d, 'e1', -0.75); // back onto the surface → elev dropped (sparse, HZ-6)
  ok(d.props.find((p) => p.id === 'e1').elev === undefined, 'nudgeProp snaps back to the surface and drops elev');
  setPropElev(d, 'e1', 5.25);
  ok(d.props.find((p) => p.id === 'e1').elev === 5.25, 'setPropElev sets an explicit elev');
  setPropElev(d, 'e1', -3); // clamped
  ok(d.props.find((p) => p.id === 'e1').elev === 0, 'setPropElev clamps elev to >= 0');
  setPropElev(d, 'e1', 3); // equals the deck surface at (4,4) → treated as sparse
  ok(d.props.find((p) => p.id === 'e1').elev === undefined, 'setPropElev equal to the surface stays sparse');
  const round = deserializeDungeon(serializeDungeon((() => { setPropElev(d, 'e1', 6.5); return d; })()));
  ok(round.props.find((p) => p.id === 'e1').elev === 6.5, 'prop.elev round-trips verbatim through serialize → deserialize');

  // a vertical-aware group move (deck moves, prop rides) leaves NO floorless-plankless cell
  setPropElev(d, 'e1', null);
  moveDeck(d, selectDeck(d, 4, 4), 4, 0);
  movePropTo(d, 'e1', 8, 4); // the prop rides the deck horizontally
  let slabs = 0;
  for (let ty = 0; ty < 12; ty++) for (let tx = 0; tx < 14; tx++) if (d.tiles[idx(d, tx, ty)] === 0 && d.bridges[idx(d, tx, ty)] === -1) slabs++;
  ok(slabs === 0, 'vertical-aware move leaves zero floorless plankless cells (no phantom slab)');
  ok(d.bridges[idx(d, 8, 4)] === 3 && d.props.find((p) => p.id === 'e1').tx === 8, 'the deck and its prop arrive together at the offset');
}

// --- terrain brush + bucket fill ---
{
  const d = blankGrid(20, 20); // all floor (1) by default
  ok(brushTiles(d, 10, 10, 0).length === 1, 'brush size 0 = a single tile');
  ok(brushTiles(d, 10, 10, 1, 'square').length === 9, 'brush size 1 square = 3×3 = 9 tiles');
  ok(brushTiles(d, 10, 10, 2, 'square').length === 25, 'brush size 2 square = 5×5 = 25 tiles');
  ok(brushTiles(d, 0, 0, 1, 'square').length === 4, 'brush is clipped at the map edge');
  const circ = brushTiles(d, 10, 10, 2, 'circle');
  ok(circ.length > 9 && circ.length < 25, `circle brush is rounder than a square (got ${circ.length})`);

  // paint a brush footprint to wall, then bucket-fill it back to floor
  for (const c of brushTiles(d, 5, 5, 1, 'square')) setTile(d, c.tx, c.ty, 0);
  ok(d.tiles[idx(d, 5, 5)] === 0 && d.tiles[idx(d, 6, 6)] === 0, 'brush paints the whole footprint');
  const filled = floodFillTile(d, 5, 5, 1);
  ok(filled === 9, `floodFillTile recolors the contiguous wall patch (got ${filled})`);
  ok(d.tiles[idx(d, 5, 5)] === 1, 'flood-filled patch is floor again');
  ok(floodFillTile(d, 5, 5, 1) === 0, 'floodFillTile is a no-op when already the target type');

  // height sculpt: flatten an area to a level, then smooth a spike toward its neighbours
  const cells = brushTiles(d, 10, 10, 1, 'square');
  setHeightArea(d, cells, 3);
  ok(d.heights[idx(d, 10, 10)] === 3 && d.heights[idx(d, 11, 11)] === 3, 'setHeightArea flattens the footprint to a level');
  setHeight(d, 10, 10, 9); // a lone spike
  smoothHeights(d, brushTiles(d, 10, 10, 1, 'square'));
  ok(d.heights[idx(d, 10, 10)] < 9 && d.heights[idx(d, 10, 10)] > 3, 'smoothHeights pulls a spike toward its neighbours');
}

// --- rampArea: filled rectangular ground slope (WP-D) ---
{
  // flat: h0===h1 lays a level pad; every cell at that height, all walkable ground
  const f = blankGrid(20, 20);
  const flat = rampArea(f, 2, 2, 5, 4, 3, 3, 'x');
  ok(flat.length === 12, `rampArea covers the whole rect (4×3, got ${flat.length})`);
  ok(f.heights[idx(f, 2, 2)] === 3 && f.heights[idx(f, 5, 4)] === 3, 'flat ramp: every cell sits at the level height');
  ok(f.tiles[idx(f, 3, 3)] === 1, 'rampArea sets walkable ground (tiles=1)');
  ok(f.bridges[idx(f, 3, 3)] === -1, 'rampArea leaves a single ground surface (no plank)');

  // uphill along x: low at the west edge (h0=0), high at the east edge (h1=4), 5 wide = 4 steps
  const rx = blankGrid(20, 20);
  rampArea(rx, 4, 4, 8, 6, 0, 4, 'x');
  ok(rx.heights[idx(rx, 4, 5)] === 0, 'x-ramp: low end at the low-x edge');
  ok(rx.heights[idx(rx, 8, 5)] === 4, 'x-ramp: high end at the high-x edge');
  ok(rx.heights[idx(rx, 6, 5)] === 2, 'x-ramp: linear interpolation across x');
  ok(rx.heights[idx(rx, 6, 4)] === rx.heights[idx(rx, 6, 6)], 'x-ramp: constant across the perpendicular (y) axis');

  // uphill along y
  const ry = blankGrid(20, 20);
  rampArea(ry, 4, 4, 6, 8, 0, 4, 'y');
  ok(ry.heights[idx(ry, 5, 4)] === 0 && ry.heights[idx(ry, 5, 8)] === 4, 'y-ramp climbs low→high across y');
  ok(ry.heights[idx(ry, 5, 6)] === 2, 'y-ramp: linear interpolation across y');
  ok(ry.heights[idx(ry, 4, 6)] === ry.heights[idx(ry, 6, 6)], 'y-ramp: constant across the perpendicular (x) axis');

  // 1-wide degenerate: zero run along the axis → flat at h0, no divide-by-zero
  const one = blankGrid(20, 20);
  rampArea(one, 5, 2, 5, 6, 1, 5, 'x'); // x0===x1 → along==0
  ok(one.heights[idx(one, 5, 2)] === 1 && one.heights[idx(one, 5, 6)] === 1, '1-wide-along-axis ramp is flat at h0');
  ok(Number.isFinite(one.heights[idx(one, 5, 4)]), '1-wide ramp produces finite heights (no NaN)');

  // out-of-bounds clamp: a rect hanging off the grid writes only in-bounds cells, never throws
  const ob = blankGrid(10, 10);
  const cells = rampArea(ob, 8, 8, 12, 12, 0, 3, 'x');
  ok(cells.every((c) => c.tx < 10 && c.ty < 10 && c.tx >= 0 && c.ty >= 0), 'rampArea skips out-of-bounds cells');
  ok(cells.length === 4, `only the in-bounds 2×2 corner is written (got ${cells.length})`);

  // downhill past zero clamps the floor at 0
  const neg = blankGrid(20, 20);
  rampArea(neg, 2, 2, 6, 2, 4, -4, 'x');
  ok(neg.heights[idx(neg, 6, 2)] === 0, 'rampArea clamps interpolated heights to >= 0');

  // invariant: a ramp painted over solid wall leaves zero floorless-plankless cells
  const inv = blankGrid(12, 12);
  inv.tiles.fill(0); // start all wall
  let slabs = 0;
  for (const c of rampArea(inv, 2, 2, 6, 6, 0, 3, 'x')) {
    if (inv.tiles[idx(inv, c.tx, c.ty)] !== 1 || inv.bridges[idx(inv, c.tx, c.ty)] !== -1) slabs++;
  }
  ok(slabs === 0, 'rampArea over wall leaves zero floorless-plankless cells (every ramp cell is walkable ground)');

  // ramp heights round-trip through serialize (plain ground data, no new field)
  const round = deserializeDungeon(serializeDungeon(rx));
  ok(round.heights[idx(rx, 6, 5)] === rx.heights[idx(rx, 6, 5)], 'ramp heights survive serialize → deserialize');
}

// --- spawn + exit ops ---
{
  const d = blankGrid(8, 8);
  setSpawn(d, 5, 6);
  ok(d.spawn.tx === 5 && d.spawn.ty === 6, 'setSpawn moves the spawn');
  const i = addExit(d, { tx: 2, ty: 2, to: 'meadow', label: 'The Meadow', elev: 0 });
  ok(d.exits.length === 1 && i === 0, 'addExit appends');
  removeExitNear(d, 2, 2);
  ok(d.exits.length === 0, 'removeExitNear deletes the nearby exit');

  // ZONE REORDER Phase 0 (plan §11.2) — THE GATE FIELDS MUST SURVIVE THE EDITOR.
  // addExit whitelists the fields it copies, and it used to stop at {tx,ty,to,label,elev,
  // toTile,toElev} — so an exit re-authored through the editor's exit tool silently LOST its
  // gate and opened for everyone. That hole shipped with `bossGate` (four baked Elderwood
  // ascents) and `sealed` (the summit tease) already relying on it; `flagGate` (the Drey's
  // cellar hatch) is the third, and a gate kind the editor silently strips is not shippable.
  // serializeDungeon deep-clones exits wholesale (levelformat.js), so the FILE was never the
  // narrow part — this function was.
  const g = blankGrid(8, 8);
  addExit(g, { tx: 1, ty: 1, to: 'elderwood2', label: 'Up ↑', elev: 4.5, bossGate: true });
  ok(g.exits[0].bossGate === true, 'addExit preserves bossGate (the Elderwood ascents ride it)');
  addExit(g, { tx: 2, ty: 1, to: 'elderwood4', label: 'Up ↑', sealed: true, sealMsg: 'Not yet.' });
  ok(g.exits[1].sealed === true, 'addExit preserves sealed');
  ok(g.exits[1].sealMsg === 'Not yet.', 'addExit preserves sealMsg (a seal with no message is a silent refusal)');
  addExit(g, { tx: 3, ty: 1, to: 'cellar', label: 'The old cellar hatch', toElev: 0, flagGate: 'cellarFound' });
  ok(g.exits[2].flagGate === 'cellarFound', 'addExit preserves flagGate (the Drey cellar hatch)');
  ok(g.exits[2].toElev === 0, 'addExit still preserves toElev: 0 (a falsy-but-present field)');
  // …and it still drops junk: the whitelist is a whitelist, not a spread.
  addExit(g, { tx: 4, ty: 1, to: 'meadow', label: 'Out', nonsense: 'drop me' });
  ok(g.exits[3].nonsense === undefined, 'addExit still drops unknown fields (it is a whitelist, not a spread)');
  // A non-string flagGate is meaningless (game.js indexes char[flagGate]) — normalize it away
  // rather than persisting a `true` that can never match a character field.
  addExit(g, { tx: 5, ty: 1, to: 'meadow', label: 'Out', flagGate: true });
  ok(g.exits[4].flagGate === undefined, 'addExit drops a non-string flagGate (it names a char field, not a boolean)');
}

// --- prop ops ---
{
  const d = blankGrid(8, 8);
  addProp(d, { id: 'a', kind: 'tree', tx: 2, ty: 2, rot: 0, scale: 1 });
  addProp(d, { id: 'b', kind: 'lamp', tx: 4, ty: 4, rot: 0, scale: 1 });
  ok(d.props.length === 2, 'addProp appends two props');
  movePropTo(d, 'a', 5, 5);
  ok(d.props.find((p) => p.id === 'a').tx === 5, 'movePropTo relocates a prop');
  rotateProp(d, 'b', Math.PI / 4);
  ok(Math.abs(d.props.find((p) => p.id === 'b').rot - Math.PI / 4) < 1e-9, 'rotateProp turns a prop');
  scaleProp(d, 'b', 2);
  ok(d.props.find((p) => p.id === 'b').scale === 2, 'scaleProp resizes a prop');
  scaleProp(d, 'b', 100);
  ok(d.props.find((p) => p.id === 'b').scale === 5, 'scaleProp clamps to 5×');
  removePropById(d, 'a');
  ok(d.props.length === 1 && d.props[0].id === 'b', 'removePropById deletes the right prop');
}

// --- authored-decor ops ---
{
  const d = blankGrid(8, 8);
  const computed = [{ id: 'd0', type: 'greatTree', cx: 4, cy: 4, r: 2 }, { id: 'd1', type: 'groveTree', tx: 2, ty: 2, i: 0 }];
  ensureDecor(d, computed);
  ok(d.decor && d.decor.length === 2, 'ensureDecor freezes the computed list');
  ensureDecor(d, [{ id: 'x', type: 'bush' }]); // already frozen → unchanged
  ok(d.decor.length === 2, 'ensureDecor is a no-op once frozen');
  moveDecorTo(d, 'd0', 6, 7);
  ok(d.decor[0].cx === 6 && d.decor[0].cy === 7, 'moveDecorTo moves a trunk-anchored piece');
  moveDecorTo(d, 'd1', 5, 5);
  ok(d.decor[1].tx === 5 && d.decor[1].ty === 5, 'moveDecorTo moves a tile-addressed piece');
  const newId = addDecor(d, { type: 'marketWell', tx: 3, ty: 3 });
  ok(d.decor.length === 3 && d.decor[2].id === newId, 'addDecor appends a new set-piece');
  ok(newId.startsWith('dp'), 'addDecor ids use the dp- prefix (no clash with authored d-)');
  removeDecorById(d, 'd0');
  ok(d.decor.length === 2 && !d.decor.some((r) => r.id === 'd0'), 'removeDecorById deletes the right piece');
}

// --- path bridge (canopy walkway) ---
{
  const STEP_MAX = 0.75;
  // straight 2-point, width 1, flat: must match the old Span's Bresenham walkway exactly.
  {
    const a = blankGrid(24, 24), b = blankGrid(24, 24);
    layRamp(a, 3, 5, 20, 5, 4, 4);                          // old span walkway
    const res = pathDeck(b, [{ tx: 3, ty: 5, h: 4 }, { tx: 20, ty: 5, h: 4 }], 4, 1);
    let same = true;
    for (let i = 0; i < a.W * a.H; i++) if ((a.bridges[i] >= 0) !== (b.bridges[i] >= 0) || (a.bridges[i] >= 0 && a.bridges[i] !== b.bridges[i])) same = false;
    ok(same, 'straight 2-point pathDeck lays exactly the old Span walkway (no regression)');
    ok(b.bridgeStyle && b.bridgeStyle[idx(b, 3, 5)] === 4, 'pathDeck applies the chosen material (rope=4)');
    ok(res.maxStep === 0, 'flat straight path has zero step');
    ok(res.cells.every((c) => b.tiles[idx(b, c.tx, c.ty)] === 1), 'every path cell keeps walk-under floor (no floorless plank)');
  }
  // curved path (bent around an obstacle) is 4-connected — no holes in the walkable run.
  {
    const d = blankGrid(30, 30);
    const { cells } = pathDeck(d, [{ tx: 4, ty: 4 }, { tx: 15, ty: 6 }, { tx: 22, ty: 18 }], 0, 1);
    ok(cells.length > 20, `curved path rasterises a run (${cells.length} cells)`);
    const set = new Set(cells.map((c) => c.tx + ',' + c.ty));
    let connected = true;
    for (const c of cells) { if (!(set.has((c.tx + 1) + ',' + c.ty) || set.has((c.tx - 1) + ',' + c.ty) || set.has(c.tx + ',' + (c.ty + 1)) || set.has(c.tx + ',' + (c.ty - 1)) || cells.length === 1)) { connected = false; break; } }
    ok(connected, 'curved path is 4-connected (no holes)');
  }
  // width 3 lays a band ~3 tiles wide perpendicular to a straight run.
  {
    const d = blankGrid(24, 24);
    pathDeck(d, [{ tx: 4, ty: 12 }, { tx: 19, ty: 12 }], 0, 3);
    let col = 0; for (let ty = 0; ty < d.H; ty++) if (d.bridges[idx(d, 10, ty)] >= 0) col++;
    ok(col === 3, `width-3 path is 3 tiles wide across (got ${col})`);
  }
  // sloped path: start/end heights interpolate; a long enough run stays within STEP_MAX.
  {
    const d = blankGrid(40, 8);
    const { maxStep } = pathDeck(d, [{ tx: 2, ty: 4, h: 0 }, { tx: 36, ty: 4, h: 6 }], 0, 1);
    ok(d.bridges[idx(d, 2, 4)] === 0 && Math.abs(d.bridges[idx(d, 36, 4)] - 6) < 0.01, 'sloped path interpolates end heights');
    ok(maxStep <= STEP_MAX + 1e-6, `long slope stays within STEP_MAX (maxStep ${maxStep.toFixed(3)})`);
    // a short steep run reports maxStep > STEP_MAX so the editor can warn (not clamp).
    const steep = blankGrid(12, 6);
    const r2 = pathDeck(steep, [{ tx: 2, ty: 3, h: 0 }, { tx: 6, ty: 3, h: 6 }], 0, 1);
    ok(r2.maxStep > STEP_MAX, `short steep run reports a STEP_MAX-exceeding rise (${r2.maxStep.toFixed(3)})`);
  }
  // degenerate: single waypoint = a lone pad; empty = no-op.
  {
    const d = blankGrid(10, 10);
    const r = pathDeck(d, [{ tx: 5, ty: 5, h: 2 }], 0, 1);
    ok(r.cells.length === 1 && d.bridges[idx(d, 5, 5)] === 2, 'single-waypoint path lays one pad');
    ok(pathDeck(d, [], 0, 3).cells.length === 0, 'empty waypoint list is a no-op');
  }
  // out-of-bounds waypoints are clamped (cells off-map are skipped, no throw).
  {
    const d = blankGrid(12, 12);
    const { cells } = pathDeck(d, [{ tx: -5, ty: 6 }, { tx: 20, ty: 6 }], 0, 3);
    ok(cells.every((c) => c.tx >= 0 && c.ty >= 0 && c.tx < d.W && c.ty < d.H), 'OOB path cells are clamped to the grid');
    ok(cells.length > 0, 'the in-bounds part of an OOB path still lays');
  }
  // byte-stable round-trip: serialize → deserialize an untouched path bridge is identical.
  {
    const d = generateZone('drey', 810502026);
    pathDeck(d, [{ tx: 20, ty: 20, h: 3 }, { tx: 28, ty: 22, h: 3 }, { tx: 34, ty: 30, h: 3 }], 4, 3);
    const onDisk = stringifyLevel(serializeDungeon(d));
    const d2 = deserializeDungeon(JSON.parse(onDisk));
    const onDisk2 = stringifyLevel(serializeDungeon(d2));
    ok(onDisk === onDisk2, 'a path bridge round-trips byte-stable');
  }
  // pathCells is pure (no mutation of the document).
  {
    const d = blankGrid(16, 16);
    const before = d.bridges.slice();
    pathCells(d, [{ tx: 2, ty: 2 }, { tx: 12, ty: 12 }], 3);
    ok(d.bridges.every((v, i) => v === before[i]), 'pathCells does not mutate the document');
  }
}

{
  const d = generateZone('drey', 810502026);
  let seed = null;
  for (let ty = 0; ty < d.H && !seed; ty++) {
    for (let tx = 0; tx < d.W; tx++) {
      const i = idx(d, tx, ty);
      if (d.bridges[i] >= 0 && d.tiles[i] === 1 && (!d.bridgeStyle || d.bridgeStyle[i] === 0)) { seed = [tx, ty]; break; }
    }
  }
  ok(seed !== null, 'drey has at least one deck tile');
  if (seed) {
    const region = selectDeck(d, seed[0], seed[1]);
    ok(region.length >= 4, `selectDeck on a drey deck grabs a platform (got ${region.length} tiles)`);
  }
}

// --- spawn ANCHOR ops (pois.spawns): add / move / remove + sparse contract + round-trip ---
{
  const d = blankGrid(20, 20);
  const id = addSpawn(d, { kind: 'enemy', type: 'dummy', tx: 5, ty: 6 }, 'a1');
  ok(id === 'a1', 'addSpawn returns the provided id');
  ok(d.pois.spawns.length === 1 && d.pois.spawns[0].type === 'dummy', 'addSpawn records the anchor in pois.spawns');
  ok(findSpawn(d, 'a1').tx === 5 && findSpawn(d, 'a1').ty === 6, 'findSpawn locates the anchor at its tile');

  const id2 = addSpawn(d, { kind: 'node', type: 'berrybush', tx: 8, ty: 8 }, 'a2');
  const id3 = addSpawn(d, { kind: 'chest', type: 'chest', tx: 10, ty: 10, tier: 4 }, 'a3');
  ok(d.pois.spawns.length === 3, 'multiple anchors coexist (id-based, unlike keyed entities)');
  ok(findSpawn(d, 'a3').tier === 4, 'a chest anchor carries its tier');

  moveSpawn(d, 'a1', 12, 13);
  ok(findSpawn(d, 'a1').tx === 12 && findSpawn(d, 'a1').ty === 13, 'moveSpawn relocates the anchor');

  removeSpawn(d, 'a2');
  ok(d.pois.spawns.length === 2 && !findSpawn(d, 'a2'), 'removeSpawn deletes just that anchor');

  // round-trips through serialize (verbatim pois clone)
  const round = deserializeDungeon(serializeDungeon(d));
  ok(round.pois.spawns && round.pois.spawns.length === 2, 'spawns survive serialize → deserialize');
  ok(findSpawn(round, 'a1').tx === 12, 'a moved anchor keeps its position through serialize');

  // deleting the last anchor drops the key (stay sparse)
  removeSpawn(d, 'a1'); removeSpawn(d, 'a3');
  ok(d.pois.spawns === undefined, 'removeSpawn drops the spawns key when the last anchor is gone (sparse)');
  ok(serializeDungeon(d).pois.spawns === undefined, 'an anchor-free zone serializes no spawns key');
}

// --- editor-correctness: LOOT ANCHOR select → move → delete round-trip (pois.loot) ---
// The pin is a first-class selectable now; these are the ops the editor's pick/move/delete
// pipeline routes a {kind:'loot'} through. It rides pois verbatim → byte-stable round-trip.
{
  const d = blankGrid(16, 16);
  addLootAnchor(d, 4, 5, { b: 'twigSword', r: 1 });
  addLootAnchor(d, 8, 8, { b: 'redBerry', r: 0 });
  ok(d.pois.loot.length === 2, 'addLootAnchor lays two anchors');
  // SELECT: the pick pipeline resolves a tile → its anchor
  const at = lootAnchorAt(d, 4, 5);
  ok(at && at.item.b === 'twigSword' && at.item.r === 1, 'lootAnchorAt finds the anchor on a tile (the select path)');
  ok(lootAnchorAt(d, 0, 0) === null, 'lootAnchorAt returns null on a bare tile');
  // MOVE: relocate carries the item and vacates the source
  moveLootAnchor(d, 4, 5, 6, 7);
  ok(!lootAnchorAt(d, 4, 5), 'moveLootAnchor vacates the source tile');
  const moved = lootAnchorAt(d, 6, 7);
  ok(moved && moved.item.b === 'twigSword' && moved.item.r === 1, 'moveLootAnchor lands the item on the new tile');
  ok(d.pois.loot.length === 2, 'moveLootAnchor does not duplicate the anchor');
  // MOVE onto an occupied tile replaces that tile's anchor (addLootAnchor's replace rule)
  moveLootAnchor(d, 6, 7, 8, 8);
  ok(d.pois.loot.length === 1 && lootAnchorAt(d, 8, 8).item.b === 'twigSword', 'moving onto an occupied tile replaces the anchor there');
  // round-trip: anchors ride pois verbatim
  const round = deserializeDungeon(serializeDungeon(d));
  ok(round.pois.loot && round.pois.loot.length === 1 && lootAnchorAt(round, 8, 8).item.b === 'twigSword', 'loot anchors survive serialize → deserialize');
  // DELETE: removes just that anchor
  removeLootAnchorAt(d, 8, 8);
  ok(!lootAnchorAt(d, 8, 8) && d.pois.loot.length === 0, 'removeLootAnchorAt deletes the anchor');
}

// --- editor-correctness: ROTATE generalized to decor set-pieces + NPC/station facing ---
{
  // decor: rotateDecor writes a sparse `rot` and accumulates deltas about the piece's anchor
  const d = blankGrid(12, 12);
  const computed = [{ id: 'd0', type: 'marketStall', tx: 4, ty: 4 }];
  ensureDecor(d, computed);
  ok(!('rot' in d.decor[0]), 'a fresh set-piece carries no rot (unrotated → byte-identical)');
  rotateDecor(d, 'd0', Math.PI / 4);
  ok(Math.abs(d.decor[0].rot - Math.PI / 4) < 1e-9, 'rotateDecor turns a set-piece');
  rotateDecor(d, 'd0', Math.PI / 4);
  ok(Math.abs(d.decor[0].rot - Math.PI / 2) < 1e-9, 'rotateDecor accumulates deltas');
  // NPC facing: rotateEntity writes poi.rot (the numeric facing the render reads), NPCs start
  // from the south-facing default (Math.PI) so the first nudge turns from the visible pose.
  d.pois = { npcs: { sprig: { tx: 3, ty: 3 } }, stations: { bell: { tx: 6, ty: 6 } } };
  ok(!('rot' in d.pois.npcs.sprig), 'a placed NPC has no authored facing until rotated');
  rotateEntity(d, 'npcs', 'sprig', 0.5);
  ok(Math.abs(d.pois.npcs.sprig.rot - (Math.PI + 0.5)) < 1e-9, 'rotateEntity turns an NPC from the south-facing default (facing changes)');
  rotateEntity(d, 'npcs', 'sprig', 0.5);
  ok(Math.abs(d.pois.npcs.sprig.rot - (Math.PI + 1.0)) < 1e-9, 'rotateEntity accumulates NPC facing deltas');
  // stations start from 0 (their meshes have no south-facing default)
  rotateEntity(d, 'stations', 'bell', 0.25);
  ok(Math.abs(d.pois.stations.bell.rot - 0.25) < 1e-9, 'rotateEntity turns a station from a 0 default');
  // setEntity preserves an authored facing across a relocate (like `custom`)
  setEntity(d, 'npcs', 'sprig', 9, 9);
  ok(d.pois.npcs.sprig.tx === 9 && Math.abs(d.pois.npcs.sprig.rot - (Math.PI + 1.0)) < 1e-9, 'setEntity keeps the authored facing when moving an NPC');
  // a non-existent target is a graceful no-op (a portal/tile in a mixed rotate never throws)
  rotateDecor(d, 'nope', 1); rotateEntity(d, 'npcs', 'ghost', 1);
  ok(true, 'rotate ops on a missing target are graceful no-ops');
  // round-trip: rot rides pois/decor verbatim (format bumped to 3, but sparse + defaulted)
  const round = deserializeDungeon(serializeDungeon(d));
  ok(Math.abs(round.decor[0].rot - Math.PI / 2) < 1e-9, 'decor rot survives serialize → deserialize');
  ok(Math.abs(round.pois.npcs.sprig.rot - (Math.PI + 1.0)) < 1e-9, 'NPC facing survives serialize → deserialize');
  ok(serializeDungeon(d).format === 5, 'a level with authored rot carries the current format (5)');
}

// --- SEC/HZ-Grief: the anti-grief tile clamp is enforced on LOAD, not just on authoring ---
// The clamp used to live only in addTileType (an editor-side authoring helper). The SAVE path
// never called it, so a crafted `tileTypes` rode verbatim to disk and back into live collision.
// deserializeDungeon is now the choke point, which is what makes the save path, /levelrestore AND
// the boot loader all inherit it — a hostile draft already on the volume is neutralized at reboot.
{
  const hostile = {
    format: 3, W: 6, H: 6,
    spawn: { tx: 1, ty: 1 },
    tiles: ['0,6', '0,6', '0,6', '0,6', '0,6', '0,6'],
    heights: [], bridges: [], rooms: [], exits: [], pois: {}, props: [],
    tileType: ['7:1', '8:2', '9:3'],
    tileTypes: [
      { id: 1, key: 'insta', label: 'Instakill', walkable: true, heightDelta: 0, materialId: 0, hex: 0xff0000, damage: 1e9 },
      { id: 2, key: 'speed', label: 'Speed hack', walkable: true, heightDelta: 0, materialId: 0, hex: 0x00ff00, slowMult: 50 },
      { id: 3, key: 'junk', label: 'Junk', walkable: 'yes', heightDelta: NaN, materialId: 0, hex: 0x0000ff, climbTop: 'top', damage: -5, slowMult: 0.00001 },
    ],
  };
  const d = deserializeDungeon(hostile);
  const byId = (id) => d.tileTypes.find((t) => t.id === id);
  ok(byId(1).damage === TILE_DAMAGE_MAX, `EXPLOIT A: damage:1e9 is clamped to TILE_DAMAGE_MAX on load (got ${byId(1).damage})`);
  ok(!('slowMult' in byId(2)), 'EXPLOIT B: slowMult:50 (a server-blessed speed hack) is dropped on load — the ≤1 half of the clamp now applies');
  ok(byId(3).walkable === true && byId(3).heightDelta === 0, 'a non-finite heightDelta / non-boolean walkable is defaulted on load (collision can never read NaN)');
  ok(!('climbTop' in byId(3)), 'a non-finite climbTop is dropped on load (climbColumnAt falls back to its auto-resolve)');
  ok(!('damage' in byId(3)), 'a negative damage is dropped on load (sparse contract kept — a default is absent, not written)');
  ok(byId(3).slowMult === TILE_SLOW_MIN, `a below-floor slowMult is clamped up to TILE_SLOW_MIN (got ${byId(3).slowMult})`);

  // The clamp survives the round-trip: what gets re-serialized to disk is the CLAMPED registry,
  // so re-loading a saved hostile draft can never reconstitute the original values.
  const again = deserializeDungeon(serializeDungeon(d));
  ok(again.tileTypes.find((t) => t.id === 1).damage === TILE_DAMAGE_MAX, 'the clamped registry is what round-trips to disk (a saved hostile draft stays clamped)');

  // Junk entries are dropped rather than repaired — an id outside the per-cell Uint8Array's range
  // could never resolve anyway (typeDefAt matches on id).
  const junky = deserializeDungeon({ ...hostile, tileTypes: [null, 'nope', { id: 0 }, { id: 999 }, { id: -1 }, { id: 4, key: 'ok', walkable: true, heightDelta: 0 }] });
  ok(junky.tileTypes.length === 1 && junky.tileTypes[0].id === 4, `malformed registry entries are dropped on load (kept ${junky.tileTypes.length})`);

  // Byte-stability: a WELL-FORMED registry is untouched — the sanitizer clamps in place and
  // preserves key order, so the on-disk SHAPE is unchanged and the tileTypes clamp itself moves
  // no version (the 3 -> 4 bump this suite now asserts belongs to the BRICK bundle, not to it).
  const cleanTypes = [{ id: 1, key: 'bark', label: '🌳 Tree bark', walkable: false, heightDelta: 0, materialId: 0, hex: 0x6b4a2b, climbable: true }];
  const clean = { ...hostile, tileTypes: cleanTypes };
  ok(JSON.stringify(deserializeDungeon(clean).tileTypes) === JSON.stringify(cleanTypes), 'a clean registry is left byte-identical (key order + every unpoliced field preserved)');
  ok(stringifyLevel(serializeDungeon(deserializeDungeon(clean))) === stringifyLevel(serializeDungeon(deserializeDungeon(serializeDungeon(deserializeDungeon(clean))))), 'a clean registry round-trips byte-identically through the sanitizer');
  ok(serializeDungeon(deserializeDungeon(clean)).format === 5, 'a clamp-on-load does NOT change the on-disk shape (the version is the bundle\'s, currently 5)');
}

// --- SEC belt-and-braces: tileSlowMultAt clamps on READ too -------------------
// The value multiplies the server's OWN anti-teleport clamp in handleMove, so a >1 slowMult
// arriving from ANY path (a hand-edited draft, a generator, a hot-patched registry) must never
// loosen it. Poisoned here directly, BYPASSING the load-time sanitizer, to test the read guard.
{
  const d = blankGrid(6, 6);
  d.tileType = new Uint8Array(36);
  d.tileType[idx(d, 2, 2)] = 1;
  const cell = tileToWorld(2, 2);
  d.tileTypes = [{ id: 1, key: 'x', label: 'x', walkable: true, heightDelta: 0, slowMult: 50 }];
  ok(tileSlowMultAt(d, cell.x, cell.z, 0) === 1, 'tileSlowMultAt clamps a >1 slowMult to 1 on read (never speeds the mover up / loosens the anti-teleport clamp)');
  d.tileTypes[0].slowMult = 0.00001;
  ok(tileSlowMultAt(d, cell.x, cell.z, 0) === TILE_SLOW_MIN, 'tileSlowMultAt clamps a below-floor slowMult up to TILE_SLOW_MIN on read (never freezes you solid)');
  d.tileTypes[0].slowMult = NaN;
  ok(tileSlowMultAt(d, cell.x, cell.z, 0) === 1, 'tileSlowMultAt reads a non-finite slowMult as 1');
  d.tileTypes[0].slowMult = 0.5;
  ok(tileSlowMultAt(d, cell.x, cell.z, 0) === 0.5, 'a legitimate in-range slowMult is passed through unchanged');
}

// --- SEC: dimensions are validated BEFORE the decoder allocates anything ------
// deserializeDungeon allocated `new Uint8Array(W*H)` + two Float32Arrays on UNVALIDATED W/H — and
// then `.fill(-1)`-wrote one of them — so a ~200-byte payload committed the process to ~18 GB.
// Under a container memory limit that is an OOM kill, which no try/catch can absorb. The guard now
// runs at the TOP of the function, so every caller inherits it.
{
  const base = { format: 3, spawn: { tx: 1, ty: 1 }, tiles: [], heights: [], bridges: [], rooms: [], exits: [], pois: {}, props: [] };
  const throwsWith = (json) => { try { deserializeDungeon(json); return null; } catch (e) { return e.message; } };

  const oomMsg = throwsWith({ ...base, W: 200000, H: 10000 });
  // The message proves WHICH code threw: our guard, not the allocator ("Invalid typed array
  // length" / "Array buffer allocation failed") — i.e. nothing was reserved before the refusal.
  ok(/dimensions/.test(oomMsg || ''), `the OOM payload is refused by the dimension guard, not the allocator (got: ${oomMsg})`);
  ok(!/typed array|allocation/i.test(oomMsg || ''), 'no typed array was allocated before the refusal (the allocate-then-fill path is never reached)');

  ok(/dimensions/.test(throwsWith({ ...base, W: 2e9, H: 1 }) || ''), 'a single huge dimension is refused too');
  ok(throwsWith({ ...base, W: 1.5, H: 10 }) !== null, 'a non-integer W is refused');
  ok(throwsWith({ ...base, W: 10, H: NaN }) !== null, 'a NaN H is refused');
  ok(throwsWith({ ...base, W: '10', H: '10' }) !== null, 'a string W/H is refused (no coercion)');
  ok(throwsWith({ ...base, W: -10, H: 10 }) !== null, 'a negative W is refused');
  ok(throwsWith({ ...base, W: 0, H: 10 }) !== null, 'a zero W is refused');
  ok(throwsWith(null) !== null, 'a non-object document is refused');
  // The ceiling itself: exactly MAX_LEVEL_CELLS is fine, one cell more is not.
  ok(throwsWith({ ...base, W: MAX_LEVEL_CELLS, H: 1 }) === null, 'a level of exactly MAX_LEVEL_CELLS cells still loads');
  ok(throwsWith({ ...base, W: MAX_LEVEL_CELLS + 1, H: 1 }) !== null, 'one cell past MAX_LEVEL_CELLS is refused');
}

// --- EDITOR E2E M3: a stair / span / switchback drawn on a DIAGONAL must be walkable ---
// lineCells was plain Bresenham: on a diagonal it stepped x and y together, leaving a chain of
// cells that touch only at their corners, and movement + the reachability BFS are 4-neighbour.
// A suspension bridge spanned between two platforms on a diagonal said "spanned" and left the far
// platform unreachable (found walking the creator journey with real input).
{
  const fourConnected = (cells) => cells.every((c, i) => i === 0 || Math.abs(c[0] - cells[i - 1][0]) + Math.abs(c[1] - cells[i - 1][1]) === 1);
  for (const [a, b, c2, d2] of [[13, 18, 18, 14], [0, 0, 3, 3], [5, 5, 0, 2], [2, 9, 7, 1], [4, 4, 4, 4]]) {
    const cells = lineCells(a, b, c2, d2);
    ok(fourConnected(cells), `lineCells(${a},${b} -> ${c2},${d2}) is 4-connected`);
    ok(cells[0][0] === a && cells[0][1] === b && cells.at(-1)[0] === c2 && cells.at(-1)[1] === d2, `lineCells(${a},${b} -> ${c2},${d2}) runs end to end`);
    ok(cells.length === Math.abs(c2 - a) + Math.abs(d2 - b) + 1, `lineCells(${a},${b} -> ${c2},${d2}) has exactly dx + dy + 1 cells`);
  }
  // an axis-aligned line is byte-identical to before: every committed stair and span stays put
  ok(JSON.stringify(lineCells(0, 0, 5, 0)) === JSON.stringify([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]), 'an axis-aligned line is unchanged');
  ok(JSON.stringify(lineCells(3, 7, 3, 4)) === JSON.stringify([[3, 7], [3, 6], [3, 5], [3, 4]]), 'a vertical line is unchanged');
  // the journey's own case: platform A at (10..13, 17..20), platform B at (17..19, 12..14), both at 3,
  // ground stair to A, and a diagonal span from A's corner to B's. B's top must be reachable.
  const d = blankGrid(26, 26);
  d.spawn = { tx: 22, ty: 22 };
  fillDeck(d, 10, 17, 13, 20, 3);
  fillDeck(d, 17, 12, 19, 14, 3);
  layRamp(d, 14, 19, 19, 19, 2.25, 0); // a ground stair off A's east side (0.45 per cell)
  addSpan(d, 13, 17, 17, 14);
  const res = checkZoneReachable(d);
  ok(res.ok, `a diagonal suspension bridge joins the two platforms (zone check: ${res.failures.map((f) => f.kind + ' ' + f.msg).join('; ') || 'ok'})`);
}

// --- EDITOR E2E M5: a platform failure in the zone check says WHERE ---
// It used to read "deck: decks 33/43 deck tiles are dual-layer walkable": no tile (so the editor
// could not offer "Show me the first one") and engine vocabulary.
{
  const d = blankGrid(16, 16);
  d.spawn = { tx: 1, ty: 1 };
  fillDeck(d, 8, 8, 10, 10, 3); // a platform nobody can get onto
  const res = checkZoneReachable(d);
  const f = res.failures.find((x) => x.kind === 'deck');
  ok(!!f && Number.isInteger(f.tx) && Number.isInteger(f.ty), 'a stranded platform failure carries a tile');
  ok(!!f && f.tx >= 8 && f.tx <= 10 && f.ty >= 8 && f.ty <= 10, 'the tile is ON the stranded platform');
  ok(!!f && /cannot be walked/.test(f.msg) && /stair/.test(f.msg) && !/dual-layer/.test(f.msg), `the message is plain words with a way out ("${f && f.msg}")`);
}

// --- EDITOR E2E (D4): a village-piece edit on a map whose decor is already frozen ---
// Once a stair's rail (or any hand-placed set-piece) froze the decor list, a POI edit used to change
// the level and draw nothing. The derived difference is applied instead; hand-placed records stay.
{
  const d = { decor: [{ id: 'd0', type: 'groveTree', tx: 3, ty: 3, i: 0 }, { id: 'dpx', type: 'stairRail', ax: 1, ay: 1, bx: 4, by: 1, h0: 3, h1: 0 }] };
  const before = [{ id: 'd0', type: 'groveTree', tx: 3, ty: 3, i: 0 }];
  const after = [{ id: 'd0', type: 'groveTree', tx: 3, ty: 3, i: 0 }, { id: 'd1', type: 'hut', tx: 6, ty: 6, i: 0 }];
  ok(applyDerivedDecorDiff(d, before, after) === 0, 'an added derived piece needs no removal');
  ok(d.decor.some((r) => r.type === 'hut' && r.tx === 6) && d.decor.some((r) => r.type === 'stairRail'), 'the new hut is drawn and the hand-placed stair rail stays');
  ok(new Set(d.decor.map((r) => r.id)).size === d.decor.length, 'every decor id is still unique');
  const moved = [{ id: 'd0', type: 'groveTree', tx: 9, ty: 3, i: 0 }, { id: 'd1', type: 'hut', tx: 6, ty: 6, i: 0 }];
  ok(applyDerivedDecorDiff(d, after, moved) === 0, 'moving a derived piece finds the old record to remove');
  ok(d.decor.filter((r) => r.type === 'groveTree').length === 1 && d.decor.find((r) => r.type === 'groveTree').tx === 9, 'the grove tree moved: one record, at the new tile');
  // a derived piece the owner had already hand-moved: nothing to remove, and the caller is told
  const hand = { decor: [{ id: 'q', type: 'groveTree', tx: 20, ty: 20, i: 0 }] };
  ok(applyDerivedDecorDiff(hand, [{ type: 'groveTree', tx: 3, ty: 3, i: 0 }], [{ type: 'groveTree', tx: 4, ty: 3, i: 0 }]) === 1, 'a removal that matches nothing is reported, not guessed at');
  ok(hand.decor.some((r) => r.id === 'q' && r.tx === 20), 'the hand-moved record is left alone');
}

// --- EDITOR E2E: a bridge's towers and a stair's rail travel with their walkway ---
{
  const d = blankGrid(20, 20);
  d.decor = [];
  addDecor(d, addSpan(d, 3, 5, 8, 5));
  addDecor(d, { type: 'stairRail', ax: 1, ay: 1, bx: 1, by: 4, h0: 3, h1: 0 });
  const walkway = [];
  for (let x = 3; x <= 8; x++) walkway.push({ tx: x, ty: 5 });
  const recs = decorOnRegion(d, walkway);
  ok(recs.length === 1 && recs[0].type === 'spanBridge', 'the span walkway carries its towers record, and not the unrelated stair rail');
  ok(decorOnRegion(d, walkway.slice(0, 3)).length === 0, 'a region holding only one end of a bridge does not claim it');
}

console.log(failures === 0 ? 'LEVELEDIT PASS' : `LEVELEDIT FAIL (${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
