// Professions: Foraging (gather nodes in dungeons), Tinkering (charms),
// Nutsmithing (weapons/armor + salvage). Pick any 2. Max level 30 (MAX_PROF_LEVEL below): the
// journeyman band is 1-20 and the master-gated mastery band is 21-30, extended to the frontier so
// crafting stays a real gearing path through the top gear band (P6a-fix, SECOND TOWN P1).

import { S, sendTo, broadcastZone, nid, round2, sameLayer } from './state.js';
import { markDirty } from './persistence.js';
import { addItem, removeQty, countOf, rollGear, applyPouchUpgrade } from './loot.js';
import { RARITIES, BASES, clampBagSlots, BAG_SLOTS_MAX } from '../shared/items.js';
import { onGain } from './quests.js';
import { isTreeSquirrel } from './treeform.js'; // THE TREE CALLING: the pouch's name and toasts follow the form (plan §2.7)

export const PROFS = ['forage', 'tinker', 'nutsmith'];
export const PROF_NAMES = { forage: 'Foraging', tinker: 'Tinkering', nutsmith: 'Nutsmithing' };
// SECOND TOWN P1 — the MASTERY BAND. The absolute ceiling is now 30 (was 20). The first 20
// levels (the JOURNEYMAN band) are open to everyone exactly as before; levels 21–30 (the
// MASTERY band) are gated behind the Master's Introduction quest at the Boughmarket — until a
// character earns the 'mastery' unlock (char.unlocks, granted by quests.js), profLevel/
// profProgress clamp at MASTERY_GATE (20) no matter how much prof XP they've banked. This keeps
// the mastery band strictly endgame and never retro-buffs existing characters. The 21–30 band
// unlocks NO new item tiers in P1 — the existing top-band recipes simply extend into it (the
// master-gated Masterwork recipes below), reusing today's T6 bases. ACT IV CASHED THAT IN: the T7
// bases this header called "P2" now exist (shared/items.js, act-scaling §3.3), so the mastery band
// ALSO carries master-gated T7 recipes at lv 26-30 and crafting stays a real gearing path across
// the new 45-60 band instead of stopping a rung below the gear the act drops.
export const MAX_PROF_LEVEL = 30;
export const MASTERY_GATE = 20; // the journeyman ceiling before the Master's Introduction unlock

// The mastery unlock rides char.unlocks (the same flat-string-key array main10's 'burrowdash'
// uses — already persisted + sanitized by persistence.sanitizeChar, so no new field is needed).
export function hasMastery(char) {
  return Array.isArray(char?.unlocks) && char.unlocks.includes('mastery');
}

// profLevel/profProgress take the character's mastery state so the cap can lift from 20→30 only
// for a master. Callers that don't have a char handy (pure XP → level, e.g. tests) pass the
// boolean directly; it defaults to the journeyman ceiling (safe/backwards-compatible).
export function profLevel(xp, mastered = false) {
  const cap = mastered ? MAX_PROF_LEVEL : MASTERY_GATE;
  let lv = 1;
  while (lv < cap && xp >= profNext(lv)) {
    xp -= profNext(lv);
    lv++;
  }
  return lv;
}
// The XP-to-next-level curve already extends naturally across the mastery band (it's a pure
// function of lv), so raising the cap is all the "extend the profNext curve" the band needs —
// profNext(20..29) just yields progressively steeper mastery-band costs.
export function profNext(lv) {
  return Math.floor(50 * Math.pow(lv, 1.3));
}
export function profProgress(xp, mastered = false) {
  const cap = mastered ? MAX_PROF_LEVEL : MASTERY_GATE;
  let lv = 1;
  while (lv < cap && xp >= profNext(lv)) {
    xp -= profNext(lv);
    lv++;
  }
  return { lv, into: xp, next: lv >= cap ? 0 : profNext(lv) };
}

export function hasProf(char, prof) {
  return char.profs.picked.includes(prof);
}

export function grantStarterProf(p, prof = 'forage') {
  const char = p.char;
  if (!PROFS.includes(prof)) return false;
  if (!char.profs || !Array.isArray(char.profs.picked)) return false;
  if (char.profs.picked.length) return false; // already has a trade — never overwrite (veterans, re-runs)
  char.profs.picked.push(prof);
  char.profs.auto = prof;
  markDirty();
  syncProfs(p);
  sendTo(p.id, { t: 'toast', msg: `${PROF_NAMES[prof]} is yours. Swap it in the professions tab.` });
  return true;
}

export function starterSwappable(char) {
  const auto = char?.profs?.auto;
  if (!auto || !PROFS.includes(auto)) return false;
  if (!char.profs.picked.includes(auto)) return false; // already traded away
  return !(char.profs.xp?.[auto] > 0);
}

export function pickProf(p, prof) {
  const char = p.char;
  if (!PROFS.includes(prof)) return false;
  if (char.profs.picked.includes(prof)) return false;
  if (char.profs.picked.length >= 2) {
    if (starterSwappable(char) && char.profs.auto !== prof) {
      const gone = char.profs.auto;
      char.profs.picked = char.profs.picked.filter((k) => k !== gone);
      char.profs.auto = null;
      char.profs.picked.push(prof);
      markDirty();
      syncProfs(p);
      sendTo(p.id, { t: 'toast', msg: `Traded ${PROF_NAMES[gone]} for ${PROF_NAMES[prof]}.` });
      return true;
    }
    sendTo(p.id, { t: 'toast', msg: 'A sqwirl only has two paws free. 2 professions max.' });
    return false;
  }
  char.profs.picked.push(prof);
  markDirty();
  syncProfs(p);
  sendTo(p.id, { t: 'toast', msg: `You took up ${PROF_NAMES[prof]}!` });
  return true;
}

export function grantProfXp(p, prof, xp) {
  const char = p.char;
  if (!hasProf(char, prof)) return;
  const mastered = hasMastery(char);
  const before = profLevel(char.profs.xp[prof], mastered);
  char.profs.xp[prof] += xp;
  const after = profLevel(char.profs.xp[prof], mastered);
  if (after > before) {
    sendTo(p.id, { t: 'toast', msg: `${PROF_NAMES[prof]} level ${after}!` });
  }
  markDirty();
  syncProfs(p);
}

export function syncProfs(p) {
  const xp = p.char.profs.xp;
  const mastered = hasMastery(p.char);
  sendTo(p.id, {
    t: 'prof',
    picked: p.char.profs.picked,
    levels: Object.fromEntries(PROFS.map((k) => [k, profProgress(xp[k], mastered)])),
    swap: starterSwappable(p.char) ? p.char.profs.auto : null,
  });
}

// ---------------------------------------------------------------------------
// Forage nodes
// ---------------------------------------------------------------------------

export const NODE_TYPES = {
  berrybush: { name: 'Berry Bush', gives: [{ b: 'redBerry', q: [1, 2] }], xp: 5, respawnMs: 45000 },
  mushroom: { name: 'Toadstool Ring', gives: [{ b: 'toadstoolNibble', q: [1, 1] }, { b: 'fiber', q: [0, 1] }], xp: 6, respawnMs: 60000 },
  sapnode: { name: 'Weeping Sap', gives: [{ b: 'sapGlob', q: [1, 2] }, { b: 'spruceSap', q: [0, 1] }], xp: 8, respawnMs: 75000 },
};

// Berry bushes yield a stronger berry the deeper the zone (heal scales with the
// tougher enemies + bigger HP pools there). Bushes look alike; the fruit differs.
export const BERRY_BY_ZONE = { // exported for test/questcompass.mjs (which bushes give a Red Berry)
  meadow: 'redBerry', cellar: 'redBerry',
  warren: 'brambleBerry', roots: 'emberBerry', canopy: 'moonBerry',
  hollowdeep: 'moonBerry', // P6a-fix: the Deep's band consumable (≈30% of the band's maxHp)
  // WP-4B/4C: neither Act II zone past the Deep gets its own berry tier — §2.6 doesn't
  // call for a 5th tier, so both keep riding moonBerry (WP-4E's T5/T6 pass covers gear,
  // not consumables; reusing moonBerry is the plan's recommended default over inventing
  // a new base here).
  rotheart: 'moonBerry', sunlessroot: 'moonBerry',
  boughmarket: 'moonBerry', // SECOND TOWN P1: the canopy town's berry stalls yield the endgame tier
  summithold: 'moonBerry',  // P13-2 WP-3E: town three shares the market's L33+ band — same tier, no new base
  // ACT IV — THE SHADE. Also moonBerry, and for the reason the WP-4B/4C note above already gives:
  // this wave adds a gear tier, not a consumable tier. The balance sheet's `bestHeal` stays 80 for
  // all three zones because the honeycomb is still the band's best instant heal, and inventing a
  // fourth berry here would move a number the three new boss rows are already tuned against.
  shadegate: 'moonBerry', coldmarrow: 'moonBerry', watchthrone: 'moonBerry',
};

export function makeNode(type, x, z) {
  return { id: nid(), type, x: round2(x), z: round2(z), active: true, respawnAt: 0 };
}

export function publicNode(n) {
  // `elev` (tree world v2, F32; additive): the layer the node grows on, so a client draws a berry
  // bush up a tree in the tree. Sent only off the ground, so a ground node's frame is unchanged.
  const out = { id: n.id, type: n.type, x: n.x, z: n.z, active: n.active };
  if (n.home && Number.isFinite(n.home.elev) && n.elev) out.elev = n.elev;
  return out;
}

export function gatherNode(p, zone, node) {
  if (!node.active) return false;
  const tutorialWaived = zone.id === 'firsthollow' && !p.char.tutorialDone;
  if (!hasProf(p.char, 'forage') && !tutorialWaived) {
    sendTo(p.id, { t: 'toast', msg: 'You need the Foraging profession to gather this.' });
    return false;
  }
  if (Math.hypot(p.x - node.x, p.z - node.z) > 2.5) return false;
  if (Math.abs((p.elev || 0) - (node.elev || 0)) >= 2) return false; // same layer only
  const def = NODE_TYPES[node.type];
  node.active = false;
  node.respawnAt = Date.now() + zone.respawnDelay(node.x, node.z, def.respawnMs);
  for (const g of def.gives) {
    // berry bushes give the zone's berry tier; everything else as defined
    const b = (node.type === 'berrybush' && g.b === 'redBerry' && BERRY_BY_ZONE[zone.id]) ? BERRY_BY_ZONE[zone.id] : g.b;
    const q = g.q[0] + Math.floor(Math.random() * (g.q[1] - g.q[0] + 1));
    if (q > 0 && addItem(p.char, { b, q, s: 1 })) {
      sendTo(p.id, { t: 'toast', msg: `+${q} ${BASES[b].name}` });
      onGain(p, b, q);
      // CHEEK CARGO audit: gathering was the one inventory settle that never pushed an `inv`
      // message — the toast said "+3 Red Berry" while the pack grid (and the Larder ledger) stayed
      // stale until some unrelated action refreshed them. Flag it for the tick's coalesced sendInv,
      // which is also the cargo choke point, so a foraged haul fills the cheeks like any other.
      p.syncNeeded = true;
    }
  }
  grantProfXp(p, 'forage', def.xp);
  broadcastZone(zone.id, { t: 'ev', k: 'node', id: node.id, active: false });
  return true;
}

// ---------------------------------------------------------------------------
// Crafting recipes
// ---------------------------------------------------------------------------

// result: fixed item or { gearSlotTier: [slot...], rarity }
// Tinkering combines drops + acorns (GDD 3.8) — the acorn cost is also an
// economy sink (GDD 5).
export const RECIPES = {
  tinker: [
    { id: 'tuft', name: 'Tuft Charm', lv: 1, mats: { fiber: 4, shinyButton: 1 }, acorns: 15, result: { b: 'tuftCharm', r: 1 } },
    { id: 'sap', name: 'Sap Charm', lv: 2, mats: { sapGlob: 3, fiber: 2 }, acorns: 20, result: { b: 'sapCharm', r: 1 } },
    { id: 'berry', name: 'Berry Charm', lv: 4, mats: { fiber: 6, shinyButton: 2 }, acorns: 40, result: { b: 'berryCharm', r: 2 } },
    { id: 'heroiccharm', name: 'Heroic Charm (random)', lv: 7, mats: { fiber: 10, shinyButton: 4, sapGlob: 4 }, acorns: 100, result: { randomCharm: true, r: 3 } },
    // P6a-fix: T5 charm gated on Hollow Deep mats (sapGlob/shinyButton/fiber all drop there).
    { id: 'lunar', name: 'Lunar Charm', lv: 13, mats: { fiber: 14, shinyButton: 6, sapGlob: 8 }, acorns: 200, result: { b: 'lunarCharm', r: 2 } },
    // WP-4E: first T6 charm, gated on Sunless Root's band — mirrors 'lunar' one step up the ladder.
    { id: 'heartroot', name: 'Heartroot Charm', lv: 18, mats: { fiber: 20, shinyButton: 10, sapGlob: 14 }, acorns: 320, result: { b: 'heartrootCharm', r: 2 } },
    // SECOND TOWN P1 — MASTERWORK (master-gated) recipes. Taught ONLY at the Boughmarket master
    // trainers (STATION_DEFS master:true), and craftable only once the mastery band (lv>20) is
    // unlocked. These add NO new item base (T7 is P2): they extend the existing top-band recipe
    // into the mastery band, forging today's T6 charm to a higher rarity (r:2 → r:3/epic) — the
    // reward is masterwork QUALITY of a known item, not a new tier. So balance-coverage stays green.
    { id: 'masterheartroot', name: 'Masterwork Heartroot Charm', lv: 25, master: true, mats: { fiber: 30, shinyButton: 16, sapGlob: 22 }, acorns: 520, result: { b: 'heartrootCharm', r: 3 } },
    { id: 'granderiddle', name: "Master's Riddle Charm (random)", lv: 30, master: true, mats: { fiber: 40, shinyButton: 22, sapGlob: 30 }, acorns: 720, result: { randomCharm: true, r: 3 } },
    // ACT IV / THE SHADE: the first T7 recipe. Unlike the Masterwork rows above (which forge a known
    // T6 base to a higher rarity), this one forges a genuinely new base, so it sits at the top of
    // the mastery band and costs accordingly. r:2 (Fine), not r:3: a T7 Fine is already 165 DPS.
    { id: 'shadeheart', name: 'Shadeheart Charm', lv: 28, master: true, mats: { fiber: 48, shinyButton: 26, sapGlob: 36 }, acorns: 880, result: { b: 'shadeheartCharm', r: 2 } },
  ],
  nutsmith: [
    { id: 'twig', name: 'Twig Sword', lv: 1, mats: { scrap: 5 }, result: { b: 'twigSword', r: 0 } },
    { id: 'vest', name: 'Bark Vest', lv: 2, mats: { scrap: 6 }, result: { b: 'barkVest', r: 0 } },
    { id: 'mace', name: 'Acorn Mace', lv: 3, mats: { scrap: 10, sapGlob: 2 }, result: { b: 'acornMace', r: 1 } },
    // CHEEKS (bags wave): the Cheek Pouch bag-size upgrade. A repeatable recipe — each craft grows
    // bagSlots by BAG_SLOTS_STEP (+4) up to BAG_SLOTS_MAX (36), so it's craftable up to 4 times. Gated
    // on nutsmith lv3 + larder reagents + an acorn sink (economy). `result.pouchUpgrade` is handled
    // specially in craft() (no item is produced — it calls applyPouchUpgrade). At the cap it refunds
    // and toasts rather than consuming. The mats stay flat per craft (the escalating cost is simply
    // needing to forage the reagents four times over).
    { id: 'cheekpouch', name: 'Cheek Pouch (+4 bag slots)', lv: 3, mats: { fiber: 8, sapGlob: 4 }, acorns: 50, result: { pouchUpgrade: true } },
    { id: 'helm', name: 'Nutshell Helm', lv: 4, mats: { scrap: 12, sapGlob: 3 }, result: { b: 'nutshellHelm', r: 1 } },
    { id: 'fineweap', name: 'Fine Weapon (random)', lv: 6, mats: { scrap: 20, sapGlob: 4 }, result: { randomWeapon: true, r: 2 } },
    { id: 'plate', name: 'Nutshell Plate', lv: 7, mats: { scrap: 24, sapGlob: 5 }, result: { b: 'nutshellPlate', r: 2 } },
    { id: 'flail', name: 'Pinecone Flail', lv: 9, mats: { scrap: 30, sapGlob: 6, shinyButton: 2 }, result: { b: 'pineconeFlail', r: 2 } },
    // P6a-fix: T4 armor (fills the hole) + a T5 weapon, gated on Hollow Deep drops. Crafting is a
    // real alternate gearing path for the frontier band (master plan §2.5).
    { id: 'oakenhelm', name: 'Oaken Helm', lv: 11, mats: { scrap: 30, sapGlob: 6, shinyButton: 3 }, result: { b: 'oakenHelm', r: 2 } },
    { id: 'oakenplate', name: 'Oaken Plate', lv: 12, mats: { scrap: 36, sapGlob: 8, shinyButton: 4 }, result: { b: 'oakenPlate', r: 2 } },
    { id: 'moonpiercer', name: 'Moonpiercer', lv: 14, mats: { scrap: 45, sapGlob: 10, shinyButton: 6, fiber: 8 }, acorns: 250, result: { b: 'moonpiercer', r: 2 } },
    // WP-4E: T5 armor recipes gated on Rotheart's band, filling the same craft-recipe hole for
    // moonscaleHood/moonscaleMantle that oakenHelm/oakenPlate filled for T4 (PB-4/P6a-fix pattern) —
    // these T5 bases already dropped from Hollow Deep/Moon-Owl but had no craft path until now.
    { id: 'moonscalehood', name: 'Moonscale Hood', lv: 15, mats: { scrap: 50, sapGlob: 12, shinyButton: 7 }, acorns: 260, result: { b: 'moonscaleHood', r: 2 } },
    { id: 'moonscalemantle', name: 'Moonscale Mantle', lv: 16, mats: { scrap: 60, sapGlob: 15, shinyButton: 9, fiber: 10 }, acorns: 280, result: { b: 'moonscaleMantle', r: 2 } },
    // WP-4E: first T6 recipes, gated on Sunless Root's band — the frontier's new alternate gearing
    // path (master plan §2.5), one step past the T5 band above.
    { id: 'rootpiercer', name: 'Rootpiercer', lv: 17, mats: { scrap: 70, sapGlob: 18, shinyButton: 10, fiber: 12 }, acorns: 340, result: { b: 'rootpiercer', r: 2 } },
    { id: 'rootscalehood', name: 'Rootscale Hood', lv: 19, mats: { scrap: 75, sapGlob: 20, shinyButton: 12 }, acorns: 360, result: { b: 'rootscaleHood', r: 2 } },
    { id: 'rootscalemantle', name: 'Rootscale Mantle', lv: 20, mats: { scrap: 85, sapGlob: 24, shinyButton: 14, fiber: 16 }, acorns: 400, result: { b: 'rootscaleMantle', r: 2 } },
    // SECOND TOWN P1 — MASTERWORK (master-gated) recipes: the existing T6 weapon/armor recipes
    // extended into the mastery band (lv>20, taught at the Boughmarket's Master Nutsmith), forging
    // today's T6 bases to a higher rarity (r:2 → r:3/epic). No new base (T7 is P2) — masterwork
    // QUALITY, not a new tier — so the balance ladder + balance-coverage need no change.
    { id: 'masterrootpiercer', name: 'Masterwork Rootpiercer', lv: 24, master: true, mats: { scrap: 110, sapGlob: 30, shinyButton: 18, fiber: 20 }, acorns: 560, result: { b: 'rootpiercer', r: 3 } },
    { id: 'masterrootscalemantle', name: 'Masterwork Rootscale Mantle', lv: 30, master: true, mats: { scrap: 140, sapGlob: 40, shinyButton: 24, fiber: 28 }, acorns: 760, result: { b: 'rootscaleMantle', r: 3 } },
    // ACT IV / THE SHADE — the T7 rung's craft path, master-gated at the top of the mastery band.
    // These forge NEW bases rather than re-forging a known one to epic, which is why they sit at
    // 26/27/29 above every T6 Masterwork row and why they all land at r:2 (Fine): a T7 Fine loadout
    // is 165.7 DPS and 787 eHP, which is the band Act IV's mobs are statted against. Crafting is
    // meant to be the alternate path INTO the band, not a shortcut past the gear it drops.
    { id: 'shadepiercer', name: 'Shadepiercer', lv: 26, master: true, mats: { scrap: 130, sapGlob: 34, shinyButton: 20, fiber: 24 }, acorns: 820, result: { b: 'shadepiercer', r: 2 } },
    { id: 'shadescalehood', name: 'Shadescale Hood', lv: 27, master: true, mats: { scrap: 140, sapGlob: 38, shinyButton: 22 }, acorns: 860, result: { b: 'shadescaleHood', r: 2 } },
    { id: 'shadescalemantle', name: 'Shadescale Mantle', lv: 29, master: true, mats: { scrap: 165, sapGlob: 46, shinyButton: 28, fiber: 32 }, acorns: 980, result: { b: 'shadescaleMantle', r: 2 } },
  ],
};

// THE TREE CALLING (plan §2.7): the Cheek Pouch keeps its id, its recipe and its effect for
// everyone; only its NAME follows the form. A tree squirrel carries one nut in its teeth rather
// than stuffing its cheeks, so for one the same stitch-up is a "Pack Pouch". The craft window's
// recipe list is the one place a recipe's name reaches the player (game.js handleInteract).
export const TREE_POUCH_NAME = 'Pack Pouch (+4 bag slots)';
export function recipeName(recipe, char) {
  return recipe && recipe.result && recipe.result.pouchUpgrade && isTreeSquirrel(char) ? TREE_POUCH_NAME : recipe.name;
}

const SALVAGE_SCRAP = [3, 6, 12, 24, 50]; // by rarity

// ── YOU HAVE TO BE AT THE BENCH ──────────────────────────────────────────────────────────
// The bench window is opened by handleInteract, which checks range (4 units) and layer — and
// that was the ONLY check in the whole path. Nothing re-asked it when a recipe was submitted, so
// the window stayed open and live after you walked away, and a player could craft the length of
// the zone from a bench they could not see. Exactly the hole `nearAnyShop` closes for selling:
// game.js gates handleSell on proximity rather than trusting that the shop window implies it,
// because the WINDOW is client state and a submit is a wire message anyone can repeat.
//
// So this is that check, for stations, and it asks three things rather than one:
//   · KIND and PROF. A Tinker Bench is not a Nutsmith Anvil. The craft submit carries `prof` and
//     no npcId (see ui.js's craft window), so the server cannot be told which bench and must
//     look for one itself — which is the stricter reading anyway.
//   · RANGE. 5 units, the same figure `nearAnyShop` uses, deliberately one unit looser than
//     handleInteract's 4: a player who shuffles half a step while reading the window has not
//     left the bench, and a gate that fires inside the range that opened it reads as a bug.
//   · LAYER. A bench on the deck above you is not your bench.
//
// Returns the two facts a caller needs, because a MASTER bench is a different station from an
// ordinary one and the answer "is one of them a master's?" cannot be recovered from a boolean.
const CRAFT_RANGE = 5;
export function craftStationsNear(p, prof) {
  const zone = S.zones.get(p.zone);
  let any = false, master = false;
  for (const n of zone?.npcs || []) {
    if (n.def.kind !== 'craft' || n.def.prof !== prof) continue;
    if (!sameLayer(p.elev, n.elev)) continue;
    if (Math.hypot(n.x - p.x, n.z - p.z) >= CRAFT_RANGE) continue;
    any = true;
    if (n.def.master) master = true; // and keep looking: the Boughmarket stands both kinds together
  }
  return { any, master };
}

export function craft(p, prof, recipeId) {
  const char = p.char;
  if (!hasProf(char, prof)) {
    sendTo(p.id, { t: 'toast', msg: `You don't know ${PROF_NAMES[prof] || prof}.` });
    return false;
  }
  const recipe = (RECIPES[prof] || []).find((r) => r.id === recipeId);
  if (!recipe) return false;
  // THE BENCH, asked before anything is spent and before any other reason is given: standing in
  // the wrong place is the most useful thing to be told, and the least confusing.
  const at = craftStationsNear(p, prof);
  if (!at.any) {
    sendTo(p.id, { t: 'toast', msg: `You need to be at a ${PROF_NAMES[prof] || prof} station.` });
    return false;
  }
  // SECOND TOWN P1: a Masterwork (master:true) recipe needs the mastery band unlocked (the
  // Master's Introduction). The level gate below already blocks it implicitly — its lv>20 is
  // unreachable without the unlock — but this gives a clear reason instead of a generic
  // "requires level 25" and defends the path even if a recipe's lv were ever set ≤20.
  const mastered = hasMastery(char);
  if (recipe.master && !mastered) {
    sendTo(p.id, { t: 'toast', msg: "You must earn a Master's Introduction at the Boughmarket first." });
    return false;
  }
  // …and at a MASTER'S bench. The same SECOND TOWN P1 rule, the other half of it: the craft
  // window already filters the recipe list by `def.master`, so an ordinary bench never OFFERS a
  // Masterwork recipe — but the filter is client-side presentation and this is the wire, so a
  // mastered character could forge Masterwork at the Drey's bench and the master gate the design
  // calls "exclusive to the Boughmarket masters" held only as long as nobody tried.
  if (recipe.master && !at.master) {
    sendTo(p.id, { t: 'toast', msg: 'Masterwork is forged at a master\u2019s bench.' });
    return false;
  }
  if (profLevel(char.profs.xp[prof], mastered) < recipe.lv) {
    sendTo(p.id, { t: 'toast', msg: `Requires ${PROF_NAMES[prof]} level ${recipe.lv}.` });
    return false;
  }
  for (const [mat, q] of Object.entries(recipe.mats)) {
    if (countOf(char, mat) < q) {
      sendTo(p.id, { t: 'toast', msg: `Missing materials: ${q}x ${BASES[mat].name}.` });
      return false;
    }
  }
  if (recipe.acorns && char.acorns < recipe.acorns) {
    sendTo(p.id, { t: 'toast', msg: `This recipe also needs ${recipe.acorns} acorns.` });
    return false;
  }
  // CHEEKS: refuse the pouch upgrade at the cap BEFORE consuming anything (no wasted mats/acorns).
  if (recipe.result.pouchUpgrade && clampBagSlots(char.bagSlots) >= BAG_SLOTS_MAX) {
    sendTo(p.id, { t: 'toast', msg: isTreeSquirrel(char) ? 'Your pack is already as big as it gets!' : 'Your cheeks are already at their fullest!' });
    return false;
  }
  for (const [mat, q] of Object.entries(recipe.mats)) removeQty(char, mat, q);
  if (recipe.acorns) {
    char.acorns -= recipe.acorns;
    p.syncNeeded = true; // tick pushes fresh stats + inventory
  }

  // CHEEKS: the Cheek Pouch produces no item — it grows the bag (+ puffs the cheeks) directly.
  if (recipe.result.pouchUpgrade) {
    applyPouchUpgrade(char); // cap was already checked above; this always succeeds here
    grantProfXp(p, prof, 12);
    // Live-broadcast the cheek-puff to everyone in the zone (reuses the shipped look ev; includes
    // self, so the crafter's own sqwirl updates at once). sendInv (from the craft dispatch) carries
    // the new bagSlots + the resized inv grid.
    broadcastZone(p.zone, { t: 'ev', k: 'look', id: p.id, look: char.look });
    sendTo(p.id, { t: 'toast', msg: `${isTreeSquirrel(char) ? 'Pack Pouch' : 'Cheek Pouch'} stitched. Bag is now ${char.bagSlots} slots!` });
    return true;
  }

  let item;
  if (recipe.result.randomWeapon) {
    item = { ...rollGear(3), r: recipe.result.r };
    while (BASES[item.b].slot !== 'weapon') item = { ...rollGear(3), r: recipe.result.r };
  } else if (recipe.result.randomCharm) {
    const charms = ['tuftCharm', 'sapCharm', 'berryCharm'];
    item = { b: charms[Math.floor(Math.random() * charms.length)], r: recipe.result.r, s: (Math.random() * 0xffffffff) >>> 0 };
  } else {
    item = { ...recipe.result, s: (Math.random() * 0xffffffff) >>> 0 };
  }
  if (!addItem(char, item)) {
    sendTo(p.id, { t: 'toast', msg: 'Your pack is full!' });
    // refund
    for (const [mat, q] of Object.entries(recipe.mats)) addItem(char, { b: mat, q, s: 1 });
    return false;
  }
  grantProfXp(p, prof, 12);
  sendTo(p.id, { t: 'toast', msg: `Crafted: ${recipe.name}!` });
  return true;
}

export function salvage(p, invIndex) {
  const char = p.char;
  if (!hasProf(char, 'nutsmith')) {
    sendTo(p.id, { t: 'toast', msg: 'You need Nutsmithing to salvage gear.' });
    return false;
  }
  const item = char.inv[invIndex];
  if (!item) return false;
  const slot = BASES[item.b]?.slot;
  if (!['weapon', 'head', 'body', 'charm'].includes(slot)) return false;
  const scrap = SALVAGE_SCRAP[item.r || 0];
  char.inv[invIndex] = null;
  addItem(char, { b: 'scrap', q: scrap, s: 1 });
  grantProfXp(p, 'nutsmith', 3);
  sendTo(p.id, { t: 'toast', msg: `Salvaged into ${scrap} scrap.` });
  markDirty();
  return true;
}
