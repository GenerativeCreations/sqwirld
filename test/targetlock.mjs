// X-6 regression: target lock-on (public/js/targetlock.js + its wiring in main.js).
//
// THE PROBLEM THIS FEATURE EXISTS FOR: every aim in this client is a fresh SEARCH —
// main.js's nearestEnemyTarget() re-picks "whatever is closest right now" on every single
// swing and every ability. There is no way to say "that one". A spiderling wandering
// between you and the Broodmother silently steals your next three swings, and a caster at
// the back of a pack is simply unattackable. A lock is a COMMITMENT, and a commitment is
// a state machine, not a search.
//
// Three parts, in ascending order of how much they'd hurt to get wrong:
//   1. the state machine itself (acquire / cycle / release / break / click-override),
//      driven directly — targetlock.js is pure on purpose, exactly like picking.js;
//   2. THE PROVEN FAIL, against the REAL server combat path: a player with a NEARER enemy
//      behind them and the locked one in front. Aim the swing the way a lock aims it and
//      the locked enemy bleeds; aim it the way nearestEnemyTarget() would have (the
//      pre-X-6 behaviour, reproduced below as `legacyNearestAim`) and the WRONG enemy
//      bleeds instead. Same zone, same enemies, same game.handleAttack — only the aim
//      differs, so the contrast is the feature and nothing else;
//   3. source guards that main.js actually ROUTES both the swing and the abilities through
//      targetlock.aimTarget (the state machine is worthless if a later edit quietly
//      reinstates a bare nearestEnemyTarget call in the dispatch), plus the keybind and
//      the touch button existing at all.
//
// THE LIMIT THIS FILE FLAGGED, now closed by X-6b: {t:'attack'} carried an AIM (a bearing),
// not a target id, so a client lock steered the swing's FACING. For melee that is decisive —
// the server sweeps an arc, so facing decides who is in it (part 2 below proves exactly this,
// and remains the melee proof). For a RANGED weapon the server still picked the nearest enemy
// inside the aimed cone, so a nearer enemy standing in the same direction as your locked one
// absorbed the shot. X-6b adds the optional `tid` wire field that closes it — the ranged half
// of the story, its proven fail and its anti-cheat tests all live in test/rangedtid.mjs.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createLock, pressLock, setLock, clearLock, checkLock, lockCandidates, isLockable, aimTarget,
  LOCK_ACQUIRE_RANGE, LOCK_BREAK_RANGE, LOCK_LAYER_DY, BREAK_TOAST,
} from '../public/js/targetlock.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const eq = (got, want, msg) => ok(got === want, `${msg}${got === want ? '' : ` (got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)})`}`);

// A candidate in the shape main.js's lockEnemyRecords() produces.
const en = (id, x, z, extra = {}) => ({ id, x, y: 0, z, dead: false, burrowed: false, ...extra });
const ME = { x: 0, y: 0, z: 0 };

// ---------------------------------------------------------------------------
// PART 1 — the state machine
// ---------------------------------------------------------------------------
console.log('X-6 part 1: the lock state machine\n');

// --- acquire: the nearest lockable enemy, and nothing else ---------------------------
{
  const cands = [en(9, 6, 0), en(4, 2, 0), en(7, 4, 0)];
  const fresh = createLock();
  eq(fresh.id, 0, 'a fresh lock holds no target (id 0 — server ids are never 0, so falsy is unambiguous)');

  const a = pressLock(fresh, cands, ME);
  eq(a.event, 'acquired', 'pressing with no lock ACQUIRES');
  eq(a.lock.id, 4, '...the NEAREST lockable enemy (id 4 at 2 units, not the one that happens to be first in the list)');
  eq(fresh.id, 0, 'the input lock is not mutated — pressLock returns the next state (pure, so the caller owns the transition)');

  eq(pressLock(fresh, [], ME).event, 'none', 'pressing with nothing lockable on screen is a no-op, not a silent lock');
  eq(pressLock(fresh, [en(1, 40, 0)], ME).event, 'none', 'an enemy beyond the acquire range is not lockable');
  eq(pressLock(fresh, [en(1, 1, 0, { dead: true })], ME).event, 'none', 'a corpse is not lockable');
  eq(pressLock(fresh, [en(1, 1, 0, { burrowed: true })], ME).event, 'none', 'a burrowed enemy is not lockable (same exclusion the swing auto-aim applies)');
  eq(pressLock(fresh, [en(1, 1, 0, { y: 6 })], ME).event, 'none', 'an enemy on another floor is not lockable — no locking through a deck');
}

// --- cycle: press again walks outward, then releases off the end ---------------------
{
  const cands = [en(4, 2, 0), en(7, 4, 0), en(9, 6, 0)];
  let l = pressLock(createLock(), cands, ME);
  eq(l.lock.id, 4, 'press 1 → nearest');
  l = pressLock(l.lock, cands, ME);
  eq(l.event, 'cycled', 'press 2 → CYCLES (this is the half of the spec that beats "press again unlocks" when a pack is up)');
  eq(l.lock.id, 7, '...to the next-nearest');
  l = pressLock(l.lock, cands, ME);
  eq(l.lock.id, 9, 'press 3 → the third-nearest');
  l = pressLock(l.lock, cands, ME);
  eq(l.event, 'released', 'press 4 walks off the END of the list and RELEASES — one button can always undo itself, no second keybind needed');
  eq(l.lock.id, 0, '...leaving no lock');
  l = pressLock(l.lock, cands, ME);
  eq(l.lock.id, 4, 'the press after that starts the cycle over at the nearest');

  // The other half of the spec's sentence falls out of the same rule for free.
  const solo = [en(4, 2, 0)];
  const one = pressLock(createLock(), solo, ME);
  eq(one.lock.id, 4, 'with a single enemy up, press 1 locks it...');
  eq(pressLock(one.lock, solo, ME).event, 'released', '...and press 2 UNLOCKS — "pressing again unlocks" and "pressing again cycles" are the same rule seen from two ends');
}

// --- the cycle order is a pure function of geometry, never of list order -------------
{
  const a = [en(4, 2, 0), en(7, 4, 0), en(9, 6, 0)];
  const order = (list) => {
    const out = [];
    let l = createLock();
    for (let i = 0; i < 3; i++) { l = pressLock(l, list, ME).lock; out.push(l.id); }
    return out.join(',');
  };
  eq(order(a), '4,7,9', 'cycling visits nearest → farthest');
  eq(order([...a].reverse()), '4,7,9', '...identically when the candidate list arrives in the opposite order (Map iteration order can never change the cycle)');
  const tied = [en(9, 3, 0), en(2, 0, 3)]; // same distance, different ids
  eq(lockCandidates(tied, ME).map((c) => c.id).join(','), '2,9', 'an exact distance tie is broken by id, so the cycle is stable rather than Map-order dependent');
}

// --- the lock survives the target MOVING (the whole promise of a lock) ---------------
{
  let l = pressLock(createLock(), [en(4, 2, 0), en(7, 3, 0)], ME).lock;
  eq(l.id, 4, 'locked the nearest');
  // Now they swap places: 7 is nearer than 4. A search would re-pick; a lock does not.
  const moved = [en(4, 9, 0), en(7, 1, 0)];
  eq(checkLock(l, moved, ME).broke, null, 'the lock does NOT break just because another enemy became the nearest — no auto-retarget, ever');
  eq(checkLock(l, moved, ME).lock.id, 4, '...it still points at the enemy you chose, now the FARTHER one');
}

// --- breaks: death, range, zone/despawn — each with a toast, and no auto-relock ------
{
  const l = pressLock(createLock(), [en(4, 2, 0), en(7, 3, 0)], ME).lock;

  const dead = checkLock(l, [en(4, 2, 0, { dead: true }), en(7, 3, 0)], ME);
  eq(dead.broke, 'dead', 'the locked enemy DYING breaks the lock');
  eq(dead.lock.id, 0, '...and does not hop to the survivor standing right there (no auto-relock — an auto-relock would silently re-aim your abilities at something you never chose)');

  const far = checkLock(l, [en(4, LOCK_BREAK_RANGE + 0.5, 0), en(7, 3, 0)], ME);
  eq(far.broke, 'range', 'walking the locked enemy out past the break range breaks the lock');
  eq(far.lock.id, 0, '...to no lock, again without relocking the nearby one');

  eq(checkLock(l, [en(7, 3, 0)], ME).broke, 'gone', 'the locked enemy VANISHING from the entity map breaks the lock — this is the zone-exit case (main.js empties store.enemies in clearZone, so a portal hop lands here)');
  eq(checkLock(l, [], ME).broke, 'gone', 'an emptied enemy map (mid zone load) breaks it too');
  eq(checkLock(l, [en(4, 2, 0, { burrowed: true })], ME).broke, 'gone', 'a target that burrows out of the world breaks it (it is untargetable for the swing too)');
  eq(checkLock(l, [en(4, 2, 0, { y: 5 })], ME).broke, 'range', 'a target that leaves your floor breaks it');

  // Hysteresis: acquire is tighter than break, on purpose.
  ok(LOCK_BREAK_RANGE > LOCK_ACQUIRE_RANGE, 'the break range is WIDER than the acquire range — without that gap a target sitting on the boundary would break-and-relock (and toast) once per tick');
  const chased = en(4, (LOCK_ACQUIRE_RANGE + LOCK_BREAK_RANGE) / 2, 0);
  eq(checkLock(l, [chased], ME).broke, null, 'a target that ran past the acquire range but not the break range STAYS locked — you may chase what you committed to');
  eq(pressLock(createLock(), [chased], ME).event, 'none', '...though you could not have acquired it from there in the first place');

  eq(checkLock(createLock(), [], ME).broke, null, 'checking an empty lock is a no-op');
  for (const reason of ['dead', 'range', 'gone']) ok(typeof BREAK_TOAST[reason] === 'string' && BREAK_TOAST[reason].length > 0, `the '${reason}' break has toast copy — a lock that drops silently is the bug this guards`);
}

// --- click overrides the lock (W-E2 integration): explicit beats sticky --------------
{
  const l = pressLock(createLock(), [en(4, 2, 0), en(7, 3, 0)], ME).lock;
  eq(l.id, 4, 'locked onto the nearest');
  const clicked = setLock(l, 7, 1234);
  eq(clicked.event, 'set', 'clicking a DIFFERENT enemy while locked moves the lock');
  eq(clicked.lock.id, 7, '...onto the one you clicked — an explicit choice always beats the sticky one');
  eq(setLock(l, 4).event, 'none', 'clicking the enemy you are already locked to changes nothing (no toast churn)');
  eq(clearLock().lock.id, 0, 'clearLock drops the lock');

  // The click override deliberately does NOT re-run the acquisition rules: the click already
  // resolved that enemy on screen (picking.js), and a lock second-guessing it would bring back
  // exactly the "I clicked them and nothing happened" feeling W-E2 removed.
  eq(setLock(l, 9, 0).lock.id, 9, 'the click override applies even to an enemy outside the ACQUIRE range — the pick already decided, the lock does not overrule it');
}

// --- aimTarget: the lock outranks distance. This is the whole feature. ---------------
{
  const byId = (id) => ({ id });           // main.js passes store.enemies.get
  const nearest = { id: 99 };              // what nearestEnemyTarget() would have returned
  const l = { id: 4, at: 0 };
  eq(aimTarget(l, byId, nearest).id, 4, 'with a lock held, the attack aims at the LOCKED enemy even though a nearer one exists');
  eq(aimTarget(createLock(), byId, nearest).id, 99, 'with no lock, the aim falls back to the existing auto-target — the assist is untouched when you have not asked for a lock');
  eq(aimTarget(l, () => null, nearest).id, 99, 'a lock pointing at an enemy the client no longer has degrades to the auto-target rather than aiming at nothing (the break check clears it a tick later)');
  eq(aimTarget(createLock(), byId, null), null, 'no lock and no auto-target → no target (the swing uses your current facing, unchanged)');
  ok(isLockable(en(1, LOCK_ACQUIRE_RANGE, 0), ME), 'an enemy exactly ON the acquire range is inside it (inclusive boundary)');
  ok(!isLockable(en(1, NaN, 0), ME), 'a NaN position can never be locked');
  ok(LOCK_LAYER_DY >= 2, 'the layer tolerance is at least the 2 units main.js\'s auto-aim uses, so a lock is never pickier about floors than the swing itself');
}

// ---------------------------------------------------------------------------
// PART 2 — THE PROVEN FAIL, against the real server combat path.
//
// Setup: the player stands between two enemies. NEAR is 1.2 units BEHIND, LOCKED is 2.4
// units IN FRONT — both inside melee ATTACK_RANGE (2.8), so range alone decides nothing
// and the only thing separating them is where the swing is aimed.
//
//   NEAR(1.2) ←—— [player] ——→ LOCKED(2.4)
//
// The server sweeps a forward arc (game.js handleAttack: dot >= ATTACK_ARC_DOT), so the
// aim picks exactly one of them. `lockedAim` is what X-6 sends; `legacyNearestAim` is the
// pre-X-6 aim, computed the way nearestEnemyTarget() picks — closest wins.
// ---------------------------------------------------------------------------
console.log('\nX-6 part 2: a locked target takes the swing even with a NEARER enemy present (real server combat path)');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-targetlock-'));
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const { heightAtWorld } = await import('../shared/dungeon.js');
const game = await import('../server/game.js');
const { makeEnemy } = await import('../server/enemies.js');

persistence.load();
buildZones(24680);

const bearing = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
// The pre-X-6 aim, exactly: whichever enemy is closest, no memory, no choice.
const legacyNearestAim = (p, enemies) => {
  let best = null; let bestD = Infinity;
  for (const e of enemies) {
    const d = Math.hypot(e.x - p.x, e.z - p.z);
    if (e.dead || d >= bestD) continue;
    bestD = d; best = e;
  }
  return best ? bearing(p, best) : p.rot;
};

{
  const auth = await persistence.authenticate('LockOnLarry', 'lock-on-pw-99', { fur: 3 });
  ok(auth.ok, 'test player created');
  const p = game.makeRuntimePlayer(auth.char);
  S.players.set(p.id, p);
  S.sockets.set(p.id, { OPEN: 1, readyState: 1, send() {}, close() {} });
  game.joinWorld(p);
  game.placeInZone(p, 'meadow');
  const zone = S.zones.get('meadow');
  const d = zone.dungeon;

  // Find a facing where both slots sit on the player's own floor (sameLayer gates the
  // swing, and a meadow has raised ground here and there).
  let dir = null;
  for (let i = 0; i < 32 && dir === null; i++) {
    const a = (i / 32) * Math.PI * 2;
    const fx = Math.sin(a), fz = Math.cos(a);
    const front = { x: p.x + fx * 2.4, z: p.z + fz * 2.4 };
    const back = { x: p.x - fx * 1.2, z: p.z - fz * 1.2 };
    if (heightAtWorld(d, front.x, front.z) === p.elev && heightAtWorld(d, back.x, back.z) === p.elev) dir = { a, front, back };
  }
  ok(!!dir, 'found a facing with clear floor both in front of and behind the player');

  const spawnPair = () => {
    const locked = makeEnemy('rat', dir.front.x, dir.front.z, 'meadow');
    const near = makeEnemy('rat', dir.back.x, dir.back.z, 'meadow');
    for (const e of [locked, near]) { e.hp = e.maxHp = 9999; zone.enemies.push(e); }
    return { locked, near };
  };

  // Sanity: the geometry really is "the nearer one is the OTHER one".
  {
    const dLocked = Math.hypot(dir.front.x - p.x, dir.front.z - p.z);
    const dNear = Math.hypot(dir.back.x - p.x, dir.back.z - p.z);
    ok(dNear < dLocked, `the enemy we are NOT locked to is genuinely nearer (${dNear.toFixed(2)} < ${dLocked.toFixed(2)}) — without that this proves nothing`);
    ok(dLocked <= 2.8, 'and the locked one is still inside melee range, so the only variable is the aim');
  }

  // --- X-6 behaviour: aim at the LOCKED enemy ---------------------------------------
  {
    const { locked, near } = spawnPair();
    const lock = pressLock(createLock(), [
      en(locked.id, locked.x, locked.z), en(near.id, near.x, near.z),
    ], { x: p.x, y: 0, z: p.z }).lock;
    // ...but press once more, so the lock is on the FAR one — that is the case under test.
    const lock2 = pressLock(lock, [
      en(locked.id, locked.x, locked.z), en(near.id, near.x, near.z),
    ], { x: p.x, y: 0, z: p.z }).lock;
    eq(lock2.id, locked.id, 'one Tab locks the near rat, a second cycles to the far one (the enemy this whole test is about)');

    const target = aimTarget(lock2, (id) => (id === locked.id ? locked : near), near);
    eq(target.id, locked.id, 'aimTarget hands the swing the LOCKED enemy, not the nearer one');

    const hpLocked0 = locked.hp, hpNear0 = near.hp;
    p.lastAttackAt = 0;
    game.handleAttack(p, bearing(p, target));
    ok(locked.hp < hpLocked0, `the LOCKED enemy took the swing (${hpLocked0} → ${locked.hp}) — through the real game.handleAttack, with a nearer enemy in the zone the whole time`);
    ok(near.hp === hpNear0, 'the nearer enemy was NOT hit — the swing went where the lock pointed, not where the distance pointed');
    locked.dead = near.dead = true;
  }

  // --- PROVEN FAIL: the pre-X-6 aim, same geometry -----------------------------------
  {
    const { locked, near } = spawnPair();
    const hpLocked0 = locked.hp, hpNear0 = near.hp;
    p.lastAttackAt = 0;
    game.handleAttack(p, legacyNearestAim(p, [locked, near]));
    ok(near.hp < hpNear0, `PROVEN FAIL: with the pre-X-6 nearest-target aim the WRONG rat bleeds (${hpNear0} → ${near.hp}) — the one that merely wandered closer`);
    ok(locked.hp === hpLocked0, 'PROVEN FAIL: ...and the enemy you had chosen takes nothing at all. Same zone, same two enemies, same handleAttack — only the aim differs, so the contrast IS the feature');
    locked.dead = near.dead = true;
  }

  // --- and the lock survives its target moving, on the real path ---------------------
  {
    const { locked, near } = spawnPair();
    let lock = setLock(createLock(), locked.id).lock;
    // The rat repositions to the far side of the player; the lock must follow it there.
    locked.x = p.x - Math.sin(dir.a) * 2.4;
    locked.z = p.z - Math.cos(dir.a) * 2.4;
    near.x = p.x + Math.sin(dir.a) * 1.0;
    near.z = p.z + Math.cos(dir.a) * 1.0;
    const cands = [en(locked.id, locked.x, locked.z), en(near.id, near.x, near.z)];
    lock = checkLock(lock, cands, { x: p.x, y: 0, z: p.z }).lock;
    eq(lock.id, locked.id, 'after the target moves across the player, the lock is still on it');
    const hp0 = locked.hp, hpN0 = near.hp;
    p.lastAttackAt = 0;
    game.handleAttack(p, bearing(p, locked));
    ok(locked.hp < hp0 && near.hp === hpN0, 'the swing turns around and follows the locked enemy — the lock surviving movement is not just a client visual, it steers the damage');
    locked.dead = near.dead = true;
  }
}

// ---------------------------------------------------------------------------
// PART 3 — the wiring. The state machine is worthless if the dispatch stops calling it.
// Source-level assertions, in the idiom of test/attackdispatch.mjs part 1b: there is no
// DOM or WebGL in this suite, so what is worth pinning is that nobody quietly reinstates
// a bare nearestEnemyTarget() in the attack/ability dispatch.
// ---------------------------------------------------------------------------
console.log('\nX-6 part 3: the client wiring');
{
  const mainSrc = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const hudSrc = fs.readFileSync(new URL('../public/js/hud.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const kb = await import('../public/js/keybinds.js?x6');

  // The swing block: from `if (attackQueued)` to the ability block that follows it.
  const swing = mainSrc.slice(mainSrc.indexOf('if (attackQueued) {'), mainSrc.indexOf('if (abilityQueued) {'));
  ok(swing.length > 200 && /targetlock\.aimTarget\(lock,/.test(swing), 'the swing dispatch routes its target through targetlock.aimTarget — a lock cannot be bypassed by the code path that matters');
  const ability = mainSrc.slice(mainSrc.indexOf('function trySendAbility'), mainSrc.indexOf('function initAbilityBar'));
  ok(ability.length > 200 && /targetlock\.aimTarget\(lock,/.test(ability), 'abilities aim through the same call ("basic attacks AND abilities target the LOCKED enemy")');

  ok(/updateLockState\(\)/.test(mainSrc), 'main.js re-validates the lock on a timer (the break checks are useless unless something runs them)');
  ok(/clickMovesLock\(hit\.id\)/.test(mainSrc), "W-E2 integration: handleWorldPick's enemy branch moves the lock rather than building a parallel selection");
  ok(/lockRing/.test(mainSrc) && /RingGeometry\(0\.86, 1\.02, 4\)/.test(mainSrc), 'there is a lock reticle mesh, and it is a 4-segment (square) ring — deliberately not another circle like the aim halo');
  ok(/depthTest: false[\s\S]{0,120}lockRing\.renderOrder/.test(mainSrc),
    'the reticle draws OVER the world (depthTest off + renderOrder) — screenshotting the first build found it invisible on the Training Dummy, an anchored enemy whose group origin sits below the floor it stands on, which buried a ground-hugging ring in the terrain');
  ok(/if \(lockRing\.visible\) lockRing\.visible = false; \/\/ X-6/.test(mainSrc),
    'and it is hidden when you are not in-world, so a logout/zone-load can never strand a reticle on screen');
  ok(/const locked = lockedEnemy\(\);\n\s*const aimTarget = locked \? null : computeAimAssistTarget\(\)/.test(mainSrc), 'the aim-assist halo is suppressed while a lock is held — two rings disagreeing about "your target" is worse than either alone');

  // W12-D: the X-6 fix above was only ever applied to ONE of the two ground-hugging rings. The
  // aim-assist halo sits at the same enemy origin (`g.y + 0.05`) with depth testing ON, so the
  // Training Dummy buried it in exactly the way that made the reticle invisible — and it did so
  // on the one enemy a brand-new player spends their first minutes swinging at, where an aim
  // PREVIEW is most load-bearing. Same treatment, same file, one renderOrder lower so a
  // committed lock still wins if the two ever drew at once.
  const haloMat = (mainSrc.match(/const aimHaloMat = new THREE\.MeshBasicMaterial\(\{[\s\S]*?\}\);/) || [''])[0];
  ok(/depthTest: false/.test(haloMat), 'the aim halo draws with depthTest OFF — it can no longer be buried in the terrain under an anchored enemy (the Training Dummy)');
  ok(/side: THREE\.DoubleSide/.test(haloMat), 'and DoubleSide, since with depth testing off the ring can be met from underneath');
  const haloOrder = Number((mainSrc.match(/aimHalo\.renderOrder = (\d+)/) || [])[1]);
  const lockOrder = Number((mainSrc.match(/lockRing\.renderOrder = (\d+)/) || [])[1]);
  ok(Number.isFinite(haloOrder), `the aim halo carries a renderOrder (${haloOrder})`);
  ok(haloOrder < lockOrder, `and it sits BELOW the lock reticle's (${haloOrder} < ${lockOrder}) — the commitment outranks the preview`);

  // Boop stays decoupled (X-6 spec 3): nothing in the lock path may reach the player-pick
  // branch, which is what W-E2 built to keep a click off the friendly-slap swing.
  ok(/if \(hit\.kind === 'player'\) \{ selectPlayerId/.test(mainSrc), 'the player branch of the pick is untouched — boop stays decoupled from targeting, exactly as W-E2 left it');

  // Keybind: Tab, free, rebindable.
  eq(kb.BIND.lockon, 'Tab', 'lock-on defaults to Tab (the genre default)');
  eq(kb.actionFor('Tab'), 'lockon', 'Tab resolves to the lock action and to nothing else');
  ok(kb.ACTIONS.some(([a]) => a === 'lockon'), 'the action appears in the Controls tab, so it is rebindable like everything else');
  ok(!kb.hotbarActionFor('Tab'), 'Tab is not a panel hotbar key');
  ok(/ui\.isPanelOpen\(\) && !e\.repeat && \(e\.code === 'Tab'/.test(mainSrc), "the ONLY other Tab handler is the panel's tab-cycler, and it is gated on an open panel — so Tab cycles tabs in a panel and targets in the world");
  ok(/action === 'lockon'[\s\S]{0,700}e\.preventDefault\(\)/.test(mainSrc), 'the lock key is preventDefault()ed — a stray Tab must never walk DOM focus off the canvas onto the chat input');

  // Touch button, against W-F's landed right-cluster geometry.
  ok(/id="btn-lock"/.test(html), 'the 🎯 touch button exists');
  ok(/#btn-lock \{ right: 18px;/.test(html), 'it sits in the right-edge column, x-aligned with ⚔️ #btn-attack and 🕳️ #btn-dash (the inboard column at that height is the ability row on a portrait phone)');
  ok(/body\.touch #btn-lock \{ right: calc\(18px \+ env\(safe-area-inset-right/.test(html), 'and carries the same safe-area inset treatment as the rest of the cluster');
  ok(/export function layoutTouchRight/.test(hudSrc), 'hud.js owns the right column as a MEASURED stack (the dash button is hidden until an Act II unlock, so static bottoms would leave a 56px hole under 🎯)');
  // The ORDER is the invariant, not the exact membership — mobile parity added 🛡️ #btn-block
  // above 🎯, which is additive: every new member goes between the lock and the pill, so 🕳️
  // dash keeps W-F's landed bottom-162 slot and the pill stays on top of everything. Asserted
  // as first/last/contains rather than a literal array so a genuine REORDER still fails while
  // a further addition does not.
  const stack = /TOUCH_RIGHT_STACK = \[([^\]]*)\]/.exec(hudSrc)?.[1].split(',').map((s) => s.trim().replace(/'/g, '')) || [];
  ok(stack[0] === 'btn-dash', `🕳️ dash is the first member (${stack[0]}) — W-F's landed bottom-162 slot is preserved`);
  ok(stack[stack.length - 1] === 'interact-hint', `the [✋ …] pill is last (${stack[stack.length - 1]}) — nothing ever lands on it`);
  ok(stack.indexOf('btn-lock') === 1, `🎯 lock sits directly above dash (index ${stack.indexOf('btn-lock')}), as W-F left it`);
  ok(/hud\.layoutTouchRight\(\)/.test(mainSrc), 'main.js re-measures the column where the other two members\' visibility changes');
  ok(/el\('btn-lock'\)\.addEventListener\('touchstart'/.test(mainSrc), 'the touch button fires on touchstart like every other tbtn (a synthesized click is not guaranteed on this HUD)');
  ok(/el\('btn-lock'\)\.addEventListener\('touchstart', \(e\) => \{\n\s*pressTargetLock\(\);/.test(mainSrc), '...through the SAME pressTargetLock() the Tab key calls, so touch and keyboard can never diverge');
}

// The zone/player fixtures above live in a temp DATA_DIR — don't leave one behind per run.
fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

console.log(failed ? `\nTARGET LOCK FAIL (${failed})` : '\nTARGET LOCK PASS');
process.exit(failed ? 1 : 0);
