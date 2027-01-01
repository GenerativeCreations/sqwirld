import * as THREE from 'three';

// ---------------------------------------------------------------------------------------------
// SHARED UNIFORMS: every lit material reads these same objects
// ---------------------------------------------------------------------------------------------
export const LOOK_UNIFORMS = Object.freeze({
  uLook: { value: new THREE.Vector4(0, 0, 0, 0.8) },         // time (s), near-dissolve depth, cloud shadow 0..1, rim
  uLookRim: { value: new THREE.Color(0.75, 0.88, 1.0) },     // the sky's edge light
  uLookYou: { value: new THREE.Vector4(0, -999, 0, 0) },     // where your squirrel stands (grass parts round it)
});
const PARS = `
uniform vec4 uLook;
uniform vec3 uLookRim;
uniform vec4 uLookYou;
float lkHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float lkNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lkHash(i), lkHash(i + vec2(1.0, 0.0)), f.x), mix(lkHash(i + vec2(0.0, 1.0)), lkHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// lit, half-lit, shade: three clean planes with soft shoulders
float lkRamp(float d) { return 0.58 * smoothstep(-0.04, 0.24, d) + 0.42 * smoothstep(0.26, 0.74, d); }
float lkCloud(vec3 w) {
  if (uLook.z <= 0.0) return 1.0;
  vec2 q = (w.xz + w.y * 0.6) * 0.028 + vec2(uLook.x * 0.018, uLook.x * 0.011);
  float n = lkNoise(q) * 0.65 + lkNoise(q * 2.3 + 7.1) * 0.35;
  return 1.0 - uLook.z * smoothstep(0.52, 0.68, n);
}
`;
let installed = false;
export function installLook() {
  if (installed) return;
  installed = true;
  const C = THREE.ShaderChunk;
  C.lights_pars_begin = PARS + C.lights_pars_begin;
  const ramp = 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );\n\tvec3 irradiance = dotNL * directLight.color;';
  const painted = 'float dotNL = lkRamp( dot( geometryNormal, directLight.direction ) );\n\tvec3 irradiance = dotNL * directLight.color;';
  C.lights_physical_pars_fragment = C.lights_physical_pars_fragment.replace(ramp, painted);
  // the painted ramp lights a little past the true terminator; the highlight must not (it would blow up there)
  C.lights_physical_pars_fragment = C.lights_physical_pars_fragment.replace('reflectedLight.directSpecular += irradiance * BRDF_GGX', 'reflectedLight.directSpecular += saturate( dot( geometryNormal, directLight.direction ) ) * directLight.color * BRDF_GGX');
  C.lights_lambert_pars_fragment = C.lights_lambert_pars_fragment.replace(ramp, painted);
  C.lights_fragment_begin = `
vec3 lkWorld = transpose( mat3( viewMatrix ) ) * ( - vViewPosition ) + cameraPosition;
// what stands right against the lens dissolves instead of filling the frame
#ifndef LK_GROUND
if ( vViewPosition.z < uLook.y ) {
  float lkD = fract( 52.9829189 * fract( dot( floor( gl_FragCoord.xy ), vec2( 0.06711056, 0.00583715 ) ) ) );
  if ( vViewPosition.z < uLook.y * ( 0.97 + 0.03 * lkD ) ) discard;
}
#endif
float lkSun = lkCloud( lkWorld );
` + C.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= lkSun;');
  C.lights_fragment_end += `
#if defined( RE_IndirectDiffuse )
{
  float lkE = 1.0 - saturate( dot( geometryNormal, geometryViewDir ) );
  float lkUp = 0.35 + 0.65 * saturate( ( transpose( mat3( viewMatrix ) ) * geometryNormal ).y * 0.5 + 0.5 );
  reflectedLight.indirectDiffuse += uLookRim * ( diffuseColor.rgb * 0.8 + 0.03 ) * ( uLook.w * lkUp * smoothstep( 0.62, 0.98, lkE ) * 0.45 );
}
#endif`;
  // every material that has no patch of its own picks the uniforms up here; the ones that do call
  // lookUniforms themselves (sightline.js, actors.js, world.js)
  THREE.Material.prototype.onBeforeCompile = function lookCompile(shader) { Object.assign(shader.uniforms, LOOK_UNIFORMS); };
}
// Draw a small scene of its own (a sqwirl on the character screen) with none of the world's weather: no cloud shadow, and
// nothing dissolving for standing near the lens.
export function studio(draw) {
  const u = LOOK_UNIFORMS.uLook.value, { y, z } = u;
  u.y = 0; u.z = 0;
  try { draw(); } finally { u.y = y; u.z = z; }
}
export function lookUniforms(shader) { Object.assign(shader.uniforms, LOOK_UNIFORMS); }
installLook();

// ---------------------------------------------------------------------------------------------
// THE LENS
// ---------------------------------------------------------------------------------------------
export const LENS_FOV = 46;                       // degrees, top to bottom
const TAN = Math.tan((LENS_FOV / 2) * Math.PI / 180);
export class GameCamera extends THREE.PerspectiveCamera {
  constructor(near = 0.25, far = 420) {
    super(LENS_FOV, 1, near, far);
    this.left = -1; this.right = 1; this.top = 1; this.bottom = -1;
    this.updateProjectionMatrix();
  }
  // How far the lens stands from what it looks at, for this zoom: the frame there is (top-bottom)/zoom tall.
  get reach() { return this.top / this.zoom / TAN; }
  updateProjectionMatrix() {
    if (this.top === undefined) { super.updateProjectionMatrix(); return; }   // three's own constructor calls this first
    const z = this.zoom;
    this.fov = LENS_FOV;
    this.aspect = (this.right - this.left) / Math.max(1e-6, this.top - this.bottom);
    this.zoom = 1;                                // zoom is a distance here, never a crop
    super.updateProjectionMatrix();
    this.zoom = z;
  }
}
// The zone's air, as authored in depths from the old lens 44 units off; moved to where this one is.
// A perspective frame sees much further than the old one did, so the far side is let out.
export const AIR_REACH = 1.9;
export function setAir(scene, reach) {
  const f = scene.fog;
  if (!f) return;
  if (!f.userData) f.userData = { near: f.near, far: f.far };
  f.near = reach + (f.userData.near - 44) + 6;
  f.far = reach + (f.userData.far - 44) * AIR_REACH + 14;
}

// ---------------------------------------------------------------------------------------------
// THE FINISH
// ---------------------------------------------------------------------------------------------
const QUAD = new THREE.PlaneGeometry(2, 2);
const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false, fog: false });

export class Finish {
  constructor(renderer, { low = false } = {}) {
    this.r = renderer;
    this.low = low;
    this.on = true;
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(QUAD, null);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.grade = { exposure: 1, sat: 1.12, warm: new THREE.Color(1.04, 1.0, 0.94), cool: new THREE.Color(0.92, 0.98, 1.1), bloom: 0.5, vignette: 0.18 };
    this.slow = 0;
    this.levels = low ? 3 : 5;
    this.bright = pass(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px;
      vec3 s(vec2 o) { vec3 c = min(texture2D(t, vUv + o * px).rgb, vec3(12.0)); float l = max(c.r, max(c.g, c.b)); return c * smoothstep(0.78, 1.5, l); }
      void main() { gl_FragColor = vec4((s(vec2(-1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, 1.0)) + s(vec2(1.0))) * 0.25, 1.0); }`, { t: { value: null }, px: { value: new THREE.Vector2() } });
    this.down = pass(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px;
      void main() { vec3 c = texture2D(t, vUv).rgb * 4.0;
        c += texture2D(t, vUv + px * vec2(-1.0, -1.0)).rgb + texture2D(t, vUv + px * vec2(1.0, -1.0)).rgb + texture2D(t, vUv + px * vec2(-1.0, 1.0)).rgb + texture2D(t, vUv + px).rgb;
        gl_FragColor = vec4(c / 8.0, 1.0); }`, { t: { value: null }, px: { value: new THREE.Vector2() } });
    this.up = pass(`varying vec2 vUv; uniform sampler2D t; uniform sampler2D b; uniform vec2 px;
      void main() { vec3 c = vec3(0.0);
        c += texture2D(t, vUv + px * vec2(-1.0, 0.0)).rgb * 2.0 + texture2D(t, vUv + px * vec2(1.0, 0.0)).rgb * 2.0 + texture2D(t, vUv + px * vec2(0.0, 1.0)).rgb * 2.0 + texture2D(t, vUv + px * vec2(0.0, -1.0)).rgb * 2.0;
        c += texture2D(t, vUv + px * vec2(-1.0)).rgb + texture2D(t, vUv + px * vec2(1.0, -1.0)).rgb + texture2D(t, vUv + px * vec2(-1.0, 1.0)).rgb + texture2D(t, vUv + px).rgb;
        gl_FragColor = vec4(c / 12.0 * 0.85 + texture2D(b, vUv).rgb, 1.0); }`, { t: { value: null }, b: { value: null }, px: { value: new THREE.Vector2() } });
    // contact shade: twelve taps on a turned spiral, in view space off the depth buffer
    this.ao = pass(`varying vec2 vUv; uniform sampler2D d; uniform vec4 pr; uniform vec2 nf; uniform vec2 res;
      float vz(vec2 u) { float z = texture2D(d, u).x; return nf.x * nf.y / (nf.y - z * (nf.y - nf.x)); }
      vec3 vp(vec2 u) { float z = vz(u); return vec3((u * 2.0 - 1.0) * pr.xy * z, -z); }
      void main() {
        vec3 p = vp(vUv);
        if (-p.z > nf.y * 0.6) { gl_FragColor = vec4(1.0); return; }
        vec2 e = 1.0 / res;
        vec3 dx = vp(vUv + vec2(e.x, 0.0)) - p, dx2 = p - vp(vUv - vec2(e.x, 0.0)); if (abs(dx2.z) < abs(dx.z)) dx = dx2;
        vec3 dy = vp(vUv + vec2(0.0, e.y)) - p, dy2 = p - vp(vUv - vec2(0.0, e.y)); if (abs(dy2.z) < abs(dy.z)) dy = dy2;
        vec3 n = normalize(cross(dx, dy));
        float rot = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
        float rad = 0.95 / (-p.z) / pr.y * 0.5;
        float occ = 0.0;
        for (int i = 0; i < 12; i++) {
          float k = (float(i) + 0.5) / 12.0, a = rot + float(i) * 2.3999632;
          vec2 o = vec2(cos(a), sin(a)) * sqrt(k) * rad; o.x *= res.y / res.x;
          vec3 v = vp(vUv + o) - p; float l2 = dot(v, v);
          occ += max(0.0, dot(v, n) - 0.03 + p.z * 0.0006) / (l2 + 0.08) * smoothstep(1.7, 0.4, sqrt(l2));
        }
        gl_FragColor = vec4(vec3(clamp(1.0 - occ * 0.13, 0.0, 1.0)), 1.0);
      }`, { d: { value: null }, pr: { value: new THREE.Vector4() }, nf: { value: new THREE.Vector2() }, res: { value: new THREE.Vector2() } });
    this.out = pass(`varying vec2 vUv; uniform sampler2D t; uniform sampler2D b; uniform sampler2D a; uniform vec2 apx; uniform vec4 g; uniform vec3 warm; uniform vec3 cool; uniform float vig; uniform float hasAo;
      vec3 curve(vec3 x) { // a soft shoulder over the top fifth: colours stay the colours that were painted
        vec3 hi = 0.72 + 0.28 * (1.0 - exp(-(x - 0.72) / 0.5)); return mix(x, hi, step(0.72, x)); }
      void main() {
        vec3 c = texture2D(t, vUv).rgb;
        if (hasAo > 0.5) {
          float o = 0.0; for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) o += texture2D(a, vUv + (vec2(float(x), float(y)) - 1.5) * apx).r;
          o /= 16.0; c *= mix(vec3(0.42, 0.40, 0.55), vec3(1.0), o);
        }
        c += texture2D(b, vUv).rgb * g.z;
        c *= g.x;
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, g.y);
        c *= mix(cool, warm, smoothstep(0.04, 0.55, l));
        vec2 q = vUv - 0.5; c *= 1.0 - vig * smoothstep(0.25, 0.95, dot(q, q) * 2.2);
        gl_FragColor = vec4(curve(max(c, 0.0)), 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
      }`, { t: { value: null }, b: { value: null }, a: { value: null }, apx: { value: new THREE.Vector2() }, g: { value: new THREE.Vector4() }, warm: { value: null }, cool: { value: null }, vig: { value: 0 }, hasAo: { value: 0 } });
  }
  size(w, h) {
    if (this.w === w && this.h === h) return;
    this.w = w; this.h = h;
    this.free();
    const o = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.main = new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: true, depthTexture, samples: this.low ? 2 : 4 });
    this.dn = []; this.upT = [];
    let a = w >> 1, b = h >> 1;
    for (let i = 0; i < this.levels; i++) {
      this.dn.push(new THREE.WebGLRenderTarget(Math.max(2, a), Math.max(2, b), o));
      if (i < this.levels - 1) this.upT.push(new THREE.WebGLRenderTarget(Math.max(2, a), Math.max(2, b), o));
      a >>= 1; b >>= 1;
    }
    this.aoT = new THREE.WebGLRenderTarget(Math.max(2, w >> 1), Math.max(2, h >> 1), { ...o, type: THREE.UnsignedByteType });
  }
  free() {
    if (!this.main) return;
    this.main.depthTexture.dispose(); this.main.dispose(); this.aoT.dispose();
    for (const t of [...this.dn, ...this.upT]) t.dispose();
    this.main = null;
  }
  // Point the renderer at the frame's own target (the shader warm-up compiles against it).
  aim() {
    if (!this.on) return;
    const v = this.r.getDrawingBufferSize(new THREE.Vector2());
    this.size(Math.max(2, v.x), Math.max(2, v.y));
    this.r.setRenderTarget(this.main);
  }
  blit(mat, target) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.render(this.scene, this.cam); }
  // Draw the scene and finish it to the canvas.
  render(scene, camera) {
    const r = this.r;
    if (!this.on) { r.render(scene, camera); return; }
    const v = r.getDrawingBufferSize(new THREE.Vector2());
    this.size(Math.max(2, v.x), Math.max(2, v.y));
    r.setRenderTarget(this.main);
    r.render(scene, camera);
    const info = { calls: r.info.render.calls, triangles: r.info.render.triangles };
    const shadows = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;
    const px = (m, t) => m.uniforms.px.value.set(1 / t.width, 1 / t.height);
    this.bright.uniforms.t.value = this.main.texture; px(this.bright, this.main); this.blit(this.bright, this.dn[0]);
    for (let i = 1; i < this.levels; i++) { this.down.uniforms.t.value = this.dn[i - 1].texture; px(this.down, this.dn[i - 1]); this.blit(this.down, this.dn[i]); }
    let last = this.dn[this.levels - 1];
    for (let i = this.levels - 2; i >= 0; i--) { this.up.uniforms.t.value = last.texture; this.up.uniforms.b.value = this.dn[i].texture; px(this.up, last); this.blit(this.up, this.upT[i]); last = this.upT[i]; }
    const u = this.out.uniforms;
    u.hasAo.value = this.low || !camera.isPerspectiveCamera ? 0 : 1;
    if (u.hasAo.value) {
      const a = this.ao.uniforms, th = Math.tan(camera.fov * Math.PI / 360);
      a.d.value = this.main.depthTexture; a.pr.value.set(th * camera.aspect, th, 0, 0); a.nf.value.set(camera.near, camera.far); a.res.value.set(this.aoT.width, this.aoT.height);
      this.blit(this.ao, this.aoT);
    }
    const g = this.grade;
    u.t.value = this.main.texture; u.b.value = last.texture; u.a.value = this.aoT.texture; u.apx.value.set(1 / this.aoT.width, 1 / this.aoT.height);
    u.g.value.set(g.exposure, g.sat, g.bloom, 0); u.warm.value = g.warm; u.cool.value = g.cool; u.vig.value = g.vignette;
    this.blit(this.out, null);
    r.shadowMap.autoUpdate = shadows;
    this.info = info;
  }
  // A frame that keeps running long sheds the costliest pass first. dt in seconds.
  watch(dt) {
    if (dt > 0.25) return;
    this.slow = this.slow * 0.98 + (dt > 0.028 ? 1 : 0) * 0.02;
    if (this.slow > 0.8 && !this.low) { this.low = true; this.slow = 0; this.w = 0; }
  }
}
