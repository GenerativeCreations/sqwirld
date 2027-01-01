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
const deg = (r) => r * 180 / Math.PI;
const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.dot(b))));

// the largest one-frame rotation step of the body (against the world) and of the tail and right arm
// (against the body), the measurer's snap definition
function snaps(motion, blk = { chonk: 5 }) {
  const prev = {}, worst = { body: 0, tail: 0, arm: 0 };
  const q = new THREE.Quaternion();
  R.runMotion(motion, env, blk, () => {}, (tm, ent) => {
    for (const [k, o] of [['body', ent.body], ['tail', ent.tail], ['arm', ent.armR]]) {
      if (k === 'body') q.copy(ent.group.quaternion).multiply(o.quaternion); else q.copy(o.quaternion);
      if (prev[k]) worst[k] = Math.max(worst[k], deg(angle(prev[k], q)));
      prev[k] = q.clone();
    }
  });
  return worst;
}

console.log('\nSQWIRL MOTION A: no state change is a one-frame cut (largest step per 60 Hz frame, chonk 5)');
// Limits: well under the audit's cuts (88 to 168 deg) and above the fastest INTENDED motion in these
// sequences (the launch pop: arms reach up over ~3 frames, 31 deg a frame).
const LIM = { body: 20, tail: 35, arm: 35 };
for (const id of ['glide', 'leap', 'mantle', 'jump', 'jump-full', 'climb', 'climb-down', 'climb-round', 'climb-foot', 'climb-back', 'drop']) {
  const w = snaps(M(id));
  ok(w.body <= LIM.body && w.tail <= LIM.tail && w.arm <= LIM.arm,
    `${id.padEnd(9)} body ${w.body.toFixed(1)} / tail ${w.tail.toFixed(1)} / arm ${w.arm.toFixed(1)} deg (limits ${LIM.body} / ${LIM.tail} / ${LIM.arm})`);
}

console.log('\nSQWIRL MOTION B: the 180 degree turn is a whip, not a cut');
{
  const w = snaps(M('turn'));
  ok(w.body < 45, `a reversal's largest body step is ${w.body.toFixed(1)} deg a frame (was 180: the heading snapped)`);
  // and the body still gets there briskly: within 0.2 s of the reversal it faces the new way
  let facingAt = null;
  const q = new THREE.Quaternion(), f = new THREE.Vector3();
  R.runMotion(M('turn'), env, { chonk: 5 }, () => {}, (tm, ent) => {
    if (tm < 0 || facingAt !== null) return;
    ent.group.updateMatrixWorld(true); ent.body.getWorldQuaternion(q);
    f.set(0, 0, 1).applyQuaternion(q);
    if (f.z < -0.9) facingAt = tm;
  });
  ok(facingAt !== null && facingAt <= 0.2, `…and faces the new heading (within 25 deg) ${facingAt === null ? 'never' : `at t = ${facingAt.toFixed(3)} s`}: responsive, nothing waits on it`);
}

console.log('\nSQWIRL MOTION C: the glide bank is visible and frame-rate independent');
{
  const roll = {};
  const q = new THREE.Quaternion(), x = new THREE.Vector3();
  for (const hz of [30, 60, 144]) {
    let r = 0;
    R.runMotion(M('glide-bank'), env, { chonk: 5, hz }, () => {}, (tm, ent) => {
      if (tm < 0.8 || tm > 1.3) return; // steady full-right steering
      ent.group.updateMatrixWorld(true); ent.body.getWorldQuaternion(q);
      x.set(1, 0, 0).applyQuaternion(q);
      r = Math.max(r, Math.abs(deg(Math.asin(Math.max(-1, Math.min(1, x.y))))));
    });
    roll[hz] = r;
  }
  ok(roll[60] >= 15, `full steering banks ${roll[60].toFixed(1)} deg at 60 fps (was 3.8: the size of the idle sway)`);
  ok(Math.abs(roll[30] - roll[60]) < 1.5 && Math.abs(roll[144] - roll[60]) < 1.5, `…and the same at 30 / 60 / 144 fps: ${roll[30].toFixed(1)} / ${roll[60].toFixed(1)} / ${roll[144].toFixed(1)} (was 7.6 / 3.8 / 1.6)`);
  // INTO the turn: steering right (yaw increasing: the nose swings toward the body's +X) drops +X
  let side = 0;
  R.runMotion(M('glide-bank'), env, { chonk: 5 }, () => {}, (tm, ent) => {
    if (tm < 0.9 || tm > 1.2) return;
    ent.group.updateMatrixWorld(true); ent.body.getWorldQuaternion(q);
    side += x.set(1, 0, 0).applyQuaternion(q).y;
  });
  ok(side < 0, 'the bank leans INTO the turn (the side the nose turns toward goes down)');
}

console.log('\nSQWIRL MOTION D: remote players see the jump and its landing');
{
  ok(env.remote.includes('jumping') && env.remote.includes('jumpVel'), `the remote call site passes jumping and jumpVel (fields: ${env.remote.join(', ')})`);
  // a remote standing jump: the same stretch as the local one (not an idle float) and a landing
  const shapes = { local: [], remote: [] };
  let remoteBrace = 0;
  for (const remote of [false, true]) {
    R.runMotion(M('jump'), env, { chonk: 5, remote }, () => {}, (tm, ent) => {
      if (tm > 0.05 && tm < 0.15) shapes[remote ? 'remote' : 'local'].push((ent.trunk || ent.body).scale.y);
      if (remote && ent.motion && ent.motion.sp) remoteBrace = Math.max(remoteBrace, ent.motion.sp.brace);
    });
  }
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  ok(mean(shapes.remote) > 1.1, `a remote's rising jump is stretched like the local one (trunk y ${mean(shapes.remote).toFixed(3)} vs local ${mean(shapes.local).toFixed(3)}; an idle float is 1)`);
  ok(remoteBrace > 0.3, `…and lands with the landing beat (brace ${remoteBrace.toFixed(2)})`);
}

console.log('\nSQWIRL MOTION E: the landing scales with impact and chonk');
{
  const squash = (id, chonk) => {
    let min = 1, settle = 0;
    R.runMotion(M(id), env, { chonk }, () => {}, (tm, ent) => {
      if (id === 'drop' && tm < 0) return;
      if (id === 'jump' && tm < 0.8) return;
      const y = (ent.trunk || ent.body).scale.y; min = Math.min(min, y); if (Math.abs(y - 1) > 0.035) settle = tm;   // past the idle's own breath (charm.js, 0.028)
    });
    return { peak: 1 - min, settle };
  };
  const tap = squash('jump', 5), drop = [0, 5, 10].map((c) => squash('drop', c));
  ok(tap.peak > 0.05, `a tap jump lands with a squash (${tap.peak.toFixed(3)}; the standing jump had no landing beat)`);
  ok(drop[1].peak > tap.peak * 1.2, `a 3 u drop (8.8 u/s) lands harder than a tap (5.7 u/s): ${drop[1].peak.toFixed(3)} vs ${tap.peak.toFixed(3)}`);
  ok(drop[0].peak < drop[1].peak && drop[1].peak < drop[2].peak, `heavier lands harder: chonk 0 / 5 / 10 squash ${drop.map((d) => d.peak.toFixed(3)).join(' / ')}`);
  ok(drop[2].peak < drop[0].peak * 2, '…subtly (chonk 10 less than twice chonk 0)');
  ok(drop[0].settle <= drop[2].settle, `…and settles slower: ${drop.map((d) => d.settle.toFixed(2)).join(' / ')} s`);
}

console.log(failed ? `\nSQWIRL MOTION FAIL (${failed})` : '\nSQWIRL MOTION PASS');
process.exit(failed ? 1 : 0);
