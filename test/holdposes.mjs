import { register } from 'node:module';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem() {} };
const THREE = await import('../public/vendor/three/three.module.js');
const { createSquirrel, applyGear } = await import('../public/js/actors.js');
const W = await import('../public/js/weaponpose.js');
const M = await import('../public/js/motion.js');
const G = await import('../public/js/grip.js');
const { BASES } = await import('../shared/items.js');
let bad = 0;
const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗ FAIL:'} ${m}`); if (!c) bad++; };
const DEG = 180 / Math.PI, V = (x, y, z) => new THREE.Vector3(x, y, z);
const ARCHES = Object.keys(BASES).filter((k) => BASES[k].slot === 'weapon');
const side = (w) => ((w.userData.heldSide || 1) < 0 ? -1 : 1);
const wrist = (s) => V(s * G.PAW.x, G.PAW.y, G.PAW.z);
// the handle against the forearm: `th` the angle between them, `lean` which way round the forearm it stands
// (0 thumb side up, + tipped to the outside, - across the chest)
function bend(w) {
  const s = side(w), F = wrist(s).normalize(), H = V(0, 1, 0).applyQuaternion(w.quaternion);
  const up = V(0, 1, 0).addScaledVector(F, -F.y).normalize(), out = V(0, 0, 0).crossVectors(up, F), X = H.clone().addScaledVector(F, -F.dot(H));
  return { th: Math.acos(F.dot(H)) * DEG, lean: Math.atan2(s * X.dot(out), X.dot(up)) * DEG };
}
// how far the handle's middle line passes from the wrist
function clearOfWrist(w) {
  const H = V(0, 1, 0).applyQuaternion(w.quaternion), d = wrist(side(w)).sub(w.position);
  return d.addScaledVector(H, -d.dot(H)).length();
}
// how near the hold there is something solid: the nearest drawn triangle's middle or corner, along the hold's own height
function woodAt(w) {
  const p = w.geometry.attributes.position, ix = w.geometry.index, y = W.holdOf(w).y; let r = 9;
  const n = ix ? ix.count : p.count, at = (i) => (ix ? ix.getX(i) : i);
  for (let t = 0; t < n; t += 3) for (let k = 0; k < 3; k++) {
    const a = at(t + k), b = at(t + (k + 1) % 3), ya = p.getY(a), yb = p.getY(b);
    if ((ya - y) * (yb - y) > 0 || ya === yb) continue;
    const f = (y - ya) / (yb - ya); r = Math.min(r, Math.hypot(p.getX(a) + (p.getX(b) - p.getX(a)) * f, p.getZ(a) + (p.getZ(b) - p.getZ(a)) * f));
  }
  return r;
}

console.log('\nthe old hold fails (these must)');
{
  const e = createSquirrel({ chonk: 5 }); applyGear(e, { w: ['twigSword', 1] });
  const w = e.weaponMesh;
  w.position.copy(wrist(1)); w.rotation.set(-0.40, 0, -0.85);           // the mount as it was
  ok(clearOfWrist(w) < 0.001 && bend(w).th > W.WRIST.far, `the sword ran through the middle of the wrist, ${bend(w).th.toFixed(0)} degrees off the forearm`);
  applyGear(e, { w: ['twigBow', 1] });
  const b = e.weaponMesh; b.geometry = b.geometry.clone().applyMatrix4(W.holdFix('twigBow').clone().invert());
  ok(woodAt(b) > 0.1, `the bow was held ${woodAt(b).toFixed(2)} from its own wood, by the air inside its curve`);
}

console.log('\nevery weapon lies in the hand');
{
  let near = 9, nearAt = '', solid = 0, solidAt = '';
  for (const a of ARCHES) {
    ok(a in W.HOLD, `${a} says where it is held`);
    const e = createSquirrel({ chonk: 5 }); applyGear(e, { w: [a, 1] });
    const d = clearOfWrist(e.weaponMesh), r = woodAt(e.weaponMesh);
    if (d < near) { near = d; nearAt = a; }
    if (r > solid) { solid = r; solidAt = a; }
  }
  ok(near > 0.03, `no handle passes through a wrist: the nearest is ${near.toFixed(3)} away (${nearAt})`);
  ok(solid < 0.045, `there is wood under every palm: at most ${solid.toFixed(3)} from the middle of the hold (${solidAt})`);
}

console.log('\nthe fingers go round it');
{
  // each finger's own vertices, on the handle's axis: how far round they reach, and how close they lie
  const worst = { wrap: 999, wrapAt: '', deep: 9, deepAt: '', loose: 0, looseAt: '' };
  for (const a of ARCHES) {
    const e = createSquirrel({ chonk: 5 }); applyGear(e, { w: [a, 1] });
    const w = e.weaponMesh, paw = side(w) < 0 ? e.pawL : e.pawR, H = W.holdOf(w), g = paw.geometry.attributes, v = V(0, 0, 0);
    e.group.updateMatrixWorld(true);
    ok(Math.abs(paw.morphTargetInfluences[paw.morphTargetDictionary.grip] + paw.morphTargetInfluences[paw.morphTargetDictionary.gripWide] - 1) < 1e-9, `${a}: the fingers are closed on it before anything has moved (the character screen)`);
    const inv = w.matrixWorld.clone().invert(), dark = (i) => g.color.getX(i) < 0.2;
    const bins = new Set(); let min = 9, max = 0;
    for (let i = 0; i < g.position.count; i++) {
      if (dark(i)) continue;                                               // the claws
      paw.getVertexPosition(i, v).applyMatrix4(paw.matrixWorld).applyMatrix4(inv);
      if (Math.abs(v.y - H.y) > 0.05) continue;
      const r = Math.hypot(v.x, v.z); min = Math.min(min, r);
      if (r < H.r + 0.04) bins.add(Math.floor((Math.atan2(v.z, v.x) * DEG + 180) / 20));
    }
    const wrap = bins.size * 20;
    if (wrap < worst.wrap) { worst.wrap = wrap; worst.wrapAt = a; }
    if (min - H.r < worst.deep) { worst.deep = min - H.r; worst.deepAt = a; }
  }
  ok(worst.wrap >= 280, `the hand closes ${worst.wrap} of 360 degrees round the handle at the least (${worst.wrapAt})`);
  ok(worst.deep > -0.014, `and no finger or palm sinks deeper than ${(-worst.deep).toFixed(3)} into one (${worst.deepAt})`);
}

console.log('\nno wrist is bent too far');
{
  const L = W.WRIST;
  for (const [fam, K] of Object.entries(W.KEYS)) {
    const a = ARCHES.find((x) => W.familyOf(x) === fam), e = createSquirrel({ chonk: 5 }); applyGear(e, { w: [a, 1] });
    let lo = 999, hi = 0, inn = 999, out = -999, gap = 0;
    const see = (phase, o) => { M.resetPose(e); W.poseWeapon(e, phase, o); const b = bend(e.weaponMesh); lo = Math.min(lo, b.th); hi = Math.max(hi, b.th); inn = Math.min(inn, b.lean); out = Math.max(out, b.lean); };
    see('rest'); see('guard');
    for (const k of K.attack) see('attack', { u: k.u });
    for (const k of K.back || []) see('attack', { u: k.u, back: true });
    ok(lo >= L.near && hi <= L.far && inn >= L.in && out <= L.out, `${fam.padEnd(8)} the handle keeps ${lo.toFixed(0)} to ${hi.toFixed(0)} degrees off the forearm, turned ${inn.toFixed(0)} to ${out.toFixed(0)} about it`);
  }
  for (const bow of [false, true]) {
    const e = createSquirrel(); applyGear(e, { w: [bow ? 'twigBow' : 'twigSword', 1] }); M.resetPose(e);
    const b = bend(e.weaponMesh);
    ok(b.th >= L.near && b.th <= L.far && b.lean >= L.in && b.lean <= L.out, `${bow ? 'a bow' : 'a sword'} on its mount (the jump, the crouch): ${b.th.toFixed(0)} degrees off the forearm`);
  }
}

console.log('\nthe hand and the handle stay together');
{
  const apart = (e) => { e.group.updateMatrixWorld(true); const w = e.weaponMesh, s = side(w), p = s < 0 ? e.pawL : e.pawR;
    const F = wrist(s), h = W.handFrame(F), palm = F.clone().addScaledVector(h.y, W.HAND_HOLD.y).addScaledVector(h.z, W.HAND_HOLD.z);
    return p.localToWorld(palm).distanceTo(w.localToWorld(V(0, W.holdOf(w).y, 0))); };
  let worst = 0, at = '';
  for (const a of ARCHES) {
    const e = createSquirrel({ chonk: 8 }); applyGear(e, { w: [a, 1] });
    const see = (n) => { const d = apart(e); if (d > worst) { worst = d; at = `${a} ${n}`; } };
    see('built'); M.resetPose(e); see('mount');
    for (let i = 0; i <= 20; i++) { M.resetPose(e); W.poseWeapon(e, 'attack', { u: i / 20 }); W.weaponFx(e, { fam: W.familyOf(a), phase: 'attack', u: i / 20, dt: 1 / 60 }); see(`swing ${i / 20}`); }
    M.resetPose(e); G.setWeaponStowed(e, true); M.resetPose(e);
    ok(e.pawR.quaternion.w === 1 && e.pawL.quaternion.w === 1, `${a} on the back: both paws are straight again`);
    G.setWeaponStowed(e, false); M.resetPose(e); see('drawn');
  }
  ok(worst < 1e-6, `the palm and the handle never part, through every swing, the floor stop and the draw (${worst.toExponential(1)}, ${at})`);
  const e = createSquirrel(); applyGear(e, { w: ['twigSword', 1] }); applyGear(e, {});
  ok(e.pawR.morphTargetInfluences.every((x) => x === 0) && e.pawR.quaternion.w === 1, 'putting the weapon away opens the paw');
}

console.log('\nthe supper is held, not hung in the air');
{
  const { buildHeld, HELD_AT } = await import('../public/js/supper.js');
  for (const [kind, at] of Object.entries(HELD_AT)) {
    const e = createSquirrel(), h = buildHeld(kind), v = V(0, 0, 0); let r = 9;
    h.rotation.set(-e.elbowR.rotation.x, at.yaw, 0); W.holdThing(e, 1, h, at); M.resetPose(e); e.group.updateMatrixWorld(true);
    const F = wrist(1), f = W.handFrame(F), palm = e.pawR.localToWorld(F.clone().addScaledVector(f.y, W.HAND_HOLD.y).addScaledVector(f.z, W.HAND_HOLD.z)), p = h.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) r = Math.min(r, h.localToWorld(v.fromBufferAttribute(p, i)).distanceTo(palm));
    ok(palm.distanceTo(h.localToWorld(V(...at.at))) < 1e-6 && r < 0.05, `a ${kind} is ${r.toFixed(3)} from the middle of the palm that has it`);
  }
}

console.log('\na second hand on a long haft');
for (const a of ['oakCrusher', 'thornward', 'geodeMaul', 'rootpiercer', 'shadepiercer']) for (const chonk of [0, 5, 10]) {
  const e = createSquirrel({ chonk }); applyGear(e, { w: [a, 1] }); M.resetPose(e); e._pawReq = null; W.poseWeapon(e, 'guard');
  ok(e._pawReq && e._pawReq.L && e._pawReq.L.pose === 'grip', `${a}, chonk ${chonk}: both hands guard with it`);
}
console.log(bad ? `\nHOLDPOSES FAIL (${bad})` : '\nHOLDPOSES PASS');
process.exit(bad ? 1 : 0);
