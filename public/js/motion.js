
// ---------------------------------------------------------------------------------------------
// Scalar math
// ---------------------------------------------------------------------------------------------
export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a, b, u) => a + (b - a) * u;
export function smoothstep(a, b, x) { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); }
export function wrapAngle(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}
const LN2 = Math.log(2);
// Exact exponential approach: after `halflife` seconds, half the distance to `target` is gone.
export function damp(x, target, halflife, dt) {
  if (!(halflife > 0)) return target;
  return target + (x - target) * Math.pow(0.5, dt / halflife);
}
// A second-order spring toward `target`, solved exactly over dt (the closed-form damped oscillator,
// so a step of 1/30 s lands exactly where two steps of 1/60 s do). `hz` is the natural frequency,
// `zeta` the damping ratio: 1 settles without overshoot, 0.3 wobbles a few times. s = { x, v }.
export function springTo(s, target, hz, zeta, dt) {
  if (!(dt > 0)) return s;
  const w = 2 * Math.PI * hz;
  const e0 = s.x - target, v0 = s.v;
  if (zeta >= 0.999) {
    const ey = Math.exp(-w * dt), j = v0 + w * e0;
    s.x = target + (e0 + j * dt) * ey;
    s.v = (v0 - w * j * dt) * ey;
    return s;
  }
  const y = zeta * w, wd = w * Math.sqrt(1 - zeta * zeta);
  const ey = Math.exp(-y * dt), c = Math.cos(wd * dt), sn = Math.sin(wd * dt);
  s.x = target + ey * (e0 * c + ((v0 + y * e0) / wd) * sn);
  s.v = ey * (v0 * c - ((y * v0 + w * w * e0) / wd) * sn);
  return s;
}
// Critically damped decay of an OFFSET (x, v) to zero with a half-life (Holden's
// decay_spring_damper_exact): the transition blend. Works on a scalar pair.
function decay1(x, v, halflife, dt) {
  const y = (2 * LN2) / halflife;
  const j = v + x * y, ey = Math.exp(-y * dt);
  return [ey * (x + j * dt), ey * (v - j * y * dt)];
}

// ---------------------------------------------------------------------------------------------
// Quaternions as plain [x, y, z, w] arrays (THREE's own are read and written through .x/.set)
// ---------------------------------------------------------------------------------------------
function qMul(a, b, o = [0, 0, 0, 1]) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = aw * bx + ax * bw + ay * bz - az * by;
  o[1] = aw * by - ax * bz + ay * bw + az * bx;
  o[2] = aw * bz + ax * by - ay * bx + az * bw;
  o[3] = aw * bw - ax * bx - ay * by - az * bz;
  return o;
}
const qConj = (a, o = [0, 0, 0, 1]) => { o[0] = -a[0]; o[1] = -a[1]; o[2] = -a[2]; o[3] = a[3]; return o; };
// log: a unit quaternion -> its rotation vector (axis * angle, radians), the shortest way round
function qLog(q, o = [0, 0, 0]) {
  let x = q[0], y = q[1], z = q[2], w = q[3];
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.hypot(x, y, z);
  if (s < 1e-9) { o[0] = 2 * x; o[1] = 2 * y; o[2] = 2 * z; return o; }
  const k = (2 * Math.atan2(s, w)) / s;
  o[0] = x * k; o[1] = y * k; o[2] = z * k;
  return o;
}
function qExp(r, o = [0, 0, 0, 1]) {
  const a = Math.hypot(r[0], r[1], r[2]);
  if (a < 1e-9) { o[0] = r[0] / 2; o[1] = r[1] / 2; o[2] = r[2] / 2; o[3] = 1; return o; }
  const s = Math.sin(a / 2) / a;
  o[0] = r[0] * s; o[1] = r[1] * s; o[2] = r[2] * s; o[3] = Math.cos(a / 2);
  return o;
}
function qAxis(ax, ay, az, angle, o = [0, 0, 0, 1]) {
  const s = Math.sin(angle / 2);
  o[0] = ax * s; o[1] = ay * s; o[2] = az * s; o[3] = Math.cos(angle / 2);
  return o;
}
function qRot(q, v, o = [0, 0, 0]) { // rotate vector v by unit quaternion q
  const x = v[0], y = v[1], z = v[2], qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  o[0] = x + qw * tx + qy * tz - qz * ty;
  o[1] = y + qw * ty + qz * tx - qx * tz;
  o[2] = z + qw * tz + qx * ty - qy * tx;
  return o;
}
const readQ = (q, o) => { o[0] = q.x; o[1] = q.y; o[2] = q.z; o[3] = q.w; return o; };
const readV = (v, o) => { o[0] = v.x; o[1] = v.y; o[2] = v.z; return o; };

// ---------------------------------------------------------------------------------------------
// The rig's channels
// ---------------------------------------------------------------------------------------------
// Where squash and stretch goes: the trunk when the rig has one (Lane 1's split keeps the head,
// arms and legs from inheriting it), the whole body otherwise.
export const squashNode = (entity) => entity.trunk || entity.body;

// Every transform a pose branch writes, as [node getter, channel]. 'p' position, 'q' rotation,
// 's' scale. Arms, elbows and legs are rotation only: their pivots are geometry, not pose.
const CHANNELS = [
  [(e) => e.body, 'p'], [(e) => e.body, 'q'], [squashNode, 's'],
  [(e) => e.tail, 'p'], [(e) => e.tail, 'q'], [(e) => e.tail, 's'],
  [(e) => e.armL, 'q'], [(e) => e.armR, 'q'], [(e) => e.elbowL, 'q'], [(e) => e.elbowR, 'q'],
  [(e) => e.legL, 'q'], [(e) => e.legR, 'q'],
  // the hind limb's LENGTH (the animation lane): the gallop extends it in the push and folds it in the
  // swing (armpose.js GAIT.gallop.hind.len), a scale along the leg, so a change of branch blends it too
  [(e) => e.legL, 's'], [(e) => e.legR, 's'],
  [(e) => e.armL, 'p'], [(e) => e.armR, 'p'],
  // ...and the WRIST: a planted forepaw holds the attitude it landed in while the forearm rolls over it
  // (armpose.js wristPaw, a rotation of the paw about its wrist)
  [(e) => e.pawL, 'q'], [(e) => e.pawR, 'q'], [(e) => e.pawL, 'p'], [(e) => e.pawR, 'p'],
  // THE WEAPON IN ITS PAW (the weapons build, weaponpose.js): each family carries, swings and guards it at
  // its own angle, so a change of branch blends it like a limb. (A change of MOUNT, paw to strap, or of
  // weapon, starts it where it is: blendPose snaps a channel whose node or parent changed.)
  [(e) => e.weaponMesh, 'q'], [(e) => e.weaponMesh, 'p'],
];

// Put every channel back to the rig's rest before the branches run, so a branch that does not
// write a channel leaves it at rest instead of at whatever the last frame (and this layer's
// blend) left there. main.js used to reset some of these piecemeal; the glide bank, for one,
// leaked its roll into the jump branch that follows it (audit 3.8, "never resets the bank").
export function resetPose(entity, tailPivot) {
  const b = entity.body;
  b.position.set(0, 0, 0); b.rotation.set(0, 0, 0); b.scale.set(1, 1, 1);
  if (entity.trunk) entity.trunk.scale.set(1, 1, 1);
  if (entity.tail) {
    entity.tail.rotation.set(0, 0, 0); entity.tail.scale.set(1, 1, 1);
    if (tailPivot) entity.tail.position.set(tailPivot.x, tailPivot.y, tailPivot.z);
  }
  for (const k of ['armL', 'armR', 'elbowL', 'elbowR', 'legL', 'legR']) if (entity[k]) entity[k].rotation.set(0, 0, 0);
  for (const k of ['legL', 'legR']) if (entity[k]) entity[k].scale.set(1, 1, 1);
  for (const k of ['armL', 'armR']) { const a = entity[k], r = a && a.userData.rest; if (r) a.position.set(r.x, r.y, r.z); }
  for (const k of ['pawL', 'pawR']) { const p = entity[k]; if (p && p.userData.anchor) { p.position.set(0, 0, 0); p.rotation.set(0, 0, 0); } }
  // the weapon back on its mount's own transform (grip.js stamps it: the paw's grip, or the strap)
  const w = entity.weaponMesh, mt = w && w.userData.mount;
  if (mt) { w.position.set(mt.p[0], mt.p[1], mt.p[2]); w.rotation.set(mt.r[0], mt.r[1], mt.r[2]); }
  // ...and the hand round it (weaponpose.js holdWeapon, as actors.js stamped it)
  for (const f of [mt && mt.paw, entity.handFit]) {
    const hp = f && f.q && entity[f.side < 0 ? 'pawL' : 'pawR'];
    if (hp) { hp.position.fromArray(f.pp); hp.quaternion.fromArray(f.q); }
  }
}

// ---------------------------------------------------------------------------------------------
// Per-entity memory and the signals the springs read
// ---------------------------------------------------------------------------------------------
// THE CRUISE (the gallop lane): the ground speed smoothed over CRUISE_HALFLIFE, which is what decides
// whether a squirrel with no sprint bit (another player, a companion, an NPC) is galloping (armpose.js
// GALLOP_SPEED). A remote's position arrives in 100 ms snapshot steps whose speed runs 0.67x to 1.66x
// its true one (each holds the latest move, sent every 67-83 ms); 0.3 s takes that down to about +-12%
// (scripts/sqwirl-gait.mjs). The 40 ms `speed` above stays what the springs and the stride read.
export const CRUISE_HALFLIFE = 0.3;
// Stamped on the entity beside the rig, the way the climb phase and the nap curl already are.
// `now` is the caller's frame clock in seconds. Returns the memory with this frame's dt and the
// body's motion as the renderer was handed it (group position and heading), which is the one
// signal the local player and every remote share without a wire field.
export function observe(entity, now) {
  let m = entity.motion;
  if (!m) {
    m = entity.motion = {
      t: now, dt: 0, first: true, frames: 0,
      pos: [0, 0, 0], vel: [0, 0, 0], acc: [0, 0, 0], speed: 0, vy: 0, hdist: 0,
      yaw: 0, yawRate: 0, accF: 0, accS: 0,
      key: '', hl: 0.08, ch: null, keyAge: 0, yawJump: 0,
      visYaw: { x: 0, v: 0 },
      sp: null,
      heavy: clamp(((entity.bodyW || 1) - 1) / 0.25, -1, 1),
      cruise: 0,
    };
  }
  const g = entity.group;
  const dt = m.first ? 0 : clamp(now - m.t, 0, 0.1);
  m.t = now; m.dt = dt;
  const px = g.position.x, py = g.position.y, pz = g.position.z, yaw = g.rotation.y;
  if (m.first || dt <= 0) {
    if (m.first) { m.pos[0] = px; m.pos[1] = py; m.pos[2] = pz; m.yaw = yaw; m.visYaw.x = yaw; }
    m.hdist = 0;
    return m;
  }
  const dx = px - m.pos[0], dy = py - m.pos[1], dz = pz - m.pos[2];
  m.pos[0] = px; m.pos[1] = py; m.pos[2] = pz;
  // A TELEPORT (zone change, respawn, a mantle's snap to the deck, a snapshot reconcile) is not
  // motion: past what any leap can cover in dt, the springs are not kicked by it.
  const tele = Math.hypot(dx, dz) > Math.max(1.2, 16 * dt) || Math.abs(dy) > Math.max(0.8, 20 * dt);
  const rx = tele ? 0 : dx / dt, ry = tele ? 0 : dy / dt, rz = tele ? 0 : dz / dt;
  m.hdist = tele ? 0 : Math.hypot(dx, dz);
  m.vyRaw = ry;
  // Smoothed velocity (a 40 ms half-life takes the 10 Hz snapshot kinks out of a remote's path),
  // and acceleration off the SMOOTHED velocity, clamped so one bad frame cannot fling the tail.
  const k = 1 - Math.pow(0.5, dt / 0.04);
  const nvx = m.vel[0] + (rx - m.vel[0]) * k, nvy = m.vel[1] + (ry - m.vel[1]) * k, nvz = m.vel[2] + (rz - m.vel[2]) * k;
  m.acc[0] = clamp((nvx - m.vel[0]) / dt, -120, 120);
  m.acc[1] = clamp((nvy - m.vel[1]) / dt, -120, 120);
  m.acc[2] = clamp((nvz - m.vel[2]) / dt, -120, 120);
  m.vel[0] = nvx; m.vel[1] = nvy; m.vel[2] = nvz;
  m.speed = Math.hypot(nvx, nvz);
  m.cruise = damp(m.cruise || 0, m.speed, CRUISE_HALFLIFE, dt);
  m.vy = nvy;
  // heading rate (rad/s), from the yaw the caller set on the group this frame
  const dyaw = wrapAngle(yaw - m.yaw);
  m.yaw = yaw;
  m.yawJump = dyaw;
  m.yawRate = damp(m.yawRate, Math.abs(dyaw) > 1.2 ? 0 : dyaw / dt, 0.05, dt); // a >70 deg jump in one frame is a snap, not a turn rate
  // acceleration in the heading frame: +F forward, +S to the squirrel's left (group +X)
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  m.accF = m.acc[0] * sy + m.acc[2] * cy;
  m.accS = m.acc[0] * cy - m.acc[2] * sy;
  return m;
}

// ---------------------------------------------------------------------------------------------
// 1. Transitions (inertialization)
// ---------------------------------------------------------------------------------------------
const V3 = () => [0, 0, 0];
function makeChannels() {
  return CHANNELS.map(([, kind]) => ({
    kind, n: kind === 'q' ? 4 : 3,
    tgt: kind === 'q' ? [0, 0, 0, 1] : V3(),
    out: kind === 'q' ? [0, 0, 0, 1] : V3(),   // the blended pose last frame (before the additive layers)
    vel: V3(),                                   // its velocity (linear, or angular as a rotation vector per second)
    off: V3(), offV: V3(),                       // the decaying offset: a vector, or a rotation vector for 'q'
  }));
}
const _q0 = [0, 0, 0, 1], _q1 = [0, 0, 0, 1], _q2 = [0, 0, 0, 1], _r0 = [0, 0, 0];
// Clamp an offset velocity: a pose that was itself snapping the frame before a transition must not
// hand the blend a runaway velocity.
const VCAP_Q = 18, VCAP_V = 2;
function capVec(v, cap) { const n = Math.hypot(v[0], v[1], v[2]); if (n > cap) { const k = cap / n; v[0] *= k; v[1] *= k; v[2] *= k; } }

// Read the pose the branches just wrote, blend it against what was on screen, and leave the
// blended pose in each channel's `out`. `key` names the branch that posed this frame; when it
// differs from last frame's, the difference is captured and decays over `halflife` seconds.
// `snap` (the animation lane: the stop on all fours): on this change of branch the body and the forelimbs
// take the new pose as it is, with no offset to decay (the pose itself starts from the last frame's and
// settles, armpose.js standPose, the hind legs too since the bound); the tail still blends.
const SNAP_CH = new Set([0, 1, 2, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]); // body, trunk, shoulders, elbows, hips and the legs' length, seats, wrists
export function blendPose(entity, m, key, halflife, snap = false) {
  const nodes = CHANNELS.map(([get]) => get(entity));
  if (!m.ch) m.ch = makeChannels();
  const dt = m.dt;
  const transition = !m.first && key !== m.key;
  if (transition) m.hl = Math.max(0.01, halflife);
  m.key = key;
  for (let i = 0; i < CHANNELS.length; i++) {
    const c = m.ch[i], node = nodes[i];
    if (!node) continue;
    const src = c.kind === 'p' ? node.position : c.kind === 's' ? node.scale : node.quaternion;
    if (c.kind === 'q') readQ(src, c.tgt); else readV(src, c.tgt);
    const moved = c.node !== undefined && (c.node !== node || c.parent !== node.parent); // a new weapon, or a new mount
    c.node = node; c.parent = node.parent;
    if (m.first || moved) {
      for (let j = 0; j < c.n; j++) c.out[j] = c.tgt[j];
      c.off.fill(0); c.offV.fill(0); c.vel.fill(0);
      continue;
    }
    if (transition) {
      if (c.kind === 'q') {
        qLog(qMul(c.out, qConj(c.tgt, _q0), _q1), c.off);
      } else {
        for (let j = 0; j < 3; j++) c.off[j] = c.out[j] - c.tgt[j];
      }
      for (let j = 0; j < 3; j++) c.offV[j] = c.vel[j];
      if (snap && SNAP_CH.has(i)) { c.off.fill(0); c.offV.fill(0); }
      capVec(c.offV, c.kind === 'q' ? VCAP_Q : VCAP_V);
    }
    if (dt > 0) {
      for (let j = 0; j < 3; j++) { const r = decay1(c.off[j], c.offV[j], m.hl, dt); c.off[j] = r[0]; c.offV[j] = r[1]; }
    }
    // out = target + offset; velocity of out for the next transition
    if (c.kind === 'q') {
      qMul(qExp(c.off, _q0), c.tgt, _q1);
      if (dt > 0) { qLog(qMul(_q1, qConj(c.out, _q2), _q0), _r0); for (let j = 0; j < 3; j++) c.vel[j] = _r0[j] / dt; }
      for (let j = 0; j < 4; j++) c.out[j] = _q1[j];
    } else {
      for (let j = 0; j < 3; j++) {
        const o = c.tgt[j] + c.off[j];
        if (dt > 0) c.vel[j] = (o - c.out[j]) / dt;
        c.out[j] = o;
      }
    }
  }
  return nodes;
}

// ---------------------------------------------------------------------------------------------
// The root: heading (the turn)
// ---------------------------------------------------------------------------------------------
// The caller owns group.rotation.y (gameplay heading: store.me.rot, a remote's interpolated rot,
// the climb face's yaw) and this never writes it. The body instead carries the difference between
// the heading and a VISUAL heading that chases it, so a 180 reversal whips round over ~0.15 s
// rather than cutting, the collider and every gameplay read of rot are untouched, and the sheet
// harness (which re-places the group for each camera) still sees the turn.
export const TURN_HALFLIFE = 0.05;
export const TURN_SNAP = Object.freeze({ rate: 15, step: 0.35 });
function turnOffset(m, dt) {
  const target = m.yaw;
  const s = m.visYaw;
  if (dt > 0) {
    const d = m.yawJump || 0;
    const snap = Math.abs(d) > TURN_SNAP.step || Math.abs(d) / dt > TURN_SNAP.rate;
    const w = snap ? 0 : d / dt;
    // the offset from where the heading was (a turn moves it under the offset, carried by w; a snap
    // moves it out from under the offset, which then decays)
    const off = wrapAngle(s.x - (snap ? target : target - d));
    const r = decay1(off, s.v - w, TURN_HALFLIFE, dt);
    s.x = target + r[0]; s.v = w + r[1];
  } else s.x = target + wrapAngle(s.x - target);
  return wrapAngle(s.x - target);
}

// ---------------------------------------------------------------------------------------------
// 2. Secondary motion: springs driven by the body's own motion
// ---------------------------------------------------------------------------------------------
// What moves the springs is the body's acceleration in its own heading frame (observe), the visual
// turn's angular velocity, and one-off impulses (landings, a skid, a hit). The TAIL ROOT (pitch and
// side) lags a start, swings over the back on a stop and settles; the SHOULDERS follow through;
// the TRUNK jiggles; the ROOT (the whole body about the feet) leans into a start and rocks back on
// a stop. All passive: nothing here feeds back into a pose or into play. (The lean INTO a turn left
// this layer for the gait: see gaitLean below.)
//
// SPRING numbers (natural frequency, damping ratio): a tail is a big, light, soft thing (2.2 Hz,
// 0.35: two visible wobbles), a forelimb a short stiff one (3.2 Hz, 0.45), the belly a quick jiggle
// (5.5 Hz, 0.3), the root a heavy one that must never look drunk (2.6 Hz, 0.5 pitch; 0.7 roll).
export const SPRINGS = Object.freeze({
  tail: { hz: 2.2, zeta: 0.35, accel: 0.1, turn: 0.05, max: 0.7 },
  arm: { hz: 3.2, zeta: 0.45, accel: 0.06, max: 0.55 },
  jig: { hz: 5.5, zeta: 0.3, max: 0.3 },
  pitch: { hz: 2.6, zeta: 0.5, accel: 0.035, max: 0.35 },
  puff: { halflife: 0.28, scale: 0.22, bristle: 0.07 },
});
const sp0 = () => ({ x: 0, v: 0 });
function springsOf(m) {
  if (!m.sp) m.sp = { tp: sp0(), ts: sp0(), arm: sp0(), jig: sp0(), rp: sp0(), puff: 0, startle: undefined, lastYawV: 0, air: false, airVy: 0, pend: false, pendVy: 0, glideOnly: false, brace: 0, lastImpact: 0 };
  return m.sp;
}
// Chonk weighting (per unit of m.heavy, -1..1): kept to tens of percent on purpose.
export const CHONK = Object.freeze({ land: 0.12, recover: 0.25, jigHz: 0.06, jigDamp: 0.15, rootHz: 0.06 });
// Landing numbers. `full` is the impact speed (u/s) of a full-strength landing: a 3 u drop lands at
// 8.8, a tap jump at 5.7, a glide at 1.4.
export const LANDING = Object.freeze({ full: 9, squash: 19, dip: 3.0, tail: 5, arm: 1.5, braceHalflife: 0.11, braceArm: 0.4, braceElbow: 0.55, braceSpread: 0.22, braceLeg: 0.14 });
// Optional presentation hooks the game installs (main.js): land(entity, strength) puts up the dust.
// The Node measurer and the sheet harness leave them null.
export const motionHooks = { land: null, skid: null, impact: null, swipe: null, step: null }; // impact (the weapons build): a heavy weapon's blow meets the ground, (x, y, z, strength)

// Detect a touchdown from the cue the pose layer passes (air = jumping, leaping or gliding) and
// return its impact speed on the frame it happens, else 0. A glide that ends with the body STILL
// dropping (a remote that let go of its wings in mid-air: the wire has no airborne bit, audit 4.5)
// is not a landing yet: it pends, main.js shows it falling, and it lands when the height stops.
function landing(m, S, cue) {
  if (cue.climbing) { S.air = false; S.pend = false; return 0; }
  if (cue.air) { S.air = true; S.pend = false; S.airVy = Math.min(cue.vy || 0, m.vy); S.glideOnly = !!cue.glideOnly; return 0; }
  let impact = 0;
  if (S.air) {
    S.air = false;
    if (S.glideOnly && (m.vyRaw || 0) < -0.8) { S.pend = true; S.pendVy = m.vy; }
    else impact = -S.airVy;
  } else if (S.pend) {
    S.pendVy = Math.min(S.pendVy, m.vy);
    if ((m.vyRaw || 0) > -0.8) { S.pend = false; impact = -S.pendVy; }
  }
  return cue.ownLanding ? 0 : Math.max(0, impact);
}

// One-off kicks the pose layer (main.js) hands in: `land` (impact speed, u/s, on the touchdown
// frame), `grounded`, `air`, `climbing`. Everything else the layer reads off the body's motion.
function secondary(entity, m, cue, dt) {
  const S = springsOf(m), P = SPRINGS;
  if (!(dt > 0)) return S;
  // the heading-frame velocity change this frame (acc * dt), which is what a lagging mass feels
  const dvF = m.accF * dt, dvS = m.accS * dt;
  const still = cue.climbing;
  // THE BODY'S OWN MOTION inside the group, too (the blended pose's body position, channel 0): an
  // attack lunges 0.45 u forward, an emote hops, the bound flies, all without the group moving, and
  // the audit named exactly that as the strapped-on read (2.7: "when the body lunges 0.45 u in an
  // attack ... the arms, the tail and the ears do not lag, overshoot or settle"). Its change of
  // velocity this frame kicks the same springs, at half the weight of the whole body's travel.
  const bv = m.ch && m.ch[0] ? m.ch[0].vel : null;
  let dvLF = 0, dvLY = 0;
  if (bv) {
    if (S.bv) { dvLF = clamp(bv[2] - S.bv[2], -2, 2); dvLY = clamp(bv[1] - S.bv[1], -2, 2); }
    S.bv = [bv[0], bv[1], bv[2]];
  }
  // TAIL: forward acceleration swings the tip back (negative pitch), a stop throws it forward over
  // the back; sideways acceleration (a turn at speed is centripetal) swings it out; the visual
  // turn's own angular acceleration leaves it behind.
  const yawV = m.visYaw.v;
  const dYawV = clamp(yawV - S.lastYawV, -40, 40);
  S.lastYawV = yawV;
  if (!still) {
    S.tp.v -= P.tail.accel * 10 * (dvF + 0.5 * dvLF + 0.5 * dvLY);
    S.ts.v -= P.tail.accel * 10 * dvS;
    S.ts.v += P.tail.turn * dYawV;
    S.arm.v += P.arm.accel * 10 * (dvF + 0.5 * dvLF + 0.5 * dvLY);
  }
  // ROOT pitch: lean INTO a start, rock back on a stop (then the overshoot is the settle). Grounded
  // only: in the air the jump and leap poses own the attitude.
  if (cue.grounded && !still) S.rp.v += P.pitch.accel * 10 * dvF;
  // THE SKID: a sharp reversal at speed (the local heading snaps with the stick; a remote's is
  // interpolated and never trips this) digs in: the body rocks back on its haunches, the tail flies
  // round, and a little dust kicks up while the visual turn whips the body about.
  if (cue.grounded && !still && Math.abs(m.yawJump) > 2.2 && m.speed > 4) {
    S.rp.v -= 3.2; S.ts.v += 3 * Math.sign(m.yawJump); S.jig.v -= 2;
    if (motionHooks.skid) motionHooks.skid(entity, clamp(m.speed / 11, 0.3, 1));
  }
  // A HIT or a scare puffs the tail (a render-only stamp net.js puts on the entity) and gives the
  // whole body a small start.
  if (entity.startledAt !== S.startle) {
    if (S.startle !== undefined) { S.puff = 1; S.tp.v += 2.5; S.jig.v -= 1.2; }
    S.startle = entity.startledAt;
  }
  // THE LANDING: the impact speed decides everything (Celeste scales its landing squash by it;
  // squirrels land forelimbs first and take the load in the forelimbs, audit 3.6). The trunk
  // squashes and rebounds (the jiggle spring), the body dips forward onto the forepaws (root
  // pitch), the tail whips down and back up, the forepaws brace out, and a dust puff goes up. It
  // is all additive over whatever pose the landing lands in (idle, or the run the player is
  // already in): nothing waits for it.
  const impact = landing(m, S, cue);
  // CHONK AS CHARACTER (subtle, same animations weighted differently): m.heavy is -1 at chonk 0,
  // 0 at 5, +1 at 10 (from bodyW). A heavier squirrel lands harder, holds its brace a little longer
  // and its belly jiggles a little longer and slower; a lighter one is springier.
  const H = m.heavy || 0;
  if (impact > 0.5) {
    const k = clamp(impact / LANDING.full, 0, 1.3) * (1 + CHONK.land * H);
    S.lastImpact = k;
    // A FOREPAWS-FIRST landing (cue.fore, 0..1: the leap's, main.js poses its sequence) already
    // plays the dip onto the forepaws, the brace and the squash in its own keys; these generic
    // kicks are for the hind-feet landing of a standing jump, so they give way by that weight.
    const f = clamp(cue.fore || 0, 0, 1);
    S.jig.v -= LANDING.squash * k * (1 - 0.35 * f);   // ...but keeps most of the jiggle: a soft, bouncy squash reads cute, a crushed one does not
    S.rp.v += LANDING.dip * k * (1 - f);
    S.tp.v -= LANDING.tail * k * (1 - 0.5 * f);
    S.arm.v += LANDING.arm * k * (1 - f);
    S.brace = Math.max(S.brace, Math.min(1, k) * (1 - f));
    if (k > 1.05) S.puff = Math.max(S.puff, (k - 1.05) * 3); // a big drop startles the tail too
    if (k > 0.3 && motionHooks.land) motionHooks.land(entity, k);
  }
  S.brace *= Math.pow(0.5, dt / (LANDING.braceHalflife * (1 + CHONK.recover * H)));
  S.puff *= Math.pow(0.5, dt / P.puff.halflife);
  springTo(S.tp, 0, P.tail.hz, P.tail.zeta, dt);
  springTo(S.ts, 0, P.tail.hz, P.tail.zeta, dt);
  springTo(S.arm, 0, P.arm.hz, P.arm.zeta, dt);
  springTo(S.jig, 0, P.jig.hz * (1 - CHONK.jigHz * H), P.jig.zeta * (1 - CHONK.jigDamp * H), dt);
  springTo(S.rp, 0, P.pitch.hz * (1 - CHONK.rootHz * H), P.pitch.zeta, dt);
  S.tp.x = clamp(S.tp.x, -P.tail.max, P.tail.max); S.ts.x = clamp(S.ts.x, -P.tail.max, P.tail.max);
  S.arm.x = clamp(S.arm.x, -P.arm.max, P.arm.max); S.jig.x = clamp(S.jig.x, -P.jig.max, P.jig.max);
  S.rp.x = clamp(S.rp.x, -P.pitch.max, P.pitch.max);
  return S;
}

export const TUCK_EASE = Object.freeze({ hz: 1.25, zeta: 0.75, out: 0.06, max: 1.04 });
export function tuckStep(m, want, dt, out = TUCK_EASE.out) {
  const s = m.tuck || (m.tuck = { x: 0, v: 0 });
  if (!(dt > 0)) return s.x;
  if (want > 0.001) springTo(s, want, TUCK_EASE.hz, TUCK_EASE.zeta, dt);
  else { s.x = damp(s.x, 0, out, dt); s.v = 0; }
  s.x = clamp(s.x, 0, TUCK_EASE.max);
  return s.x;
}
// THE STREAM (the animation lane; actors.js TAIL_STREAM): how far the tail is laid into the gallop's
// streaming arch. In fast (`in` half-life), because the root swings back to stream it the moment the body
// drops onto all fours, and a J laid back that far curls its tip up over the back; out a touch slower.
export const STREAM_EASE = Object.freeze({ in: 0.035, out: 0.07 });
// prefers-reduced-motion, read at use time like climbcue.js's (this module imports nothing): the stream's
// tip holds still under it instead of flexing with the stride.
let _rmq = null;
export function reducedMotion() {
  try {
    if (!_rmq && typeof globalThis.matchMedia === 'function') _rmq = globalThis.matchMedia('(prefers-reduced-motion: reduce)');
    return !!(_rmq && _rmq.matches);
  } catch { return false; }
}
export function streamStep(m, want, dt) {
  const s = m.stream || (m.stream = { x: 0 });
  if (!(dt > 0)) return s.x;
  s.x = clamp(damp(s.x, want, want > s.x ? STREAM_EASE.in : STREAM_EASE.out, dt), 0, 1.3); // (past 1: the bound curls the tip on down, armpose.js tail.bobCurl)
  return s.x;
}
export const FOUR_STOP = Object.freeze({ hold: 1.0, grace: 0.2, release: 0.16, cut: 0.05 });
export function fourStop(m, st) {
  const busy = st.moving || st.jumping || st.leaping || st.gliding || st.climbing || st.blocking || st.emoteKind
    || (st.attackAnimT !== undefined && st.attackAnimT < 1) || (st.abilityAnimT !== undefined && st.abilityAnimT < 1 && st.abilityKind);
  if (busy) { if (m.four) m.fourCut = m.t; m.four = null; return null; }
  if (!m.four && (m.galloping || m.t - (m.gallopOffT ?? -9) < FOUR_STOP.grace)) m.four = { t0: m.t };
  if (m.four && m.t - m.four.t0 >= FOUR_STOP.hold) { m.four = null; m.fourEnd = m.t; }
  return m.four;
}

export const GAIT_LEAN = Object.freeze({ hz: 2.5, zeta: 0.7, perAccel: 0.012, minSpeed: 1.5, max: { scamper: 0.19, gallop: 0.23 }, heavy: 0.3, stale: 0.1 });
export function gaitLean(m, galloping = false) {
  const L = GAIT_LEAN;
  let s = m.lean;
  if (!s || m.t - s.t > L.stale) s = m.lean = { x: 0, v: 0, t: m.t };
  const dt = m.t - s.t; s.t = m.t;
  const max = (galloping ? L.max.gallop : L.max.scamper) * (1 - L.heavy * Math.max(0, m.heavy || 0));
  const want = m.speed > L.minSpeed ? clamp(-L.perAccel * (m.accS || 0), -max, max) : 0;
  if (dt > 0) springTo(s, want, L.hz, L.zeta, dt);
  s.x = clamp(s.x, -max, max);
  return s.x;
}

// ---------------------------------------------------------------------------------------------
// 3. Ground contact: the body rides on whatever touches the floor
// ---------------------------------------------------------------------------------------------
// Every pose in main.js is authored as rotations about pivots that know nothing about the floor, and
// the rig's hind leg is one hip joint: pitch the body forward 25 degrees for a bound, or roll it for
// a dance, and a foot goes through the ground (the audit found ten poses 0.1 u or more under it,
// 4.3). A rigid body standing on the floor is CARRIED by its lowest contact, so on every grounded
// frame this finds the lowest point of the hind feet, the forepaws, the torso and the head (from a
// few dozen support points per mesh, the vertices extremal in 192 directions, precomputed once per
// mesh) and lifts the body root by however far that point is below the floor. A planted foot stays
// on the ground through a bound's stance, a lunge or a roll, and the body's height follows it.
// Blends and springs can never push the body under the floor either, because this runs last.
// The held weapon is not a support (test/gripposes.mjs owns the blade). The TAIL is not a support
// either (it swings through poses on purpose, and lifting a whole squirrel off its feet because its
// tail brushed the ground would be wrong), so it gets its own guard instead: if its lowest point is
// under the floor, the tail root pitches up just far enough to clear it. The tail is 30 to 38% of
// the squirrel's pixels (audit 1), and flips, flexes and sweeps used to lay it 0.3 to 0.8 u deep.
const CONTACT_DIRS = (() => {
  const d = [], n = 192;
  for (let i = 0; i < n; i++) { const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), t = i * 2.399963; d.push([Math.cos(t) * r, y, Math.sin(t) * r]); }
  return d;
})();
// Tolerances (u): how far below the floor a part may sit before it lifts the body. The torso is
// built to be cut by the floor at rest (actors.js, 0.02 to 0.04 below), and must keep that.
export const CONTACT = Object.freeze({ foot: 0.012, paw: 0.012, body: 0.05, tail: 0.03 });
// THE PRECOMPUTE IS AMORTIZED: scanning every vertex of a squirrel's meshes against 192 directions
// is ~20 ms, a hitch per squirrel when a zone full of NPCs loads. So each frame (by the caller's
// clock) spends at most SUPPORT_BUDGET vertex-direction tests across ALL squirrels, and a squirrel
// whose supports are not ready skips contact for that frame.
//
// EXACT, AND READY BEFORE IT IS NEEDED (sqwirl leap-glide lane: the three sinking frames the lane
// merge left in test/sqwirlfloor.mjs). Two faults, both in this precompute, neither in a pose:
//  1. A dense mesh used to be scanned at every Nth vertex, on the belief that it moved the extremes
//     "by less than a tuft". It moves them by up to a whole tuft: a tufted tail's tips are single
//     vertices, and every-6th-vertex missed the plume's by up to 0.071 u (the classic's by 0.066), so
//     the tail guard stopped short and a front flip laid the plume 0.077 u through the floor. The
//     meshes are flat-shaded (every corner stored once per face), so the scan now runs over the
//     UNIQUE corners, 2.4x to 6x fewer points and nothing lost, and a mesh too big for one frame's
//     budget is scanned in chunks over several frames instead of thinned.
//  2. The precompute only ever ran on a GROUNDED frame, so a squirrel whose first grounded frame was
//     a landing (a remote first seen in the air; every landing in the sheet harness) landed with no
//     contact at all until its supports were done. The body lane's rig split made that seven frames
//     (the head, the face and both paws became meshes of their own), and a chonk-10 glide landing
//     sank 0.092 u and a belly flop's hind feet 0.128 u through the floor. contact() now advances
//     the precompute on every frame, airborne or not, so the supports are ready before touchdown.
const _supportCache = new WeakMap(), _supportWork = new WeakMap();
const SUPPORT_BUDGET = 2e5;
let _budgetT = null, _budget = 0;
// The mesh's distinct corner positions (a flat-shaded mesh repeats each corner once per face).
// (`count`: a geometry may carry vertices past its body's own, the trunk's gliding membrane, which the
// geometry marks with userData.contactCount; the membrane stands on nothing, so only the body counts.)
function uniqueCorners(pos, count = pos.count) {
  const seen = new Set(), out = [];
  for (let i = 0; i < count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = Math.round(x * 1e5) + ',' + Math.round(y * 1e5) + ',' + Math.round(z * 1e5);
    if (!seen.has(k)) { seen.add(k); out.push(x, y, z); }
  }
  return new Float32Array(out);
}
// `now` is the caller's frame clock (the budget is per frame); undefined runs the whole scan at once.
function supportPoints(geometry, now) {
  const done = _supportCache.get(geometry);
  if (done) return done;
  const pos = geometry.attributes && geometry.attributes.position;
  if (!pos) return null;
  if (now !== undefined && now !== _budgetT) { _budgetT = now; _budget = SUPPORT_BUDGET; }
  let w = _supportWork.get(geometry);
  if (!w) {
    if (now !== undefined && _budget <= 0) return null;
    const u = uniqueCorners(pos, Math.min(pos.count, (geometry.userData && geometry.userData.contactCount) || pos.count));
    w = { u, n: u.length / 3, next: 0, best: new Float64Array(CONTACT_DIRS.length).fill(-Infinity), at: new Int32Array(CONTACT_DIRS.length) };
    _supportWork.set(geometry, w);
    if (now !== undefined) _budget -= pos.count * 30; // the dedupe costs about 30 direction tests a corner (measured)
  }
  const nd = CONTACT_DIRS.length;
  const end = now === undefined ? w.n : Math.min(w.n, w.next + Math.max(0, Math.floor(_budget / nd)));
  const u = w.u, best = w.best, at = w.at;
  for (let i = w.next; i < end; i++) {
    const x = u[i * 3], y = u[i * 3 + 1], z = u[i * 3 + 2];
    for (let k = 0; k < nd; k++) {
      const d = CONTACT_DIRS[k], dot = x * d[0] + y * d[1] + z * d[2];
      if (dot > best[k]) { best[k] = dot; at[k] = i; }
    }
  }
  if (now !== undefined) _budget -= (end - w.next) * nd;
  w.next = end;
  if (w.next < w.n) return null; // the rest on a later frame
  const idx = [...new Set(at)];
  const out = new Float32Array(idx.length * 3);
  idx.forEach((i, j) => { out[j * 3] = u[i * 3]; out[j * 3 + 1] = u[i * 3 + 1]; out[j * 3 + 2] = u[i * 3 + 2]; });
  _supportCache.set(geometry, out);
  _supportWork.delete(geometry);
  return out;
}
// The supports of a rig, found by walking it once: tagged hind legs and paws, and every mesh that
// hangs off the body without going through the tail, a limb or the gear (the torso, and the head
// once the body lane gives it its own node).
function contactParts(entity) {
  const parts = [];
  const skip = new Set([entity.tail, entity.armL, entity.armR, entity.legL, entity.legR, entity.gear].filter(Boolean));
  const add = (mesh, tol) => { if (mesh.geometry) parts.push({ mesh, pts: null, tol }); }; // points filled lazily, on budget
  const walk = (o) => { if (skip.has(o)) return; if (o.isMesh) add(o, CONTACT.body); for (const c of o.children) walk(c); };
  walk(entity.body);
  for (const leg of [entity.legL, entity.legR]) if (leg) leg.traverse((o) => { if (o.isMesh && o.userData.isHindLeg) add(o, CONTACT.foot); });
  for (const el of [entity.elbowL, entity.elbowR]) if (el) el.traverse((o) => { if (o.isMesh && o.userData.isPaw) add(o, CONTACT.paw); });
  return parts;
}
const wornBy = (entity, o) => { while (o && o !== entity.body) o = o.parent; return !!o; };
// Returns how far the body was lifted this frame (u). Grounded frames only: in the air, on the bark
// or in a glide the floor is somewhere else and nothing is standing on it. The supports' precompute
// advances on every frame, grounded or not (see above).
// `plant` (0..1, a landing sequence's): also LOWER a body whose lowest support floats above the
// floor, by that fraction, so a pose that is standing on its forepaws is standing on them exactly.
export function contact(entity, m, grounded, plant = 0) {
  m.lift = 0;
  if (!entity.group.updateMatrixWorld) return 0;
  if (m.cparts && !m.cparts.every((p) => wornBy(entity, p.mesh))) { m.cparts = null; m.cready = false; }
  if (!m.cparts) m.cparts = contactParts(entity);
  if (!m.cready) {
    let all = true;
    for (const p of m.cparts) if (!p.pts) { p.pts = supportPoints(p.mesh.geometry, m.t); if (!p.pts) all = false; }
    if (!all) return 0;
    m.cready = true;
  }
  // the tail guard's supports advance on the same budget every frame until done, but the body's contact
  // never waits on them (three shapes cost three times the J's alone; the guard just starts a few frames later)
  if (!m.tready && entity.tail && entity.tail.geometry) m.tready = !!tailSupports(entity.tail.geometry, m.t);
  if (!grounded) return 0;
  entity.group.updateMatrixWorld(true);
  const gy = entity.group.matrixWorld.elements[13];
  let low = Infinity;
  for (const p of m.cparts) {
    if (!p.mesh.visible || !p.pts.length) continue;
    const e = p.mesh.matrixWorld.elements, pts = p.pts;
    for (let i = 0; i < pts.length; i += 3) {
      const y = e[1] * pts[i] + e[5] * pts[i + 1] + e[9] * pts[i + 2] + e[13] - gy + p.tol;
      if (y < low) low = y;
    }
  }
  if (low < 0) { entity.body.position.y -= low; entity.body.updateMatrixWorld(true); m.lift = -low; }
  else if (plant > 0) {
    // the lowest support without its tolerance: plant it ON the floor, not the tolerance under it
    let top = Infinity;
    for (const p of m.cparts) {
      if (!p.mesh.visible || !p.pts.length || p.tol > CONTACT.paw) continue;
      const e = p.mesh.matrixWorld.elements, pts = p.pts;
      for (let i = 0; i < pts.length; i += 3) { const y = e[1] * pts[i] + e[5] * pts[i + 1] + e[9] * pts[i + 2] + e[13] - gy; if (y < top) top = y; }
    }
    // ...but never lower ANY support past its own tolerance doing it (the gallop lane: a body pitched
    // onto its forepaws carries its chest low, and planting a paw must not push the chest into the
    // floor; `low` is how far the nearest support, tolerance and all, still is above it)
    const lower = Math.min(top * clamp(plant, 0, 1), low);
    if (top > 0 && top < Infinity && lower > 0) { entity.body.position.y -= lower; entity.body.updateMatrixWorld(true); m.lift = -lower; }
  }
  tailClear(entity, m, gy);
  return m.lift;
}
const _tailSup = new WeakMap(), _tailWork = new WeakMap();
function tailSupports(geometry, now) {
  const done = _tailSup.get(geometry);
  if (done) return done;
  const pos = geometry.attributes && geometry.attributes.position;
  if (!pos) return null;
  const morphs = (geometry.morphAttributes && geometry.morphAttributes.position) || [];
  if (now !== undefined && now !== _budgetT) { _budgetT = now; _budget = SUPPORT_BUDGET; }
  let w = _tailWork.get(geometry);
  if (!w) {
    if (now !== undefined && _budget <= 0) return null;
    // the distinct corners, as indices (a flat-shaded corner repeats once per face, at one place in every shape)
    const seen = new Set(), idx = [];
    for (let i = 0; i < pos.count; i++) { const k = Math.round(pos.getX(i) * 1e5) + ',' + Math.round(pos.getY(i) * 1e5) + ',' + Math.round(pos.getZ(i) * 1e5); if (!seen.has(k)) { seen.add(k); idx.push(i); } }
    const S = 1 + morphs.length;
    w = { idx, S, next: 0, best: new Float64Array(S * CONTACT_DIRS.length).fill(-Infinity), at: new Int32Array(S * CONTACT_DIRS.length) };
    _tailWork.set(geometry, w);
    if (now !== undefined) _budget -= pos.count * 30;
  }
  const nd = CONTACT_DIRS.length, n = w.idx.length;
  const end = now === undefined ? n : Math.min(n, w.next + Math.max(0, Math.floor(_budget / (nd * w.S))));
  for (let j = w.next; j < end; j++) {
    const i = w.idx[j];
    for (let s = 0; s < w.S; s++) {
      const d = s ? morphs[s - 1] : null;
      const x = pos.getX(i) + (d ? d.getX(i) : 0), y = pos.getY(i) + (d ? d.getY(i) : 0), z = pos.getZ(i) + (d ? d.getZ(i) : 0);
      for (let k = 0; k < nd; k++) {
        const c = CONTACT_DIRS[k], dot = x * c[0] + y * c[1] + z * c[2], o = s * nd + k;
        if (dot > w.best[o]) { w.best[o] = dot; w.at[o] = i; }
      }
    }
  }
  if (now !== undefined) _budget -= (end - w.next) * nd * w.S;
  w.next = end;
  if (w.next < n) return null; // the rest on a later frame
  const out = Int32Array.from(new Set(w.at));
  _tailSup.set(geometry, out);
  _tailWork.delete(geometry);
  return out;
}
const _tq = [0, 0, 0, 1], _tr = [0, 0, 0, 1], _tx = [0, 0, 0, 1];
function tailLow(entity, idx, gy) {
  const tail = entity.tail;
  tail.updateMatrixWorld(true);
  const e = tail.matrixWorld.elements, pos = tail.geometry.attributes.position;
  const morphs = (tail.geometry.morphAttributes && tail.geometry.morphAttributes.position) || [], inf = tail.morphTargetInfluences || [];
  let low = Infinity;
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j];
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    for (let s = 0; s < morphs.length; s++) { const wgt = inf[s] || 0; if (wgt) { x += wgt * morphs[s].getX(i); y += wgt * morphs[s].getY(i); z += wgt * morphs[s].getZ(i); } }
    const wy = e[1] * x + e[5] * y + e[9] * z + e[13] - gy;
    if (wy < low) low = wy;
  }
  return low;
}
const TAIL_RISE = 0.09;
// Once more after a layer that moves the tail over the settled body (charm.js: its follow-through and its flicks).
export function guardTailFloor(entity, m) { if (m.grounded) tailClear(entity, m, entity.group.matrixWorld.elements[13]); }
function tailClear(entity, m, gy) {
  m.tailFix = 0;
  const tail = entity.tail;
  if (!tail || !tail.geometry) return;
  const pts = tailSupports(tail.geometry, m.t);
  if (!pts) return;
  let low = tailLow(entity, pts, gy);
  if (low >= -CONTACT.tail) return;
  readQ(tail.quaternion, _tq);
  const at = (a) => { qMul(qAxis(1, 0, 0, a, _tx), _tq, _tr); tail.quaternion.set(_tr[0], _tr[1], _tr[2], _tr[3]); return tailLow(entity, pts, gy); };
  let a = 0, best = 0, bestLow = low;
  for (let k = 0; k < 3 && low < -CONTACT.tail; k++) {
    const eps = 0.02;
    const d = (at(a + eps) - at(a - eps)) / (2 * eps);
    if (Math.abs(d) < 1e-3) break;
    a = clamp(a + (-CONTACT.tail * 0.5 - low) / d, -1, 1);
    low = at(a);
    if (low > bestLow) { best = a; bestLow = low; }
  }
  // keep the best correction found (the tail's root can be what is low, and no pitch of the tail
  // lifts its own root: then this changes nothing rather than swinging the tail the wrong way)
  const left = -CONTACT.tail - at(best);
  m.tailFix = best;
  // a full tail is deep through its root: what the pitch cannot clear, the root rises by (inside the rump, out of
  // sight; along the body's own up, so only while the body stands)
  const up = tail.parent ? tail.parent.matrixWorld.elements[5] : 1;
  if (left > 0 && up > 0.5) { tail.position.y += Math.min(TAIL_RISE, left / up); tail.updateMatrixWorld(true); }
}

// ---------------------------------------------------------------------------------------------
// 4. Touchdowns: what KIND of landing this is (sqwirl leap-glide lane)
// ---------------------------------------------------------------------------------------------
// The pose chain needs to know, on the frame a sqwirl lands and for the landing's few hundred ms
// after, how it came down: how fast across and how fast down (a leap lands forepaws first, a
// standing jump on its hind feet: armpose.js landingForeK decides by that ratio, not by a flag), and
// whether it was a glide (which lands on all four together). This remembers the last airborne
// frame's motion and, on the first grounded one, opens a landing record; main.js's poseSquirrel calls
// it first thing each frame (it runs before settlePose, so `m.key` is still last frame's branch).
// `foreK(hs, vs)` and `hindDelay(hs)` are passed in (armpose.js's), so this module imports nothing.
// Returns the open record, or null. Local and remote alike: every input is `st` or the body's motion.
export const LANDING_SEQ = Object.freeze({ window: 0.42 });
export function touchdownOf(m, st, foreK, hindDelay) {
  const T = m.td || (m.td = { air: false, hs: 0, vs: 0, glide: false, land: null });
  const air = !!(st.jumping || st.leaping || st.gliding) && !st.climbing;
  if (air) {
    T.air = true; T.hs = m.speed || 0; T.vs = st.gliding ? -1.4 : st.jumping ? (st.jumpVel || 0) : (m.vy || 0);
    T.glide = !!st.gliding; T.leap = !!st.leaping; T.land = null;
    return null;
  }
  if (T.air) {
    T.air = false;
    const flop = st.abilityKind && st.abilityAnimT !== undefined && st.abilityAnimT < 1;
    if (!st.climbing && !flop && !m.first) {
      const hs = T.hs, vs = Math.max(0, -T.vs);
      T.land = { t0: m.t, hs, vs, glide: T.glide, leap: !!T.leap, k: T.glide ? 0 : foreK(hs, vs), D: hindDelay(hs) };
    }
  }
  if (T.land && (m.t - T.land.t0 > LANDING_SEQ.window || st.climbing)) T.land = null;
  return T.land;
}

// ---------------------------------------------------------------------------------------------
// The epilogue: blended pose + secondary layers + root -> the nodes
// ---------------------------------------------------------------------------------------------
const _rootQ = [0, 0, 0, 1], _v0 = [0, 0, 0], _qa = [0, 0, 0, 1], _qb = [0, 0, 0, 1], _v4 = [0, 0, 0, 1], _d = [0, 0, 0];
export const ROOT_PITCH_LEVEL = [0.7, 1.2];   // rad off upright: the root pitch is whole below the first, gone past the second
// cue: { grounded, air, climbing } from the pose layer (see secondary()).
const ARM_FOLLOW_HL = 0.06;
export function settlePose(entity, m, key, halflife, cue = {}) {
  const same = m.key === key && !m.first;
  const nodes = blendPose(entity, m, key, halflife, !!cue.snap);
  const dt = m.dt;
  m.keyAge = same ? m.keyAge + dt : 0;
  const yawOff = turnOffset(m, dt);
  const S = secondary(entity, m, cue, dt);
  // THE SHOULDERS' FOLLOW-THROUGH is for free forelimbs: the gallop and the stop on all fours SOLVE theirs onto
  // the floor, and the spring rocked a planted paw off it (the bound's rise and fall kicks it hardest: the
  // stance lost a frame). Faded out over ARM_FOLLOW_HL as the body goes onto all fours, back as it stands up.
  m.armFollow = damp(m.armFollow ?? 1, key === 'gallop' || key === 'four' ? 0 : 1, ARM_FOLLOW_HL, dt);
  // the root: heading lag, then the pitch (about its side axis): q = yaw * pitch, in the group's frame
  // (the lean into a turn is the gait's own now: gaitLean, below)
  // A LEVEL BODY KEEPS ITS OWN ATTITUDE (the animation lane): the root pitch pivots the rigid body
  // about the ground under its rump, which is a lean for a body on its hind feet; a level body standing
  // on all four (the gallop) drives its forepaws 0.07-0.08 u into the floor with it (a 90 degree turn at
  // a gallop, measured), and the contact then lifts it off its hind feet. So the root pitch fades out as
  // the blended body levels (ROOT_PITCH_LEVEL, its pitch off upright): continuous through every
  // transition into and out of the gallop, because the body's pitch is.
  const bq = m.ch[1].out, upY = 1 - 2 * (bq[0] * bq[0] + bq[2] * bq[2]), upZ = 2 * (bq[1] * bq[2] + bq[3] * bq[0]);
  m.rpW = 1 - smoothstep(ROOT_PITCH_LEVEL[0], ROOT_PITCH_LEVEL[1], Math.atan2(upZ, upY));
  qAxis(0, 1, 0, yawOff, _qb);
  qMul(_qb, qAxis(1, 0, 0, S.rp.x * m.rpW, _qa), _rootQ);
  for (let i = 0; i < CHANNELS.length; i++) {
    const node = nodes[i];
    if (!node) continue;
    const c = m.ch[i];
    if (c.kind === 'q') {
      let q = c.out;
      if (i === 1) q = qMul(_rootQ, c.out, _qa);
      else if (i === 4) {
        // the tail's springs, in the BODY frame: pitch about the body's side axis, side swing about
        // the axis that moves the tip toward +X whatever way the tail currently points
        qRot(c.out, [0, 1, 0], _d);
        let ax = 0, ay = -_d[2], az = _d[1]; // d x (1,0,0)
        const n = Math.hypot(ay, az);
        if (n < 1e-3) { ay = 0; az = -1; } else { ay /= n; az /= n; }
        const bristle = S.puff * SPRINGS.puff.bristle * Math.sin(m.t * 47);
        qMul(qAxis(ax, ay, az, S.ts.x + bristle, _qb), c.out, _qa);
        q = qMul(qAxis(1, 0, 0, S.tp.x, _qb), _qa, _v4);
      } else if (i === 6 || i === 7) {
        // the shoulders' follow-through, and the landing brace: forepaws forward, down and apart
        const side = i === 7 ? 1 : -1, b = S.brace;
        qMul(qAxis(0, 0, 1, side * LANDING.braceSpread * b, _qb), c.out, _qa);
        q = qMul(qAxis(1, 0, 0, S.arm.x * m.armFollow - LANDING.braceArm * b, _qb), _qa, _v4);
      } else if ((i === 8 || i === 9) && S.brace > 0.001) q = qMul(qAxis(1, 0, 0, LANDING.braceElbow * S.brace, _qb), c.out, _qa);
      else if ((i === 10 || i === 11) && S.brace > 0.001) q = qMul(qAxis(0, 0, 1, (i === 11 ? 1 : -1) * LANDING.braceLeg * S.brace, _qb), c.out, _qa);
      node.quaternion.set(q[0], q[1], q[2], q[3]);
    } else if (c.kind === 'p') {
      if (i === 0) { qRot(_rootQ, c.out, _v0); node.position.set(_v0[0], _v0[1], _v0[2]); }
      else node.position.set(c.out[0], c.out[1], c.out[2]);
    } else if (i === 2) {
      // the trunk's jiggle: volume-preserving, along the body's own up axis
      const j = S.jig.x;
      node.scale.set(c.out[0] * (1 - 0.5 * j), c.out[1] * (1 + j), c.out[2] * (1 - 0.5 * j));
    } else if (i === 5) {
      const p = 1 + S.puff * SPRINGS.puff.scale;
      node.scale.set(c.out[0] * p, c.out[1] * p, c.out[2] * p);
    } else node.scale.set(c.out[0], c.out[1], c.out[2]);
  }
  // The body lane's trunk-follow (face.js followTrunk, passed in as cue.follow so this module still
  // imports nothing) moves the neck, shoulders, hips and tail root with the trunk scale written above.
  // Contact must measure THAT rig: measured on the rest seats, a squashed chonk-10 flop or glide
  // landing sank 0.09-0.13 u once updateFace re-seated them afterwards. followTrunk is safe to run
  // twice a frame (its tail guard un-applies a repeat), so updateFace's own call stays.
  if (cue.follow) cue.follow(entity);
  m.grounded = !!cue.grounded;
  contact(entity, m, m.grounded, cue.plant || 0);
  m.first = false;
  m.frames++;
}
