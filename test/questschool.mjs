
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-school-'));

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const quests = await import('../server/quests.js');
const professions = await import('../server/professions.js');
const game = await import('../server/game.js');
const { ENEMY_TYPES } = await import('../server/enemies.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  clear() { this.msgs = []; }
  close() {}
}

let seq = 0;
async function spawnPlayer(name, pass = 'hunter2hunter2') {
  const auth = await persistence.authenticate(name, pass, { fur: 3 });
  if (!auth.ok) throw new Error(`auth failed for ${name}: ${auth.reason}`);
  const p = game.makeRuntimePlayer(auth.char);
  S.players.set(p.id, p);
  const sock = new FakeSock();
  S.sockets.set(p.id, sock);
  game.joinWorld(p);
  return { p, sock };
}
const uniq = (stem) => `${stem}${(seq++).toString(36)}`;

// Stand a player on top of a named NPC in their current zone (every quest gate in this file is a
// proximity gate, and all of them use the same nearEntity radius).
function standAt(p, key, zoneId) {
  if (zoneId && p.zone !== zoneId) game.placeInZone(p, zoneId);
  const zone = S.zones.get(p.zone);
  const npc = zone.npcs.find((n) => n.key === key);
  if (!npc) throw new Error(`no ${key} in ${p.zone}`);
  p.x = npc.x; p.z = npc.z; p.elev = npc.elev || 0;
  return npc;
}

function graduate(p, { board = true } = {}) {
  const guide = standAt(p, 'burrnip');
  for (let i = 0; i < 4; i++) quests.drillProgress(p, 'move');  //  1 tutMove  → auto → tutLook
  game.handleCoach(p, 'look');                                  //  2 tutLook  — the one coach goal
  quests.turnInQuest(p, 'tutLook', 'burrnip');                  //     …turned in AT him, by proximity
  quests.acceptQuest(p, 'tutDummy');                            //     the ONE Accept in the chain
  quests.drillProgress(p, 'dummy');                             //  3a tutDummy (game.js damageEnemy's real hit; driven for real below)
  quests.questProgress(p, 'kill', 'fieldmouse', 2);             //  3b tutHunt
  quests.drillProgress(p, 'block');                             //  4 tutGuard
  quests.drillProgress(p, 'equip');                             //  5 tutWear
  quests.drillProgress(p, 'jump');                              //  6 tutHop
  quests.drillProgress(p, 'perch');                             //  7 tutClimb (climb-only since the tree calling: `perch`, was `glide`)
  quests.drillProgress(p, 'emote');                             //  8 tutWave
  loot.addItem(p.char, { b: 'redBerry', q: 2, s: 1 });          //     the auto turn-in still consumes them
  quests.onGain(p, 'redBerry', 2);                              //  9 tutForage (sinceAccept)
  quests.drillProgress(p, 'sell');                              // 10 tutTrade
  quests.drillProgress(p, 'chest');
  quests.drillProgress(p, 'stash');                             // 12 tutStash → latches tutorialDone (game.js handleStash)
  if (board) quests.drillProgress(p, 'board');                  // 13 tutBoard (acceptQuest, a job off a noticeboard; driven for real in A REAL JOB below)
  game.handleInteract(p, guide.id);
  return guide;
}

const loot = await import('../server/loot.js');

persistence.load();
buildZones(12345);

const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;

// ---------------------------------------------------------------------------
// The module surface first, and it is a hard stop rather than a soft one: every block below drives
// these directly, so without them the run would be a stack trace instead of a verdict.
console.log('ONBOARDING P2: the module surface');
{
  const has = (m, k) => typeof m[k] !== 'undefined';
  ok(has(quests, 'DRILL_QUESTS') && has(quests, 'nextDrillQuest') && has(quests, 'drillProgress')
    && has(quests, 'drillWanted') && has(quests, 'drillLaneFor'),
    'quests.js exports the command school (DRILL_QUESTS, drillLaneFor, nextDrillQuest, drillProgress, drillWanted)');
  ok(has(professions, 'grantStarterProf') && has(professions, 'starterSwappable'),
    'professions.js exports the starter grant (grantStarterProf, starterSwappable)');
  ok(has(game, 'onChatSent'), 'game.js exports the chat signal hook (onChatSent)');
  if (failed) {
    console.log(`\nQUESTSCHOOL FAIL (${failed}) — the feature is absent, so the remaining assertions cannot run`);
    process.exit(1);
  }
}

const ALL_DRILLS = Object.values(quests.DRILL_QUESTS).flat();

console.log('ONBOARDING P2 §1: the starter profession is GRANTED on the first beat, once, and never overwrites');
{
  const { p: Sprout, sock } = await spawnPlayer(uniq('Sproutling'));
  ok(Sprout.char.profs.picked.length === 0, 'a brand-new squirrel holds no profession (trainers live in the Drey — the nook has none)');

  standAt(Sprout, 'burrnip');
  ok(!!Sprout.char.quests.active.tutMove, 'the movement beat is in hand at spawn — force-accepted, no Accept click');
  ok(quests.TUTORIAL_QUESTS[0].rewards.prof === 'forage',
    'the starter grant rides the FIRST beat\'s reward block, so it fires on the first completion the player ever sees');
  sock.clear();
  for (let i = 0; i < 4; i++) quests.drillProgress(Sprout, 'move'); // four headings ≥60° apart
  ok(Sprout.char.quests.done.includes('tutMove'), 'walking four ways turns the first beat in on the spot — no walk back to the giver');
  ok(Sprout.char.profs.picked.includes('forage'),
    'Foraging is granted at that exact moment — the owner\'s ask, so the foraging quests are doable immediately');
  ok(Sprout.char.profs.auto === 'forage', '…and is latched as AUTO-granted, which is what keeps it tradeable');
  ok(Sprout.char.profs.picked.length === 1, 'exactly one slot is filled — the 2-profession cap is untouched');
  ok(sock.got('toast').some((t) => /professions tab/i.test(t.msg)),
    'the player is told where to change it (the professions tab), on the toast channel that already exists');

  ok(professions.hasProf(Sprout.char, 'forage'),
    'gatherNode\'s real profession gate now passes on its own merits (the tutorial waiver becomes belt-and-braces)');

  // Idempotence: a re-run of the reward path must not push a second copy or re-latch.
  professions.grantStarterProf(Sprout, 'forage');
  ok(Sprout.char.profs.picked.filter((k) => k === 'forage').length === 1, 'a second grant is a no-op — no duplicate slot');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P2 §1: a VETERAN is never overwritten, and the grant never widens the cap');
{
  const { p: Vet } = await spawnPlayer(uniq('Oldpaws'));
  professions.pickProf(Vet, 'tinker');
  professions.pickProf(Vet, 'nutsmith');
  ok(Vet.char.profs.picked.length === 2, 'the veteran walks in with both slots already spent');

  const before = [...Vet.char.profs.picked];
  ok(professions.grantStarterProf(Vet, 'forage') === false, 'the grant refuses outright for a character who already has a trade');
  ok(JSON.stringify(Vet.char.profs.picked) === JSON.stringify(before), '…and changes nothing at all — no overwrite, no third slot');
  ok(Vet.char.profs.auto === undefined, '…and leaves no auto latch behind, so nothing of theirs becomes tradeable');

  const { p: Half } = await spawnPlayer(uniq('Halfpaws'));
  professions.pickProf(Half, 'nutsmith');
  ok(professions.grantStarterProf(Half, 'forage') === false, 'a character with ONE chosen profession is also left alone');
  ok(!Half.char.profs.picked.includes('forage'), '…their free slot stays theirs to spend deliberately');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P2 §1: the grant is a GIFT — tradeable while untouched, permanent once used');
{
  const { p: Swapper } = await spawnPlayer(uniq('Swapper'));
  professions.grantStarterProf(Swapper, 'forage');
  ok(professions.starterSwappable(Swapper.char) === true, 'the untouched grant is tradeable — which is what makes tutHunt\'s line true');
  ok(professions.pickProf(Swapper, 'tinker') === true, 'a second trade is picked normally (roster now full)');
  ok(Swapper.char.profs.picked.length === 2, '…two slots, as always');
  ok(professions.pickProf(Swapper, 'nutsmith') === true, 'a FULL roster still accepts a pick — the untouched gift is traded away');
  ok(!Swapper.char.profs.picked.includes('forage'), '…Foraging is gone');
  ok(Swapper.char.profs.picked.includes('tinker') && Swapper.char.profs.picked.includes('nutsmith'),
    '…and the two DELIBERATE picks are what survive — the trade never displaces a chosen profession');
  ok(Swapper.char.profs.picked.length === 2, '…still exactly two: the cap is never widened by the trade');
  ok(professions.pickProf(Swapper, 'forage') === false, 'with the gift spent, a full roster is full again — no infinite respec');

  // Once the granted trade has earned a single point of XP it is the player's, like any other.
  const { p: Forager } = await spawnPlayer(uniq('Forager'));
  professions.grantStarterProf(Forager, 'forage');
  professions.grantProfXp(Forager, 'forage', 5); // one berry bush
  ok(professions.starterSwappable(Forager.char) === false, 'a grant that has actually been USED is no longer tradeable');
  professions.pickProf(Forager, 'tinker');
  ok(professions.pickProf(Forager, 'nutsmith') === false, '…so a full roster refuses the third pick exactly as it always has');
  ok(Forager.char.profs.picked.includes('forage'), '…and the used profession is not taken away from them');

  // The latch has to survive the disk round trip, or the trade window silently closes on reconnect.
  const { p: Rounder } = await spawnPlayer(uniq('Rounder'));
  professions.grantStarterProf(Rounder, 'forage');
  const round = persistence.sanitizeChar(JSON.parse(JSON.stringify(Rounder.char)));
  ok(round.profs.auto === 'forage', 'the auto latch survives sanitizeChar — a reconnect does not close the trade window');
  const junk = persistence.sanitizeChar({ ...JSON.parse(JSON.stringify(Rounder.char)), profs: { ...Rounder.char.profs, auto: 'wizardry' } });
  ok(junk.profs.auto === undefined, 'a hand-edited/garbage auto value is DROPPED, not stored — strict key or absent');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P2 §2: the drills are STRUCTURALLY optional — no drill is offered until graduation is in hand');
{
  const { p: Fresh } = await spawnPlayer(uniq('Freshpaw'));
  standAt(Fresh, 'burrnip');
  ok(quests.nextDrillQuest(Fresh.char, 'burrnip') === null, 'a fresh squirrel is offered NO drill — the tutorial chain comes first');
  ok(quests.acceptQuest(Fresh, 'drillGuard') === false, 'and a modified client cannot qaccept one out of turn');
  ok(!Fresh.char.quests.active.drillGuard, '…the skipped-ahead drill was not actually accepted');

  const guide = graduate(Fresh, { board: false });
  const left = quests.TUTORIAL_QUESTS.filter((q) => !Fresh.char.quests.done.includes(q.id)).map((q) => q.id).join(',');
  ok(left === 'tutBoard', `every beat the nook holds is done, and the job board is what is left (${left})`);
  ok(Fresh.char.tutorialDone === true, '…and the stash beat latched the flag that unbolts the nook\'s door');
  ok(quests.nextDrillQuest(Fresh.char, 'burrnip') === null && !quests.acceptQuest(Fresh, 'drillGuard'),
    'STILL no drill: his last quest is in hand, and he has nothing more to give');

  // And the graduation itself still works with zero drills done, driven through the real transition.
  ok(Fresh.char.quests.active.tutBoard && !Fresh.char.leftHollow, 'the graduate is holding the job-board quest and still standing in the nook');
  ok(ALL_DRILLS.every((d) => !Fresh.char.quests.done.includes(d.id)), 'with not one drill completed…');
  game.travel(Fresh, 'drey');
  ok(Fresh.char.leftHollow === true && Fresh.zone === 'drey',
    '…they walk out of the nook and graduate anyway — nothing new is required to leave');
  ok(guide && Fresh.zone !== 'firsthollow', '(and Burrnip\'s nook is one-way, which is exactly why his drills are the nook\'s and Sprig/Old Burr own the rest)');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P2 §2: each drill completes on its REAL signal (server-observed, never client-asserted)');
{
  // One graduate in the Drey, walked through all three givers' lanes. Drills are strictly in order
  // per giver, so each block accepts the next one and then produces its signal for real.
  const { p: Cadet } = await spawnPlayer(uniq('Cadet'));
  graduate(Cadet);
  quests.acceptQuest(Cadet, 'meadow1');

  // --- BURRNIP: combat, in the nook -------------------------------------------------------
  standAt(Cadet, 'burrnip');
  ok(quests.acceptQuest(Cadet, 'drillGuard') === true, 'drillGuard accepted at Burrnip');
  ok(quests.turnInQuest(Cadet, 'drillGuard', 'burrnip') === false, 'FORGED TURN-IN: a client that asks for the reward with zero progress is refused');
  ok(!Cadet.char.quests.done.includes('drillGuard'), '…and the drill is still active — nothing was granted');
  Cadet.blocking = true;
  Cadet.stamina = 100;
  game.damagePlayer(Cadet, 6, { id: 999, type: 'fieldmouse', lv: 1 }); // a real mouse swing, mitigated by the guard
  ok(Cadet.char.quests.active.drillGuard.n >= 1, 'drillGuard scores off a hit damagePlayer ACTUALLY mitigated as blocked');
  Cadet.blocking = false;
  ok(quests.turnInQuest(Cadet, 'drillGuard', 'burrnip') === true, '…and turns in at the giver');

  ok(quests.acceptQuest(Cadet, 'drillThrow') === true, 'drillThrow accepted (next in Burrnip\'s lane)');
  Cadet.char.acorns = 20;
  game.handleAbility(Cadet, 'acorn-throw', 0, NaN);
  Cadet.abilityCds['acorn-throw'] = 0; // the cooldown is real; the test is about the counter, not the timer
  game.handleAbility(Cadet, 'acorn-throw', 0, NaN);
  ok(Cadet.char.quests.active.drillThrow.n === 2, 'drillThrow counts abilities the server actually FIRED (past level/cooldown/ammo/stamina)');
  ok(quests.turnInQuest(Cadet, 'drillThrow', 'burrnip') === true, '…and turns in');

  ok(quests.acceptQuest(Cadet, 'drillLock') === true, 'drillLock accepted');
  {
    // Stand a live field mouse right in front of the cadet and name it as the locked target.
    const zone = S.zones.get(Cadet.zone);
    const mouse = zone.enemies.find((e) => !e.dead && e.type === 'fieldmouse');
    ok(!!mouse, '(fixture) the nook has a live field mouse to lock');
    Cadet.rot = 0;
    mouse.x = Cadet.x; mouse.z = Cadet.z + 2; mouse.elev = Cadet.elev;
    Cadet.abilityCds['acorn-throw'] = 0;
    Cadet.char.acorns = 20;
    // A FORGED lock first: an id that names nothing must not score. pickRangedTarget falls back to
    // the nearest-in-cone sweep, so the shot still fires — it simply isn't a locked shot.
    game.handleAbility(Cadet, 'acorn-throw', 0, 987654321);
    ok((Cadet.char.quests.active.drillLock?.n || 0) === 0,
      'a FORGED tid scores nothing — the drill reads pickRangedTarget\'s RESULT, so an illegal lock is just the ordinary sweep');
    Cadet.abilityCds['acorn-throw'] = 0;
    mouse.dead = false; mouse.hp = 999; // survive the first acorn so it can be locked
    mouse.x = Cadet.x; mouse.z = Cadet.z + 2;
    game.handleAbility(Cadet, 'acorn-throw', 0, mouse.id);
    ok(Cadet.char.quests.active.drillLock.n >= 1, 'a HONOURED lock scores — the named target passed every legality check the sweep applies');
  }
  ok(quests.turnInQuest(Cadet, 'drillLock', 'burrnip') === true, 'drillLock turns in');
  ok(quests.nextDrillQuest(Cadet.char, 'burrnip') === null, 'Burrnip\'s school is out — three drills, no more');

  // --- SPRIG: movement, in the Drey --------------------------------------------------------
  game.travel(Cadet, 'drey');
  standAt(Cadet, 'sprig');
  ok(quests.acceptQuest(Cadet, 'drillHop') === true, 'drillHop accepted at Sprig');
  ok(quests.turnInQuest(Cadet, 'drillHop', 'sprig') === false, 'FORGED TURN-IN at a second giver is refused too');
  for (let i = 0; i < 3; i++) { Cadet.lastJumpAt = 0; game.handleJump(Cadet, 0); }
  ok(Cadet.char.quests.active.drillHop.n === 3, 'drillHop counts jumps the server actually performed (past the 450ms floor)');
  ok(quests.turnInQuest(Cadet, 'drillHop', 'sprig') === true, '…and turns in');

  ok(quests.acceptQuest(Cadet, 'drillSprint') === true, 'drillSprint accepted');
  ok(quests.drillWanted(Cadet.char, 'sprint') === true, 'the per-tick sprint accumulator is armed only while the drill is in flight');
  Cadet.sprinting = true;
  Cadet.stamina = 100;
  // Drive the same accumulation the tick does, in the same whole-second steps.
  for (let i = 0; i < 30; i++) quests.drillProgress(Cadet, 'sprint', 0.1);
  ok(Cadet.char.quests.active.drillSprint.n === 3, 'drillSprint fills from real sprinting seconds (3s), derived from frames the server already has');
  ok(quests.turnInQuest(Cadet, 'drillSprint', 'sprig') === true, '…and turns in');

  ok(quests.acceptQuest(Cadet, 'drillLeap') === true, 'drillLeap accepted');
  Cadet.lastJumpAt = 0; Cadet.stamina = 100;
  game.handleJump(Cadet, 0);
  ok((Cadet.char.quests.active.drillLeap?.n || 0) === 0, 'a FLAT hop does not satisfy the charged-leap drill');
  Cadet.lastJumpAt = 0; Cadet.stamina = 100;
  game.handleJump(Cadet, 1);
  ok(Cadet.char.quests.active.drillLeap.n >= 1, 'a CHARGED leap does — read post-clamp and post-stamina, so a forged charge is still just a 1');
  ok(quests.turnInQuest(Cadet, 'drillLeap', 'sprig') === true, 'drillLeap turns in');

  // --- OLD BURR: the world and its panels ---------------------------------------------------
  // The Elder keeps to the heartwood (oakheart), not the market floor — so this lane genuinely is
  // a walk between two places, which is the point of a juggle.
  game.placeInZone(Cadet, 'oakheart');
  standAt(Cadet, 'oldburr');
  ok(quests.acceptQuest(Cadet, 'drillWord') === true, 'drillWord accepted at Old Burr');
  game.onChatSent(Cadet);
  ok(Cadet.char.quests.active.drillWord.n >= 1, 'drillWord scores off a public chat line that cleared the rate gate and the blocklist');
  ok(quests.turnInQuest(Cadet, 'drillWord', 'oldburr') === true, '…and turns in');

  ok(quests.acceptQuest(Cadet, 'drillPack') === true, 'drillPack accepted');
  loot.addItem(Cadet.char, { b: 'redBerry', q: 1, s: 1 });
  Cadet.consumableCdAt = 0;
  Cadet.hp = 1;
  game.handleUseItem(Cadet, Cadet.char.inv.findIndex((s) => s && s.b === 'redBerry'));
  ok(Cadet.char.quests.active.drillPack.n >= 1, 'drillPack scores off a consumable actually SPENT out of the pack ({t:useitem})');
  ok(quests.turnInQuest(Cadet, 'drillPack', 'oldburr') === true, '…and turns in');

  ok(quests.acceptQuest(Cadet, 'drillBoard') === true, 'drillBoard accepted');
  quests.refillBoard();
  {
    game.placeInZone(Cadet, 'drey');
    const job = quests.board[0];
    const boardNpc = standAt(Cadet, 'noticeboard');
    ok(!!boardNpc, '(fixture) the Drey has a noticeboard');
    ok(quests.acceptQuest(Cadet, job.id) === true, 'a side job is taken off the board');
    ok(Cadet.char.quests.active.drillBoard.n >= 1, 'drillBoard scores off that accept — a chapter or a chain beat could not have satisfied it');
  }
  game.placeInZone(Cadet, 'oakheart');
  standAt(Cadet, 'oldburr');
  ok(quests.turnInQuest(Cadet, 'drillBoard', 'oldburr') === true, 'drillBoard turns in at the Elder');
  ok(quests.nextDrillQuest(Cadet.char, 'oldburr') === null, 'the Elder\'s school is out too — nine drills across three givers, and done');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P2 §4: the combat lane SURVIVES graduation — Sprig relays what Burrnip could not finish');
{
  // THE PLAYER THIS EXISTS FOR: the one who graduates promptly, which is precisely what the whole
  // onboarding effort optimizes them to do. Before the relay they lost a third of the review
  // forever, because Burrnip's nook is one-way.
  const { p: Racer } = await spawnPlayer(uniq('Racer'));
  graduate(Racer);
  quests.acceptQuest(Racer, 'meadow1');
  ok(quests.nextDrillQuest(Racer.char, 'burrnip')?.id === 'drillGuard', '(precondition) Burrnip is holding all three combat drills…');
  game.travel(Racer, 'drey');
  ok(Racer.char.leftHollow === true, '…and the racer walks out having done none of them');
  ok(ALL_DRILLS.every((d) => !Racer.char.quests.done.includes(d.id)), '…zero drills completed at graduation');

  // The relay is keyed on leftHollow — the latch that means "the nook is behind you", which is the
  // only reason the relay exists at all.
  const lane = quests.drillLaneFor(Racer.char, 'sprig').map((d) => d.id);
  ok(lane.slice(0, 3).join() === 'drillGuard,drillThrow,drillLock',
    'Sprig\'s lane now leads with Burrnip\'s three, in Burrnip\'s order — the recovered content comes first');
  ok(lane.slice(3).join() === 'drillHop,drillSprint,drillLeap', '…and his own movement lane follows it');

  const sprig = standAt(Racer, 'sprig');
  ok(quests.nextDrillQuest(Racer.char, 'sprig')?.id === 'drillGuard', 'Sprig offers the first of the Warden\'s drills');
  ok(quests.turnInQuest(Racer, 'drillGuard', 'sprig') === false, 'FORGED TURN-IN at the RELAY is refused too — an unaccepted drill grants nothing');
  ok(quests.acceptQuest(Racer, 'drillGuard') === true, 'drillGuard is accepted from Sprig, in the Drey, with Burrnip long gone');
  ok(quests.turnInQuest(Racer, 'drillGuard', 'sprig') === false, 'FORGED TURN-IN at the relay with zero progress is refused');

  // The offer goes out in SPRIG'S voice — he is a courier delivering the Warden's list, not a
  // combat instructor. (The journal keeps the original lesson text; only the dialog is reframed.)
  {
    const sockR = S.sockets.get(Racer.id);
    sockR.clear();
    quests.abandonQuest(Racer, 'drillGuard');
    game.handleInteract(Racer, sprig.id);
    const dlg = sockR.got('dialog').pop();
    ok(dlg?.offer?.id === 'drillGuard', 'Sprig\'s dialog carries the relayed drill');
    ok(/Burrnip sent word/i.test(dlg.offer.text), '…framed as a RELAY in his own voice, so the Page stays a Page');
    ok(quests.questDef('drillGuard').text !== dlg.offer.text, '…while the journal keeps the original lesson text unchanged');
    quests.acceptQuest(Racer, 'drillGuard');
  }

  // --- and every signal is produced OUTSIDE THE NOOK ----------------------------------------
  // The Drey has NO enemy population at all (zones.js: `drey: { acorns: 10, nodes: {} }`), so the
  // two drills that need something to fight are run in the MEADOW — one gate south, and where
  // chapter 1 is already sending this player.
  game.placeInZone(Racer, 'meadow');
  // The Drey's only "enemies" are practice dummies — 0 damage, 0 aggro, training:true — so nothing
  // there ever swings at you. That is why drillGuard's relayed copy names the Meadow.
  ok(S.zones.get('drey').enemies.every((e) => ENEMY_TYPES[e.type].training && ENEMY_TYPES[e.type].dmg === 0),
    '(precondition) everything in the Drey is a 0-damage practice dummy — nothing there fights back…');
  const meadowMobs = S.zones.get('meadow').enemies.filter((e) => !e.dead);
  ok(meadowMobs.length > 0, '…and the Meadow really does');

  Racer.blocking = true; Racer.stamina = 100;
  game.damagePlayer(Racer, 6, { id: 4242, type: 'fieldmouse', lv: 1 });
  Racer.blocking = false;
  ok(Racer.char.quests.active.drillGuard.n >= 1, 'drillGuard completes in the MEADOW — damagePlayer is zone-agnostic, it just needs a swing');
  standAt(Racer, 'sprig', 'drey');
  ok(quests.turnInQuest(Racer, 'drillGuard', 'sprig') === true, '…and turns in at Sprig, the relay');

  ok(quests.acceptQuest(Racer, 'drillThrow') === true, 'drillThrow is relayed next, in order');
  Racer.char.acorns = 20;
  game.handleAbility(Racer, 'acorn-throw', 0, NaN);
  Racer.abilityCds['acorn-throw'] = 0;
  game.handleAbility(Racer, 'acorn-throw', 0, NaN);
  ok(Racer.char.quests.active.drillThrow.n === 2, 'drillThrow completes STANDING IN THE DREY — it needs no target at all');
  ok(quests.turnInQuest(Racer, 'drillThrow', 'sprig') === true, '…and turns in at Sprig');

  ok(quests.acceptQuest(Racer, 'drillLock') === true, 'drillLock is relayed last of the three');
  {
    game.placeInZone(Racer, 'meadow');
    const mob = S.zones.get('meadow').enemies.find((e) => !e.dead);
    Racer.rot = 0; Racer.elev = mob.elev = 0;
    Racer.x = mob.x; Racer.z = mob.z - 2;
    mob.hp = 999;
    Racer.abilityCds['acorn-throw'] = 0;
    Racer.char.acorns = 20;
    game.handleAbility(Racer, 'acorn-throw', 0, mob.id);
    ok(Racer.char.quests.active.drillLock.n >= 1, 'drillLock completes in the MEADOW against real open-world content');
  }
  standAt(Racer, 'sprig', 'drey');
  {
    const sockR = S.sockets.get(Racer.id);
    sockR.clear();
    ok(quests.turnInQuest(Racer, 'drillLock', 'sprig') === true, '…and turns in at Sprig');
    // The pointer must not name the NPC you are standing in front of. At Burrnip this drill points
    // FORWARD to Sprig; handed in at Sprig it has to point somewhere else.
    const toasts = sockR.got('toast').map((t) => t.msg).join(' | ');
    ok(/Elder/i.test(toasts), 'the juggle stays coherent — turned in AT Sprig, drillLock points at the Elder instead of at Sprig');
    ok(!/↪[^|]*Sprig/i.test(toasts), '…and never points the player at the NPC they are already talking to');
  }

  ok(quests.nextDrillQuest(Racer.char, 'sprig')?.id === 'drillHop',
    'with the Warden\'s list cleared, Sprig moves on to his OWN lane — the two are one queue, walked in order');
  ok(['drillGuard', 'drillThrow', 'drillLock'].every((id) => Racer.char.quests.done.includes(id)),
    'THE FIX: a prompt graduate recovers the entire combat lane — no part of the review is lost to the one-way door');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P2 §4: a drill already done in the nook is NEVER re-offered by the relay');
{
  const { p: Diligent } = await spawnPlayer(uniq('Diligent'));
  graduate(Diligent);
  quests.acceptQuest(Diligent, 'meadow1');

  // Do TWO of the three in the nook, leave the third — the mixed case, which is the one a
  // "don't re-offer completed work" rule can actually get wrong.
  standAt(Diligent, 'burrnip');
  quests.acceptQuest(Diligent, 'drillGuard');
  Diligent.blocking = true; Diligent.stamina = 100;
  game.damagePlayer(Diligent, 6, { id: 4243, type: 'fieldmouse', lv: 1 });
  Diligent.blocking = false;
  quests.turnInQuest(Diligent, 'drillGuard', 'burrnip');
  quests.acceptQuest(Diligent, 'drillThrow');
  Diligent.char.acorns = 20;
  game.handleAbility(Diligent, 'acorn-throw', 0, NaN);
  Diligent.abilityCds['acorn-throw'] = 0;
  game.handleAbility(Diligent, 'acorn-throw', 0, NaN);
  quests.turnInQuest(Diligent, 'drillThrow', 'burrnip');
  ok(Diligent.char.quests.done.includes('drillGuard') && Diligent.char.quests.done.includes('drillThrow'),
    'two of Burrnip\'s three finished in the nook, drillLock left undone');

  game.travel(Diligent, 'drey');
  standAt(Diligent, 'sprig');
  ok(quests.nextDrillQuest(Diligent.char, 'sprig')?.id === 'drillLock',
    'Sprig relays ONLY the unfinished one — `done` is the single source of truth, so finished homework never comes back');
  ok(quests.acceptQuest(Diligent, 'drillGuard') === false, 'a completed drill cannot be re-accepted at the relay…');
  ok(quests.acceptQuest(Diligent, 'drillThrow') === false, '…nor the other one');
  ok(Diligent.char.quests.done.filter((id) => id === 'drillGuard').length === 1, '…and no duplicate completion is recorded');

  // The player who did ALL THREE in the nook sees the Sprig he would have seen before this fix.
  const { p: Perfect } = await spawnPlayer(uniq('Perfect'));
  graduate(Perfect);
  quests.acceptQuest(Perfect, 'meadow1');
  Perfect.char.quests.done.push('drillGuard', 'drillThrow', 'drillLock');
  game.travel(Perfect, 'drey');
  standAt(Perfect, 'sprig');
  ok(quests.nextDrillQuest(Perfect.char, 'sprig')?.id === 'drillHop',
    'a player who finished the nook lane meets the UNCHANGED Sprig — straight to his own movement drills');
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P2 §2: the drill gates hold against a modified client');
{
  const { p: Cheat } = await spawnPlayer(uniq('Cheatpaw'));
  graduate(Cheat);
  quests.acceptQuest(Cheat, 'meadow1');
  standAt(Cheat, 'burrnip');

  ok(quests.acceptQuest(Cheat, 'drillLock') === false, 'IN-ORDER: the third drill cannot be taken before the first');
  ok(quests.acceptQuest(Cheat, 'drillHop') === false, 'CROSS-GIVER: Sprig\'s drill cannot be taken at Burrnip');
  ok(quests.acceptQuest(Cheat, 'drillGuard') === true, 'the in-order drill at the right giver is accepted');
  ok(quests.acceptQuest(Cheat, 'drillThrow') === false, 'ONE AT A TIME: a second drill is refused while one is in flight');

  // Proximity: the same rule the P1 chain test pins, now on the drill walker.
  game.placeInZone(Cheat, 'drey');
  // TREEHOUSE DREY: the Drey spawn now stands ONE TILE from Sprig, and Sprig is drillGuard's
  // RELAY, so a player dropped on the spawn is legitimately at a turn-in and this gate would
  // be asserting nothing. Walk out of the arrival clearing first. The distance is taken from
  // the relay's own position rather than from a literal tile, so the next relayout cannot
  // quietly hollow the check out again.
  {
    const relay = S.zones.get('drey').npcs.find((n) => n.key === 'sprig');
    if (!relay) throw new Error('no sprig in the drey to walk away from');
    Cheat.x = relay.x + 30; Cheat.z = relay.z + 30; Cheat.elev = 0; // 42 units out, well past nearEntity's 5
  }
  Cheat.char.quests.active.drillGuard.n = 1; // goal met, only the giver's presence is missing
  ok(quests.turnInQuest(Cheat, 'drillGuard', 'burrnip') === false,
    'PROXIMITY: a completed drill cannot be turned in from another zone, whatever `where` the client claims');
  ok(quests.turnInQuest(Cheat, 'drillGuard', 'oldburr') === false, "…and naming a DIFFERENT giver does not help — the check is proximity to the drill's own giver");
  ok(!!Cheat.char.quests.active.drillGuard, '…the drill is still active, unrewarded');

  // The one that guards the whole wave: a drill can never become a graduation requirement.
  const { p: Runner } = await spawnPlayer(uniq('Runner'));
  standAt(Runner, 'burrnip');
  quests.acceptQuest(Runner, 'tutGreet');
  graduate(Runner, { board: false });
  ok(!!Runner.char.quests.active.tutBoard && Runner.char.tutorialDone === true,
    'THE FENCE: with zero drills touched, the last quest is in hand and the door is open');
}

console.log('\nA REAL JOB: Burrnip\'s last quest is a job off the Drey\'s board, and he has no job of his own to give');
{
  const { p: New, sock } = await spawnPlayer(uniq('Newjob'));
  const guide = graduate(New, { board: false });
  ok(!!New.char.quests.active.tutBoard, 'tucking the loot away hands over the last quest with no conversation');
  game.handleInteract(New, guide.id);
  const said = sock.got('dialog').at(-1);
  ok(said && !said.offer, `Burrnip offers nothing at all now (${said?.offer?.id || 'no offer'})`);
  ok(said.idle === quests.questDef('tutBoard').text && !(said.turnins || []).length, 'he says where to go, and shows no Turn in button for a quest he does not take in');
  ok(quests.acceptQuest(New, 'meadow1') === false && !New.char.quests.active.meadow1, 'chapter 1 cannot be taken in the Hollow, even by a page that still asks for it');
  ok(!New.char.quests.done.includes('tutBoard'), '…and asking does not finish the last quest');

  quests.refillBoard();
  game.travel(New, 'drey');
  ok(New.zone === 'drey' && !!New.char.quests.active.tutBoard, 'the quest goes through the portal with them');
  const board = S.zones.get('drey').npcs.find((n) => n.key === 'noticeboard');
  ok(quests.zoneQuestMarkers(New)[board.id] !== undefined, 'the board in the Drey wears a mark');
  // The other quests a newcomer could take in town do not count.
  const sprig = standAt(New, 'sprig');
  ok(quests.acceptQuest(New, 'drillGuard') === true && !New.char.quests.done.includes('tutBoard'), `a lesson from ${sprig.key} is not a job off the board`);
  quests.abandonQuest(New, 'drillGuard');
  ok(quests.acceptQuest(New, 'meadow1') === true && !New.char.quests.done.includes('tutBoard'), 'nor is chapter 1');
  quests.abandonQuest(New, 'meadow1');
  standAt(New, 'noticeboard');
  game.handleInteract(New, board.id);
  ok(quests.isStarterJob(quests.questDef(sock.got('board').at(-1).quests[0].id)), 'a newcomer\'s board opens on a job they can finish');
  const acorns = New.char.acorns;
  const job = quests.boardQuests().find((q) => q.kind !== 'deliver') || quests.boardQuests()[0];
  ok(quests.acceptQuest(New, job.id) === true, `(a job off the board: ${job.name})`);
  ok(New.char.quests.done.includes('tutBoard') && !New.char.quests.active.tutBoard && !!New.char.quests.active[job.id], 'taking a job off the board finishes it, and the job is in hand');
  ok(New.char.acorns === acorns + 10, 'it pays once');
  ok(quests.TUTORIAL_QUESTS.every((q) => New.char.quests.done.includes(q.id)) && quests.nextChainQuest(New.char, 'burrnip') === null, 'so the tutorial and Burrnip\'s quests end on the same click');
  ok(!!New.char.quests.active.seekElder, '…and the next arrow is to Old Burr, who gives chapter 1');
  quests.abandonQuest(New, job.id);
  quests.acceptQuest(New, job.id);
  ok(New.char.acorns === acorns + 10, 'a second job pays nothing more for the tutorial');

  // Players already part way.
  const last = quests.TUTORIAL_QUESTS.map((q) => q.id).filter((id) => id !== 'tutBoard');
  const save = (o) => { const c = { tutorialV: 3, visited: ['firsthollow'], ...o, quests: { active: {}, done: [], ...o.quests } }; persistence.migrateChar(c); return c; };
  ok(!save({ tutorialDone: true, quests: { done: [...last] } }).quests.done.includes('tutBoard'), 'a save standing in the Hollow with every lesson done still has the job to do');
  ok(save({ tutorialDone: true, quests: { done: [...last], active: { meadow1: { n: 0 } } } }).quests.done.includes('tutBoard'), 'one who already took chapter 1 from him is past it');
  ok(save({ tutorialDone: true, leftHollow: true, visited: ['firsthollow', 'drey'], quests: { done: [...last] } }).quests.done.includes('tutBoard'), 'so is one who already left');
  const mid = save({ quests: { done: ['tutMove', 'tutLook'], active: { tutDummy: { n: 0 } } } });
  ok(!mid.quests.done.includes('tutBoard') && !!mid.quests.active.tutDummy, 'one in the middle of the lessons is left where they are');

  // Finished in the Hollow before this quest existed, or dropped it since: logging in puts it back.
  for (const [zone, what] of [['firsthollow', 'still in the Hollow'], ['drey', 'already in the Drey']]) {
    const { p: Owes } = await spawnPlayer(uniq('Owes'));
    graduate(Owes, { board: false });
    if (zone === 'drey') game.travel(Owes, 'drey');
    quests.abandonQuest(Owes, 'tutBoard');
    ok(!Owes.char.quests.active.tutBoard, `(dropped, ${what})`);
    game.joinWorld(Owes);
    ok(!!Owes.char.quests.active.tutBoard, `logging in gives it back to a sqwirl ${what}`);
  }

  // There is always something on the board a newcomer can finish.
  const easy = (q) => q.kind === 'deliver' || q.zone === 'meadow' || ['fieldmouse', 'dungbeetle'].includes(q.type);
  let bad = 0;
  const keep = quests.board.slice();
  for (let i = 0; i < 400; i++) { quests.board.length = 0; quests.refillBoard(); if (quests.board.length !== quests.BOARD_SIZE || !quests.board.some(easy)) bad++; }
  quests.board.length = 0; quests.board.push(...keep);
  ok(bad === 0, `in 400 fresh boards, one of the jobs is always a beginner's (${bad} without)`);
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P2: the copy budgets — 25 words a quest, 6 a pointer');
{
  ok(ALL_DRILLS.length === 9, 'nine drills ship: three per giver, three givers');
  for (const d of ALL_DRILLS) {
    const w = words(d.text);
    ok(w <= 25, `${d.id} text is ${w} words (≤25 — the meadow1 budget discipline)`);
  }
  // The relayed offer copy is copy too, and is held to the same 25 words.
  for (const d of ALL_DRILLS.filter((x) => x.textRelay)) {
    const w = words(d.textRelay);
    ok(w <= 25, `${d.id} relay text is ${w} words (≤25 — the same budget as any other quest text)`);
  }
  const allPointers = ALL_DRILLS.flatMap((d) => [d.pointer, ...Object.values(d.pointerAt || {})].filter(Boolean));
  ok(allPointers.length >= 3, 'at least three drills point the player at another giver — the juggle is real, not decorative');
  for (const d of ALL_DRILLS) {
    for (const [where, t] of [['', d.pointer], ...Object.entries(d.pointerAt || {})]) {
      if (!t) continue;
      ok(words(t) <= 6, `${d.id} pointer${where ? ` @${where}` : ''} is ${words(t)} words (≤6)`);
    }
  }
  // The juggle must actually name OTHER givers, or it is three queues wearing a loop's clothes.
  // NPCs get called by title as often as by name in this game's voice, so match on either.
  const ALIASES = { burrnip: ['burrnip', 'warden'], sprig: ['sprig'], oldburr: ['burr', 'elder'] };
  for (const [giver, list] of Object.entries(quests.DRILL_QUESTS)) {
    const others = Object.keys(quests.DRILL_QUESTS).filter((k) => k !== giver);
    const named = list.flatMap((d) => [d.pointer, ...Object.values(d.pointerAt || {})].filter(Boolean)).map((t) => t.toLowerCase());
    const namesAnother = named.some((t) => others.some((o) => ALIASES[o].some((a) => t.includes(a))));
    ok(namesAnother, `${giver}'s lane hands the player on to another giver`);
  }
  // A pointer emitted at a giver must never name that same giver — the relay makes this a real
  // hazard rather than a theoretical one (drillLock points at Sprig, and Sprig now hands it out).
  for (const d of ALL_DRILLS) {
    for (const [where, t] of Object.entries(d.pointerAt || {})) {
      ok(!ALIASES[where].some((a) => t.toLowerCase().includes(a)),
        `${d.id}'s pointer at ${where} does not point back at ${where}`);
    }
    if (d.pointer && d.relay) {
      ok(!!d.pointerAt?.[d.relay] || !ALIASES[d.relay].some((a) => d.pointer.toLowerCase().includes(a)),
        `${d.id} overrides its pointer at the relay, so it cannot point at whoever handed it over`);
    }
  }
  // Rewards: a lesson, not a loot source.
  for (const d of ALL_DRILLS) {
    const r = d.rewards || {};
    ok(!r.item && !r.gearTier && !r.unlock, `${d.id} grants no gear, no gearTier and no unlock — the economy is untouched`);
    ok(r.xp > 0 && r.xp <= 40 && r.acorns > 0 && r.acorns <= 15,
      `${d.id} pays ${r.xp}xp/${r.acorns} acorns — on the tut* curve (tutMove 25/5 … tutTrade 25/10)`);
  }
}

// ---------------------------------------------------------------------------
console.log('\nONBOARDING P2 / TUTORIAL ONBOARDING: the mandatory path did not grow');
{
  const first = quests.TUTORIAL_QUESTS[0];
  const spawnWords = words(first.name) + words(first.text);
  ok(spawnWords <= 20, `the first objective is ${spawnWords} words (≤20; authored 3 + 15 — the greeter payload it replaces was 29)`);
  ok(first.id === 'tutMove', 'and the first beat is the MOVEMENT beat — the owner\'s spine starts where the player does');

  const path = quests.TUTORIAL_QUESTS.map((q) => q.text);
  const total = path.reduce((a, t) => a + words(t), 0);
  ok(path.length === 14, `the mandatory path is fourteen beats (got ${path.length} texts)`);
  ok(total <= 205, `the fourteen mandatory quest texts total ${total} words (≤205 — a fence, not a target: this number may only ever go down)`);

  // …and the PER-BEAT cap, which is the drills' own number and the thing that actually stops a
  // chain from drifting back to 400 words one reasonable-looking paragraph at a time.
  for (const q of quests.TUTORIAL_QUESTS) {
    ok(words(q.text) <= 25, `${q.id} is ${words(q.text)} words (≤25, the drills' own cap)`);
  }

  // GOAL KINDS ALTERNATE. No two consecutive beats share kind+sig, which is the property that
  // keeps ten lessons from reading as one lesson repeated — and the one that rots silently,
  // because a beat re-shaped from block to a second kill reads perfectly well in review.
  // quests.js lints this at module load too; this is the outside half of the same fence.
  {
    const sigOf = (q) => `${q.goal.kind}:${q.goal.sig || q.goal.type || q.goal.base || ''}`;
    let clash = null;
    for (let i = 1; i < quests.TUTORIAL_QUESTS.length; i++) {
      if (sigOf(quests.TUTORIAL_QUESTS[i]) === sigOf(quests.TUTORIAL_QUESTS[i - 1])) clash = quests.TUTORIAL_QUESTS[i].id;
    }
    ok(!clash, `no two consecutive beats share a goal kind+sig${clash ? ` (${clash} repeats its predecessor)` : ''}`);
  }

  const profSrc = fs.readFileSync('server/professions.js', 'utf8');
  ok(/professions tab/i.test(profSrc),
    'the ONE line of mandatory copy that names a UI location lives in the starter grant\'s own toast');
  ok(first.rewards.prof === 'forage',
    '…and the beat that fires it is the first one, so the player is told the moment the grant lands');
  ok(!quests.TUTORIAL_QUESTS.some((q) => /professions/i.test(q.text)),
    'no beat spends its own words repeating it — the toast says it once, in the frame it happens');
}

console.log('\nTHE DUMMY BEAT: a real hit on the dummy, and nothing else, hands over the mice');
{
  const { p: D, sock } = await spawnPlayer(uniq('Swinger'));
  standAt(D, 'burrnip');
  for (let i = 0; i < 4; i++) quests.drillProgress(D, 'move');
  game.handleCoach(D, 'look');
  ok(game.handleTurnIn(D, 'tutLook', 'burrnip') === true, '(fixture) Look Around is turned in at Burrnip');
  ok(quests.acceptQuest(D, 'tutDummy') === true && D.char.quests.active.tutDummy?.n === 0,
    'his Accept takes Bonk the Dummy, at 0/1');
  const zone = S.zones.get(D.zone);
  const dummy = zone.enemies.find((e) => e.type === 'dummy');
  const n = () => D.char.quests.active.tutDummy?.n ?? null;
  const swing = (aim) => { D.lastAttackAt = 0; game.handleAttack(D, aim, NaN); };
  const EAST = Math.atan2(1, 0), WEST = Math.atan2(-1, 0); // handleAttack faces (sin aim, cos aim)

  D.lastCoachAt = 0;
  game.handleCoach(D, 'dummy');
  ok(n() === 0, 'a client frame naming the dummy moves nothing: `dummy` is not a coach step, so no client can claim it');
  D.x = dummy.x - 1.2; D.z = dummy.z; D.elev = 0;
  const hp0 = dummy.hp; // the zone's one dummy may carry an earlier block's hits; a miss leaves it exactly as it is
  swing(WEST);
  ok(n() === 0 && dummy.hp === hp0, 'a swing in reach but facing away from it lands nothing and moves nothing');
  D.x = dummy.x - 6;
  swing(EAST);
  ok(n() === 0 && dummy.hp === hp0, '…nor does one aimed at it from out of reach');
  quests.drillProgress(D, 'jump');
  quests.onKill(D, 'fieldmouse');
  ok(n() === 0, '…nor any other lesson\'s signal (a jump, a mouse kill)');

  const xp = D.char.xp, acorns = D.char.acorns;
  sock.clear();
  D.x = dummy.x - 1.2;
  swing(EAST);
  ok(sock.msgs.some((m) => m.t === 'ev' && m.k === 'hit' && m.tid === dummy.id), 'a swing at it from beside it is a real hit (the zone sees the hit event)');
  ok(D.char.quests.done.includes('tutDummy') && !D.char.quests.active.tutDummy, '…and that hit turns Bonk the Dummy in on the spot');
  ok(D.char.quests.active.tutHunt?.n === 0, '…and hands over Bonk the Mice at 0/2');
  ok(sock.got('dialog').length === 0, '…with no conversation in between');
  const last = sock.got('quests').pop();
  ok(!!last && last.active.some((a) => a.id === 'tutHunt') && !last.active.some((a) => a.id === 'tutDummy'),
    '…in ONE quests frame, which is the sync the coach card clears on');
  ok(sock.got('toast').some((t) => t.msg === 'Quest complete: Bonk the Dummy!'), '…with the beat\'s own completion toast');
  ok(D.char.xp === xp + 5 && D.char.acorns === acorns, 'and it pays 5 XP and nothing else (the owner\'s number); the mice keep their own rewards');
  swing(EAST);
  ok(D.char.quests.active.tutHunt?.n === 0 && D.char.quests.done.filter((id) => id === 'tutDummy').length === 1,
    'another hit on the dummy, with no dummy beat in flight, moves nothing at all');
}

console.log('\nTHE DUMMY PAYS ONCE: every route to a second 5 XP is refused');
{
  const store = await import('../server/quests-store.js');
  const lifetime = (c) => { let t = c.xp; for (let l = 1; l < c.level; l++) t += game.nextXp(l); return t; };
  const zone = S.zones.get('firsthollow');
  const dummy = zone.enemies.find((e) => e.type === 'dummy');
  const guide = zone.npcs.find((n) => n.key === 'burrnip');
  const atGuide = (q) => { q.x = guide.x; q.z = guide.z; q.elev = guide.elev || 0; };
  const hit = (q) => { q.x = dummy.x - 1.2; q.z = dummy.z; q.elev = 0; q.lastAttackAt = 0; game.handleAttack(q, Math.atan2(1, 0), NaN); };
  const reset = (q, id = 'tutDummy') => { q.lastQResetAt = 0; game.handleQuestReset(q, id); };
  const join = (char) => {
    const q = game.makeRuntimePlayer(char);
    S.players.set(q.id, q);
    S.sockets.set(q.id, new FakeSock());
    game.joinWorld(q);
    return q;
  };
  const relog = async (q, name) => {
    game.leaveWorld(q);
    const back = await persistence.authenticate(name, 'hunter2hunter2');
    return join(back.char);
  };
  // To Burrnip's Accept: four headings, the camera, the turn-in. Nothing on the way pays the dummy.
  const toTheAccept = (q) => {
    atGuide(q);
    for (let i = 0; i < 4; i++) quests.drillProgress(q, 'move');
    q.lastCoachAt = 0;
    game.handleCoach(q, 'look');
    game.handleTurnIn(q, 'tutLook', 'burrnip');
  };

  ok(store.isCodeQuestId('tutDummy') && quests.GIVER_CHAINS.burrnip.some((q) => q.id === 'tutDummy'),
    'Bonk the Dummy is CODE content in the store\'s catalogue, so its 5 XP passes unclamped (and the GIVER_CHAINS guard in test/quests-store.mjs covers it)');
  ok(JSON.stringify(quests.questDef('tutDummy').rewards) === JSON.stringify({ xp: 5 }), 'its rewards are { xp: 5 } and nothing else');

  const NAME = uniq('Bonker');
  const { p: P } = await spawnPlayer(NAME);
  toTheAccept(P);
  const base = lifetime(P.char);
  const acorns = P.char.acorns;
  const bag = JSON.stringify(P.char.inv);

  // BEFORE: a reset sent for the beat while it is only on offer, then on the accepted beat at 0/1.
  reset(P);
  ok(!P.char.quests.active.tutDummy && lifetime(P.char) === base, 'BEFORE: a reset while the beat is only on offer issues nothing and pays nothing');
  atGuide(P);
  game.qAccept(P, 'tutDummy');
  ok(P.char.quests.active.tutDummy?.n === 0, '(fixture) the beat is taken at Burrnip');
  game.qAccept(P, 'tutDummy');
  reset(P);
  ok(P.char.quests.active.tutDummy?.n === 0 && lifetime(P.char) === base,
    'BEFORE: a second Accept and a reset on the live beat leave it at 0/1, unpaid');

  // THE ONE PAYOUT.
  hit(P);
  const paid = base + 5;
  ok(lifetime(P.char) === paid && P.char.quests.done.includes('tutDummy'), 'one real hit pays exactly 5 XP and closes the beat');
  ok(P.char.acorns === acorns && JSON.stringify(P.char.inv) === bag, '…and nothing else: no acorns, no item');
  // DURING: a reset in the same tick as the hit that finished it finds no beat to re-issue.
  reset(P);
  ok(!P.char.quests.active.tutDummy && lifetime(P.char) === paid, 'DURING: a reset sent in the same tick as the finishing hit re-issues nothing');

  // AFTER: the dummy again, and again.
  for (let i = 0; i < 5; i++) hit(P);
  ok(lifetime(P.char) === paid, 'AFTER: five more hits on the dummy pay nothing');
  // AFTER: every message a client can send naming the beat by id, each followed by a hit.
  atGuide(P);
  game.qAccept(P, 'tutDummy');
  ok(!P.char.quests.active.tutDummy, 'AFTER: {t:\'qaccept\', id:\'tutDummy\'} at Burrnip re-opens nothing');
  ok(quests.acceptQuest(P, 'tutDummy') === false, '…nor does acceptQuest called directly');
  ok(game.handleTurnIn(P, 'tutDummy', 'burrnip') === false && quests.turnInQuest(P, 'tutDummy', 'burrnip') === false,
    '…a turn-in naming it is refused ({t:\'qturnin\'} and turnInQuest)');
  game.abandonQuest(P, 'tutDummy');
  reset(P);
  P.lastCoachAt = 0;
  game.handleCoach(P, 'dummy');
  hit(P);
  ok(!P.char.quests.active.tutDummy && lifetime(P.char) === paid,
    '…and an abandon, a reset and a coach frame naming it, then a hit, still pay nothing');
  // AFTER: resetting or abandoning the MICE beat (the one in flight) never reaches back to the dummy.
  reset(P, 'tutHunt');
  game.abandonQuest(P, 'tutHunt');
  ok(quests.nextChainQuest(P.char, 'burrnip')?.id === 'tutHunt', '(the abandoned mice beat is what Burrnip offers again, not the dummy)');
  hit(P);
  atGuide(P);
  game.qAccept(P, 'tutDummy');
  game.qAccept(P, 'tutHunt');
  hit(P);
  ok(lifetime(P.char) === paid && !!P.char.quests.active.tutHunt && !P.char.quests.active.tutDummy,
    'AFTER: a reset and an abandon of the mice beat put nothing back in front of it');

  // LOG OUT AND BACK IN (the real login path: authenticate → migrateChar → joinWorld's silent accept).
  const P2 = await relog(P, NAME);
  hit(P2);
  atGuide(P2);
  game.qAccept(P2, 'tutDummy');
  hit(P2);
  ok(P2.char === P.char && lifetime(P2.char) === paid && !P2.char.quests.active.tutDummy,
    'logging out and back in re-offers nothing and pays nothing');

  // TWO HITS IN ONE TICK: two swings back to back with no time between them, and the signal itself
  // twice and with a count of 3. questProgress caps the count at the goal and the first turn-in
  // removes the beat from `active` before the second signal is read.
  const { p: T } = await spawnPlayer(uniq('Doubler'));
  toTheAccept(T);
  game.qAccept(T, 'tutDummy');
  const tb = lifetime(T.char);
  hit(T);
  hit(T);
  ok(lifetime(T.char) === tb + 5, 'two swings landing in the same tick pay once');
  const { p: U } = await spawnPlayer(uniq('Signaller'));
  toTheAccept(U);
  game.qAccept(U, 'tutDummy');
  const ub = lifetime(U.char);
  quests.drillProgress(U, 'dummy');
  quests.drillProgress(U, 'dummy');
  quests.drillProgress(U, 'dummy', 3);
  ok(lifetime(U.char) === ub + 5 && U.char.quests.done.filter((id) => id === 'tutDummy').length === 1,
    '…and the dummy signal fired three times in one tick, once with a count of 3, pays once');

  // A SECOND CHARACTER. In SQWIRLD an account IS one character (a name and a passphrase,
  // persistence.js), so a second character is a second account: it earns its own 5 XP once, by its
  // own hit, and the first character's total does not move.
  ok(lifetime(P2.char) === paid, 'two more characters each earned their own 5 XP, and the first character\'s total never moved');
  // …and the one way a character changes hands: a GUEST who saves the sqwirl (claimGuest) keeps the
  // very record they played, so the done beat goes with it.
  const g = persistence.makeGuestCharacter({ fur: 3 }, new Set());
  const G = join(g);
  toTheAccept(G);
  game.qAccept(G, 'tutDummy');
  const gb = lifetime(G.char);
  hit(G);
  ok(lifetime(G.char) === gb + 5, '(a guest is paid the 5 XP once)');
  const keep = uniq('Keeper');
  const claimed = await persistence.claimGuest(G.char, { name: keep, pass: 'hunter2hunter2' });
  ok(claimed.ok, '(the guest saves the sqwirl as a real account)');
  const G2 = await relog(G, keep);
  hit(G2);
  atGuide(G2);
  game.qAccept(G2, 'tutDummy');
  hit(G2);
  ok(lifetime(G2.char) === gb + 5 && !G2.char.quests.active.tutDummy, '…and logging back in as the saved sqwirl pays nothing more');

  // THE MIGRATION: a save from before the beat existed, already past it, logs in. tutorialV v2
  // marks it done and pays nothing, and nothing afterwards pays it either.
  const MNAME = uniq('Oldsave');
  const { p: M } = await spawnPlayer(MNAME);
  M.char.tutorialV = 1;
  M.char.quests = { active: { tutHunt: { n: 1 } }, done: ['tutMove', 'tutLook'] };
  const mb = lifetime(M.char);
  const M2 = await relog(M, MNAME);
  ok(M2.char.quests.done.includes('tutDummy') && lifetime(M2.char) === mb, 'the tutorialV 2 migration marks a save already past the dummy done, and pays it nothing');
  hit(M2);
  atGuide(M2);
  game.qAccept(M2, 'tutDummy');
  hit(M2);
  ok(lifetime(M2.char) === mb, '…and no hit or Accept afterwards pays it either');
}

// ---------------------------------------------------------------------------
// fix/small-batch-0927, fix 2. THE TURN-IN KEEPS THE CONVERSATION GOING. The client closes the
// window on a Turn in click, so when the same NPC's next quest was waiting the player got a "Take
// the job" card and no Accept until they pressed F again. The dispatcher's {t:'qturnin'} now goes
// through game.handleTurnIn, which re-sends the NPC's window after a turn-in that succeeded when
// that NPC has a takeable offer next. Driven here through that entry point, frames off the socket.
console.log('\nFIX 2: a turn-in that leaves the same NPC\'s next quest waiting reopens their window at it');
{
  const { p: T, sock } = await spawnPlayer(uniq('Turner'));
  const guide = standAt(T, 'burrnip');
  for (let i = 0; i < 4; i++) quests.drillProgress(T, 'move');   // tutMove -> auto -> tutLook
  sock.clear();
  ok(game.handleTurnIn(T, 'tutLook', 'burrnip') === false && sock.got('dialog').length === 0,
    'a REFUSED turn-in (Look Around at 0/1) opens nothing: only a turn-in that happened is answered');
  game.handleCoach(T, 'look');
  sock.clear();
  ok(game.handleTurnIn(T, 'tutLook', 'burrnip') === true, 'Look Around turns in through the dispatcher\'s entry point');
  const dlg = sock.got('dialog');
  ok(dlg.length === 1 && dlg[0].offer?.id === 'tutDummy' && dlg[0].npcId === guide.id,
    `…and Burrnip's window comes straight back at Bonk the Dummy, no second F (${dlg.length} dialog, offer ${dlg[0]?.offer?.id})`);
  ok(!!dlg[0] && !dlg[0].auto, '…as the answer to the player\'s own click, not a server-pushed window (it sweeps other panels shut like any F)');
  const qi = sock.msgs.findIndex((m) => m.t === 'quests'), di = sock.msgs.findIndex((m) => m.t === 'dialog');
  ok(qi >= 0 && qi < di, '…after the quests frame that closes Look Around, so the coach and the window agree when it lands');

  // A turn-in whose window names no NPC (the noticeboard's Turn in sends where:'board') reopens
  // nothing, even for a chain beat that turnInQuest takes by proximity whatever `where` says.
  const { p: B, sock: bs } = await spawnPlayer(uniq('Boarder'));
  standAt(B, 'burrnip');
  for (let i = 0; i < 4; i++) quests.drillProgress(B, 'move');
  game.handleCoach(B, 'look');
  bs.clear();
  ok(game.handleTurnIn(B, 'tutLook', 'board') === true && bs.got('dialog').length === 0,
    'a turn-in sent from a window that is not an NPC\'s (where: board) is taken, and reopens nothing');

  // Out of the window NPC's reach: turnInQuest's own 5 u proximity still takes it, but the window
  // does not come back to a player standing outside interact's 4 u.
  const { p: F, sock: fsock } = await spawnPlayer(uniq('Farther'));
  const g2 = standAt(F, 'burrnip');
  for (let i = 0; i < 4; i++) quests.drillProgress(F, 'move');
  game.handleCoach(F, 'look');
  F.x = g2.x + 4.6;
  fsock.clear();
  const took = game.handleTurnIn(F, 'tutLook', 'burrnip');
  ok(took && fsock.got('dialog').length === 0, `a turn-in taken from 4.6 u (inside turn-in range, outside interact range) pushes no window (${fsock.got('dialog').length} dialog)`);

  // The next rung of a lane reopens too, and the END of a lane does not: nothing waiting, no window.
  // (Each drill's real signal is §2's business; here only the turn-in path is under test, so the
  // progress is set directly.)
  const { p: D, sock: ds } = await spawnPlayer(uniq('Driller'));
  graduate(D);
  quests.acceptQuest(D, 'meadow1');
  standAt(D, 'burrnip');
  ok(quests.acceptQuest(D, 'drillGuard') === true, '(fixture) drillGuard accepted at Burrnip');
  D.char.quests.active.drillGuard.n = 1;
  ds.clear();
  ok(game.handleTurnIn(D, 'drillGuard', 'burrnip') === true, 'drillGuard turns in');
  ok(ds.got('dialog')[0]?.offer?.id === 'drillThrow', `…and Burrnip's window comes back at the next drill in his lane (${ds.got('dialog')[0]?.offer?.id})`);
  ok(quests.acceptQuest(D, 'drillThrow') === true, '(fixture) drillThrow accepted');
  D.char.quests.active.drillThrow.n = D.char.quests.active.drillThrow.n + 2;
  ok(quests.turnInQuest(D, 'drillThrow', 'burrnip') === true, '(fixture) drillThrow turned in');
  ok(quests.acceptQuest(D, 'drillLock') === true, '(fixture) the last drill in his lane accepted');
  D.char.quests.active.drillLock.n = 1;
  ds.clear();
  ok(game.handleTurnIn(D, 'drillLock', 'burrnip') === true, 'drillLock turns in');
  ok(quests.nextDrillQuest(D.char, 'burrnip') === null && ds.got('dialog').length === 0,
    '…and with his school out there is nothing to hand over, so the window stays closed, as it always did');
}

console.log('\nROUND 3: every drill says how, on the device reading it');
{
  const { DEFAULT_BINDS, HOTBAR_BLOCK_KEY } = await import('../public/js/keybinds.js').catch(() => ({}));
  const CONTROL = {
    block: [/\bhold 2\b/i, /🛡️/], ability: [/\bpress 8\b/i, /acorn on your ability bar/], lock: [/\bTab\b/, /🎯/],
    jump: [/\bSpace\b/, /⤴️/], sprint: [/\bShift\b/, /stick/], leap: [/\bSpace\b/, /⤴️/], chat: [/\bEnter\b/, /💬/],
    bag: [/\bPress I\b/, /🎒/], board: [/\bPress F\b/, /✋/],
  };
  const KEYWORDS = /\b(Press|Tab|Shift|Space|Enter|click)\b/;
  for (const d of Object.values(quests.DRILL_QUESTS).flat()) {
    const c = CONTROL[d.goal.sig];
    ok(!!c, `${d.id}: its lesson (${d.goal.sig}) has a named control`);
    if (!c) continue;
    ok(c[0].test(d.text) && (!d.textRelay || c[0].test(d.textRelay)), `${d.id} names its key on a keyboard ("${d.text}")`);
    ok(!!d.textTouch && c[1].test(d.textTouch) && (!d.textRelay || (d.textRelayTouch && c[1].test(d.textRelayTouch))),
      `${d.id} names its control on touch ("${d.textTouch}")`);
    for (const t of [d.textTouch, d.textRelayTouch].filter(Boolean)) ok(!KEYWORDS.test(t), `${d.id}'s touch copy names no key or click`);
    for (const t of [d.text, d.textTouch, d.textRelay, d.textRelayTouch].filter(Boolean)) ok(words(t) <= 25, `${d.id} stays inside 25 words (${words(t)})`);
  }
  if (HOTBAR_BLOCK_KEY) ok(HOTBAR_BLOCK_KEY === 'Digit2', 'the guard drill\'s "Hold 2" is the strip\'s own block key');
  const game = fs.readFileSync(new URL('../server/game.js', import.meta.url), 'utf8');
  ok(/textTouch: relayed \? offer\.textRelayTouch : offer\.textTouch/.test(game), 'a relayed offer ships the relay copy\'s touch twin, never Burrnip\'s');
}

console.log(failed ? `\nQUESTSCHOOL FAIL (${failed})` : '\n✓ the command school is optional, server-proven and on budget; the starter profession grants once and never overwrites');
process.exit(failed ? 1 : 0);
