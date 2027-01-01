import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { isFloor, tileToWorld } from '/shared/dungeon.js';
import { FACE_YAW } from './market.js';

const h01 = (a, k = 0) => { const s = Math.sin(a * 127.1 + k * 74.7) * 43758.5453; return s - Math.floor(s); };
export const CROWD_SEE = 46, CROWD_LIVE = 15;       // drawn within this many units of you; a full living rig within this many
const PAUSE = [2.5, 7], PACE = 1.5;
const EMOTES = ['wave', 'cheer', 'shrug', 'bow'];

export const lookOf = (i) => ({ fur: Math.floor(h01(i, 1) * 8), belly: Math.floor(h01(i, 2) * 4), eyes: Math.floor(h01(i, 3) * 4), eyeShape: Math.max(0, Math.floor(h01(i, 9) * 10) - 4), ears: Math.floor(h01(i, 4) * 3), tail: Math.floor(h01(i, 5) * 3), patch: Math.floor(h01(i, 6) * 3), chonk: Math.round(2 + 7 * h01(i, 7)), cheeks: Math.round(1 + 5 * h01(i, 8)) });
// Everyone, as { kind, x, y, z, yaw, look } and for a stroller { path: [[x, z]], loop }.
export function crowdPlan(d) {
  const mk = d.pois && d.pois.market, tr = d.pois && d.pois.trunk, out = [];
  if (!mk || !tr || !Array.isArray(mk.stalls)) return out;
  const busy = [...Object.values(d.pois.npcs || {}), ...Object.values(d.pois.stations || {}), ...(d.exits || []), d.spawn].filter(Boolean).map((p) => tileToWorld(p.tx, p.ty));
  const flat = (x, z) => { const o = tileToWorld(0, 0), u = tileToWorld(1, 0).x - o.x, tx = Math.round((x - o.x) / u), ty = Math.round((z - o.z) / u); return isFloor(d, tx, ty) && !d.heights[ty * d.W + tx]; };
  const free = (x, z, r = 2) => flat(x, z) && busy.every((b) => Math.hypot(b.x - x, b.z - z) >= r) && out.every((o) => Math.hypot(o.x - x, o.z - z) >= 0.95);
  const add = (kind, x, z, yaw, more) => out.push({ kind, x, y: 0, z, yaw, look: lookOf(out.length + 1), ...more });
  mk.stalls.forEach((s, i) => {
    if (!s.face) return;
    const a = tileToWorld(s.tx, s.ty), b = tileToWorld(s.tx + 1, s.ty + 1), along = s.face === 's' || s.face === 'n';
    const cx = along ? (a.x + b.x) / 2 : a.x, cz = along ? a.z : (a.z + b.z) / 2, yaw = FACE_YAW[s.face], c = Math.cos(yaw), n = Math.sin(yaw);
    const at = (lx, lz) => [cx + lx * c + lz * n, cz - lx * n + lz * c];
    const [kx, kz] = at(i % 2 ? 0.55 : -0.55, -0.86);
    add('keeper', kx, kz, yaw, { y: 0.5 }); out[out.length - 1].look.hat = 'apron';
    const many = Math.floor(h01(i, 11) * 2.6);
    for (let k = 0; k < many; k++) { const [x, z] = at((k ? 0.85 : -0.75) + 0.3 * (h01(i, 12 + k) - 0.5), 1.75 + 0.35 * h01(i, 14 + k)); if (free(x, z)) add('shopper', x, z, yaw + Math.PI + 0.5 * (h01(i, 16 + k) - 0.5)); }
  });
  const c = tileToWorld(tr.cx, tr.cy), R = (tr.r + 2.4) * (tileToWorld(1, 0).x - tileToWorld(0, 0).x);
  for (let k = 0; k < 4; k++) {   // two friends with something to say
    const a = 0.6 + k * 1.62, x = c.x + Math.cos(a) * (R + 3.2), z = c.z + Math.sin(a) * (R + 3.2), t = k * 1.1;
    const p = [x + Math.sin(t) * 0.62, z + Math.cos(t) * 0.62], q = [x - Math.sin(t) * 0.62, z - Math.cos(t) * 0.62];
    if (free(...p) && free(...q)) { add('friend', ...p, t + Math.PI); add('friend', ...q, t); }
  }
  const N = 28, ring = [];
  for (let i = 0; i < N; i++) { const a = i / N * Math.PI * 2; ring.push([c.x + Math.cos(a) * R, c.z + Math.sin(a) * R]); }
  if (ring.every(([x, z]) => flat(x, z))) for (let k = 0; k < 4; k++) { const from = k * 7 + 2, path = ring.map((_, i) => ring[(from + (k % 2 ? N - i : i)) % N]); add('stroller', ...path[0], 0, { path, loop: true }); }
  return out;
}

// THE FAR FIGURE: a rig is a dozen draw calls, and forty of them is a phone's whole budget. Further off than CROWD_LIVE
// a squirrel is its own standing pose baked to one mesh, which is all you can see of it.
export function farFigure(group) {
  const list = [], inv = new THREE.Matrix4();
  group.updateMatrixWorld(true); inv.copy(group.matrixWorld).invert();
  group.traverseVisible((n) => {
    if (!n.isMesh || Array.isArray(n.material) || n.material.transparent) return;
    let src = n.geometry;
    if (n.morphTargetInfluences && src.morphAttributes.position) {   // the tail's broad plume is a shape: bake it in
      src = src.clone(); const p = src.attributes.position, rel = src.morphTargetsRelative, base = p.array.slice();
      n.morphTargetInfluences.forEach((w, k) => { const q = src.morphAttributes.position[k]; if (w) for (let i = 0; i < base.length; i++) p.array[i] += w * (rel ? q.array[i] : q.array[i] - base[i]); });
    }
    const g = (src.index ? src.toNonIndexed() : src.clone()).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, n.matrixWorld));
    g.morphAttributes = {}; g.morphTargetsRelative = false;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.color || g.attributes.color.itemSize !== 3) { const c = n.material.color || new THREE.Color(1, 1, 1), a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); }
    if (!g.attributes.normal) g.computeVertexNormals();
    list.push(g);
  });
  const m = new THREE.Mesh(mergeGeometries(list), FAR); m.castShadow = true; return m;
}
const FAR = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }); FAR.userData.shared = true;

let folk = [], scene = null;
export function openCrowd(d, sc, make, dress) {
  closeCrowd(); scene = sc;
  folk = crowdPlan(d).map((p, i) => {
    const entity = make(p.look); if (p.look.hat || i % 2) dress(entity, p.look);
    const far = farFigure(entity.group);
    entity.group.position.set(p.x, p.y, p.z); entity.group.rotation.y = p.yaw; sc.add(entity.group); far.visible = false; sc.add(far);
    entity.group.visible = false;
    return { ...p, entity, far, t: h01(i, 21) * 10, at: 0, wait: PAUSE[1] * h01(i, 22), st: { moving: false, emoteKind: null, emoteT: 0 }, next: 3 + 9 * h01(i, 23) };
  });
  return folk.length;
}
export function closeCrowd() { for (const f of folk) { scene.remove(f.entity.group); f.entity.group.traverse((o) => { if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose(); }); scene.remove(f.far); f.far.geometry.dispose(); } folk = []; }
const turn = (g, yaw, k) => { g.rotation.y += Math.atan2(Math.sin(yaw - g.rotation.y), Math.cos(yaw - g.rotation.y)) * k; };
export function tickCrowd(dt, me, animate, emoteS) {
  for (const f of folk) {
    const g = f.entity.group, d = me ? Math.hypot(g.position.x - me.x, g.position.z - me.z) : 0;
    const near = d < CROWD_LIVE + (g.visible ? 1.5 : 0);
    g.visible = near; f.far.visible = !near && d < CROWD_SEE;
    f.t += dt; const st = f.st;
    if (f.path) {
      if (f.wait > 0) { f.wait -= dt; st.moving = false; }
      else {
        const to = f.path[(f.at + 1) % f.path.length], dx = to[0] - g.position.x, dz = to[1] - g.position.z, l = Math.hypot(dx, dz);
        // give way: a stroller stops short of you, and does not walk through you
        const block = me && Math.hypot(me.x - g.position.x - dx / (l || 1) * 0.8, me.z - g.position.z - dz / (l || 1) * 0.8) < 0.9;
        st.moving = !block;
        if (!block) { const step = Math.min(l, PACE * dt); g.position.x += dx / (l || 1) * step; g.position.z += dz / (l || 1) * step; turn(g, Math.atan2(dx, dz), Math.min(1, dt * 7)); }
        if (l < 0.12) { f.at = (f.at + 1) % f.path.length; if (f.at % 7 === 0) f.wait = PAUSE[0] + (PAUSE[1] - PAUSE[0]) * Math.random(); }
      }
    } else {
      // a keeper turns to whoever is at the counter; everyone else keeps to their business
      const greet = f.kind === 'keeper' && me && d < 4.2;
      turn(g, greet ? Math.atan2(me.x - g.position.x, me.z - g.position.z) : f.yaw, Math.min(1, dt * 5));
      if (greet && !f.met) { f.met = true; st.emoteKind = 'wave'; st.emoteT = 0; } else if (d > 9) f.met = false;
      if (f.kind !== 'shopper' && !st.emoteKind && (f.next -= dt) < 0) { f.next = 7 + 12 * Math.random(); st.emoteKind = EMOTES[Math.floor(Math.random() * EMOTES.length)]; st.emoteT = 0; }
    }
    if (st.emoteKind) { st.emoteT += dt; if (st.moving || st.emoteT > (emoteS[st.emoteKind] ?? 2)) st.emoteKind = null; }
    if (near) animate(f.entity, st, f.t);
    else { f.far.position.copy(g.position); f.far.rotation.y = g.rotation.y; if (st.moving) f.far.position.y += 0.07 * Math.abs(Math.sin(f.t * 7)); }
  }
}
