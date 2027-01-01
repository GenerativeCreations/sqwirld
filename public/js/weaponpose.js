
import * as THREE from 'three';

// ---------------------------------------------------------------------------------------------
// The families
// ---------------------------------------------------------------------------------------------
export const FAMILY = Object.freeze({
  twigSword: 'blade', moonpiercer: 'blade', stormtalon: 'blade', shadetooth: 'blade', amberFang: 'blade',
  thornDagger: 'dagger', bogtooth: 'dagger', emberThorn: 'dagger',
  acornMace: 'heavy', thornward: 'heavy', oakCrusher: 'heavy', geodeMaul: 'heavy',
  rootpiercer: 'pike', shadepiercer: 'pike',
  pineconeFlail: 'flail',
  twigBow: 'bow', thistleBow: 'bow', duskBow: 'bow',
  acornSling: 'sling',
  pineconeLobber: 'launcher', silkspinner: 'launcher',
  boomerang: 'thrown',
});
// an archetype the table does not know renders as the plain club (actors.js applyGear's fallback): heavy
export const familyOf = (arch) => FAMILY[arch] || 'heavy';
// The family of the weapon in this squirrel's paw, or null (no weapon, a rig without arms).
export function weaponFamily(entity) {
  const w = entity && entity.weaponMesh;
  if (!w || !entity.armR || !entity.elbowR) return null;
  return familyOf(w.userData.arch);
}
// Which paw a family holds its weapon in (actors.js applyGear reads it: the bow is held in the off paw).
export const heldSideOf = (arch) => (familyOf(arch) === 'bow' ? -1 : 1);

// `dur` s, the blow (or the release) at `hit` of it. The flail: its head whirls a turn and a half from
// the click (`whirl` of the swing, 0.2 s) and is let fly into the sweep, which crosses the front at
// `hit` (0.24 s); the damage the server resolved on the click comes back 100-160 ms after it, during
// the whirl, 80-140 ms before the head crosses the front. Shorter would not read as a whirl.
export const CLOCK = Object.freeze({
  blade: { dur: 0.42, hit: 0.3 }, dagger: { dur: 0.32, hit: 0.32 }, heavy: { dur: 0.55, hit: 0.28 },
  pike: { dur: 0.52, hit: 0.3 }, flail: { dur: 0.66, hit: 0.36, whirl: 0.3, turns: 1.5 }, bow: { dur: 0.52, hit: 0.2 },
  sling: { dur: 0.5, hit: 0.2 }, launcher: { dur: 0.6, hit: 0.16 }, thrown: { dur: 0.6, hit: 0.18 },
});
// How long this squirrel's swing lasts (s): its weapon family's, or the unarmed swipe's 333 ms.
export const UNARMED_DUR = 1 / 3;
export function attackDur(entity) {
  const f = weaponFamily(entity);
  return f ? CLOCK[f].dur : UNARMED_DUR;
}
// ALTERNATING SWINGS (pick 4): with a blade, the second swing within COMBO_MS of the first comes back
// as a BACKHAND; the third is the bite finisher main.js already plays (the server's +50% combo, mirrored
// on the client). Per entity, counted off the attack clock restarting.
export const COMBO_MS = 2500;

// ---------------------------------------------------------------------------------------------
// The keys
// ---------------------------------------------------------------------------------------------
const OFF_REST = { pose: { x: -0.25, z: 0.1, e: -0.3 } };
const OFF_BALANCE = { pose: { x: -1.4, z: 0.5, e: 0.2 } };   // flung out for balance on a big swing
const OFF_TUCK = { pose: { x: -0.6, z: 0.05, e: -0.6 } };
const OFF_BACK = { pose: { x: 0.3, z: 0.3, e: -0.2 } };      // swung back against a forward blow
const OFF_GUARD = { pose: { x: -1.05, z: -0.34, e: -0.15 } };
const W = (pose, d, extra = {}) => ({ pose, d, ...extra });
const BLADE_REST = W({ x: -0.37, z: 0.32, e: 0.16 }, [0.43, 0.89, -0.17], { up: [1, 0, 0] });
export const KEYS = Object.freeze({
  // BLADES: carried upright beside the head (clear of the head's silhouette: laid over the shoulder the
  // tail hid it); a forehand DIAGONAL: cocked high and back, through the front, across and down, the
  // body twisting into it. `back` is the second swing of a combo: the BACKHAND, cocked low across the
  // body to the far side and cut back out across the front and up to the weapon side.
  blade: {
    rest: { R: BLADE_REST },
    attack: [
      { u: 0.0, R: BLADE_REST, L: OFF_REST },
      { u: 0.16, R: W({ x: -2.64, z: 0.56, e: 0.08 }, [0.44, 0.45, -0.78], { up: [1, 0, 0] }), L: OFF_TUCK, body: { yaw: 0.3, pitch: -0.08, y: 0.03 } },
      { u: 0.24, R: W({ x: -1.74, z: 0.81, e: 0.71 }, [0.37, 0.92, 0.12], { up: [0.9, -0.3, 0] }), L: OFF_TUCK, body: { yaw: 0.15 } },
      { u: 0.3, R: W({ x: -0.96, z: -0.18, e: 0.71 }, [0.08, 0.03, 1], { up: [0, 1, 0] }), L: OFF_BALANCE, body: { yaw: -0.1, pitch: 0.18, z: 0.1, sq: 0.06 } },
      { u: 0.44, R: W({ x: -0.55, z: -0.02, e: 0.53 }, [-0.98, 0.01, 0.21], { up: [0, 1, 0] }), L: OFF_BALANCE, body: { yaw: -0.32, pitch: 0.14, z: 0.06 } },
      { u: 0.62, R: W({ x: -0.04, z: 0.15, e: -0.52 }, [-0.98, -0.12, -0.16], { up: [0, 1, 0] }), L: OFF_REST, body: { yaw: -0.28, pitch: 0.06 } },
      // (back round the front, low, to the carry: straight from the follow-through it swept the head)
      { u: 0.8, R: W({ x: -0.62, z: 0.09, e: 0.53 }, [0.29, -0.09, 0.95], { up: [1, 0, 0] }), L: OFF_REST, body: { yaw: -0.08 } },
      { u: 1.0, R: BLADE_REST, L: OFF_REST },
    ],
    back: [
      { u: 0.0, R: BLADE_REST, L: OFF_REST },
      // (the blade dips forward out of the carry first: swung straight across from beside the head it passed the face)
      { u: 0.07, R: W({ x: -0.91, z: 0.04, e: 0.42 }, [0.25, 0.28, 0.93], { up: [1, 0, 0] }), L: OFF_REST, body: { yaw: -0.1 } },
      { u: 0.16, R: W({ x: -0.82, z: -0.4, e: 0.65 }, [-0.93, 0.32, -0.18], { up: [0, 1, 0] }), L: OFF_BACK, body: { yaw: -0.35, pitch: -0.04 } },
      { u: 0.3, R: W({ x: -1.11, z: 0.13, e: 0.7 }, [0.33, 0.21, 0.92], { up: [0, -1, 0] }), L: OFF_BALANCE, body: { yaw: 0.05, pitch: 0.16, z: 0.1, sq: 0.06 } },
      { u: 0.44, R: W({ x: -1.68, z: 0.84, e: 0.71 }, [0.8, 0.58, 0.13], { up: [0, -1, 0] }), L: OFF_BALANCE, body: { yaw: 0.35, pitch: 0.08, z: 0.05 } },
      { u: 0.62, R: W({ x: -1.37, z: 0.76, e: 0.5 }, [0.7, 0.7, -0.15], { up: [1, 0, 0] }), L: OFF_REST, body: { yaw: 0.25 } },
      { u: 1.0, R: BLADE_REST, L: OFF_REST },
    ],
    guard: { R: W({ x: -0.74, z: -0.15, e: 0.45 }, [-0.73, 0.63, 0.28], { up: [0, 0, 1] }), L: OFF_GUARD },
  },
  // DAGGERS: held low and forward, point leading; a STAB: a short cock back, a straight jab, the body lunging.
  dagger: {
    rest: { R: W({ x: -0.6, z: 0.12, e: 0.5 }, [0.09, 0.33, 0.94]) },
    attack: [
      { u: 0.0, R: W({ x: -0.6, z: 0.12, e: 0.5 }, [0.09, 0.33, 0.94]), L: OFF_REST },
      { u: 0.16, R: W({ x: -0.18, z: 0.27, e: -0.33 }, [0.19, 0.34, 0.92]), L: OFF_TUCK, body: { yaw: 0.2, pitch: -0.05 } },
      { u: 0.32, R: W({ x: -1.02, z: -0.11, e: 0.69 }, [0.15, 0.1, 0.98]), L: OFF_BACK, body: { yaw: -0.15, pitch: 0.18, z: 0.12, sq: 0.05 } },
      { u: 0.5, R: W({ x: -1.08, z: -0.01, e: 0.71 }, [0.22, 0.15, 0.96]), L: OFF_REST, body: { yaw: -0.1, pitch: 0.12, z: 0.08 } },
      { u: 1.0, R: W({ x: -0.6, z: 0.12, e: 0.5 }, [0.09, 0.33, 0.94]), L: OFF_REST },
    ],
    guard: { R: W({ x: -1.33, z: 1.09, e: 0.26 }, [-0.1, 0.97, 0.23]), L: OFF_GUARD },
  },
  // HEAVY: shouldered, the head standing up behind; an OVERHEAD SLAM: up (the body rears onto its toes),
  // down onto the ground in front, the impact held a beat (and its dust), hauled back up slowly.
  heavy: {
    rest: { R: W({ x: -0.82, z: 0.92, e: 0 }, [0.31, 0.85, -0.42], { up: [1, 0, 0] }) },
    attack: [
      { u: 0.0, R: W({ x: -0.82, z: 0.92, e: 0 }, [0.31, 0.85, -0.42], { up: [1, 0, 0] }), L: OFF_REST },
      { u: 0.16, R: W({ x: -2.6, z: 0.62, e: -0.02 }, [0.11, 0.39, -0.92], { up: [1, 0, 0] }), L: OFF_BALANCE, body: { pitch: -0.24, y: 0.06, sq: -0.06 } },
      { u: 0.28, R: W({ x: -0.47, z: -0.29, e: 0.71 }, [0, -0.46, 0.89], { up: [1, 0, 0] }), L: OFF_BACK, body: { pitch: 0.3, y: -0.04, z: 0.08, sq: 0.12 } },
      { u: 0.42, R: W({ x: -0.44, z: -0.32, e: 0.71 }, [0, -0.48, 0.87], { up: [1, 0, 0] }), L: OFF_BACK, body: { pitch: 0.28, y: -0.05, z: 0.08, sq: 0.1 } },
      { u: 0.7, R: W({ x: -0.64, z: -0.23, e: 0.6 }, [0.06, -0.2, 0.98], { up: [1, 0, 0] }), L: OFF_REST, body: { pitch: 0.15, y: -0.02 } },
      { u: 1.0, R: W({ x: -0.82, z: 0.92, e: 0 }, [0.31, 0.85, -0.42], { up: [1, 0, 0] }), L: OFF_REST },
    ],
    guard: { R: W({ x: -0.72, z: -0.11, e: 0.21 }, [-0.97, 0.19, 0.12], { up: [0, 0, 1] }), L: { haft: 0.18 } },
    impact: true,
  },
  // THE PIKE: upright like a sentry's; a THRUST, drawn back level and driven straight out, the body lunging.
  pike: {
    rest: { R: W({ x: -0.44, z: 0.31, e: 0.18 }, [0.1, 0.98, 0.19]) },
    attack: [
      { u: 0.0, R: W({ x: -0.44, z: 0.31, e: 0.18 }, [0.1, 0.98, 0.19]), L: OFF_REST },
      { u: 0.16, R: W({ x: -0.94, z: -0.03, e: 0.52 }, [0.21, 0.2, 0.96]), L: OFF_TUCK, body: { pitch: -0.08, z: -0.05 } },
      { u: 0.3, R: W({ x: -1.03, z: -0.09, e: 0.71 }, [0.16, 0.1, 0.98]), L: OFF_BACK, body: { pitch: 0.22, z: 0.16, sq: 0.06 } },
      { u: 0.5, R: W({ x: -1.06, z: -0.03, e: 0.7 }, [0.21, 0.14, 0.97]), L: OFF_REST, body: { pitch: 0.14, z: 0.1 } },
      { u: 1.0, R: W({ x: -0.44, z: 0.31, e: 0.18 }, [0.1, 0.98, 0.19]), L: OFF_REST },
    ],
    guard: { R: W({ x: -0.71, z: -0.1, e: 0.33 }, [-0.83, 0.52, 0.2], { up: [0, 0, 1] }), L: { haft: 0.18 } },
  },
  // THE FLAIL (the owner's pick): carried MODESTLY, the haft held at the hip pointing forward and a
  // little up like a short club, its head hanging off the tip on its chain (weaponFx: on its own pivot,
  // swinging a beat behind the stride). The attack is a WIND-UP: the paw lifts the haft up and out to
  // the side and the head WHIRLS round it on the chain, a turn and a half in 0.2 s (CLOCK.flail), then
  // is let fly into the wide horizontal sweep round the front and on across, the body turning with it.
  flail: {
    rest: { R: W({ x: -0.55, z: 0.3, e: 0.25 }, [0.22, 0.42, 0.88]) },
    attack: [
      { u: 0.0, R: W({ x: -0.55, z: 0.3, e: 0.25 }, [0.22, 0.42, 0.88]), L: OFF_REST },
      { u: 0.08, R: W({ x: -1.65, z: 0.99, e: 0.43 }, [0.66, 0.74, 0.05]), L: OFF_TUCK, body: { yaw: 0.2, y: 0.02 } },
      { u: 0.28, R: W({ x: -1.71, z: 0.99, e: 0.44 }, [0.7, 0.71, 0.02]), L: OFF_TUCK, body: { yaw: 0.35, y: 0.02 } },
      { u: 0.36, R: W({ x: -1.16, z: 0.18, e: 0.71 }, [0.37, 0.25, 0.9]), L: OFF_BALANCE, body: { pitch: 0.08 } },
      { u: 0.5, R: W({ x: -1.04, z: -0.02, e: 0.7 }, [-0.98, 0.09, 0.19]), L: OFF_BALANCE, body: { yaw: -0.5, pitch: 0.06 } },
      { u: 0.68, R: W({ x: -0.5, z: 0.08, e: -0.19 }, [-0.92, -0.15, -0.37]), L: OFF_REST, body: { yaw: -0.4 } },
      { u: 1.0, R: W({ x: -0.55, z: 0.3, e: 0.25 }, [0.22, 0.42, 0.88]), L: OFF_REST },
    ],
    guard: { R: W({ x: -0.7, z: -0.58, e: 0.58 }, [-0.18, -0.11, 0.98]), L: OFF_GUARD },  // the haft across the front, the head hanging out ahead of the chest
    smear: 'head',
  },
  // THE BOW: in the OFF paw, held by its middle; DRAW, AIM, LOOSE: raised in front, the weapon paw drawing
  // the string back to the cheek (the string follows the paw: weaponFx), the release flinging that paw
  // back, then the reload.
  bow: {
    hand: 'L',
    rest: { L: W({ x: -0.32, z: 0.4, e: 0.2 }, [-0.3, 0.93, 0.2], { fwd: [0.65, 0, 0.75] }) },
    attack: [
      { u: 0.0, L: W({ x: -0.32, z: 0.4, e: 0.2 }, [-0.3, 0.93, 0.2], { fwd: [0.65, 0, 0.75] }), R: OFF_REST },
      { u: 0.08, L: W({ x: -1.26, z: 0.58, e: 0.69 }, [-0.26, 0.91, 0.32], { fwd: [0, 0, 1] }), R: { pose: { x: -1.5, z: -0.45, e: 0.4 } }, body: { yaw: -0.2 } },
      { u: 0.17, L: W({ x: -1.26, z: 0.58, e: 0.69 }, [-0.26, 0.91, 0.32], { fwd: [0, 0, 1] }), R: { pose: { x: -1.95, z: 0.3, e: -1.2 } }, body: { yaw: -0.25, pitch: -0.04 } },
      { u: 0.22, L: W({ x: -1.25, z: 0.57, e: 0.69 }, [-0.28, 0.91, 0.32], { fwd: [0, 0, 1] }), R: { pose: { x: -2.2, z: 0.7, e: 0.3 } }, body: { yaw: -0.2, pitch: -0.08 } },
      { u: 0.5, L: W({ x: -1.1, z: 0.47, e: 0.61 }, [-0.26, 0.92, 0.3], { fwd: [0, 0, 1] }), R: { pose: { x: 0.25, z: 0.35, e: -0.3 } }, body: { yaw: -0.1 } },
      { u: 1.0, L: W({ x: -0.32, z: 0.4, e: 0.2 }, [-0.3, 0.93, 0.2], { fwd: [0.65, 0, 0.75] }), R: OFF_REST },
    ],
    // the string follows the drawing paw from `draw[0]` of the swing to the release at `draw[1]`
    draw: [0.06, 0.2],
    guard: { L: W({ x: -1.06, z: 0.45, e: 0.61 }, [0.83, -0.07, 0.55], { fwd: [0, 0, 1] }), R: OFF_GUARD },
  },
  // THE SLINGSHOT: low and forward, fork up; raised to the eye, the off paw drawing the pouch (the band
  // stretches after it) to the cheek, a held beat, the release flinging the pouch forward and the paw open;
  // the acorn is gone from the pouch until the reload.
  sling: {
    rest: { R: W({ x: -0.57, z: 0.18, e: 0.37 }, [0.06, 0.84, 0.53]) },
    attack: [
      { u: 0.0, R: W({ x: -0.57, z: 0.18, e: 0.37 }, [0.06, 0.84, 0.53]), L: OFF_REST },
      { u: 0.08, R: W({ x: -1.1, z: 0.03, e: 0.71 }, [0.01, 0.63, 0.77]), L: { pose: { x: -1.5, z: -0.45, e: 0.4 } }, body: { yaw: 0.1 } },
      { u: 0.17, R: W({ x: -1.1, z: 0.03, e: 0.71 }, [0.01, 0.63, 0.77]), L: { pose: { x: -1.95, z: 0.3, e: -1.2 } }, body: { yaw: 0.12, pitch: -0.04 } },
      { u: 0.22, R: W({ x: -1.14, z: 0.13, e: 0.71 }, [-0.03, 0.71, 0.7]), L: { pose: { x: -2.2, z: 0.7, e: 0.3 } }, body: { yaw: 0.05, pitch: -0.06 } },
      { u: 0.5, R: W({ x: -1, z: 0.11, e: 0.53 }, [0.01, 0.79, 0.62]), L: { pose: { x: 0.25, z: 0.35, e: -0.3 } } },
      { u: 1.0, R: W({ x: -0.57, z: 0.18, e: 0.37 }, [0.06, 0.84, 0.53]), L: OFF_REST },
    ],
    draw: [0.06, 0.2], reload: 0.6,
    guard: { R: W({ x: -1, z: -0.03, e: 0.65 }, [-0.2, 0.72, 0.67]), L: OFF_GUARD },
  },
  // THE LAUNCHERS: shouldered like a little bazooka, pointing up; brought down to aim up-and-forward and
  // FIRED with a kick that rocks the whole body back, then shouldered again.
  launcher: {
    rest: { R: W({ x: -1.96, z: 1.15, e: -0.04 }, [0.12, 0.84, -0.54]) },
    attack: [
      { u: 0.0, R: W({ x: -1.96, z: 1.15, e: -0.04 }, [0.12, 0.84, -0.54]), L: OFF_REST },
      { u: 0.1, R: W({ x: -1.16, z: 0.11, e: 0.71 }, [0.17, 0.56, 0.81]), L: { pose: { x: -1.2, z: -0.4, e: 0.3 } }, body: { pitch: 0.06 } },
      { u: 0.16, R: W({ x: -0.9, z: 1.15, e: -0.11 }, [0.09, 0.88, 0.46]), L: { pose: { x: -1.3, z: -0.4, e: 0.2 } }, body: { pitch: -0.2, z: -0.12, y: 0.03, sq: -0.08 } },
      { u: 0.4, R: W({ x: -0.64, z: 1.15, e: -0.31 }, [0.02, 0.77, 0.64]), L: OFF_REST, body: { pitch: -0.05, z: -0.04 } },
      { u: 1.0, R: W({ x: -1.96, z: 1.15, e: -0.04 }, [0.12, 0.84, -0.54]), L: OFF_REST },
    ],
    guard: { R: W({ x: -1.11, z: 0.45, e: 0.59 }, [-0.83, -0.07, 0.56]), L: OFF_GUARD },
  },
  // THE BOOMERANG: flat at the side; a SIDEARM THROW: wound back out behind, whipped round flat and let go
  // in front (net.js hides it while it flies), the arm following through across, the paw open for the catch.
  thrown: {
    rest: { R: W({ x: -0.45, z: 0.35, e: 0.2 }, [0.4, 0.2, 0.9]) },
    attack: [
      { u: 0.0, R: W({ x: -0.45, z: 0.35, e: 0.2 }, [0.4, 0.2, 0.9]), L: OFF_REST },
      { u: 0.1, R: W({ x: -1.67, z: 0.98, e: 0.44 }, [0.57, 0.13, -0.81]), L: OFF_BALANCE, body: { yaw: 0.45 } },
      { u: 0.18, R: W({ x: -1.13, z: 0.08, e: 0.71 }, [0.29, 0.21, 0.93]), L: OFF_BALANCE, body: { yaw: -0.05, pitch: 0.12, z: 0.06 } },
      { u: 0.36, R: W({ x: -1, z: -0.08, e: 0.71 }, [-0.98, 0.13, 0.16]), L: OFF_REST, body: { yaw: -0.35, pitch: 0.08 } },
      { u: 1.0, R: W({ x: -0.45, z: 0.35, e: 0.2 }, [0.4, 0.2, 0.9]), L: OFF_REST },
    ],
    guard: { R: W({ x: -1.03, z: 0.39, e: 0.45 }, [-0.26, 0.86, 0.44], { up: [0, 0, 1] }), L: OFF_GUARD },
  },
});
const MELEE = new Set(['blade', 'dagger', 'heavy', 'pike', 'flail', 'thrown']);

// ---------------------------------------------------------------------------------------------
// The solver
// ---------------------------------------------------------------------------------------------
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const lerp3 = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
const ease = (x) => x * x * (3 - 2 * x);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
function keyAt(keys, u) {
  let i = 0; while (i < keys.length - 2 && keys[i + 1].u <= u) i++;
  const a = keys[i], b = keys[i + 1];
  return { a, b, f: ease(clamp01((u - a.u) / Math.max(1e-6, b.u - a.u))) };
}
const mixPaw = (a, b, f) => {
  if (!a || !b) return f < 0.5 ? a : b;
  const o = {};
  if (a.pose && b.pose) o.pose = { x: a.pose.x + (b.pose.x - a.pose.x) * f, z: a.pose.z + (b.pose.z - a.pose.z) * f, e: a.pose.e + (b.pose.e - a.pose.e) * f };
  else return f < 0.5 ? a : b;
  if (a.d && b.d) o.d = norm(lerp3(a.d, b.d, f));
  if (a.up || b.up) o.up = a.up && b.up ? lerp3(a.up, b.up, f) : (b.up || a.up);
  if (a.fwd || b.fwd) o.fwd = a.fwd && b.fwd ? lerp3(a.fwd, b.fwd, f) : (b.fwd || a.fwd);
  return o;
};
const mixBody = (a = {}, b = {}, f) => { const o = {}; for (const k of ['yaw', 'pitch', 'y', 'z', 'sq']) o[k] = (a[k] || 0) + ((b[k] || 0) - (a[k] || 0)) * f; return o; };

export const HAND_HOLD = Object.freeze({ x: 0, y: 0.034, z: -0.038 });
export const WRIST = Object.freeze({ near: 44, far: 124, in: -78, out: 95 }); // degrees
const OBLIQUE = 0.28;
export const HOLD = Object.freeze({
  twigSword: { y: 0.008, r: 0.03 }, thornDagger: { y: 0.008, r: 0.029 }, acornMace: { y: 0.03, r: 0.035 }, pineconeFlail: { y: 0.03, r: 0.035 },
  oakCrusher: { y: 0.06, r: 0.038 }, moonpiercer: { y: 0.012, r: 0.027 }, rootpiercer: { y: 0.05, r: 0.034 }, shadepiercer: { y: 0.055, r: 0.03 },
  bogtooth: { y: 0.01, r: 0.026 }, thornward: { y: 0.055, r: 0.035 }, silkspinner: { y: 0.01, r: 0.034 }, stormtalon: { y: 0.01, r: 0.029 },
  shadetooth: { y: 0.008, r: 0.031 }, acornSling: { y: 0.06, r: 0.034 }, twigBow: { y: 0.28, r: 0.031 }, pineconeLobber: { y: 0.015, r: 0.03 },
  boomerang: { y: 0.05, r: 0.028 }, amberFang: { y: 0.012, r: 0.029 }, thistleBow: { y: 0.28, r: 0.031 }, geodeMaul: { y: 0.055, r: 0.037 },
  emberThorn: { y: 0.01, r: 0.029 }, duskBow: { y: 0.28, r: 0.031 },
});
export const holdOf = (w) => HOLD[w && w.userData && w.userData.arch] || { y: 0, r: 0.03 };
// Two shapes are drawn with nothing on their own middle line, and used to be held by thin air: a BOW is moved so
// the wrapped middle of its limbs is on it (0.28 up), a BOOMERANG so one wing is, held near that wing's end.
const FIX = {};
export function holdFix(arch) {
  if (arch in FIX) return FIX[arch];
  const M = (x, y, a, up) => new THREE.Matrix4().makeTranslation(0, up, 0).multiply(new THREE.Matrix4().makeRotationZ(a)).multiply(new THREE.Matrix4().makeTranslation(-x, -y, 0));
  if (heldSideOf(arch) < 0) { const q = Math.PI / 2 - 0.55 + Math.PI * 1.15 / 2; return (FIX[arch] = M(0.187 * Math.cos(q), 0.28 + 0.187 * Math.sin(q), Math.PI - q, 0.28)); }
  if (arch === 'boomerang') return (FIX[arch] = M(0.205, 0.37, Math.PI / 2 - Math.atan2(-0.27, -0.205), 0.05));
  return (FIX[arch] = null);
}
// The hand's own frame on a straight wrist, in the elbow group: x across the knuckles, y along the forearm to
// the fingertips, z the back of the hand (toward the sky). actors.js builds the paw in it.
export function handFrame(F) {
  const y = new THREE.Vector3(F.x, F.y, F.z).normalize(), z = new THREE.Vector3(0, 1, 0).addScaledVector(y, -y.y).normalize();
  return { x: new THREE.Vector3().crossVectors(y, z).normalize(), y, z };
}
const _hx = new THREE.Vector3(), _hy = new THREE.Vector3(), _hz = new THREE.Vector3(), _hh = new THREE.Vector3(), _hq = new THREE.Quaternion(), _hm = new THREE.Matrix4(), _hp = new THREE.Vector3();
const HOME = {};   // each side's wrist, forearm and the turn from the elbow group into the straight hand
const homeOf = (side) => HOME[side] || (HOME[side] = (() => {
  const p = new THREE.Vector3(side * GRIP[0], GRIP[1], GRIP[2]), h = handFrame(p);
  return { p, y: h.y, inv: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(h.x, h.y, h.z)).invert() };
})());
// Turn `paw` onto a handle running along `dir` (elbow-group frame, toward the blade); `out` gets where the
// handle's middle then lies.
function turnPaw(paw, side, dir, out) {
  const H = homeOf(side);
  _hh.copy(dir).normalize();
  const c = _hh.dot(H.y);
  _hy.copy(H.y).addScaledVector(_hh, -c);
  if (_hy.lengthSq() < 1e-6) _hy.set(0, 1, 0).addScaledVector(_hh, -_hh.y);
  _hy.normalize();
  _hx.copy(_hh).multiplyScalar(side); _hz.crossVectors(_hx, _hy);
  // the handle a little aslant in the palm: the hand turned about its own back, toward the forearm
  const a = Math.max(-0.3, Math.min(0.3, OBLIQUE * Math.asin(Math.max(-1, Math.min(1, c))))) * side;
  _hq.setFromAxisAngle(_hz, -a); _hx.applyQuaternion(_hq); _hy.applyQuaternion(_hq);
  _hq.setFromRotationMatrix(_hm.makeBasis(_hx, _hy, _hz));
  out.set(0, HAND_HOLD.y, HAND_HOLD.z).applyQuaternion(_hq).add(H.p);
  if (paw) { paw.quaternion.copy(_hq.multiply(H.inv)); paw.position.copy(H.p).sub(_hp.copy(H.p).applyQuaternion(paw.quaternion)); }
  return out;
}
const _ho = new THREE.Vector3();
// Close the hand round the held weapon as the weapon is turned now, and lay the weapon in it.
export function holdWeapon(ent) {
  const w = ent && ent.weaponMesh;
  if (!w || !w.userData || w.userData.stowed) return false;
  const side = (w.userData.heldSide || 1) < 0 ? -1 : 1;
  if (w.parent !== (side < 0 ? ent.elbowL : ent.elbowR)) return false;
  _v.set(0, 1, 0).applyQuaternion(w.quaternion);
  turnPaw(side < 0 ? ent.pawL : ent.pawR, side, _v, _ho);
  w.position.copy(_ho).addScaledVector(_v, -holdOf(w).y);
  return true;
}
// Anything else held in a free paw (the supper's mugs and slices): `obj`, turned as it is, taken at `at` (its own
// frame) by the part that runs along `dir`, `r` thick. The hand's turn is kept for the pose base (motion.js
// resetPose) and the fingers stay closed (face.js).
export function holdThing(ent, side, obj, { at, dir, r = 0.024 }) {
  const paw = side < 0 ? ent.pawL : ent.pawR;
  turnPaw(paw, side, _v.set(dir[0], dir[1], dir[2]).applyQuaternion(obj.quaternion), _ho);
  obj.position.copy(_ho).sub(_v.set(at[0], at[1], at[2]).applyQuaternion(obj.quaternion));
  ent.handFit = { side, wide: Math.max(0, Math.min(1, (r - 0.024) / 0.014)), pp: paw.position.toArray(), q: paw.quaternion.toArray() };
  (side < 0 ? ent.elbowL : ent.elbowR).add(obj);
}
// A bow on its mount through a jump: its limbs reach up and down from the hand, and the jump's forepaws come up by
// the face, so the arm holding it is carried out to the side.
export function carryOut(ent) {
  const w = ent && ent.weaponMesh;
  if (!w || w.userData.stowed || !w.userData.bow || !ent.armL) return;
  const side = (w.userData.heldSide || 1) < 0 ? -1 : 1;
  (side < 0 ? ent.armL : ent.armR).rotation.z += side * 0.85;
}
// How far the fingers are opened for this handle: 0 the slim grip shape, 1 the wide one (actors.js PAW_POSES).
export const gripWidth = (w) => Math.max(0, Math.min(1, (holdOf(w).r - 0.024) / 0.014));
// A sqwirl nobody animates (the character stage, a portrait): its weapon carried as its family carries it, the
// fingers closed; or bare paws put back.
export function poseStill(ent) {
  for (const p of [ent.pawL, ent.pawR]) if (p) { p.position.set(0, 0, 0); p.rotation.set(0, 0, 0); if (p.morphTargetInfluences) p.morphTargetInfluences.fill(0); }
  if (!poseWeapon(ent, 'rest')) return;
  const w = ent.weaponMesh, p = (w.userData.heldSide || 1) < 0 ? ent.pawL : ent.pawR, k = gripWidth(w);
  if (p && p.morphTargetInfluences) { const D = p.morphTargetDictionary; p.morphTargetInfluences[D.grip] = 1 - k; p.morphTargetInfluences[D.gripWide] = k; }
}

// The weapon's grip point in the hand (elbow group) frame: the paw anchor (grip.js GRIP_ANCHOR).
const GRIP = [-0.125, -0.06, 0.19];
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _X = new THREE.Vector3(), _Y = new THREE.Vector3(), _Z = new THREE.Vector3();
function gripAt(ent, side, out) {
  const arm = side > 0 ? ent.armR : ent.armL, el = side > 0 ? ent.elbowR : ent.elbowL;
  arm.updateMatrix(); el.updateMatrix();
  return out.set(side * GRIP[0], GRIP[1], GRIP[2]).applyMatrix4(el.matrix).applyMatrix4(arm.matrix);
}
// The off paw onto a point of the haft: coordinate descent over (x, z, e) inside the limb's range.
const LIM = { x: [-2.9, 0.9], zo: [-0.7, 1.2], e: [-1.4, 0.72] };
function solveArm(ent, side, target) {
  const arm = side > 0 ? ent.armR : ent.armL, el = side > 0 ? ent.elbowR : ent.elbowL;
  const T = _v2.set(target[0], target[1], target[2]), g = new THREE.Vector3();
  const cl = (v, r) => Math.max(r[0], Math.min(r[1], v));
  let x = cl(arm.rotation.x, LIM.x), z = side * cl(side * arm.rotation.z, LIM.zo), e = cl(el.rotation.x, LIM.e);
  const out = (a, b, c) => Math.max(0, LIM.x[0] - a, a - LIM.x[1]) + Math.max(0, LIM.zo[0] - side * b, side * b - LIM.zo[1]) + Math.max(0, LIM.e[0] - c, c - LIM.e[1]);
  const cost = (a, b, c) => { arm.rotation.set(a, 0, b); el.rotation.set(c, 0, 0); return gripAt(ent, side, g).distanceTo(T) + 5 * out(a, b, c); };
  let best = cost(x, z, e);
  for (let step = 0.4; step > 0.004; step *= 0.6) {
    for (let it = 0; it < 6; it++) {
      let moved = false;
      for (const [dx, dz, de] of [[step, 0, 0], [-step, 0, 0], [0, step, 0], [0, -step, 0], [0, 0, step], [0, 0, -step]]) {
        const c = cost(x + dx, z + dz, e + de);
        if (c < best - 1e-6) { best = c; x += dx; z += dz; e += de; moved = true; }
      }
      if (!moved) break;
    }
  }
  arm.rotation.set(x, 0, z); el.rotation.set(cl(e, LIM.e), 0, 0);
}
// Turn the weapon in its hand so its +Y points along `d` (body frame), its flat facing `up`; the bow's
// belly (-X) toward `fwd`.
function aimWeapon(ent, w, hand, d, up, fwd) {
  const arm = hand === ent.elbowL ? ent.armL : ent.armR;
  arm.updateMatrix(); hand.updateMatrix();
  _q.setFromRotationMatrix(_m.multiplyMatrices(arm.matrix, hand.matrix));
  _Y.set(d[0], d[1], d[2]).normalize();
  if (fwd) _X.set(-fwd[0], -fwd[1], -fwd[2]); else if (up) _X.set(up[0], up[1], up[2]); else _X.set(1, 0, 0);
  _X.addScaledVector(_Y, -_X.dot(_Y));
  if (_X.lengthSq() < 1e-6) _X.set(1, 0, 0).addScaledVector(_Y, -_Y.x);
  _X.normalize();
  _Z.crossVectors(_X, _Y).normalize();
  _q2.setFromRotationMatrix(_m.makeBasis(_X, _Y, _Z));
  w.quaternion.copy(_q.invert().multiply(_q2));
}

// ---------------------------------------------------------------------------------------------
// THE POSE: called by animateSquirrel after the pose chain, before the settle. `phase` is 'rest'
// (idle), 'walk' (the scamper; `gait` its stride phase), 'attack' (`u` 0..1 of the swing) or 'guard'.
// ---------------------------------------------------------------------------------------------
export const BODY_GAIN = Object.freeze({ yaw: 1.7, pitch: 1.45, z: 3, sq: 1.6 });
const ONE = Object.freeze({ yaw: 1, pitch: 1, z: 1, sq: 1 });
export function poseWeapon(ent, phase, { u = 0, gait = 0, back = false } = {}) {
  const w = ent && ent.weaponMesh;
  if (!w || (w.userData && w.userData.stowed) || !ent.armR || !ent.elbowR) return null;
  const fam = familyOf(w.userData.arch), K = KEYS[fam];
  const ms = (w.userData.heldSide || 1) < 0 ? -1 : 1;
  const hand = ms < 0 ? ent.elbowL : ent.elbowR;
  if (w.parent !== hand) return null;                    // not in the paw (an armless rig, a weapon elsewhere)
  let key;
  if (phase === 'attack') {
    const { a, b, f } = keyAt(back && K.back ? K.back : K.attack, clamp01(u));
    key = { R: mixPaw(a.R, b.R, f), L: mixPaw(a.L, b.L, f), body: mixBody(a.body, b.body, f) };
  } else key = phase === 'guard' ? K.guard : K.rest;
  const main = ms < 0 ? key.L : key.R, off = ms < 0 ? key.R : key.L;
  let pose = main.pose, d = main.d;
  if (phase === 'walk') {
    // the carriage rides the stride, the weapon a beat behind it
    const sn = Math.sin(gait * Math.PI * 2), sl = Math.sin(gait * Math.PI * 2 - 0.9);
    pose = { x: pose.x + 0.08 * sn, z: pose.z, e: pose.e + 0.06 * sn };
    d = norm([d[0], d[1], d[2] + 0.08 * sl]);
  }
  // the flail's wind-up: the paw and the haft circle with the head as it whirls (weaponFx), so the whirl is
  // a whole-arm circle at the game camera and not just a ball going round the haft's tip
  if (fam === 'flail' && phase === 'attack' && u < CLOCK.flail.whirl) {
    const th = whirlAngle(u);
    pose = { x: pose.x + 0.3 * Math.sin(th), z: pose.z, e: pose.e };
    d = norm([d[0], d[1] + 0.2 * (1 - Math.cos(th)), d[2] + 0.1 * Math.sin(th)]);
  }
  const setPose = (side, q) => { const arm = side > 0 ? ent.armR : ent.armL, el = side > 0 ? ent.elbowR : ent.elbowL; arm.rotation.set(q.x, 0, side * q.z); el.rotation.set(q.e, 0, 0); };
  setPose(ms, pose);
  aimWeapon(ent, w, hand, d, main.up, main.fwd);
  holdWeapon(ent);
  if (phase === 'attack' || phase === 'guard') {
    const os = -ms;
    if (off && off.pose) setPose(os, off.pose);
    else if (off && off.haft !== undefined) {
      // THE SECOND HAND, closed on the haft up from the first: the arm is solved for where its palm lands, not its
      // wrist (the hand turns as the arm moves, so three rounds). Out of reach, the paw is held up in front instead.
      const arm = ms < 0 ? ent.armL : ent.armR, oa = os < 0 ? ent.armL : ent.armR, oe = os < 0 ? ent.elbowL : ent.elbowR, op = os < 0 ? ent.pawL : ent.pawR;
      const toBody = (el, sh, v) => { sh.updateMatrix(); el.updateMatrix(); return v.applyMatrix4(el.matrix).applyMatrix4(sh.matrix); };
      const hd = norm(d), T = toBody(hand, arm, w.position.clone().addScaledVector(_v.set(0, 1, 0).applyQuaternion(w.quaternion), holdOf(w).y + off.haft));
      const at = new THREE.Vector3(), dir = new THREE.Vector3(); let aim = T.clone(), gap = 9;
      const from = [oa.rotation.x, oa.rotation.z, oe.rotation.x];
      setPose(os, OFF_GUARD.pose);
      for (let k = 0; k < 3; k++) {
        solveArm(ent, os, [aim.x, aim.y, aim.z]);
        oa.updateMatrix(); oe.updateMatrix();
        dir.set(hd[0], hd[1], hd[2]).applyQuaternion(_q.setFromRotationMatrix(_m.multiplyMatrices(oa.matrix, oe.matrix)).invert());
        toBody(oe, oa, turnPaw(op, os, dir, at));
        gap = at.distanceTo(T); aim.add(T).sub(at);
      }
      if (gap < 0.045) (ent._pawReq || (ent._pawReq = {}))[os > 0 ? 'R' : 'L'] = { pose: 'grip', a: 1 };
      else { if (op) { op.position.set(0, 0, 0); op.rotation.set(0, 0, 0); } if (phase === 'guard') setPose(os, OFF_GUARD.pose); else { oa.rotation.set(from[0], 0, from[1]); oe.rotation.set(from[2], 0, 0); } }
    }
  }
  const B = key.body;
  if (B) {
    // the whole squirrel swings: at the game camera the key poses' own twist and step did not read (BODY_GAIN)
    const b = ent.body, g = phase === 'attack' ? BODY_GAIN : ONE;
    if (B.pitch) b.quaternion.premultiply(_q.setFromAxisAngle(_v.set(1, 0, 0), B.pitch * g.pitch));
    if (B.yaw) b.quaternion.premultiply(_q.setFromAxisAngle(_v.set(0, 1, 0), B.yaw * g.yaw));
    b.position.y += B.y || 0; b.position.z += (B.z || 0) * g.z;
    const tr = ent.trunk, sq = (B.sq || 0) * g.sq; if (tr && sq) tr.scale.set(tr.scale.x * (1 + 0.5 * sq), tr.scale.y * (1 - sq), tr.scale.z * (1 + 0.5 * sq));
  }
  return fam;
}

// ---------------------------------------------------------------------------------------------
// THE PARTS THAT HANG OFF THE SETTLED RIG (called by animateSquirrel after the settle, every frame a
// weapon is drawn): the flail head on its pivot, the bow string and the slingshot band following the
// drawing paw, the smear on the blow and the heavy impact. `S` = { fam, phase, u, back, dt, t } from
// animateSquirrel; `hooks.impact(x, y, z, strength)` (main.js: fx.spawnLandDust) on a heavy impact.
// ---------------------------------------------------------------------------------------------
export const SMEAR = Object.freeze({ before: 0.06, after: 0.1, fade: 0.09, n: 7, opacity: 0.38 });
export function weaponFx(ent, S, hooks = {}) {
  const w = ent && ent.weaponMesh;
  if (!w) return;
  const st = ent._weap || (ent._weap = {});
  const dt = S.dt > 0 ? Math.min(0.1, S.dt) : 0;
  ent.group.updateMatrixWorld(true);
  const shown = w.visible !== false && !(w.userData && w.userData.stowed);
  // ---- the floor: a weapon meets the ground, it does not go through it (a heavy slam lands ON it) ----
  if (shown) floorGuard(ent, w);
  // ---- the flail head ----
  const piv = w.userData.flailPivot;
  if (piv) flailHead(ent, w, piv, S, st, dt, shown);
  // ---- the bow string / the slingshot band ----
  const str = w.userData.string;
  if (str) {
    let nock = null, loaded = true;
    const K = KEYS[S.fam] || {};
    if (shown && S.phase === 'attack') {
      const dr = K.draw || [0, 0];
      if (S.u >= dr[0] && S.u < dr[1]) {
        // the string to the drawing paw (the weapon paw's partner), in the weapon's frame, reached in
        const side = (w.userData.heldSide || 1) < 0 ? 1 : -1;
        const paw = side > 0 ? ent.pawR : ent.pawL;
        if (paw) {
          const p = paw.userData.anchor ? paw.localToWorld(_v.copy(paw.userData.anchor)) : paw.getWorldPosition(_v);
          w.worldToLocal(p);
          const k = ease(clamp01((S.u - dr[0]) / 0.04));
          nock = lerp3(str.rest, [p.x, p.y, p.z], k);
          // a string stretches so far: clamp the pull to `reach` from the rest point
          const dx = nock[0] - str.rest[0], dy = nock[1] - str.rest[1], dz = nock[2] - str.rest[2], L = Math.hypot(dx, dy, dz);
          if (L > str.reach) { const s = str.reach / L; nock = [str.rest[0] + dx * s, str.rest[1] + dy * s, str.rest[2] + dz * s]; }
        }
      } else if (S.u >= dr[1]) {
        // the release: snapped forward past rest and quivering back (a damped twang)
        const s = (S.u - dr[1]) * (CLOCK[S.fam] ? CLOCK[S.fam].dur : 0.5);
        const tw = Math.exp(-s * 18) * Math.cos(s * 70) * str.twang;
        nock = [str.rest[0] + str.out[0] * tw, str.rest[1] + str.out[1] * tw, str.rest[2] + str.out[2] * tw];
        if (K.reload !== undefined) loaded = S.u >= K.reload;
      }
    }
    setString(str, nock || str.rest);
    if (str.ammo) str.ammo.visible = loaded;
  }
  // ---- the smear on the blow ----
  smear(ent, w, S, st, shown);
  // ---- the heavy impact ----
  if (shown && S.phase === 'attack' && KEYS[S.fam] && KEYS[S.fam].impact) {
    const hit = CLOCK[S.fam].hit;
    if (st.lastU !== undefined && st.lastU < hit && S.u >= hit && hooks.impact) {
      const tip = weaponTip(w, _v);
      hooks.impact(tip.x, Math.max(ent.group.position.y, tip.y - 0.1), tip.z, 0.9);
    }
  }
  st.lastU = S.phase === 'attack' ? S.u : undefined;
}
// THE FLOOR GUARD: if the weapon's lowest corner (its bounding box, in the world) is under the floor the
// squirrel stands on, turn it up in the paw about the grip, about the horizontal axis square to it, just
// far enough to rest on the floor (Newton steps, at most 1.2 rad). A held weapon is not a support of the
// body (motion.js contact): this is the weapon yielding, as the tail guard is the tail's.
const _c = new THREE.Vector3(), _ax = new THREE.Vector3(), _qw = new THREE.Quaternion(), _qa = new THREE.Quaternion(), _q0 = new THREE.Quaternion();
function lowestOf(w, gy) {
  if (!w.geometry.boundingBox) w.geometry.computeBoundingBox();
  const b = w.geometry.boundingBox; let low = Infinity;
  w.updateMatrixWorld(true);
  for (let i = 0; i < 8; i++) { _c.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(w.matrixWorld); if (_c.y < low) low = _c.y; }
  return low - gy;
}
function floorGuard(ent, w) {
  const gy = ent.group.position.y;
  let low = lowestOf(w, gy);
  if (low >= 0.01) return;
  const dir = _v.set(0, 1, 0).applyQuaternion(w.getWorldQuaternion(_qw));
  _ax.set(dir.z, 0, -dir.x); if (_ax.lengthSq() < 1e-6) _ax.set(1, 0, 0);
  _ax.normalize().applyQuaternion(_qw.invert());
  _q0.copy(w.quaternion);
  // (the paw comes with it, about the wrist: it is the wrist that gives)
  const side = (w.userData.heldSide || 1) < 0 ? -1 : 1, paw = side < 0 ? ent.pawL : ent.pawR, P = homeOf(side).p, p0 = w.position.clone().sub(P), k0 = paw ? paw.quaternion.clone() : null;
  const at = (a) => {
    w.quaternion.copy(_q0).multiply(_qa.setFromAxisAngle(_ax, a));
    _hq.copy(w.quaternion).multiply(_qa.copy(_q0).invert());
    w.position.copy(p0).applyQuaternion(_hq).add(P);
    if (paw) { paw.quaternion.copy(_hq).multiply(k0); paw.position.copy(P).sub(_hp.copy(P).applyQuaternion(paw.quaternion)); }
    return lowestOf(w, gy);
  };
  let a = 0, best = 0, bestLow = low;
  for (let k = 0; k < 4 && low < 0.01; k++) {
    const d = (at(a + 0.02) - at(a - 0.02)) / 0.04;
    if (Math.abs(d) < 1e-3) break;
    a = Math.max(-1.2, Math.min(1.2, a + (0.012 - low) / d));
    low = at(a);
    if (low > bestLow) { best = a; bestLow = low; }
  }
  at(best);
}
// The weapon's far end along its own +Y, in the world (its geometry's top; the flail's head).
export function weaponTip(w, out = new THREE.Vector3()) {
  if (w.userData.flailHeadMesh) return w.userData.flailHeadMesh.getWorldPosition(out);
  if (!w.geometry.boundingBox) w.geometry.computeBoundingBox();
  return w.localToWorld(out.set(0, w.geometry.boundingBox.max.y, 0));
}
// Lay a two-segment string (or band) from its two ends to `nock` (weapon frame), the ammo in the pouch.
const _up = new THREE.Vector3(0, 1, 0);
function seg(mesh, a, b) {
  _v2.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const L = _v2.length() || 1e-4;
  mesh.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  mesh.quaternion.setFromUnitVectors(_up, _v2.multiplyScalar(1 / L));
  mesh.scale.set(1, L, 1);
}
export function setString(str, nock) {
  seg(str.a, str.ends[0], nock); seg(str.b, str.ends[1], nock);
  if (str.ammo) str.ammo.position.set(nock[0], nock[1], nock[2]);
}

// THE FLAIL HEAD: its pivot's +Y is the chain; aimed in the WORLD each frame. Hanging (carried, guarded,
// strapped, mid-jump), it swings on a damped spring toward straight down, so it lags the stride and
// swings when the body moves; in the wind-up it WHIRLS round the haft's tip in the vertical plane beside
// the body, a turn and a half (CLOCK.flail); let fly, it streams out along the haft through the sweep,
// trailing a little, and drops back to hanging as the swing recovers.
// the whirl's angle at `u` of the swing: spinning up from the hang, still fast at the release
export function whirlAngle(u) {
  const C = CLOCK.flail, k = clamp01(u / C.whirl);
  return Math.PI * 2 * C.turns * (k * k * (2 - k));
}
const FLAIL = Object.freeze({ hz: 2.6, zeta: 0.32, trail: 0.03, out: 0.25 });
function flailHead(ent, w, piv, S, st, dt, shown) {
  const fs = st.flail || (st.flail = { d: new THREE.Vector3(0, -1, 0), v: new THREE.Vector3() });
  let want = null;
  const C = CLOCK.flail;
  w.updateMatrixWorld(true);
  const haft = _v.set(0, 1, 0).applyQuaternion(w.getWorldQuaternion(_q)).normalize();
  if (shown && S.phase === 'attack' && S.fam === 'flail') {
    const u = S.u;
    if (u < C.whirl) {
      // the whirl: in the plane of the body's up and forward, centred on the haft's tip
      const body = ent.body.getWorldQuaternion(_q2);
      const up = _X.set(0, 1, 0).applyQuaternion(body), fwd = _Z.set(0, 0, 1).applyQuaternion(body);
      const th = whirlAngle(u);
      fs.d.set(0, 0, 0).addScaledVector(up, -Math.cos(th)).addScaledVector(fwd, Math.sin(th)).normalize();
      fs.v.set(0, 0, 0);
      setPivot(w, piv, fs.d);
      return;
    }
    if (u < 0.8) want = _Y.copy(haft);                    // let fly: out along the haft through the sweep
  }
  if (!want) want = _Y.set(0, -1, 0);                     // hanging
  // a damped spring on the direction (stiff while it streams out, loose while it hangs)
  const streaming = shown && S.phase === 'attack' && S.fam === 'flail' && S.u < 0.8;
  if (dt > 0) {
    if (streaming) { fs.d.lerp(want, 1 - Math.pow(2, -dt / FLAIL.trail)).normalize(); fs.v.set(0, 0, 0); }
    else {
      const wz = 2 * Math.PI * FLAIL.hz;
      _v2.copy(want).sub(fs.d).multiplyScalar(wz * wz).addScaledVector(fs.v, -2 * FLAIL.zeta * wz);
      fs.v.addScaledVector(_v2, dt); fs.d.addScaledVector(fs.v, dt).normalize();
    }
  }
  setPivot(w, piv, fs.d);
}
function setPivot(w, piv, dirWorld) {
  w.getWorldQuaternion(_q).invert();
  _v2.copy(dirWorld).applyQuaternion(_q).normalize();
  piv.quaternion.setFromUnitVectors(_up, _v2);
}

// THE SMEAR: a short translucent ribbon along the weapon's last few frames of travel through the blow
// (melee families), from the tip to a point part way down it, fading over SMEAR.fade s. One mesh per
// sqwirl, a child of its group, made on first use; nothing drawn outside the blow.
function smear(ent, w, S, st, shown) {
  const sm = st.smear || (st.smear = { pts: [], age: 9, mesh: null });
  const C = CLOCK[S.fam];
  const live = shown && S.phase === 'attack' && MELEE.has(S.fam) && C && S.u >= C.hit - SMEAR.before * (0.42 / C.dur) && S.u <= C.hit + SMEAR.after * (0.42 / C.dur);
  if (live) {
    const tip = weaponTip(w, new THREE.Vector3()), mid = w.localToWorld(new THREE.Vector3(0, 0.55 * (w.geometry.boundingBox ? w.geometry.boundingBox.max.y : 0.5), 0));
    ent.group.worldToLocal(tip); ent.group.worldToLocal(mid);
    sm.pts.push([tip, mid]); if (sm.pts.length > SMEAR.n) sm.pts.shift();
    sm.age = 0;
  } else sm.age += S.dt > 0 ? S.dt : 0;
  if (!live && sm.age > SMEAR.fade) { sm.pts.length = 0; if (sm.mesh) sm.mesh.visible = false; return; }
  if (sm.pts.length < 2) { if (sm.mesh) sm.mesh.visible = false; return; }
  if (!sm.mesh) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SMEAR.n * 2 * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SMEAR.n * 2 * 3), 3));
    const idx = []; for (let i = 0; i < SMEAR.n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx);
    sm.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: SMEAR.opacity, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    sm.mesh.frustumCulled = false; sm.mesh.userData.isSmear = true; sm.mesh.renderOrder = 3;
    ent.group.add(sm.mesh);
  }
  const pos = sm.mesh.geometry.attributes.position, col = sm.mesh.geometry.attributes.color, n = sm.pts.length;
  const fade = live ? 1 : Math.max(0, 1 - sm.age / SMEAR.fade);
  for (let i = 0; i < SMEAR.n; i++) {
    const p = sm.pts[Math.min(n - 1, i)], k = (Math.min(i, n - 1) / Math.max(1, n - 1)) * fade; // the newest end brightest
    pos.setXYZ(i * 2, p[0].x, p[0].y, p[0].z); pos.setXYZ(i * 2 + 1, p[1].x, p[1].y, p[1].z);
    col.setXYZ(i * 2, k, k, k * 0.95); col.setXYZ(i * 2 + 1, 0, 0, 0);
  }
  pos.needsUpdate = true; col.needsUpdate = true;
  sm.mesh.geometry.setDrawRange(0, (Math.max(2, Math.min(n, SMEAR.n)) - 1) * 6);
  sm.mesh.visible = true;
}

// ---------------------------------------------------------------------------------------------
// THE ART (actors.js applyGear builds the weapons through these): the flail head on its pivot, and the
// bow string / slingshot band as a two-segment string with a nock (the pouch and its acorn for the sling).
// ---------------------------------------------------------------------------------------------
export function buildFlailHead(weapon, head, chain, pivotY) {
  const piv = new THREE.Object3D();
  piv.position.set(0, pivotY, 0);
  piv.add(chain, head);
  weapon.add(piv);
  weapon.userData.flailPivot = piv;
  weapon.userData.flailHeadMesh = head;
}
export function buildString(weapon, a, b, ends, out, { reach = 0.2, twang = 0.05, ammo = null } = {}) {
  const rest = [(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2, (ends[0][2] + ends[1][2]) / 2];
  const str = { a, b, ends, rest, reach, twang, out, ammo };
  weapon.add(a, b); if (ammo) weapon.add(ammo);
  weapon.userData.string = str;
  setString(str, rest);
}
