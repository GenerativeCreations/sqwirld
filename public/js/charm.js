import { smoothstep, springTo, reducedMotion } from './motion.js';

export const BEATS = Object.freeze({           // seconds each one takes
  tilt: 1.7, sniff: 1.3, flick: 0.8, wiggle: 0.95, hop: 0.62, stretch: 1.9, peek: 1.5, shake: 0.7,
  wash: 2.6, nibble: 2.4, sentry: 2.2,          // the ones with paws in them
});
const NAMES = Object.keys(BEATS);
// ...and the ones something has to ask for (`cue`): both paws in a bush, a lid thrown up, telling you something, listening.
export const CUES = Object.freeze({ greet: 1.25, shake: 0.6, rummage: 1.05, fling: 0.95, chat: 2.3, nod: 0.9, nibble: 1.7 });
export function cue(entity, name) { if (entity && entity._charm && CUES[name]) entity._charm.cue = name; }
export const JOY_S = 1.05;
const TAU = Math.PI * 2;
let seeds = 0x2f1b;
const next = (C) => { C.s = (Math.imul(C.s, 1664525) + 1013904223) >>> 0; return C.s / 4294967296; };
const bump = (u, a = 0.22, b = 0.72) => smoothstep(0, a, u) * (1 - smoothstep(b, 1, u));

// One hop: crouch, leap, land. `u` 0..1. Returns { y, sq } with sq the stretch along the spine.
export function hopAt(u, height = 0.3) {
  if (!(u > 0 && u < 1)) return { y: 0, sq: 0 };
  if (u < 0.2) return { y: 0, sq: -0.2 * Math.sin((u / 0.2) * Math.PI / 2) };                      // the crouch
  if (u < 0.75) { const v = (u - 0.2) / 0.55; return { y: height * 4 * v * (1 - v), sq: 0.2 * Math.cos(v * Math.PI) ** 2 - 0.04 }; }
  const v = (u - 0.75) / 0.25; return { y: 0, sq: -0.24 * Math.sin(v * Math.PI) * (1 - 0.35 * v) };  // the landing
}
// PAWS TO THE FACE. A squirrel's arms are short and this one's head is big: at their true length the paws stop a third
// of the way there. So they do what a cartoon's do, and grow for the moment they are needed (`grow`), and go back.
const WASH = { x: -1.12, z: 0.3, elbow: -2.35, grow: 0.7 }, NIBBLE = { x: -0.92, z: 0.78, elbow: -2.35, grow: 0.62 };
const DIG = { x: -0.72, z: 0.1, elbow: -0.3, grow: 0.55 }, FLING = { x: -2.0, z: -0.45, elbow: -0.25, grow: 0.4 }, WAVE = { x: -2.55, z: 0.42, elbow: -0.35, grow: 0.45 }, TELL = { x: -0.95, z: 0.1, elbow: -1.0, grow: 0.35 };
const PAWS = new Set(['wash', 'nibble']);                                        // not with something in the hand
// What one beat asks for at `u` (0..1): head rx, ry, rz; tail side and lift; body roll; spine stretch; hop; ears; eyes.
export function beatAt(name, u, side = 1) {
  const o = { rx: 0, ry: 0, rz: 0, ts: 0, tl: 0, roll: 0, sq: 0, y: 0, earL: 0, earR: 0, happy: 0, paws: 0, pose: null, dL: 0, dR: 0, dz: 0, one: 0, lean: 0, talk: 0 };
  const e = bump(u);
  switch (name) {
    case 'tilt': o.rz = 0.36 * side * e; o.rx = -0.06 * e; o.earL = -0.3 * e * (side > 0); o.earR = -0.3 * e * (side < 0); break;
    case 'sniff': o.rx = (-0.2 + 0.07 * Math.sin(u * TAU * 7)) * e; o.sq = 0.035 * e + 0.015 * Math.sin(u * TAU * 7) * e; break;
    case 'flick': o.ts = 0.55 * side * Math.sin(u * TAU * 2) * (1 - u); o.tl = 0.12 * e; break;
    case 'wiggle': o.roll = 0.1 * Math.sin(u * TAU * 4) * e; o.ts = -0.4 * Math.sin(u * TAU * 4 - 0.7) * e; o.sq = -0.06 * e; o.happy = e; break;
    case 'hop': { const h = hopAt(u, 0.2); o.y = h.y; o.sq = h.sq; o.tl = -h.sq * 0.8; o.happy = e; break; }
    case 'stretch': o.sq = 0.13 * e; o.rx = -0.3 * e; o.tl = 0.25 * e; o.earL = o.earR = 0.4 * e; o.happy = 0.9 * e; break;
    case 'peek': { const w = u < 0.5 ? bump(u * 2) : -bump(u * 2 - 1); o.ry = 0.62 * side * w; o.rz = -0.12 * side * w; o.sq = 0.04 * e; break; }
    // both paws up to the face, scrubbing in turn, the head pushing into them; then a pleased look
    case 'wash': { const h = bump(u, 0.14, 0.8), k = Math.sin(u * TAU * 7) * h; o.pose = WASH; o.paws = h; o.dL = 0.2 * k; o.dR = -0.2 * k; o.rx = (0.22 + 0.04 * Math.abs(k)) * h; o.rz = 0.11 * k; o.earL = -0.25 * Math.max(0, k); o.earR = -0.25 * Math.max(0, -k); o.happy = h; o.ts = 0.12 * k; break; }
    // paws together at the mouth, quick little bites, and a look up between them
    case 'nibble': { const h = bump(u, 0.12, 0.84), rest = u > 0.46 && u < 0.6 ? 0 : 1, k = Math.sin(u * TAU * 15) * h * rest; o.pose = NIBBLE; o.paws = h; o.dL = o.dR = 0.05 * k; o.rx = (0.14 * rest - 0.08 * (1 - rest) + 0.04 * k) * h; o.sq = -0.035 * h; o.tl = 0.1 * h; break; }
    // up tall on the hind feet, ears pricked, a slow look each way
    case 'sentry': { const h = bump(u, 0.12, 0.86); o.sq = 0.15 * h; o.ry = 0.5 * side * Math.sin(u * TAU) * h; o.rx = -0.12 * h; o.earL = o.earR = -0.35 * h; o.tl = 0.16 * h; break; }
    // head down, both paws digging in turn, the whole back end wagging with it
    case 'rummage': { const h = bump(u, 0.1, 0.84), k = Math.sin(u * TAU * 4.5); o.pose = DIG; o.paws = h; o.dL = 0.55 * k * h; o.dR = -0.55 * k * h; o.lean = 0.34 * h; o.rx = 0.12 * h; o.rz = 0.08 * k * h; o.roll = 0.05 * k * h; o.ts = -0.42 * k * h; o.sq = -0.07 * h; break; }
    // a crouch, a heave, both arms flung up, and a delighted little hop
    case 'fling': { const h = bump(u, 0.22, 0.7), y = hopAt(Math.max(0, (u - 0.18) / 0.62), 0.24); o.pose = FLING; o.paws = h; o.y = y.y; o.sq = y.sq - 0.16 * bump(u, 0.08, 0.14); o.tl = 0.3 * h; o.happy = h; o.earL = o.earR = -0.3 * h; break; }
    // hello! one paw high, waving, up on its toes
    case 'greet': { const h = bump(u, 0.16, 0.78); o.pose = WAVE; o.paws = h; o.one = side; o.dz = 0.34 * Math.sin(u * TAU * 4) * h; o.rz = 0.12 * side * h; o.sq = 0.07 * h; o.tl = 0.15 * h; o.happy = h; break; }
    // telling you something: one paw and then the other, the head going with it, the mouth moving
    case 'chat': { const h = bump(u, 0.12, 0.86), k = Math.sin(u * TAU * 1.5) * h; o.pose = TELL; o.paws = h; o.dL = -0.4 * k * side; o.dR = 0.4 * k * side; o.rz = 0.09 * k * side; o.rx = 0.05 * Math.sin(u * TAU * 4) * h; o.ry = 0.1 * k; o.sq = 0.02 * Math.sin(u * TAU * 4) * h; o.talk = h * Math.max(0, Math.sin(u * TAU * 7.5)) * (0.65 + 0.35 * Math.sin(u * TAU * 2.2)); break; }
    case 'nod': { const h = bump(u, 0.12, 0.8); o.rx = 0.17 * Math.max(0, Math.sin(u * TAU * 2)) * h; o.earL = o.earR = -0.2 * h; o.happy = u > 0.6 ? h : 0; break; }
    case 'shake': o.ry = 0.32 * Math.sin(u * TAU * 4) * (1 - u); o.earL = 0.5 * Math.sin(u * TAU * 4) * (1 - u); o.earR = -o.earL; o.ts = -0.3 * Math.sin(u * TAU * 4 - 1) * (1 - u) * Math.min(1, u * 8); break;
  }
  return o;
}

const ZERO = beatAt('', 0);
const holds = (a) => { let held = false; a?.traverse((m) => { if (m.userData.isHeld) held = true; }); return held; };
const armed = (e) => holds(e.armL) || holds(e.armR);
// A CONVERSATION: while its window is open the one you spoke to tells you things and you nod along. Three goes, then quiet.
export function converse(T, npc, me, dt) {
  if ((T.wait -= dt) > 0 || T.n >= 6) return;
  if (T.n % 2) { cue(me, 'nod'); T.wait = 1.1; } else { cue(npc, T.n ? 'chat' : 'greet'); T.wait = T.n ? 1.7 : 1; }
  T.n++;
}
// Before the face (which re-seats the limbs on the trunk): the body's half.
export function charmBody(entity, st, key, m) {
  const C = entity._charm || (entity._charm = { s: (seeds = Math.imul(seeds, 69069) + 1 >>> 0), wait: 0, name: '', u: 0, side: 1, w: 0, bob: { x: 0, v: 0 }, o: ZERO });
  if (!C.wait) C.wait = 1.2 + next(C) * 4;
  const dt = m.dt, free = (key === 'idle' || key === 'move' || key === 'gallop') && !(m.keyAge < 0.12) && !reducedMotion() && !(st.attackAnimT < 1) && !st.blocking;
  C.w += ((free ? 1 : 0) - C.w) * (1 - Math.pow(0.5, dt / 0.06));
  const still = key === 'idle' && m.keyAge > 0.6;
  // the next bit of business: only while standing about
  if (C.cue) { if (key === 'idle') { C.name = C.cue; C.asked = true; C.u = 0; C.side = -C.side; } C.cue = ''; }
  if (C.name && C.asked) { C.u += dt / CUES[C.name]; if (C.u >= 1 || key !== 'idle') { C.name = ''; C.asked = false; C.wait = 0.6 + next(C) * 1.6; } }
  else if (C.name) { C.u += dt / BEATS[C.name]; if (C.u >= 1 || !still) { C.name = ''; C.wait = 1.1 + next(C) * 2.6; } }
  else if (still && free) { C.wait -= dt; if (C.wait <= 0) { let n = Math.floor(next(C) * NAMES.length); while (NAMES[n] === C.last || (PAWS.has(NAMES[n]) && armed(entity))) n = (n + 1) % NAMES.length; C.last = C.name = NAMES[n]; C.u = 0; C.side = next(C) < 0.5 ? -1 : 1; } }
  let o = C.name ? beatAt(C.name, C.u, C.side) : { ...ZERO };
  const ev = entity._faceEv && entity._faceEv.happy, joy = ev ? (m.t - ev.at) / JOY_S : 9;
  if (joy >= 0 && joy < 1 && key === 'idle') {        // two hops of joy, the second smaller
    const h = joy < 0.55 ? hopAt(joy / 0.55, 0.42) : hopAt((joy - 0.55) / 0.45, 0.24);
    o = { ...ZERO, y: h.y, sq: h.sq, tl: -h.sq, ts: 0.35 * Math.sin(joy * TAU * 3), happy: 1, earL: -h.sq * 2, earR: -h.sq * 2 };
  }
  const gait = ((m.gait || 0) % 1) * TAU;
  if (key === 'idle') { const b = Math.sin(m.t * 2.6 + (C.s0 ??= next(C) * 6)); o.sq += 0.028 * b; o.rx += 0.02 * b; o.tl += 0.03 * Math.sin(m.t * 1.3); }
  else if (key === 'move') {
    const k = Math.min(1, m.speed / 5);
    o.roll += 0.075 * k * Math.sin(gait);                         // the waddle, over the planted foot
    o.sq += 0.055 * k * Math.sin(gait * 2 + 0.6);                 // squash on the plant, stretch on the push
    o.ts += -0.16 * k * Math.sin(gait - 0.9);                     // the tail swings against the hips, late
    o.rz -= 0.055 * k * Math.sin(gait);                           // ...and the head stays level over them
  }
  const w = C.w;
  // the head rides a soft spring: it dips as the body rises and nods home after
  springTo(C.bob, (o.sq + o.y * 0.5) * w, 3.4, 0.38, Math.min(dt, 0.05));
  o.idle = key === 'idle';
  C.o = o;
  if (w < 0.002) return;
  const T = entity.trunk, B = entity.body, tail = entity.tail;
  if (T) { const q = Math.max(-0.3, Math.min(0.3, o.sq * w)); T.scale.x *= 1 - q * 0.5; T.scale.y *= 1 + q; T.scale.z *= 1 - q * 0.5; }
  if (B) { B.position.y += o.y * w; if (o.lean) B.rotateX(o.lean * w); if (o.roll) { B.rotateZ(o.roll * w); } }
  if (tail) { if (o.ts) tail.rotateZ(o.ts * w); if (o.tl) tail.rotateX(-o.tl * w); }
}
// After the face has written the head and its shapes: the head's half.
export function charmFace(entity) {
  const C = entity._charm, H = entity.head;
  if (!C || !H) return;
  if (C.w < 0.002) { if (C.o.talk && entity.faceMesh) { entity.faceMesh.morphTargetInfluences[entity.faceMesh.morphTargetDictionary.talk] = 0; C.o = ZERO; } if (C.grown) { C.grown = false; entity.armL?.scale.setScalar(1); entity.armR?.scale.setScalar(1); } return; }
  const o = C.o, w = C.w;
  H.rotation.x += (o.rx - C.bob.x * 0.9 + C.bob.v * 0.012) * w;
  if (H.rotation.x < -0.24) H.rotation.x = Math.min(-0.24, H.rotation.x - (o.rx - C.bob.x * 0.9 + C.bob.v * 0.012) * w); // never tipped so far back that the ears go under and the eyes come over the top
  H.rotation.y += o.ry * w;
  H.rotation.z += o.rz * w;
  // the bigger head hangs lower: paws rest a little down the chest, and on the tummy of the roundest, clear of a stuffed cheek
  if (o.idle) for (const arm of [entity.armL, entity.armR]) if (arm) arm.rotation.x += (0.05 + 2.2 * (entity.headS - 1)) * w;
  const P = o.pose, h = P ? o.paws * w : 0;
  if (h || C.grown) for (const [arm, elbow, sd, d] of [[entity.armL, entity.elbowL, 1, o.dL], [entity.armR, entity.elbowR, -1, o.dR]]) {
    if (!arm || !elbow || (C.asked && holds(arm)) || (P && o.one && o.one !== sd)) continue;   // (a paw with something in it keeps hold of it)
    arm.scale.setScalar(1 + (P ? P.grow : 0) * h);
    if (!h) continue;
    arm.rotation.x += (P.x + d - arm.rotation.x) * h; arm.rotation.z += (P.z * sd + (o.dz || 0) - arm.rotation.z) * h; elbow.rotation.x += (P.elbow - elbow.rotation.x) * h;
  }
  C.grown = h > 0;
  const f = entity.faceMesh, d = f && f.morphTargetDictionary, inf = f && f.morphTargetInfluences;
  if (!d) return;
  const add = (k, v, lo, hi) => { if (v && d[k] !== undefined) inf[d[k]] = Math.max(lo, Math.min(hi, inf[d[k]] + v * w)); };
  const lag = -C.bob.v * 0.12;
  add('earL', o.earL + lag, -0.6, 1.2); add('earR', o.earR + lag, -0.6, 1.2);
  if (d.talk !== undefined) inf[d.talk] = (o.talk || 0) * w;
  if (o.happy && d.happy !== undefined) { inf[d.happy] = Math.max(inf[d.happy], o.happy * w); if (d.blink !== undefined) inf[d.blink] *= 1 - o.happy * w; }
}
