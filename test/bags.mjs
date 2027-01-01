// CHEEKS & LARDER (bags wave — Phase A Larder + Phase B Cheeks). Covers:
//  • material → larder routing on addItem (reagents never touch the bag; parcel still does)
//  • larder-aware countOf / removeQty
//  • craft consuming reagents FROM the larder (professions.craft end-to-end, real player + socket)
//  • the Cheek Pouch upgrade: bagSlots +4/tier, inv array grows to match, cap at 36, and a
//    formerly-full 20-slot pack gains usable slots after the upgrade. It no longer puffs
//    look.cheeks — CHEEK CARGO derives those from fullness, so a bigger pouch reads as MORE room
//    rather than as a free cosmetic notch.
//  • persistence: the one-time material migration sweep (in-bag stacks → larder), and the clamps
//    (bagSlots 20..36 + inv resized to match; larder drops unknown/≤0 keys and clamps huge counts)
// Run: node test/bags.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bags-test-'));

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const game = await import('../server/game.js');
const loot = await import('../server/loot.js');
const items = await import('../shared/items.js');

const { addItem, countOf, removeQty, applyPouchUpgrade, cheekTargetFor } = loot;
const { BAG_SLOTS_DEFAULT, BAG_SLOTS_MAX, BAG_SLOTS_STEP, isLarderMaterial, clampBagSlots } = items;
const { CHEEK_LEVELS, cheekValueForLevel } = await import('../shared/cheekcargo.js');

let passed = 0, failed = 0;
const check = (cond, msg) => { if (cond) { passed++; console.log(`  ✓ ${msg}`); } else { failed++; console.log(`  ✗ ${msg}`); } };

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  clear() { this.msgs = []; }
  close() {}
}

// Minimal live player (no joinWorld — craft() needs a char, a registered socket for its toasts,
// and now a BENCH within reach; broadcastZone still no-ops for a zone with no player set).
//
// THE BENCH IS PART OF THE FIXTURE as of the craft-proximity fix: craft() asks
// craftStationsNear(), because the bench window used to be the only thing that ever checked where
// the player was standing and it stayed live after they walked off. So this stands a one-NPC zone
// up at the origin beside the player. Both benches, because the pouch and the sword are Nutsmith
// recipes and a later test may want a Tinker one, and the master flag is OFF deliberately: no
// recipe used here is master-gated, and a master bench would hide a regression in that gate.
async function mkPlayer(name) {
  const auth = await persistence.authenticate(name, 'bagpass', { fur: 3 });
  const p = game.makeRuntimePlayer(auth.char);
  S.players.set(p.id, p);
  S.sockets.set(p.id, new FakeSock());
  S.zones.set(p.zone, {
    players: new Set(),
    npcs: [
      { id: 9001, x: p.x, z: p.z, elev: p.elev, def: { name: 'Nutsmith Anvil', kind: 'craft', prof: 'nutsmith' } },
      { id: 9002, x: p.x, z: p.z, elev: p.elev, def: { name: 'Tinker Bench', kind: 'craft', prof: 'tinker' } },
    ],
  });
  return p;
}

// --- Phase A: material → larder routing ------------------------------------------------------
console.log('LARDER: material routing');
{
  const p = await mkPlayer('Forager');
  const c = p.char;
  check(isLarderMaterial('scrap') && isLarderMaterial('fiber'), 'stackable reagents are larder materials');
  check(!isLarderMaterial('parcel'), 'parcel (stack-1 quest item) is NOT a larder material');
  check(!isLarderMaterial('redBerry'), 'a consumable is NOT a larder material');

  addItem(c, { b: 'scrap', q: 10, s: 1 });
  check((c.larder.scrap || 0) === 10, 'addItem routes scrap into the larder (count 10)');
  check(c.inv.every((s) => !s || s.b !== 'scrap'), 'no scrap stack landed in the bag');
  addItem(c, { b: 'scrap', q: 5, s: 1 });
  check(c.larder.scrap === 15, 'a second scrap pickup accrues to the same larder counter');

  check(countOf(c, 'scrap') === 15, 'countOf reads the larder for a material');
  check(removeQty(c, 'scrap', 6) === true && c.larder.scrap === 9, 'removeQty consumes from the larder');
  check(removeQty(c, 'scrap', 100) === false && c.larder.scrap === 9, 'removeQty fails (unchanged) when the larder is short');
  check(removeQty(c, 'scrap', 9) === true && c.larder.scrap === undefined, 'draining a material deletes its larder key');

  // parcel still occupies the bag (quest delivery item)
  addItem(c, { b: 'parcel', q: 1, s: 1 });
  check(c.inv.some((s) => s && s.b === 'parcel'), 'a parcel still lands in the bag, not the larder');
}

// --- Phase A: craft consumes FROM the larder --------------------------------------------------
console.log('LARDER: craft draws reagents from the larder');
{
  const p = await mkPlayer('Smithy');
  const c = p.char;
  c.profs.picked = ['nutsmith'];
  c.profs.xp.nutsmith = 100000; // maxed prof level so recipe gates pass
  addItem(c, { b: 'scrap', q: 5, s: 1 }); // twig sword costs 5 scrap
  check(c.larder.scrap === 5, 'stocked 5 scrap in the larder');
  check(game.craft(p, 'nutsmith', 'twig') === true, 'crafted a Twig Sword from larder scrap');
  check((c.larder.scrap || 0) === 0, 'the 5 scrap were consumed from the larder');
  check(c.inv.some((s) => s && s.b === 'twigSword'), 'the crafted sword landed in the bag');
}

// --- Phase B: Cheek Pouch upgrade (bagSlots + inv length + cheeks + cap) ----------------------
console.log('CHEEKS: pouch upgrade grows the bag');
{
  const p = await mkPlayer('Chomper');
  const c = p.char;
  c.profs.picked = ['nutsmith'];
  c.profs.xp.nutsmith = 100000;
  c.acorns = 1000;
  const cheeks0 = c.look.cheeks;
  // fill the pack completely so we can prove new slots become usable
  for (let i = 0; i < c.inv.length; i++) c.inv[i] = { b: 'twigSword', r: 0, s: i + 1 };
  check(c.bagSlots === BAG_SLOTS_DEFAULT && c.inv.length === BAG_SLOTS_DEFAULT, 'starts at the 20-slot base');
  check(addItem(c, { b: 'leafCap', r: 0, s: 9 }) === false, 'a full 20-slot bag rejects another item');

  addItem(c, { b: 'fiber', q: 8, s: 1 });
  addItem(c, { b: 'sapGlob', q: 4, s: 1 });
  check(game.craft(p, 'nutsmith', 'cheekpouch') === true, 'crafted a Cheek Pouch');
  check(c.bagSlots === 24 && c.inv.length === 24, 'bagSlots and inv length both grew by 4 (20 → 24)');
  // CHEEK CARGO: the upgrade no longer puffs look.cheeks as a craft reward. `cheeks` is DERIVED
  // from pack fullness now (shared/cheekcargo.js), so a manual notch here would be stomped by the
  // very next refresh — or, with the effect toggled off, would strand the face off its resting
  // value. The bigger pouch expresses itself honestly instead: this same 20-item haul filled the
  // old pack to the brim (the stuffed top level) and now fills only 20/24 of it, one level down.
  check(c.look.cheeks === cheeks0, 'the pouch upgrade leaves look.cheeks alone (cargo-derived, not a craft reward)');
  check(cheekTargetFor(c) < cheekValueForLevel(CHEEK_LEVELS - 1), 'the haul that maxed a 20-slot pack no longer reads as stuffed in a 24-slot one');
  check(addItem(c, { b: 'leafCap', r: 0, s: 9 }) === true && c.inv[20]?.b === 'leafCap', 'the newly-opened slot is usable');

  // drive to the cap and prove it refuses past 36
  for (let t = 0; t < 5; t++) { addItem(c, { b: 'fiber', q: 8, s: 1 }); addItem(c, { b: 'sapGlob', q: 4, s: 1 }); game.craft(p, 'nutsmith', 'cheekpouch'); }
  check(c.bagSlots === BAG_SLOTS_MAX && c.inv.length === BAG_SLOTS_MAX, `bagSlots caps at ${BAG_SLOTS_MAX}`);
  addItem(c, { b: 'fiber', q: 8, s: 1 });
  addItem(c, { b: 'sapGlob', q: 4, s: 1 });
  const acornsAtCap = c.acorns, fiberAtCap = c.larder.fiber || 0;
  check(game.craft(p, 'nutsmith', 'cheekpouch') === false, 'crafting the pouch at the cap is refused');
  check(c.acorns === acornsAtCap && (c.larder.fiber || 0) === fiberAtCap, 'a refused-at-cap craft consumes nothing (no wasted mats/acorns)');

  // applyPouchUpgrade is idempotent-safe at the cap on its own too
  check(applyPouchUpgrade(c) === false && c.bagSlots === BAG_SLOTS_MAX, 'applyPouchUpgrade returns false at the cap');
}

// --- Persistence: migration sweep + clamps ----------------------------------------------------
console.log('PERSIST: material migration + clamps');
{
  // a pre-wave record: materials sitting in inv/stash, no larder/bagSlots fields
  const rec = {
    name: 'Legacy', level: 3, acorns: 10, xp: 0,
    inv: [{ b: 'scrap', q: 12, r: 0 }, { b: 'twigSword', r: 0, s: 1 }, { b: 'fiber', q: 3, r: 0 }, ...new Array(17).fill(null)],
    stash: [{ b: 'sapGlob', q: 4, r: 0 }, ...new Array(19).fill(null)],
    equip: {}, profs: { picked: [], xp: { forage: 0, tinker: 0, nutsmith: 0 } },
    quests: { active: {}, done: [] },
  };
  persistence.sanitizeChar(rec);
  check(rec.larder.scrap === 12 && rec.larder.fiber === 3 && rec.larder.sapGlob === 4, 'migration swept in-bag + in-stash materials into the larder');
  check(rec.inv.every((s) => !s || s.b !== 'scrap' && s.b !== 'fiber'), 'the swept material slots were emptied from the bag');
  check(rec.inv.some((s) => s && s.b === 'twigSword'), 'non-material gear stays in the bag');
  check(rec.bagSlots === BAG_SLOTS_DEFAULT && rec.inv.length === BAG_SLOTS_DEFAULT, 'absent bagSlots defaults to 20 (inv sized to match)');
  // idempotent: a second pass is a no-op
  const larderSnap = JSON.stringify(rec.larder);
  persistence.sanitizeChar(rec);
  check(JSON.stringify(rec.larder) === larderSnap, 'the migration is idempotent (a second load changes nothing)');

  // clamps: forged bagSlots + a junky larder
  const forged = {
    name: 'Forged', level: 1, acorns: 0, xp: 0, inv: new Array(20).fill(null), stash: new Array(20).fill(null),
    equip: {}, profs: { picked: [], xp: { forage: 0, tinker: 0, nutsmith: 0 } }, quests: { active: {}, done: [] },
    bagSlots: 999,
    larder: { scrap: 50, fiber: -4, redBerry: 9, notAnItem: 3, sapGlob: 9999999999 },
  };
  persistence.sanitizeChar(forged);
  check(forged.bagSlots === BAG_SLOTS_MAX && forged.inv.length === BAG_SLOTS_MAX, 'a forged-high bagSlots clamps to the cap (inv resized)');
  check(forged.larder.scrap === 50, 'a valid larder count is preserved');
  check(forged.larder.fiber === undefined && forged.larder.redBerry === undefined && forged.larder.notAnItem === undefined, 'the larder drops ≤0, non-material and unknown keys');
  check(forged.larder.sapGlob === 1_000_000, 'a huge larder count clamps to the corruption ceiling');

  const low = { name: 'Low', level: 1, acorns: 0, xp: 0, inv: new Array(20).fill(null), stash: new Array(20).fill(null), equip: {}, profs: { picked: [], xp: { forage: 0, tinker: 0, nutsmith: 0 } }, quests: { active: {}, done: [] }, bagSlots: 4 };
  persistence.sanitizeChar(low);
  check(low.bagSlots === BAG_SLOTS_DEFAULT, 'a forged-low bagSlots clamps up to the 20 base');
  check(clampBagSlots(28) === 28 && clampBagSlots('nope') === BAG_SLOTS_DEFAULT, 'clampBagSlots keeps a legal value, floors garbage to the base');
}

console.log(`\n${passed} passed, ${failed} failed`);
console.log(failed === 0 ? 'BAGS PASS' : 'BAGS FAIL');
process.exit(failed === 0 ? 0 : 1);
