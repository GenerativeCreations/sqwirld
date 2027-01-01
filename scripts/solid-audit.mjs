import { loadAudit, registerCommittedLevels, buildScene, SEED } from './tree-collision-audit.mjs';
import { SOFT as SOFT_PROPS } from './prop-solids.mjs';
import { solidTop } from '../shared/solids.js';
export const KNEE = 0.4, LATTICE = [0.25, 0.75, 1.25, 1.75];
const SOFT = new Set(['wayLeaf', 'skyBackdrop']);
const soft = (m) => { const q = m.material || {}, u = m.userData || {}; return SOFT.has(m.name) || m.name === 'treeroomDark' || q.isShaderMaterial || q.transparent && q.opacity < 0.95 || q.userData?.leafy || q.alphaTest > 0 || u.grass || m.parent?.name === 'lawn' || m.parent?.name === 'tufts' || u.canopy || /leaf|grass|flower|glow|light|smoke|water|shadow|mote|fire|canopy/i.test(`${m.name} ${u.village || ''} ${u.decorType || ''}`); };
export function drawnSolids(env, d, zone) {
  const { THREE } = env, b = buildScene(env, d, zone), cell = new Map(), M = new THREE.Matrix4(), I = new THREE.Matrix4(), v = [0, 1, 2].map(() => new THREE.Vector3());
  b.group.updateMatrixWorld(true);
  b.group.traverse((m) => {
    if (!m.isMesh || !m.visible || soft(m)) return;
    const p = m.geometry.attributes.position, ix = m.geometry.index, n = ix ? ix.count : p.count, leaf = m.geometry.attributes.aLeaf, name = m.name || m.userData.village || m.userData.decorType || (m.userData.dressing ? 'scatter' : m.userData.propMerged ? 'prop' : m.isInstancedMesh ? 'instanced' : 'mesh') ;
    const who = `${m.geometry.type} ${m.isInstancedMesh ? 'x' + m.count : ''} in ${m.parent?.name || '-'} ${Object.keys(m.userData).join(',')}`;
    for (let c = 0; c < (m.isInstancedMesh ? m.count : 1); c++) {
      if (m.isInstancedMesh) { m.getMatrixAt(c, I); M.multiplyMatrices(m.matrixWorld, I); } else M.copy(m.matrixWorld);
      for (let i = 0; i < n; i += 3) {
        const a = ix ? ix.getX(i) : i; if (leaf && (leaf.getX(a) || leaf.getY(a) || leaf.getZ(a))) continue;
        for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(p, ix ? ix.getX(i + k) : i + k).applyMatrix4(M);
        const [A, B, C] = v, ny = (B.z - A.z) * (C.x - A.x) - (B.x - A.x) * (C.z - A.z); if (Math.abs(ny) < 1e-5) continue;
        const t = { q: [A.x, A.y, A.z, B.x, B.y, B.z, C.x, C.y, C.z], up: ny > 0, name, who, hex: m.material.color?.getHex?.() };
        for (let y = Math.floor(Math.min(A.z, B.z, C.z)); y <= Math.max(A.z, B.z, C.z); y++) for (let x = Math.floor(Math.min(A.x, B.x, C.x)); x <= Math.max(A.x, B.x, C.x); x++) { const k = y * 4096 + x; let l = cell.get(k); if (!l) cell.set(k, l = []); l.push(t); }
      }
    }
  });
  return cell;
}
// the first surface over (x, y, z), or under it: { t, y } or null
export function firstOver(cell, x, y, z, down = false) {
  let best = null, by = down ? -Infinity : Infinity;
  for (const t of cell.get(Math.floor(z) * 4096 + Math.floor(x)) || []) {
    const [ax, ay, az, bx, b2, bz, cx, cy, cz] = t.q, den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz), u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den, w = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den;
    if (u < 0 || w < 0 || u + w > 1) continue; const h = u * ay + w * b2 + (1 - u - w) * cy; if (down ? h < y && h > by : h > y && h < by) { by = h; best = t; }
  }
  return best && { t: best, y: by };
}
export function auditZone(env, d, zone, feet = (x, z, h) => h) {
  const { dg } = env, cell = drawnSolids(env, d, zone), bad = []; let spots = 0;
  const placed = [...env.scatter(d), ...(d.props || []).map((p) => ({ ...p, x: p.tx * 2 + 1, z: p.ty * 2 + 1 }))];
  for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) for (const h of dg.layersAt(d, tx, ty)) for (const ox of LATTICE) for (const oz of LATTICE) {
    const x = tx * 2 + ox, z = ty * 2 + oz; if (!dg.bodyFits(d, x, z, h)) continue; spots++;
    const y = Math.max(feet(x, z, h), solidTop(d, x, z, h + 0.75) ?? -Infinity), hit = firstOver(cell, x, y + KNEE, z); if (!hit || !hit.t.up) continue;
    if (hit.t.name === 'worldtreeRoots' && hit.y - y < 0.56) continue;   // (its steps are drawn as one long slope: ankle deep at the back of a tread)
    if (hit.y - y > 1.6 && /^way/.test(hit.t.name)) continue;
    if (hit.y - y > 1.6) { const lo = firstOver(cell, x, y + KNEE, z, true); if (!lo || lo.t.up) continue; }   // (a plank with no drawn underside, high overhead)
    let name = hit.t.name; if (name === 'scatter' || name === 'prop') { const near = placed.map((r) => [Math.hypot(r.x - x, r.z - z) / (r.scale || 1), r]).sort((a, b) => a[0] - b[0])[0]; if (near) name += ':' + near[1].kind; if (near && SOFT_PROPS.has(near[1].kind)) continue; }
    // shallow: a hand's breadth (0.2) to one side it is in the open. Hit boxes are a little small on purpose (shared/solids.js REACH_IN).
    const deep = [[0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]].every(([i, j]) => firstOver(cell, x + i, y + KNEE, z + j)?.t.up);
    bad.push({ deep, x, z, tx, ty, h, who: hit.t.who, name, hex: hit.t.hex, over: hit.y - y });
  }
  return { spots, bad };
}
if (process.argv[1]?.endsWith('solid-audit.mjs')) {
  const env = { ...await loadAudit(), scatter: (await import('../shared/dressing.js')).scatterOf }, { dg } = env, { wayHeight } = await import('../shared/treepath.js'); registerCommittedLevels(dg); console.warn = () => {};
  const args = process.argv.slice(2), top = args.includes('--top') ? +args[args.indexOf('--top') + 1] : 6, zones = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--top');
  for (const z of zones.length ? zones : Object.keys(dg.ZONE_DEFS)) {
    let d; try { d = dg.generateZone(z, SEED); } catch { continue; }
    const r = auditZone(env, d, z, (x, zz, h) => wayHeight(d, x, zz, h) ?? h), by = {};
    for (const q of r.bad) { const k = `${q.name}#${(q.hex ?? 0).toString(16)}`; (by[k] ??= { n: 0, at: q }).n++; }
    console.log(`${z}: ${r.bad.length} of ${r.spots}`, Object.entries(by).sort((a, b) => b[1].n - a[1].n).slice(0, top).map(([k, v]) => `${k} ${v.n} (${v.at.tx},${v.at.ty} +${v.at.over.toFixed(1)})`).join(' | '));
  }
}
