import { register } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(ROOT);
register(pathToFileURL(path.join(ROOT, 'test/_threehook.mjs')).href);
const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const THREE = await import(url('public/vendor/three/three.module.js'));
const A = await import(url('public/js/actors.js'));
const F = await import(url('public/js/face.js'));
const FG = await import(url('shared/facegeom.js'));
const SF = await import(url('shared/sqwirlform.js'));
const CC = await import(url('shared/cheekcargo.js'));

// head frame -> body space as authored (actors.js headFrame, undone)
const BACK = new THREE.Matrix4().makeTranslation(A.NECK.x, A.NECK.y, A.NECK.z).multiply(new THREE.Matrix4().makeRotationX(-A.HEAD_TILT));
const ROT = new THREE.Matrix3().setFromMatrix4(BACK);
const weights = (sq) => { const m = sq.headMesh, d = m.morphTargetDictionary; return [m.morphTargetInfluences[d.cheekL], m.morphTargetInfluences[d.cheekR]]; };
const setW = (sq, wL, wR) => { const m = sq.headMesh, d = m.morphTargetDictionary; m.morphTargetInfluences[d.cheekL] = wL; m.morphTargetInfluences[d.cheekR] = wR; };
const sameCol = (col, i, c) => Math.abs(col.getX(i) - c.r) < 1e-4 && Math.abs(col.getY(i) - c.g) < 1e-4 && Math.abs(col.getZ(i) - c.b) < 1e-4;
const key = (v) => `${Math.round(v.x * 1e5)},${Math.round(v.y * 1e5)},${Math.round(v.z * 1e5)}`; // (Math.round, not toFixed: a pole's -0 must weld to 0)
// the head's skin: the largest welded piece of its mesh (the coat is painted in many tones now, so the skin is told by how it
// is joined and not by its colour), drawn (morph weights applied)
function furSkin(sq) {
  const g = sq.headMesh.geometry, idx = g.index, pos = g.attributes.position, v = new THREE.Vector3();
  const drawn = [], rest = [];
  for (let i = 0; i < pos.count; i++) { drawn.push(sq.headMesh.getVertexPosition(i, v).clone()); rest.push(key(v.fromBufferAttribute(pos, i))); }
  const up = new Map(rest.map((k) => [k, k]));
  const find = (a) => { while (up.get(a) !== a) { up.set(a, up.get(up.get(a))); a = up.get(a); } return a; };
  for (let t = 0; t < idx.count; t += 3) { const a = find(rest[idx.getX(t)]); for (const q of [1, 2]) up.set(find(rest[idx.getX(t + q)]), a); }
  const size = new Map();
  for (let t = 0; t < idx.count; t += 3) { const k = find(rest[idx.getX(t)]); size.set(k, (size.get(k) || 0) + 1); }
  const skin = [...size.entries()].sort((a, b) => b[1] - a[1])[0][0], tris = [];
  for (let t = 0; t < idx.count; t += 3) if (find(rest[idx.getX(t)]) === skin) tris.push([idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)]);
  return { drawn, tris, share: tris.length * 3 / idx.count };
}
// a point of the head mesh, in the body as drawn
const inBody = (v) => SF.headOut([v.x + A.NECK.x, v.y + A.NECK.y, v.z + A.NECK.z]);
const fieldIn = (v, side) => SF.cheekShift(SF.headOut([v.x, v.y, v.z]), side).map((q) => q / SF.HEAD_POP);

// ---- A. the pouch is the head's own skin ------------------------------------------------------------------
console.log('\nSQWIRL CHEEKS A: the pouch is the head\'s own skin');
{
  const sq = A.createSquirrel({ fur: 2, cheeks: 10 });
  const d = sq.headMesh.morphTargetDictionary, g = sq.headMesh.geometry;
  ok(d.cheekL !== undefined && d.cheekR !== undefined && g.morphAttributes.position.length === 2 && g.morphAttributes.normal.length === 2,
    'the head mesh carries the pouch as two morph targets, cheekL and cheekR, positions AND normals (the swell shades as a swell)');
  let meshes = 0, others = 0;
  sq.group.traverse((o) => { if (!o.isMesh) return; meshes++; const md = o.morphTargetDictionary; if (o !== sq.headMesh && md && (md.cheekL !== undefined || md.cheekR !== undefined)) others++; });
  ok(meshes === 13 && others === 0, `no pouch mesh and no pouch part anywhere else: ${meshes} meshes per sqwirl, as before the lane (13)`);
  ok(weights(sq)[0] === 1 && weights(sq)[1] === 1, 'cheeks 10 builds at pouch weight 1 (cheeks / 10)');

  // NO SEPARATE PART: the fur of the head is ONE connected piece of skin (the old pouch was two more)
  for (const w of [0, 1]) {
    setW(sq, w, w);
    const { drawn, tris, share } = furSkin(sq);
    const parent = new Map();
    const find = (a) => { while (parent.get(a) !== a) { parent.set(a, parent.get(parent.get(a))); a = parent.get(a); } return a; };
    for (const t of tris) for (const i of t) { const k = key(drawn[i]); if (!parent.has(k)) parent.set(k, k); }
    for (const [a, b, c] of tris) { const r = find(key(drawn[a])); parent.set(find(key(drawn[b])), r); parent.set(find(key(drawn[c])), find(key(drawn[a]))); }
    const roots = new Set([...parent.keys()].map(find));
    // CLOSED: every edge of the welded skin is shared by exactly two triangles (no crack opened by the swell). MOVED PIN (the
    // new body): it is open on purpose where the neck goes down inside the trunk, and under the nose; nowhere else.
    const NOSE = SF.headOut([0, FG.faceLayout({ cheekX: 1, cheekZ: 1, bodyW: 1 }).noseY, FG.faceLayout({ cheekX: 1, cheekZ: 1, bodyW: 1 }).noseZ]);
    const hidden = (k) => { const q = inBody(new THREE.Vector3(...k.split(',').map((x) => x / 1e5))); return SF.trunkSdf(q) < 0 || Math.hypot(q[0] - NOSE[0], q[1] - NOSE[1], q[2] - NOSE[2]) < 0.055; };
    const edges = new Map();
    for (const [a, b, c] of tris) for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const kp = key(drawn[p]), kq = key(drawn[q]);
      if (kp === kq) continue; // a pole's collapsed edge
      const k = kp < kq ? kp + '|' + kq : kq + '|' + kp;
      edges.set(k, (edges.get(k) || 0) + 1);
    }
    const open = [...edges].filter(([k, n]) => n !== 2 && !k.split('|').every(hidden)).length;
    ok(roots.size === 1 && open === 0 && share > 0.9, `at weight ${w} the head's fur is one closed skin: ${roots.size} piece, ${(share * 100).toFixed(0)}% of the mesh, ${open} open edges anywhere they could be seen`);
  }

  // SHADES AS ITSELF: at weight 1 every skull vertex's drawn normal follows the swollen surface around it
  setW(sq, 1, 1);
  {
    const { drawn, tris } = furSkin(sq);
    const acc = new Map();
    for (const [a, b, c] of tris) {
      const n = new THREE.Vector3().subVectors(drawn[b], drawn[a]).cross(new THREE.Vector3().subVectors(drawn[c], drawn[a])); // area-weighted
      for (const i of [a, b, c]) { const k = key(drawn[i]); (acc.get(k) || acc.set(k, new THREE.Vector3()).get(k)).add(n); }
    }
    const nor = g.attributes.normal, dn = g.morphAttributes.normal;
    let worst = 0, n = 0;
    for (const t of tris) for (const i of t) {
      const geo = acc.get(key(drawn[i])); if (!geo || geo.lengthSq() < 1e-12) continue;
      const shade = new THREE.Vector3(nor.getX(i) + dn[0].getX(i) + dn[1].getX(i), nor.getY(i) + dn[0].getY(i) + dn[1].getY(i), nor.getZ(i) + dn[0].getZ(i) + dn[1].getZ(i)).normalize();
      if (SF.trunkSdf(inBody(drawn[i])) < 0.015) continue;   // (the neck's skirt, down inside the shoulders, is never seen)
      worst = Math.max(worst, shade.angleTo(geo.clone().normalize()) * 180 / Math.PI); n++;
    }
    ok(n > 1000 && worst < 20, `the drawn normals follow the swollen skin: at most ${worst.toFixed(1)} degrees off its own surface over ${n} skull corners (no shading step)`);
  }

  // THE TARGET IS THE FIELD: every head vertex (skull, muzzle, nose, eye-rings, patch) moves by exactly
  // sqwirlform.js cheekShift at its place on the drawn head, so a marking on the skin rides it with the skin
  {
    const sp = A.createSquirrel({ fur: 2, cheeks: 10, patch: 1 });
    const gp = sp.headMesh.geometry, pos = gp.attributes.position, dp = gp.morphAttributes.position;
    let worst = 0;
    const v = new THREE.Vector3(), dv = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(BACK);
      for (const [k, side] of [[sp.headMesh.morphTargetDictionary.cheekL, -1], [sp.headMesh.morphTargetDictionary.cheekR, 1]]) {
        dv.fromBufferAttribute(dp[k], i).applyMatrix3(ROT);
        const f = fieldIn(v, side);
        worst = Math.max(worst, Math.hypot(dv.x - f[0], dv.y - f[1], dv.z - f[2]));
      }
    }
    ok(worst < 1e-5, `every head vertex's pouch delta IS the field at its place (worst ${worst.toExponential(1)}): markings, the muzzle root and the patch ride the skin`);
    // a marking a hair above the skin keeps its lift (the eye-ring stands 0.0035 off the skull)
    let lift = 0;
    const nor = gp.attributes.normal, E = FG.faceLayout({ cheekX: 1, cheekZ: 1, bodyW: 1 });
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(BACK);
      if (Math.hypot(v.x - E.eyeX, v.y - E.eyeY, v.z - E.eyeZ) > FG.EYE_MOST.y + 0.05) continue;   // (the eye-ring is the one marking laid over the skin; the rest is painted in it)
      const m = new THREE.Vector3().fromBufferAttribute(nor, i).multiplyScalar(0.0035).add(v), a = fieldIn(v, 1), b = fieldIn(m, 1);
      lift = Math.max(lift, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
    ok(lift < 0.003, `a marking laid 0.0035 over the skin moves with the skin beneath it (they differ by ${lift.toFixed(4)} at most): no seam opens`);
  }

  // LEAN AT WEIGHT 0 (and a future pouchless tree squirrel): the head is exactly as modelled
  {
    const lean = A.createSquirrel({ fur: 2, cheeks: 0 });
    const gl = lean.headMesh.geometry, pos = gl.attributes.position, v = new THREE.Vector3(), w = new THREE.Vector3();
    let moved = 0, off = 0, wide = 0, mid = 0;
    const NY = FG.faceLayout({ cheekX: 1, cheekZ: 1, bodyW: 1 }).noseY;
    const skin = new Set(furSkin(lean).tris.flat());
    for (let i = 0; i < pos.count; i++) {
      lean.headMesh.getVertexPosition(i, v); w.fromBufferAttribute(pos, i);
      moved = Math.max(moved, v.distanceTo(w));
      if (!skin.has(i)) continue;
      v.applyMatrix4(BACK);
      const out = SF.headOut([v.x, v.y, v.z]);
      if (SF.trunkSdf(out) > 0.03) off = Math.max(off, Math.abs(SF.headSdfIn([v.x, v.y, v.z])));   // (its neck, down in the trunk, is a neck)
      if (SF.trunkSdf(out) < 0.03) continue;
      if (v.y < NY - 0.04) wide = Math.max(wide, Math.abs(v.x)); else mid = Math.max(mid, Math.abs(v.x));
    }
    ok(weights(lean)[0] === 0 && weights(lean)[1] === 0 && moved === 0, 'cheeks 0 builds at weight 0 and draws the head exactly as modelled (no vertex moved)');
    ok(off < 0.01 && wide <= mid, `…a lean skull: the fur keeps to the skull (${off.toFixed(4)} off it at most, its tufts and hollows), no jowl (widest ${wide.toFixed(3)} low down, ${mid.toFixed(3)} above)`);
  }

  // SCALES WITH THE HEAD: the pouch is in head space, so the chonk growth (headS, about the neck) carries it
  {
    const at = (chonk) => {
      const s = A.createSquirrel({ fur: 2, cheeks: 10, chonk });
      s.group.updateMatrixWorld(true);
      const pos = s.headMesh.geometry.attributes.position, v = new THREE.Vector3();
      let x = 0;
      for (let i = 0; i < pos.count; i++) { s.headMesh.getVertexPosition(i, v); s.headMesh.localToWorld(v); x = Math.max(x, v.x); }
      return { x, headS: s.headS };
    };
    const a = at(5), b = at(10);
    ok(Math.abs(b.x / a.x - b.headS) < 0.01 && b.headS > 1, `a chonk-10 head (headS ${b.headS}) carries a pouch that much wider, within 1%: jaw ${a.x.toFixed(3)} -> ${b.x.toFixed(3)}`);
  }

  {
    const L = FG.faceLayout({ cheekX: 1, cheekZ: 1, bodyW: 1 });
    let crown = 0, eye = 0, wide = 0, wideY = 0, low = Infinity, chin = Infinity, skull = 0;
    const lean = A.createSquirrel({ fur: 2, cheeks: 0 }), pos = lean.headMesh.geometry.attributes.position, v = new THREE.Vector3();
    for (const i of new Set(furSkin(lean).tris.flat())) {   // (the real skin, not an ellipsoid of it)
      v.fromBufferAttribute(pos, i).applyMatrix4(BACK);
      if (v.x < 0 || SF.trunkSdf(SF.headOut([v.x, v.y, v.z])) < 0.03) continue;
      const p = [v.x, v.y, v.z], d = fieldIn(v, 1), m = Math.hypot(...d);
      if (p[1] > L.eyeY + 0.09) crown = Math.max(crown, m);
      if (Math.hypot(p[0] - L.eyeX, p[1] - L.eyeY, p[2] - L.eyeZ) < FG.EYE_SHAPE.x + 0.02) eye = Math.max(eye, m);
      if (p[0] + d[0] > wide) { wide = p[0] + d[0]; wideY = p[1] + d[1]; }
      skull = Math.max(skull, p[0]); chin = Math.min(chin, p[1]); low = Math.min(low, p[1] + d[1]);
    }
    ok(crown < 0.003, `the crown, where hats, hoods and helms sit (over the eyes), is carried at most ${crown.toFixed(4)}`);
    ok(eye < 0.005, `the skin round each eye (its eye-ring) moves at most ${eye.toFixed(4)}: the swell wraps under the eye, never over the lid`);
    const MY = FG.ACORN_HELD.c[1];   // MOVED PIN (the approved look): the cheeks fill beside the mouth, a little under the nose
    ok(wideY > MY - 0.04 && wideY < L.noseY + 0.04, `the face is widest beside the mouth (y ${wideY.toFixed(3)}; the teeth at ${MY.toFixed(3)}, the nose at ${L.noseY.toFixed(3)}), out to ${(wide / skull).toFixed(2)}x the skull`);
    ok(low > chin - 0.02, `…and does not sag: the lowest skin is ${low.toFixed(3)}, within 0.02 of the skull's chin (${chin.toFixed(3)})`);
  }
}

// THE PAWS AT THE CHEST CLEAR THE POUCH: the idle holds the forepaws curled up at the chest (the cuteness
// pass), under the face. Driven by the shipped animateSquirrel (scripts/sqwirl-rig.mjs, as test/sqwirlcute.mjs
// does), no arm vertex enters the head as drawn at the most any pouch weight reaches (stuffed and puffed).
{
  const R = await import(url('scripts/sqwirl-rig.mjs'));
  const G = await import(url('public/js/grip.js'));
  const MAIN = fs.readFileSync('public/js/main.js', 'utf8'), CAM = fs.readFileSync('public/js/camassist.js', 'utf8');
  const anim = await import('data:text/javascript,' + encodeURIComponent(R.animModuleSource(MAIN, (s) => (s.startsWith('./') ? url('public/js/' + s.slice(2)) : url(s.slice(1))))));
  const env = { createSquirrel: A.createSquirrel, applyGear: A.applyGear, setWeaponThrown: G.setWeaponThrown, anim, remote: R.remoteFields(MAIN) };
  const IDLE = R.motions(R.gameConsts(MAIN, CAM), anim.EMOTE_DUR).find((m) => m.id === 'idle');
  const v = new THREE.Vector3();
  let worst = Infinity, worstAt = '';
  for (const chonk of [0, 5, 10]) R.runMotion({ ...IDLE, n: 12 }, env, { chonk, look: { cheeks: 10 } }, (i, tm, ent) => {
    ent.group.updateMatrixWorld(true);
    const toAuth = BACK.clone().multiply(new THREE.Matrix4().copy(ent.head.matrixWorld).invert());
    for (const arm of [ent.armL, ent.armR]) arm.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.attributes.position;
      for (let k = 0; k < pos.count; k++) {
        v.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld).applyMatrix4(toAuth);
        // how far off the skin, less all the room the stuffed, puffed cheek could take there
        const u = SF.headSdfIn([v.x, v.y, v.z]) - F.CHEEK.cap * Math.max(Math.hypot(...fieldIn(v, 1)), Math.hypot(...fieldIn(v, -1)));
        if (u < worst) { worst = u; worstAt = `chonk ${chonk}, t ${tm.toFixed(2)}`; }
      }
    });
  });
  ok(worst > 0.005, `the idle's paws at the chest clear the stuffed, puffed head: the nearest arm vertex sits ${worst.toFixed(3)} u off its skin (${worstAt})`);
}

// ---- B. no rebuild on a cheeks-only look change -----------------------------------------------------------
console.log('\nSQWIRL CHEEKS B: a cheeks-only look change eases the pouch on the mesh already drawn');
{
  const base = { fur: 2, belly: 0, eyes: 0, ears: 1, tail: 0, patch: 0, chonk: 5 };
  ok(CC.cheeksOnlyChange({ ...base, cheeks: 4 }, { ...base, cheeks: 6 }), 'cheeksOnlyChange: only cheeks moved -> true');
  ok(!CC.cheeksOnlyChange({ ...base, cheeks: 4 }, { ...base, cheeks: 4 }), '…nothing moved -> false (nothing to do)');
  ok(!CC.cheeksOnlyChange({ ...base, cheeks: 4 }, { ...base, fur: 3, cheeks: 6 }), '…cheeks AND fur moved -> false (a real restyle: rebuild)');
  ok(!CC.cheeksOnlyChange({ ...base, cheeks: 4 }, { ...base, hat: 'hood', cheeks: 6 }) && !CC.cheeksOnlyChange(undefined, { cheeks: 6 }) && !CC.cheeksOnlyChange({ cheeks: 4 }, null),
    '…a field added, or no previous look -> false');
  ok(CC.cheeksOnlyChange({ ...base, cheeks: 4, extra: undefined }, { ...base, cheeks: 6 }), '…an absent field and an undefined one count as the same');
  ok([0, 1, 2, 3, 4, 5].every((l) => F.cheekWeight(CC.cheekValueForLevel(l)) === l / 5), 'the six cargo levels are pouch weights 0, 0.2 .. 1 (cheekcargo\'s stepping untouched)');
  ok(CC.CHEEK_REST === 2 && F.REST_FILL === CC.CHEEK_REST / 10 && F.cheekWeight(undefined) === F.REST_FILL && F.cheekWeight('junk') === F.REST_FILL,
    `the resting cheeks are ${CC.CHEEK_REST} (weight ${F.REST_FILL}): face.js's fallback restates shared/cheekcargo.js's, one value`);
  const npc = A.createSquirrel({ fur: 5, belly: 0, eyes: 0, ears: 1, tail: 2, patch: 1 }); // an NPC def: no cheeks field
  ok(weights(npc).every((w) => w === F.REST_FILL), `a look without cheeks (every NPC) builds at the resting weight ${weights(npc).join(' / ')}, not the old midpoint 0.5`);

  // restyle in place: every mesh and geometry the SAME object, the weight eased toward the new fill
  const sq = A.createSquirrel({ ...base, cheeks: 4 });
  const before = []; sq.group.traverse((o) => { if (o.isMesh) before.push([o, o.geometry]); });
  for (let f = 0; f <= 30; f++) F.updateFace(sq, {}, 0, 100 + f / 60);
  const restyled = A.restyleCheeks(sq, { ...base, cheeks: 4 }, { ...base, cheeks: 6 });
  const log = [];
  for (let f = 1; f <= 90; f++) { F.updateFace(sq, {}, 0, 100.5 + f / 60); log.push({ t: f / 60, w: weights(sq), nod: sq.head.rotation.x }); }
  const after = []; sq.group.traverse((o) => { if (o.isMesh) after.push([o, o.geometry]); });
  ok(restyled && after.length === before.length && after.every(([o, g], i) => o === before[i][0] && g === before[i][1]),
    `restyleCheeks takes it: the same ${after.length} meshes and geometries before and after (0 rebuilds)`);
  const end = log[log.length - 1].w;
  ok(Math.abs(end[0] - 0.6) < 1e-3 && Math.abs(end[1] - 0.6) < 1e-3, `…and 1.5 s later both pouches sit at the new fill, ${end.map((x) => x.toFixed(3)).join(' / ')} (cheeks 6)`);
  const chewing = log.filter((e) => e.t <= F.CHEEK.chewS);
  const maxSplit = Math.max(...chewing.map((e) => Math.abs(e.w[0] - e.w[1])));
  const alternates = chewing.some((e) => e.w[0] > e.w[1] + 0.05) && chewing.some((e) => e.w[1] > e.w[0] + 0.05);
  ok(alternates && maxSplit > 0.1, `the rise CHEWS: the two pouches pulse in turn (up to ${maxSplit.toFixed(2)} apart) for ${F.CHEEK.chewS} s`);
  ok(log.filter((e) => e.t > F.CHEEK.chewS + 0.02).every((e) => e.w[0] === e.w[1]), '…then the chew is over: the pouches move together again');
  const peak = Math.max(...log.map((e) => (e.w[0] + e.w[1]) / 2));
  ok(peak > 0.62, `…and SETTLES: the fill overshoots to ${peak.toFixed(2)} and comes back to 0.6`);
  ok(Math.max(...chewing.map((e) => e.nod)) > 0.02, 'the head bobs with the chew (a small nod on each pulse)');

  // the fall: a soft deflate, no chew
  const s2 = A.createSquirrel({ ...base, cheeks: 10 });
  for (let f = 0; f <= 30; f++) F.updateFace(s2, {}, 0, 200 + f / 60);
  ok(A.restyleCheeks(s2, { ...base, cheeks: 10 }, { ...base, cheeks: 4 }), 'a fall is taken in place too');
  let mono = true, split = 0, prev = 1;
  const dl = [];
  for (let f = 1; f <= 90; f++) { F.updateFace(s2, {}, 0, 200.5 + f / 60); const w = weights(s2); split = Math.max(split, Math.abs(w[0] - w[1])); if (w[0] > prev + 1e-9) mono = false; prev = w[0]; dl.push(w[0]); }
  ok(split === 0 && mono, 'the fall DEFLATES: both pouches together, never bouncing back up (no chew)');
  ok(dl[9] > 0.4 + 0.6 * 0.5 && Math.abs(dl[dl.length - 1] - 0.4) < 2e-3, `…softly, not a pop: ${dl[9].toFixed(2)} after 1/6 s (less than half way), ${dl[dl.length - 1].toFixed(3)} after 1.5 s (cheeks 4)`);

  // anything else still rebuilds
  ok(!A.restyleCheeks(sq, { ...base, cheeks: 6 }, { ...base, fur: 5, cheeks: 8 }), 'a look that changes more than the cheeks is not taken (the caller rebuilds, as before)');
  ok(!A.restyleCheeks({ headMesh: new THREE.Mesh() }, { cheeks: 2 }, { cheeks: 4 }) && !A.restyleCheeks(null, { cheeks: 2 }, { cheeks: 4 }),
    '…nor a rig without the pouch morph (an entity from before the lane), nor no entity at all');

  // the one caller: net.js asks restyleCheeks before rebuilding, for the local sqwirl and for a remote one
  const NET = fs.readFileSync('public/js/net.js', 'utf8');
  const at = NET.indexOf("case 'look':"), end2 = NET.indexOf('case ', at + 12);
  const lookCase = NET.slice(at, end2);
  const r1 = lookCase.indexOf('restyleCheeks(store.me.entity'), rb = lookCase.indexOf('rebuildMySquirrel'), r2 = lookCase.indexOf('restyleCheeks(rp.entity'), cs = lookCase.indexOf('createSquirrel(');
  ok(r1 > 0 && rb > r1 && /if \(!restyled\) ctx\.rebuildMySquirrel\(\)/.test(lookCase) && r2 > 0 && cs > r2,
    "net.js's look event asks restyleCheeks first, for your own sqwirl and for everyone else's, and rebuilds only when it declines");
}

// ---- C. the determined face puffs the same pouch -------------------------------------------------------------
console.log('\nSQWIRL CHEEKS C: the determined face puffs the same pouch');
{
  for (const cheeks of [0, 5, 10]) {
    const sq = A.createSquirrel({ fur: 2, cheeks });
    for (let f = 0; f <= 60; f++) F.updateFace(sq, { attackAnimT: 0.5 }, 0, 300 + f / 60);
    const w = weights(sq), want = Math.min(F.CHEEK.cap, cheeks / 10 + F.CHEEK.puff * 0.85);
    ok(Math.abs(w[0] - want) < 0.01 && Math.abs(w[1] - want) < 0.01, `cheeks ${cheeks}, attacking: both pouch weights ${w.map((x) => x.toFixed(2)).join(' / ')} (the fill ${cheeks / 10} + the puff, capped at ${F.CHEEK.cap})`);
  }
}

console.log(failed ? `\nSQWIRL CHEEKS FAIL (${failed})` : '\n✓ sqwirl cheeks: the pouch is the head\'s skin, eased not rebuilt, and the determined face puffs it');
process.exit(failed ? 1 : 0);
