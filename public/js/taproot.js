// THE GREAT OAK'S TAPROOT, over the middle of the Hollowed Roots: a rope of roots as wide as a house, coming down out of
// the dark to hang above the hollow the whole maze circles, with amber light running down it. It can be seen over the
// walls from every ring, so there is always a middle to head for. Picture only, and it dissolves as you come in under it,
// so it never stands between the lens and a fight.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tileToWorld } from '/shared/dungeon.js';
import { grainPaint } from './worldtree.js';

const h1 = (x) => { const s = Math.sin(x * 91.7 + 4.1) * 43758.5453; return s - Math.floor(s); };
export const TIP = 8.5, TOP = 74;      // the lowest point of it, and where it is lost in the dark

// One strand: t 0 at the top to 1 at its tip. Strands lie round the axis, turning about it, spread wide at the top.
function strand(i, n) {
  const a0 = i / n * Math.PI * 2 + h1(i) * 0.5, turns = 0.75 + 0.35 * h1(i + 9), end = TIP + (i ? 2.5 + 12 * h1(i + 3) : 0), fat = i ? 3.4 + 2.2 * h1(i + 5) : 6;
  const at = (t) => { const s = 1 - t, r = (i ? 6.4 * s ** 0.5 + 0.9 : 0.4) + 34 * Math.max(0, s - 0.55) ** 1.6 * 2.6, a = a0 + turns * t * Math.PI * 2 + 0.3 * Math.sin(t * 9 + i); return new THREE.Vector3(Math.cos(a) * r, TOP + (end - TOP) * t, Math.sin(a) * r); };
  return { at, girth: (t) => fat * (1 - t) ** 0.62 * (0.9 + 0.2 * Math.sin(t * 17 + i * 2)) + 0.06 };
}
function tube(at, girth, len, sides, seed) {
  const pos = [], idx = [], grain = [], T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), X = new THREE.Vector3(1, 0, 0); let run = 0, last = null;
  for (let i = 0; i <= len; i++) {
    const t = i / len, p = at(t), w = girth(t); T.copy(at(Math.min(1, t + 0.01))).sub(at(Math.max(0, t - 0.01))).normalize(); B.crossVectors(T, X).normalize(); N.crossVectors(B, T);
    if (last) run += p.distanceTo(last); last = p;
    for (let k = 0; k <= sides; k++) { const a = k / sides * Math.PI * 2, q = w * (1 + 0.1 * Math.sin(a * 3 + seed + t * 6)); pos.push(p.x + (N.x * Math.cos(a) + B.x * Math.sin(a)) * q, p.y + (N.y * Math.cos(a) + B.y * Math.sin(a)) * q, p.z + (N.z * Math.cos(a) + B.z * Math.sin(a)) * q); grain.push(k / sides * 9 + seed * 20, run, 0); }
    if (i) for (let k = 0; k < sides; k++) { const a = (i - 1) * (sides + 1) + k, b = a + sides + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aGrain', new THREE.Float32BufferAttribute(grain, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

export function buildTaproot(d, { touch = false } = {}) {
  const c = d.pois && d.pois.column; if (!c) return null;
  const n = touch ? 7 : 9, group = new THREE.Group(), w = tileToWorld(c.cx, c.cy), gone = { value: 0 }; group.name = 'taproot'; group.position.set(w.x, 0, w.z);
  const wood = [], glow = [];
  for (let i = 0; i < n; i++) {
    const s = strand(i, n - 1); wood.push(tube(s.at, s.girth, touch ? 26 : 40, touch ? 7 : 10, i * 3.7));
    if (i % 2 === 0) { const off = (t) => { const p = s.at(t), g = s.girth(t), a = Math.atan2(p.z, p.x) + 0.5 * Math.sin(t * 11 + i); p.x += Math.cos(a) * g * 0.97; p.z += Math.sin(a) * g * 0.97; return p; }; glow.push(tube(off, (t) => 0.12 + 0.3 * Math.sin(Math.min(1, t * 1.2) * Math.PI) ** 0.5, touch ? 40 : 70, 5, i)); }
    // sap gathers at the tips and hangs there
    const tip = s.at(1); glow.push(new THREE.IcosahedronGeometry(i ? 0.55 + 0.45 * h1(i + 2) : 1.5, 2).scale(1, 1.35, 1).translate(tip.x, tip.y - 0.3, tip.z));
  }
  const strip = (g) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); q.deleteAttribute('normal'); q.deleteAttribute('aGrain'); return q; };
  // both dissolve together, in a fine screen of dots, as the lens comes in under them
  const melt = (sh) => { sh.uniforms.uGone = gone; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uGone;').replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (uGone > 0.0 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) < uGone) discard;'); };
  const bark = new THREE.MeshStandardMaterial({ color: 0xa9765a, emissive: 0x3a1a10, roughness: 0.95 }); grainPaint(bark, 1.5, false, melt);
  const sap = new THREE.MeshBasicMaterial({ color: 0xffa034 }); sap.onBeforeCompile = melt; sap.customProgramCacheKey = () => 'taproot-sap';
  const root = new THREE.Mesh(mergeGeometries(wood), bark), light = new THREE.Mesh(mergeGeometries(glow.map(strip)), sap); root.name = 'taprootWood'; light.name = 'taprootSap';
  root.onBeforeRender = (r, s, cam) => { gone.value = goneAt(Math.hypot(cam.position.x - w.x, cam.position.z - w.z)); };
  // the light it throws on the dusty air round its tip
  const N = 64, px = new Uint8Array(N * N * 4); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const q = Math.max(0, 1 - Math.hypot(x - 31.5, y - 31.5) / 32); px.set([255, 118, 44, 255 * q ** 2.6], (y * N + x) * 4); }
  const tex = new THREE.DataTexture(px, N, N); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const air = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0.55 })); air.name = 'taprootAir'; air.position.y = TIP + 7; air.scale.set(64, 64, 1);
  air.onBeforeRender = () => { air.material.opacity = 0.55 * (1 - gone.value); };
  group.add(light, root, air);
  return group;
}
// 0 whole, 1 gone, by how far the lens stands from its axis
export const goneAt = (far) => 1 - Math.max(0, Math.min(1, (far - 24) / 10));
