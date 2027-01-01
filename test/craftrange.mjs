// YOU HAVE TO BE AT THE BENCH — the craft submit's station-proximity gate.
//
// THE DEFECT. Opening the tinker/nutsmith window goes through game.js's handleInteract, which
// checks range and layer. That was the ONLY place in the whole path that ever asked where the
// player was standing: `craft()` checked the profession, the mastery unlock, the level and the
// materials, and never the bench. So the window stayed open and live after the player walked
// away, and the submit is a wire message — `{t:'craft', prof, recipe}` — which anybody can
// repeat from anywhere in the zone, or from the next deck up, forever.
//
// The shop path already knew better: game.js gates handleSell on `nearAnyShop` rather than
// trusting that an open shop window implies a shopkeeper, precisely because the window is CLIENT
// state. professions.js's `craftStationsNear` is that same check for stations, and this file is
// the proof that it is wired into the submit and not merely available to it.
//
// WHAT IT PINS, and each one is a different way to be in the wrong place:
//   1. no station at all                      → refused, with a toast that names the trade
//   2. the WRONG TRADE's station (tinker vs nutsmith) → refused: an anvil is not a bench
//   3. out of RANGE                           → refused at the boundary, allowed inside it
//   4. another LAYER                          → refused: the bench on the deck above is not yours
//   5. nothing is SPENT on a refusal          → the larder and the acorns are untouched
//   6. the MASTER bench gate                  → a Masterwork recipe needs a master's bench, not
//      merely a mastered character. The window filters the recipe list by `def.master`, but that
//      is presentation; this is the wire, and the rule the design calls "exclusive to the
//      Boughmarket masters" held only as long as nobody tried it at the Drey.
//
// Run: node test/craftrange.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'craftrange-test-'));

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const game = await import('../server/game.js');
const loot = await import('../server/loot.js');
const professions = await import('../server/professions.js');

const { addItem, countOf } = loot;
const { craft, craftStationsNear } = game;
const { RECIPES } = professions; // game.js imports but does not re-export the table

let passed = 0, failed = 0;
const check = (cond, msg) => { if (cond) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.log(`  ✗ ${msg}`); } };

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  toasts() { return this.msgs.filter((m) => m.t === 'toast').map((m) => m.msg); }
  last() { const t = this.toasts(); return t[t.length - 1] || ''; }
  clear() { this.msgs = []; }
  close() {}
}

// A player who knows both trades, with a bench-less zone to start from. `npcs` is set per case.
async function mkPlayer(name, profs = ['nutsmith', 'tinker']) {
  const auth = await persistence.authenticate(name, 'rangepass', { fur: 3 });
  const p = game.makeRuntimePlayer(auth.char);
  p.char.profs.picked = [...profs];
  S.players.set(p.id, p);
  const sock = new FakeSock();
  S.sockets.set(p.id, sock);
  S.zones.set(p.zone, { players: new Set(), npcs: [] });
  return { p, sock, zone: S.zones.get(p.zone) };
}
const station = (prof, x, z, elev = 0, master = false) =>
  ({ id: 9000 + Math.floor(Math.random() * 1000), x, z, elev, def: { name: `${prof} station`, kind: 'craft', prof, master } });

// `twig` is the cheapest Nutsmith recipe: level 1, and scrap is a larder material so stocking it
// is one addItem. Read out of RECIPES rather than restated, so a rebalance cannot rot this file.
const TWIG = RECIPES.nutsmith.find((r) => r.id === 'twig');
const stock = (p, recipe) => { for (const [mat, q] of Object.entries(recipe.mats)) addItem(p.char, { b: mat, q, s: 1 }); };

// ── 1 · THE HELPER ITSELF ──────────────────────────────────────────────────────────────
console.log('CRAFT RANGE 1 — craftStationsNear answers kind, trade, range and layer');
{
  const { p, zone } = await mkPlayer('Ranger');
  p.x = 0; p.z = 0; p.elev = 0;
  check(craftStationsNear(p, 'nutsmith').any === false, 'an empty zone has no station');

  // A SHOP is not a station, however close it stands. `kind` is the first question for a reason:
  // the Drey puts Tansy's stall within a couple of tiles of the benches.
  zone.npcs = [{ id: 1, x: 0, z: 0, elev: 0, def: { name: 'Tansy', kind: 'shop' } }];
  check(craftStationsNear(p, 'nutsmith').any === false, 'a shopkeeper standing on your toes is not a bench');

  zone.npcs = [station('tinker', 0, 0)];
  check(craftStationsNear(p, 'tinker').any === true, 'a Tinker Bench at your feet is your tinker station');
  check(craftStationsNear(p, 'nutsmith').any === false, '…and is NOT your nutsmith station — an anvil is not a bench');

  // RANGE, at the boundary. 5 units, the figure nearAnyShop uses; the test brackets it rather
  // than asserting the constant, so the gate is pinned by behaviour and not by a number.
  zone.npcs = [station('nutsmith', 4.9, 0)];
  check(craftStationsNear(p, 'nutsmith').any === true, 'a bench 4.9 units away is still your bench');
  zone.npcs = [station('nutsmith', 5.1, 0)];
  check(craftStationsNear(p, 'nutsmith').any === false, '…and one 5.1 units away is not');
  // Diagonally, so the check is a real distance and not an axis test.
  zone.npcs = [station('nutsmith', 4, 4)];
  check(craftStationsNear(p, 'nutsmith').any === false, 'range is measured as a distance, not per axis (4,4 is 5.66 away)');

  // LAYER. Directly overhead is the worst case: zero horizontal distance, wrong floor.
  zone.npcs = [station('nutsmith', 0, 0, 3)];
  check(craftStationsNear(p, 'nutsmith').any === false, 'the bench on the deck above you is not yours');
  zone.npcs = [station('nutsmith', 0, 0, 1.5)];
  check(craftStationsNear(p, 'nutsmith').any === true, '…but a step of a tile and a half is the same floor (sameLayer)');

  // THE MASTER FLAG is reported separately, and one master among several wins — the Boughmarket
  // stands both kinds of bench together, so a player between them must not be refused on which
  // one the loop happened to reach last.
  zone.npcs = [station('nutsmith', 0, 0, 0, false), station('nutsmith', 1, 0, 0, true)];
  const both = craftStationsNear(p, 'nutsmith');
  check(both.any === true && both.master === true, 'standing between an ordinary bench and a master’s reads as a master’s');
  zone.npcs = [station('nutsmith', 0, 0, 0, true), station('nutsmith', 1, 0, 0, false)];
  check(craftStationsNear(p, 'nutsmith').master === true, '…in either order, so the answer is not an artefact of the scan');
  zone.npcs = [station('nutsmith', 0, 0, 0, false)];
  check(craftStationsNear(p, 'nutsmith').master === false, 'an ordinary bench alone does not report as a master’s');
  // A master bench OUT OF RANGE must not lend its flag to the one you are standing at.
  zone.npcs = [station('nutsmith', 0, 0, 0, false), station('nutsmith', 40, 0, 0, true)];
  check(craftStationsNear(p, 'nutsmith').master === false, 'a master bench across the zone lends nothing to the bench in front of you');
}

// ── 2 · THE SUBMIT IS GATED, AND A REFUSAL COSTS NOTHING ───────────────────────────────
console.log('\nCRAFT RANGE 2 — the wire submit is refused away from the bench, and spends nothing');
{
  const { p, sock, zone } = await mkPlayer('Walker');
  p.x = 0; p.z = 0; p.elev = 0;
  stock(p, TWIG);
  const matsBefore = Object.fromEntries(Object.keys(TWIG.mats).map((m) => [m, countOf(p.char, m)]));
  const acornsBefore = p.char.acorns;

  // THE DEFECT, as the player performed it: open the window at the bench, walk away, keep going.
  zone.npcs = [station('nutsmith', 0, 0)];
  p.x = 30; p.z = 30; // …and off across the zone
  sock.clear();
  check(craft(p, 'nutsmith', 'twig') === false, 'crafting from across the zone is refused');
  check(/station/i.test(sock.last()), `…and says why, naming the trade ("${sock.last()}")`);
  for (const [mat, n] of Object.entries(matsBefore)) check(countOf(p.char, mat) === n, `the refusal consumed no ${mat} (${n} still banked)`);
  check(p.char.acorns === acornsBefore, '…and no acorns');

  // The WRONG trade's bench, at point-blank range. The most likely real-world shape of this bug
  // in a town that stands both benches in one square.
  p.x = 0; p.z = 0;
  zone.npcs = [station('tinker', 0, 0)];
  sock.clear();
  check(craft(p, 'nutsmith', 'twig') === false, 'a Nutsmith recipe is refused at a Tinker Bench');

  // Another layer, same column.
  zone.npcs = [station('nutsmith', 0, 0, 4)];
  check(craft(p, 'nutsmith', 'twig') === false, 'a Nutsmith recipe is refused at a bench one deck up');

  // …and the control: stand at the right bench and it goes through, so every refusal above is
  // the GATE and not a broken fixture.
  zone.npcs = [station('nutsmith', 2, 1)];
  sock.clear();
  check(craft(p, 'nutsmith', 'twig') === true, 'at the bench, with the materials, it crafts');
  check(countOf(p.char, Object.keys(TWIG.mats)[0]) < matsBefore[Object.keys(TWIG.mats)[0]], '…and THAT is what spends the materials');
}

// ── 3 · THE MASTER GATE IS A BENCH GATE TOO ────────────────────────────────────────────
console.log('\nCRAFT RANGE 3 — Masterwork needs a master’s bench, not just a mastered squirrel');
{
  const MASTER = RECIPES.nutsmith.find((r) => r.master);
  check(!!MASTER, 'there is a master-gated Nutsmith recipe to test');
  if (MASTER) {
    const { p, sock, zone } = await mkPlayer('Mastery');
    p.x = 0; p.z = 0; p.elev = 0;
    // Everything the recipe asks for EXCEPT the bench: the mastery unlock, the prof level, the
    // materials and the acorns. So the only thing left that can refuse it is the station.
    p.char.unlocks = [...(p.char.unlocks || []), 'mastery'];
    p.char.profs.xp.nutsmith = 1e9;
    stock(p, MASTER);
    p.char.acorns = (MASTER.acorns || 0) + 100;

    zone.npcs = [station('nutsmith', 0, 0, 0, false)];
    sock.clear();
    check(craft(p, 'nutsmith', MASTER.id) === false, 'a mastered squirrel is refused Masterwork at an ORDINARY bench');
    check(/master/i.test(sock.last()), `…and is told it is the bench that is wrong ("${sock.last()}")`);
    check(countOf(p.char, Object.keys(MASTER.mats)[0]) >= MASTER.mats[Object.keys(MASTER.mats)[0]],
      '…having spent nothing');

    zone.npcs = [station('nutsmith', 0, 0, 0, true)];
    check(craft(p, 'nutsmith', MASTER.id) === true, '…and crafts it at a master’s bench');
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
console.log(failed ? 'CRAFT RANGE FAIL' : 'CRAFT RANGE PASS');
process.exit(failed ? 1 : 0);
