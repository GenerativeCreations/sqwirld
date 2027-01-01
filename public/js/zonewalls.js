import * as THREE from 'three';
import { TILE, hasFloorGeometry, bridgeAt, heightAt } from '/shared/dungeon.js';
import { bole, lump, shard } from './bark.js';

const h01 = (a, b, k) => { const s = Math.sin(a * 127.1 + b * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (a, b, h, n = 6) => new THREE.CylinderGeometry(a, b, h, n);
const tube = (a, b, h, n = 6) => new THREE.CylinderGeometry(a, b, h, n, 1, true); // no ends: where they never show
const disc = (r, n) => new THREE.CircleGeometry(r, n);
const cone = (r, h, n = 5) => new THREE.ConeGeometry(r, h, n);
const ball = (r, d = 0) => new THREE.IcosahedronGeometry(r, d);
const TAU = Math.PI * 2;
// a cut stone, worn in toward its top so every edge catches a little light
const block = (w, h, d) => { const g = new THREE.CylinderGeometry(0.665, 0.7071, 1, 4, 1); g.rotateY(Math.PI / 4); g.scale(w, h, d); return g; };
const lerpHex = (a, b, k) => new THREE.Color(a).lerp(new THREE.Color(b), k).getHex();

// a tapering limb through points [[x,y,z,r],...]
function limb(E, hex, pts, n = 6) {
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay, az, ar] = pts[i - 1], [bx, by, bz, br] = pts[i];
    const d = new THREE.Vector3(bx - ax, by - ay, bz - az), l = d.length(); if (l < 1e-4) continue;
    e.setFromQuaternion(q.setFromUnitVectors(up, d.divideScalar(l)));
    E.put(cyl(br, ar, l * 1.06, n), hex, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, e.x, e.y, e.z);
  }
}
const arc = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));

// A mushroom: a stem that swells at the foot, a domed cap, a paler rim, spots.
function mushroom(E, x, y, z, s, col, seed, fine) {
  const lean = (seed - 0.5) * 0.4;
  E.put(cyl(0.16 * s, 0.3 * s, 1.5 * s, 7), col.stem, x + lean * 0.4 * s, y + 0.75 * s, z, 0, seed * 6, -lean);
  const cx = x + lean * 1.1 * s, cy = y + 1.45 * s;
  E.put(new THREE.SphereGeometry(0.95 * s, 10, 5, 0, TAU, 0, Math.PI / 2), col.cap, cx, cy, z, 0, seed * 6, -lean, 1, 0.75, 1);
  E.put(cyl(0.95 * s, 0.5 * s, 0.16 * s, 10), col.gill, cx, cy - 0.06 * s, z, 0, seed * 6, -lean);
  if (fine) for (let k = 0; k < 4; k++) { const a = k * 1.7 + seed * 6; E.put(ball(0.13 * s), col.spot, cx + Math.cos(a) * 0.6 * s, cy + 0.5 * s, z + Math.sin(a) * 0.6 * s); }
}

const cap = (E, c, x, z, hex) => { E.put(box(TILE, 0.5, TILE), hex, x, Math.min(c.h, c.nearH) - 0.2, z); return true; };
// The common opening: flush beside an exit, a low mound one tile out. True when the cell is done.
function low(E, c, x, z, foot, mound, r) {
  if (c.near === 1) return cap(E, c, x, z, foot);
  if (c.near === 2) { if (c.depth <= 2) E.put(lump(1.15, E.fine < 1, r), mound, x, c.h + 0.05, z, r * 6, r * 9, 0, 1.15, 0.85, 1.15); else if (c.depth === 3 || c.enclosed) E.put(box(TILE * 1.05, 1.2, TILE * 1.05), foot, x, c.h + 0.3, z); return true; }
  return false;
}
const back = (E, c, x, z, hex, r, y = 5) => { const hb = y + r * 1.8;
  if (c.depth > 3) { E.put(new THREE.PlaneGeometry(TILE * 1.05, TILE * 1.05), hex, x, c.h + 5.6, z, -Math.PI / 2); return; } // deep inside a mass only its top can be seen
  E.put(box(TILE * 1.05, hb, TILE * 1.05), hex, x, c.h + hb / 2 - 0.4, z); };

// ── burrow: a bank of packed earth, roots looping out of it, toadstools along the top (the Warren) ──
function burrow(E, c, x, z, { col, touch, out }) {
  const r1 = h01(c.tx, c.ty, 1), r2 = h01(c.tx, c.ty, 2), r3 = h01(c.tx, c.ty, 3), [ox, oz] = out;
  if (low(E, c, x, z, col.deep, col.mid, r1)) return;
  if (c.depth === 1) {
    E.put(lump(1.7, touch, r1, true), r2 < 0.5 ? col.mid : col.dark, x + ox * 0.35, c.h + 1.1, z + oz * 0.35, r1 * 6, r2 * 6, 0, 1, 1.35 + r3 * 0.35, 1);
    E.put(box(TILE, 2.2, TILE), col.dark, x + ox * 0.3, c.h + 0.6, z + oz * 0.3);
    if (r3 < 0.6) { // a root comes out of the bank, hangs, and goes back in
      const w = 0.7 + r1 * 0.9, px = -oz, pz = ox, y0 = c.h + 1.5 + r2 * 1.1;
      limb(E, col.light, arc(touch ? 4 : 6, (u) => { const a = (u - 0.5) * 2; return [x - ox * (0.95 + 0.35 * (1 - a * a)) + px * a * w, y0 - (1 - a * a) * (0.7 + r3), z - oz * (0.95 + 0.35 * (1 - a * a)) + pz * a * w, 0.15 - 0.05 * Math.abs(a)]; }), 5);
    }
    if (!touch && r1 < 0.34) mushroom(E, x + ox * 0.4, c.h + 2.35 + r3 * 0.35, z + oz * 0.4, 0.55 + r2 * 0.35, col, r3, false);
  } else if (c.depth === 2) E.put(lump(2.3, touch, r1), col.dark, x, c.h + 2.3 + r1, z, r1 * 6, r2 * 6, 0, 1, 1.4, 1);
  else if (c.depth === 3 || c.enclosed) back(E, c, x, z, col.deep, r1);
}

// ── logs: the woodpile. Cut ends to the room, pale rings, moss on the top course (the Cellar, the Oak's heart) ──
function logs(E, c, x, z, { col, touch, out }) {
  const r1 = h01(c.tx, c.ty, 4), r2 = h01(c.tx, c.ty, 5), [ox, oz] = out;
  if (low(E, c, x, z, col.deep, col.dark, r1)) return;
  if (c.depth === 1) {
    E.put(box(TILE, 3.1, TILE), col.deep, x + ox * 0.35, c.h + 1.3, z + oz * 0.35);
    const straight = Math.abs(ox) > 0.9 || Math.abs(oz) > 0.9, dx = Math.abs(ox) >= Math.abs(oz) ? Math.sign(ox) : 0, dz = dx ? 0 : Math.sign(oz) || 1;
    const px = -dz, pz = dx, ry = dx ? Math.PI / 2 : 0;
    if (straight) for (let k = 0; k < (touch ? 2 : 3); k++) for (let j = 0; j < (touch || k === 1 ? 1 : 2); j++) {
      const R = (touch ? 0.86 : k === 1 ? 0.66 : 0.52) + h01(c.tx * 3 + j, c.ty, 6 + k) * 0.1, s = touch || k === 1 ? 0 : (j - 0.5) * 1.02, y = c.h + (touch ? 0.7 + k * 1.6 : 0.45 + k * 0.98), poke = 0.75 + h01(c.tx, c.ty * 3 + j, 9 + k) * 0.4;
      const lx = x - dx * poke * 0.6 + px * s, lz = z - dz * poke * 0.6 + pz * s;
      E.detail = true; // far off, the cut ends stand for the whole log
      E.put(tube(R, R, 1.7, touch ? 5 : 8), (k + j) % 2 ? col.mid : col.dark, lx, y, lz, Math.PI / 2, 0, ry ? -Math.PI / 2 : 0);
      E.detail = false;
      const face = Math.atan2(-dx, -dz);
      E.put(disc(R, touch ? 5 : 8), col.cut, lx - dx * 0.85, y, lz - dz * 0.85, 0, face, 0);
      if (!touch) E.put(disc(R * 0.5, 7), col.ring, lx - dx * 0.86, y, lz - dz * 0.86, 0, face, 0);
    } else E.put(bole(1.15, 1.35, 3.4 + r1, touch, r2), col.mid, x, c.h + 1.5, z, 0, r2 * 6, 0);                    // a corner is an upright post
    if (!touch && r2 < 0.3) E.put(ball(0.8, 0), col.leaf, x + ox * 0.2, c.h + 3.1, z + oz * 0.2, r1 * 6, r2 * 9, 0, 1.3, 0.5, 1.3);
  } else if (c.depth === 2) E.put(bole(0.95, 1.3, 5 + r1 * 3, touch, r1, true), r2 < 0.5 ? col.dark : col.mid, x, c.h + 2.2 + r1 * 1.4, z, 0, r1 * 6, 0);
  else if (c.depth === 3 || c.enclosed) back(E, c, x, z, col.deep, r1);
}

// ── fungus: rotten heartwood with brackets growing in tiers and toadstools the size of trees (the Rotheart) ──
function fungus(E, c, x, z, { col, touch, out }) {
  const r1 = h01(c.tx, c.ty, 11), r2 = h01(c.tx, c.ty, 12), r3 = h01(c.tx, c.ty, 13), [ox, oz] = out;
  if (low(E, c, x, z, col.deep, col.dark, r1)) return;
  if (c.depth === 1) {
    const hb = 3.3 + r1 * 1.3;
    E.put(bole(1.0, 1.35, hb, touch, r1), r2 < 0.5 ? col.mid : col.dark, x + ox * 0.3, c.h + hb / 2 - 0.4, z + oz * 0.3, 0, r1 * 6, 0, 1.08, 1, 1.08);
    if (r3 < 0.62) for (let k = 0; k < (touch ? 1 : 3); k++) {
      const s = 0.95 - k * 0.2, a = Math.atan2(-ox, -oz) + (h01(c.tx, c.ty, 14 + k) - 0.5) * 0.9, y = c.h + 0.8 + k * 0.85 + r1 * 0.5;
      const bx = x + ox * 0.3 + Math.sin(a) * 0.95, bz = z + oz * 0.3 + Math.cos(a) * 0.95;
      E.put(cyl(0.82 * s, 0.5 * s, 0.24, 9), col.cap, bx, y, bz, 0.12, a, 0);
      E.put(cyl(0.88 * s, 0.86 * s, 0.07, 9), col.spot, bx, y + 0.02, bz, 0.12, a, 0);
    }
  } else if (c.depth === 2) {
    const hb = 4.6 + r1 * 1.6; E.put(bole(1.05, 1.4, hb, touch, r2, true), col.dark, x, c.h + hb / 2 - 0.4, z, 0, r2 * 6, 0, 1.1, 1, 1.1);
    if (r3 < 0.2) mushroom(E, x, c.h + hb - 0.9, z, 1.1 + r2 * 0.8, col, r1, !touch);
  } else if (c.depth === 3 || c.enclosed) back(E, c, x, z, col.deep, r1, 5.4);
}

// ── crystal: dark stone split open by leaning blades of light (the Sunless Root, some of the Depths) ──
function crystal(E, c, x, z, { col, touch, out }) {
  const r1 = h01(c.tx, c.ty, 21), r2 = h01(c.tx, c.ty, 22), r3 = h01(c.tx, c.ty, 23), [ox, oz] = out;
  if (low(E, c, x, z, col.deep, col.dark, r1)) return;
  const blade = (bx, by, bz, s, a, tilt, hex) => { const l = 2.6 * s, dx = Math.sin(a) * Math.sin(tilt), dz = Math.cos(a) * Math.sin(tilt), dy = Math.cos(tilt);
    const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, dy, dz))); E.put(shard(l, 0.74 * s), hex, bx, by, bz, e.x, e.y, e.z); };
  if (c.depth === 1) {
    E.put(lump(1.65, touch, r1, true), r2 < 0.5 ? col.dark : col.mid, x + ox * 0.3, c.h + 1.0, z + oz * 0.3, r1 * 6, r2 * 6, 0, 1, 1.45, 1);
    E.put(box(TILE, 2.4, TILE), col.dark, x + ox * 0.35, c.h + 0.7, z + oz * 0.35);
    if (r3 < 0.4) for (let k = 0; k < (touch ? 2 : 4); k++) { const a = Math.atan2(-ox, -oz) + (k - 1.5) * 0.7; blade(x - ox * 0.5, c.h + 1.3 + r1, z - oz * 0.5, 0.5 + h01(c.tx, c.ty, 24 + k) * 0.6, a, 0.35 + k * 0.12, k % 2 ? col.glow : col.pale); }
  } else if (c.depth === 2) {
    E.put(lump(2.1, touch, r1), col.dark, x, c.h + 2.2, z, r1 * 6, r2 * 6, 0, 1, 1.5, 1);
    if (r3 < 0.24) for (let k = 0; k < 3; k++) blade(x, c.h + 3.6, z, 1.1 + h01(c.tx, c.ty, 27 + k), r1 * 6 + k * 2.1, 0.18 + k * 0.14, k ? col.glow : col.pale);
  } else if (c.depth === 3 || c.enclosed) back(E, c, x, z, col.deep, r1);
}

// ── ribs: banks of frost, a long dead thing's ribs curving over them (the Cold Marrow) ──
function ribs(E, c, x, z, { col, touch, out }) {
  const r1 = h01(c.tx, c.ty, 31), r2 = h01(c.tx, c.ty, 32), r3 = h01(c.tx, c.ty, 33), [ox, oz] = out;
  if (low(E, c, x, z, col.dark, col.snow, r1)) return;
  if (c.depth === 1) {   // blue ice, split into leaning columns, with the snow blown up against its foot
    E.put(box(TILE * 1.02, 2.4, TILE * 1.02), col.deep, x + ox * 0.95, c.h + 0.5, z + oz * 0.95);
    E.put(new THREE.CylinderGeometry(0.75, 1.25, 1.9 + r3 * 0.7, 6), col.deep, x + ox * 0.4, c.h + 0.6, z + oz * 0.4, 0, r1 * 6, 0);
    for (let k = 0; k < (touch ? 2 : 4); k++) {
      const q = h01(c.tx, c.ty, 34 + k), w = h01(c.tx, c.ty, 38 + k), side = (k - 1.5) * 0.52, tall = 2.3 + q * 2.9, g = new THREE.CylinderGeometry(0.3 + w * 0.2, 0.62 + w * 0.2, tall, 5);
      E.put(g, [col.mid, col.ice, col.mid, col.deep][Math.floor(q * 3.99)], x + ox * (0.25 + 0.5 * w) - oz * side, c.h + tall / 2 - 0.3, z + oz * (0.25 + 0.5 * w) + ox * side, (w - 0.5) * 0.3 - oz * 0.08, q * 6, (q - 0.5) * 0.3 + ox * 0.08);
    }
    if (r1 < 0.75) E.put(lump(1.05, touch, r2), col.snow, x - ox * 0.25 + oz * (r3 - 0.5), c.h + 0.02, z - oz * 0.25 + ox * (r3 - 0.5), 0, r1 * 6, 0, 1.5, 0.5, 1.5);
  } else if (c.depth === 2) {
    E.put(lump(2.1, touch, r1), col.mid, x, c.h + 1.5, z, 0, r2 * 6, 0, 1.1, 1.2, 1.1);
    E.put(lump(2, touch, r3), col.snow, x, c.h + 3.7 + r1 * 0.7, z, 0, r1 * 6, 0, 1.3, 0.5, 1.3);
    if ((c.tx * 2 + c.ty * 3) % 6 === 0 && ox + oz <= 0) {   // (never on the side the camera looks in from) a rib: up out of the bank, over, and in toward the floor
      const H = 9.5 + r1 * 2.5, R = 5.2 + r2 * 1.2;
      limb(E, col.bone, arc(touch ? 6 : 11, (u) => [x + ox * Math.sin(u * 2.5) * 2 - ox * R * u * u, c.h + 0.6 + H * Math.sin(u * 1.75), z + oz * Math.sin(u * 2.5) * 2 - oz * R * u * u, 0.86 * (1 - u * 0.8) + 0.1 * Math.sin(u * 9)]), touch ? 6 : 8);
      E.put(ball(1.35, 1), col.bone, x, c.h + 1.8, z, 0, r1 * 6, 0, 1.2, 0.8, 1.2);
    }
  } else if (c.depth === 3 || c.enclosed) { back(E, c, x, z, col.deep, r1, 3.4); E.put(lump(1.75, true, r2), col.snow, x, c.h + 3.6 + r1, z, 0, r2 * 6, 0, 1.3, 0.55, 1.3); }
}

// ── ruin: courses of cut stone broken off at different heights, columns, ivy (the Shade Gate, the Watcher's Throne) ──
function ruin(E, c, x, z, { col, touch, out }) {
  const r1 = h01(c.tx, c.ty, 41), r2 = h01(c.tx, c.ty, 42), r3 = h01(c.tx, c.ty, 43), [ox, oz] = out;
  if (c.near === 1) { cap(E, c, x, z, col.dark); return; }
  if (c.near === 2) { E.put(box(TILE, 1.2, TILE), col.mid, x, c.h + 0.1, z); return; }
  const col4 = [col.mid, col.light, col.dark, col.mid];
  if (c.depth === 1) {
    const rows = 3 + Math.floor(r1 * 2.4);
    for (let k = 0; k < rows; k++) { // each course steps out or in a hair, every other one is split
      const y = c.h + 0.35 + k * 0.86, j = (h01(c.tx, c.ty, 44 + k) - 0.5) * 0.22, hx = col4[Math.floor(h01(c.tx, c.ty, 50 + k) * 4)], tw = (h01(c.tx, c.ty, 56 + k) - 0.5) * 0.1;
      if (k % 2 || touch) E.put(block(TILE * 1.06, 0.88, TILE * 1.06), hx, x + ox * (0.18 + j), y, z + oz * (0.18 + j), 0, tw, 0);
      else for (const s of [-1, 1]) E.put(block(Math.abs(oz) > 0.5 ? TILE / 2 : TILE * 1.06, 0.88, Math.abs(oz) > 0.5 ? TILE * 1.06 : TILE / 2), s > 0 ? hx : col.mid, x + ox * (0.18 + j) + (Math.abs(oz) > 0.5 ? s * TILE / 4 : 0), y, z + oz * (0.18 + j) + (Math.abs(oz) > 0.5 ? 0 : s * TILE / 4), 0, tw * s, 0);
    }
    if (r2 < 0.55) E.put(ball(0.9, 0), col.moss, x + ox * 0.1, c.h + rows * 0.86 - 0.1, z + oz * 0.1, 0, r1 * 6, 0, 1.25, 0.32, 1.1);
    else if (r3 > 0.5) E.put(block(0.9 + r1 * 0.4, 0.6, 0.8), col.light, x, c.h + rows * 0.86 + 0.2, z, 0.12, r1 * 6, 0.1);
    if ((c.tx * 3 + c.ty * 5) % 9 === 0) { // a column engaged in the wall: whole ones wear a capital
      const whole = r2 < 0.55, H = whole ? 6.4 : 2.8 + r3 * 2.4, px = x - ox * 0.55, pz = z - oz * 0.55;
      E.put(box(1.5, 0.5, 1.5), col.dark, px, c.h + 0.2, pz); E.put(cyl(0.5, 0.62, H, 10), col.light, px, c.h + H / 2 + 0.3, pz);
      if (whole) { E.put(cyl(0.85, 0.5, 0.5, 8), col.light, px, c.h + H + 0.5, pz); E.put(box(1.8, 0.42, 1.8), col.mid, px, c.h + H + 0.92, pz); }
      else E.put(cyl(0.3, 0.52, 0.5, 6), col.light, px + 0.08, c.h + H + 0.45, pz, 0.25, 0, 0.2);
    }
    if (r3 < 0.26) { E.put(ball(0.75, 0), col.leaf, x - ox * 0.6, c.h + rows * 0.86, z - oz * 0.6, r1 * 6, r2 * 6, 0, 1.2, 0.8, 1.2); E.put(ball(0.55, 0), col.leaf, x - ox * 0.8, c.h + rows * 0.86 - 1, z - oz * 0.8, r2 * 6, r1 * 6, 0, 0.9, 1.3, 0.9); }
  } else if (c.depth === 2) {
    const n = 2 + Math.floor(r1 * 2.6), hb = n * 1.72 + 0.4; for (let k = 0; k < n; k++) E.put(block(TILE * 1.08, 1.78, TILE * 1.08), col4[Math.floor(h01(c.tx, c.ty, 57 + k) * 4)], x + (h01(c.tx, c.ty, 60 + k) - 0.5) * 0.3, c.h + 0.4 + k * 1.72, z + (h01(c.tx, c.ty, 63 + k) - 0.5) * 0.3, 0, (r2 - 0.5) * 0.16, 0);
    if (r2 < 0.4) E.put(ball(1.1, 0), col.moss, x, c.h + hb - 0.5, z, 0, r1 * 6, 0, 1.2, 0.3, 1.2);
    if (r3 < 0.12) E.put(box(0.9, 3.4, 0.9), col.light, x, c.h + hb + 1, z, 0, r1 * 6, 0.1);
  } else if ((c.depth === 3 && r2 < 0.8) || c.enclosed) back(E, c, x, z, col.dark, r1, 3.6);
}

// ── nest: branches woven round the rim, down in the gaps, great feathers standing up behind (the Roost, the Aerie) ──
// One branch along x, `l` long: it bows, crooks at a knot, narrows to its tip and carries a twig. Painted dark in the
// middle of the weave and pale at the broken ends (the paint multiplies the piece's own colour).
function branch(l, r, bow, k, twig) {
  const S = 5, N = 5, v = [], t = [], ring = (u) => { const y = bow * (1 - (2 * u - 1) ** 2) + r * 0.9 * Math.sin(u * 9 + k * 7), z = bow * 0.6 * Math.sin(u * 5 + k * 6), q = r * (1.12 - 0.72 * u) * (Math.abs(u - 0.4 - k * 0.2) < 0.11 ? 1.28 : 1); return Array.from({ length: N }, (_, i) => { const a = i / N * TAU; return [(u - 0.5) * l, y + Math.cos(a) * q, z + Math.sin(a) * q]; }); };
  const tri = (a, b, c, m, n) => { v.push(...a, ...b, ...c); for (const w of [m, n, n]) t.push(w, w, w); };
  let A = ring(0); const e0 = [-0.5 * l, A.reduce((q, p) => q + p[1] / N, 0), A.reduce((q, p) => q + p[2] / N, 0)];
  for (let i = 0; i < N; i++) tri(e0, A[i], A[(i + 1) % N], 1.7, 1.5);
  for (let g = 1; g <= S; g++) { const B = ring(g / S), w0 = 0.86 + 0.5 * ((g - 1) / S) ** 2, w1 = 0.86 + 0.5 * (g / S) ** 2; for (let i = 0; i < N; i++) { const m = (i + 1) % N, sh = 0.9 + 0.2 * ((i * 2 + g) % 3) / 2; tri(A[i], B[i], B[m], w0 * sh, w1 * sh); tri(A[i], B[m], A[m], w0 * sh, w1 * sh); } A = B; }
  if (twig) { const [bx, by, bz] = A[0].map((q, i) => (i ? q : 0.12 * l)), h = l * 0.2; for (const d of [-1, 1]) tri([bx - 0.05, by - 0.03, bz], [bx + 0.05, by - 0.03, bz + 0.05 * d], [bx + h, by + h * 0.75, bz + h * 0.4], 1, 1.4), tri([bx + 0.05, by - 0.03, bz + 0.05 * d], [bx - 0.05, by - 0.03, bz], [bx + h, by + h * 0.75, bz + h * 0.4], 1, 1.4); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(t, 3)); g.computeVertexNormals(); return g;
}
function nest(E, c, x, z, { col, touch, out }) {
  const r1 = h01(c.tx, c.ty, 61), r2 = h01(c.tx, c.ty, 62), r3 = h01(c.tx, c.ty, 63), [ox, oz] = out, along = Math.atan2(-oz, ox) + Math.PI / 2;
  if (c.near === 1) { cap(E, c, x, z, col.dark); return; }
  const H4 = [col.mid, col.light, lerpHex(col.mid, 0x8a8478, 0.45), lerpHex(col.pale, 0x9a948a, 0.3), lerpHex(col.dark, col.mid, 0.6)];
  const deep = lerpHex(col.dark, col.mid, 0.42);   // packed mud and bark: near black, it read as a slab with sticks on it
  const lay = (y, l, r, yaw, tilt, a, off) => { const g = branch(l, r, (a - 0.35) * 0.75, a, !touch && a > 0.45); E.put(g, H4[Math.floor(a * 4.99)], x + ox * off, y, z + oz * off, 0, yaw + (a > 0.5 ? Math.PI : 0), tilt); };
  if (c.depth === 1) {
    const top = c.near === 2 ? 1.1 : 2.5 + r1 * 0.7;
    E.put(lump(1.5, touch, r1), deep, x + ox * 0.95, c.h + top * 0.26, z + oz * 0.95, r1 * 6, r2 * 6, 0, 1, top * 0.42, 1);
    const n = touch ? 5 : c.near === 2 ? 4 : 11;
    for (let k = 0; k < n; k++) { const a = h01(c.tx, c.ty, 64 + k), b = h01(c.tx, c.ty, 80 + k), over = k % 2 ? 1 : -1;   // woven: each course leans across the last
      lay(c.h + 0.12 + (k / n) * top + b * 0.2, 2.9 + a * 1.7, 0.1 + b * 0.1, along + over * (0.12 + a * 0.22), over * (0.1 + b * 0.24), b, -0.3 - 0.35 * (1 - (2 * k / n - 1) ** 2) + (k / n) * 0.7); }
    if (c.near > 2 && !touch) {
      for (let k = 0; k < 2; k++) { const a = h01(c.tx, c.ty, 96 + k); lay(c.h + top + 0.15 * k, 1.7 + a, 0.075, along + (a - 0.5) * 2.4, 0.5 + a * 0.5, a, 0.2); }   // ends that stick up out of the rim
      if (r2 < 0.3) for (let k = 0; k < 3; k++) E.put(ball(0.34 - 0.06 * k, 1), col.down, x - ox * (0.45 - 0.1 * k) + oz * 0.36 * (k - 1), c.h + 0.45 + r3 * 1.5 + 0.1 * k, z - oz * (0.45 - 0.1 * k) - ox * 0.36 * (k - 1), r1 * 6, k, 0, 1.3, 0.62, 1.3);   // down, tucked in tufts
      else if (r2 > 0.8) feather(E, x - ox * 0.45, c.h + 0.8 + r3, z - oz * 0.45, 1.5 + r1 * 0.6, along + 0.3, 0.55 * (r3 < 0.5 ? 1 : -1), col);
    }
  } else if (c.near === 2) return;
  else if (c.depth === 2) {
    E.put(lump(1.8, touch, r1), deep, x, c.h + 0.6, z, r1 * 6, r2 * 6, 0, 1.1, 0.8, 1.1);
    for (let k = 0; k < (touch ? 2 : 7); k++) { const a = h01(c.tx, c.ty, 90 + k); lay(c.h + 1.2 + k * 0.36, 3.8 + a * 1.8, 0.13 + a * 0.06, along + (k % 2 ? 0.35 : -0.35) + (a - 0.5) * 0.7, (a - 0.5) * 0.5, a, 0); }
    if (r3 < 0.12) feather(E, x, c.h + 2.2, z, 3.4 + r1 * 1.8, along + 0.7 * (r1 - 0.5), (r2 - 0.5) * 0.9, col);
  }
}
function feather(E, x, y, z, L, yaw, lean, col) {
  const px = Math.cos(yaw), pz = -Math.sin(yaw), at = (u, s) => [x + px * (lean * L * u * u + s), y + L * u, z + pz * (lean * L * u * u + s)];
  limb(E, col.pale, arc(5, (u) => [...at(u, 0), 0.12 * (1 - u * 0.8)]), 5);
  // the vane: barbs that sweep up and out from the quill and lie over one another, so the edge is a smooth lance
  // with a split in it, not a rack of slats
  const N = 13, bands = [[], [], []], wide = (u) => L * 0.13 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.08 + 0.92 * u)), 0.7);
  for (let i = 0; i < N; i++) for (const s of [-1, 1]) {
    const u = 0.16 + i * 0.062, w = wide((u - 0.1) / 0.92) * (s > 0 ? 1 : 0.72), gap = (i === 4 && s > 0) || (i === 8 && s < 0) ? 0.035 : 0, up = 0.085;
    const P = (q, k, d) => { const e = at(Math.min(1.02, q), s * k); return [e[0] - pz * d, e[1], e[2] + px * d]; };
    const f = [P(u, 0, 0), P(u + 0.085 - gap, 0, 0), P(u + 0.075 + up - gap, w, 0.05 * L * 0.2), P(u + up, w * 0.96, 0.05 * L * 0.2)], B = bands[u > 0.74 ? 2 : i % 4 === 2 ? 1 : 0];
    for (const [m, n, o] of [[0, 1, 2], [0, 2, 3], [0, 2, 1], [0, 3, 2]]) B.push(...f[m], ...f[n], ...f[o]);
  }
  bands.forEach((v, k) => { if (!v.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); E.put(g, [col.vane, col.bar, col.tip][k], 0, 0, 0); });
}

// ── trunks: the feet of trees too big to see the top of, mossed, lamps of fungus in the bark (the Hollow Deep) ──
function trunks(E, c, x, z, { col, touch, out }) {
  const r1 = h01(c.tx, c.ty, 101), r2 = h01(c.tx, c.ty, 102), r3 = h01(c.tx, c.ty, 103), [ox, oz] = out;
  if (low(E, c, x, z, col.deep, col.moss, r1)) return;
  if (c.depth === 1) {
    E.put(lump(1.45, touch, r1), r2 < 0.45 ? col.moss : col.mid, x + ox * 0.3, c.h + 0.6, z + oz * 0.3, r1 * 6, r2 * 6, 0, 1.1, 1.1, 1.1);
    E.put(box(TILE, 2, TILE), col.dark, x + ox * 0.4, c.h + 0.4, z + oz * 0.4);
    if ((c.tx * 5 + c.ty * 3) % 4 === 0) { // a bole with roots stepping down toward the floor
      const H = 9 + r1 * 5, bx = x + ox * 0.6, bz = z + oz * 0.6;
      E.put(bole(0.95, 1.25, H, touch, r1), col.mid, bx, c.h + H / 2 - 0.5, bz, 0, r1 * 6, 0); E.put(cyl(1.2, 2.0, 1.8, 9), col.dark, bx, c.h + 0.5, bz, 0, r2 * 6, 0);
      for (let k = -1; k <= 1; k++) limb(E, k ? col.mid : col.light, [[bx - ox * 0.8 + oz * k * 0.7, c.h + 2.1, bz - oz * 0.8 - ox * k * 0.7, 0.42], [bx - ox * 1.7 + oz * k * 1.1, c.h + 0.9, bz - oz * 1.7 - ox * k * 1.1, 0.3], [bx - ox * 2.3 + oz * k * 1.5, c.h + 0.05, bz - oz * 2.3 - ox * k * 1.5, 0.12]], 5);
      if (!touch) for (let k = 0; k < 4; k++) { const a = Math.atan2(-ox, -oz) + (h01(c.tx, c.ty, 104 + k) - 0.5) * 2; E.put(cyl(0.46, 0.24, 0.17, 8), col.glow, bx + Math.sin(a) * 1.12, c.h + 2.6 + k * 0.75, bz + Math.cos(a) * 1.12, 0.1, a, 0); }
    }
  } else if (c.depth === 2) { const H = 6 + r1 * 6; E.put(bole(0.9, 1.3, H, touch, r1, true), r2 < 0.5 ? col.dark : col.mid, x, c.h + H / 2 - 0.5, z, 0, r1 * 6, 0); }
  else if (c.depth === 3 || c.enclosed) back(E, c, x, z, col.deep, r1, 6.5);
}

// ── coils: great smooth roots lying along the path, wound over one another, sap alight in the seams (the Hollowed
// Roots, and the burr of living wood round the Underbough) ──
// The other walls are built a map square at a time. A root is not square, so this one first walks the whole outline of
// the wall and draws one smooth curve along it; each square then sweeps its own short stretch, and neighbouring
// stretches share the ring where they meet, so a root runs on unbroken round every bend.
const RIMS = new WeakMap();
export function rimOf(d) {
  let map = RIMS.get(d); if (map) return map; map = new Map(); RIMS.set(d, map);
  const floor = (x, y) => hasFloorGeometry(d, x, y) || bridgeAt(d, x, y) >= 0, starts = new Map(), all = [];
  // a square's side with floor beyond it, run so that the wall is always on the same hand
  const SIDES = [[0, -1, 0, 0, 1, 0], [1, 0, 1, 0, 1, 1], [0, 1, 1, 1, 0, 1], [-1, 0, 0, 1, 0, 0]];
  for (let y = 0; y < d.H; y++) for (let x = 0; x < d.W; x++) { if (floor(x, y)) continue;
    for (const [dx, dy, ax, ay, bx, by] of SIDES) { if (!floor(x + dx, y + dy)) continue;
      const e = { cell: y * d.W + x, a: (y + ay) * 4096 + x + ax, b: (y + by) * 4096 + x + bx, x: (x + (ax + bx) / 2) * TILE, z: (y + (ay + by) / 2) * TILE, h: hasFloorGeometry(d, x + dx, y + dy) ? heightAt(d, x + dx, y + dy) : 0, n: [-dx, -dy] };
      all.push(e); if (!starts.has(e.a)) starts.set(e.a, []); starts.get(e.a).push(e); } }
  for (const first of all) { if (first.used) continue; const run = []; let e = first;
    while (e && !e.used) { e.used = true; run.push(e); const next = (starts.get(e.b) || []).filter((q) => !q.used); e = next.find((q) => q.cell === run[run.length - 1].cell) || next[0]; }
    const n = run.length, loop = n > 3 && run[n - 1].b === first.a, at = (i) => loop ? run[((i % n) + n) % n] : run[Math.max(0, Math.min(n - 1, i))];
    // the steps of the squares are averaged away, then a curve is laid through what is left
    const soft = run.map((_, i) => { const o = { x: 0, z: 0, h: 0 }; for (let k = -2; k <= 2; k++) { const w = [3, 2, 1][Math.abs(k)] / 9, q = at(i + k); o.x += q.x * w; o.z += q.z * w; o.h += q.h * w; } return o; }), sat = (i) => loop ? soft[((i % n) + n) % n] : soft[Math.max(0, Math.min(n - 1, i))];
    const cellAt = (i) => (loop || (i >= 0 && i < n)) ? at(i).cell : -1;
    run.forEach((q, i) => { const A = sat(i - 1), B = sat(i), C = sat(i + 1), span = [];
      for (const t of [0, 0.5, 1]) { const u = 0.5 * (1 - t) ** 2, v = 0.5 + t - t * t, w = 0.5 * t * t, tx = (B.x - A.x) * (1 - t) + (C.x - B.x) * t, tz = (B.z - A.z) * (1 - t) + (C.z - B.z) * t, l = Math.hypot(tx, tz) || 1; span.push({ x: A.x * u + B.x * v + C.x * w, z: A.z * u + B.z * v + C.z * w, h: A.h * u + B.h * v + C.h * w, tx: tx / l, tz: tz / l }); }
      span.ends = [cellAt(i - 1), cellAt(i + 1)];
      if (!map.has(q.cell)) map.set(q.cell, []); map.get(q.cell).push(span); });
  }
  return map;
}
// a skin over rings of [centre, side, up, radius]; `cap` closes both ends
function skin(E, hex, rings, sides, cap) {
  const pos = [], nor = [], idx = [], m = rings.length;
  for (const [c, s, u, r] of rings) for (let k = 0; k < sides; k++) { const a = k / sides * TAU, p = Math.cos(a), q = Math.sin(a), n = [s[0] * p + u[0] * q, s[1] * p + u[1] * q, s[2] * p + u[2] * q]; pos.push(c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r); nor.push(...n); }
  for (let i = 1; i < m; i++) for (let k = 0; k < sides; k++) { const a = (i - 1) * sides + k, b = (i - 1) * sides + (k + 1) % sides; idx.push(a, a + sides, b, b, a + sides, b + sides); }
  // wound to face outward, whichever way the root runs
  const A = rings[0], B = rings[1], along = new THREE.Vector3(B[0][0] - A[0][0], B[0][1] - A[0][1], B[0][2] - A[0][2]);
  if (new THREE.Vector3(...A[1]).cross(new THREE.Vector3(...A[2])).dot(along) > 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  if (cap) for (let k = 2; k < sides; k++) { const z = (m - 1) * sides; idx.push(0, k - 1, k, z, z + k, z + k - 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx); E.put(g, hex, 0, 0, 0);
}
const wave = (x, z, k) => Math.sin(x * 0.31 + z * 0.23 + k * 2.1) * 0.6 + Math.sin(z * 0.17 - x * 0.12 + k * 4.7) * 0.4;
const SINK = [0.12, 0.12, 0.55, 1];   // how much of its height a root keeps by a door (near 1), a step off (2), and everywhere else
function coils(E, c, x, z, { col, touch, out, d, near }) {
  const r1 = h01(c.tx, c.ty, 111), [ox, oz] = out;
  if (c.depth === 1) {
    // where a wall comes to an end its roots would all turn back through themselves: there stands the stump they grew from
    const tip = c.near > 2 && [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([a, b]) => hasFloorGeometry(d, c.tx + a, c.ty + b)).length > 2;
    const mine = SINK[Math.min(3, c.near)], tall = c.near > 2, y0 = tall ? null : Math.min(c.h, c.nearH), drop = c.h - (c.base ?? c.h), of = (cell) => cell < 0 ? 0 : SINK[Math.min(3, near[cell])];
    for (const whole of rimOf(d).get(c.ty * d.W + c.tx) || []) {
      const span = touch ? [whole[0], whole[2]] : whole, end = span.length - 1;
      // where the next square is kept low the root sinks to meet it, so nothing is ever cut off square
      const sink = (i) => i === 0 ? Math.min(mine, of(whole.ends[0])) : i === end ? Math.min(mine, of(whole.ends[1])) : mine;
      const n = span.map((p) => [-p.tz, p.tx]);   // toward the wall
      // root k: how far into the wall it lies, how high, how thick, how much it wanders
      const lie = (k, hex, inn, y, r, sway, rise, sides) => skin(E, hex, span.map((p, i) => { const w = wave(p.x, p.z, k), v = wave(p.z, p.x, k + 5), [nx, nz] = n[i], q = (inn(p, i) + sway * w), f = sink(i), g = r(p, i) * (1 + 0.14 * v) * (k < 3 ? Math.max(0.35, f) : f < 1 ? f * 0.4 : 1); return [[p.x + nx * q, (y0 ?? p.h + drop) + (y(p, i) + rise * v) * f - 0.66 * (1 - f), p.z + nz * q], [nx, 0, nz], [0, 1, 0], g]; }), sides, whole.ends[0] < 0 || whole.ends[1] < 0);
      // 1 on the far side of the path, 0 on the side you look in from, and every shade between round a bend
      const far = (i) => { const f = Math.max(0, Math.min(1, 0.6 - (n[i][0] + n[i][1]) * 0.8)); return f * f * (3 - 2 * f); }, k = (v) => () => v;
      lie(1, col.mid, k(0.62), k(0.4), k(0.95), 0.25, 0.12, touch ? 6 : 9); if (tip) continue;
      lie(2, col.dark, k(0.95), (p, i) => 1.35 + 0.35 * far(i), k(0.85), 0.3, 0.3, touch ? 6 : 9);
      if (tall) {
        lie(4, col.mid, (p, i) => 1.75, (p, i) => 1.2 + 1.9 * far(i), (p, i) => 0.7 + 0.45 * far(i), 0.35, 0.5, touch ? 6 : 9);
        // the greatest root lies behind the rest, but only in a wall thick enough to hold it: in a thin one it would
        // stand over the next path, between the lens and whoever walks there
        const room = (i) => [2.2, 3.4, 4.6, 5.8].every((q) => { const p = span[i]; return !hasFloorGeometry(d, Math.floor((p.x + n[i][0] * q) / TILE), Math.floor((p.z + n[i][1] * q) / TILE)); }), R = span.map((_, i) => room(i) ? 1 : 0);
        if (R.some(Boolean)) lie(6, col.dark, k(3.1), (p, i) => R[i] * (0.9 + 3.6 * far(i)), (p, i) => R[i] ? 0.9 + 0.65 * far(i) : 0.05, 0.4, 0.7, touch ? 4 : 7);
        if (!touch) lie(8, col.light, (p) => 0.12 + 0.5 * Math.sin(p.x * 0.45 - p.z * 0.38) ** 2, (p) => 1.25 + 0.95 * Math.sin(p.x * 0.38 + p.z * 0.45), k(0.2), 0.1, 0.1, 5);
        // sap, bright where a root has split
        const m = span[span.length - 2], g = wave(m.x * 1.4, m.z * 1.4, 9); if (g > -0.05) lie(1, col.glow, k(0.02), k(0.98), (p) => 0.15 * Math.max(0.05, Math.min(1, (wave(p.x * 1.4, p.z * 1.4, 9) + 0.05) * 2.6)), 0.25, 0.12, touch ? 3 : 5);
        if (Math.max(...span.map((p) => wave(p.x, p.z, 13))) > -0.15) lie(4, col.moss, k(1.68), (p, i) => 1.2 + 1.9 * far(i) + 0.42 * (0.7 + 0.45 * far(i)), (p, i) => (0.7 + 0.45 * far(i)) * Math.max(0.3, Math.min(0.78, 0.45 + wave(p.x, p.z, 13))), 0.35, 0.5, touch ? 5 : 7);
      }
    }
    if (!tall) return;
    if (tip) {
      const H = 3.7 + r1 * 0.8, cx = x + ox * 0.35, cz = z + oz * 0.35; E.put(bole(1.3, 1.8, H, touch, r1), col.mid, cx, c.h + H / 2 - 0.4, cz, 0, r1 * 6, 0);
      E.put(lump(1.2, touch, r1), col.moss, cx, c.h + H - 0.5, cz, 0, r1 * 6, 0, 1.15, 0.34, 1.15); return;
    }
    E.put(box(TILE * 0.9, 1.6, TILE * 0.9), col.deep, x + ox * 0.95, c.h + 0.2, z + oz * 0.95);
    if (c.base !== undefined) return;
    if ((c.tx * 5 + c.ty * 7) % 11 === 0 && ox + oz < -0.6) { // a root as thick as a tree comes down out of the dark, and turns to run with the rest
      const H = 15, s = r1 < 0.5 ? 1 : -1, N = touch ? 8 : 14, path = (v) => { const u = Math.max(0, Math.min(1, v)); return new THREE.Vector3(x + ox * (3.4 - 3.2 * u) - oz * s * (5 * u ** 4), c.h + H * (1 - u) ** 1.3 + 0.5, z + oz * (3.4 - 3.2 * u) + ox * s * (5 * u ** 4)); }, ref = new THREE.Vector3(ox, 0, oz), rings = [];
      for (let i = 0; i <= N; i++) { const u = i / N, p = path(u), t = path(u + 0.01).sub(path(u - 0.01)).normalize(), e = new THREE.Vector3().crossVectors(t, ref).normalize(), f = new THREE.Vector3().crossVectors(e, t); rings.push([p.toArray(), f.toArray(), e.toArray(), (1.5 - 1.1 * u) * (1 + 0.1 * Math.sin(u * 14 + r1 * 6))]); }
      skin(E, col.mid, rings, touch ? 7 : 10, false);
    }
    return;
  }
  if (low(E, c, x, z, col.deep, col.dark, r1)) return;
  if (c.depth <= 3 || c.enclosed) E.put(box(TILE * 1.05, 1.6, TILE * 1.05), col.deep, x, c.h + 0.6, z);
}

// WHAT GROWS ON TOP. A wall on the camera's side of you lies down, so what you see of it is its crown: a third of the
// picture, and it was bare rock. Moss or mould creeps over whatever faces up, worked out per pixel, so it costs no shape.
// The colour, and how brightly small caps glow in it.
export const CRESTS = Object.freeze({ sunlessroot: [0x2f9c94, 1], rotheart: [0x9c6272, 0], cellar: [0x5f8a40, 0], warren: [0x6a8c3c, 0] });

// walls whose pieces run on into the next square (world.js builds these in two goes)
export const RUNNING_WALLS = new Set(['coils', 'heartwood']);
export const WALL_BUILDERS = Object.freeze({ coils, heartwood: coils, burrow, logs, fungus, crystal, ribs, ruin, nest, trunks });

// Each kind's colours, taken from the zone's own wall so its light and its fog still agree with it.
export function wallColours(kind, wall) {
  const t = (k, to, m) => lerpHex(new THREE.Color(wall[0] * k, wall[1] * k, wall[2] * k).getHex(), to, m);
  const wood = { deep: t(0.4, 0x1e140c, 0.7), dark: t(0.75, 0x4a3220, 0.65), mid: t(1, 0x74512f, 0.65), light: t(1.2, 0x9a7146, 0.65) };
  switch (kind) {
    case 'burrow': return { deep: t(0.4, 0x24160e, 0.6), dark: t(0.8, 0x5a3b26, 0.6), mid: t(1.05, 0x7d5636, 0.6), light: 0xc69a66, stem: 0xf0dfc0, cap: 0xd05a34, gill: 0xf2d9b0, spot: 0xfff0d0 };
    case 'coils': return { deep: t(0.4, 0x3a2832, 0.75), dark: t(0.8, 0x5c4150, 0.6), mid: t(1.05, 0x8a6250, 0.65), light: t(1.2, 0xb98a5e, 0.7), moss: 0x6f9440, glow: 0xffb040, foot: 0x8a6656 };
    case 'heartwood': return { deep: 0x5e3c22, dark: 0x7c5030, mid: 0xa66f3e, light: 0xd29c5c, moss: 0x7c9a3c, glow: 0xffc04a, foot: 0x6e4a2a };
    case 'logs': return { ...wood, cut: 0xe2bd80, ring: 0xb98548, leaf: 0x6f8f3a };
    case 'fungus': return { ...wood, stem: 0xe9cfa0, cap: 0xf08a2c, gill: 0xffd98c, spot: 0xffe9b8 };
    case 'crystal': return { deep: t(0.35, 0x120e1e, 0.6), dark: t(0.7, 0x2e2640, 0.5), mid: t(1, 0x463a5c, 0.5), glow: 0x7ae0ff, pale: 0xe4fbff };
    case 'ribs': return { dark: 0x35557e, deep: 0x4a86bc, mid: 0x68aed8, snow: 0xdde8f6, ice: 0xa9ecf8, bone: 0xfbecc8, eye: 0x7ff4ff };
    case 'ruin': return { dark: t(0.75, 0x4e4a52, 0.5), mid: t(1.05, 0x837a78, 0.5), light: t(1.3, 0xb6a998, 0.6), leaf: 0x55783a, moss: 0x6c8a44 };
    case 'nest': return { dark: t(0.6, 0x3e2c1c, 0.75), mid: 0x7f5b38, light: 0xa77d4e, pale: 0xcdb48c, down: 0xf4f0e6, vane: 0x8d9aa6, bar: 0x5a6470, tip: 0xf6f1e4 };
    case 'trunks': return { ...wood, moss: 0x4f7a3e, glow: 0x9af0c4 };
    default: return null;
  }
}

// ── THE LANDMARKS: one huge thing past the far wall ──────────────────────────────────────────────
// Each is drawn about its own foot, facing +z, some 20 u tall at s 1.
const L = {
  skull(E, p, col) { // the head of whatever the ribs belonged to
    p.ball(6, 1, col.bone, 0, 7, 0, 1.05, 0.95, 1.15); p.box(7.4, 3.6, 5, col.bone, 0, 2.6, 4.4); p.ball(1.75, 1, col.dark, -2.7, 7.2, 5.3, 1, 1.15, 0.7); p.ball(1.75, 1, col.dark, 2.7, 7.2, 5.3, 1, 1.15, 0.7); for (const s of [-1, 1]) p.ball(1.15, 1, col.eye, s * 2.7, 7, 6.1, 1, 1.1, 0.6);   // something still looks out
    p.box(1.3, 1.9, 0.6, col.dark, 0, 4.7, 6.8); for (let i = -3; i <= 3; i++) p.cone(0.46, i % 2 ? 1.5 : 2, col.snow, i * 0.98, 0.6, 6.7, Math.PI, 5);
    for (const s of [-1, 1]) p.limb(col.bone, arc(8, (u) => [s * (4.8 + 5.5 * Math.sin(u * 2.4)), 9 + u * 9, -1 + 5 * u * u, 1.15 * (1 - u * 0.86)]), 8);
  },
  gate(E, p, col) { // a gate for something the size of a hill, half of it down
    for (const s of [-1, 1]) { p.box(4.6, s < 0 ? 17 : 12.5, 4.6, col.mid, s * 7, s < 0 ? 8.5 : 6.2, 0); p.box(5.6, 1.2, 5.6, col.dark, s * 7, 0.6, 0); for (let k = 0; k < 4; k++) p.box(4.9, 0.4, 4.9, col.light, s * 7, 3 + k * 3, 0); }
    p.box(5.8, 1.2, 5.8, col.light, -7, 17.4, 0);
    for (let i = 0; i < 6; i++) { const a = Math.PI - i * 0.33; p.box(2.9, 2.5, 4, i % 2 ? col.light : col.mid, Math.cos(a) * 7.4, 16.6 + Math.sin(a) * 6.4, 0, 0, 0, a - Math.PI / 2); }
    p.box(3, 2.6, 4, col.light, 4.4, 1.1, 5, 0.3, 0.6, 0.2); p.box(2.6, 2.2, 3.4, col.mid, 9.5, 0.9, 5.4, 0.1, 1.1, 0.4); p.ball(2.4, 0, col.leaf, -8.6, 13, 2, 1, 1.5, 0.8); p.ball(1.8, 0, col.leaf, -5.4, 17.8, 1.4); p.ball(2, 0, col.leaf, 8, 12.4, 1.6, 1.2, 0.8, 1);
  },
  owl(E, p, col) { // the Watcher: an owl in stone, its eyes still lit
    p.box(13, 3, 11, col.dark, 0, 1.4, 0); p.box(11, 1.4, 9, col.light, 0, 3.4, 0); p.ball(5, 1, col.mid, 0, 9.4, 0, 1, 1.35, 0.9); p.ball(3.9, 1, col.light, 0, 16.4, 0.3, 1.18, 0.95, 0.95);
    for (const s of [-1, 1]) { p.cone(1.2, 3.4, col.mid, s * 3, 20.2, 0, 0, 4, -s * 0.35); p.cyl(1.6, 1.6, 0.6, col.dark, s * 1.75, 16.8, 3.7, Math.PI / 2, 12); p.cyl(1.12, 1.12, 0.7, 0xffc848, s * 1.75, 16.8, 3.8, Math.PI / 2, 12); p.cyl(0.5, 0.5, 0.8, 0x2a1c14, s * 1.75, 16.8, 3.85, Math.PI / 2, 8); p.ball(3.1, 1, col.dark, s * 4.5, 9.4, -0.4, 0.5, 1.6, 1.05); for (let k = 0; k < 3; k++) p.cone(0.42, 1.5, col.light, s * 1.8 + (k - 1) * 0.8, 4.4, 4, Math.PI * 0.6); }
    p.cone(0.75, 2.2, 0xd9a441, 0, 15.4, 4.3, Math.PI * 0.8, 4); for (let r = 0; r < 3; r++) for (let k = -2; k <= 2; k++) p.ball(0.85, 0, k % 2 ? col.light : col.mid, k * 1.25, 7.2 + r * 1.7, 4.1 - Math.abs(k) * 0.35, 1, 1.2, 0.4);
  },
  eggs(E, p, col) { // a second nest, far bigger, with a clutch in it
    for (let k = 0; k < 46; k++) { const a = k * 2.39996, y = 1 + (k % 9) * 0.62, R = 7.4 + (k % 9) * 0.3; p.stick(6 + (k % 4), 0.42, [col.mid, col.light, col.dark, col.pale][k % 4], Math.cos(a) * R, y, Math.sin(a) * R, -a + Math.PI / 2 + ((k % 5) - 2) * 0.16, ((k % 7) - 3) * 0.09); }
    p.cyl(7, 5, 3, col.dark, 0, 1.8, 0, 0, 14); for (const [x, z, s, c] of [[-2.8, 1.4, 1, 0xf5ead2], [2.6, 2, 1.1, 0xd9ecec], [0.3, -2.4, 1.2, 0xf3d9c4]]) p.ball(3 * s, 2, c, x, 6 * s, z, 0.86, 1.25, 0.86);
    p.feather(-8, 4, -3, 15, 0.5, -0.25, col); p.feather(8.4, 4, -2, 12, -0.4, 0.3, col); p.feather(4.6, 5, -6.6, 17, 0.1, 0.12, col);
  },
  acorn(E, p, col) { // the winter store: an acorn as big as a house on a heap of ordinary ones
    p.ball(6, 2, 0xc98a42, 0, 8.6, 0, 1, 1.18, 1); p.cone(1.1, 3, 0x9a6630, 0, 1.2, 0, Math.PI, 8);
    p.dome(6.9, 0x7a4f2a, 0, 11, 0, 0.72); for (let r = 0; r < 3; r++) for (let k = 0; k < 14 - r * 3; k++) { const a = (k + r * 0.5) / (14 - r * 3) * TAU, R = 6.5 - r * 1.7; p.ball(0.95, 0, r % 2 ? 0x8f6236 : 0x6b4424, Math.cos(a) * R, 12.2 + r * 1.65, Math.sin(a) * R, 1, 0.6, 1); }
    p.cyl(0.5, 0.75, 2.6, 0x5c3b20, 0.3, 17.2, 0, 0.15, 7); for (let k = 0; k < 16; k++) { const a = k * 2.4, R = 4.6 + (k % 4) * 1.35; p.ball(1.5, 1, k % 2 ? 0xb97b3a : 0xd09a52, Math.cos(a) * R, 0.8 + (k % 3) * 0.5, Math.sin(a) * R); p.dome(1.62, 0x6b4424, Math.cos(a) * R, 1.4 + (k % 3) * 0.5, Math.sin(a) * R, 0.7); }
  },
  toadstool(E, p, col) { for (const [x, z, s, r] of [[0, 0, 8.4, 0.55], [-9, 3, 4.2, 0.3], [8, 4, 3.4, 0.75], [4.8, 8, 1.9, 0.4]]) p.mushroom(x, 0, z, s, r, col); },
  stump(E, p, col) { // a hollow stump with a lit door, roots every way
    p.cyl(6, 7.6, 12, col.mid, 0, 6, 0, 0, 14); p.cyl(5.4, 5.4, 0.5, 0xe2bd80, 0, 12.1, 0, 0, 14); p.cyl(2.6, 2.6, 0.6, 0xb98548, 0, 12.2, 0, 0, 12);
    p.dome(2.6, 0xffc65a, 0, 2.6, 6.2, 1); p.box(5, 4, 1.6, 0xffc65a, 0, 1.4, 6.4); for (const s of [-1, 1]) p.limb(col.light, [[s * 3, 0, 7.4, 0.7], [s * 3, 3.6, 7.2, 0.6], [s * 1.8, 5.8, 7, 0.5], [0, 6.6, 6.9, 0.45]], 6);
    for (let k = 0; k < 9; k++) { const a = k / 9 * TAU + 0.3; if (Math.abs(a - Math.PI / 2) < 0.45) continue; const c = Math.cos(a), s = Math.sin(a); p.limb(k % 2 ? col.mid : col.light, [[c * 5.6, 5.4, s * 5.6, 1.5], [c * 8.6, 2.6, s * 8.6, 1.1], [c * 12, 0.8, s * 12, 0.6], [c * 14, -0.6, s * 14, 0.2]], 7); }
    p.mushroom(4.6, 11.6, 2.6, 2.1, 0.4, { stem: 0xf0dfc0, cap: 0xd05a34, gill: 0xf2d9b0, spot: 0xfff0d0 }); p.mushroom(-4, 11.8, 1.2, 1.4, 0.7, { stem: 0xf0dfc0, cap: 0xe08a3a, gill: 0xf2d9b0, spot: 0xfff0d0 });
  },
  spire(E, p, col) { for (const [x, z, h, a, t] of [[0, 0, 21, 0, 0], [-3.6, 1.6, 14, -1.6, 0.26], [3.8, 0.8, 15.5, 1.5, 0.24], [-1.4, 4.4, 9, -0.3, 0.42], [2.4, 4.6, 8, 0.5, 0.46], [-6.4, 0, 8.5, -1.5, 0.6], [6.8, 1, 8, 1.5, 0.58]]) p.blade(x, z, h, a, t, h > 14 ? col.pale : col.glow); p.ball(6.6, 1, col.dark, 0, 0, 0, 1.3, 0.55, 1); },
  elder(E, p, col) { // the oldest tree down here, asleep
    p.cyl(4.6, 6.4, 22, col.mid, 0, 11, 0, 0, 12); for (let k = 0; k < 8; k++) { const a = k / 8 * TAU, c = Math.cos(a), s = Math.sin(a); p.limb(k % 2 ? col.dark : col.light, [[c * 4.4, 8, s * 4.4, 1.3], [c * 6.6, 3.4, s * 6.6, 1.3], [c * 10, 0.9, s * 10, 0.8], [c * 13, -0.4, s * 13, 0.2]], 7); }
    for (const s of [-1, 1]) { p.limb(col.dark, arc(5, (u) => [s * (1.1 + u * 1.9), 13 - Math.sin(u * Math.PI) * 0.8, 4.9 - u * 0.5, 0.26]), 5); p.limb(col.light, arc(4, (u) => [s * (0.8 + u * 2.6), 14.6 + Math.sin(u * 2.4) * 0.5, 4.9 - u * 0.5, 0.5 * (1 - u * 0.5)]), 6); p.limb(col.mid, [[s * 3.4, 17, 0, 1.6], [s * 8, 20, 1, 1.1], [s * 12, 24, 2, 0.5]], 7); }
    p.limb(col.light, [[0, 13.4, 5, 0.7], [0.2, 11.4, 5.9, 0.95], [0, 10.6, 5.7, 0.7]], 7); p.limb(col.dark, arc(6, (u) => [(u - 0.5) * 3.8, 9 - Math.sin(u * Math.PI) * 0.55, 5.6, 0.24]), 5);
    for (let k = 0; k < 12; k++) { const a = 0.4 + k * 0.21, y = 3.6 + (k * 5.3) % 14; p.cyl(1.2, 0.6, 0.4, col.glow, Math.cos(a) * 5.2, y, Math.sin(a) * 5.2, 0.1, 9); } p.ball(3, 0, col.moss, -3.6, 8, 3.4, 1, 0.5, 0.6); p.ball(2.6, 0, col.moss, 3.8, 5.4, 3.8, 1, 0.5, 0.6);
  },
};
export const LANDMARKS = Object.freeze({
  warren: 'stump', cellar: 'acorn', rotheart: 'toadstool', sunlessroot: 'spire', coldmarrow: 'skull', shadegate: 'gate', watchthrone: 'owl', roost: 'eggs', aerie: 'eggs', hollowdeep: 'elder',
});

// Where it stands: past the wall on the side the play camera looks toward (away from +x +z), at the middle of
// the play area's far rim, turned to face it. `floors` are the world points of the floor cells.
export function landmarkSpot(floors, view, gap = 13) {
  const l = Math.hypot(view[0], view[2]), ux = -view[0] / l, uz = -view[2] / l;
  let cx = 0, cz = 0; for (const f of floors) { cx += f.x; cz += f.z; } cx /= floors.length; cz /= floors.length;
  let far = -Infinity, h = 0;
  for (const f of floors) { const dx = f.x - cx, dz = f.z - cz, a = dx * ux + dz * uz, s = Math.abs(dx * uz - dz * ux); if (s < 9 && a > far) { far = a; h = f.h; } }
  return { x: cx + ux * (far + gap), z: cz + uz * (far + gap), y: h, yaw: Math.atan2(-ux, -uz) };
}
export function buildLandmark(E, zoneId, spot, col, s = 1) {
  const draw = L[LANDMARKS[zoneId]]; if (!draw) return;
  const base = new THREE.Matrix4().compose(new THREE.Vector3(spot.x, spot.y - 0.6, spot.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spot.yaw), new THREE.Vector3(s, s, s));
  // draws in the landmark's own frame: every piece is baked there first, then carried to its place
  const own = { put: (g, hex, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)).premultiply(base));
    E.put(g, hex, 0, 0, 0); } };
  draw(own, {
    box: (w, h, d, hex, x, y, z, rx, ry, rz) => own.put(box(w, h, d), hex, x, y, z, rx, ry, rz),
    ball: (r, d, hex, x, y, z, sx, sy, sz) => own.put(ball(r, d), hex, x, y, z, 0, 0.4, 0, sx, sy, sz),
    cyl: (a, b, h, hex, x, y, z, rx, n) => own.put(cyl(a, b, h, n), hex, x, y, z, rx),
    cone: (r, h, hex, x, y, z, rx, n, rz) => own.put(cone(r, h, n), hex, x, y, z, rx, 0, rz),
    dome: (r, hex, x, y, z, sy) => own.put(new THREE.SphereGeometry(r, 14, 6, 0, TAU, 0, Math.PI / 2), hex, x, y, z, 0, 0, 0, 1, sy, 1),
    limb: (hex, pts, n) => limb(own, hex, pts, n),
    stick: (l, r, hex, x, y, z, yaw, tilt) => own.put(cyl(r * 0.6, r, l, 6), hex, x, y, z, 0, yaw, Math.PI / 2 + tilt),
    feather: (x, y, z, len, yaw, lean, c) => feather(own, x, y, z, len, yaw, lean, c),
    mushroom: (x, y, z, k, r, c) => mushroom(own, x, y, z, k, c, r, true),
    blade: (x, z, h, a, t, hex) => { const dx = Math.sin(a) * Math.sin(t), dz = Math.cos(a) * Math.sin(t) * 0.4, dy = Math.cos(t), r = h * 0.085; limb(own, hex, [[x, 0, z, r * 0.8], [x + dx * h * 0.76, dy * h * 0.76, z + dz * h * 0.76, r], [x + dx * h, dy * h, z + dz * h, 0.01]], 6); },
  }, col);
}
