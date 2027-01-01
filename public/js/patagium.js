// THE PATAGIUM: the gliding membrane, grown out of the sqwirl's own body (the glider-body lane).
//
// The owner, on the first membrane (a separate sheet between the limbs): "The glider should look a bit
// more naturally like it extends from the body of the squirrel. Right now it looks bolted on, I want
// the glider to feel 100% flush and connected to the squirrel body, part of the squirrel body." And:
// "Dark border looks closest, but it has to feel part of the stomach, so maybe the stomach needs to be
// part of the model for this animation so it feels like a real squirrel glider body."
//
// THE ANIMAL. Both real gliders carry a furred membrane, the patagium, that is the skin of the flank
// itself: in flying squirrels (Glaucomys, Pteromys) from the wrist, where the styliform cartilage
// carries the wing tip out and up like a winglet (Thorington, Darrow and Anderson 1998, J Mammal
// 79:245; Thorington and Darrow 2000, J Morphol 246:85; Kawashima et al. 2017, Anat Rec 300:340), to
// the ankle, with a small propatagium from the side of the neck to the wrist; in sugar gliders
// (Petaurus breviceps) from the hand to the foot, a tibiocarpalis muscle along its outer edge (Endo
// et al. 1998, Ann Anat 180:93). Grey-brown above and cream below, and in the southern flying squirrel
// the membrane is bordered by black hair (Animal Diversity Web; Schmidly and Bradley, The Mammals of
// Texas). Both glide at high angles of attack with the limbs spread (Bishop 2006, J Exp Biol 209:689;
// 2007, 210:2593) and land by pitching up onto all four limbs (Paskins et al. 2007, 210:1413).
//
// HOW IT IS BUILT: THE WING IS THE TRUNK. The membrane's vertices are part of the TRUNK mesh (actors.js
// createSquirrel), appended after the torso's own, drawn by the trunk's draw call with the trunk's
// material, its transform (so the glide's flatten and every squash stretch it with the body) and its
// shadow. So it costs no draw call, ever, and there is nothing to bolt on.
//   · THE ROOT, per side, is a row of points ON the trunk's actual surface along the flank, from the
//     side of the neck to the hip, found by casting rays at the trunk's own triangles (so it runs over
//     the shoulder mass, the pear and the haunch exactly as they are). Each root point takes the
//     trunk's own interpolated normal and colour there, so at the join the skin shades and colours as
//     the body does: no seam, no shading step, no colour break.
//   · A FILLET. The skin leaves the body from two roots, one a little up the back and one a little down
//     the belly, and closes to a thin edge, so from above the back's fur curves out into the wing and
//     from below the belly curves out into its underside, the way stretched skin does; no crease where
//     the body turns under.
//   · THE STOMACH IS PART OF IT. In the glide the trunk's own underside, flank to flank, turns the belly
//     colour (the torso's vertex colours, eased with the spread), and the membrane's underside carries
//     that colour straight out to the edge: one pale stomach from wrist to wrist.
//   · THE BORDER (the owner's pick, the old variant C) is a soft band on the edge, graded over the
//     outer third: toward black on a light or mid fur, as on the southern flying squirrel; toward the
//     pale of the belly on a dark fur, where black would vanish (the old pale fringe's lesson).
//   · THE OUTER EDGE runs wrist to foot, bellying a little past the line between them (a squarer kite than before), with the
//     propatagium in front of the arm; the edge follows the real limb anchors every frame, so it
//     stretches and tilts with the bank and the flutter, billows up under load and cups as an air
//     brake in the landing flare.
//   · UNFURL AND FURL: the skin grows out of the flank line and gathers back into it with `open` (about
//     0.2 s), the torso's flatten and the belly colour moving with it; fully furled, the trunk's draw
//     range stops short of the skin, so nothing extra is drawn or even sent.
//
// WHY NOT GPU MORPH TARGETS ON THE TRUNK (the brief's first idea). A morph target is a fixed offset per
// vertex; the wing's edge has to follow two live anchors per side (the wrist and the ankle, moving with
// the bank, the flutter and the flare), which takes six targets per side to track, and three.js stores
// every target for every trunk vertex (2388 of them) and blends all of them in the vertex shader of
// every sqwirl on screen, gliding or not: ~0.7 MB and twelve blends per vertex per sqwirl. The same
// idea on the CPU moves only the wing's vertices, only while it is out, and uploads only those.
//
import { trunkAxisZ } from '/shared/sqwirlform.js';

// THE ONE SWITCH. hasGliderMembrane(entity, st) decides whether a glider grows the membrane at all.
// Gliding is everyone's today, and so is the membrane; if gliding becomes a power earned later, this
// is the one line to change (say, `return !!(entity.abilities && entity.abilities.glider)`).

export const PATAGIUM = Object.freeze({
  stations: [0.76, 0.65, 0.54, 0.43, 0.33, 0.24], // root heights (trunk space), neck to hip
  alpha: 0.75,        // the fillet: how far up the back / down the belly the skin leaves the body (rad)
  bulge: 0.1,         // the trailing edge bellies OUT past the wrist-to-foot line at mid-span (u): a
                      // squarer, fuller kite, the span from the membrane rather than longer limbs
  fillet: 0.22,       // where along the width the fillet meets the sheet (fraction)
  mid: 0.62,          // the border band starts here (fraction of the width)
  billow: 0.045,      // the membrane bows up under load (u)
  flutter: 0.012,     // edge flutter amplitude at full speed (u)
  unfurl: 0.2,        // s to open (the brief: 0.15-0.25 s, with the limbs spreading)
  furl: 0.18,         // s to fold away
  border: 0.7,        // how far the soft border goes toward its pole (black, or the belly's pale)
  darkFur: 0.2,       // below this fur luminance (linear) the border goes pale instead of dark
});
// The foot point the membrane is carried to, in the hind leg group's frame (actors.js HIND LEG RIG:
// the foot's centre sits at (0, -0.145, 0.16) and it reaches ~0.16 further along its length, splayed
// out): most of the way to the toe, the sugar glider's attachment and this rig's widest back corner.
const FOOT_ANCHOR = [0.0, -0.235, 0.235];

// THE ONE SWITCH (see the header). Returns true for every glider today.
export function hasGliderMembrane(entity, st) { // eslint-disable-line no-unused-vars
  return true;
}

const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const mix3 = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const smooth = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
// the torso's own tilted mid-plane (shared/sqwirlform.js)
const axisZ = trunkAxisZ;

// Where, on the trunk, the belly colour spreads in the glide: the underside (+Z, the front, which faces
// down in the glide), by the angle round from the flank ridge, full from a little below it.
function bellyWeight(p) {
  const phi = Math.atan2(p[2] - axisZ(p[1]), Math.abs(p[0]));
  return smooth(0.05, 0.55, phi);
}

// Cast a ray from `o` along `d` at the trunk's own triangles (the first `count` vertices) and return the
// OUTERMOST hit: its point, and the trunk's interpolated normal and colour there.
function castOut(pos, nor, col, count, o, d) {
  let best = null;
  const at = (arr, i) => [arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]];
  for (let i = 0; i + 2 < count; i += 3) {
    const a = at(pos, i), b = at(pos, i + 1), c = at(pos, i + 2);
    const e1 = sub(b, a), e2 = sub(c, a), p = cross(d, e2), det = dot(e1, p);
    if (Math.abs(det) < 1e-12) continue;
    const inv = 1 / det, tv = sub(o, a), u = dot(tv, p) * inv;
    if (u < 0 || u > 1) continue;
    const q = cross(tv, e1), v = dot(d, q) * inv;
    if (v < 0 || u + v > 1) continue;
    const t = dot(e2, q) * inv;
    if (t <= 0 || (best && t <= best.t)) continue;
    const w = 1 - u - v;
    const n = norm(add(add(mul(at(nor, i), w), mul(at(nor, i + 1), u)), mul(at(nor, i + 2), v)));
    const cc = add(add(mul(at(col, i), w), mul(at(col, i + 1), u)), mul(at(col, i + 2), v));
    best = { t, p: add(o, mul(d, t)), n, c: cc };
  }
  return best;
}
// a look colour (hex) as the linear RGB the vertex colours hold (actors.js paints them through THREE.Color)
function hexRGB(h) { return [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255].map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))); }

// Build the membrane INTO the trunk: extend its attributes with the wing's vertices (collapsed onto the
// flank, and outside the draw range until a glide opens them), and find the roots. `cols` are the
// look's colours as hex: fur, belly, dark (the darkFur the limbs darken into). Called by actors.js
// createSquirrel after the trunk exists.
export function createPatagium(entity, cols) {
  const trunk = entity.trunk;
  if (!trunk || !trunk.geometry) return null;
  const geo = trunk.geometry;
  const base = geo.attributes.position.count;
  const P = PATAGIUM, ns = P.stations.length;
  // per side, per panel, per sheet: three quads (root to fillet, fillet to band, band to edge) = 6 tris
  const tris = 2 * (ns - 1) * 2 * 6;
  const skin = tris * 3;
  const grow = (name, size) => {
    const old = geo.attributes[name];
    if (!old) return null;
    const a = new Float32Array((base + skin) * size);
    a.set(old.array.subarray(0, base * size));
    const attr = new old.constructor(a, size, old.normalized);
    geo.setAttribute(name, attr);
    return attr;
  };
  const posA = grow('position', 3), norA = grow('normal', 3), colA = grow('color', 3);
  grow('uv', 2); grow('aFur', 4);   // (the wing itself is bare skin: strength 0)
  posA.setUsage(35048); norA.setUsage(35048); colA.setUsage(35048); // gl.DYNAMIC_DRAW: rewritten while gliding
  const pos = posA.array, nor = norA.array, col = colA.array;
  // the roots, per side and station: the ridge (straight out), and the fillet roots up the back and
  // down the belly (none at the two ends, where the skin closes onto the body in a line)
  const roots = { 1: [], [-1]: [] };
  for (const s of [1, -1]) {
    for (let i = 0; i < ns; i++) {
      const y = P.stations[i], o = [0, y, axisZ(y)];
      const a = P.alpha * Math.pow(Math.sin(Math.PI * i / (ns - 1)), 0.6);
      const hit = (th) => castOut(pos, nor, col, base, o, norm([s * Math.cos(th), 0, -Math.sin(th)])) || { p: add(o, [s * 0.35, 0, 0]), n: [s, 0, 0], c: [0.5, 0.4, 0.3] };
      roots[s].push({ R: hit(0), T: hit(a), B: hit(-a) });
    }
  }
  const furC = hexRGB(cols.fur), bellyC = hexRGB(cols.belly), darkC = hexRGB(cols.dark);
  // THE BORDER'S POLE: black on a light or mid fur; the pale of the belly on a dark one
  const pale = lum(furC) < P.darkFur;
  const pole = pale ? mix3(bellyC, [1, 1, 1], 0.2) : [0.004, 0.003, 0.002];
  const trunkCol = col.slice(0, base * 3);
  const bellyW = new Float32Array(base);
  for (let i = 0; i < base; i++) bellyW[i] = bellyWeight([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
  geo.setDrawRange(0, base);
  geo.userData.contactCount = base; // motion.js: the body's supports are the torso's own vertices
  geo.computeBoundingSphere();
  if (geo.boundingSphere) geo.boundingSphere.radius += 0.75; // the wing reaches past the torso
  entity.patagium = {
    base, skin, tris, roots, open: 0, eased: 0, drawn: 0, skinOn: false, lastBelly: -1, pale,
    furC, bellyC, darkC, pole, trunkCol, bellyW, pos, nor, col, geo, posA, norA, colA,
  };
  writeSkin(entity, 0, 0, 1, { 1: [0, 0, 0], [-1]: [0, 0, 0] }, { 1: [0, 0, 0], [-1]: [0, 0, 0] });
  return entity.patagium;
}

// The pose chain's per-frame request: open (1) or furled (0). `brake` (>= 1) scales the billow: the
// landing flare cups the membrane into an air brake. Anything that is not a glide leaves it unasked,
// which reads as furled (the same per-frame idiom as face.js setPawPose).
export function setPatagium(entity, open = 1, brake = 1) {
  if (!entity || !entity.patagium) return;
  entity.patagium.req = Math.max(0, Math.min(1, +open || 0));
  entity.patagium.brake = Number.isFinite(+brake) ? Math.max(0, +brake) : 1;
}

// A limb anchor in the TRUNK's frame: the limb groups are the body's children, so their local
// matrices compose without the world; the trunk sits at the body's origin, scaled by the squash.
function anchor(entity, group, inner, local) {
  group.updateMatrix();
  const e = group.matrix.elements;
  let p = local;
  if (inner) {
    inner.updateMatrix();
    const f = inner.matrix.elements;
    p = [f[0] * p[0] + f[4] * p[1] + f[8] * p[2] + f[12], f[1] * p[0] + f[5] * p[1] + f[9] * p[2] + f[13], f[2] * p[0] + f[6] * p[1] + f[10] * p[2] + f[14]];
  }
  const w = [e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12], e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13], e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14]];
  const s = entity.trunk.scale;
  return [w[0] / (s.x || 1), w[1] / (s.y || 1), w[2] / (s.z || 1)];
}

// Per frame, after the pose and the motion layer have settled the rig (main.js animateSquirrel), and
// before the face: ease `open`, and if the wing is out at all, rebuild it on the limbs.
// `sec` is the frame clock (main.js frameSec), `speed` the body's ground speed (u/s) for the flutter.
export function updatePatagium(entity, sec, speed = 0) {
  const G = entity && entity.patagium;
  if (!G) return;
  const last = G.sec;
  G.sec = sec;
  const dt = last === undefined ? 0 : Math.min(0.1, Math.max(0, sec - last));
  const want = G.req || 0;
  G.req = 0; // per frame: the chain must ask again next frame
  G.brakeNow = G.brakeNow === undefined ? 1 : G.brakeNow + ((G.brake || 1) - G.brakeNow) * (1 - Math.pow(0.5, dt / 0.08));
  G.brake = 1;
  const rate = want > G.open ? 1 / PATAGIUM.unfurl : 1 / PATAGIUM.furl;
  G.open = want > G.open ? Math.min(want, G.open + rate * dt) : Math.max(want, G.open - rate * dt);
  if (last === undefined) G.open = want;
  const open = G.open * G.open * (3 - 2 * G.open); // eased
  G.eased = open;
  // the stomach: the trunk's underside takes the belly colour with the spread (only when it changes)
  if (Math.abs(open - G.lastBelly) > 0.01 || (open === 0 && G.lastBelly !== 0) || (open === 1 && G.lastBelly !== 1)) {
    const c = G.col, o = G.trunkCol, b = G.bellyC;
    for (let i = 0; i < G.base; i++) {
      const w = G.bellyW[i] * open;
      c[i * 3] = o[i * 3] + (b[0] - o[i * 3]) * w; c[i * 3 + 1] = o[i * 3 + 1] + (b[1] - o[i * 3 + 1]) * w; c[i * 3 + 2] = o[i * 3 + 2] + (b[2] - o[i * 3 + 2]) * w;
    }
    G.lastBelly = open;
    if (G.colA.addUpdateRange) G.colA.addUpdateRange(0, G.base * 3);
    G.colA.needsUpdate = true;
  }
  const on = open > 0.02;
  if (on !== G.skinOn) { G.geo.setDrawRange(0, G.base + (on ? G.skin : 0)); G.skinOn = on; }
  if (!on) { G.drawn = 0; return; }
  const pawAnchor = (el) => { const paw = el && el.children.find((c) => c.userData.isPaw); return paw && paw.userData.anchor ? [paw.userData.anchor.x, paw.userData.anchor.y, paw.userData.anchor.z] : [0, 0, 0]; };
  const W = {
    1: entity.armR && entity.elbowR ? anchor(entity, entity.armR, entity.elbowR, pawAnchor(entity.elbowR)) : [0.5, 0.6, 0.1],
    [-1]: entity.armL && entity.elbowL ? anchor(entity, entity.armL, entity.elbowL, pawAnchor(entity.elbowL)) : [-0.5, 0.6, 0.1],
  };
  const A = {
    1: entity.legR ? anchor(entity, entity.legR, null, FOOT_ANCHOR) : [0.4, 0.1, 0.05],
    [-1]: entity.legL ? anchor(entity, entity.legL, null, [-FOOT_ANCHOR[0], FOOT_ANCHOR[1], FOOT_ANCHOR[2]]) : [-0.4, 0.1, 0.05],
  };
  const flut = PATAGIUM.flutter * Math.min(1, speed / 7);
  writeSkin(entity, open, flut, G.brakeNow, W, A, sec);
}

// Write the wing's vertices (positions, normals, colours) at openness `open` into the trunk's skin range.
function writeSkin(entity, open, flut, brake, W, A, sec = 0) {
  const G = entity.patagium, P = PATAGIUM, ns = P.stations.length;
  const pos = G.pos, nor = G.nor, col = G.col;
  let v = G.base;
  const put = (p, n, c) => { const k = v * 3; pos[k] = p[0]; pos[k + 1] = p[1]; pos[k + 2] = p[2]; nor[k] = n[0]; nor[k + 1] = n[1]; nor[k + 2] = n[2]; col[k] = c[0]; col[k + 1] = c[1]; col[k + 2] = c[2]; v++; };
  const tri = (a, b, c, flip) => { if (flip) { put(c.p, c.n, c.c); put(b.p, b.n, b.c); put(a.p, a.n, a.c); } else { put(a.p, a.n, a.c); put(b.p, b.n, b.c); put(c.p, c.n, c.c); } };
  const furC = G.furC, bellyC = G.bellyC;
  // the soft border: the fur (above) or the belly (below) pulled toward the pole over the outer band
  const edgeTop = mix3(furC, G.pole, P.border), edgeBot = mix3(bellyC, G.pale ? bellyC : G.darkC, P.border * 0.5);
  for (const s of [1, -1]) {
    const R = G.roots[s];
    const w = W[s], a = A[s];
    // the edge, wrist to foot (stations 1..ns-1), gently concave; the propatagium's edge (station 0)
    // meets it at the wrist
    const E = [];
    for (let i = 0; i < ns; i++) {
      const u = i === 0 ? 0 : (i - 1) / (ns - 2);
      const e = mix3(w, a, u);
      const out = norm([e[0] - R[i].R.p[0], 0, e[2] - R[i].R.p[2]]); // outward, across the flank
      E.push(add(e, mul(out, P.bulge * Math.sin(Math.PI * u))));
    }
    // the membrane's up (toward the back, -Z in the trunk's frame, which is up in the glide), per station
    const up = [];
    for (let i = 0; i < ns; i++) {
      const out = sub(E[i], R[i].R.p);
      const along = sub(R[Math.min(ns - 1, i + 1)].R.p, R[Math.max(0, i - 1)].R.p);
      let n = cross(along, out);
      if (Math.hypot(n[0], n[1], n[2]) < 1e-6) n = [0, 0, -1];
      n = norm(n);
      if (n[2] > 0) n = mul(n, -1);
      up.push(n);
    }
    // the cross-section at each station: root (on the body), fillet, band start, edge; top and bottom
    const sec3 = [];
    for (let i = 0; i < ns; i++) {
      const r = R[i], edge = mix3(r.R.p, E[i], open);
      const env = Math.sin(Math.PI * i / (ns - 1));
      const fl = flut * Math.sin(sec * 23 + i * 1.7) * env;
      const billow = P.billow * open * brake * env;
      const nUp = up[i];
      const hT = Math.max(0, dot(sub(r.T.p, r.R.p), nUp)), hB = Math.max(0, dot(sub(r.R.p, r.B.p), nUp));
      const at = (f, h) => add(add(mix3(r.R.p, edge, f), mul(nUp, h * open)), mul(nUp, billow * Math.sin(Math.PI * Math.min(1, f / 0.9))));
      const e = add(edge, mul(nUp, fl + billow * 0.25));
      const topN = norm(mix3(r.T.n, nUp, 0.65)), botN = norm(mix3(r.B.n, mul(nUp, -1), 0.65));
      // colours: the roots are the body's own (the belly side as the trunk now shows it), then the fur
      // or the belly, then the soft border over the outer part
      const cB = mix3(r.B.c, bellyC, bellyWeight(r.B.p) * open);
      sec3.push({
        T: { p: r.T.p, n: r.T.n, c: r.T.c },
        Ft: { p: at(P.fillet, hT * 0.45), n: topN, c: mix3(r.T.c, furC, 0.6) },
        Mt: { p: at(P.mid, hT * 0.08), n: nUp, c: furC },
        E: { p: e, n: nUp, c: edgeTop },
        Eb: { p: e, n: mul(nUp, -1), c: edgeBot },
        Mb: { p: at(P.mid, -hB * 0.08), n: mul(nUp, -1), c: bellyC },
        Fb: { p: at(P.fillet, -hB * 0.45), n: botN, c: mix3(cB, bellyC, 0.6) },
        B: { p: r.B.p, n: r.B.n, c: cB },
      });
    }
    // strips between stations; the top faces up (away from the belly), the bottom down; mirrored side
    for (let i = 0; i < ns - 1; i++) {
      const p = sec3[i], q = sec3[i + 1];
      const flipTop = s > 0, flipBot = s < 0; // unflipped, a strip wound neck-to-hip and root-to-edge faces +Z (the belly)
      for (const [x0, x1] of [['T', 'Ft'], ['Ft', 'Mt'], ['Mt', 'E']]) { tri(p[x0], q[x0], q[x1], flipTop); tri(p[x0], q[x1], p[x1], flipTop); }
      for (const [x0, x1] of [['B', 'Fb'], ['Fb', 'Mb'], ['Mb', 'Eb']]) { tri(p[x0], q[x0], q[x1], flipBot); tri(p[x0], q[x1], p[x1], flipBot); }
    }
  }
  const first = G.base * 3, n = (v - G.base) * 3;
  for (const attr of [G.posA, G.norA, G.colA]) { if (attr.addUpdateRange) attr.addUpdateRange(first, n); attr.needsUpdate = true; }
  G.drawn = (v - G.base) / 3;
}
