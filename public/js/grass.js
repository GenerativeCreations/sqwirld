import * as THREE from 'three';
import { TILE, tileToWorld } from '/shared/dungeon.js';
import { LOOK_UNIFORMS } from './look.js';

const hash = (x, y, s) => { let h = Math.imul(x * 374761393 + y * 668265263 + s * 2147483647 | 0, 1274126177); h ^= h >>> 13; h = Math.imul(h, 1103515245); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
const noise = (x, y, s) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
  return (hash(i, j, s) * (1 - u) + hash(i + 1, j, s) * u) * (1 - v) + (hash(i, j + 1, s) * (1 - u) + hash(i + 1, j + 1, s) * u) * v; };

function tuftGeo(blades) {
  const pos = [], nrm = [], tip = [];
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI * 2 + hash(b, 1, 3) * 0.9, r = 0.05 + 0.15 * hash(b, 2, 5);
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.62 + 0.38 * hash(b, 3, 7), w = 0.075;
    const lx = Math.cos(a) * 0.24 * h, lz = Math.sin(a) * 0.24 * h;       // each blade leans outward
    const px = -Math.sin(a) * w, pz = Math.cos(a) * w;
    const A = [x - px, 0, z - pz], B = [x + px, 0, z + pz];
    const C = [x + lx * 0.45 - px * 0.72, h * 0.6, z + lz * 0.45 - pz * 0.72], D = [x + lx * 0.45 + px * 0.72, h * 0.6, z + lz * 0.45 + pz * 0.72];
    const E = [x + lx * 1.25, h, z + lz * 1.25];
    for (const v of [A, B, C, B, D, C, C, D, E]) { pos.push(...v); nrm.push(lx * 0.8, 1, lz * 0.8); tip.push(v[1]); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('tip', new THREE.Float32BufferAttribute(tip, 1));
  g.computeBoundingSphere();
  return g;
}
function flowerGeo() {
  const pos = [], nrm = [], tip = [];
  const quad = (a, b, c, d, t) => { for (const v of [a, b, c, a, c, d]) { pos.push(...v); nrm.push(0, 1, 0); tip.push(t); } };
  quad([-0.02, 0, 0], [0.02, 0, 0], [0.02, 0.5, 0], [-0.02, 0.5, 0], 0.3);
  for (let k = 0; k < 5; k++) {
    const a = k * Math.PI * 2 / 5, c = Math.cos(a), s = Math.sin(a), y = 0.5;
    quad([0, y, 0], [c * 0.09 - s * 0.07, y + 0.03, s * 0.09 + c * 0.07], [c * 0.19, y + 0.05, s * 0.19], [c * 0.09 + s * 0.07, y + 0.03, s * 0.09 - c * 0.07], 2);
  }
  for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2, b = a + Math.PI / 2, y = 0.545; for (const v of [[0, y + 0.02, 0], [Math.cos(a) * 0.055, y, Math.sin(a) * 0.055], [Math.cos(b) * 0.055, y, Math.sin(b) * 0.055]]) { pos.push(...v); nrm.push(0, 1, 0); tip.push(3); } }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('tip', new THREE.Float32BufferAttribute(tip, 1));
  g.computeBoundingSphere();
  return g;
}
const WIND = `
  vec4 lkRoot = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float lkBend = min(tip, 1.0);
  float lkGust = sin(uLook.x * 1.5 + lkRoot.x * 0.32 + lkRoot.z * 0.21) * 0.6 + sin(uLook.x * 3.7 + lkRoot.x * 1.3 - lkRoot.z * 0.9) * 0.25;
  vec2 lkPush = lkRoot.xz - uLookYou.xz;
  float lkNear = (1.0 - smoothstep(0.25, 1.15, length(lkPush))) * (1.0 - smoothstep(0.6, 1.4, abs(lkRoot.y - uLookYou.y)));
  vec3 lkOff = vec3(0.13 * lkGust + 0.05, 0.0, 0.08 * lkGust);
  lkOff.xz += normalize(lkPush + 0.0001) * lkNear * 0.5; lkOff.y -= lkNear * 0.3;
`;
function plantMaterial(kind) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, LOOK_UNIFORMS);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float tip; varying float vTip; uniform vec4 uLook; uniform vec4 uLookYou;')
      .replace('#include <project_vertex>', `${WIND}
        vTip = tip;
        vec4 mvPosition = instanceMatrix * vec4(transformed, 1.0);
        mvPosition.xyz += lkOff * lkBend * lkBend;
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTip;')
      // the ground's shading, not the blade's: both faces take the light the lawn takes
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(mix(normal * (gl_FrontFacing ? 1.0 : -1.0), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), 0.7));')
      .replace('#include <color_fragment>', kind === 'grass'
        ? '#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(0.95, 0.96, 0.92), vec3(1.40, 1.38, 1.10), vTip);'
        : '#include <color_fragment>\nif (vTip < 1.0) diffuseColor.rgb = vec3(0.16, 0.30, 0.08); else if (vTip > 2.5) diffuseColor.rgb = vec3(1.0, 0.66, 0.12);');
  };
  m.customProgramCacheKey = () => 'sqw-plant-' + kind;
  return m;
}

// `lawn(tx, ty)` answers [r, g, b, h] for a tile that grows grass, or null.
export const FLOWER_HUES = [0xfff4e0, 0xffd34e, 0xff8fb0, 0xb99cff, 0x8fd0ff];
export function buildGrass(dungeon, lawn, { density = 1, flowers = 1, tall = 1 } = {}) {
  const group = new THREE.Group();
  group.name = 'lawn';
  const S = 15;                                                       // tiles to a square
  const dummy = new THREE.Object3D(), col = new THREE.Color();
  const gGeo = tuftGeo(density < 0.7 ? 4 : 6), fGeo = flowerGeo(), gMat = plantMaterial('grass'), fMat = plantMaterial('flower');
  let n = 0; const all = [];   // (the flowers are few and small: one draw for the whole lawn, where they were one a square)
  for (let by = 0; by < dungeon.H; by += S) for (let bx = 0; bx < dungeon.W; bx += S) {
    const g = [], f = all, last = by + S >= dungeon.H && bx + S >= dungeon.W;
    for (let ty = by; ty < Math.min(dungeon.H, by + S); ty++) for (let tx = bx; tx < Math.min(dungeon.W, bx + S); tx++) {
      const c = lawn(tx, ty);
      if (!c) continue;
      const w = tileToWorld(tx, ty);
      const thick = noise(tx * 0.23, ty * 0.23, 11);                   // drifts of long grass, and open lawn between
      const count = Math.round((2 + 17 * Math.max(0, thick - 0.2)) * density);
      for (let k = 0; k < count; k++) {
        const x = w.x + (hash(tx, ty, 20 + k * 3) - 0.5) * TILE, z = w.z + (hash(tx, ty, 21 + k * 3) - 0.5) * TILE, r = hash(tx, ty, 22 + k * 3);
        g.push([x, c[3], z, (0.22 + 0.32 * r * (0.4 + thick)) * tall, r * 6.28, c, 0.94 + 0.14 * r]);
      }
      const bed = noise(tx * 0.31 + 40, ty * 0.31, 23);
      if (flowers && bed > 0.62) {
        const hue = FLOWER_HUES[Math.floor(noise(tx * 0.11, ty * 0.11 + 9, 31) * 1.7 * FLOWER_HUES.length) % FLOWER_HUES.length];
        const m = Math.round((bed - 0.6) * 15 * flowers);
        for (let k = 0; k < m; k++) f.push([w.x + (hash(tx, ty, 60 + k * 3) - 0.5) * TILE, c[3], w.z + (hash(tx, ty, 61 + k * 3) - 0.5) * TILE, 0.7 + 0.5 * hash(tx, ty, 62 + k * 3), hash(tx, ty, 63 + k) * 6.28, hue]);
      }
    }
    for (const [list, geo, mat] of [[g, gGeo, gMat], ...(last ? [[f, fGeo, fMat]] : [])]) {
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach(([x, y, z, s, a, c, v], i) => {
        dummy.position.set(x, y, z); dummy.rotation.set(0, a, 0);
        dummy.scale.set(geo === gGeo ? 0.8 + s * 0.6 : s, s, geo === gGeo ? 0.8 + s * 0.6 : s);
        dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, geo === gGeo ? col.setRGB(c[0] * v, c[1] * v, c[2] * v) : col.setHex(c));
      });
      mesh.receiveShadow = true;
      mesh.raycast = () => {};
      mesh.userData.sightSkip = true;
      mesh.computeBoundingSphere();
      n += list.length;
      group.add(mesh);
    }
  }
  group.userData.tufts = n;
  return group;
}

// Tufts standing on a mat of moss or mould (floors.js): thick along its rim, which hides the painted edge, and
// thin in the middle. `floor(tx, ty)` gives a tile's height or null; `inside(x, z)` how far in a point is.
export function buildTufts(dungeon, floor, inside, hex, { density = 1, most = 5000 } = {}) {
  const S = 15, group = new THREE.Group(), dummy = new THREE.Object3D(), base = new THREE.Color(hex), col = new THREE.Color();
  const geo = tuftGeo(density < 0.7 ? 4 : 5), mat = plantMaterial('grass'), squares = new Map();
  let n = 0;
  for (let ty = 0; ty < dungeon.H; ty++) for (let tx = 0; tx < dungeon.W; tx++) {
    const y = floor(tx, ty); if (y === null || y === undefined) continue;
    const w = tileToWorld(tx, ty);
    for (let k = 0; k < 9; k++) {
      const x = w.x + (hash(tx, ty, 80 + k * 3) - 0.5) * TILE, z = w.z + (hash(tx, ty, 81 + k * 3) - 0.5) * TILE, r = hash(tx, ty, 82 + k * 3), e = inside(x, z);
      if (e < 0.004 || hash(tx, ty, 140 + k) > (e < 0.05 ? 0.85 : 0.2) * density) continue;
      const q = Math.floor(ty / S) * 1000 + Math.floor(tx / S); if (!squares.has(q)) squares.set(q, []);
      squares.get(q).push([x, y, z, 0.13 + 0.17 * r, r * 40, 0.56 + 0.2 * r]); n++;
    }
  }
  const keep = Math.min(1, most / Math.max(1, n));                      // a huge zone thins evenly, it does not stop half way
  for (const list of squares.values()) {
    const some = keep < 1 ? list.filter((_, i) => hash(i, list.length, 9) < keep) : list; if (!some.length) continue;
    const mesh = new THREE.InstancedMesh(geo, mat, some.length);
    some.forEach(([x, y, z, s, a, v], i) => { dummy.position.set(x, y - 0.02, z); dummy.rotation.set(0, a, 0); dummy.scale.set(0.75 + s, s, 0.75 + s); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix); mesh.setColorAt(i, col.copy(base).multiplyScalar(v)); });
    mesh.receiveShadow = true; mesh.raycast = () => {}; mesh.userData.sightSkip = true; mesh.computeBoundingSphere(); group.add(mesh);
  }
  group.name = 'tufts'; group.userData.tufts = n;
  return group;
}
