// W12-C — WHERE A DEATH SENDS YOU (zone-atlas friction F4).
//
// Before this module every death in every unsafe zone respawned in the Drey (game.js's
// `zone.def.safe ? zone : S.zones.get('drey')`). Dying to Stormcrown in the Aerie (L43-45)
// dropped you in a level-1 town at the far end of the world, and the walk back up the
// Elderwood could mean re-killing tier bosses, because `bossGate`s re-arm when their guard
// respawns. The rule now is: **respawn at the nearest VISITED SAFE zone by graph distance,
// falling back to the Drey.**
//
// GRAPH DERIVATION — no hand-copied table. The adjacency is built from `ZONE_EDGES` in
// shared/dungeon.js (the same table the world map and the minimap's `nextHopTo` BFS read),
// and the safe flag from `ZONE_DEFS[id].safe`. Nothing here restates the atlas's §2a edge
// list; if a zone or an edge is added, removed or rewired in dungeon.js, this module follows
// it on the next boot. `assertZoneEdgeSymmetry()` below guards the one structural assumption
// we DO make.
//
// DIRECTED vs UNDIRECTED. `ZONE_EDGES` is written as a symmetric adjacency list with exactly
// one deliberate exception: `firsthollow: ['drey']` with no `drey → firsthollow` return
// (atlas E-01 — the tutorial nook is a one-way door). We traverse the graph UNDIRECTED,
// because respawn distance is a question about *map proximity*, not about which way a
// particular door swings. The nook's one-way-ness is a POLICY, and it is enforced as one —
// by the `isExcluded` hook that game.js wires to `hollowClosedTo` — rather than by pretending
// the nook is infinitely far from the Drey it sits next to. Keeping geometry and policy apart
// is what lets the latch stay a single source of truth (game.js's `hollowClosedTo`) instead
// of being re-implemented as a hole in the graph.
//
// TIE-BREAK (deterministic, and NOT dependent on adjacency-list ordering). BFS proceeds one
// distance ring at a time; the FULL set of eligible candidates at the first ring that has any
// is collected, then ordered by:
//   1. the fallback zone (the Drey) wins — if home is tied for nearest, you go home; that is
//      the least surprising outcome, and it is what keeps a Meadow death in the Drey rather
//      than in the Sunlit Glade, which is also safe and also one hop away;
//   2. otherwise ascending zone id (lexicographic).
// Because the whole ring is gathered before sorting, and BFS distance is unique per node, the
// answer never depends on the order neighbours happen to appear in ZONE_EDGES — reordering
// that table cannot silently change where players wake up.

import { ZONE_DEFS, ZONE_EDGES } from '../shared/dungeon.js';

// The world's home town — the fallback when nothing is eligible (a fresh character who has
// visited nothing but the zone they died in), and the winner of distance ties.
export const RESPAWN_FALLBACK_ZONE = 'drey';

// The one authored asymmetry in ZONE_EDGES (atlas E-01). Listed here so the symmetry guard
// below can be strict about everything else: a NEW asymmetric edge is almost certainly a typo
// (a neighbour added on one side only), and a typo in the adjacency silently moves respawns.
const KNOWN_ONE_WAY_EDGES = [['firsthollow', 'drey']];

let ADJ = null; // built once, lazily — ZONE_EDGES is a module constant

// Undirected adjacency derived from ZONE_EDGES. Neighbour sets, so a doubled entry is a no-op.
export function zoneAdjacency() {
  if (ADJ) return ADJ;
  const adj = new Map();
  const link = (a, b) => {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a).add(b);
  };
  for (const [from, tos] of Object.entries(ZONE_EDGES)) {
    if (!adj.has(from)) adj.set(from, new Set());
    for (const to of tos || []) { link(from, to); link(to, from); }
  }
  ADJ = adj;
  return ADJ;
}

// Structural guard for the test suite: every ZONE_EDGES pair is mutual except the documented
// one-way(s). Returns a list of offending "a→b" strings — empty means healthy.
export function assertZoneEdgeSymmetry() {
  const known = new Set(KNOWN_ONE_WAY_EDGES.map(([a, b]) => `${a}->${b}`));
  const bad = [];
  for (const [from, tos] of Object.entries(ZONE_EDGES)) {
    for (const to of tos || []) {
      if (!(ZONE_EDGES[to] || []).includes(from) && !known.has(`${from}->${to}`)) bad.push(`${from}->${to}`);
    }
  }
  return bad;
}

/**
 * Is `zoneId` somewhere this character could be woken up right now? — a real zone today, flagged
 * safe, this character has been there, not sealed shut at this moment, not closed to them by a
 * per-character rule.
 *
 * ZONE REORDER: extracted from nearestVisitedSafeZone's inner closure and EXPORTED, because the
 * per-zone `respawn` HINT (ZONE_DEFS[id].respawn, consulted by game.js's respawnZoneFor BEFORE
 * this module's BFS) must apply exactly this test and no other. One definition, two callers — so
 * an authored hint can never put a player somewhere the graph search itself would have refused,
 * and the two cannot quietly drift apart later. The BFS still calls it for every candidate it
 * considers, so this is a shared predicate, not a parallel implementation.
 *
 * @param {string} zoneId    the candidate wake-up zone.
 * @param {string[]} visited `char.visited`. UNTRUSTED, exactly as below.
 * @param {object} [opts]    `isSealed` / `isExcluded`, as documented on nearestVisitedSafeZone.
 * @returns {boolean}
 */
export function eligibleForRespawn(zoneId, visited, opts = {}) {
  const { isSealed = () => false, isExcluded = () => false } = opts;
  const def = ZONE_DEFS[zoneId];
  if (!def || def.safe !== true) return false; // includes "names a zone that no longer exists"
  if (!(Array.isArray(visited) ? visited : []).includes(zoneId)) return false;
  if (isSealed(zoneId)) return false;
  if (isExcluded(zoneId)) return false;
  return true;
}

/**
 * The nearest VISITED SAFE zone to `fromZoneId` by graph distance over ZONE_EDGES.
 *
 * @param {string} fromZoneId  where the death happened (may be a zone the graph doesn't know —
 *                             an editor-authored zone, or a `depths:N#s` shard — in which case
 *                             nothing is reachable and the fallback is returned).
 * @param {string[]} visited   `char.visited`. Treated as UNTRUSTED: entries naming zones that no
 *                             longer exist in ZONE_DEFS (renamed/removed since the character was
 *                             last played, or hand-edited persistence) are ignored, not crashed on.
 * @param {object} [opts]
 *   @param {(id:string)=>boolean} [opts.isSealed]   skip a zone currently under a boss seal
 *                                                   (`bossLock`) — waking inside a live seal
 *                                                   would trap the player behind canLeaveZone.
 *   @param {(id:string)=>boolean} [opts.isExcluded] skip a zone this character may not enter —
 *                                                   game.js passes the firsthollow latch, so a
 *                                                   graduate is never respawned back into the nook.
 *   @param {string} [opts.fallback]                 default 'drey'.
 * @returns {string} a zone id — always a string, never null.
 */
export function nearestVisitedSafeZone(fromZoneId, visited, opts = {}) {
  const {
    isSealed = () => false,
    isExcluded = () => false,
    fallback = RESPAWN_FALLBACK_ZONE,
  } = opts;

  const adj = zoneAdjacency();

  // The SHARED predicate (above) — the same one the per-zone respawn hint is held to.
  const eligible = (id) => eligibleForRespawn(id, visited, { isSealed, isExcluded });

  // Ties break toward the fallback zone, then lexicographically — see the header note.
  const bestOf = (ring) => ring.slice().sort((a, b) => {
    if (a === fallback) return -1;
    if (b === fallback) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  })[0];

  // Ring-by-ring BFS. Distance 0 is the death zone itself: a safe zone respawns you in place,
  // which this returns naturally (game.js short-circuits that case before calling, but the
  // function is correct on its own).
  const visitedNodes = new Set([fromZoneId]);
  let ring = [fromZoneId];
  while (ring.length) {
    const hits = ring.filter(eligible);
    if (hits.length) return bestOf(hits);
    const next = [];
    for (const id of ring) {
      for (const n of adj.get(id) || []) {
        if (visitedNodes.has(n)) continue;
        visitedNodes.add(n);
        next.push(n);
      }
    }
    ring = next;
  }
  return fallback;
}
