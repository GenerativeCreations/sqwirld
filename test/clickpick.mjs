// W-E2 regression: the click/tap pick resolver (public/js/picking.js).
//
// THE BUG THIS GUARDS: every click and tap used to resolve targets with nothing but
// `raycaster.intersectObjects(actorGroups, true)` inline in main.js — a target counted
// only when the ray struck an actual triangle of the actor mesh. Sqwirls are small and
// thin, so a visually dead-centre click missed constantly ("I click them and nothing
// happens"), and the miss fell through to `attackQueued = true`, which is why clicking
// a friend at close range BOOPED them (server/game.js's #41 friendly-slap fires off any
// melee swing with a player inside BONK_RANGE 2.2 — the boop was the *fallback*, never
// a targeting decision).
//
// Being inline in a 2800-line browser module, that logic was structurally untestable,
// which is how it shipped. picking.js is the extraction: candidates + radii + priority
// in, choice out, zero THREE/DOM/store dependencies — so plain Node can drive it.
//
// `legacyExactPick` below reproduces the OLD behaviour (frontmost ray hit or nothing).
// Every assist case asserts BOTH the new answer and the old null, so the test carries
// the proof of the regression inside itself rather than in a commit message.

import {
  resolvePick, pickRadius, PICK_RADIUS_MOUSE, PICK_RADIUS_TOUCH, PICK_TIER,
} from '../public/js/picking.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const eq = (got, want, msg) => ok(got === want, `${msg}${got === want ? '' : ` (got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)})`}`);

// The pre-W-E2 pick, exactly: frontmost mesh-exact ray hit, else nothing. No radius,
// no priority. Used as the "unpatched" oracle each assist case is contrasted against.
function legacyExactPick(candidates) {
  let best = null;
  for (const c of candidates) {
    if (!c.rayHit) continue;
    if (!best || (c.depth || 0) < (best.depth || 0)) best = c;
  }
  return best;
}

// A candidate whose anchor projected to (sx, sy). `rayHit` defaults false — i.e. the
// ray missed the thin mesh, which is the whole scenario under test.
const cand = (kind, id, sx, sy, extra = {}) => ({ kind, id, sx, sy, rayHit: false, depth: 0, ...extra });

console.log('W-E2 · click/tap pick resolver\n');

// --- 1. the reported bug: a near-miss on a sqwirl -----------------------------------
// Tap at (400,300); the squirrel's anchor projects 18px away — dead centre by eye on a
// phone, a clean miss for a mesh-exact ray.
{
  const cands = [cand('player', 7, 418, 300)];
  const nearMissTouch = resolvePick(cands, 400, 300, { touch: true });
  ok(nearMissTouch && nearMissTouch.kind === 'player' && nearMissTouch.id === 7,
    'near-miss 18px from a sqwirl on TOUCH selects that sqwirl (radius 28)');
  eq(legacyExactPick(cands), null,
    'PROVEN FAIL: the pre-W-E2 exact-hit pick returns NULL for that same tap — this is the "I clicked them and nothing happened" bug, and the null is what fell through to the swing that booped them');

  // Same geometry with a mouse: 18px is outside the 12px cursor cushion, so it is a
  // genuine miss — the assist forgives thin geometry, it does not snap across the screen.
  eq(resolvePick(cands, 400, 300, { touch: false }), null,
    'the same 18px offset with a MOUSE is still a miss (radius 12) — the cushion is sized per input device, not unbounded');

  // ...but the miss the DESKTOP complaint describes (a few px off a thin body) is caught.
  const cands2 = [cand('player', 7, 409, 304)];
  const desk = resolvePick(cands2, 400, 300, { touch: false });
  ok(desk && desk.id === 7, 'desktop near-miss ~9.8px off a thin sqwirl body now selects it (radius 12)');
  eq(legacyExactPick(cands2), null, 'PROVEN FAIL: exact-hit pick returns NULL for the desktop near-miss too');
}

// --- 2. deterministic overlap priority ----------------------------------------------
{
  // An NPC and an enemy both under the same tap. NPC must win, regardless of which is
  // marginally nearer the pointer or which order they arrive in.
  const npcFirst = resolvePick([cand('npc', 1, 402, 300), cand('enemy', 2, 400, 300)], 400, 300, { touch: true });
  eq(npcFirst && npcFirst.kind, 'npc', 'overlapping NPC beats enemy even when the enemy is 2px nearer the tap');
  const enemyFirst = resolvePick([cand('enemy', 2, 400, 300), cand('npc', 1, 402, 300)], 400, 300, { touch: true });
  eq(enemyFirst && enemyFirst.kind, 'npc', 'same answer with the candidates supplied in the opposite order (Map iteration order can never change the outcome)');

  const overEnemy = resolvePick([cand('player', 3, 401, 300), cand('enemy', 2, 403, 300)], 400, 300, { touch: true });
  eq(overEnemy && overEnemy.kind, 'enemy', 'enemy beats another player when both overlap the tap');

  const all = resolvePick([
    cand('player', 3, 400, 300), cand('enemy', 2, 401, 300), cand('npc', 1, 405, 300),
  ], 400, 300, { touch: true });
  eq(all && all.kind, 'npc', 'full stack NPC > enemy > player resolves to the NPC');
  ok(PICK_TIER.npc < PICK_TIER.enemy && PICK_TIER.enemy < PICK_TIER.player, 'the priority table itself is ordered NPC < enemy < player');
}

// --- 3. a real ray hit still wins ---------------------------------------------------
{
  // The ray struck the enemy's mesh 40px from where its anchor projects (tall/offset
  // geometry); an NPC anchor sits 3px from the pointer. Ground truth wins: the thing the
  // ray actually passed through is under the cursor, the assist is only an approximation.
  const cands = [
    cand('enemy', 2, 440, 300, { rayHit: true, depth: 12 }),
    cand('npc', 1, 403, 300),
  ];
  const hit = resolvePick(cands, 400, 300, { touch: true });
  eq(hit && hit.kind, 'enemy', 'a direct ray hit beats a closer screen-space assist of a higher-priority kind');
  eq(legacyExactPick(cands).id, 2, 'the legacy pick agrees on this one — direct hits were never the broken case');

  // Among two direct hits, priority still decides (not depth alone).
  const both = resolvePick([
    cand('enemy', 2, 400, 300, { rayHit: true, depth: 5 }),
    cand('npc', 1, 400, 300, { rayHit: true, depth: 9 }),
  ], 400, 300, { touch: true });
  eq(both && both.kind, 'npc', 'between two direct hits the priority table wins over raw ray depth');

  // Within one tier, the frontmost direct hit wins.
  const depth = resolvePick([
    cand('enemy', 2, 400, 300, { rayHit: true, depth: 20 }),
    cand('enemy', 5, 400, 300, { rayHit: true, depth: 6 }),
  ], 400, 300, { touch: true });
  eq(depth && depth.id, 5, 'within a tier the frontmost (smallest ray depth) direct hit wins');
}

// --- 4. an empty click resolves to nothing ------------------------------------------
{
  eq(resolvePick([], 400, 300, { touch: true }), null, 'no candidates at all → null (the caller pings the ground and, on desktop, swings)');
  eq(resolvePick([cand('player', 7, 900, 700)], 400, 300, { touch: true }), null, 'a sqwirl far across the screen is NOT snapped to — null');
  eq(resolvePick(null, 400, 300, {}), null, 'a null candidate list is tolerated → null');
  eq(resolvePick([cand('loot', 9, 400, 300)], 400, 300, { touch: true }), null, 'an unknown kind is not targetable → null (new kinds must opt into the priority table)');
  eq(resolvePick([cand('player', 7, 400, 300, { offscreen: true })], 400, 300, { touch: true }), null, 'an anchor that did not project (behind the camera) is assist-ineligible → null');
  const offscreenButHit = resolvePick([cand('player', 7, 0, 0, { offscreen: true, rayHit: true, depth: 4 })], 400, 300, { touch: true });
  ok(offscreenButHit && offscreenButHit.id === 7, '...but a real ray hit on it still counts (the ray, not the projection, is authoritative)');
}

// --- 5. radii + boundary behaviour --------------------------------------------------
{
  eq(pickRadius(true), PICK_RADIUS_TOUCH, 'touch radius is the fingertip-sized one');
  eq(pickRadius(false), PICK_RADIUS_MOUSE, 'mouse radius is the tighter cursor one');
  ok(PICK_RADIUS_TOUCH > PICK_RADIUS_MOUSE, 'touch forgives more than the mouse');
  const onEdge = resolvePick([cand('player', 7, 400 + PICK_RADIUS_MOUSE, 300)], 400, 300, { touch: false });
  ok(onEdge && onEdge.id === 7, 'a candidate exactly ON the radius is inside it (inclusive boundary — no 1px dead ring)');
  eq(resolvePick([cand('player', 7, 400 + PICK_RADIUS_MOUSE + 0.01, 300)], 400, 300, { touch: false }), null, 'a hair outside the radius is out');
  const custom = resolvePick([cand('player', 7, 460, 300)], 400, 300, { radius: 80 });
  ok(custom && custom.id === 7, 'an explicit radius overrides the per-device default');
  eq(resolvePick([cand('player', 7, NaN, NaN)], 400, 300, { touch: true }), null, 'a NaN projection can never win (Math.hypot NaN fails the <= test)');
}

// --- 6. stable tiebreak --------------------------------------------------------------
{
  const a = [cand('enemy', 4, 405, 300), cand('enemy', 2, 395, 300)];
  eq(resolvePick(a, 400, 300, { touch: true }).id, 2, 'two same-tier candidates at identical pixel distance resolve by id...');
  eq(resolvePick([...a].reverse(), 400, 300, { touch: true }).id, 2, '...identically when the list order flips — the pick is a pure function of the geometry');
}

// --- 7. the boop decoupling, as the resolver sees it ---------------------------------
{
  // The exact reported scenario: standing nose-to-nose with a friend and clicking them.
  // The resolver must hand back the PLAYER. main.js's handleWorldPick maps 'player' to
  // "open their menu" and never to `attackQueued`, so the swing that triggers the
  // server's friendly slap is no longer reachable from a click on a squirrel.
  const p = resolvePick([cand('player', 7, 404, 302)], 400, 300, { touch: false });
  eq(p && p.kind, 'player', 'a close-range click on a friend resolves to that PLAYER (selection), never to null-and-swing');
  eq(legacyExactPick([cand('player', 7, 404, 302)]), null, 'PROVEN FAIL: pre-W-E2 the same click resolved to NULL → attackQueued → server #41 friendly slap → "if you are too close you boop them"');
}

console.log(failed ? `\nCLICK PICK FAIL (${failed})` : '\nCLICK PICK PASS');
process.exit(failed ? 1 : 0);
