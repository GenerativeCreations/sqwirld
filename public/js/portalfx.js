// THE WAY OUT, DRAWN AS WIND AND LEAVES. An exit used to be a flat purple shaft eleven units tall: the
// brightest thing in most zones, a slab across the view, and you arrived standing inside it. It is now
// a low whirl of light at the ring with leaves riding it, soft at every edge:
//   - the light is thick at the foot and gone by the top, thins toward its own silhouette, and is
//     streaked by a slow climbing swirl, so it never reads as a solid;
//   - it is blended, not added, so a pale sky behind it cannot push it to white;
//   - it opens round whatever is close to the lens, and round the squirrel standing in it.
// Two draw calls a door (the light, the leaves), nothing on the CPU but one clock.
import * as THREE from 'three';

export const PORTAL_FX = Object.freeze({ height: 3.4, foot: 0.60, top: 1.15, leaves: 16 });
const SHARED = { uT: { value: 0 }, uMe: { value: new THREE.Vector3(0, -1e6, 0) } };
export function tickPortalFx(t, x, y, z) { SHARED.uT.value = t; SHARED.uMe.value.set(x, y, z); }

const SOFT = `
uniform vec3 uMe;
float pfOpen(vec3 w, float d) {   // 0 near the lens or round your own squirrel, 1 in the clear
  return smoothstep(2.0, 7.0, d) * (0.25 + 0.75 * smoothstep(0.7, 2.6, length(w - uMe - vec3(0.0, 0.7, 0.0))));
}`;

export function portalLight(color, { height = PORTAL_FX.height, foot = PORTAL_FX.foot, top = PORTAL_FX.top } = {}) {
  const geo = new THREE.CylinderGeometry(top, foot, height, 28, 6, true);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: { ...SHARED, uColor: { value: new THREE.Color(color) }, uSeed: { value: Math.random() * 10 }, uGlow: { value: 1 } },
    vertexShader: `varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying float vD;
      void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
        vec4 mv = viewMatrix * w; vD = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying float vD;
      uniform float uT; uniform float uSeed; uniform float uGlow; uniform vec3 uColor;${SOFT}
      void main() {
        float face = abs(dot(normalize(vN.xz), normalize(cameraPosition.xz - vW.xz)));   // 0 at the silhouette
        float up = vUv.y;
        float a = vUv.x * 6.2831853;
        float swirl = 0.5 + 0.5 * sin(a * 3.0 + up * 7.0 - uT * 1.7 + uSeed);
        float fine = 0.5 + 0.5 * sin(a * 5.0 - up * 11.0 + uT * 2.3 + uSeed * 2.0);
        float tongue = 0.42 + 0.30 * sin(a * 2.0 - uT * 0.9 + uSeed) + 0.22 * sin(a * 5.0 + uT * 1.4 + uSeed * 3.0);   // each strand climbs to its own height
        float body = pow(max(0.0, 1.0 - up / (0.35 + 0.65 * clamp(tongue, 0.0, 1.0))), 1.3);
        float k = body * smoothstep(0.02, 0.75, face) * (0.34 + 0.5 * swirl * swirl + 0.22 * fine * swirl);
        vec3 c = mix(uColor, vec3(1.0, 0.97, 0.86), 0.45 * pow(1.0 - up, 5.0));
        gl_FragColor = vec4(c, clamp(k * 0.62 * uGlow * pfOpen(vW, vD), 0.0, 0.6));
      }`,
  });
  // the frame loop breathes a door by setting `opacity`; keep that one knob working
  Object.defineProperty(mat, 'glow', { set(v) { mat.uniforms.uGlow.value = v; }, get() { return mat.uniforms.uGlow.value; } });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 3;
  mesh.raycast = () => {};
  return mesh;
}

// Leaves riding the whirl: one instanced leaf, placed entirely in the vertex shader.
export function portalLeaves(color, n = PORTAL_FX.leaves) {
  const g = new THREE.InstancedBufferGeometry();
  // a leaf: a pointed diamond folded along its spine
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.17, 0.075, 0.03, 0, 0, 0, 0.17, -0.075, 0.03, 0], 3));
  g.setIndex([0, 2, 1, 0, 3, 2]);
  const seed = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { seed[i * 4] = i / n; seed[i * 4 + 1] = Math.random(); seed[i * 4 + 2] = Math.random(); seed[i * 4 + 3] = Math.random(); }
  g.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
  g.instanceCount = n;
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
    uniforms: { ...SHARED, uColor: { value: new THREE.Color(color) } },
    vertexShader: `attribute vec4 seed; uniform float uT; varying vec3 vW; varying float vD; varying float vA; varying float vK;
      void main() {
        float life = fract(seed.x + uT * (0.10 + 0.05 * seed.y));
        float a = seed.y * 6.283 + life * 9.0 + uT * 0.5;
        float r = 0.55 + 0.75 * life + 0.25 * seed.z;
        float s = (0.75 + 0.7 * seed.w) * smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.75, 1.0, life));
        float t1 = uT * (1.6 + seed.z * 2.0) + seed.w * 6.0, t2 = a + 1.57;
        vec3 p = position * s;
        p.xy = mat2(cos(t1), sin(t1), -sin(t1), cos(t1)) * p.xy;
        p.xz = mat2(cos(t2), sin(t2), -sin(t2), cos(t2)) * p.xz;
        p += vec3(cos(a) * r, 0.15 + life * 4.2, sin(a) * r);
        vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; vK = seed.z; vA = s;
        vec4 mv = viewMatrix * w; vD = -mv.z; gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying vec3 vW; varying float vD; varying float vA; varying float vK; uniform vec3 uColor;${SOFT}
      void main() {
        vec3 leaf = mix(vec3(0.42, 0.66, 0.20), vec3(0.95, 0.62, 0.18), step(0.55, vK));
        gl_FragColor = vec4(mix(leaf, uColor, 0.14), min(1.0, vA * 1.6) * pfOpen(vW, vD));
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.raycast = () => {};
  return mesh;
}
