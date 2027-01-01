import * as THREE from 'three';
import { createSquirrel, createActorGlowMaterial, actorGlowKind } from './actors.js';

export const LEVELUP_SECS = 1.8;  // the whole celebration; every pooled object is free again after it
export const PEAK_SECS = 0.4;     // the glow's peak: the chime's top note and the banner fully in
export const REMOTE_SLOTS = 3;    // remote celebrations at once (yours always has its own slot)

// Full size for your own level-up; a remote sqwirl gets a smaller, quieter copy.
//   glow: peak of the fur glow · pool/poolR: the ground light's peak opacity and radius
//   ring/ringR: the ring's opacity and how far it blooms · stars/pops: sparkle counts
//   size: a star's world size · rise: how high the spiral climbs · radius: how wide it winds
export const SELF = Object.freeze({ glow: 1.0, pool: 0.75, poolR: 0.95, ring: 0.8, ringR: 1.5, stars: 20, pops: 3, size: 0.18, rise: 1.95, radius: 0.62 });
export const REMOTE = Object.freeze({ glow: 0.6, pool: 0.45, poolR: 0.7, ring: 0.45, ringR: 1.0, stars: 10, pops: 1, size: 0.13, rise: 1.45, radius: 0.55 });
const REDUCED_GLOW = 0.75;        // reduced motion: the glow's share of the full peak
const RING_DELAY = 0.05, RING_SECS = 0.8;
const SPIN = 4.2;                 // rad/s the spiral winds at
const TAU = Math.PI * 2;

const GOLD = 0xffcf5c;
const STAR_TINTS = [0xffffff, 0xffe28a, 0xfff1c4, 0xffd36a];

let ctx = null;                   // { scene, camera, renderer? } from main.js
let slots = [];                   // [0] is yours; [1..REMOTE_SLOTS] are remote
let sparkles = null;              // the one InstancedMesh every slot's stars live in
let active = 0;                   // live celebrations; 0 = tick() returns at once
let warmRig = null;

// scratch for the per-frame tick (never allocate in it)
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qz = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _zAxis = new THREE.Vector3(0, 0, 1);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

// prefers-reduced-motion, read when a celebration starts (the OS setting can change while the tab is
// open), the same guarded read topsqwirl.js uses.
function reduced() {
  try { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches; }
  catch { return false; }
}

// A deterministic stream, so the pooled star layout is built once and reads the same every run.
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// A flat four-point star in XY, facing +Z: a white-hot centre, pale shoulders, golden tips.
function starGeometry() {
  const pos = [0, 0, 0], col = [1, 1, 1];
  const tip = new THREE.Color(GOLD), mid = new THREE.Color(0xfff2c8);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + Math.PI / 2, r = i % 2 === 0 ? 1 : 0.26;
    pos.push(Math.cos(a) * r, Math.sin(a) * r, 0);
    const c = i % 2 === 0 ? tip : mid;
    col.push(c.r, c.g, c.b);
  }
  const idx = [];
  for (let i = 0; i < 8; i++) idx.push(0, 1 + i, 1 + ((i + 1) % 8));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

// The ground light: a disc whose alpha falls from full at the centre to nothing at the rim.
function poolGeometry() {
  const g = new THREE.CircleGeometry(1, 32);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position, col = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.min(1, Math.hypot(pos.getX(i), pos.getZ(i)));
    col[i * 4] = col[i * 4 + 1] = col[i * 4 + 2] = 1;
    col[i * 4 + 3] = (1 - r) * (1 - r) * (1 + 2 * r); // smooth to zero at the rim, no hard edge
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  return g;
}

export function init(context) {
  if (sparkles) return; // once per page
  ctx = context;
  const poolGeo = poolGeometry();
  const ringGeo = new THREE.RingGeometry(0.9, 1, 48);
  ringGeo.rotateX(-Math.PI / 2);
  for (const g of [poolGeo, ringGeo]) g.userData.shared = true;

  // The sparkles: one InstancedMesh, each slot owning a fixed run of instances. Their colours are
  // set once here; only the matrices move, and only while a slot is live.
  let cap = 0;
  const layout = [SELF, ...Array(REMOTE_SLOTS).fill(REMOTE)];
  for (const prof of layout) cap += prof.stars + prof.pops;
  const starMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  starMat.userData.shared = true;
  sparkles = new THREE.InstancedMesh(starGeometry(), starMat, cap);
  sparkles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  sparkles.frustumCulled = false; // the instances move; their bounding sphere would go stale
  sparkles.renderOrder = 3;
  sparkles.visible = false;
  sparkles.name = 'levelup-sparkles';
  const tint = new THREE.Color();
  for (let i = 0; i < cap; i++) {
    sparkles.setMatrixAt(i, ZERO);
    sparkles.setColorAt(i, tint.setHex(STAR_TINTS[i % STAR_TINTS.length]));
  }
  ctx.scene.add(sparkles);

  const rand = rng(0x5eed1e);
  let first = 0;
  slots = layout.map((prof, n) => {
    const poolMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const ringMat = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const pool = new THREE.Mesh(poolGeo, poolMat);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    for (const m of [pool, ring]) { m.visible = false; m.renderOrder = 2; m.material.userData.shared = true; ctx.scene.add(m); }
    pool.name = 'levelup-pool'; ring.name = 'levelup-ring';
    const glowA = createActorGlowMaterial(false), glowB = createActorGlowMaterial(true);
    // Per-star constants, fixed at build: [angle0, delay, life, size, spinRate, twinklePhase]. The
    // stars climb in two strands half a turn apart, released over the first ~0.5 s; the pops come
    // in on the chime beside the head.
    const n2 = prof.stars + prof.pops, seeds = new Float32Array(n2 * 6);
    const half = Math.ceil(prof.stars / 2);
    for (let i = 0; i < n2; i++) {
      const o = i * 6;
      if (i < prof.stars) {
        const strand = i % 2, k = (i - strand) / 2;
        seeds[o] = strand * Math.PI + k * 0.85 + (rand() - 0.5) * 0.4;
        seeds[o + 1] = 0.03 + (k / half) * 0.5 + rand() * 0.05;
        seeds[o + 2] = 0.9 + rand() * 0.25;
        seeds[o + 3] = prof.size * (0.7 + rand() * 0.6);
      } else {
        const j = i - prof.stars;
        seeds[o] = rand() * TAU;
        seeds[o + 1] = PEAK_SECS - 0.12 + j * 0.07;
        seeds[o + 2] = 0.42 + rand() * 0.1;
        seeds[o + 3] = prof.size * (1.5 + rand() * 0.4);
      }
      seeds[o + 4] = (rand() < 0.5 ? -1 : 1) * (1.5 + rand() * 2.5);
      seeds[o + 5] = rand() * TAU;
    }
    const slot = { n, prof, entity: null, t: 0, reduced: false, base: 0, mats: [null, glowA, glowB], swapped: [], pool, ring, first, count: n2, seeds };
    first += n2;
    return slot;
  });

  scheduleWarm();
}

// THE WARM RIG: two real sqwirls (the ground form and the tree form, whose face carries one more
// morph target) wearing slot 0's glow twins, plus one double-sided mesh for the vest's twin, hidden
// in the scene. renderer.compile walks hidden objects too, so main.js's warmScene compiles the glow's
// program for every mesh shape with each zone's lights; every other slot's twins then reuse those
// programs (same cache key). Built in idle time, not at boot: two sqwirls are ~40 ms of geometry.
function scheduleWarm() {
  const run = () => { try { buildWarmRig(); } catch (e) { console.warn('levelup warm rig skipped:', e); } };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 1200);
}
export function buildWarmRig() {
  if (warmRig || !ctx || !slots.length) return warmRig;
  const rig = new THREE.Group();
  rig.name = 'levelup-warm';
  rig.visible = false;
  const s0 = slots[0];
  let plain = null;
  for (const look of [{}, { form: 'tree' }]) {
    const sq = createSquirrel(look);
    sq.group.traverse((o) => {
      if (!o.isMesh) return;
      const k = actorGlowKind(o.material);
      if (k) o.material = s0.mats[k];
      if (!plain && k === 1 && !o.geometry.morphAttributes.position) plain = o.geometry;
    });
    rig.add(sq.group);
  }
  if (plain) rig.add(new THREE.Mesh(plain, s0.mats[2]));
  ctx.scene.add(rig);
  warmRig = rig;
  // this zone's lights now; every later zone load's warmScene picks the rig up by itself
  try { if (ctx.renderer && ctx.camera) ctx.renderer.compile(rig, ctx.camera, ctx.scene); } catch { /* the first glow compiles on use */ }
  return rig;
}

// ---------------------------------------------------------------------------
// Start / end
// ---------------------------------------------------------------------------

// Start a celebration on `entity` (a createSquirrel entity already in the scene). `self` is true for
// your own level-up. Returns the slot used, or null when there is nothing to do (no entity, not
// initialised, or every remote slot is busy). A sqwirl that levels again mid-celebration restarts.
export function celebrate(entity, self = false) {
  if (!sparkles || !entity || !entity.group) return null;
  let slot = null;
  for (let i = 0; i < slots.length; i++) if (slots[i].entity === entity) { slot = slots[i]; break; }
  if (!slot && self) slot = slots[0];
  if (!slot) for (let i = 1; i < slots.length; i++) if (!slots[i].entity) { slot = slots[i]; break; }
  if (!slot) return null;
  if (slot.entity) release(slot);
  slot.entity = entity;
  slot.t = 0;
  slot.reduced = reduced();
  slot.base = Math.random() * TAU;
  // borrow the glow twins: every mesh on the shared actor materials, and nothing else
  const sw = slot.swapped;
  entity.group.traverse((o) => {
    if (!o.isMesh) return;
    const k = actorGlowKind(o.material);
    if (!k) return;
    sw.push(o, o.material, k);
    o.material = slot.mats[k];
  });
  slot.mats[1].userData.glow.uGlow.value = 0;
  slot.mats[2].userData.glow.uGlow.value = 0;
  slot.pool.visible = true;
  slot.ring.visible = !slot.reduced;
  active++;
  return slot;
}

// Hand the shared materials back and put the slot's objects away. Only a mesh still wearing this
// slot's twin is touched: anything rebuilt or re-dressed meanwhile already has its own material.
function release(slot) {
  if (!slot.entity) return;
  const sw = slot.swapped;
  for (let i = 0; i < sw.length; i += 3) {
    const mesh = sw[i];
    if (mesh.material === slot.mats[sw[i + 2]]) mesh.material = sw[i + 1];
  }
  sw.length = 0;
  slot.entity = null;
  slot.t = 0;
  slot.pool.visible = false;
  slot.ring.visible = false;
  slot.pool.material.opacity = 0;
  slot.ring.material.opacity = 0;
  slot.mats[1].userData.glow.uGlow.value = 0;
  slot.mats[2].userData.glow.uGlow.value = 0;
  for (let i = 0; i < slot.count; i++) sparkles.setMatrixAt(slot.first + i, ZERO);
  sparkles.instanceMatrix.needsUpdate = true;
  active--;
}

// End everything now (logout, tests). Safe to call at any time.
export function clearAll() {
  for (let i = 0; i < slots.length; i++) release(slots[i]);
  if (sparkles) sparkles.visible = false;
}

// ---------------------------------------------------------------------------
// The curves (pure, exported for the test)
// ---------------------------------------------------------------------------
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };

// The glow's 0..1 envelope at `t` seconds: up to full on the chime, a short hold that eases a little,
// then a long soft fade to nothing by LEVELUP_SECS. Under reduced motion the rise is a slow smoothstep.
export function glowEnvelope(t, reducedMotion = false) {
  if (t <= 0 || t >= LEVELUP_SECS) return 0;
  if (t < PEAK_SECS) { const u = t / PEAK_SECS; return reducedMotion ? smooth(u) : 1 - (1 - u) * (1 - u) * (1 - u); }
  if (t < 0.75) return 1 - 0.12 * ((t - PEAK_SECS) / (0.75 - PEAK_SECS));
  return 0.88 * (1 - smooth((t - 0.75) / (LEVELUP_SECS - 0.75)));
}

// ---------------------------------------------------------------------------
// The per-frame tick (main.js animate). Allocates nothing.
// ---------------------------------------------------------------------------
export function tick(dt) {
  if (active === 0) return;
  let stars = false;
  const cam = ctx.camera;
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const ent = slot.entity;
    if (!ent) continue;
    // a sqwirl that left the scene (left the zone, logged out, rebuilt for a new look) ends at once
    if (!ent.group.parent) { release(slot); continue; }
    slot.t += dt;
    const t = slot.t;
    if (t >= LEVELUP_SECS) { release(slot); continue; }
    const prof = slot.prof, red = slot.reduced, shown = ent.group.visible;
    const env = glowEnvelope(t, red);
    const glow = prof.glow * env * (red ? REDUCED_GLOW : 1);
    slot.mats[1].userData.glow.uGlow.value = glow;
    slot.mats[2].userData.glow.uGlow.value = glow;
    const gp = ent.group.position;

    // the pool: under the feet, swelling in with the glow (a fixed size under reduced motion)
    slot.pool.visible = shown;
    slot.pool.position.set(gp.x, gp.y + 0.03, gp.z);
    slot.pool.scale.setScalar(prof.poolR * (red ? 1 : 0.7 + 0.3 * clamp01(t / PEAK_SECS)));
    slot.pool.material.opacity = prof.pool * env;

    if (red) continue; // reduced motion: the glow and the pool, nothing that moves

    // the ring: blooms out from the feet and thins away
    const ru = clamp01((t - RING_DELAY) / RING_SECS);
    slot.ring.visible = shown && ru > 0 && ru < 1;
    slot.ring.position.set(gp.x, gp.y + 0.04, gp.z);
    slot.ring.scale.setScalar(0.3 + (prof.ringR - 0.3) * (1 - (1 - ru) * (1 - ru) * (1 - ru)));
    slot.ring.material.opacity = prof.ring * Math.pow(1 - ru, 1.4);

    // the sparkles: billboards (the camera's own rotation, rolled by each star's spin)
    stars = true;
    const sd = slot.seeds;
    for (let k = 0; k < slot.count; k++) {
      const o = k * 6, a = t - sd[o + 1], life = sd[o + 2];
      if (!shown || a <= 0 || a >= life) { sparkles.setMatrixAt(slot.first + k, ZERO); continue; }
      const u = a / life;
      let sc;
      if (k < prof.stars) {
        // up the spiral: winds round as it climbs, drawing in a little toward the top
        const ang = slot.base + sd[o] + SPIN * a;
        const r = prof.radius * (1 - 0.3 * u);
        _p.set(gp.x + Math.cos(ang) * r, gp.y + 0.12 + prof.rise * (1 - (1 - u) * (1 - u)), gp.z + Math.sin(ang) * r);
        const grow = u < 0.15 ? u / 0.15 : u > 0.62 ? (1 - u) / 0.38 : 1;
        sc = sd[o + 3] * grow * (0.72 + 0.28 * Math.sin(sd[o + 5] + a * 22));
      } else {
        // a pop beside the head: in and out on the chime
        const ang = slot.base + sd[o];
        _p.set(gp.x + Math.cos(ang) * 0.42, gp.y + 1.05 + 0.35 * Math.sin(sd[o + 5]) + 0.25 * u, gp.z + Math.sin(ang) * 0.42);
        sc = sd[o + 3] * Math.sin(Math.PI * u);
      }
      _qz.setFromAxisAngle(_zAxis, sd[o + 4] * a + sd[o + 5]);
      _q.copy(cam.quaternion).multiply(_qz);
      _s.set(sc, sc, sc);
      _m.compose(_p, _q, _s);
      sparkles.setMatrixAt(slot.first + k, _m);
    }
  }
  sparkles.visible = stars;
  if (stars) sparkles.instanceMatrix.needsUpdate = true;
}

// For tests and the proof script: what is live right now.
export function debugState() {
  return {
    active,
    sparklesVisible: !!sparkles && sparkles.visible,
    warm: !!warmRig,
    slots: slots.map((s) => ({ n: s.n, busy: !!s.entity, t: +s.t.toFixed(3), reduced: s.reduced, swapped: s.swapped.length / 3, glow: +s.mats[1].userData.glow.uGlow.value.toFixed(3), pool: s.pool.visible, ring: s.ring.visible })),
  };
}
