import * as THREE from 'three';

export const FLOORS = Object.freeze({
  shadegate: { kind: 'flags', tint: 0x64823c }, watchthrone: { kind: 'flags', tint: 0x6f8a42 }, cellar: { kind: 'flags', tint: 0x4d6638, mat: 0x5c8440 },
  stonebough: { kind: 'earth', tint: 0xa89a80, mat: 0x74883e }, scarp: { kind: 'earth', tint: 0xc0a184, mat: 0x8c9446 }, elderwood1: { kind: 'leaves', tint: 0x9c6a2a },
  warren: { kind: 'earth', tint: 0xb98a58, mat: 0x5f8038 }, roots: { kind: 'earth', tint: 0x8a6048, mat: 0x6f9440 }, coldmarrow: { kind: 'frost', tint: 0xdfeaf6 },
  roost: { kind: 'rings', tint: 0x54412f }, aerie: { kind: 'straw', tint: 0xb08c54 }, canopy: { kind: 'leaves', tint: 0xb07a30 },
  hollowdeep: { kind: 'leaves', tint: 0x4f8a54, mat: 0x4f8f46 }, oakheart: { kind: 'rings', tint: 0x6a3f1c }, rotheart: { kind: 'veins', tint: 0xffa030, mat: 0xb06a84 }, sunlessroot: { kind: 'veins', tint: 0x46d8ff, mat: 0x6a58c0 },
  boughmarket: { kind: 'deck', tint: 0xb4502e },
  elderwood2: { kind: 'plain', tint: 0x000000, mat: 0x6f9a48 },
});
const PARS = `
uniform vec3 uFloorTint; uniform vec3 uFloorMat; uniform vec2 uFloorMid; uniform vec3 uMats[10];
// a scatter of cells: x how far to the nearest seam, y the cell's own number, zw from its heart to here
vec4 lkCells(vec2 p) {
  vec2 i = floor(p), f = p - i; float a = 9.0, b = 9.0, id = 0.0; vec2 to = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)), q = i + g; vec2 r = f - g - 0.5 - 0.38 * (vec2(lkHash(q), lkHash(q + 19.7)) * 2.0 - 1.0);
    float d = dot(r, r);
    if (d < a) { b = a; a = d; id = lkHash(q + 7.3); to = r; } else if (d < b) b = d;
  }
  return vec4(sqrt(b) - sqrt(a), id, to);
}`;
// each takes the painted ground `c` at world point `gw.xz` and gives back its own
const KINDS = {
  // paving, sunk and broken: whole where people walked, lost under dust and moss elsewhere
  flags: `
    vec4 k = lkCells(gw.xz * 0.46 + 0.05 * rag); float laid = smoothstep(0.34, 0.5, lkNoise(gw.xz * 0.17 + 3.0) + 0.12 * k.y);
    float seam = smoothstep(0.03, 0.12, k.x), lip = smoothstep(0.12, 0.2, k.x);
    vec3 slab = c * (0.86 + 0.42 * k.y) * mix(1.22, 1.0, lip) * (0.92 + 0.16 * lkNoise(gw.xz * 5.0));
    vec3 gap = mix(c * 0.42, uFloorTint * 0.55, smoothstep(0.35, 0.6, lkNoise(gw.xz * 0.6 + 9.0)));
    c = mix(mix(c, uFloorTint * 0.7, 0.55 * smoothstep(0.62, 0.8, lkNoise(gw.xz * 0.45 + 40.0))), mix(gap, slab, seam), laid);`,
  // trodden earth: broad worn plates, each its own shade with a pale sunlit rim, dust and lichen lying in pools
  // between them, stones pressed in
  earth: `
    vec4 k = lkCells(gw.xz * 1.25); float r = length(k.zw) + 0.1 * rag.x, size = 0.12 + 0.2 * fract(k.y * 17.0), stone = step(0.86 - 0.3 * smoothstep(0.4, 0.7, lkNoise(gw.xz * 0.23 + 33.0)), k.y) * (1.0 - smoothstep(size, size + 0.05, r));
    vec4 pl = lkCells(gw.xz * 0.36 + 0.25 * rag); float dry = smoothstep(0.42, 0.56, lkNoise(gw.xz * 0.14 + 60.0));
    vec3 warm = mix(c, uFloorTint * 0.8, 0.55);
    c = mix(c, mix(c * 0.82, warm * 1.12, pl.y), 0.75 * dry);
    c *= mix(1.0, mix(0.58, 1.0, smoothstep(0.0, 0.045, pl.x)) * (1.0 + 0.2 * smoothstep(0.05, 0.08, pl.x) * smoothstep(0.2, 0.09, pl.x)), dry);
    float dust = lkNoise(gw.xz * 0.2 + 2.0) * 0.68 + lkNoise(gw.xz * 0.75 + 17.0) * 0.32 + 0.05 * rag.y;
    c = mix(c, warm * 1.22, 0.62 * smoothstep(0.55, 0.59, dust));
    c = mix(c, c * vec3(0.78, 0.86, 1.02), 0.6 * smoothstep(0.42, 0.36, dust));
    c = mix(c, c * (1.25 + 0.5 * k.y) * mix(0.75, 1.15, smoothstep(-0.2, 0.2, -k.w)), stone);`,
  // rime: drifts lying in the hollows, blue ice between them with pale cracks
  frost: `
    float n = lkNoise(gw.xz * 0.19) * 0.62 + lkNoise(gw.xz * 0.6 + 4.0) * 0.38 + 0.08 * rag.x; float snow = smoothstep(0.47, 0.53, n);
    float cr = lkCells(gw.xz * 0.3 + 0.2 * rag).x; vec3 ice = mix(c, vec3(0.13, 0.27, 0.40), 0.5 * smoothstep(0.42, 0.3, n));
    ice = mix(ice, uFloorTint * 0.75, 0.6 * (1.0 - smoothstep(0.0, 0.035, cr)));
    c = mix(ice, uFloorTint * (0.62 + 0.2 * lkNoise(gw.xz * 0.9) - 0.16 * smoothstep(0.56, 0.5, n)), snow);`,
  // bedding: bundles of straw thrown down over one another, each lying its own way with frayed ends, so no seam
  // runs between them; bright stalks over shaded ones, worn thin where feet go
  straw: `
    float thick = smoothstep(0.24, 0.5, lkNoise(gw.xz * 0.16 + 12.0) * 0.75 + lkNoise(gw.xz * 0.6 + 40.0) * 0.25);
    vec3 bed = mix(c * 0.8, uFloorTint * 0.56, 0.5 + 0.45 * thick) * (0.86 + 0.3 * lkNoise(gw.xz * vec2(1.4, 5.0)));
    for (int i = 0; i < 4; i++) {
      float fi = float(i), sz = 0.42 + 0.07 * fi; vec2 q = gw.xz * sz + 13.7 * fi, cell = floor(q); float id = lkHash(cell + 3.1 * fi), a = id * 6.2832 + fi * 0.8;
      vec2 l = mat2(cos(a), sin(a), -sin(a), cos(a)) * (q - cell - 0.5 - 0.16 * vec2(fract(id * 7.0) - 0.5, fract(id * 13.0) - 0.5)) / sz;
      l.y += 0.16 * l.x * l.x * (id - 0.5); float lane = l.y * 15.0, n = lkHash(vec2(floor(lane), id * 91.0)), f = fract(lane);
      float reach = 0.98 * (0.44 + 0.62 * n), on = smoothstep(0.02, -0.02, abs(l.x) - reach) * smoothstep(0.62, 0.5, abs(l.y) + 0.3 * (1.0 - n)) * step(1.0 - (0.45 + 0.5 * thick), fract(id * 31.0 + n * 0.35));
      float stalk = smoothstep(0.0, 0.25, f) * smoothstep(1.0, 0.7, f);
      bed = mix(bed, uFloorTint * (0.62 + 0.5 * n) * (0.8 + 0.09 * fi + 0.16 * id) * mix(0.6, 1.08, stalk), on * 0.92);
    }
    c = bed;`,
  // fallen leaves, in drifts, each its own shade
  leaves: `
    float drift = smoothstep(0.3, 0.66, lkNoise(gw.xz * 0.24 + 5.0));
    for (int i = 0; i < 2; i++) {
      vec4 k = lkCells(gw.xz * (1.5 + 0.5 * float(i)) + 7.0 * float(i)); float a = k.y * 40.0; vec2 l = mat2(cos(a), sin(a), -sin(a), cos(a)) * k.zw;
      float on = 1.0 - smoothstep(0.0, 0.03, abs(l.y) - 0.17 * (1.0 - l.x * l.x * 9.0));
      vec3 leaf = uFloorTint * mix(vec3(0.55, 0.75, 0.5), vec3(1.15, 0.95, 0.7), fract(k.y * 13.0)) * (0.75 + 0.35 * step(0.0, l.y));
      c = mix(c, leaf, on * step(1.0 - 0.75 * drift, k.y) * 0.85);
    }`,
  // the heart of a great tree, cut across: every year of it, and the checks that run out from the middle
  rings: `
    vec2 o = gw.xz - uFloorMid; float d = length(o) + 1.5 * (lkNoise(o * 0.16) - 0.5) + 0.25 * (lkNoise(o * 0.8) - 0.5), y = d * 0.95;
    float w = lkHash(vec2(floor(y), 3.0)), line = smoothstep(0.55, 0.96, fract(y)) * smoothstep(1.0, 0.97, fract(y));
    float an = atan(o.y, o.x) * 2.2282, ck = abs(fract(an + 0.12 * lkNoise(o * 0.5)) - 0.5) * d * 0.45;
    c *= 0.88 + 0.26 * w; c = mix(c, uFloorTint * 0.6, 0.62 * line);
    c *= mix(vec3(1.10, 0.80, 0.62), vec3(1.0), smoothstep(6.0, 17.0, d)); // red heartwood, paler sapwood
    // the checks have healed with sap, and it is still alight: brightest by the middle, breathing slowly outward
    float chk = step(0.45, lkHash(vec2(floor(an), 8.0))) * smoothstep(3.0, 5.0, d), beat = 0.78 + 0.22 * sin(uLook.x * 0.9 - d * 0.45);
    c = mix(c, uFloorTint * 0.35, (1.0 - smoothstep(0.09, 0.17, ck)) * chk);
    c += vec3(0.34, 0.13, 0.015) * chk * beat * exp(-ck * 3.2) * mix(1.0, 0.35, smoothstep(7.0, 19.0, d));
    c = mix(c, vec3(1.12, 0.52, 0.10) * beat, chk * (1.0 - smoothstep(0.03, 0.10, ck)) * mix(1.0, 0.6, smoothstep(9.0, 20.0, d)));`,
  // a market deck: boards laid in panels that turn about, each board its own age, with joists between; paler where
  // feet go. Up on the terraces a trader has rolled out a woven mat here and there.
  deck: `
    vec2 pq = gw.xz / 7.6 + vec2(0.31, 0.17), pc = floor(pq), pf = pq - pc; float pid = lkHash(pc + 4.4), turn = step(0.55, pid), far = smoothstep(13.0, 38.0, length(vViewPosition));
    vec2 bq = (turn > 0.5 ? pf.yx : pf) * 7.6; float ln = bq.y * 1.55 + 0.07 * sin(bq.x * 1.3 + pid * 9.0), rowN = floor(ln), fr = ln - rowN;
    float bd = lkHash(vec2(rowN + 11.0 * pc.x, 7.0 * pc.y + 2.0)), cut = 1.2 + 2.8 * fract(bd * 23.0), side = step(cut, bq.x), bi = fract(bd * 41.0 + side * 0.37);
    float gr = lkNoise(vec2(bq.x * 0.9 + rowN * 5.0, ln * 8.0 + 2.0 * lkNoise(vec2(bq.x * 0.7, rowN * 3.0))));
    float seam = smoothstep(0.0, 0.07, fr) * smoothstep(1.0, 0.94, fr) * smoothstep(0.0, 0.05, abs(bq.x - cut));
    vec2 rim = min(pf, 1.0 - pf) * 7.6; float edge = min(rim.x, rim.y), walk = smoothstep(0.4, 0.66, lkNoise(gw.xz * 0.15 + 7.0) * 0.7 + lkNoise(gw.xz * 0.6) * 0.3);
    vec3 wood = c * vec3(0.92, 1.02, 1.14) * mix(vec3(0.84, 0.80, 0.80), vec3(1.16, 1.10, 1.02), mix(bi, 0.5, 0.6 * far)) * (0.89 + 0.2 * gr) * mix(0.80, 1.22, walk);
    wood *= mix(mix(0.56, 0.9, far), 1.0, mix(seam, 1.0, 0.45 * walk)); vec2 nail = vec2(abs(abs(bq.x - cut) - 0.16), abs(fr - 0.5) - 0.24); wood *= mix(1.0, mix(0.62, 1.0, smoothstep(0.022, 0.042, length(nail * vec2(1.0, 0.65)))), step(0.45, bi) * (1.0 - far));
    float beam = smoothstep(0.17, 0.14, edge); wood = mix(wood, c * 0.72 * (0.85 + 0.3 * gr), beam); wood *= mix(0.7, 1.0, smoothstep(0.0, 0.035, abs(edge - 0.17)));
    float roll = 0.0; vec2 here2 = vec2(0.0); for (int i = 0; i < 10; i++) { vec2 o = gw.xz - uMats[i].xy; if (uMats[i].z > 0.0 && abs(o.x) < 2.6 && abs(o.y) < 2.6) { roll = uMats[i].z; here2 = o; } }
    if (roll > 0.0) {
      vec2 m = abs(here2) - vec2(1.75, 1.2); float in1 = -max(m.x, m.y);
      vec3 dye = roll > 2.5 ? vec3(0.03, 0.17, 0.19) : roll > 1.5 ? vec3(0.42, 0.24, 0.05) : uFloorTint * 0.62;
      float th = 0.84 + 0.22 * step(0.5, fract((gw.x + gw.z) * 5.0)) * step(0.5, fract((gw.x - gw.z) * 5.0));
      vec2 dq = abs(fract(here2 / 1.1) - 0.5); float dia = smoothstep(0.02, -0.02, dq.x + dq.y - 0.26) * step(0.5, in1);
      vec3 mat = mix(dye, vec3(0.52, 0.42, 0.27), max(dia, smoothstep(0.03, 0.0, abs(in1 - 0.32) - 0.07))) * th;
      float fringe = step(-0.16, in1) * step(in1, 0.0) * step(m.y, 0.0) * step(0.45, fract(gw.z * 5.5));
      wood *= mix(0.62, 1.0, smoothstep(0.0, 0.22, -in1)); wood = mix(wood, vec3(0.50, 0.41, 0.27), fringe); wood = mix(wood, mat, smoothstep(-0.01, 0.01, in1));
    }
    c = wood;`,
  plain: '',
  // something alive under the floor: threads of light, brighter where they meet
  veins: `
    float cr = lkCells(gw.xz * 0.27 + 0.35 * rag).x, reach = 0.25 + 0.75 * smoothstep(0.3, 0.56, lkNoise(gw.xz * 0.12 + 21.0));
    float beat = 0.75 + 0.25 * sin(uLook.x * 1.1 + gw.x * 0.25 + gw.z * 0.17);
    c *= 0.9 + 0.2 * lkNoise(gw.xz * 0.8);
    c = mix(c, c * 0.6, reach * (1.0 - smoothstep(0.05, 0.16, cr)));
    c += uFloorTint * reach * beat * (0.6 * (1.0 - smoothstep(0.0, 0.055, cr)) + 0.09 * (1.0 - smoothstep(0.0, 0.32, cr)));`,
};
// MATS: a wide floor needs shapes in it, not only a texture. Moss, mould or lichen lies in big pools with a
// lobed edge, a light lip, a dark line under it and a nap of little tufts; small islands break off the shore.
const MAT = `
    { vec2 q = gw.xz + 0.9 * vec2(lkNoise(gw.xz * 0.7), lkNoise(gw.xz * 0.7 + 31.0));
      float n = lkNoise(q * 0.115 + uFloorMid * 0.37) * 0.60 + lkNoise(q * 0.42 + 13.0) * 0.28 + lkNoise(q.yx * 1.35 + 5.0) * 0.12;
      vec4 k = lkCells(gw.xz * 1.9); float e = n - 0.545 + 0.085 * (0.42 - length(k.zw)), on = smoothstep(0.0, 0.012, e);
      vec3 nap = uFloorMat * (0.5 + 0.2 * k.y + 0.26 * smoothstep(0.55, 0.05, length(k.zw + vec2(0.12, 0.12)))) * (0.86 + 0.3 * smoothstep(0.0, 0.16, e));
      nap = mix(nap * 1.28, nap, smoothstep(0.004, 0.03, e));
      c = mix(c * mix(0.66, 1.0, smoothstep(0.0, -0.03, e)), nap, on * 0.94); }`;
// The same field, worked out here, so that real tufts can stand on the mats (world.js, grass.js). How far
// inside a mat the world point is: under 0 is bare floor. The little lobes at the rim are left to the shader.
const fr = (v) => v - Math.floor(v);
// (rounded at every step as the graphics chip rounds: this hash turns the last bit of a number into a different answer)
const R = Math.fround, X = R(123.34), Y = R(456.21), D = R(45.32);
const hash = (x, y) => { let a = R(fr(R(x * X))), b = R(fr(R(y * Y))); const d = R(R(a * R(a + D)) + R(b * R(b + D))); a = R(a + d); b = R(b + d); return R(fr(R(a * b))); };
const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g);
  return (hash(i, j) * (1 - f) + hash(i + 1, j) * f) * (1 - g) + (hash(i, j + 1) * (1 - f) + hash(i + 1, j + 1) * f) * g; };
export function matAt(x, z, W, H, tile) {
  const qx = x + 0.9 * noise(x * 0.7, z * 0.7), qz = z + 0.9 * noise(x * 0.7 + 31, z * 0.7 + 31), mx = W * tile / 2 * 0.37, mz = H * tile / 2 * 0.37;
  return noise(qx * 0.115 + mx, qz * 0.115 + mz) * 0.60 + noise(qx * 0.42 + 13, qz * 0.42 + 13) * 0.28 + noise(qz * 1.35 + 5, qx * 1.35 + 5) * 0.12 - 0.545;
}
// A mat goes down only where all of it lies on one terrace, well apart from the next: its middle, and which of
// three dyes (0: none).
function matSpots(W, H, tile, topAt) {
  const out = [];
  for (let ty = 1; ty < H - 1; ty++) for (let tx = 1; tx < W - 1; tx++) {
    const h = topAt(tx, ty), x = (tx + 0.5) * tile, z = (ty + 0.5) * tile; if (!(h > 1.2) || out.length > 9 || hash(tx + 4.4, ty + 9.1) < 0.5) continue;
    let ok = !out.some((q) => Math.hypot(q.x - x, q.y - z) < 7.5);
    for (let a = -1; a <= 1 && ok; a++) for (let b = -1; b <= 1; b++) if (topAt(tx + a, ty + b) !== h) ok = false;
    if (ok) out.push(new THREE.Vector3(x, z, 1 + out.length % 3));
  }
  while (out.length < 10) out.push(new THREE.Vector3());
  return out;
}
// null for a zone with no row (its ground is painted exactly as before)
export function floorFor(zoneId, W, H, tile, topAt) {
  const row = FLOORS[zoneId]; if (!row) return null;
  return { key: row.kind + (row.mat ? '+mat' : ''), pars: PARS, deck: row.mat ? `if (gn.y > 0.5) { ${MAT} }` : '', body: `if (gn.y > 0.5) { ${KINDS[row.kind]}${row.mat ? MAT : ''} }`,
    uniforms: { uMats: { value: row.kind === 'deck' && topAt ? matSpots(W, H, tile, topAt) : Array.from({ length: 10 }, () => new THREE.Vector3()) }, uFloorMat: { value: new THREE.Color(row.mat || 0) }, uFloorTint: { value: new THREE.Color(row.tint) }, uFloorMid: { value: new THREE.Vector2(W * tile / 2, H * tile / 2) } } };
}
