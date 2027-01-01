import * as THREE from 'three';

const SPARKS = 4;
const uTime = { value: 0 };   // shared by every fire there is; stamped as they are drawn, so nothing has to tick them
let _mat = null;
function material() {
  if (_mat) return _mat;
  _mat = new THREE.ShaderMaterial({
    uniforms: { uTime }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `
      attribute vec2 corner; attribute vec3 fire;   // corner -1..1, 0..1 | fire: size, seed, 0 the flame or 1.. a spark
      uniform float uTime; varying vec2 vC; varying float vSeed; varying float vSpark; varying float vLife;
      void main() {
        vec3 base = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 side = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
        vC = corner; vSeed = fire.y; vSpark = fire.z; vLife = 0.0; float s = fire.x;
        if (fire.z < 0.5) {
          base += side * corner.x * s * 0.42 + vec3(0.0, corner.y * s, 0.0);
        } else {
          float n = fire.y * 7.0 + fire.z * 2.39; vLife = fract(uTime * (0.32 + 0.1 * fract(n)) + n);
          base += vec3(0.0, s * (0.35 + 1.25 * vLife), 0.0) + side * s * 0.28 * sin(n * 5.0 + vLife * 5.0);
          float r = s * 0.035 * (1.0 - vLife);
          base += side * corner.x * r + vec3(0.0, (corner.y * 2.0 - 1.0) * r, 0.0);
        }
        gl_Position = projectionMatrix * viewMatrix * vec4(base, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime; varying vec2 vC; varying float vSeed; varying float vSpark; varying float vLife;
      float tongue(vec2 p, float w, float h, float ph) {   // > 0 inside a flame of width w and height h
        float y = p.y / h; float t = uTime * 4.2 + vSeed * 9.0 + ph;
        float sway = (sin(t + p.y * 5.0) * 0.16 + sin(t * 1.7 + p.y * 9.0) * 0.08) * y;
        float body = w * pow(max(0.0, 1.0 - y), 0.75) * smoothstep(-0.12, 0.2, y) * (1.0 + 0.10 * sin(t * 2.1 - p.y * 14.0));
        return body - abs(p.x + sway);
      }
      float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
      void main() {
        if (vSpark > 0.5) { if (length(vec2(vC.x, vC.y * 2.0 - 1.0)) > 1.0) discard; gl_FragColor = vec4(1.0, 0.72, 0.28, 1.0 - vLife); return; }
        float beat = 0.93 + 0.07 * sin(uTime * 7.0 + vSeed * 20.0);
        // the air in it: the whole shape is pushed about by something rising, and near the top bites are taken out, so licks break off and go
        float up = uTime * 2.3 + vSeed * 31.0; vec2 q = vC; q.x += (noise(vec2(vC.x * 1.6 + vSeed * 9.0, vC.y * 2.6 - up)) - 0.5) * 0.75 * vC.y;
        float bite = smoothstep(0.3, 1.0, vC.y) * noise(vec2(vC.x * 3.4 - vSeed * 5.0, vC.y * 4.2 - up * 1.35)) * 0.52;
        float a = max(tongue(q, 0.80, 0.98 * beat, 0.0), max(tongue(q + vec2(0.34, 0.0), 0.40, 0.62 * beat, 2.0), tongue(q - vec2(0.36, 0.0), 0.38, 0.54 * beat, 4.0)));
        float b = tongue(q, 0.56, 0.74 * beat, 0.6) - bite * 0.8, c = tongue(q, 0.34, 0.46 * beat, 1.2) - bite * 0.5; a -= bite;
        float e = fwidth(a) + 1e-4;
        float k = smoothstep(0.0, e * 1.5, a); if (k < 0.02) discard;
        // red at the lip, then orange, gold and a pale heart: each still a drawn shape, with a little warmth bled across the line
        vec3 col = mix(vec3(0.80, 0.16, 0.05), vec3(0.98, 0.38, 0.07), smoothstep(0.0, 0.09, a));
        col = mix(col, vec3(1.0, 0.62, 0.13), smoothstep(-0.03, 0.05, b)); col = mix(col, vec3(1.0, 0.78, 0.26), smoothstep(0.08, 0.26, b));
        col = mix(col, vec3(1.0, 0.95, 0.70), smoothstep(-0.02, 0.05, c)); col += vec3(0.10, 0.05, 0.0) * (1.0 - vC.y) * smoothstep(0.0, 0.2, a);
        gl_FragColor = vec4(col, k * 0.96);
      }`,
  });
  _mat.userData.shared = true;
  return _mat;
}

/** One mesh for a list of fires: [{ x, y, z, h }], y the foot of the flame and h its height. */
export function buildFires(list) {
  const pos = [], corner = [], fire = [], idx = [];
  let top = 0;
  list.forEach((f, i) => {
    const seed = ((i * 0.618) % 1) + 0.01;
    for (let s = 0; s <= (f.h > 0.6 ? SPARKS : 0); s++) {
      const n = pos.length / 3;
      for (const [cx, cy] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) { pos.push(f.x, f.y, f.z); corner.push(cx, cy); fire.push(f.h, seed, s); }
      idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
    }
    top = Math.max(top, f.h);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('corner', new THREE.Float32BufferAttribute(corner, 2));
  g.setAttribute('fire', new THREE.Float32BufferAttribute(fire, 3));
  g.setIndex(idx);
  g.computeBoundingSphere(); g.boundingSphere.radius += top * 2;
  const m = new THREE.Mesh(g, material());
  m.raycast = () => {};
  m.renderOrder = 5;
  m.userData.fires = list.length;
  m.onBeforeRender = () => { uTime.value = (performance.now() / 1000) % 1000; };
  return m;
}

/** The soft light round a fire, for something that is not part of a zone's own glow pass. */
export function buildHalo(x, y, z, size) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const q = c.getContext('2d'), r = q.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,196,104,0.85)'); r.addColorStop(0.35, 'rgba(255,150,60,0.32)'); r.addColorStop(1, 'rgba(255,120,30,0)');
  q.fillStyle = r; q.fillRect(0, 0, 64, 64);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  s.position.set(x, y, z); s.scale.setScalar(size); s.raycast = () => {};
  return s;
}
