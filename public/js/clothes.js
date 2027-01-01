// WHAT THE TOWN WEARS. Everybody with a trade had one of three things on: a white box, a purple bowl or a wire ring. These
// are cut to the squirrel wearing them: the body's own mesh is measured all the way round, and the cloth is laid a finger
// outside it, so a stout baker and a thin scout are both dressed and neither shows through. One mesh on the body and one on
// the head, whoever it is. The colour comes from their looks, so the same person always has the same clothes.
import * as THREE from 'three';
import { bodyFit } from './gearcut.js';
import { trunkAxisZ, wornY } from '/shared/sqwirlform.js';

//                  cloth     trim      second
export const DYES = [[0x5f7d3e, 0xe9d49a, 0x8a5a34], [0xb4553a, 0xf3dfb4, 0x5a3a2c], [0xd39a35, 0xfbeecb, 0x7a4a2a], [0x3f6f8c, 0xe8d7a4, 0x2c4356],
  [0x7a4a72, 0xf0cf9a, 0x4a2c48], [0x2f8074, 0xf4e2b0, 0x1f4c48], [0x8c3448, 0xf0d6a2, 0x54202e]];
export const dyeOf = (l = {}) => DYES[((l.fur || 0) * 3 + (l.patch || 0) * 5 + (l.ears || 0) * 7 + (l.tail || 0) * 11) % DYES.length];

const TAU = Math.PI * 2;
const axis = trunkAxisZ;
const onBody = (fit) => (a, h, out) => { const y = wornY(h), r = fit(y, a) + out; return [Math.sin(a) * r, y, axis(y) + Math.cos(a) * r]; };
const C = new THREE.Color(), D = new THREE.Color();
// a sheet of cloth: at(u, v) gives [x, y, z], shade(u, v) gives [colour, how lit]
function sheet(nu, nv, at, shade) {
  const pos = [], col = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const u = i / nu, v = j / nv; pos.push(...at(u, v)); const [hex, k] = shade(u, v); C.set(hex).multiplyScalar(k); col.push(C.r, C.g, C.b); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + nu + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); return g;
}
const flat = (g, hex) => { const n = g.attributes.position.count, c = new Float32Array(n * 3); D.set(hex); for (let i = 0; i < n; i++) { c[i * 3] = D.r; c[i * 3 + 1] = D.g; c[i * 3 + 2] = D.b; } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
const cord = (pts, r, hex, n = 14) => flat(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), n, r, 5), hex);
const knob = (x, y, z, r, hex, sx = 1, sy = 1, sz = 1, rz = 0) => flat(new THREE.SphereGeometry(r, 8, 6).scale(sx, sy, sz).rotateZ(rz).translate(x, y, z), hex);
const mix = (a, b, k) => a + (b - a) * k, sm = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

export function cloak(fit, [cloth, trim, dark]) {
  const on = onBody(fit);
  const open = (v) => mix(0.16, 0.66, v * v), hem = (a) => 0.12 + 0.07 * Math.cos(a) + 0.012 * Math.sin(a * 9);   // closed at the throat, parting lower down, a little longer behind
  const ang = (u, v) => open(v) + u * (TAU - 2 * open(v)), fold = (a, v) => (Math.sin(a * 9) + 0.45 * Math.sin(a * 5 + 1.3)) * v * v;
  const body = sheet(44, 9, (u, v) => { const a = ang(u, v); return on(a, mix(0.79, hem(a), v), 0.022 + 0.07 * v * v + fold(a, v) * 0.034); },
    (u, v) => (v > 0.93 || u < 0.03 || u > 0.97 ? [trim, 1] : [cloth, 1 + fold(ang(u, v), v) * 0.26 - 0.1 * v]));
  const roll = Array.from({ length: 13 }, (_, i) => { const a = 0.32 + i / 12 * (TAU - 0.64); return on(a, 0.775 + 0.03 * Math.cos(a + Math.PI), 0.035); });
  const [cx, cy, cz] = on(0, 0.735, 0.03);
  return [body, cord(roll, 0.034, dark, 30), knob(cx, cy, cz, 0.036, 0xe8b84a, 1, 1, 0.6), knob(cx, cy, cz + 0.014, 0.017, trim), cord([roll[0], [cx, cy, cz], roll[12]], 0.012, 0xe8b84a, 8)];
}
// The hood, round the crown of the head: cut high over the brow, low at the nape, the point fallen back
export function cowl([cloth, trim]) {
  const edge = (a) => mix(2.62, 1.2, Math.pow(0.5 + 0.5 * Math.cos(a), 3)), R = 0.256;
  const at = (a, t, r = R) => {
    const back = Math.max(0, -Math.cos(a)), tip = Math.exp(-Math.pow((t - 1.0) / 0.42, 2)) * Math.pow(back, 3), low = sm(1.6, 2.5, t);
    return [Math.sin(t) * Math.sin(a) * r * (1.02 - 0.3 * tip + 0.5 * low), Math.cos(t) * r * 1.04 - 0.05 * tip - 0.09 * sm(1.75, 2.6, t),   // (and down to the cloak's collar behind)
      Math.sin(t) * Math.cos(a) * r * (1 + 0.42 * low) - 0.15 * tip - 0.01];
  };
  const rim = Array.from({ length: 29 }, (_, i) => { const a = i / 28 * TAU; return at(a, edge(a) - 0.02, R + 0.004); });
  return [sheet(32, 12, (u, v) => at(u * TAU, v * edge(u * TAU)), (u, v) => [cloth, 1.06 - 0.2 * v + 0.07 * Math.sin(u * TAU * 7) * v * v]), cord(rim, 0.017, trim, 44)];
}
export function apron(fit, [cloth, trim, dark]) {
  const on = onBody(fit);
  const wide = (y) => (y > 0.47 ? mix(0.62, 0.5, sm(0.47, 0.66, y)) : mix(1.0, 0.92, sm(0.2, 0.47, y))), top = 0.665, low = 0.15, linen = 0xf4ead2;
  const front = sheet(18, 14, (u, v) => { const y = mix(top, low, v), a = (u * 2 - 1) * wide(y); return on(a, y + (v > 0.9 ? 0.03 * a * a : 0), 0.02 + 0.03 * sm(0.45, 1, v) + Math.sin(a * 11) * 0.007 * sm(0.5, 1, v)); },
    (u, v) => (v > 0.93 || v < 0.06 || u < 0.05 || u > 0.95 ? [cloth, 1] : [linen, 0.98 + 0.06 * Math.sin((u - 0.5) * 24) * v]));
  const pocket = sheet(8, 4, (u, v) => { const y = mix(0.375, 0.255, v), a = (u * 2 - 1) * (0.42 - 0.06 * v); return on(a, y, 0.044); }, (u, v) => [cloth, v < 0.3 ? 1.12 : 0.94]);
  const tie = cord(Array.from({ length: 17 }, (_, i) => on(0.9 + i / 16 * (TAU - 1.8), 0.47, 0.022)), 0.02, cloth, 30), [bx, by, bz] = on(Math.PI, 0.47, 0.045);
  const strap = (s) => cord([on(s * 0.42, 0.66, 0.026), on(s * 0.62, 0.74, 0.03), on(s * 1.3, 0.79, 0.034), on(s * 2.2, 0.77, 0.034), on(s * 2.95, 0.76, 0.034)], 0.016, cloth, 16);
  return [front, pocket, tie, strap(1), strap(-1), knob(bx, by, bz, 0.03, dark), ...[1, -1].flatMap((s) => [knob(bx + s * 0.075, by + 0.03, bz, 0.06, cloth, 1.25, 0.75, 0.45, s * 0.4), cord([[bx, by, bz], [bx + s * 0.05, by - 0.09, bz - 0.02], [bx + s * 0.075, by - 0.19, bz - 0.035]], 0.017, cloth, 6)])];
}
export function waistcoat(fit, [cloth, trim, dark]) {
  const on = onBody(fit);
  const gap = (y) => 0.06 + 0.42 * sm(0.5, 0.74, y), low = (a) => 0.27 - 0.05 * Math.pow(Math.max(0, Math.cos(a)), 6), at = (u, v) => { const a0 = u * TAU, y = mix(0.74, low(a0), v); return [gap(y) + u * (TAU - 2 * gap(y)), y]; };
  const coat = sheet(40, 9, (u, v) => { const [a, y] = at(u, v); return on(a, y, 0.022 + 0.012 * v); }, (u, v) => (u < 0.045 || u > 0.955 || v > 0.94 ? [trim, 1] : [cloth, 1.04 - 0.1 * v + (Math.floor(u * 40) % 4 === 0 ? -0.1 : 0)]));
  const buttons = [0.29, 0.37, 0.45].map((y) => knob(...on(0.1, y, 0.036), 0.021, 0xf0c456, 1, 1, 0.6)), [tx, ty, tz] = on(0, 0.735, 0.03);
  return [coat, ...buttons, knob(tx, ty, tz, 0.026, dark), ...[1, -1].map((s) => knob(tx + s * 0.062, ty, tz - 0.006, 0.052, dark, 1.2, 0.85, 0.5, s * 0.25))];
}

// no trade of their own to dress for: a scarf, knotted at the front with its two ends hanging
export function scarf(fit, [cloth, trim, dark], satchel) {
  const on = onBody(fit), ring = Array.from({ length: 19 }, (_, i) => { const a = i / 18 * TAU; return on(a, 0.76 - 0.035 * Math.cos(a), 0.014); }), [x, y, z] = on(0, 0.72, 0.06);
  const end = (s, len) => sheet(3, 6, (u, v) => { const yy = y - len * v; return [x + s * (0.02 + 0.06 * v) + (u - 0.5) * (0.06 + 0.05 * v), yy, axis(yy) + fit(yy, s * 0.15) + 0.05 + 0.008 * Math.sin(u * 9)]; }, (u, v) => (v > 0.68 && v < 0.84 ? [trim, 1] : [cloth, 1 - 0.1 * v]));
  // and a satchel: the strap from one shoulder to the other hip, the bag riding on it
  const strap = Array.from({ length: 21 }, (_, i) => { const a = 0.9 + i / 20 * TAU; return on(a, 0.5 + 0.2 * Math.cos(a - 0.9 - Math.PI), 0.026); }), [bx, by, bz] = on(1.25, 0.29, 0.05);
  const bag = (g, hex) => flat(g.rotateY(1.25).translate(bx, by, bz), hex);
  return [...(satchel ? [cord(strap, 0.017, dark, 40), bag(new THREE.BoxGeometry(0.2, 0.17, 0.09), dark), bag(new THREE.BoxGeometry(0.215, 0.085, 0.105).translate(0, 0.05, 0.002), 0xa9713f), bag(new THREE.SphereGeometry(0.02, 7, 5).translate(0, 0.015, 0.056), 0xf0c456)] : []), cord(ring, 0.062, cloth, 34), knob(x, y, z + 0.02, 0.062, cloth, 1.1, 0.9, 0.7), end(1, 0.24), end(-1, 0.18)];
}

/** The clothes for a look: { body: [geometry], head: [geometry] }, in the body's and the crown's own frames. */
export function outfit(look, trunk, bodyW = 1) {
  const dye = dyeOf(look), fit = bodyFit(trunk, bodyW).skin;   // how far out the body reaches at a height and a bearing (0 is the belly, going round to its left)
  if (look.hat === 'hood') return { body: cloak(fit, dye), head: cowl(dye) };
  if (look.hat === 'apron') return { body: apron(fit, dye), head: [] };
  if (look.hat === 'monocle') return { body: waistcoat(fit, dye), head: [] };
  return { body: scarf(fit, dye, ((look.fur || 0) + (look.ears || 0)) % 2 === 1), head: [] };
}
