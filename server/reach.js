
import { worldToTile, layersAt, bridgeAt, resolveHeight, canMoveTo, heightAtWorld, groundBelow, layerKey, STEP_MAX, TILE, hasExtraDecks } from '../shared/dungeon.js';
import { floorUnder, nearSolid, solidAt } from '../shared/solids.js';

// The mover radius enemies actually use (server/enemies.js moveToward passes 0.4), so the BFS
// asks "could the body that will do the walking fit", not a thinner idealized one.
export const MOVER_R = 0.4;

// How far OUTSIDE the attacker→target bounding box the search may wander to find a way up.
// A ramp or stair further than this from both parties is a reason to leash, which is what
// fail-closed does. (6 tiles while mobs only walked in straight lines; server/walk.js walks the route.)
export const SEARCH_SLACK = 10; // tiles (20 world units): a hill's ramp may be round the far side of it. Past this is not a route
export const MAX_STATES = 1200; // hard ceiling on expanded (tile, layer) states — fail closed past it
export const MEMO_MS = 750;  // how long one answer stands; bounds staleness after a live level edit
const MEMO_MAX = 4096;       // entries per level before the table is dropped and refilled

// THE MEMO IS PER LEVEL, NOT PER MOB — the difference matters. An answer depends only on the
// geometry and on the two (tile, layer) endpoints, so it is the same answer for every mob asking
// it. A herd milling about under the same ledge asks a handful of distinct questions between
// them, not one each; sharing collapses a crowd's cost to the cost of the tiles they occupy.
// Keyed weakly by the dungeon object, so a re-baked or hot-edited level simply gets a new table
// and the old one is collected — no invalidation protocol to get wrong.
const memoByLevel = new WeakMap();
function memoFor(d) {
  let m = memoByLevel.get(d);
  if (!m) { m = new Map(); memoByLevel.set(d, m); }
  else if (m.size > MEMO_MAX) m.clear(); // crude but bounded; entries are worth µs, not KB
  return m;
}

// Instrumentation, for the CI cost assertion in test/layercombat.mjs. Free to keep (four integer
// increments) and it is the only way to prove the fast path is actually the path being taken.
export const reachStats = { calls: 0, fast: 0, memo: 0, bfs: 0, states: 0 };
export function resetReachStats() {
  reachStats.calls = 0; reachStats.fast = 0; reachStats.memo = 0; reachStats.bfs = 0; reachStats.states = 0;
}

// THE LAYER RULE, one definition. Two things are on the same walkable surface when their feet
// are within a single step of each other — the SAME STEP_MAX that decides whether canMoveTo
// lets you walk from one to the other. Not a new tuning: the movement rule, read as a combat
// rule, so "I can step to you" and "I can hit you" cannot drift apart.
export function sameSurface(a, b) {
  return Math.abs((a || 0) - (b || 0)) <= STEP_MAX;
}

// The layer a GROUND-ANCHORED actor at (x,z) is really standing on. Enemies carry no `elev`
// (server/enemies.js moveToward lets canMoveTo derive it from the ground each step), so their
// height has to be resolved the same way the mover resolves it: from the ground up. On a plain
// tile that is the ground; on a walk-under deck it is the ground BENEATH the deck (the deck is
// more than a step up, so you pass under it); on a ramp/plank tile with no ground at all it is
// the plank, because that is the only layer there is.
export function standHeightAt(d, x, z) {
  if (!d) return 0;
  const h = resolveHeight(d, x, z, heightAtWorld(d, x, z));
  return h === null ? 0 : h;
}

// The height a MOB is at. Nearly always the ground's; but one that walked onto a bridge or a deck with
// ground under it is on the planks, and server/walk.js noted the layer as it stepped (`h`, good only at
// the exact spot it was noted for, so every teleport, respawn and pounce lands on the ground as before).
export function mobHeightAt(d, e) {
  return e.h !== undefined && e.x === e.hx && e.z === e.hz ? e.h : standHeightAt(d, e.x, e.z);
}

// The walkable layer a QUARRY counts as standing on. NOT simply `p.elev`: a player's elevation is
// a live physical altitude, not a layer label, and it is legitimately off its surface in three
// ordinary situations — mid-jump, mid-fall, and mid-glide. Judging combat off the raw number would
// make a hop cancel your own damage, which is a worse bug than the one being fixed.
//
// groundBelow is exactly the right question ("what is beneath your feet / what would you land
// on"), and it is the same helper the fall system lands people with. It also makes the answer
// robust to an elevation that has drifted from the geometry (an authored arrival, a teleport)
// instead of silently refusing every blow.
//
// The one exception is a CLIMBER: latched to a trunk there is no surface under them at all, and
// the "climbing is exposed, commit to it" tension (see damagePlayer) depends on their altitude
// being taken literally — so their elev is used as-is.
export function quarryHeightAt(d, p) {
  const h = p.elev || 0;
  if (p.climbing) return h;
  const g = groundBelow(d, p.x, p.z, h);
  // On a log or a crate you are at the height of the floor it stands on: getting onto one is no way out of a fight.
  return g === null ? h : floorUnder(d, p.x, p.z, g);
}

// Up on a log, a crate or a boulder?
export function onLog(d, p) { if (!d || p.climbing) return false; const g = groundBelow(d, p.x, p.z, p.elev || 0); return g !== null && floorUnder(d, p.x, p.z, g) < g - 0.2; }

// Is (tx,ty,h) a place from which `target` could be bitten? One tile of slack in each direction
// (melee reaches ~1.4–2.6 world units and a tile is 2), and the layer rule on top — being
// directly under someone is adjacent in tiles and still no use at all.
function isGoal(tx, ty, h, gtx, gty, gh) {
  return Math.abs(tx - gtx) <= 1 && Math.abs(ty - gty) <= 1 && sameSurface(h, gh);
}

// SCRATCH. The BFS runs on the AI tick, so it allocates nothing per call: one visited bitmap
// (grown to the largest level seen and refilled per search) and one flat queue sized by the state
// budget. Single-threaded and non-reentrant — search never calls itself — so sharing is safe.
let visited = new Uint8Array(0);
const qTx = new Int32Array(MAX_STATES + 8);
const qTy = new Int32Array(MAX_STATES + 8);
const qH = new Float64Array(MAX_STATES + 8);
const qFrom = new Int32Array(MAX_STATES + 8); // the entry each one was stepped to from, so a route can be read back

// Which of a tile's (at most two) layers is `h`? layersAt only ever yields the ground surface or
// the bridge/deck, and resolveHeight hands back one of those values unchanged, so this is an
// exact identity test rather than a tolerance — which is what lets the visited map be two bits
// per tile instead of a Set of stringified states.
function layerBit(d, tx, ty, h) {
  const b = bridgeAt(d, tx, ty);
  if (b >= 0 && d.decks2 !== undefined && hasExtraDecks(d, ty * d.W + tx)) {
    // P12 (feat/platform-layers): a cell with stacked platforms has up to four layers (the ground and
    // three platforms), one bit each, by their place in layersAt's own list; the identity test stays
    // exact because resolveHeight hands back one of those values unchanged.
    const L = layersAt(d, tx, ty);
    for (let k = 0; k < L.length && k < 8; k++) if (Math.abs(h - L[k]) < 1e-6) return 1 << k;
    return 1;
  }
  return (b >= 0 && Math.abs(h - b) < 1e-6) ? 2 : 1;
}

// ROUND THE LOGS. A walker's route goes from tile to tile through their middles; a log or a stone can lie on the middle,
// or between two. Then the tile is walked through at a free spot beside it, and each leg is tried in short steps.
const spotsByLevel = new WeakMap(), AROUND = [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5], [0.5, 0.5], [-0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]];
export function tileSpot(d, tx, ty, h) {
  const x = (tx + 0.5) * TILE, z = (ty + 0.5) * TILE;
  if (!nearSolid(d, x, z)) return MID;
  let m = spotsByLevel.get(d); if (!m) spotsByLevel.set(d, m = new Map());
  const k = (ty * d.W + tx) * 512 + Math.round(h * 4); let s = m.get(k);
  if (!s) m.set(k, s = AROUND.find(([a, b]) => !solidAt(d, x + a, z + b, h, MOVER_R)) || MID);
  return s;
}
const MID = AROUND[0];
// Beside a log, not in it: the nearest free spot to (x, z) on the same floor, within two and a half units (or where it is).
export function besideSolid(d, x, z, r = MOVER_R, at = heightAtWorld(d, x, z) ?? 0) {
  const h = floorUnder(d, x, z, at);
  if (!solidAt(d, x, z, h, r)) return { x, z };
  for (let far = 0.25; far <= 2.5; far += 0.25) for (let k = 0; k < 16; k++) {
    const nx = x + Math.cos(k * Math.PI / 8) * far, nz = z + Math.sin(k * Math.PI / 8) * far, nh = resolveHeight(d, nx, nz, h);
    if (nh !== null && Math.abs(floorUnder(d, nx, nz, nh) - h) < 0.76 && !solidAt(d, nx, nz, floorUnder(d, nx, nz, nh), r)) return { x: nx, z: nz };
  }
  return { x, z };
}
function legClear(d, ax, az, bx, bz, h) {
  if (!nearSolid(d, bx, bz) && !nearSolid(d, ax, az)) return canMoveTo(d, ax, az, bx, bz, MOVER_R, h) ? resolveHeight(d, bx, bz, h) : null;
  const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.15); let x = ax, z = az;
  for (let i = 1; i <= n; i++) { const nx = ax + (bx - ax) * i / n, nz = az + (bz - az) * i / n; if (!canMoveTo(d, x, z, nx, nz, MOVER_R, h) || (h = resolveHeight(d, nx, nz, h)) === null) return null; x = nx; z = nz; }
  return h;
}
// The bounded BFS. Same shape as shared/reachability.js `reachable()` — 4-neighbour steps,
// canMoveTo per step, resolveHeight to land on the right layer, one visited entry per
// (tile, layer) — with a window and a state budget bolted on so it can run mid-tick.
// Returns the queue entry of the goal state it reached (routeTo reads the way back from it), or -1.
function search(d, fromX, fromZ, fromH, toX, toZ, toH) {
  const a = worldToTile(fromX, fromZ);
  const b = worldToTile(toX, toZ);
  // The search window: the pair's bounding box, grown by SEARCH_SLACK, clipped to the map.
  const minX = Math.max(0, Math.min(a.tx, b.tx) - SEARCH_SLACK);
  const maxX = Math.min(d.W - 1, Math.max(a.tx, b.tx) + SEARCH_SLACK);
  const minY = Math.max(0, Math.min(a.ty, b.ty) - SEARCH_SLACK);
  const maxY = Math.min(d.H - 1, Math.max(a.ty, b.ty) + SEARCH_SLACK);
  if (a.tx < minX || a.tx > maxX || a.ty < minY || a.ty > maxY) return -1; // attacker off-map
  if (!layersAt(d, a.tx, a.ty).length) return -1;                             // standing on nothing
  if (isGoal(a.tx, a.ty, fromH, b.tx, b.ty, toH)) { reachStats.states += 1; qFrom[0] = -1; qTx[0] = a.tx; qTy[0] = a.ty; return 0; }

  const n = d.W * d.H;
  if (visited.length < n) visited = new Uint8Array(n);
  // Clear only the window, not the whole level — the search can never mark outside it.
  for (let ty = minY; ty <= maxY; ty++) visited.fill(0, ty * d.W + minX, ty * d.W + maxX + 1);

  visited[a.ty * d.W + a.tx] |= layerBit(d, a.tx, a.ty, fromH);
  qTx[0] = a.tx; qTy[0] = a.ty; qH[0] = fromH; qFrom[0] = -1;
  let head = 0;
  let tail = 1;
  let states = 0;

  while (head < tail) {
    if (++states > MAX_STATES) { reachStats.states += states; return -1; } // budget out → fail closed
    const tx = qTx[head], ty = qTy[head], h = qH[head];
    head++;
    const fs = tileSpot(d, tx, ty, h), fx = (tx + 0.5) * TILE + fs[0], fz = (ty + 0.5) * TILE + fs[1];
    for (let k = 0; k < 4; k++) {
      const nx = tx + (k === 0 ? 1 : k === 1 ? -1 : 0);
      const ny = ty + (k === 2 ? 1 : k === 3 ? -1 : 0);
      if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
      const ts = tileSpot(d, nx, ny, h), tox = (nx + 0.5) * TILE + ts[0], toz = (ny + 0.5) * TILE + ts[1];
      // STRICT (allowDrop=false), exactly as moveToward walks: a mob does not hop off ledges.
      const nh = legClear(d, fx, fz, tox, toz, h);
      if (nh === null) continue;
      const idx = ny * d.W + nx;
      const bit = layerBit(d, nx, ny, nh);
      if (visited[idx] & bit) continue;
      visited[idx] |= bit;
      if (tail >= MAX_STATES) { reachStats.states += states; return -1; } // queue full → fail closed
      qTx[tail] = nx; qTy[tail] = ny; qH[tail] = nh; qFrom[tail] = head - 1; tail++;
      if (isGoal(nx, ny, nh, b.tx, b.ty, toH)) { reachStats.states += states; return tail - 1; }
    }
  }
  reachStats.states += states;
  return -1; // exhausted the window without arriving → genuinely no route
}

// A FEW STEPS ROUND WHAT LIES BETWEEN: from where it stands to within arm's length of a spot close by, on a half-unit
// grid. null when there is no way within a few steps. Only asked by a walker that is caught on something.
const FINE = 0.5, FINE_R = 12;
export function wayRound(d, a, b, h, bh, close = 0.4) {
  const seen = new Set([0]), q = [[0, 0, h, -1]];
  for (let k = 0; k < q.length && k < 700; k++) {
    const [i, j, ch] = q[k], x = a.x + i * FINE, z = a.z + j * FINE;
    if (Math.hypot(x - b.x, z - b.z) <= close && sameSurface(ch, bh)) { const out = []; for (let n = k; n > 0; n = q[n][3]) out.push({ x: a.x + q[n][0] * FINE, z: a.z + q[n][1] * FINE, h: q[n][2] }); return out.reverse(); }
    for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const ni = i + u, nj = j + v, key = ni * 1000 + nj; if (Math.abs(ni) > FINE_R || Math.abs(nj) > FINE_R || seen.has(key)) continue;
      const nx = x + u * FINE, nz = z + v * FINE; const nh = legClear(d, x, z, nx, nz, ch); if (nh === null) continue; seen.add(key); q.push([ni, nj, nh, k]);
    }
  }
  return null;
}
// The way there, as tile middles to walk through in order, or null when there is none. [] means close
// enough already. server/walk.js is what walks it.
export function routeTo(d, e, p) {
  const end = search(d, e.x, e.z, mobHeightAt(d, e), p.x, p.z, quarryHeightAt(d, p));
  if (end < 0) return null;
  const out = [];
  for (let i = end; i > 0; i = qFrom[i]) { const s = tileSpot(d, qTx[i], qTy[i], qH[i]); out.push({ x: (qTx[i] + 0.5) * TILE + s[0], z: (qTy[i] + 0.5) * TILE + s[1], h: qH[i] }); }
  return out.reverse();
}

// ---------------------------------------------------------------------------
// THE PREDICATE both sides of combat call
// ---------------------------------------------------------------------------
// `e` is any ground-anchored actor with {x, z} (an enemy). `p` is the quarry — {x, z, elev}.
// Zero allocation and a handful of float ops on the fast path.
export function legsKey(d, e, p) { const a = worldToTile(e.x, e.z), b = worldToTile(p.x, p.z); return `${a.ty * d.W + a.tx}|${b.ty * d.W + b.tx}`; }
export function canEnemyReach(d, e, p) {
  reachStats.calls++;
  if (!d || !e || !p) return false;
  // (0) its own legs say no: it has stood caught on something (a log right across the way) with no way round that it could
  // find (walk.js). True until it, or whoever it is after, is on another tile.
  if (e.walk && e.walk.shut && e.walk.shut === legsKey(d, e, p)) return false;
  const eh = mobHeightAt(d, e);
  const ph = quarryHeightAt(d, p);
  // (1) same walking surface → done. The overwhelming majority of every tick lands here.
  if (sameSurface(eh, ph)) { reachStats.fast++; return true; }

  // (2) the memo, keyed on both TILES and both LAYERS — the four things the answer depends on.
  const a = worldToTile(e.x, e.z);
  const b = worldToTile(p.x, p.z);
  // Both layers go through the SAME quantizer the reachability walker uses (shared/dungeon.js
  // layerKey). Here a false merge is a stale CACHE hit rather than a skipped BFS state — an
  // enemy answering "can I reach you" from a 0.375-lattice layer it was never asked about — but
  // it is the same bug with the same fix, and one quantizer is one thing to reason about.
  const k = `${a.tx},${a.ty},${layerKey(eh)}|${b.tx},${b.ty},${layerKey(ph)}`;
  const now = Date.now();
  const memo = memoFor(d);
  const hit = memo.get(k);
  if (hit !== undefined && now < hit.exp) { reachStats.memo++; return hit.v; }

  // (3) the bounded BFS.
  reachStats.bfs++;
  const v = search(d, e.x, e.z, eh, p.x, p.z, ph) >= 0;
  memo.set(k, { v, exp: now + MEMO_MS });
  return v;
}
