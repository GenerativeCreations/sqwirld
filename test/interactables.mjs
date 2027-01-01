import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-interactables-'));
const D = await import('../shared/dungeon.js');
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
persistence.load();
buildZones(777);

let failed = 0, passed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (cond) passed++; else failed++; };

const OVERHEAD = 2.5;     // a layer this far over the feet is a deck or a roof, not a step
const ROOT_SPAN = 2;      // a great trunk's roots reach this many radii from its centre
const ROOT_TOP = 4;       // an interactable standing this high is on the trunk's walkways, above them

// The problems one interactable has, in words (empty when it stands in the open).
export function interactableProblems(d, n) {
  const t = D.worldToTile(n.x, n.z);
  const e = n.elev || 0;
  const out = [];
  const tt = D.tileTypeAt(d, t.tx, t.ty);
  if (D.isClimbable(d, t.tx, t.ty) || (tt && tt.key === 'trunk')) out.push(`stands inside a trunk (${t.tx},${t.ty})`);
  const over = D.layersAt(d, t.tx, t.ty).filter((h) => h > e + OVERHEAD);
  if (over.length) out.push(`stands under a deck or roof at ${over.join('/')} (${t.tx},${t.ty})`);
  if (e < ROOT_TOP && !n.patrol) {
    for (const k of ['trunk', 'trunk2']) {
      const tk = d.pois && d.pois[k];
      if (!tk || !(tk.r >= 3)) continue;
      const dist = Math.hypot(t.tx - tk.cx, t.ty - tk.cy);
      if (dist < tk.r * ROOT_SPAN) out.push(`stands in the ${k}'s root mass (${dist.toFixed(1)} tiles from its centre, roots reach ${tk.r * ROOT_SPAN})`);
    }
  }
  return out;
}

console.log('every interactable, in every zone, stands in the open');
let count = 0, zones = 0;
const bad = [];
for (const [id, z] of S.zones) {
  if (!z.dungeon || !z.npcs || !z.npcs.length) continue;
  zones++;
  for (const n of z.npcs) {
    count++;
    const why = interactableProblems(z.dungeon, n);
    if (why.length) bad.push(`${id} ${n.key || n.name}: ${why.join('; ')}`);
  }
}
ok(zones >= 6 && count >= 40, `checked ${count} interactables in ${zones} zones`);
ok(bad.length === 0, `none stands inside a trunk, under a deck or roof, or in a great trunk's root mass${bad.length ? ': ' + bad.join(' | ') : ''}`);

// The Drey's three, where the owner found them, and where they stand now.
{
  const drey = S.zones.get('drey');
  const at = (key) => drey.npcs.find((n) => n.key === key);
  const fake = (tx, ty) => { const w = D.tileToWorld(tx, ty); return { x: w.x, z: w.z, elev: 0 }; };
  ok(interactableProblems(drey.dungeon, fake(50, 60)).length > 0 && interactableProblems(drey.dungeon, fake(49, 59)).length > 0 && interactableProblems(drey.dungeon, fake(57, 57)).length > 0,
    'PROVEN-FAIL: the noticeboard (50,60), the carving post (49,59) and the shrine (57,57) where they stood fail the rule');
  const spawn = D.tileToWorld(drey.dungeon.spawn.tx, drey.dungeon.spawn.ty);
  for (const key of ['noticeboard', 'carve', 'shrine']) {
    const n = at(key);
    const dist = n && Math.hypot(n.x - spawn.x, n.z - spawn.z) / D.TILE;
    ok(!!n && dist <= 7, `the ${key} stands on the arrival lawn, ${dist && dist.toFixed(1)} tiles from where a squirrel arrives`);
  }
}

console.log(failed ? `\nINTERACTABLES FAIL (${failed} failed, ${passed} passed)` : `\nINTERACTABLES PASS (${passed})`);
process.exit(failed ? 1 : 0);
