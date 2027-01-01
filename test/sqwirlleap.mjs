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

const R = await import(url('scripts/sqwirl-rig.mjs'));
const THREE = await import(url('public/vendor/three/three.module.js'));
const A = await import(url('public/js/actors.js'));
const G = await import(url('public/js/grip.js'));
const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
const CAM = fs.readFileSync('public/js/camassist.js', 'utf8');
const anim = await import('data:text/javascript,' + encodeURIComponent(
  R.animModuleSource(MAIN, (s) => (s.startsWith('./') ? url('public/js/' + s.slice(2)) : url(s.slice(1)))),
));
const C = R.gameConsts(MAIN, CAM);
const env = { createSquirrel: A.createSquirrel, applyGear: A.applyGear, setWeaponThrown: G.setWeaponThrown, anim, remote: R.remoteFields(MAIN) };
const ALL = R.motions(C, anim.EMOTE_DUR);
const M = (id) => ALL.find((m) => m.id === id);

const TOUCH = 0.02; // u above the floor that counts as touching (contact's own tolerance is 0.012)
const v = new THREE.Vector3();
const lowest = (root, f = () => true) => {
  let m = Infinity;
  root.traverse((o) => { if (!o.isMesh || !f(o) || o.visible === false) return; const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); if (v.y < m) m = v.y; } });
  return m;
};
// Every 60 Hz frame from `from` to `to` (s, motion time) of a motion: the WORLD height (the harness's
// floor is y = 0) of the lowest point of each forepaw, each hind leg, the trunk and the head.
function trace(motion, blk, from, to) {
  const rows = [];
  const Mx = { ...motion, dt: 1 / 60, t0: from, n: Math.round((to - from) * 60) + 1 };
  R.runMotion(Mx, env, blk, () => {}, (tm, ent, fr) => {
    ent.group.updateMatrixWorld(true);
    rows.push({
      tm, grounded: !(fr.y > 1e-6),
      pawL: lowest(ent.elbowL, (o) => o.userData.isPaw), pawR: lowest(ent.elbowR, (o) => o.userData.isPaw),
      footL: lowest(ent.legL), footR: lowest(ent.legR),
      trunk: lowest(ent.trunk, (o) => o.userData.isTrunk), head: lowest(ent.head),
    });
  });
  return rows;
}
const firstTouch = (rows, key) => { const r = rows.find((x) => x[key] <= TOUCH); return r ? r.tm : Infinity; };
const ms = (s) => (Number.isFinite(s) ? `${Math.round(s * 1000)} ms` : 'never');

// ---- A. the leap ----------------------------------------------------------------------------------
console.log('\nSQWIRL LEAP A: the leap lands forepaws first; the hind feet plant a beat later');
const numbers = [];
const leapCases = [
  ['the long leap (10.5 u/s)', M('leap-touch'), (c) => ({ chonk: c })],
  ['the tap leap (7 u/s)', M('landings'), (c) => ({ chonk: c, kind: 'leap' })],
  ['a REMOTE tap leap', M('landings'), (c) => ({ chonk: c, kind: 'leap', remote: true })],
];
for (const [name, motion, blk] of leapCases) {
  for (const chonk of [0, 5, 10]) {
    const rows = trace(motion, blk(chonk), -0.05, 0.25);
    const td = rows.find((r) => r.grounded);
    const fore = Math.min(td.pawL, td.pawR), hind = Math.min(td.footL, td.footR);
    const first = ['pawL', 'pawR', 'footL', 'footR', 'trunk', 'head'].reduce((a, k) => (td[k] < td[a] ? k : a), 'pawL');
    const hindAt = Math.min(firstTouch(rows, 'footL'), firstTouch(rows, 'footR'));
    const delay = hindAt - td.tm;
    numbers.push({ leap: name, chonk, first, foreAt: +fore.toFixed(3), hindAt: +hind.toFixed(3), hindDelayMs: Math.round(delay * 1000) });
    ok(first.startsWith('paw') && fore <= TOUCH && hind > fore + 0.05,
      `${name}, chonk ${chonk}: at touchdown the ${first === 'pawL' || first === 'pawR' ? 'forepaws are' : first + ' is'} lowest (paws ${fore.toFixed(3)} u, hind feet ${hind.toFixed(3)} u, head ${td.head.toFixed(3)} u)`);
    ok(delay >= 0.06 - 1e-6 && delay <= 0.14 + 1e-6, `…and the hind feet plant ${ms(delay)} later (Lee et al. 2025: 60-140 ms)`);
  }
}

// ---- B. the standing jump -------------------------------------------------------------------------
console.log('\nSQWIRL LEAP B: a standing jump does NOT land forepaws first');
for (const chonk of [0, 5, 10]) {
  const rows = trace(M('landings'), { chonk, kind: 'stand' }, -0.05, 0.3);
  const td = rows.find((r) => r.grounded);
  const fore = Math.min(td.pawL, td.pawR), hind = Math.min(td.footL, td.footR);
  const hindAt = Math.min(firstTouch(rows, 'footL'), firstTouch(rows, 'footR')) - td.tm;
  const foreAt = Math.min(firstTouch(rows, 'pawL'), firstTouch(rows, 'pawR')) - td.tm;
  numbers.push({ leap: 'standing tap jump', chonk, first: hindAt <= foreAt ? 'hind feet' : 'forepaws', foreAt: +fore.toFixed(3), hindAt: +hind.toFixed(3), hindTouchMs: Math.round(hindAt * 1000) });
  // THE CUTENESS PASS tightens this pin (it was hindAt < 0.2): the hind feet used to settle onto the
  // ground over the jump pose's own landing blend, 50-130 ms of hovering after touchdown; a hind-feet
  // landing now plants (armpose.js HIND_LAND), so they are on the ground on the touchdown frame itself.
  ok(hind < fore - 0.2 && hindAt <= 1e-9 && foreAt === Infinity, `chonk ${chonk}: the hind feet take the ground on the touchdown frame (${ms(hindAt)} after touchdown; it was 50-130), the forepaws never do (${fore.toFixed(3)} u up at touchdown)`);
}
// PROVEN-FAIL for A: the measurement tells the two apart (the standing jump would fail A's test)
{
  const rows = trace(M('landings'), { chonk: 5, kind: 'stand' }, -0.05, 0.2);
  const td = rows.find((r) => r.grounded);
  ok(!(Math.min(td.pawL, td.pawR) <= TOUCH && Math.min(td.footL, td.footR) > 0.05), 'PROVEN-FAIL: A\'s forepaws-first test rejects the standing jump\'s landing');
}

// ---- C. the glide landing -------------------------------------------------------------------------
console.log('\nSQWIRL LEAP C: the glide lands on all four limbs nearly together');
for (const chonk of [0, 5, 10]) {
  const rows = trace(M('glide-land'), { chonk }, -0.3, 0.2);
  const t = ['pawL', 'pawR', 'footL', 'footR'].map((k) => firstTouch(rows, k));
  const spread = Math.max(...t) - Math.min(...t);
  numbers.push({ glideLand: true, chonk, firstContactMs: t.map((x) => Math.round(x * 1000)), spreadMs: Math.round(spread * 1000) });
  ok(t.every(Number.isFinite) && spread <= 1 / 60 + 1e-6, `chonk ${chonk}: the four limbs touch within ${ms(spread)} of each other (first contacts ${t.map((x) => ms(x)).join(' / ')} from touchdown)`);
}

// ---- D. the membrane ------------------------------------------------------------------------------
console.log('\nSQWIRL LEAP D: the membrane costs nothing furled, opens in 0.15-0.25 s, and is behind one switch');
{
  const sq = A.createSquirrel({ chonk: 5 });
  let meshes = 0; sq.group.traverse((o) => { if (o.isMesh && !o.userData.isContactShadow && (o === sq.trunk || !o.userData.isTrunk)) meshes++; });
  ok(sq.patagium && !sq.patagium.skinOn && sq.trunk.geometry.drawRange.count === sq.patagium.base,
    'a new sqwirl builds its membrane into the trunk\'s own mesh, outside the trunk\'s draw range (nothing drawn, no draw call of its own)');
  ok(!('mesh' in sq.patagium), '…and it has no mesh of its own to bolt on (the leap-glide lane\'s was a separate sheet)');
  ok(A.hasGliderMembrane(sq, {}) === true && /export function hasGliderMembrane\(entity, st\) \{[^}]*return true;\s*\}/.test(fs.readFileSync('public/js/patagium.js', 'utf8')),
    'hasGliderMembrane is the one switch, and it grants the membrane to everyone (gliding stays everyone\'s)');
  // idle, a walk, a standing jump, a leap: never visible
  let everVisible = false;
  for (const id of ['idle', 'walk', 'jump', 'leap', 'climb', 'ability-bellyflop']) {
    R.runMotion(M(id), env, { chonk: 5 }, () => {}, (tm, ent) => { if (ent.patagium.skinOn) everVisible = true; });
  }
  ok(!everVisible, 'idle, walk, jump, leap, climb and the belly flop never draw it');
  // the glide: open time, triangles, and furled again after the landing
  let openAt = null, full = null, drawn = 0, closedAfter = null;
  const Mg = M('glide-flight');
  const land = 1.6 + 1.0 / C.GLIDE_SINK_BASE;
  R.runMotion({ ...Mg, dt: 1 / 60, n: Math.round(3 * 60) }, env, { chonk: 5 }, () => {}, (tm, ent, fr) => {
    const P = ent.patagium;
    if (fr.st.gliding && openAt === null) openAt = tm;
    if (openAt !== null && full === null && P.open >= 0.999) full = tm;
    if (P.skinOn) drawn = Math.max(drawn, P.drawn || 0);
    if (tm > land && closedAfter === null && !P.skinOn) closedAfter = tm - land;
  });
  const opening = full - openAt;
  numbers.push({ membrane: true, trianglesDrawn: drawn, opensInS: +opening.toFixed(3), furledAfterLandingS: closedAfter === null ? null : +closedAfter.toFixed(3) });
  ok(opening >= 0.15 - 1e-6 && opening <= 0.25 + 1e-6, `it opens over ${ms(opening)} from the glide's first frame (the brief: 0.15-0.25 s)`);
  // (the glider-body lane: 84 -> 120, because the join is now a fillet off the trunk's surface, three
  // rows a sheet instead of two; still tens a side, and inside the trunk's own draw call)
  ok(drawn > 0 && drawn <= 120, `…as ${drawn} triangles (both sides, back and belly sheets, inside the trunk's draw call): tens a side, not hundreds`);
  ok(closedAfter !== null && closedAfter <= 0.25, `…and it is furled and invisible again ${closedAfter === null ? 'never' : ms(closedAfter)} after the touchdown`);
}

// ---- F. the join ------------------------------------------------------------------------------
console.log('\nSQWIRL LEAP F: the wing grows out of the body (the join is the body\'s own surface, normal and colour)');
{
  const near = (a, b, e) => Math.abs(a - b) <= e;
  for (const chonk of [0, 5, 10]) {
    let worstGap = 0, worstN = 0, worstC = 0, belly = 1, shown = false;
    R.runMotion({ ...M('glide-flight'), dt: 1 / 60, n: 1, t0: 0.9 }, env, { chonk, look: { fur: 2, belly: 0 } }, () => {}, (tm, ent) => {
      const P = ent.patagium, g = ent.trunk.geometry, pos = g.attributes.position.array, nor = g.attributes.normal.array, col = g.attributes.color.array;
      shown = P.skinOn;
      // every ROOT vertex of the skin (a vertex at a root point) sits on the trunk's surface: the nearest
      // trunk vertex-free check is the root itself, found by the same ray at build; here, that the root
      // rows the renderer draws are the roots, with the trunk's normal and colour at that point
      for (const s of [1, -1]) for (const r of P.roots[s]) for (const h of [r.T, r.B]) {
        let best = Infinity, bi = -1;
        for (let v = P.base; v < P.base + P.skin; v++) { const d = Math.hypot(pos[v * 3] - h.p[0], pos[v * 3 + 1] - h.p[1], pos[v * 3 + 2] - h.p[2]); if (d < best) { best = d; bi = v; } }
        worstGap = Math.max(worstGap, best);
        const dn = Math.acos(Math.max(-1, Math.min(1, nor[bi * 3] * h.n[0] + nor[bi * 3 + 1] * h.n[1] + nor[bi * 3 + 2] * h.n[2]))) * 180 / Math.PI;
        worstN = Math.max(worstN, dn);
      }
      // the underside is one stomach: the belly-side roots are the belly colour, as the trunk now is
      const bc = P.bellyC;
      for (const s of [1, -1]) for (let i = 1; i < P.roots[s].length - 1; i++) {
        const b = P.roots[s][i].B.p;
        let bi = -1, best = Infinity;
        for (let v = P.base; v < P.base + P.skin; v++) { const d = Math.hypot(pos[v * 3] - b[0], pos[v * 3 + 1] - b[1], pos[v * 3 + 2] - b[2]); if (d < best) { best = d; bi = v; } }
        const dc = Math.hypot(col[bi * 3] - bc[0], col[bi * 3 + 1] - bc[1], col[bi * 3 + 2] - bc[2]);
        worstC = Math.max(worstC, dc);
      }
      // and the trunk's own underside took the belly colour too
      let w = 0, n = 0;
      for (let v = 0; v < P.base; v++) if (P.bellyW[v] > 0.99) { n++; w += Math.hypot(col[v * 3] - bc[0], col[v * 3 + 1] - bc[1], col[v * 3 + 2] - bc[2]); }
      belly = n ? w / n : 1;
    });
    ok(shown && worstGap < 1e-5 && worstN < 0.1, `chonk ${chonk}: the wing's root rows lie on the trunk's surface (gap ${worstGap.toExponential(1)} u) with the trunk's own normal there (${worstN.toFixed(4)} degrees apart): no seam, no shading step`);
    ok(worstC < 0.02 && belly < 0.02, `…and underneath it is one stomach: the wing's belly-side roots and the trunk's underside are the belly colour (off by ${worstC.toFixed(3)} / ${belly.toFixed(3)})`);
  }
}

// ---- E. the face stays forward ----------------------------------------------------------------------
console.log('\nSQWIRL LEAP E: the head looks ahead in the reach and the glide, not at the ground');
{
  const q = new THREE.Quaternion(), f = new THREE.Vector3();
  const faceDown = (ent) => { ent.head.getWorldQuaternion(q); f.set(0, 0, 1).applyQuaternion(q); return Math.atan2(-f.y, Math.hypot(f.x, f.z)) * 180 / Math.PI; };
  const at = (motion, blk, when) => { let d = null; R.runMotion({ ...motion, dt: 1 / 60, n: 1, t0: when }, env, blk, () => {}, (tm, ent) => { d = faceDown(ent); }); return d; };
  const leapReach = at(M('leap-touch'), { chonk: 5 }, -0.05), glide = at(M('glide-flight'), { chonk: 5 }, 0.9); // (the cruise: the variants sheet's motion is gone with the variants)
  ok(leapReach < 55, `the leap's reach: the face looks ${leapReach.toFixed(0)} degrees below level, at the landing ahead (a level body with its head at rest looks ~90 down)`);
  ok(glide < 45, `the glide: the face looks ${glide.toFixed(0)} degrees below level, where it is going`);
}

if (process.argv.includes('--json')) fs.writeFileSync(process.argv[process.argv.indexOf('--json') + 1], JSON.stringify(numbers, null, 1));
console.log(failed ? `\nSQWIRL LEAP FAIL (${failed})` : '\nSQWIRL LEAP PASS');
process.exit(failed ? 1 : 0);
