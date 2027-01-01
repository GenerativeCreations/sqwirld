// WP-2 — data-driven enemy visuals. The recipe table + expansion is THREE-free precisely so it's
// testable here (the client render half in actors.js is exercised live in the browser). We lock:
//   - each ported mob expands to the SAME part count/shape as its old bespoke createEnemy branch,
//   - the fieldmouse recipe reproduces ratParts(0x9a7a52, 0.62) EXACTLY (model-scale folds into
//     length-dims + pos, never segment counts or the per-part squash) — the regression-lock,
//   - repeat() expands loops, flags survive, and an unknown type is absent (→ rat fallback holds).
// Run: node test/enemyvisuals.js
import { ENEMY_VISUALS, expandRecipe, repeat, ENEMY_PRIMS } from '../public/js/enemyvisuals.js';

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } };
const near = (a, b) => Math.abs(a - b) < 1e-9;

// --- repeat helper ---
ok(JSON.stringify(repeat(3, (i) => i)) === '[0,1,2]', 'repeat(3) yields [0,1,2]');
ok(repeat(0, () => 1).length === 0, 'repeat(0) is empty');

// --- part-count parity: same count as the old bespoke branches ---
const counts = { fieldmouse: 8, dungbeetle: 11, thornling: 15, coilrun: 12 };
for (const [type, n] of Object.entries(counts)) {
  const ex = expandRecipe(ENEMY_VISUALS[type]);
  ok(ex.parts.length === n, `${type} expands to ${n} parts (got ${ex.parts.length})`);
  ok(ex.parts.every((p) => p.prim in ENEMY_PRIMS), `${type}: every part uses a known prim`);
  ok(ex.parts.every((p) => Array.isArray(p.pos) && p.pos.length === 3 && p.scale.length === 3 && p.rot.length === 3), `${type}: every part is fully normalised`);
}

// --- fieldmouse EXACT parity with ratParts(0x9a7a52, 0.62) ---
// Reference: the 8 parts ratParts emits, model-scaled 0.62. This is the regression-lock: if the
// data recipe drifts from what createEnemy used to draw, these exact values catch it.
const s = 0.62;
const fm = expandRecipe(ENEMY_VISUALS.fieldmouse).parts;
const ref = [
  { prim: 'sphere', dims: [0.32 * s, 10, 8], pos: [0, 0.28 * s, 0], scale: [1, 0.8, 1.45], color: 0x9a7a52 },
  { prim: 'sphere', dims: [0.18 * s, 8, 6], pos: [0, 0.32 * s, 0.42 * s], scale: [1, 0.85, 1.2], color: 0x9a7a52 },
  { prim: 'cone', dims: [0.09 * s, 0.22 * s, 6], pos: [0, 0.3 * s, 0.62 * s], rot: [Math.PI / 2, 0, 0], color: 0xc9a0a8 },
  { prim: 'sphere', dims: [0.06 * s, 6, 5], pos: [-0.1 * s, 0.46 * s, 0.42 * s], color: 0xc9a0a8 },
  { prim: 'sphere', dims: [0.06 * s, 6, 5], pos: [0.1 * s, 0.46 * s, 0.42 * s], color: 0xc9a0a8 },
  // CX-ART-2: the eyes moved out of the head hull onto its upper-front surface — in ratParts()
  // and in the recipe TOGETHER. These two rows are the golden value for that move; if either side
  // drifts from the other, the parity loop below fails, which is what this lock is for.
  { prim: 'sphere', dims: [0.045 * s, 6, 5], pos: [-0.085 * s, 0.4 * s, 0.585 * s], color: 0xe03030 },
  { prim: 'sphere', dims: [0.045 * s, 6, 5], pos: [0.085 * s, 0.4 * s, 0.585 * s], color: 0xe03030 },
  { prim: 'cylinder', dims: [0.025 * s, 0.045 * s, 0.7 * s, 5], pos: [0, 0.26 * s, -0.72 * s], rot: [Math.PI / 2.3, 0, 0], color: 0xc9a0a8 },
];
ref.forEach((r, i) => {
  const p = fm[i];
  ok(p.prim === r.prim, `fieldmouse part[${i}] prim ${r.prim}`);
  ok(p.color === r.color, `fieldmouse part[${i}] color 0x${r.color.toString(16)}`);
  ok(r.dims.every((v, j) => near(p.dims[j], v)), `fieldmouse part[${i}] dims (segments unscaled, lengths ×0.62)`);
  ok(r.pos.every((v, j) => near(p.pos[j], v)), `fieldmouse part[${i}] pos ×0.62`);
  const rs = r.scale || [1, 1, 1];
  ok(rs.every((v, j) => near(p.scale[j], v)), `fieldmouse part[${i}] per-part squash preserved`);
});

// --- model-scale folds into length-dims + pos, NEVER segment counts (the subtle bit) ---
const scaled = expandRecipe({ scale: 2, parts: [{ prim: 'sphere', dims: [1, 10, 8], pos: [1, 2, 3] }] }).parts[0];
ok(near(scaled.dims[0], 2), 'model-scale multiplies a sphere radius');
ok(scaled.dims[1] === 10 && scaled.dims[2] === 8, 'model-scale leaves sphere segment counts alone');
ok(near(scaled.pos[0], 2) && near(scaled.pos[1], 4) && near(scaled.pos[2], 6), 'model-scale multiplies position');
const cyl = expandRecipe({ scale: 3, parts: [{ prim: 'cylinder', dims: [0.1, 0.2, 0.4, 5] }] }).parts[0];
ok(near(cyl.dims[0], 0.3) && near(cyl.dims[1], 0.6) && near(cyl.dims[2], 1.2) && cyl.dims[3] === 5, 'cylinder lengths scale, radialSeg does not');

// --- flags survive; unknown type is absent (rat fallback holds) ---
ok(expandRecipe({ parts: [], flying: true }).flying === true, 'flying flag survives expansion');
ok(expandRecipe({ parts: [], stationary: true }).stationary === true, 'stationary flag survives expansion');
ok(expandRecipe({ parts: [] }).flying === false, 'flying defaults false');
ok(ENEMY_VISUALS.fieldmouse.flying === undefined || !expandRecipe(ENEMY_VISUALS.fieldmouse).flying, 'fieldmouse is not flying');
ok(!('rat' in ENEMY_VISUALS), 'rat is NOT in ENEMY_VISUALS (bespoke → uses ratParts)');
ok(!('skyreaver' in ENEMY_VISUALS), 'a boss is NOT in ENEMY_VISUALS (stays bespoke)');
ok(ENEMY_VISUALS.nonexistentmob === undefined, 'an unknown type is undefined → createEnemy rat fallback');

console.log(failures === 0 ? 'ENEMYVISUALS PASS' : `ENEMYVISUALS FAIL (${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
