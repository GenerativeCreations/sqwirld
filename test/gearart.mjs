import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
const THREE = await import('three');
const { createSquirrel, applyGear } = await import('../public/js/actors.js');
const A = await import('../public/js/gearcut.js');
const SF = await import('../shared/sqwirlform.js');
const { BASES } = await import('../shared/items.js');
const { faceLayout, proportions, EYE_MOST } = await import('../shared/facegeom.js');
let bad = 0; const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗ FAIL:'} ${m}`); if (!c) bad++; };
const of = (slot) => Object.keys(BASES).filter((k) => BASES[k].slot === slot && !BASES[k].archetype);
const wear = (k, id, chonk) => { const e = createSquirrel({ chonk, cheeks: 5 }); applyGear(e, { [k]: [id, 3, 7] }); return e; };
const each = (m, f) => { const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) f(p.getX(i), p.getY(i), p.getZ(i)); };

console.log('1. nothing falls back to a stand-in, and nothing is broken');
for (const [slot, has] of [['weapon', A.hasWeapon], ['head', A.hasHat], ['body', A.hasBody]]) ok(of(slot).every(has), `every ${slot} (${of(slot).length}) has its own art: ${of(slot).filter((b) => !has(b)).join(', ') || 'none missing'}`);
{
  const shape = new Map(); let nan = 0, tris = 0, worst = '';
  for (const [slot, k] of [['weapon', 'w'], ['head', 'h'], ['body', 'b']]) for (const id of of(slot)) {
    const e = wear(k, id, 5), m = k === 'w' ? e.weaponMesh : k === 'h' ? e.head.children.find((c) => c.userData.isHat) : e.gear.children[0], p = m.geometry.attributes.position;
    for (const v of p.array) if (!Number.isFinite(v)) nan++;
    if (p.count / 3 > tris) { tris = p.count / 3; worst = id; }
    m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox, s = [p.count, ...b.min.toArray(), ...b.max.toArray()].map((v) => v.toFixed(3)).join();
    shape.set(s, [...(shape.get(s) || []), id]);
  }
  ok(nan === 0, 'every vertex is a number'); ok([...shape.values()].every((v) => v.length === 1), 'no two pieces share a shape');
  ok(tris < 7500, `the heaviest single piece is ${worst} at ${tris} triangles (under 7500)`);
}
console.log('2. a vest lies on the body, slim to round');
for (const id of of('body')) {
  let poke = 0, seen = 0, off = 0; const open = id === 'mossCloak' ? 1.0 : 0;   // (the cloak is open down the front)
  for (const chonk of [0, 5, 10]) {
    const e = wear('b', id, chonk), F = A.bodyFit(e.trunk, e.bodyW), N = 24, R = Array.from({ length: 5 }, () => new Float32Array(N)), rows = [0.46, 0.51, 0.56, 0.61, 0.66].map(SF.wornY), lo = Array.from({ length: 5 }, () => new Float32Array(N).fill(9));
    const p = e.gear.children[0].geometry.attributes.position, v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let t = 0; t < p.count; t += 3) for (let r = 0; r < 5; r++) {   // where each height cuts the garment
      const y = rows[r], c = []; for (let q = 0; q < 3; q++) v[q].fromBufferAttribute(p, t + q);
      for (let q = 0; q < 3; q++) { const a = v[q], b = v[(q + 1) % 3]; if ((a.y <= y) !== (b.y <= y)) c.push(a.clone().lerp(b, (y - a.y) / (b.y - a.y))); }
      if (c.length === 2) for (let q = 0; q <= 6; q++) { const w = c[0].clone().lerp(c[1], q / 6), z = w.z - SF.trunkAxisZ(y), A2 = Math.floor(((Math.atan2(w.x, z) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * N) % N, d = Math.hypot(w.x, z); R[r][A2] = Math.max(R[r][A2], d); lo[r][A2] = Math.min(lo[r][A2], d); }
    }
    for (let r = 0; r < 5; r++) for (let i = 0; i < N; i++) { const a = (i + 0.5) / N * Math.PI * 2, front = Math.min(a, Math.PI * 2 - a); if (front < open) continue; seen++; const skin = F.skin(rows[r], a); if (R[r][i] < skin) poke++; if (lo[r][i] > skin + 0.06) off++; }
  }
  ok(poke === 0 && off === 0, `${id}: the body shows through at ${poke} and the cloth stands off at ${off} of ${seen} places`);
}
console.log('3. a hat keeps clear of the eyes');
for (const id of of('head')) for (const chonk of [0, 10]) {
  const e = wear('h', id, chonk), L = faceLayout(proportions(chonk, 5)), hat = e.head.children.find((c) => c.userData.isHat); hat.updateMatrix();
  // back from the head's frame to the body's own, where the face is laid out
  const back = new THREE.Matrix4().compose(hat.position, hat.quaternion, hat.scale), v = new THREE.Vector3(); let over = 0;
  each(hat, (x, y, z) => { v.set(x, y, z).applyMatrix4(back); const X = v.x + SF.NECK.x, Y = v.y + SF.NECK.y, Z = v.z + SF.NECK.z; if (Z > L.eyeZ - 0.16 && Math.hypot(   // (in front of the temple: an eye wraps no further round the head than that)
      (Math.abs(X) - L.eyeX) / (EYE_MOST.x * 1.05), (Y - L.eyeY) / (EYE_MOST.y * 1.05)) < 1) over++; });
  if (chonk === 0 || over) ok(over === 0, `${id}: ${over} points of it lie over an eye (chonk ${chonk})`);
}
console.log(bad ? `\nGEAR ART FAIL (${bad})` : '\n✓ gear art: every piece has its own shape, lies on the body and leaves the eyes clear'); process.exit(bad ? 1 : 0);
