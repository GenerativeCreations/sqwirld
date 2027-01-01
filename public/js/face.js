// FACE, PAWS AND THE TRUNK FOLLOW: the per-frame layer that runs AFTER every pose.
//
// main.js animateSquirrel runs the pose chain (every branch of it) and then makes exactly ONE call
// into this module, updateFace(entity, st, t, sec), whatever branch posed the body. Everything
// here is layered on top of the pose the chain just wrote, and reads only `st` (the same object
// the pose read) and the entity: no wire field, no import of main.js.
//
// WHY ITS OWN MODULE, IMPORTING NOTHING. Same rationale as grip.js / armpose.js / restpose.js:
// main.js cannot be loaded by a Node test or by the still-capture harness
// (scripts/sqwirl-rig.mjs slices animateSquirrel out of main.js's source and re-hosts it with
// its imports), so anything the pose layer does has to live in a dependency-free module both can
// load. Nothing here may import anything, ever.
//
// THE CONTRACT with the pose chain (the motion lane codes against it):
//   entity.body   the root pose group. The rig never scales it.
//   entity.trunk  the torso mesh. Squash and stretch goes on trunk.scale.
//   entity.head   the neck pivot. updateFace owns head.rotation (look-at, rest carriage, flinch).
//   setPawPose(entity, side, pose, amount)   a per-frame REQUEST for a front-paw shape; see below.

// ---------------------------------------------------------------------------------------------
// THE TRUNK FOLLOW
// ---------------------------------------------------------------------------------------------
// Squash lives on the trunk now, and the limbs, the head and the tail are NOT its children (they
// would be sheared by it, which is the rubber-arm fault this split removes). So when the trunk is
// squashed to 0.8 tall, something has to bring the neck, the shoulders and the tail root DOWN
// with the torso's surface, or the head floats above a squashed body and the arms hang off its
// old outline. Scaling each attach point by the trunk's own scale is exact for a point on the
// trunk (the trunk scales about the body origin, which is the floor under the squirrel):
//   head, shoulders, tail root   follow on all three axes;
//   hips                         follow x and z only: they are 0.2 above the floor and carry the
//                                feet, and a hip pulled down by a squash would push the soles
//                                through the ground (a squash folds the legs, it does not sink them).
// With the trunk at scale 1 (the motion lane absent, or at rest) every write is its rest value.
// The shoulder's seat keeps what the pose slid it by (armpose.js setScapula, the gallop's scapula) on top
// of the rest seat scaled with the trunk. Safe to run twice a frame like the tail below: a repeat on a
// seat it wrote un-applies itself first, and a rig no pose chain resets (a creator preview) re-seats on
// the trunk's current scale the same way.
function seatArm(entity, g, s) {
  const r = g && g.userData.rest;
  if (!r) return;
  const p = g.position, last = g.userData._seat;
  if (last && p.x === last.x && p.y === last.y && p.z === last.z) p.set(last.rx, last.ry, last.rz);
  const rx = p.x, ry = p.y, rz = p.z;
  p.set(r.x * s.x + (rx - r.x), r.y * s.y + (ry - r.y), r.z * s.z + (rz - r.z));
  g.userData._seat = { x: p.x, y: p.y, z: p.z, rx, ry, rz };
}
export function followTrunk(entity) {
  const tr = entity && entity.trunk;
  if (!tr) return;
  const s = tr.scale;
  const seat = (g, ys) => {
    const r = g && g.userData.rest;
    if (r) g.position.set(r.x * s.x, r.y * (ys ? s.y : 1), r.z * s.z);
  };
  seat(entity.head, true);
  seatArm(entity, entity.armL, s); seatArm(entity, entity.armR, s);
  seat(entity.legL, false); seat(entity.legR, false);
  // The tail root is re-written by the pose chain every frame (its X-15 per-body reset, and the
  // nap curl moves it), so it is scaled from the value THIS frame's pose wrote. If a future pose
  // chain stops resetting it, the guard un-applies last frame's scale first instead of compounding.
  const tail = entity.tail;
  if (tail) {
    const p = tail.position, last = entity._tailSeat;
    if (last && p.x === last.x && p.y === last.y && p.z === last.z) p.set(p.x / last.sx, p.y / last.sy, p.z / last.sz);
    p.set(p.x * s.x, p.y * s.y, p.z * s.z);
    entity._tailSeat = { x: p.x, y: p.y, z: p.z, sx: s.x || 1, sy: s.y || 1, sz: s.z || 1 };
  }
}

// ---------------------------------------------------------------------------------------------
// FRONT PAW POSES (a per-frame request)
// ---------------------------------------------------------------------------------------------
// setPawPose(entity, side, pose, amount): ask for a front-paw shape THIS frame.
//   side    1 / 'R' / 'right' for the right paw, -1 / 'L' / 'left' for the left, anything else
//           (0, 'both', undefined) for both.
//   pose    'rest' | 'curl' | 'spread' | 'grip'.
//   amount  0..1, how far toward that shape (default 1). A landing brace passes a decaying amount.
// It is a REQUEST FOR THIS FRAME, the same idiom as every other pose write in animateSquirrel
// (everything resets each frame and each pose sets what it needs): call it on every frame you
// want the shape. updateFace eases the paw toward the latest request and, on a frame with no
// request, back to what the state calls for (gripping a held weapon, spread on bark and in the
// glide, loosely curled otherwise). Safe to call on any entity; a rig without paws ignores it.
const SIDES = { R: 1, right: 1, L: -1, left: -1 };
export function setPawPose(entity, side, pose, amount = 1) {
  if (!entity || typeof entity !== 'object') return;
  const req = entity._pawReq || (entity._pawReq = {});
  const sd = side === 1 || side === -1 ? side : SIDES[side] || 0;
  const a = Math.max(0, Math.min(1, Number.isFinite(+amount) ? +amount : 1));
  if (sd >= 0) req.R = { pose, a };
  if (sd <= 0) req.L = { pose, a };
}

// setHeadAim(entity, down, amount): ask for the head to face `down` radians below LEVEL (0 looks
// straight ahead, + looks down toward the ground ahead) THIS frame, whatever the body's own pitch
// (sqwirl leap-glide lane). The leap's reach looks at its landing spot and a glider looks where it is
// going: in both the body is pitched near-level and the head, sat on top of it, would otherwise look
// straight down (Fukushima et al. 2021: a squirrel in the air steadies its head on the landing site
// first). Same per-frame idiom as setPawPose; updateLivingFace turns it into a neck pitch against
// the body's current orientation and eases it with the head's own half-life.
// (The cuteness pass: a second request in the same frame LAYERS over the first by its amount, the way
// blendBodyPose layers a landing over the gait, so a landing's aim fading out hands back to the run's.)
// `up` (the animation lane): how far back this request may carry the neck, when it is not HEAD_AIM.up
// (the level gallop's spine is pitched 1.5 rad, so its face needs the neck back ~1.4 to look ahead).
export function setHeadAim(entity, down = 0, amount = 1, up = HEAD_AIM.up) {
  if (!entity || typeof entity !== 'object') return;
  const a = Math.max(0, Math.min(1, Number.isFinite(+amount) ? +amount : 1));
  const d = Number.isFinite(+down) ? +down : 0;
  const u = Number.isFinite(+up) ? +up : HEAD_AIM.up;
  const prev = entity._headAim;
  entity._headAim = prev && prev.a > 0 ? { down: prev.down + (d - prev.down) * a, a: prev.a + (1 - prev.a) * a, up: prev.up + (u - prev.up) * a } : { down: d, a, up: u };
}
// How far the neck may carry it: up over the shoulders (a level body's head must come back ~1 rad to
// face forward) but never so far that the skull rolls back into the trunk. (A request may carry its
// own `up`: the gallop's level body asks for GAIT_HEAD.up; at that pitch the skull comes up over the
// neck, clear of a trunk that lies behind it.)
export const HEAD_AIM = Object.freeze({ up: -1.3, down: 0.45 });

// ---------------------------------------------------------------------------------------------
// THE ONE HOOK
// ---------------------------------------------------------------------------------------------
// `sec` is the frame's real wall-clock seconds (main.js frameSec), NOT the per-entity `t`: remotes,
// companions and NPCs pass their own animation phase as `t`, and a blink or an ease timed on that
// would run at another rate on everyone else's screen (the same trap the nap curl documents).
// Each entity derives its own dt from `sec`, clamped, exactly like restpose.js stepCurlEase, so a
// squirrel that was not animated for a while (off-screen, a paused tab) resumes without a lurch.
export function updateFace(entity, st, t, sec) {
  if (!entity) return;
  const last = entity._faceSec;
  entity._faceSec = sec;
  const dt = last === undefined ? 0 : Math.min(0.1, Math.max(0, sec - last));
  st = st || {};
  followTrunk(entity);
  updatePaws(entity, st, dt);
  entity._pawReq = null; // requests are per frame (see setPawPose)
  if (entity.faceMesh && entity.head) updateLivingFace(entity, st, sec, dt);
  entity._headAim = null; // per frame too (see setHeadAim)
  if (entity.contactShadow) updateContactShadow(entity, st, dt);
  return dt;
}

// THE CONTACT SHADOW sits on the ground under a sqwirl, so it shrinks away while the sqwirl is off
// the ground: jumping, leaping, gliding, climbing (from `st`), or rising or falling faster than a
// walk up a ramp (a remote player's standing jump carries no airborne field, but its height moves).
function updateContactShadow(entity, st, dt) {
  const cs = entity.contactShadow, g = entity.group;
  const S = entity._contact || (entity._contact = { k: 1, y: null, base: cs.scale.clone() });
  let airborne = !!(st.jumping || st.leaping || st.gliding || st.climbing);
  if (g && S.y !== null && dt > 0 && Math.abs(g.position.y - S.y) / dt > 1.5) airborne = true;
  if (g) S.y = g.position.y;
  S.k += ((airborne ? 0 : 1) - S.k) * approach(dt, 0.05);
  cs.visible = S.k > 0.02;
  cs.scale.set(S.base.x * S.k, 1, S.base.z * S.k);
}

// Frame-rate independent approach (Holden): the fraction of the gap closed in dt for a half-life.
export const approach = (dt, halfLife) => (halfLife > 0 ? 1 - Math.pow(2, -dt / halfLife) : 1);

// ---------------------------------------------------------------------------------------------
// THE PAWS
// ---------------------------------------------------------------------------------------------
// Each front paw is one mesh with three morph shapes over its curled rest (actors.js makePaw):
// spread, grip, curl. This decides a TARGET per paw from the state (or a setPawPose request) and
// eases the weights toward it with a short half-life, so a paw closes on a drawn weapon or opens
// for the bark over ~0.1 s rather than snapping between shapes.
//
// THE STATE DEFAULTS, and why each:
//   a held weapon          the right paw GRIPS it (and only while it is in the paw: strapped for the
//                          climb or thrown mid-boomerang, the paw lets go)
//   climbing               both paws SPREAD on the bark, claws in
//   gliding                both SPREAD: the wrists are the membrane's front corners
//   an unarmed attack      the swiping paw SPREADS, claws out
//   a guard (unarmed)      both CURL into fists
//   emotes                 a small table (a wave is an open paw, a flex a fist, sleep tucks them)
//   otherwise              the loosely curled rest (all weights 0)
const PAW_HALF_LIFE = 0.035; // s: a quarter of the way in 15 ms, 90% in ~0.12 s
const SHAPES = { rest: null, spread: 'spread', grip: 'grip', curl: 'curl' };
const EMOTE_PAWS = {
  wave: { R: 'spread' }, highfive: { R: 'spread' }, airfive: { R: 'spread', L: 'spread' }, cheer: { R: 'spread', L: 'spread' },
  joy: { R: 'spread', L: 'spread' }, shrug: { R: 'spread', L: 'spread' }, flex: { R: 'curl', L: 'curl' },
  point: { R: 'curl' }, pointright: { R: 'curl' }, pointleft: { L: 'curl' }, pointfront: { R: 'curl' }, pointback: { R: 'curl' },
  facerub: { R: 'curl', L: 'curl' }, earscratch: { R: 'curl' }, sleep: { R: 'curl', L: 'curl' }, curlnap: { R: 'curl', L: 'curl' },
};
function autoPaw(entity, st, side) {
  const w = entity.weaponMesh;
  const held = w && !w.userData.stowed && w.visible !== false && (w.userData.heldSide || 1) === side;
  if (held || (entity.handFit && entity.handFit.side === side)) return 'grip';
  if (st.climbing || st.gliding) return 'spread';
  if (st.emoteKind) return (EMOTE_PAWS[st.emoteKind] || {})[side > 0 ? 'R' : 'L'] || 'rest';
  if (st.blocking) return 'curl';
  if (side > 0 && st.attackAnimT !== undefined && st.attackAnimT < 1) return 'spread';
  return 'rest';
}
function updatePaws(entity, st, dt) {
  const k = approach(dt, PAW_HALF_LIFE);
  for (const side of [1, -1]) {
    const paw = side > 0 ? entity.pawR : entity.pawL;
    if (!paw || !paw.morphTargetInfluences) continue;
    const dict = paw.morphTargetDictionary, inf = paw.morphTargetInfluences;
    const auto = autoPaw(entity, st, side);
    const req = entity._pawReq && entity._pawReq[side > 0 ? 'R' : 'L'];
    // a grip is two shapes, a slim handle's and a fat one's, mixed by the handle in it (stamped by actors.js applyGear)
    const wide = entity.weaponMesh?.userData.wide ?? entity.handFit?.wide ?? 0.5;
    for (const name of ['spread', 'grip', 'gripWide', 'curl']) {
      const i = dict[name];
      if (i === undefined) continue;
      const of = name === 'gripWide' ? 'grip' : name, part = name === 'gripWide' ? wide : name === 'grip' ? 1 - wide : 1;
      let want = SHAPES[auto] === of ? part : 0;
      // a request blends FROM the state default toward its shape by its amount
      if (req && req.pose in SHAPES) want += ((SHAPES[req.pose] === of ? part : 0) - want) * req.a;
      inf[i] += (want - inf[i]) * k;
    }
  }
}

export const CHEEK = Object.freeze({
  upW: 15, upZeta: 0.45,  // the rise: a spring, underdamped (a ~20% overshoot, then the settle)
  downW: 6,               // the deflate: critically damped, most of it in ~0.5 s
  chewS: 0.62, chewHz: 3.4, chewAmp: 0.2, chewNod: 0.06, // the chew: its length, pulses per pouch per second, weight and neck-dip amplitudes
  puff: 0.4, cap: 1.12,   // the determined face's puff (weight added at full focus) and the most any pouch weight reaches
});
// look.cheeks (0..10; absent or junk is the RESTING cheeks, exactly as createSquirrel reads it: this
// module imports nothing, so REST_FILL restates shared/cheekcargo.js CHEEK_REST / 10, and
// test/sqwirlcheeks.mjs pins the two equal) -> the fill
export const REST_FILL = 0.2;
export function cheekWeight(cheeks) {
  const n = +cheeks; // the same coercion as createSquirrel's and the server's: only absent or junk is the rest
  return Number.isFinite(n) ? Math.min(10, Math.max(0, n)) / 10 : REST_FILL;
}
function cheekState(entity) {
  if (entity._cheek) return entity._cheek;
  const m = entity.headMesh, d = m.morphTargetDictionary, inf = m.morphTargetInfluences;
  const w = Math.max(inf[d.cheekL] || 0, inf[d.cheekR] || 0); // as built
  return (entity._cheek = { to: w, fill: w, v: 0, chewT: -1 });
}
const hasPouch = (entity) => {
  const m = entity && entity.headMesh, d = m && m.morphTargetDictionary;
  return !!(d && d.cheekL !== undefined && d.cheekR !== undefined && m.morphTargetInfluences);
};
// Ask for a new cheek fill (look.cheeks, 0..10). Returns false when this entity has no pouch morph
// (a rig from before the cheeks lane), so the caller can fall back to a rebuild.
// A TREE SQUIRREL (entity.form 'tree', the tree-look lane) has no pouch to fill: the same call asks for its
// acorn instead, held at the top level only (see THE ACORN IN THE TEETH below).
export function setCheeks(entity, cheeks) {
  if (isTree(entity)) return setAcorn(entity, cheekWeight(cheeks) >= ACORN_FILL);
  if (!hasPouch(entity)) return false;
  const C = cheekState(entity), to = cheekWeight(cheeks);
  if (to > C.to + 1e-6) C.chewT = 0; // a rise: chew and settle
  C.to = to;
  return true;
}
// The chew's per-pouch pulse (L and R in turn) and its neck dip, t seconds in.
export function chewAt(t) {
  if (!(t >= 0) || t > CHEEK.chewS) return { L: 0, R: 0, nod: 0 };
  const env = Math.sin(Math.PI * t / CHEEK.chewS), ph = 2 * Math.PI * CHEEK.chewHz * t;
  return { L: CHEEK.chewAmp * env * Math.sin(ph), R: -CHEEK.chewAmp * env * Math.sin(ph), nod: CHEEK.chewNod * env * Math.abs(Math.sin(ph)) };
}
function updateCheeks(entity, dt, focus) {
  if (isTree(entity)) return updateAcorn(entity, dt);
  if (!hasPouch(entity)) return 0;
  const C = cheekState(entity);
  const n = Math.max(1, Math.ceil(dt * 120)); // substeps: the spring is stiff
  for (let i = 0; i < n; i++) {
    const h = dt / n;
    const up = C.chewT >= 0 || C.to > C.fill;
    const w = up ? CHEEK.upW : CHEEK.downW, z = up ? CHEEK.upZeta : 1;
    C.v += (w * w * (C.to - C.fill) - 2 * z * w * C.v) * h;
    C.fill += C.v * h;
  }
  if (Math.abs(C.to - C.fill) < 1e-4 && Math.abs(C.v) < 1e-3) { C.fill = C.to; C.v = 0; }
  const ch = chewAt(C.chewT);
  if (C.chewT >= 0) { C.chewT += dt; if (C.chewT > CHEEK.chewS) C.chewT = -1; }
  const puff = CHEEK.puff * Math.max(0, focus || 0);
  const m = entity.headMesh, d = m.morphTargetDictionary, inf = m.morphTargetInfluences;
  inf[d.cheekL] = Math.max(0, Math.min(CHEEK.cap, C.fill + puff + ch.L));
  inf[d.cheekR] = Math.max(0, Math.min(CHEEK.cap, C.fill + puff + ch.R));
  return ch.nod;
}

export const ACORN_FILL = 1; // the pouch weight (cheeks / 10) of the top cargo level: cheeks 10
export const ACORN = Object.freeze({
  pickS: 0.46,  // the whole pick-up: the dip down and the lift back
  grab: 0.16,   // the bottom of the dip, when the acorn arrives in the teeth
  nod: 0.2,     // how far the head dips (rad, nose down) to take it
});
const isTree = (entity) => !!entity && entity.form === 'tree';
const hasAcorn = (entity) => {
  const m = entity && entity.faceMesh, d = m && m.morphTargetDictionary;
  return !!(d && d.acorn !== undefined && m.morphTargetInfluences);
};
function acornState(entity) {
  if (entity._acorn) return entity._acorn;
  const m = entity.faceMesh, w = m.morphTargetInfluences[m.morphTargetDictionary.acorn] || 0; // as built
  return (entity._acorn = { to: w, fill: w, v: 0, pickT: -1, rise: false });
}
// Ask for the acorn (true) or none (false). Returns false when this entity's face has no acorn (a ground
// squirrel, or a rig from before this lane), so the caller can fall back to a rebuild.
export function setAcorn(entity, on) {
  if (!hasAcorn(entity)) return false;
  const A = acornState(entity), to = on ? 1 : 0;
  if (to > A.to) { A.pickT = 0; A.rise = true; } // a pick-up: dip, take it, lift (and spring, overshoot and all)
  else if (to < A.to) { A.pickT = -1; A.rise = false; } // put away: the soft deflate
  A.to = to;
  return true;
}
// The pick-up's neck dip, t seconds in: down to ACORN.nod at the grab, a quick ease; back up more slowly.
export function pickNodAt(t) {
  if (!(t >= 0) || t > ACORN.pickS) return 0;
  if (t < ACORN.grab) return ACORN.nod * Math.sin(0.5 * Math.PI * t / ACORN.grab);
  const u = (t - ACORN.grab) / (ACORN.pickS - ACORN.grab);
  return ACORN.nod * 0.5 * (1 + Math.cos(Math.PI * u));
}
function updateAcorn(entity, dt) {
  if (hasPouch(entity)) { // the lean face, every frame
    const m = entity.headMesh, d = m.morphTargetDictionary, inf = m.morphTargetInfluences;
    inf[d.cheekL] = 0; inf[d.cheekR] = 0;
  }
  if (!hasAcorn(entity)) return 0;
  const A = acornState(entity);
  const nod = pickNodAt(A.pickT);
  // until the grab the acorn is not in the teeth yet: the spring holds at 0 while the head goes down for it
  const want = A.pickT >= 0 && A.pickT < ACORN.grab ? 0 : A.to;
  if (A.pickT >= 0) { A.pickT += dt; if (A.pickT > ACORN.pickS) A.pickT = -1; }
  const n = Math.max(1, Math.ceil(dt * 120)); // substeps: the spring is stiff (the pouch's own, CHEEK)
  for (let i = 0; i < n; i++) {
    const h = dt / n;
    const w = A.rise ? CHEEK.upW : CHEEK.downW, z = A.rise ? CHEEK.upZeta : 1;
    A.v += (w * w * (want - A.fill) - 2 * z * w * A.v) * h;
    A.fill += A.v * h;
  }
  if (A.pickT < 0 && Math.abs(want - A.fill) < 1e-4 && Math.abs(A.v) < 1e-3) { A.fill = want; A.v = 0; A.rise = false; }
  const m = entity.faceMesh;
  m.morphTargetInfluences[m.morphTargetDictionary.acorn] = Math.max(0, Math.min(CHEEK.cap, A.fill));
  return nod;
}

// ---------------------------------------------------------------------------------------------
// THE LIVING FACE (blink, look-at, expression, ear follow-through)
// ---------------------------------------------------------------------------------------------
// Everything below writes three things and nothing else: entity.head.rotation (the neck), the face
// mesh's morph weights (actors.js createSquirrel, THE FACE MESH: blink, happy, focus, earL, earR,
// glance, and a tree squirrel's acorn), and the head mesh's two pouch weights (THE CHEEK POUCHES above). The head's rest carriage
// is baked into its geometry, so rotation 0 is the rest.
//
// EVENTS. A few things the face reacts to are moments, not states: a hit, a pickup, a level, a
// quest turned in, an enemy locking on. net.js stamps them on the entity they happened to with
// faceEvent() as it handles the events it already receives (no wire change), for remote sqwirls as
// much as for the local one wherever the event names them.
export function faceEvent(entity, kind, data) {
  if (!entity || typeof entity !== 'object') return;
  const now = typeof performance !== 'undefined' ? performance.now() / 1000 : 0;
  (entity._faceEv || (entity._faceEv = {}))[kind] = { at: now, data };
}
// LOOK-AT needs the world (who is near this sqwirl), which this module cannot import. main.js
// registers one function, (entity) -> a live position ({x, y, z}, e.g. another entity's
// group.position) or null; it is asked at most ~4 times a second per sqwirl, staggered, and the
// position it returns is tracked every frame in between.
let lookProvider = null;
export function setLookProvider(fn) { lookProvider = typeof fn === 'function' ? fn : null; }

// A per-sqwirl random stream (mulberry32), seeded from a counter, so no two sqwirls blink or glance
// in step, yet a run that builds its sqwirls in the same order (the sheet renderer) repeats exactly.
let seedCounter = 0x51a7;
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function faceState(entity) {
  if (entity._face) return entity._face;
  const r = rng(Math.imul(++seedCounter, 2654435761));
  return (entity._face = {
    r, nextBlink: 0.6 + r() * 3.2, blinkT: -1,
    yaw: 0, pitch: 0, roll: 0, glance: 0, aimW: 0, aimDown: 0,
    target: null, rethink: r() * 0.25, idle: { yaw: 0, pitch: 0, until: 0, next: 1.5 + r() * 3 },
    expr: { blink: 0, happy: 0, focus: 0 },
    ear: { L: 0, R: 0, vL: 0, vR: 0 }, twitch: 3 + r() * 6,
    lastPos: null, lastVel: 0, lastYaw: null,
  });
}
const BLINK_S = 0.15;                  // one blink, closed and open again
export const EAR_FOCUS = 0.22;         // how far forward (and up) the ears come at a full determined face
const HEAD_HALF_LIFE = 0.11, EYE_HALF_LIFE = 0.035, EXPR_HALF_LIFE = 0.06;
const LOOK_YAW_MAX = 0.9, LOOK_PITCH_UP = 0.32, LOOK_PITCH_DOWN = 0.28;
const HAPPY_EMOTES = new Set(['cheer', 'joy', 'dance', 'dance2', 'dance3', 'highfive', 'airfive', 'wave', 'tailfluff', 'frontflip', 'backflip', 'sideflip']);
const SHUT_EMOTES = new Set(['sleep', 'curlnap']);                       // eyes closed
const SOFT_EMOTES = new Set(['bow', 'facerub', 'earscratch']);           // eyes mostly closed
const HEAD_BUSY_EMOTES = new Set(['lookabout', 'earscratch', 'facerub', 'sleep', 'curlnap', 'bow', 'frontflip', 'backflip', 'sideflip', 'dance', 'dance2', 'dance3']);
const since = (ev, k, now) => (ev && ev[k] ? now - ev[k].at : Infinity);
function blinkCurve(t) { // 0 -> 1 -> 0 over BLINK_S: shut fast, hold a beat, open a little slower
  if (t < 0 || t > BLINK_S) return 0;
  if (t < 0.05) return t / 0.05;
  if (t < 0.075) return 1;
  return 1 - (t - 0.075) / (BLINK_S - 0.075);
}

function updateLivingFace(entity, st, sec, dt) {
  const S = faceState(entity), r = S.r;
  const ev = entity._faceEv;
  const now = sec; // faceEvent stamps performance.now() seconds, the same clock main.js publishes as frameSec
  const emote = st.emoteKind || null;
  const sleeping = SHUT_EMOTES.has(emote);
  const hurtAge = since(ev, 'hurt', now), happyAge = since(ev, 'happy', now);
  const hurt = hurtAge < 0.55 ? 1 - hurtAge / 0.55 : 0;                   // a wince that fades over ~half a second
  const happy = (happyAge < 1.2 || HAPPY_EMOTES.has(emote)) && !hurt ? 1 : 0;
  const acting = (st.attackAnimT !== undefined && st.attackAnimT < 1) || (st.abilityAnimT !== undefined && st.abilityAnimT < 1 && st.abilityKind);
  const focus = hurt ? 0.55 : acting || st.blocking ? 0.85 : st.gliding ? 0.55 : st.climbing || st.leaping ? 0.35 : st.fight ? 0.7 : 0;

  // ---- EXPRESSION ----
  const kx = approach(dt, EXPR_HALF_LIFE);
  // the FIRST blow shuts the eyes; the ones that follow close behind it are taken with them open and the brow down.
  // (Something biting twice a second kept them shut for the whole fight.)
  const hurtAt = hurt ? now - hurtAge : 0;
  if (hurt && Math.abs(hurtAt - (S.hurtAt ?? -99)) > 0.02) { S.winces = hurtAt - (S.hurtAt ?? -99) > 2.5; S.hurtAt = hurtAt; }
  const wince = hurt && S.winces;
  const wantShut = sleeping ? 1 : SOFT_EMOTES.has(emote) ? 0.8 : wince ? 0.85 * Math.min(1, hurt * 2) : 0;
  S.expr.blink += (wantShut - S.expr.blink) * kx;
  S.expr.happy += (happy * (1 - Math.min(1, S.expr.blink * 1.5)) - S.expr.happy) * kx;
  S.expr.focus += (focus * (1 - S.expr.happy) - S.expr.focus) * kx;

  // ---- BLINK: an irregular rhythm, now and then a double ----
  let blink = 0;
  if (!sleeping) {
    S.nextBlink -= dt;
    if (S.nextBlink <= 0 && S.blinkT < 0) { S.blinkT = 0; S.nextBlink = r() < 0.14 ? 0.24 : 1.8 + r() * 4.2; }
    if (S.blinkT >= 0) { blink = blinkCurve(S.blinkT); S.blinkT += dt; if (S.blinkT > BLINK_S) S.blinkT = -1; }
  }

  // ---- LOOK-AT ----
  const g = entity.group;
  const headFree = !sleeping && !st.climbing && !st.gliding && !st.leaping && !HEAD_BUSY_EMOTES.has(emote);
  S.rethink -= dt;
  if (S.rethink <= 0) {
    S.rethink = 0.22 + r() * 0.12;
    S.target = headFree && lookProvider && g ? lookProvider(entity) : null;
  }
  let wantYaw = 0, wantPitch = 0;
  if (headFree && S.target && g) {
    const gp = g.position, th = g.rotation.y;
    const dx = S.target.x - gp.x, dz = S.target.z - gp.z, dy = (S.target.y || gp.y) + 0.5 - (gp.y + 0.95);
    const lx = dx * Math.cos(th) - dz * Math.sin(th), lz = dx * Math.sin(th) + dz * Math.cos(th);
    const yaw = Math.atan2(lx, lz);
    if (Math.abs(yaw) < 2.3) { // behind the shoulder: the eyes can try, the neck does not
      wantYaw = Math.max(-LOOK_YAW_MAX, Math.min(LOOK_YAW_MAX, yaw));
      wantPitch = Math.max(-LOOK_PITCH_UP, Math.min(LOOK_PITCH_DOWN, -Math.atan2(dy, Math.hypot(lx, lz))));
    }
  } else if (headFree) {
    // nothing to look at: the freeze-and-scan of a squirrel at rest, a glance now and then
    const I = S.idle;
    I.next -= dt;
    if (I.next <= 0) { I.yaw = (r() * 2 - 1) * 0.5; I.pitch = (r() * 2 - 1) * 0.12; I.until = 0.6 + r() * 1.2; I.next = 2.5 + r() * 4; }
    if (I.until > 0) { I.until -= dt; wantYaw = I.yaw; wantPitch = I.pitch; }
  }
  // A HEAD AIM (setHeadAim) overrides the look: the neck pitch that turns the face to `down` below
  // level, given where the body's pose has pointed the face (its +Z, rotated by the body).
  // THE CUTENESS PASS: the aim is eased in the WORLD, and the body's own pitch is taken out of it
  // afresh every frame, the way an animal's neck steadies its head. It used to be eased as a NECK
  // angle, so a body pitching fast under it (the bound's 0.2-0.4 rad nod, 4-5 times a second at a
  // sprint) left the head lagging a half-life behind, and a head that has to be held up through the
  // nod could not be: the sprint drove the nose down toward the ground on every stride.
  const aim = entity._headAim;
  const aw = aim && aim.a > 0 ? aim.a : 0;
  const kh = approach(dt, HEAD_HALF_LIFE);
  if (aw > 0) S.aimDown = S.aimW < 1e-3 ? aim.down : S.aimDown + (aim.down - S.aimDown) * kh;
  S.aimW += (aw - S.aimW) * kh;
  if (aw > 0) wantYaw += (0 - wantYaw) * aw;
  const prevYaw = S.yaw;
  S.yaw += (wantYaw - S.yaw) * kh;
  S.pitch += (wantPitch - S.pitch) * kh;
  let neck = S.pitch;
  if (S.aimW > 1e-4 && entity.body) {
    const q = entity.body.quaternion;
    // the body's +Z (the face's rest direction) in the group frame: the third column of q's matrix
    const fx = 2 * (q.x * q.z + q.w * q.y), fy = 2 * (q.y * q.z - q.w * q.x), fz = 1 - 2 * (q.x * q.x + q.y * q.y);
    const bodyDown = Math.atan2(-fy, Math.hypot(fx, fz) || 1e-6);
    const h = Math.max(Number.isFinite(aim && aim.up) ? aim.up : HEAD_AIM.up, Math.min(HEAD_AIM.down, S.aimDown - bodyDown));
    neck += (h - neck) * Math.min(1, S.aimW);
  }
  // the eyes LEAD: they jump toward where the head is going and settle back as the head arrives
  const wantGlance = Math.max(-1, Math.min(1, (wantYaw - S.yaw) / 0.45));
  S.glance += (wantGlance - S.glance) * approach(dt, EYE_HALF_LIFE);
  // a flinch ducks the head and turns it a little away; a happy moment cocks it
  S.roll += ((happy ? 0.14 : 0) - S.roll) * kx;
  // the pouches (the fill, the chew and the determined face's puff), and the chew's little neck dip
  const chewNod = updateCheeks(entity, dt, S.expr.focus);
  entity.head.rotation.set(neck + (entity.napNod || 0) + 0.22 * hurt * hurt + chewNod, S.yaw - 0.12 * hurt, S.roll);

  // ---- EARS: a damped spring with follow-through ----
  // Movement in this game changes speed and heading in a frame, so the ears are driven by IMPULSES
  // (a kick to their velocity proportional to the change), not by an acceleration term: the sum of
  // the kicks over a speed-up is the same at any frame rate, and it is what a real ear does when the
  // head under it lurches. Speeding up sweeps both back; stopping tips them forward; a turn of the
  // head or the body swings them apart. Then an underdamped spring pulls them home past the rest
  // and back (the overshoot is the follow-through).
  if (g) {
    const p = g.position;
    let speed = S.lastVel;
    if (S.lastPos && dt > 0) speed = Math.min(20, Math.hypot(p.x - S.lastPos.x, p.z - S.lastPos.z) / dt); // clamp: a teleport is not a sprint
    const dSpeed = Math.max(-12, Math.min(12, speed - S.lastVel));
    let dTurn = 0;
    if (S.lastYaw !== null) { dTurn = g.rotation.y - S.lastYaw; while (dTurn > Math.PI) dTurn -= 2 * Math.PI; while (dTurn < -Math.PI) dTurn += 2 * Math.PI; }
    dTurn = Math.max(-1, Math.min(1, dTurn)) + (S.yaw - prevYaw);
    S.ear.vL += 0.6 * dSpeed - 3 * dTurn;
    S.ear.vR += 0.6 * dSpeed + 3 * dTurn;
    S.lastPos = { x: p.x, z: p.z }; S.lastVel = speed; S.lastYaw = g.rotation.y;
  }
  // (the cuteness pass: a determined sqwirl's ears come UP and a touch forward, keen, instead of pinning
  // back, which is the flattened-ears threat face of every mammal and half of why focus read grumpy)
  const earBase = hurt ? 1 : st.gliding || st.leaping ? 0.9 : -EAR_FOCUS * S.expr.focus + S.expr.happy * 0.25 - (S.target ? 0.22 : 0);
  S.twitch -= dt;
  if (S.twitch <= 0) { S.twitch = 3.5 + r() * 6.5; if (r() < 0.5) S.ear.vL += 7; else S.ear.vR += 7; } // a lone ear flick now and then
  const K = 170, C = 2 * Math.sqrt(K) * 0.38;                          // underdamped: a little overshoot and settle
  const n = Math.max(1, Math.ceil(dt * 120));                           // substeps keep the spring stable at 30 fps
  for (let i = 0; i < n; i++) {
    const h = dt / n;
    const aL = K * (earBase - S.ear.L) - C * S.ear.vL;
    const aR = K * (earBase - S.ear.R) - C * S.ear.vR;
    S.ear.vL += aL * h; S.ear.vR += aR * h;
    S.ear.L += S.ear.vL * h; S.ear.R += S.ear.vR * h;
  }
  S.ear.L = Math.max(-0.6, Math.min(1.2, S.ear.L));
  S.ear.R = Math.max(-0.6, Math.min(1.2, S.ear.R));

  // ---- WRITE THE WEIGHTS ----
  const m = entity.faceMesh, dict = m.morphTargetDictionary, inf = m.morphTargetInfluences;
  const set = (k, v) => { if (dict[k] !== undefined) inf[dict[k]] = v; };
  set('blink', Math.max(S.expr.blink, blink));
  set('happy', S.expr.happy);
  set('focus', S.expr.focus * (1 - blink));
  set('earL', S.ear.L); set('earR', S.ear.R);
  set('glance', S.glance);
}
