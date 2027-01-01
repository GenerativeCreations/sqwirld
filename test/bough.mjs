// The bough under the Stonebough Crossing: under every floor tile, never in it, never between the lens and a player, and cheap.
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
register('./_threehook.mjs', import.meta.url);
const { terraceCells } = await import('../shared/terraces.js');
const THREE = await import('three'), D = await import('../shared/dungeon.js'), { buildBough, spanOf, alive, STONE_END } = await import('../public/js/bough.js');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const d = D.generateZone('stonebough', 1), g = buildBough(d); g.updateMatrixWorld(true);
const wood = g.children.find((m) => m.name === 'boughWood'), P = wood.geometry.attributes.position, span = spanOf(d);
ok([...g.children].every((m) => m.geometry.attributes.position.array.every(Number.isFinite)), 'no broken corners');
let over = 0, floors = 0;
const ray = new THREE.Raycaster(); wood.raycast = THREE.Mesh.prototype.raycast; wood.material.side = THREE.DoubleSide; wood.geometry.computeBoundingSphere();
const bare = [], up = terraceCells(d);   // (a terrace is its own block of rock and earth, standing out past the wood)
for (let ty = 0; ty < d.H; ty += 1) for (let tx = 0; tx < d.W; tx += 1) {
  if (!D.hasFloorGeometry(d, tx, ty)) continue; floors++;
  const w = D.tileToWorld(tx, ty), h = D.heightAt(d, tx, ty);
  ray.set(new THREE.Vector3(w.x, h + 3, w.z), new THREE.Vector3(0, -1, 0)); const hit = ray.intersectObject(wood, false)[0];
  if (!hit) { if (w.x > span.X0 + STONE_END && !up.has(ty * d.W + tx)) bare.push([tx, ty]); } else if (hit.point.y > h - 0.1) over++;
}
ok(over === 0, `the wood never comes up through the floor (${floors} tiles)`);
ok(bare.length <= 2, `there is bough under the floor everywhere but the broken stone end (${bare.length} tiles without)`);
// the lens looks in from +z: nothing on that side may climb past the walkway
let high = 0; for (const m of g.children) { const q = m.geometry.attributes.position; for (let i = 0; i < q.count; i++) { const [, b] = span.at(q.getX(i)); if (q.getZ(i) > b + 1.5 && q.getY(i) > 1.5 && q.getX(i) < span.X1) high++; } }
ok(high === 0, 'the limbs on the near side stay low');
let proud = 0; for (let i = 0; i < P.count; i++) { const [a, b] = span.at(P.getX(i)); if ((P.getX(i) < span.X0 || P.getX(i) > span.X1) && P.getZ(i) > a && P.getZ(i) < b && P.getY(i) > -0.3) proud++; }
ok(proud < 60, `past either end the limb rounds over below the walkway (${proud} points of the side limbs above it)`);
ok(alive(span, span.X1) === 1 && alive(span, span.X0) === 0, 'living wood by the tree, stone by the mountain');
const tris = (m) => (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3, all = (q) => q.children.reduce((n, m) => n + tris(m), 0), n = all(g), t = all(buildBough(d, { touch: true }));
ok(n < 45000 && t < 18000, `${Math.round(n)} triangles, ${Math.round(t)} on a phone`);
console.log(`BOUGH: ${pass} passed / ${fail} failed`); process.exit(fail ? 1 : 0);
