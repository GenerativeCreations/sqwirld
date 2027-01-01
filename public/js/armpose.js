// ARM POSES: the limb rig's locomotion and traversal poses, as pure functions.
//
// WHY A MODULE. The pose branches live inline in main.js's animateSquirrel, which no Node test and
// no still-capture harness can load, so until now the walk, climb and jump arm numbers existed in
// the one place nobody could measure: the renderer. grip.js (the swing, the guard) and restpose.js
// (the naps) already solved this the same way, a dependency-free module the game imports and the
// tests and scripts/armshots.mjs import too. Nothing here may import anything, ever.
//
// THE RIG (actors.js createSquirrel, ARM RIG). Each arm is a SHOULDER group (rotation.x negative =
// forward and up; rotation.z = out to the side for the right arm, mirrored for the left) holding
// an ELBOW group (rotation.x only: positive EXTENDS toward straight, negative curls tighter; the
// rest bend is baked into the segment geometry, so 0 is the tuck) which holds the forearm, the paw
// and, on the right, the held weapon. A pose is { r, l }, each { x, y?, z, e? } in radians.
//
// THE READS, from the reference photos (red and grey squirrels at rest, running and mid-leap):
//   REST     both rotations 0: the arms tuck under the chest, elbows bent, paws at the lower chest.
//   RUNNING  the arms alternate, reaching forward with the elbow opening and driving back with it
//            closing; the reaching paw flares out past the belly so the alternation breaks the
//            silhouette at gameplay distance (a purely fore-aft pump vanishes at ~45 px).
//   CLIMBING both reach up the bark nearly straight, hand over hand, out of phase with the body's
//            climb hitch. The body is pitched 0.55 into the trunk, so "up the bark" in world is
//            most of the way to straight up in body space.
//   JUMPING  both stretch straight forward ahead of the nose, the leap in every photo; on the way
//            down they draw back a little toward the landing.
//   GLIDING  both held out flat and forward as the wings, straightened (the membrane is stretched
//            between spread limbs).
// Amplitudes stay modest on purpose: these are a squirrel's short forelimbs, not a sprinter's.

// Apply a pose to an entity's rig. Guarded like every arm writer in main.js: prop/sign NPCs built
// without arms fall through untouched, and a rig built before the elbow existed just skips it.
export function applyArms(entity, p) {
  if (!entity || !entity.armL || !entity.armR) return;
  entity.armR.rotation.set(p.r.x, p.r.y || 0, p.r.z);
  entity.armL.rotation.set(p.l.x, p.l.y || 0, p.l.z);
  setElbows(entity, p.r.e || 0, p.l.e || 0);
  if (p.r.scap || p.l.scap) { setScapula(entity.armR, p.r.scap); setScapula(entity.armL, p.l.scap); }
  if (p.r.wrist || p.l.wrist) { wristPaw(entity.pawR, p.r.wrist || 0); wristPaw(entity.pawL, p.l.wrist || 0); }
}
// THE SCAPULA (the animation lane: the gallop's forepaws as legs, GAIT.gallop.fore.scap): the shoulder's
// seat slid `scap` u along the spine (the body's +Y) from its rest. The pose chain starts every frame
// from the rest seat (motion.js resetPose), motion.js blends it as the arm's position channel, and
// face.js followTrunk seats it on the trunk's scale with the slide kept on top.
export function setScapula(arm, scap = 0) {
  const r = arm && arm.userData && arm.userData.rest;
  if (r) arm.position.set(r.x, r.y + (Number.isFinite(scap) ? scap : 0), r.z);
}

// THE TAIL'S SHAPES: lay the tail `tuck` of the way into its S (the gallop lane; actors.js TAIL_TUCK, the
// tail mesh's 'tuck' morph target) and `stream` of the way into the gallop's streaming arch (the animation
// lane; TAIL_STREAM, the 'stream' target); motion.js tuckStep / streamStep ease them. A tail charm hangs off
// the tip, so it rides the tip's travel (stamped by createSquirrel as tail.userData.tuckTip / streamTip).
// Guarded like applyArms: a tail built without a target (a prop, an older rig) falls through untouched.
export function applyTailShape(entity, tuck = 0, stream = 0) {
  const tail = entity && entity.tail, dict = tail && tail.morphTargetDictionary;
  if (!dict) return;
  if (dict.tuck !== undefined) tail.morphTargetInfluences[dict.tuck] = tuck;
  if (dict.stream !== undefined) tail.morphTargetInfluences[dict.stream] = stream;
  const wrap = tail.userData.wrap || 0;   // (the nap's, restpose.js)
  if (dict.wrap !== undefined) { tail.morphTargetInfluences[dict.wrap] = wrap; if (wrap) { tuck *= 1 - wrap; stream *= 1 - wrap; tail.morphTargetInfluences[dict.tuck] = tuck; tail.morphTargetInfluences[dict.stream] = stream; } }
  if (dict.broad !== undefined) { const b = tail.morphTargetInfluences[dict.broad], to = 1 - (tail.userData.slim || 0); tail.morphTargetInfluences[dict.broad] = Math.abs(to - b) < 0.01 ? to : b + (to - b) * 0.2; }
  const a = tail.userData.tuckTip, b = tail.userData.streamTip, w = tail.userData.wrapTip;
  if (!a && !b) return;
  const ty = (a ? tuck * a.y : 0) + (b ? stream * b.y : 0) + (w ? wrap * w.y : 0), tz = (a ? tuck * a.z : 0) + (b ? stream * b.z : 0) + (w ? wrap * w.z : 0);
  for (const c of tail.children) {
    if (!c.userData || !c.userData.isCharm) continue;
    const r = c.userData.tuckRest || (c.userData.tuckRest = { x: c.position.x, y: c.position.y, z: c.position.z });
    c.position.set(r.x, r.y + ty, r.z + tz);
  }
}
// (the S alone, as the gallop lane wrote it)
export const applyTailTuck = (entity, w = 0) => applyTailShape(entity, w, 0);

// Elbow flex alone, for the emote branches that keep their own shoulder numbers inline in main.js
// (a pointing arm straightens, a flexing arm curls).
export function setElbows(entity, r = 0, l = 0) {
  if (!entity || !entity.elbowR || !entity.elbowL) return;
  entity.elbowR.rotation.set(r, 0, 0);
  entity.elbowL.rotation.set(l, 0, 0);
}

export const REST_CURL = -0.85;
// Is a weapon in this paw right now (not strapped for a stow, not thrown)? The same test face.js's
// paw layer makes; `side` 1 is the right paw.
export function heldIn(entity, side = 1) {
  const w = entity && entity.weaponMesh;
  return !!(w && !(w.userData && w.userData.stowed) && w.visible !== false && ((w.userData && w.userData.heldSide) || 1) === side);
}

// Idle: a small breathing lift, anti-phased so the two paws drift rather than mirror, over the rest
// carriage (REST_CURL at the elbow, 0 for a paw holding a weapon). The shoulders' mean is exactly 0,
// so an idle squirrel still averages the rest tuck the rig regression pins (test/actorarms.mjs).
export function idleArms(t, heldR = false, heldL = false) {
  const br = Math.sin(t * 2);
  return {
    r: { x: br * 0.07, z: br * 0.03, e: heldR ? 0 : REST_CURL },
    l: { x: -br * 0.07, z: br * 0.03, e: heldL ? 0 : REST_CURL },
  };
}

// Walk/run: driven off the SAME gait clock as main.js's bob and tail (t*9), counter-phased left and
// right. The elbow opens on the reach (+) and closes on the drive back (-), which is what makes it
// a stride and not a shoulder pump.
// RETUNED against scripts/armshots.mjs run stills: x -0.45 / swing 0.7 put the reaching paw at NOSE
// height, a boxer's jab. A squirrel's forelimb reaches to chest height and no further, so the base
// lift and the swing both came down (-0.3 / 0.5, peak reach -0.8 instead of -1.15) and the elbow
// opens less (0.25); the z flare is unchanged because that is what keeps the alternation readable.
export const WALK = Object.freeze({ x: -0.3, swing: 0.5, z: 0.15, flare: 0.1, elbow: 0.25 });
export function walkArms(t) {
  const sw = Math.sin(t * 9);
  return {
    r: { x: WALK.x + sw * WALK.swing, z: WALK.z + sw * WALK.flare, e: sw * WALK.elbow },
    l: { x: WALK.x - sw * WALK.swing, z: -WALK.z + sw * WALK.flare, e: -sw * WALK.elbow },
  };
}

// Jump: the leap. Both arms straight forward ahead of the nose, a touch higher on the rise (v > 0)
// and drawing back on the fall. v is jumpVel, the same signal the body's squash and lean read.
export const JUMP = Object.freeze({ x: -1.35, perVel: 0.05, z: 0.12, elbow: 0.55 });
export function jumpArms(v = 0) {
  const vv = Math.max(-4, Math.min(5, v || 0));
  const x = JUMP.x - vv * JUMP.perVel;
  return {
    r: { x, z: JUMP.z, e: JUMP.elbow },
    l: { x, z: -JUMP.z, e: JUMP.elbow },
  };
}

// Glide: the wings. `flut` is the common-mode tremble of the loaded membrane and `bank` is
// differential, outer tip up on the rolling side, so the roll looks flown rather than applied
// (main.js's glide branch derives both). The elbow straightens: a wing is a stretched limb.
// MOTION BUILD: `pitch` is the body pitch the limbs are laid out for (the level cruise, 1.6).
// LEAP-GLIDE LANE, THE X: flying squirrels and sugar gliders glide with the forelimbs spread out and
// FORWARD and the hind limbs out and BACK, the patagium stretched between them (Bishop 2006, 2007;
// patagium.js has the anatomy). The old spread (x 0.5, z 1.72) held the wrist only 0.31 u outboard of
// the shoulder, down under the chest, which left no room for a wing. These rotations were solved on
// the rig for the wrist to point out, a little forward and level in the body's plane (it lands 0.33
// out, 0.18 ahead of the shoulder at chonk 5): x is then the wing's dihedral (+ tips it down, toward
// the belly), z its sweep (+ forward and down), y the twist that lays the forearm flat. The belly
// flop keeps the old splay (FLOP_SPLAY below): it is an ability's pose, not the glide.
export const GLIDE = Object.freeze({ x: -0.05, y: 0.5, z: 2.0, bankGain: 1.5, elbow: 0.8, pitch: 1.6 });
// `flare` (0..1): the landing flare. The wings come forward and down to take the ground (Paskins et
// al. 2007: the pitch-up spreads the landing over all four extended limbs); GLIDE_FLARE is that pose
// as world aims (armAim, below) at the flare's body pitch.
export const GLIDE_FLARE = Object.freeze({ P: 1.1, arm: { phi: 0.58, e: 0.45, z: 0.42, perHeavy: -0.45, ePerHeavy: 0.35 }, leg: { phi: 0.68, z: 0.3, perHeavy: 0, k: 0.68, kPerHeavy: 0.2 } });
// (leg.perHeavy: a chonkier sqwirl's shoulders sit lower against its hips in the flare, so its hind
// feet and forepaws reach a little further down (a round belly hangs lower, and landed first) to meet the ground with the forepaws; `heavy` is motion.js's
// -1..1 chonk weight. GLIDER BODY: the flare's limbs were straight posts reaching down (elbow 0.8,
// the owner's "stilt" note); the elbows now bend (0.45) and the paws reach further forward (phi 0.58,
// was 0.3) with the body lower between them, a soft four-footed catch rather than a table on legs.
// Measured on the rig with the body spread: all four within 0.007 u at chonk 0, 5 and 10.)
// THE GLIDING BODY (main.js's glide branch writes it; the glide landing starts from it): pitch is
// GLIDE.pitch less flarePitch in the flare (the nose comes up ~29 degrees), the body re-centred over
// the foot pivot, the trunk flattened (under 20% on every axis: test/climbfeel.mjs), the tail
// streaming back as a blade and dropping in the flare as a brake. GLIDER BODY: the trunk SPREADS
// sideways (1.18, was 1.06) as the wing grows out of it (patagium.js), which also carries the shoulders
// and hips out with it (face.js followTrunk): the span comes from the body, not from longer limbs.
// flareYPerHeavy: a chonkier body rides a little higher over its limbs in the flare, so every chonk's
// four feet meet the ground together.
export const GLIDE_BODY = Object.freeze({ sq: [1.18, 1.0, 0.84], y: 0.42, z: -0.55, flareLevel: 0.1, flarePitch: 0.5, flareY: -0.25, flareYPerHeavy: 0.028, flareZ: 0.2, tail: -2.9, flareTail: 0.5 });
// The whole-body glide pose at a flare amount (no bank, no flutter): the glide landing's first key.
export function glideFlarePose(f = 1, heavy = 0) {
  const B = GLIDE_BODY;
  return {
    rx: GLIDE.pitch - (B.flarePitch - B.flareLevel * Math.max(0, heavy || 0)) * f, y: B.y + (B.flareY + B.flareYPerHeavy * (heavy || 0)) * f, z: B.z + B.flareZ * f, sq: B.sq.slice(),
    tail: { x: B.tail + B.flareTail * f, z: 0 }, arms: glideArms(0, 0, f, heavy), legs: glideLegs(0, f, heavy),
  };
}
export function glideArms(bank = 0, flut = 0, flare = 0, heavy = 0) {
  const f = flare > 0 ? flare : 0;
  const F = GLIDE_FLARE, hv = Math.max(0, heavy || 0), fe = F.arm.e + F.arm.ePerHeavy * hv, fx = armAim(F.arm.phi + F.arm.perHeavy * hv, F.P, fe);
  const wing = (side) => ({
    x: mix(GLIDE.x + flut - side * bank * GLIDE.bankGain, fx, f),
    y: side * mix(GLIDE.y, 0, f),
    z: side * mix(GLIDE.z, F.arm.z, f),
    e: mix(GLIDE.elbow, fe, f),
  });
  return { r: wing(1), l: wing(-1) };
}
// THE BELLY FLOP'S SPLAY: the glide's old spread, frozen here when the glide moved on, so the flop
// (main.js, its own pose) is untouched by this lane.
export const FLOP_SPLAY = Object.freeze({ arm: { x: 0.5, z: 1.72, e: 0.6 }, leg: { x: 1.58, y: 0.8, z: 1.5 } });   // (the hind legs trail out behind, soles up: the new body's hang straight down otherwise)

// ---------------------------------------------------------------------------
// HIND LEG POSES (actors.js HIND LEG RIG). The rig gained real hind feet — the owner's "feet are
// missing" was literal: nothing at all was modelled below the haunch. Each leg is ONE hip group
// (rotation.x negative = the foot swings FORWARD and up, the same sign convention as the shoulder;
// rotation.z = the leg swings OUT to the side for the right leg, mirrored for the left; rotation.y
// turns the toes). A pose is { r, l }, each { x, y?, z? } in radians, applied by applyLegs.
//
// Amplitudes are small by design. These are the hind limbs of a body that is mostly haunch: at
// play zoom the job of a leg pose is to keep the foot planted, to alternate visibly on the bark,
// and to disappear into the airfoil on a glide. Anything bigger reads as a puppet kicking.

// Apply a leg pose. Guarded exactly like applyArms: an entity built before the leg rig existed
// (or a prop/sign actor with no legs) falls through untouched.
export function applyLegs(entity, p) {
  if (!entity || !entity.legL || !entity.legR) return;
  entity.legR.rotation.set(p.r.x, p.r.y || 0, p.r.z || 0);
  entity.legL.rotation.set(p.l.x, p.l.y || 0, p.l.z || 0);
  // `k` (the gallop's): the limb's length, a scale along it (1 = as built; motion.js resets it each frame)
  entity.legR.scale.set(1, p.r.k || 1, 1);
  entity.legL.scale.set(1, p.l.k || 1, 1);
}

// Rest: both feet planted, exactly the built pose. Used to CLEAR a pose (idle, block, emotes), so
// every branch that does not animate the legs still leaves them where the rig put them.
export const LEG_REST = Object.freeze({ r: { x: 0, z: 0 }, l: { x: 0, z: 0 } });

// Walk/run: the hind feet alternate on the SAME gait clock as the arms and the body bob (t*9) and
// COUNTER to the forelimb on that side, which is what a quadruped does — front-left with hind-right.
export const WALKLEG = Object.freeze({ swing: 0.32, lift: 0.1 });
export function walkLegs(t) {
  const sw = Math.sin(t * 9);
  return {
    r: { x: -sw * WALKLEG.swing, z: WALKLEG.lift * Math.max(0, -sw) },
    l: { x: sw * WALKLEG.swing, z: -WALKLEG.lift * Math.max(0, sw) },
  };
}

export const BARK = Object.freeze({
  stride: 1.496, gap: 0.06, minDepth: 0.27, press: 0.34, scap: 0.13, round: 1.3, mid: 0.62,
  surge: 0.075, surgeAt: 0.3,          // the body runs ahead of its even pace after the push, and waits for the hind feet
  lean: 0.05, arch: 0.15, stretch: 0.09, off: 0.06,
  fore: { at: 0.4, duty: 0.4, top: 1.07, side: 0.25, out: 0.12, lift: 0.13, lead: 0.045 },
  hind: { at: 0.97, duty: 0.2, top: 0.24, side: 0.42, out: 0.04, lift: 0.12, lead: 0.03 },
  hang: { fore: [1.05, 0.9], hind: [-0.1, 0.06] },   // where the right and the left hold when it hangs still
  head: -1.02,
  wide: { fore: 0.07, hind: 0.06 },   // a round one holds on wider, so its paws show past its sides
});
const ARM_A = [0.078, -0.185, 0.13], ARM_C = [-0.138, -0.07, 0.23], FOOT = [-0.019, -0.253, 0.402];
const hypot3 = Math.hypot, turnTo = (p, T) => {   // the rotations (x, then z inside it) that carry the point p to T, |p| = |T|
  const r = hypot3(p[0], p[1]), z = Math.acos(Math.max(-1, Math.min(1, T[0] / r))) * -1 - Math.atan2(p[1], p[0]), q = -Math.sqrt(Math.max(0, r * r - T[0] * T[0]));
  return { z: Math.atan2(Math.sin(z), Math.cos(z)), x: wrapPi(Math.atan2(T[2], T[1]) - Math.atan2(p[2], q)) };
};
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// The right forelimb from its shoulder to T (across, up, toward the bark), `az` its elbow's own depth (it grows with the body).
export function reachArm(T, az = ARM_A[2]) {
  const a = [ARM_A[0], ARM_A[1], az], c = ARM_C, aa = hypot3(...a), cc = hypot3(...c), d = Math.min(hypot3(...T), aa + cc);
  const A = a[1] * c[1] + a[2] * c[2], B = a[2] * c[1] - a[1] * c[2], C = (d * d - aa * aa - cc * cc) / 2 - a[0] * c[0], R = hypot3(A, B), m = Math.atan2(B, A), h = Math.acos(Math.max(-1, Math.min(1, C / R)));
  const e = Math.max(wrapPi(m + h), wrapPi(m - h)), co = Math.cos(e), si = Math.sin(e);
  const p = [a[0] + c[0], a[1] + c[1] * co - c[2] * si, a[2] + c[1] * si + c[2] * co], k = hypot3(...p) / (hypot3(...T) || 1);
  return { ...turnTo(p, T.map((v) => v * k)), e };
}
// The right hind limb from its hip to T: a stiff leg that lengthens and folds (`k`, applyLegs).
export function reachLeg(T) {
  const d = hypot3(...T), k = Math.max(0.55, Math.min(1.75, Math.sqrt(Math.max(0, d * d - FOOT[0] ** 2 - FOOT[2] ** 2)) / -FOOT[1])), p = [FOOT[0], FOOT[1] * k, FOOT[2]], f = hypot3(...p) / (d || 1);
  return { ...turnTo(p, T.map((v) => v * f)), k };
}
const surge = (u) => BARK.surge * Math.sin(2 * Math.PI * (u - BARK.surgeAt));
// Where a paw is: along the spine from the body's root, out to its side, and off the bark.
// `crab`: how far (radians) the way it goes is off the way it faces: the paws that hold stay put on the bark then too.
function hold(u, L, lead, crab = 0) {
  const at = L.at + lead, q = wrap1(u - at), go = BARK.stride * Math.cos(crab), by = BARK.stride * Math.sin(crab), end = L.top - go * L.duty - (surge(at + L.duty) - surge(at));
  if (q < L.duty) return { y: L.top - go * q - (surge(at + q) - surge(at)), side: L.side, x: by * (q - L.duty / 2), off: 0, down: true };
  const f = (q - L.duty) / (1 - L.duty), up = Math.sin(Math.PI * f);
  return { y: mix(end, L.top, f * f * (3 - 2 * f)), side: L.side + L.out * up, x: by * L.duty * (0.5 - f * f * (3 - 2 * f)), off: L.lift * up, down: false };
}
export function barkPose(u, w = 1, { depth = 0.28, skull = 0.25, seat = null, t = 0, crab = 0 } = {}) {
  const P = BARK, big = Math.max(0, Math.min(1, (depth - 0.3) / 0.3)), c = (at) => Math.cos(2 * Math.PI * (u - at)), breath = Math.sin(t * 2.3) * (1 - w);
  const sy = 1 + (P.stretch * c(0.32) + 0.01) * w + 0.012 * breath, flat = Math.min(1, P.press / depth);   // (a round belly is pressed flat on the bark)
  const sq = [1 / Math.sqrt(sy * flat), sy, flat * (1 + 0.02 * breath) / Math.sqrt(sy)];
  const pitch = P.lean + P.arch * c(0.9) * w, bark = Math.max(Math.max(P.minDepth, depth * sq[2]) + P.gap, skull + 0.9 * sy * Math.sin(pitch) + 0.04) + P.off * Math.max(0, c(0.32)) * w;
  const S = seat || { arm: [0.146, 0.736, 0.018], leg: [0.23, 0.28, 0], elbow: ARM_A[2] }, cs = Math.cos(pitch), sn = Math.sin(pitch), holds = {};
  const at = (h, seatAt, sdy) => {   // a place on the bark, from the limb's own root in the body's turned frame
    const z = bark - h.off + (h.side * h.side) / (2 * P.round), y = h.y;
    return [h.side - seatAt[0] * sq[0], y * cs + z * sn - seatAt[1] * sdy, z * cs - y * sn - seatAt[2] * sq[2]];
  };
  const limb = (L, still, side) => {
    const h = hold(u, L, side > 0 ? L.lead : -L.lead, crab), y = still[side > 0 ? 0 : 1], wide = big * (L === P.fore ? P.wide.fore : P.wide.hind);
    return { y: mix(y, h.y, w), side: mix(L.side, h.side + side * h.x, w) + wide, off: h.off * w, down: h.down };
  };
  const arm = (side) => { const h = holds[side > 0 ? 'armR' : 'armL'] = limb(P.fore, P.hang.fore, side), T = at(h, S.arm, sq[1]), scap = P.scap * Math.max(-1, Math.min(1, T[1] / 0.3)); T[1] -= scap; const r = reachArm(T, S.elbow); return { x: r.x, z: r.z * side, e: r.e, scap }; };
  const leg = (side) => { const h = holds[side > 0 ? 'legR' : 'legL'] = limb(P.hind, P.hang.hind, side), r = reachLeg(at(h, S.leg, 1)); return { x: r.x, z: r.z * side, k: r.k }; };
  return { pitch, bark, sq, along: surge(u) * w, arms: { r: arm(1), l: arm(-1) }, legs: { r: leg(1), l: leg(-1) }, holds, beat: c(0.32) * w };
}
// Lay the body on the bark. `gap`: the bark's distance in front of the entity's own middle. `heading`: 0 up, PI down,
// between them round the trunk (about the body's middle, so the turn is a turn and not a swing). `room`: 1 with space under it.
export function applyBark(entity, squash, u, w, { gap = 0.45, slope = 0, heading = 0, room = 1, t = 0, crab = 0 } = {}) {
  const tr = entity.trunk;
  if (tr && entity.barkDepth === undefined) { const g = tr.geometry; if (g && !g.boundingBox) g.computeBoundingBox(); entity.barkDepth = g ? g.boundingBox.max.z : 0.28; }
  const rest = (g) => g && g.userData.rest, a = rest(entity.armR), l = rest(entity.legR), el = entity.elbowR;
  const p = barkPose(u, w, { depth: entity.barkDepth, skull: 0.25 * Math.pow(entity.headS || 1, 1.6), t, crab, seat: a && l && el ? { arm: [a.x, a.y, a.z], leg: [l.x, l.y, l.z], elbow: el.position.z } : null });
  const s = Math.sin(heading), c = Math.cos(heading), M = BARK.mid, up = p.along - M, tilt = Math.atan(slope);
  entity.body.rotation.set(p.pitch * c + tilt, p.pitch * s, heading);
  entity.body.position.set(-s * up, M + c * up * Math.cos(tilt) + p.bark * Math.sin(tilt), gap - p.bark * Math.cos(tilt) + c * up * Math.sin(tilt));
  squash.scale.set(...p.sq);
  if (entity.armL) applyArms(entity, p.arms);
  applyLegs(entity, p.legs);
  const sway = Math.sin(2 * Math.PI * (u - 0.1)) * 0.2 * w + Math.sin(t * 1.1) * 0.12 * (1 - w);
  entity.tail.rotation.set(mix(-0.5, -2.2 + 0.25 * p.beat, room), 0, sway);
  p.neck = BARK.head - p.pitch; p.faces = p.pitch * c + tilt;   // the neck that looks along the bark, and how far the body has turned the face down
  return p;
}

// THE HEAVE: over the lip at the top of a climb. Paws slap over the edge and press down, the belly flops across it with
// the hind legs scrabbling at nothing, the brush swings over as the counterweight, and it pops up onto its feet.
// `u` runs 0 to 1 along the pull-up's own path (shared/climbpath.js climbPullPath). Keys: when, then the body's pitch,
// lift and stretch, the arms' swing and spread, the legs' trail, the tail.
const HEAVE = [
  [0.00, 0.32, 0.00, 1.00, -2.40, 0.45, 0.28, -1.60],
  [0.16, 0.10, 0.08, 1.12, -2.70, 0.30, 0.60, -2.10],
  [0.42, 0.98, 0.02, 1.05, -1.90, 0.55, 0.85, -1.50],
  [0.64, 1.12, -0.04, 0.92, -0.95, 0.60, 0.45, -0.55],
  [0.84, 0.34, 0.05, 0.86, -0.45, 0.25, -0.35, 0.02],
  [1.00, 0.00, 0.00, 1.00, 0.00, 0.00, 0.00, 0.00],
];
export function heavePose(u) {
  let i = 1; while (i < HEAVE.length - 1 && HEAVE[i][0] < u) i++;
  const a = HEAVE[i - 1], b = HEAVE[i], q = Math.max(0, Math.min(1, (u - a[0]) / (b[0] - a[0]))), e = q * q * (3 - 2 * q), at = (k) => a[k] + (b[k] - a[k]) * e;
  const kick = Math.sin(u * 40) * 0.85 * Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (u - 0.15) / 0.62)))), sy = at(3), side = Math.sin(u * 20) * 0.12 * Math.sin(Math.PI * u);
  return { pitch: at(1), roll: side, lift: at(2), sy, sxz: 1 / Math.sqrt(sy), tail: at(7), sway: -side * 2.5,
    arms: { r: { x: at(4) + side, z: at(5), e: 0.5 * Math.sin(Math.PI * u) }, l: { x: at(4) - side, z: -at(5), e: 0.5 * Math.sin(Math.PI * u) } },
    legs: { r: { x: at(6) + kick, z: 0.16 * Math.sin(Math.PI * u) }, l: { x: at(6) - kick, z: -0.16 * Math.sin(Math.PI * u) } } };
}
export function applyHeave(entity, squash, u, out = 0) {   // `out`: where the bark it leaves stood
  const p = heavePose(u);
  entity.body.rotation.set(p.pitch, 0, p.roll); entity.body.position.y = p.lift; if (out) entity.body.position.z = out * (1 - Math.min(1, u * 2.5)); squash.scale.set(p.sxz, p.sy, p.sxz);
  entity.tail.rotation.set(p.tail, 0, p.sway);
  if (entity.armL) applyArms(entity, p.arms);
  applyLegs(entity, p.legs);
}

// Jump / leap: both hind legs extend back and together on the push-off and tuck on the way down,
// read off the same jumpVel the body squash and the arms read.
export const JUMPLEG = Object.freeze({ x: 0.45, perVel: 0.06, z: 0.1 });
export function jumpLegs(v = 0) {
  const vv = Math.max(-4, Math.min(5, v || 0));
  const x = JUMPLEG.x + vv * JUMPLEG.perVel;
  return { r: { x, z: JUMPLEG.z }, l: { x, z: -JUMPLEG.z } };
}

// Glide: the hind limbs are the BACK HALF of the membrane: out and BACK, the X (see GLIDE). Solved on
// the rig like the wings, for the foot (the membrane's back corner, toward the first toe: patagium.js)
// to point out and back in the body's plane: it lands 0.26 out and 0.19 behind the hip. x is the
// dihedral here too (+ tips the foot up, toward the back), y the twist, z the spread. `bank` splits
// them the way it splits the wings; `flare` swings the feet forward and down to land on.
export const GLIDELEG = Object.freeze({ x: 1.8, y: 0.8, z: 1.55, bankGain: 0.6 });
export function glideLegs(bank = 0, flare = 0, heavy = 0) {
  const f = flare > 0 ? flare : 0;
  const F = GLIDE_FLARE, fx = legAim(F.leg.phi + F.leg.perHeavy * (heavy || 0), F.P);
  const leg = (side) => ({
    x: mix(GLIDELEG.x + side * bank * GLIDELEG.bankGain, fx, f),
    y: side * mix(GLIDELEG.y, 0, f),
    z: side * mix(GLIDELEG.z, F.leg.z, f),
    k: mix(1, F.leg.k + F.leg.kPerHeavy * Math.max(0, heavy || 0), f),
  });
  return { r: leg(1), l: leg(-1) };
}

const mix = (a, b, u) => a + (b - a) * u;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a, b, x) => { const u = clamp01((x - a) / (b - a)); return u * u * (3 - 2 * u); };

// THE CHARGE CROUCH, the jump's anticipation. The player is already waiting through it (the jump
// launches on release), so this is where the wind-up lives without costing a frame. It GATHERS:
// the body tips forward over its feet and sinks a little, the trunk squashes, the hind feet come
// forward under the hips (which is what keeps them on the ground as the hips drop: a hip-only leg
// can only stay planted by swinging forward), the forepaws reach down toward the ground, and the
// tail cocks up with a tension quiver. EASED OUT, so a 100 ms tap (charge 0.17) already shows a
// third of the crouch: the tap's anticipation is visible instead of a 2.7 px dip (audit 3.6).
// (The shipped crouch leaned BACK 0.12 and sank 0.26, burying both hind feet: audit 3.5, 4.3.)
export const CROUCH = Object.freeze({ pitch: 0.26, sink: 0.06, squash: 0.28, splay: 0.16, leg: -0.42, arm: -0.12, elbow: 0.45, tail: 0.2 });
export function crouchPose(c = 0, t = 0) {
  const k = clamp01(c);
  const e = 1 - (1 - k) * (1 - k);
  return {
    rx: CROUCH.pitch * e, y: -CROUCH.sink * e, z: 0.02 * e,
    sq: [1 + CROUCH.splay * e, 1 - CROUCH.squash * e, 1 + 0.1 * e],
    tail: { x: CROUCH.tail * e, z: Math.sin(t * 13) * 0.07 * e },
    arms: { r: { x: CROUCH.arm * e, z: 0.06 * e, e: CROUCH.elbow * e }, l: { x: CROUCH.arm * e, z: -0.06 * e, e: CROUCH.elbow * e } },
    legs: { r: { x: CROUCH.leg * e, z: 0.08 * e }, l: { x: CROUCH.leg * e, z: -0.08 * e } },
  };
}

// THE JUMP, in three keys read off the vertical velocity the body is flying at, blended, so the
// shape changes continuously through the arc (the owner's "more nuanced and fluid"):
//   RISE   launch: the trunk stretched, the body pitched FORWARD into the jump (the shipped pose
//          leaned 27 degrees BACK: audit 3.6), forepaws reaching up and ahead, hind legs extended
//          down and back off the push, the tail dragged down behind.
//   APEX   the tuck: a compact ball, forepaws curled in, hind feet tucked under, tail over the back.
//   FALL   the reach: forepaws out and down to take the ground first (squirrels land forelimbs
//          first, audit 3.6), hind feet reaching down and apart, tail up and back as the balance.
export const JUMPKEY = Object.freeze({
  rise: { rx: 0.22, sq: 0.32, arms: { x: -2.0, z: 0.25, e: 0.55 }, legs: { x: 0.55, z: 0.05 }, tail: -0.7 },
  apex: { rx: 0.1, sq: [1.1, 0.86, 1.1], arms: { x: -1.0, z: 0.55, e: 0.1 }, legs: { x: -0.85, z: 0.2 }, tail: 0.35 },
  fall: { rx: 0.12, sq: [0.93, 1.13, 0.93], arms: { x: -1.7, z: 0.75, e: 0.4 }, legs: { x: 0.2, z: 0.22 }, tail: -0.75 },
});
// THE FLIP: a ball. Chin in, forepaws to the shins, hind legs folded up to the belly, the tail wrapped in close and
// let out again as it comes round. `mid` is the height it turns about, the middle of a tucked sqwirl.
const tuckArm = (s) => ({ x: -0.95, z: s * 0.3, e: -0.35 }), tuckLeg = (s) => ({ x: -1.25, z: s * 0.12 });
export const FLIPKEY = Object.freeze({
  rx: 0.42, y: 0.1, z: 0, sq: [1.08, 0.88, 1.08], tail: { x: 0.5, z: 0 }, head: 0.35, mid: 0.62,
  arms: { r: tuckArm(1), l: tuckArm(-1) }, legs: { r: tuckLeg(1), l: tuckLeg(-1) },
});
export const flipBall = (u) => (u >= 1 ? 0 : smooth(0, 0.16, u) * (1 - smooth(0.68, 1, u)));   // in quickly, out for the ground
export const flipTurn = (u) => { const x = clamp01(u); return x + Math.sin(x * Math.PI * 2 - Math.PI) * 0.06 + (x - x * x) * 0.35; };   // it winds up, whips round and eases out
export function jumpPose(v = 0) {
  const vv = Number.isFinite(v) ? v : 0;
  const rise = smooth(0.3, 3.2, vv), fall = smooth(0.3, 3.6, -vv), apex = Math.max(0, 1 - rise - fall);
  const K = JUMPKEY;
  const s = Math.max(0, Math.min(K.rise.sq, vv * 0.06));                 // the launch stretch, as shipped
  const riseSq = [1 - s * 0.55, 1 + s, 1 - s * 0.55];
  const w3 = (a, b, c) => a * rise + b * apex + c * fall;
  const arm = (side) => ({
    x: w3(K.rise.arms.x, K.apex.arms.x, K.fall.arms.x),
    z: side * w3(K.rise.arms.z, K.apex.arms.z, K.fall.arms.z),
    e: w3(K.rise.arms.e, K.apex.arms.e, K.fall.arms.e),
  });
  const leg = (side) => ({ x: w3(K.rise.legs.x, K.apex.legs.x, K.fall.legs.x), z: side * w3(K.rise.legs.z, K.apex.legs.z, K.fall.legs.z) });
  return {
    rx: w3(K.rise.rx, K.apex.rx, K.fall.rx), y: 0.1, z: 0,
    sq: [0, 1, 2].map((i) => w3(riseSq[i], K.apex.sq[i], K.fall.sq[i])),
    tail: { x: w3(K.rise.tail, K.apex.tail, K.fall.tail), z: 0 },
    arms: { r: arm(1), l: arm(-1) },
    legs: { r: leg(1), l: leg(-1) },
    keys: { rise, apex, fall },
  };
}

export const GAIT = Object.freeze({
  stride: { scamper: [1.05, 2.15], at: [3.15, 7.0], max: 2.45, gallop: 3.8 },
  scamper: {
    lean: 0.07, leanPerSpeed: 0.01,   // rx = lean + leanPerSpeed * speed: 0.14 rad (8 deg) at 7 u/s, was 0.48 + a 0.22 rock
    bob: 0.17, soft: 0.35,           // the bounce off each step (u), and how ROUND its bottom is (0 = a hard |sin| cusp)
    nod: 0.03, roll: 0.045, squash: 0.1,
    leg: 0.35, legLift: 0.15,         // the hind feet's swing about the planted rest, and the forward foot's lift
    leanTilt: 0.45,                   // the most a lean tips a foot onto its toes (or lifts them), rad
    arm: { x: -0.42, swing: 0.62, z: 0.2, flare: 0.12, elbow: 0.34 },
    // the tail rides a little back with speed and swings a little, a beat behind the body (lag, rad of
    // the cycle): 7 degrees, where the bound swung it 22 against the body and 45 against the ground
    tail: { x: -0.08, perSpeed: -0.02, swing: 0.065, lag: 0.9, wag: 0.12 },
  },
  gallop: {
    pitch: 1.48, pitchAmp: 0.06, pitchAt: 0.12, heavyPitch: -0.14, heavyLevel: 0.6, foreAt: 0.57, foreH: [-0.035, -0.03],
    // the trunk LONG AND LOW (its own axes: across, along the spine, belly to back), like the leap's
    // stretch; the stride stretches it a little more in the extended flight and gathers it after the
    // forepaws (stretch, stretchAt)
    trunk: [0.94, 1.12, 0.84], stretch: 0.06, stretchAt: 0.25,
    h: [[0, 0.27], [0.08, 0.29], [0.16, 0.34], [0.28, 0.39], [0.42, 0.335], [0.5, 0.315], [0.58, 0.31], [0.68, 0.325], [0.78, 0.34], [0.9, 0.3]],
    leap: { at: 0.28, height: 0.24, width: 0.17 },
    // THE LONGER LEAP IS ALL IN THE AIR. Every number here is keyed on a stride of `ground` u, which is what the
    // limbs can reach while they are planted; the stride itself is longer (GAIT.stride.gallop). `warp` lays the
    // cycle over it: [share of the real stride, phase here]. Where a foot is down the phase runs at exactly
    // stride / ground, so a planted foot is still planted; the two flights take all of the rest.
    ground: 2.5, warp: { down: [[0, 0.19], [0.4, 0.8]], air: [0.75, 0.25] },
    // a chonkier belly hangs lower: pitched onto its forepaws and gathered over its hind feet, chonk
    // 10's belly would touch the floor and the floor would carry the body (lifting a planted paw off
    // it), so a heavy body rides higher through the whole stride (every limb is solved on the height,
    // so its feet still plant): heavyH u at chonk 10, none at chonk 5 and below
    // ...and a slim one's shorter forelimbs (the elbow sits back with bodyW) need the body a little
    // lower to reach the floor: lightH u lower at chonk 0
    heavyH: 0.015, lightH: 0,
    // the hind pair: the stance solved so the sole stays ON the floor as the body rises off it (the
    // push), then the feet swing forward under the belly (tuck) and come down for the next one
    // ...and its LENGTH (`len`, a scale along the leg: applyLegs `k`): at a level spine the trunk hangs as
    // deep under the hips as the leg as built reaches, so in the stance the hind limb is extended (the
    // push, a squirrel's long hind foot on its toes), and through the swing it folds (the knee the rig
    // does not model: a straight leg swung forward under a level body sweeps the floor), [t, length]
    // THE SWING, keyed as [t of the cycle, the foot's tilt (tau), the limb's length, how far it swings OUT
    // to the side, how far the foot TURNS OUT about the leg]: off the push the foot carries on back and
    // up, sole to the sky, while the body flies stretched (the leap's push has it at tau 2.9); then it
    // swings forward folded and out, round the outside of the forelimbs (a squirrel's hind feet land
    // outside and ahead of its forepaws), and comes down for the next push. Twice a stride the rigid foot
    // passes the vertical, where its 0.31 u length points at the floor: there it turns out on the leg
    // (squirrels turn their hind feet a long way), so it passes over the floor instead of sweeping it.
    // `null` is the touchdown's own tilt, less a little.
    hind: { lag: 0.03, stance: 0.16, len: { stance: 1.25, perHeavy: 0.1 },
      swing: [[0.2, 1.5, 1.0, 0.3, 0.85], [0.27, 2.0, 1.15, 0.2, 0.5], [0.34, 2.35, 1.2, 0.12, 0.2], [0.46, 2.2, 1.0, 0.3, 0.4], [0.56, 1.5, 0.64, 0.6, 0.95],
        [0.66, 0.75, 0.52, 0.55, 0.7], [0.78, 0.2, 0.62, 0.35, 0.3], [0.9, null, 1.1, 0.12, 0]] },
    fore: { td: 0.42, lag: 0.1, stance: 0.27, ahead: 0.17, aheadPerHeavy: -0.03, scap: 0.12, peel: 0.3, z: 0.1, zSwing: 0.24, clear: 0.004, lift: 0.13,
      // the swing's path: [t, body z off the shoulder at the touchdown] for the tuck, [t, past the touchdown]
      // for the reach; the speeds it leaves and meets the floor at (shares of the stance's); the lift, [t, share]
      swing: { tuck: [0.18, 0.05], reach: [0.5, -0.04], leave: 0.6, land: 1,
        lift: [[0, 0], [0.08, 0.5], [0.2, 1], [0.5, 1], [0.8, 0.6], [1, 0]] } },
    tail: { x: -1.70, swing: 0.06, at: 0.2, wag: 0.04, ripple: 0.08, rippleLag: 0.25, bob: 0.25, bobLag: 0.1, bobCurl: 5 },
  },
});
// WHO GALLOPS. The local player: Shift (main.js hands animateSquirrel store.me.sprinting). Other
// players: the same bit, the snapshot's 12th element (the animation lane; net.js rp.sprinting). Anyone
// without one (companions, NPCs, a remote from a server that does not send it) is read off their
// speed, smoothed over motion.js CRUISE_HALFLIFE (observe's m.cruise), with hysteresis: the
// netcode delivers a remote's position in 100 ms steps that run 0.67x to 1.66x its true speed, and the
// smoothed speed of a plain runner with +15% gear (8.05 u/s) still peaks near 9.0 while a sprinter's
// (11.2) dips to 9.8 (scripts/sqwirl-gait.mjs, five seeds, 30/60/144 Hz senders). On above `on`, off
// below `off`, so neither one flickers. A sprint on mud (8.96 u/s) reads as the scamper to others.
export const GALLOP_SPEED = Object.freeze({ on: 9.6, off: 9.0 });
export function gallopBySpeed(speed = 0, was = false) {
  return was ? speed > GALLOP_SPEED.off : speed > GALLOP_SPEED.on;
}
// Where the gallop's cycle starts when a squirrel drops into it: in the hind feet's push (the animation
// lane; it was the extended flight). From standing, the hind feet are already under the hips, so the
// change of shape is carried with them on the floor and the forepaws come down 0.36 of a stride later
// (80 ms at the sprint). Entered in the flight, the level gallop's trailing hind feet met the floor
// half way through the blend from upright and lifted the body 0.05 u (measured from a standing start
// against a wall, where the stride clock barely moves).
export const GALLOP_ENTER_PHASE = 0.05;
// ...and how its first stride settles (gallopPose `settle`, which main.js ramps over `time` s from the
// drop): the swing's hind foot tilt and limb length held under `tau` and `k` until then. Measured on a
// remote that drops into the gallop at a netcode speed spike mid-turn: the trailing leg met the floor
// and lifted the body 0.15 u for three frames.
export const GALLOP_SETTLE = Object.freeze({ tau: 0.6, k: 0.85, time: [0.05, 0.3] });
// THE HEAD WHILE BOUNDING (the cuteness pass). The bound pitches the whole body forward and nods it
// onto the forepaws each stride, and the head rode the body: the face pointed 15-44 degrees down, and
// at the game camera (which looks down on the sqwirl) that is the top of the skull, the eyes gone and
// the nose driven at the ground. A running squirrel holds its head up and steady and looks where it is
// going. So the gallop asks the face to look GAIT_HEAD.down below level (face.js setHeadAim, which takes
// the body's own pitch out of it every frame). `hold` is how much of the nod the neck takes out: not
// all of it, so a little of the stride still shows in the head (a locked head reads mechanical). The
// scamper, which barely leans, keeps its head on the body.
// (The animation lane's level gallop pitches the spine 1.5 rad, so the neck comes back further than
// face.js lets an aim carry it by default: `up`. Measured: at -1.3 the face rode 22-25 degrees down.)
export const GAIT_HEAD = Object.freeze({ down: 0.10, hold: 0.92, up: -1.6 });
// ...and where in the stride its forepaws come down (a leap up a stair ends there)
export const GALLOP_LAND_PHASE = 0.597;
export function strideLength(speed = 0, gallop = 0) {
  const S = GAIT.stride;
  const sc = Math.min(S.max, S.scamper[0] + (S.scamper[1] - S.scamper[0]) * Math.max(0, speed - S.at[0]) / (S.at[1] - S.at[0]));
  return mix(sc, S.gallop, clamp01(gallop));
}
// THE HIND LEG'S GEOMETRY, mirrored from actors.js HIND LEG RIG so this module can import nothing
// (the grip.js SHOULDER / ELBOW / PAW precedent; test/sqwirlfloor.mjs measures the real rig against
// it). The foot centre sits HIND.reach from the hip, HIND.fwd radians forward of the leg's own down;
// the foot is an ellipsoid of half-height footB and half-length footC; the ankle ball (ankleR) sits
// ankleL from the hip, ankleFwd forward of the leg's down; the hip is hipZ * bodyW ahead of centre.
export const HIND = Object.freeze({
  hipX: 0.2296, hipY: 0.28, hipZ: 0, down: 0.235, reach: Math.hypot(0.235, 0.215), fwd: Math.atan2(0.215, 0.235), plant: 0.215,
  footB: 0.053, footC: 0.19, heel: 0.222, heelZ: 0.07, ankleL: Math.hypot(0.222, 0.07), ankleFwd: Math.atan2(0.07, 0.222), ankleR: 0.054,
});
// How far below the hip the leg reaches (its lowest point) when the foot is TILTED tau toe-down
// against the ground (tau = the leg's rotation plus the body's pitch: 0 is the foot flat, as built).
// Rises monotonically from tau -0.25 (heel down, foot well forward) to 1.1 (the push's end: the leg
// past vertical, toes down), so it inverts by bisection.
// `k` is the limb's length (the gallop's stretch along the leg, applyLegs): the shin's drop, the foot's
// thickness and the ankle ball scale with it, the foot's forward reach does not.
export function hindReachDown(tau, k = 1) {
  const fy = HIND.down * k, fz = HIND.plant, ay = HIND.heel * k, az = HIND.heelZ;
  const foot = Math.hypot(fy, fz) * Math.cos(Math.atan2(fz, fy) - tau) + Math.hypot(HIND.footB * k * Math.cos(tau), HIND.footC * Math.sin(tau));
  const ankle = Math.hypot(ay, az) * Math.cos(Math.atan2(az, ay) - tau) + HIND.ankleR * k;
  return Math.max(foot, ankle);
}
function hindTauFor(down, k = 1) {
  let lo = -0.25, hi = 1.1;
  if (down <= hindReachDown(lo, k)) return lo;
  if (down >= hindReachDown(hi, k)) return hi;
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (hindReachDown(m, k) < down) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
// A hind foot onto the floor `down` below its hip, with the limb `k0` long: the foot tilts first, and
// past what the tilt can reach (a lean's outside foot, already on its toes; its inside one, already flat)
// the limb extends or folds too, within HIND_K. `tilt` bounds the tilt (the scamper's feet tip less than
// the gallop's push). Returns { tau, k }.
// (the hip rides the haunch out behind or ahead of the middle with the body's breadth: shared/sqwirlform.js hipAt)
const hipZOf = (bodyW) => HIND.hipZ + 0.056 * (bodyW - 1);
const HIND_K = [0.7, 1.75];
const HIND_Z = 0.06;   // the stance's splay (out to the side, mirrored for the left)
function hindSolve(down, k0 = 1, tilt = [-0.25, 1.1]) {
  const tau = Math.max(tilt[0], Math.min(tilt[1], hindTauFor(down, k0)));
  if (tau > tilt[0] && tau < tilt[1]) return { tau, k: k0 };
  let lo = tau < 0 ? HIND_K[0] : k0, hi = tau < 0 ? k0 : HIND_K[1];
  if (down <= hindReachDown(tau, lo)) return { tau, k: lo };
  if (down >= hindReachDown(tau, hi)) return { tau, k: hi };
  for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (hindReachDown(tau, m) < down) lo = m; else hi = m; }
  return { tau, k: (lo + hi) / 2 };
}
// THE FORELIMB'S GEOMETRY, mirrored from grip.js SHOULDER / ELBOW / PAW (test/sqwirlgallop.mjs pins
// the mirror against the rig). In the body's side plane (y up, z forward): the shoulder seat, the
// upper arm (elbow offset from the shoulder, its z growing with bodyW), and the forearm to the wrist.
// THE PAW HANGS BELOW THE WRIST by how the forearm points (the animation lane): it is a curled blob held
// forward of the wrist, so its lowest point is 0.017 u under the wrist with the forearm sloping back,
// 0.08 with it level, measured on the rig and fitted as hang(th) = base + amp sin(th - at), th the
// forearm's angle off straight down toward the nose (test/sqwirlgallop.mjs pins the fit to the rig).
// The gallop lane's model, a fixed 0.065 past the wrist along the forearm, held for the forearm near
// upright and was 0.05 u short of the paw for one reaching forward: at a level spine's low shoulder
// that drove the swinging paw through the floor.
export const FORE = Object.freeze({ sx: 0.1456, sy: 0.736, sz: 0.018, ux: 0.078, uy: -0.185, uz: 0.13, uzPerBodyW: 0.15, fx: -0.125, fy: -0.06, fz: 0.19,
  hang: { base: 0.0565, amp: 0.0405, at: 0.32 } });
export const pawHang = (th) => FORE.hang.base + FORE.hang.amp * Math.sin(th - FORE.hang.at);
const ang2 = (y, z) => Math.atan2(z, y);                       // angle from +y toward +z (a +x rotation adds to it)
const rot2 = (y, z, a) => [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
// Solve the arm (shoulder rotation.x `a`, elbow rotation.x `e`) to put the paw's sole at (ty, tz), a
// point in the BODY ORIGIN's frame before the pitch (y up from the floor, z forward), for a body at
// height h pitched P, with the trunk scaled (sy, sz) (face.js followTrunk seats the shoulder on it).
// Out of reach, the arm points at the target fully straight. Returns { a, e, reach } (reach = the
// fraction of the arm's length the target asks for; over 1 means the paw falls short).
// `scap` slides the shoulder's seat along the spine (the gallop's scapula, setScapula). `paw` (the
// animation lane): how the hand is carried at the wrist, for the hang: { hold: th } holds it at the
// attitude a rigid paw has on a forearm at angle th (a planted paw keeps its touchdown attitude while the
// forearm rolls over it), { off: d } bends it d at the wrist (wristPaw); omitted, it rides the forearm.
// The result also carries `th`, the forearm's angle off straight down toward the nose.
export function foreIK(ty, tz, P, h, bodyW = 1, sy = 1, sz = 1, scap = 0, paw = null) {
  const F = FORE;
  const uy = F.uy, uz = F.uz + F.uzPerBodyW * (bodyW - 1), py = F.fy, pz = F.fz;
  const U = Math.hypot(uy, uz), Pc = Math.hypot(py, pz);
  const straight = ang2(uy, uz) - ang2(py, pz);
  const hold = paw && Number.isFinite(paw.hold) ? paw.hold : null, off = paw && Number.isFinite(paw.off) ? paw.off : 0;
  // the WRIST's target is the sole's, raised by the paw's hang at the forearm's angle; that angle is the
  // solution's, so it is solved three times from a middling guess (the hang moves 0.06 u over the whole
  // range, smoothly: the third pass moves the wrist well under a millimetre). A held paw's hang is fixed.
  let drop = hold !== null ? pawHang(hold) : F.hang.base, out = null;
  for (let it = 0; it < (hold !== null ? 1 : 3); it++) {
    const [by, bz] = rot2(ty + drop - h, tz, -P);           // the target in the body frame, relative to the shoulder
    const qy = by - F.sy * sy - scap, qz = bz - F.sz * bodyW * sz;
    const q = Math.hypot(qy, qz), reach = q / (U + Pc);
    const c = (q * q - U * U - Pc * Pc) / (2 * U * Pc);
    const e = straight - Math.acos(Math.max(-1, Math.min(1, c)));
    const [ey, ez] = rot2(py, pz, e);
    const a = ang2(qy, qz) - ang2(uy + ey, uz + ez);
    const [fy, fz] = rot2(ey, ez, a + P);                     // the forearm in the world's side plane
    const th = Math.atan2(fz, -fy);
    out = { a, e, reach, th };
    if (hold === null) drop = pawHang(th - off);
  }
  return out;
}
// THE WRIST (the animation lane): bend the forepaw `d` rad at the wrist (about the elbow's side axis, the
// pivot the wrist ball sits on, the paw's own userData.anchor): + tips the fingers back, toward the body
// (a planted paw the forearm has rolled forward over). motion.js resetPose puts it back each frame and
// blends it as the paw's channels. Guarded like applyArms: a paw with no anchor falls through.
export function wristPaw(paw, d = 0) {
  const F = paw && paw.userData && paw.userData.anchor;
  if (!F) return;
  const c = Math.cos(d), s = Math.sin(d);
  paw.rotation.set(d, 0, 0);
  // about F: position = F - R F (R a rotation about +X)
  paw.position.set(0, F.y - (F.y * c - F.z * s), F.z - (F.y * s + F.z * c));
}
// The shoulder's height over the floor and its forward offset, for the same arguments.
function shoulderAt(P, h, bodyW, sy, sz, scap = 0) {
  const [y, z] = rot2(FORE.sy * sy + scap, FORE.sz * bodyW * sz, P);
  return { y: h + y, z };
}
// A periodic C1 curve through [phase, value] keys (Catmull-Rom tangents over uneven spacing).
function loopCurve(keys, u) {
  const n = keys.length, K = (i) => { const j = ((i % n) + n) % n, w = Math.floor(i / n); return [keys[j][0] + w, keys[j][1]]; };
  let i = 0; while (i < n - 1 && keys[i + 1][0] <= u) i++;
  if (u < keys[0][0]) i = -1;
  const [u0, y0] = K(i), [u1, y1] = K(i + 1), [um, ym] = K(i - 1), [u2, y2] = K(i + 2);
  const m0 = (y1 - ym) / (u1 - um), m1 = (y2 - y0) / (u2 - u0);
  const d = u1 - u0, s = (u - u0) / d, s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * y0 + (s3 - 2 * s2 + s) * d * m0 + (-2 * s3 + 3 * s2) * y1 + (s3 - s2) * d * m1;
}
// An open C1 curve through [t, value] keys, t ascending (the limbs' swings between two solved ends).
function pathCurve(keys, t) {
  const n = keys.length;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0; while (keys[i + 1][0] < t) i++;
  const tan = (j) => (j <= 0 ? (keys[1][1] - keys[0][1]) / (keys[1][0] - keys[0][0]) : j >= n - 1 ? (keys[n - 1][1] - keys[n - 2][1]) / (keys[n - 1][0] - keys[n - 2][0]) : (keys[j + 1][1] - keys[j - 1][1]) / (keys[j + 1][0] - keys[j - 1][0]));
  const [t0, y0] = keys[i], [t1, y1] = keys[i + 1], d = t1 - t0, s = (t - t0) / d, s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * y0 + (s3 - 2 * s2 + s) * d * tan(i) + (-2 * s3 + 3 * s2) * y1 + (s3 - s2) * d * tan(i + 1);
}
// An open C1 curve through [t, value, slope?] keys, t ascending: Catmull-Rom tangents where a key gives no
// slope of its own (the forepaw's swing pins its two ends to the stance's speed).
function hermite(keys, t) {
  const n = keys.length;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0; while (keys[i + 1][0] < t) i++;
  const tan = (j) => (keys[j][2] !== undefined ? keys[j][2] : j <= 0 ? (keys[1][1] - keys[0][1]) / (keys[1][0] - keys[0][0]) : j >= n - 1 ? (keys[n - 1][1] - keys[n - 2][1]) / (keys[n - 1][0] - keys[n - 2][0]) : (keys[j + 1][1] - keys[j - 1][1]) / (keys[j + 1][0] - keys[j - 1][0]));
  const [t0, y0] = keys[i], [t1, y1] = keys[i + 1], d = t1 - t0, s = (t - t0) / d, s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * y0 + (s3 - 2 * s2 + s) * d * tan(i) + (-2 * s3 + 3 * s2) * y1 + (s3 - s2) * d * tan(i + 1);
}
const wrap1 = (x) => ((x % 1) + 1) % 1;
const smooth01 = (x) => { const c = x < 0 ? 0 : x > 1 ? 1 : x; return c * c * (3 - 2 * c); };
const floorAt = (x, bank) => (bank ? -x * Math.tan(bank) : 0);
const hindX = (bodyW = 1) => HIND.hipX * bodyW + 0.03;
const foreX = (bodyW = 1, sx = 1) => FORE.sx * bodyW * sx + FORE.ux + FORE.fx + 0.04;
// Write a pose's lean onto the rig after the pose is applied (main.js applyBodyPose): the body's
// rotation premultiplied by the lean about the group's forward axis, and its position swung about the
// ground under it, so the lean pivots at the feet. Imports nothing, so it is written out by hand.
export function applyBank(entity, bank) {
  const b = entity && entity.body;
  if (!b || !bank) return;
  const q = b.quaternion, s = Math.sin(bank / 2), c = Math.cos(bank / 2);
  q.set(c * q.x - s * q.y, c * q.y + s * q.x, c * q.z + s * q.w, c * q.w - s * q.z);
  const p = b.position, cs = Math.cos(bank), sn = Math.sin(bank);
  p.set(p.x * cs - p.y * sn, p.x * sn + p.y * cs, p.z);
}
// THE SCAMPER at phase u (two steps a stride) for a ground speed.
function scamperPose(u, speed, bodyW = 1, bank = 0) {
  const S = GAIT.scamper, th = u * Math.PI * 2, sw = Math.sin(th);
  // the bounce: off each step (|sin|), its bottom rounded by `soft` so the landing is a soft bump and
  // not a cusp the eye reads as a hop; the trunk squashes a little on the landing and lifts on the rise
  const b = Math.sqrt(sw * sw + S.soft * S.soft) - S.soft, bn = b / (Math.sqrt(1 + S.soft * S.soft) - S.soft);
  const rx = S.lean + S.leanPerSpeed * speed + S.nod * (1 - bn);
  const sq = S.squash * (bn - 0.5) * 2;
  // the hind feet: swung about the rest, counter to the arm on the same side, the forward foot lifted;
  // the base takes the lean out of them so the planted foot stays flat (a leaned hip swings its leg's
  // "down" back, which tips a rigid foot toe-first into the floor)
  const legBase = -rx;
  // ...and in a lean, the outside foot tips onto its toes to reach the floor the lean took it away from
  // and the inside one lifts its toes, and past what the tilt reaches the limb extends or folds too
  // (hindSolve: an inside foot already flat can only fold to stand on a floor the lean brought up)
  const R0 = hindReachDown(0);
  const lean = (side) => (bank ? hindSolve(R0 - floorAt(side * (hindX(bodyW) - 0.06), bank), 1, [-S.leanTilt, S.leanTilt]) : { tau: 0, k: 1 });
  const lr = lean(1), ll = lean(-1);
  const A = S.arm;
  return {
    rx, y: S.bob * bn, z: 0, rz: S.roll * sw, bank,
    sq: [1 - 0.5 * sq, 1 + sq, 1 - 0.5 * sq],
    tail: { x: S.tail.x + S.tail.perSpeed * speed + S.tail.swing * Math.sin(th - S.tail.lag), z: S.tail.wag * Math.sin(th + 1.2) },
    arms: {
      r: { x: A.x + sw * A.swing, z: A.z + sw * A.flare, e: sw * A.elbow },
      l: { x: A.x - sw * A.swing, z: -A.z + sw * A.flare, e: -sw * A.elbow },
    },
    legs: {
      r: { x: legBase - sw * S.leg + lr.tau, z: S.legLift * Math.max(0, -sw), k: lr.k },
      l: { x: legBase + sw * S.leg + ll.tau, z: -S.legLift * Math.max(0, sw), k: ll.k },
    },
  };
}
// THE GALLOP at phase u. Every limb is solved against the body's own path: the hind stance keeps the
// sole on the floor as the body rises off it (hindTauFor), the fore stance plants the paw where it
// touched down and walks the body over it (foreIK), and the swings run C1 between the solved ends.
// THE FORE SUPPORT's weight at phase u: 1 at the middle of the forepaws' support, 0 at the hind feet's
const FW = (u) => 0.5 + 0.5 * Math.cos(2 * Math.PI * (u - GAIT.gallop.foreAt));
// (a chonky body's pitch short of level is for its hind feet, which cannot reach past its deep belly at a
// level spine; on its forepaws it levels by `heavyLevel` of it)
const GP = (u, hv = 0) => { const G = GAIT.gallop; return G.pitch + G.heavyPitch * Math.max(0, hv) * (1 - G.heavyLevel * FW(u)) + G.pitchAmp * Math.cos(2 * Math.PI * (u - G.pitchAt)); };
const GS = (u) => { const G = GAIT.gallop; return G.stretch * Math.cos(2 * Math.PI * (u - G.stretchAt)); };
// the trunk's scale at phase u: the long, low base, stretched along the spine (and slimmed) by GS
const TS = (u) => { const T = GAIT.gallop.trunk, s = GS(u); return [T[0] * (1 - 0.45 * s), T[1] * (1 + s), T[2] * (1 - 0.45 * s)]; };
function GH(u, hv = 0) {
  const G = GAIT.gallop;
  // the leap: a bump over the extended flight, zero (and flat) outside it, so the stances' heights are untouched
  const L = G.leap, x = (wrap1(u - L.at + 0.5) - 0.5) / L.width, leap = Math.abs(x) < 1 ? L.height * (1 - x * x) * (1 - x * x) : 0;
  return loopCurve(G.h, wrap1(u)) + leap + (hv > 0 ? G.heavyH * hv : G.lightH * hv) + (hv > 0 ? G.foreH[1] * hv : -G.foreH[0] * hv) * FW(u);
}
// The gallop's own phase at `u` of the real stride, and back (GAIT.gallop.warp). Piecewise, C1: the flights leave and
// meet the ground at the ground's speed and hang in between.
const WARP = (() => {
  const G = GAIT.gallop, r = GAIT.stride.gallop / G.ground, [[a0, a1], [b0, b1]] = G.warp.down;
  const spare = 1 - ((a1 - a0) + (b1 - b0)) / r;                       // of the real stride, spent in the air
  const t1 = (a1 - a0) / r, t2 = t1 + spare * G.warp.air[0], t3 = t2 + (b1 - b0) / r;
  return { r, keys: [[0, a0, r], [t1, a1, r], [t2, b0, r], [t3, b1, r], [1, 1 + a0, r]] };
})();
export function gallopPhase(u) {
  const v = wrap1(u), K = WARP.keys; let i = 0; while (i < K.length - 2 && v > K[i + 1][0]) i++;
  const [t0, p0] = K[i], [t1, p1] = K[i + 1], T = t1 - t0, D = p1 - p0, r = WARP.r;
  if (Math.abs(D - r * T) < 1e-9) return p0 + r * (v - t0);
  const s = (v - t0) / T, s2 = s * s, s3 = s2 * s;
  return p0 + D * (3 * s2 - 2 * s3) + r * T * ((s3 - 2 * s2 + s) + (s3 - s2));
}
export function gallopStrideAt(phase) { let lo = 0, hi = 1; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (gallopPhase(m) < phase) lo = m; else hi = m; } return (lo + hi) / 2; }
function gallopPose(real, stride, bodyW = 1, bank = 0, settle = 1) {
  const u = wrap1(gallopPhase(real)); stride = stride * GAIT.gallop.ground / GAIT.stride.gallop;
  const G = GAIT.gallop, hv = Math.max(-1, Math.min(1, (bodyW - 1) / 0.25));
  const P = GP(u, hv), h = GH(u, hv);
  const sqv = TS(u);
  // the hip's height over the body origin (face.js followTrunk seats the hip on the trunk's across and
  // depth scale, not along the spine)
  const hipOff = (PP, uu) => HIND.hipY * Math.cos(PP) - hipZOf(bodyW) * TS(uu)[2] * Math.sin(PP);
  // the hind pair (tau = the foot's tilt; the leg's rotation is tau - P)
  // (a lean moves each foot's floor by floorAt: the inside foot reaches less far, the outside further)
  const KS = G.hind.len.stance + G.hind.len.perHeavy * Math.max(0, hv);
  const stance = (uu, side) => hindSolve(GH(uu, hv) + hipOff(GP(uu, hv), uu) - floorAt(side * hindX(bodyW), bank), KS);
  const hindLeg = (lag, side) => {
    const v = wrap1(u - lag), H = G.hind;
    if (v <= H.stance) { const s = stance(u, side); return { x: s.tau - P, k: s.k, z: HIND_Z, y: 0 }; }
    const Lo = stance(lag + H.stance, side), Td = stance(lag, side), tLo = Lo.tau, tTd = Td.tau;
    // the swing rides the lean too, by as much as its two solved ends moved, so the inside foot keeps
    // its clearance over the floor the lean brought up to it
    // (in a lean, by the share of its reach the lean took away or added: past the vertical the foot's
    // tilt reaches LESS as it grows, so the lean is the limb's length here, not its tilt)
    const hip = GH(u, hv) + hipOff(P, u), leanK = bank ? Math.max(0.5, 1 - 1.5 * floorAt(side * hindX(bodyW), bank) / hip) : 1;
    // (THE FIRST STRIDE, `settle` < 1: the body is still coming down from upright, and a hind leg trailed
    // out long behind a body that is not yet level meets the floor; so until it has settled the swing
    // stays tucked: GALLOP_SETTLE caps its tilt and its length, letting go as `settle` reaches 1)
    const capT = mix(GALLOP_SETTLE.tau, 9, settle), capK = mix(GALLOP_SETTLE.k, 9, settle);
    const keys = [[H.stance, tLo], ...H.swing.map(([t, x]) => [t, x === null ? tTd - 0.06 : Math.min(x, capT)]), [1, tTd]];
    const kk = [[H.stance, Lo.k], ...H.swing.map(([t, , k]) => [t, Math.min(k * leanK * KS / H.len.stance, capK)]), [1, Td.k]];
    const zk = [[H.stance, HIND_Z], ...H.swing.map(([t, , , z]) => [t, z]), [1, HIND_Z]];
    const yk = [[H.stance, 0], ...H.swing.map(([t, , , , y]) => [t, y]), [1, 0]];
    return { x: pathCurve(keys, v) - P, k: pathCurve(kk, v), z: pathCurve(zk, v), y: pathCurve(yk, v) };
  };
  // the fore pair: per paw, where it touches down (ahead of its shoulder), planted, then swung to the next
  const F = G.fore;
  // the scapula's slide along the spine at `v` of the paw's own cycle (0 its touchdown): forward to the
  // touchdown, back through the stance, and eased forward again through the swing
  const scapAt = (v) => (v <= F.stance ? F.scap * (1 - 2 * v / F.stance) : F.scap * (2 * smooth01((v - F.stance) / (1 - F.stance)) - 1));
  const foreArm = (td, side) => {
    const v = wrap1(u - td);
    const at = (uu) => { const T = TS(uu); return { P: GP(uu, hv), h: GH(uu, hv), sx: T[0], sy: T[1], sz: T[2] }; };
    const B0 = at(td), sh0 = shoulderAt(B0.P, B0.h, bodyW, B0.sy, B0.sz, F.scap);
    const tz0 = sh0.z + F.ahead + F.aheadPerHeavy * Math.max(0, hv); // where it lands, in the body's frame at the touchdown (a chonky body pitched short of level lands it a little closer)
    const tzLo = tz0 - F.stance * stride;             // ...and lifts off: the body has passed `stance` of a stride over it
    const B = at(u), floor = floorAt(side * foreX(bodyW, B.sx), bank), sc = scapAt(v);
    // THE PAW STAYS AS IT LANDED: from the touchdown it holds the attitude it touched down in (`hold`, the
    // forearm's angle then) while the forearm rolls forward over it, the wrist bending (wristPaw); off the
    // floor it lets that bend go over the first `peel` of the swing, the paw peeling up off the ground
    const hold = foreIK(F.clear + floor, tz0, B0.P, B0.h, bodyW, B0.sy, B0.sz, F.scap).th;
    if (v <= F.stance) {
      const k = foreIK(F.clear + floor, tz0 - v * stride, B.P, B.h, bodyW, B.sy, B.sz, sc, { hold });
      return { x: k.a, e: k.e, z: F.z, scap: sc, wrist: k.th - hold, reach: k.reach, on: 1, sole: [F.clear + floor, tz0 - v * stride] };
    }
    // THE SWING, in the body's frame: off the floor behind, the paw comes up and forward folded under the
    // chest (`tuck`, at the shoulder), reaches out `reach` past where it will land, and comes back down onto
    // it moving back under the body as fast as the ground goes by, so it meets the floor standing still
    // (`land` 1: the stance's own speed); it leaves the floor already moving forward at `leave` of that
    // speed, rising `lift` at once, so it peels up off the ground instead of trailing along it
    const t = (v - F.stance) / (1 - F.stance), S = F.swing;
    const BL = at(td + F.stance), lo = foreIK(F.clear + floor, tzLo, BL.P, BL.h, bodyW, BL.sy, BL.sz, -F.scap, { hold });
    const wrist = (lo.th - hold) * (1 - smooth01(t / F.peel));
    const back = -stride * (1 - F.stance);              // the stance's speed, in body z per unit of the swing
    const tz = hermite([[0, tzLo, back * S.leave], [S.tuck[0], sh0.z + S.tuck[1]], [S.reach[0], tz0 + S.reach[1]], [1, tz0, back * S.land]], t);
    const ty = F.clear + F.lift * pathCurve(S.lift, t) + floor;
    const k = foreIK(ty, tz, B.P, B.h, bodyW, B.sy, B.sz, sc, { off: wrist });
    return { x: k.a, e: k.e, z: F.z + (F.zSwing - F.z) * Math.sin(Math.PI * t), scap: sc, wrist, reach: 0, on: 0, sole: [ty, tz] };
  };
  const fl = foreArm(F.td, -1), fr = foreArm(F.td + F.lag, 1);
  const T = G.tail, bobA = T.bob * (GH(u - T.bobLag, hv) - h);
  // (No floor `plant` here: the stance is a few frames at 60 Hz, so a contact that lowered the body onto
  // the paws would let go in one frame, a 0.04-0.08 u hop measured on the first build. The paws are solved
  // onto the floor instead; motion.js contact only ever lifts.)
  return {
    rx: P, y: h, z: 0, rz: 0, bank, sq: sqv,
    tail: { x: T.x + T.swing * Math.sin(2 * Math.PI * (u - T.at)) + bobA, z: T.wag * Math.sin(2 * Math.PI * u) },
    // (flung up by the bob, the tip curls on down a little further, so it still points down at the top of its bounce)
    stream: 1 - T.ripple * 0.5 * (1 + Math.sin(2 * Math.PI * (u - T.at - T.rippleLag))) + T.bobCurl * Math.max(0, bobA),
    arms: { r: { x: fr.x, z: fr.z, e: fr.e, scap: fr.scap, wrist: fr.wrist }, l: { x: fl.x, z: -fl.z, e: fl.e, scap: fl.scap, wrist: fl.wrist } },
    // where each forepaw's sole is aimed ([height, z forward] in the body origin's frame): a stop out of the
    // gallop starts each paw from there (standPose `from`)
    soles: { r: fr.sole, l: fl.sole },
    legs: { r: hindLeg(0, 1), l: (({ x, k, z, y }) => ({ x, k, z: -z, y: -y }))(hindLeg(G.hind.lag, -1)) },
    reach: Math.max(fl.reach, fr.reach),
  };
}
export const STAND4 = Object.freeze({ pitch: [1.3, 1.56], trunk: [0.98, 1.06, 0.92], ahead: 0.1, reach: 0.86, z: 0.07,
  tilt: 0.3, k: 1.4, tail: -0.12, breath: 0.006, head: 0.08, settle: 0.3, keep: [-0.12, 0.18], keepReach: 0.93, stepLift: 0.06 });
export function standPose(bodyW = 1, t = 0, bank = 0, from = null, age = 9) {
  const S = STAND4, TS = S.trunk, clear = GAIT.gallop.fore.clear;
  const hipAt = hindReachDown(S.tilt, S.k);                 // the hips' height over the floor
  const hOf = (P) => hipAt - (HIND.hipY * Math.cos(P) - hipZOf(bodyW) * TS[2] * Math.sin(P));
  const fore = (P, h) => foreIK(clear, shoulderAt(P, h, bodyW, TS[1], TS[2]).z + S.ahead, P, h, bodyW, TS[1], TS[2]);
  // the pitch: the forelimb at `reach` of its length (bisection; a lower pitch lifts the front, so reaches further)
  let lo = S.pitch[0], hi = S.pitch[1];
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (fore(m, hOf(m)).reach > S.reach) lo = m; else hi = m; }
  const Ps = (lo + hi) / 2, hs = hOf(Ps);
  const shz = shoulderAt(Ps, hs, bodyW, TS[1], TS[2]).z;
  // where each forepaw ends up: a paw on the floor at the stop that the stand reaches stays; any other, `ahead`
  const spot = (sole) => {
    if (sole && sole[0] < clear + 0.02 && sole[1] - shz >= S.keep[0] && sole[1] - shz <= S.keep[1] && foreIK(clear, sole[1], Ps, hs, bodyW, TS[1], TS[2]).reach <= S.keepReach) return sole[1];
    return shz + S.ahead;
  };
  // the settle: the body from the gallop's to the stand's, each paw from its sole to its spot
  const w = from ? smooth01(age / S.settle) : 1;
  const mixA = (a, b2) => a.map((x, i) => mix(x, b2[i], w));
  const P = from ? mix(from.rx, Ps, w) : Ps, T = from ? mixA(from.sq, TS) : TS.slice();
  const h = (from ? mix(from.y, hs, w) : hs) + S.breath * Math.sin(t * 2) * w, bk = from ? mix(from.bank || 0, bank, w) : bank;
  const paw = (side, a0) => {
    const sole = from && from.soles ? from.soles[side] : null, to = spot(sole);
    const z0 = sole ? sole[1] : to, y0 = sole ? sole[0] : clear, moves = Math.abs(to - z0) > 0.03 || y0 > clear + 0.02;
    const ty = mix(y0, clear, w) + (moves ? S.stepLift * Math.sin(Math.PI * w) : 0), tz = mix(z0, to, w);
    const sc = from && from.arms ? mix(from.arms[side].scap || 0, 0, w) : 0, wr = from && from.arms ? mix(from.arms[side].wrist || 0, 0, w) : 0;
    const k = foreIK(ty, tz, P, h, bodyW, T[1], T[2], sc, wr ? { off: wr } : null);
    const zs = from && from.arms ? mix(Math.abs(from.arms[side].z), S.z, w) : S.z;
    return { x: k.a, z: a0 * zs, e: k.e, scap: sc, wrist: wr, reach: k.reach };
  };
  const ar = paw('r', 1), al = paw('l', -1);
  const hip = h + HIND.hipY * Math.cos(P) - hipZOf(bodyW) * T[2] * Math.sin(P);
  const leg = (side) => { const r = hindSolve(hip - floorAt(side * hindX(bodyW), bk), S.k, [-0.25, 0.6]); return { x: r.tau - P, k: r.k, z: HIND_Z, y: 0 }; };
  const fromLeg = (q, L) => (L ? { x: mix(L.x, q.x, w), k: mix(L.k || 1, q.k, w), z: mix(L.z || 0, q.z, w), y: mix(L.y || 0, q.y || 0, w) } : q);
  const fl = from && from.legs;
  const lr = fromLeg(leg(1), fl ? fl.r : null), ll = fromLeg(leg(-1), fl ? { ...fl.l, z: -(fl.l.z || 0), y: -(fl.l.y || 0) } : null);
  return {
    rx: P, y: h, z: 0, rz: 0, bank: bk, sq: T,
    tail: { x: -P + S.tail, z: 0 },
    arms: { r: ar, l: al },
    legs: { r: lr, l: { x: ll.x, k: ll.k, z: -ll.z, y: -(ll.y || 0) } },
    reach: Math.max(ar.reach, al.reach),
  };
}
export function gaitPose(phase = 0, gallop = 0, speed = 7, stride = 0, bodyW = 1, bank = 0, settle = 1) {
  const u = wrap1(phase);
  const b = Number.isFinite(bank) ? bank : 0;
  const p = gallop >= 0.5 ? gallopPose(u, stride || strideLength(speed, 1), bodyW, b, clamp01(Number.isFinite(settle) ? settle : 1)) : scamperPose(u, speed, bodyW, b);
  p.phase = u;
  return p;
}

export const LIMB_REST = Object.freeze({ arm: 0.927, armPerElbow: 0.533, leg: HIND.fwd });
export const armAim = (phi, P, e = 0) => LIMB_REST.arm - LIMB_REST.armPerElbow * e - phi - P;
export const legAim = (phi, P) => LIMB_REST.leg - phi - P;

// THE FLIGHT, driven by the leap's phase (0 at launch, 1 at the predicted touchdown; main.js and a
// remote's snapshot loop both compute it). Each key: P body pitch (+ nose down; PI/2 is a level
// spine), y / z body position, sq trunk scale, tail pitch, arm and leg aims (phi) with the elbow e
// and the out-to-the-side z, head (radians the face looks below level), spread (the paws open).
//   PUSH     the hind legs extended back off the push, the body just leaving it (Essner 2002).
//   STRETCH  the long flight: level, drawn out, forelimbs straight ahead of the nose, hind legs
//            trailing straight back, the tail streaming behind as the counterbalance.
//   REACH    the last third: the forelimbs swing forward and DOWN toward the landing with the paws
//            spread, the head comes up to look at it, the hind legs swing forward under the belly,
//            the tail rises (which pitches the nose down, onto the forepaws).
export const LEAP = Object.freeze({
  reach: [0.62, 0.97],        // phase window of the reach (the brief: "from about the last third")
  hindSwing: [0.42, 0.95],    // the hind legs come forward over this window
  push: { P: 1.40, y: 0.40, z: -0.50, sq: [0.90, 1.30, 0.82], tail: -2.60, arm: { phi: 1.30, e: 0.30, z: 0.30 }, leg: { phi: -2.05, z: 0.06, k: 1 }, head: 0.10 },
  stretch: { P: 1.58, y: 0.40, z: -0.50, sq: [0.90, 1.24, 0.84], tail: -2.90, arm: { phi: 1.45, e: 0.50, z: 0.34 }, leg: { phi: -1.75, z: 0.08, k: 1 }, head: 0.20 },
  reachKey: { P: 1.74, y: 0.56, z: -0.42, sq: [0.96, 1.10, 0.92], tail: -1.70, arm: { phi: 0.72, e: 0.70, z: 0.30 }, leg: { phi: 0.6, z: 0.14, k: 0.7 }, head: 0.35 },
});
const K = (a, b, u) => {
  const out = {};
  for (const k of Object.keys(a)) {
    const x = a[k], y = b[k];
    out[k] = typeof x === 'number' ? mix(x, y, u) : Array.isArray(x) ? x.map((v, i) => mix(v, y[i], u)) : K(x, y, u);
  }
  return out;
};
// A key (world-intent) -> the whole-body pose armpose.js poses are written as (see jumpPose).
function keyPose(k) {
  const arm = (side) => ({ x: armAim(k.arm.phi, k.P, k.arm.e), z: side * k.arm.z, e: k.arm.e });
  const leg = (side) => ({ x: legAim(k.leg.phi, k.P), z: side * k.leg.z, k: k.leg.k });   // (`k`: the hind limb folded, or as built)
  return {
    rx: k.P, y: k.y, z: k.z, sq: k.sq.slice(), tail: { x: k.tail, z: 0 },
    arms: { r: arm(1), l: arm(-1) }, legs: { r: leg(1), l: leg(-1) }, head: k.head,
  };
}
export function leapPose(phase = 0) {
  const p = clamp01(Number.isFinite(phase) ? phase : 0);
  const L = LEAP;
  const reach = smooth(L.reach[0], L.reach[1], p);
  // push -> stretch over the first 15%, then stretch -> reach; the hind legs on their own clock
  let k = p < 0.15 ? K(L.push, L.stretch, smooth(0, 0.15, p)) : K(L.stretch, L.reachKey, reach);
  const hind = smooth(L.hindSwing[0], L.hindSwing[1], p);
  k.leg = K(p < 0.15 ? K(L.push.leg, L.stretch.leg, smooth(0, 0.15, p)) : L.stretch.leg, L.reachKey.leg, hind);
  const out = keyPose(k);
  out.reach = reach;
  out.spread = reach;
  return out;
}

// THE LANDING SEQUENCE, by the time since touchdown (tau, s), for a landing whose forepaws-first
// weight main.js blends in (landingForeK). D is the hind-foot delay (hindDelay), heavy the chonk
// weight (-1 at chonk 0, +1 at chonk 10: a heavier sqwirl absorbs deeper).
//   TOUCH    the reach, forepaws first and lowest (it IS leapPose(1)).
//   ABSORB   the peak of the landing force (20-65 ms): the elbows flex, the chest dips over the
//            forepaws, the trunk squashes along the spine, the hind legs swing down and forward.
//   PLANT    at D the hind feet plant close behind the forepaws, the body gathered in a crouch.
// After D the caller blends from PLANT to whatever the sqwirl is doing: the bound (its phase set so
// this plant IS the bound's hind stance) or rest.
export const LAND = Object.freeze({
  absorbAt: 0.045,            // s: the force peak (Lee 2025: 20-65 ms)
  release: { move: 0.075, rest: 0.2 },  // s after D to hand over to the bound, or to settle to rest
  absorb: { P: 1.62, y: 0.50, z: -0.30, sq: [1.07, 0.89, 1.06], tail: -1.45, arm: { phi: 0.50, e: -0.30, z: 0.32 }, leg: { phi: 0.6, z: 0.14, k: 0.68 }, head: 0.45 },
  plant: { P: 1.05, y: 0.17, z: -0.12, sq: [1.06, 0.90, 1.04], tail: -1.05, arm: { phi: 0.18, e: -0.05, z: 0.18 }, leg: { phi: 0.42, z: 0.10, k: 1 }, head: 0.25 },
  heavy: { elbow: -0.15, squash: 0.05 },  // per unit of heavy, on ABSORB
});
// THE HIND-FEET LANDING STANDS ON ITS FEET (the cuteness pass; the leap-glide lane's note). A standing
// jump flies with the body held 0.1 u up in its pose (jumpPose y) and lands straight into
// the idle, and the transition layer eased that 0.1 away over its half-life: for 50-130 ms after
// touchdown the sqwirl hovered, its hind feet 0.05 u off the ground they had just landed on. So a
// landing with little forepaws-first weight PLANTS (motion.js contact lowers the body onto its lowest
// foot) for HIND_LAND.hold s and lets go over HIND_LAND.fade: the feet meet the ground on the landing
// frame and the squash and the dip play from there. By its (1 - forepaws weight), so a leap, which
// plants its own way, is untouched.
export const HIND_LAND = Object.freeze({ hold: 0.12, fade: 0.1 });
export function leapLandPose(tau = 0, D = 0.09, heavy = 0) {
  const t = Math.max(0, tau || 0);
  const A = Math.min(LAND.absorbAt, D * 0.55);
  const touch = { ...LEAP.reachKey };
  const ab = { ...LAND.absorb, arm: { ...LAND.absorb.arm, e: LAND.absorb.arm.e + LAND.heavy.elbow * heavy }, sq: [LAND.absorb.sq[0] + LAND.heavy.squash * heavy * 0.5, LAND.absorb.sq[1] - LAND.heavy.squash * heavy, LAND.absorb.sq[2] + LAND.heavy.squash * heavy * 0.5] };
  const k = t <= A ? K(touch, ab, smooth(0, A, t)) : K(ab, LAND.plant, smooth(A, D, t));
  const out = keyPose(k);
  out.spread = 1 - smooth(D, D + 0.12, t);
  return out;
}

// How much a touchdown is a forepaws-first landing: by the MOTION, the horizontal speed against the
// vertical one at impact. A leap (7 to 10.5 u/s across, 5 to 7 down) is 1; a standing jump (nothing
// across) is 0 and lands on its hind feet as before; running off a tall ledge (7 across, 8.8 down)
// is in between. No flag decides it: a leap that hits a wall and drops lands hind feet first.
export function landingForeK(hs = 0, vs = 0) {
  return smooth(0.35, 1.0, Math.max(0, hs) / Math.max(1, Math.abs(vs)));
}
// The hind feet's delay (s). Lee 2025: 124 ms after a 50 cm leap, 68 ms after a 100 cm one (two to
// four body lengths). Every leap in the game is longer than that in body lengths, so the fastest,
// longest leaps land at 68 ms and a tap leap at the walk speed ~98 ms; a slow run-off lands later.
export function hindDelay(hs = 0) {
  return 0.068 + 0.03 * (1 - smooth(7, 10.5, hs)) + 0.03 * (1 - smooth(4, 7, hs));
}
// The phase (in strides, 0..1) at which the gait's hind feet come down: the gallop's hind stance
// opens its cycle, and the scamper's first step lands at 0 too.
export function gaitHindPlant() {
  return 0;
}
// Blend a whole-body pose over what the branch already wrote, by w (0 keeps the branch's pose).
// Reads the rig's current rotations, so it layers over any grounded branch (idle, the bound, a swing).
export function blendBodyPose(entity, squash, p, w) {
  if (!(w > 0)) return;
  const b = entity.body;
  b.rotation.x = mix(b.rotation.x, p.rx, w);
  b.position.y = mix(b.position.y, p.y, w); b.position.z = mix(b.position.z, p.z, w);
  if (squash) squash.scale.set(mix(squash.scale.x, p.sq[0], w), mix(squash.scale.y, p.sq[1], w), mix(squash.scale.z, p.sq[2], w));
  if (entity.tail) { entity.tail.rotation.x = mix(entity.tail.rotation.x, p.tail.x, w); entity.tail.rotation.z = mix(entity.tail.rotation.z, p.tail.z, w); }
  const limb = (node, q, withE, el) => {
    if (!node) return;
    node.rotation.x = mix(node.rotation.x, q.x, w); node.rotation.z = mix(node.rotation.z, q.z || 0, w);
    if (withE && el) el.rotation.x = mix(el.rotation.x, q.e || 0, w);
    if (withE && node.userData.rest) node.position.y = mix(node.position.y, node.userData.rest.y + (q.scap || 0), w);
    const paw = withE && (node === entity.armR ? entity.pawR : entity.pawL);
    if (paw && paw.userData.anchor) wristPaw(paw, mix(paw.rotation.x, q.wrist || 0, w));
    if (!withE) node.scale.y = mix(node.scale.y, q.k || 1, w);
  };
  limb(entity.armR, p.arms.r, true, entity.elbowR); limb(entity.armL, p.arms.l, true, entity.elbowL);
  limb(entity.legR, p.legs.r); limb(entity.legL, p.legs.l);
}
