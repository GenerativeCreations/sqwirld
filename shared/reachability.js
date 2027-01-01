import { layersAt, tileToWorld, canMoveTo, isFloor, resolveHeight, bridgeAt, layerKey, layerKeyY, STEP_MAX, deckLayersOf } from './dungeon.js';
import { solidAt, builtOnly } from './solids.js';
import { terraceCells } from './terraces.js';
import { climbEdges, jumpEdges, glideEdges } from './honestmoves.js';

export const MOVE_SETS = Object.freeze(['walk', 'ground', 'tree']);
export const SAVE_GATE_MOVES = 'ground';

// BFS over (tile, layer-height) states. Returns the set of reached tiles and, per
// tile, the set of distinct layer heights reached (needed for the deck/ramp checks).
// With honest moves it also returns `via` (state key -> the verb that first reached it) and
// `byVerb` (how many states each verb discovered).
export function reachable(whole, { moves = 'walk' } = {}) {
  const d0 = builtOnly(whole, layersAt);   // (houses, not every log: see solids.js)
  const climb = moves === 'ground' || moves === 'tree';
  // The honest walk runs thousands of simulated jumps over a map that cannot change while it runs:
  // it walks a throwaway view of the dungeon that memoizes layersAt (shared/dungeon.js). The walker
  // alone keeps the dungeon itself, exactly as it always ran.
  let d = d0;
  if (climb) { d = Object.create(d0); d.__layerMemo = new Array(d0.W * d0.H); d.__climbMemo = { trunks: new Map() }; }
  const glide = moves === 'tree';
  const seenTiles = new Uint8Array(d.W * d.H);
  const seenStates = new Set();
  const via = new Map();
  const byVerb = { walk: 0, climb: 0, jump: 0, glide: 0 };
  const start = tileToWorld(d.spawn.tx, d.spawn.ty);
  const h0 = resolveHeight(d, start.x, start.z, 0);
  const queue = [[d.spawn.tx, d.spawn.ty, h0]];
  // The visited key quantizes the layer through shared/dungeon.js's layerKey — see the long
  // comment there for why a half-unit bucket is a correctness bug once bricks exist on a 0.375
  // lattice, and why a finer key costs nothing.
  const key = (tx, ty, h) => `${tx},${ty},${layerKey(h)}`;
  seenStates.add(key(d.spawn.tx, d.spawn.ty, h0));
  seenTiles[d.spawn.ty * d.W + d.spawn.tx] = 1;
  const states = new Map(); // tile -> Set of heights reached
  const addState = (tx, ty, h) => {
    const k = `${tx},${ty}`;
    if (!states.has(k)) states.set(k, new Set());
    states.get(k).add(layerKeyY(h)); // the same quantum, snapped back to world Y for deckStats
  };
  addState(d.spawn.tx, d.spawn.ty, h0);
  if (h0 !== null) via.set(key(d.spawn.tx, d.spawn.ty, h0), 'walk');
  const visit = (nx, ny, nh, verb) => {
    if (nh === null || nx < 0 || ny < 0 || nx >= d.W || ny >= d.H) return;
    const k = key(nx, ny, nh);
    if (seenStates.has(k)) return;
    seenStates.add(k);
    seenTiles[ny * d.W + nx] = 1;
    addState(nx, ny, nh);
    via.set(k, verb);
    byVerb[verb]++;
    queue.push([nx, ny, nh]);
  };

  // The walk-only pass is exactly the historic walker (a stack, so its visiting order and every
  // result it ever gave are unchanged). The honest verbs run after it, from every state it holds,
  // and each new state they find is walked out in turn: so `via` reads "walk" for everything a
  // walker reaches and names the verb that opened everything else.
  const honest = [];
  for (;;) {
    while (queue.length) {
      const [tx, ty, h] = queue.pop();
      if (climb) honest.push([tx, ty, h]);
      const from = tileToWorld(tx, ty);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = tx + dx;
        const ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= d.W || ny >= d.H) continue;
        const to = tileToWorld(nx, ny);
        if (!canMoveTo(d, from.x, from.z, to.x, to.z, 0.45, h)) continue;
        visit(nx, ny, resolveHeight(d, to.x, to.z, h), 'walk');
      }
    }
    if (!honest.length) break;
    // One honest state at a time, so whatever it opens is walked out before the next verb runs.
    const [tx, ty, h] = honest.shift();
    const known = (x, y, hh) => seenStates.has(key(x, y, hh));
    for (const e of climbEdges(d, tx, ty, h, undefined, { known })) visit(e.tx, e.ty, e.h, 'climb');
    for (const e of jumpEdges(d, tx, ty, h, { known })) visit(e.tx, e.ty, e.h, 'jump');
    if (glide) for (const e of glideEdges(d, tx, ty, h, { known })) visit(e.tx, e.ty, e.h, 'glide');
  }
  return { seenTiles, states, via, byVerb };
}

// TREE WORLD V2 (F32): a point that carries a LAYER (an anchor placed on a platform, `elev`) is
// reached only when that layer is: a state within a tile of it, within a step of its height. The
// ground under a nest is not the nest.
export function reachedLayerNear(d, states, tx, ty, elev, fuzzy = 1) {
  for (let dy = -fuzzy; dy <= fuzzy; dy++) {
    for (let dx = -fuzzy; dx <= fuzzy; dx++) {
      const hs = states.get(`${tx + dx},${ty + dy}`);
      if (hs && [...hs].some((h) => Math.abs(h - elev) <= STEP_MAX)) return true;
    }
  }
  return false;
}

// Is (tx,ty) within `fuzzy` tiles of any reached tile? (POIs sit on/near a surface.)
export function reachedNear(d, seenTiles, tx, ty, fuzzy = 2) {
  for (let dy = -fuzzy; dy <= fuzzy; dy++) {
    for (let dx = -fuzzy; dx <= fuzzy; dx++) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (nx >= 0 && ny >= 0 && nx < d.W && ny < d.H && seenTiles[ny * d.W + nx]) return true;
    }
  }
  return false;
}

const POI_MAX_DEPTH = 6;   // pois arrives verbatim from a client `savezone`; bound the walk
const POI_MAX_POINTS = 512; // …and bound the work, for the same reason

// Yields { path, tx, ty, climbOnly } for every stand-here point, and { path, reason } for
// every exemption, tagged by `exempt`.
export function poiPoints(pois) {
  const out = [];
  const walk = (node, path, depth) => {
    if (!node || typeof node !== 'object' || depth > POI_MAX_DEPTH || out.length >= POI_MAX_POINTS) return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) walk(node[i], `${path}[${i}]`, depth + 1);
      return;
    }
    // CLIMB-ONLY ESCAPE HATCH (`{tx,ty,climbOnly:true}`). The BFS is the STRICT walker:
    // reachable() runs canMoveTo with allowDrop=false and knows nothing about climb columns
    // (isClimbable / handleClimb are a separate verb). A tier that is legitimately reached ONLY
    // by climbing therefore reads as unreachable, and the honest answer is to say so in the
    // level data rather than to weaken the walker for everybody. The flag rides the verbatim
    // pois clone in levelformat.js, so it survives bake/serialize with no format change.
    // It is NOT a quiet way out: every exemption comes back in `result.exempt`, and
    // test/travelgates.mjs pins the exact set for the shipped levels — so "fixing" a stranded
    // knothole by flagging it climbOnly fails CI just as loudly as leaving it stranded.
    if (Number.isFinite(node.tx) && Number.isFinite(node.ty)) {
      if (Number.isFinite(node.r)) out.push({ path, exempt: 'area', reason: 'area anchor (has radius)' });
      else if (node.climbOnly === true) out.push({ path, exempt: 'climbOnly', tx: node.tx, ty: node.ty, reason: 'authored climb-only' });
      else out.push({ path, tx: node.tx, ty: node.ty, ...(Number.isFinite(node.elev) ? { elev: node.elev } : {}) });
      return;
    }
    if (Number.isFinite(node.cx) && Number.isFinite(node.cy) && Number.isFinite(node.r)) {
      out.push({ path, exempt: 'area', reason: 'area anchor (cx/cy/r)' });
      return;
    }
    for (const k of Object.keys(node)) walk(node[k], path ? `${path}.${k}` : k, depth + 1);
  };
  walk(pois || {}, '', 0);
  return out;
}

// Failure `kind` stays stable for the three callers that render it (server/leveledit.js,
// public/js/editor.js, test/zones.js): the historic boss/npc/station labels are preserved,
// everything newly covered reports as kind 'poi'.
function poiKind(path) {
  if (path === 'boss') return 'boss';
  if (path.startsWith('npcs.')) return 'npc';
  if (path.startsWith('stations.')) return 'station';
  return 'poi';
}

// Walk every bridge tile and tally the dual-layer invariants:
//  - deck tile (tiles=1 + bridge): walkable on TOP and reachable BELOW (walk-under)
//  - ramp tile (tiles=0 + bridge): walkable on TOP only
function deckStats(d, states) {
  // a platform tile a house or a big table stands on is not one to walk: it is not counted
  const view = builtOnly(d, layersAt);
  const built = (tx, ty, h) => { const c = tileToWorld(tx, ty); return solidAt(view, c.x, c.z, h); };
  let deckTiles = 0, deckBoth = 0, plankTiles = 0, plankTop = 0;
  // EDITOR E2E M5: the first offender of each kind, so the editor's zone check can say WHERE and
  // offer "Show me the first one" (it gets that button for any failure carrying tx/ty).
  let firstDeck = null, firstPlank = null;
  for (let ty = 0; ty < d.H; ty++) {
    for (let tx = 0; tx < d.W; tx++) {
      const b = bridgeAt(d, tx, ty);
      if (b < 0) continue;
      if (built(tx, ty, b)) continue;
      const hs = states.get(`${tx},${ty}`) || new Set();
      const hasTop = [...hs].some((h) => Math.abs(h - b) < 0.6);
      if (isFloor(d, tx, ty)) {
        deckTiles++;
        const hasGround = [...hs].some((h) => h < 1 || h < b - 1);   // the layer it stands over: the floor, or a hill's lower tier
        if (hasGround && hasTop) deckBoth++;
        else if (!firstDeck) firstDeck = { tx, ty, top: hasTop, ground: hasGround };
      } else {
        plankTiles++;
        if (hasTop) plankTop++;
        else if (!firstPlank) firstPlank = { tx, ty };
      }
    }
  }
  // P12 (feat/platform-layers): every platform stacked over a cell's first one must be walked on top,
  // the same rule as a ramp (what is under it is the platform below, held by its own count). Counted
  // apart so a zone with no stacked platform reports exactly the numbers it always did.
  let stackTiles = 0, stackTop = 0, firstStack = null;
  if (d.decks2 && d.decks2.length) {
    for (const r of d.decks2) {
      if (!(d.bridges[r.i] >= 0)) continue;
      const tx = r.i % d.W, ty = (r.i / d.W) | 0;
      const L = deckLayersOf(d, r.i).find((x) => Math.abs(x.h - r.h) < 1e-6);
      if (!L || built(tx, ty, r.h)) continue;
      stackTiles++;
      const hs = states.get(`${tx},${ty}`) || new Set();
      if ([...hs].some((h) => Math.abs(h - r.h) < 0.6)) stackTop++;
      else if (!firstStack) firstStack = { tx, ty, h: r.h };
    }
  }
  return { deckTiles, deckBoth, plankTiles, plankTop, firstDeck, firstPlank, stackTiles, stackTop, firstStack };
}

// Engine-level validation, game-agnostic. Returns structured failures so callers
// (CI, the live editor, the savezone handler) can report or block. The "decks must
// exist" expectation is a per-zone CONTENT concern, left to the caller — here we only
// assert that decks/ramps which DO exist obey the dual-layer invariant.
export function checkZoneReachable(d, { minFloorPct = 70, moves = 'walk' } = {}) {
  const failures = [];
  if (!isFloor(d, d.spawn.tx, d.spawn.ty)) {
    failures.push({ kind: 'spawn', label: 'spawn', tx: d.spawn.tx, ty: d.spawn.ty, msg: 'spawn tile is not floor' });
  }
  const { seenTiles, states, via, byVerb } = reachable(d, { moves });

  const high = moves === 'walk' ? terraceCells(d) : new Set();
  let floorCount = 0, reachCount = 0;
  for (let ty = 0; ty < d.H; ty++) {
    for (let tx = 0; tx < d.W; tx++) {
      const i = ty * d.W + tx;
      if (high.has(i)) continue;
      if (isFloor(d, tx, ty) || (d.bridges && d.bridges[i] >= 0)) floorCount++;
      if (seenTiles[i]) reachCount++;
    }
  }
  const pct = floorCount ? Math.round((reachCount / floorCount) * 100) : 0;

  for (const exit of d.exits || []) {
    if (!reachedNear(d, seenTiles, exit.tx, exit.ty)) {
      failures.push({ kind: 'exit', label: `exit->${exit.to}`, tx: exit.tx, ty: exit.ty, msg: 'unreachable from spawn' });
    }
  }
  // EVERY poi point, not a hand-list — see poiPoints above.
  const exempt = [];
  for (const p of poiPoints(d.pois)) {
    if (p.exempt) { exempt.push(p); continue; }
    if (Number.isFinite(p.elev) ? !reachedLayerNear(d, states, p.tx, p.ty, p.elev) : !reachedNear(d, seenTiles, p.tx, p.ty)) {
      failures.push({ kind: poiKind(p.path), label: p.path, tx: p.tx, ty: p.ty, msg: 'unreachable from spawn' });
    }
  }
  if (floorCount && pct < minFloorPct) {
    failures.push({ kind: 'floor', label: 'coverage', msg: `only ${pct}% of floor reachable (need ${minFloorPct}%)` });
  }

  const deck = deckStats(d, states);
  // `kind` and `label` are unchanged (callers key on them); the words say what is wrong and where.
  if (deck.deckTiles > 0 && deck.deckBoth !== deck.deckTiles) {
    const f = deck.firstDeck;
    const what = !f.top
      ? 'nobody can get up onto it. Join the platform to the ground with a stair, a ramp or a bridge that meets it edge to edge, not corner to corner.'
      : 'nobody can reach the ground under it. Open a way in underneath, or paint that ground as wall so the platform needs only its top.';
    failures.push({ kind: 'deck', label: 'decks', tx: f.tx, ty: f.ty, msg: `${deck.deckTiles - deck.deckBoth} of ${deck.deckTiles} platform tiles cannot be walked; at this one ${what}` });
  }
  if (deck.stackTiles > 0 && deck.stackTop !== deck.stackTiles) {
    const f = deck.firstStack;
    failures.push({ kind: 'deck', label: 'upper decks', tx: f.tx, ty: f.ty, msg: `${deck.stackTiles - deck.stackTop} of ${deck.stackTiles} upper platform tiles cannot be walked; nobody can get up onto this one at height ${f.h}. Join it to a platform or the ground with a stair, a ramp or a bridge.` });
  }
  if (deck.plankTiles > 0 && deck.plankTop !== deck.plankTiles) {
    const f = deck.firstPlank;
    failures.push({ kind: 'ramp', label: 'ramps', tx: f.tx, ty: f.ty, msg: `${deck.plankTiles - deck.plankTop} of ${deck.plankTiles} ramp or bridge tiles cannot be stepped onto, starting with this one.` });
  }

  const out = { ok: failures.length === 0, failures, exempt, floorCount, reachCount, pct, deck, seenTiles, states, moves };
  if (moves !== 'walk') {
    // THE WALK-ONLY REPORT, KEPT ALONGSIDE. The same zone through the historic walker, so a creator
    // (and a reviewer) can see exactly what the honest verbs added: how much floor a walker alone
    // reaches, what it would have refused, and how many places only a climb or a jump opens.
    const w = checkZoneReachable(d, { minFloorPct, moves: 'walk' });
    // Counted in PLACES (tile and layer), not tiles: the forest floor under a branch is a tile the
    // walker already reaches, the branch over it is a place it never does.
    let onlyHonest = 0;
    for (const v of via.values()) if (v !== 'walk') onlyHonest++;
    out.walkOnly = { ok: w.ok, pct: w.pct, reachCount: w.reachCount, failures: w.failures };
    out.byVerb = byVerb;
    out.onlyHonest = onlyHonest;
    out.via = via;
  }
  return out;
}

// THE SAVE GATE: a ground squirrel's honest moves (see the header). server/leveledit.js refuses a
// save or a restore that fails it; the editor's ribbon and zone check run the same call.
//
// THE FAST PATH. Every honest verb only ever ADDS states to the walker's, and every clause above is
// monotone in the states (an exit, a POI, the floor share, a deck's top and underside: reached
// stays reached), so a zone the walker passes, the ground squirrel passes. The walker is cheap and
// almost every zone passes it, so it runs first and the honest walk only runs when it fails.
// `{ full: true }` always runs the honest walk (the zone check's report wants its numbers).
export function checkSaveGate(d, { full = false, ...opts } = {}) {
  if (!full) {
    const w = checkZoneReachable(d, opts);
    if (w.ok) return { ...w, moves: SAVE_GATE_MOVES, walkOnly: { ok: true, pct: w.pct, reachCount: w.reachCount, failures: [] }, byVerb: null, onlyHonest: 0, fast: true };
  }
  return checkZoneReachable(d, { ...opts, moves: SAVE_GATE_MOVES });
}
