// X-6c regression: making the target lock authoritative for the RANGED ABILITY ({t:'ability'}.tid).
//
// WHAT X-6b LEFT OPEN, AND FLAGGED. X-6 gave the client a real lock; X-6b made it authoritative for
// ranged WEAPONS by adding an optional `tid` to {t:'attack'}, and closed its own commit with a flag:
// handleAbility's acorn-throw branch had the IDENTICAL nearest-in-cone problem and was out of lane.
// It is the same bug for the same reason — `aim` is a BEARING, and a bearing is enough to make a
// lock authoritative for the 360° abilities (tailsweep and bellyflop have no cone at all, so facing
// decides nothing) but not for a thrown acorn, whose branch takes the aimed cone and then picks the
// NEAREST enemy inside it. Lock the Broodmother, let a spiderling wander into the line, and every
// acorn you threw at her lands in the spiderling.
//
// WHAT X-6c ADDS: the same optional `tid`, on {t:'ability'}, honoured by the acorn throw and by
// nothing else. The one rule is X-6b's rule — the client says WHICH of the legal targets, never
// WHETHER something is legal — and it is enforced by the same code, literally: X-6b's `shootable`
// predicate and its named-target-then-fallback pick now live in one module-level
// `pickRangedTarget` that BOTH ranged attacks call. The acorn branch used to hold a hand-copy of
// those five checks, which is exactly how it inherited the bug; a second look-alike predicate would
// have re-opened the drift X-6b closed, so there is now one.
//
// Four parts, mirroring test/rangedtid.mjs:
//   1. THE PROVEN FAIL — the old-shape message (no tid) with a nearer enemy IN LINE with the locked
//      one: the near rat bleeds, the locked one is untouched. Then the same geometry, the same aim,
//      the same handleAbility, plus `tid` → the locked rat takes it.
//   2. THE ANTI-CHEAT — every way a tid can lie, each asserted to land the identical victim as
//      sending no tid at all.
//   3. OLD SHAPE PRESERVED — the tid-absent branch, in every form a stale or hostile client makes it.
//   4. LANES — tailsweep and bellyflop ignore tid entirely (narrowing a 360° sweep to one enemy is a
//      nerf, not a feature — X-6b's call for the boomerang and the melee arc, applied here), and the
//      client only ever attaches a tid while a lock is actually held.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const eq = (got, want, msg) => ok(got === want, `${msg}${got === want ? '' : ` (got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)})`}`);

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-abilitytid-'));
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const { heightAtWorld, hasLineOfSight } = await import('../shared/dungeon.js');
const game = await import('../server/game.js');
const { recompute } = await import('../server/loot.js');
const { makeEnemy } = await import('../server/enemies.js');

persistence.load();
buildZones(24680);

const bearing = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);

// ---------------------------------------------------------------------------
// Fixture: a squirrel with a full acorn pouch standing in the meadow, and a direction with clear
// floor + line of sight at every distance the tests need. No weapon is involved: the ability's
// range comes from the ABILITIES table (acorn-throw: 9), not from equipment — which is the ONE
// thing that differs between this branch and handleAttack's ranged branch.
// ---------------------------------------------------------------------------
const auth = await persistence.authenticate('AcornAnnie', 'ability-tid-pw-99', { fur: 2 });
ok(auth.ok, 'test player created');
const p = game.makeRuntimePlayer(auth.char);
S.players.set(p.id, p);
S.sockets.set(p.id, { OPEN: 1, readyState: 1, send() {}, close() {} });
game.joinWorld(p);
game.placeInZone(p, 'meadow');
const zone = S.zones.get('meadow');
const d = zone.dungeon;

p.char.level = 10; // unlocks tailsweep (3) and bellyflop (6) for the lane checks in part 4
recompute(p);

// Read the ability's own range out of the server rather than hard-coding it, so this test tracks
// a rebalance instead of quietly asserting against a stale number.
const ARANGE = (() => {
  const src = fs.readFileSync(new URL('../server/game.js', import.meta.url), 'utf8');
  const m = src.match(/'acorn-throw':\s*\{[^}]*range:\s*([0-9.]+)/);
  return m ? Number(m[1]) : NaN;
})();
ok(Number.isFinite(ARANGE) && ARANGE > 3, `acorn-throw's range is ${ARANGE}, read from the ABILITIES table — note it is the ability's OWN number, not a weapon's`);

// NEAR and LOCKED sit on the SAME bearing: that is the whole point. Aim cannot separate them, so
// the acorn's owner is decided purely by "nearest in cone" vs "the id the client named".
const D_NEAR = 2.0, D_LOCK = 5.0, D_BACK = 2.5, D_OVER = ARANGE + 2;
const slot = (a, dist, back = false) => {
  const s = back ? -1 : 1;
  return { x: p.x + Math.sin(a) * dist * s, z: p.z + Math.cos(a) * dist * s };
};
const clear = (s) => heightAtWorld(d, s.x, s.z) === p.elev && hasLineOfSight(d, p.x, p.z, s.x, s.z);
let dir = null;
for (let i = 0; i < 128 && dir === null; i++) {
  const a = (i / 128) * Math.PI * 2;
  const near = slot(a, D_NEAR), lock = slot(a, D_LOCK), back = slot(a, D_BACK, true), over = slot(a, D_OVER);
  if (clear(near) && clear(lock) && clear(back) && clear(over)) dir = { a, near, lock, back, over };
}
ok(!!dir, 'found a bearing with clear floor and line of sight at every test distance (near, locked, behind, and past the ability\'s range)');
if (!dir) { console.log('\nABILITY TID FAIL (no usable geometry)'); process.exit(1); }

{
  ok(D_NEAR < D_LOCK, `the enemy we are NOT locked to is genuinely nearer (${D_NEAR} < ${D_LOCK}) — without that this proves nothing`);
  ok(D_LOCK <= ARANGE, 'and the locked one is inside the ability\'s range, so range alone decides nothing');
  ok(D_OVER > ARANGE, 'the "distant" decoy is genuinely outside the ability\'s range');
}

const LIVE = [];
const spawn = (where, tag) => {
  const e = makeEnemy('rat', where.x, where.z, 'meadow');
  e.hp = e.maxHp = 99999;
  e.tag = tag;
  zone.enemies.push(e);
  LIVE.push(e);
  return e;
};
// Every scenario gets a FRESH set so an earlier hit can never colour a later assertion.
const clearField = () => { for (const e of LIVE) e.dead = true; LIVE.length = 0; };
// Reset the cooldown and refill the pouch before each cast, so what is under test is the TARGETING
// and never the ammo/cooldown gates (which have their own coverage in test/abilitydispatch.mjs).
const ACORNS = 50;
const throwAcorn = (aim, tid) => {
  p.abilityCds['acorn-throw'] = 0;
  p.char.acorns = ACORNS;
  game.handleAbility(p, 'acorn-throw', aim, tid);
};

// ---------------------------------------------------------------------------
// PART 1 — the proven fail, and the fix.
// ---------------------------------------------------------------------------
console.log('\nX-6c part 1: a locked target takes the ACORN even with a nearer enemy in line (real server handleAbility path)\n');

// --- the old wire shape: aim only. This is the bug X-6b flagged and left. ------------
{
  clearField();
  const near = spawn(dir.near, 'near');
  const locked = spawn(dir.lock, 'locked');
  const hpNear0 = near.hp, hpLocked0 = locked.hp;
  throwAcorn(bearing(p, locked));                  // aimed dead at the locked rat
  ok(near.hp < hpNear0, `PROVEN FAIL: aim alone — the acorn was aimed at the LOCKED rat and the NEARER one bled instead (${hpNear0} → ${near.hp})`);
  ok(locked.hp === hpLocked0, 'PROVEN FAIL: ...and the rat you actually chose took nothing. The lock steered the FACING, and for a thrown acorn the facing is not the target');
}

// --- the new wire shape: aim + tid. Same geometry, same aim, one extra field. --------
{
  clearField();
  const near = spawn(dir.near, 'near');
  const locked = spawn(dir.lock, 'locked');
  const hpNear0 = near.hp, hpLocked0 = locked.hp;
  throwAcorn(bearing(p, locked), locked.id);
  ok(locked.hp < hpLocked0, `FIXED: with {t:'ability', k:'acorn-throw', aim, tid} the LOCKED rat takes the acorn (${hpLocked0} → ${locked.hp}) — through the real game.handleAbility, with a nearer rat standing in the line the whole time`);
  ok(near.hp === hpNear0, '...and the nearer rat is untouched. Same zone, same two rats, same aim — only the tid differs, so the contrast IS the feature');
}

// --- naming the nearest is legal too (a lock on the near one is not a special case) --
{
  clearField();
  const near = spawn(dir.near, 'near');
  const locked = spawn(dir.lock, 'locked');
  const hpNear0 = near.hp, hpLocked0 = locked.hp;
  throwAcorn(bearing(p, locked), near.id);
  ok(near.hp < hpNear0, 'a tid naming the NEAREST enemy is honoured like any other legal target (the field selects, it does not privilege the far one)');
  ok(locked.hp === hpLocked0, '...and the far one is left alone');
}

// ---------------------------------------------------------------------------
// PART 2 — the anti-cheat. `tid` may only choose AMONG legal targets.
//
// Every case below is the same assertion in a different costume: the forged id is ignored and the
// acorn lands exactly where the AIM ALONE would have put it — on the near rat. A tid that could
// reach further, through a wall, through a floor, into another zone or onto a corpse would be a
// strictly better attack than the game allows, i.e. a cheat. These are the SAME rejections
// test/rangedtid.mjs pins for the bow, re-run against the ability's own entry point: the shared
// predicate is what makes them hold here, and re-asserting them is what keeps that sharing honest.
// ---------------------------------------------------------------------------
console.log('\nX-6c part 2: a forged tid gains nothing over the aim alone\n');

const forgedFallsBack = (label, makeDecoy) => {
  clearField();
  const near = spawn(dir.near, 'near');
  const decoy = makeDecoy();
  const hpNear0 = near.hp;
  const hpDecoy0 = decoy.hp;
  throwAcorn(bearing(p, dir.lock), decoy.id);
  ok(decoy.hp === hpDecoy0, `${label}: the forged target takes NOTHING`);
  ok(near.hp < hpNear0, `${label}: ...and the throw still falls back to nearest-in-cone (${hpNear0} → ${near.hp}) — a rejected tid is never a silent no-op that eats your acorn for nothing`);
};

forgedFallsBack('OUT OF RANGE', () => spawn(dir.over, 'over'));
forgedFallsBack('DEAD', () => { const e = spawn(dir.lock, 'dead'); e.dead = true; return e; });
forgedFallsBack('BURROWED', () => { const e = spawn(dir.lock, 'burrowed'); e.burrowed = true; return e; });
forgedFallsBack('BEHIND YOU (outside the aimed cone)', () => spawn(dir.back, 'back'));

// WRONG ZONE: a real, live, in-range-shaped enemy — that simply is not in YOUR zone's list. The
// server searches `zone.enemies`, so the zone/instance test is structural rather than a separate
// `if`: an id from anywhere else is not found at all.
{
  const otherId = [...S.zones.keys()].find((z) => z !== 'meadow');
  ok(!!otherId, 'the world has a second zone to forge an id from');
  const other = S.zones.get(otherId);
  clearField();
  const near = spawn(dir.near, 'near');
  // Placed at the LOCKED slot's world coordinates — same numbers, different zone. Only the zone
  // membership can reject it, which is exactly what is under test.
  const alien = makeEnemy('rat', dir.lock.x, dir.lock.z, otherId);
  alien.hp = alien.maxHp = 99999;
  other.enemies.push(alien);
  const hpNear0 = near.hp, hpAlien0 = alien.hp;
  throwAcorn(bearing(p, dir.lock), alien.id);
  ok(alien.hp === hpAlien0, `WRONG ZONE: an enemy in '${otherId}' at the very same world coordinates takes nothing — you cannot throw across a zone by naming an id`);
  ok(near.hp < hpNear0, 'WRONG ZONE: ...and the throw falls back to nearest-in-cone at home');
  alien.dead = true;
}

// THROUGH A WALL. The rejections above are pure arithmetic; line of sight needs real terrain, so go
// and find some: a spot in the meadow with a clear rat at hand and a wall between the thrower and a
// second rat further along the SAME bearing (same cone, inside the same range, on the same layer —
// so line of sight is the only thing that can reject it).
{
  const sameLayerish = (h, ph) => Math.abs((h || 0) - (ph || 0)) < 2;
  let wall = null;
  for (let ox = -20; ox <= 20 && !wall; ox += 2) for (let oz = -20; oz <= 20 && !wall; oz += 2) {
    const px = p.x + ox, pz = p.z + oz;
    const ph = heightAtWorld(d, px, pz);
    if (ph === null) continue;
    for (let i = 0; i < 64 && !wall; i++) {
      const a = (i / 64) * Math.PI * 2;
      const nx = px + Math.sin(a) * D_NEAR, nz = pz + Math.cos(a) * D_NEAR;
      if (!hasLineOfSight(d, px, pz, nx, nz) || !sameLayerish(heightAtWorld(d, nx, nz), ph)) continue;
      for (let r = D_NEAR + 1; r <= ARANGE - 0.5; r += 0.25) {
        const bx = px + Math.sin(a) * r, bz = pz + Math.cos(a) * r;
        if (hasLineOfSight(d, px, pz, bx, bz)) continue;
        if (!sameLayerish(heightAtWorld(d, bx, bz), ph)) continue;
        wall = { px, pz, ph, a, near: { x: nx, z: nz }, behind: { x: bx, z: bz }, r };
        break;
      }
    }
  }
  ok(!!wall, 'found a wall in the meadow with clear ground in front of it and a spot behind it, both inside the ability\'s range on the same layer');
  if (wall) {
    const home = { x: p.x, z: p.z, elev: p.elev };
    p.x = wall.px; p.z = wall.pz; p.elev = wall.ph;
    clearField();
    const near = spawn(wall.near, 'near');
    const hidden = spawn(wall.behind, 'hidden');
    const hpNear0 = near.hp, hpHidden0 = hidden.hp;
    throwAcorn(wall.a, hidden.id);
    ok(hidden.hp === hpHidden0, `THROUGH A WALL: a forged tid for a rat ${wall.r.toFixed(2)} units away behind cover takes nothing — naming a target does not throw through geometry`);
    ok(near.hp < hpNear0, 'THROUGH A WALL: ...and the acorn still goes to the rat you can actually see');
    clearField();
    p.x = home.x; p.z = home.z; p.elev = home.elev;
  }
}

// ANOTHER DECK. sameLayer compares p.elev against the enemy's ground height, so put the thrower up
// a level: every rat on the floor below is off-layer, and naming one must not fetch it up.
{
  clearField();
  const near = spawn(dir.near, 'near');
  const locked = spawn(dir.lock, 'locked');
  const hpNear0 = near.hp, hpLocked0 = locked.hp;
  const home = p.elev;
  p.elev = home + 6; // a deck well past sameLayer's 2-unit tolerance
  throwAcorn(bearing(p, dir.lock), locked.id);
  p.elev = home;
  ok(locked.hp === hpLocked0 && near.hp === hpNear0,
    'ANOTHER DECK: with the thrower a level up, a forged tid for a rat on the floor below hits nothing — and neither does the fallback, because the layer rule excludes them ALL. A tid cannot pull a target through a floor');
  // ...and the very same throw lands the moment the thrower is back on their level, so the
  // assertion above is the layer rule and not a broken fixture.
  throwAcorn(bearing(p, dir.lock), locked.id);
  ok(locked.hp < hpLocked0, 'ANOTHER DECK: back on the same floor, that identical throw lands — the rejection above was the layer rule, not a dead fixture');
}

// Invented, impossible and hostile ids — nothing to point at, so nothing changes.
{
  const junk = [999999, -5, 0, 0.5, NaN, Infinity, -Infinity, Number('nope'), Number('4e9')];
  for (const tid of junk) {
    clearField();
    const near = spawn(dir.near, 'near');
    const locked = spawn(dir.lock, 'locked');
    const hpNear0 = near.hp, hpLocked0 = locked.hp;
    throwAcorn(bearing(p, dir.lock), tid);
    ok(near.hp < hpNear0 && locked.hp === hpLocked0, `a tid of ${String(tid)} is ignored and the throw behaves exactly like no tid at all`);
  }
}

// The strongest form of the claim: a forged tid and no tid pick the SAME victim out of the same field.
{
  const victimOf = (tid) => {
    clearField();
    spawn(dir.near, 'near');
    spawn(dir.lock, 'locked');
    spawn(dir.over, 'over');
    spawn(dir.back, 'back');
    const before = LIVE.map((e) => e.hp);
    throwAcorn(bearing(p, dir.lock), tid);
    return LIVE.filter((e, i) => e.hp < before[i]).map((e) => e.tag).join(',');
  };
  eq(victimOf(undefined), 'near', 'with no tid, the aim alone hits the nearest enemy in the cone (the pre-X-6c behaviour, restated)');
  for (const [name, which] of [['out of range', 'over'], ['behind you', 'back']]) {
    clearField();
    const near = spawn(dir.near, 'near');
    const decoy = spawn(which === 'over' ? dir.over : dir.back, which);
    const before = [near.hp, decoy.hp];
    throwAcorn(bearing(p, dir.lock), decoy.id);
    eq([near, decoy].filter((e, i) => e.hp < before[i]).map((e) => e.tag).join(','), 'near',
      `forging a tid for an enemy ${name} produces the IDENTICAL victim to sending no tid — the cheat is worth literally nothing`);
  }
}

// The ammo invariant, which is this branch's own hazard and has no counterpart in handleAttack: the
// acorn is spent on the THROW, before targeting runs. A rejected tid must therefore still THROW.
{
  clearField();
  const near = spawn(dir.near, 'near');
  const over = spawn(dir.over, 'over');
  const hpNear0 = near.hp;
  throwAcorn(bearing(p, dir.lock), over.id);
  eq(p.char.acorns, ACORNS - 1, 'a rejected tid still costs exactly one acorn — the same one the aim-only throw always cost');
  ok(near.hp < hpNear0, '...and it bought a real throw, not a swallowed one: the fallback target took the hit');
}

// ---------------------------------------------------------------------------
// PART 3 — the old shape, untouched. Both branches of the new server code are exercised.
// ---------------------------------------------------------------------------
console.log('\nX-6c part 3: an old client (no tid) is unchanged\n');
{
  // Every way `tid` can arrive absent once index.js has run Number() over it.
  for (const [label, tid] of [['omitted entirely', undefined], ['undefined', undefined], ['NaN (Number(undefined))', Number(undefined)], ['Number(null) → 0', Number(null)]]) {
    clearField();
    const near = spawn(dir.near, 'near');
    const locked = spawn(dir.lock, 'locked');
    const hpNear0 = near.hp, hpLocked0 = locked.hp;
    throwAcorn(bearing(p, dir.lock), tid);
    ok(near.hp < hpNear0 && locked.hp === hpLocked0, `tid ${label}: the nearest-in-cone pick, exactly as before X-6c`);
  }
  // A stale client that sends no tid at all is byte-identical: the 3-argument call.
  clearField();
  const near = spawn(dir.near, 'near');
  const locked = spawn(dir.lock, 'locked');
  const hpNear0 = near.hp, hpLocked0 = locked.hp;
  p.abilityCds['acorn-throw'] = 0;
  p.char.acorns = ACORNS;
  game.handleAbility(p, 'acorn-throw', bearing(p, dir.lock)); // the pre-X-6c call signature, verbatim
  ok(near.hp < hpNear0 && locked.hp === hpLocked0, 'called with the OLD three-argument signature (p, k, aim) the handler behaves exactly as it always did');
  // ...and the fallback still respects every rule it always did: nothing out of range, nothing
  // behind you, nothing dead.
  clearField();
  const back = spawn(dir.back, 'back');
  const over = spawn(dir.over, 'over');
  const hpBack0 = back.hp, hpOver0 = over.hp;
  throwAcorn(bearing(p, dir.lock));
  ok(back.hp === hpBack0 && over.hp === hpOver0, 'with only an out-of-cone and an out-of-range enemy up, the tid-less throw hits nobody — the fallback was not loosened while it was being shared');
}

// ---------------------------------------------------------------------------
// PART 4 — the lanes. The 360° abilities never read tid, and the client only attaches one while a
// lock is held.
//
// This is X-6b's boomerang argument, restated for abilities: tailsweep is a 360° whip and bellyflop
// a 360° ground pound. They hit EVERYTHING in range in ALL directions. A tid could only NARROW that
// to one enemy, which is a nerf wearing a feature's clothes — so both branches return before the
// acorn branch and never consult the field.
// ---------------------------------------------------------------------------
console.log('\nX-6c part 4: lanes — the 360° abilities, and the client send\n');
{
  // Two rats: one in FRONT and one BEHIND, both inside the sweep's 3-unit range. Behind matters —
  // it proves the sweep is not merely un-narrowed but still genuinely omnidirectional with a tid on
  // the wire, and it is the case a cone-shaped mis-share would break first.
  const ringPair = () => {
    clearField();
    const front = spawn({ x: p.x + Math.sin(dir.a) * 1.2, z: p.z + Math.cos(dir.a) * 1.2 }, 'front');
    const rear = spawn({ x: p.x - Math.sin(dir.a) * 1.2, z: p.z - Math.cos(dir.a) * 1.2 }, 'rear');
    return [front, rear];
  };

  {
    const [front, rear] = ringPair();
    const hf = front.hp, hr = rear.hp;
    p.abilityCds.tailsweep = 0;
    p.stamina = 100;
    game.handleAbility(p, 'tailsweep', bearing(p, dir.lock), front.id);
    ok(front.hp < hf && rear.hp < hr, 'TAILSWEEP is untouched: with a tid naming only the front rat, BOTH rats still bleed — including the one behind you. A tid does not narrow a 360° sweep to one enemy, and does not impose a cone on it either');
  }

  {
    const [front, rear] = ringPair();
    const hf = front.hp, hr = rear.hp;
    p.abilityCds.bellyflop = 0;
    p.stamina = 100;
    p.airborneUntil = Date.now() + 5000; // the flop only lands mid-air (HZ-B)
    game.handleAbility(p, 'bellyflop', bearing(p, dir.lock), front.id);
    ok(front.hp < hf && rear.hp < hr, 'BELLYFLOP is untouched too: the slam is a self-centred shockwave, and a tid changes nothing about who the pound catches');
  }
  clearField();
}

// Source-level guards. The runtime tests above pin every rejection individually; what is pinned
// here is the structural fact that keeps them pinned — the acorn throw and the bow shot go through
// ONE predicate, so a check added to either is added to both, and neither can be quietly loosened.
{
  const gameSrc = fs.readFileSync(new URL('../server/game.js', import.meta.url), 'utf8');
  ok(/export function handleAbility\(p, k, aim, tid\)/.test(gameSrc), 'handleAbility takes tid as an optional FOURTH argument (absent → undefined → the old path)');

  const acorn = gameSrc.slice(gameSrc.indexOf("if (k === 'acorn-throw') {"), gameSrc.indexOf("// Jump is a client-side hop"));
  ok(acorn.length > 400, 'located the acorn-throw branch of handleAbility');
  ok(/const target = pickRangedTarget\(p, zone, fx, fz, ab\.range, tid\);/.test(acorn),
    'the acorn throw gets its target from the SHARED pickRangedTarget, at the ABILITY\'s own range — not from a private copy of the checks (the copy is how it inherited the bug in the first place)');
  ok(!/const shootable = /.test(acorn) && !/bestD/.test(acorn),
    '...and the hand-copied predicate and nearest-in-cone loop are gone from this branch entirely — there is nothing left here to drift');

  // The 360° branches must not have grown a tid reference while this was being wired.
  const sweeps = gameSrc.slice(gameSrc.indexOf("if (k === 'tailsweep') {"), gameSrc.indexOf("if (k === 'acorn-throw') {"));
  ok(sweeps.length > 400 && !/tid/.test(sweeps),
    'tailsweep and bellyflop never mention tid: narrowing an omnidirectional sweep to one named enemy would be a nerf, so the field is simply not read there (X-6b\'s call for the boomerang, applied to abilities)');

  const idxSrc = fs.readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
  ok(/case 'ability': game\.handleAbility\(p, String\(msg\.k\), Number\(msg\.aim\), Number\(msg\.tid\)\); break;/.test(idxSrc),
    "index.js forwards msg.tid through Number() — an absent field becomes NaN, which handleAbility reads as 'no tid' (the same stale-client degrade attack's tid and jump's `charge` use)");

  const mainSrc = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const cast = mainSrc.slice(mainSrc.indexOf('function trySendAbility(k, now) {'), mainSrc.indexOf('// WP-5C: ability hotbar wiring'));
  ok(cast.length > 400, 'located the client\'s trySendAbility');
  ok(/const abm = \{ t: 'ability', k, aim \};/.test(cast), 'the client builds the ability message with k and aim as before...');
  ok(/if \(lock\.id && target\?\.data\?\.id === lock\.id\) abm\.tid = lock\.id;/.test(cast),
    '...and attaches tid ONLY when a lock is held AND the lock is what chose the aim — the same gate the basic swing uses, so an unlocked cast, and a lock whose enemy the client has already lost, both send the byte-identical old message');
  ok(!/abm\.tid = /.test(cast.replace(/if \(lock\.id && target\?\.data\?\.id === lock\.id\) abm\.tid = lock\.id;/, '')),
    'there is exactly one place that sets tid on an ability — no second, ungated path onto the wire');

  // shared/proto.js is the integrator's lane this wave: X-6c must not bump it.
  const protoBefore = fs.readFileSync(new URL('../shared/proto.js', import.meta.url), 'utf8');
  ok(!/X-6c/.test(protoBefore), 'proto.js is left to the integrator (X-6c rides the wave\'s existing PROTO bump rather than adding one of its own)');
}

fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

console.log(failed ? `\nABILITY TID FAIL (${failed})` : '\nABILITY TID PASS');
process.exit(failed ? 1 : 0);
