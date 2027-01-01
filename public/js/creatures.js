import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const colA = new THREE.Color(), colB = new THREE.Color(), colC = new THREE.Color();

// paint(geo, top, belly?): one colour, or a soft turn from `top` to `belly` where the surface faces down
function paint(geo, top, belly = top) {
  const n = geo.attributes.normal, out = new Float32Array(n.count * 3);
  colA.set(top); colB.set(belly);
  for (let i = 0; i < n.count; i++) {
    const k = top === belly ? 0 : THREE.MathUtils.smoothstep(-n.getY(i), 0.05, 0.6);
    colC.copy(colA).lerp(colB, k).toArray(out, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(out, 3));
  return geo;
}

export const V3 = new THREE.Vector3();
function makeRig() {
  const bones = [], geos = [], at = {}, hair = new Map();
  let grain = 1;
  const q0 = new THREE.Quaternion(), v0 = V(0, 0, 0), DOWN = V(0, -1, 0);
  const rig = {
    // `size` is the creature's own scale, so a big beast has big locks; colours, then how strongly they are drawn
    coat(size, colours, strength = 1) { grain = 1 / size; for (const c of colours) if (c != null) hair.set(c, strength); return rig; },
    // where the hair of the last part lies: its middle, and the way the hair runs
    lie(top, x, y, z, along) {
      const g = geos[geos.length - 1], p = g.attributes.position, out = g.attributes.aFur.array, w = hair.get(top);
      if (!w) return rig;
      q0.setFromUnitVectors(along, DOWN);
      for (let i = 0; i < p.count; i++) { v0.set(p.getX(i) - x, p.getY(i) - y, p.getZ(i) - z).applyQuaternion(q0).multiplyScalar(grain); out[i * 4] = v0.x; out[i * 4 + 1] = v0.y; out[i * 4 + 2] = v0.z; out[i * 4 + 3] = w; }
      return rig;
    },
    // a ruff: pointed locks standing out of the coat at the cheeks, the chest or the nape, so the outline is furry too.
    // Each lock is [from, to], flattened, and lit as the skin round `c` is lit, so it reads as hair and not as a thorn.
    ruff(bone, c, locks, r, top, belly = top) {
      for (const [a, b] of locks) {
        const p = V(...a), d = V(...b).sub(p), len = d.length(), out = p.clone().sub(V(...c)).normalize(); d.normalize();
        const side = V(0, 0, 0).crossVectors(d, out).normalize(), up = V(0, 0, 0).crossVectors(side, d);
        const g = new THREE.ConeGeometry(r, len, 7, 2); g.translate(0, len / 2 - r * 0.6, 0); g.scale(1, 1, 0.5);
        const at0 = g.attributes.position; for (let i = 0; i < at0.count; i++) at0.setZ(i, at0.getZ(i) - r * 0.9 * (at0.getY(i) / len) ** 2);   // the tip curls back to the skin
        g.applyMatrix4(new THREE.Matrix4().makeBasis(side, d, up).setPosition(p));
        const n = g.attributes.normal, w = V(0, 0, 0); for (let i = 0; i < n.count; i++) { w.fromBufferAttribute(n, i).multiplyScalar(0.3).add(out).normalize(); n.setXYZ(i, w.x, w.y, w.z); }
        rig.put(bone, g, top, belly);
      }
      return rig;
    },
    // repaint the last part point by point: fn(x, y, z, colour) changes the colour in place
    tint(fn) {
      const g = geos[geos.length - 1], p = g.attributes.position, c = g.attributes.color;
      for (let i = 0; i < p.count; i++) { colC.fromBufferAttribute(c, i); fn(p.getX(i), p.getY(i), p.getZ(i), colC); c.setXYZ(i, colC.r, colC.g, colC.b); }
      return rig;
    },
    // a bone at a point in MODEL space; children follow their parent
    bone(name, x, y, z, parent = null) {
      const b = new THREE.Bone(); b.name = name;
      const w = V(x, y, z); b.userData.w = w;
      if (parent) { b.position.copy(w).sub(at[parent].userData.w); at[parent].add(b); } else b.position.copy(w);
      b.userData.rest = b.position.clone(); b.userData.i = bones.length;
      bones.push(b); at[name] = b;
      return name;
    },
    // any geometry, already placed in model space
    put(bone, geo, top, belly) {
      const g = geo; if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
      paint(g, top, belly);
      g.deleteAttribute('uv');
      const n = g.attributes.position.count, ix = new Uint16Array(n * 4), wt = new Float32Array(n * 4), b = at[bone].userData.i;
      for (let i = 0; i < n; i++) { ix[i * 4] = b; wt[i * 4] = 1; }
      g.setAttribute('skinIndex', new THREE.BufferAttribute(ix, 4));
      g.setAttribute('skinWeight', new THREE.BufferAttribute(wt, 4));
      g.setAttribute('aFur', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
      geos.push(g);
      return rig;
    },
    ball(bone, x, y, z, r, sx, sy, sz, top, belly, rx = 0, rz = 0, spot = false) { // (`spot`: a small mark, drawn with few points)
      const g = r < 0.05 || spot ? new THREE.SphereGeometry(r, 7, 5) : new THREE.SphereGeometry(r, 14, 10); g.scale(sx, sy, sz); g.rotateX(rx); g.rotateZ(rz); g.translate(x, y, z);
      return rig.put(bone, g, top, belly).lie(top, x, y, z, V(0, -0.8, -0.6));
    },
    // a limb from a to b, round at both ends
    limb(bone, a, b, ra, rb, top, belly) {
      const p = V(...a), q = V(...b), d = q.clone().sub(p), len = d.length();
      const g = new THREE.CylinderGeometry(rb, ra, len, 7, 1, true);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize())); g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
      rig.put(bone, g, top, belly).lie(top, (p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2, d);
      for (const [c, r] of [[p, ra], [q, rb]]) { const s = new THREE.SphereGeometry(r, 7, 4); s.translate(c.x, c.y, c.z); rig.put(bone, s, top, belly); }
      return rig;
    },
    // a spike from a to its point at b
    spike(bone, a, b, r, top, seg = 6) {
      const p = V(...a), q = V(...b), d = q.clone().sub(p), len = d.length();
      const g = new THREE.ConeGeometry(r, len, seg); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize())); g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
      return rig.put(bone, g, top);
    },
    // a body turned on a lathe along Z from [z, radius] stations: the long shapes balls cannot make
    lathe(bone, st, y, sx, sy, top, belly, lift = () => 0) {
      const g = new THREE.LatheGeometry(st.map(([z, r]) => new THREE.Vector2(Math.max(0.0001, r), z)), 14);
      g.rotateX(Math.PI / 2); g.scale(sx, sy, 1);
      const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + y + lift(p.getZ(i)));
      g.computeVertexNormals();
      return rig.put(bone, g, top, belly).lie(top, 0, y, 0, V(0, 0, -1));   // the hair lies back, nose to tail
    },
    // a flat plate with a drawn outline and a little thickness: a wing, an ear, a leaf. pts are [along, across]
    plate(bone, pts, thick, place, top, belly) {
      const sh = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
      const g = new THREE.ExtrudeGeometry(sh, { depth: thick, bevelEnabled: false, steps: 1 });
      place(g);
      return rig.put(bone, g, top, belly);
    },
    done(material, extra) {
      const geo = mergeGeometries(geos), root = new THREE.Bone(); root.name = 'root';
      for (const b of bones) if (!b.parent) root.add(b);
      const all = [root, ...bones], ix = geo.attributes.skinIndex; for (let i = 0; i < ix.count; i++) ix.setX(i, ix.getX(i) + 1);
      geo.computeBoundingBox(); geo.boundingBox.getSize(V3); geo.userData.bulk = THREE.MathUtils.smoothstep(Math.max(V3.x, V3.z) * V3.y, 2.4, 3.5);   // enough of it to hide you: ghost.js fades it then
      const mesh = new THREE.SkinnedMesh(geo, material);
      mesh.castShadow = true; mesh.add(root); root.updateMatrixWorld(true);
      mesh.bind(new THREE.Skeleton(all), new THREE.Matrix4());
      geo.computeBoundingBox(); geo.computeBoundingSphere(); geo.boundingSphere.radius *= 1.35; mesh.boundingSphere = geo.boundingSphere.clone(); // a beating wing stays inside it
      const group = new THREE.Group(); group.add(mesh);
      return { group, body: mesh, flying: false, rig: { at, blink: 1 + Math.random() * 4, t: Math.random() * 10, tall: Math.min(2.6, geo.boundingBox.max.y), ...extra }, ...(extra.flying ? { flying: true } : {}) };
    },
  };
  return rig;
}

// Two eyes that look where the head looks. `lid` (a bone each side) shuts for a blink; `brow` is how
// cross it is: 0 is mild, 1 is furious.
function eyes(k, head, { x, y, z, r, iris = 0xf2b233, white = 0xfff4dc, brow = 0.5, skin, out = 0.35, pupil = 0.62 }) {
  for (const s of [-1, 1]) {
    const e = k.bone(`eye${s}`, s * x, y, z, head);
    const place = (g, d, dx = 0, dy = 0) => { g.translate(dx, dy, d); g.rotateY(s * out); g.rotateX(-0.12); g.translate(s * x, y, z); return g; };
    k.put(e, place(new THREE.SphereGeometry(r, 10, 7).scale(1, 1.12, 0.62), 0), white);
    k.put(e, place(new THREE.SphereGeometry(r * 0.8, 10, 6).scale(1, 1.12, 0.45), r * 0.33, -s * r * 0.08), iris);
    k.put(e, place(new THREE.SphereGeometry(r * 0.8 * pupil, 8, 5).scale(1, 1.2, 0.4), r * 0.55, -s * r * 0.1), 0x1a0f08);
    k.put(e, place(new THREE.SphereGeometry(r * 0.2, 5, 4), r * 0.8, r * 0.2, r * 0.32), 0xffffff);
    if (brow > 0) {
      const b = new THREE.SphereGeometry(r * 1.18, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.42); b.scale(1, 1.05, 0.8); b.rotateZ(-s * -0.55 * brow); // a heavy lid, low on the inside
      k.put(head, place(b, 0.02 * r, 0, r * 0.12), skin);
    }
  }
}
// four legs under a body, each on its own bone, with a rounded paw
function legs4(k, body, { x, zf, zb, y, r, col, paw = col, foot = 1.5 }) {
  for (const [n, sx, z] of [['fl', -1, zf], ['fr', 1, zf], ['bl', -1, zb], ['br', 1, zb]]) {
    k.bone(n, sx * x, y, z, body);
    k.limb(n, [sx * x, y, z], [sx * x * 1.06, r * 0.9, z + 0.01], r * 1.25, r, col);
    k.ball(n, sx * x * 1.08, r * 0.75, z + r * 0.8, r * 1.1, 1, 0.75, foot, paw);
  }
}

// ── mice and rats ──
// (one skeleton, four builds: `long` stretches the back half, `girth` and `hump` fill it out, `snout` draws the face forward)
function rodent(m, { s = 1, fur, belly, pink = 0xe8a6a0, iris = 0xd9562c, crown = false, thorns = false, brow = 0.55, ear = 1, patch = null, long = 1, girth = 1, hump = 0, snout = 0, back = null }) {
  const Z = (z) => (z < 0.05 ? 0.05 + (z - 0.05) * long : z), up = (z) => hump * Math.exp(-(((z + 0.14) / 0.24) ** 2));
  const k = makeRig(), q = (v) => v * s, qq = (...a) => a.map(q); k.coat(s * 0.8, [fur], 0.55);
  k.bone('hips', 0, q(0.3), q(-0.12)); k.bone('head', 0, q(0.42), q(0.3), 'hips');
  k.lathe('hips', [[-0.46, 0], [-0.43, 0.12], [-0.32, 0.23], [-0.12, 0.3], [0.1, 0.27], [0.28, 0.19], [0.36, 0]].map(([z, r]) => [q(Z(z)), q(r * (z < 0.2 ? girth : 1))]), q(0.31 + (girth - 1) * 0.25), 1.02, 0.98, fur, belly, (z) => q(up(z / s)));
  if (back != null) k.tint((x, y, z, c) => c.lerp(colA.set(back), 0.85 * THREE.MathUtils.smoothstep(y / s - up(z / s), 0.44, 0.56)));   // a darker back
  if (long > 1.1) for (const x of [-1, 1]) k.ball('hips', q(x * 0.15 * girth), q(0.27), q(Z(-0.24)), q(0.15), 0.85, 1.05, 1.15, fur);   // a rat's haunches
  k.lathe('head', [[-0.17, 0], [-0.14, 0.13], [-0.03, 0.215], [0.1, 0.19], [0.22, 0.105], [0.31, 0.055], [0.335, 0]].map(([z, r]) => [q(z + 0.42 + snout * Math.max(0, z / 0.335)), q(r)]), q(0.45), 1.08, 0.98, fur, belly, (z) => -Math.max(0, z / s - 0.42) * 0.22 * s);
  k.ball('head', 0, q(0.385 - snout * 0.22), q(0.765 + snout), q(0.042), 1.15, 0.9, 0.9, pink);
  for (const x of [-1, 1]) {
    k.bone(`ear${x}`, q(x * 0.15), q(0.58), q(0.36), 'head');
    k.ball(`ear${x}`, q(x * 0.2), q(0.68), q(0.35), q(0.135 * ear), 1, 1.05, 0.32, fur, fur, -0.15, -x * 0.35);
    k.ball(`ear${x}`, q(x * 0.2), q(0.68), q(0.378), q(0.1 * ear), 1, 1.05, 0.28, pink, pink, -0.15, -x * 0.35);
    for (const u of [-0.03, 0.02]) k.limb('head', [q(x * 0.07), q(0.38), q(0.68 + snout * 0.8)], [q(x * 0.25), q(0.4 + u * 1.6), q(0.66 + snout * 0.8)], q(0.006), q(0.003), 0xf6ead2);
  }
  for (const x of [-1, 1]) k.ruff('head', qq(0, 0.45, 0.5), [[qq(x * 0.18, 0.42, 0.44), qq(x * 0.27, 0.38, 0.27)]], q(0.08), fur, belly);   // one soft cheek a side
  k.ruff('head', qq(0, 0.4, 0.42), [[qq(0, 0.63, 0.44), qq(0, 0.75, 0.3)]], q(0.05), fur);
  k.ball('head', 0, q(0.325 - snout * 0.2), q(0.7 + snout * 0.9), q(0.03), 0.9, 1.3, 0.6, 0xfff8e6); // the two front teeth, read as one
  eyes(k, 'head', { x: q(0.112), y: q(0.505), z: q(0.552 + snout * 0.42), r: q(0.077), iris, brow, skin: patch ?? fur });
  legs4(k, 'hips', { x: q(0.17 * girth), zf: q(0.16), zb: q(Z(-0.26)), y: q(0.2), r: q(0.045), col: fur, paw: pink });
  let last = 'hips';
  for (let i = 0; i < 4; i++) {
    const z0 = Z(-0.42) - i * 0.17, y0 = 0.27 + [0, -0.05, -0.05, 0.02][i], y1 = 0.27 + [-0.05, -0.05, 0.02, 0.13][i];
    last = k.bone(`tail${i}`, 0, q(y0), q(z0), last);
    k.limb(last, [0, q(y0), q(z0)], [0, q(y1), q(z0 - 0.17)], q(0.036 - i * 0.007), q(0.029 - i * 0.007), pink);
  }
  if (thorns) for (let i = 0; i < 17; i++) { const u = i / 16, z = 0.2 - u * 0.6, x = (i % 3 - 1) * 0.14, h = up(Z(z)) - 0.12 * u * u; k.spike('hips', [q(x), q(0.52 + h - Math.abs(x) * 0.5), q(Z(z))], [q(x * 2), q(0.78 + h + 0.08 * Math.sin(u * 3.1) - Math.abs(x) * 0.6), q(Z(z) - 0.16)], q(0.048), i % 2 ? 0x8a7a48 : 0x5f7a34); }
  if (crown) {
    for (const x of [-1, 1]) k.ball('head', q(x * 0.13), q(0.36), q(0.5), q(0.12), 1, 0.85, 1.05, fur, belly);   // well-fed jowls
    k.ball('hips', 0, q(0.27), q(0.02), q(0.29), 1.12, 0.85, 1.05, fur, belly);
    const g = new THREE.CylinderGeometry(q(0.13), q(0.115), q(0.07), 12); g.rotateX(-0.15); g.translate(0, q(0.68), q(0.42)); k.put('head', g, 0xf2b233);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2, cx = Math.cos(a) * 0.115, cz = Math.sin(a) * 0.115 + 0.42; k.spike('head', [q(cx), q(0.7), q(cz)], [q(cx * 1.25), q(0.83), q((cz - 0.42) * 1.25 + 0.41)], q(0.034), 0xffcf4a, 5); k.ball('head', q(cx * 1.25), q(0.83), q((cz - 0.42) * 1.25 + 0.41), q(0.017), 1, 1, 1, i % 2 ? 0xd9482c : 0x5fc8dc); }
    k.ball('hips', 0, q(0.42), q(0.12), q(0.375), 1.06, 0.8, 0.42, 0xb8352c); // a red cloak collar
  }
  return k.done(m, { gait: 'trot', tails: 4, bob: 0.02 * s });
}

// ── beetles ──
function beetle(m) {
  const k = makeRig(), shell = 0x2f8f8a, dark = 0x2b2a35;
  k.bone('hips', 0, 0.26, 0); k.bone('head', 0, 0.24, 0.28, 'hips');
  k.ball('hips', 0, 0.23, -0.02, 0.32, 1, 0.55, 1.2, dark, 0x8a7358);
  for (const s of [-1, 1]) {
    k.bone(`wing${s}`, s * 0.02, 0.4, 0.22, 'hips');
    const g = new THREE.SphereGeometry(0.36, 30, 20, s > 0 ? 0 : Math.PI, Math.PI, 0, Math.PI * 0.55); g.rotateY(Math.PI / 2 * 0); // half a dome a side
    const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setX(i, z * s * 0 + x); }
    g.rotateY(-Math.PI / 2); g.scale(1, 0.92, 1.18); g.translate(s * 0.006, 0.23, -0.05); g.computeVertexNormals();
    k.put(`wing${s}`, g, shell);
    // a jewel of a shell: green on the crown running to violet at the skirt, grooves front to back, a gold hem, a dark
    // seam down the middle, two pale spots a side and a painted glint
    k.tint((x, y, z, c) => {
      const ax = Math.abs(x), h = THREE.MathUtils.clamp((y - 0.2) / 0.34, 0, 1), u = (z + 0.05) / 0.425;
      c.set(0x5a4a8c).lerp(colA.set(0x2f8f8a), THREE.MathUtils.smoothstep(h, 0.15, 0.75)).lerp(colA.set(0x5fbf8a), THREE.MathUtils.smoothstep(h, 0.7, 1) * 0.7);
      c.multiplyScalar(0.86 + 0.2 * Math.cos((ax / Math.sqrt(Math.max(0.08, 1 - u * u))) * 46));
      for (const [sx, sz, sr] of [[0.17, 0.1, 0.066], [0.2, -0.2, 0.056]]) c.lerp(colA.set(0xf6d98a), 1 - THREE.MathUtils.smoothstep(Math.hypot(ax - sx, z - sz), sr * 0.75, sr));
      if (h < 0.1) c.lerp(colA.set(0xe0a640), 0.85);
      if (ax < 0.018) c.multiplyScalar(0.35);
      c.lerp(colA.set(0xffffff), 0.55 * (1 - THREE.MathUtils.smoothstep(Math.hypot((x - 0.09) * 1.3, (z - 0.13) * 2.4), 0.03, 0.075)));
    });
  }
  k.ball('hips', 0, 0.3, 0.27, 0.235, 1.12, 0.78, 0.5, 0x35506a, 0x2b2a35); // the collar plate between shell and head
  k.ball('head', 0, 0.27, 0.36, 0.17, 1.15, 0.85, 0.9, dark, 0x8a7358);
  k.spike('head', [0, 0.36, 0.45], [0, 0.66, 0.6], 0.055, 0x6b5a48, 8); k.ball('head', 0, 0.655, 0.6, 0.03, 1, 1, 1, 0x8f7a60); // the proud horn
  eyes(k, 'head', { x: 0.1, y: 0.32, z: 0.48, r: 0.06, iris: 0x8cc152, brow: 0.35, skin: dark });
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
    const z = 0.2 - i * 0.2, n = k.bone(`leg${s}${i}`, s * 0.24, 0.2, z, 'hips');
    k.limb(n, [s * 0.24, 0.2, z], [s * 0.43, 0.23, z + (1 - i) * 0.07], 0.034, 0.03, dark); k.limb(n, [s * 0.43, 0.23, z + (1 - i) * 0.07], [s * 0.5, 0.02, z + (1 - i) * 0.12], 0.03, 0.016, 0x6b5a48);
  }
  return k.done(m, { gait: 'six', bob: 0.015 });
}

// ── a ball of brambles with a face ──
function thornling(m) {
  const k = makeRig(), moss = 0x6f9440, dark = 0x3d5a28;
  k.bone('hips', 0, 0.36, 0);
  k.ball('hips', 0, 0.38, 0, 0.34, 1, 0.96, 1, moss, 0xc3cf86);
  for (let i = 0; i < 30; i++) { // leaves and thorns all round, none over the face
    const y = 1 - (i + 0.5) / 30 * 1.55, a = i * 2.39996, r = Math.sqrt(1 - y * y), d = V(Math.cos(a) * r, y, Math.sin(a) * r);
    if (d.z > 0.45 && d.y < 0.62) continue;
    const o = V(0, 0.38, 0), f = o.clone().addScaledVector(d, 0.29), t = o.clone().addScaledVector(d, i % 3 ? 0.5 : 0.6); t.y -= 0.04;
    k.spike('hips', f.toArray(), t.toArray(), i % 3 ? 0.095 : 0.05, i % 3 ? (i % 2 ? dark : 0x567a30) : 0xd9b878, i % 3 ? 4 : 6);
  }
  eyes(k, 'hips', { x: 0.125, y: 0.45, z: 0.27, r: 0.085, iris: 0xf2b233, brow: 0.75, skin: dark });
  k.ball('hips', 0, 0.3, 0.325, 0.05, 1.5, 0.5, 0.5, 0x2a1c10); for (const s of [-1, 1]) k.spike('hips', [s * 0.035, 0.31, 0.345], [s * 0.035, 0.26, 0.355], 0.014, 0xfff4dc, 4);
  k.spike('hips', [0, 0.68, 0], [0.03, 0.88, -0.03], 0.02, dark); k.ball('hips', 0.04, 0.89, -0.03, 0.05, 1, 0.9, 1, 0xd94a5a); // one berry on top
  for (const [n, x, z] of [['fl', -0.16, 0.12], ['fr', 0.16, 0.12], ['bl', -0.16, -0.14], ['br', 0.16, -0.14]]) { k.bone(n, x, 0.15, z, 'hips'); k.limb(n, [x, 0.15, z], [x * 1.25, 0.035, z * 1.25], 0.04, 0.035, 0x6b4a28); k.ball(n, x * 1.28, 0.035, z * 1.25 + 0.03, 0.05, 1, 0.7, 1.3, 0x6b4a28); }
  return k.done(m, { gait: 'trot', bob: 0.03 });
}

// ── spiders: round, furry, eight bent legs and a cluster of shining eyes ──
function spider(m, { s = 1, fur, belly, mark, iris = 0xd9482c, sacs = 0, glow = false }) {
  const k = makeRig(), q = (v) => v * s; k.coat(s, [fur], 0.8);
  k.bone('hips', 0, q(0.4), q(-0.05)); k.bone('head', 0, q(0.38), q(0.2), 'hips'); k.bone('tail0', 0, q(0.44), q(-0.16), 'hips');
  k.ball('tail0', 0, q(0.5), q(-0.34), q(0.33), 1, 0.95, 1.08, fur, belly);
  for (const [x, z, r] of [[0, -0.5, 0.07], [0, -0.34, 0.09], [0, -0.17, 0.055], [-0.12, -0.42, 0.045], [0.12, -0.42, 0.045]]) k.ball('tail0', q(x), q(0.5 + 0.303 * Math.sqrt(Math.max(0, 1 - (x / 0.33) ** 2 - ((z + 0.34) / 0.36) ** 2))), q(z), q(r), 1.2, 0.35, 1, mark);
  k.ball('head', 0, q(0.4), q(0.2), q(0.235), 1.08, 0.88, 0.95, fur, belly);
  eyes(k, 'head', { x: q(0.095), y: q(0.45), z: q(0.375), r: q(0.074), iris, white: glow ? iris : 0xfff4dc, brow: 0.5, skin: fur });
  for (const x of [-1, 1]) {
    k.ball('head', q(x * 0.185), q(0.5), q(0.315), q(0.036), 1, 1, 0.8, 0x1a0f12); k.ball('head', q(x * 0.055), q(0.565), q(0.335), q(0.03), 1, 1, 0.8, 0x1a0f12);
    k.spike('head', [q(x * 0.05), q(0.3), q(0.4)], [q(x * 0.035), q(0.19), q(0.44)], q(0.026), 0xfff0d2, 6);
    for (let i = 0; i < 4; i++) {
      const a = 0.62 - i * 0.5, dx = Math.cos(a) * x, dz = Math.sin(a), n = k.bone(`leg${x}${i}`, q(dx * 0.17), q(0.38), q(0.12 + dz * 0.13), 'hips');
      const kn = [q(dx * 0.46), q(0.63), q(0.1 + dz * 0.42)], ft = [q(dx * 0.72), q(0.015), q(0.1 + dz * 0.7)];
      k.limb(n, [q(dx * 0.17), q(0.38), q(0.12 + dz * 0.13)], kn, q(0.036), q(0.042), fur); k.limb(n, kn, ft, q(0.042), q(0.016), i % 2 ? mark : fur);
    }
  }
  for (let i = 0; i < sacs; i++) k.ball('tail0', q((i % 2 ? 0.17 : -0.17)), q(0.78 - i * 0.03), q(-0.44 + (i % 3) * 0.12), q(0.12), 1, 0.9, 1, 0xf6ead2, 0xd8c8a4);
  return k.done(m, { gait: 'spider', bob: 0.015 * s });
}

// ── the toad king ──
function toad(m) {
  const k = makeRig(), g1 = 0x6aa043, belly = 0xf0e6b4, dk = 0x4a7a32;
  k.bone('hips', 0, 0.55, -0.1); k.bone('head', 0, 0.95, 0.25, 'hips');
  k.ball('hips', 0, 0.62, -0.08, 0.82, 1.05, 0.76, 1, g1, belly).tint((x, y, z, c) => c.lerp(colA.set(dk), 0.7 * THREE.MathUtils.smoothstep(y - z * 0.4, 0.85, 1.4))); k.ball('hips', 0, 0.54, 0.42, 0.58, 1.12, 0.86, 0.72, belly);
  k.ball('head', 0, 1.02, 0.34, 0.6, 1.22, 0.62, 0.95, g1, belly);
  k.ball('head', 0, 0.86, 0.36, 0.57, 1.24, 0.12, 1.02, 0x7a2f2a); // the wide mouth
  for (const s of [-1, 1]) {
    k.ball('head', s * 0.36, 1.36, 0.42, 0.21, 1, 1, 0.95, g1);
    k.ball('hips', s * 0.74, 0.36, -0.2, 0.36, 0.72, 0.9, 1.3, dk, belly);
    k.bone(s < 0 ? 'bl' : 'br', s * 0.76, 0.2, -0.05, 'hips'); k.ball(s < 0 ? 'bl' : 'br', s * 0.84, 0.07, 0.24, 0.2, 0.85, 0.35, 1.7, dk);
    const f = k.bone(s < 0 ? 'fl' : 'fr', s * 0.5, 0.5, 0.52, 'hips'); k.limb(f, [s * 0.5, 0.5, 0.52], [s * 0.56, 0.09, 0.74], 0.13, 0.09, g1);
    for (let i = -1; i <= 1; i++) k.ball(f, s * 0.56 + i * 0.1, 0.05, 0.86 - Math.abs(i) * 0.04, 0.065, 0.8, 0.7, 1.7, g1);
  }
  // a darker back, and warts in three sizes scattered over it, each with a pale tip
  for (let i = 0; i < 26; i++) {
    const u = (i + 0.5) / 26, a = i * 2.39996, r = Math.sqrt(u) * 0.95, dx = Math.cos(a) * r, dz = Math.sin(a) * r, y = Math.sqrt(Math.max(0, 1 - dx * dx - dz * dz)), w = [0.1, 0.065, 0.045][i % 3];
    if (dz > 0.3) continue;
    k.ball('hips', dx * 0.86, 0.62 + y * 0.615, -0.08 + dz * 0.81, w, 1, 0.75, 1, i % 3 ? 0x86b84e : dk, undefined, 0, 0, true); if (i % 3 === 0) k.ball('hips', dx * 0.86, 0.62 + y * 0.615 + w * 0.5, -0.08 + dz * 0.81, w * 0.55, 1, 0.8, 1, 0xc9d978, undefined, 0, 0, true);
  }
  eyes(k, 'head', { x: 0.36, y: 1.41, z: 0.55, r: 0.16, iris: 0xf2b233, brow: 0.55, skin: dk, out: 0.2, pupil: 0.55 });
  const c = new THREE.CylinderGeometry(0.27, 0.23, 0.16, 12); c.translate(0, 1.47, 0.2); k.put('head', c, 0xf2b233);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; k.spike('head', [Math.cos(a) * 0.24, 1.52, 0.2 + Math.sin(a) * 0.24], [Math.cos(a) * 0.3, 1.76, 0.2 + Math.sin(a) * 0.3], 0.065, 0xffcf4a, 5); k.ball('head', Math.cos(a) * 0.3, 1.76, 0.2 + Math.sin(a) * 0.3, 0.034, 1, 1, 1, i % 2 ? 0xd9482c : 0x5fc8dc); }
  return k.done(m, { gait: 'hop', bob: 0.12, throat: 'hips' });
}

// ── bats ──
function bat(m) {
  const k = makeRig(), fur = 0x6a5580, skin = 0x9a6a92; k.coat(0.8, [fur, 0xd9c6cc]);
  k.bone('hips', 0, 0, 0);
  k.ball('hips', 0, 0, 0, 0.23, 1, 1.08, 0.95, fur, 0xc9b4c4); k.ball('hips', 0, -0.07, 0.12, 0.14, 1, 1.05, 0.75, 0xd9c6cc);
  for (const s of [-1, 1]) {
    k.spike('hips', [s * 0.11, 0.15, 0], [s * 0.2, 0.44, -0.02], 0.1, fur, 8); k.spike('hips', [s * 0.115, 0.18, 0.035], [s * 0.19, 0.385, 0.03], 0.062, 0xe8a6a0, 8);
    k.spike('hips', [s * 0.035, -0.055, 0.235], [s * 0.035, -0.115, 0.24], 0.014, 0xfff8e6, 5); k.ball('hips', s * 0.07, -0.25, 0.04, 0.035, 1, 0.8, 1.4, 0x4a3a58);
    k.bone(`wing${s}`, s * 0.17, 0.06, -0.02, 'hips'); k.bone(`tip${s}`, s * 0.5, 0.12, -0.02, `wing${s}`);
    const pl = (g) => { g.rotateX(Math.PI / 2); if (s < 0) { g.scale(-1, 1, 1); const p = g.attributes.position.array; for (let i = 0; i < p.length; i += 9) for (let j = 0; j < 3; j++) { const t = p[i + j]; p[i + j] = p[i + 6 + j]; p[i + 6 + j] = t; } } g.translate(0, 0.1, 0); g.computeVertexNormals(); };
    k.plate(`wing${s}`, [[0.14, 0.12], [0.5, 0.2], [0.52, -0.26], [0.4, -0.15], [0.3, -0.27], [0.21, -0.13], [0.14, -0.16]], 0.02, pl, skin);
    k.plate(`tip${s}`, [[0.5, 0.2], [0.7, 0.13], [0.93, -0.12], [0.76, -0.1], [0.7, -0.26], [0.6, -0.13], [0.52, -0.26]], 0.02, pl, skin);
    k.limb(`wing${s}`, [s * 0.15, 0.1, -0.1], [s * 0.5, 0.11, -0.2], 0.022, 0.018, fur); k.limb(`tip${s}`, [s * 0.5, 0.11, -0.2], [s * 0.93, 0.1, 0.12], 0.018, 0.008, fur);
  }
  k.ball('hips', 0, 0.0, 0.225, 0.04, 1.2, 0.8, 0.7, 0xe8a6a0);
  eyes(k, 'hips', { x: 0.09, y: 0.075, z: 0.19, r: 0.066, iris: 0xf2b233, brow: 0.5, skin: fur });
  return k.done(m, { flying: true, gait: 'fly', beat: 11, bob: 0 });
}

// ── birds: one skeleton, seven builds. `plump` and `long` shape the body; `hs` and `face` the head, `neck` [up, forward]
// carries it off the shoulders; `bill` is [length, depth]; `tail` is [length, feather width, fan, centre feathers' extra length] ──
function bird(m, { s = 1, back, breast, head = back, wing = back, tip = wing, beak = 0xe8a030, iris = 0xf2b233, span = 1, hook = 0.05, mask = null, crest = null, bald = null, beat = 7, nape = null, claws = true, stone = false, plump = 1, long = 1, hs = 1, face = [1.03, 0.98, 1], neck = [0, 0], bill = [0.33, 0.088], tail = [0.5, 0.13, 0.15, 0], hand = 1, ruff = null, comb = null, crown = 1 }) {
  const k = makeRig(), q = (v) => v * s, hx = (v) => q(v * hs), hy = (v) => q(0.52 + neck[0] + (v - 0.52) * hs), hz = (v) => q(0.32 + neck[1] + (v - 0.32) * hs); if (!stone) k.coat(s, [back, breast, head, wing, nape]);
  k.bone('hips', 0, q(0.18), 0); k.bone('head', 0, q(0.4), q(0.24), 'hips'); k.bone('tail0', 0, q(0.2), q(-0.42 * long), 'hips');
  k.lathe('hips', [[-0.56, 0], [-0.5, 0.07], [-0.34, 0.2], [-0.1, 0.31], [0.12, 0.33], [0.32, 0.24], [0.42, 0]].map(([z, r]) => [q(z * long), q(r * plump)]), q(0.16), 1, 0.95, back, breast, (z) => (z / s) * 0.16 * s);
  if (neck[0] || neck[1] > 0.06) k.limb('head', [0, q(0.26), q(0.2)], [0, hy(0.5), hz(0.28)], q(bald ? 0.15 : 0.21), hx(bald ? 0.12 : 0.17), bald ?? head, bald ?? breast);
  k.ball('hips', 0, q(0.08), q(0.18 * long), q(0.25 * plump), 1.05, 0.86, 0.95, breast);
  k.ball('head', 0, hy(0.52), hz(0.32), hx(bald ? 0.21 : 0.26), ...face, bald ?? head, bald ?? (nape ?? head));
  // a ruff: two rows of ragged feathers laid back round the neck, so the head grows out of the body instead of sitting on it
  if (ruff) for (let row = 0; row < 2; row++) for (let i = 0; i < 10; i++) { const [col, R] = ruff, a = (i + row * 0.5) / 10 * Math.PI * 2, c = Math.cos(a), n = Math.sin(a), z = 0.3 + neck[1] * 0.35 - row * 0.05; k.spike('head', [q(c * R * 0.62), q(0.42 + n * R * 0.6), q(z)], [q(c * R * 1.32), q(0.37 + n * R * 1.2), q(z - 0.2 - row * 0.05)], q(R * 0.36), col, 5); }
  if (comb != null) for (let i = 0; i < 3; i++) k.ball('head', 0, hy(0.74 - i * 0.012), hz(0.46 - i * 0.09), hx(0.06 - i * 0.008), 0.5, 1.25, 1, comb);
  if (bald && !ruff) for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; k.ball('head', q(Math.cos(a) * 0.17), q(0.35 + Math.sin(a) * 0.05), q(0.24 + Math.sin(a) * 0.15), q(0.095), 1, 0.8, 1, 0xf2e6cc); }
  if (nape) k.ball('head', 0, hy(0.53), hz(0.235), hx(0.255), face[0] * 1.02, face[1] * 1.03, 0.86, nape);
  if (nape && neck[0]) for (let i = 0; i < 11; i++) { const a = (i / 10 - 0.5) * 4.2; k.spike('head', [q(Math.sin(a) * 0.17), hy(0.5) + q(Math.cos(a) * 0.06), hz(0.22)], [q(Math.sin(a) * 0.36), q(0.36 + Math.cos(a) * 0.12), q(-0.04 - Math.cos(a) * 0.1)], q(0.085), nape, 5); } // a mane, laid back over the shoulders
  if (mask != null) for (const x of [-1, 1]) k.ball('head', hx(x * 0.092), hy(0.55), hz(0.32 + 0.12 * face[2]), hx(0.14), 1.05, 0.78, 0.62, mask);
  // the beak: a full upper bill that turns over at the tip, and a small lower one
  const [bl, bd] = bill, bz = 0.3 + 0.2 * face[2];
  k.spike('head', [0, hy(0.485), hz(bz)], [0, hy(0.45 - hook * 1.5), hz(bz + bl * (hook ? 0.94 : 1))], hx(bd), beak, 8); if (hook) k.spike('head', [0, hy(0.485), hz(bz + bl * 0.7)], [0, hy(0.44 - hook * 2.6), hz(bz + bl * 0.93)], hx(bd * 0.56), beak, 7);
  k.spike('head', [0, hy(0.43), hz(bz)], [0, hy(0.42), hz(bz + bl * 0.55)], hx(bd * 0.6), 0x8a5a24, 6);
  eyes(k, 'head', { x: hx(0.125 * face[0]), y: hy(0.52 + 0.055 * face[1]), z: hz(0.32 + 0.185 * face[2]), r: hx(0.074), iris, brow: 0.75, skin: mask ?? head, out: 0.45 });
  if (crest != null) for (let i = 0; i < 4; i++) k.spike('head', [0, hy(0.52 + (0.2 - i * 0.05) * face[1]), hz(0.33 - i * 0.1)], [hx((i % 2 - 0.5) * 0.05), hy(0.72 + (0.26 - i * 0.09) * crown), hz(0.13 - i * 0.12 - (crown - 1) * 0.12)], hx(0.06 * Math.sqrt(crown)), crest, 5);
  // one feather: from (x, y, z), `len` long, swung `out` from straight back, a rounded blade a little fuller past the middle
  const feather = (bone, x, y, z, len, wide, out, col, under, dip = 0.08) => k.plate(bone, [[-0.3, 0], [0.3, 0], [0.5, 0.6], [0.26, 0.97], [-0.26, 0.97], [-0.5, 0.6]].map(([u, v]) => [q(u * wide), q(v * len)]), q(0.016), (g) => { g.rotateX(-Math.PI / 2 - dip); g.rotateY(-out); g.translate(q(x), q(y), q(z)); }, col, under).tint((X, Y, Z, c) => c.multiplyScalar(0.9 + 0.22 * Math.abs(Math.sin(x * 97))));   // no two the same shade
  for (let i = -3; i <= 3; i++) feather('tail0', i * 0.025, 0.14 - Math.abs(i) * 0.014, -0.36 * long, tail[0] - Math.abs(i) * 0.03 + tail[3] * (tail[3] > 0 ? 1 - Math.abs(i) / 3 : -Math.abs(i) / 3), tail[1], i * tail[2], i % 2 ? tip : wing, breast);
  const L = 0.62 * span;
  for (const x of [-1, 1]) {
    k.bone(`wing${x}`, q(x * 0.24), q(0.3), q(0.05), 'hips'); k.bone(`tip${x}`, q(x * (0.24 + L)), q(0.34), q(0.02), `wing${x}`);
    // the arm, then three rows laid over each other like slates: long flight feathers, a row over their roots, a short
    // one over that; the hand carries its own fan of tip feathers, spread like fingers
    k.limb(`wing${x}`, [q(x * 0.2), q(0.33), q(0.1)], [q(x * (0.24 + L)), q(0.355), q(0.13)], q(0.085), q(0.055), back, breast);
    for (let i = 0; i < 7; i++) { const u = i / 6; feather(`wing${x}`, x * (0.2 + L * u), 0.315 + 0.004 * i, 0.1, 0.46 - 0.05 * Math.abs(u - 0.4), L * 0.27, x * (0.02 + u * 0.28), wing, breast); }
    for (let i = 0; i < 6; i++) { const u = i / 5; feather(`wing${x}`, x * (0.22 + L * u * 0.98), 0.35 + 0.004 * i, 0.12, 0.27, L * 0.28, x * (0.02 + u * 0.3), back, back, 0.12); }
    k.limb(`tip${x}`, [q(x * (0.22 + L)), q(0.355), q(0.13)], [q(x * (0.26 + L * 1.45)), q(0.35), q(0.08)], q(0.055), q(0.03), wing, breast);
    for (let i = 0; i < 7; i++) { const u = i / 6; feather(`tip${x}`, x * (0.22 + L * (1 + u * 0.42)), 0.32 + 0.006 * i, 0.11 - u * 0.03, (0.42 + 0.29 * span * Math.sin(0.5 + u * 1.7)) * hand, 0.135, x * (0.34 + u * 1.02), tip, breast, 0.05); }
    for (let i = 0; i < 4; i++) { const u = i / 3; feather(`tip${x}`, x * (0.24 + L * (1 + u * 0.36)), 0.36 + 0.004 * i, 0.12 - u * 0.03, 0.24, 0.15, x * (0.36 + u * 0.8), wing, wing, 0.1); }
    if (claws) { k.limb('hips', [q(x * 0.11), q(-0.03), q(0.04)], [q(x * 0.12), q(-0.14), q(0.08)], q(0.036), q(0.026), beak); for (const u of [-0.05, 0, 0.05]) k.spike('hips', [q(x * 0.12 + u * 0.6), q(-0.13), q(0.08)], [q(x * 0.12 + u), q(-0.21), q(0.17)], q(0.022), beak, 5); }
  }
  if (stone) for (const [x, y, z] of [[0.12, 0.46, -0.12], [-0.13, 0.45, 0.02], [0, 0.45, -0.28]]) k.spike('hips', [q(x), q(y - 0.06), q(z)], [q(x * 1.4), q(y + 0.16), q(z - 0.08)], q(0.07), 0x8fe4ec, 5);
  return k.done(m, { flying: true, gait: 'fly', beat, bob: 0 });
}

// ── the moon owl ──
function owl(m) {
  const k = makeRig(), fur = 0x8a6a4c, pale = 0xf2dfb8, dk = 0x5f4632; k.coat(2, [fur, dk]);
  k.bone('hips', 0, 0.3, 0); k.bone('head', 0, 1.0, 0.1, 'hips'); k.bone('tail0', 0, 0, -0.6, 'hips');
  k.ball('hips', 0, 0.3, -0.05, 0.78, 1, 1.12, 0.92, fur, pale); k.ball('hips', 0, 0.2, 0.28, 0.58, 1, 1.12, 0.78, pale);
  for (let r = 0; r < 4; r++) for (let i = -2; i <= 2; i++) if (Math.abs(i) + r * 0.4 < 3) k.ball('hips', i * 0.17 + (r % 2 ? 0.085 : 0), 0.56 - r * 0.2, 0.71 - Math.abs(i) * 0.075 - Math.abs(r - 1.3) * 0.04, 0.045, 1.3, 0.8, 0.5, 0xb58a5c);
  k.ball('head', 0, 1.22, 0.12, 0.6, 1.1, 0.86, 0.92, fur, pale);
  for (const s of [-1, 1]) {
    k.ball('head', s * 0.235, 1.26, 0.53, 0.29, 1, 1.02, 0.42, pale); k.spike('head', [s * 0.38, 1.55, 0.16], [s * 0.62, 2.02, 0.06], 0.17, fur, 7); k.spike('head', [s * 0.39, 1.58, 0.23], [s * 0.58, 1.9, 0.15], 0.095, pale, 7);
    k.bone(`wing${s}`, s * 0.66, 0.62, -0.05, 'hips'); k.bone(`tip${s}`, s * 1.25, 0.66, -0.05, `wing${s}`);
    const flat = (g) => { g.rotateX(Math.PI / 2); if (s < 0) { g.scale(-1, 1, 1); const p = g.attributes.position.array; for (let i = 0; i < p.length; i += 9) for (let j = 0; j < 3; j++) { const t = p[i + j]; p[i + j] = p[i + 6 + j]; p[i + 6 + j] = t; } } g.translate(0, 0.65, 0); g.computeVertexNormals(); };
    k.plate(`wing${s}`, [[0.45, 0.3], [0.95, 0.42], [1.32, 0.36], [1.32, -0.42], [1.1, -0.56], [0.98, -0.44], [0.8, -0.56], [0.68, -0.42], [0.45, -0.38]], 0.08, flat, dk, pale);
    k.plate(`tip${s}`, [[1.28, 0.36], [1.75, 0.26], [2.05, -0.02], [1.86, -0.04], [2.0, -0.3], [1.76, -0.22], [1.8, -0.5], [1.55, -0.36], [1.5, -0.56], [1.28, -0.42]], 0.06, flat, fur, pale);
    for (const u of [-0.09, 0, 0.09]) k.ball('hips', s * 0.24 + u, -0.55, 0.26, 0.06, 0.9, 0.9, 1.7, 0xe8a030);
  }
  k.spike('head', [0, 1.21, 0.62], [0, 1.0, 0.76], 0.085, 0xe8a030, 8);
  eyes(k, 'head', { x: 0.235, y: 1.29, z: 0.615, r: 0.17, iris: 0xffd24a, brow: 0.35, skin: dk, out: 0.12, pupil: 0.6 });
  for (let i = -1; i <= 1; i++) k.plate('tail0', [[-0.1, 0], [0.1, 0], [0.13, 0.42], [0, 0.52], [-0.13, 0.42]], 0.06, (g) => { g.rotateX(-Math.PI / 2 - 0.3); g.rotateY(-i * 0.24); g.translate(0, -0.05, -0.55); }, i ? dk : fur);
  return k.done(m, { flying: true, gait: 'fly', beat: 4.2, bob: 0 });
}

// ── a woodpecker standing sentry, and the grave crow ──
function upright(m, { s, back, breast, crest, beak, iris, cowl = null, shards = false }) {
  const k = makeRig(), q = (v) => v * s; k.coat(s, [back, breast, cowl]);
  k.bone('hips', 0, q(0.5), 0); k.bone('head', 0, q(0.95), q(0.04), 'hips'); k.bone('tail0', 0, q(0.28), q(-0.3), 'hips');
  k.ball('hips', 0, q(0.56), q(-0.02), q(0.38), 0.95, 1.22, 0.92, back, breast); k.ball('hips', 0, q(0.5), q(0.13), q(0.29), 0.95, 1.18, 0.8, breast);
  k.ball('head', 0, q(1.09), q(0.07), q(0.275), 1.04, 0.98, 1, cowl ?? back, back);
  for (const x of [-1, 1]) {
    k.ball('head', q(x * 0.17), q(1.04), q(0.2), q(0.115), 0.9, 0.8, 0.9, breast);
    k.bone(`wing${x}`, q(x * 0.33), q(0.82), q(-0.02), 'hips'); k.ball(`wing${x}`, q(x * 0.4), q(0.52), q(-0.07), q(0.3), 0.34, 1.12, 0.82, back); for (let i = 0; i < 3; i++) k.spike(`wing${x}`, [q(x * 0.41), q(0.32), q(-0.02 - i * 0.1)], [q(x * 0.42), q(0.08 + i * 0.03), q(-0.13 - i * 0.12)], q(0.07), i % 2 ? breast : back, 5);
    const f = k.bone(x < 0 ? 'fl' : 'fr', q(x * 0.15), q(0.2), q(0.02), 'hips'); k.limb(f, [q(x * 0.15), q(0.2), q(0.02)], [q(x * 0.16), q(0.035), q(0.05)], q(0.035), q(0.028), beak); for (const u of [-0.06, 0, 0.06]) k.spike(f, [q(x * 0.16), q(0.035), q(0.05)], [q(x * 0.16 + u * 1.5), q(0.012), q(0.21)], q(0.024), beak, 5);
  }
  k.spike('head', [0, q(1.07), q(0.28)], [0, q(1.02), q(0.74)], q(0.09), beak, 8);
  eyes(k, 'head', { x: q(0.12), y: q(1.16), z: q(0.27), r: q(0.074), iris, brow: 0.7, skin: cowl ?? back, out: 0.4 });
  for (let i = 0; i < 6; i++) k.spike('head', [0, q(1.31 - i * 0.045), q(0.14 - i * 0.075)], [0, q(1.62 - i * 0.075), q(-0.05 - i * 0.12)], q(0.075), crest, 6);
  for (let i = -1; i <= 1; i++) k.plate('tail0', [[-0.07, 0], [0.07, 0], [0.08, 0.5], [0, 0.6], [-0.08, 0.5]].map(([a, b]) => [q(a), q(b)]), q(0.04), (g) => { g.rotateX(-Math.PI / 2 - 0.55); g.rotateY(-i * 0.2); g.translate(0, q(0.32), q(-0.26)); }, back);
  if (shards) for (const x of [-1, 1]) for (let i = 0; i < 3; i++) k.spike('hips', [q(x * (0.14 + i * 0.05)), q(0.84 - i * 0.1), q(-0.26)], [q(x * (0.34 + i * 0.1)), q(1.22 - i * 0.12), q(-0.56 - i * 0.05)], q(0.075), i % 2 ? 0x8fe4ec : 0xf2e6cc, 5);
  return k.done(m, { gait: 'waddle', bob: 0.03 * s });
}

// ── bees: the hornet, the wax drone and their queen ──
function bee(m, { s = 1, gold, dark, fuzz, iris, sting = true, wax = false, fly = true, queen = false }) {
  const k = makeRig(), q = (v) => v * s, y0 = fly ? 0.05 : 0.38; if (!wax) k.coat(s * 0.8, [fuzz, gold]); else k.coat(s * 0.8, [fuzz]);
  k.bone('hips', 0, q(y0), 0); k.bone('head', 0, q(y0 + 0.07), q(0.2), 'hips'); k.bone('tail0', 0, q(y0), q(-0.08), 'hips');
  for (let i = 0; i < 5; i++) { const u = i / 4, r = [0.19, 0.235, 0.22, 0.17, 0.1][i] * (queen ? 1.25 : 1); k.ball('tail0', 0, q(y0 - 0.02 - u * u * 0.12), q(-0.1 - i * 0.105 * (queen ? 1.3 : 1)), q(r), 1, 0.96, 0.62, i % 2 ? dark : gold); }
  if (sting) k.spike('tail0', [0, q(y0 - 0.14), q(queen ? -0.68 : -0.54)], [0, q(y0 - 0.23), q(queen ? -0.9 : -0.72)], q(0.045), 0x3a2414, 7);
  k.ball('hips', 0, q(y0 + 0.03), q(0.07), q(0.185), 1.05, 1, 0.9, fuzz); // the woolly collar
  k.ball('head', 0, q(y0 + 0.08), q(0.27), q(0.18), 1.12, 1, 0.85, wax ? gold : dark, wax ? 0xfff0c0 : gold);
  eyes(k, 'head', { x: q(0.095), y: q(y0 + 0.12), z: q(0.39), r: q(0.078), iris, brow: wax && !queen ? 0.2 : 0.7, skin: wax ? gold : dark, out: 0.4 });
  for (const x of [-1, 1]) {
    k.limb('head', [q(x * 0.06), q(y0 + 0.23), q(0.32)], [q(x * 0.15), q(y0 + 0.39), q(0.42)], q(0.012), q(0.01), 0x3a2414); k.ball('head', q(x * 0.15), q(y0 + 0.4), q(0.42), q(0.03), 1, 1, 1, wax ? 0xfff0c0 : gold);
    k.bone(`wing${x}`, q(x * 0.09), q(y0 + 0.19), q(0.02), 'hips');
    const leaf = [[0, 0], [0.2, 0.13], [0.46, 0.15], [0.6, 0.04], [0.52, -0.09], [0.25, -0.12]].map(([a, b]) => [q(a * (queen ? 1.25 : 1)), q(b)]);
    for (const [turn, len] of [[0.15, 1], [-0.5, 0.72]]) k.plate(`wing${x}`, leaf.map(([a, b]) => [a * len, b * len]), q(0.012), (g) => { g.rotateX(Math.PI / 2); if (x < 0) { g.scale(-1, 1, 1); const p = g.attributes.position.array; for (let i = 0; i < p.length; i += 9) for (let j = 0; j < 3; j++) { const t = p[i + j]; p[i + j] = p[i + 6 + j]; p[i + 6 + j] = t; } } g.rotateY(x * turn); g.rotateZ(x * 0.35); g.translate(q(x * 0.09), q(y0 + 0.19), q(0.02)); g.computeVertexNormals(); }, 0xe6f4f2);
    for (let i = 0; i < 3; i++) k.limb('hips', [q(x * 0.09), q(y0 - 0.1), q(0.14 - i * 0.09)], [q(x * 0.17), q(fly ? y0 - 0.25 : 0.01), q(0.17 - i * 0.12)], q(0.02), q(0.012), 0x3a2414);
  }
  if (wax && !queen) { k.ball('hips', 0, q(0.1), q(0), q(0.2), 1.35, 0.4, 1.35, 0xffd98a); for (let i = 0; i < 5; i++) k.ball('hips', q(Math.cos(i * 1.26) * 0.19), q(0.16), q(Math.sin(i * 1.26) * 0.19), q(0.05), 1, 1.7, 1, gold); }
  if (queen) {
    const g = new THREE.CylinderGeometry(q(0.42), q(0.52), q(0.16), 6); g.translate(0, q(0.08), q(-0.05)); k.put('hips', g, 0xf2c14e); // her dais, a comb cell
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; k.spike('head', [q(Math.cos(a) * 0.1), q(y0 + 0.22), q(0.25 + Math.sin(a) * 0.09)], [q(Math.cos(a) * 0.17), q(y0 + 0.43), q(0.25 + Math.sin(a) * 0.15)], q(0.035), 0xffe08a, 5); }
  }
  return k.done(m, { flying: fly, gait: fly ? 'fly' : 'waddle', beat: 34, buzz: true, bob: 0.02 });
}

// ── grubs ──
function grub(m, { s = 1, col, col2, belly, headC, iris, plates = false }) {
  const k = makeRig(), q = (v) => v * s, n = 6;
  let last = k.bone('hips', 0, q(0.27), q(0.2));
  k.bone('head', 0, q(0.32), q(0.32), 'hips');
  for (let i = 0; i < n; i++) {
    const r = [0.25, 0.28, 0.28, 0.25, 0.2, 0.13][i], z = 0.2 - i * 0.17; if (i) last = k.bone(`tail${i - 1}`, 0, q(r), q(z + 0.08), last);
    k.ball(last, 0, q(r * 0.98), q(z), q(r), 1.08, 0.98, 0.62, i % 2 ? col2 : col, belly);
    if (plates) k.ball(last, 0, q(r * 1.5), q(z), q(r * 0.82), 1.05, 0.62, 0.5, 0xf2e6cc);
    for (const x of [-1, 1]) if (i < 5) k.ball(last, q(x * r * 0.72), q(0.05), q(z), q(0.055), 1, 0.9, 1, belly);
  }
  k.ball('head', 0, q(0.34), q(0.4), q(0.225), 1.08, 0.98, 0.9, headC, belly);
  eyes(k, 'head', { x: q(0.105), y: q(0.4), z: q(0.565), r: q(0.074), iris, brow: 0.35, skin: headC });
  for (const x of [-1, 1]) { k.spike('head', [q(x * 0.09), q(0.25), q(0.56)], [q(x * 0.025), q(0.2), q(0.71)], q(0.034), 0x6b4a28, 6); k.limb('head', [q(x * 0.08), q(0.53), q(0.43)], [q(x * 0.16), q(0.68), q(0.5)], q(0.015), q(0.012), headC); k.ball('head', q(x * 0.16), q(0.69), q(0.5), q(0.032), 1, 1, 1, col); }
  return k.done(m, { gait: 'inch', tails: n - 1, bob: 0 });
}

// ── long hunters: the sable and the cougar ──
function hunter(m, { s, fur, belly, dark, iris, bushy, ear, tuft, spots = false }) {
  const k = makeRig(), q = (v) => v * s, qq = (...a) => a.map(q); k.coat(s * 0.75, [fur, dark], 0.5);
  k.bone('hips', 0, q(0.5), q(-0.2)); k.bone('head', 0, q(0.68), q(0.58), 'hips');
  k.lathe('hips', [[-0.74, 0], [-0.68, 0.15], [-0.46, 0.27], [-0.1, 0.26], [0.24, 0.29], [0.5, 0.27], [0.68, 0.17], [0.76, 0]].map(([z, r]) => [q(z), q(r)]), q(0.5), 0.95, 1, fur, belly, (z) => Math.max(0, z / s) * 0.16 * s + q(0.07 * Math.exp(-(((z / s - 0.3) / 0.2) ** 2))));   // high in the shoulder
  if (!spots) k.tint((x, y, z, c) => c.lerp(colA.set(dark), 0.75 * THREE.MathUtils.smoothstep(y / s - Math.max(0, z / s) * 0.16, 0.62, 0.76)));   // a dark back
  else { // rosettes laid flat on the hide: each point of a blot is put on the body's own surface, with a paler heart on the big ones
    const ST = [[-0.74, 0], [-0.68, 0.15], [-0.46, 0.27], [-0.1, 0.26], [0.24, 0.29], [0.5, 0.27], [0.68, 0.17], [0.76, 0]];
    const on = (z, a, off) => { let n = 1; while (n < ST.length - 1 && ST[n][0] < z) n++; const [z0, r0] = ST[n - 1], [z1, r1] = ST[n], r = r0 + (r1 - r0) * (z - z0) / (z1 - z0) + off;
      return [q(Math.cos(a) * r * 0.95), q(0.5 + Math.sin(a) * r + Math.max(0, z) * 0.16 + 0.07 * Math.exp(-(((z - 0.3) / 0.2) ** 2))), q(z)]; };
    const blot = (z, a, w, off, col, seed) => {
      const P = Array.from({ length: 9 }, (_, n) => { const t = -n / 9 * Math.PI * 2, r = w * (0.82 + 0.34 * Math.abs(Math.sin(n * 2.3 + seed))); return on(z + Math.cos(t) * r * 1.25, a + Math.sin(t) * r / 0.27, off); });
      const mid = on(z, a, off + 0.003), v = []; for (let n = 0; n < 9; n++) v.push(...mid, ...P[n], ...P[(n + 1) % 9]);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); k.put('hips', g, col);
    };
    for (let i = 0; i < 27; i++) {
      const row = i % 3, z = 0.46 - Math.floor(i / 3) * 0.125 - row * 0.04, side = i % 2 ? 1 : -1, a = Math.PI / 2 - side * [0.24, 0.72, 1.15][row] - 0.1 * Math.sin(i * 5.1), w = [0.05, 0.046, 0.034][row];
      for (const m of [1, -1]) { const aa = m > 0 ? a : Math.PI - a + 0.12; blot(z - (m < 0 ? 0.03 : 0), aa, w, 0.008, dark, i + m); if (row < 2) blot(z - (m < 0 ? 0.03 : 0), aa, w * 0.42, 0.012, fur, i); }
    }
  }
  k.ball('hips', 0, q(0.5), q(0.62), q(0.18), 1, 1.15, 0.7, belly);
  k.ball('head', 0, q(0.76), q(0.82), q(0.275), 1.08, 0.92, 0.95, fur, belly);
  k.ball('head', 0, q(0.67), q(1.06), q(0.145), 1.08, 0.8, 1.25, belly); k.ball('head', 0, q(0.725), q(1.23), q(0.048), 1.3, 0.85, 0.8, 0x2a1810);
  k.ball('head', 0, q(0.775), q(1.04), q(0.1), 0.85, 0.6, 1.6, fur); // the bridge of the nose
  for (const x of [-1, 1]) k.ball('head', q(x * 0.135), q(0.79), q(1.0), q(0.085), 0.9, 1.1, 0.6, dark); // dark round the eyes
  for (const x of [-1, 1]) {
    k.ball('head', q(x * 0.19), q(0.985), q(0.76), q(0.105 * ear), 0.95, 1.15, 0.45, fur, fur, -0.1, -x * 0.3); k.ball('head', q(x * 0.19), q(0.985), q(0.79), q(0.07 * ear), 0.95, 1.15, 0.4, 0xe8a6a0, 0xe8a6a0, -0.1, -x * 0.3); if (tuft) k.spike('head', [q(x * 0.21), q(1.05), q(0.75)], [q(x * 0.27), q(1.2), q(0.72)], q(0.035), dark, 5);
    k.spike('head', [q(x * 0.055), q(0.6), q(1.17)], [q(x * 0.05), q(0.5), q(1.18)], q(0.02), 0xfff8e6, 5);
  }
  for (const x of [-1, 1]) k.ruff('head', qq(0, 0.76, 0.9), [[qq(x * 0.25, 0.76, 0.82), qq(x * 0.37, 0.72, 0.6)], [qq(x * 0.21, 0.65, 0.84), qq(x * 0.32, 0.54, 0.66)]], q(0.1), fur, belly);
  eyes(k, 'head', { x: q(0.125), y: q(0.82), z: q(1.02), r: q(0.07), iris, brow: 0.8, skin: fur, out: 0.4, pupil: 0.5 });
  legs4(k, 'hips', { x: q(0.17), zf: q(0.42), zb: q(-0.5), y: q(0.4), r: q(0.082), col: fur, paw: dark, foot: 1.75 });
  let last = 'hips';
  for (let i = 0; i < 4; i++) {
    const z = -0.7 - i * 0.23, y = 0.5 + [0, 0.03, 0.0, 0.05][i], y1 = 0.5 + [0.03, 0, 0.05, 0.16][i]; last = k.bone(`tail${i}`, 0, q(y), q(z), last);
    const r = bushy ? [0.09, 0.15, 0.17, 0.12] : [0.075, 0.065, 0.06, 0.07], r1 = bushy ? [0.15, 0.17, 0.12, 0.03] : [0.065, 0.06, 0.07, 0.05];
    k.limb(last, [0, q(y), q(z)], [0, q(y1), q(z - 0.23)], q(r[i]), q(r1[i]), i === 3 ? dark : fur);
  }
  return k.done(m, { gait: 'trot', tails: 4, bob: 0.03 * s, big: true });
}

// ── snakes: a neat pile of coils and a swaying neck ──
function snake(m, { s, col, belly, band, iris, tall }) {
  const k = makeRig(), q = (v) => v * s;
  k.bone('hips', 0, 0.1 * s, 0);
  // each loop is one smooth ring, with a saddle painted over its back that narrows down the sides, edged in pale
  const cB = new THREE.Color(band), cE = new THREE.Color(belly);
  const coil = (R, y, r, turn = 0) => {
    const g = new THREE.TorusGeometry(q(R), q(r), 12, 56); g.rotateX(Math.PI / 2); g.translate(0, q(y), 0); k.put('hips', g, col, belly);
    k.tint((X, Y, Z, c) => {
      const up = THREE.MathUtils.clamp((Y / s - y) / r, -1, 1), out = (Math.hypot(X, Z) / s - R) / r, lie = Math.atan2(Math.max(0, -up) + 0.0001, 1) + Math.abs(out) * 0.5;
      const t = ((Math.atan2(Z, X) + turn) / (Math.PI * 2) + 1) * 6, d = Math.abs(t - Math.floor(t) - 0.5) + lie * 0.22;
      if (up > -0.45) c.lerp(d < 0.27 ? cB : cE, d < 0.27 ? 1 : d < 0.34 ? 0.6 : 0);
    });
  };
  coil(0.36, 0.13, 0.13); coil(0.25, 0.33, 0.125, 0.5); if (tall) coil(0.15, 0.52, 0.12, 1.1);
  const y0 = tall ? 0.6 : 0.4, top = tall ? 1.25 : 0.72; let last = 'hips', p = [0, y0, -0.05];
  for (let i = 0; i < 4; i++) { const u = (i + 1) / 4, n = [0, y0 + (top - y0) * u, -0.05 + Math.sin(u * Math.PI) * -0.13 + u * 0.22]; last = k.bone(`neck${i}`, 0, q(p[1]), q(p[2]), last); k.limb(last, p.map(q), n.map(q), q(0.125 - i * 0.008), q(0.117 - i * 0.008), i % 2 ? band : col, belly); p = n; }
  k.bone('head', 0, q(top), q(0.17), last);
  k.ball('head', 0, q(top + 0.06), q(0.3), q(0.2), 1.12, 0.72, 1.3, col, belly); k.ball('head', 0, q(top + 0.03), q(0.49), q(0.12), 1.15, 0.72, 1, col, belly);
  eyes(k, 'head', { x: q(0.135), y: q(top + 0.135), z: q(0.42), r: q(0.07), iris, brow: 0.7, skin: band, out: 0.5, pupil: 0.45 });
  k.bone('jaw', 0, q(top), q(0.58), 'head'); k.limb('jaw', [0, q(top), q(0.56)], [0, q(top - 0.02), q(0.74)], q(0.012), q(0.01), 0xd9482c); for (const x of [-1, 1]) k.limb('jaw', [0, q(top - 0.02), q(0.74)], [q(x * 0.04), q(top - 0.01), q(0.81)], q(0.01), q(0.005), 0xd9482c);
  if (tall) for (let i = 0; i < 5; i++) k.spike('head', [0, q(top + 0.19 - Math.abs(i - 1) * 0.02), q(0.36 - i * 0.07)], [0, q(top + 0.34 - i * 0.02), q(0.28 - i * 0.1)], q(0.04), 0xf2b233, 5);
  return k.done(m, { gait: 'sway', bob: 0 });
}

// ── walking wood: the rootling, old Gnarl and the bramble warden ──
function stump(m, { s, bark, light, leaf, iris, big = false, thorns = false }) {
  const k = makeRig(), q = (v) => v * s;
  k.bone('hips', 0, q(0.3), 0);
  const body = [[0.12, 0.3], [0.2, 0.31], [0.42, 0.27], [0.68, 0.26], [0.86, 0.29], [0.94, 0.24], [0.9, 0.12], [0.86, 0]];
  const g = new THREE.LatheGeometry([new THREE.Vector2(0.0001, 0.1), ...body.map(([y, r]) => new THREE.Vector2(Math.max(0.0001, r), y))], 40), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)), f = 1 + 0.07 * Math.sin(a * 5) + 0.04 * Math.sin(a * 9 + 2) + 0.035 * Math.sin(a * 16 + p.getY(i) * 5); p.setX(i, p.getX(i) * f); p.setZ(i, p.getZ(i) * f); }
  g.scale(s, s, s); g.computeVertexNormals(); k.put('hips', g, bark);
  // the bark is grooved, dark in the furrows, and mossy where rain sits
  const moss = new THREE.Color(thorns ? 0x4f7a34 : 0x86a845);
  k.tint((x, y, z, c) => { const a = Math.atan2(z, x), h = y / s; c.multiplyScalar(0.84 + 0.24 * Math.sin(a * 16 + h * 5) * (0.6 + 0.4 * Math.sin(a * 3))); if (h > 0.8 + 0.1 * Math.sin(a * 7) && h < 0.96) c.lerp(moss, 0.75); if (h < 0.24 + 0.05 * Math.sin(a * 5 + 1)) c.lerp(moss, 0.4); });
  k.ball('hips', 0, q(0.87), 0, q(0.2), 1, 0.22, 1, light);
  const face = 0.27; k.ball('hips', 0, q(0.52), q(face - 0.02), q(0.17), 1.25, 1.05, 0.35, light); // where the bark has worn away
  eyes(k, 'hips', { x: q(0.105), y: q(0.6), z: q(face + 0.015), r: q(0.078), iris, white: 0xfff4dc, brow: 0.7, skin: bark, out: 0.3 });
  k.ball('hips', 0, q(0.42), q(face + 0.035), q(0.055), 1.7, 0.6, 0.4, 0x2a1608); k.spike('hips', [0, q(0.51), q(face + 0.03)], [q(0.01), q(0.49), q(face + 0.15)], q(0.036), bark, 6);
  for (const x of [-1, 1]) {
    const a = k.bone(`wing${x}`, q(x * 0.27), q(0.58), 0, 'hips'); k.limb(a, [q(x * 0.25), q(0.58), 0], [q(x * 0.46), q(0.44), q(0.07)], q(0.06), q(0.045), bark); k.limb(a, [q(x * 0.46), q(0.44), q(0.07)], [q(x * 0.52), q(0.24), q(0.17)], q(0.045), q(0.055), bark);
    for (const u of [-1, 0, 1]) k.spike(a, [q(x * 0.52 + u * 0.03), q(0.24), q(0.17)], [q(x * 0.53 + u * 0.075), q(0.1), q(0.25)], q(0.026), light, 5);
    const f = k.bone(x < 0 ? 'fl' : 'fr', q(x * 0.15), q(0.2), 0, 'hips'); k.limb(f, [q(x * 0.15), q(0.2), 0], [q(x * 0.17), q(0.05), q(0.03)], q(0.09), q(0.08), bark); for (const u of [-1, 0, 1]) k.spike(f, [q(x * 0.17), q(0.05), q(0.03)], [q(x * 0.17 + u * 0.11), q(0.012), q(0.21 - Math.abs(u) * 0.04)], q(0.04), bark, 5);
    k.spike('hips', [q(x * 0.17), q(0.86), q(-0.04)], [q(x * 0.33), q(1.13), q(-0.09)], q(0.055), bark, 6); k.ball('hips', q(x * 0.35), q(1.14), q(-0.09), q(0.11), 1.1, 0.8, 1, leaf, 0x5f7a34);
  }
  k.limb('hips', [0, q(0.88), q(-0.03)], [q(0.03), q(1.08), q(-0.05)], q(0.018), q(0.014), 0x5f7a34); for (const x of [-1, 1]) k.ball('hips', q(0.03 + x * 0.08), q(1.11), q(-0.05), q(0.075), 1.25, 0.35, 0.7, 0x9ccc4a, 0x6f9a34, 0, x * 0.5); // a hopeful sprout
  if (big) for (let i = 0; i < 9; i++) { const a = i * 0.7; k.ball('hips', q(Math.cos(a) * 0.23), q(0.98 + (i % 3) * 0.05), q(Math.sin(a) * 0.2 - 0.07), q(0.13), 1, 0.85, 1, i % 2 ? leaf : 0x7f9f3c, 0x4a6a28); }
  if (thorns) for (let i = 0; i < 20; i++) { const a = i * 2.4, y = 0.3 + (i % 5) * 0.14; if (Math.sin(a) > 0.45 && y < 0.8) continue; k.spike('hips', [q(Math.cos(a) * 0.26), q(y), q(Math.sin(a) * 0.26)], [q(Math.cos(a) * 0.45), q(y + 0.1), q(Math.sin(a) * 0.45)], q(0.045), i % 2 ? 0xd9b878 : 0xb58a4c, 5); }
  return k.done(m, { gait: 'waddle', bob: 0.03 * s, big });
}

// ── the training dummy: straw, sacking and a stitched smile ──
function dummy(m) {
  const k = makeRig(), sack = 0xd9b47a, straw = 0xf0cc62;
  k.bone('hips', 0, 0.5, 0);
  k.limb('hips', [0, 0, 0], [0, 0.95, 0], 0.075, 0.06, 0x7a5230); k.limb('hips', [-0.62, 1.16, 0], [0.62, 1.16, 0], 0.045, 0.045, 0x7a5230);
  k.ball('hips', 0, 1.02, 0, 0.34, 1, 1.12, 0.92, sack, 0xb08a52); k.ball('hips', 0, 1.58, 0.03, 0.27, 1.05, 0.94, 0.95, sack, 0xb08a52);
  const t = new THREE.TorusGeometry(0.2, 0.035, 7, 16); t.rotateX(Math.PI / 2); t.translate(0, 1.36, 0.01); k.put('hips', t, 0xb8352c);
  for (const s of [-1, 1]) {
    k.spike('hips', [s * 0.15, 1.76, 0], [s * 0.23, 1.99, -0.02], 0.085, sack, 7);
    for (let i = 0; i < 5; i++) k.spike('hips', [s * 0.58, 1.16, 0], [s * 0.8, 1.16 + (i - 2) * 0.07, ((i * 7) % 5 - 2) * 0.04], 0.03, straw, 4);
    for (const r of [-0.75, 0.75]) { const b = new THREE.BoxGeometry(0.115, 0.026, 0.02); b.rotateZ(r); b.translate(s * 0.105, 1.63, 0.292); k.put('hips', b, 0x4a3018); }
  }
  for (let i = -2; i <= 2; i++) { const b = new THREE.BoxGeometry(0.055, 0.022, 0.02); b.rotateZ(i * 0.28); b.translate(i * 0.05, 1.475 + i * i * 0.008, 0.29 - i * i * 0.004); k.put('hips', b, 0x4a3018); }
  for (const [r, c] of [[0.19, 0xfff0d2], [0.13, 0xd9482c], [0.065, 0xfff0d2]]) { const d = new THREE.CylinderGeometry(r, r, 0.02, 18); d.rotateX(Math.PI / 2); d.translate(0, 1.04, 0.32 + (0.2 - r) * 0.09); k.put('hips', d, c); }
  for (let i = 0; i < 7; i++) { const a = i * 0.9; k.spike('hips', [Math.cos(a) * 0.12, 0.7, Math.sin(a) * 0.12], [Math.cos(a) * 0.24, 0.52, Math.sin(a) * 0.24], 0.04, straw, 4); }
  const out = k.done(m, { gait: 'none', bob: 0 }); out.stationary = true; return out;
}

// ── a squirrel the rot has eaten hollow: ribs with nothing behind them, one ragged ear, lamp eyes ──
function hollowed(m) {
  const k = makeRig(), fur = 0x7f9070, dk = 0x55644a, bone = 0xefe6c4, glow = 0xc8f06a;
  k.bone('hips', 0, 0.3, 0); k.bone('head', 0, 1.06, 0.03, 'hips');
  k.ball('hips', 0, 0.36, -0.02, 0.27, 1.02, 0.86, 1, fur, 0xb4bd98); k.ball('hips', 0, 0.94, 0, 0.21, 1.2, 0.62, 0.95, fur);
  k.limb('hips', [0, 0.45, -0.12], [0, 0.95, -0.1], 0.045, 0.04, dk);
  for (let j = 0; j < 3; j++) for (const x of [-1, 1]) { const y = 0.56 + j * 0.135, w = [0.2, 0.235, 0.21][j]; let p = [0, y + 0.03, -0.11]; for (let i = 1; i <= 4; i++) { const a = -Math.PI / 2 + (i / 4) * Math.PI * 0.86, n = [x * Math.cos(a) * w, y - Math.sin((i / 4) * Math.PI) * 0.02, Math.sin(a) * w * 0.85 + 0.02]; k.limb('hips', p, n, 0.027, 0.024, bone); p = n; } }
  k.ball('hips', 0, 0.71, -0.01, 0.055, 1, 1, 1, glow); // the last spark, where a heart was
  k.ball('head', 0, 1.27, 0.07, 0.265, 1.08, 0.92, 1, fur, 0xb4bd98); k.ball('head', 0, 1.19, 0.27, 0.115, 1.2, 0.8, 0.9, 0xb4bd98); k.ball('head', 0, 1.23, 0.37, 0.032, 1.3, 0.9, 0.8, 0x2a2c20);
  for (const s of [-1, 1]) k.spike('head', [s * 0.035, 1.14, 0.35], [s * 0.035, 1.06, 0.36], 0.02, 0xfff8e6, 5);
  k.spike('head', [-0.16, 1.42, 0.04], [-0.25, 1.72, 0], 0.09, fur, 7); k.spike('head', [0.16, 1.42, 0.04], [0.24, 1.58, 0], 0.09, fur, 5); k.spike('head', [0.19, 1.45, 0.02], [0.33, 1.6, -0.03], 0.045, dk, 4);
  eyes(k, 'head', { x: 0.115, y: 1.32, z: 0.275, r: 0.078, iris: glow, white: 0x2f3a28, brow: 0.45, skin: dk, pupil: 0.3 });
  for (const s of [-1, 1]) {
    const a = k.bone(`wing${s}`, s * 0.23, 0.95, 0, 'hips'); k.limb(a, [s * 0.23, 0.95, 0], [s * 0.35, 0.74, 0.09], 0.05, 0.042, fur); k.limb(a, [s * 0.35, 0.74, 0.09], [s * 0.3, 0.6, 0.27], 0.042, 0.05, dk); for (const u of [-1, 0, 1]) k.spike(a, [s * 0.3, 0.6, 0.27], [s * 0.3 + u * 0.05, 0.54, 0.38], 0.018, bone, 4);
    const f = k.bone(s < 0 ? 'fl' : 'fr', s * 0.14, 0.25, 0, 'hips'); k.limb(f, [s * 0.14, 0.25, 0], [s * 0.15, 0.06, 0.02], 0.08, 0.055, fur); k.ball(f, s * 0.15, 0.045, 0.08, 0.07, 0.9, 0.65, 1.7, dk);
  }
  let last = 'hips', p = [0, 0.38, -0.2]; const T = [[0, 0.6, -0.42], [0, 0.88, -0.54], [0, 1.17, -0.55], [0, 1.42, -0.44]];
  T.forEach((n, i) => { last = k.bone(`tail${i}`, ...p, last); k.limb(last, p, n, 0.035, 0.03, dk); k.ball(last, ...n, [0.14, 0.16, 0.15, 0.12][i], 0.75, 0.95, 0.95, i % 2 ? dk : fur, 0xb4bd98); p = n; }); // a plume with bites out of it
  return k.done(m, { gait: 'waddle', tails: 4, bob: 0.03 });
}

// ── the blight: a jolly horrible jelly, all mouth, dripping ──
function blight(m, { s, col, belly, dark, iris }) {
  const k = makeRig(), q = (v) => v * s;
  k.bone('hips', 0, q(0.1), 0); k.bone('head', 0, q(0.6), 0, 'hips');
  const g = new THREE.LatheGeometry([[0.0001, 0.02], [0.34, 0.02], [0.45, 0.1], [0.46, 0.24], [0.39, 0.42], [0.32, 0.6], [0.27, 0.76], [0.17, 0.9], [0.0001, 0.95]].map(([r, y]) => new THREE.Vector2(r, y)), 18), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i), a = Math.atan2(p.getZ(i), p.getX(i)), f = 1 + (y < 0.3 ? 0.09 * Math.sin(a * 6) * (1 - y / 0.3) : 0); p.setX(i, p.getX(i) * f); p.setZ(i, p.getZ(i) * f); }
  g.scale(s, s, s); g.computeVertexNormals(); k.put('hips', g, col, belly);
  k.ball('hips', 0, q(0.33), q(0.36), q(0.2), 1.35, 0.72, 0.42, 0x4a2430); k.ball('hips', 0, q(0.265), q(0.4), q(0.13), 1.2, 0.45, 0.42, 0xe0707a); // mouth and tongue
  for (const [x, y, d] of [[-0.15, 0.44, -1], [0.15, 0.44, -1], [0, 0.465, -1], [-0.08, 0.215, 1], [0.1, 0.215, 1]]) k.spike('hips', [q(x), q(y), q(0.43 - Math.abs(x) * 0.25)], [q(x), q(y + d * 0.085), q(0.45 - Math.abs(x) * 0.25)], q(0.034), 0xfff8e6, 5);
  eyes(k, 'head', { x: q(0.13), y: q(0.66), z: q(0.245), r: q(0.095), iris, brow: 0.35, skin: dark });
  k.limb('head', [q(0.02), q(0.92), 0], [q(0.05), q(1.05), q(0.02)], q(0.024), q(0.018), dark); k.ball('head', q(0.055), q(1.08), q(0.02), q(0.065), 1, 1, 1, belly); // a lure of its own slime
  for (const [x, y, z, r] of [[-0.31, 0.5, -0.14, 0.09], [0.33, 0.44, -0.1, 0.075], [0.1, 0.78, -0.2, 0.08], [-0.14, 0.62, -0.29, 0.1], [0.2, 0.3, -0.39, 0.09]]) { k.ball('hips', q(x), q(y), q(z), q(r), 1, 0.85, 1, dark); k.ball('hips', q(x * 1.12), q(y + 0.02), q(z * 1.12), q(r * 0.55), 1, 1, 1, belly); }
  for (let i = 0; i < 5; i++) { const a = i * 1.26 + 0.35; k.ball('hips', q(Math.cos(a) * 0.47), q(0.06), q(Math.sin(a) * 0.47), q(0.1), 1.1, 0.6, 1.1, col, belly); }
  return k.done(m, { gait: 'hop', bob: 0.1 * s });
}

// ── a mushroom that casts: a cap like a hat pulled down over a worried face ──
function gravecap(m) {
  const k = makeRig(), cap = 0x9a5a8a, stalk = 0xf0e2c0, spot = 0xfff4dc;
  k.bone('hips', 0, 0.22, 0); k.bone('head', 0, 0.82, 0, 'hips');
  const lathe = (b, pts, a, c) => { const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 18); g.computeVertexNormals(); k.put(b, g, a, c); };
  lathe('hips', [[0.0001, 0.12], [0.22, 0.13], [0.29, 0.24], [0.28, 0.42], [0.22, 0.62], [0.19, 0.86]], stalk);
  lathe('head', [[0.16, 0.84], [0.44, 0.8], [0.575, 0.79]], 0xd9b0b8, 0xd9b0b8);
  lathe('head', [[0.575, 0.79], [0.6, 0.86], [0.54, 1.04], [0.4, 1.22], [0.21, 1.34], [0.0001, 1.38]], cap);
  for (const [a, r, y, z] of [[1.2, 0.5, 1.06, 0.1], [2.2, 0.36, 1.23, 0.085], [0.1, 0.42, 1.18, 0.09], [3.4, 0.5, 1.06, 0.1], [4.4, 0.4, 1.2, 0.09], [5.4, 0.52, 1.03, 0.1], [1.7, 0.12, 1.355, 0.075]]) k.ball('head', Math.cos(a) * r, y, Math.sin(a) * r, z, 1, 0.45, 1, spot, spot, Math.sin(a) * 0.7 * (r > 0.2 ? 1 : 0), -Math.cos(a) * 0.7 * (r > 0.2 ? 1 : 0));
  const t = new THREE.TorusGeometry(0.21, 0.05, 7, 16); t.rotateX(Math.PI / 2); t.scale(1, 0.8, 1); t.translate(0, 0.7, 0); k.put('hips', t, 0xe0c8a0);
  eyes(k, 'hips', { x: 0.115, y: 0.52, z: 0.22, r: 0.08, iris: 0x8cc152, brow: 0.45, skin: 0xd8c090 });
  k.ball('hips', 0, 0.37, 0.275, 0.05, 1.1, 0.85, 0.5, 0x4a2430); for (const s of [-1, 1]) k.ball('hips', s * 0.185, 0.4, 0.21, 0.045, 1, 0.65, 0.5, 0xe8a6a0);
  for (const s of [-1, 1]) { const a = k.bone(`wing${s}`, s * 0.24, 0.5, 0.02, 'hips'); k.limb(a, [s * 0.24, 0.5, 0.02], [s * 0.4, 0.38, 0.12], 0.05, 0.055, stalk); const f = k.bone(s < 0 ? 'fl' : 'fr', s * 0.13, 0.2, 0, 'hips'); k.limb(f, [s * 0.13, 0.2, 0], [s * 0.15, 0.06, 0.02], 0.085, 0.075, 0x8a6a48); k.ball(f, s * 0.155, 0.05, 0.08, 0.085, 0.95, 0.6, 1.5, 0x8a6a48); }
  for (let i = 0; i < 2; i++) { const x = i ? -0.3 : 0.27, z = i ? -0.12 : -0.2; k.limb('hips', [x * 0.6, 0.16, z * 0.6], [x, 0.3, z], 0.035, 0.03, stalk); k.ball('hips', x, 0.32, z, 0.09, 1, 0.6, 1, cap); } // two little ones riding along
  return k.done(m, { gait: 'waddle', bob: 0.035 });
}

// ── a root that reared up: wooden rings, a fringe of rootlets, a beetled wooden face ──
function rootwyrm(m) {
  const k = makeRig(), a1 = 0x9a6a3e, a2 = 0x7a5030, belly = 0xe0bd84, bark = 0x553820;
  k.bone('hips', 0, 0.2, -0.45); let last = 'hips';
  for (let i = 0; i < 5; i++) { const a = i * 1.26 + 0.3; k.spike('hips', [0, 0.22, -0.45], [Math.cos(a) * 0.55, 0.02, -0.45 + Math.sin(a) * 0.45], 0.1, bark, 6); }
  const P = (t) => [0, 0.16 + 1.42 * t, -0.5 + 0.98 * Math.sin(t * 2.45)];
  for (let i = 0; i < 9; i++) {
    const t = i / 8, c = P(t), r = 0.13 + 0.15 * Math.sin(t * Math.PI * 0.85); if (i % 2 === 0 && i > 0) last = k.bone(`neck${i / 2 - 1}`, ...c, last);
    k.ball(last, ...c, r, 1.05, 0.72, 1, i % 2 ? a2 : a1, i % 2 ? a2 : a1); k.ball(last, 0, c[1] - 0.01, c[2] + r * 0.35, r * 0.82, 0.8, 0.72, 0.9, belly);
    if (i && i < 8) for (const s of [-1, 1]) { k.spike(last, [s * r * 0.8, c[1], c[2]], [s * (r + 0.17), c[1] - 0.1, c[2] + 0.1], 0.045, bark, 5); }
  }
  k.bone('head', 0, 1.62, 0.22, last); k.ball('head', 0, 1.74, 0.3, 0.3, 1.1, 0.8, 1.15, a1, belly); k.ball('head', 0, 1.66, 0.55, 0.19, 1.15, 0.7, 1, belly);
  for (const s of [-1, 1]) { k.spike('head', [s * 0.13, 1.6, 0.66], [s * 0.04, 1.44, 0.74], 0.045, 0xfff0d2, 6); k.limb('head', [s * 0.16, 1.93, 0.22], [s * 0.3, 2.12, 0.08], 0.05, 0.03, bark); k.ball('head', s * 0.32, 2.14, 0.07, 0.085, 1.2, 0.7, 1, 0x8cb84a, 0x5f7a34); }
  eyes(k, 'head', { x: 0.155, y: 1.82, z: 0.53, r: 0.1, iris: 0xffb020, brow: 0.75, skin: a2, out: 0.4 });
  return k.done(m, { gait: 'sway', bob: 0 });
}

// ── the Heart of the Hollowing: two great lobes on six roots, with a sleepy, furious face ──
function heartBoss(m) {
  const k = makeRig(), s = 1.4, q = (v) => v * s, h1 = 0x9a2f48, h2 = 0x6b1f38, root = 0x5a3c2a, glow = 0x9cf05a;
  k.bone('hips', 0, q(1.4), 0);
  for (const x of [-1, 1]) k.ball('hips', q(x * 0.3), q(1.82), 0, q(0.47), 0.95, 1.06, 0.88, h1, h2, 0, x * 0.35);
  const g = new THREE.LatheGeometry([[0.0001, 0.72], [0.12, 0.8], [0.36, 1.12], [0.58, 1.48], [0.66, 1.74], [0.5, 1.98], [0.0001, 2.02]].map(([r, y]) => new THREE.Vector2(r, y)), 18); g.scale(s, s, s * 0.74); g.computeVertexNormals(); k.put('hips', g, h1, h2);
  k.limb('hips', [q(-0.12), q(2.1), q(-0.05)], [q(-0.22), q(2.46), q(-0.12)], q(0.12), q(0.1), h2); k.limb('hips', [q(0.16), q(2.1), q(-0.05)], [q(0.34), q(2.36), q(-0.05)], q(0.1), q(0.075), 0x5a6a8a);
  eyes(k, 'hips', { x: q(0.22), y: q(1.72), z: q(0.42), r: q(0.135), iris: glow, brow: 0.8, skin: h2 });
  k.ball('hips', 0, q(1.36), q(0.38), q(0.16), 1.35, 0.6, 0.45, 0x2a0c18); for (const x of [-0.12, 0, 0.12]) k.spike('hips', [q(x), q(1.44), q(0.44)], [q(x), q(1.33), q(0.47)], q(0.035), 0xfff0d2, 5);
  for (const [a, b, c] of [[[-0.5, 1.95, 0.24], [-0.38, 1.62, 0.42], [-0.44, 1.38, 0.3]], [[0.55, 1.9, 0.2], [0.44, 1.55, 0.36], [0.36, 1.24, 0.3]], [[0.0, 1.98, 0.4], [0.03, 1.86, 0.44], [-0.02, 1.62, 0.48]]]) { k.limb('hips', a.map(q), b.map(q), q(0.03), q(0.035), glow); k.limb('hips', b.map(q), c.map(q), q(0.035), q(0.015), glow); }
  for (const x of [-1, 1]) for (let i = 0; i < 3; i++) { const an = 0.75 - i * 0.75, dx = Math.cos(an) * x, dz = Math.sin(an), n = k.bone(`leg${x}${i}`, q(dx * 0.22), q(1.1), q(dz * 0.18), 'hips'), kn = [q(dx * 0.72), q(1.14), q(dz * 0.66)], f = [q(dx * 0.86), q(0.03), q(dz * 0.86)]; k.limb(n, [q(dx * 0.2), q(1.02), q(dz * 0.16)], kn, q(0.09), q(0.085), root); k.limb(n, kn, f, q(0.085), q(0.03), root); k.ball(n, kn[0], kn[1] + q(0.05), kn[2], q(0.09), 1, 0.6, 1, 0x7f9f3c); }
  return k.done(m, { gait: 'six', bob: 0.04 });
}

// ── the Heartrot: a crown of roots closed round one red, beating core with an eye in it ──
function heartrot(m) {
  const k = makeRig(), s = 1.45, q = (v) => v * s, wood = 0x5f4030, light = 0x8a6040, red = 0xe0432c;
  k.bone('hips', 0, q(0.6), 0); k.bone('head', 0, q(1.5), 0, 'hips');
  const g = new THREE.LatheGeometry([[0.0001, 0.05], [0.85, 0.05], [0.7, 0.3], [0.46, 0.62], [0.42, 0.9], [0.6, 1.14], [0.5, 1.2], [0.0001, 1.14]].map(([r, y]) => new THREE.Vector2(r, y)), 20), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)), f = 1 + 0.1 * Math.sin(a * 7); p.setX(i, p.getX(i) * f); p.setZ(i, p.getZ(i) * f); } g.scale(s, s, s); g.computeVertexNormals(); k.put('hips', g, wood);
  k.ball('head', 0, q(1.62), 0, q(0.53), 1, 1.04, 1, red, 0xa8281c); k.ball('head', 0, q(1.62), 0, q(0.4), 1.36, 0.16, 1.36, 0xffa04a);
  eyes(k, 'head', { x: q(0.2), y: q(1.68), z: q(0.45), r: q(0.155), iris: 0xffd24a, brow: 0.9, skin: 0x8f2418 });
  k.ball('head', 0, q(1.36), q(0.44), q(0.13), 1.5, 0.55, 0.5, 0x3a0c0a); for (const x of [-0.1, 0, 0.1]) k.spike('head', [q(x), q(1.42), q(0.5)], [q(x), q(1.33), q(0.52)], q(0.03), 0xfff0d2, 5);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + Math.PI / 6; if (Math.abs(a - Math.PI / 2) < 0.4) continue; const c = Math.cos(a), z = Math.sin(a); k.limb('hips', [q(c * 0.5), q(1.05), q(z * 0.5)], [q(c * 0.92), q(1.85), q(z * 0.92)], q(0.15), q(0.11), wood); k.limb('hips', [q(c * 0.92), q(1.85), q(z * 0.92)], [q(c * 0.78), q(2.5), q(z * 0.78)], q(0.11), q(0.075), wood); k.spike('hips', [q(c * 0.78), q(2.48), q(z * 0.78)], [q(c * 0.42), q(2.98), q(z * 0.42)], q(0.085), light, 6); k.ball('hips', q(c * 0.96), q(1.88), q(z * 0.96), q(0.13), 1, 0.6, 1, 0x8f9f3c, 0x5f6a2a); }
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.2, c = Math.cos(a), z = Math.sin(a); k.limb('hips', [q(c * 0.5), q(0.3), q(z * 0.5)], [q(c * 1.02), q(0.2), q(z * 1.02)], q(0.17), q(0.11), i % 2 ? wood : light); k.spike('hips', [q(c * 1.0), q(0.2), q(z * 1.0)], [q(c * 1.48), q(0.02), q(z * 1.48)], q(0.115), i % 2 ? wood : light, 6); }
  return k.done(m, { gait: 'none', bob: 0, pulse: true });
}

// ── Flintmaw: a badger made of the mountain, all lower jaw ──
function flintmaw(m) {
  const k = makeRig(), s = 1.9, q = (v) => v * s, st = 0x8a7468, dk = 0x5f4c46, pale = 0xf0dfc0, ice = 0x8fe4ec;
  k.bone('hips', 0, q(0.5), q(-0.1)); k.bone('head', 0, q(0.56), q(0.34), 'hips'); k.bone('jaw', 0, q(0.44), q(0.38), 'head');
  k.ball('hips', 0, q(0.53), q(-0.16), q(0.42), 1.05, 0.86, 1.18, st, dk);
  for (let i = 0; i < 12; i++) { const z = 0.16 - Math.floor(i / 3) * 0.2, x = (i % 3 - 1) * 0.24, y = 0.84 - Math.abs(x) * 0.42 - Math.abs(z + 0.14) * 0.22; k.spike('hips', [q(x), q(y - 0.08), q(z)], [q(x * 1.7), q(y + (i % 3 === 1 ? 0.24 : 0.13)), q(z - 0.13)], q(0.115), i % 3 === 1 ? pale : (i % 2 ? dk : 0xa89080), 5); }
  k.ball('head', 0, q(0.66), q(0.52), q(0.33), 1.16, 0.7, 1.02, st, dk); k.ball('head', 0, q(0.73), q(0.55), q(0.2), 0.62, 0.72, 1.62, pale); k.ball('head', 0, q(0.7), q(0.865), q(0.055), 1.4, 0.9, 0.8, 0x2a2c38);
  k.ball('jaw', 0, q(0.4), q(0.56), q(0.34), 1.24, 0.48, 1.12, dk, pale); k.ball('jaw', 0, q(0.47), q(0.58), q(0.29), 1.18, 0.34, 1.08, 0x8f3a40);
  for (let i = -2; i <= 2; i++) { const x = i * 0.135, z = 0.9 - i * i * 0.045; k.spike('jaw', [q(x), q(0.46), q(z)], [q(x), q(Math.abs(i) === 2 ? 0.75 : 0.59), q(z + 0.02)], q(Math.abs(i) === 2 ? 0.06 : 0.045), 0xfff4dc, 5); if (i % 2) k.spike('head', [q(x), q(0.55), q(z - 0.05)], [q(x), q(0.44), q(z - 0.03)], q(0.04), 0xfff4dc, 5); }
  eyes(k, 'head', { x: q(0.2), y: q(0.785), z: q(0.735), r: q(0.077), iris: ice, brow: 0.95, skin: dk, out: 0.4 });
  for (const x of [-1, 1]) k.ball('head', q(x * 0.31), q(0.86), q(0.38), q(0.1), 1, 1, 0.5, st, dk);
  legs4(k, 'hips', { x: q(0.31), zf: q(0.14), zb: q(-0.46), y: q(0.34), r: q(0.105), col: dk, paw: st });
  return k.done(m, { gait: 'trot', bob: 0.05, big: true, jaw: true });
}

// ── the Marrowmother: a bone-pale spider with her brood asleep on her back ──
function marrowmother(m) {
  const k = makeRig(), s = 1.75, q = (v) => v * s, bone = 0xf2e8d0, sh = 0xc0ae90, ice = 0x5fd8e0;
  k.bone('hips', 0, q(0.75), 0); k.bone('head', 0, q(0.74), q(0.42), 'hips'); k.bone('tail0', 0, q(0.85), q(-0.12), 'hips');
  for (let i = 0; i < 5; i++) k.ball('tail0', 0, q([0.82, 0.88, 0.92, 0.88, 0.78][i]), q(0.12 - i * 0.2), q([0.34, 0.44, 0.48, 0.42, 0.28][i]), 1.05, 0.98, 0.5, i % 2 ? sh : bone, 0xb89aa0);
  for (const [x, y, z] of [[-0.24, 1.3, -0.16], [0.2, 1.33, -0.3], [-0.05, 1.36, -0.04], [0.02, 1.32, -0.52]]) { k.ball('tail0', q(x), q(y), q(z), q(0.13), 1.05, 0.9, 1.2, 0xfff6e2, sh); for (const e of [-1, 1]) k.ball('tail0', q(x + e * 0.045), q(y + 0.035), q(z + 0.14), q(0.024), 1, 0.5, 0.6, 0x2a2c38); }
  k.ball('head', 0, q(0.76), q(0.55), q(0.3), 1.1, 0.95, 0.95, bone, sh);
  for (const [a, b] of [[[-0.12, 1.0, 0.55], [-0.3, 1.24, 0.5]], [[0.12, 1.0, 0.55], [0.3, 1.24, 0.5]], [[0, 1.02, 0.54], [0, 1.32, 0.48]]]) k.spike('head', a.map(q), b.map(q), q(0.06), ice, 5);
  eyes(k, 'head', { x: q(0.13), y: q(0.82), z: q(0.785), r: q(0.092), iris: ice, brow: 0.55, skin: sh });
  for (const x of [-1, 1]) { k.ball('head', q(x * 0.245), q(0.91), q(0.71), q(0.036), 1, 1, 0.8, 0x2a2c38); k.spike('head', [q(x * 0.08), q(0.6), q(0.78)], [q(x * 0.04), q(0.42), q(0.86)], q(0.045), sh, 6);
    for (let i = 0; i < 4; i++) { const a = 0.72 - i * 0.52, dx = Math.cos(a) * x, dz = Math.sin(a), n = k.bone(`leg${x}${i}`, q(dx * 0.25), q(0.7), q(0.1 + dz * 0.2), 'hips'), kn = [q(dx * 0.6), q(1.02), q(0.05 + dz * 0.62)], ft = [q(dx * 0.86), q(0.02), q(0.05 + dz * 0.95)]; k.limb(n, [q(dx * 0.2), q(0.7), q(0.1 + dz * 0.18)], kn, q(0.055), q(0.065), bone); k.limb(n, kn, ft, q(0.06), q(0.02), i % 2 ? sh : bone); } }
  return k.done(m, { gait: 'spider', bob: 0.03 });
}

// ── the Palewatch: a stone candle with one eye that never shuts for long ──
function palewatch(m) {
  const k = makeRig(), st = 0xe0d6c0, sh = 0xa89c8c, ice = 0x5fd8e0;
  k.bone('hips', 0, 0.2, 0); k.bone('head', 0, 1.2, 0, 'hips');
  const g = new THREE.LatheGeometry([[0.0001, 0], [0.42, 0], [0.38, 0.12], [0.27, 0.2], [0.21, 0.5], [0.2, 0.85], [0.27, 0.99], [0.24, 1.06], [0.0001, 1.06]].map(([r, y]) => new THREE.Vector2(r, y)), 10); k.put('hips', g, st, sh);
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + 0.5; k.spike('hips', [Math.cos(a) * 0.32, 0.06, Math.sin(a) * 0.32], [Math.cos(a) * 0.5, 0.26 + (i % 2) * 0.12, Math.sin(a) * 0.5], 0.09, i % 2 ? ice : sh, 5); k.spike('hips', [Math.cos(a) * 0.2, 0.9, Math.sin(a) * 0.2], [Math.cos(a) * 0.46, 1.06, Math.sin(a) * 0.46], 0.065, sh, 5); }
  k.ball('head', 0, 1.3, 0, 0.3, 1.05, 1, 1, st, sh);
  k.bone('eye1', 0, 1.32, 0.22, 'head'); const e = (r, z, c, sy = 1) => { const b = new THREE.SphereGeometry(r, 14, 10); b.scale(1, sy, 0.45); b.translate(0, 1.32, z); k.put('eye1', b, c); };
  e(0.2, 0.23, 0xfffdf4); e(0.14, 0.29, ice); e(0.075, 0.335, 0x14202a, 1.35); const h = new THREE.SphereGeometry(0.032, 7, 5); h.translate(0.055, 1.39, 0.36); k.put('eye1', h, 0xffffff);
  const b = new THREE.SphereGeometry(0.235, 14, 6, 0, Math.PI * 2, 0, Math.PI * 0.34); b.scale(1, 1.02, 0.7); b.translate(0, 1.325, 0.2); k.put('head', b, sh);
  for (let i = -2; i <= 2; i++) k.spike('head', [i * 0.1, 1.53 - Math.abs(i) * 0.05, -0.02], [i * 0.17, 1.78 - Math.abs(i) * 0.09, -0.06], 0.055, i % 2 ? st : ice, 5);
  const out = k.done(m, { gait: 'none', bob: 0 }); out.stationary = true; return out;
}

const KINDS = {
  dummy, dungbeetle: beetle, thornling, toadking: toad, bat, moonowl: owl,
  hollowed, gravecap, rootwyrm, heartofhollowing: heartBoss, heartrot, flintmaw, marrowmother, palewatch,
  blightspawn: (m) => blight(m, { s: 0.95, col: 0xa8cc4a, belly: 0xe4f59a, dark: 0x6f8f34, iris: 0xe0862c }),
  blightling: (m) => blight(m, { s: 0.56, col: 0xc8e070, belly: 0xf4ffc0, dark: 0x8fae48, iris: 0xd9482c }),
  fieldmouse: (m) => rodent(m, { s: 0.76, fur: 0xb8763e, belly: 0xfff0d2, iris: 0x7a4a24, brow: 0.25, ear: 1.25, long: 0.86, girth: 1.06 }),
  rat: (m) => rodent(m, { s: 0.96, fur: 0x9a8c98, belly: 0xffeedd, iris: 0xe0862c, ear: 0.78, long: 1.3, girth: 0.9, snout: 0.07, back: 0x453b52 }),
  thornbeast: (m) => rodent(m, { s: 1.5, fur: 0x6b5a44, belly: 0xe8cfa0, iris: 0xd9482c, thorns: true, brow: 0.8, ear: 0.7, girth: 1.08, hump: 0.13, snout: 0.03, back: 0x43382a }),
  ratking: (m) => rodent(m, { s: 2, fur: 0x7d7689, belly: 0xcfc6c8, iris: 0xd9482c, crown: true, brow: 0.8, ear: 0.85, girth: 1.22, long: 1.05, hump: 0.05, back: 0x575066 }),
  spider: (m) => spider(m, { fur: 0x5a4668, belly: 0x8a7494, mark: 0xe0862c }),
  spiderling: (m) => spider(m, { s: 0.58, fur: 0x7a6488, belly: 0xb09aba, mark: 0xf2c14e, iris: 0xe0862c }),
  broodspider: (m) => spider(m, { s: 1.3, fur: 0x5e3f62, belly: 0x8f6a8e, mark: 0xe8a6a0, sacs: 3 }),
  broodmother: (m) => spider(m, { s: 2.3, fur: 0x54375c, belly: 0x8a6488, mark: 0xd94a5a, sacs: 6 }),
  gloomcrawler: (m) => spider(m, { s: 1.3, fur: 0x3b3a5a, belly: 0x5c5c86, mark: 0x8f7ae0, iris: 0xc8a8ff, glow: true }),
  shrike: (m) => bird(m, { s: 1.02, plump: 1.18, long: 0.86, hs: 1.12, face: [1.08, 0.86, 1.06], neck: [-0.02, 0], ruff: [0x9aa9b8, 0.25], bill: [0.24, 0.115], hook: 0.07, span: 0.8, tail: [0.42, 0.1, 0.09, 0], back: 0xb0653c, breast: 0xfff2da, head: 0x9aa9b8, wing: 0x8a4c30, tip: 0x3a2c2c, mask: 0x2b2f3a, beak: 0x3a3a44, iris: 0xd9482c, beat: 9 }),
  magpie: (m) => bird(m, { s: 1.5, plump: 0.9, long: 1.05, hs: 0.86, neck: [0.05, 0.05], bill: [0.4, 0.075], hook: 0, tail: [0.5, 0.13, 0.07, 0.62], back: 0x2c3350, breast: 0xf8f4ea, wing: 0x35508a, tip: 0x232a44, beak: 0x4a4a55, iris: 0xf2c14e, beat: 7.5 }),
  thornbeak: (m) => bird(m, { s: 1.9, plump: 0.86, long: 1.12, hs: 0.9, face: [0.92, 0.9, 1.16], neck: [0.13, 0.13], bill: [0.72, 0.1], hook: 0, tail: [0.4, 0.12, 0.13, 0], back: 0x8f9caa, breast: 0xf2eadb, wing: 0x64748a, tip: 0x3a4658, mask: 0x272a33, crest: 0x4d7a38, beak: 0x2f2c2a, iris: 0xf2b233, beat: 6 }),
  skyreaver: (m) => bird(m, { s: 2.3, plump: 0.92, long: 1.1, hs: 0.88, face: [1.04, 0.82, 1.18], neck: [0, 0.08], bill: [0.32, 0.11], tail: [0.72, 0.12, 0.12, -0.42], hand: 1.22, back: 0xa8562c, breast: 0xf6e0bc, head: 0x8a4424, wing: 0x8f4a28, tip: 0x5a2e1c, span: 1.4, beak: 0xf2b233, iris: 0xffd24a, hook: 0.07, crest: 0xc8482a, beat: 3.6 }),
  condor: (m) => bird(m, { s: 1.9, plump: 1.14, long: 0.92, neck: [-0.05, 0.38], hs: 0.9, face: [0.94, 0.92, 1.14], ruff: [0xf2e6cc, 0.29], comb: 0xc8604e, bill: [0.36, 0.115], tail: [0.34, 0.14, 0.2, 0], back: 0x3d3a40, breast: 0x5a545a, wing: 0x35323a, tip: 0xc9c2b4, span: 1.45, bald: 0xe0a090, beak: 0xe8d8b0, hook: 0.07, iris: 0xd9482c, beat: 3.4 }),
  stormcrown: (m) => bird(m, { s: 2.6, plump: 1.24, hs: 1.02, face: [1.08, 0.88, 1.1], neck: [0.12, 0.05], crown: 2.1, bill: [0.36, 0.14], tail: [0.62, 0.19, 0.2, 0], back: 0x7a5a2c, breast: 0xc9a060, head: 0x6b4a24, nape: 0xf2c14e, wing: 0x6b4c28, tip: 0x3f2c18, span: 1.55, beak: 0xffcf4a, hook: 0.08, iris: 0xffb020, crest: 0xffd24a, beat: 3.1 }),
  stonewing: (m) => bird(m, { s: 1.5, plump: 0.8, long: 1.1, hs: 0.84, face: [1, 0.86, 1.12], bill: [0.24, 0.08], tail: [0.4, 0.09, 0.13, -0.5], hand: 1.3, back: 0xa8bccb, breast: 0xf0f4f2, wing: 0x86a0b4, tip: 0x5a7288, beak: 0x4a4f58, iris: 0x5fd8e0, beat: 5.5, stone: true, hook: 0.03 }),
  peckwarden: (m) => upright(m, { s: 1.15, back: 0x33384c, breast: 0xf8f0de, crest: 0xe0392c, beak: 0xe8d0a0, iris: 0xf2c14e }),
  graveclaw: (m) => upright(m, { s: 2.1, back: 0x4a4450, breast: 0x9a9098, crest: 0x8fe4ec, cowl: 0x5a5262, beak: 0xe8dcc0, iris: 0x5fd8e0, shards: true }),
  hornet: (m) => bee(m, { s: 1.05, gold: 0xf2b233, dark: 0x4a3420, fuzz: 0xf8dc92, iris: 0xd9482c }),
  waxborn: (m) => bee(m, { s: 0.92, gold: 0xf5c65a, dark: 0xd98f2a, fuzz: 0xfff0c0, iris: 0x7a4a24, sting: false, wax: true, fly: false }),
  waxenqueen: (m) => bee(m, { s: 2.6, gold: 0xf2b233, dark: 0xb5662a, fuzz: 0xfff0c0, iris: 0xd9482c, wax: true, fly: false, queen: true }),
  rotgrub: (m) => grub(m, { s: 1, col: 0xd6d98a, col2: 0xbfc870, belly: 0xf4f0c4, headC: 0xa8763c, iris: 0x8cc152 }),
  marrowgrub: (m) => grub(m, { s: 1.35, col: 0xe8dcc0, col2: 0xb4ccd4, belly: 0xfff6e2, headC: 0x7f8fa4, iris: 0x5fd8e0, plates: true }),
  sable: (m) => hunter(m, { s: 1.7, fur: 0x5f4030, belly: 0xf0d8a8, dark: 0x38241a, iris: 0xffc040, bushy: true, ear: 1, tuft: false }),
  longshadow: (m) => hunter(m, { s: 2, fur: 0xd09a58, belly: 0xfaecd0, dark: 0x6b4424, iris: 0xc8d83a, bushy: false, ear: 0.9, tuft: false, spots: true }),
  coilrun: (m) => snake(m, { s: 0.95, col: 0x9a7a3c, belly: 0xf0dca0, band: 0x5f4a28, iris: 0xf2b233, tall: false }),
  coilmother: (m) => snake(m, { s: 2.1, col: 0x6f7a3c, belly: 0xe8d898, band: 0x47562a, iris: 0xffb020, tall: true }),
  rootling: (m) => stump(m, { s: 0.98, bark: 0xc9b08a, light: 0xf6e4c0, leaf: 0x9ccc4a, iris: 0x5fae3f }),
  gnarl: (m) => stump(m, { s: 3, bark: 0x6b4e36, light: 0xc9a470, leaf: 0xd98f2a, iris: 0x7ae05a, big: true }),
  bramblewarden: (m) => stump(m, { s: 2.6, bark: 0x5f6a3a, light: 0xb0a868, leaf: 0x4f7a34, iris: 0xff7a34, big: true, thorns: true }),
};
export const CREATURE_KINDS = Object.freeze(Object.keys(KINDS));
// The parts are modelled once a kind; every creature after the first shares them and gets its own bones.
const models = new Map();
export function makeCreature(type, material) {
  if (!Object.hasOwn(KINDS, type)) return null;
  let m = models.get(type); if (!m) models.set(type, m = KINDS[type](material));
  const root = m.body.skeleton.bones[0].clone(true), byName = {}; root.traverse((b) => { byName[b.name] = b; });
  const mesh = new THREE.SkinnedMesh(m.body.geometry, material); mesh.castShadow = true; mesh.add(root); mesh.boundingSphere = m.body.boundingSphere;
  mesh.bind(new THREE.Skeleton(m.body.skeleton.bones.map((b) => byName[b.name]), m.body.skeleton.boneInverses), mesh.matrixWorld);
  mesh.raycast = pickSphere;
  const group = new THREE.Group(); group.add(mesh); delete byName.root;
  const out = { group, body: mesh, flying: m.flying, rig: { ...m.rig, at: byName, blink: 1 + Math.random() * 4, t: Math.random() * 10 } };
  if (m.stationary) out.stationary = true;
  return out;
}
// the pointer meets a round target, not a thousand jointed triangles
const ball = new THREE.Sphere(), hitAt = new THREE.Vector3();
function pickSphere(ray, hits) {
  ball.copy(this.boundingSphere).applyMatrix4(this.matrixWorld); ball.radius *= 0.55;
  if (!ray.ray.intersectSphere(ball, hitAt)) return;
  const distance = ray.ray.origin.distanceTo(hitAt); if (distance >= ray.near && distance <= ray.far) hits.push({ distance, point: hitAt.clone(), object: this });
}

// ── motion ──
// st: { speed 0..1 how fast it is really going, phase the walk clock main.js already keeps, hit 0..1, lunge 0..1 }
const DIAG = { fl: 0, br: 0, fr: Math.PI, bl: Math.PI };
const TUCK = { wing: 0.62, tip: 1.05 };   // how far back each half of the wing folds, radians
export function tickCreature(entity, st, dt) {
  const r = entity.rig; if (!r) return;
  const at = r.at, go = Math.min(1, st.speed || 0), ph = st.phase || 0, L = st.lunge || 0, H = st.hit || 0;
  r.t += dt; const t = r.t, big = r.big ? 0.75 : 1;
  const hips = at.hips, head = at.head;
  hips.rotation.set(0, 0, 0); hips.position.copy(hips.userData.rest);
  const breath = Math.sin(t * 2.2) * 0.018 * (1 - go * 0.6);
  hips.scale.set(1 + breath, 1 - breath, 1 + breath);
  if (head) {
    head.rotation.set(Math.sin(t * 1.3) * 0.05 - L * 0.35 + H * 0.5, Math.sin(t * 0.7) * 0.22 * (1 - go) * (1 - L), Math.sin(t * 0.9) * 0.06 * (1 - go));
  }
  if (r.pulse && head) { const b = Math.pow(Math.max(0, Math.sin(t * 2.6)), 6) * 0.09; head.scale.set(1 + b, 1 + b, 1 + b); } // it beats
  if (r.jaw) at.jaw.rotation.x = 0.06 + Math.sin(t * 1.6) * 0.05 + L * 0.7;
  if (r.gait === 'trot') {
    for (const n in DIAG) if (at[n]) { at[n].rotation.x = Math.sin(ph * 1.6 + DIAG[n]) * 0.85 * go * big; at[n].position.y = at[n].userData.rest.y + Math.max(0, Math.cos(ph * 1.6 + DIAG[n])) * 0.03 * go; }
    hips.position.y += Math.abs(Math.sin(ph * 1.6)) * r.bob * go * 1.6; hips.rotation.z = Math.sin(ph * 1.6) * 0.05 * go; hips.rotation.x = -L * 0.3;
    if (head) head.rotation.x += Math.sin(ph * 3.2) * 0.06 * go;
  } else if (r.gait === 'spider' || r.gait === 'six') {
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) { const b = at[`leg${s}${i}`]; if (!b) continue; const a = ph * 2.4 + ((i + (s > 0 ? 1 : 0)) % 2) * Math.PI; b.rotation.y = Math.sin(a) * 0.32 * go; b.rotation.z = s * Math.max(0, Math.cos(a)) * 0.24 * go + s * Math.sin(t * 1.7 + i) * 0.02 + (i === 0 ? s * L * 0.7 : 0); }
    hips.position.y += Math.sin(t * 2.4) * 0.012 + L * 0.06; hips.rotation.x = -L * 0.22;
    for (const s of [-1, 1]) if (at[`wing${s}`]) at[`wing${s}`].rotation.z = -s * (L * 0.5 + H * 0.35); // a beetle's case lifts when it is cross
  } else if (r.gait === 'fly') {
    const beat = r.buzz ? Math.sin(t * r.beat) * 0.5 : Math.sin(t * r.beat) * (0.5 + go * 0.16) + 0.08;
    for (const s of [-1, 1]) { const w = at[`wing${s}`], p = at[`tip${s}`]; if (w) w.rotation.z = s * (beat + L * 0.45); if (p) p.rotation.z = s * (Math.sin(t * r.beat - 0.9) * 0.42 - 0.06); }
    if (!r.buzz) { // close in, a big bird fights with its wings half shut and swept back, treading the air: spread, three of them hid the whole fight
      const c = r.tuck = (r.tuck || 0) + ((st.near || 0) * (1 - (st.wind || 0)) - (r.tuck || 0)) * Math.min(1, dt * 5);
      for (const s of [-1, 1]) { const w = at[`wing${s}`], p = at[`tip${s}`]; if (w) { w.rotation.y = s * TUCK.wing * c; w.rotation.z *= 1 - 0.35 * c; } if (p) p.rotation.y = s * TUCK.tip * c; }
      hips.rotation.y = 0;
    }
    if (!r.buzz) hips.position.y += -Math.sin(t * r.beat) * 0.05; hips.rotation.x = go * 0.16 + L * 0.3 - H * 0.3; hips.rotation.z = Math.sin(t * 1.1) * 0.06;
    if (at.tail0) at.tail0.rotation.x = Math.sin(t * 2.1) * 0.1 + L * 0.5 * (r.buzz ? 1 : -0.3);
  } else if (r.gait === 'hop') {
    const u = Math.abs(Math.sin(ph)), sq = 1 - u; hips.position.y += u * r.bob * go; hips.scale.multiply(V(1 + sq * 0.07 * go, 1 - sq * 0.09 * go, 1 + sq * 0.07 * go)); hips.rotation.x = -L * 0.25 - u * 0.1 * go; hips.position.y += L * 0.45; hips.scale.multiply(V(1 - 0.1 * L, 1 + 0.2 * L, 1 - 0.1 * L)); for (const [n, s] of [['fl', -1], ['fr', 1]]) if (at[n]) at[n].rotation.set(0, 0, s * 0.8 * L);
  } else if (r.gait === 'waddle') {
    const w = Math.sin(ph * 1.4); hips.rotation.z = w * 0.12 * go + Math.sin(t * 1.2) * 0.02; hips.position.y += Math.abs(w) * r.bob * go; hips.rotation.x = L * 0.28 - H * 0.2;
    for (const [n, o] of [['fl', 0], ['fr', Math.PI]]) if (at[n]) at[n].rotation.x = Math.sin(ph * 1.4 + o) * 0.6 * go;
    for (const s of [-1, 1]) { const b = at[`wing${s}`]; if (!b) continue; if (r.buzz) b.rotation.z = s * Math.sin(t * r.beat) * 0.35; else { b.rotation.x = Math.sin(ph * 1.4 + (s > 0 ? 0 : Math.PI)) * 0.5 * go - L * 1.5; b.rotation.z = s * (0.05 + Math.sin(t * 1.6) * 0.03 + H * 0.5); } }
  } else if (r.gait === 'inch') {
    for (let i = 0; i < r.tails; i++) { const b = at[`tail${i}`]; b.rotation.x = Math.sin(ph * 1.2 - i * 0.9) * 0.13 * (0.25 + go); b.rotation.y = Math.sin(t * 1.3 - i * 0.7) * 0.07; }
    hips.position.y += Math.max(0, Math.sin(ph * 1.2)) * 0.06 * go; hips.rotation.x = -L * 0.4;
  } else if (r.gait === 'sway') {
    for (let i = 0; i < 4; i++) { const b = at[`neck${i}`]; b.rotation.z = Math.sin(t * 1.5 - i * 0.6) * 0.09; b.rotation.x = Math.sin(t * 1.1 - i * 0.5) * 0.04 + L * 0.3 - H * 0.12; }
    if (head) head.rotation.x -= L * 0.9; if (at.jaw) at.jaw.scale.setScalar(Math.sin(t * 2.3) > 0.55 ? 1 : 0.01); hips.rotation.y = Math.sin(ph) * 0.25 * go;
  }
  const W = st.wind || 0; // about to bring something heavy down: it rears, swells, and shakes with it at the end
  if (W && r.gait === 'hop') { // a toad gathers itself: down, wide and full of air, shaking
    hips.scale.multiply(V(1 + 0.17 * W, 1 - 0.3 * W, 1 + 0.14 * W)); hips.rotation.x -= 0.14 * W; hips.rotation.z += Math.sin(t * 46) * 0.035 * W * W * W;
    for (const [n, s] of [['fl', -1], ['fr', 1]]) if (at[n]) at[n].rotation.set(-0.35 * W, 0, s * 0.5 * W);
  } else if (W) {
    const low = r.gait === 'sway' || r.gait === 'waddle' || r.gait === 'inch' ? 0.24 : 0.46, tr = Math.sin(t * 46) * 0.03 * W * W * W;
    hips.rotation.x -= low * W; hips.rotation.z += tr; hips.position.y += r.tall * 0.16 * W; hips.scale.multiply(V(1 + 0.05 * W, 1 + 0.1 * W, 1 + 0.05 * W));
    if (head) head.rotation.x += low * 0.55 * W; if (r.jaw) at.jaw.rotation.x += 0.6 * W;
    for (const n of ['fl', 'fr']) if (at[n]) at[n].rotation.x = -1.05 * W + (1 - W) * at[n].rotation.x;
    for (const s of [-1, 1]) { const w = at[`wing${s}`], p = at[`tip${s}`]; if (w && !r.buzz) w.rotation.z += (s * 0.75 - w.rotation.z) * W * 0.85; if (p) p.rotation.z *= 1 - W * 0.7; }
  }
  if (r.tails && r.gait !== 'inch') for (let i = 0; i < r.tails; i++) { const b = at[`tail${i}`]; if (b) { b.rotation.y = Math.sin(t * 2.6 + ph * 0.5 - i * 0.75) * (0.12 + 0.1 * go); b.rotation.x = Math.sin(t * 1.4 - i) * 0.05; } }
  for (const s of [-1, 1]) { const e = at[`ear${s}`]; if (e) e.rotation.z = s * (Math.max(0, Math.sin(t * 1.9 + s) - 0.93) * 4 - H * 0.3); }
  // blink; and shut tight for a moment when it is hit
  r.blink -= dt; if (r.blink < -0.13) r.blink = 2 + Math.random() * 3.5;
  const shut = H > 0.25 || r.blink < 0 ? 0.12 : 1;
  for (const s of [-1, 1]) { const e = at[`eye${s}`]; if (e) e.scale.y = shut; }
}
