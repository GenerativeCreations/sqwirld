// THE BARK AS IT IS DRAWN. A climber goes round a plain round bole (shared/climbpath.js), and most trunks are drawn on just
// that. The village's own trunks are not: they are fluted, they bend and they swell, so the bark stands up to 0.8 u proud of
// the round one, and a climber lying on the round one sank into it. So where a trunk like that is climbed, the body is laid
// on the bark that is there: level probes toward the trunk, against its own triangles. Drawn only, and it is no part of
// where you may climb. world.js hands over the meshes (`setBark`); nothing is worked out until one is climbed.
const ROW = 0.5;
let faces = [];
export function setBark(meshes) { faces = (meshes || []).filter(Boolean).map((mesh) => ({ mesh, rows: null })); }

// Its plan box, so only the trunk being climbed is ever worked out.
function boxOf({ mesh }) {
  mesh.updateWorldMatrix(true, false); mesh.geometry.computeBoundingBox();
  const b = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
  return [b.min.x, b.max.x, b.min.z, b.max.z];
}
// The mesh's triangles in world space, filed by height.
function build(f) {
  const { mesh } = f, g = mesh.geometry, P = g.attributes.position, I = g.index, n = I ? I.count : P.count;
  mesh.updateWorldMatrix(true, false);
  const m = mesh.matrixWorld.elements, w = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    w[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]; w[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    w[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  }
  f.rows = new Map();
  for (let i = 0; i < n; i += 3) {
    const a = (I ? I.getX(i) : i) * 3, b = (I ? I.getX(i + 1) : i + 1) * 3, c = (I ? I.getX(i + 2) : i + 2) * 3;
    const lo = Math.floor(Math.min(w[a + 1], w[b + 1], w[c + 1]) / ROW), hi = Math.floor(Math.max(w[a + 1], w[b + 1], w[c + 1]) / ROW);
    for (let r = lo; r <= hi; r++) { let row = f.rows.get(r); if (!row) f.rows.set(r, row = []); row.push(a, b, c); }
  }
  f.w = w;
}

// How far the drawn bark is from (x, z) at height y, going in along (-nx, -nz): negative when it stands out past the point,
// null when there is none within `reach` either way.
export function barkAhead(x, y, z, nx, nz, reach = 1.4) {
  let best = null;
  const ox = x + nx * reach, oz = z + nz * reach, dx = -nx, dz = -nz;
  for (const f of faces) {
    const b = f.box || (f.box = boxOf(f)); if (x < b[0] - reach || x > b[1] + reach || z < b[2] - reach || z > b[3] + reach) continue;
    if (!f.rows) build(f);
    const row = f.rows.get(Math.floor(y / ROW)), w = f.w; if (!row) continue;
    for (let i = 0; i < row.length; i += 3) {
      // where the triangle is cut by the level y: a segment, met with the probe in plan
      let n = 0, ax = 0, az = 0, bx = 0, bz = 0;
      for (let e = 0; e < 3 && n < 2; e++) {
        const p = row[i + e], q = row[i + (e + 1) % 3], py = w[p + 1] - y, qy = w[q + 1] - y;
        if ((py < 0) === (qy < 0)) continue;
        const t = py / (py - qy), X = w[p] + (w[q] - w[p]) * t, Z = w[p + 2] + (w[q + 2] - w[p + 2]) * t;
        if (n++) { bx = X; bz = Z; } else { ax = X; az = Z; }
      }
      if (n < 2) continue;
      const ex = bx - ax, ez = bz - az, den = dx * ez - dz * ex; if (Math.abs(den) < 1e-9) continue;
      const s = ((ax - ox) * ez - (az - oz) * ex) / den, u = ((ax - ox) * dz - (az - oz) * dx) / den;
      if (s >= 0 && s <= reach * 2 && u >= -1e-6 && u <= 1 + 1e-6 && (best === null || s < best)) best = s;
    }
  }
  return best === null ? null : best - reach;
}

// climbcue.js climbStandoff's answer, laid on the drawn bark: beside the feet, the belly and the nose.
export function layOnBark(st, x, y, z) {
  if (!st || !faces.length) return st;
  const lo = barkAhead(x, y + 0.1, z, st.nx, st.nz), mid = barkAhead(x, y + 0.62, z, st.nx, st.nz), hi = barkAhead(x, y + 1.14, z, st.nx, st.nz);
  if (lo === null || mid === null || hi === null) return st;
  st.slope = Math.max(-0.4, Math.min(0.4, (hi - lo) / 1.04));
  st.gap = Math.min(mid, (lo + hi) / 2);
  return st;
}
