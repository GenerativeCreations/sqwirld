const K = 1.12, CUTE = 1.15;
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k / 4; };
export function ell(p, c, r, rx = 0) {
  let y = p[1] - c[1], z = p[2] - c[2]; if (rx) { const s = Math.sin(rx), q = Math.cos(rx); [y, z] = [y * q + z * s, -y * s + z * q]; }
  const a = (p[0] - c[0]) / r[0], b = y / r[1], d = z / r[2], k0 = Math.hypot(a, b, d), k1 = Math.hypot(a / r[0], b / r[1], d / r[2]);
  return k1 < 1e-9 ? -Math.min(...r) : k0 * (k0 - 1) / k1;
}
export function cap(p, a, b, ra, rb) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = p[0] - a[0], py = p[1] - a[1], pz = p[2] - a[2];
  const t = Math.min(1, Math.max(0, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  return Math.hypot(px - bx * t, py - by * t, pz - bz * t) - (ra + (rb - ra) * t);
}
// the sculpt's own numbers: the head's scale and centre, and how far the snout reaches
const hs = 1 + 0.30 * CUTE, hc = [0, 0.875 + 0.07 * CUTE, 0.102 + 0.02 * CUTE], st = 0.224 - 0.026 * CUTE;
export const FORM = Object.freeze({ k: K, hs, hc: Object.freeze(hc.map((v) => v * K)), snout: st, h: hs * K });
// a point of the head's own unit frame -> body units, and back
export const headPoint = (x, y, z) => [x * hs * K, (hc[1] + y * hs) * K, (hc[2] + z * hs) * K];
export const headLocal = (p) => [p[0] / K / hs, (p[1] / K - hc[1]) / hs, (p[2] / K - hc[2]) / hs];

const THIGH = [[0.215, 0.225, 0.045], [0.118, 0.215, 0.200], -0.35], SH = [0.13, 0.657, 0.016], EL = [0.2, 0.492, 0.141];
const under = (f) => (p) => f([p[0] / K, p[1] / K, p[2] / K]) * K;
const mirror = (p) => [Math.abs(p[0]), p[1], p[2]];
const head0 = (p) => {
  const q = [Math.abs(p[0]) / hs, (p[1] - hc[1]) / hs, (p[2] - hc[2]) / hs];
  let d = ell(q, [0, 0.015, 0], [0.163, 0.158, 0.185]); d = smin(d, ell(q, [0.076, -0.058, 0.055], [0.094, 0.090, 0.104]), 0.07);
  d = smin(d, cap(q, [0, -0.02, 0.11], [0, -0.064, st], 0.100, 0.047), 0.07); d = smin(d, ell(q, [0.023, -0.081, st - 0.008], [0.034, 0.028, 0.036]), 0.022);
  return d * hs;
};
const neck0 = (q) => cap(q, [0, 0.675, -0.018], [0, 0.835, 0.045], 0.176, 0.158);
const torso0 = (p) => {
  const q = mirror(p);
  let d = cap(q, [0, 0.265, -0.110], [0, 0.49, -0.095], 0.254, 0.216);
  d = smin(d, cap(q, [0, 0.49, -0.090], [0, 0.680, -0.018], 0.210, 0.178), 0.10); d = smin(d, neck0(q), 0.12);
  return smin(d, ell(q, [0, 0.27, 0.05], [0.205, 0.25, 0.20]), 0.09);
};
const mid = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
// THE TRUNK keeps the root of each arm, melted in: the arm turns inside it and never shows a socket.
const armed0 = (p) => { const q = mirror(p); return smin(torso0(p), cap(q, SH, mid(SH, EL, 0.42), 0.088, 0.070), 0.05); };
// WHERE THE HEAD TURNS. Head and trunk are the same melted skin, parted across the neck with a good overlap: each draws a hair
// under the other toward its own end, so at rest there is no seam, and turned, the neck slides inside the neck.
const NK = [0, 0.80, 0.02], up0 = (p) => (p[1] - 0.775) * 0.94 + (p[2] - 0.01) * 0.34, melted = (p) => smin(armed0(p), head0(p), 0.055);
const trunk0 = (p) => { const u = up0(p); return Math.max(melted(p) + 0.010 * ss(-0.01, 0.05, u), u - 0.07); };
const headPart0 = (p) => { const u = up0(p); return u > 0.15 ? head0(p) : Math.max(melted(p) + 0.010 * ss(0.01, -0.05, u), -0.075 - u); };
// A HIND LEG: the folded thigh, a third of the side view, the shank under it and the long foot with its toes. (+x side)
const thigh0 = (q) => ell(q, ...THIGH);
const leg0 = (q) => {
  let d = smin(thigh0(q), cap(q, [0.195, 0.050, 0.07], [0.205, 0.036, 0.29], 0.058, 0.044), 0.03);
  for (let i = 0; i < 4; i++) d = smin(d, cap(q, [0.170 + i * 0.024, 0.034, 0.29], [0.160 + i * 0.030, 0.020, 0.350 - Math.abs(i - 1.4) * 0.014], 0.019, 0.015), 0.012);
  return d;
};
export const headSdf = under(head0), headPartSdf = under(headPart0), torsoSdf = under(torso0), trunkSdf = under(trunk0), legSdf = under(leg0), thighSdf = under((p) => thigh0(mirror(p)));
export const PIVOT = Object.freeze({ neck: NK.map((v) => v * K), shoulder: SH.map((v) => v * K), hip: [0.205 * K, 0.25 * K, 0.0] });
export const armRootSdf = under((p) => cap(mirror(p), mid(SH, EL, 0.18), EL, 0.088, 0.060));

// CHONK: the trunk and the haunches spread by proportions().bodyW, less toward the feet and the neck, and past the middle the
// belly comes forward too. (The head grows by its own group's scale.)
export function chonkWarp([x, y, z], bodyW) {
  const over = Math.max(0, bodyW - 1) / 0.25, a = y / K, w = z / K;
  const up = ss(0.76, 0.90, a + 0.12 * w), k = 1 + (bodyW - 1) * (1 - up) * (0.45 + 0.55 * ss(0.03, 0.16, a)) * (1 - 0.45 * ss(0.55, 0.78, a));
  const b = 0.075 * over * Math.exp(-(((a - 0.36) / 0.17) ** 2)) * ss(0, 0.2, w) * (1 - ss(0.10, 0.20, Math.abs(x / K)));
  return [x * k, y, (-0.05 + (w + 0.05) * k + b) * K];
}
// where the skin of `f` is, along z from `z0` forward, at (x, y)
export function skinZ(f, x, y, z0, z1 = z0 + 0.7) { let a = z0, b = z1; for (let i = 0; i < 26; i++) { const m = (a + b) / 2; if (f([x, y, m]) < 0) a = m; else b = m; } return a; }
// THE EYE's seat: in the side of the head, turned half forward
export const EYE_K = 1.26, EYE_AT = (() => { const e = headPoint(0.104, 0.018, 0); return Object.freeze([e[0], e[1], skinZ(headSdf, e[0], e[1], hc[2] * K - 0.05) - 0.012 * K]); })();
// A FULL CHEEK on one side: the skin swells out at mouth height, never round the eye
const PCH = headPoint(0.104, -0.094, 0.060), PR = 0.080 * hs * K, ER = 0.067 * EYE_K;
export function cheekShift(p, side) {
  const x = p[0] * side; if (x <= 0) return [0, 0, 0];
  const dx = x - PCH[0], f = Math.exp(-(dx * dx + (p[1] - PCH[1]) ** 2 + ((p[2] - PCH[2]) * 0.85) ** 2) / (PR * PR)) * ss(0.02 * K, 0.09 * K, x)
    * ss(1.15, 2.1, Math.hypot(x - EYE_AT[0], p[1] - EYE_AT[1], p[2] - EYE_AT[2]) / ER);
  return f < 1e-3 ? [0, 0, 0] : [side * f * 0.105 * hs * K, -f * 0.012 * hs * K, f * 0.012 * hs * K];
}

// WHERE CLOTHES HANG. The middle of the trunk at a height (what a garment is measured round), and the height a garment written
// for the shorter body of before is worn at on this one: the same at the hips, a fifth taller from there up.
const MIDS = [[0.10, -0.085], [0.30, -0.065], [0.55, -0.075], [0.76, -0.020], [0.92, 0.050]];
export const trunkAxisZ = (y) => { let i = 0; while (i < MIDS.length - 2 && y > MIDS[i + 1][0]) i++; const [a, u] = MIDS[i], [b, v] = MIDS[i + 1]; return u + (v - u) * Math.min(1, Math.max(0, (y - a) / (b - a))); };
export const wornY = (y) => (y < 0.3 ? y : 0.3 + (y - 0.3) * 1.2);

// THE SIX TAILS: the line each lies along (y, z in the sculpt's units, from the rump), how thick, how long its fur.
const SPINE = [[0.08, -0.22], [0.09, -0.37], [0.21, -0.485], [0.40, -0.52], [0.59, -0.49], [0.76, -0.46], [0.89, -0.50], [0.96, -0.62], [0.96, -0.76]];
export const TAIL_LINES = Object.freeze([
  { w: 1, len: 1, lie: 1, pts: SPINE },                                                                                   // classic: up along the back, then flung out at head height
  { w: 1.50, len: 1.12, lie: 1.05, pts: SPINE.map(([y, z]) => [y + 0.02, z - 0.07 * ss(0.1, 0.4, y)]) },                       // bushy: the same sweep, half as thick again
  { w: 0.52, len: 0.55, lie: 0.75, pts: SPINE },                                                                           // skinny: a whip
  { w: 1.75, len: 0.90, lie: 1.25, late: 1, pts: [[0.08, -0.22], [0.10, -0.38], [0.22, -0.52], [0.38, -0.59], [0.53, -0.61], [0.66, -0.62], [0.75, -0.65]] },   // fluffy: a pom on a short stalk
  { w: 1.10, len: 1.15, lie: 0.95, late: 1, pts: [[0.08, -0.22], [0.09, -0.35], [0.22, -0.46], [0.44, -0.50], [0.68, -0.50], [0.92, -0.49], [1.12, -0.50], [1.26, -0.54]] },   // plume: straight up, a banner
  { w: 0.86, len: 0.80, lie: 0.85, pts: [[0.08, -0.22], [0.09, -0.37], [0.21, -0.49], [0.42, -0.53], [0.64, -0.50], [0.84, -0.47], [1.00, -0.52], [1.07, -0.66], [1.02, -0.81], [0.88, -0.86], [0.79, -0.77], [0.82, -0.68]] },   // curved: the full curl
]);
export const tailWidth = (L, t) => K * L.w * (L.late ? 0.045 + 0.100 * ss(0.10, 0.62, t) - 0.055 * ss(0.78, 1, t) : 0.055 + 0.090 * ss(0, 0.35, t) - 0.080 * ss(0.66, 1, t));
// The line as a length and an angle at every point of it (0 = straight up, + = leaning back), which is what a pose can bend.
const N = 48, cr = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3);
export const TAIL_CURVES = Object.freeze(TAIL_LINES.map((L) => {
  const P = L.pts, at = (u) => { const f = Math.min(P.length - 1.0001, u * (P.length - 1)), i = Math.floor(f), g = (k) => P[Math.min(P.length - 1, Math.max(0, k))]; return [0, 1].map((c) => cr(g(i - 1)[c], g(i)[c], g(i + 1)[c], g(i + 2)[c], f - i) * K); };
  const pts = Array.from({ length: 401 }, (_, i) => at(i / 400)), run = [0]; for (let i = 1; i < pts.length; i++) run.push(run[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const len = run.at(-1), th = []; let j = 1, last = null;
  for (let i = 0; i <= N; i++) { const s = Math.min(len * 0.9999, Math.max(1e-4, i / N * len)); while (run[j] < s) j++; let a = Math.atan2(-(pts[j][1] - pts[j - 1][1]), pts[j][0] - pts[j - 1][0]); if (last !== null) { while (a - last > Math.PI) a -= 2 * Math.PI; while (a - last < -Math.PI) a += 2 * Math.PI; } th.push(last = a); }
  return Object.freeze({ len, root: Object.freeze([pts[0][0], pts[0][1]]), th: Object.freeze(th) });
}));
export function tailAngle(style, t) { const c = TAIL_CURVES[style] || TAIL_CURVES[0], f = Math.min(N - 1e-6, Math.max(0, t * N)), i = Math.floor(f); return c.th[i] + (c.th[i + 1] - c.th[i]) * (f - i); }

export const TAIL_WRAP = Object.freeze({ turn: -3.5, from: 2.9, tuck: 2.0, round: 0.8 });
export function tailWrapAngle(style, t) {
  const W = TAIL_WRAP, len = TAIL_CURVES[style].len, k = style === 3 ? 0.8 : 1;   // (the short fluffy one turns in less, or its tip goes into the belly)
  return W.turn + W.from + k * W.tuck * ss(0, 0.55, t * len) + k * W.round * Math.max(0, t * len - 0.25);
}

// THE HEAD'S OWN FRAME. The head is drawn HEAD_POP times as large as its parts are written, about the neck: every number of
// a face, an eye or a hat is in the written frame (body-local if HEAD_POP were 1). headIn takes a point of the drawn body
// into it, headOut back.
export const HEAD_POP = 1.26, NECK = Object.freeze({ x: 0, y: PIVOT.neck[1], z: PIVOT.neck[2] });
export const headIn = (p) => [p[0] / HEAD_POP, NECK.y + (p[1] - NECK.y) / HEAD_POP, NECK.z + (p[2] - NECK.z) / HEAD_POP];
export const headOut = (p) => [p[0] * HEAD_POP, NECK.y + (p[1] - NECK.y) * HEAD_POP, NECK.z + (p[2] - NECK.z) * HEAD_POP];
export const headSdfIn = (p) => headSdf(headOut(p)) / HEAD_POP;
// the skin along the ray from the head's middle through p (written frame): the point, and which way is out there
const MID = headIn(headPoint(0, 0, 0));
export function headSkin(p) {
  const d = [p[0] - MID[0], p[1] - MID[1], p[2] - MID[2]], l = Math.hypot(...d) || 1; let a = 0, b = 0.5;
  for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (headSdfIn([MID[0] + d[0] / l * m, MID[1] + d[1] / l * m, MID[2] + d[2] / l * m]) < 0) a = m; else b = m; }
  const q = [0, 1, 2].map((k) => MID[k] + d[k] / l * a), g = [0, 1, 2].map((k) => { const u = q.slice(), v = q.slice(); u[k] += 0.004; v[k] -= 0.004; return headSdfIn(u) - headSdfIn(v); }), n = Math.hypot(...g) || 1;
  return { p: q, n: g.map((v) => v / n) };
}
// THE SKULL a hat is made for (every hat is written over the head of before) and the one it goes on: a hat's point, moved and
// scaled from the first to the second.
const HAT0 = { c: [0, 0.88, 0.14], r: [0.2266, 0.2153, 0.2379] }, CR = [0.163, 0.158, 0.185].map((v) => v * hs * K / HEAD_POP), CC = headIn(headPoint(0, 0.015, 0));
export const HAT_FIT = Object.freeze({ scale: Object.freeze(CR.map((v, i) => v / HAT0.r[i])), at: (p) => p.map((v, i) => CC[i] + (v - HAT0.c[i]) * CR[i] / HAT0.r[i]) });
