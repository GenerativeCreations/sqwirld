// W12-C — RESPAWN ROUTING (zone-atlas friction F4).
//
// The rule under test: a death in an UNSAFE zone respawns you at the NEAREST SAFE zone you
// have already VISITED, by graph distance over shared/dungeon.js's ZONE_EDGES, falling back
// to the Drey. Safe-zone deaths respawn in place (unchanged) and Endless Depths deaths keep
// their Drey return (deliberate — the run reset is the mode's cost).
//
// PART A is the pure graph function over the REAL ZONE_EDGES/ZONE_DEFS tables (no world boot),
// including the tie-break and all three edge cases: a visited list naming zones that no longer
// exist, a visited safe zone under a live boss seal, and the firsthollow latch.
// PART B boots the real server and kills real players, so the game.js wiring is proven too —
// this is the half that fails against the old `zone.def.safe ? zone : drey` line.
//
// Run: node test/respawn.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-respawn-'));

let passed = 0;
let failed = 0;
function check(cond, label) {
  if (cond) { passed++; } else { failed++; console.log(`  ✗ FAIL: ${label}`); }
}

// ---------------------------------------------------------------------------
// PART A — the pure function over the real zone graph
// ---------------------------------------------------------------------------
const { nearestVisitedSafeZone, zoneAdjacency, assertZoneEdgeSymmetry, RESPAWN_FALLBACK_ZONE } =
  await import('../server/respawn.js');
const { ZONE_DEFS, ZONE_EDGES } = await import('../shared/dungeon.js');

// The graph must be DERIVED, never transcribed: assert the adjacency this module walks is the
// one dungeon.js publishes, edge for edge. A hand-copied table would drift the first time
// someone rewires a zone; this fails instead.
{
  const adj = zoneAdjacency();
  let mismatched = 0;
  for (const [from, tos] of Object.entries(ZONE_EDGES)) {
    for (const to of tos) if (!adj.get(from)?.has(to) || !adj.get(to)?.has(from)) mismatched++;
  }
  check(mismatched === 0, 'adjacency is derived from ZONE_EDGES (every published edge present, both ways)');
  check(adj.size === new Set([...Object.keys(ZONE_EDGES), ...Object.values(ZONE_EDGES).flat()]).size,
    'adjacency covers exactly the zones ZONE_EDGES names — no extras, no hand-added nodes');

  // The one authored asymmetry is firsthollow→drey (atlas E-01). A NEW one-way entry is nearly
  // always a neighbour added on one side only, which would silently move respawns.
  const asym = assertZoneEdgeSymmetry();
  check(asym.length === 0, `ZONE_EDGES is symmetric except the documented one-way(s) — stray: ${asym.join(', ')}`);
}

// A well-travelled endgame character: everything up the Elderwood and out onto the Spur.
// P13-2 WP-3D: `summithold` joins the list because it is not optional — the Hold REPLACED the
// market↔Roothold edge, so there is no longer any route from town two to the climb that does not
// pass through it. Leaving it out would not be a conservative fixture, it would be an impossible
// character, and every expectation below would then be measuring a graph no player can walk.
const VETERAN = [
  'firsthollow', 'drey', 'oakheart', 'meadow', 'glade', 'cellar', 'warren', 'roots',
  'hollowdeep', 'rotheart', 'sunlessroot', 'boughmarket', 'summithold', 'elderwood1',
  'elderwood2', 'elderwood3', 'elderwood4', 'stonebough', 'scarp', 'aerie',
];
const latched = (id) => id === 'firsthollow'; // stands in for hollowClosedTo(graduate, id)

check(RESPAWN_FALLBACK_ZONE === 'drey', 'the fallback zone is the Drey');

// The headline case. P13-2 WP-3D RE-BASELINE — this is the shift HZ-Hearth predicted for Phase 1
// and that Phase 1 did NOT produce (its note says so out loud); it arrives here, with the Hold.
// The Summit Hold sits between the Boughmarket and the Roothold, so it is exactly one hop nearer
// than the market from EVERY Elderwood and Spur zone, and it takes all of them:
//   aerie      7 hops to the Hold (aerie→scarp→stonebough→ew4→ew3→ew2→ew1→summithold), 8 to the
//              market, 14 to the Drey. Was 7 to the market before the splice.
//   scarp      6 / 7 / 13.        elderwood3  3 / 4.        elderwood5  5 / 6.
// The number that did NOT change is the one that matters for reading the shape: the endgame's
// hearth is still exactly one door off the bottom of the climb. It is a different door now.
check(nearestVisitedSafeZone('aerie', VETERAN, { isExcluded: latched }) === 'summithold',
  'Aerie death → the Summit Hold (visited, 7 hops) not the Boughmarket (8) or the Drey (14)');
check(nearestVisitedSafeZone('scarp', VETERAN, { isExcluded: latched }) === 'summithold',
  'Scarp death → the Summit Hold');
check(nearestVisitedSafeZone('elderwood3', VETERAN, { isExcluded: latched }) === 'summithold',
  'mid-Elderwood (the Spiral) death → the Summit Hold');
check(nearestVisitedSafeZone('elderwood5', VETERAN, { isExcluded: latched }) === 'summithold',
  'Sunthrone summit death → the Summit Hold');
// …and the market keeps the half of the world BELOW it, which is the other half of the split and
// the reason two towns twenty levels apart both still earn their traffic.
check(nearestVisitedSafeZone('sunlessroot', VETERAN, { isExcluded: latched }) === 'boughmarket',
  'Sunless Root death → the Boughmarket (1 hop down the Rootstair) — the Hold is 2 and does not steal it');
check(nearestVisitedSafeZone('rotheart', VETERAN, { isExcluded: latched }) === 'boughmarket',
  'Rotheart death → the Boughmarket — Act II\'s tail still wakes in the market');

// Low-world deaths still go home. The Meadow is the tie case: BOTH the Drey and the Sunlit
// Glade are safe and one hop away, so this is the tie-break, not an accident of edge order.
check((ZONE_EDGES.meadow.includes('drey') && ZONE_EDGES.meadow.includes('glade')
  && ZONE_DEFS.drey.safe === true && ZONE_DEFS.glade.safe === true),
  'the Meadow really is a tie: the Drey and the Glade are both safe and both adjacent');
check(nearestVisitedSafeZone('meadow', VETERAN, { isExcluded: latched }) === 'drey',
  'Meadow death → the Drey (tie with the Glade broken toward the fallback/home)');
check(nearestVisitedSafeZone('meadow', ['glade'], { isExcluded: latched }) === 'glade',
  'Meadow death with only the Glade known → the Glade (the tie-break is a tie-break, not a hard-coded Drey)');
check(nearestVisitedSafeZone('cellar', VETERAN, { isExcluded: latched }) === 'drey', 'Cellar death → the Drey');
check(nearestVisitedSafeZone('roots', VETERAN, { isExcluded: latched }) === 'drey', 'Hollowed Roots death → the Drey');

// Nothing visited at all → the fallback.
check(nearestVisitedSafeZone('meadow', [], { isExcluded: latched }) === 'drey',
  'nothing visited → the Drey (fallback)');
check(nearestVisitedSafeZone('aerie', [], { isExcluded: latched }) === 'drey',
  'nothing visited, died in the Aerie → the Drey (fallback)');
check(nearestVisitedSafeZone('meadow', undefined, { isExcluded: latched }) === 'drey',
  'a character with no visited list at all → the Drey (no crash)');

// EDGE CASE 1 — the visited list names zones that no longer exist (renamed/removed since the
// character last played, or hand-edited persistence). Unknown ids are ignored, not trusted.
check(nearestVisitedSafeZone('meadow', ['moonlagoon', 'oldtown', 'drey'], { isExcluded: latched }) === 'drey',
  'stale visited entries (zones that no longer exist) are ignored, the real one still wins');
check(nearestVisitedSafeZone('meadow', ['moonlagoon', 'oldtown'], { isExcluded: latched }) === 'drey',
  'a visited list of ONLY dead zone ids falls back to the Drey');
check(nearestVisitedSafeZone('meadow', ['meadow', 'cellar', 'roots'], { isExcluded: latched }) === 'drey',
  'visited UNSAFE zones are never respawn targets');

// EDGE CASE 2 — a visited safe zone under a live boss seal is skipped: waking inside an active
// bossLock would trap the player behind canLeaveZone.
// P13-2 WP-3D re-baseline: with three towns the interesting case is no longer "sealed hearth →
// all the way home", it is "sealed hearth → the NEXT hearth", which is a strictly stronger
// statement about the BFS (the old one could have passed on a hardcoded Drey fallback). Both
// steps are asserted so neither can rot into the other.
check(nearestVisitedSafeZone('aerie', VETERAN, { isExcluded: latched, isSealed: (id) => id === 'summithold' }) === 'boughmarket',
  'a SEALED Summit Hold is skipped — the Aerie death falls through to the next hearth, the Boughmarket');
check(nearestVisitedSafeZone('aerie', VETERAN, { isExcluded: latched, isSealed: (id) => id === 'summithold' || id === 'boughmarket' }) === 'drey',
  'both upper hearths sealed — the Aerie death falls all the way through to the Drey');
check(nearestVisitedSafeZone('meadow', VETERAN, { isExcluded: latched, isSealed: (id) => id === 'drey' }) === 'glade',
  'a SEALED Drey is skipped — the Meadow death takes the Glade instead');
check(nearestVisitedSafeZone('meadow', VETERAN, { isExcluded: latched, isSealed: () => true }) === 'drey',
  'every candidate sealed → the Drey fallback (never null)');

// EDGE CASE 3 — the firsthollow latch. The nook IS safe and IS in every graduate's visited list,
// and it sits one hop from the Drey, so the exclusion is load-bearing whenever the Drey itself
// is not a candidate. Both directions asserted, so the exclusion can never become decoration.
check(nearestVisitedSafeZone('meadow', ['firsthollow']) === 'firsthollow',
  'control: WITHOUT the latch the nook would win a Meadow death (2 hops, safe, visited)');
check(nearestVisitedSafeZone('meadow', ['firsthollow'], { isExcluded: latched }) === 'drey',
  'a graduate is NEVER respawned into the First Hollow — the latched nook falls through to the Drey');
check(nearestVisitedSafeZone('drey', ['firsthollow'], { isExcluded: latched }) === 'drey',
  'latched nook adjacent to the death zone is still excluded');

// A zone the graph has never heard of (an editor-authored map, or a depths shard id) reaches
// nothing — the fallback, not a crash.
check(nearestVisitedSafeZone('depths:12#3', VETERAN, { isExcluded: latched }) === 'drey',
  'an off-graph zone id (a Depths shard) resolves to the Drey');
check(nearestVisitedSafeZone('somezonegrantmade', VETERAN, { isExcluded: latched }) === 'drey',
  'an off-graph custom zone id resolves to the Drey');

// Determinism: the answer must not depend on visited-list ORDER.
{
  const a = nearestVisitedSafeZone('meadow', ['drey', 'glade'], { isExcluded: latched });
  const b = nearestVisitedSafeZone('meadow', ['glade', 'drey'], { isExcluded: latched });
  check(a === b && a === 'drey', 'the tie-break is independent of visited-list order');
}

// ---------------------------------------------------------------------------
// PART A2 — ZONE REORDER: the per-zone `respawn` HINT (the sanctuary's one mechanism)
//
// The amendment's premise — "the Glade is already safe:true, so an early death already wakes you
// at the koi pond" — is FALSE against this module, provably: from the meadow the Drey and the
// Glade are BOTH one hop, and the tie-break sends every tie to the fallback. The Glade is tied
// at EVERY distance from every early zone, so it is structurally unreachable as a wake-up point,
// forever. This is not a tuning accident — respawn.js's own header names the Glade as the worked
// example of a tie the Drey is supposed to win.
//
// The fix AUGMENTS W12-C rather than overturning it: a zone may name a preferred wake-up point,
// consulted BEFORE the BFS and honoured only when it passes the SAME eligibility the BFS applies.
// The tie-break, the graph search and every un-hinted zone stay byte-identical — which is what
// the regression lock at the end of this block exists to prove.
// ---------------------------------------------------------------------------
{
  const { eligibleForRespawn } = await import('../server/respawn.js');

  // The premise, asserted rather than asserted-about: with no hint, the Glade never wins.
  check(nearestVisitedSafeZone('meadow', VETERAN, { isExcluded: latched }) === 'drey',
    'HINT PREMISE: with no hint a Meadow death goes to the Drey, though the Glade is equally near');
  check(nearestVisitedSafeZone('bramblewood', VETERAN, { isExcluded: latched }) === 'drey',
    'HINT PREMISE: …and so does a Bramblewood death');

  // The authored hints live in ZONE_DEFS, so that table stays the single source.
  check(ZONE_DEFS.meadow.respawn === 'glade', 'the Meadow names the Glade as its wake-up point');
  check(ZONE_DEFS.bramblewood.respawn === 'glade', 'the Bramblewood names the Glade too');
  check(!ZONE_DEFS.cellar.respawn && !ZONE_DEFS.warren.respawn && !ZONE_DEFS.roots.respawn,
    'the Cellar and everything past it are DELIBERATELY un-hinted — the Glade is a haven for the FIELD, not a bypass for the dungeon');
  check(!ZONE_DEFS.glade.respawn, 'the sanctuary does not hint at itself');

  // eligibleForRespawn is the SHARED predicate — exported precisely so a hint can never put a
  // player somewhere the graph search itself would have refused, and so the two cannot drift.
  check(eligibleForRespawn('glade', VETERAN, {}) === true, 'a visited, safe, unsealed Glade is eligible');
  check(eligibleForRespawn('glade', ['drey'], {}) === false, 'an UNvisited hint is not eligible');
  check(eligibleForRespawn('meadow', VETERAN, {}) === false, 'an UNSAFE zone is never eligible, hinted or not');
  check(eligibleForRespawn('glade', VETERAN, { isSealed: (id) => id === 'glade' }) === false, 'a SEALED hint is not eligible');
  check(eligibleForRespawn('glade', VETERAN, { isExcluded: (id) => id === 'glade' }) === false, 'an EXCLUDED hint is not eligible');
  check(eligibleForRespawn('nosuchzone', VETERAN, {}) === false, 'a hint naming a zone that no longer exists is not eligible');

  // The four behaviours the plan specifies, resolved exactly as game.js resolves them.
  const hinted = (from, visited, opts = {}) => {
    const hint = ZONE_DEFS[from]?.respawn;
    if (hint && eligibleForRespawn(hint, visited, opts)) return hint;
    return nearestVisitedSafeZone(from, visited, opts);
  };
  check(hinted('meadow', VETERAN, { isExcluded: latched }) === 'glade',
    'HINT VISITED: a Meadow death wakes at the koi pond, not across town');
  check(hinted('bramblewood', VETERAN, { isExcluded: latched }) === 'glade',
    'HINT VISITED: a Bramblewood death does too');
  check(hinted('meadow', ['drey'], { isExcluded: latched }) === 'drey',
    'HINT NOT VISITED: a squirrel who never found the Glade wakes in the Drey, exactly as today');
  check(hinted('meadow', VETERAN, { isExcluded: latched, isSealed: (id) => id === 'glade' }) === 'drey',
    'HINT SEALED: falls through to the BFS answer');
  check(hinted('cellar', VETERAN, { isExcluded: latched }) === 'drey',
    'UN-HINTED ZONE: the dungeon still sends you home');

  // THE REGRESSION LOCK. For every zone with NO hint, the hinted path must be byte-identical to
  // the bare BFS — the assertion that proves W12-C's graph search and tie-break were augmented,
  // not touched. Swept over the whole zone table against several visited lists and seal states,
  // not a hand-picked sample.
  {
    let drift = 0;
    const cases = [VETERAN, ['drey'], ['glade'], ['firsthollow'], [], ['drey', 'glade', 'boughmarket']];
    const seals = [() => false, (z) => z === 'drey', (z) => z === 'glade', () => true];
    for (const id of Object.keys(ZONE_DEFS)) {
      if (ZONE_DEFS[id].respawn) continue; // hinted zones are SUPPOSED to differ
      for (const visited of cases) {
        for (const isSealed of seals) {
          const a = hinted(id, visited, { isExcluded: latched, isSealed });
          const b = nearestVisitedSafeZone(id, visited, { isExcluded: latched, isSealed });
          if (a !== b) drift++;
        }
      }
    }
    check(drift === 0, `REGRESSION LOCK: every un-hinted zone resolves exactly as before the hint existed (${drift} drift)`);
  }
}

// ---------------------------------------------------------------------------
// PART A3 — THE HEARTH INVARIANT (P13-2 WP-2A)
//
// Today's routing is EMERGENT: respawn.js never names a zone, it BFSes `safe:true`, and the
// Boughmarket happens to be the only safe zone above the Sunless Root. That is the right
// behaviour arrived at by accident, and accidents drift — add one safe:true rest-room off the
// Spiral and half the endgame's wake point silently moves into it.
//
// So the contract is declared here rather than left implicit: **you always wake in a TOWN.**
// Not merely somewhere safe — the Heart of the Oak, the Roost and the First Hollow are all
// safe:true and none of them is a place to restock and set out again. `town: true` (WP-1G) is
// the name for that distinction, and this block is the only thing that makes the flag
// load-bearing. No second definition of "where you wake" is introduced: the assertion runs the
// SAME nearestVisitedSafeZone the server calls, over the real graph, for every unsafe zone
// there is — so it is a statement about the shipped function, not a parallel model of it.
//
// Derived from ZONE_DEFS, never a hardcoded id list: a new zone joins the sweep for free, and
// a new safe-but-not-town zone that steals a hearth fails HERE, on the invariant, instead of
// silently in a PART B expectation someone re-baselines without reading.
{
  const ALL_VISITED = Object.keys(ZONE_DEFS); // the most-travelled character possible
  const unsafe = Object.keys(ZONE_DEFS).filter((id) => ZONE_DEFS[id].safe !== true);
  const towns = Object.keys(ZONE_DEFS).filter((id) => ZONE_DEFS[id].town === true);

  check(towns.length >= 3 && ['drey', 'boughmarket', 'summithold'].every((id) => towns.includes(id)),
    `the world declares its towns (${towns.join(', ') || 'none'})`);
  check(towns.every((id) => ZONE_DEFS[id].safe === true),
    'every town is also safe — `town` REFINES `safe`, it never replaces it (respawn.js still BFSes on safe)');
  check(['oakheart', 'roost', 'glade', 'firsthollow'].every((id) => ZONE_DEFS[id].safe === true && !ZONE_DEFS[id].town),
    'the four safe NON-towns stay non-towns — that gap is the whole reason the flag exists');

  const strays = unsafe.filter((id) => {
    const woke = nearestVisitedSafeZone(id, ALL_VISITED, { isExcluded: latched });
    return ZONE_DEFS[woke]?.town !== true;
  });
  check(unsafe.length > 10 && strays.length === 0,
    `HEARTH INVARIANT: every one of the ${unsafe.length} unsafe zones wakes a fully-travelled squirrel in a TOWN`
    + (strays.length ? ` — strays: ${strays.map((id) => `${id}→${nearestVisitedSafeZone(id, ALL_VISITED, { isExcluded: latched })}`).join(', ')}` : ''));

  // The ONE authored exception, pinned so it stays one: the sanctuary hint. A hinted zone may
  // wake you somewhere that is safe and NOT a town (the Glade), and that is deliberate — but
  // the hint must still name a real, safe, eligible zone, and only the two field zones may
  // carry one. An unreviewed third hint would route deaths around the invariant above.
  const hinted2 = Object.keys(ZONE_DEFS).filter((id) => ZONE_DEFS[id].respawn);
  check(hinted2.length === 2 && hinted2.every((id) => ['meadow', 'bramblewood'].includes(id)),
    `only the two FIELD zones carry a respawn hint (${hinted2.join(', ') || 'none'})`);
  check(hinted2.every((id) => ZONE_DEFS[ZONE_DEFS[id].respawn]?.safe === true),
    'every authored respawn hint names a safe zone (the hint honours the same eligibility the BFS does)');

  // And the surfacing's own consequence, stated out loud — now as a SPLIT rather than a sweep.
  // Phase 1's note recorded that the whole endgame woke in the Boughmarket and that Phase 2 was
  // where that would move; this is the assertion that pins where it moved TO, written as two
  // disjoint lists rather than one so the boundary between them is itself the thing under test.
  // The Hold takes everything at or above the Roothold (the climb and the Spur); the market keeps
  // everything below it (Act II's tail). Get the splice backwards and exactly one of these fails.
  const holdHalf = ['elderwood1', 'elderwood2', 'elderwood3', 'elderwood4', 'elderwood5', 'stonebough', 'scarp', 'aerie'];
  const marketHalf = ['sunlessroot', 'rotheart', 'hollowdeep'];
  check(holdHalf.every((id) => nearestVisitedSafeZone(id, ALL_VISITED, { isExcluded: latched }) === 'summithold'),
    'the Summit Hold is the hearth for the CLIMB — every Elderwood and Spur death wakes there (P13-2 WP-3D)');
  check(marketHalf.every((id) => nearestVisitedSafeZone(id, ALL_VISITED, { isExcluded: latched }) === 'boughmarket'),
    'the Boughmarket keeps the hearth for Act II\'s tail — the two towns split the endgame at the Rootway');
}

// ---------------------------------------------------------------------------
// PART B — the live server: real players, real deaths, real ticks
// ---------------------------------------------------------------------------
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
const { companionOf } = await import('../server/companions.js');
const { resolveShard } = await import('../server/depths.js');

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  close() {}
}

buildZones(1234);

async function spawnPlayer(name) {
  const auth = await persistence.authenticate(name, 'hunter2', { fur: 3 });
  const p = game.makeRuntimePlayer(auth.char);
  S.players.set(p.id, p);
  S.sockets.set(p.id, new FakeSock());
  game.joinWorld(p);
  return p;
}

const sockOf = (p) => S.sockets.get(p.id);
const clearMsgs = (p) => { sockOf(p).msgs.length = 0; };
const wakeToasts = (p) => sockOf(p).msgs.filter((m) => m.t === 'toast' && /You wake at/.test(m.msg || ''));

// Walk the character through zones so `visited` fills the way it does in play, then die there.
// Messages are cleared at the moment of death, so anything captured belongs to the respawn.
function dieIn(p, zoneId) {
  game.placeInZone(p, zoneId);
  p.hp = 0; p.dead = true; p.respawnAt = Date.now() - 1;
  clearMsgs(p);
  game.tick();
  return p.zone;
}

const VET = await spawnPlayer('respawnvet');
for (const z of ['drey', 'oakheart', 'meadow', 'cellar', 'sunlessroot', 'boughmarket', 'summithold', 'elderwood1', 'elderwood2', 'elderwood3', 'elderwood4', 'stonebough', 'scarp']) {
  game.placeInZone(VET, z);
}

// P13-2 WP-3D — RE-BASELINED BY HAND, and THIS time three of them really did move. Phase 1's
// note ends by saying so: "the shift HZ-Hearth is describing arrives in Phase 2, with the Summit
// Hold." It arrived. Each line below was walked, not guessed:
//
//   • Aerie → summithold. Was aerie→scarp→stonebough→ew4→ew3→ew2→ew1→boughmarket (7). Is
//     …→ew1→summithold (7), with the market now 8 and the Drey 14. The Hold is spliced BETWEEN
//     the market and the Roothold, so it is one hop nearer than the market from every zone above
//     it and one hop further from every zone below — the whole re-baseline is that one sentence.
//   • elderwood3 → summithold: was 3 to the market, is 3 to the Hold (4 to the market).
//   • elderwood5 → summithold: was 5 to the market, is 5 to the Hold.
//   • sunlessroot → boughmarket: UNCHANGED at 1 hop, and load-bearing — it is the assertion that
//     proves the Hold did not simply eat the market's job. Two towns, one road, split at the
//     Rootway.
//   • meadow/cellar → drey: untouched. The early graph did not move in this plan or the last.
//
// These are LIVE outcomes through game.tick(), so they also prove the wiring, not just the graph:
// PART A's pure-function versions of the same four sit above and would pass on their own.
check(dieIn(VET, 'aerie') === 'summithold', 'LIVE: dying to Stormcrown in the Aerie wakes you in the Summit Hold');
check(dieIn(VET, 'elderwood3') === 'summithold', 'LIVE: a mid-Elderwood death wakes you in the Summit Hold');
check(dieIn(VET, 'elderwood5') === 'summithold', 'LIVE: a Sunthrone death wakes you in the Summit Hold');
check(dieIn(VET, 'meadow') === 'drey', 'LIVE: a Meadow death still wakes you in the Drey');
check(dieIn(VET, 'cellar') === 'drey', 'LIVE: a Cellar death still wakes you in the Drey');
// THE NEW EDGE, live: a death at the bottom of the world now wakes you ONE door up the
// Rootstair. This is the case the reroute actually created, so it gets its own assertion
// rather than riding along inside the unchanged three above.
check(dieIn(VET, 'sunlessroot') === 'boughmarket', 'LIVE: a Sunless Root death wakes you one hop up the Rootstair, in the Boughmarket');

// THE ARRIVAL TOAST. Before the nearest-hearth rule the destination was always the Drey, so
// silence was survivable; now it varies, and an unannounced zone change is the same mental-map
// break the atlas logs against the Depths return burrow. Named from the zone's own def.name —
// the assertion reads that name out of ZONE_DEFS rather than restating the string, so a rename
// can never leave the toast and the test agreeing with each other but not with the game.
{
  const landed = dieIn(VET, 'aerie');
  const toasts = wakeToasts(VET);
  check(landed === 'summithold' && toasts.length === 1,
    'LIVE: an unsafe death sends exactly one arrival toast');
  check(toasts[0] && toasts[0].msg.includes(ZONE_DEFS.summithold.name),
    `LIVE: the toast names the destination ("${ZONE_DEFS.summithold.name}") — got: ${toasts[0]?.msg}`);
  check(toasts[0] && !toasts[0].msg.includes(ZONE_DEFS.aerie.name),
    'LIVE: the toast names where you WOKE, not where you died');
  // Ordering: the toast must land after the zone payload it describes, never ahead of it.
  const msgs = sockOf(VET).msgs;
  const zi = msgs.findIndex((m) => m.t === 'zone');
  const ti = msgs.findIndex((m) => m.t === 'toast' && /You wake at/.test(m.msg || ''));
  check(zi !== -1 && ti > zi, 'LIVE: the arrival toast is sent AFTER the zone payload (no race)');
}

// Safe-zone deaths respawn IN PLACE — unchanged behaviour, and SILENT: you did not go anywhere,
// so there is nothing to announce.
{
  game.placeInZone(VET, 'boughmarket');
  const zb = S.zones.get('boughmarket');
  VET.x = zb.spawnWorld.x + 60; VET.z = zb.spawnWorld.z + 60; // wander well away from the spawn
  VET.hp = 0; VET.dead = true; VET.respawnAt = Date.now() - 1;
  clearMsgs(VET);
  game.tick();
  check(VET.zone === 'boughmarket', 'LIVE: dying in a safe zone respawns you in place (no zone change)');
  check(Math.hypot(VET.x - zb.spawnWorld.x, VET.z - zb.spawnWorld.z) < 3,
    'LIVE: the in-place respawn puts you back on the safe zone\'s spawn (±3), not where you fell');
  check(wakeToasts(VET).length === 0, 'LIVE: an in-place safe-zone respawn sends NO arrival toast');
}

// A fresh character who has been nowhere: the fallback still catches them.
{
  const NOOB = await spawnPlayer('respawnnoob');
  game.placeInZone(NOOB, 'meadow');
  NOOB.char.visited = []; // never discovered a hearth (a wiped/legacy visited list)
  NOOB.hp = 0; NOOB.dead = true; NOOB.respawnAt = Date.now() - 1;
  game.tick();
  check(NOOB.zone === 'drey', 'LIVE: a character who has visited nothing falls back to the Drey');
}

// The latched nook: a graduate whose ONLY visited safe zone is the First Hollow must not be
// respawned back through the one-way door. (Part A proved the nook would otherwise win.)
{
  const GRAD = await spawnPlayer('respawngrad');
  game.placeInZone(GRAD, 'firsthollow');
  game.placeInZone(GRAD, 'drey'); // walking out is what latches leftHollow
  check(GRAD.char.leftHollow === true, 'LIVE: leaving the nook latched the character');
  game.placeInZone(GRAD, 'meadow');
  GRAD.char.visited = ['firsthollow']; // the nook is the only "safe" zone they know
  GRAD.hp = 0; GRAD.dead = true; GRAD.respawnAt = Date.now() - 1;
  game.tick();
  check(GRAD.zone === 'drey', 'LIVE: a graduate is never respawned into the First Hollow');
  check(GRAD.zone !== 'firsthollow', 'LIVE: the firsthollow latch survives the death path');
}

// A live boss seal on the nearest hearth is skipped.
{
  game.placeInZone(VET, 'drey');
  // P13-2 WP-3D re-baseline: the nearest hearth for an Aerie death is the Hold now, so sealing
  // the market alone no longer changes anything. Seal the Hold and the death falls through to
  // the market — the next hearth, not the fallback — which is the sharper version of what this
  // block was always trying to say.
  S.zones.get('summithold').bossLock = 9999;
  const landed = dieIn(VET, 'aerie');
  S.zones.get('summithold').bossLock = 0;
  check(landed === 'boughmarket', 'LIVE: a Summit Hold under a live boss seal is skipped — the Aerie death routes to the next hearth, the Boughmarket');
}

// Endless Depths deaths keep the Drey return — DELIBERATE (the run reset is the mode's cost).
{
  const shardId = resolveShard(VET, 3);
  game.placeInZone(VET, shardId);
  check(VET.zone === shardId, 'LIVE: the diver is standing on a Depths landing');
  VET.hp = 0; VET.dead = true; VET.respawnAt = Date.now() - 1;
  game.tick();
  check(VET.zone === 'drey', 'LIVE: a Depths death still surfaces in the Drey (deliberate run-reset cost)');
}

// W-D's wiring: the companion follows the owner to wherever the respawn lands, not just to the
// Drey. Hire at the Captain in the Drey, then die on the Spur.
{
  game.placeInZone(VET, 'drey');
  const cap = S.zones.get('drey').npcs.find((n) => n.kind === 'npc' && n.def.kind === 'merc');
  if (cap) {
    VET.x = cap.x; VET.z = cap.z; VET.elev = cap.elev;
    VET.char.acorns = 5000;
    game.handleHire(VET, 'veteran');
  }
  check(!!companionOf(VET), 'LIVE: hired a sqwarrior in the Drey');
  const landed = dieIn(VET, 'aerie');
  check(landed === 'summithold', 'LIVE: (companion case) the Aerie death routes to the Summit Hold');
  check(companionOf(VET)?.zoneId === 'summithold',
    'LIVE: the companion follows to the NEAREST-HEARTH respawn zone, not to the Drey (placeInZone, W-D)');
}

// ZONE REORDER — THE SANCTUARY, live. "Die early-game, wake at the koi pond" is the sanctuary's
// only mechanic, so it is proved through a real death and a real tick, not just the pure
// function. The reward is deliberately conditional on having FOUND the place: the Glade is off
// the spine, so a player can reach L5 without ever going north, and one who never did wakes in
// the Drey exactly as they always have.
{
  const SANCT = await spawnPlayer('sanctuaryfinder');
  for (const z of ['drey', 'meadow', 'glade', 'bramblewood']) game.placeInZone(SANCT, z);
  check(dieIn(SANCT, 'meadow') === 'glade', 'LIVE: a Meadow death wakes a squirrel who found the Glade at the koi pond');
  check(dieIn(SANCT, 'bramblewood') === 'glade', 'LIVE: a Bramblewood death does too');
  const t = wakeToasts(SANCT);
  check(t.length === 1 && t[0].msg.includes(ZONE_DEFS.glade.name),
    `LIVE: the arrival toast names the Sunlit Glade — got: ${t[0]?.msg}`);
  // …but the dungeon is NOT bypassed: past the cellar you still wake in town.
  check(dieIn(SANCT, 'cellar') === 'drey', 'LIVE: a Cellar death still wakes you in the Drey — the haven is for the field');

  const NEVER = await spawnPlayer('sanctuarystranger');
  for (const z of ['drey', 'meadow', 'bramblewood']) game.placeInZone(NEVER, z); // never went north
  check(!NEVER.char.visited.includes('glade'), '(precondition) this squirrel never found the Glade');
  check(dieIn(NEVER, 'meadow') === 'drey', 'LIVE: a squirrel who never found the Glade wakes in the Drey, exactly as before');

  // A sealed sanctuary falls through to the graph answer — the hint honours the same eligibility
  // the BFS does, so it can never wake someone inside a live seal.
  S.zones.get('glade').bossLock = 9999;
  check(dieIn(SANCT, 'meadow') === 'drey', 'LIVE: a SEALED Glade is skipped — the Meadow death falls through to the Drey');
  S.zones.get('glade').bossLock = 0;
}

console.log(failed ? `\nRESPAWN FAIL (${failed} failed, ${passed} passed)` : `\nRESPAWN PASS (${passed})`);
process.exit(failed ? 1 : 0);
