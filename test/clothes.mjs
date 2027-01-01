// WHAT THE TOWN WEARS: cut to the body, so nothing shows through at any build, and the same person always in the same colour.
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const THREE = await import('three'), A = await import('../public/js/actors.js'), { outfit, dyeOf } = await import('../public/js/clothes.js'), { NPC_DEFS } = await import('../server/npcs.js'), { ELDERS } = await import('../public/js/finale.js');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ ' + m); } };
const kinds = ['hood', 'apron', 'monocle', undefined];
for (const chonk of [0, 5, 10]) for (const hat of kinds) {
  const e = A.createSquirrel({ fur: 3, chonk }), w = outfit({ fur: 3, hat }, e.trunk, e.bodyW), body = e.trunk.geometry.attributes.position, end = Math.min(body.count, e.trunk.geometry.drawRange.count), name = `${hat || 'scarf'}, build ${chonk}`;
  ok(w.body.length > 0, `${name}: something to wear`);
  let tris = 0, bad = 0; for (const g of [...w.body, ...w.head]) { tris += (g.index ? g.index.count : g.attributes.position.count) / 3; for (const v of g.attributes.position.array) if (!Number.isFinite(v)) bad++; }
  ok(!bad, `${name}: no broken corners`); ok(tris < 3000, `${name}: light (${Math.round(tris)} triangles)`);
  const cloth = w.body[0].attributes.position; let inside = 0;    // the main piece against the body under it: is any corner nearer the middle than the fur beside it?
  for (let i = 0; i < cloth.count; i += 3) { const x = cloth.getX(i), y = cloth.getY(i), z = cloth.getZ(i), c = -0.02 + (y - 0.4) * 0.12, a = Math.atan2(x, z - c), r = Math.hypot(x, z - c); for (let k = 0; k < end; k++) { if (Math.abs(body.getY(k) - y) > 0.012) continue; const zz = body.getZ(k) - c, d = Math.atan2(body.getX(k), zz) - a; if (Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) < 0.05 && Math.hypot(body.getX(k), zz) > r + 0.006) { inside++; break; } } }
  ok(inside <= cloth.count / 3 * 0.02, `${name}: the cloth lies outside the fur (${inside} of ${Math.ceil(cloth.count / 3)} corners under it)`);
}
ok(new Set(Object.values(ELDERS).map((l) => dyeOf(l)[0])).size === 3, 'the three elders at the fire are in three different colours');
ok(dyeOf({ fur: 4, ears: 1 }) === dyeOf({ fur: 4, ears: 1 }), 'the same looks, the same colour');
{ const looks = Object.values(NPC_DEFS).map((n) => n.look).filter(Boolean); ok(looks.length > 20 && new Set(looks.map((l) => dyeOf(l)[0])).size >= 6, 'the town as a whole wears most of the colours'); }
console.log(`${fail ? 'FAILED' : '✓ clothes'}: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
