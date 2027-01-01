import { leafCards } from './foliage.js';
import * as THREE from 'three';
import { TILE, layersAt, worldToTile } from '/shared/dungeon.js';
import { BOUGH_STYLE_ID } from '/shared/canopytree.js';
import { deckLayersOf } from '/shared/decklayers.js';
import { LOOK_UNIFORMS } from './look.js';

export const SIGHT = Object.freeze({
  // the body, in world units above the drawn feet: ankle, middle, ear tips; and the side samples
  samples: [0.25, 0.7, 1.15],
  side: 0.3,
  bodyH: 1.3,          // the capsule's top on screen: the ears (a squirrel is ~1.4 tall with them)
  lead: 0.25,
  inner: 0.44, outer: 0.6, iris: 0.4,
  below: 1.6,          // the window is squashed this much under the feet: what lies there on screen
                       // is ground in front of you, not you
  min: 0.13,           // what is left of the thing in the way: BOLE_FADE_OPACITY / EDGE_FADE.min
  ramp: 0.6,           // depth over which a surface in front of you comes into the window
  // the ease, seconds: open, shut, and how long the sight must stay clear before it shuts
  openS: 0.22, closeS: 0.4, holdS: 0.25, maxDt: 0.1,
  thin: 0.3,           // a part narrower than this in two of its three dimensions never hides you
  tiny: 0.35,          // nor does one smaller than this in all three
  cell: 2,             // the box size the triangles of an unshaped surface are filed in
});

// ── 3. THE WINDOW ─────────────────────────────────────────────────────────────────────────────
// One uniform set for every patched material in the game: there is one squirrel of yours.
//   uSightF  the drawn feet (xyz) and how open the window is (w, 0..1, already eased)
//   uSightV  the unit direction toward the lens (xyz) and the body's height (w)
//   uSightU  the unit screen-up direction in world space (xyz) and the floor height (w)
//   uSightK  inner, outer, the coverage left at full open, the depth ramp
export const SIGHT_UNIFORMS = Object.freeze({
  uSightF: { value: new THREE.Vector4(0, -1e6, 0, 0) },
  uSightV: { value: new THREE.Vector4(0, 1, 0, SIGHT.bodyH) },
  uSightU: { value: new THREE.Vector4(0, 0, -1, -1e6) },
  uSightK: { value: new THREE.Vector4(SIGHT.inner, SIGHT.outer, SIGHT.min, SIGHT.ramp) },
  uHatch: { value: new THREE.Vector4(0, -1e6, 0, 0) },    // THE KNOTHOLE (below): its middle at the deck's height, and how wide it is now
  uHatchN: { value: new THREE.Vector3(0, 0, 0) },         // away from the bark (x, z), and how far behind the middle the bark is
});
export const SIGHT_PROGRAM_KEY = 'sqw-sight-window-v4';

const SIGHT_VERT_HEAD = '#include <common>\nvarying vec3 vSightW;';
const SIGHT_VERT_BODY = `#include <project_vertex>
  vec4 sightW = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  sightW = instanceMatrix * sightW;
#endif
  vSightW = (modelMatrix * sightW).xyz;`;
const SIGHT_FRAG_HEAD = `#include <common>
varying vec3 vSightW;
uniform vec4 uSightF;
uniform vec4 uSightV;
uniform vec4 uSightU;
uniform vec4 uSightK;
uniform vec4 uHatch;
uniform vec3 uHatchN;
float sightBayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float sightBayer4(vec2 a) { a = mod(floor(a), 4.0); return sightBayer2(0.5 * a) * 0.25 + sightBayer2(a); }`;
// The body on screen is a segment from the feet (screen-up 0) to the ears (bodyH * cos(pitch)),
// and the body point at screen-up u lies u * tan(pitch) along the view from the feet; a fragment
// must be in FRONT of that point to be in the way. cos(pitch) is uSightU.y and sin(pitch) is
// uSightV.y, because U and V are world up split into its screen and view parts.
// Two exact early exits keep an OPEN window cheap: a fragment behind the feet along the view is
// behind every body point too (they all lie at or beyond the feet's depth), and one farther across
// the screen than the window's edge plus the body's height cannot be inside the capsule.
const SIGHT_FRAG_BODY = `#include <clipping_planes_fragment>
  if (uHatch.w > 0.02) {
    vec3 hw = vSightW - uHatch.xyz;
    if (hw.y < 0.14 && hw.y > -0.85 && dot(hw.xz, hw.xz) < uHatch.w * uHatch.w && dot(hw.xz, uHatchN.xy) > 0.03 - uHatchN.z) discard;
  }
  if (uSightF.w > 0.001) {
    vec3 sw = vSightW - uSightF.xyz;
    float st = dot(sw, uSightV.xyz);
    // onto your own plane, along the ray from the lens
    float slens = dot(cameraPosition - uSightF.xyz, uSightV.xyz), sfar = max(slens - st, 0.05);
    vec3 so = cameraPosition + (vSightW - cameraPosition) * (slens / sfar) - uSightF.xyz; so -= dot(so, uSightV.xyz) * uSightV.xyz;
    float sreach = uSightK.y + uSightV.w;
    if (st > 0.0 && dot(so, so) < sreach * sreach) {
      float su = dot(so, uSightU.xyz);
      float ss = length(so - su * uSightU.xyz);
      float scp = max(uSightU.y, 0.05);
      float suc = clamp(su, 0.0, uSightV.w * scp);
      float sd = length(vec2(ss, su < 0.0 ? su * ${SIGHT.below.toFixed(3)} : su - suc));
      float sk = mix(${SIGHT.iris.toFixed(3)}, 1.0, uSightF.w);
      float sopen = 1.0 - smoothstep(uSightK.x * sk, uSightK.y * sk, sd);
      sopen *= smoothstep(0.0, uSightK.w, st - suc / scp * uSightV.y);
      sopen *= smoothstep(uSightU.w, uSightU.w + 0.25, vSightW.y);
      float skeep = 1.0 - sopen * uSightF.w * (1.0 - uSightK.z);
      skeep = smoothstep(0.47, 0.51, skeep); // a clean opening, its edge no wider than a pixel or two (the edges' rule)
      if (skeep < 0.999 && skeep <= sightBayer4(gl_FragCoord.xy)) discard;
    }
  }`;

const NEAR_LENS = [2.9, 3.7];
const nearFrag = (far) => `
  if (1.0 / gl_FragCoord.w < ${(NEAR_LENS[1] * far).toFixed(1)}) {
    vec2 nb = mod(floor(gl_FragCoord.xy), 4.0), nh = floor(nb * 0.5);
    float nt = fract(nh.x / 2.0 + nh.y * nh.y * 0.75) * 0.25 + fract(nb.x / 2.0 + nb.y * nb.y * 0.75);
    if (smoothstep(${(NEAR_LENS[0] * far).toFixed(1)}, ${(NEAR_LENS[1] * far).toFixed(1)}, 1.0 / gl_FragCoord.w) <= nt) discard;
  }`;
export function clearOfLens(mat, far = 1) {
  mat.userData.nearLens = far;
  if (!mat.isMeshBasicMaterial) return mat;   // (a lit one gets it with its window, below)
  mat.onBeforeCompile = (shader) => { shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>' + nearFrag(far)); };
  mat.customProgramCacheKey = () => 'sqw-near-lens' + far;
  return mat;
}

// Which materials take the window: the lit ones (an unlit bucket is a lantern, a window or a glow
// the eye is meant to find, and E6 keeps those whole for the same reason), not a material some
// other pass already patches (the zone edges carry their own window; the glow tiles their pulse),
// and not one tagged as shared module state.
export function sightEligible(mat) {
  if (!mat || Array.isArray(mat)) return false;
  if (!(mat.isMeshStandardMaterial || mat.isMeshLambertMaterial || mat.isMeshPhongMaterial)) return false;
  if (mat.userData && mat.userData.shared) return false;
  if (mat.userData && (mat.userData.sightWindow || mat.userData.paint)) return true;   // a painted surface (world.js groundPaint) takes both
  return !mat.onBeforeCompile || mat.onBeforeCompile === THREE.Material.prototype.onBeforeCompile;
}

// Everything the zone is built of gets the same brush: a broad wash of light and dark, and strokes
// that run up a standing face and along a lying one, so timber, bark and stone read as painted.
const SCENERY_PAINT = `
  {
    vec3 pw = transpose(mat3(viewMatrix)) * (-vViewPosition) + cameraPosition;
    vec3 pn = abs(transpose(mat3(viewMatrix)) * normal);
    vec2 pq = pn.y > 0.7 ? pw.xz : (pn.x > pn.z ? pw.zy : pw.xy);
    float pwash = lkNoise(pq * 0.55 + pw.y * 0.2);
    float pstroke = lkNoise(pn.y > 0.7 ? pq * vec2(2.2, 6.0) : pq * vec2(6.5, 1.1));
    // dark timber and bark warm up under an open sky, so a log is brown and not black
    float plum = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
    diffuseColor.rgb *= mix(vec3(1.0), vec3(2.15, 1.95, 1.75), uLookYou.w * smoothstep(0.14, 0.03, plum));
    diffuseColor.rgb *= 0.86 + 0.2 * pwash + 0.16 * smoothstep(0.35, 0.75, pstroke);
  }
#include <lights_physical_fragment>`;
export function installSightWindow(mat) {
  if (!sightEligible(mat)) return false;
  if (mat.userData.sightWindow) return true;
  const paint = mat.userData.paint, near = mat.userData.nearLens || (mat.userData.leafy ? 2.2 : 0), leafy = !!mat.userData.leafy;
  const rise = mat.userData.sightRise || 0;   // ground that slopes up toward the lens is ground: only what stands higher than this over your feet is cut
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, LOOK_UNIFORMS, SIGHT_UNIFORMS);
    if (paint) paint(shader); else shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>', SCENERY_PAINT);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', SIGHT_VERT_HEAD)
      .replace('#include <project_vertex>', SIGHT_VERT_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', SIGHT_FRAG_HEAD)
      .replace('#include <clipping_planes_fragment>', (rise ? SIGHT_FRAG_BODY.replace('smoothstep(uSightU.w, uSightU.w + 0.25, vSightW.y)', `smoothstep(uSightU.w + ${rise.toFixed(2)}, uSightU.w + ${(rise + 0.25).toFixed(2)}, vSightW.y)`) : SIGHT_FRAG_BODY) + (near ? nearFrag(near) : ''));
    if (leafy) { shader.fragmentShader = shader.fragmentShader.replaceAll('uSightK.x', '1.7').replaceAll('uSightK.y', '2.3'); leafCards(shader); }
  };
  mat.customProgramCacheKey = () => SIGHT_PROGRAM_KEY + (paint ? mat.userData.paintKey : '') + (near ? '|near' + near : '') + (leafy ? '|leaf' : '') + (rise ? '|rise' + rise : '');
  mat.userData.sightWindow = true;
  mat.needsUpdate = true; // a material already drawn once (an editor brick) recompiles with it
  return true;
}

// ── 1. THE PICK: the parts ────────────────────────────────────────────────────────────────────
// A part is a unit shape in its own frame: BOX the cube [-1,1]^3, CYL the upright cylinder
// x^2 + z^2 <= 1 with |y| <= 1, BALL the unit sphere. `inv` (12 floats, row-major 3x4) takes a
// world point into that frame; it already folds in the geometry's own centre and half-extents, so
// a cone, a squashed crown or a scaled deck slab are all the same three tests. `box` is the part's
// world AABB, the cheap test that runs first.
export const PART_BOX = 0, PART_CYL = 1, PART_BALL = 2;
const ROUND = new Set(['SphereGeometry', 'IcosahedronGeometry', 'DodecahedronGeometry', 'OctahedronGeometry']);
const UPRIGHT = new Set(['CylinderGeometry', 'ConeGeometry']);

const _m = new THREE.Matrix4(), _mi = new THREE.Matrix4(), _mt = new THREE.Matrix4(), _c = new THREE.Vector3(), _h = new THREE.Vector3();
const _v = new THREE.Vector3(), _r = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _w = new THREE.Vector3();
const _bb = new THREE.Box3();

export class SightParts {
  constructor() { this.kind = []; this.inv = []; this.box = []; this.cone = []; this.skipped = 0; }
  get length() { return this.kind.length; }
  append(o) {
    for (const v of o.kind) this.kind.push(v);
    for (const v of o.inv) this.inv.push(v);
    for (const v of o.box) this.box.push(v);
    for (const v of o.cone) this.cone.push(v);
    this.skipped += o.skipped;
    return this;
  }

  // A unit shape: `kind` in the local frame whose centre is `c` and half-extents `h`, placed by
  // the world matrix `m`. Thin and tiny parts are dropped here, measured in WORLD units.
  shape(kind, c, h, m, ca = 1, cb = 0) {
    const e = m.elements;
    const sx = Math.hypot(e[0], e[1], e[2]) * h.x, sy = Math.hypot(e[4], e[5], e[6]) * h.y, sz = Math.hypot(e[8], e[9], e[10]) * h.z;
    const thinN = (2 * sx < SIGHT.thin) + (2 * sy < SIGHT.thin) + (2 * sz < SIGHT.thin);
    const across = kind === PART_CYL ? 2 * Math.min(sx, sz) : Infinity;   // a cylinder is thin by its girth
    if (thinN >= 2 || across < SIGHT.thin || Math.max(sx, sy, sz) * 2 < SIGHT.tiny) { this.skipped++; return; }
    if (sx < 1e-6 || sy < 1e-6 || sz < 1e-6) { this.skipped++; return; }
    // world -> unit: S(1/h) * T(-c) * inverse(m)
    _mi.copy(m).invert();
    if (!Number.isFinite(_mi.elements[0])) { this.skipped++; return; }
    _m.makeScale(1 / h.x, 1 / h.y, 1 / h.z).multiply(_mt.makeTranslation(-c.x, -c.y, -c.z)).multiply(_mi);
    const t = _m.elements; // column-major
    this.inv.push(t[0], t[4], t[8], t[12], t[1], t[5], t[9], t[13], t[2], t[6], t[10], t[14]);
    // world AABB of the local box c +- h under m
    _bb.makeEmpty();
    for (let i = 0; i < 8; i++) {
      _v.set(c.x + (i & 1 ? h.x : -h.x), c.y + (i & 2 ? h.y : -h.y), c.z + (i & 4 ? h.z : -h.z)).applyMatrix4(m);
      _bb.expandByPoint(_v);
    }
    this.box.push(_bb.min.x, _bb.min.y, _bb.min.z, _bb.max.x, _bb.max.y, _bb.max.z);
    this.cone.push(ca, cb);
    this.kind.push(kind);
  }

  // One geometry placed by `m`. Upright cylinders, cones and balls keep their true shape when the
  // geometry's own bounds agree with its parameters (a geometry rotated in place would not, and
  // falls back); a box is exact; anything else is filed as boxes round its triangles.
  add(geometry, m) {
    if (!geometry || !geometry.attributes || !geometry.attributes.position) return;
    if (geometry.userData.wisp) { this.skipped++; return; }   // blades of grass: you are seen between them, whatever box they fill
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const bb = geometry.boundingBox;
    if (!bb || bb.isEmpty()) return;
    bb.getCenter(_c); bb.getSize(_h).multiplyScalar(0.5);
    const type = geometry.type, p = geometry.parameters || {};
    const agree = (a, b) => Math.abs(a - b) <= Math.max(0.02, 0.04 * Math.abs(b));
    if (type === 'BoxGeometry') { this.shape(PART_BOX, _c, _h, m); return; }
    if (UPRIGHT.has(type)) {
      const rt = type === 'ConeGeometry' ? 0 : p.radiusTop, rb = type === 'ConeGeometry' ? p.radius : p.radiusBottom;
      const r = Math.max(rt, rb);
      // A cylinder's x/z bounds can sit inside its radius (few radial segments), never past it.
      if (r > 0 && agree(2 * _h.y, p.height) && _h.x <= r * 1.001 && _h.z <= r * 1.001 && _h.x >= r * 0.8 && _h.z >= r * 0.8) {
        // the taper, so a trunk that narrows to half its girth is not tested as its foot all the way up
        this.shape(PART_CYL, _c, _r.set(r, _h.y, r), m, (rb + rt) / (2 * r), (rt - rb) / (2 * r));
        return;
      }
    } else if (ROUND.has(type)) {
      // A low-poly ball's bounds sit inside its radius (an icosahedron's at 0.85 of it, between its
      // faces at 0.79 and its corners at 1), so the ball tested is the one its bounds hold.
      const r = p.radius, hr = Math.max(_h.x, _h.y, _h.z);
      if (r > 0 && hr <= r * 1.001 && Math.min(_h.x, _h.y, _h.z) >= r * 0.75) { this.shape(PART_BALL, _c, _r.set(hr, hr, hr), m); return; }
    }
    // An unshaped surface. Small: its own bounds, as a box. Large (a bole, root fins, a hut roof
    // on its side): boxes of SIGHT.cell round its triangles, filed by the triangle's centre.
    _a.copy(bb.min).applyMatrix4(m); _b.copy(bb.max).applyMatrix4(m);
    const e = m.elements;
    const span = 2 * Math.max(_h.x * Math.hypot(e[0], e[1], e[2]), _h.y * Math.hypot(e[4], e[5], e[6]), _h.z * Math.hypot(e[8], e[9], e[10]));
    if (span <= SIGHT.cell * 1.25) { this.shape(PART_BOX, _c, _h, m); return; }
    this.triangles(geometry, m);
  }

  triangles(geometry, m) {
    const pos = geometry.attributes.position, idx = geometry.index;
    const n = idx ? idx.count : pos.count;
    const C = SIGHT.cell;
    const cells = new Map();
    const file = (ax, ay, az, bx, by, bz, cx, cy, cz, depth) => {
      // split a triangle wider than a cell at its edge midpoints, so no box grows past a cell
      const e = Math.max((ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2, (bx - cx) ** 2 + (by - cy) ** 2 + (bz - cz) ** 2, (cx - ax) ** 2 + (cy - ay) ** 2 + (cz - az) ** 2);
      if (e > C * C && depth < 8) {
        const abx = (ax + bx) / 2, aby = (ay + by) / 2, abz = (az + bz) / 2;
        const bcx = (bx + cx) / 2, bcy = (by + cy) / 2, bcz = (bz + cz) / 2;
        const cax = (cx + ax) / 2, cay = (cy + ay) / 2, caz = (cz + az) / 2;
        file(ax, ay, az, abx, aby, abz, cax, cay, caz, depth + 1);
        file(abx, aby, abz, bx, by, bz, bcx, bcy, bcz, depth + 1);
        file(cax, cay, caz, bcx, bcy, bcz, cx, cy, cz, depth + 1);
        file(abx, aby, abz, bcx, bcy, bcz, cax, cay, caz, depth + 1);
        return;
      }
      const key = Math.floor((ax + bx + cx) / (3 * C)) + ',' + Math.floor((ay + by + cy) / (3 * C)) + ',' + Math.floor((az + bz + cz) / (3 * C));
      let q = cells.get(key);
      if (!q) { q = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; cells.set(key, q); }
      q[0] = Math.min(q[0], ax, bx, cx); q[1] = Math.min(q[1], ay, by, cy); q[2] = Math.min(q[2], az, bz, cz);
      q[3] = Math.max(q[3], ax, bx, cx); q[4] = Math.max(q[4], ay, by, cy); q[5] = Math.max(q[5], az, bz, cz);
    };
    const A = new THREE.Vector3(), B = new THREE.Vector3(), Cv = new THREE.Vector3();
    for (let i = 0; i + 2 < n; i += 3) {
      A.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(m);
      B.fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(m);
      Cv.fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(m);
      file(A.x, A.y, A.z, B.x, B.y, B.z, Cv.x, Cv.y, Cv.z, 0);
    }
    const I = new THREE.Matrix4();
    for (const q of cells.values()) {
      // a flat cell of triangles (a plank face) still has a little depth, so it can be hit
      const pad = 0.02;
      _c.set((q[0] + q[3]) / 2, (q[1] + q[4]) / 2, (q[2] + q[5]) / 2);
      _h.set(Math.max(pad, (q[3] - q[0]) / 2), Math.max(pad, (q[4] - q[1]) / 2), Math.max(pad, (q[5] - q[2]) / 2));
      this.shape(PART_BOX, _c, _h, I);
    }
  }

  // Every part of a mesh as it stands in the world (an InstancedMesh, one per instance).
  addMesh(mesh) {
    mesh.updateWorldMatrix(true, false);
    if (mesh.isInstancedMesh) {
      const im = new THREE.Matrix4();
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, im);
        this.add(mesh.geometry, im.premultiply(mesh.matrixWorld));
      }
      return;
    }
    this.add(mesh.geometry, mesh.matrixWorld);
  }
}

// ── 1. THE PICK: the index ────────────────────────────────────────────────────────────────────
// The parts binned by tile (CSR: `start[cell]..start[cell+1]` into `list`), each by its world
// AABB grown by SIGHT.side, so walking the tiles under the MIDDLE sightline finds every part any of
// the five could meet. `top` is the highest thing drawn: a sightline above it is in the clear.
export function buildSightIndex(parts, W, H) {
  const n = parts.length;
  const kind = Uint8Array.from(parts.kind);
  const inv = Float32Array.from(parts.inv);
  const box = Float32Array.from(parts.box);
  const cone = Float32Array.from(parts.cone);
  const grow = SIGHT.side + 0.05;
  const count = new Uint32Array(W * H + 1);
  let top = -Infinity;
  const span = (i) => {
    const x0 = Math.max(0, Math.floor((box[i * 6] - grow) / TILE)), x1 = Math.min(W - 1, Math.floor((box[i * 6 + 3] + grow) / TILE));
    const z0 = Math.max(0, Math.floor((box[i * 6 + 2] - grow) / TILE)), z1 = Math.min(H - 1, Math.floor((box[i * 6 + 5] + grow) / TILE));
    return [x0, x1, z0, z1];
  };
  for (let i = 0; i < n; i++) {
    top = Math.max(top, box[i * 6 + 4]);
    const [x0, x1, z0, z1] = span(i);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) count[z * W + x + 1]++;
  }
  for (let c = 1; c <= W * H; c++) count[c] += count[c - 1];
  const start = count;
  const fill = start.slice(0, W * H);
  const list = new Uint32Array(start[W * H]);
  // the highest thing filed in each tile: a rising sightline already above it skips the tile
  const cellTop = new Float32Array(W * H).fill(-Infinity);
  for (let i = 0; i < n; i++) {
    const [x0, x1, z0, z1] = span(i);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      list[fill[z * W + x]++] = i;
      if (box[i * 6 + 4] > cellTop[z * W + x]) cellTop[z * W + x] = box[i * 6 + 4];
    }
  }
  return { W, H, n, kind, inv, box, cone, start, list, cellTop, top: Number.isFinite(top) ? top : 0, stamp: new Uint32Array(n), frame: 0, skipped: parts.skipped };
}

// Build the index for a zone group. `merged` are the parts collected before the merge buckets
// folded them together (world.js mergeIntoBuckets); every other lit mesh in the group is read as
// it stands. Installs the window on every material whose surface entered the pick, plus the merged
// buckets' (whose surfaces were filed as parts already). Returns the index, or null.
// THE RIM: the rocks and trees round a zone's edge fade by a rule of their own, so the window leaves them out. The LENS
// must not, or it settles inside a boulder. Their real triangles, binned by tile, out past the map's edge, because
// that is where the lens stands when you are near one. (Boxes round them were tried: under an arch everything is a hit.)
const RIM_PAD = 14;
export const RIM_DUCK = { value: null }; // world.js sets its EDGE_FADE here (it imports this file, not the other way)
export const NO_DUCK = -1e3; // a piece whose foot is lower than this never lies down (world.js files them at -1e4)
export class Rim {
  // `duck` is world.js EDGE_FADE's: the walls on the lens's side of their floor lie down, so what counts is how they stand then
  constructor(mesh, W, H, duck = null) {
    this.duck = mesh.geometry.attributes.aFoot ? duck : null;
    this.w = W + RIM_PAD * 2; this.h = H + RIM_PAD * 2;
    mesh.updateWorldMatrix(true, false);
    const p = mesh.geometry.attributes.position, idx = mesh.geometry.index, n = Math.floor((idx ? idx.count : p.count) / 3), v = new THREE.Vector3();
    const T = this.tri = new Float32Array(n * 9), count = new Uint32Array(this.w * this.h + 1);
    for (let i = 0; i < n * 3; i++) { v.fromBufferAttribute(p, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld); T[i * 3] = v.x; T[i * 3 + 1] = v.y; T[i * 3 + 2] = v.z; }
    if (this.duck) { const a = mesh.geometry.attributes.aFoot, w = mesh.geometry.attributes.aOut; this.foot = new Float32Array(n * 3); this.out = new Float32Array(n * 9);
      for (let i = 0; i < n * 3; i++) { const j = idx ? idx.getX(i) : i; this.foot[i] = a.getX(j); if (w) { this.out[i * 3] = w.getX(j); this.out[i * 3 + 1] = w.getY(j); this.out[i * 3 + 2] = w.getZ(j); } } }
    const each = (fn) => { for (let i = 0; i < n; i++) { const o = i * 9;
      const x0 = Math.max(0, Math.floor(Math.min(T[o], T[o + 3], T[o + 6]) / TILE) + RIM_PAD), x1 = Math.min(this.w - 1, Math.floor(Math.max(T[o], T[o + 3], T[o + 6]) / TILE) + RIM_PAD);
      const z0 = Math.max(0, Math.floor(Math.min(T[o + 2], T[o + 5], T[o + 8]) / TILE) + RIM_PAD), z1 = Math.min(this.h - 1, Math.floor(Math.max(T[o + 2], T[o + 5], T[o + 8]) / TILE) + RIM_PAD);
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) fn(z * this.w + x, i); } };
    each((c) => { count[c + 1]++; });
    for (let c = 1; c < count.length; c++) count[c] += count[c - 1];
    this.start = count; const fill = count.slice(); this.list = new Uint32Array(count[count.length - 1]);
    each((c, i) => { this.list[fill[c]++] = i; });
  }
  ray(ax, ay, az, vx, vy, vz, want) {
    const T = this.tri, D = this.duck, hl = Math.hypot(vx, vz) || 1, hx = vx / hl, hz = vz / hl; let best = want, last = -1;
    for (let t = 0; t <= best + TILE / 4; t += TILE / 4) {
      const x = Math.floor((ax + vx * t) / TILE) + RIM_PAD, z = Math.floor((az + vz * t) / TILE) + RIM_PAD;
      if (x < 0 || z < 0 || x >= this.w || z >= this.h) break;
      const c = z * this.w + x; if (c === last) continue; last = c;
      for (let j = this.start[c]; j < this.start[c + 1]; j++) {
        const n = this.list[j], o = n * 9, x0 = T[o], z0 = T[o + 2];
        const low = (k) => { // the height this corner is drawn at once it has ducked (world.js installEdgeFade)
          const y = T[o + k * 3 + 1]; if (!D) return y; const ft = this.foot[n * 3 + k]; if (y <= ft || ft < NO_DUCK) return y;
          let q = (this.out[(n * 3 + k) * 3] * hx + this.out[(n * 3 + k) * 3 + 1] * hz - D.duckFrom) / (D.duckTo - D.duckFrom); q = q < 0 ? 0 : q > 1 ? 1 : q; q = Math.max(q * q * (3 - 2 * q), (D.between || 0) * this.out[(n * 3 + k) * 3 + 2]);
          return ft + (y - ft) * (1 + (D.duck - 1) * q);
        };
        const y0 = low(0);
        const e1x = T[o + 3] - x0, e1y = low(1) - y0, e1z = T[o + 5] - z0, e2x = T[o + 6] - x0, e2y = low(2) - y0, e2z = T[o + 8] - z0;
        const px = vy * e2z - vz * e2y, py = vz * e2x - vx * e2z, pz = vx * e2y - vy * e2x, det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-9 && det < 1e-9) continue;
        const k = 1 / det, sx = ax - x0, sy = ay - y0, sz = az - z0, u = (sx * px + sy * py + sz * pz) * k; if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, w = (vx * qx + vy * qy + vz * qz) * k; if (w < 0 || u + w > 1) continue;
        const d = (e2x * qx + e2y * qy + e2z * qz) * k; if (d > 0.3 && d < best) best = d;
      }
    }
    return best;
  }
  // three lines fanned from the body to half a unit either side of the lens
  reach(ax, ay, az, vx, vy, vz, want) {
    const l = Math.hypot(vx, vz) || 1, sx = vz / l * 0.6 / want, sz = -vx / l * 0.6 / want;
    return Math.min(this.ray(ax, ay, az, vx, vy, vz, want), this.ray(ax, ay, az, vx + sx, vy, vz + sz, want), this.ray(ax, ay, az, vx - sx, vy, vz - sz, want));
  }
}

export function buildZoneSight(group, W, H, merged = null) {
  let rim = null;
  const parts = new SightParts();
  if (merged) parts.append(merged);
  group.updateMatrixWorld(true);
  let windows = 0;
  group.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    if (o.userData && o.userData.edgeTreatment && !o.isInstancedMesh && !rim) rim = new Rim(o, W, H, o.userData.edgeTreatment === 'none' ? null : RIM_DUCK.value);
    if (o.userData && (o.userData.edgeTreatment || o.userData.sightSkip)) return;
    if (!sightEligible(o.material)) return;
    if (installSightWindow(o.material)) windows++;
    if (o.userData && o.userData.sightMerged) return; // its surfaces are already parts
    parts.addMesh(o);
  });
  const ix = buildSightIndex(parts, W, H);
  ix.windows = windows;
  ix.rim = rim;
  return ix;
}

// ── 1. THE PICK: the test ─────────────────────────────────────────────────────────────────────
// Does the world segment a -> b meet part i? World AABB first, then the exact unit shape.
function segHitsPart(ix, i, ax, ay, az, bx, by, bz) {
  const B = ix.box, o = i * 6;
  // slab test against the world AABB
  if (!aabbSeg(B[o], B[o + 3], ax, bx - ax, B[o + 1], B[o + 4], ay, by - ay, B[o + 2], B[o + 5], az, bz - az)) return false;
  // into the part's unit frame
  const M = ix.inv, q = i * 12;
  const px = M[q] * ax + M[q + 1] * ay + M[q + 2] * az + M[q + 3];
  const py = M[q + 4] * ax + M[q + 5] * ay + M[q + 6] * az + M[q + 7];
  const pz = M[q + 8] * ax + M[q + 9] * ay + M[q + 10] * az + M[q + 11];
  const qx = M[q] * bx + M[q + 1] * by + M[q + 2] * bz + M[q + 3];
  const qy = M[q + 4] * bx + M[q + 5] * by + M[q + 6] * bz + M[q + 7];
  const qz = M[q + 8] * bx + M[q + 9] * by + M[q + 10] * bz + M[q + 11];
  return unitHit(ix.kind[i], px, py, pz, qx - px, qy - py, qz - pz, ix.cone[i * 2], ix.cone[i * 2 + 1]);
}

// Does a + t d, t in [0, 1], cross the box lo..hi on all three axes at once?
function aabbSeg(lx, hx, ax, dx, ly, hy, ay, dy, lz, hz, az, dz) {
  let t0 = 0, t1 = 1;
  if (Math.abs(dx) < 1e-12) { if (ax < lx || ax > hx) return false; }
  else { let u0 = (lx - ax) / dx, u1 = (hx - ax) / dx; if (u0 > u1) { const t = u0; u0 = u1; u1 = t; } if (u0 > t0) t0 = u0; if (u1 < t1) t1 = u1; if (t0 > t1) return false; }
  if (Math.abs(dy) < 1e-12) { if (ay < ly || ay > hy) return false; }
  else { let u0 = (ly - ay) / dy, u1 = (hy - ay) / dy; if (u0 > u1) { const t = u0; u0 = u1; u1 = t; } if (u0 > t0) t0 = u0; if (u1 < t1) t1 = u1; if (t0 > t1) return false; }
  if (Math.abs(dz) < 1e-12) { if (az < lz || az > hz) return false; }
  else { let u0 = (lz - az) / dz, u1 = (hz - az) / dz; if (u0 > u1) { const t = u0; u0 = u1; u1 = t; } if (u0 > t0) t0 = u0; if (u1 < t1) t1 = u1; if (t0 > t1) return false; }
  return true;
}

// Does p + t d, t in [0, 1], meet the unit shape? `ca + cb * y` is a cylinder's radius at unit
// height y (1 and 0 for a straight one; a cone or a tapering trunk otherwise). Exported for the
// test. Written without closures: it runs a few hundred times a frame.
export function unitHit(kind, px, py, pz, dx, dy, dz, ca = 1, cb = 0) {
  let t0 = 0, t1 = 1;
  // |y| <= 1 (the box's and the cylinder's height)
  if (kind !== PART_BALL) {
    if (Math.abs(dy) < 1e-12) { if (py < -1 || py > 1) return false; }
    else { let u0 = (-1 - py) / dy, u1 = (1 - py) / dy; if (u0 > u1) { const t = u0; u0 = u1; u1 = t; } if (u0 > t0) t0 = u0; if (u1 < t1) t1 = u1; if (t0 > t1) return false; }
  }
  if (kind === PART_BOX) {
    if (Math.abs(dx) < 1e-12) { if (px < -1 || px > 1) return false; }
    else { let u0 = (-1 - px) / dx, u1 = (1 - px) / dx; if (u0 > u1) { const t = u0; u0 = u1; u1 = t; } if (u0 > t0) t0 = u0; if (u1 < t1) t1 = u1; if (t0 > t1) return false; }
    if (Math.abs(dz) < 1e-12) { if (pz < -1 || pz > 1) return false; }
    else { let u0 = (-1 - pz) / dz, u1 = (1 - pz) / dz; if (u0 > u1) { const t = u0; u0 = u1; u1 = t; } if (u0 > t0) t0 = u0; if (u1 < t1) t1 = u1; if (t0 > t1) return false; }
    return true;
  }
  // f(t) = a t^2 + 2 b t + c, inside where f <= 0: the (tapered) cylinder x^2 + z^2 - r(y)^2 with
  // r(y) = ca + cb y, or the ball. Inside the slab r(y) stays >= 0 (a frustum's apex is outside it),
  // so the question is only whether f dips to 0 on [t0, t1]: its least value there is at an end,
  // or at the vertex when the parabola opens upward.
  let a, b, c;
  if (kind === PART_CYL) {
    const r0 = ca + cb * py, rd = cb * dy;
    a = dx * dx + dz * dz - rd * rd; b = px * dx + pz * dz - r0 * rd; c = px * px + pz * pz - r0 * r0;
  } else { a = dx * dx + dy * dy + dz * dz; b = px * dx + py * dy + pz * dz; c = px * px + py * py + pz * pz - 1; }
  if ((a * t0 + 2 * b) * t0 + c <= 0 || (a * t1 + 2 * b) * t1 + c <= 0) return true;
  if (a > 1e-12) { const tv = -b / a; if (tv > t0 && tv < t1 && (a * tv + 2 * b) * tv + c <= 0) return true; }
  return false;
}

// The body's sightlines. `feet` is where the squirrel is DRAWN; `v` the unit direction toward the
// lens. Returns how many of the five are blocked (0 = in plain view). Each line runs from `lead`
// in front of its body point to where it rises above `ix.top`: an orthographic camera's sightlines
// are parallel, so the line does not converge on the lens, and the negative near plane means a part
// "behind" the lens is still drawn in front of you, which is why the line runs to the top of the
// world rather than stopping at the camera. Allocation-free: it runs every frame.
const SAMPLES = new Float64Array(15);   // five body points, xyz
const HIT = new Uint8Array(5);
export function sightBlocked(ix, fx, fy, fz, vx, vy, vz, out = null, reach = Infinity) {
  if (!ix || !ix.n) return 0;
  const S = SIGHT;
  // screen-right on the ground plane
  let rx = vz, rz = -vx;
  const rl = Math.hypot(rx, rz);
  if (rl < 1e-6) { rx = 1; rz = 0; } else { rx /= rl; rz /= rl; }
  const P = SAMPLES;
  P[0] = fx; P[1] = fy + S.samples[0]; P[2] = fz;
  P[3] = fx; P[4] = fy + S.samples[1]; P[5] = fz;
  P[6] = fx; P[7] = fy + S.samples[2]; P[8] = fz;
  P[9] = fx + rx * S.side; P[10] = fy + S.samples[1]; P[11] = fz + rz * S.side;
  P[12] = fx - rx * S.side; P[13] = fy + S.samples[1]; P[14] = fz - rz * S.side;
  HIT.fill(0);
  const L = Math.min(vy > 0.05 ? Math.max(0, (ix.top - fy) / vy) + 1 : 80, 120, reach);
  const lead = S.lead;
  ix.frame = (ix.frame + 1) >>> 0;
  if (ix.frame === 0) { ix.stamp.fill(0); ix.frame = 1; }
  let blocked = 0, tested = 0;
  // Walk the tiles under the MIDDLE line (Amanatides and Woo) from its start to its end. The bins
  // are grown by SIGHT.side, and the side lines run exactly that far off this one in plan (the
  // vertical samples share its plan line), so any part a side line meets is binned on this walk.
  const x0 = P[3] + vx * lead, z0 = P[5] + vz * lead;
  const x1 = P[3] + vx * L, z1 = P[5] + vz * L;
  let cx = Math.floor(x0 / TILE), cz = Math.floor(z0 / TILE);
  const tx = Math.floor(x1 / TILE), tz = Math.floor(z1 / TILE);
  const dx = x1 - x0, dz = z1 - z0;
  const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
  const adx = Math.abs(dx), adz = Math.abs(dz);
  const tDeltaX = adx > 1e-9 ? TILE / adx : Infinity, tDeltaZ = adz > 1e-9 ? TILE / adz : Infinity;
  let tMaxX = adx > 1e-9 ? (stepX > 0 ? (cx + 1) * TILE - x0 : x0 - cx * TILE) / adx : Infinity;
  let tMaxZ = adz > 1e-9 ? (stepZ > 0 ? (cz + 1) * TILE - z0 : z0 - cz * TILE) / adz : Infinity;
  const steps = Math.abs(tx - cx) + Math.abs(tz - cz) + 1;
  // the lowest of the five lines (the ankle's) where it enters a tile; every line rises along the
  // walk when the lens is above, so a tile whose tallest part is below that is passed over
  const lowY0 = P[1] + vy * lead, lowDY = vy * (L - lead);
  let tIn = 0;
  for (let n = 0; n <= steps; n++) {
    if (cx >= 0 && cz >= 0 && cx < ix.W && cz < ix.H && !(vy > 0 && lowY0 + lowDY * tIn > ix.cellTop[cz * ix.W + cx])) {
      const cell = cz * ix.W + cx;
      for (let j = ix.start[cell], e = ix.start[cell + 1]; j < e; j++) {
        const p = ix.list[j];
        if (ix.stamp[p] === ix.frame) continue;
        ix.stamp[p] = ix.frame;
        for (let k = 0; k < 5; k++) {
          if (HIT[k]) continue;
          const o = k * 3;
          tested++;
          if (segHitsPart(ix, p, P[o] + vx * lead, P[o + 1] + vy * lead, P[o + 2] + vz * lead, P[o] + vx * L, P[o + 1] + vy * L, P[o + 2] + vz * L)) {
            HIT[k] = 1; blocked++;
            if (out) out.push(p);
          }
        }
        if (blocked === 5) { ix.tested = tested; return 5; }
      }
    }
    if (cx === tx && cz === tz) break;
    if (tMaxX < tMaxZ) { tIn = tMaxX; cx += stepX; tMaxX += tDeltaX; } else { tIn = tMaxZ; cz += stepZ; tMaxZ += tDeltaZ; }
    // off the map and still heading away from it: nothing more is drawn under this line
    if ((cx < 0 && stepX < 0) || (cx >= ix.W && stepX > 0) || (cz < 0 && stepZ < 0) || (cz >= ix.H && stepZ > 0)) break;
  }
  ix.tested = tested; // the work done, for the test: shape tests this pick ran
  return blocked;
}

// ── THE LENS KEEPS OUT OF THE SCENERY ────────────────────────────────────────────────────────────
// How far the lens can stand from `a` along the unit direction v before something solid is in its
// way: the nearest hit of a short fan of lines (the middle, and `r` to each side and above), less a
// little air. Same parts and tiles as the pick above, so it costs about as much. A hit part's
// distance is found by halving, on that part only.
export function lensReach(ix, ax, ay, az, vx, vy, vz, want, r = 0.45) {
  if (!ix || !ix.n) return want;
  const rl = Math.hypot(vx, vz) || 1, rx = vz / rl, rz = -vx / rl;
  let best = want;
  for (let k = 0; k < 4; k++) {
    const ox = k === 1 ? rx * r : k === 2 ? -rx * r : 0, oz = k === 1 ? rz * r : k === 2 ? -rz * r : 0, oy = k === 3 ? r : 0;
    ix.frame = (ix.frame + 1) >>> 0;
    if (ix.frame === 0) { ix.stamp.fill(0); ix.frame = 1; }
    // half-tile steps along the plan line: every tile it crosses, each once per part
    const steps = Math.ceil(want / (TILE / 2));
    let lastCell = -1;
    for (let n = 0; n <= steps; n++) {
      const t = Math.min(best, n * TILE / 2);
      const cx = Math.floor((ax + ox + vx * t) / TILE), cz = Math.floor((az + oz + vz * t) / TILE);
      if (cx >= 0 && cz >= 0 && cx < ix.W && cz < ix.H) {
        const cell = cz * ix.W + cx;
        if (cell !== lastCell) {
          lastCell = cell;
          for (let j = ix.start[cell], e = ix.start[cell + 1]; j < e; j++) {
            const p = ix.list[j];
            if (ix.stamp[p] === ix.frame) continue;
            ix.stamp[p] = ix.frame;
            // the fan spreads from the body to its full width at the lens, so a doorway you stand in is not a hit
            const hit = (d) => segHitsPart(ix, p, ax, ay, az, ax + vx * d + ox * d / want, ay + vy * d + oy * d / want, az + vz * d + oz * d / want);
            if (!hit(best)) continue;
            let lo = 0, hi = best;
            for (let q = 0; q < 7; q++) { const m = (lo + hi) / 2; if (hit(m)) hi = m; else lo = m; }
            best = lo;
          }
        }
      }
      if (t >= best) break;
    }
  }
  return best < want ? Math.max(0, best - 0.35) : want;
}

export function lensStand(ix, ax, ay, az, vx, vy, vz, want, least, air = 2.6, r = 0.4) {
  if (!ix || !ix.n) return want;
  const rl = Math.hypot(vx, vz) || 1, rx = vz / rl * r, rz = -vx / rl * r;
  const clear = (d) => {
    const near = Math.max(0, d - air);
    ix.frame = (ix.frame + 1) >>> 0; if (ix.frame === 0) { ix.stamp.fill(0); ix.frame = 1; }
    for (let t = near; ; t = Math.min(d, t + TILE / 2)) {
      const cx = Math.floor((ax + vx * t) / TILE), cz = Math.floor((az + vz * t) / TILE);
      if (cx >= 0 && cz >= 0 && cx < ix.W && cz < ix.H) {
        const cell = cz * ix.W + cx;
        for (let j = ix.start[cell], e = ix.start[cell + 1]; j < e; j++) {
          const p = ix.list[j]; if (ix.stamp[p] === ix.frame) continue; ix.stamp[p] = ix.frame;
          for (let k = -1; k <= 1; k++) if (segHitsPart(ix, p, ax + vx * near + rx * k, ay + vy * near, az + vz * near + rz * k, ax + vx * d + rx * k, ay + vy * d, az + vz * d + rz * k)) return false;
        }
      }
      if (t >= d) return true;
    }
  };
  for (let d = want; d > least; d -= Math.max(0.5, d * 0.06)) if (clear(d)) return d;
  return least;
}

// ── 2. THE EASE ───────────────────────────────────────────────────────────────────────────────
// `st.s` is the linear opening (0..1); `st.clear` how long the sight has been clear. Opening starts
// the frame you are hidden; shutting waits SIGHT.holdS of clear sight. Returns the eased value the
// shader gets (smoothstep of `s`), so the window eases in and out rather than ramping.
export function stepSight(st, hidden, dt) {
  const d = Math.min(Math.max(dt || 0, 0), SIGHT.maxDt);
  if (hidden) { st.clear = 0; st.s = Math.min(1, st.s + d / SIGHT.openS); }
  else {
    st.clear += d;
    if (st.clear >= SIGHT.holdS) st.s = Math.max(0, st.s - d / SIGHT.closeS);
  }
  return sightEase(st.s);
}
export const sightEase = (s) => s * s * (3 - 2 * s);

// ── THE FRAME ─────────────────────────────────────────────────────────────────────────────────
// Called once a frame from main.js, after the camera is placed. `cam` is the lens position, `feet`
// where your squirrel is drawn, `off` true when there is no squirrel to look at (the editor's free
// camera, death): the window then eases shut. Sets the shared uniforms and returns the state.
const STATE = { s: 0, clear: 0, open: 0, blocked: 0, ms: 0, zone: null };
export function climberWindowState() { return { strength: STATE.open, linear: STATE.s, blocked: STATE.blocked, hidden: STATE.blocked > 0, ms: STATE.ms }; }

export function updateSightWindow(built, cam, feet, dt, { off = false, keen = false } = {}) {
  const U = SIGHT_UNIFORMS;
  // an editor brick stroke left the index stale (world.js rebuildBrickMeshes); refile once it matters
  if (built && built.sightStale && !off && built.group && built.dungeon) {
    built.sight = buildZoneSight(built.group, built.dungeon.W, built.dungeon.H, built.sightParts);
    built.sightStale = false;
  }
  const ix = built && built.sight;
  if (STATE.zone !== built) { STATE.zone = built; STATE.s = 0; STATE.clear = SIGHT.holdS; STATE.open = 0; } // a new zone opens shut
  let vx = cam.x - feet.x, vy = cam.y - (feet.y + SIGHT.samples[1]), vz = cam.z - feet.z;
  const l = Math.hypot(vx, vy, vz);
  if (l < 1e-6) { vx = 0; vy = 1; vz = 0; } else { vx /= l; vy /= l; vz /= l; }
  let blocked = 0;
  if (!off && ix) {
    const t0 = performance.now();
    blocked = sightBlocked(ix, feet.x, feet.y, feet.z, vx, vy, vz, null, l);
    STATE.ms = performance.now() - t0;
  }
  STATE.blocked = blocked;
  if (keen && blocked < 2 && !off && ix) blocked = Math.max(blocked && 2, sightBlocked(ix, feet.x, feet.y + 0.9, feet.z, vx, vy, vz, null, l) ? 2 : 0);
  STATE.open = stepSight(STATE, blocked > 1, dt);
  U.uSightF.value.set(feet.x, feet.y, feet.z, STATE.open);
  U.uSightV.value.set(vx, vy, vz, SIGHT.bodyH);
  // world up minus its part along the view: the screen-up direction
  let ux = -vy * vx, uy = 1 - vy * vy, uz = -vy * vz;
  const ul = Math.hypot(ux, uy, uz);
  if (ul < 1e-6) { ux = 0; uy = 0; uz = -1; } else { ux /= ul; uy /= ul; uz /= ul; }
  // The floor: nothing at your own feet's height opens (the lawn, its shade, a deck you stand on).
  // Anything that covers you stands above your feet, since the lens looks down: a surface in front
  // of the body point at height y on screen is y + t sin(pitch) high, t being how far in front.
  U.uSightU.value.set(ux, uy, uz, feet.y + 0.06);
  return STATE;
}

// ── THE KNOTHOLE ───────────────────────────────────────────────────────────────────────────────
// A deck built round a trunk meets the bark, and the way up the trunk goes through it: the climber used to pass through
// solid boards. A knothole with a rounded lip opens in them as you come up (or down) to them, and closes behind you. It is
// drawn only: where you may climb and stand has not changed. Your own sqwirl only, like the window above.
const HOLE = { r: 0.72, out: 0.2, below: 1.5, above: 1.95, openS: 0.2, closeS: 0.22 };
const _hole = { a: 0, y: 0, rim: null };
// The deck the body is passing, or about to: a floor over the ground between its tail and a little over its nose.
// A round branch is not a floor: a climber goes round it (shared/climbpath.js branchesOf), so nothing opens in one.
// (Asked just outside the bark: the climber's own spot is often the trunk's tile, which has no floor of its own.)
export function hatchDeck(d, x, y, z, lift, nx = 0, nz = 0) {
  let best = null;
  for (const o of [0.1, 0.9, 1.7]) { const t = worldToTile(x + nx * o, z + nz * o); const own = deckLayersOf(d, t.ty * d.W + t.tx); for (const l of layersAt(d, t.tx, t.ty)) if (!own.some((q) => q.s === BOUGH_STYLE_ID && Math.abs(q.h - l) < 1e-3) && l > y - lift + 0.8 && l > y - HOLE.below && l < y + HOLE.above && (best === null || Math.abs(l - y - 0.6) < Math.abs(best - y - 0.6))) best = l; }
  return best;
}
export function updateHatch(scene, d, x, y, z, stand, dt, over = false) {   // `over`: pulling up through it, so it stays open till the tail is out
  const U = SIGHT_UNIFORMS, deck = stand && d ? hatchDeck(d, x, y, z, stand.lift || 0, stand.nx, stand.nz) : null;
  if (deck !== null && (_hole.a < 0.02 || Math.abs(deck - _hole.y) < 0.1)) {
    _hole.y = deck; _hole.a = Math.min(1, _hole.a + dt / HOLE.openS);
    U.uHatch.value.set(x + stand.nx * HOLE.out, deck, z + stand.nz * HOLE.out, 0); U.uHatchN.value.set(stand.nx, stand.nz, stand.gap + HOLE.out);
  } else if (!(over && _hole.a > 0.02)) _hole.a = Math.max(0, _hole.a - dt / HOLE.closeS);
  const e = _hole.a * _hole.a * (3 - 2 * _hole.a), r = HOLE.r * e;
  U.uHatch.value.w = r;
  if (!_hole.rim) {
    if (e <= 0) return;
    const m = new THREE.MeshLambertMaterial({ color: 0x6b4526 }); m.userData.shared = true;
    _hole.rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.13, 7, 26), m); _hole.rim.rotation.x = Math.PI / 2; _hole.rim.receiveShadow = true; _hole.rim.name = 'knothole';
  }
  if (_hole.rim.parent !== scene) scene.add(_hole.rim);
  _hole.rim.visible = e > 0.02 && y > _hole.y - 1.05;   // (while you are under the boards they thin out of your way, and their lip with them)
  _hole.rim.position.set(U.uHatch.value.x, _hole.y + 0.02, U.uHatch.value.z); _hole.rim.scale.set(r / 0.86, r / 0.86, 0.75 * e + 0.01);   // (its inner edge is the hole's)
}
