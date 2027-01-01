// Pure, THREE-free geometry helpers for the squirrel's face/body feature placement,
// so both the client renderer (public/js/actors.js) and the Node test suite import
// the SAME math — a regression here is a visible bug (eyes vanishing), so it's tested.
//
// Why this exists: chonk/cheeks (W6-C) scale the parent spheres — the head by
// (cheekX, 0.95, 1.05·cheekZ), the torso/belly by bodyW. Features placed at FIXED
// offsets (eyes, nose, patch, ear roots, chest tufts) don't move with that scaling,
// so a puffed cheek swallows the eyes INTO the head and a slim face detaches the
// ears — both reported live. Every offset below RIDES the same factors as its parent
// so the feature sits just proud of the surface at EVERY slider value.

import { headIn, headPoint, EYE_AT, FORM, TAIL_CURVES } from './sqwirlform.js';

export const HEAD_CHONK_MAX = 1.12;
export function proportions(chonk, cheeks) {
  const bodyW = 1 + (chonk - 5) * 0.05;               // 0.75 (slim) .. 1.25 (chonky) torso width+depth
  const bodyH = chonk > 5 ? 1 - (chonk - 5) * 0.012 : 1; // slight squash only past midpoint — stays cute
  const cheekX = 1;                                   // W6-C2: head no longer widens with cheeks
  const cheekZ = 1;                                   // W6-C2: head depth no longer flexes with cheeks
  const headS = 1 + (HEAD_CHONK_MAX - 1) * Math.max(0, Math.min(1, (chonk - 5) / 5));
  return { bodyW, bodyH, cheekX, cheekZ, headS };
}

// THE TAIL PIVOT — X-15. Chonk grows the TORSO (createSquirrel scales it by bodyW in both x and z:
// 0.36·bodyW wide, 0.378·bodyW deep) but the tail pivot was a FIXED (0, 0.18, -0.3), so past the
// midpoint the rump grew back PAST its own tail root and swallowed it. Measured against the real
// fused mesh at rest, across all six styles: 19-36% of the tail's vertices finish inside the torso
// at chonk 10, against 1.8-10.8% at chonk 0 — and what the player sees is fur tufts erupting
// through the back of a fat squirrel. Reported from exactly that screenshot.
//
// WHAT IT IS FITTED TO — stated so it can be re-fitted when the torso changes: the pivot's
// NORMALISED RADIUS in the torso hull. A chonk-0 rump carries its pivot at 1.095, just outside the
// hull, and that is precisely why the slim join reads right. The old fixed pivot sank to 0.910 at
// the midpoint and 0.822 at chonk 10 as the torso grew out past it. This rule holds ~1.09 all the
// way across, and is calibrated so bodyW 0.75 returns the shipped -0.3 EXACTLY — the join nobody
// has ever complained about is the one every other body is now matched to, and no tail ever moves
// inward. It is linear in bodyW, the same per-body idiom as the arm rig's `side * PAW_X * bodyW`.
//
// Measured burial at rest, fraction of tail vertices inside the torso, chonk 0 → 5 → 10:
//   classic 1.8 → 8.7 → 19.0%   becomes   1.8 → 2.4 → 2.2%
//   fluffy  5.2 → 20.8 → 36.1%  becomes   5.2 → 6.0 → 4.6%
// A "just follow the z semi-axis" rule under-corrects by ~1.7x, because the pivot sits at y 0.18,
// far below the torso's centre at 0.42 where the ellipsoid is much narrower, and because the torso
// is tilted 0.25 rad — which is why this is measured rather than derived. test/restcurl.mjs
// re-measures against the real mesh and fails loudly if the torso moves again.
export function tailRest(chonk) {
  const { bodyW } = proportions(chonk, 5); // cheeks never touch bodyW
  const [y, z] = TAIL_CURVES[0].root;
  return { x: 0, y, z: z - (bodyW > 1 ? 0.40 : 0.336) * (bodyW - 1) };
}


export const EYE_STYLES = Object.freeze([
  { id: 'button', x: 0.066, y: 0.068, z: 0.034, pupil: 0.74, catches: [[-0.28, 0.36, 0.34]] },
  { id: 'sparkle', x: 0.070, y: 0.079, z: 0.034, pupil: 0.50, catches: [[-0.30, 0.40, 0.30], [0.34, -0.40, 0.15]] },
  { id: 'lashes', x: 0.068, y: 0.080, z: 0.034, pupil: 0.52, catches: [[-0.28, 0.42, 0.28], [0.32, -0.38, 0.14]], lashes: true },
  { id: 'sleepy', x: 0.070, y: 0.072, z: 0.034, pupil: 0.52, catches: [[-0.30, 0.02, 0.22], [0.32, -0.46, 0.13]], lid: 0.40 },
  { id: 'almond', x: 0.076, y: 0.066, z: 0.034, pupil: 0.50, catches: [[-0.26, 0.34, 0.27], [0.32, -0.36, 0.13]], tilt: 0.30 },
  { id: 'starry', x: 0.071, y: 0.079, z: 0.034, pupil: 0.62, catches: [[-0.22, 0.30, 0.52], [0.38, -0.42, 0.20]], star: true },
].map(Object.freeze));
export const tuftsOf = (look) => (look?.tufts === undefined || look?.tufts === null ? ((look?.ears | 0) === 2 ? 1 : 0) : Number(look.tufts) > 0 ? 1 : 0);
export const eyeStyle = (look) => EYE_STYLES[look?.eyeShape | 0] || EYE_STYLES[0];
export const EYE_SHAPE = EYE_STYLES[0];                          // the resting face's
export const EYE_MOST = Object.freeze({ x: 0.076, y: 0.080 });   // room for any of them: hats and cheeks keep clear of this
export function faceLayout({ cheekX, cheekZ, bodyW, bodyH = 1 }) {
  const E = headIn(EYE_AT), H = headIn(headPoint(0, 0.01, 0.01)), k = FORM.h / 1.26, N = headIn(headPoint(0, -0.042, FORM.snout + 0.040)), R = headIn(headPoint(0.088, 0.128, -0.045));
  return {
    // (all in the head's written frame: sqwirlform.js headIn) the skull as the nearest ellipsoid, for whoever needs one
    head: { cx: 0, cy: H[1], cz: H[2], rx: 0.166 * k * cheekX, ry: 0.156 * k, rz: 0.184 * k * cheekZ },
    eyeX: E[0] * cheekX, eyeY: E[1], eyeZ: E[2] * cheekZ,
    eyeR: EYE_SHAPE.z, // the eye's depth semi-axis: how far it can stand proud
    noseY: N[1], noseZ: N[2], earX: R[0] * cheekX, earY: R[1], earZ: R[2],
  };
}

export const ACORN_HELD = Object.freeze({ c: Object.freeze(headIn(headPoint(0, -0.124, 0.232))), bite: 0.31, len: 0.225, yaw: 0.15, roll: 0.3 });
// The game's acorn in its own frame (actors.js acornPrimitives): nut tip at y -0.018, stem top at 0.637, the
// cap's radius the widest; and its three primitives (the nut, the beret cap, the stem) as the solids they
// are. Restated here (the geometry lives in the renderer) so the Node tests measure against the same
// numbers; test/sqwirltree.mjs pins them to the mesh.
export const ACORN_NATIVE = Object.freeze({
  lo: -0.018, hi: 0.637, r: 0.242,
  nut: Object.freeze({ y: 0.236, a: Object.freeze([0.212, 0.212 * 1.2, 0.212]) }),
  cap: Object.freeze({ y: 0.40, a: Object.freeze([0.224 * 1.08, 0.224 * 0.58, 0.224 * 1.08]) }),
  stem: Object.freeze({ y: 0.566, r: 0.035, h: 0.071 }),
});
// The held acorn's axis (a unit vector from the nut tip toward the stem, body space) and scale.
export function heldAcornAxis(A = ACORN_HELD) {
  const cr = Math.cos(A.roll), sr = Math.sin(A.roll), cy = Math.cos(A.yaw), sy = Math.sin(A.yaw);
  // Ry(-yaw) . Rz(-pi/2 + roll) applied to +y (actors.js heldAcornParts builds the same matrix)
  return [cr * cy, sr, cr * sy];
}
export const heldAcornScale = (A = ACORN_HELD) => A.len / (ACORN_NATIVE.hi - ACORN_NATIVE.lo);
// A normalised radius of body-space point p in the held acorn (< 1 inside, 1 on its skin, the nearest of its
// three solids), for the clearance tests (hats, the eye-rings, the paws at the chest, the nap curl's tail),
// like pouchU for the pouch. p is taken back into the acorn's own frame: the inverse of heldAcornParts.
export function heldAcornU(p, A = ACORN_HELD) {
  const k = heldAcornScale(A);
  let x = p[0] - A.c[0], y = p[1] - A.c[1], z = p[2] - A.c[2];
  // undo Ry(-yaw): rotate by +yaw about y (three.js makeRotationY's sense)
  const cy = Math.cos(A.yaw), sy = Math.sin(A.yaw);
  [x, z] = [x * cy + z * sy, -x * sy + z * cy];
  // undo Rz(-pi/2 + roll): rotate by pi/2 - roll about z
  const th = Math.PI / 2 - A.roll, ct = Math.cos(th), st = Math.sin(th);
  [x, y] = [x * ct - y * st, x * st + y * ct];
  x /= k; y = y / k + A.bite; z /= k;
  const N = ACORN_NATIVE;
  const ell = (S) => Math.hypot(x / S.a[0], (y - S.y) / S.a[1], z / S.a[2]);
  const stem = Math.max(Math.hypot(x, z) / N.stem.r, Math.abs(y - N.stem.y) / N.stem.h);
  return Math.min(ell(N.nut), ell(N.cap), stem);
}

