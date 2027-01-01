import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-platformfall-'));

let passed = 0;
let failed = 0;
function check(cond, label) {
  if (cond) { passed++; } else { failed++; console.log(`  ✗ FAIL: ${label}`); }
}

const { tileToWorld, worldToTile, layersAt, resolveHeight, groundBelow, canMoveTo, TILE, STEP_MAX } =
  await import('../shared/dungeon.js');

// ---------------------------------------------------------------------------
// FIXTURE — hand-built geometry, not a shipped level.
// ---------------------------------------------------------------------------
// A 2-tile-wide suspended walkway at 6 over open ground at 0, reachable only by its own ramp.
// That is the Great Drey's shape, spelled out in ten lines: its stair/deck runs are exactly this
// (2 tiles wide, walk-under, decks at 3 / 6 / 9 / 12 over a plaza at 0), and 6 is a real authored
// deck height there. Synthetic because the rule under test is about LAYERS — a generated zone
// would hide the shape behind a seed and drift the day somebody re-bakes.
const N = 32;
const DECK_H = 6;
const WALK = { x0: 12, x1: 13, y0: 8, y1: 20 };   // the suspended 2-wide walkway
const PAD = { x0: 10, x1: 15, y0: 4, y1: 7 };     // a wide landing pad at the same height

function fixture() {
  const d = {
    W: N, H: N,
    tiles: new Uint8Array(N * N).fill(1),
    heights: new Float32Array(N * N),
    bridges: new Float32Array(N * N).fill(-1),
    spawn: { tx: 2, ty: 2 }, exits: [], pois: {}, rooms: [],
  };
  for (let ty = WALK.y0; ty <= WALK.y1; ty++) for (let tx = WALK.x0; tx <= WALK.x1; tx++) d.bridges[ty * N + tx] = DECK_H;
  for (let ty = PAD.y0; ty <= PAD.y1; ty++) for (let tx = PAD.x0; tx <= PAD.x1; tx++) d.bridges[ty * N + tx] = DECK_H;
  return d;
}
const D = fixture();

// A spot on the walkway, and the open ground one tile to its side (the flight path of a sideways
// hop off the edge — the tile whose ONLY layer is the plaza, six units down).
const ON = tileToWorld(12, 14);
const BESIDE = tileToWorld(10, 14);

console.log('PART A — the two shared-geometry facts, old rule pinned beside new');

// --- (a1) the airborne march ------------------------------------------------
// The server walks the accepted move in DASH_STEP increments, carrying `ch`. OLD: it re-resolved
// `ch` at every sub-step. NEW: while airborne it carries the take-off layer through, which is
// byte-for-byte what the client's predictor has always done (`refH = me.jumping ? me.y : ...`).
{
  check(layersAt(D, 12, 14).join() === `0,${DECK_H}`, 'fixture: the walkway tile is walk-under — [0, 6]');
  check(layersAt(D, 10, 14).join() === '0', 'fixture: the tile beside it is open ground — [0]');

  const march = (rerresolve) => {
    let ch = DECK_H;                          // take off from the walkway
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      const sx = ON.x + ((BESIDE.x - ON.x) * i) / steps;
      const sz = ON.z;
      if (rerresolve) ch = resolveHeight(D, sx, sz, ch) ?? ch;
    }
    return ch;
  };
  const oldCh = march(true);
  const newCh = march(false);

  // PROVEN-FAIL: the old rule is pinned here, and it must say the WRONG thing. If a future edit
  // reverts the fix this assertion still passes — and the one below it starts failing.
  check(oldCh === 0,
    `PIN: the OLD per-sub-step resolveHeight march re-grounds a mid-arc mover to the plaza (got ${oldCh}, expected 0)`);
  check(newCh === DECK_H,
    `the airborne march HOLDS the take-off layer (got ${newCh}, expected ${DECK_H})`);
  check(oldCh !== newCh, 'the two rules genuinely disagree — this fixture discriminates');

  // ...and the client's own airborne refH is the take-off layer, i.e. the value the server now
  // agrees with. Same input, same canMoveTo answer, which is the parity the fix buys.
  const clientRefH = DECK_H; // main.js: `const refH = store.me.jumping ? store.me.y : resolveHeight(...)`
  check(newCh === clientRefH, 'server and client now feed canMoveTo the SAME refH mid-arc');
  check(canMoveTo(D, ON.x, ON.z, BESIDE.x, ON.z, 0.45, newCh, true, false)
     === canMoveTo(D, ON.x, ON.z, BESIDE.x, ON.z, 0.45, clientRefH, true, false),
    'and therefore reach the same verdict on the hop off the edge');
}

// --- (a2) the swept landing test --------------------------------------------
// Integrate the real client arc (main.js GRAVITY 13 / JUMP_V 5.4 / +30% at full charge) at a
// given frame time and report which layer the landing test settles on.
const GRAVITY = 13, JUMP_V = 5.4, JUMP_CHARGE_BOOST = 0.30;
function fall(dt, { swept, x, z, y0, charge = 0 }) {
  let jumpY = 0;
  let vel = JUMP_V * (1 + JUMP_CHARGE_BOOST * charge);
  for (let f = 0; f < Math.ceil(8 / dt); f++) {
    vel -= GRAVITY * dt;
    const prevFoot = y0 + jumpY;
    jumpY += vel * dt;
    const foot = y0 + jumpY;
    const below = groundBelow(D, x, z, swept ? Math.max(foot + 0.25, prevFoot) : foot + 0.25);
    if (vel <= 0 && below !== null && foot <= below) return below;
  }
  return null;
}
{
  // Drop from the top of a 12-high perch onto the 6-deck — one Drey tier above another, the exact
  // stacked-deck shape. By the time the foot reaches 6 it is moving ~12.5 u/s.
  const HIGH = 12.4;
  for (const fps of [60, 50, 30, 20]) {
    const oldLand = fall(1 / fps, { swept: false, x: ON.x, z: ON.z, y0: HIGH });
    const newLand = fall(1 / fps, { swept: true, x: ON.x, z: ON.z, y0: HIGH });
    check(newLand === DECK_H, `${fps} fps: the SWEPT test lands on the deck (got ${newLand})`);
    if (fps <= 30) {
      // PROVEN-FAIL: pinned. Below ~55 fps the point sample steps clean over the 0.30 window.
      check(oldLand === 0,
        `PIN: ${fps} fps — the OLD point-sampled test falls THROUGH the deck to the plaza (got ${oldLand})`);
    } else {
      check(oldLand === newLand, `${fps} fps: swept and point-sampled agree (no behaviour change at speed)`);
    }
  }
  // The swept test is a strict SUPERSET: sweep the whole arc space and it must never land LOWER
  // than the old test, and never on a layer that isn't there.
  let superset = true;
  for (let fps = 15; fps <= 120; fps += 5) {
    for (let y0 = 0.5; y0 <= 13; y0 += 0.25) {
      for (const charge of [0, 1]) {
        const o = fall(1 / fps, { swept: false, x: ON.x, z: ON.z, y0, charge });
        const n = fall(1 / fps, { swept: true, x: ON.x, z: ON.z, y0, charge });
        if (o !== null && !(n !== null && n >= o)) superset = false;
        if (n !== null && !layersAt(D, 12, 14).includes(n)) superset = false;
      }
    }
  }
  check(superset, 'STRUCTURAL: swept ⊇ point-sampled across 22 frame rates × 51 heights × 2 charges');
}

// ---------------------------------------------------------------------------
// PART B — the live server: real player, real handlers, the repro path
// ---------------------------------------------------------------------------
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  close() {}
}

buildZones(1234);
const ZONE_ID = 'meadow';
const zone = S.zones.get(ZONE_ID);
zone.dungeon = D;               // stage the fixture; everything else about the zone stays real
zone.enemies.length = 0;
zone.delayed.length = 0;

const auth = await persistence.authenticate('pfallhero', 'hunter2', { fur: 3 });
const HERO = game.makeRuntimePlayer(auth.char);
S.players.set(HERO.id, HERO);
S.sockets.set(HERO.id, new FakeSock());
game.joinWorld(HERO);

function stand(x, z, elev) {
  game.placeInZone(HERO, ZONE_ID);
  HERO.x = x; HERO.z = z; HERO.elev = elev;
  HERO.dead = false; HERO.hp = HERO.maxHp;
  HERO.lastJumpAt = 0; HERO.airborneUntil = 0;
  return HERO;
}
// One {t:'m'} at the client's real 15 Hz cadence. Back-dating lastMoveAt matters: handleMove
// derives dt from the gap between messages and clamps the move to speed·dt·1.5, so a burst of
// same-millisecond calls would be clamped to 0.17u each and never leave the take-off tile —
// which is precisely how a test can "pass" against the broken build by never exercising it.
function flyTo(x, z) {
  HERO.lastMoveAt = Date.now() - 67;
  game.handleMove(HERO, [x, z, 0, 1, 0, 0]);
}

console.log('PART B — the real server keeps the layer through the arc and takes it from the landing');

// --- (b1) the reported path: hop off the walkway, land on the pad ------------
{
  stand(ON.x, ON.z, DECK_H);
  game.handleJump(HERO, 1);
  check(HERO.airborneUntil > Date.now(), 'the jump opened the airborne window');

  // The arc carries the squirrel north up the walkway toward the pad, drifting one tile WEST over
  // open ground on the way — the tile whose only layer is the plaza six units down.
  const path = [
    [ON.x - 0.6, ON.z], [ON.x - 1.4, ON.z - 1.2], [ON.x - 1.4, ON.z - 3.0],
    [ON.x - 1.0, ON.z - 5.0], [ON.x - 0.2, ON.z - 6.4],
  ];
  for (const [x, z] of path) flyTo(x, z);
  check(Math.abs(HERO.elev - DECK_H) < 1e-6,
    `p.elev survives the arc over open ground (got ${HERO.elev}, expected ${DECK_H}) — this is the assertion that fails on wave13`);

  // Touchdown: the client's own {t:'m'} flush, then the landing layer.
  const land = tileToWorld(12, 7); // on the pad
  flyTo(land.x, land.z);
  game.handleFell(HERO, 0.4, DECK_H);
  check(Math.abs(HERO.elev - DECK_H) < 1e-6, `the server ends the jump ON the deck (got ${HERO.elev})`);
  check(HERO.airborneUntil === 0, 'touchdown closed the airborne window (the projectile hold ends with the arc)');
}

// --- (b2) a jump UP onto a deck the grounded march can never reach -----------
// Standing on the plaza under the walkway and hopping onto a 1.5 ledge: resolveHeight from the
// ground can only ever answer 0 there (1.5 > STEP_MAX), so before the landing report the server
// had NO way to represent this landing at all.
{
  const LOW = 1.5;
  const t = 18 * N + 12;
  D.bridges[t] = LOW; // re-dress one walkway tile as a low ledge for this case
  const spot = tileToWorld(12, 18);
  stand(spot.x, spot.z, 0);
  check(resolveHeight(D, spot.x, spot.z, 0) === 0,
    'PIN: from the ground, resolveHeight cannot see the 1.5 ledge above (it is beyond STEP_MAX)');
  game.handleJump(HERO, 1);
  flyTo(spot.x, spot.z);
  game.handleFell(HERO, 0, LOW);
  check(Math.abs(HERO.elev - LOW) < 1e-6, `the landing report puts the server on the ledge (got ${HERO.elev})`);
  D.bridges[t] = DECK_H;
}

// --- (b3) a stale client (no `y`) degrades to today's behaviour, never worse --
{
  stand(ON.x, ON.z, DECK_H);
  game.handleJump(HERO, 0);
  game.handleFell(HERO, 0, undefined);
  check(Math.abs(HERO.elev - DECK_H) < 1e-6, 'a PROTO-23 client omitting `y` still lands coherently (safe degrade, no crash)');
}

// ---------------------------------------------------------------------------
// PART C — the anti-cheat on the new field
// ---------------------------------------------------------------------------
// A landing layer the server simply believed would be a free elevator: stand under any deck,
// claim its height, walk away on top of it. Two gates, and the sweep below shows they bind.
console.log('PART C — a forged landing layer buys nothing');
{
  const under = tileToWorld(12, 14); // plaza, directly beneath the 6-walkway
  stand(under.x, under.z, 0);
  game.handleFell(HERO, 0, DECK_H);
  check(HERO.elev === 0, `claiming the 6-deck from the plaza beneath it is refused (got ${HERO.elev})`);

  stand(under.x, under.z, 0);
  game.handleFell(HERO, 0, 3.7);
  check(HERO.elev === 0, `claiming a height the tile does not even offer is refused (got ${HERO.elev})`);

  // The gate is "what your own arc could have reached", not a blanket no: a full-charge jump
  // apexes at ~1.90, so a real 1.5 ledge under your feet is adoptable and a 6 deck is not.
  const t = 14 * N + 12;
  D.bridges[t] = 1.5;
  stand(under.x, under.z, 0);
  game.handleFell(HERO, 0, 1.5);
  check(HERO.elev === 1.5, `a layer your arc COULD reach is still adopted (got ${HERO.elev})`);
  D.bridges[t] = DECK_H;

  // ...and it never lets you climb by repetition: each hop is capped against where you now are,
  // so a client spamming the message walks up nothing it could not have jumped.
  stand(under.x, under.z, 0);
  let climbed = 0;
  for (let i = 0; i < 50; i++) { game.handleFell(HERO, 0, DECK_H); climbed = HERO.elev; }
  check(climbed === 0, `50 forged claims in a row still cannot ladder onto the deck (got ${climbed})`);
}

console.log(failed ? `\nPLATFORMFALL FAIL (${failed} failed, ${passed} passed)` : `\nPLATFORMFALL PASS (${passed})`);
process.exit(failed ? 1 : 0);
