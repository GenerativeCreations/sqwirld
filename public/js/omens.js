import * as THREE from 'three';
import * as strike from './strike.js';

export const RIM = 48, RINGS = 7, MAX = 8;
// Who throws a blow like this without being a boss, and how far from its mark it may be stood
const CASTERS = new Set(['gravecap', 'peckwarden', 'rootwyrm', 'palewatch']);
const FAR = { boss: 30, caster: 18 };

let scene = null, groundAt = () => 0;
const live = [], spare = [];
export function init(sc, ground) { scene = sc; groundAt = ground; }

const material = () => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  uniforms: { uP: { value: 0 }, uIn: { value: 0 }, uT: { value: 0 }, uR: { value: 3 }, uGo: { value: 0 } },
  vertexShader: 'varying vec2 vP; void main() { vP = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform float uP; uniform float uIn; uniform float uT; uniform float uR; uniform float uGo; varying vec2 vP;
    float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 4375.5); }
    float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
    void main() {
      float r = length(vP), a = atan(vP.y, vP.x);
      float brush = n(vP * uR * 2.6 + 7.0), wob = (brush - 0.5) * 0.09 / max(1.0, uR * 0.4);
      float w = 0.17 / uR;                                                                  // the rim is as wide as a paw whatever the mark's size
      float rim = smoothstep(1.0 - w * 2.0, 1.0 - w * 1.5, r + wob * 0.4) * (1.0 - smoothstep(0.985, 1.0, r + wob * 0.2));
      float teeth = smoothstep(0.1, 0.3, abs(fract(a / 6.28318 * floor(uR * 4.0) + uT * 0.12) - 0.5) - 0.12 * smoothstep(0.8, 1.0, r));
      float inner = smoothstep(1.0 - w * 4.6, 1.0 - w * 4.0, r) * (1.0 - smoothstep(1.0 - w * 3.0, 1.0 - w * 2.6, r)) * teeth;   // a broken second line, turning
      float front = uP * (1.0 - w), full = 1.0 - smoothstep(front - 0.02, front + 0.012, r + wob);
      float lead = full * smoothstep(front - 2.6 * w, front, r + wob);                      // the bright edge that runs out to the rim
      float streak = 0.72 + 0.4 * n(vec2(a * 9.0, r * 3.0 - uT * 1.4));
      vec3 low = mix(vec3(0.84, 0.10, 0.09), vec3(0.98, 0.07, 0.06), uIn), hot = vec3(1.0, 0.62, 0.18), white = vec3(1.0, 0.94, 0.78);
      vec3 c = mix(low, hot, lead * 0.85);
      float al = 0.3 + 0.3 * full * streak + 0.36 * lead;
      c = mix(c, mix(white, hot, 0.35), max(rim, inner * 0.7)); al = max(al, max(rim * 0.95, inner * 0.7));
      al *= 1.0 + uIn * 0.22 * (0.6 + 0.4 * sin(uT * 14.0));
      al *= 1.0 - smoothstep(0.99, 1.0, r);
      if (uGo > 0.0) {                                                                      // it has landed: a flash, then the ground is cracked for a moment
        float ray = a / 6.28318 * 9.0 + (n(vec2(r * uR * 1.7, 3.0)) - 0.5) * 0.9, sp = abs(fract(ray) - 0.5), len = 0.45 + 0.5 * h(vec2(floor(ray), 4.0));
        float crack = smoothstep(0.075, 0.03, sp * r * 1.6 + 0.045 * r / len) * smoothstep(0.05, 0.12, r) * (1.0 - smoothstep(len - 0.05, len, r));
        crack = max(crack, 1.0 - smoothstep(0.08, 0.16, r + wob));
        float flash = 1.0 - smoothstep(0.0, 0.22, uGo);
        c = mix(mix(vec3(0.16, 0.09, 0.07), hot, 0.5 * (1.0 - smoothstep(0.05, 0.22, uGo))), white, flash); al = max(crack * (1.0 - smoothstep(0.55, 1.0, uGo)) * 0.85, flash * 0.55 * (1.0 - smoothstep(0.9, 1.0, r)));
      }
      gl_FragColor = vec4(c, clamp(al, 0.0, 0.96));
      #include <colorspace_fragment>
    }`,
});

// a disc of rings, laid on the ground point by point; a step more than a body's height off the middle is not part of it
export function drape(pos, x, z, r, ground) {
  const y0 = ground(x, z); let k = 0;
  const put = (px, pz) => { const y = ground(px, pz); pos[k++] = px; pos[k++] = (Math.abs(y - y0) < 1.3 ? y : y0) + 0.07; pos[k++] = pz; };
  put(x, z);
  for (let i = 1; i <= RINGS; i++) for (let j = 0; j < RIM; j++) { const a = j / RIM * Math.PI * 2, d = r * i / RINGS; put(x + Math.cos(a) * d, z + Math.sin(a) * d); }
  return y0;
}
function sheet() {
  const uv = [0, 0], ix = [], at = (i, j) => 1 + (i - 1) * RIM + j % RIM;
  for (let i = 1; i <= RINGS; i++) for (let j = 0; j < RIM; j++) {
    const a = j / RIM * Math.PI * 2; uv.push(Math.cos(a) * i / RINGS, Math.sin(a) * i / RINGS);
    if (i === 1) ix.push(0, at(1, j + 1), at(1, j)); else ix.push(at(i - 1, j), at(i - 1, j + 1), at(i, j), at(i, j), at(i - 1, j + 1), at(i, j + 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((1 + RIM * RINGS) * 3), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix);
  const m = new THREE.Mesh(g, material()); m.frustumCulled = false; m.renderOrder = 3; m.raycast = () => {}; return m;
}

// Whose blow is it? The server's mark does not say, so: the boss near it, or else the nearest that strikes this way.
export function whose(enemies, x, z) {
  let best = null, least = Infinity;
  for (const en of enemies) {
    const boss = en.data.boss; if (en.data.dead || !(boss || CASTERS.has(en.data.type))) continue;
    const d = Math.hypot(en.targetX - x, en.targetZ - z); if (d > (boss ? FAR.boss : FAR.caster)) continue;
    const s = boss ? d - 100 : d; if (s < least) { least = s; best = en; }
  }
  return best;
}

export function begin(x, z, r, ms, enemies) {
  if (!scene) return;
  if (live.length >= MAX) end(live[0]);
  const mesh = spare.pop() || sheet(), y = drape(mesh.geometry.attributes.position.array, x, z, r, groundAt);
  mesh.geometry.attributes.position.needsUpdate = true; mesh.material.uniforms.uR.value = r; mesh.material.uniforms.uGo.value = 0; mesh.material.uniforms.uIn.value = 0;
  scene.add(mesh);
  const by = whose(enemies, x, z); if (by) by._wind = { t: 0, s: ms / 1000, x, z };
  live.push({ mesh, x, y, z, r, t: 0, s: ms / 1000, by, landed: false });
}
function end(o) { const i = live.indexOf(o); if (i >= 0) live.splice(i, 1); scene.remove(o.mesh); spare.push(o.mesh); }
export function clear() { while (live.length) end(live[0]); }

// 0 at rest, up to 1 as it rears; it is gone the moment the blow lands
export function rearing(en) {
  const W = en._wind; if (!W) return 0;
  const u = W.t / W.s; return u >= 1 ? 0 : u < 0.35 ? Math.sin(u / 0.35 * Math.PI / 2) * 0.8 : 0.8 + 0.2 * (u - 0.35) / 0.65;
}
// which way it should be looking while it does: at its mark
export const facing = (en, x, z) => { const W = en._wind; if (!W) return null; const dx = W.x - x, dz = W.z - z; return dx * dx + dz * dz > 0.3 ? Math.atan2(dx, dz) : null; };

const GO = 0.85;
// me: { x, z }; shake(k): the camera feels a blow that lands near you
export function tick(dt, me, enemies, shake) {
  for (const en of enemies) if (en._wind) { en._wind.t += dt; if (en._wind.t > en._wind.s || en.data.dead) en._wind = null; }
  for (let i = live.length - 1; i >= 0; i--) {
    const o = live[i], u = o.mesh.material.uniforms; o.t += dt;
    if (o.by && o.by.data.dead && !o.landed) { end(o); continue; } // beaten before it could strike
    const d = me ? Math.hypot(me.x - o.x, me.z - o.z) : 99;
    u.uT.value = o.t; u.uP.value = Math.min(1, o.t / o.s); u.uIn.value += ((d < o.r ? 1 : 0) - u.uIn.value) * Math.min(1, dt * 14);
    if (o.t >= o.s && !o.landed) {
      o.landed = true; strike.slam(o.x, o.y, o.z, o.r);
      if (o.by && !o.by.data.dead) { const g = o.by.entity.group.position, l = Math.hypot(o.x - g.x, o.z - g.z); strike.lunge(o.by, l > 0.3 ? (o.x - g.x) / l : 0, l > 0.3 ? (o.z - g.z) / l : 0); }
      if (d < o.r + 5) shake(d < o.r ? 0.16 : 0.08);
    }
    if (o.landed) { const g = (o.t - o.s) / GO; if (g >= 1) end(o); else u.uGo.value = Math.max(0.01, g); }
  }
}
export const count = () => live.length;
