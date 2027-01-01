// WHAT STANDS ON A DECK STOPS YOU (shared/solids.js): every house and every big piece of furniture in the tree town, walked
// at from every side on its own deck, on foot and in a jump. And what it must not do: hold a squirrel that is already inside.
import fs from 'node:fs';
import * as D from '../shared/dungeon.js';
import { solidList, solidAt, solidStops } from '../shared/solids.js';
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log(`  ${c ? '✓' : '✗ FAIL'} ${m}`); };
D.registerBakedLevel('drey', JSON.parse(fs.readFileSync(new URL('../shared/levels/drey.json', import.meta.url), 'utf8')));
const d = D.generateZone('drey', 1), list = solidList(d);
ok(list.length >= 25, `the town has solid houses and furniture (${list.length})`);
// walk at the middle of each from 16 sides; how deep does the body's middle get?
function deepest(air) {
  let through = 0, tried = 0;
  for (const q of list) for (let k = 0; k < 16; k++) {
    const a = k * Math.PI / 8, R = Math.hypot(q.w, q.d) + 1; let x = q.x + Math.cos(a) * R, z = q.z + Math.sin(a) * R, h = D.resolveHeight(d, x, z, q.h);
    if (h === null || Math.abs(h - q.h) > 0.7 || !D.bodyFits(d, x, z, h)) continue; tried++;
    for (let i = 0; i < 60; i++) { const nx = x - Math.cos(a) * 0.1, nz = z - Math.sin(a) * 0.1; if (!D.canMoveTo(d, x, z, nx, nz, 0.45, h, air)) break; x = nx; z = nz; if (!air) h = D.resolveHeight(d, x, z, h) ?? h; }
    const dx = x - q.x, dz = z - q.z; if (Math.abs(dx * q.c - dz * q.s) < q.w && Math.abs(dx * q.s + dz * q.c) < q.d && Math.abs(h - q.h) < 0.7) through++;
  }
  return { through, tried };
}
for (const air of [false, true]) { const r = deepest(air); ok(r.tried > 120 && r.through === 0, `${air ? 'in a jump' : 'on foot'}: ${r.tried} walks at them, ${r.through} got inside`); }
const keep = d.__solids; d.__solids = null; const bare = deepest(false); d.__solids = keep;
ok(bare.through > 50, `(and without the list ${bare.through} do: the walks really are aimed at them)`);
const q = list[0]; let out = true; for (let k = 0; k < 8; k++) out &&= !solidStops(d, q.x + 0.05 * Math.cos(k), q.z, q.x + Math.cos(k * 0.785) * 3, q.z + Math.sin(k * 0.785) * 3, q.h);
ok(out && solidAt(d, q.x, q.z, q.h), 'one that is inside may always leave');
const lid = Math.max(...list.filter((b) => Math.abs(b.x - q.x) < 0.5 && Math.abs(b.z - q.z) < 0.5).map((b) => b.top));   // (a house is its walls and, over them, its roof in steps)
ok(!solidAt(d, q.x, q.z, lid + 0.1) && !solidAt(d, q.x, q.z, q.h - 2), 'over its roof and under its deck you are free');
for (const e of d.exits) { const w = D.tileToWorld(e.tx, e.ty), h = e.h ?? e.elev ?? D.resolveHeight(d, w.x, w.z, 0); ok(!solidAt(d, w.x, w.z, h), `nothing stands on the way to ${e.to || e.zone} (${e.tx},${e.ty})`); }
console.log(`\nSOLIDS ${fail ? 'FAIL' : 'PASS'} (${pass}${fail ? `, ${fail} failed` : ''})`); process.exit(fail ? 1 : 0);
