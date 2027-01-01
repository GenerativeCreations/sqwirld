import { DECK_LAYER_GAP } from './decklayers.js';
import { markersOf } from './terrain.js';

export const TERRACE_MIN = 6;                             // over a hill (3) by more than a full jump and its flip (2.85)
const PLACES = ['hammock', 'telescope', 'table', 'swing'];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// Which zones have them, and how. trees: the climbable trees planted for them (plantCrownTrees), beside any the zone already
// has. out: the land may run on past the floor's edge, a shelf standing over the drop or cut back into the rock: a small
// arena or a cave has no floor to spare. rim: keep off the floor's edge, where a zone's rock face is as costly to draw as it may be.
export const TERRACES = Object.freeze({
  meadow: { pick: 160, trees: { count: 3, species: 'meadowOak', gap: 11, clear: 6 }, count: 6, r: [3.2, 5.5], bridges: 3, chests: 2 },
  glade: { pick: 103, trees: { count: 1, species: 'birch', gap: 9, clear: 5 }, count: 3, r: [2.6, 4], bridges: 1, chests: 1 },
  bramblewood: { pick: 15, trees: { count: 5, species: 'bramble', gap: 10, clear: 5 }, count: 7, r: [3.2, 5.5], bridges: 3, chests: 2 },
  warren: { pick: 34, trees: { count: 5, species: 'bramble', gap: 10, clear: 5 }, count: 5, r: [3, 5], bridges: 3, chests: 2 },
  canopy: { pick: 11, count: 3, r: [2.6, 3.6], bridges: 2, chests: 1, out: true },
  cellar: { pick: 326, node: 'mushroom', trees: { count: 4, species: 'root', gap: 12, clear: 4 }, count: 3, r: [2.6, 3.8], bridges: 1, chests: 1 },
  roots: { pick: 31, node: 'mushroom', trees: { count: 4, species: 'root', gap: 12, clear: 4 }, count: 4, r: [2.8, 4.5], bridges: 1, chests: 1, out: true },
  rotheart: { pick: 47, node: 'mushroom', trees: { count: 4, species: 'root', gap: 12, clear: 4 }, count: 2, r: [2.6, 3.6], bridges: 1, chests: 1 },
  sunlessroot: { pick: 5, node: 'mushroom', trees: { count: 4, species: 'crystal', gap: 12, clear: 4 }, count: 4, r: [2.8, 4.5], bridges: 1, chests: 1, out: true },
  boughmarket: { pick: 24, trees: { count: 3, species: 'oak', gap: 12, clear: 5 }, count: 3, r: [2.6, 4], bridges: 1, chests: 0, out: true },
  // (from: the first row down the map it may use. The Hold's great roots come down from the World Tree as ramps eight units
  // high, and land beside one would be walked onto; the lawn at their feet is where its trees and terraces stand)
  summithold: { pick: 343, trees: { count: 6, species: 'meadowOak', gap: 11, clear: 4, from: 29 }, count: 5, r: [3, 4.6], bridges: 3, chests: 0, out: true, clear: 3, from: 29 },
  stonebough: { pick: 69, node: 'sapnode', groves: 2, trees: { count: 3, species: 'pine', gap: 9, clear: 3 }, count: 3, r: [2.8, 4.5], bridges: 1, chests: 1, out: true, clear: 3 },
  aerie: { pick: 355, groves: 1, trees: { count: 3, species: 'pine', gap: 9, clear: 3 }, count: 2, r: [2.8, 4.5], bridges: 1, chests: 1, out: true, clear: 3 },
  shadegate: { pick: 30, groves: 2, trees: { count: 3, species: 'shade', gap: 9, clear: 3 }, count: 3, r: [2.8, 4.5], bridges: 1, chests: 1, out: true, clear: 3 },
  coldmarrow: { pick: 55, groves: 2, trees: { count: 3, species: 'marrow', gap: 9, clear: 3 }, count: 3, r: [2.8, 4.5], bridges: 1, chests: 1, out: true, clear: 3 },
  watchthrone: { pick: 50, groves: 2, trees: { count: 3, species: 'marrow', gap: 9, clear: 3 }, count: 3, r: [2.8, 4.5], bridges: 1, chests: 1, out: true, clear: 3 },
});

// A GROVE: level ground grown out past the edge of a hall too small to hold a tree, for the trees to stand on. `count` round
// lawns, each joined to the floor along a good stretch of its rim, clear of every door and marker, and never on the camera's
// side of one (a tree there would hide it).
export function growGroves(d, rand, count = 0, R = 4.6) {
  const { W, H } = d, at = (x, y) => y * W + x, marks = markersOf(d), done = [];
  const doors = [[d.spawn.tx, d.spawn.ty], ...(d.exits || []).map((e) => [e.tx, e.ty])];
  for (let t = 0; t < 3000 && done.length < count; t++) {
    const gx = 7 + Math.floor(rand() * (W - 14)), gy = 7 + Math.floor(rand() * (H - 14));
    if (done.some(([x, y]) => Math.hypot(x - gx, y - gy) < R * 2 + 3)) continue;
    if (marks.some(([x, y, r]) => Math.hypot(x - gx, y - gy) < 5 + Math.min(r, 3))) continue;
    if (doors.some(([x, y]) => (gx - x) + (gy - y) > -3 && Math.hypot(x - gx, y - gy) < 13)) continue;
    let own = 0, high = 0; const cells = [];
    for (let y = Math.floor(gy - R); y <= gy + R; y++) for (let x = Math.floor(gx - R); x <= gx + R; x++) {
      if (Math.hypot(x - gx, y - gy) > R + 0.3) continue;
      const i = at(x, y);
      if (d.tiles[i] === 1) { own++; if (Math.abs(d.heights[i]) > 1e-6 || d.bridges[i] >= 0) high++; } else if (!(d.tileType && d.tileType[i]) && !(d.bridges[i] >= 0)) cells.push(i); else high++;
    }
    if (high || own < 8 || own > cells.length) continue;
    for (const i of cells) { d.tiles[i] = 1; d.heights[i] = 0; }
    done.push([gx, gy]);
  }
  return done;
}

// The whole second storey, trees and all, laid out up to `tries` times from the same bare zone, and the best kept: `plant(d, k)`
// does one, on a copy, and returns { terraces, bridges }. A small arena has few places for a tree, and the first draw often
// left it one terrace where there was room for three.
// `pick`: the draw found best for this zone (scripts/terrace-pick.mjs looks through hundreds), so a page loading the zone lays
// out that one and no other. Another seed's zone, where that draw may be a poor one, looks through a few.
export const TUNE = { pick: 0 };   // (the search's own: this draw and no other)
export function bestStorey(d, want, plant, pick = 0, tries = 24) {
  pick = TUNE.pick || pick;
  if (pick) { const c = structuredClone(d), r = plant(c, pick); if (TUNE.pick || r.terraces + r.bridges * 2 >= Math.min(2, want * 0.6)) { for (const k of Object.keys(d)) if (!(k in c)) delete d[k]; Object.assign(d, c); return; } }
  const bare = structuredClone(d); let best = null;
  for (let k = 0; k < tries; k++) {
    const c = k ? structuredClone(bare) : d, r = plant(c, k), score = r.terraces + r.bridges * 2;
    if (!best || score > best.score) best = { score, c: k ? c : structuredClone(d) };
    if (score >= want) break;
  }
  if (best.c !== d) { for (const k of Object.keys(d)) if (!(k in best.c)) delete d[k]; Object.assign(d, best.c); }
}

// opts: count, r: [min, max] cells, clear (kept round every door, spawn and marker), bridges, span (longest), style, chests
// A walker's check (reachability.js) fails on every deck only a climb reaches: these are the failures left once the boughs and the
// planks between terraces are taken out. Whoever leaves them out holds the honest gate (checkSaveGate) as well.
export const walkFailures = (d, failures) => failures.filter((f) => !(f.kind === 'deck' && f.label === 'decks') && !(f.kind === 'ramp' && (d.pois.highPlanks || []).includes(f.ty * d.W + f.tx) && parseInt(f.msg, 10) <= d.pois.highPlanks.length));
// The cells only a climb reaches: a check that counts a walker's floor leaves them out (test/terraces.mjs holds that they are
// reached, and how).
export const terraceCells = (d) => new Set(((d.pois && d.pois.terraces) || []).flatMap((t) => (Array.isArray(t.cells) ? t.cells : [])));

const TRIES = 6;
const inView = (d, x, y) => [1, 2, 3].every((q) => [[q, 0], [0, q], [q, q]].every(([a, b]) => d.tiles[x + a + (y + b) * d.W] === 1));
// A HEAP FOR A RUNNING JUMP. The first lies by the wall, where a walk over the edge drops you; a run or a leap comes down five
// tiles off, and it hurt (the second level critic, 8 of 8). So a second one, further out, on whatever flat ground the hills
// left: this runs after them, and takes no hill's place.
export function farHeaps(d) {
  const P = d.pois, W = d.W, piles = P.leafPiles || [], more = [];
  const busy = [...(P.spawns || []), ...(d.exits || []), d.spawn, ...Object.values(P.npcs || {})].filter((o) => o && Number.isFinite(o.tx));
  for (const t of P.terraces || []) {
    const own = new Set(t.cells); let best = null, bs = Infinity;
    for (const i of t.cells) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { if (own.has(i + dx + dy * W)) continue; for (const n of [5, 6]) {
      const x = i % W + dx * n, y = ((i / W) | 0) + dy * n; if (x < 3 || y < 3 || x > W - 4 || y > d.H - 4) continue;
      let good = true; for (let b = -1; good && b <= 1; b++) for (let a = -1; a <= 1; a++) { const j = x + a + (y + b) * W; if (d.tiles[j] !== 1 || d.bridges[j] >= 0 || (d.heights[j] || 0) > 0.3 || (d.tileType && d.tileType[j])) { good = false; break; } }
      for (let b = -2; good && b <= 2; b++) for (let a = -2; a <= 2; a++) if (d.tiles[x + a + (y + b) * W] !== 1) { good = false; break; }   // (two clear of any brink: its rocks lean in)
      if (!good || (P.canopyTrees || []).some((q) => Math.hypot(q.tx - x, q.ty - y) < q.r + 3) || busy.some((q) => Math.hypot(q.tx - x, q.ty - y) < 2) || [...piles, ...more].some((q) => Math.hypot(q.tx - x, q.ty - y) < 2.5)) continue;
      const beside = Math.min(...piles.map((q) => Math.abs(Math.hypot(q.tx - x, q.ty - y) - 3)), 4), s = beside + (inView(d, x, y) ? 0 : 2) + (n === 6 ? 0 : 0.6) - (dx + dy) * 0.5; if (s < bs) { bs = s; best = { tx: x, ty: y }; }
    } }
    if (best) more.push(best);
  }
  if (more.length) P.leafPiles = [...piles, ...more];
  return more.length;
}
export function raiseTerraces(d, rand, opts = {}) {
  const P = d.pois, trees = P.canopyTrees || [], keys = ['spawns', 'terraces', 'furniture', 'leafPiles', 'highPlanks'];
  const snap = () => ({ tiles: d.tiles.slice(), heights: d.heights.slice(), bridges: d.bridges.slice(), style: d.bridgeStyle && d.bridgeStyle.slice(), pois: keys.map((k) => P[k]), ups: trees.map((t) => t.ups) });
  const put = (s) => {
    d.tiles.set(s.tiles); d.heights.set(s.heights); d.bridges.set(s.bridges); if (s.style) d.bridgeStyle.set(s.style); else delete d.bridgeStyle;
    keys.forEach((k, i) => { if (s.pois[i] === undefined) delete P[k]; else P[k] = s.pois[i]; });
    trees.forEach((t, i) => { if (s.ups[i] === undefined) delete t.ups; else t.ups = s.ups[i]; });
  };
  const bare = snap(), want = (opts.count ?? 3) + (opts.bridges ?? 2) * 2; let best = null;
  for (let k = 0; k < TRIES; k++) {
    if (k) put(bare);
    const r = layTerraces(d, rand, opts), score = r.terraces + r.bridges * 2;
    if (!best || score > best.score) best = { score, r, s: snap() };
    if (score >= want) break;
  }
  put(best.s);
  return best.r;
}
function layTerraces(d, rand, opts) {
  const { count = 3, r: [rMin, rMax] = [3, 5], clear = 4, arrive = 8, bridges = 2, span = 12, style = 0, chests = 1, node = 'berrybush', min = 14, out: beyond = false, rim = false, from = 0 } = opts;
  const { W, H } = d, N = W * H, at = (x, y) => y * W + x, inside = (x, y) => x > 1 && y > Math.max(1, from) && x < W - 2 && y < H - 2;
  const trees = (d.pois.canopyTrees || []).filter((t) => t.seat && t.limbs);
  if (!trees.length) return { terraces: 0, bridges: 0 };
  const near = new Uint8Array(N), marks = markersOf(d).concat([[d.spawn.tx, d.spawn.ty, arrive - clear]]);
  for (const [mx, my, mr] of marks) {
    if (trees.some((t) => Math.hypot(t.tx - mx, t.ty - my) < 0.5)) continue;       // (a tree is not a place to keep clear of)
    if (trees.some((t) => t.limbs.some((l) => l[0] === mx && l[1] === my))) continue;
    const R = mr + clear; for (let y = Math.floor(my - R); y <= my + R; y++) for (let x = Math.floor(mx - R); x <= mx + R; x++) if (inside(x, y) && Math.hypot(x - mx, y - my) <= R) near[at(x, y)] = 1;
  }
  for (const p of d.props || []) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (inside(p.tx + x, p.ty + y)) near[at(p.tx + x, p.ty + y)] = 1;
  // …and never between the camera and a door or a marker: it looks from +x, +z, so land this high on that side of one hides it
  const doors = new Set([[d.spawn.tx, d.spawn.ty], ...(d.exits || []).map((e) => [e.tx, e.ty])].map((p) => p.join()));
  for (const [mx, my] of marks) {
    if (trees.some((t) => Math.hypot(t.tx - mx, t.ty - my) < 0.5 || t.limbs.some((l) => l[0] === mx && l[1] === my))) continue;
    const V = doors.has(`${mx},${my}`) ? 11 : 7;
    for (let y = Math.floor(my - V); y <= my + V; y++) for (let x = Math.floor(mx - V); x <= mx + V; x++) if (inside(x, y) && Math.hypot(x - mx, y - my) <= V && (x - mx) + (y - my) > -2) near[at(x, y)] = 1;
  }
  const brink = (x, y) => { for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (d.tiles[at(x + a, y + b)] !== 1) return true; return false; };
  const plain = (x, y) => { if (!inside(x, y)) return false; const i = at(x, y); return d.tiles[i] === 1 && Math.abs(d.heights[i]) < 1e-6 && d.bridges[i] < 0 && !(d.tileType && d.tileType[i]) && !(d.bricks && d.bricks[i]) && !near[i] && !(rim && brink(x, y)); };
  // (over the edge: empty air or solid rock, never water, and clear of the doors like the rest)
  // (a shelf over the drop grows a hedge along its brink: never on the camera's side of a trunk, whose foot it would hide)
  const foots = (x, y) => trees.some((t) => (x - t.tx) + (y - t.ty) > 0 && Math.hypot(x - t.tx, y - t.ty) < 9);
  const before = (x, y, own) => trees.some((t) => t !== own && (x - t.tx) + (y - t.ty) > 0 && Math.hypot(x - t.tx, y - t.ty) < 6);   // another tree's foot
  const air = (x, y) => beyond && !foots(x, y) && inside(x, y) && d.tiles[at(x, y)] !== 1 && !(d.tileType && d.tileType[at(x, y)]) && !(d.bridges[at(x, y)] >= 0) && !near[at(x, y)] && !(d.pois.pond && Math.hypot(x - d.pois.pond.tx, y - d.pois.pond.ty) < (d.pois.pond.r || 0) + 1);
  const typeOk = (i) => { const t = d.tileType && d.tileType[i]; if (!t) return true; const def = (d.tileTypes || []).find((q) => q.id === t); return !def || def.walkable !== false; };
  const groups = () => {                                                            // how many separate pieces the ground at 0 is in
    const seen = new Uint8Array(N); let n = 0;
    for (let s = 0; s < N; s++) {
      if (seen[s] || d.tiles[s] !== 1 || !typeOk(s) || Math.abs(d.heights[s]) > 1e-6) continue;
      n++; seen[s] = 1; const q = [s];
      while (q.length) { const i = q.pop(); for (const [dx, dy] of DIRS) { const j = i + dx + dy * W; if (j >= 0 && j < N && !seen[j] && d.tiles[j] === 1 && typeOk(j) && Math.abs(d.heights[j]) < 1e-6) { seen[j] = 1; q.push(j); } } }
    }
    return n;
  };
  // every cell a walker could stand on from the door, before and after: a terrace may take its own ground and cut off none
  const onFoot = () => {
    const seen = new Uint8Array(N), s = at(d.spawn.tx, d.spawn.ty), q = [s]; seen[s] = 1;
    while (q.length) { const i = q.pop(); for (const [dx, dy] of DIRS) { const j = i + dx + dy * W; if (j >= 0 && j < N && !seen[j] && d.tiles[j] === 1 && typeOk(j) && Math.abs(d.heights[j] - d.heights[i]) <= 0.75) { seen[j] = 1; q.push(j); } } }
    return seen;
  };
  let foot = onFoot();
  const claimed = new Uint8Array(N), out = [];
  let was = groups();
  // every top branch of every tree is a possible way out; the trees take turns, so the terraces spread over the zone. The
  // branches that run away from the camera go first: land behind the tree shows the climb and the place it leads to, land
  // before it hides both.
  const tips = [];
  for (const t of trees) for (const l of t.limbs) if (Math.abs(l[5] - t.seat) < 1e-6) tips.push({ t, l, s: rand() + (l[2] + l[3] > 0 ? 2 : 0) });
  tips.sort((a, b) => a.s - b.s);
  const used = new Map();
  // …and once there is one, a branch whose land would lie a bridge's length from it goes before the rest: a second storey is a
  // place you can walk about, not a row of separate tables.
  const ends = ({ l }) => [l[0] + l[2] * (l[4] + rMax * 0.8), l[1] + l[3] * (l[4] + rMax * 0.8)];
  const next = (left) => { let b = 0, bs = Infinity; left.forEach((p, i) => { const [x, y] = ends(p), by = out.some((o) => { const ax = Math.abs(o.cx - x), ay = Math.abs(o.cy - y); return Math.min(ax, ay) < rMax && Math.max(ax, ay) > rMax * 1.6 && Math.max(ax, ay) < rMax * 2 + span; }); const s = p.s - (by ? 2.5 : 0); if (s < bs) { bs = s; b = i; } }); return left.splice(b, 1)[0]; };
  for (let pass = 0; pass < 2; pass++) for (const left = [...tips]; left.length;) {
    const { t, l } = next(left);
    if (out.length >= count) break;
    if ((used.get(t) || 0) > pass || out.some((o) => o.l === l)) continue;
    const [lx, ly, dx, dy, n] = l, tx = lx + dx * (n - 1), ty = ly + dy * (n - 1), h = d.bridges[at(tx, ty)];
    if (!(h >= TERRACE_MIN) || (d.pois.outposts || []).some((o) => o.tree === t.id && Math.abs(o.tx - lx) + Math.abs(o.ty - ly) < 6)) continue;
    let best = null;
    for (let k = 0; k < 6; k++) {
      const R = rMax - (rMax - rMin) * (k / 5), a1 = rand() * 6.283, a2 = rand() * 6.283, sq = 0.8 + rand() * 0.4, side = (rand() - 0.5) * R;
      const cx = tx + dx * (R * 0.95 + 0.6) - dy * side, cy = ty + dy * (R * 0.95 + 0.6) + dx * side;
      const mask = new Set(); let total = 0;
      for (let y = Math.floor(cy - R * 1.4); y <= cy + R * 1.4; y++) for (let x = Math.floor(cx - R * 1.4); x <= cx + R * 1.4; x++) {
        const u = x - cx, v = (y - cy) / sq, th = Math.atan2(v, u);
        if (Math.hypot(u, v) > R * (1 + 0.14 * Math.sin(th * 2 + a1) + 0.1 * Math.sin(th * 3 + a2))) continue;
        total++;
        // never hard against the trunk or beneath its other branches: they keep their own air
        if ((plain(x, y) || air(x, y)) && !claimed[at(x, y)] && !before(x, y, t) && Math.hypot(x - t.tx, y - t.ty) > t.r + 2.2) mask.add(at(x, y));
      }
      const gate = [at(tx + dx, ty + dy)];
      if (!mask.has(gate[0]) || mask.size < total * 0.62) continue;
      for (let again = true; again;) { again = false; for (const i of [...mask]) if (i !== gate[0] && DIRS.filter(([ax, ay]) => mask.has(i + ax + ay * W)).length < 2) { mask.delete(i); again = true; } }
      // one piece, joined to the branch
      const seen = new Set(gate), q = [...gate]; while (q.length) { const i = q.pop(); for (const [ax, ay] of DIRS) { const j = i + ax + ay * W; if (mask.has(j) && !seen.has(j)) { seen.add(j); q.push(j); } } }
      if (seen.size < min) continue;
      const fresh = [...seen].filter((i) => d.tiles[i] !== 1);
      for (const i of seen) d.heights[i] = h; for (const i of fresh) d.tiles[i] = 1;
      const now = groups();
      const then = foot, walk = onFoot(); let cut = false;
      for (let i = 0; i < N && !cut; i++) if (then[i] && !walk[i] && !seen.has(i)) cut = true;
      if (now > was || cut) { for (const i of seen) d.heights[i] = 0; for (const i of fresh) d.tiles[i] = 0; continue; }
      best = { cells: [...seen], h, l, t, cx, cy }; was = now; foot = walk; break;
    }
    if (!best) continue;
    for (const i of best.cells) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { const j = i + x + y * W; if (j >= 0 && j < N) claimed[j] = 1; }
    used.set(t, (used.get(t) || 0) + 1); out.push(best);
  }
  // from terrace to terrace, two planks wide and level, high over the ground
  const own = new Int16Array(N).fill(-1); out.forEach((o, k) => { for (const i of o.cells) own[i] = k; });
  // (a bridge may also end on the top branch of a tree that leads to no terrace: that tree is then a way up as well)
  const bough = new Map(); for (const t of trees) if (!out.some((o) => o.t === t)) for (const l of t.limbs) if (Math.abs(l[5] - t.seat) < 1e-6) for (let s = 1; s < l[4]; s++) bough.set(at(l[0] + l[2] * s, l[1] + l[3] * s), t.id);
  const spans = [];
  out.forEach((o, k) => { for (const i of o.cells) for (const [dx, dy] of [[1, 0], [0, 1]]) for (const back of [1, -1]) {
    const x = i % W, y = (i / W) | 0, px = dy, py = dx; if (own[at(x + px, y + py)] !== k) continue;
    const run = [];
    for (let s = 1; s <= span + 1; s++) {
      const a = [x + dx * s * back, y + dy * s * back], b = [a[0] + px, a[1] + py];
      if (!inside(...a) || !inside(...b)) break;
      const ia = at(...a), ib = at(...b);
      if (own[ia] >= 0 || own[ib] >= 0) { if (own[ia] === own[ib] && own[ia] !== k && Math.abs(out[own[ia]].h - o.h) < 0.76 && s > 2) spans.push({ a: k, b: own[ia], run, h: (out[own[ia]].h + o.h) / 2, s: 1 + rand() - run.length * 0.02 }); break; }
      const up = [ia, ib].find((j) => bough.has(j));
      if (up !== undefined) { if (s > 3 && Math.abs(d.bridges[up] - o.h) < 0.76) spans.push({ a: k, b: bough.get(up), run, h: (d.bridges[up] + o.h) / 2, s: rand() - run.length * 0.02 }); break; }
      if ([ia, ib].some((j) => (d.tiles[j] !== 1 && !beyond) || d.bridges[j] >= 0 || !typeOk(j) || o.h - d.heights[j] < DECK_LAYER_GAP || (!beyond && brink(j % W, (j / W) | 0)))) break;   // (never along a pond's bank: a deck there raises a hedge on it)
      run.push(ia, ib);
    }
  } });
  spans.sort((a, b) => b.s - a.s);
  const pairs = new Set(); let built = 0;
  for (const s of spans) { const key = [s.a, s.b].sort().join(':'); if (built >= bridges || pairs.has(key)) continue; pairs.add(key); built++; if (!d.bridgeStyle) d.bridgeStyle = new Uint8Array(N); for (const i of s.run) { d.bridges[i] = Math.round(s.h * 100) / 100; d.bridgeStyle[i] = style; } s.on = true; }
  // SOMETHING UP THERE WORTH THE CLIMB, on every one: a chest on the first few, a bush or two to gather from on the rest, and a
  // place somebody made (a hammock, a telescope, tea, a swing), clear of the way in and of every bridge's end.
  const busy = new Set(), free = (i, r) => { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (busy.has(i + x + y * W)) return false; return true; };
  for (const s of spans) if (s.on) for (const i of s.run) busy.add(i);
  const spawns = [], things = [], piles = [], first = Math.floor(rand() * PLACES.length); let kind = first;
  out.forEach((o, k) => {
    const tip = [o.l[0] + o.l[2] * (o.l[4] - 1), o.l[1] + o.l[3] * (o.l[4] - 1)], off = (i) => Math.hypot(i % W - tip[0], (i / W | 0) - tip[1]);
    // inside the edge, with no brink's hedge between it and the camera; the far end first
    const room = o.cells.filter((i) => DIRS.every(([x, y]) => own[i + x + y * W] === k) && off(i) > 2.6).sort((p, q) => off(q) - off(p));
    const seen = room.filter((i) => [1, 2, 3].every((n) => [[n, 0], [0, n], [n, n]].every(([x, y]) => d.tiles[i + x + y * W] === 1)));
    // (nor within two cells of the edge, where a zone's own rock may stand over it)
    const deep = room.filter((i) => { for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (d.tiles[i + x + y * W] !== 1) return false; return true; });
    const take = (from, r) => { const i = from.find((j) => free(j, r)); if (i !== undefined) busy.add(i); return i; };
    const chest = k < chests ? take(seen.length ? seen : room, 1) : undefined;
    if (chest !== undefined) spawns.push({ kind: 'chest', tx: chest % W, ty: (chest / W) | 0, climbOnly: true });
    const mid = [...room].sort((p, q) => Math.hypot(p % W - o.cx, (p / W | 0) - o.cy) - Math.hypot(q % W - o.cx, (q / W | 0) - o.cy));
    const set = o.cells.length >= 24 || chest === undefined ? take(mid.filter((i) => off(i) > 3.5 && [1, W, W + 1].every((j) => room.includes(i + j))), 2) : undefined;
    if (set !== undefined) things.push({ kind: PLACES[kind % PLACES.length], tx: set % W, ty: (set / W) | 0, ox: 0.5, oy: 0.5, yaw: PLACES[kind++ % PLACES.length] === 'table' ? Math.PI / 4 : 0, h: o.h, climbOnly: true });   // (between four cells, square to them: it covers the middle of none)
    if (chest === undefined) for (let n = 0; n < (o.cells.length > 45 ? 2 : 1); n++) { const i = take(deep.length ? deep : room, 1); if (i !== undefined) spawns.push({ kind: 'node', type: node, tx: i % W, ty: (i / W) | 0, elev: o.h, climbOnly: true }); }
    // THE WAY DOWN: a heap of leaves under one edge, on the side the camera sees. A jump into it costs nothing (server/game.js)
    let at0 = null, bs = Infinity;
    for (const seen of [true, false]) { if (at0) break; for (const i of o.cells) for (const [dx, dy] of DIRS) { if (own[i + dx + dy * W] === k) continue; for (const n of [2, 3]) {
      const x = i % W + dx * n, y = ((i / W) | 0) + dy * n; let good = inside(x, y) && foot[at(x, y)];
      for (let b = -1; good && b <= 1; b++) for (let a = -1; a <= 1; a++) if (!plain(x + a, y + b) || d.bridges[at(x + a, y + b)] >= 0) { good = false; break; }
      // (never with the zone's brink, and the hedge along it, between it and the camera, where there is a choice)
      if (good && seen) good = inView(d, x, y);
      if (!good || trees.some((t) => Math.hypot(t.tx - x, t.ty - y) < t.r + 3)) continue;
      const s = n * 0.4 - (dx + dy) * 2 + Math.hypot(x - o.cx, y - o.cy) * 0.1; if (s < bs) { bs = s; at0 = { tx: x, ty: y }; }
    } } }
    if (at0) piles.push(at0);
    o.t.ups = [...(o.t.ups || []), o.t.limbs.indexOf(o.l)];                          // its ribbon, and its leaves out of the way in (decor.js)
  });
  const planks = spans.filter((s) => s.on).flatMap((s) => s.run); if (planks.length) d.pois.highPlanks = planks; else delete d.pois.highPlanks;   // (counted, for a check of a walker's planks)
  if (spawns.length) d.pois.spawns = [...(d.pois.spawns || []), ...spawns];
  if (things.length) d.pois.furniture = [...(d.pois.furniture || []), ...things];
  if (piles.length) d.pois.leafPiles = piles;
  if (out.length) d.pois.terraces = out.map((o) => ({ tree: o.t.id, x: Math.round(o.cx), y: Math.round(o.cy), h: o.h, n: o.cells.length, cells: o.cells, tip: [o.l[0] + o.l[2] * (o.l[4] - 1), o.l[1] + o.l[3] * (o.l[4] - 1)] }));
  return { terraces: out.length, bridges: built };
}
