// The taproot over the Hollowed Roots: centred on the hollow, clear of every head, gone before the lens is under it, and cheap.
import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const THREE = await import('three'), { generateRoots, tileToWorld } = await import('../shared/dungeon.js'), { buildTaproot, goneAt, TIP } = await import('../public/js/taproot.js');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const d = generateRoots(7), g = buildTaproot(d), w = tileToWorld(d.pois.column.cx, d.pois.column.cy); g.updateMatrixWorld(true);
const box = new THREE.Box3(); let tris = 0; for (const m of g.children) if (m.isMesh) { box.union(new THREE.Box3().setFromObject(m)); tris += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3; }
ok(g.position.x === w.x && g.position.z === w.z, 'it hangs over the middle of the maze');
ok(box.min.y > 5, `its lowest drop is well over a squirrel's head (${box.min.y.toFixed(1)}, strands end at ${TIP})`);
ok([...g.children].every((m) => !m.isMesh || m.geometry.attributes.position.array.every(Number.isFinite)), 'no broken corners');
ok(goneAt(20) === 1 && goneAt(24) === 1 && goneAt(40) === 0, 'whole from the outer rings, gone by the time the lens comes in under it');
ok(tris < 20000, `${tris} triangles`);
ok(buildTaproot({ pois: {} }) === null, 'and nothing where there is no hollow');
console.log(`TAPROOT: ${pass} passed / ${fail} failed`); process.exit(fail ? 1 : 0);
