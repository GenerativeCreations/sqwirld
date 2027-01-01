import { DECK_LAYER_GAP } from './decklayers.js';

export const TIER = 3;
export const RAMP_RISE = 0.5;
const RAMP_LEN = Math.round(TIER / RAMP_RISE) - 1;      // cells between the foot and the top
const STEP = 0.75;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function markersOf(d) {
  const pts = [[d.spawn.tx, d.spawn.ty, 0], ...(d.exits || []).map((e) => [e.tx, e.ty, 0])];
  (function walk(n, depth) {
    if (!n || typeof n !== 'object' || depth > 6) return;
    if (Array.isArray(n)) {
      if (n.length >= 2 && n.length <= 6 && Number.isInteger(n[0]) && Number.isInteger(n[1])) { pts.push([n[0], n[1], 0]); return; }
      for (const v of n) walk(v, depth + 1);
      return;
    }
    if (Number.isFinite(n.tx) && Number.isFinite(n.ty)) pts.push([n.tx, n.ty, Number.isFinite(n.r) ? n.r : 0]);
    if (Number.isFinite(n.cx) && Number.isFinite(n.cy)) pts.push([n.cx, n.cy, Number.isFinite(n.r) ? n.r : 0]);
    for (const k of Object.keys(n)) walk(n[k], depth + 1);
  })(d.pois, 0);
  return pts;
}

// opts: hills (how many to aim for), r: [min, max] radius in cells, tall (share given a second tier),
// bridges (how many), span: [min, max] gap a bridge may cross, clear (cells kept round every marker), arrive (the same round the spawn),
// base (the floor height it builds on), gap (cells between hills), style (bridge plank material),
// chests (how many hilltop chests), arches (how many skywalks over open air), archSpan: [, longest].
export function raiseTerrain(d, rand, opts = {}, isClimbable = null) {
  // several lays of the same land are drawn and the most layered one is kept: bridges count most
  const keep = { heights: d.heights.slice(), bridges: d.bridges.slice(), style: d.bridgeStyle ? d.bridgeStyle.slice() : null, spawns: d.pois.spawns };
  let best = null;
  for (let k = 0; k < (opts.draws || 6); k++) {
    const r = layLand(d, rand, opts, isClimbable);
    const score = r.bridges * 3 + r.arches * 2 + r.tall + r.hills * 0.5;
    if (!best || score > best.score) best = { score, r, heights: d.heights.slice(), bridges: d.bridges.slice(), style: d.bridgeStyle.slice(), spawns: d.pois.spawns };
    d.heights.set(keep.heights); d.bridges.set(keep.bridges);
    if (keep.style) d.bridgeStyle.set(keep.style); else d.bridgeStyle.fill(0);
    if (keep.spawns) d.pois.spawns = keep.spawns; else delete d.pois.spawns;
  }
  d.heights.set(best.heights); d.bridges.set(best.bridges); d.bridgeStyle.set(best.style);
  if (best.spawns) d.pois.spawns = best.spawns;
  return best.r;
}
function layLand(d, rand, opts, isClimbable) {
  const { hills = 6, r: [rMin, rMax] = [3.5, 6], tall = 0.5, bridges = 3, span: [sMin, sMax] = [3, 11], clear = 4, arrive = 9, base = 0, gap = 2, style = 0, chests = 0, tries = 500, arches = 0, archSpan: [, aMax] = [0, 18] } = opts;
  const { W, H } = d, N = W * H;
  if (!d.bridgeStyle) d.bridgeStyle = new Uint8Array(N);
  const at = (x, y) => y * W + x;
  const inside = (x, y) => x > 0 && y > 0 && x < W - 1 && y < H - 1;
  const marks = markersOf(d);
  const props = new Uint8Array(N);
  for (const p of d.props || []) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (inside(p.tx + dx, p.ty + dy)) props[at(p.tx + dx, p.ty + dy)] = 1;
  const near = new Uint8Array(N);
  // (the first view of a zone keeps its open ground: its landmark and its doors stand there)
  marks.push([d.spawn.tx, d.spawn.ty, Math.max(0, arrive - clear)]);
  // (offBark: a zone whose climbs are lookouts, not ways up, keeps its hills away from them)
  if (opts.offBark && isClimbable) for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (isClimbable(d, x, y)) marks.push([x, y, 0]);
  for (const [mx, my, mr] of marks) { const R = mr + clear; for (let y = Math.floor(my - R); y <= my + R; y++) for (let x = Math.floor(mx - R); x <= mx + R; x++) if (inside(x, y) && Math.hypot(x - mx, y - my) <= R) near[at(x, y)] = 1; }
  const plain = (x, y) => { if (!inside(x, y)) return false; const i = at(x, y); return d.tiles[i] === 1 && Math.abs(d.heights[i] - base) < 1e-6 && d.bridges[i] < 0 && !(d.tileType && d.tileType[i]) && !(d.bricks && d.bricks[i]); };
  const free = (x, y) => plain(x, y) && !near[at(x, y)] && !props[at(x, y)];
  const taken = new Uint8Array(N);                                   // raised cells, ramps and their breathing room

  // the low road: how many base cells the largest walk holds, using base ground alone
  const typeOk = (i) => { const t = d.tileType && d.tileType[i]; if (!t) return true; const def = (d.tileTypes || []).find((q) => q.id === t); return !def || def.walkable !== false; };
  const lowRoad = () => {
    const seen = new Int32Array(N).fill(-1); let groups = 0;
    for (let s = 0; s < N; s++) {
      if (seen[s] >= 0 || d.tiles[s] !== 1 || !typeOk(s) || Math.abs(d.heights[s] - base) > 1e-6) continue;
      const q = [s]; seen[s] = groups;
      while (q.length) { const i = q.pop(), x = i % W, y = (i / W) | 0; for (const [dx, dy] of DIRS) { const nx = x + dx, ny = y + dy; if (!inside(nx, ny)) continue; const j = at(nx, ny); if (seen[j] < 0 && d.tiles[j] === 1 && typeOk(j) && Math.abs(d.heights[j] - base) < 1e-6) { seen[j] = groups; q.push(j); } } }
      groups++;
    }
    return groups;
  };
  // the high road: every cell of a hill walks down to base ground by its own ramps
  const climbs = (cells) => {
    const own = new Set(cells.map(([x, y]) => at(x, y))), ok = new Set(), q = [];
    for (const i of own) if (d.heights[i] - base <= STEP) for (const [dx, dy] of DIRS) { const j = i + dx + dy * W; if (!own.has(j) && d.tiles[j] === 1 && Math.abs(d.heights[j] - base) < 1e-6) { ok.add(i); q.push(i); break; } }
    while (q.length) { const i = q.pop(); for (const [dx, dy] of DIRS) { const j = i + dx + dy * W; if (own.has(j) && !ok.has(j) && Math.abs(d.heights[j] - d.heights[i]) <= STEP) { ok.add(j); q.push(j); } } }
    return ok.size === own.size;
  };

  // a ramp two cells wide leaving `top` outward: [cells with heights] or null
  const rampFrom = (inTop, lo, hi, x, y, [dx, dy], allowed) => {
    const [px, py] = [Math.abs(dy), Math.abs(dx)], out = [];
    for (let w = 0; w < 2; w++) {
      const sx = x + px * w, sy = y + py * w;
      if (!inTop(sx, sy)) return null;
      for (let k = 1; k <= RAMP_LEN; k++) { const cx = sx + dx * k, cy = sy + dy * k; if (inTop(cx, cy) || !allowed(cx, cy)) return null; out.push([cx, cy, hi - RAMP_RISE * k]); }
      const fx = sx + dx * (RAMP_LEN + 1), fy = sy + dy * (RAMP_LEN + 1);
      if (inTop(fx, fy) || !allowed(fx, fy, true)) return null;     // it must land on open ground
    }
    return out;
  };

  let groups = lowRoad();
  const list = [];
  for (let t = 0; t < tries && list.length < hills; t++) {
    let cx = 2 + rand() * (W - 4), cy = 2 + rand() * (H - 4);
    const R = rMin + rand() * (rMax - rMin), pair = rand(), who = rand(), way = rand(), far = rand();
    if (bridges && list.length && pair < 0.6) {                      // stand this one across a gap from another, so a bridge can join them
      const hl = list[Math.floor(who * list.length)], [dx, dy] = DIRS[Math.floor(way * 4)];
      let e = 0; while (e < 24 && hl.cells.some(([x, y]) => x === hl.tx + dx * e && y === hl.ty + dy * e)) e++;
      const s = e + sMin + 1 + far * Math.min(4, sMax - sMin) + R;
      cx = hl.tx + dx * s; cy = hl.ty + dy * s;
      if (cx < 2 || cy < 2 || cx > W - 3 || cy > H - 3) continue;
    }
    const p1 = rand() * 6.283, p2 = rand() * 6.283, sq = 0.72 + rand() * 0.5, turn = rand() * 3.1416, wantTall = rand() < tall, order = rand();
    if (!free(Math.round(cx), Math.round(cy)) || taken[at(Math.round(cx), Math.round(cy))]) continue;
    const edge = (x, y) => { const a = x - cx, b = y - cy, u = a * Math.cos(turn) + b * Math.sin(turn), v = (-a * Math.sin(turn) + b * Math.cos(turn)) / sq, th = Math.atan2(v, u); return Math.hypot(u, v) / (R * (1 + 0.16 * Math.sin(th * 2 + p1) + 0.1 * Math.sin(th * 3 + p2))); };
    let mask = new Set(), blocked = 0, total = 0;
    for (let y = Math.floor(cy - R * 1.5); y <= cy + R * 1.5; y++) for (let x = Math.floor(cx - R * 1.5); x <= cx + R * 1.5; x++) if (edge(x, y) <= 1) { total++; if (free(x, y) && !taken[at(x, y)]) mask.add(at(x, y)); else blocked++; }
    if (blocked > total * 0.3) continue;                             // against a wall is fine; buried in one is not
    // no one-cell spurs: a raised cell keeps at least two raised neighbours
    for (let again = true; again;) { again = false; for (const i of [...mask]) if (DIRS.filter(([dx, dy]) => mask.has(i + dx + dy * W)).length < 2) { mask.delete(i); again = true; } }
    if (mask.size < 12) continue;
    const top = (x, y) => mask.has(at(x, y));
    const outside = (x, y) => inside(x, y) && free(x, y) && !taken[at(x, y)];
    const pick = (inTop, hi, allowed, want) => {
      const got = []; const cand = [];
      for (const i of inTop.cells) for (const dir of DIRS) cand.push([i % W, (i / W) | 0, dir]);
      const n = cand.length; let k = Math.floor(order * n);
      const used = new Set();
      for (let s = 0; s < n && got.length < want; s++, k = (k + 7) % n) {
        const [x, y, dir] = cand[k];
        if (got.length && got[0].dir[0] === dir[0] && got[0].dir[1] === dir[1]) continue;   // the second way up is on another side
        const ramp = rampFrom(inTop.has, hi - TIER, hi, x, y, dir, allowed);
        if (!ramp || ramp.some(([a, b]) => used.has(at(a, b)))) continue;
        for (const [a, b] of ramp) for (const [dx, dy] of DIRS) used.add(at(a + dx, b + dy));
        got.push({ dir, cells: ramp });
      }
      return got;
    };
    const ramps = pick({ cells: mask, has: top }, base + TIER, outside, 2);
    if (!ramps.length) continue;
    const cells = [...mask].map((i) => [i % W, (i / W) | 0, base + TIER]);
    // the second tier stands to one side of the first, on the brink: a tall cliff on that side, and room
    // on the other for its ramp
    let crown = null;
    if (wantTall && R >= 4.5) {
      const ox = cx + Math.cos(p2) * R * 0.42, oy = cy + Math.sin(p2) * R * 0.42;
      const inner = new Set([...mask].filter((i) => Math.hypot((i % W) - ox, ((i / W) | 0) - oy) <= R * 0.46));
      for (let again = true; again;) { again = false; for (const i of [...inner]) if (DIRS.filter(([dx, dy]) => inner.has(i + dx + dy * W)).length < 2) { inner.delete(i); again = true; } }
      if (inner.size >= 4) {
        const up = pick({ cells: inner, has: (x, y) => inner.has(at(x, y)) }, base + 2 * TIER, (x, y) => inside(x, y) && mask.has(at(x, y)), 1);
        if (up.length) {
          const lift = new Map(up[0].cells.map(([x, y, h]) => [at(x, y), h]));
          for (const c of cells) { const i = at(c[0], c[1]); if (inner.has(i)) c[2] = base + 2 * TIER; else if (lift.has(i)) c[2] = lift.get(i); }
          crown = [...inner];
        }
      }
    }
    for (const rp of ramps) cells.push(...rp.cells);
    for (const [x, y, h] of cells) d.heights[at(x, y)] = h;
    const now = lowRoad();
    if (now > groups || !climbs(cells)) { for (const [x, y] of cells) d.heights[at(x, y)] = base; continue; }
    groups = now;
    for (const [x, y] of cells) for (let dy = -gap; dy <= gap; dy++) for (let dx = -gap; dx <= gap; dx++) if (inside(x + dx, y + dy)) taken[at(x + dx, y + dy)] = 1;
    list.push({ tx: Math.round(cx), ty: Math.round(cy), cells, crown, ramps: ramps.length });
  }

  // BRIDGES: straight, two cells wide, level from one top to another, over ground that keeps its walk
  const hillAt = new Int16Array(N).fill(-1);
  list.forEach((hl, k) => { for (const [x, y] of hl.cells) hillAt[at(x, y)] = k; });
  const spans = [];
  for (let k = 0; k < list.length; k++) for (const [x, y] of list[k].cells) {
    const h = d.heights[at(x, y)], tier = (h - base) / TIER;
    if (Math.abs(tier - Math.round(tier)) > 1e-6) continue;           // a ramp is no bridgehead
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const px = dy, py = dx, run = [];
      if (!inside(x + px, y + py) || d.heights[at(x + px, y + py)] !== h || hillAt[at(x + px, y + py)] !== k) continue;
      let end = -1;
      for (let s = 1; s <= sMax + 1; s++) {
        const a = [x + dx * s, y + dy * s], b = [a[0] + px, a[1] + py];
        if (!inside(...a) || !inside(...b)) break;
        const ia = at(...a), ib = at(...b);
        if (d.heights[ia] === h && d.heights[ib] === h && hillAt[ia] >= 0 && hillAt[ib] === hillAt[ia]) { end = hillAt[ia]; break; }
        const ok = [a, b].every(([u, v]) => { const i = at(u, v); return d.tiles[i] === 1 && d.bridges[i] < 0 && !(d.tileType && d.tileType[i]) && !near[i] && !props[i] && h - d.heights[i] >= DECK_LAYER_GAP; });
        if (!ok) break;
        run.push(a, b);
      }
      const len = run.length / 2;
      if (end >= 0 && end !== k && len >= sMin) spans.push({ a: k, b: end, h, run, len, score: rand() + (h - base) / TIER * 0.6 });
    }
  }
  spans.sort((p, q) => q.score - p.score);
  const pairs = new Set(), built = [];
  for (const s of spans) {
    if (built.length >= bridges) break;
    const key = Math.min(s.a, s.b) + ':' + Math.max(s.a, s.b) + ':' + s.h;
    if (pairs.has(key) || s.run.some(([x, y]) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (d.bridges[at(x + dx, y + dy)] >= 0) return true; return false; })) continue;
    pairs.add(key);
    for (const [x, y] of s.run) { d.bridges[at(x, y)] = s.h; d.bridgeStyle[at(x, y)] = style; }
    built.push(s);
  }

  // SKYWALKS, for a zone that is walks over open air: an arched bridge from one walk to another, rising
  // to a tier over the drop (and over any walk it crosses, which keeps its own way underneath)
  let arched = 0;
  if (arches) {
    const c = [];
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const px = dy, py = dx; if (!free(x, y) || !free(x + px, y + py)) continue;
      for (let L = 2 * RAMP_LEN + 2; L <= aMax; L++) {
        const ex = x + dx * (L + 1), ey = y + dy * (L + 1);
        if (!inside(ex + px, ey + py)) break;
        if (!free(ex, ey) || !free(ex + px, ey + py)) continue;
        const run = []; let ok = true, air = 0;
        for (let s = 1; s <= L && ok; s++) {
          const h = Math.min(TIER, RAMP_RISE * Math.min(s, L + 1 - s));
          for (let w = 0; w < 2; w++) {
            const cxx = x + dx * s + px * w, cyy = y + dy * s + py * w, i = at(cxx, cyy);
            const fl = d.tiles[i] === 1; if (!fl) air++;
            if (d.bridges[i] >= 0 || (d.tileType && d.tileType[i]) || props[i] || near[i] || (fl && h - d.heights[i] < DECK_LAYER_GAP)) { ok = false; break; }
            run.push([cxx, cyy, +(base + h).toFixed(3)]);
          }
        }
        if (ok && air >= L) c.push({ run, s: rand() });
      }
    }
    c.sort((p, q) => q.s - p.s);
    for (const a of c) {
      if (arched >= arches) break;
      if (a.run.some(([x, y]) => { for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (inside(x + dx, y + dy) && d.bridges[at(x + dx, y + dy)] >= 0) return true; return false; })) continue;
      for (const [x, y, h] of a.run) { d.bridges[at(x, y)] = h; d.bridgeStyle[at(x, y)] = style; }
      arched++;
    }
  }

  // something worth the climb: a chest on the highest tops, farthest from the door you came in by
  if (chests && list.length) {
    const tops = list.map((hl) => { const c = hl.crown ? hl.crown.map((i) => [i % W, (i / W) | 0]) : hl.cells.filter(([, , h]) => h === base + TIER); const mx = c.reduce((s, p) => s + p[0], 0) / c.length, my = c.reduce((s, p) => s + p[1], 0) / c.length; c.sort((p, q) => Math.hypot(p[0] - mx, p[1] - my) - Math.hypot(q[0] - mx, q[1] - my)); return { p: c[0], s: (hl.crown ? 100 : 0) + Math.hypot(c[0][0] - d.spawn.tx, c[0][1] - d.spawn.ty) }; }).sort((p, q) => q.s - p.s);
    d.pois.spawns = [...(d.pois.spawns || []), ...tops.slice(0, chests).map(({ p }) => ({ kind: 'chest', tx: p[0], ty: p[1] }))];
  }
  return { hills: list.length, tall: list.filter((q) => q.crown).length, bridges: built.length, arches: arched };
}

// Which zones it raises, and how. A zone not here is left exactly as its generator made it.
export const TERRAIN = Object.freeze({
  // open country: big hills in two tiers, long bridges
  meadow: { hills: 11, r: [4, 7.5], tall: 0.65, bridges: 5, span: [2, 12], chests: 2 },
  glade: { hills: 4, r: [3, 5.5], tall: 0.5, bridges: 2, span: [2, 10], chests: 1 },
  bramblewood: { hills: 11, r: [3.5, 7], tall: 0.6, bridges: 5, span: [2, 12], chests: 2 },
  // caves and halls: rock shelves and galleries
  cellar: { hills: 10, r: [2.6, 4.5], tall: 0.4, bridges: 3, span: [2, 10], clear: 3, chests: 2 },
  // every landing of the Endless Depths
  depths: { arrive: 6, hills: 6, r: [2.6, 4.6], tall: 0.5, bridges: 3, span: [2, 10], clear: 3 },
  warren: { hills: 12, r: [3.5, 7], tall: 0.6, bridges: 6, span: [2, 12], chests: 2 },
  roots: { hills: 8, r: [2.6, 5], tall: 0.5, bridges: 3, span: [2, 10], clear: 3, chests: 1 },
  rotheart: { hills: 8, r: [2.6, 5], tall: 0.5, bridges: 3, span: [2, 10], clear: 3, chests: 1 },
  sunlessroot: { offBark: 1, hills: 7, r: [2.6, 4.4], tall: 0.5, bridges: 3, span: [2, 10], clear: 3, chests: 1 },
  // walks over open air: skywalks from bough to bough, a knoll or two where there is room
  canopy: { hills: 3, r: [2.5, 4], bridges: 1, arches: 5, chests: 1 },
  // towns: a terrace or two out of the way of the stalls
  boughmarket: { timber: true, rock: [0.36, 0.22, 0.12], hills: 5, r: [2.6, 4], tall: 0, bridges: 2, span: [2, 10], clear: 4 },
  summithold: { hills: 4, r: [2.6, 4.5], tall: 0, bridges: 2, span: [2, 10], clear: 4 },
  // the saved arenas and landings (baked: rerun `npm run bake -- <zone>` after a change here)
  // (elderwood1 has no row: its hills are the great tree's own roots, dungeon.js generateElderwood1)
  stonebough: { arrive: 6, hills: 3, r: [2.4, 3.6], tall: 0, bridges: 2, span: [2, 9], arches: 2, clear: 3 },
  aerie: { arrive: 6, hills: 2, r: [2.4, 3.4], tall: 0, bridges: 2, span: [2, 9], arches: 2, clear: 3 },
  shadegate: { arrive: 6, hills: 3, r: [2.4, 3.6], tall: 0, bridges: 2, span: [2, 9], arches: 2, clear: 3 },
  coldmarrow: { arrive: 6, hills: 3, r: [2.4, 3.6], tall: 0, bridges: 2, span: [2, 9], arches: 2, clear: 3 },
  watchthrone: { arrive: 6, hills: 3, r: [2.4, 3.6], tall: 0, bridges: 2, span: [2, 9], arches: 2, clear: 3 },
});
// The row for a zone id: its own, or the shared one for a landing (depths:7, depths:7#2).
export const terrainOf = (zoneId) => TERRAIN[String(zoneId).startsWith('depths:') ? 'depths' : zoneId] || null;
