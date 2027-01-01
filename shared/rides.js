// RIDES: the zip line and the slide (feat/zip-slide, the Drey playground's ways down).
//
// Two new movement verbs, and one model for both. A ride is a fixed PATH the level authors (in its
// POIs), and riding it is a function of TIME: from the moment the server lets you on, where you are is
// rideAt(ride, seconds since then). The server ticks that function to move you (server/game.js
// tickRides) and the client predicts with the very same function (public/js/main.js), so the two
// agree without sending a single position frame for the whole ride; other players see you through
// the ordinary position snapshot and an {ev,k:'ride'} that sets the pose.
//
//   ZIP LINE  pois.zipLines: [{ id, from: { tx, ty, elev }, to: { tx, ty, elev }, sag }]
//             You stand on the platform at `from` (feet at from.elev), grab the handle (F), and hang
//             by your paws HANG under a straight cable that sags `sag` at its middle, down to `to`
//             (feet at to.elev, normally the lawn). Jump lets go partway: you fall honestly from
//             where you are (the normal fall, landing and fall damage). ONE RIDER a line: a second
//             squirrel's grab is refused until the first has let go (reached the end or dropped).
//   SLIDE     pois.slides: [{ id, path: [[tx, ty, elev], ...] }]
//             You sit at the top point and slide down a curving chute through the path's points
//             (a Catmull-Rom curve, feet on it), unable to stop, and land at the last point with a
//             little hop and no fall damage. Several squirrels may be on a slide at once (a slide
//             is a toy, not a line you hang from), but not two who grabbed within SLIDE_GAP_S.
//
// The rides are never edges in the save check (shared/reachability.js): both only go DOWN, so they
// can never make a place reachable that is not reachable already by walking, climbing and jumping.
// Their two ends are POI points the check DOES require (the top, at its layer, and the bottom).
//
// Pure data and math: no THREE, no DOM, no import except the tile helpers.
import { tileToWorld, TILE, STEP_MAX } from './dungeon.js';

export const RIDE = Object.freeze({
  HANG: 1.15,          // how far under the cable a hanging squirrel's feet are (paws over head)
  GRAB_R: 1.9,         // how near the start a squirrel must stand to grab on (world units)
  ZIP: { v0: 2.5, accel: 7, vmax: 12 },     // u/s: a readable launch, then a fun run down the line
  SLIDE: { v0: 2.0, accel: 6, vmax: 8.5 },
  SLIDE_GAP_S: 0.9,    // two squirrels starting down one slide this close together would overlap
  HOP: { t: 0.35, h: 0.45 },               // the slide's landing hop: a visual bob, no fall
  SAMPLES: 48,         // a slide's curve, sampled for arc length
});

// The ride records of a dungeon, normalised: [{ id, kind, pts, len, prof, top, end, cable? }].
// `pts` are world points ({x, y, z}, y = FEET) along the path at arc-length `s`; `top` is where you
// grab on, `end` where you get off. Memoised on the pois object (the dungeon's own, never shared).
const MEMO = new WeakMap();
export function ridesOf(d) {
  const pois = d && d.pois;
  if (!pois) return [];
  const hit = MEMO.get(pois);
  if (hit) return hit;
  const out = [];
  for (const z of pois.zipLines || []) { const r = zipRide(z); if (r) out.push(r); }
  for (const s of pois.slides || []) { const r = slideRide(s); if (r) out.push(r); }
  MEMO.set(pois, out);
  return out;
}
export function rideById(d, id) { return ridesOf(d).find((r) => r.id === id) || null; }

const fin = (v) => Number.isFinite(v);
function zipRide(z) {
  if (!z || typeof z.id !== 'string' || !z.from || !z.to) return null;
  const { from, to } = z;
  if (![from.tx, from.ty, from.elev, to.tx, to.ty, to.elev].every(fin)) return null;
  const a = tileToWorld(from.tx, from.ty), b = tileToWorld(to.tx, to.ty);
  const sag = fin(z.sag) ? Math.max(0, Math.min(4, z.sag)) : 1;
  // the CABLE runs from hand height over the top to hand height over the bottom
  const A = { x: a.x, y: from.elev + RIDE.HANG, z: a.z }, B = { x: b.x, y: to.elev + RIDE.HANG, z: b.z };
  const n = RIDE.SAMPLES;
  const pts = [];
  for (let k = 0; k <= n; k++) {
    const u = k / n;
    const cy = A.y + (B.y - A.y) * u - sag * 4 * u * (1 - u);
    pts.push({ x: A.x + (B.x - A.x) * u, y: cy - RIDE.HANG, z: A.z + (B.z - A.z) * u });
  }
  return finish({ id: z.id, kind: 'zip', prof: RIDE.ZIP, cable: { A, B, sag } }, pts);
}
function slideRide(s) {
  if (!s || typeof s.id !== 'string' || !Array.isArray(s.path) || s.path.length < 2) return null;
  const P = [];
  for (const q of s.path.slice(0, 32)) {
    if (!Array.isArray(q) || !q.slice(0, 3).every(fin)) return null;
    const w = tileToWorld(q[0], q[1]);
    P.push({ x: w.x, y: q[2], z: w.z });
  }
  // Catmull-Rom through the points (ends doubled), sampled evenly in its parameter
  const at = (i) => P[Math.max(0, Math.min(P.length - 1, i))];
  const pts = [];
  const per = Math.max(4, Math.ceil(RIDE.SAMPLES / (P.length - 1)));
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      const cr = (a, b, c, e) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - e) * t2 + (-a + 3 * b - 3 * c + e) * t3);
      pts.push({ x: cr(p0.x, p1.x, p2.x, p3.x), y: cr(p0.y, p1.y, p2.y, p3.y), z: cr(p0.z, p1.z, p2.z, p3.z) });
    }
  }
  pts.push({ ...P[P.length - 1] });
  return finish({ id: s.id, kind: 'slide', prof: RIDE.SLIDE }, pts);
}
function finish(r, pts) {
  let len = 0;
  pts[0].s = 0;
  for (let k = 1; k < pts.length; k++) { len += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y, pts[k].z - pts[k - 1].z); pts[k].s = len; }
  r.pts = pts; r.len = len;
  r.top = { ...pts[0] }; r.end = { ...pts[pts.length - 1] };
  r.duration = timeForDistance(r.prof, len);
  return r;
}

// Distance travelled after t seconds (accelerate from v0 at `accel` up to vmax, then hold it).
export function distanceAt(prof, t) {
  if (!(t > 0)) return 0;
  const tc = (prof.vmax - prof.v0) / prof.accel;
  if (t <= tc) return prof.v0 * t + 0.5 * prof.accel * t * t;
  return prof.v0 * tc + 0.5 * prof.accel * tc * tc + prof.vmax * (t - tc);
}
export function timeForDistance(prof, s) {
  const tc = (prof.vmax - prof.v0) / prof.accel;
  const sc = prof.v0 * tc + 0.5 * prof.accel * tc * tc;
  if (s <= sc) return (-prof.v0 + Math.sqrt(prof.v0 * prof.v0 + 2 * prof.accel * s)) / prof.accel;
  return tc + (s - sc) / prof.vmax;
}

// Where a rider is t seconds after getting on: { x, y (feet), z, s, done, rot, speed }.
// `rot` faces along the path (atan2(dx, dz), the game's heading convention).
export function rideAt(r, t) {
  const s = Math.min(r.len, distanceAt(r.prof, t));
  const P = r.pts;
  let k = 1;
  while (k < P.length - 1 && P[k].s < s) k++;
  const a = P[k - 1], b = P[k];
  const f = b.s > a.s ? (s - a.s) / (b.s - a.s) : 1;
  const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f, z = a.z + (b.z - a.z) * f;
  const rot = Math.atan2(b.x - a.x, b.z - a.z);
  const tc = (r.prof.vmax - r.prof.v0) / r.prof.accel;
  const speed = s >= r.len ? 0 : (t < tc ? r.prof.v0 + r.prof.accel * t : r.prof.vmax);
  return { x, y, z, s, done: s >= r.len - 1e-6, rot, speed };
}

// May a squirrel at (x, z) with its feet at `elev` get on? Near the top, and standing on its layer.
export function canBoard(r, x, z, elev) {
  return Math.hypot(x - r.top.x, z - r.top.z) <= RIDE.GRAB_R && Math.abs((elev || 0) - r.top.y) <= STEP_MAX;
}
// The nearest ride a squirrel could get on from here, or null.
export function boardableRide(d, x, z, elev) {
  let best = null, bd = Infinity;
  for (const r of ridesOf(d)) {
    if (!canBoard(r, x, z, elev)) continue;
    const dd = Math.hypot(x - r.top.x, z - r.top.z);
    if (dd < bd) { bd = dd; best = r; }
  }
  return best;
}

// The cable's height at a point along it (u in 0..1), for the renderer and the glide-line check.
export function cableAt(r, u) {
  const { A, B, sag } = r.cable;
  return { x: A.x + (B.x - A.x) * u, y: A.y + (B.y - A.y) * u - sag * 4 * u * (1 - u), z: A.z + (B.z - A.z) * u };
}
export const RIDE_TILE = TILE; // re-exported for the doc's arithmetic
