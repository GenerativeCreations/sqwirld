// test/outpost.mjs: the outposts on the road (cozy treehouses; outposts 2). shared/dungeon.js plants a
// crown outpost in a tree (plantCrownOutpost: the Meadow's Oakrest, the Bramblewood's Thornrest, the High
// Canopy's Gloamrest) and a ledge camp on the floor that is there (plantLedgeOutpost: Crownreach's Windward
// Camp, on a baked Elderwood tier, through ZONE_OUTPOSTS). What it holds, per zone, on the shipped seed and a
// spread of others (a baked tier is the same on every seed):
//   · the shipped seed has its camp; Oakrest is where v48 put it (the outposts-2 knobs default to its rule);
//   · every camp cell is real floor at the camp's height; a crown camp's bole tops out onto its deck
//     (climbColumnAt from a bark cell beside the deck mantles onto a deck cell);
//   · the house cell is solid from the camp (no layer at all) and not floor underneath, and a walk from the
//     camp into it is refused;
//   · the keeper and the perch stand on the camp at its height, and are not the same cell or the house;
//   · every keeper is a shop with its own shelf of real items and lines without an em dash; the perch is a
//     flight station; laying a camp over a baked tier twice lays it once.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { generateZone, generateMeadow, registerBakedLevel, plantZoneOutposts, ZONE_OUTPOSTS, topHeightAt, layersAt, canMoveTo, tileToWorld, climbColumnAt, isFloor } from '../shared/dungeon.js';
import { NPC_DEFS, STATION_DEFS } from '../server/npcs.js';
import { BASES } from '../shared/items.js';

registerBakedLevel('elderwood4', JSON.parse(fs.readFileSync(new URL('../shared/levels/elderwood4.json', import.meta.url), 'utf8')));

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const SHIPPED = 810502026;
const SEEDS = [SHIPPED, 1, 7, 42, 1234, 99991, 2026, 31337];
const ZONES = { meadow: 'Oakrest', bramblewood: 'Thornrest', canopy: 'Gloamrest', elderwood4: 'Windward Camp' };

for (const [zone, name] of Object.entries(ZONES)) {
  for (const seed of SEEDS) {
    const d = generateZone(zone, seed);
    const o = (d.pois.outposts || [])[0];
    if (!o) { console.log(`  · ${zone} seed ${seed}: nothing fits a camp (allowed; the shipped seed must have one)`); assert.notEqual(seed, SHIPPED, `the shipped ${zone} has its camp`); continue; }
    const tag = `${zone} ${seed}`;
    ok(o.name === name && (d.pois.outposts || []).length === 1, `${tag}: one camp, ${o.name}`);
    for (const [x, y] of o.deck) ok(layersAt(d, x, y).some((h) => Math.abs(h - o.h) <= 0.5), `${tag}: camp cell ${x},${y} walks at ${o.h}`);
    ok(layersAt(d, o.tx, o.ty).length === 0 && !isFloor(d, o.tx, o.ty), `${tag}: the house cell ${o.tx},${o.ty} is solid (no layer, no floor)`);
    const near = o.deck.find(([x, y]) => Math.abs(x - o.tx) + Math.abs(y - o.ty) === 1);
    const a = tileToWorld(near[0], near[1]), b = tileToWorld(o.tx, o.ty);
    ok(!canMoveTo(d, a.x, a.z, (a.x + b.x) / 2 + (b.x - a.x) * 0.3, (a.z + b.z) / 2 + (b.z - a.z) * 0.3, 0.45, o.h, true), `${tag}: a walk from the camp into the house is refused`);
    if (o.tree) {
      const t = d.pois.canopyTrees.find((c) => c.id === o.tree);
      ok(t && t.seat === o.h, `${tag}: the camp stands in crown tree ${o.tree} at its seat ${o.h}`);
      let mantles = false;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const col = climbColumnAt(d, t.tx + dx, t.ty + dy);
        if (!col || !col.mantle) continue;
        const mt = { tx: Math.floor(col.mantle.x / 2), ty: Math.floor(col.mantle.z / 2) };
        if (o.deck.some(([x, y]) => x === mt.tx && y === mt.ty)) mantles = true;
      }
      ok(mantles, `${tag}: the bole's climb tops out onto the deck`);
    } else ok(o.ledge === true, `${tag}: a camp with no tree is a ledge camp`);
    const k = d.pois.npcs[o.keeper], p = d.pois.stations[o.perch];
    ok(topHeightAt(d, k.tx, k.ty) === o.h && topHeightAt(d, p.tx, p.ty) === o.h, `${tag}: the keeper (${k.tx},${k.ty}) and the perch (${p.tx},${p.ty}) stand on the camp`);
    ok(!(k.tx === p.tx && k.ty === p.ty) && !(k.tx === o.tx && k.ty === o.ty) && !(p.tx === o.tx && p.ty === o.ty), `${tag}: the keeper, the perch and the house are three cells`);
    const def = NPC_DEFS[o.keeper];
    ok(def && def.kind === 'shop' && def.stock.length >= 4 && def.stock.every((s) => BASES[s.b]), `${tag}: ${def && def.name} is a shop with her own shelf of real items`);
    ok(!/—/.test(JSON.stringify(def)), `${tag}: no em dash in her lines`);
    ok(STATION_DEFS[o.perch] && STATION_DEFS[o.perch].kind === 'flight', `${tag}: the perch is a flight station`);
  }
}
// Oakrest is where v48 put it: the outposts-2 knobs default to the Meadow's own rule
{
  const o = generateZone('meadow', SHIPPED).pois.outposts[0];
  ok(o.tx === 56 && o.ty === 17 && o.side.join() === '1,0', `Oakrest's house stays at 56,17 off the bole's east side (${o.tx},${o.ty})`);
}
// the Meadow keeps its 54 saplings, none under the deck
{
  const d = generateMeadow(SHIPPED);
  ok(d.props.length === 54, 'the 54 saplings are planted');
  const deck = new Set(d.pois.outposts[0].deck.map(([x, y]) => x + ',' + y));
  ok(!d.props.some((q) => deck.has(q.tx + ',' + q.ty)), 'no sapling stands under the deck');
}
// a camp laid over a baked tier is laid once (a re-run, or a draft saved with it already in, adds nothing)
{
  const d = generateZone('elderwood4', SHIPPED);
  ok(plantZoneOutposts(d, 'elderwood4') === null && d.pois.outposts.length === 1, 'planting Windward Camp again lays nothing');
  ok(Object.keys(ZONE_OUTPOSTS).every((z) => ZONES[z]), 'every ZONE_OUTPOSTS row is checked here');
}

console.log(`\nOUTPOST PASS (${n})`);
