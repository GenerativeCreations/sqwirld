#!/usr/bin/env node
import { register } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n, d = null) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const ROOT = flag('--root') ? path.resolve(flag('--root')) : HERE;
const ONLY = flag('--only') ? new Set(flag('--only').split(',')) : null;
process.chdir(ROOT);
register(pathToFileURL(path.join(HERE, 'test/_threehook.mjs')).href);
const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;
const R = await import(pathToFileURL(path.join(HERE, 'scripts/sqwirl-rig.mjs')).href);
const THREE = await import(url('public/vendor/three/three.module.js'));
const A = await import(url('public/js/actors.js'));
const G = await import(url('public/js/grip.js'));
const AP = await import(url('public/js/armpose.js'));
const IP = await import(url('shared/interp.js'));
const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
const CAM = fs.readFileSync('public/js/camassist.js', 'utf8');
const anim = await import('data:text/javascript,' + encodeURIComponent(
  R.animModuleSource(MAIN, (s) => (s.startsWith('./') ? url('public/js/' + s.slice(2)) : url(s.slice(1)))),
));
const C = R.gameConsts(MAIN, CAM);
const env = { createSquirrel: A.createSquirrel, applyGear: A.applyGear, setWeaponThrown: G.setWeaponThrown, anim, remote: R.remoteFields(MAIN) };
const PX = 800 / (2 * C.VIEW_SIZE / C.PLAY_ZOOM);           // px per world unit at the game camera
const P = C.PITCH_DEFAULT;
// THE GAME CAMERA, in the squirrel's frame: it runs along +Z (screen-right), the camera looks down at
// P from the squirrel's right side (camYaw pi/4 against the sheets' heading 3 pi/4). Screen x is +Z,
// screen up is (sin P, cos P, 0).
const sx = (v) => v.z * PX, sy = (v) => (v.x * Math.sin(P) + v.y * Math.cos(P)) * PX;
const f3 = (v) => +(+v).toFixed(3), f1 = (v) => +(+v).toFixed(1), deg = (r) => f1(r * 180 / Math.PI);
const V = () => new THREE.Vector3();
const _v = V(), _q = new THREE.Quaternion(), _f = V();

// ---------------------------------------------------------------------------------------------
// One frame's measures
// ---------------------------------------------------------------------------------------------
const tagged = (root, tag) => { const r = []; root.traverse((o) => { if (o.userData && o.userData[tag]) r.push(o); }); return r; };
function lowestY(mesh, step = 1) {
  const p = mesh.geometry.attributes.position; let m = Infinity;
  for (let i = 0; i < p.count; i += step) { _v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld); if (_v.y < m) m = _v.y; }
  return m;
}
// the tail's tip: the vertex furthest from its root, found once per tail geometry
const tipIdx = new WeakMap();
function tailTip(ent) {
  const g = ent.tail.geometry; let i = tipIdx.get(g);
  if (i === undefined) {
    const p = g.attributes.position; let best = -1;
    for (let k = 0; k < p.count; k++) { const d = _v.fromBufferAttribute(p, k).length(); if (d > best) { best = d; i = k; } }
    tipIdx.set(g, i);
  }
  return _v.fromBufferAttribute(ent.tail.geometry.attributes.position, i).applyMatrix4(ent.tail.matrixWorld).clone();
}
// screen-space centroid and top of a set of meshes (every `step`th vertex), relative to the group
function screen(meshes, gp, step = 5) {
  let n = 0, cx = 0, cy = 0, top = -Infinity;
  for (const m of meshes) {
    if (!m.visible) continue;
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i += step) {
      _v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).sub(gp);
      const x = sx(_v), y = sy(_v); cx += x; cy += y; n++; if (y > top) top = y;
    }
  }
  return { cx: cx / n, cy: cy / n, top };
}
function meshesOf(ent) {
  const tail = [], body = [];
  const tailSet = new Set(); ent.tail.traverse((o) => tailSet.add(o));
  ent.group.traverse((o) => {
    if (!o.isMesh || o === ent.contactShadow || !o.geometry || !o.geometry.attributes.position) return;
    if (o.userData && (o.userData.isHeld || o.userData.isWeapon)) return;
    (tailSet.has(o) ? tail : body).push(o);
  });
  return { tail, body };
}
function frame(ent) {
  ent.group.updateMatrixWorld(true);
  const gp = ent.group.position.clone();
  const b = ent.body;
  // body pitch, nose down +: the body's own forward (+Z) in the group frame
  _f.set(0, 0, 1).applyQuaternion(b.quaternion);
  const pitch = Math.atan2(-_f.y, _f.z);
  const head = (ent.headMesh || ent.head || b).getWorldPosition(V()).sub(gp);
  const trunk = (ent.trunk || b).getWorldPosition(V()).sub(gp);
  const paws = [ent.pawR || tagged(ent.elbowR, 'isPaw')[0], ent.pawL || tagged(ent.elbowL, 'isPaw')[0]];
  const legs = [tagged(ent.legR, 'isHindLeg')[0], tagged(ent.legL, 'isHindLeg')[0]];
  const pawLow = paws.map((m) => lowestY(m) - gp.y), footLow = legs.map((m) => lowestY(m) - gp.y);
  const pawC = paws.map((m) => (m.userData.anchor ? m.localToWorld(m.userData.anchor.clone()) : m.getWorldPosition(V()))), footC = legs.map((m) => { const l = m.parent; return l.localToWorld(new THREE.Vector3(0, -0.145, 0.16)); });
  // the tail against the body: its root axis (+Y) in the body's YZ plane, + = leaning back
  const bodyWQ = b.getWorldQuaternion(new THREE.Quaternion()), tailWQ = ent.tail.getWorldQuaternion(new THREE.Quaternion());
  const rel = bodyWQ.invert().multiply(tailWQ);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rel);
  const tailAng = Math.atan2(-up.z, up.y);
  const upW = new THREE.Vector3(0, 1, 0).applyQuaternion(tailWQ), tailWorld = Math.atan2(-upW.z, upW.y); // against the ground: the body's pitch carries it too
  const tip = tailTip(ent).sub(gp);
  const M = ent._mesh || (ent._mesh = meshesOf(ent));
  const sAll = screen([...M.body, ...M.tail], gp), sBody = screen(M.body, gp), sTail = screen(M.tail, gp);
  const m = ent.motion || {}, sp = m.sp || {};
  return {
    pitch, y: b.position.y, z: b.position.z, head, trunk, lift: m.lift || 0,
    pawLow, footLow, pawC, footC, tailAng, tailWorld, tip: { sx: sx(tip), sy: sy(tip) },
    tp: sp.tp ? sp.tp.x : 0, ts: sp.ts ? sp.ts.x : 0, rp: sp.rp ? sp.rp.x : 0,
    sAll, sBody, sTail, gaitSpeed: m.gaitSpeed, speed: m.speed, cruise: m.cruise, key: m.key,
    gp: [gp.x, gp.z],
  };
}

// ---------------------------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------------------------
// A motion at a speed profile v(tm) (u/s along +Z) and a moving flag; frames from t0 - warm to t1.
function run(blk, v, t0, t1, opts = {}) {
  const frames = [];
  let px = 0, pz = 0;
  const M = {
    id: 'gait', n: Math.round((t1 - t0) * 60) + 1, dt: 1 / 60, t0, warm: opts.warm ?? 1.0,
    at: (tm) => {
      const sp = v(tm);
      if (opts.path) { const p = opts.path(tm); return { st: { moving: p.moving, ...(p.sprinting !== undefined ? { sprinting: p.sprinting } : {}), attackAnimT: 1, abilityAnimT: 1 }, x: p.x, z: p.z }; }
      pz += sp / 60;
      // the local player's Shift (main.js store.me.sprinting): every sprint speed here is a Shift
      return { st: { moving: sp > 0, sprinting: sp > C.BASE_SPEED * 1.2, attackAnimT: 1, abilityAnimT: 1 }, x: px, z: pz };
    },
  };
  R.runMotion(M, env, blk, () => {}, (tm, ent) => { const fr = frame(ent); fr.tm = tm; fr.v = v(tm); frames.push(fr); });
  return frames;
}
const pp = (a) => Math.max(...a) - Math.min(...a);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const maxStep = (a) => { let m = 0; for (let i = 1; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - a[i - 1])); return m; };
const maxD2 = (a) => { let m = 0; for (let i = 2; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - 2 * a[i - 1] + a[i - 2])); return m; };
// contact + slide of a set of points over frames: on = lowest vertex within 2.5 cm of the floor
function contactStats(frames, lowKey, cKey, k) {
  let on = 0, slide = 0, dist = 0, prev = null, minLow = Infinity;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i], low = f[lowKey][k]; minLow = Math.min(minLow, low);
    if (i) dist += Math.hypot(f.gp[0] - frames[i - 1].gp[0], f.gp[1] - frames[i - 1].gp[1]);
    if (low < 0.025) { on++; const c = f[cKey][k]; if (prev) slide += Math.hypot(c.x - prev.x, c.z - prev.z); prev = c; } else prev = null;
  }
  return { contact_frac: f3(on / frames.length), slide_per_u: dist > 0.3 ? f3(slide / dist) : null, min_height: f3(minLow) };
}
function summary(frames) {
  const g = (k) => frames.map((f) => f[k]);
  const pitch = g('pitch');
  return {
    lean_deg: deg(mean(pitch)), pitch_pp_deg: deg(pp(pitch)), pitch_sd_deg: deg(sd(pitch)),
    body_bob_u: f3(pp(g('y'))), body_bob_px: f1(pp(g('y')) * PX * Math.cos(P)), body_sway_u: f3(pp(g('z'))),
    head_bob_u: f3(pp(frames.map((f) => f.head.y))), head_sway_u: f3(pp(frames.map((f) => f.head.z))),
    contact_lift_max: f3(Math.max(...g('lift'))), contact_lift_step_max: f3(maxStep(g('lift'))),
    paw: [0, 1].map((k) => contactStats(frames, 'pawLow', 'pawC', k)),
    foot: [0, 1].map((k) => contactStats(frames, 'footLow', 'footC', k)),
    tail_swing_deg: deg(pp(g('tailAng'))), tail_mean_deg: deg(mean(g('tailAng'))), tail_world_swing_deg: deg(pp(g('tailWorld'))),
    tail_spring_pp_deg: deg(pp(frames.map((f) => f.tp))), tail_side_spring_pp_deg: deg(pp(frames.map((f) => f.ts))),
    tail_tip_px: [f1(pp(frames.map((f) => f.tip.sx))), f1(pp(frames.map((f) => f.tip.sy)))],
    root_pitch_spring_pp_deg: deg(pp(g('rp'))),
    sil_all_px: [f1(pp(frames.map((f) => f.sAll.cx))), f1(pp(frames.map((f) => f.sAll.cy)))],
    sil_body_px: [f1(pp(frames.map((f) => f.sBody.cx))), f1(pp(frames.map((f) => f.sBody.cy)))],
    sil_tail_px: [f1(pp(frames.map((f) => f.sTail.cx))), f1(pp(frames.map((f) => f.sTail.cy)))],
    sil_top_px: f1(pp(frames.map((f) => f.sAll.top))),
    // the worst one-frame SECOND difference of the silhouette's centroid height (px/frame^2): a smooth
    // bob at the stride rate stays small, a pop (a contact lift, a gait flicker) does not
    sil_d2_px: f1(maxD2(frames.map((f) => f.sAll.cy))), body_d2_px: f1(maxD2(frames.map((f) => f.sBody.cy))),
    pitch_step_max_deg: deg(maxStep(pitch)), y_step_max_u: f3(maxStep(g('y'))),
  };
}
const out = { px_per_unit: f1(PX), steady: {}, transitions: {}, remote: {} };
const want = (id) => !ONLY || ONLY.has(id);

// 1. steady gaits
const B = C.BASE_SPEED, S = C.SPRINT_MULT;
const SPEEDS = [
  ['crouch-walk', B * 0.45], ['plain', B], ['plain+gear', B * 1.15], ['sprint-mud', B * S * 0.8], ['sprint', B * S], ['sprint+gear', B * S * 1.15],
];
for (const [id, v] of SPEEDS) {
  if (!want(id)) continue;
  const gal = v > B * 1.2 ? 1 : 0;
  out.steady[id] = { speed: f3(v), stride_u: f3(AP.strideLength(v, gal)), strides_per_s: f3(v / AP.strideLength(v, gal)) };
  for (const chonk of (id === 'plain' || id === 'sprint' ? [0, 5, 10] : [5])) {
    const fr = run({ chonk }, () => v, 0, 3, { warm: 1 }).filter((f) => f.tm >= 1);
    out.steady[id]['chonk' + chonk] = summary(fr);
  }
}

// 2. transitions (chonk 5): the steady 7 u/s run's worst steps are the baseline each is read against
const trans = {
  'shift-down-up': [(tm) => (tm < 0 ? B : tm < 1.5 ? B * S : B), -1, 3],
  start: [(tm) => (tm < 0 ? 0 : B), -0.5, 1.5],
  'stop-run': [(tm) => (tm < 0 ? B : 0), -1, 1.5],
  'stop-sprint': [(tm) => (tm < 0 ? B * S : 0), -1, 1.5],
};
for (const [id, [v, a, b]] of Object.entries(trans)) {
  if (!want(id)) continue;
  const fr = run({ chonk: 5 }, v, a, b, { warm: 1 });
  const s = summary(fr);
  out.transitions[id] = {
    pitch_step_max_deg: s.pitch_step_max_deg, y_step_max_u: s.y_step_max_u, sil_d2_px: s.sil_d2_px, body_d2_px: s.body_d2_px,
    contact_lift_step_max: s.contact_lift_step_max, tail_spring_pp_deg: s.tail_spring_pp_deg,
    // the gait's blend weights through it (main.js m.gaitSpeed, through armpose.js gaitWeights)
    gait: fr.filter((_, i) => i % 6 === 0).map((f) => [f3(f.tm), f3(f.gaitSpeed || 0), f.key]),
  };
}

// 3. the remote, through the netcode path, at plain speed and at the sprint (chonk 5)
function netPath(v, seconds, seed = 7) {
  let r = seed; const rnd = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
  // the sender: 60 Hz frames with a little jitter; a move whenever the accumulator passes 1/15 s
  const moves = []; let t = 0, acc = 0;
  while (t < seconds + 1) { const dt = 1 / 60 + (rnd() - 0.5) * 0.002; t += dt; acc += dt; if (acc > 1 / 15) { acc = 0; moves.push({ t, z: v * t, arrive: t + 0.04 + rnd() * 0.02 }); } }
  // the server: every 100 ms the latest move that has arrived; the snapshot reaches the far side 40-70 ms later
  const snaps = [];
  for (let ts = 0.1; ts < seconds + 1; ts += 0.1) {
    const got = moves.filter((m) => m.arrive <= ts); if (!got.length) continue;
    snaps.push({ ts, z: got[got.length - 1].z, arrive: ts + 0.04 + rnd() * 0.03 });
  }
  // the far side: the playout clock and the sampler, every 60 Hz frame
  const clock = IP.createPlayoutClock(), buf = [], pathOut = [];
  let k = 0;
  for (let f = 0; f < (seconds + 1) * 60; f++) {
    const now = f / 60;
    while (k < snaps.length && snaps[k].arrive <= now) { clock.observe(snaps[k].ts * 1000, snaps[k].arrive * 1000); IP.pushSample(buf, { t: snaps[k].ts * 1000, x: 0, z: snaps[k].z, rot: 0, moving: true }); k++; }
    const rt = clock.advance(1000 / 60);
    if (rt !== null) IP.trimBuffer(buf, rt);
    const s = rt !== null ? IP.sampleBuffer(buf, rt) : null;
    pathOut.push(s ? { x: s.x, z: s.z, moving: s.moving } : { x: 0, z: 0, moving: false });
  }
  return pathOut;
}
for (const [id, v] of [['plain', B], ['plain+gear', B * 1.15], ['sprint', B * S]]) {
  if (!want('remote-' + id)) continue;
  const p = netPath(v, 6);
  const fr = run({ chonk: 5, remote: true }, () => v, 0, 4, { warm: 1, path: (tm) => p[Math.max(0, Math.min(p.length - 1, Math.round((tm + 1) * 60) + 30))] }).filter((f) => f.tm >= 1);
  const gs = fr.map((f) => f.gaitSpeed || 0), spd = [];
  for (let i = 1; i < fr.length; i++) spd.push(Math.hypot(fr[i].gp[0] - fr[i - 1].gp[0], fr[i].gp[1] - fr[i - 1].gp[1]) * 60);
  const keys = {}; for (const f of fr) keys[f.key] = (keys[f.key] || 0) + 1;
  let flips = 0; for (let i = 1; i < fr.length; i++) if (fr[i].key !== fr[i - 1].key) flips++;
  const cr = fr.map((f) => f.cruise || 0);
  out.remote[id] = {
    true_speed: f3(v),
    group_speed: { min: f3(Math.min(...spd)), max: f3(Math.max(...spd)), sd: f3(sd(spd)) },
    gait_speed: { min: f3(Math.min(...gs)), max: f3(Math.max(...gs)), sd: f3(sd(gs)) },
    cruise: { min: f3(Math.min(...cr)), max: f3(Math.max(...cr)) },
    // which gait the remote's rig played over the window (frames per branch key), and how often it changed
    keys, key_flips: flips,
    ...(({ lean_deg, pitch_pp_deg, body_bob_u, sil_all_px, sil_d2_px, tail_swing_deg, paw }) => ({ lean_deg, pitch_pp_deg, body_bob_u, sil_all_px, sil_d2_px, tail_swing_deg, paw }))(summary(fr)),
  };
}

// 4. turns
const TURNS = [
  ['straight', () => 0, 1.2],
  ['snap', (tm) => (tm < 0 ? 0 : tm < 0.6 ? Math.PI / 4 : -Math.PI / 4), 1.2],
  ['circle-WA', (tm) => (tm < 0 ? 0 : 2.356 * tm), 1.2],
  ['circle-A', (tm) => (tm < 0 ? 0 : 4.712 * tm), 1.2],
];
const CAM_DIR = new THREE.Vector3(-Math.cos(P), Math.sin(P), 0);   // the game camera, running screen-right at heading 0
const ray = new THREE.Raycaster();
const occluders = (ent, skip) => { const o = []; ent.group.traverse((m) => { if (m.isMesh && m.visible && m !== ent.contactShadow && !skip.has(m) && !(m.userData && (m.userData.isContactShadow || m.userData.isHeld))) o.push(m); }); return o; };
function armVisible(ent, side) {
  const sh = side > 0 ? ent.armR : ent.armL, el = side > 0 ? ent.elbowR : ent.elbowL;
  const paw = side > 0 ? ent.pawR || tagged(ent.elbowR, 'isPaw')[0] : ent.pawL || tagged(ent.elbowL, 'isPaw')[0];
  const own = new Set(); sh.traverse((m) => own.add(m));
  const occ = occluders(ent, own);
  const a = sh.getWorldPosition(V()), b = el.getWorldPosition(V()), c = paw.getWorldPosition(V());
  const pts = []; for (let i = 0; i <= 6; i++) pts.push(a.clone().lerp(b, i / 6)); for (let i = 1; i <= 6; i++) pts.push(b.clone().lerp(c, i / 6));
  const scr = (p) => { const q = p.clone().projectOnPlane(CAM_DIR); return q.multiplyScalar(PX); };
  let vis = 0;
  for (let i = 1; i < pts.length; i++) {
    const mid = pts[i - 1].clone().lerp(pts[i], 0.5);
    ray.set(mid.clone().addScaledVector(CAM_DIR, 0.002), CAM_DIR); ray.far = 20;
    if (!ray.intersectObjects(occ, false).length) vis += scr(pts[i]).distanceTo(scr(pts[i - 1]));
  }
  return vis;
}
function turnRun(blk, v, yawF, t1) {
  const frames = [];
  const M = { id: 'turn', n: Math.round((t1 + 0.2) * 60) + 1, dt: 1 / 60, t0: -0.2, warm: 1,
    at: (tm, S) => { const yaw = yawF(tm); S.px = (S.px || 0) + Math.sin(yaw) * v / 60; S.pz = (S.pz || 0) + Math.cos(yaw) * v / 60;
      return { st: { moving: true, sprinting: v > C.BASE_SPEED * 1.2, attackAnimT: 1, abilityAnimT: 1 }, x: S.px, z: S.pz, yaw }; } };
  R.runMotion(M, env, blk, () => {}, (tm, ent) => {
    ent.group.updateMatrixWorld(true);
    const gy = ent.group.position.y, m = ent.motion;
    const bx = new THREE.Vector3(1, 0, 0).applyQuaternion(ent.body.getWorldQuaternion(new THREE.Quaternion()));
    const paws = [ent.pawR || tagged(ent.elbowR, 'isPaw')[0], ent.pawL || tagged(ent.elbowL, 'isPaw')[0]];
    const legs = [tagged(ent.legR, 'isHindLeg')[0], tagged(ent.legL, 'isHindLeg')[0]];
    frames.push({ tm, key: m.key, roll: Math.asin(Math.max(-1, Math.min(1, bx.y))), lag: Math.abs(Math.atan2(Math.sin(m.visYaw.x - m.yaw), Math.cos(m.visYaw.x - m.yaw))), lift: m.lift || 0,
      paw: paws.map((x) => lowestY(x) - gy), foot: legs.map((x) => lowestY(x) - gy), arm: tm >= 0 ? [armVisible(ent, 1), armVisible(ent, -1)] : null });
  });
  return frames;
}
// the share of strides (windows one stride long, every 1/60 s) in which a limb touched the floor
const touchShare = (fr, get, n) => { let hit = 0, k = 0; for (let i = 0; i + n <= fr.length; i++) { k++; if (fr.slice(i, i + n).some((f) => get(f) < 0.025)) hit++; } return k ? f3(hit / k) : null; };
out.turns = {};
for (const [gait, v] of [['scamper', B], ['gallop', B * S]]) for (const [tid, yawF, t1] of TURNS) for (const blk of [{ chonk: 5 }, { chonk: 0 }, { chonk: 10 }, ...(tid === 'snap' ? [{ chonk: 5, remote: true }] : [])]) {
  if (tid === 'straight' && blk.chonk !== 5) continue;
  const id = `turn-${gait}-${tid}`;
  if (!want(id) && !want('turns')) continue;
  const fr = turnRun(blk, v, yawF, t1).filter((f) => f.tm >= 0.1);
  const n = Math.round(60 * AP.strideLength(v, gait === 'gallop' ? 1 : 0) / v);
  const steady = fr.filter((f) => f.tm >= 0.4);
  const arms = fr.map((f) => f.arm[0] + f.arm[1]);
  out.turns[`${id} ${blk.remote ? 'remote ' : ''}chonk${blk.chonk}`] = {
    keys: [...new Set(fr.map((f) => f.key))].join('/'), lean_max_deg: deg(Math.max(...fr.map((f) => Math.abs(f.roll)))),
    lag_steady_deg: tid.startsWith('circle') ? deg(Math.max(...steady.map((f) => f.lag))) : null, lift_max: f3(Math.max(...fr.map((f) => f.lift))),
    touch: { pawR: touchShare(fr, (f) => f.paw[0], n), pawL: touchShare(fr, (f) => f.paw[1], n), footR: touchShare(fr, (f) => f.foot[0], n), footL: touchShare(fr, (f) => f.foot[1], n) },
    highest_low: { paw: f3(Math.max(...[0, 1].map((k) => Math.min(...fr.map((f) => f.paw[k]))))), foot: f3(Math.max(...[0, 1].map((k) => Math.min(...fr.map((f) => f.foot[k]))))) },
    arm_px: { min: f1(Math.min(...arms)), mean: f1(mean(arms)) },
  };
}

const ON = 0.008;
function stanceStats(fr, lowOf, posOf) {
  const runs = []; let cur = null;
  for (let i = 0; i < fr.length; i++) {
    const on = lowOf(fr[i]) < ON;
    if (on) { const p = posOf(fr[i]); if (!cur) cur = { n: 0, p0: p, prev: p, slide: 0, step: 0 }; cur.n++; cur.slide = Math.max(cur.slide, Math.hypot(p.x - cur.p0.x, p.z - cur.p0.z)); cur.step = Math.max(cur.step, Math.hypot(p.x - cur.prev.x, p.z - cur.prev.z)); cur.prev = p; }
    else if (cur) { runs.push(cur); cur = null; }
  }
  if (cur) runs.push(cur);
  const full = runs.slice(1, runs.length - (cur ? 1 : 0)); // drop a stance cut by the window's edges
  const ns = full.map((r) => r.n);
  return { stances: full.length, frames_mean: ns.length ? f1(mean(ns)) : 0, frames_min: ns.length ? Math.min(...ns) : 0, frames_max: ns.length ? Math.max(...ns) : 0,
    duty: f3(fr.filter((f) => lowOf(f) < ON).length / fr.length),
    slide_mm: full.length ? f1(Math.max(...full.map((r) => r.slide)) * 1000) : null, step_mm: full.length ? f1(Math.max(...full.map((r) => r.step)) * 1000) : null };
}
function foreStance(fr) {
  return {
    pawR: stanceStats(fr, (f) => f.pawLow[0], (f) => f.pawC[0]), pawL: stanceStats(fr, (f) => f.pawLow[1], (f) => f.pawC[1]),
    footR: stanceStats(fr, (f) => f.footLow[0], (f) => f.footC[0]), footL: stanceStats(fr, (f) => f.footLow[1], (f) => f.footC[1]),
    fore_support: f3(fr.filter((f) => Math.min(f.pawLow[0], f.pawLow[1]) < ON).length / fr.length),
    airborne: f3(fr.filter((f) => Math.min(f.pawLow[0], f.pawLow[1], f.footLow[0], f.footLow[1]) >= ON).length / fr.length),
    bounce_u: f3(Math.max(...fr.map((f) => f.y)) - Math.min(...fr.map((f) => f.y))),
    lift_max: f3(Math.max(...fr.map((f) => f.lift))),
  };
}
out.fore = {};
if (want('fore')) {
  for (const chonk of [0, 5, 10]) out.fore['sprint chonk' + chonk] = foreStance(run({ chonk }, () => B * S, 0, 3, { warm: 1 }).filter((f) => f.tm >= 1));
  const p = netPath(B * S, 6);
  const rf = run({ chonk: 5, remote: true }, () => B * S, 0, 4, { warm: 1, path: (tm) => ({ ...p[Math.max(0, Math.min(p.length - 1, Math.round((tm + 1) * 60) + 30))], sprinting: true }) }).filter((f) => f.tm >= 1);
  if (process.env.FORE_DEBUG) for (const f of rf.slice(0, 60)) console.log(f.tm.toFixed(3), f.key, f.gp[1].toFixed(3), f.pawLow[1].toFixed(3), f.pawC[1].z.toFixed(3), f.pawC[1].x.toFixed(3));
  out.fore['sprint REMOTE chonk5'] = foreStance(rf);
}

const J = flag('--json');
if (J) fs.writeFileSync(path.resolve(HERE, J), JSON.stringify(out, null, 1));
// ---- a readable summary ----
console.log(`game camera ${out.px_per_unit} px/u. Steady gaits (2 s after a 1 s run-in):`);
console.log('gait          chonk  lean  pitchPP  bob(u)  head bob/sway  lift/step   pawMin  pawOn  footOn footSlide  tail body/world/spring  tip px   sil px all|body|tail  top  d2');
for (const [id, s] of Object.entries(out.steady)) for (const [k, r] of Object.entries(s)) if (k.startsWith('chonk')) {
  console.log(`${id.padEnd(13)} ${k.slice(5).padStart(3)} ${String(r.lean_deg).padStart(6)} ${String(r.pitch_pp_deg).padStart(7)} ${String(r.body_bob_u).padStart(7)} ${String(r.head_bob_u).padStart(6)}/${String(r.head_sway_u).padEnd(6)}  ${r.contact_lift_max}/${r.contact_lift_step_max}  ${String(Math.min(r.paw[0].min_height, r.paw[1].min_height)).padStart(6)}  ${r.paw[0].contact_frac}  ${r.foot[0].contact_frac}  ${r.foot[0].slide_per_u}   ${r.tail_swing_deg}/${r.tail_world_swing_deg}/${r.tail_spring_pp_deg}  ${r.tail_tip_px.join(',')}  ${r.sil_all_px.join(',')}|${r.sil_body_px.join(',')}|${r.sil_tail_px.join(',')}  ${r.sil_top_px}  ${r.sil_d2_px}`);
}
console.log('\ntransitions (chonk 5): worst one-frame steps');
for (const [id, r] of Object.entries(out.transitions)) console.log(`  ${id.padEnd(14)} pitch ${r.pitch_step_max_deg} deg  y ${r.y_step_max_u}  sil d2 ${r.sil_d2_px} px  lift step ${r.contact_lift_step_max}  tail spring pp ${r.tail_spring_pp_deg}`);
if (out.turns && Object.keys(out.turns).length) console.log('\nturns (from 0.1 s after the turn; touch = share of strides each limb reached the floor; lag after 0.4 s)');
for (const [id, r] of Object.entries(out.turns || {})) console.log(`  ${id.padEnd(34)} ${r.keys.padEnd(11)} lean ${String(r.lean_max_deg).padStart(5)}  lag ${String(r.lag_steady_deg).padStart(5)}  lift ${r.lift_max}  touch paw R/L ${r.touch.pawR}/${r.touch.pawL} foot R/L ${r.touch.footR}/${r.touch.footL}  worst limb's lowest paw/foot ${r.highest_low.paw}/${r.highest_low.foot}  arms visible px min ${r.arm_px.min} mean ${r.arm_px.mean}`);
console.log('\nremote (through the netcode path, chonk 5)');
for (const [id, r] of Object.entries(out.remote)) console.log(`  ${id.padEnd(11)} true ${r.true_speed}  group speed ${r.group_speed.min}-${r.group_speed.max} (sd ${r.group_speed.sd})  gaitSpeed ${r.gait_speed.min}-${r.gait_speed.max}  cruise ${r.cruise ? r.cruise.min + '-' + r.cruise.max : '-'}  keys ${JSON.stringify(r.keys || {})} flips ${r.key_flips ?? '-'}  pitchPP ${r.pitch_pp_deg}  sil d2 ${r.sil_d2_px}`);
if (out.fore && Object.keys(out.fore).length) {
  console.log(`\nthe fore stance at the sprint (on = lowest point within ${ON} u of the floor; frames at 60 Hz; slide = the paw's travel over the ground inside one stance)`);
  for (const [id, r] of Object.entries(out.fore)) {
    const L = (n, x) => `${n} ${x.frames_mean} fr (${x.frames_min}-${x.frames_max}) duty ${x.duty} slide ${x.slide_mm} mm step ${x.step_mm} mm`;
    console.log(`  ${id.padEnd(22)} fore support ${r.fore_support}  airborne ${r.airborne}  bounce ${r.bounce_u} u  lift ${r.lift_max}\n      ${L('pawR', r.pawR)} | ${L('pawL', r.pawL)}\n      ${L('footR', r.footR)} | ${L('footL', r.footL)}`);
  }
}
