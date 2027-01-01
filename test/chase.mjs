import { ZONE_DEFS, generateZone, isWalkableWorld, bridgeAt, TILE, STEP_MAX, STAIR_STEP, stairAt } from '../shared/dungeon.js';
import { canEnemyReach, standHeightAt, mobHeightAt, sameSurface, onLog } from '../server/reach.js';
import { walkTo } from '../server/walk.js';
import { floorUnder } from '../shared/solids.js';

let failed = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); if (!c) failed++; };
let seed = 20261223;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

const HILLY = ['meadow', 'glade', 'bramblewood', 'cellar', 'warren', 'canopy', 'boughmarket', 'summithold',
  'stonebough', 'scarp', 'aerie', 'shadegate', 'watchthrone', 'elderwood1', 'elderwood4', 'depths:1', 'depths:2'];
let drops = 0, walks = 0;
for (const id of HILLY) {
  const d = generateZone(id, 810502026);
  const spots = [];
  for (let ty = 1; ty < d.H - 1; ty++) for (let tx = 1; tx < d.W - 1; tx++) {
    const x = (tx + 0.5) * TILE, z = (ty + 0.5) * TILE;
    if (isWalkableWorld(d, x, z)) spots.push({ x, z, elev: standHeightAt(d, x, z) });
    // …and up on every bridge and deck, where most of the hilltops lead
    const top = bridgeAt(d, tx, ty);
    if (top >= 0) spots.push({ x, z, elev: top, deck: true });
  }
  let n = 0, stuck = 0, arrived = 0;
  for (let tries = 0; tries < 20000 && n < 60; tries++) {
    const from = spots[rnd() * spots.length | 0], p = spots[rnd() * spots.length | 0];
    const far = Math.hypot(from.x - p.x, from.z - p.z);
    if (from.deck || far < 5 || far > 13 || sameSurface(from.elev, p.elev)) continue;
    const e = { x: from.x, z: from.z };
    if (!canEnemyReach(d, e, p)) continue;
    n++;
    let there = false, still = 0;
    for (let i = 0; i < 250 && !there; i++) {
      const before = mobHeightAt(d, e), ox = e.x, oz = e.z;
      walkTo(d, e, p, 4, 0.1, i * 100);
      const h = mobHeightAt(d, e);
      walks++;
      still = Math.hypot(e.x - ox, e.z - oz) < 0.02 ? still + 1 : 0;
      // (nor is a turn of a stair: its squares are up to STAIR_STEP apart, and both of them are the same stair)
      const step = Math.abs(h - before) <= STAIR_STEP && stairAt(d, ox, oz, before) && stairAt(d, e.x, e.z, h);
      if (!step && Math.abs(h - floorUnder(d, ox, oz, before)) > STEP_MAX && Math.abs(h - before) > STEP_MAX) drops++;   // (hopping down off a log is no fall)
      there = Math.hypot(e.x - p.x, e.z - p.z) < (onLog(d, p) ? 2.4 : 1.7) && sameSurface(h, floorUnder(d, p.x, p.z, p.elev));   // (enemies.js LOG_REACH: a quarry up on a boulder is bitten from beside it)
    }
    // Not there yet is fine while it is still walking a long way round, and so is having given up (then
    // its quarry's blows no longer count either). Standing still while it can be hurt is the bug.
    if (there) arrived++;
    else if (still > 10 && canEnemyReach(d, e, p)) stuck++;
  }
  ok(n >= 10, `${id}: has other-level chases to walk (${n})`);
ok(stuck === 0, `${id}: no mob stands stuck where a squirrel on another level can shoot it (${stuck} of ${n})`);
  ok(arrived >= n * 0.85, `${id}: …and nearly all of them get there (${arrived} of ${n})`);
}
ok(drops === 0, `no mob falls off a cliff or through a bridge on the way (${drops} in ${walks} steps)`);

console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
