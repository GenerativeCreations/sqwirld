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
const AP = await import(url('public/js/armpose.js'));
const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
const CAM = fs.readFileSync('public/js/camassist.js', 'utf8');
const anim = await import('data:text/javascript,' + encodeURIComponent(
  R.animModuleSource(MAIN, (s) => (s.startsWith('./') ? url('public/js/' + s.slice(2)) : url(s.slice(1)))),
));
const C = R.gameConsts(MAIN, CAM);
const env = { createSquirrel: A.createSquirrel, applyGear: A.applyGear, setWeaponThrown: G.setWeaponThrown, anim, remote: R.remoteFields(MAIN) };

const TOL = 0.06;       // u: 3.7 px at the game camera; the torso is BUILT to be cut 0.02-0.04 by the floor at rest
const LIFT_MAX = 0.2;   // u: see B above

const v = new THREE.Vector3();
// the lowest vertex of every visible mesh under `root`, in the group's frame (y = 0 is the floor), as DRAWN:
// a mesh with morph targets (the tail's S and stream, the paws' shapes, the cheeks) at its current weights
function lowest(root, gy, stop = new Set()) {
  let m = Infinity;
  const walk = (o) => {
    if (stop.has(o) || o.visible === false) return;
    if (o.isMesh) {
      const p = o.geometry.attributes.position, morphed = !!(o.morphTargetInfluences && o.morphTargetInfluences.some((x) => x));
      for (let i = 0; i < p.count; i += 2) { (morphed ? o.getVertexPosition(i, v) : v.fromBufferAttribute(p, i)).applyMatrix4(o.matrixWorld); if (v.y - gy < m) m = v.y - gy; }
    }
    for (const c of o.children) walk(c);
  };
  walk(root);
  return m;
}
function parts(ent) {
  ent.group.updateMatrixWorld(true);
  const gy = ent.group.position.y;
  const limbs = new Set([ent.tail, ent.armL, ent.armR, ent.legL, ent.legR, ent.gear]);
  return {
    body: lowest(ent.body, gy, limbs), tail: lowest(ent.tail, gy),
    arms: Math.min(lowest(ent.armL, gy), lowest(ent.armR, gy)), legs: Math.min(lowest(ent.legL, gy), lowest(ent.legR, gy)),
  };
}

// ---- C. PROVEN-FAIL: the shipped belly-flop impact frame, posed by hand ------------------------
console.log('\nSQWIRL FLOOR C: the measurement sees a pose that is through the floor');
{
  const e = A.createSquirrel({ fur: 2, tail: 0, ears: 1, chonk: 5 });
  // main.js before the motion build, abilityAnimT 0.6 (the impact squash peak)
  e.body.rotation.set(1.38, 0, 0); e.body.scale.set(1.75, 0.33, 1.62); e.body.position.set(0, -0.14, 0);
  e.tail.rotation.set(-1.2, 0, 0);
  const p = parts(e);
  ok(p.body < -0.7, `PROVEN-FAIL: the shipped flop's impact frame measures ${p.body.toFixed(3)} u under the floor (the audit measured 0.83)`);
}

// ---- A / B. every grounded frame of every motion ------------------------------------------------
console.log('\nSQWIRL FLOOR A/B: every grounded frame of every motion, chonk 0/5/10, classic and plume tails');
const ALL = R.motions(C, anim.EMOTE_DUR);
const worst = { body: [0, ''], tail: [0, ''], arms: [0, ''], legs: [0, ''] };
let maxLift = [0, ''], frames = 0, motions = 0;
const measured = new Map();
for (const M of ALL) {
  const blocks = M.blocks ? M.blocks : [0, 5, 10].map((c) => ({ chonk: c })).concat([{ chonk: 5, look: { tail: 4 } }]);
  for (const blk of blocks) {
    motions++;
    const tag = `${M.id} ${blk.label || 'chonk ' + blk.chonk}${blk.look ? ' tail ' + blk.look.tail : ''}`;
    R.runMotion(M, env, blk, () => {}, (tm, ent, fr) => {
      const grounded = !M.air && !M.bark && !(fr.y > 1e-6) && !fr.st.jumping;
      if (!grounded) return;
      frames++;
      measured.set(M.id, (measured.get(M.id) || 0) + 1);
      const p = parts(ent);
      for (const k of Object.keys(worst)) if (p[k] < worst[k][0]) worst[k] = [p[k], `${tag} @ t=${tm.toFixed(2)}`];
      const lift = ent.motion ? ent.motion.lift || 0 : 0;
      if (lift > maxLift[0]) maxLift = [lift, `${tag} @ t=${tm.toFixed(2)}`];
    });
  }
}
ok(frames > 5000, `measured ${frames} grounded frames over ${motions} motion x chonk x tail runs`);
for (const [k, [d, at]] of Object.entries(worst)) {
  ok(d >= -TOL, `${k.padEnd(4)} never more than ${TOL} u under the floor: deepest ${d.toFixed(3)}${at ? ` (${at})` : ''}`);
}
ok(maxLift[0] <= LIFT_MAX, `no pose needs the floor to carry it up by more than ${LIFT_MAX} u: largest contact lift ${maxLift[0].toFixed(3)} (${maxLift[1]})`);
// E. the leap-glide lane's landings are in the catalogue measured above
ok(['leap-touch', 'landings', 'glide-land', 'leap'].every((id) => measured.get(id) > 20),
  `the leap's touchdown, the landings compared and the glide landing are measured (${['leap-touch', 'landings', 'glide-land', 'leap'].map((id) => `${id} ${measured.get(id) || 0}`).join(', ')} grounded frames)`);

// ---- D. the HIND mirror --------------------------------------------------------------------------
console.log('\nSQWIRL FLOOR D: armpose.js HIND matches the hind leg actors.js builds');
{
  const e = A.createSquirrel({ chonk: 5 });
  ok(Math.abs(e.legR.position.y - AP.HIND.hipY) < 1e-6, `hip height ${e.legR.position.y} = HIND.hipY ${AP.HIND.hipY}`);
  const leg = e.legR.children.find((c) => c.userData.isHindLeg);
  leg.geometry.computeBoundingBox();
  const bb = leg.geometry.boundingBox;
  // the foot ellipsoid (radius 0.09, scaled 0.52 high and 1.75 long) centred HIND.reach from the hip
  // at HIND.fwd forward of straight down: its sole and its toe are where the mirror says
  const cy = -HINDc(AP.HIND).y, cz = HINDc(AP.HIND).z;
  // 0.02 because the leg's lowest vertex is the ankle ball (0.013 below the foot's own sole) and
  // its toe is a 7x5-segment sphere: this is a drift alarm for the leg, not a fit of its tessellation
  ok(Math.abs(bb.min.y - (cy - AP.HIND.footB)) < 0.02, `the leg reaches the mirror's sole: lowest vertex ${bb.min.y.toFixed(3)} (mirror sole: ${(cy - AP.HIND.footB).toFixed(3)})`);
  ok(Math.abs(bb.max.z - (cz + AP.HIND.footC)) < 0.025, `toe at ${bb.max.z.toFixed(3)} (mirror: ${(cz + AP.HIND.footC).toFixed(3)})`);
}
function HINDc(H) { return { y: H.reach * Math.cos(H.fwd), z: H.reach * Math.sin(H.fwd) }; }

console.log(failed ? `\nSQWIRL FLOOR FAIL (${failed})` : '\nSQWIRL FLOOR PASS');
process.exit(failed ? 1 : 0);
