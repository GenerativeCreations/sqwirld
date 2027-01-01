// THE WORLD TREE over the Summit Hold is a picture laid over a level that already works: this pins that it stays one.
// Paws must stand ON the bark (never sunk in it, never above it), the stones must lie on level lawn, no front door may
// crowd a station or a way out, and the whole tree must stay cheap.
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const THREE = await import('three');
const { generateSummitHold, tileToWorld } = await import('../shared/dungeon.js');
const { buildWorldTree, rootsOf, stonesOf } = await import('../public/js/worldtree.js');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

const d = generateSummitHold(), roots = rootsOf(d);
ok(roots.length === 6, `six roots (${roots.length})`);
const tree = buildWorldTree(d, { tone: 0x6c523c }), part = (n) => tree.children.find((m) => m.name === n);
tree.updateMatrixWorld(true);
const skin = part('worldtreeRoots'); skin.material.side = THREE.DoubleSide;
const ray = new THREE.Raycaster(), top = (x, z) => { ray.set(new THREE.Vector3(x, 60, z), new THREE.Vector3(0, -1, 0)); const h = ray.intersectObject(skin)[0]; return h ? h.point.y : -9; };
let worst = 0, deep = 0, n = 0;
for (const q of roots) for (const r of q) for (let tx = r.l; tx <= r.r; tx++) { const c = tileToWorld(tx, r.ty), y = top(c.x, c.z); worst = Math.max(worst, Math.abs(y - r.h)); deep = Math.max(deep, y - r.h); n++; }
ok(n > 60 && worst < 0.1, `at the middle of all ${n} root tiles the bark is within 0.1 of the ground (worst ${worst.toFixed(3)})`);
ok(deep < 0.08, `and never swallows a paw (${deep.toFixed(3)})`);
let bare = 0; for (const q of roots) for (const r of q) for (let tx = r.l; tx <= r.r; tx++) for (const [a, b] of [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]]) { const c = tileToWorld(tx, r.ty); if (top(c.x + a, c.z + b) < r.h - 0.02) bare++; }
ok(bare === 0, `no corner of a root tile shows through its bark (${bare})`);
const stones = stonesOf(d, roots);
ok(stones.length > 150 && stones.every((s) => { const i = Math.round(s.ty) * d.W + Math.round(s.tx); return d.tiles[i] === 1 && !(d.heights[i] > 0); }), `${stones.length} stones, all on level lawn`);
const ends = [...Object.values(d.pois.stations), ...d.exits].map((p) => tileToWorld(p.tx, p.ty)), box = new THREE.Vector3(), g = part('worldtreeDoors').geometry.attributes.position; let crowd = 0;
for (let i = 0; i < g.count; i++) { box.fromBufferAttribute(g, i); if (box.y < 4 && ends.some((e) => Math.hypot(e.x - box.x, e.z - box.z) < 2.5)) crowd++; }
ok(crowd === 0, 'no front door crowds a station or a way out');
const tris = (o) => o.children.reduce((s, m) => s + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3, 0);
const small = tris(buildWorldTree(d, { tone: 0x6c523c, touch: true })), big = tris(tree);
ok(tree.children.length <= 5 && big < 60000 && small < 45000, `five meshes, in place of 45,108 triangles of plank: ${big} triangles, ${small} on a phone`);
ok(skin.material.side !== undefined && part('worldtreeFace').material.side === THREE.FrontSide, 'the trunk is seen through from inside, so a camera backed into it still sees the town');
console.log('  ' + tree.children.map((m) => m.name + ' ' + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3).join(', '));
console.log(`WORLD TREE: ${pass} passed / ${fail} failed`); process.exit(fail ? 1 : 0);
