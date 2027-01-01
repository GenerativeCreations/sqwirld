import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);

const { createSquirrel, applyGear } = await import('../public/js/actors.js');
const G = await import('../public/js/grip.js');
const THREE = await import('../public/vendor/three/three.module.js');
const { proportions } = await import('../shared/facegeom.js'); // the torso/haunch hull the HIND LEG RIG's feet must show outside of
const AP = await import('../public/js/armpose.js'); // the cuteness pass: REST_CURL, the forepaws' rest carriage

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
// TAG lookups — the whole point of (a) above. Never index an arm's children by position.
// LIMB RIG: the paw and the weapon live in the ELBOW group (the hand), tagged `isElbow`; a rig
// without one (none ships) would fall back to the shoulder group.
const handOf = (arm) => arm.children.find((c) => c.userData.isElbow) || arm;
const paws = (arm) => handOf(arm).children.filter((c) => c.userData.isPaw);
const held = (arm) => handOf(arm).children.filter((c) => c.userData.isHeld);
const pawOf = (arm) => paws(arm)[0];

// World-space center of a mesh (its geometry bounding-box center, transformed to world).
// SQWIRL BODY: a front paw answers with its ANCHOR (userData.anchor, the hand's point in the elbow
// group, where the grip puts a held weapon), because the real forepaw is a hand, not an ellipsoid,
// and its bounding-box centre sits wherever its fingers happen to curl.
function worldCenter(mesh, rootForUpdate) {
  rootForUpdate.updateMatrixWorld(true);
  if (mesh.userData.anchor) return mesh.localToWorld(mesh.userData.anchor.clone());
  mesh.geometry.computeBoundingBox();
  const c = mesh.geometry.boundingBox.getCenter(new THREE.Vector3());
  return mesh.localToWorld(c);
}
// ---- 1. RIG STRUCTURE -----------------------------------------------------
const sq = createSquirrel();
ok(sq.armL && sq.armR, 'entity exposes armL and armR');
ok(sq.armL.isGroup && sq.armR.isGroup, 'arms are THREE.Group (shoulder pivots)');
ok(sq.armL.parent === sq.body && sq.armR.parent === sq.body, 'both arms are parented to the body (ride every body pose)');
// The invariant the old `children.length === 1` was really protecting, stated directly so it
// survives an arm that legitimately holds a weapon too.
ok(paws(sq.armL).length === 1 && paws(sq.armR).length === 1, 'each arm holds exactly one TAGGED paw mesh');
ok(held(sq.armL).length === 0 && held(sq.armR).length === 0, 'an unequipped squirrel holds no weapon in either arm');
// LIMB RIG structure: shoulder group = [upper arm, elbow group]; elbow group = [forearm, paw].
ok(sq.elbowL && sq.elbowR && sq.elbowL.isGroup && sq.elbowR.isGroup, 'entity exposes elbowL and elbowR (the hands, THREE.Group elbow pivots)');
ok(sq.elbowR.parent === sq.armR && sq.elbowL.parent === sq.armL, 'each elbow group is a child of its shoulder group');
ok(handOf(sq.armR) === sq.elbowR, 'the elbow group is tagged isElbow (lookups find it without indexing)');
ok(sq.armR.children.some((c) => c.userData.isUpperArm) && sq.elbowR.children.some((c) => c.userData.isForearm),
  'the arm carries an upper-arm mesh at the shoulder and a forearm mesh at the elbow (a continuous limb, no floating paw)');
{
  // The budget: two small segments per arm and nothing else. Bare squirrel = body + tail + 2 x
  // (upper, forearm, paw) = 8 meshes (was 4); armed = 9.
  //
  // BASELINE MOVED 8 -> 10, and the reason is a DEFECT, not a decoration. The owner, playing:
  // "feet are missing". They were: actors.js's torso part list ended at the two darkFur HAUNCH
  // ellipsoids (a thigh), and nothing at all existed between a haunch and the deck, so a standing
  // squirrel ended in the flat disc where the ground plane cuts the torso sphere. The HIND LEG RIG
  // adds ONE group and ONE merged mesh per side (shin tube + ankle + foot, merged exactly the way
  // an arm's two segments are), so the budget goes to 10 and not a mesh further. Section 1b below
  // is the new geometry's own regression.
  //
  // BASELINE MOVED 10 -> 11: THE RIG SPLIT (sqwirl body lane). The one merged body mesh is now the
  // TRUNK (torso, belly, haunches: where squash and stretch lives) plus a HEAD mesh on its own neck
  // pivot, because a head fused into the torso can never turn, blink or escape the torso's squash
  // (audit 2.6 / 4.4).
  // AND 11 -> 12: THE FACE MESH. The eyes, catchlights and ears are their own small mesh on the neck
  // pivot, because the living face (blink, happy, focus, ear flicks, a glance) is carried as morph
  // targets, and a morph target stores a delta for every vertex of its mesh: on the whole skull that
  // was ~0.45 MB of zeros per sqwirl. The brief's budget is +3 meshes over the audit's 10; this
  // spends two, and the paw shapes cost none (they are morph targets on the paw mesh that exists).
  // AND 12 -> 13: THE CONTACT SHADOW (step 6), a 17-vertex dark disc on the ground under the body,
  // because the key light's soft shadow left no dark where a sqwirl meets the floor. That is the
  // brief's whole +3: the head split, the face mesh and the contact shadow. The shoulder masses, the
  // paw shapes and every expression cost no mesh (they ride the trunk, the paw and the face).
  // THE PATAGIUM (the gliding membrane, patagium.js) is no mesh of its own: the glider-body lane grew
  // it INTO the trunk's mesh (the owner: "part of the squirrel body"), past the trunk's own vertices and
  // outside its draw range until a glide opens it. So the count stays 13 and a resting sqwirl draws no
  // wing at all. (It was one extra, invisible mesh in the leap-glide lane.)
  let n = 0; sq.group.traverse((o) => { if (o.isMesh) n++; });
  ok(n === 13, `a bare squirrel is exactly 13 meshes (trunk, head, face, tail, contact shadow, per arm: upper, forearm, paw, and one merged hind leg per side) — got ${n}`);
  const P = sq.patagium, dr = sq.trunk.geometry.drawRange;
  ok(!!P && P.base > 0 && sq.trunk.geometry.attributes.position.count === P.base + P.skin && dr.start === 0 && dr.count === P.base,
    `…the gliding membrane lives in the trunk's mesh (${P ? P.skin : 0} vertices after its ${P ? P.base : 0}) and the trunk's draw range stops short of it at rest`);
}

// ---- 1b. THE HIND LEGS (the owner's "feet are missing") ----
// What "missing" meant, asserted rather than described: the torso mesh alone has no geometry that
// reaches the floor OUTSIDE the body's own ground-level outline, and the legs do.
{
  ok(sq.legL && sq.legR && sq.legL.isGroup && sq.legR.isGroup, 'entity exposes legL and legR (hip pivots, THREE.Group)');
  ok(sq.legL.parent === sq.body && sq.legR.parent === sq.body, 'both legs are parented to the body, so every body pose carries them');
  const legMeshes = (g) => g.children.filter((c) => c.isMesh && c.userData.isHindLeg);
  ok(legMeshes(sq.legL).length === 1 && legMeshes(sq.legR).length === 1, 'each hip holds exactly ONE merged hind-leg mesh (shin + ankle + foot)');
  ok(sq.legL.rotation.x === 0 && sq.legL.rotation.z === 0 && sq.legR.rotation.x === 0 && sq.legR.rotation.z === 0,
    'the built pose is rotation 0 on both hips: feet planted, the pose every branch falls back to');

  // THE FOOT IS VISIBLE. Body-local, against the ellipsoids actors.js actually builds — the torso
  // sphere (0.36 at (0,0.42,-0.02), scaled bodyW x 1.25*bodyH x 1.05*bodyW) and the two haunches.
  // A foot buried inside those hulls is a foot nobody can see, which is the bug restated.
  for (const chonk of [0, 5, 10]) {
    const s2 = createSquirrel({ chonk, cheeks: 5 });
    const { bodyW, bodyH } = proportions(chonk, 5);
    const hulls = [
      { c: [0, 0.42, -0.02], r: [0.36 * bodyW, 0.45 * bodyH, 0.378 * bodyW] },
      { c: [-0.24 * bodyW, 0.2, -0.06], r: [0.17 * bodyW, 0.1955, 0.204 * bodyW] },
      { c: [0.24 * bodyW, 0.2, -0.06], r: [0.17 * bodyW, 0.1955, 0.204 * bodyW] },
    ];
    s2.group.updateMatrixWorld(true);
    const leg = s2.legR.children.find((c) => c.userData.isHindLeg);
    const pos = leg.geometry.attributes.position;
    const inv = new THREE.Matrix4().copy(s2.body.matrixWorld).invert();
    const v = new THREE.Vector3();
    let outside = 0, above = 0, lowest = 9, toe = -9;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i); leg.localToWorld(v); v.applyMatrix4(inv);
      if (v.y < lowest) lowest = v.y;
      if (v.y < 0) continue;                                  // under the floor plane: not visible
      above++;
      if (!hulls.some((h) => Math.hypot((v.x - h.c[0]) / h.r[0], (v.y - h.c[1]) / h.r[1], (v.z - h.c[2]) / h.r[2]) < 1)) {
        outside++;
        if (v.z > toe) toe = v.z;
      }
    }
    ok(outside > above * 0.3, `chonk ${chonk}: ${outside} of ${above} above-floor foot vertices sit OUTSIDE the torso+haunch hulls — the foot reads, it is not buried (needs > 30%)`);
    ok(toe > 0.28, `chonk ${chonk}: the toes reach body-local z ${toe.toFixed(3)}, out past the torso's ground-level outline (~0.19)`);
    ok(lowest > -0.02 && lowest < 0.03, `chonk ${chonk}: the sole sits ON the floor plane (lowest vertex y ${lowest.toFixed(3)}, body-local y 0 IS the ground)`);
  }

  // The hip swings the foot, and the sign convention matches the shoulder's (negative x = forward).
  const s3 = createSquirrel({ chonk: 5, cheeks: 5 });
  const footC = () => { s3.group.updateMatrixWorld(true); const m = s3.legR.children.find((c) => c.userData.isHindLeg); const p = m.geometry.attributes.position, c = new THREE.Vector3(), q = new THREE.Vector3(); let n = 0; for (let i = 0; i < p.count; i++) { q.fromBufferAttribute(p, i); if (q.y < -0.15) { c.add(q); n++; } } return m.localToWorld(c.multiplyScalar(1 / n)); };   // (the FOOT's own vertices: the leg mesh carries the thigh now)
  const rest = footC();
  s3.legR.rotation.x = -0.5; const fwd = footC();
  ok(fwd.z > rest.z && fwd.y > rest.y + 0.02,
    `negative hip rotation.x swings the foot FORWARD AND UP (z ${rest.z.toFixed(3)} -> ${fwd.z.toFixed(3)}, y ${rest.y.toFixed(3)} -> ${fwd.y.toFixed(3)}) — the shoulder's own sign`);
  s3.legR.rotation.x = 0.5; const back = footC();
  ok(back.z < rest.z - 0.03, `positive hip rotation.x drives it BACK (the climb push, armpose.js climbLegs)`);
  s3.legR.rotation.set(0, 0, 0.9); const out = footC();
  ok(out.x > rest.x + 0.05, `positive z on the RIGHT hip spreads the leg outward (the glide membrane, armpose.js glideLegs)`);
  s3.legR.rotation.set(0, 0, 0);
}

// ---- 2. REST-LOCK (default squirrel's rest is the rig's own constants) ----
// LIMB RIG: the legacy (0.2, 0.06, 0.18) pin is retired, deliberately. The expected rest now comes
// from grip.js's mirrors (pawRest), so this section is ALSO the proof that grip.js and actors.js
// agree.
// SQWIRL BODY: the pin that locked the paw's GEOMETRY to the pre-rig ellipsoid (sphere 0.09 scaled
// 1 x 0.6 x 1.5, "so gear and the grip anchor keep working") is RETIRED on purpose. That ellipsoid
// was the hind foot's shape on the front limb, 2.7x the wrist, the "mitten on a stick" the owner
// described as "hands that look like feet". The grip anchor never depended on its shape (it is the
// PAW offset), and the new pins below lock what the replacement must be instead: a small hand
// about 1.3x the wrist, shorter than the hind foot, with curl / spread / grip / curl-fist shapes.
// THE CUTENESS PASS re-pin: a sqwirl is now BUILT in the rest carriage (armpose.js REST_CURL, the elbow
// folded so the curled paws are held up at the chest, y 0.49 where they sat at 0.39), so the rest the
// build must match is pawRest at that flex. The mirror claim is unchanged: grip.js predicts what
// actors.js builds, to 1e-6.
const REST_R = G.pawRest(1, 1, AP.REST_CURL), REST_L = G.pawRest(-1, 1, AP.REST_CURL);
const pawL = pawOf(sq.armL), pawR = pawOf(sq.armR);
{
  const { ARM_RADII } = await import('../public/js/actors.js');
  const wrist = 2 * ARM_RADII.wrist;
  const b = new THREE.Box3().setFromBufferAttribute(pawR.geometry.attributes.position);
  const fwd = new THREE.Vector3(G.PAW.x, G.PAW.y, G.PAW.z).normalize();
  // width: across the knuckles, i.e. the extent perpendicular to the forearm in the horizontal plane
  const across = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
  let lo = Infinity, hi = -Infinity;
  const pos = pawR.geometry.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) { const d = v.fromBufferAttribute(pos, i).dot(across); lo = Math.min(lo, d); hi = Math.max(hi, d); }
  const width = hi - lo;
  ok(width / wrist > 1.15 && width / wrist < 1.5, `the forepaw is a small hand, ${(width / wrist).toFixed(2)}x the wrist across (${width.toFixed(3)} vs a ${wrist.toFixed(3)} wrist); the old paw was 2.7x`);
  const size = b.getSize(new THREE.Vector3());
  ok(Math.max(size.x, size.y, size.z) < 0.2, `…and compact: no extent over 0.2 (largest ${Math.max(size.x, size.y, size.z).toFixed(3)}; the old paw was 0.27 long, the hind foot 0.315)`);
  const dict = pawR.morphTargetDictionary || {};
  ok(['spread', 'grip', 'curl'].every((k) => k in dict) && pawR.morphTargetInfluences.every((w) => w === 0),
    'it carries spread / grip / curl as morph shapes over its curled rest, built at rest (all weights 0)');
  const cols = new Set();
  const col = pawR.geometry.attributes.color;
  for (let i = 0; i < col.count; i++) cols.add(0.2126 * col.getX(i) + 0.7152 * col.getY(i) + 0.0722 * col.getZ(i));
  const lum = [...cols].sort((a, c) => a - c);
  ok(lum.length >= 3 && lum[0] < lum[lum.length - 1] * 0.45, `its claw tips are near-black against the paw (darkest ${lum[0].toFixed(3)} vs ${lum[lum.length - 1].toFixed(3)} luminance)`);
  ok(pawL.geometry.attributes.position.count === pawR.geometry.attributes.position.count, 'left and right paws are the same build');
}

const cL = worldCenter(pawL, sq.group), cR = worldCenter(pawR, sq.group);
// The tuck under the chest: (+-0.24, 0.27, 0.35) at bodyW 1, from grip.js's SHOULDER + ELBOW + PAW.
ok(near(cL.x, REST_L.x) && near(cL.y, REST_L.y) && near(cL.z, REST_L.z),
  `left paw rests at the rig's tuck (${REST_L.x.toFixed(3)}, ${REST_L.y.toFixed(3)}, ${REST_L.z.toFixed(3)}) — got (${cL.x.toFixed(3)}, ${cL.y.toFixed(3)}, ${cL.z.toFixed(3)})`);
ok(near(cR.x, REST_R.x) && near(cR.y, REST_R.y) && near(cR.z, REST_R.z),
  `right paw rests at the rig's tuck (${REST_R.x.toFixed(3)}, ${REST_R.y.toFixed(3)}, ${REST_R.z.toFixed(3)}) — got (${cR.x.toFixed(3)}, ${cR.y.toFixed(3)}, ${cR.z.toFixed(3)})`);
ok(cR.y > 0.15 && cR.z > 0.3,
  `the paw is held UP at the chest, not on the ground in front (y ${cR.y.toFixed(3)} > 0.15, z ${cR.z.toFixed(3)} > 0.3): the floating-paw read is gone`);


// Arms sit at rest rotation: the shoulders at 0, the tuck the geometry bakes in. THE CUTENESS PASS
// re-pin: the elbows are built in the rest carriage (REST_CURL), the fold the idle holds; the pose
// base every other pose is tuned against is still elbow 0 (motion.js resetPose writes it each frame).
ok(sq.armL.rotation.x === 0 && sq.armL.rotation.y === 0 && sq.armL.rotation.z === 0
  && sq.armR.rotation.x === 0 && sq.armR.rotation.y === 0 && sq.armR.rotation.z === 0
  && sq.elbowL.rotation.x === AP.REST_CURL && sq.elbowR.rotation.x === AP.REST_CURL,
  `arms rest at rotation 0 at the shoulder, the elbows folded to the rest carriage (${AP.REST_CURL})`);
ok(AP.REST_CURL < 0 && REST_R.y > G.pawRest(1, 1, 0).y + 0.08,
  `the rest carriage holds the paws UP at the chest: y ${REST_R.y.toFixed(3)}, against ${G.pawRest(1, 1, 0).y.toFixed(3)} at the pose base`);

// ---- 2c. THE ELBOW is a real pivot: flexing it moves the paw, not the upper arm ------------
{
  const elbowWorld = () => { sq.group.updateMatrixWorld(true); return sq.elbowR.localToWorld(new THREE.Vector3(0, 0, 0)); };
  const e0 = elbowWorld(), p0 = worldCenter(pawR, sq.group);
  sq.elbowR.rotation.x = 0.55;                     // extend toward straight (the jump / climb reach)
  const e1 = elbowWorld(), p1 = worldCenter(pawR, sq.group);
  ok(e1.distanceTo(e0) < 1e-9, 'flexing the elbow leaves the elbow itself in place (it pivots there, it does not slide)');
  ok(p1.distanceTo(p0) > 0.05, `flexing the elbow swings the paw (${p1.distanceTo(p0).toFixed(3)} of travel for 0.55 rad)`);
  ok(p1.z < p0.z + 1e-9 && p1.y < p0.y + 1e-9, 'positive elbow rotation EXTENDS: the paw swings back and down toward the upper arm\'s line');
  sq.elbowR.rotation.x = AP.REST_CURL; // back to the rest carriage it was built in (the cuteness pass)
  ok(near(worldCenter(pawR, sq.group).y, p0.y, 1e-9), 'clearing the elbow returns the paw exactly to rest');
  // The forearm is not a detached stick: its elbow end sits at the elbow pivot and its wrist end
  // reaches the paw, so shoulder -> elbow -> paw is one continuous limb.
  const fore = sq.elbowR.children.find((c) => c.userData.isForearm);
  fore.geometry.computeBoundingBox();
  const fb = fore.geometry.boundingBox;
  ok(fb.min.y <= G.PAW.y + 0.02 && fb.max.y >= -0.02, `the forearm spans the elbow to the paw (local y ${fb.min.y.toFixed(3)}..${fb.max.y.toFixed(3)})`);
  const upper = sq.armR.children.find((c) => c.userData.isUpperArm);
  upper.geometry.computeBoundingBox();
  const ub = upper.geometry.boundingBox;
  ok(ub.min.y <= G.ELBOW.y + 0.02 && ub.max.y >= -0.02, `the upper arm spans the shoulder to the elbow (local y ${ub.min.y.toFixed(3)}..${ub.max.y.toFixed(3)})`);
}

// ---- 2b. PIVOT (rotating the shoulder swings the paw up on an arc) --------
const restY = worldCenter(pawR, sq.group).y;
sq.armR.rotation.x = -1.9;                     // a raised-arm pose (as /highfive / /wave drive it)
const raised = worldCenter(pawR, sq.group);
ok(raised.y > restY + 0.2, `shoulder pivot raises the paw well above rest (${restY.toFixed(3)} -> ${raised.y.toFixed(3)})`);
sq.armR.rotation.set(0, 0, 0);
const back = worldCenter(pawR, sq.group);
ok(near(back.y, restY, 1e-6), 'paw returns exactly to rest when the arm rotation clears');

// A sideways roll extends the paw outward past the shoulder (pointleft/right / glide spread).
// SQWIRL BODY re-pin: measured on the real /pointright pose (shoulder (-0.25, 0, 1.5), elbow 0.55,
// main.js) instead of a bare roll, and against the shoulder rather than a fixed x. The rebuilt limb
// starts from a BURIED shoulder 0.07 further in, so a bare roll carries the paw to x 0.38 (0.56 on the
// old limb) and the old fixed 0.4 no longer measures the claim; the side-point, which also opens the
// elbow, carries the paw 0.27 out past the shoulder (0.32 before). The motion lane owns that pose.
sq.armR.rotation.set(-0.25, 0, 1.5); sq.elbowR.rotation.x = 0.55;
const outX = worldCenter(pawR, sq.group).x, shX = sq.armR.getWorldPosition(new THREE.Vector3()).x;
ok(outX > shX + 0.2, `the side-point carries the right paw well out past the shoulder (paw x ${outX.toFixed(3)}, shoulder ${shX.toFixed(3)})`);
sq.armR.rotation.set(0, 0, 0); sq.elbowR.rotation.x = 0;

// ---- 3. CHONK: arms ride bodyW -------------------------------------------
// LIMB RIG: the SHOULDER's x and z ride bodyW (the pivot sits on the torso, which grows outward
// and forward with chonk); the elbow and paw offsets are limb lengths and do not.
const chonky = createSquirrel({ chonk: 10 });   // bodyW = 1.25
const cc = worldCenter(pawOf(chonky.armR), chonky.group);
const RC = G.pawRest(1, 1.25, AP.REST_CURL);
ok(near(cc.x, RC.x) && near(cc.z, RC.z), `chonky arm carried outward and forward with bodyW (x = ${RC.x.toFixed(3)}, z = ${RC.z.toFixed(3)}) — got ${cc.x.toFixed(3)}, ${cc.z.toFixed(3)}`);
ok(near(chonky.bodyW, 1.25), 'chonky bodyW = 1.25 (proportions unchanged)');
const slim = createSquirrel({ chonk: 0 });      // bodyW = 0.75
const sc = worldCenter(pawOf(slim.armR), slim.group);
const RS = G.pawRest(1, 0.75, AP.REST_CURL);
ok(near(sc.x, RS.x) && near(sc.z, RS.z), `slim arm pulled inward with bodyW (x = ${RS.x.toFixed(3)}, z = ${RS.z.toFixed(3)}) — got ${sc.x.toFixed(3)}, ${sc.z.toFixed(3)}`);
ok(near(cc.y, sc.y), 'the rest height does not ride chonk (the torso grows outward, not taller)');

// ---- 3b. GEAR: applyGear still runs on an arm-rigged entity ---------------
let gearThrew = false;
try { applyGear(sq, { w: ['twigSword', 1], b: ['barkVest', 0], h: ['acornCap', 0], c: ['charm', 2] }); }
catch (e) { gearThrew = true; console.log('    (applyGear threw: ' + e.message + ')'); }
ok(!gearThrew, 'applyGear runs cleanly on an arm-rigged squirrel');
ok(sq.armL && sq.armR && sq.armL.parent === sq.body, 'arms survive applyGear (still parented to the body)');
ok(sq.gear.children.length > 0, 'gear still populates (rig did not disturb the gear group)');

// ---- 3c. ARM WEAPONS: the weapon is HELD, in the right arm ----------------
ok(held(sq.armR).length === 1, 'an equipped weapon is parented into armR (not left floating on `gear`)');
ok(held(sq.armL).length === 0, 'the off-hand stays empty (dual-wield is designed for, not shipped)');
ok(sq.weaponMesh === held(sq.armR)[0],
  'entity.weaponMesh still points at the held mesh (the boomerang mid-throw hide reads this handle)');
ok(!sq.gear.children.includes(sq.weaponMesh), 'the weapon is no longer a child of the `gear` group');
ok(paws(sq.armR).length === 1, 'the paw is still there, exactly once, with a weapon in the same arm');

// ---- 3d. REST-LOCK, ARMED. The weapon comes to the paw; the paw NEVER moves.
// This is the rig's core promise re-run under the grip: a resting squirrel holding a sword must
// render its paw byte-identically to a resting squirrel holding nothing. A grip that nudged the
// paw toward the weapon would silently ship a different idle squirrel to every armed player.
const armed = createSquirrel();
applyGear(armed, { w: ['moonpiercer', 3] });
const closed = pawOf(armed.armR).morphTargetInfluences.reduce((a, b) => a + b, 0);
(await import('../public/js/motion.js')).resetPose(armed); armed.elbowL.rotation.x = AP.REST_CURL;
const aR = worldCenter(pawOf(armed.armR), armed.group);
const aL = worldCenter(pawOf(armed.armL), armed.group);
// THE CUTENESS PASS re-pin: a paw holding a weapon rests at the GRIP carriage (elbow 0, the pose base
// grip.js REST_GRIP was tuned on) and the free paw at the rest carriage (REST_CURL), as the idle holds
// them (armpose.js idleArms). The claim is unchanged and exact: the grip never nudges the paw, the
// armed paw is at the rig's own pose-base point to 1e-6.
const GRIP_R = G.pawRest(1, 1, 0);
ok(near(aR.x, GRIP_R.x) && near(aR.y, GRIP_R.y) && near(aR.z, GRIP_R.z) && armed.elbowR.rotation.x === 0,
  `ARMED right paw rests at the grip carriage, the pose base (${GRIP_R.x.toFixed(3)}, ${GRIP_R.y.toFixed(3)}, ${GRIP_R.z.toFixed(3)}) — got (${aR.x.toFixed(3)}, ${aR.y.toFixed(3)}, ${aR.z.toFixed(3)})`);
ok(near(aL.x, REST_L.x) && near(aL.y, REST_L.y) && near(aL.z, REST_L.z),
  `ARMED left paw still rests at the rig's tuck — got (${aL.x.toFixed(3)}, ${aL.y.toFixed(3)}, ${aL.z.toFixed(3)})`);
// SQWIRL BODY: the armed paw is the SAME paw (the weapon is a sibling, not a replacement); its
// grip is a morph shape face.js eases in, not different geometry.
ok(pawOf(armed.armR).geometry.attributes.position.count === pawR.geometry.attributes.position.count
  && pawOf(armed.armL).morphTargetInfluences.every((w) => w === 0) && near(closed, 1),
  'ARMED right paw is the same paw geometry, closed by its grip shapes (the weapon is a sibling, not a replacement)');

// ---- 3e. THE RE-BROADCAST LEAK -------------------------------------------
// applyGear runs on EVERY equip broadcast, which the server fires from sendInv on every inventory
// settle: pickup, drop, buy, sell, stash, craft, salvage, quest reward, trade. Its dispose loop
// drains only `gear`, so without a matching pass over the arms a held weapon is never removed and
// the paw grows a bouquet of swords over a session. 50 settles, one weapon.
const leak = createSquirrel();
for (let i = 0; i < 50; i++) applyGear(leak, { w: ['twigSword', 1], b: ['barkVest', 0] });
ok(held(leak.armR).length === 1, `50× applyGear leaves exactly ONE held weapon — got ${held(leak.armR).length}`);
ok(paws(leak.armR).length === 1, '50× applyGear leaves exactly one paw (the removal pass is tag-keyed, not a blanket clear)');
const guards = (g) => g.children.filter((c) => c.userData.isGuard).length;
ok(leak.elbowR.children.length === 4 && guards(leak.elbowR) === 1, `the hand holds exactly [forearm, paw, weapon, cuff] after 50 settles — got ${leak.elbowR.children.length} children`);
ok(leak.armR.children.length === 3 && guards(leak.armR) === 1, `the shoulder group holds exactly [upper arm, elbow group, sleeve] after 50 settles — got ${leak.armR.children.length} children`);
applyGear(leak, { w: ['twigSword', 1] });
ok(leak.elbowR.children.length === 3 && leak.armR.children.length === 2 && !guards(leak.elbowL) && !guards(leak.armL), 'with the vest off the hand is [forearm, paw, weapon] and the shoulder [upper arm, elbow group] again');
applyGear(leak, { w: ['twigSword', 1], b: ['barkVest', 0] });
ok(leak.gear.children.length === 1, '50× applyGear leaves exactly one vest on `gear` (the original loop still works)');
// Swapping weapons must swap, not stack — and unequipping must actually empty the paw.
applyGear(leak, { w: ['oakCrusher', 0] });
ok(held(leak.armR).length === 1 && leak.weaponMesh === held(leak.armR)[0], 'swapping weapons replaces the held mesh');
applyGear(leak, {});
ok(held(leak.armR).length === 0 && leak.weaponMesh === null, 'unequipping empties the paw and clears entity.weaponMesh');

// ---- 3f. the tail charm is untouched by all of this -----------------------
// The charm and the weapon are the only two non-`gear` gear pieces, and a future refactor could
// easily conflate them — so pin the charm's own anchor while a weapon is held.
const charmed = createSquirrel();
applyGear(charmed, { w: ['twigSword', 1], c: ['tuftCharm', 2] });
const charm = charmed.tail.children.find((c) => c.userData.isCharm);
ok(!!charm, 'the tail charm still hangs off the tail with a weapon held');
const tip = charmed.tail.userData.tip;   // (this tail style's own tip: the charm floats 0.16 over it)
ok(charm && tip && near(charm.position.x, 0) && near(charm.position.y, tip[0] + 0.16) && near(charm.position.z, tip[1]),
  'the charm keeps its tail-local anchor, over the tip of the tail — the arm pass did not touch the tail');
applyGear(charmed, { w: ['twigSword', 1] });
ok(!charmed.tail.children.some((c) => c.userData.isCharm), 'removing the charm still works with a weapon held');

// ---- 3g. ARMLESS entities degrade, never drop the weapon ------------------
// animateSquirrel guards every arm pose with `if (armL)` because prop/sign NPCs have no rig — and
// Drey Watch NPCs *do* carry gear. A missing rig must fall back to the legacy torso anchor.
const armless = createSquirrel();
armless.body.remove(armless.armL, armless.armR);
armless.armL = null; armless.armR = null; armless.elbowL = null; armless.elbowR = null;
applyGear(armless, { w: ['twigSword', 1] });
ok(!!armless.weaponMesh && armless.gear.children.includes(armless.weaponMesh),
  'an armless entity still renders its weapon, at the legacy `gear` anchor');
ok(armless.weaponMesh && near(armless.weaponMesh.position.x, 0.32) && near(armless.weaponMesh.position.y, 0.42),
  'the armless fallback is the exact pre-grip transform (0.32, 0.42, 0.22)');

// ---- 4. every tail style + the cheek pouches build a REAL merged mesh -----
// All six styles (0..5, incl. 5 curved) and the head with its pouch morph targets must merge cleanly.
// mergeGeometries() returns NULL rather than throwing when the parts disagree on their attribute
// set — mixed indexed/non-indexed (the pinecone bug) or, once the tail grew hand-built tuft
// geometry, a part missing the `uv` the prisms carry. A null merge doesn't blow up here, it ships
// an invisible tail; so assert the geometry EXISTS AND HAS TRIANGLES, style by style.
let buildThrew = false;
try {
  for (const tail of [0, 1, 2, 3, 4, 5, 99]) {
    const sq = createSquirrel({ tail });
    const tris = sq.tail.geometry?.attributes?.position?.count / 3;
    ok(tris > 0, `tail style ${tail} merges into a real mesh (${tris} tris)`);
  }
  const fancy = createSquirrel({ tail: 4, cheeks: 10, chonk: 10, patch: 1, ears: 3 });
  ok(fancy.tail && fancy.tail.geometry, 'plume-tailed, chunky-cheeked squirrel builds a valid tail mesh');
  ok(fancy.trunk && fancy.trunk.geometry && fancy.headMesh && fancy.headMesh.geometry, 'its trunk (with the rode belly) and head (with its pouch morphs) build valid meshes');
} catch (e) { buildThrew = true; console.log('    (build threw: ' + e.message + ')'); }
ok(!buildThrew, 'all tail styles (incl. unknown fallback) + the cheek pouches render without throwing');

// ---- 5. BOSS GEAR SETS: the ART half (BGS-ART) ---------------------------
// Two claims, and neither can be checked from the data side (test/gearsets.mjs has no THREE), nor
// by eye in a browser once seven sets exist:
//
//   5a. EVERY SET PIECE HAS A SILHOUETTE OF ITS OWN. BGS-1 shipped all fifteen new bases pointing
//       at a shipped `archetype`, so Wallowhide WAS a Moss Cloak and Stormtalon WAS a Moonpiercer —
//       byte-identical geometry, one rarity tint apart. Dropping the archetype field is what turns
//       the new branches on, and a re-added field would silently restore the old mesh with no test
//       failing anywhere. So: build the piece, build the base it used to copy, and require the two
//       meshes to actually differ.
//
//   5b. A SET'S PIECES SHARE ONE ACCENT, AND NO TWO SETS SHARE IT. "Reads as one outfit" is not an
//       opinion once you ask whether the weapon, the head and the body literally have a colour in
//       common — that colour is SET_ACCENT's, emitted by the same helper on all three, so the
//       intersection is non-empty exactly when the motif is on all three pieces. And the seven
//       intersections must be pairwise disjoint, which is the "distinguishable from every other
//       set" half: two sets whose accent colour matched would be two sets wearing one badge.
//
// Both run at ONE seed for the whole sweep, because makeTinter(seed) is a deterministic per-item
// hue/sat/lightness nudge — the same palette entry lands on the same tinted value in every piece
// that shares the seed, and on a different one if the seed differs. Fixing it is what makes an
// exact colour intersection meaningful instead of luck.
console.log('\n  -- BGS-ART: boss gear sets --');
{
  const { SETS, SET_SLOTS } = await import('../shared/sets.js');
  const SLOT_KEY = { weapon: 'w', head: 'h', body: 'b', charm: 'c' };
  const SEED = 12345;

  // The mesh a slot renders, in its own authored local space.
  const meshFor = (slot, baseId) => {
    const sq = createSquirrel({ chonk: 5, cheeks: 5 });
    applyGear(sq, { [SLOT_KEY[slot]]: [baseId, 1, SEED] });
    if (slot === 'weapon') return sq.weaponMesh;
    if (slot === 'charm') return sq.tail.children.find((c) => c.userData.isCharm);
    if (slot === 'head') return sq.head.children.find((c) => c.userData.isHat); // the hat rides the head pivot since the rig split
    return sq.gear.children[0];
  };
  const sig = (m) => {
    if (!m) return null;
    m.geometry.computeBoundingBox();
    const b = m.geometry.boundingBox;
    return `${m.geometry.attributes.position.count}|${[b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map((v) => v.toFixed(3)).join(',')}`;
  };
  const colorsOf = (m) => {
    const c = m.geometry.attributes.color, out = new Set();
    for (let i = 0; i < c.count; i++) out.add([c.getX(i), c.getY(i), c.getZ(i)].map((v) => v.toFixed(4)).join(','));
    return out;
  };

  // 5a — the fifteen, against the base BGS-1 had each of them copying.
  const WAS = {
    bogtooth: ['weapon', 'thornDagger'], thornward: ['weapon', 'acornMace'],
    silkspinner: ['weapon', 'pineconeLobber'], stormtalon: ['weapon', 'moonpiercer'],
    wartcrown: ['head', 'leafCap'], briarhelm: ['head', 'mossHood'],
    broodmask: ['head', 'nutshellHelm'], galehood: ['head', 'moonscaleHood'],
    wallowhide: ['body', 'mossCloak'], bramblevest: ['body', 'barkVest'],
    silkweave: ['body', 'nutshellPlate'], thunderplume: ['body', 'moonscaleMantle'],
    toadstone: ['charm', 'sapCharm'], thistlecharm: ['charm', 'berryCharm'], broodcharm: ['charm', 'berryCharm'],
  };
  for (const [id, [slot, old]] of Object.entries(WAS)) {
    const a = sig(meshFor(slot, id)), b = sig(meshFor(slot, old));
    ok(!!a && a !== b, `${id} no longer renders as ${old} (${a} vs ${b})`);
  }
  // …and the three new charms are not each other either, which is the bug BGS-1's own comment
  // predicted: thistlecharm and broodcharm both pointed at berryCharm.
  const charmSigs = ['toadstone', 'thistlecharm', 'broodcharm'].map((id) => sig(meshFor('charm', id)));
  ok(new Set(charmSigs).size === 3, `the three new charms are three different meshes (${charmSigs.length} built, ${new Set(charmSigs).size} distinct)`);

  // 5b — the shared accent, per set, and its uniqueness across sets.
  const accents = {};
  for (const setId of Object.keys(SETS)) {
    const worn = ['weapon', 'head', 'body'].map((slot) => meshFor(slot, SETS[setId].pieces[slot]));
    ok(worn.every(Boolean), `${setId}: all three worn pieces build a mesh`);
    if (!worn.every(Boolean)) continue;
    let shared = colorsOf(worn[0]);
    for (const m of worn.slice(1)) shared = new Set([...shared].filter((c) => colorsOf(m).has(c)));
    ok(shared.size > 0, `${setId}: weapon, head and body share a colour — the set's accent is on all three (${shared.size} shared)`);
    accents[setId] = shared;
  }
  const ids = Object.keys(accents);
  let collisions = 0;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const overlap = [...accents[ids[i]]].filter((c) => accents[ids[j]].has(c));
      if (overlap.length) { collisions++; console.log(`    (${ids[i]} and ${ids[j]} share ${overlap.length} accent colour(s))`); }
    }
  }
  ok(collisions === 0, `no two of the seven sets share an accent colour (${collisions} collisions)`);

  // The set charms keep CX-ART-4's 0.09 envelope: they hang off the tail TIP, which whips through
  // every pose, and a charm that outgrew the bauble clips the plume.
  for (const setId of Object.keys(SETS)) {
    const m = meshFor('charm', SETS[setId].pieces.charm);
    if (!m) continue;
    m.geometry.computeBoundingBox();
    const b = m.geometry.boundingBox;
    const reach = Math.max(...[b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map(Math.abs));
    ok(reach <= 0.12, `${setId}'s charm stays inside the tail-tip envelope (reach ${reach.toFixed(3)} <= 0.12)`);
  }
}

console.log(failed ? `\nARM RIG FAIL (${failed})` : '\n✓ arm rig: rest-lock, pivot, chonk & gear + W6-C2 tails/cheeks all hold; BGS-ART sets are seven distinct outfits');
process.exit(failed ? 1 : 0);
