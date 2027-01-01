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
const MO = await import(url('public/js/motion.js'));
const FG = await import(url('shared/facegeom.js'));
const SF = await import('../shared/sqwirlform.js');
const IP = await import(url('shared/interp.js'));
const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
const CAM = fs.readFileSync('public/js/camassist.js', 'utf8');
const anim = await import('data:text/javascript,' + encodeURIComponent(
  R.animModuleSource(MAIN, (s) => (s.startsWith('./') ? url('public/js/' + s.slice(2)) : url(s.slice(1)))),
));
const C = R.gameConsts(MAIN, CAM);
const env = { createSquirrel: A.createSquirrel, applyGear: A.applyGear, setWeaponThrown: G.setWeaponThrown, anim, remote: R.remoteFields(MAIN) };
const deg = (r) => r * 180 / Math.PI;
const PLAIN = C.BASE_SPEED, GEAR = C.BASE_SPEED * 1.15, SHIFT = C.BASE_SPEED * C.SPRINT_MULT;
const v3 = new THREE.Vector3();
// the lowest point of a mesh as drawn (morphs applied): its height, and where it is (the sole)
const sole = new THREE.Vector3();
const lowest = (mesh) => { let m = Infinity; const p = mesh.geometry.attributes.position; for (let i = 0; i < p.count; i++) { mesh.getVertexPosition(i, v3).applyMatrix4(mesh.matrixWorld); if (v3.y < m) { m = v3.y; sole.copy(v3); } } return m; };
const tagged = (root, tag) => { let r = null; root.traverse((o) => { if (!r && o.userData && o.userData[tag]) r = o; }); return r; };

// Run a speed profile v(tm) (u/s along +Z, moving while > 0; `sprint(tm)` the local Shift bit, or none
// for a REMOTE) from tm = a to b, calling each(tm, ent) after every 60 Hz frame.
function run({ chonk = 5, look = {}, gear = null, remote = false, path = null }, v, sprint, a, b, each, st = () => ({})) {
  let z = 0;
  const M = {
    id: 't', n: Math.round((b - a) * 60) + 1, dt: 1 / 60, t0: a, warm: 1, gear,
    at: (tm) => {
      if (path) { const p = path(tm); return { st: { moving: p.moving, sprinting: p.sprinting, attackAnimT: 1, abilityAnimT: 1 }, x: p.x, z: p.z, yaw: p.rot }; }
      const sp = v(tm); z += sp / 60;
      return { st: { moving: sp > 0, sprinting: sprint ? !!sprint(tm) : undefined, attackAnimT: 1, abilityAnimT: 1, ...st(tm) }, x: 0, z };
    },
  };
  return R.runMotion(M, env, { chonk, look, gear, remote }, () => {}, (tm, ent) => { ent.group.updateMatrixWorld(true); each(tm, ent); });
}
const pitchOf = (ent) => { const f = new THREE.Vector3(0, 0, 1).applyQuaternion(ent.body.quaternion); return Math.atan2(-f.y, f.z); };

// ---- A. plain movement is upright ----------------------------------------------------------------
console.log('\nSQWIRL GALLOP A: plain movement (no Shift) is an upright scamper, and calm');
for (const [label, v] of [['the crouch-walk 3.15 u/s', PLAIN * 0.45], ['plain 7 u/s', PLAIN], ['plain +15% gear 8.05 u/s', GEAR]]) {
  for (const chonk of [0, 5, 10]) {
    const p = [], tailW = [], lift = []; const keys = new Set();
    run({ chonk }, () => v, () => false, 0, 2, (tm, ent) => {
      if (tm < 0.5) return;
      p.push(pitchOf(ent)); lift.push(ent.motion.lift || 0); keys.add(ent.motion.key);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(ent.tail.getWorldQuaternion(new THREE.Quaternion()));
      tailW.push(Math.atan2(-up.z, up.y));
    });
    const mean = p.reduce((s, x) => s + x, 0) / p.length, pp = (a) => Math.max(...a) - Math.min(...a);
    let liftStep = 0; for (let i = 1; i < lift.length; i++) liftStep = Math.max(liftStep, Math.abs(lift[i] - lift[i - 1]));
    ok([...keys].join() === 'move' && deg(mean) < 12 && deg(pp(p)) < 3 && deg(pp(tailW)) < 12 && liftStep < 0.01,
      `${label}, chonk ${chonk}: the scamper (${[...keys].join()}), lean ${deg(mean).toFixed(1)} deg (< 12; the bound leaned 27), rock ${deg(pp(p)).toFixed(1)} deg (< 3; was 25), tail swing against the ground ${deg(pp(tailW)).toFixed(1)} deg (< 12; was 45), worst floor-contact step ${liftStep.toFixed(3)} u (< 0.01; was 0.093)`);
  }
}

// ---- B. Shift is four legs -----------------------------------------------------------------------
console.log('\nSQWIRL GALLOP B: Shift gallops, the forepaws plant, nothing sinks into the floor');
{
  // the forelimb, as armpose.js FORE restates it, against grip.js (which actors.js builds the arm from)
  const F = AP.FORE;
  ok(F.sx === G.SHOULDER.x && F.sy === G.SHOULDER.y && F.sz === G.SHOULDER.z && F.ux === G.ELBOW.x && F.uy === G.ELBOW.y && F.uz === G.ELBOW.z && F.uzPerBodyW === G.ELBOW_Z_PER_BODYW && F.fx === G.PAW.x && F.fy === G.PAW.y && F.fz === G.PAW.z,
    'armpose.js FORE mirrors grip.js SHOULDER / ELBOW / PAW (the gallop solves its forepaws on the real limb)');
  // the paw's hang below the wrist (armpose.js pawHang) against the rig's paw, the forearm swept from
  // sloping back to level to past it
  {
    const sq = A.createSquirrel({ chonk: 5 }), W = new THREE.Vector3(G.PAW.x, G.PAW.y, G.PAW.z);
    let worst = 0;
    for (const [x, el] of [[1.2, -0.5], [0.9, -0.5], [0.6, -0.5], [-0.3, 0.7], [0, 0.7], [0.3, 0.7], [0.6, 0.7], [0.9, 0.7], [1.2, 0.7], [1.5, 0.7], [1.8, 0.7]]) {
      sq.armR.rotation.set(x, 0, 0.1); sq.elbowR.rotation.set(el, 0, 0); sq.group.updateMatrixWorld(true);
      const wrist = sq.elbowR.localToWorld(W.clone()), fa = wrist.clone().sub(sq.elbowR.getWorldPosition(new THREE.Vector3()));
      worst = Math.max(worst, Math.abs((wrist.y - lowest(sq.pawR)) - AP.pawHang(Math.atan2(fa.z, -fa.y))));
    }
    ok(worst < 0.008, `the paw's hang below the wrist is the rig's to ${worst.toFixed(4)} u over the forearm's whole swing (the old fixed 0.065 along the forearm was 0.05 u out with it reaching forward)`);
  }
  // THE SPINE IS LEVEL (the owner: "go full horizontal four legged run when holding shift"): the trunk's
  // long axis off upright, through a stride
  for (const chonk of [0, 5, 10]) {
    let lo = Infinity, hi = -Infinity;
    run({ chonk }, () => SHIFT, () => true, 0, 1.5, (tm, ent) => {
      if (tm < 0.5) return;
      const y = new THREE.Vector3(0, 1, 0).applyQuaternion(ent.body.quaternion), a = deg(Math.atan2(y.z, y.y));
      lo = Math.min(lo, a); hi = Math.max(hi, a);
    });
    const want = chonk === 10 ? 72 : 80;
    ok(lo > want && hi < 95, `chonk ${chonk}: the spine runs ${lo.toFixed(0)}-${hi.toFixed(0)} degrees off upright through the stride (> ${want}; the first gallop held 49-66)`);
  }
  for (const speed of [SHIFT, SHIFT * 1.15]) for (const chonk of [0, 5, 10]) {
    const on = [0, 0], lowP = [Infinity, Infinity], lowF = Infinity; let n = 0, lowFeet = Infinity, lowTrunk = Infinity; const keys = new Set();
    const slide = [0, 0], prev = [null, null]; let dist = 0, lastZ = null;
    run({ chonk }, () => speed, () => true, 0, 2.2, (tm, ent) => {
      if (tm < 0.5) return;
      n++; keys.add(ent.motion.key);
      const gz = ent.group.position.z; if (lastZ !== null) dist += gz - lastZ; lastZ = gz;
      [ent.pawL, ent.pawR].forEach((paw, k) => {
        const y = lowest(paw); lowP[k] = Math.min(lowP[k], y);
        if (y < 0.025) { on[k]++; if (prev[k] !== null) slide[k] += Math.abs(sole.z - prev[k]); prev[k] = sole.z; } else prev[k] = null;
      });
      lowFeet = Math.min(lowFeet, lowest(tagged(ent.legL, 'isHindLeg')), lowest(tagged(ent.legR, 'isHindLeg')));
      lowTrunk = Math.min(lowTrunk, lowest(ent.trunk));
    });
    const frac = on.map((x) => x / n);
    ok([...keys].join() === 'gallop' && frac[0] > 0.1 && frac[1] > 0.1,
      `${speed.toFixed(2)} u/s, chonk ${chonk}: galloping, and BOTH forepaws plant (on the floor ${(frac[0] * 100).toFixed(0)}% / ${(frac[1] * 100).toFixed(0)}% of the time; the bound's never reached it at chonk 0)`);
    ok(Math.min(...lowP) >= -MO.CONTACT.paw - 0.003 && lowFeet >= -MO.CONTACT.foot - 0.003 && lowTrunk >= -MO.CONTACT.body - 0.003,
      `…and nothing sinks: the lowest forepaw ${Math.min(...lowP).toFixed(3)}, hind foot ${lowFeet.toFixed(3)}, trunk ${lowTrunk.toFixed(3)} u (tolerances ${MO.CONTACT.paw} / ${MO.CONTACT.foot} / ${MO.CONTACT.body})`);
    ok(slide[0] / dist < 0.08 && slide[1] / dist < 0.08, `…and a planted forepaw holds its ground: its sole slides ${(slide[0] / dist).toFixed(3)} / ${(slide[1] / dist).toFixed(3)} u per u travelled (< 0.08)`);
  }
}

// ---- C. no pops ----------------------------------------------------------------------------------
console.log('\nSQWIRL GALLOP C: Shift down, Shift up and the stop blend, they do not pop');
{
  // A pop is a one-frame step bigger than the gaits' own: the gallop's forelimbs swing ~35 degrees a
  // frame at 4.5 strides a second by design, so each transition is read against the worst step of the
  // steady gaits on either side of it (plus a quarter), and the body against a fixed bound too.
  const steps = (v, sp, a, b, chonk) => {
    let prevQ = null, prevY = null, prevA = null, body = 0, y = 0, arm = 0;
    run({ chonk }, v, sp, a, b, (tm, ent) => {
      const q = ent.group.quaternion.clone().multiply(ent.body.quaternion), aq = ent.armL.quaternion.clone();
      if (prevQ && tm > a + 0.05) { body = Math.max(body, deg(2 * Math.acos(Math.min(1, Math.abs(q.dot(prevQ)))))); arm = Math.max(arm, deg(2 * Math.acos(Math.min(1, Math.abs(aq.dot(prevA)))))); y = Math.max(y, Math.abs(ent.body.position.y - prevY)); }
      prevQ = q; prevA = aq; prevY = ent.body.position.y;
    });
    return { body, y, arm };
  };
  const cases = [
    ['Shift down at 0, up at 1.2 s, running at 7', (tm) => (tm < 0 ? PLAIN : tm < 1.2 ? SHIFT : PLAIN), (tm) => tm >= 0 && tm < 1.2],
    ['a stop out of the gallop', (tm) => (tm < 0 ? SHIFT : 0), (tm) => tm < 0],
    ['a start straight into the gallop', (tm) => (tm < 0 ? 0 : SHIFT), (tm) => tm >= 0],
  ];
  // the change carried is ~50 degrees of pitch (upright 8 to level 57) and 0.2 u of height: cut, it is
  // one frame; blended, no frame may take more than a fifth of it
  for (const chonk of [0, 10]) {
    const g = steps(() => SHIFT, () => true, 0, 1.5, chonk);
    for (const [label, v, sp] of cases) {
      const w = steps(v, sp, -0.5, 2, chonk);
      const yCap = Math.max(0.08, g.y * 1.1);
      ok(w.body < 10 && w.y < yCap && w.arm <= g.arm * 1.25,
        `${label}, chonk ${chonk}: worst one-frame step ${w.body.toFixed(1)} deg of body (< 10), ${w.y.toFixed(3)} u of height (< ${yCap.toFixed(3)}: the steady gallop's own ${g.y.toFixed(3)} + 10%), ${w.arm.toFixed(1)} deg of forelimb (the steady gallop's own swing reaches ${g.arm.toFixed(1)}; + 25%)`);
    }
  }
}

// ---- D. the weapon -------------------------------------------------------------------------------
console.log('\nSQWIRL GALLOP D: a held weapon straps to the back in the gallop and is drawn again');
{
  const sword = { w: ['twigSword', 2] };
  const at = {};
  run({ gear: sword }, (tm) => (tm < 1.5 ? SHIFT : 0), (tm) => tm < 1.5, 0, 3, (tm, ent) => {
    for (const k of [0.6, 0.9, 1.0, 2.0, 2.8]) if (Math.abs(tm - k) < 1e-6) at[k] = !!ent.weaponMesh.userData.stowed;
  }, (tm) => ({ attackAnimT: tm >= 0.9 && tm < 0.9 + 1 / 3 ? (tm - 0.9) * 3 : 1 }));
  ok(at[0.6] === true, 'galloping: strapped to the back (both forepaws are on the ground)');
  ok(at[0.9] === false || at[1.0] === false, 'a swing out of the gallop draws it (and stands the squirrel up into the swing)');
  ok(at[2.0] === true && at[2.8] === false, 'stopped: still strapped through the stop on all fours (J), back in the paw once it sits up');
  let scamperStowed = false;
  run({ gear: sword }, () => GEAR, () => false, 0, 1, (tm, ent) => { if (ent.weaponMesh.userData.stowed) scamperStowed = true; });
  ok(!scamperStowed, 'the plain scamper keeps it in the paw at every frame (the owner: arms free to swing and hold a weapon)');
}

// ---- E. other players ----------------------------------------------------------------------------
console.log('\nSQWIRL GALLOP E: a remote gallops on its sprint bit; without one, off its speed through the netcode path');
function netPath(v, seconds, seed) {
  let r = seed; const rnd = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
  const moves = []; let t = 0, acc = 0;
  while (t < seconds + 1) { const dt = 1 / 60 + (rnd() - 0.5) * 0.003 + (rnd() < 0.02 ? 0.03 : 0); t += dt; acc += dt; if (acc > 1 / 15) { acc = 0; moves.push({ z: v * t, arrive: t + 0.04 + rnd() * 0.04 }); } }
  const snaps = [];
  for (let ts = 0.1; ts < seconds + 1; ts += 0.1) { const got = moves.filter((m) => m.arrive <= ts); if (got.length) snaps.push({ ts, z: got[got.length - 1].z, arrive: ts + 0.04 + rnd() * 0.05 }); }
  const clock = IP.createPlayoutClock(), buf = [], out = []; let k = 0;
  for (let f = 0; f < (seconds + 1) * 60; f++) {
    const now = f / 60;
    while (k < snaps.length && snaps[k].arrive <= now) { clock.observe(snaps[k].ts * 1000, snaps[k].arrive * 1000); IP.pushSample(buf, { t: snaps[k].ts * 1000, x: 0, z: snaps[k].z, rot: 0, moving: true }); k++; }
    const rt = clock.advance(1000 / 60); if (rt !== null) IP.trimBuffer(buf, rt);
    const s = rt !== null ? IP.sampleBuffer(buf, rt) : null; out.push(s ? { x: s.x, z: s.z, moving: s.moving } : { x: 0, z: 0, moving: false });
  }
  return out;
}
// (the animation lane: the snapshot's 12th element carries the runner's sprint bit, net.js rp.sprinting.
// Without it, from an older server, and for companions and NPCs, the speed read below still decides.)
ok(env.remote.includes('sprinting'), 'the remote call site forwards the sprint bit (net.js rp.sprinting, the snapshot\'s 12th element)');
for (const [label, v, want] of [['plain', PLAIN, 'move'], ['plain +15% gear', GEAR, 'move'], ['sprinting', SHIFT, 'gallop']]) {
  const keys = {};
  for (const seed of [1, 7, 42, 99, 1234]) {
    const p = netPath(v, 7, seed);
    run({ remote: true, path: (tm) => p[Math.max(0, Math.min(p.length - 1, Math.round((tm + 1) * 60) + 60))] }, () => v, null, 0, 5, (tm, ent) => {
      if (tm >= 1.5) keys[ent.motion.key] = (keys[ent.motion.key] || 0) + 1;
    });
  }
  ok(Object.keys(keys).join() === want, `${label} (${v.toFixed(2)} u/s) over five jittered netcode runs, with NO sprint bit (an older server): the remote plays only ${want} (${JSON.stringify(keys)})`);
}
// WITH the bit, through the same netcode path: a runner on plain speed presses Shift at 2 s, runs a tight
// circle on Shift + A (the chase camera's 4.71 rad/s, a circle 2.4 u across) from 4 s, and lets go of the
// stick at 6 s. The bit rides each snapshot's sample and is read at the playout time with the motion it
// belongs to (main.js, shared/interp.js sampleField), exactly as here.
function netPathXY(fn, seconds, seed) {
  let r = seed; const rnd = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
  const moves = []; let t = 0, acc = 0, x = 0, z = 0;
  while (t < seconds + 1) { const dt = 1 / 60 + (rnd() - 0.5) * 0.003; t += dt; const q = fn(t); x += Math.sin(q.yaw) * q.v * dt; z += Math.cos(q.yaw) * q.v * dt; acc += dt; if (acc > 1 / 15) { acc = 0; moves.push({ x, z, rot: q.yaw, sprint: q.sprint, moving: q.v > 0, arrive: t + 0.04 + rnd() * 0.04 }); } }
  const snaps = [];
  for (let ts = 0.1; ts < seconds + 1; ts += 0.1) { const got = moves.filter((m) => m.arrive <= ts); if (got.length) snaps.push({ ts, ...got[got.length - 1], arrive: ts + 0.04 + rnd() * 0.05 }); }
  const clock = IP.createPlayoutClock(), buf = [], out = []; let k = 0;
  for (let f = 0; f < (seconds + 1) * 60; f++) {
    const now = f / 60;
    while (k < snaps.length && snaps[k].arrive <= now) { clock.observe(snaps[k].ts * 1000, snaps[k].arrive * 1000); IP.pushSample(buf, { t: snaps[k].ts * 1000, x: snaps[k].x, z: snaps[k].z, rot: snaps[k].rot, moving: snaps[k].moving, sp: snaps[k].sprint }); k++; }
    const rt = clock.advance(1000 / 60); if (rt !== null) IP.trimBuffer(buf, rt);
    const s = rt !== null ? IP.sampleBuffer(buf, rt) : null, sp = rt !== null ? IP.sampleField(buf, rt, 'sp') : undefined;
    out.push(s ? { x: s.x, z: s.z, rot: s.rot, moving: s.moving, sprinting: sp } : { x: 0, z: 0, rot: 0, moving: false, sprinting: sp });
  }
  return out;
}
{
  const delays = { bit: [], speed: [] }, lagMotion = [], circle = { bit: {}, speed: {} }, stops = { bit: [], speed: [] };
  for (const seed of [1, 7, 42, 99, 1234]) {
    const p = netPathXY((t) => ({ v: t < 2 ? PLAIN : t < 6 ? SHIFT : 0, sprint: t >= 2 && t < 6, yaw: t < 4 ? 0 : (t - 4) * 4.712 }), 8, seed);
    const at = (tm) => p[Math.max(0, Math.min(p.length - 1, Math.round(tm * 60)))];
    // when the playout first shows the sprint (the sample carrying the bit), on the far side's clock
    let shown = null; for (let f = 0; f < p.length; f++) if (p[f].sprinting) { shown = f / 60; break; }
    for (const how of ['bit', 'speed']) {
      let firstGallop = null, four = 0;
      run({ remote: true, path: (tm) => { const q = at(tm); return how === 'bit' ? q : { ...q, sprinting: undefined }; } }, () => 0, null, 0.5, 8, (tm, ent) => {
        if (firstGallop === null && ent.motion.key === 'gallop') firstGallop = tm;
        if (tm >= 4.6 && tm < 6) circle[how][ent.motion.key] = (circle[how][ent.motion.key] || 0) + 1;
        if (tm >= 6 && ent.motion.key === 'four') four++;
      });
      delays[how].push((firstGallop ?? 99) - 2);
      stops[how].push(four / 60);
      if (how === 'bit') lagMotion.push((firstGallop ?? 99) - shown);
    }
  }
  const worst = (a) => Math.max(...a), ms = (x) => (x * 1000).toFixed(0);
  ok(worst(lagMotion) <= 1.5 / 60 && worst(delays.bit) < worst(delays.speed) - 0.15,
    `with the bit, a remote drops onto all fours on the frame its motion shows the sprint (${ms(Math.min(...lagMotion))}-${ms(worst(lagMotion))} ms after the playout reaches the first sprinting snapshot), ${ms(Math.min(...delays.bit))}-${ms(worst(delays.bit))} ms after the runner's Shift, against ${ms(Math.min(...delays.speed))}-${ms(worst(delays.speed))} ms read off its speed (five jittered runs)`);
  ok(Object.keys(circle.bit).join() === 'gallop', `…keeps galloping round a tight circle with the bit (${JSON.stringify(circle.bit)}; read off its speed: ${JSON.stringify(circle.speed)})`);
  ok(Math.min(...stops.bit) >= MO.FOUR_STOP.hold - 0.05 && Math.min(...stops.speed) >= MO.FOUR_STOP.hold - 0.05,
    `…and its stop out of the gallop plays the stop on all fours on the far side too: ${stops.bit.map((x) => x.toFixed(2)).join('/')} s with the bit, ${stops.speed.map((x) => x.toFixed(2)).join('/')} s from an older server (its speed read)`);
}

console.log("\nSQWIRL GALLOP F: an upright stop keeps the tail's own curve; the S stays out of the body");
{
  let most = 0; const keys = new Set();
  run({}, (tm) => (tm < 0 ? PLAIN : 0), () => false, -0.3, 3, (tm, ent) => {
    const d = ent.tail.morphTargetDictionary, w = ent.tail.morphTargetInfluences;
    if (tm >= 0) { most = Math.max(most, w[d.tuck], w[d.stream]); keys.add(ent.motion.key); }
  });
  ok(most < 0.01 && !keys.has('four'), `the plain walk stopped: no stop on all fours (${[...keys].join('/')}) and the tail stays its own curve, no S (most ${most.toFixed(3)}; the gallop lane laid every stop into the S)`);
  // the S against the J, every style and chonk, at the idle sway's extremes and the content cant
  const ray = new THREE.Raycaster();
  const strapGap = (sq) => {
    const wm = sq.weaponMesh; wm.geometry.computeBoundingBox(); const bb = wm.geometry.boundingBox; let g = 99;
    for (let i = 0; i <= 12; i++) {
      const p = wm.localToWorld(new THREE.Vector3(0, bb.min.y + (i / 12) * (bb.max.y - bb.min.y), 0));
      ray.set(new THREE.Vector3(p.x, p.y, 3), new THREE.Vector3(0, 0, -1)); ray.far = 6;
      const h = ray.intersectObject(sq.tail, false)[0]; if (h) g = Math.min(g, p.z - h.point.z);
    }
    return g;
  };
  const shape = (sq, wt, rx, rz) => {
    sq.tail.morphTargetInfluences[0] = wt; sq.tail.rotation.set(rx, 0, rz); sq.group.updateMatrixWorld(true);
    const { bodyW } = FG.proportions(sq.chonk, 5), toHead = new THREE.Matrix4().copy(sq.head.matrix).invert(), v4 = new THREE.Vector3();
    const pos = sq.tail.geometry.attributes.position; let inT = 0, inH = 0, low = Infinity;
    for (let i = 0; i < pos.count; i++) {
      sq.tail.getVertexPosition(i, v3).applyMatrix4(sq.tail.matrix);
      if (SF.trunkSdf([v3.x / bodyW, v3.y, v3.z / bodyW]) < 0) inT++;
      v4.copy(v3).applyMatrix4(toHead); if (SF.headSdf([v4.x * SF.HEAD_POP + SF.NECK.x, v4.y * SF.HEAD_POP + SF.NECK.y, v4.z * SF.HEAD_POP + SF.NECK.z]) < 0) inH++;
      low = Math.min(low, v3.y);
    }
    return { inT, inH, low, gap: strapGap(sq) };
  };
  let worst = { inT: 0, inH: 0, low: 0, gap: 0 }, at = {};
  for (const tail of [0, 1, 2, 3, 4, 5]) for (const chonk of [0, 5, 10]) {
    const sq = A.createSquirrel({ tail, chonk }); sq.chonk = chonk;
    A.applyGear(sq, { w: ['twigSword', 2] }); G.setWeaponStowed(sq, true);
    for (const [rx, rz] of [[0, 0], [0.08, 0.12], [-0.08, -0.12], [0.14, 0.35], [0.14, -0.47]]) {
      const J = shape(sq, 0, rx, rz), S = shape(sq, 1, rx, rz);
      const d = { inT: S.inT - J.inT - 0.02 * J.inT, inH: S.inH, low: J.low - S.low, gap: J.gap - S.gap };
      for (const k of Object.keys(d)) if (d[k] > worst[k]) { worst[k] = d[k]; at[k] = `tail ${tail} chonk ${chonk} sway ${rx}/${rz}`; }
    }
  }
  ok(worst.inH === 0, `no S vertex is ever inside the head (90 style x chonk x sway cases; the J curls INTO it on three styles, the S curls away)`);
  ok(worst.inT <= 0, `the S is no deeper in the body than the J it replaces (its lower half IS the J; worst excess ${worst.inT.toFixed(1)} vertices${at.inT ? ', ' + at.inT : ''})`);
  ok(worst.low <= 0.002, `…sits no lower over the floor (worst ${worst.low.toFixed(3)} u${at.low ? ', ' + at.low : ''})`);
  ok(worst.gap <= 0.005, `…and no nearer a back-strapped weapon (worst ${worst.gap.toFixed(3)} u nearer${at.gap ? ', ' + at.gap : ''})`);
  // the charm rides the tip
  const sq = A.createSquirrel({ tail: 0 }); const charm = new THREE.Object3D(); charm.userData.isCharm = true; charm.position.set(0, 1.28, -0.42); sq.tail.add(charm);
  AP.applyTailTuck(sq, 1); const moved = charm.position.clone(); AP.applyTailShape(sq, 0, 1); const streamed = charm.position.clone(); AP.applyTailShape(sq, 0, 0);
  ok(Math.abs(moved.z - (-0.42 + sq.tail.userData.tuckTip.z)) < 1e-6 && Math.abs(streamed.y - (1.28 + sq.tail.userData.streamTip.y)) < 1e-6 && charm.position.z === -0.42,
    `a tail charm rides the tip into the S (${moved.z.toFixed(3)}), into the stream (${streamed.y.toFixed(3)} up) and back (${charm.position.z.toFixed(3)})`);
}

console.log('\nSQWIRL GALLOP G: a turn leans the body and keeps its feet on the floor');
{
  const TURNS = [['A then D (snaps)', (tm) => (tm < 0 ? 0 : tm < 0.6 ? Math.PI / 4 : -Math.PI / 4)], ['W + A, chase camera', (tm) => (tm < 0 ? 0 : 2.356 * tm)], ['A, chase camera', (tm) => (tm < 0 ? 0 : 4.712 * tm)]];
  const turn = ({ chonk = 5, remote = false }, v, yawF, each) => {
    const M = { id: 't', n: Math.round(1.4 * 60) + 1, dt: 1 / 60, t0: -0.2, warm: 1,
      at: (tm, S) => { const yaw = yawF(tm); S.px = (S.px || 0) + Math.sin(yaw) * v / 60; S.pz = (S.pz || 0) + Math.cos(yaw) * v / 60;
        return { st: { moving: true, sprinting: v > PLAIN * 1.2, attackAnimT: 1, abilityAnimT: 1 }, x: S.px, z: S.pz, yaw }; } };
    R.runMotion(M, env, { chonk, remote }, () => {}, (tm, ent) => { ent.group.updateMatrixWorld(true); each(tm, ent); });
  };
  for (const [gait, v, limbs] of [['the scamper', PLAIN, ['legR', 'legL']], ['the gallop', SHIFT, ['legR', 'legL', 'pawR', 'pawL']]]) {
    const n = Math.round(60 * AP.strideLength(v, v > PLAIN ? 1 : 0) / v);
    for (const [label, yawF] of TURNS) for (const chonk of [0, 5, 10]) {
      const low = { legR: [], legL: [], pawR: [], pawL: [] }; let lag = 0, lean = 0, lift = 0;
      turn({ chonk }, v, yawF, (tm, ent) => {
        if (tm < 0.1) return;
        for (const k of limbs) low[k].push(lowest(k.startsWith('paw') ? ent[k] : tagged(ent[k], 'isHindLeg')));
        const m = ent.motion;
        if (tm > 0.4 && !label.includes('snap')) lag = Math.max(lag, Math.abs(Math.atan2(Math.sin(m.visYaw.x - m.yaw), Math.cos(m.visYaw.x - m.yaw))));
        const bx = new THREE.Vector3(1, 0, 0).applyQuaternion(ent.body.getWorldQuaternion(new THREE.Quaternion()));
        lean = Math.max(lean, Math.abs(Math.asin(bx.y))); lift = Math.max(lift, m.lift || 0);
      });
      // every stride-long window holds a frame in which each hind foot is on the floor
      const every = (a) => { for (let i = 0; i + n <= a.length; i++) if (!a.slice(i, i + n).some((y) => y < 0.025)) return false; return true; };
      const all = limbs.every((k) => every(low[k]));
      ok(all && deg(lean) > 6 && lift < 0.035,
        `${gait}, ${label}, chonk ${chonk}: leans ${deg(lean).toFixed(1)} deg into it (> 6) and ${limbs.length === 4 ? 'ALL FOUR feet reach' : 'BOTH hind feet reach'} the floor in every stride (the outside ones used to hang 0.1-0.2 u up, the outside forepaw never planting), the floor contact lifting it at most ${lift.toFixed(3)} u (< 0.035; was up to 0.085)`);
      if (!label.includes('snap')) ok(deg(lag) < 1, `…and the body points down its path in the steady turn: ${deg(lag).toFixed(2)} deg off its heading (it lagged 8.6 at W + A and 17.2 at A, sliding sideways round the circle)`);
    }
  }
}

console.log('\nSQWIRL GALLOP H: the forepaws plant like legs: a long, still stance every stride');
const STRIDE = AP.strideLength(SHIFT, 1);
{
  ok(SHIFT / STRIDE < 3.2 && PLAIN / AP.strideLength(PLAIN, 0) * 2 < 6.8, `the run takes ${(SHIFT / STRIDE).toFixed(1)} strides a second (was 4.5), the walk ${(PLAIN / AP.strideLength(PLAIN, 0) * 2).toFixed(1)} steps (was 8)`);
  let slip = 0; for (const [a, b] of AP.GAIT.gallop.warp.down) { const u0 = AP.gallopStrideAt(a), n = 40; for (let i = 0; i <= n; i++) { const ph = a + (b - a) * i / n, u = u0 + (ph - a) * AP.GAIT.gallop.ground / STRIDE; slip = Math.max(slip, Math.abs(AP.gallopPhase(Math.min(u, 0.999999)) - ph)); } }
  ok(slip < 2e-3 && Math.abs(AP.GALLOP_LAND_PHASE - AP.gallopStrideAt(AP.GAIT.gallop.fore.td)) < 0.01, `while a foot is down the cycle runs at the ground's own speed (off by ${slip.toExponential(1)} of a cycle), and a leap up a stair ends on the forepaws`);
}
for (const chonk of [0, 5, 10]) {
  const fr = [];
  run({ chonk }, () => SHIFT, () => true, 0, 3, (tm, ent) => {
    if (tm < 1) return;
    const gy = ent.group.position.y, row = { lift: ent.motion.lift || 0 };
    for (const k of ['pawR', 'pawL']) { const paw = ent[k]; row[k] = lowest(paw) - gy; row[k + 'P'] = paw.localToWorld(paw.userData.anchor.clone()); }
    fr.push(row);
  });
  const stat = (k) => {
    const runs = []; let cur = null;
    for (const f of fr) { if (f[k] < 0.008) { if (!cur) cur = { n: 0, p0: f[k + 'P'], slide: 0 }; cur.n++; cur.slide = Math.max(cur.slide, Math.hypot(f[k + 'P'].x - cur.p0.x, f[k + 'P'].z - cur.p0.z)); } else if (cur) { runs.push(cur); cur = null; } }
    const full = runs.slice(1);
    return { frames: full.reduce((a, r) => a + r.n, 0) / full.length, min: Math.min(...full.map((r) => r.n)), duty: fr.filter((f) => f[k] < 0.008).length / fr.length, slide: Math.max(...full.map((r) => r.slide)) };
  };
  const R2 = stat('pawR'), L2 = stat('pawL'), both = fr.filter((f) => Math.min(f.pawR, f.pawL) < 0.008).length / fr.length, lift = Math.max(...fr.map((f) => f.lift));
  ok(Math.min(R2.frames, L2.frames) >= 3.5 && Math.min(R2.min, L2.min) >= 3 && Math.min(R2.duty, L2.duty) * STRIDE >= 0.625 && both * STRIDE >= 0.875,
    `chonk ${chonk}: each forepaw stands ${R2.frames.toFixed(1)}/${L2.frames.toFixed(1)} frames a stride (never under ${Math.min(R2.min, L2.min)}; the first gallop 2.5-2.9), duty ${R2.duty.toFixed(2)}/${L2.duty.toFixed(2)} (was 0.18-0.21), the pair carrying the front ${(both * 100).toFixed(0)}% of the stride (was 24-26%)`);
  ok(Math.max(R2.slide, L2.slide) <= 0.025 && lift < 0.02, `…and stays where it landed: the paw travels at most ${(Math.max(R2.slide, L2.slide) * 1000).toFixed(0)} mm over the ground inside a stance (was 17-31), the floor contact never lifting the body (${lift.toFixed(3)})`);
}

console.log('\nSQWIRL GALLOP I: in the gallop the tail streams back in a low arch, the tip down');
const tailShape = (ent) => {
  ent.group.updateMatrixWorld(true);
  const root = ent.tail.getWorldPosition(new THREE.Vector3()), pts = [], p = ent.tail.geometry.attributes.position;
  let low = Infinity;
  for (let i = 0; i < p.count; i += 2) { ent.tail.getVertexPosition(i, v3).applyMatrix4(ent.tail.matrixWorld); pts.push([root.z - v3.z, v3.y - root.y]); low = Math.min(low, v3.y - ent.group.position.y); }
  const back = Math.max(...pts.map((q) => q[0])), top = Math.max(...pts.map((q) => q[1]));
  const band = (a, b) => { const s = pts.filter((q) => q[0] >= a * back && q[0] <= b * back); return s.reduce((t, q) => t + q[1], 0) / s.length; };
  const tip = band(0.88, 1), pre = band(0.7, 0.82), mid = band(0.4, 0.6);
  return { back, top, arch: mid - tip * 0.5, tipDrop: pre - tip, low, mid, tip };
};
{
  const wanted = (s) => s.back > 0.75 && s.top < 0.65 && s.mid > s.tip + 0.03 && s.tipDrop > 0.02 && s.low > 0.05;
  let worst = null;
  for (const tail of [0, 1, 2, 3, 4, 5]) for (const chonk of tail === 0 ? [0, 5, 10] : [5]) {
    const shapes = [];
    run({ chonk, look: { tail } }, () => SHIFT, () => true, 0, 2, (tm, ent) => { if (tm >= 1 && Math.round(tm * 60) % 3 === 0) shapes.push(tailShape(ent)); });
    const bad = shapes.filter((x) => !wanted(x));
    const r = (k, f = Math.min) => f(...shapes.map((x) => x[k])).toFixed(2);
    ok(!bad.length, `tail ${tail}, chonk ${chonk}: runs ${r('back')} u back off the rump, rises at most ${r('top', Math.max)} u over its root (not up over the back), the middle above the tip by ${(Math.min(...shapes.map((x) => x.mid - x.tip))).toFixed(2)}, the last stretch dropping ${r('tipDrop')} u to the tip, and at least ${r('low')} u off the floor`);
    if (bad.length && !worst) worst = bad[0];
  }
  // the first gallop's tail on the same body: the J laid back, no stream
  const sq = A.createSquirrel({ tail: 0, chonk: 5 }); const P = AP.GAIT.gallop.pitch;
  sq.body.rotation.set(P, 0, 0); sq.body.position.set(0, 0.34, 0); sq.tail.rotation.set(-2.75, 0, 0); AP.applyTailShape(sq, 0, 0);
  const old = tailShape(sq);
  ok(!wanted(old), `PROVEN-FAIL: the first gallop's tail (the J laid back) rises ${old.top.toFixed(2)} u over its root and its tip ${old.tipDrop < 0 ? 'climbs' : 'drops'} ${Math.abs(old.tipDrop).toFixed(2)} u: up over the back, tip to the sky`);
  // its tip flexes with the stride, and holds still under prefers-reduced-motion
  // (motion.js reads the media query once and keeps it, as a page does: one query whose answer changes)
  const q = { matches: false }; globalThis.matchMedia = () => q;
  const flex = (rm) => { let lo = 1, hi = 0; q.matches = rm; run({}, () => SHIFT, () => true, 0, 2, (tm, ent) => { if (tm < 1) return; const x = ent.tail.morphTargetInfluences[ent.tail.morphTargetDictionary.stream]; lo = Math.min(lo, x); hi = Math.max(hi, x); }); q.matches = false; return hi - lo; };
  const moving = flex(false), still = flex(true);
  ok(moving > 0.05 && still < 0.01, `the tip ripples with the stride (the stream's weight moves ${moving.toFixed(2)}) and holds still under prefers-reduced-motion (${still.toFixed(3)})`);
}

console.log('\nSQWIRL GALLOP J: a stop out of the gallop stands on all fours with the S, then sits up');
const HOLD = MO.FOUR_STOP.hold;
const stopRun = ({ chonk = 5, look = {}, gear = null, remote = false }, shiftOff = 0, after = () => ({}), b = HOLD + 1.6, a = -0.6) => {
  const fr = [];
  run({ chonk, look, gear, remote }, (tm) => (tm < 0 ? (tm < -shiftOff ? SHIFT : PLAIN) : 0), (tm) => tm < -shiftOff, a, b, (tm, ent) => {
    const d = ent.tail.morphTargetDictionary, w = ent.tail.morphTargetInfluences, gy = ent.group.position.y;
    fr.push({ tm, key: ent.motion.key, tuck: w[d.tuck], pitch: pitchOf(ent), lift: ent.motion.lift || 0,
      limbs: Math.max(lowest(ent.pawR), lowest(ent.pawL), lowest(tagged(ent.legR, 'isHindLeg')), lowest(tagged(ent.legL, 'isHindLeg'))) - gy,
      stowed: ent.weaponMesh ? !!ent.weaponMesh.userData.stowed : null });
  }, (tm) => (tm < 0 ? {} : after(tm)));
  return fr;
};
{
  for (const [chonk, tail] of [[0, 0], [5, 0], [10, 0], [5, 4], [5, 5]]) {
    const fr = stopRun({ chonk, look: { tail } });
    const four = fr.filter((f) => f.key === 'four'), held = fr.filter((f) => f.tm >= 0.3 && f.tm < HOLD - 0.05), up = fr.filter((f) => f.tm >= HOLD + 1.2);
    const first = four.length ? four[0].tm : null, last = four.length ? four[four.length - 1].tm : null;
    let step = 0; for (let i = 1; i < fr.length; i++) if (fr[i].tm > HOLD) step = Math.max(step, Math.abs(fr[i].tuck - fr[i - 1].tuck));
    ok(first !== null && first < 1 / 60 && Math.abs(last + 1 / 60 - HOLD) <= 1.5 / 60 && four.length === fr.filter((f) => f.tm >= 0 && f.tm < HOLD).length,
      `chonk ${chonk}, tail ${tail}: stopped out of the gallop at t = 0, it stands on all fours from that frame for ${(four.length / 60).toFixed(2)} s (FOUR_STOP.hold ${HOLD}), then sits up`);
    ok(held.every((f) => f.limbs < 0.02 && f.pitch > 1.1) && Math.max(...fr.map((f) => f.lift)) < 0.035,
      `…on all four feet (every paw and hind foot within ${(Math.max(...held.map((f) => f.limbs)) * 1000).toFixed(0)} mm of the floor, the spine ${deg(Math.min(...held.map((f) => f.pitch))).toFixed(0)}-${deg(Math.max(...held.map((f) => f.pitch))).toFixed(0)} deg off upright), the floor contact lifting it at most ${Math.max(...fr.map((f) => f.lift)).toFixed(3)} u`);
    ok(fr.find((f) => f.tm >= 0.6).tuck > 0.9 && up.every((f) => f.tuck < 0.1 && f.pitch < 0.2) && step < 0.08,
      `…the tail up in its S by 0.6 s (${fr.find((f) => f.tm >= 0.6).tuck.toFixed(2)}), and sitting up it lets it go to its own curve (${up[0].tuck.toFixed(2)} at ${(HOLD + 1.2).toFixed(1)} s), easing (never more than ${step.toFixed(3)} a frame)`);
  }
  // ...wherever in the stride the stick is let go (a stride is 13.4 frames): a paw that was planted stays where it
  // stood, one in the air steps down onto its spot, and nothing goes through the floor for the contact to lift
  // the body off its feet (a forepaw blended down through it from the end of its swing lifted it 0.07 u)
  for (const chonk of [0, 5, 10]) {
    let worst = 0, at = 0, limbs = 0;
    for (let k = 0; k < 14; k++) {
      const fr = stopRun({ chonk }, 0, () => ({}), 0.9, -0.6 - k / 60);
      const l = Math.max(...fr.filter((f) => f.tm >= 0).map((f) => f.lift)); if (l > worst) { worst = l; at = k; }
      limbs = Math.max(limbs, ...fr.filter((f) => f.tm >= 0.45).map((f) => f.limbs));
    }
    ok(worst < 0.035 && limbs < 0.012, `chonk ${chonk}: stopped at each of 14 points of the stride, the floor contact lifts it at most ${worst.toFixed(3)} u (at ${at}/60 s further on), and from 0.45 s every paw and hind foot stands within ${(limbs * 1000).toFixed(0)} mm of the floor`);
  }
  // the weapon stays strapped through it (both forepaws are on the ground) and is drawn as it sits up
  {
    const fr = stopRun({ gear: { w: ['twigSword', 2] } });
    ok(fr.filter((f) => f.tm >= 0 && f.tm < HOLD).every((f) => f.stowed) && fr.filter((f) => f.tm >= HOLD + 0.05).every((f) => !f.stowed), 'a held sword stays strapped to the back through the stop on all fours and is in the paw again once it sits up');
  }
  // the timing of the stop: Shift let go a moment before the stick still stops on all fours; well before, not
  {
    const near = stopRun({}, 0.1), far = stopRun({}, 0.5);
    ok(near.some((f) => f.key === 'four') && !far.some((f) => f.key === 'four'),
      `Shift let go 0.1 s before the stick still stops on all fours (FOUR_STOP.grace ${MO.FOUR_STOP.grace} s); 0.5 s before, the walk's stop: straight up (${[...new Set(far.filter((f) => f.tm >= 0).map((f) => f.key))].join('/')})`);
  }
  // it never holds anything up: each of these at 0.4 s ends it on that frame, and it does not come back
  const T = 0.4;
  const cancels = [
    ['a movement key', (tm) => ({ moving: true }), (k) => k === 'move' || k === 'gallop'],
    ['a swing', (tm) => ({ attackAnimT: Math.min(1, (tm - T) * 3) }), (k) => k === 'idle'],
    ['a jump', (tm) => ({ jumping: tm - T < 0.5, jumpVel: 4 - 9.8 * (tm - T) }), (k) => k === 'jump'],
    ['an emote', (tm) => ({ emoteKind: 'wave', emoteT: tm - T }), (k) => k === 'emote:wave'],
    ['a guard', (tm) => ({ blocking: tm - T < 0.3 }), (k) => k === 'block'],
    ['the bark', (tm) => ({ climbing: true }), (k) => k === 'climb'],
  ];
  for (const [label, st, want] of cancels) {
    const fr = stopRun({}, 0, (tm) => (tm >= T ? st(tm) : {}), HOLD + 0.4);
    const at = fr.find((f) => f.tm >= T - 1e-9);
    const back = fr.some((f) => f.tm > T && f.key === 'four');
    ok(fr.some((f) => f.tm < T && f.key === 'four') && want(at.key) && !back, `${label} at ${T} s ends the stop on that frame (${at.key}) and it does not come back`);
  }
}

console.log('\nSQWIRL GALLOP K: the run bounds: little leaps, the tail a beat behind, the camera calm');
for (const chonk of [0, 5, 10]) {
  const ys = [], gy = [], tail = [], air = [];
  run({ chonk }, () => SHIFT, () => true, 0, 2, (tm, ent) => {
    if (tm < 1) return;
    ys.push(ent.body.position.y); gy.push(ent.group.position.y);
    // the tail's tip, in the world: the vertex furthest from its root, as drawn
    const g = ent.tail.geometry, P = g.attributes.position;
    if (ent._tipI === undefined) { let b = -1; for (let i = 0; i < P.count; i++) { const d = v3.fromBufferAttribute(P, i).length(); if (d > b) { b = d; ent._tipI = i; } } }
    ent.tail.updateMatrixWorld(true);
    tail.push(ent.tail.getVertexPosition(ent._tipI, v3).applyMatrix4(ent.tail.matrixWorld).y);
    const lo = Math.min(...['pawR', 'pawL'].map((k) => lowest(ent[k])), ...['legR', 'legL'].map((k) => lowest(tagged(ent[k], 'isHindLeg')))) - ent.group.position.y;
    air.push(lo >= 0.008);
  });
  const pp = (a) => Math.max(...a) - Math.min(...a);
  const n = Math.round(60 * AP.strideLength(SHIFT, 1) / SHIFT);
  // the tail's lag behind the body's rise: the shift (frames) that best lines the tail's pitch up against the height
  let bestK = 0, best = -Infinity;
  const my = ys.reduce((a, b) => a + b) / ys.length, mt = tail.reduce((a, b) => a + b) / tail.length;
  for (let k = 0; k < n; k++) { let c = 0; for (let i = k; i < ys.length; i++) c += (ys[i - k] - my) * (tail[i] - mt); if (c > best) { best = c; bestK = k; } }
  const airborne = air.filter(Boolean).length / air.length;
  ok(pp(ys) >= 0.2 && airborne >= 0.4 && pp(gy) < 1e-9,
    `chonk ${chonk}: the body rises and falls ${pp(ys).toFixed(3)} u a stride (the smooth run's was 0.11-0.12), off every foot ${(airborne * 100).toFixed(0)}% of the time, the camera's target (the group) not moving at all (${pp(gy).toExponential(1)})`);
  ok(bestK >= 1 && bestK <= Math.round(n * 0.3), `…and the tail's tip rises and falls with it ${bestK} frames behind (a beat late, not with it and not against it; a stride is ${n})`);
}

console.log(failed ? `\nSQWIRL GALLOP FAIL (${failed})` : '\nSQWIRL GALLOP PASS');
process.exit(failed ? 1 : 0);
