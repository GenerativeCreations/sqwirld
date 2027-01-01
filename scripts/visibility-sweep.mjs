#!/usr/bin/env node
import { register } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

register(new URL('../test/_threehook.mjs', import.meta.url));
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem: () => {} };

const ROOT = process.cwd();
const url = (p) => pathToFileURL(path.join(ROOT, p)).href;
const THREE = await import(url('public/vendor/three/three.module.js'));
const world = await import(url('public/js/world.js'));
const D = await import(url('shared/dungeon.js'));
const { buildOneZone } = await import(pathToFileURL(path.join(ROOT, 'server', 'zones.js')).href).catch(() => ({}));

export const SEED = 810502026;
export const ZONES = ['firsthollow', 'meadow', 'glade', 'canopy', 'elderwood1', 'stonebough', 'scarp'];
export const YAWS = [0, 1, 2, 3].map((k) => Math.PI / 4 + k * Math.PI / 2);
const VIEW_SIZE = 13, PLAY_ZOOM = 2.0, PITCH = Math.asin(28 / 44), CHEST = 0.6;
export const PRESETS = { desktop: { aspect: 1280 / 800, touch: false }, phone: { aspect: 390 / 844, touch: true } };
const NEAR = 3, P_REACH = 4, SAMPLES = [0.3, 1.0];
// The shader's constants. The build exports them; main has no dissolve at all.
const FADE = world.EDGE_FADE || null;

for (const z of [...ZONES, 'drey']) {
  const f = path.join(ROOT, 'shared', 'levels', z + '.json');
  if (fs.existsSync(f)) D.registerBakedLevel(z, JSON.parse(fs.readFileSync(f, 'utf8')));
}

const walkable = (d, tx, ty) => tx >= 0 && ty >= 0 && tx < d.W && ty < d.H && D.layersAt(d, tx, ty).length > 0;
const floorless = (d, tx, ty) => tx < 0 || ty < 0 || tx >= d.W || ty >= d.H || (!D.hasFloorGeometry(d, tx, ty) && D.bridgeAt(d, tx, ty) < 0);
function ringMask(d) {
  const m = new Uint8Array(d.W * d.H);
  for (let ty = 0; ty < d.H; ty++) for (let tx = 0; tx < d.W; tx++) {
    if (!floorless(d, tx, ty)) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (D.hasFloorGeometry(d, tx + dx, ty + dy)) { m[ty * d.W + tx] = 1; dy = dx = 2; }
  }
  return m;
}

// Occluder triangles, flat: Float32Array of 9 per triangle, plus a per-triangle flag (1 = the edge
// mesh, which the dissolve can clear; 0 = the wall ring, which it cannot).
function occluders(d, zoneId, touch) {
  const tris = [];
  const flags = [];
  const pushMesh = (mesh, flag) => {
    mesh.updateMatrixWorld(true);
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const p = g.attributes.position.array;
    const m = new THREE.Matrix4();
    const v = new THREE.Vector3();
    const n = mesh.isInstancedMesh ? mesh.count : 1;
    for (let k = 0; k < n; k++) {
      if (mesh.isInstancedMesh) { mesh.getMatrixAt(k, m); m.premultiply(mesh.matrixWorld); } else m.copy(mesh.matrixWorld);
      for (let i = 0; i < p.length; i += 3) { v.set(p[i], p[i + 1], p[i + 2]).applyMatrix4(m); tris.push(v.x, v.y, v.z); }
      for (let i = 0; i < p.length / 9; i++) flags.push(flag);
    }
  };
  const built = world.buildZoneMeshes({ ...d, exits: [] }, zoneId, new THREE.Scene(), { touch });
  built.group.traverse((o) => { if (o.isInstancedMesh && o.geometry.type === 'BoxGeometry' && o.geometry.parameters.height === 3.2 && o.count) pushMesh(o, 0); });
  // The edge pass itself is rebuilt WITH the exits, because its low variant round a portal is
  // part of what a player sees there (buildZoneMeshes above had to drop them: no canvas in Node).
  const edge = world.buildEdgeTreatment ? world.buildEdgeTreatment(d, zoneId, world.zonePalette(zoneId), null, { touch }) : null;
  if (edge) pushMesh(edge.mesh, 1);
  return { tris: new Float32Array(tris), flags: Uint8Array.from(flags) };
}

// Everything a player needs to see that the level or the server places: the server's mob
// spawns (homes), its NPCs, and every POI that names a tile.
function targetTiles(d, zoneId) {
  const out = new Map();
  const add = (tx, ty, why) => { if (Number.isFinite(tx) && Number.isFinite(ty) && walkable(d, tx, ty)) out.set(ty * d.W + tx, why); };
  const addP = (p, why) => { if (p && typeof p === 'object' && Number.isFinite(p.tx) && Number.isFinite(p.ty)) { add(p.tx, p.ty, why); return true; } return false; };
  for (const [k, v] of Object.entries(d.pois || {})) {
    if (Array.isArray(v)) { v.forEach((p) => addP(p, k)); continue; }
    if (!addP(v, k) && v && typeof v === 'object') for (const p of Object.values(v)) addP(p, k);
  }
  if (buildOneZone) {
    try {
      const z = buildOneZone(zoneId, SEED);
      for (const e of z.enemies || []) { const t = D.worldToTile(e.homeX ?? e.x, e.homeZ ?? e.z); add(t.tx, t.ty, 'mob'); }
      for (const n of z.npcs || []) { const t = D.worldToTile(n.x, n.z); add(t.tx, t.ty, 'npc'); }
    } catch { /* a server that cannot build here still leaves the POIs */ }
  }
  return out;
}

const basis = (yaw) => {
  const cp = Math.cos(PITCH);
  const f = [Math.sin(yaw) * cp, Math.sin(PITCH), Math.cos(yaw) * cp];          // toward the camera
  const x = [Math.cos(yaw), 0, -Math.sin(yaw)];                                  // screen right
  const y = [f[1] * x[2] - f[2] * x[1], f[2] * x[0] - f[0] * x[2], f[0] * x[1] - f[1] * x[0]]; // screen up
  return { f, x, y };
};
const dot = (a, b0, b1, b2) => a[0] * b0 + a[1] * b1 + a[2] * b2;

// For every sample point, the occluder hits in front of it along the view direction: a screen-
// space grid over the projected triangles, then a 2D point-in-triangle and a depth compare.
function coverage(occ, samples, B) {
  const T = occ.tris, nT = T.length / 9;
  const sx = new Float32Array(nT * 3), sy = new Float32Array(nT * 3), sd = new Float32Array(nT * 3);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < nT * 3; i++) {
    const a = T[i * 3], b = T[i * 3 + 1], c = T[i * 3 + 2];
    sx[i] = dot(B.x, a, b, c); sy[i] = dot(B.y, a, b, c); sd[i] = dot(B.f, a, b, c);
    if (sx[i] < minX) minX = sx[i]; if (sx[i] > maxX) maxX = sx[i]; if (sy[i] < minY) minY = sy[i]; if (sy[i] > maxY) maxY = sy[i];
  }
  const CELL = 1.0;
  const gw = Math.max(1, Math.ceil((maxX - minX) / CELL) + 1), gh = Math.max(1, Math.ceil((maxY - minY) / CELL) + 1);
  const grid = new Map();
  for (let t = 0; t < nT; t++) {
    const i = t * 3;
    const x0 = Math.floor((Math.min(sx[i], sx[i + 1], sx[i + 2]) - minX) / CELL), x1 = Math.floor((Math.max(sx[i], sx[i + 1], sx[i + 2]) - minX) / CELL);
    const y0 = Math.floor((Math.min(sy[i], sy[i + 1], sy[i + 2]) - minY) / CELL), y1 = Math.floor((Math.max(sy[i], sy[i + 1], sy[i + 2]) - minY) / CELL);
    for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) {
      const k = gy * gw + gx;
      let l = grid.get(k); if (!l) { l = []; grid.set(k, l); } l.push(t);
    }
  }
  // hits[s] = [x, y, z, flag, x, y, z, flag, …] for sample s
  return samples.map(([px, py, pz]) => {
    const qx = dot(B.x, px, py, pz), qy = dot(B.y, px, py, pz), qd = dot(B.f, px, py, pz);
    const gx = Math.floor((qx - minX) / CELL), gy = Math.floor((qy - minY) / CELL);
    if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) return null;
    const l = grid.get(gy * gw + gx);
    if (!l) return null;
    let hits = null;
    for (const t of l) {
      const i = t * 3;
      const ax = sx[i], ay = sy[i], bx = sx[i + 1], by = sy[i + 1], cx = sx[i + 2], cy = sy[i + 2];
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(den) < 1e-12) continue;
      const w0 = ((by - cy) * (qx - cx) + (cx - bx) * (qy - cy)) / den;
      const w1 = ((cy - ay) * (qx - cx) + (ax - cx) * (qy - cy)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const td = w0 * sd[i] + w1 * sd[i + 1] + w2 * sd[i + 2];
      if (td <= qd + 1e-3) continue;          // behind the sample: not between it and the lens
      const s = td - qd;                        // along f, back to the hit point
      (hits || (hits = [])).push(px + B.f[0] * s, py + B.f[1] * s, pz + B.f[2] * s, occ.flags[t]);
    }
    return hits;
  });
}

// world.js installEdgeFade's fragment test, for a player whose feet are at (px, py, pz):
// how much of a fragment at (x, y, z) survives the dither. < 0.5 counts as see-through.
function keepAt(B, U, px, py, pz, x, y, z) {
  if (!FADE) return 1;
  const cx = px, cy = py + FADE.chest, cz = pz;
  const wx = x - cx, wy = y - cy, wz = z - cz;
  const et = wx * B.f[0] + wy * B.f[1] + wz * B.f[2];
  if (et <= 0) return 1;
  const ox = wx - et * B.f[0], oy = wy - et * B.f[1], oz = wz - et * B.f[2];
  const eu = ox * U[0] + oy * U[1] + oz * U[2];
  const es = Math.hypot(ox - eu * U[0], oy - eu * U[1], oz - eu * U[2]);
  const ed = Math.hypot(es, eu < 0 ? eu * FADE.below : eu);
  const ss = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const ek = ss(FADE.inner, FADE.outer, ed);
  const lift = ss(py + FADE.floorLo, py + FADE.floorHi, y);
  return 1 + ((FADE.min + (1 - FADE.min) * ek) - 1) * lift * ss(0, FADE.ramp ?? 1.5, et);
}

// One zone: the level, its occluders per preset, then every (P, Q) at every yaw.
// The dissolve MODEL. 'shipped' is the shader as world.js builds it: the player's own sightline,
// plus, when EDGE_FADE.actors is set, the sightline of every actor within that many world units
// of the player (an actor at Q is assumed to be one of the EDGE_FADE.maxActors nearest). The
// others are candidates, modelled so a change can be measured before it is built:
//   'none'        no dissolve at all (the gate's control: what the edges hide on their own)
//   'bubble:R'    the player's sightline, plus everything in front of it within R units in plan
//   'actors:N'    the player's sightline, plus each actor's within N units
function bubbleKeep(B, px, py, pz, x, y, z, R) {
  const et = (x - px) * B.f[0] + (y - py - FADE.chest) * B.f[1] + (z - pz) * B.f[2];
  if (et <= 0) return 1;
  const ss = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const k = ss(R - 1.5, R, Math.hypot(x - px, z - pz));
  const lift = ss(py + FADE.floorLo, py + FADE.floorHi, y);
  return 1 + ((FADE.min + (1 - FADE.min) * k) - 1) * lift;
}
export function sweepZone(zoneId, { yaws = YAWS, presets = Object.keys(PRESETS), worst = 5, explainAt = null, model = 'shipped' } = {}) {
  const [modelKind, modelArg] = String(model).split(':');
  const modelR = Number(modelArg) || 0;
  const fadeOn = !!FADE && modelKind !== 'none';
  const actorsR = !fadeOn ? 0 : modelKind === 'actors' ? modelR : modelKind === 'shipped' ? (FADE.actors || 0) : 0;
  const explained = [];
  const d = D.generateZone(zoneId, SEED);
  const { W, H } = d;
  const ring = ringMask(d);
  const walk = [], hAt = new Float32Array(W * H), isWalk = new Uint8Array(W * H);
  for (let ty = 0; ty < H; ty++) for (let tx = 0; tx < W; tx++) if (walkable(d, tx, ty)) { const i = ty * W + tx; isWalk[i] = 1; hAt[i] = D.topHeightAt(d, tx, ty); walk.push(i); }
  const nearRing = (i) => { const tx = i % W, ty = (i / W) | 0; for (let dy = -P_REACH; dy <= P_REACH; dy++) for (let dx = -P_REACH; dx <= P_REACH; dx++) { const x = tx + dx, y = ty + dy; if (x >= 0 && y >= 0 && x < W && y < H && ring[y * W + x]) return true; } return false; };
  const Ps = walk.filter(nearRing);
  const targets = targetTiles(d, zoneId);
  const out = { zone: zoneId, P: Ps.length, Q: walk.length, targets: targets.size, runs: [] };
  for (const preset of presets) {
    const { aspect, touch } = PRESETS[preset];
    const occ = occluders(d, zoneId, touch);
    const halfW = VIEW_SIZE * aspect / PLAY_ZOOM, halfH = VIEW_SIZE / PLAY_ZOOM;
    for (const yaw of yaws) {
      const B = basis(yaw);
      const U = (() => { const u = [-B.f[1] * B.f[0], 1 - B.f[1] * B.f[1], -B.f[1] * B.f[2]]; const l = Math.hypot(...u); return u.map((c) => c / l); })();
      // P-independent: the hits in front of each Q sample.
      const samples = [];
      for (const i of walk) { const w = D.tileToWorld(i % W, (i / W) | 0); for (const s of SAMPLES) samples.push([w.x, hAt[i] + s, w.z]); }
      const hits = coverage(occ, samples, B);
      const sampleOf = new Map(); walk.forEach((i, k) => sampleOf.set(i, k * SAMPLES.length));
      let pairs = 0, hid = 0, tPairs = 0, tHid = 0, pNear = 0, pNearT = 0, pWithT = 0;
      const perT = new Map(); // target tile -> [in frame, hidden]
      const perP = [];
      const win = 9;
      for (const i of Ps) {
        const ptx = i % W, pty = (i / W) | 0;
        const pw = D.tileToWorld(ptx, pty), ph = hAt[i];
        const cx = dot(B.x, pw.x, ph + CHEST, pw.z), cy = dot(B.y, pw.x, ph + CHEST, pw.z);
        let nearHid = 0, nearT = 0, anyT = false;
        const hiddenList = [];
        for (let dy = -win; dy <= win; dy++) for (let dx = -win; dx <= win; dx++) {
          if (!dx && !dy) continue;
          const qx = ptx + dx, qy = pty + dy;
          if (qx < 0 || qy < 0 || qx >= W || qy >= H) continue;
          const j = qy * W + qx;
          if (!isWalk[j]) continue;
          const qw = D.tileToWorld(qx, qy);
          const sx = dot(B.x, qw.x, hAt[j], qw.z) - cx, sy = dot(B.y, qw.x, hAt[j], qw.z) - cy;
          if (Math.abs(sx) > halfW || Math.abs(sy) > halfH) continue;
          let hidden = true;
          const base = sampleOf.get(j);
          for (let s = 0; s < SAMPLES.length && hidden; s++) {
            const h = hits[base + s];
            let covered = false;
            if (h) for (let k = 0; k < h.length && !covered; k += 4) {
              if (!h[k + 3]) { covered = true; break; }
              let keep = fadeOn ? keepAt(B, U, pw.x, ph, pw.z, h[k], h[k + 1], h[k + 2]) : 1;
              if (keep >= 0.5 && modelKind === 'bubble' && fadeOn) keep = Math.min(keep, bubbleKeep(B, pw.x, ph, pw.z, h[k], h[k + 1], h[k + 2], modelR));
              if (keep >= 0.5 && actorsR && Math.hypot(qw.x - pw.x, qw.z - pw.z) <= actorsR) keep = Math.min(keep, keepAt(B, U, qw.x, hAt[j], qw.z, h[k], h[k + 1], h[k + 2]));
              if (keep >= 0.5) covered = true;
            }
            if (!covered) hidden = false;
          }
          const near = Math.max(Math.abs(dx), Math.abs(dy)) <= NEAR;
          const isT = targets.has(j);
          pairs++; if (hidden) hid++;
          if (isT) {
            tPairs++; if (hidden) tHid++; if (near) anyT = true;
            const c = perT.get(j) || [0, 0]; c[0]++; if (hidden) c[1]++; perT.set(j, c);
          }
          if (hidden && near) {
            nearHid++; if (isT) nearT++;
            if (explainAt) { const h = hits[base + 1] || []; const top = []; for (let k = 0; k < h.length; k += 4) top.push([D.worldToTile(h[k], h[k + 2]).tx, D.worldToTile(h[k], h[k + 2]).ty, +h[k + 1].toFixed(1), h[k + 3]]); hiddenList.push({ q: [qx, qy], target: targets.get(j) || null, hitsOn1m: top.slice(0, 3) }); }
          }
        }
        if (nearHid) pNear++;
        if (anyT) pWithT++;
        if (nearT) pNearT++;
        perP.push([ptx, pty, nearHid]);
        if (explainAt && explainAt[0] === ptx && explainAt[1] === pty) explained.push({ preset, yawDeg: Math.round(yaw * 180 / Math.PI), hiddenNear: [...hiddenList] });
      }
      perP.sort((a, b) => b[2] - a[2]);
      out.runs.push({
        preset, yawDeg: Math.round(yaw * 180 / Math.PI),
        pairs, pairsHidden: pairs ? hid / pairs : 0,
        nearHidden: Ps.length ? pNear / Ps.length : 0,
        tPairs, tPairsHidden: tPairs ? tHid / tPairs : 0,
        tNearHidden: pWithT ? pNearT / pWithT : 0, pWithT,
        worst: perP.slice(0, worst).filter((w) => w[2] > 0),
        // each target hidden from some P: [tx, ty, what, hidden-from, in-frame-of]
        targetsHidden: [...perT].filter(([, c]) => c[1]).map(([j, c]) => [j % W, (j / W) | 0, targets.get(j), c[1], c[0]]),
      });
    }
  }
  if (explainAt) out.explained = explained;
  return out;
}

const pct = (v) => (v * 100).toFixed(1).padStart(5) + '%';
export function formatZone(r) {
  const lines = [`${r.zone}: ${r.P} player tiles near the rim, ${r.Q} walkable, ${r.targets} mob/NPC/POI tiles`];
  for (const x of r.runs) lines.push(`  ${x.preset.padEnd(7)} yaw ${String(x.yawDeg).padStart(3)}  pairs ${pct(x.pairsHidden)}  near ${pct(x.nearHidden)}  targets ${pct(x.tPairsHidden)}  near-target ${pct(x.tNearHidden)}  worst ${x.worst.map((w) => `(${w[0]},${w[1]}):${w[2]}`).join(' ')}`);
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (k, def) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : def; };
  const zones = arg('zones', ZONES.join(',')).split(',');
  const yaws = arg('yaws', '0,1,2,3').split(',').map((k) => YAWS[+k]);
  const presets = arg('presets', 'desktop,phone').split(',');
  const model = arg('model', 'shipped');
  const ex = arg('explain', null); // --explain tx,ty : list the hidden tiles within 3 of that P and what covers them
  const explainAt = ex ? ex.split(',').map(Number) : null;
  const res = [];
  for (const z of zones) {
    const t0 = Date.now();
    const r = sweepZone(z, { yaws, presets, explainAt, model });
    res.push(r);
    console.log(formatZone(r) + `  [${Date.now() - t0} ms]`);
    if (r.explained) for (const e of r.explained) console.log(`  explain ${e.preset} yaw ${e.yawDeg}: ` + JSON.stringify(e.hiddenNear));
  }
  const j = arg('json', null);
  if (j) fs.writeFileSync(j, JSON.stringify({ root: ROOT, edgeFade: FADE, model, results: res }, null, 1));
}
