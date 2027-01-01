import * as THREE from 'three';
import { reducedMotion } from './motion.js';

export const STRIKE = Object.freeze({
  swipeS: 0.24, starS: 0.17, critStarS: 0.24, flashS: 0.075,
  recoil: 0.6, recoilHalf: 0.085, tilt: 0.62, lunge: 0.6, lungeS: 0.26,
  stop: 0.05, critStop: 0.085, chips: 96, puffs: 64, stars: 8,
});
// How each family's blow is drawn: `tilt` the plane of the arc about the way you face (0 flat, PI/2 straight
// down), `r` its outer reach, `sweep` its angle, `thrust` a lance of light instead of an arc.
export const SWIPE = Object.freeze({
  blade: { tilt: 0.42, r: 2.35, sweep: 3.7, fat: 0.3 }, dagger: { thrust: true, r: 2.0, wide: 0.24, tint: 0xffe07a }, pike: { thrust: true, r: 3.0, wide: 0.15, tint: 0xffc23a },
  heavy: { tilt: 1.4, r: 2.4, sweep: 2.9, fat: 0.52, tint: 0xff8a2a }, flail: { tilt: 0.05, r: 2.8, sweep: 4.6 },
  thrown: { tilt: 0.1, r: 1.8, sweep: 2.8 }, paw: { tilt: 0.7, r: 1.75, sweep: 2.3, fat: 0.5, cuts: 3 }, bite: { tilt: 0.25, r: 2.3, sweep: 4.4, fat: 0.36, cuts: 2 },
});
let scene = null;
const V = new THREE.Vector3(), Q = new THREE.Quaternion(), M = new THREE.Matrix4(), S3 = new THREE.Vector3(), C = new THREE.Color(), E = new THREE.Euler();
export function init(sc) { scene = sc; }

// ── the swipe ──
// A strip bent round the attacker. uv.x runs along the swing (0 its start), uv.y from the inner edge out.
function arcGeo(sweep, seg = 28) {
  const p = [], uv = [], ix = [];
  for (let i = 0; i <= seg; i++) {
    const u = i / seg, a = (0.5 - u) * sweep;           // from the weapon side (+X) across the front (+Z)
    for (const v of [0, 1]) { p.push(Math.sin(a), 0, Math.cos(a)); uv.push(u, v); }
    if (i < seg) { const k = i * 2; ix.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ix);
  return g;
}
const ARCS = new Map();
const lance = () => { const g = new THREE.PlaneGeometry(1, 1, 1, 10); g.rotateX(-Math.PI / 2); g.translate(0, 0, 0.5); return g; };  // uv.y 1 at the squirrel, 0 at the point
let LANCE = null;
const swipeMat = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  uniforms: { uP: { value: 0 }, uR: { value: 2 }, uC: { value: new THREE.Color(0xffd98a) }, uThrust: { value: 0 }, uSeed: { value: 0 }, uFat: { value: 0.46 }, uCuts: { value: 0 } },
  vertexShader: `uniform float uR; uniform float uFat; uniform float uThrust; uniform float uP; varying vec2 vUv;
    void main() { vUv = uv; vec3 p = position;
      if (uThrust < 0.5) {
        float fat = pow(sin(3.14159 * clamp(uv.x, 0.0, 1.0)), 0.7);              // a crescent: a point at each end
        float r = mix(uR * (1.0 - uFat * fat), uR, uv.y) * (0.9 + 0.14 * uP);
        p = vec3(p.x * r, p.y, p.z * r);
      } else p = vec3(p.x * uR * uFat, p.y, p.z * uR * (0.75 + 0.35 * uP) + 0.3);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
  fragmentShader: `uniform float uP; uniform vec3 uC; uniform float uThrust; uniform float uSeed; uniform float uCuts; varying vec2 vUv;
    float h1(float x) { return fract(sin(x * 91.7 + uSeed) * 4375.5); }
    void main() {
      float a, core;
      if (uThrust < 0.5) {
        float head = smoothstep(0.0, 0.42, uP) * 1.12, tail = smoothstep(0.24, 1.0, uP) * 1.12;      // the head races round, the tail follows
        float on = smoothstep(head, head - 0.05, vUv.x) * smoothstep(tail - 0.10, tail + 0.12, vUv.x);
        float lane = floor(vUv.y * 7.0), brush = h1(lane);                         // brush hairs: each lane lets go at its own time
        on *= smoothstep(brush * 0.7 - 0.12, brush * 0.7 + 0.14, 1.12 - uP + 0.35 * vUv.y - 0.25 * (1.0 - vUv.x));
        core = smoothstep(0.42, 0.62, vUv.y) * (1.0 - smoothstep(0.86, 0.93, vUv.y)) * smoothstep(head - 0.75, head - 0.2, vUv.x);   // white heart, coloured rims
        a = on * smoothstep(0.0, 0.4, vUv.y);
        if (uCuts > 0.5) {                                                          // claws: that many thin scratches, side by side
          float c = abs(fract(vUv.y * uCuts) - 0.5) * 2.0, thin = sin(3.14159 * clamp(vUv.x, 0.0, 1.0));
          a = on * smoothstep(0.62 * thin + 0.02, 0.62 * thin - 0.2, c); core = smoothstep(0.4, 0.0, c);
        }
      } else {
        float w = abs(vUv.x - 0.5) * 2.0, l = 1.0 - vUv.y;                          // a lance: a point at the front, let go from the back
        float edge = 1.0 - pow(abs(l * 2.0 - 1.0), 2.2);
        a = smoothstep(edge, edge - 0.35, w) * smoothstep(uP * 1.2 - 0.35, uP * 1.2, l) * step(0.02, uP);
        core = smoothstep(0.5, 0.0, w);
      }
      vec3 c = mix(uC, vec3(1.0, 0.985, 0.93), core);
      gl_FragColor = vec4(c, a * (0.78 + 0.2 * core));
      #include <colorspace_fragment>
    }`,
});
const swipes = new Set();
export function swipe(ent, fam, { back = false, tint = null, big = 1 } = {}) {
  if (!ent || !ent.group) return;
  const D = SWIPE[fam] || SWIPE.paw;
  let s = ent._swipe;
  if (!s) {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), swipeMat());
    mesh.renderOrder = 4; mesh.frustumCulled = false; mesh.raycast = () => {}; mesh.userData.isSmear = true;
    s = ent._swipe = { mesh, t: 9 };
  }
  if (s.mesh.parent !== ent.group) ent.group.add(s.mesh);
  if (D.thrust) s.mesh.geometry = LANCE || (LANCE = lance());
  else { if (!ARCS.has(D.sweep)) ARCS.set(D.sweep, arcGeo(D.sweep)); s.mesh.geometry = ARCS.get(D.sweep); }
  const u = s.mesh.material.uniforms;
  u.uR.value = D.r * big; u.uThrust.value = D.thrust ? 1 : 0; u.uSeed.value = Math.random() * 9; u.uP.value = 0;
  u.uC.value.set(tint ?? D.tint ?? 0xffa82e); u.uFat.value = D.thrust ? D.wide : D.fat ?? 0.46; u.uCuts.value = D.cuts || 0;
  s.mesh.position.set(0, 0.72, 0.1);
  // the arc's plane rolls about the way you face: high on the weapon side, so a forehand comes down
  // across the front and the backhand (mirrored) goes back up it
  s.mesh.rotation.set(D.thrust ? -0.04 : 0.1, 0, D.tilt || 0);
  s.mesh.scale.set(back ? -1 : 1, 1, 1);
  s.mesh.visible = true; s.t = 0; swipes.add(s);
}

// ── the star where it lands ──
const stars = [];
function starMat() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false,
    uniforms: { uP: { value: 0 }, uC: { value: new THREE.Color() }, uN: { value: 7 }, uSeed: { value: 0 } },
    vertexShader: `varying vec2 vP; void main() { vP = position.xy * 2.0; vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      c.xy += position.xy * length(modelMatrix[0].xyz); gl_Position = projectionMatrix * c; }`,
    fragmentShader: `uniform float uP; uniform vec3 uC; uniform float uN; uniform float uSeed; varying vec2 vP;
      float h1(float x) { return fract(sin(x * 71.3 + uSeed) * 9137.1); }
      void main() {
        float r = length(vP), a = atan(vP.y, vP.x) / 6.2831853 + 0.5 + uSeed;
        float k = floor(a * uN), f = abs(fract(a * uN) - 0.5) * 2.0;                 // spikes of uneven length
        float grow = 1.0 - pow(1.0 - min(1.0, uP * 2.6), 3.0);
        float tip = (0.55 + 0.45 * h1(mod(k, uN))) * grow, rim = mix(tip, 0.26 * grow, pow(f, 0.55));
        float hole = smoothstep(0.35, 1.0, uP) * 1.05;                              // it opens from the middle and is gone
        float in1 = smoothstep(rim, rim - 0.05, r) * smoothstep(hole * rim - 0.06, hole * rim + 0.02, r);
        float ring = smoothstep(0.05, 0.0, abs(r - (0.3 + 0.62 * grow * (0.6 + 0.4 * uP)))) * (1.0 - uP) * 0.8;
        vec3 c = mix(vec3(1.0, 0.99, 0.94), uC, smoothstep(rim * 0.35, rim * 0.9, r));
        gl_FragColor = vec4(mix(uC, c, in1), max(in1, ring));
        #include <colorspace_fragment>
      }`,
  });
}
function star(x, y, z, size, color, life, n) {
  let s = stars.find((q) => q.t >= q.life);
  if (!s) {
    if (stars.length >= STRIKE.stars) s = stars.reduce((a, b) => (a.t / a.life > b.t / b.life ? a : b));
    else { s = { mesh: new THREE.Mesh(new THREE.PlaneGeometry(1, 1), starMat()) }; s.mesh.renderOrder = 9000; s.mesh.frustumCulled = false; s.mesh.raycast = () => {}; scene.add(s.mesh); stars.push(s); }
  }
  s.t = 0; s.life = life; s.mesh.position.set(x, y, z); s.mesh.scale.setScalar(size); s.mesh.visible = true;
  const u = s.mesh.material.uniforms; u.uC.value.set(color); u.uSeed.value = Math.random(); u.uN.value = n; u.uP.value = 0;
}

// the ground giving under a heavy blow: a ring that runs out and is gone
const rings = [];
export function ring(x, y, z, size) {
  if (!scene) return;
  let r = rings.find((q) => q.t >= 1);
  if (!r) { if (rings.length >= 4) return; r = { mesh: new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xfff0c4, transparent: true, depthWrite: false })) }; r.mesh.renderOrder = 3; r.mesh.raycast = () => {}; scene.add(r.mesh); rings.push(r); }
  r.t = 0; r.size = size; r.mesh.position.set(x, y + 0.06, z); r.mesh.visible = true;
}
// a heavy blow coming down on the whole of its mark: the ring runs out to the rim, dust jumps up round it, earth in the middle
export function slam(x, y, z, r) {
  if (!scene) return; pools(); ring(x, y, z, r * 1.12);
  if (reducedMotion()) return;
  const n = Math.min(16, Math.round(5 + r * 2.2));
  for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + Math.random() * 0.3, d = r * (0.55 + Math.random() * 0.35); puff(x + Math.sin(a) * d, y + 0.15, z + Math.cos(a) * d, a, 1.2 + Math.random(), 0.7 + Math.random() * 0.6, PUFF[i % 3], 0.4 + Math.random() * 0.25); }
  for (let i = 0; i < 9; i++) { const a = Math.random() * 6.283; chip(x + Math.sin(a) * r * 0.4, y + 0.2, z + Math.cos(a) * r * 0.4, Math.sin(a), Math.cos(a), 1.1, EARTH); }
}
const EARTH = [0x8a6a44, 0x6b4f33, 0xa98a5c];
// what waits for the blow to be seen to land (net.js), on the game's own clock
const waits = [];
export function later(s, fn) { if (s > 0.012) waits.push({ s, fn }); else fn(); }

// A puff of dust, painted: it always faces you, light on top and shaded under, with a lumpy edge that is eaten away as it goes
const puffMat = () => new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
  vertexShader: `attribute vec2 aLife; varying vec2 vP; varying vec2 vL; varying vec3 vC;
    void main() { vP = position.xy * 2.0; vL = aLife; vC = instanceColor; float s = length(instanceMatrix[0].xyz) * 0.86;
      vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0); c.xy += position.xy * s * vec2(1.12, 0.94); c.z += 0.1; gl_Position = projectionMatrix * c; }`,
  fragmentShader: `varying vec2 vP; varying vec2 vL; varying vec3 vC;
    void main() {                                                                             // five round lobes run together; each shrinks at its own time
      float best = 9.0, lit = 0.0, turn = vL.y * 6.283;
      for (int i = 0; i < 5; i++) {
        float f = float(i), a = turn + f * 1.257 + 0.4 * sin(f * 3.1 + turn), off = i == 0 ? 0.0 : 0.40 + 0.08 * sin(f * 5.0 + turn);
        float r = (i == 0 ? 0.50 : 0.30 + 0.09 * sin(f * 2.3 + turn * 2.0)) * (1.0 - smoothstep(0.35 + 0.08 * f, 1.0, vL.x));
        vec2 q = vP - vec2(cos(a), sin(a) * 0.8) * off * (1.0 + 0.35 * vL.x); float d = length(q) - r;
        if (d < best) { best = d; lit = smoothstep(-0.05, 0.03, q.y * 0.8 - q.x * 0.35 + r * 0.22); }
      }
      float a1 = 1.0 - smoothstep(-0.03, 0.02, best); if (a1 < 0.02) discard;
      gl_FragColor = vec4(mix(vC * vec3(0.70, 0.63, 0.68), vC * 1.12, lit), a1 * 0.92);
      #include <colorspace_fragment>
    }` });

// ── chips and puffs: two instanced pools ──
function pool(geo, n, mat) {
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  mesh.frustumCulled = false; mesh.raycast = () => {}; mesh.count = 0; mesh.castShadow = false;
  mesh.setColorAt(0, C.set(0xffffff));
  return { mesh, live: [], n };
}
let chips = null, puffs = null;
function pools() {
  if (chips || !scene) return;
  chips = pool(new THREE.OctahedronGeometry(0.085, 0), STRIKE.chips, new THREE.MeshLambertMaterial({ emissive: 0x332211 }));
  const quad = new THREE.PlaneGeometry(1, 1); quad.setAttribute('aLife', new THREE.InstancedBufferAttribute(new Float32Array(STRIKE.puffs * 2), 2).setUsage(THREE.DynamicDrawUsage));
  puffs = pool(quad, STRIKE.puffs, puffMat()); puffs.mesh.renderOrder = 5; puffs.age = quad.attributes.aLife;
  scene.add(chips.mesh, puffs.mesh);
}
const put = (P, o) => { if (P.live.length >= P.n) P.live.shift(); P.live.push(o); };
function chip(x, y, z, dx, dz, k, colors) {
  const a = Math.atan2(dx, dz) + (Math.random() - 0.5) * 2.2, v = (2.2 + Math.random() * 3.2) * k;
  put(chips, { x, y, z, vx: Math.sin(a) * v, vz: Math.cos(a) * v, vy: 2.2 + Math.random() * 3.4 * k, r: Math.random() * 6, w: 8 + Math.random() * 14, s: 0.6 + Math.random() * 0.9,
    t: 0, life: 0.45 + Math.random() * 0.25, c: colors[(Math.random() * colors.length) | 0], floor: y - 0.9 });
}
function puff(x, y, z, a, v, s, c, life) { put(puffs, { x, y, z, vx: Math.sin(a) * v, vz: Math.cos(a) * v, vy: 0.6 + Math.random() * 1.3, r: Math.random() * 6, w: 1.5, s, t: 0, life, c, puff: true }); }

const CHIPS = [0xffe6a0, 0xffc24a, 0xfff6de];
export function land(x, y, z, { crit = false, dx = 0, dz = 1, size = 1 } = {}) {
  if (!scene) return; pools();
  const off = 0.42 * size; // on the far side of the one that is struck, so the blow and the body both show
  star(x + dx * off, y + 0.1, z + dz * off, (crit ? 1.75 : 1.05) * size, crit ? 0xff8a1e : 0xffc443, crit ? STRIKE.critStarS : STRIKE.starS, crit ? 11 : 7);
  if (reducedMotion()) return;
  for (let i = 0, n = crit ? 11 : 6; i < n; i++) chip(x, y, z, dx, dz, crit ? 1.25 : 0.9, CHIPS);
}
// the bite an enemy lands on you: a red star at the squirrel
export function bitten(x, y, z) { if (!scene) return; pools(); star(x, y, z, 0.65, 0xff5a3c, 0.14, 6); }
// something is beaten: it pops, and what is left is a puff and a few leaves
const PUFF = [0xd8ccb4, 0xc8b99c, 0xbcab8c], LEAF = [0x9ccf52, 0xe8a83a, 0xd9682e];
export function pop(x, y, z, size = 1) {
  if (!scene) return; pools();
  star(x, y, z, 1.15 * size, 0xffc443, 0.2, 9);
  if (reducedMotion()) return;
  const n = 9;
  for (let i = 0; i < n; i++) puff(x, y, z, (i / n) * 6.283 + Math.random() * 0.5, (1.5 + Math.random() * 1.1) * size, (0.55 + Math.random() * 0.5) * size, PUFF[i % 3], 0.42 + Math.random() * 0.2);
  for (let i = 0; i < 8; i++) chip(x, y, z, Math.random() - 0.5, Math.random() - 0.5, 0.9, LEAF);
}

// ── what the blow does to the one who takes it ──
const FLASH = new THREE.MeshBasicMaterial({ color: 0xfffbea });
const FLASH_JOINTED = FLASH.clone(); // creatures have bones: their own copy, for the same reason actors.js gives them one
export function setFlash(en, on) {
  if (on === !!en._flash) return;
  if (on) {
    en._flash = [];
    en.entity.group.traverse((m) => { if (m.isMesh && m.visible && m.material && !m.material.transparent && !Array.isArray(m.material)) { en._flash.push([m, m.material]); m.material = m.isSkinnedMesh ? FLASH_JOINTED : FLASH; } });
  } else { for (const [m, mat] of en._flash) m.material = mat; en._flash = null; }
}
// (dx, dz): the way it is knocked, a unit vector on the ground
export function struck(en, dx, dz, crit) {
  const k = en.data && en.data.boss ? 0.3 : 1;
  en._hit = { t: 0, dx, dz, k: k * (crit ? 1.45 : 1) };
}
export function lunge(en, dx, dz) { en._lunge = { t: 0, dx, dz }; }
// 0..1 how far into its strike it is, for the creature's own body to follow
export function lunging(en) { const L = en._lunge; if (!L) return 0; const u = Math.min(1, L.t / STRIKE.lungeS); return u < 0.35 ? Math.sin(u / 0.35 * Math.PI / 2) : Math.cos((u - 0.35) / 0.65 * Math.PI / 2); }
// Called round the enemy loop's own motion: take off last frame's shove, then put on this frame's.
export function settle(en) {
  const o = en._shove; if (!o) return;
  const g = en.entity.group; g.position.x -= o.x; g.position.z -= o.z; g.rotation.x -= o.rx; en._shove = null;
}
export function shove(en, dt) {
  const H = en._hit, L = en._lunge;
  if (!H && !L) return;
  const g = en.entity.group, yaw = g.rotation.y; let x = 0, z = 0, rx = 0;
  if (H) {
    H.t += dt; setFlash(en, H.t < STRIKE.flashS);
    const e = Math.pow(0.5, H.t / STRIKE.recoilHalf) * Math.min(1, H.t / 0.03);
    const wob = Math.exp(-H.t * 7) * Math.cos(H.t * 26);                             // it rocks, and settles
    const away = Math.sin(yaw) * H.dx + Math.cos(yaw) * H.dz;                       // +1 knocked the way it faces
    if (!en.entity.stationary) { x += H.dx * STRIKE.recoil * H.k * e; z += H.dz * STRIKE.recoil * H.k * e; }
    rx += away * STRIKE.tilt * H.k * wob * Math.min(1, H.t / 0.03);
    if (H.t > 0.6) { setFlash(en, false); en._hit = null; }
  }
  if (L) {
    L.t += dt; const u = L.t / STRIKE.lungeS;
    if (u >= 1) en._lunge = null;
    else { const s = u < 0.35 ? Math.sin(u / 0.35 * Math.PI / 2) : Math.cos((u - 0.35) / 0.65 * Math.PI / 2); x += L.dx * STRIKE.lunge * s; z += L.dz * STRIKE.lunge * s; rx += 0.38 * s; }
  }
  g.position.x += x; g.position.z += z; g.rotation.x += rx; en._shove = { x, z, rx };
}
// The end of it: one white stretch, then gone (the puff covers it). f: 1 alive .. 0 gone.
export function dyingScale(f, out) {
  const u = 1 - f;
  if (u < 0.35) { const s = Math.sin(u / 0.35 * Math.PI / 2); return out.set(1 - 0.22 * s, 1 + 0.38 * s, 1 - 0.22 * s); }
  const v = (u - 0.35) / 0.65, k = 1 - v * v * v; return out.set(Math.max(0.001, k * (0.78 + 0.5 * v)), Math.max(0.001, k * (1.38 - 0.9 * v)), Math.max(0.001, k * (0.78 + 0.5 * v)));
}
// Beaten, a creature is KNOCKED FLYING: up and away from the blow, tumbling, and it is gone in a puff where it
// comes down. A boss stands where it is and bursts. `left`: seconds of it still to run (more than the whole: waiting).
export const DIE = 0.46;
export function dying(en, left) {
  const g = en.entity.group, u = Math.min(1, Math.max(0, 1 - left / DIE));
  if (u <= 0) return;
  if ((en.data && en.data.boss) || en.entity.stationary || reducedMotion()) { dyingScale(Math.max(0.001, 1 - u), g.scale); return; }
  if (!en._fling) { settle(en); en.tag?.setMode?.('none'); const H = en._hit || { dx: -Math.sin(g.rotation.y), dz: -Math.cos(g.rotation.y), k: 1 }; en._hit = en._lunge = null; en._fling = { x: g.position.x, y: g.position.y, z: g.position.z, rx: g.rotation.x, rz: g.rotation.z, dx: H.dx, dz: H.dz, far: 1.5 * Math.min(1.3, H.k || 1) }; }
  const F = en._fling, yaw = g.rotation.y, away = Math.sin(yaw) * F.dx + Math.cos(yaw) * F.dz, side = Math.cos(yaw) * F.dx - Math.sin(yaw) * F.dz, o = 1 - (1 - u) * (1 - u);
  setFlash(en, u * DIE < STRIKE.flashS);
  g.position.set(F.x + F.dx * F.far * o, F.y + 4 * 0.95 * u * (1 - u) + 0.15 * u, F.z + F.dz * F.far * o);
  g.rotation.x = F.rx + away * 4.4 * u; g.rotation.z = F.rz - side * 4.4 * u;
  const k = u > 0.8 ? 1 - (u - 0.8) / 0.2 * 0.6 : 1, w = 0.2 * Math.sin(Math.min(1, u / 0.3) * Math.PI); g.scale.set(k * (1 - w * 0.6), k * (1 + w), k * (1 - w * 0.6));
}
export function gone(en) { const F = en._fling; if (!F) return; const g = en.entity.group; g.position.set(F.x, F.y, F.z); g.rotation.x = F.rx; g.rotation.z = F.rz; en._fling = null; }
export const endFlash = (en) => { if (en._flash) setFlash(en, false); en._hit = en._lunge = null; en._shove = null; };

// ── every frame ──
function step(P, dt) {
  if (!P) return;
  let n = 0;
  for (let i = P.live.length - 1; i >= 0; i--) { const o = P.live[i]; o.t += dt; if (o.t >= o.life) P.live.splice(i, 1); }
  for (const o of P.live) {
    const u = o.t / o.life;
    if (o.puff) { const d = Math.pow(0.02, dt); o.vx *= d; o.vz *= d; o.vy *= Math.pow(0.2, dt); }
    else { o.vy -= 15 * dt; if (o.y < o.floor && o.vy < 0) { o.y = o.floor; o.vy *= -0.35; o.vx *= 0.6; o.vz *= 0.6; } }
    o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt; o.r += o.w * dt;
    const s = o.s * (o.puff ? (u < 0.25 ? 0.35 + 0.65 * Math.sin(u / 0.25 * Math.PI / 2) : 1 - Math.pow((u - 0.25) / 0.75, 1.7)) : 1 - u * u);
    M.compose(V.set(o.x, o.y, o.z), Q.setFromEuler(E.set(o.r, o.r * 0.7, 0)), S3.setScalar(Math.max(0.001, s)));
    if (P.age) P.age.setXY(n, u, o.r0 ??= Math.random());
    P.mesh.setMatrixAt(n, M); P.mesh.setColorAt(n, C.set(o.c)); n++;
  }
  P.mesh.count = n; P.mesh.visible = n > 0;
  if (n) { P.mesh.instanceMatrix.needsUpdate = true; P.mesh.instanceColor.needsUpdate = true; if (P.age) P.age.needsUpdate = true; }
}
export function tick(dt) {
  for (let i = 0; i < waits.length; i++) if ((waits[i].s -= dt) <= 0) { const w = waits.splice(i--, 1)[0]; w.fn(); }
  for (const r of rings) { if (r.t >= 1) continue; r.t += dt / 0.32; const e = 1 - (1 - Math.min(1, r.t)) ** 3; r.mesh.scale.setScalar(r.size * (0.25 + 0.75 * e)); r.mesh.material.opacity = 0.8 * (1 - Math.min(1, r.t)); if (r.t >= 1) r.mesh.visible = false; }
  for (const s of swipes) {
    s.t += dt; const p = s.t / STRIKE.swipeS;
    if (p >= 1 || !s.mesh.parent) { s.mesh.visible = false; swipes.delete(s); } else s.mesh.material.uniforms.uP.value = p;
  }
  for (const s of stars) { if (s.t >= s.life) continue; s.t += dt; if (s.t >= s.life) s.mesh.visible = false; else s.mesh.material.uniforms.uP.value = s.t / s.life; }
  step(chips, dt); step(puffs, dt);
}
// a new zone starts clean
export function clear() { waits.length = 0; for (const r of rings) { r.t = 1; r.mesh.visible = false; } if (chips) { chips.live.length = 0; puffs.live.length = 0; } for (const s of stars) { s.t = s.life; s.mesh.visible = false; } }
// the meshes, for main.js's warm-up, so the first blow of a session does not stop to build shaders
let warmed = null;
export function warm() {
  if (!scene || warmed) return;
  pools(); star(0, -999, 0, 0.001, 0xffffff, 0.01, 7);
  warmed = new THREE.Mesh(arcGeo(1, 2), swipeMat()); warmed.visible = false; warmed.raycast = () => {}; scene.add(warmed);
}
