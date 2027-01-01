import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-cellardoor-'));
const D = await import('../shared/dungeon.js');
const { reachable } = await import('../shared/reachability.js');

let failed = 0, passed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (cond) passed++; else failed++; };
const cheb = (a, b) => Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));

console.log('the cellar\'s Bramblewood door is its own exit, on the way to the boss');
for (const seed of [810502026, 777, 12345, 1, 2, 3, 4, 5]) {
  const d = D.generateZone('cellar', seed);
  const hatch = d.exits.find((e) => e.to === 'drey');
  const door = d.exits.find((e) => e.to === 'bramblewood');
  const land = d.pois.bramblewoodLanding;
  const br = d.pois.bossRoom;
  const inBoss = door && br && door.tx >= br.x && door.tx < br.x + br.w && door.ty >= br.y && door.ty < br.y + br.h;
  const seen = reachable(d).seenTiles;
  const r = (t) => !!t && !!seen[t.ty * d.W + t.tx];
  ok(!!door && !!hatch && cheb(door, hatch) >= 10, `seed ${seed}: the Bramblewood door (${door && [door.tx, door.ty]}) is in another part of the cellar from the hatch (${hatch && [hatch.tx, hatch.ty]}): ${door && hatch && cheb(door, hatch)} tiles`);
  ok(!!door && !inBoss && r(door) && r(land) && d.pois.bramblewoodDoor.tx === door.tx,
    `seed ${seed}: …not in the Rat King's room, and walkable to, with a landing two tiles out (${land && [land.tx, land.ty]})`);
  const pd = Math.hypot(door.tx - d.pois.boss.tx, door.ty - d.pois.boss.ty), ps = Math.hypot(door.tx - d.spawn.tx, door.ty - d.spawn.ty);
  ok(pd < Math.hypot(d.spawn.tx - d.pois.boss.tx, d.spawn.ty - d.pois.boss.ty) || ps > 10, `seed ${seed}: …and on the way to the boss rather than back at the way in (${ps.toFixed(0)} tiles from the spawn, ${pd.toFixed(0)} from the boss)`);
}
{
  // PROVEN-FAIL: where it stood
  const d = D.generateZone('cellar', 810502026);
  const old = { tx: d.spawn.tx + 2, ty: d.spawn.ty + 2 };
  const hatch = d.exits.find((e) => e.to === 'drey');
  ok(cheb(old, hatch) < 10, `PROVEN-FAIL: the old door (spawn + 2, (${old.tx},${old.ty})) stood ${cheb(old, hatch)} tiles from the hatch, on the same apron`);
}

console.log('coming down from the Bramblewood lands beside that door');
{
  const { S } = await import('../server/state.js');
  const persistence = await import('../server/persistence.js');
  const { buildZones } = await import('../server/zones.js');
  const game = await import('../server/game.js');
  persistence.load();
  buildZones(810502026);
  const down = S.zones.get('bramblewood').portals.find((p) => p.to === 'cellar');
  const cellar = S.zones.get('cellar').dungeon;
  const at = game.portalArrival(down);
  const door = cellar.exits.find((e) => e.to === 'bramblewood');
  ok(!!down && down.toPoi === 'bramblewoodLanding' && !!at && at.tx === cellar.pois.bramblewoodLanding.tx && at.ty === cellar.pois.bramblewoodLanding.ty,
    `the Bramblewood's door down names the cellar's landing, and the server resolves it there (${at && [at.tx, at.ty]})`);
  ok(!!at && cheb(at, door) === 2 && D.isFloor(cellar, at.tx, at.ty), '…two tiles out from the door back up, on open floor (not on the door, so the arrival does not walk straight back out)');
  const up = S.zones.get('cellar').portals.find((p) => p.to === 'drey');
  ok(!!up && !up.toPoi && game.portalArrival(up) === up.toTile, 'a door with no toPoi travels exactly as before');
}

console.log(failed ? `\nCELLAR DOOR FAIL (${failed} failed, ${passed} passed)` : `\nCELLAR DOOR PASS (${passed})`);
process.exit(failed ? 1 : 0);
