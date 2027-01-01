// Enemy definitions, per-zone populations, AI tick, and boss ability scripts.

import { isWalkableWorld, heightAtWorld, parseDepthsId, parseClimbId, inSafeBubble, segmentInSafeBubble, hasLineOfSight } from '../shared/dungeon.js';
import { canEnemyReach, standHeightAt, onLog } from './reach.js';
const LOG_REACH = 2.4;   // somebody up on a boulder is bitten over its edge: its middle is farther than a mouse's reach
import { stepToward, walkTo } from './walk.js';

// CAN THIS MOB ACTUALLY GET TO THAT SQUIRREL? The old answer here was
// `Math.abs(p.elev - heightAtWorld(e)) < 2` — a bare elevation delta, which let a Field Mouse
// on the ground bite a squirrel standing on a 1.5-unit wooden platform, because 1.5 < 2. The
// answer now comes from the movement graph itself (server/reach.js → shared/dungeon.js
// canMoveTo/resolveHeight): same surface, or a walkable path, or nothing. Used by ALL THREE
// gates below — acquisition, leash, and the bite — so a mob can never acquire, hold, or hit a
// target it could not walk to. See server/reach.js for the cost story (O(1) fast path + memo).
function canReach(zone, e, p) {
  return canEnemyReach(zone.dungeon, e, p);
}
import { S, nid, broadcastZone, sendTo, round2 } from './state.js';
import { rollDrops, dropLoot, rollDepthLoot, rollClimbLoot, rollWardenLoot } from './loot.js';
import { getCharacter, markDirty } from './persistence.js'; // H4/A3: return stolen gear to offline owners
import { BOSS_SIZE, bossPad } from '../shared/bosssize.js';

// Aggro radii are tiered by zone (GDD 3.12): meadow ~5-6, cellar ~9-11,
// warren ~12-14, roots ~14-15, canopy ~16-17, bosses 18-20. `lv` powers the
// grey-mob rule: players 5+ levels above an enemy halve its aggro radius.
export const ENEMY_TYPES = {
  // --- the Drey (safe zone) ---
  dummy: {
    name: 'Training Dummy', lv: 1, hp: 24, dmg: 0, speed: 0, xp: 0, aggro: 0, attackRange: 0, attackMs: 1e9,
    drops: [], training: true,
  },
  // --- meadow (lv 1-3): placid lowbie critters with short tempers and shorter eyesight ---
  fieldmouse: {
    name: 'Field Mouse', lv: 1, hp: 16, dmg: 3, speed: 4.6, xp: 12, aggro: 6, attackRange: 1.4, attackMs: 1100,
    drops: [{ c: 0.05, gear: 1 }, { c: 0.3, base: 'redBerry' }, { c: 0.15, base: 'scrap' }, { c: 0.02, base: 'returnScroll' }],
  },
  dungbeetle: {
    name: 'Dung Beetle', lv: 2, hp: 28, dmg: 5, speed: 2.8, xp: 17, aggro: 5, attackRange: 1.5, attackMs: 1400,
    drops: [{ c: 0.07, gear: 1 }, { c: 0.4, base: 'scrap', q: [1, 2] }, { c: 0.02, base: 'returnScroll' }],
    // WP-5E (#40): its shell shrugs off blades (melee 0.6×) but a SLAM caves it in (2.0×) and leaves
    // it CRACKED — resistances normalized for a short window (crackUnderSlam → e.cracked in damageEnemy),
    // so the lesson reads "pop the shell with a belly-flop, then carve it up."
    vuln: { melee: 0.6, slam: 2.0 }, crackUnderSlam: true,
  },
  // --- cellar (lv 3-6) ---
  rat: {
    name: 'Sewer Rat', lv: 3, hp: 30, dmg: 6, speed: 4.2, xp: 25, aggro: 10, attackRange: 1.7, attackMs: 1100,
    drops: [{ c: 0.08, gear: 1 }, { c: 0.25, base: 'redBerry' }, { c: 0.3, base: 'scrap', q: [1, 2] }, { c: 0.02, base: 'returnScroll' }],
  },
  spider: {
    name: 'Cellar Spider', lv: 5, hp: 70, dmg: 12, speed: 3.4, xp: 60, aggro: 11, attackRange: 1.9, attackMs: 1400,
    drops: [{ c: 0.15, gear: 2 }, { c: 0.3, base: 'hazelnutPaste' }, { c: 0.35, base: 'fiber', q: [1, 2] }, { c: 0.03, base: 'returnScroll' }],
  },
  // --- warren (lv 5-9) ---
  spiderling: {
    name: 'Spiderling', lv: 6, hp: 110, dmg: 14, speed: 5.2, xp: 32, aggro: 12, attackRange: 1.5, attackMs: 900,
    drops: [{ c: 0.06, gear: 2 }, { c: 0.4, base: 'fiber', q: [1, 2] }, { c: 0.15, base: 'redBerry' }, { c: 0.03, base: 'returnScroll' }],
    vuln: { aoe: 1.4 }, // WP-5E: swarm fodder — a tail-sweep / boomerang carves the pack (aoe 1.4×)
  },
  broodspider: {
    name: 'Brood Spider', lv: 7, hp: 130, dmg: 27, speed: 3.6, xp: 95, aggro: 13, attackRange: 2.0, attackMs: 1500,
    drops: [{ c: 0.18, gear: 3 }, { c: 0.45, base: 'fiber', q: [2, 3] }, { c: 0.2, base: 'spruceSap' }, { c: 0.03, base: 'returnScroll' }],
    vuln: { aoe: 1.4 }, // WP-5E: same swarm lesson one notch up (aoe 1.4×)
  },
  bat: {
    name: 'Dusk Bat', lv: 7, hp: 115, dmg: 21, speed: 5.6, xp: 80, aggro: 14, attackRange: 1.6, attackMs: 1000,
    drops: [{ c: 0.1, gear: 3 }, { c: 0.2, base: 'shinyButton' }, { c: 0.2, base: 'toadstoolNibble' }, { c: 0.03, base: 'returnScroll' }],
    vuln: { ranged: 0.6, melee: 1.2 }, // WP-5E: flits away from shots (ranged 0.6×) but is easy meat once cornered (melee 1.2×)
  },
  // --- roots (lv 8-13) ---
  rootling: {
    name: 'Rootling', lv: 9, hp: 160, dmg: 33, speed: 4.0, xp: 135, aggro: 14, attackRange: 1.8, attackMs: 1200,
    drops: [{ c: 0.16, gear: 3 }, { c: 0.4, base: 'sapGlob', q: [1, 2] }, { c: 0.2, base: 'hazelnutPaste' }, { c: 0.04, base: 'returnScroll' }, { c: 0.005, base: 'returnScroll2' }],
  },
  thornbeast: {
    name: 'Thornbeast', lv: 11, hp: 280, dmg: 44, speed: 3.2, xp: 210, aggro: 15, attackRange: 2.2, attackMs: 1600,
    drops: [{ c: 0.22, gear: 4 }, { c: 0.3, base: 'sapGlob', q: [2, 3] }, { c: 0.15, base: 'honeycomb' }, { c: 0.04, base: 'returnScroll' }, { c: 0.005, base: 'returnScroll2' }],
  },
  // --- canopy (lv 12+) ---
  hornet: {
    name: 'Hornet', lv: 12, hp: 230, dmg: 42, speed: 6.0, xp: 265, aggro: 16, attackRange: 1.6, attackMs: 900,
    drops: [{ c: 0.14, gear: 4 }, { c: 0.25, base: 'shinyButton' }, { c: 0.25, base: 'hazelnutPaste' }, { c: 0.04, base: 'returnScroll' }, { c: 0.005, base: 'returnScroll2' }],
  },
  shrike: {
    name: 'Shrike', lv: 13, hp: 330, dmg: 53, speed: 5.0, xp: 340, aggro: 17, attackRange: 1.9, attackMs: 1200,
    drops: [{ c: 0.2, gear: 4 }, { c: 0.3, base: 'shinyButton', q: [1, 2] }, { c: 0.15, base: 'honeycomb' }, { c: 0.04, base: 'returnScroll' }, { c: 0.005, base: 'returnScroll2' }],
  },
  // --- bramblewood (lv 2-5) ---
  thornling: {
    name: 'Thornling', lv: 3, hp: 70, dmg: 9, speed: 4.4, xp: 60, aggro: 12, attackRange: 1.5, attackMs: 1100,
    drops: [{ c: 0.12, gear: 1 }, { c: 0.4, base: 'fiber', q: [1, 2] }, { c: 0.2, base: 'redBerry' }, { c: 0.02, base: 'returnScroll' }],
  },
  // --- bosses ---
  toadking: {
    name: 'Old Warthopper', lv: 4, boss: true, hp: 280, dmg: 12, speed: 3.0, xp: 160, aggro: 10, attackRange: 2.2, attackMs: 1600,
    drops: [{ c: 1, gear: 1, boss: true }, { c: 0.4, base: 'honeycomb' }, { c: 1, base: 'redBerry', q: [2, 4] }, { c: 0.05, base: 'returnScroll2' }, { c: 0.5, set: 'wallow' }],
    respawnMs: 600000,
  },
  bramblewarden: {
    name: 'The Bramble Warden', lv: 5, boss: true, hp: 520, dmg: 16, speed: 3.2, xp: 320, aggro: 14, attackRange: 2.3, attackMs: 1500,
    drops: [{ c: 1, gear: 2, boss: true }, { c: 0.5, base: 'honeycomb' }, { c: 1, base: 'fiber', q: [3, 6] }, { c: 0.05, base: 'returnScroll2' }, { c: 0.5, set: 'brambleward' }],
    respawnMs: 600000,
  },
  ratking: {
    name: 'The Rat King', lv: 6, boss: true, hp: 750, dmg: 20, speed: 3.8, xp: 450, aggro: 18, attackRange: 2.4, attackMs: 1500,
    drops: [{ c: 1, gear: 2, boss: true }, { c: 0.6, base: 'honeycomb' }, { c: 1, base: 'scrap', q: [4, 8] }, { c: 0.05, base: 'returnScroll2' }],
    respawnMs: 600000,
  },
  broodmother: {
    name: 'The Broodmother', lv: 9, boss: true, hp: 1500, dmg: 38, speed: 3.0, xp: 900, aggro: 18, attackRange: 2.6, attackMs: 1700,
    drops: [{ c: 1, gear: 3, boss: true }, { c: 1, base: 'fiber', q: [5, 10] }, { c: 0.5, base: 'shinyButton', q: [1, 2] }, { c: 0.05, base: 'returnScroll2' }, { c: 0.5, set: 'broodsilk' }],
    respawnMs: 600000,
  },
  magpie: {
    name: 'The Magpie', lv: 13, boss: true, hp: 2800, dmg: 46, speed: 4.6, xp: 2200, aggro: 20, attackRange: 2.4, attackMs: 1300,
    drops: [{ c: 1, gear: 4, boss: true }, { c: 1, base: 'shinyButton', q: [3, 6] }, { c: 0.8, base: 'honeycomb', q: [1, 2] }, { c: 0.05, base: 'returnScroll2' }, { c: 0.5, set: 'oakheart' }],
    respawnMs: 600000,
  },
  moonowl: {
    name: 'The Moonowl', lv: 15, boss: true, hp: 4200, dmg: 62, speed: 4.4, xp: 3600, aggro: 20, attackRange: 2.6, attackMs: 1400,
    drops: [{ c: 1, gear: 4, boss: true }, { c: 1, base: 'shinyButton', q: [4, 8] }, { c: 1, base: 'honeycomb', q: [1, 3] }, { c: 0.05, base: 'returnScroll2' }, { c: 0.5, set: 'moonscale' }],
    respawnMs: 600000,
  },
  // --- The Hollow Deep (Act II, L15–21) — statted to the §2.6 balance targets:
  // mob TTK 3–6s vs tier-5 Fine gear, and mobs that can actually kill you.
  rotgrub: {
    name: 'Rotgrub', lv: 16, hp: 300, dmg: 30, speed: 3.6, xp: 300, aggro: 13, attackRange: 1.6, attackMs: 1200,
    drops: [{ c: 0.15, gear: 5 }, { c: 0.25, base: 'sapGlob' }, { c: 0.2, base: 'scrap', q: [1, 2] }, { c: 0.05, base: 'returnScroll' }, { c: 0.01, base: 'returnScroll2' }],
  },
  gloomcrawler: {
    // ambusher: short aggro (it lurks), fast lunge, hits HARD up close — the
    // first regular enemy a geared squirrel must respect. (Full burrow-surface
    // AI is a follow-up; the stat shape carries the ambush feel meanwhile.)
    name: 'Gloom-crawler', lv: 18, hp: 420, dmg: 44, speed: 5.4, xp: 430, aggro: 9, attackRange: 1.8, attackMs: 1000,
    drops: [{ c: 0.18, gear: 5 }, { c: 0.25, base: 'shinyButton' }, { c: 0.3, base: 'fiber', q: [1, 2] }, { c: 0.05, base: 'returnScroll' }, { c: 0.01, base: 'returnScroll2' }],
  },
  gnarl: {
    name: 'The Gnarl', lv: 19, boss: true, hp: 3400, dmg: 42, speed: 2.4, xp: 3000, aggro: 18, attackRange: 2.4, attackMs: 1500,
    drops: [{ c: 1, gear: 5, boss: true }, { c: 1, base: 'sapGlob', q: [4, 8] }, { c: 0.8, base: 'honeycomb', q: [1, 2] }, { c: 0.05, base: 'returnScroll2' }],
    respawnMs: 600000,
  },
  // --- The Rotheart (Act II zone 2, WP-4B, L21-27) — same §2.6 TTK/TTB discipline as the
  // Hollow Deep, one notch harder. `hollowed` is deliberately plain (stock melee-chase, no
  // mechanic) so `blightspawn`'s death-split reads as the zone's signature trick.
  hollowed: {
    name: 'Hollowed', lv: 22, hp: 400, dmg: 36, speed: 3.8, xp: 480, aggro: 14, attackRange: 1.8, attackMs: 1200,
    drops: [{ c: 0.15, gear: 5 }, { c: 0.25, base: 'sapGlob' }, { c: 0.2, base: 'hazelnutPaste' }, { c: 0.05, base: 'returnScroll' }, { c: 0.01, base: 'returnScroll2' }],
  },
  // The Blight-spawn splitter: on its killing blow, onEnemyDeath (below) spawns 1-2
  // blightling adds at ~40% of its own hp/dmg. blightling has no split logic of its own,
  // so this naturally caps at one split generation — no recursive explosion.
  blightspawn: {
    name: 'Blight-spawn', lv: 23, hp: 480, dmg: 38, speed: 3.6, xp: 560, aggro: 13, attackRange: 1.9, attackMs: 1300,
    drops: [{ c: 0.17, gear: 5 }, { c: 0.25, base: 'shinyButton' }, { c: 0.2, base: 'fiber', q: [1, 2] }, { c: 0.05, base: 'returnScroll' }, { c: 0.01, base: 'returnScroll2' }],
  },
  // The split product itself — never placed by POPULATIONS, only spawned by
  // blightspawn's death (or, in the boss fight, heartofhollowing's own summon — see its
  // bossTick branch, an intentional adds-on-adds cascade since its summons ARE blightspawn).
  blightling: {
    name: 'Blightling', lv: 22, hp: 192, dmg: 15, speed: 4.6, xp: 90, aggro: 10, attackRange: 1.4, attackMs: 900,
    drops: [{ c: 0.08, gear: 5 }, { c: 0.15, base: 'scrap', q: [1, 2] }],
  },
  heartofhollowing: {
    name: 'Heart of the Hollowing', lv: 25, boss: true, hp: 4000, dmg: 50, speed: 2.6, xp: 3600, aggro: 18, attackRange: 2.4, attackMs: 1500,
    drops: [{ c: 1, gear: 5, boss: true }, { c: 1, base: 'sapGlob', q: [5, 9] }, { c: 0.8, base: 'honeycomb', q: [1, 3] }, { c: 0.05, base: 'returnScroll2' }],
    respawnMs: 600000,
  },
  // --- The Sunless Root (Act II zone 3, WP-4C, L27-33) — first T6 zone. `gravecap` is the
  // game's first non-boss ranged/AoE mob (see gravecapCast below); `rootwyrm` is the "hits
  // like a truck, no trick" brute that makes the caster's telegraph meaningful by contrast.
  gravecap: {
    name: 'Gravecap', lv: 28, hp: 380, dmg: 60, speed: 2.8, xp: 640, aggro: 16, attackRange: 0.1, attackMs: 2200,
    // attackRange is deliberately tiny — it never falls into the generic melee-attack
    // branch; every hit routes through gravecapCast's telegraph-then-AoE instead.
    drops: [{ c: 0.17, gear: 6 }, { c: 0.25, base: 'honeycomb' }, { c: 0.2, base: 'hazelnutPaste', q: [1, 2] }, { c: 0.06, base: 'returnScroll' }, { c: 0.015, base: 'returnScroll2' }],
  },
  rootwyrm: {
    name: 'Rootwyrm', lv: 30, hp: 650, dmg: 68, speed: 3.0, xp: 760, aggro: 18, attackRange: 2.2, attackMs: 1500,
    drops: [{ c: 0.18, gear: 6 }, { c: 0.25, base: 'sapGlob', q: [1, 2] }, { c: 0.2, base: 'shinyButton' }, { c: 0.06, base: 'returnScroll' }, { c: 0.015, base: 'returnScroll2' }],
  },
  heartrot: {
    name: 'The Heartrot', lv: 31, boss: true, hp: 5200, dmg: 78, speed: 2.6, xp: 5200, aggro: 20, attackRange: 2.6, attackMs: 1600,
    // T6 drops: WP-4E's GEAR_BY_TIER[6] rows shipped, so gear:6 surfaces real T6 bases.
    // BGS-5: as a `boss: true` row this now rolls TWICE, and at tier 6 EXACTLY (rollGear's
    // exactTier, server/loot.js). A T6 chest can still hand you a T2 mossHood; this cannot.
    drops: [{ c: 1, gear: 6, boss: true }, { c: 1, base: 'honeycomb', q: [2, 4] }, { c: 0.8, base: 'sapGlob', q: [6, 10] }, { c: 0.05, base: 'returnScroll2' }, { c: 0.5, set: 'heartroot' }],
    respawnMs: 600000,
  },
  // --- THE ELDERWOOD (W10-B / E8 "Elderwood fauna & the First Drey", L33-40) ------------------
  // Native L33-40 stats (NOT pop.scale) — the ascent's own bestiary, statted to the same §2.6
  // TTK 2-8s / TTB ≥8s bands vs T6 Fine gear the Sunless Root's gravecap/rootwyrm pass. Replaces
  // the spine's placeholder scaled hornet/shrike (server/zones.js POPULATIONS + balance rows).
  //
  // Coilrun — ambush rat-snake of the low boughs (elderwood1/2). `ambush`/`still`: it coils
  // near-motionless (no idle wander) with a SHORT aggro radius, then bursts into a fast lunge
  // once you stray close — the gloom-crawler's "lurk then strike" feel done as a snake, no new
  // AI subsystem (a short aggro + a stillness flag the wander branch reads).
  coilrun: {
    name: 'Coilrun', lv: 34, hp: 480, dmg: 70, speed: 5.4, xp: 640, aggro: 7, attackRange: 1.7, attackMs: 1100,
    ambush: true, still: true,
    drops: [{ c: 0.17, gear: 6 }, { c: 0.25, base: 'sapGlob' }, { c: 0.2, base: 'fiber', q: [1, 2] }, { c: 0.06, base: 'returnScroll' }, { c: 0.015, base: 'returnScroll2' }],
  },
  // Peckwarden — woodpecker trunk-turret (elderwood3, and the crown levels 3-4 per E8). A FIXED
  // perch (speed 0 — it never chases) that hammers at range: like the gravecap it routes every
  // hit through a telegraph-then-strike cast (peckwardenCast below), so its blow is DODGEABLE by
  // stepping off the mark, unlike a melee mob's guaranteed bite. attackRange is deliberately tiny
  // so the generic melee branch can never land — every hit is the cast.
  peckwarden: {
    name: 'Peckwarden', lv: 37, hp: 560, dmg: 90, speed: 0, xp: 860, aggro: 15, attackRange: 0.1, attackMs: 2000,
    perched: true,
    drops: [{ c: 0.18, gear: 6 }, { c: 0.25, base: 'shinyButton' }, { c: 0.2, base: 'honeycomb' }, { c: 0.06, base: 'returnScroll' }, { c: 0.015, base: 'returnScroll2' }],
  },
  // --- THE ELDERWOOD crown bosses (E8) — one gates each MVP tier's ascent via the shipped
  // bossLock; statted to the §2.6 boss-TTK band (25-75s vs T6 Fine). respawn + bossup per the
  // established convention. ---
  // Boss 1 — the Coilmother (elderwood1): a great rat-snake coiled at the ascent knothole. Her
  // signature is the CONSTRICTING RING — a telegraphed ring AROUND her that closes in (get to
  // her centre or clear out), plus a coilrun brood she spills at half health.
  coilmother: {
    name: 'The Coilmother', lv: 34, boss: true, hp: 5000, dmg: 72, speed: 2.8, xp: 5000, aggro: 20, attackRange: 2.6, attackMs: 1600,
    drops: [{ c: 1, gear: 6, boss: true }, { c: 1, base: 'sapGlob', q: [5, 9] }, { c: 0.8, base: 'honeycomb', q: [1, 3] }, { c: 0.05, base: 'returnScroll2' }],
    respawnMs: 600000,
  },
  // Boss 2 — Sable the Trunkstalker (elderwood2): a pine marten, THE climbing boss. Knocked
  // back or on a beat he LATCHES to the trunk (untargetable, like a burrow) and RE-AMBUSHES,
  // pouncing back down onto his quarry from the wall — the climb system weaponized as a boss
  // phase (see sableRelatch below).
  sable: {
    name: 'Sable the Trunkstalker', lv: 36, boss: true, hp: 5600, dmg: 82, speed: 4.8, xp: 5600, aggro: 14, attackRange: 2.4, attackMs: 1400,
    drops: [{ c: 1, gear: 6, boss: true }, { c: 1, base: 'shinyButton', q: [4, 7] }, { c: 0.8, base: 'honeycomb', q: [1, 3] }, { c: 0.05, base: 'returnScroll2' }],
    respawnMs: 600000,
  },
  // Boss 3 — the Waxen Queen (elderwood3): a STATIONARY hive matriarch in the wax tunnels
  // (speed 0, she never chases). She calls WAXBORN adds in waves and paints honey-glow ground
  // marks (telegraphed pools) — the density fight of the MVP capstone.
  waxenqueen: {
    name: 'The Waxen Queen', lv: 38, boss: true, hp: 6400, dmg: 78, speed: 0, xp: 6400, aggro: 22, attackRange: 2.6, attackMs: 1600,
    drops: [{ c: 1, gear: 6, boss: true }, { c: 1, base: 'honeycomb', q: [3, 6] }, { c: 0.8, base: 'sapGlob', q: [4, 8] }, { c: 0.05, base: 'returnScroll2' }],
    respawnMs: 600000,
  },
  // The Waxen Queen's add — never placed by POPULATIONS, only summoned in her fight (like
  // blightling/the ratking's rats). A weak, fast wax-drone the density waves are built from.
  waxborn: {
    name: 'Waxborn', lv: 36, hp: 220, dmg: 32, speed: 4.4, xp: 90, aggro: 12, attackRange: 1.4, attackMs: 900,
    drops: [{ c: 0.08, gear: 6 }, { c: 0.15, base: 'honeycomb', q: [1, 2] }],
  },
  // --- THE CANOPY CROWN bosses (E8, levels 4-5) — the story climax of the ascent. ---
  // Boss 4 — Thornbeak the Impaler (elderwood4): a monstrous shrike king. His signature is the
  // GRAB-AND-DROP — he snatches a squirrel off the thin branches and hurls them through the
  // fall (the fellThrough system as a boss weapon: server-routed, ONE tier down, never up).
  // Engaging him seals the zone (shipped bossLock); the ascent is bossGate-flagged.
  thornbeak: {
    name: 'Thornbeak the Impaler', lv: 39, boss: true, hp: 6800, dmg: 88, speed: 4.6, xp: 6800, aggro: 22, attackRange: 2.4, attackMs: 1400,
    drops: [{ c: 1, gear: 6, boss: true }, { c: 1, base: 'shinyButton', q: [5, 8] }, { c: 0.8, base: 'honeycomb', q: [2, 4] }, { c: 0.06, base: 'returnScroll2' }],
    respawnMs: 600000,
  },
  // Boss 5 — Skyreaver, the Redtail (elderwood5, the Sunthrone): the APEX of the story. An ELITE,
  // NOT a seal (noSeal) — engaging her never locks the summit, so the postcard stays enterable the
  // moment you top out. Dive-sweeps + a talon grab-and-drop off the summit edge (fellThrough →
  // Crownreach). Her death SILENCES the shadow-passes region-wide until she respawns (game.js).
  skyreaver: {
    name: 'Skyreaver, the Redtail', lv: 40, boss: true, noSeal: true, hp: 7600, dmg: 96, speed: 5.4, xp: 8200, aggro: 24, attackRange: 2.6, attackMs: 1300,
    drops: [{ c: 1, gear: 6, boss: true }, { c: 1, base: 'shinyButton', q: [6, 10] }, { c: 1, base: 'honeycomb', q: [2, 5] }, { c: 0.08, base: 'returnScroll2' }],
    respawnMs: 600000,
  },
  // --- THE STONEBOUGH SPUR (E9/E10) — the optional mountain wing, tuned ABOVE Skyreaver (L40+). ---
  // Condor — a huge, slow carrion ELITE that circles the Boneledge (placed elite by POPULATIONS,
  // not boss:true — the Depths-Warden convention: gold nameplate, no zone seal). E9: "drifting
  // shadows that wait rather than hunt" — a short aggro (it lurks on the wind) + a brute's bite.
  condor: {
    name: 'Condor', lv: 41, hp: 900, dmg: 78, speed: 2.6, xp: 1100, aggro: 9, attackRange: 2.2, attackMs: 1500,
    drops: [{ c: 0.2, gear: 6 }, { c: 0.3, base: 'shinyButton', q: [1, 2] }, { c: 0.2, base: 'sapGlob' }, { c: 0.06, base: 'returnScroll' }, { c: 0.02, base: 'returnScroll2' }],
  },
  // ★1 boss — Longshadow, the Ghost of the Scarp (E10): a mountain lion. Silent-ambush design —
  // he stalks the whole level (a `stalk` zone fx), then POUNCES DOWN from the ledges above,
  // telegraphed by his long shadow stretching across the stone. His lunge pushes toward the edges
  // (the grab-and-drop as stakes: hurled off → fellThrough to the Crossing). Gates the Aerie ascent.
  longshadow: {
    name: 'Longshadow, the Ghost of the Scarp', lv: 42, boss: true, hp: 8400, dmg: 104, speed: 5.6, xp: 9000, aggro: 18, attackRange: 2.4, attackMs: 1300,
    drops: [{ c: 1, gear: 6, boss: true }, { c: 1, base: 'shinyButton', q: [6, 10] }, { c: 0.8, base: 'sapGlob', q: [3, 6] }, { c: 0.1, base: 'returnScroll2' }],
    respawnMs: 600000,
  },
  // ★2 SUPERBOSS — Stormcrown, the Golden Eagle (E9): the mountain king even Skyreaver fears. The
  // game's optional apex, tuned ABOVE Skyreaver. Thermal dive-bombs, a wind-buffet screech ring,
  // and the TALON-CARRY escape phase (grab-and-drop off the nest → fellThrough to the Crossing).
  // His death grants the Stormfeather charm + the 'Mountainlord' Specs line (onEnemyDeath).
  stormcrown: {
    name: 'Stormcrown, the Golden Eagle', lv: 44, boss: true, hp: 9000, dmg: 128, speed: 5.8, xp: 13000, aggro: 26, attackRange: 2.8, attackMs: 1300,
    drops: [{ c: 1, gear: 6, boss: true }, { c: 1, base: 'stormfeather' }, { c: 1, base: 'shinyButton', q: [8, 14] }, { c: 0.8, base: 'sapGlob', q: [4, 8] }, { c: 0.12, base: 'returnScroll2' }, { c: 0.5, set: 'stormcrown' }],
    respawnMs: 900000,
  },
  // --- ACT IV: THE SHADE (act-scaling §3.5) — the shaded west of the Stonebough range, L45-60. ---
  // Three new fodder types and three bosses, and the numbers are FITTED, not invented. The shipped
  // curve (rotgrub L16 through condor L41) gives six lines, and every row below is read off them:
  //
  //   fodder  hp = 20*lv - 320    dmg = 2.2*lv    xp = 28*lv
  //   boss    hp = 200*lv         dmg = 2.8*lv    xp = 400*lv - 4000
  //
  // Continuity at the seam, as a check rather than a claim: the condor is L41 at 900/78/1100
  // against a formula 500/90/1148, and Stormcrown is L44 at 9000/128/13000 against 8800/123/13600.
  // The fodder HP line sits deliberately ABOVE the condor's archetype, because the condor is an
  // elite flier with low HP and high mobility; the formula is the ORDINARY-fodder line and an elite
  // should be authored under it, exactly as the condor already is.
  //
  // THREE NEW TYPES, NOT SIX. The shipped pattern reuses a type across a whole region (coilrun
  // appears in four Elderwood tiers, condor in all three Spur zones), so the Shade does the same
  // and REUSES the condor itself at the Shade Gate as the bridge from the Spur. That costs no new
  // Z row and no new enemyName entry, and it is why the Gate feels like the Spur's far side rather
  // than a fresh bestiary dropped on the player at level 45.
  //
  // Every row is verified against the real gate arithmetic at tier 7 Fine (166.3 DPS, 788 eHP, 281
  // armor): mob TTKs land 3.7-5.4s inside the 2-8s band, TTBs 15.4-22.8s against a floor of 8, and
  // the three boss TTKs at 59s, 65s and 72s inside 25-75.
  //
  // Stonewing — flaking stone-grey fliers that nest in the Gate's broken apron and skirmish in
  // pairs. Fast and sharp rather than heavy: the band's opener, and the type that carries all the
  // way through to the Throne so the region reads as one place.
  stonewing: {
    name: 'Stonewing', lv: 47, hp: 620, dmg: 104, speed: 5.0, xp: 1316, aggro: 12, attackRange: 2.0, attackMs: 1400,
    drops: [{ c: 0.2, gear: 7 }, { c: 0.3, base: 'shinyButton', q: [1, 3] }, { c: 0.2, base: 'sapGlob' }, { c: 0.06, base: 'returnScroll' }, { c: 0.02, base: 'returnScroll2' }],
  },
  // Marrowgrub — a slow brute bred in the mountain's hollow bones. The Cold Marrow's weight: worst
  // damage per swing of the three, on the longest cadence, so it punishes standing still.
  marrowgrub: {
    name: 'Marrowgrub', lv: 52, hp: 720, dmg: 114, speed: 2.8, xp: 1456, aggro: 11, attackRange: 1.8, attackMs: 1600,
    drops: [{ c: 0.22, gear: 7 }, { c: 0.35, base: 'shinyButton', q: [1, 3] }, { c: 0.25, base: 'sapGlob', q: [1, 2] }, { c: 0.06, base: 'returnScroll' }, { c: 0.03, base: 'returnScroll2' }],
  },
  // Palewatch — a rooted ranged turret on the Throne's terrace, on the peckwarden's pattern
  // (speed 0 + a tiny attackRange, which is how this table spells "it does not chase, it shoots").
  palewatch: {
    name: 'Palewatch', lv: 57, hp: 820, dmg: 125, speed: 0, xp: 1596, aggro: 16, attackRange: 0.1, attackMs: 2000,
    drops: [{ c: 0.24, gear: 7 }, { c: 0.4, base: 'shinyButton', q: [2, 4] }, { c: 0.25, base: 'sapGlob', q: [1, 3] }, { c: 0.08, base: 'returnScroll' }, { c: 0.03, base: 'returnScroll2' }],
  },
  // ★ Flintmaw — the Shade Gate's keeper, the thing the sun stops at. Gates the way in.
  flintmaw: {
    name: 'Flintmaw', lv: 49, boss: true, hp: 9800, dmg: 137, speed: 5.4, xp: 15600, aggro: 20, attackRange: 2.4, attackMs: 1300,
    drops: [{ c: 1, gear: 7, boss: true }, { c: 1, base: 'shinyButton', q: [8, 12] }, { c: 0.8, base: 'sapGlob', q: [4, 7] }, { c: 0.1, base: 'returnScroll2' }],
    respawnMs: 600000,
  },
  // ★ The Marrowmother — what the mountain has been growing in its own bones. Gates the stair up.
  marrowmother: {
    name: 'The Marrowmother', lv: 54, boss: true, hp: 10800, dmg: 151, speed: 4.6, xp: 17600, aggro: 20, attackRange: 2.6, attackMs: 1300,
    drops: [{ c: 1, gear: 7, boss: true }, { c: 1, base: 'shinyButton', q: [10, 14] }, { c: 0.8, base: 'sapGlob', q: [5, 9] }, { c: 0.12, base: 'returnScroll2' }],
    respawnMs: 600000,
  },
  // ★ GRAVECLAW — the capstone, and the end of the authored content at level 60. Its 72s TTK is
  // deliberately the same fight length the Aerie's Stormcrown is today, fought with one more rung
  // of gear: the capstone should be as long a fight as the old superboss. Its damage is held at
  // 168 rather than pushed higher specifically so a stationary player's TTB stays at 8.3s, which
  // is the mob TTB floor applied to a boss as a design guide even though the gate does not assert
  // it, and which is also what keeps the advisory kill-threat WARN from firing (95 eDPS x 4.5 =
  // 428, far above the band's best instant heal of 80).
  graveclaw: {
    name: 'Graveclaw', lv: 60, boss: true, hp: 12000, dmg: 168, speed: 5.6, xp: 20000, aggro: 26, attackRange: 2.8, attackMs: 1300,
    drops: [{ c: 1, gear: 7, boss: true }, { c: 1, base: 'shinyButton', q: [12, 18] }, { c: 0.8, base: 'sapGlob', q: [6, 10] }, { c: 0.15, base: 'returnScroll2' }, { c: 0.5, set: 'graveclaw' }],
    respawnMs: 900000,
  },
};

// a boss drawn bigger strikes from further out: its reach runs from its hide, not from its middle
for (const type of Object.keys(BOSS_SIZE)) ENEMY_TYPES[type].attackRange = +(ENEMY_TYPES[type].attackRange + bossPad(type)).toFixed(2);

// scale (optional, P7-3 depth scaling): { lv, hpMult, dmgMult, xpMult } → per-entity stat
// overrides that every consumer prefers over the static def (HZ-D). Only the provided keys are
// set, so the `e.X ?? def.X` reads stay honest for un-scaled (static-zone) enemies.
export function makeEnemy(type, x, z, zoneId, scale) {
  const def = ENEMY_TYPES[type];
  const hp = scale?.hpMult ? Math.round(def.hp * scale.hpMult) : def.hp;
  const e = {
    id: nid(),
    type,
    zoneId,
    x, z,
    homeX: x, homeZ: z,
    hp, maxHp: hp,
    dead: false, respawnAt: 0,
    targetId: 0,
    wanderX: x, wanderZ: z, nextWanderAt: 0,
    nextAttackAt: 0,
    // boss state
    phase: 0,
    nextAbilityAt: 0,
    summonsDone: 0,
    enraged: false,
    stolen: [], // magpie: [{ ownerName, slot, item }]
    dmgBy: {}, // PB-7: per-player damage contribution this life (for party boss loot)
    compDmg: 0, // #43: companion damage contribution this life (feeds the sqwarrior damage-share cap)
  };
  if (scale) {
    if (scale.lv !== undefined) e.lv = scale.lv;
    if (scale.dmgMult !== undefined) e.dmg = Math.round(def.dmg * scale.dmgMult);
    if (scale.xpMult !== undefined) e.xp = Math.round((def.xp ?? 0) * scale.xpMult);
    if (scale.speedMult && scale.speedMult !== 1) e.speed = def.speed * scale.speedMult; // frenzied affix
    if (scale.aggroBonus) e.aggro = (def.aggro || 0) + scale.aggroBonus; // gloom affix
  }
  return e;
}

export function publicEnemy(e) {
  const def = ENEMY_TYPES[e.type];
  const out = {
    id: e.id, type: e.type, x: round2(e.x), z: round2(e.z),
    hp: Math.round(e.hp), maxHp: e.maxHp, dead: e.dead, boss: !!def.boss, lv: e.lv ?? def.lv,
    burrowed: !!e.burrowed, // P6a-fix: a submerged gloom-crawler renders hidden + is untargetable
    elite: !!e.elite, // P7-5/WP-2A: Depths Wardens — client renders a gold elite nameplate
  };
  if (e.name) out.name = e.name; // only Wardens (and similarly named specials) carry a display name
  return out;
}

// ELBOW ROOM: attackers used to walk to the same point and stand inside one another. Each one that is
// after somebody is eased round its target, away from its nearest neighbours, never outward, so the pack
// ends up as a ring and nobody loses its place in reach.
const ELBOW_SPEED = 2.4;
// half the width a body really takes up beside another (public/js/creatures.js draws them this big)
const GIRTH = { stonewing: 1.35, magpie: 1.35, thornbeak: 1.6, skyreaver: 1.9, condor: 1.8, stormcrown: 2, shrike: 1, hornet: 0.7, thornbeast: 0.95, broodspider: 0.95, gloomcrawler: 0.9, spider: 0.75, fieldmouse: 0.6, spiderling: 0.6, blightling: 0.55 };
const girth = (e) => (GIRTH[e.type] ?? (ENEMY_TYPES[e.type]?.boss ? 1.3 : 0.7)) + bossPad(e.type);
// A dive or a pounce comes down with its front on the mark, from the side it came from: a body this big standing dead
// on the mark had the sqwirl inside it. Where there is no ground for that, on the mark as before.
export function landOn(zone, e, sx, sz) {
  const dx = e.x - sx, dz = e.z - sz, d = Math.hypot(dx, dz) || 1, off = Math.min(d, bossPad(e.type) ? girth(e) + 0.9 : 0);
  for (const k of [off, off / 2, 0]) {
    const x = sx + dx / d * k, z = sz + dz / d * k;
    if (isWalkableWorld(zone.dungeon, x, z, 0.4) && (!k || hasLineOfSight(zone.dungeon, x, z, sx, sz))) { e.x = x; e.z = z; return; }
  }
}
export function elbowRoom(zone, e, target, d, dt) {
  if (d < 1e-3) { if (ENEMY_TYPES[e.type].boss) moveToward(zone, e, e.x + 1, e.z + 0.3, ELBOW_SPEED, dt); return; }   // exactly on top of you: any way off will do
  // too close for its size: back off a little, never out of its own reach
  const reach = ENEMY_TYPES[e.type].attackRange, near = Math.min(reach - 0.15, girth(e) + (ENEMY_TYPES[e.type].boss ? 1.1 : 0.7));
  if (d < near - 0.1) moveToward(zone, e, e.x + (e.x - target.x) / d, e.z + (e.z - target.z) / d, ELBOW_SPEED * (1 + bossPad(e.type)) * Math.min(1, (near - d) * 2), dt);
  if (ENEMY_TYPES[e.type].boss) return; // a boss holds its ground; the pack makes room for it
  const ux = (e.x - target.x) / d, uz = (e.z - target.z) / d; // out from the target
  let turn = 0;
  for (const o of zone.enemies) {
    if (o === e || o.dead || o.burrowed) continue;
    const dx = e.x - o.x, dz = e.z - o.z;
    const want = girth(e) + girth(o);
    if (Math.abs(dx) > want || Math.abs(dz) > want) continue;
    const gap = Math.hypot(dx, dz);
    if (gap >= want) continue;
    const side = -dx * uz + dz * ux; // which way round is away from it
    turn += (Math.abs(side) > 0.02 ? Math.sign(side) : (e.id > o.id ? 1 : -1)) * (1 - gap / want);
  }
  if (Math.abs(turn) < 0.05) return;
  const s = Math.sign(turn), far = Math.min(1, Math.abs(turn));
  moveToward(zone, e, e.x + (-uz * s - ux * 0.12) * 2, e.z + (ux * s - uz * 0.12) * 2, ELBOW_SPEED * far, dt);
}

function moveToward(zone, e, tx, tz, speed, dt) {
  stepToward(zone.dungeon, e, tx, tz, speed, dt);
}

// ---------------------------------------------------------------------------
// EVADE — the other half of the cross-layer fix, and the half that matters for the economy
// ---------------------------------------------------------------------------
// Stopping mobs from biting up through a floor, on its own, hands players the oldest exploit in
// the genre: stand on the ledge, plink the thing that cannot plink back, farm XP forever. The
// owner asked for that door to be shut in the same change that opens it, so an enemy hit by an
// attacker it CANNOT PATH TO does not stand there soaking it. It EVADES:
//
//   · the blow does not land at all (server/game.js damageEnemy returns before it touches hp —
//     no damage, no aggro stamp, no dmgBy credit, so no XP and no loot can ever come of it),
//   · it drops aggro and walks home under its own steam, and
//   · it regenerates fast, snapping to full the moment it is back on its post.
//
// This is the shape the codebase already uses: the boss leash reset (heal + snap home +
// returnStolen) and the WP-7 safe-bubble leash (wanderX/Z ← home, don't re-roll a wander point)
// are reused verbatim rather than re-invented, so an evading mob behaves like a leashing one.
// No new wire message — the existing `e~` enemy-update carries the healing HP bar, and the
// ABSENCE of a `hit` event is what the client already renders for a blow that did not connect.
export const EVADE_MS = 5000;         // how long an evade runs before it force-completes
const EVADE_REGEN_PER_S = 0.5;        // fraction of maxHp healed per second — out-heals any plink
const EVADE_SYNC_MS = 500;            // how often the healing HP bar is pushed to watchers

// Put `e` into evade. Idempotent: re-hit while evading just refreshes the timer, so a player
// who keeps plinking keeps the mob unfarmable rather than resetting the machinery each blow.
export function startEvade(zone, e, now) {
  if (e.dead) return;
  e.evadeUntil = now + EVADE_MS;
  e.targetId = 0;
  // Reuse the WP-7 walk-home steer so the mob turns for its post instead of loitering under
  // the ledge, and don't let the idle wander re-roll a point that drifts back.
  e.wanderX = e.homeX;
  e.wanderZ = e.homeZ;
  e.nextWanderAt = now + EVADE_MS;
}

// Finish an evade: full heal, and — for a boss — the exact leash reset the target-lost path
// already runs (snap to the lair, hand back everything it stole).
function endEvade(zone, e, def) {
  e.evadeUntil = 0;
  e.hp = e.maxHp;
  if (def.boss) {
    e.x = e.homeX;
    e.z = e.homeZ;
    returnStolen(zone, e);
  }
  broadcastZone(zone.id, { t: 'ev', k: 'e~', e: publicEnemy(e) });
}

// damagePlayer is injected by game.js to avoid a circular import.
let damagePlayer = () => {};
export function setDamagePlayer(fn) {
  damagePlayer = fn;
}

// W10-B/E8: game.js injects handleFellThrough here — the crown/spur bosses' GRAB-AND-DROP routes
// a grabbed player ONE authored tier down through the server-owned fall system (the destination
// is fallTargetOf(zone), never named by anyone, never up). Default no-op keeps enemies.js
// self-contained under isolated unit tests (the grab then just deals its damage instead).
let fallThroughPlayer = () => {};
export function setFallThroughPlayer(fn) {
  fallThroughPlayer = fn;
}

// SQWARRIORS (#43): a hired companion may body-block an enemy melee aimed at its owner.
// companions.js injects this (mirroring setDamagePlayer). Returns true when a companion soaked
// the hit — the enemy's blow then never reaches the player. Default no-op keeps enemies.js
// self-contained when companions.js isn't wired (e.g. an isolated unit test).
let companionIntercept = () => false;
export function setCompanionIntercept(fn) {
  companionIntercept = fn;
}

function playersNear(zone, x, z, r) {
  const groundY = heightAtWorld(zone.dungeon, x, z);
  const out = [];
  for (const pid of zone.players) {
    const p = S.players.get(pid);
    if (p && !p.dead && Math.hypot(p.x - x, p.z - z) <= r &&
        Math.abs((p.elev || 0) - groundY) < 2) {
      out.push(p);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Boss abilities
// ---------------------------------------------------------------------------

// WP-5D/HZ-E: a telegraphed boss hit must PIERCE a player's block — these are the "learn to move"
// checks, and block must never trivialize them. Wrap the enemy as the damage source with a pierce
// marker (a FRESH object per hit — never mutate the shared enemy). Carries id/type/lv so
// damagePlayer's attacker-level + hit-event `by` field resolve exactly as an unwrapped `e` would.
// (A boss's ordinary melee is intentionally NOT wrapped — block is meant to soften those.)
const pierceHit = (e) => ({ id: e.id, type: e.type, lv: e.lv, pierce: true });

function bossTick(zone, e, def, target, now, dt) {
  const hpFrac = e.hp / e.maxHp;

  // shared: enrage at 10%
  if (!e.enraged && hpFrac <= 0.1) {
    e.enraged = true;
    broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: `${def.name} flies into a frenzy!` });
  }

  if (e.type === 'toadking') {
    // puddle slam: a smaller, kinder telegraph for the lowbie zone
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 7000 : 10000);
      const sx = target.x;
      const sz = target.z;
      broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 3, ms: 1500 });
      zone.delayed.push({
        at: now + 1500,
        run: () => {
          for (const p of playersNear(zone, sx, sz, 3)) damagePlayer(p, 14, pierceHit(e)); // toadking puddle slam
        },
      });
    }
  } else if (e.type === 'moonowl') {
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 6000 : 9000);
      if (Math.random() < 0.5) {
        // swoop: dash to the target's position
        const sx = target.x;
        const sz = target.z;
        broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 3, ms: 1100 });
        zone.delayed.push({
          at: now + 1100,
          run: () => {
            landOn(zone, e, sx, sz);
            for (const p of playersNear(zone, sx, sz, 3)) damagePlayer(p, 45, pierceHit(e)); // moonowl swoop
          },
        });
      } else {
        // screech: a ring around the owl itself — get out
        broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(e.x), z: round2(e.z), r: 5.5 + bossPad(e.type), ms: 1400 });
        const ox = e.x;
        const oz = e.z;
        zone.delayed.push({
          at: now + 1400,
          run: () => {
            for (const p of playersNear(zone, ox, oz, 5.5 + bossPad(e.type))) damagePlayer(p, 38, pierceHit(e)); // moonowl screech ring
          },
        });
      }
    }
  } else if (e.type === 'gnarl') {
    // rootspikes: a wide telegraphed ring at the target's feet — the Act II
    // "learn to move" check. Summons a pair of rotgrubs at 50%.
    if (e.summonsDone < 1 && hpFrac <= 0.5) {
      e.summonsDone++;
      for (const a of [0.6, Math.PI + 0.6]) {
        const sx = e.x + Math.cos(a) * 2.4;
        const sz = e.z + Math.sin(a) * 2.4;
        if (isWalkableWorld(zone.dungeon, sx, sz, 0.4)) {
          const add = makeEnemy('rotgrub', sx, sz, zone.id);
          add.temporary = true;
          zone.enemies.push(add);
          broadcastZone(zone.id, { t: 'ev', k: 'e+', e: publicEnemy(add) });
        }
      }
      broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: 'The Gnarl shudders. Grubs spill from its bark!' });
    }
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 6000 : 9000);
      const sx = target.x;
      const sz = target.z;
      broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 3.5, ms: 1400 });
      zone.delayed.push({
        at: now + 1400,
        run: () => {
          for (const p of playersNear(zone, sx, sz, 3.5)) damagePlayer(p, 48, pierceHit(e)); // gnarl rootspikes
        },
      });
    }
  } else if (e.type === 'ratking') {
    // summon adds at 66% / 33%
    const thresholds = [0.66, 0.33];
    if (e.summonsDone < thresholds.length && hpFrac <= thresholds[e.summonsDone]) {
      e.summonsDone++;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const sx = e.x + Math.cos(a) * 2.5;
        const sz = e.z + Math.sin(a) * 2.5;
        if (isWalkableWorld(zone.dungeon, sx, sz, 0.4)) {
          const add = makeEnemy('rat', sx, sz, zone.id);
          add.temporary = true;
          zone.enemies.push(add);
          broadcastZone(zone.id, { t: 'ev', k: 'e+', e: publicEnemy(add) });
        }
      }
      broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: 'The Rat King squeals for his court!' });
    }
    // slam: telegraphed ground ring
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 6000 : 9000);
      const sx = target.x;
      const sz = target.z;
      broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 4, ms: 1300 });
      zone.delayed.push({
        at: now + 1300,
        run: () => {
          for (const p of playersNear(zone, sx, sz, 4)) damagePlayer(p, 30, pierceHit(e)); // ratking slam
        },
      });
    }
  } else if (e.type === 'broodmother') {
    // periodic spiderling brood
    if (now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 8000 : 13000);
      for (let i = 0; i < 3; i++) {
        const a = Math.random() * Math.PI * 2;
        const sx = e.x + Math.cos(a) * 2;
        const sz = e.z + Math.sin(a) * 2;
        if (isWalkableWorld(zone.dungeon, sx, sz, 0.4)) {
          const add = makeEnemy('spiderling', sx, sz, zone.id);
          add.temporary = true;
          zone.enemies.push(add);
          broadcastZone(zone.id, { t: 'ev', k: 'e+', e: publicEnemy(add) });
        }
      }
      // poison spit at a random target
      const victims = playersNear(zone, e.x, e.z, 14);
      if (victims.length) {
        const v = victims[Math.floor(Math.random() * victims.length)];
        broadcastZone(zone.id, { t: 'ev', k: 'spit', x: round2(v.x), z: round2(v.z) });
        damagePlayer(v, 14, pierceHit(e)); // broodmother poison spit (the initial hit; its DoT stays blockable)
        v.dots.push({ dmg: 5, ticks: 3, nextAt: now + 2000, from: def.name });
      }
    }
  } else if (e.type === 'heartofhollowing') {
    // Rootspikes-then-summon — the Gnarl's pattern, scaled up one zone. Its summons ARE
    // blightspawn (this zone's own splitter), so a sloppy fight can spiral into adds
    // splitting into their OWN adds — intentional, not a bug (see the blightling comment
    // on ENEMY_TYPES).
    if (e.summonsDone < 1 && hpFrac <= 0.5) {
      e.summonsDone++;
      for (const a of [0.6, Math.PI + 0.6]) {
        const sx = e.x + Math.cos(a) * 2.4;
        const sz = e.z + Math.sin(a) * 2.4;
        if (isWalkableWorld(zone.dungeon, sx, sz, 0.4)) {
          const add = makeEnemy('blightspawn', sx, sz, zone.id);
          add.temporary = true;
          zone.enemies.push(add);
          broadcastZone(zone.id, { t: 'ev', k: 'e+', e: publicEnemy(add) });
        }
      }
      broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: 'The Heart of the Hollowing shudders. Blight spills from its bark!' });
    }
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 6200 : 9200);
      const sx = target.x;
      const sz = target.z;
      broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 3.6, ms: 1450 });
      zone.delayed.push({
        at: now + 1450,
        run: () => {
          for (const p of playersNear(zone, sx, sz, 3.6)) damagePlayer(p, 54, pierceHit(e)); // heart-of-hollowing rootspikes (same telegraph class as the Gnarl — see report note)
        },
      });
    }
  } else if (e.type === 'heartrot') {
    // Same rootspikes-then-summon shape, scaled to the deepest Act II zone. Summons a
    // pair of rootwyrms at 50% — the Hollowing's heart calling its own brutes to its aid.
    if (e.summonsDone < 1 && hpFrac <= 0.5) {
      e.summonsDone++;
      for (const a of [0.9, Math.PI + 0.9]) {
        const sx = e.x + Math.cos(a) * 2.6;
        const sz = e.z + Math.sin(a) * 2.6;
        if (isWalkableWorld(zone.dungeon, sx, sz, 0.4)) {
          const add = makeEnemy('rootwyrm', sx, sz, zone.id);
          add.temporary = true;
          zone.enemies.push(add);
          broadcastZone(zone.id, { t: 'ev', k: 'e+', e: publicEnemy(add) });
        }
      }
      broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: 'The Heartrot splits the stone. Rootwyrms answer its call!' });
    }
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 6500 : 9500);
      const sx = target.x;
      const sz = target.z;
      broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 3.8, ms: 1500 });
      zone.delayed.push({
        at: now + 1500,
        run: () => {
          for (const p of playersNear(zone, sx, sz, 3.8)) damagePlayer(p, 58, pierceHit(e)); // heartrot rootspikes (same telegraph class as the Gnarl — see report note)
        },
      });
    }
  } else if (e.type === 'coilmother') {
    // W10-B/E8 — CONSTRICTING RING: a wide telegraphed ring closes AROUND the Coilmother
    // (get to her coils or clear the arena). At half health she spills a coilrun brood.
    if (e.summonsDone < 1 && hpFrac <= 0.5) {
      e.summonsDone++;
      for (const a of [0.5, Math.PI * 0.9, Math.PI * 1.5]) {
        const sx = e.x + Math.cos(a) * 3, sz = e.z + Math.sin(a) * 3;
        if (isWalkableWorld(zone.dungeon, sx, sz, 0.4)) {
          const add = makeEnemy('coilrun', sx, sz, zone.id);
          add.temporary = true; add.targetId = target ? target.id : 0;
          zone.enemies.push(add);
          broadcastZone(zone.id, { t: 'ev', k: 'e+', e: publicEnemy(add) });
        }
      }
      broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: 'The Coilmother hisses. Her brood spills from the boughs!' });
    }
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 6000 : 9000);
      const ox = e.x, oz = e.z;
      broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(ox), z: round2(oz), r: 6 + bossPad(e.type), ms: 1500 }); // the ring, closing IN
      zone.delayed.push({
        at: now + 1500,
        run: () => {
          if (e.dead) return;
          // caught in the RING (between the inner safe coils and the outer edge) → constricted
          for (const p of playersNear(zone, ox, oz, 6 + bossPad(e.type))) {
            if (Math.hypot(p.x - ox, p.z - oz) >= 2) damagePlayer(p, 40, pierceHit(e)); // coilmother constrict
          }
        },
      });
    }
  } else if (e.type === 'sable') {
    // W10-B/E8 — THE CLIMBING BOSS. On a beat (or when knocked back — sableRelatch is also
    // fired from damageEnemy), Sable LATCHES to the trunk: he vanishes up the wall (untargetable,
    // reusing the burrow hide), telegraphs his landing at the quarry's spot, then POUNCES back
    // down for a heavy hit. The climb system as a boss phase.
    if (target && !e.latched && now >= e.nextAbilityAt) {
      sableRelatch(zone, e, target, now);
    }
  } else if (e.type === 'waxenqueen') {
    // W10-B/E8 — the STATIONARY hive matriarch: waxborn add-waves + honey-glow ground marks.
    // Gated on a live target (unlike the broodmother's ambient brood): her throne IS the narrow
    // spiral walkway, so unengaged waves would pile drones onto the path.
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 7000 : 11000);
      // Her throne is the NARROW spiral walkway (void off both edges), so a fixed 3-sample
      // random scatter can whiff entirely — sample up to 10 angles/radii for 3 placements,
      // with her own tile as the guaranteed last resort (the wax cracks and they crawl out).
      let placed = 0;
      for (let i = 0; i < 10 && placed < 3; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = i < 6 ? 2.5 : 1.2;
        const sx = e.x + Math.cos(a) * r, sz = e.z + Math.sin(a) * r;
        const ok = isWalkableWorld(zone.dungeon, sx, sz, 0.4);
        const px = ok ? sx : e.x, pz = ok ? sz : e.z;
        if (!ok && i < 9) continue;
        const add = makeEnemy('waxborn', px, pz, zone.id);
        add.temporary = true; add.targetId = target ? target.id : 0;
        zone.enemies.push(add);
        broadcastZone(zone.id, { t: 'ev', k: 'e+', e: publicEnemy(add) });
        placed++;
      }
      if (!placed) { // all 10 samples whiffed → one drone from the throne itself
        const add = makeEnemy('waxborn', e.x, e.z, zone.id);
        add.temporary = true; add.targetId = target ? target.id : 0;
        zone.enemies.push(add);
        broadcastZone(zone.id, { t: 'ev', k: 'e+', e: publicEnemy(add) });
      }
      // honey-glow mark under a random nearby quarry (telegraphed pool, then it burns)
      const victims = playersNear(zone, e.x, e.z, 16);
      if (victims.length) {
        const v = victims[Math.floor(Math.random() * victims.length)];
        const sx = v.x, sz = v.z;
        broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 3, ms: 1400 });
        zone.delayed.push({
          at: now + 1400,
          run: () => {
            if (e.dead) return;
            for (const p of playersNear(zone, sx, sz, 3)) damagePlayer(p, 46, pierceHit(e)); // waxen-queen honey-glow
          },
        });
      }
    }
  } else if (e.type === 'magpie') {
    // swoop: telegraphed dash at the furthest nearby player
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 7000 : 11000);
      if (Math.random() < 0.5) {
        const sx = target.x;
        const sz = target.z;
        broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 3, ms: 1100 });
        zone.delayed.push({
          at: now + 1100,
          run: () => {
            landOn(zone, e, sx, sz);
            for (const p of playersNear(zone, sx, sz, 3)) damagePlayer(p, 40, pierceHit(e)); // magpie swoop
          },
        });
      } else {
        // THIEF! Steals a random equipped item; get it back by killing it.
        const victims = playersNear(zone, e.x, e.z, 12).filter((p) =>
          Object.values(p.char.equip).some(Boolean));
        if (victims.length) {
          const v = victims[Math.floor(Math.random() * victims.length)];
          const slots = ['weapon', 'head', 'body', 'charm'].filter((s) => v.char.equip[s]);
          const slot = slots[Math.floor(Math.random() * slots.length)];
          const item = v.char.equip[slot];
          v.char.equip[slot] = null;
          e.stolen.push({ ownerName: v.char.name, item });
          v.recomputeNeeded = true;
          sendTo(v.id, { t: 'toast', msg: `The Magpie stole your ${slot}! Slay it to take it back!` });
          broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: `The Magpie snatched something shiny from ${v.char.name}!` });
        }
      }
    }
  } else if (e.type === 'thornbeak') {
    // W10-B/E8 — Thornbeak the Impaler (Crownreach): the shrike king. His signature is the
    // GRAB-AND-DROP — he snatches a squirrel off the thin branches and hurls them through the
    // fall (fellThrough → the Spiral, one tier down). Between grabs he dive-sweeps the branches.
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 6000 : 9000);
      if (Math.random() < 0.6) grabAndDrop(zone, e, def, target, now, 60);   // the fall as a weapon
      else birdSwoop(zone, e, def, target, now, 58);                          // a raking dive
    }
  } else if (e.type === 'skyreaver') {
    // W10-B/E8 — Skyreaver, the Redtail (the Sunthrone): the APEX. Faster, harder dive-sweeps and
    // the talon grab-and-drop off the summit edge (fellThrough → Crownreach). An ELITE (noSeal),
    // so the summit never locks; her death silences the shadow-passes region-wide (onEnemyDeath).
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 4800 : 7200);
      if (Math.random() < 0.5) grabAndDrop(zone, e, def, target, now, 70, 1100); // talon-carry off the edge
      else birdSwoop(zone, e, def, target, now, 66, 950);                        // a screaming dive sweep
    }
  } else if (e.type === 'longshadow') {
    // W10-B/E10 — Longshadow, the Ghost of the Scarp: the vertical-ambush lion. He POUNCES from
    // the ledges (a telegraphed strike — his long shadow stretching a beat before impact), and his
    // lunge pushes toward the edges: a grab that hurls you off the narrow shelves (fellThrough →
    // the Crossing, the fall as stakes). The inverse of the region's falls — here the drop attacks.
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 5200 : 8000);
      if (Math.random() < 0.5) {
        broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: 'A long shadow stretches across the stone. Longshadow drops from the ledge!' });
        birdSwoop(zone, e, def, target, now, 72, 1000);          // the ledge-pounce (shadow telegraph)
      } else {
        grabAndDrop(zone, e, def, target, now, 76, 1100);        // the edge-lunge (hurled off → the Crossing)
      }
    }
  } else if (e.type === 'stormcrown') {
    // W10-B/E9 — Stormcrown, the Golden Eagle: the spur SUPERBOSS (above Skyreaver). Thermal
    // dive-bombs, a wind-buffet SCREECH ring (get out from under him), and the TALON-CARRY escape
    // phase (grab-and-drop off the nest → fellThrough to the Crossing). Fast, punishing cadence.
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 4200 : 6400);
      const r = Math.random();
      if (r < 0.4) {
        grabAndDrop(zone, e, def, target, now, 90, 1000);        // talon-carry off the nest
      } else if (r < 0.7) {
        // wind-buffet screech: a wide telegraphed ring around HIM — the moonowl screech, harder.
        broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(e.x), z: round2(e.z), r: 6 + bossPad(e.type), ms: 1300 });
        const ox = e.x, oz = e.z;
        zone.delayed.push({ at: now + 1300, run: () => { if (e.dead) return; for (const p of playersNear(zone, ox, oz, 6 + bossPad(e.type))) damagePlayer(p, 80, pierceHit(e)); } });
      } else {
        birdSwoop(zone, e, def, target, now, 96, 900);           // a thermal dive-bomb
      }
    }
  } else if (e.type === 'flintmaw') {
    // ACT IV — Flintmaw, keeper of the Shade Gate: the act's doorman, and the first fight above
    // the Spur. Its shape is deliberately the PLAINEST of the three: one telegraphed lunge and one
    // stone-spray ring, on a slow cadence, because it is the fight that teaches the band's damage
    // numbers. There is no grab-and-drop here on purpose — the Gate is the leg's FLOOR tier and
    // carries no fellThrough, so a hurl off the edge would have nowhere to route.
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 5600 : 8400);
      if (Math.random() < 0.5) {
        broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: 'Flintmaw sets its jaw. The stone under you cracks!' });
        birdSwoop(zone, e, def, target, now, 104, 1100);         // the gate-lunge (stone telegraph)
      } else {
        // shale-spray: a wide telegraphed ring around HIM, the stonecold cousin of the screech.
        broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(e.x), z: round2(e.z), r: 5 + bossPad(e.type), ms: 1200 });
        const ox = e.x, oz = e.z;
        zone.delayed.push({ at: now + 1200, run: () => { if (e.dead) return; for (const p of playersNear(zone, ox, oz, 5 + bossPad(e.type))) damagePlayer(p, 92, pierceHit(e)); } });
      }
    }
  } else if (e.type === 'marrowmother') {
    // ACT IV — the Marrowmother, in the Cold Marrow: the brood fight of the act. She is the only
    // one of the three that SUMMONS, which is what makes an interior zone with no edges dangerous
    // in the way a terrace with edges is: the room fills up instead of dropping you out of it.
    // A one-shot spill at 50%, on the gnarl/coilmother pattern, plus a heavy telegraphed slam.
    if (!e.spilled && hpFrac <= 0.5) {
      e.spilled = true;
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const sx = e.x + Math.cos(a) * 2.5;
        const sz = e.z + Math.sin(a) * 2.5;
        if (isWalkableWorld(zone.dungeon, sx, sz, 0.4)) {
          const add = makeEnemy('marrowgrub', sx, sz, zone.id);
          add.temporary = true;
          zone.enemies.push(add);
          broadcastZone(zone.id, { t: 'ev', k: 'e+', e: publicEnemy(add) });
        }
      }
      broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: 'The Marrowmother shudders. Grubs pour from the bone!' });
    }
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 5000 : 7600);
      if (Math.random() < 0.45) {
        birdSwoop(zone, e, def, target, now, 112, 1150);         // the marrow-lunge
      } else {
        // bone-shudder: the gallery itself answers — a wide ring centred on her.
        broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(e.x), z: round2(e.z), r: 6 + bossPad(e.type), ms: 1300 });
        const ox = e.x, oz = e.z;
        zone.delayed.push({ at: now + 1300, run: () => { if (e.dead) return; for (const p of playersNear(zone, ox, oz, 6 + bossPad(e.type))) damagePlayer(p, 98, pierceHit(e)); } });
      }
    }
  } else if (e.type === 'graveclaw') {
    // ACT IV — GRAVECLAW, on the Watcher's Throne: the capstone, and the end of the authored
    // content at level 60. It is built to be the act's exam rather than a new lesson: every one of
    // its three branches is a verb the player met earlier in the act (Flintmaw's lunge, the
    // Marrowmother's ring, and the Spur's grab-and-drop returning one last time), on the fastest
    // cadence in the game. The throw routes through fellThrough to the Cold Marrow, which is why
    // the Throne is the one Shade zone that declares one.
    if (target && now >= e.nextAbilityAt) {
      e.nextAbilityAt = now + (e.enraged ? 4000 : 6200);
      const r = Math.random();
      if (r < 0.35) {
        grabAndDrop(zone, e, def, target, now, 118, 1000);       // thrown off the Throne → the Marrow
      } else if (r < 0.7) {
        broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(e.x), z: round2(e.z), r: 7 + bossPad(e.type), ms: 1300 });
        const ox = e.x, oz = e.z;
        zone.delayed.push({ at: now + 1300, run: () => { if (e.dead) return; for (const p of playersNear(zone, ox, oz, 7 + bossPad(e.type))) damagePlayer(p, 106, pierceHit(e)); } });
      } else {
        birdSwoop(zone, e, def, target, now, 124, 900);          // the watcher's stoop
      }
    }
  }
}

// P6a-fix: Gloom-crawler ambush. From > 6 units it submerges (untargetable, hidden client-side),
// tunnels to the target's spot, and — after a 1.2s telegraph — resurfaces there ready to strike.
// Returns true while it is handling the burrow (so the normal AI is skipped this tick).
function gloomBurrow(zone, e, target, now) {
  if (e.burrowed) return true; // already submerged — the scheduled resurface will act
  const d = Math.hypot(target.x - e.x, target.z - e.z);
  if (d <= 6 || now < (e.burrowCdAt || 0)) return false; // in melee range, or on cooldown → just fight
  e.burrowed = true;
  e.burrowCdAt = now + 9000; // don't chain-burrow
  const sx = target.x, sz = target.z; // surface where the target is NOW
  broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 2, ms: 1200 }); // surface telegraph
  broadcastZone(zone.id, { t: 'ev', k: 'e~', e: publicEnemy(e) }); // push burrowed:true → client hides it
  zone.delayed.push({
    at: now + 1200,
    run: () => {
      e.burrowed = false;
      if (e.dead) return;
      if (isWalkableWorld(zone.dungeon, sx, sz, 0.4)) { e.x = sx; e.z = sz; } // resurface adjacent to the target
      e.nextAttackAt = 0; // ready to strike on surface
      broadcastZone(zone.id, { t: 'ev', k: 'e~', e: publicEnemy(e) }); // re-show at the new position
    },
  });
  return true;
}

// W10-B/E8 — Sable's RELATCH. The climbing boss scrambles up the trunk (untargetable — reusing
// the burrow hide, so the client hides him exactly as it hides a burrowed gloom-crawler), then
// after a telegraph POUNCES back down onto the quarry's spot for a heavy hit. Fired on a beat by
// bossTick, AND on a heavy hit by damageEnemy (game.js) — "knocked off, he re-ascends and
// re-ambushes." No-op if he's already latched or on cooldown. Reuses the exact gloomBurrow
// scheduling shape (telegraph → hidden → scheduled resurface); the difference is flavor (up the
// wall, not into the ground) + it's a boss ability, not a range check.
export function sableRelatch(zone, e, target, now) {
  if (e.latched || e.dead || now < (e.relatchCdAt || 0) || !target) return;
  e.latched = true;
  e.burrowed = true;                                     // client hide (publicEnemy carries this)
  e.relatchCdAt = now + 5000;                            // don't chain-latch
  e.nextAbilityAt = now + 7000 + Math.random() * 3000;   // the beat-timer for the NEXT latch
  const sx = target.x, sz = target.z;                    // pounce onto the quarry's CURRENT spot
  broadcastZone(zone.id, { t: 'ev', k: 'e~', e: publicEnemy(e) });   // push burrowed:true → client hides Sable
  broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: 'Sable scrambles up the trunk. Watch the boughs!' });
  broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 2.5, ms: 1300 }); // his landing mark
  zone.delayed.push({
    at: now + 1300,
    run: () => {
      e.latched = false;
      e.burrowed = false;
      if (e.dead) return;
      landOn(zone, e, sx, sz); // pounce down onto the mark
      e.nextAttackAt = 0;
      broadcastZone(zone.id, { t: 'ev', k: 'e~', e: publicEnemy(e) });  // re-show him at the landing
      for (const p of playersNear(zone, sx, sz, 2.5)) damagePlayer(p, 56, pierceHit(e)); // pounce hit
    },
  });
}

// W10-B/E8 — a flying boss's DIVE SWEEP: telegraph a strike at the target's current spot, then
// (after a beat) blink to it and hit everyone on the mark — the moonowl/magpie swoop, shared by
// the crown's aerial bosses (Thornbeak, Skyreaver) and the spur's (Stormcrown). Dodgeable by
// stepping off the mark. `dmg` is the strike; `telMs` its telegraph window.
function birdSwoop(zone, e, def, target, now, dmg, telMs = 1100) {
  const sx = target.x, sz = target.z;
  broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 3, ms: telMs });
  zone.delayed.push({
    at: now + telMs,
    run: () => {
      if (e.dead) return;
      landOn(zone, e, sx, sz);
      for (const p of playersNear(zone, sx, sz, 3)) damagePlayer(p, dmg, pierceHit(e)); // dive sweep
    },
  });
}

// W10-B/E8 — the GRAB-AND-DROP: an aerial boss snatches a squirrel and hurls them through the
// FALL. It telegraphs the grab at the target's spot (an escape window — step off the mark to
// slip the talons, "escape the grip before the drop"); if they're still on it when the talons
// close, the boss carries them to the edge and drops them ONE authored tier down through the
// server-owned fall (fallThroughPlayer → handleFellThrough: destination = fallTargetOf(zone),
// never named here, never up — the exact fall-to-below invariant, HZ-Vertical). If the zone has
// no fall edge (a fallback), or they slipped it, it's a heavy talon strike instead.
function grabAndDrop(zone, e, def, target, now, dmg, telMs = 1200) {
  const sx = target.x, sz = target.z;
  const victimId = target.id;
  broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 2.2, ms: telMs });
  broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: `${def.name} stoops. Talons out! Break for the edge of the mark!` });
  zone.delayed.push({
    at: now + telMs,
    run: () => {
      if (e.dead) return;
      // Only the squirrel STILL on the grab mark is caught — the escape window (dodge = slip the grip).
      const caught = playersNear(zone, sx, sz, 1.8).find((p) => p.id === victimId)
        || playersNear(zone, sx, sz, 1.8)[0];
      if (!caught) return;                                   // everyone slipped it — a clean miss
      const from = caught.zone;
      broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: `${def.name} seizes ${caught.char.name} and hurls them off!` });
      fallThroughPlayer(caught, 24);                         // route ONE tier down (server-owned)
      // No fall edge here (interior/floor tier) OR the route refused → a heavy talon strike instead.
      if (caught.zone === from) damagePlayer(caught, dmg, pierceHit(e));
    },
  });
}

// WP-4C: Gravecap — the game's first non-boss ranged/AoE mob. Within casting range it
// holds position and casts: a telegraph at the target's CURRENT spot, then (after a
// delay) an AoE hit there — dodgeable by moving off the telegraph, unlike a melee mob's
// guaranteed hit. Out of range it falls through to the generic move-closer branch (its
// attackRange is deliberately tiny, so that branch's melee tick can never actually land).
// Returns true whenever it's within casting range this tick (skip the normal AI).
function gravecapCast(zone, e, def, target, now) {
  const CAST_RANGE = 10;
  if (Math.hypot(target.x - e.x, target.z - e.z) > CAST_RANGE) return false;
  // FAIL CLOSED: a cast needs a route — the same rule the melee bite obeys — so a gravecap never
  // lobs spores up through a deck at somebody it could not walk to. (A terrain line-of-sight check
  // was deliberately NOT added on top; the reasoning is on peckwardenCast below.)
  if (!canReach(zone, e, target)) return false;
  if (e.casting || now < (e.nextCastAt || 0)) return true; // holding position between/during casts
  e.casting = true;
  e.nextCastAt = now + def.attackMs;
  const sx = target.x, sz = target.z; // telegraph the target's CURRENT spot, not a tracked one
  broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 2.5, ms: 1400 });
  zone.delayed.push({
    at: now + 1400,
    run: () => {
      e.casting = false;
      if (e.dead) return;
      for (const p of playersNear(zone, sx, sz, 2.5)) damagePlayer(p, e.dmg ?? def.dmg, e);
    },
  });
  return true;
}

// W10-B: Peckwarden — woodpecker trunk-turret. The gravecap's ranged-cast pattern on a FIXED
// perch: it never moves (speed 0), and within range it telegraphs a hammer-strike at the
// target's CURRENT spot, then (after a delay) an AoE hit there — dodgeable by moving off the
// mark. Returns true whenever it's within range this tick (skip the normal AI). Out of range it
// falls through to the move-closer branch, but with speed 0 it simply holds its perch.
function peckwardenCast(zone, e, def, target, now) {
  const CAST_RANGE = 12;
  if (Math.hypot(target.x - e.x, target.z - e.z) > CAST_RANGE) return false;
  // Same fail-closed route gate as the gravecap.
  //
  // A TERRAIN LINE-OF-SIGHT CHECK IS DELIBERATELY ABSENT, and that deserves the paragraph, because
  // "make mobs obey the same LOS the player's bow obeys" is the obvious next thought. It cannot be
  // done with shared/dungeon.js hasLineOfSight as it stands: that sampler blocks on any tile with
  // no raw GROUND geometry, and the game's only two ranged mobs live on precisely the terrain that
  // has none — the peckwarden perches the Elderwood Spiral, which is bridge planks over void, and
  // the gravecap prowls the ramp-laced Sunless Root. Measured against the shipped bakes, LOS reads
  // FALSE between a peckwarden and a squirrel five units away on its own walkway. Adding the check
  // would not tighten these mobs, it would switch them off in the only zones they exist in. The
  // layer/route gate is the fail-closed rule that actually applies here. Teaching hasLineOfSight
  // about bridge layers is a genuine improvement — and a change to SHARED collision that the
  // player's own ranged attacks would inherit, so it belongs in its own wave, not smuggled in here.
  if (!canReach(zone, e, target)) return false;
  if (e.casting || now < (e.nextCastAt || 0)) return true; // holding the perch between hammers
  e.casting = true;
  e.nextCastAt = now + def.attackMs;
  const sx = target.x, sz = target.z;
  broadcastZone(zone.id, { t: 'ev', k: 'tele', x: round2(sx), z: round2(sz), r: 2.2, ms: 1300 });
  zone.delayed.push({
    at: now + 1300,
    run: () => {
      e.casting = false;
      if (e.dead) return;
      for (const p of playersNear(zone, sx, sz, 2.2)) damagePlayer(p, e.dmg ?? def.dmg, e);
    },
  });
  return true;
}

// ---------------------------------------------------------------------------
// Main AI tick for one zone
// ---------------------------------------------------------------------------

export function tickEnemies(zone, now, dt) {
  // run delayed boss effects
  for (let i = zone.delayed.length - 1; i >= 0; i--) {
    if (now >= zone.delayed[i].at) {
      zone.delayed[i].run();
      zone.delayed.splice(i, 1);
    }
  }

  for (let i = zone.enemies.length - 1; i >= 0; i--) {
    const e = zone.enemies[i];
    const def = ENEMY_TYPES[e.type];

    if (e.dead) {
      if (e.temporary) {
        zone.enemies.splice(i, 1);
        continue;
      }
      if (now >= e.respawnAt) {
        // roaming respawn (GDD 3.12): regular enemies come back somewhere new,
        // so camping a spawn point earns nothing. Bosses keep their lairs.
        if (!def.boss && zone.roamSpot) {
          const spot = zone.roamSpot(e);
          e.homeX = spot.x;
          e.homeZ = spot.z;
        }
        e.dead = false;
        e.hp = e.maxHp;
        e.x = e.homeX;
        e.z = e.homeZ;
        e.targetId = 0;
        e.phase = 0;
        e.summonsDone = 0;
        e.enraged = false;
        e.dmgBy = {}; // PB-7 (HZ-3): fresh life → clear damage contribution, or loot bleeds across kills
        e.compDmg = 0; // #43: fresh life → clear companion contribution, or the share cap bleeds across kills
        e.burrowed = false; // defensive: a stale burrow flag would revive it invisible AND unhittable
        e.evadeUntil = 0;   // …and a stale evade flag would revive it mid-leash, ignoring the world
        broadcastZone(zone.id, { t: 'ev', k: 'e~', e: publicEnemy(e) });
        if (def.boss) {
          broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: `${def.name} stirs once more...` });
          broadcastZone(zone.id, { t: 'ev', k: 'bossup', name: def.name }); // WP-2A (#48): visible banner trigger
        }
      }
      continue;
    }

    // EVADE (see startEvade above): a mob that was shot at from somewhere it cannot reach owns
    // this branch entirely — it walks home and heals, and no aggro/move/attack runs for it.
    if (e.evadeUntil) {
      const home = Math.hypot(e.x - e.homeX, e.z - e.homeZ) < 1.5;
      if (now >= e.evadeUntil || (home && e.hp >= e.maxHp)) {
        endEvade(zone, e, def);
      } else {
        e.hp = Math.min(e.maxHp, e.hp + e.maxHp * EVADE_REGEN_PER_S * dt);
        e.targetId = 0;
        if (!home) walkTo(zone.dungeon, e, { x: e.homeX, z: e.homeZ, elev: standHeightAt(zone.dungeon, e.homeX, e.homeZ) }, (e.speed ?? def.speed), dt, now);
        if (now >= (e.evadeSyncAt || 0)) {
          e.evadeSyncAt = now + EVADE_SYNC_MS;
          broadcastZone(zone.id, { t: 'ev', k: 'e~', e: publicEnemy(e) });
        }
        continue;
      }
    }

    // target acquisition / leash
    let target = e.targetId ? S.players.get(e.targetId) : null;
    if (target) {
      // HZ-EditGod: a target who opens the level editor mid-chase drops aggro instantly — same
      // "no longer a valid quarry" bucket as dead/zone-left, not a leash-range thing (they may not
      // have moved at all). See p.editing acquisition-side skip just below for the mirror case.
      const lost = target.dead || target.zone !== zone.id || target.editing ||
        Math.hypot(target.x - e.x, target.z - e.z) > (e.aggro ?? def.aggro) * 1.8 ||
        // …and a quarry who is no longer REACHABLE (hopped up onto a deck the mob has no route
        // to) is lost exactly like one who left the zone. Holding aggro on an unreachable target
        // is what left the mouse standing under the platform swinging at the floorboards.
        !canReach(zone, e, target);
      // Safe-bubble leash (WP-7): a quarry who ducks into the spawn bubble (the First Hollow's
      // den) instantly drops aggro — and the mob turns for its post rather than loitering at the
      // bubble's edge waiting for them to step back out.
      const fled = !lost && inSafeBubble(zone.dungeon, zone.def, target.x, target.z);
      if (lost || fled) {
        target = null;
        e.targetId = 0;
        // boss leash reset: return stolen items, heal up
        if (def.boss && Math.hypot(e.x - e.homeX, e.z - e.homeZ) > 6) {
          e.hp = e.maxHp;
          e.x = e.homeX;
          e.z = e.homeZ;
          returnStolen(zone, e);
        } else if (fled) {
          // walk straight back to its post (reusing the idle wander-home mover below), and don't
          // re-roll a random wander point next tick that could drift back toward the edge.
          e.wanderX = e.homeX;
          e.wanderZ = e.homeZ;
          e.nextWanderAt = now + 3000;
        }
      }
    }
    if (!target) {
      let bestD = Infinity;
      for (const pid of zone.players) {
        const p = S.players.get(pid);
        if (!p || p.dead || p.editing) continue;
        // safe bubble (WP-7): never acquire a squirrel standing inside a zone's no-aggro den
        if (inSafeBubble(zone.dungeon, zone.def, p.x, p.z)) continue;
        // grey-mob rule: 5+ levels above this enemy halves its aggro radius
        const eff = (e.aggro ?? def.aggro) * (p.char.level >= ((e.lv ?? def.lv) || 1) + 5 ? 0.5 : 1);
        const d = Math.hypot(p.x - e.x, p.z - e.z);
        if (!(d < eff && d < bestD)) continue;
        // …and only now, for a squirrel that is actually close enough to be a candidate, ask the
        // expensive question. Ordering matters: canReach is O(1) for anything on this mob's own
        // layer but can cost a bounded search otherwise, and there is no sense paying it for
        // somebody standing across the zone who was never going to be picked.
        if (!canReach(zone, e, p)) continue;
        bestD = d; target = p;
      }
      if (target) {
        e.targetId = target.id;
        // fresh aggro → ping the target (throttled so edge-oscillation can't spam)
        if (!e.lastAggroAt || now - e.lastAggroAt > 4000) {
          e.lastAggroAt = now;
          broadcastZone(zone.id, { t: 'ev', k: 'aggro', id: e.id, by: target.id });
        }
      }
    }

    if (def.boss) bossTick(zone, e, def, target, now, dt);

    const speedMul = e.enraged ? 1.5 : 1;
    const dmgMul = e.enraged ? 1.5 : 1;

    // P6a-fix: the Gloom-crawler is an ambusher — from range it submerges (untargetable),
    // tunnels to the target, and resurfaces adjacent after a telegraph before it lunges. When it
    // is burrowing this tick, the scheduled resurface owns its behavior — skip the normal AI.
    if (e.type === 'sable' && e.latched) {
      // W10-B/E8: Sable is latched to the trunk (untargetable) — the scheduled pounce owns his
      // behavior this tick; skip the normal move/attack.
    } else if (target && e.type === 'gloomcrawler' && gloomBurrow(zone, e, target, now)) {
      // burrowing — no normal move/attack
    } else if (target && e.type === 'gravecap' && gravecapCast(zone, e, def, target, now)) {
      // casting or holding position in range — no normal move/attack
    } else if (target && e.type === 'peckwarden' && peckwardenCast(zone, e, def, target, now)) {
      // trunk-turret hammering (or holding its perch) in range — no normal move/attack
    } else if (target) {
      const d = Math.hypot(target.x - e.x, target.z - e.z);
      if (d > Math.max(def.attackRange, def.attackRange > 1 && onLog(zone.dungeon, target) ? LOG_REACH : 0)) {
        walkTo(zone.dungeon, e, target, (e.speed ?? def.speed) * speedMul, dt, now);
      } else if (now >= e.nextAttackAt && canReach(zone, e, target)) {
        // can't bite through a deck floor — wait below instead. Re-checked at the swing (not
        // just at acquisition) because the quarry may have stepped up onto a ledge between the
        // two, and the memo makes the second call free.
        e.nextAttackAt = now + def.attackMs / speedMul;
        const bite = Math.round((e.dmg ?? def.dmg) * dmgMul);
        // #43: a hired companion may throw itself in the way — if it soaks the blow, the owner
        // takes nothing this swing (and the companion can be knocked out doing it).
        if (!companionIntercept(zone, e, target, bite)) damagePlayer(target, bite, e);
      }
      if ((e.speed ?? def.speed) > 0 && d < def.attackRange + 2.5) elbowRoom(zone, e, target, d, dt);
    } else if (def.still) {
      // W10-B: an ambush type (coilrun) coils near-motionless at its post until something
      // strays into its short aggro — no idle wander, so it reads as part of the bark until
      // it strikes. (A perched turret with speed 0 also naturally holds still here.)
    } else {
      if (now >= e.nextWanderAt) {
        e.nextWanderAt = now + 2000 + Math.random() * 4000;
        // WP-7 / ONBOARDING P2: the safe bubble is an invariant about WHERE A MOB MAY BE, and
        // until now only the two PLACEMENT paths honoured it (the scatter loop and roamSpot,
        // server/zones.js). Idle wander did not, and it re-rolls a point up to 4 units off the
        // mob's post every few seconds — so a mouse that scattered legally at 20.1 units could
        // stroll to 16 and stand in the tutorial den, which is the whole thing the bubble exists
        // to prevent. It is also the source of the rare WP-7 failure in test/flows.js: check (5)
        // re-reads every mouse's position AFTER 300 simulated ticks and requires all of them
        // outside, so a single drifter reddened a suite run at random.
        //
        // Rejection-sample rather than clamp: a clamp would pin the drifter to the rim and make
        // it camp the edge, which is exactly the behaviour the leash above is written to avoid.
        // Eight tries, then hold post — a mob whose home is somehow inside a bubble (an authored
        // anchor, a future zone) stands still instead of spinning. No-op outside the one zone
        // that opts in: segmentInSafeBubble returns false whenever def.safeBubbleR is unset.
        //
        // Reject on the WALK, not on the destination. The first cut of this checked only the
        // candidate POINT, which leaks: mobs travel in straight lines (moveToward, above), and
        // the chord between two points that both sit a hair outside the rim passes INSIDE it.
        // A post 0.5u outside a 20u bubble draws candidates from a ±4u box, so roughly one in
        // twenty lands in the 20.0–20.1 shell — accepted by a point test, and the walk to it
        // then clips ~0.02–0.2u into the den. That is the whole of the residual WP-7 drift
        // flake: shallow (a fifth of a unit at worst), silent, and a real breach of the
        // invariant all the same. The segment test is exact and costs one dot product.
        let wx = e.homeX, wz = e.homeZ;
        for (let i = 0; i < 8; i++) {
          const cx = e.homeX + (Math.random() - 0.5) * 8;
          const cz = e.homeZ + (Math.random() - 0.5) * 8;
          if (segmentInSafeBubble(zone.dungeon, zone.def, e.x, e.z, cx, cz)) continue;
          wx = cx; wz = cz; break;
        }
        e.wanderX = wx;
        e.wanderZ = wz;
      }
      // The rejection above governs where the mob AIMS; this governs where it ends up. When
      // moveToward is blocked diagonally it slides along a single axis, which is not on the
      // vetted segment and can carry the mob inward. One point test, and an idle step that
      // would land inside the bubble is simply not taken — the mob keeps its post this tick and
      // re-rolls within a few seconds, so it holds rather than freezes.
      const bx = e.x, bz = e.z;
      // A long way from its post (it chased somebody up a hill and lost them): the way back is a route,
      // not a line. The safe-bubble zone keeps the vetted straight line described above.
      if (!zone.def?.safeBubbleR && Math.hypot(e.homeX - e.x, e.homeZ - e.z) > 7) {
        walkTo(zone.dungeon, e, { x: e.homeX, z: e.homeZ, elev: standHeightAt(zone.dungeon, e.homeX, e.homeZ) }, (e.speed ?? def.speed) * 0.4, dt, now);
      } else moveToward(zone, e, e.wanderX, e.wanderZ, (e.speed ?? def.speed) * 0.4, dt);
      if (inSafeBubble(zone.dungeon, zone.def, e.x, e.z) && !inSafeBubble(zone.dungeon, zone.def, bx, bz)) {
        e.x = bx; e.z = bz;
      }
    }
  }
}

// H4/A3: return one stolen item to its rightful owner — online OR offline — and NEVER destroy
// it or free-drop it where a third party can snatch it. Returns true if the item was placed
// (drop it from e.stolen), false if it must be HELD for a later return (inv+stash both full, or
// the owner no longer exists) — holding is the safe last resort, never a discard.
function returnStolenItem(zone, e, st) {
  // Online owner: back into a free inv slot. If the pack is full, an OWNER-TAGGED floor drop is
  // fine — they're present to grab it within the 30s ownership window.
  for (const p of S.players.values()) {
    if (p.char.name === st.ownerName) {
      const idx = p.char.inv.findIndex((s) => s === null);
      if (idx !== -1) { p.char.inv[idx] = st.item; sendTo(p.id, { t: 'toast', msg: 'The Magpie dropped what it stole from you!' }); }
      else { dropLoot(zone, st.item, e.x, e.z, p.id); sendTo(p.id, { t: 'toast', msg: 'The Magpie dropped your gear at your feet. Grab it!' }); }
      p.recomputeNeeded = true;
      return true;
    }
  }
  // Offline owner: write straight into the PERSISTED record — inv first, then stash (20 durable
  // slots). The loot-ownership window is useless to someone who isn't here, so we NEVER free-drop.
  const c = getCharacter(st.ownerName);
  if (!c) return false; // unknown/renamed/deleted owner — hold rather than discard
  const invIdx = Array.isArray(c.inv) ? c.inv.findIndex((s) => s === null) : -1;
  if (invIdx !== -1) { c.inv[invIdx] = st.item; markDirty(); return true; }
  const stashIdx = Array.isArray(c.stash) ? c.stash.findIndex((s) => s === null) : -1;
  if (stashIdx !== -1) { c.stash[stashIdx] = st.item; markDirty(); return true; }
  return false; // inv AND stash both full (astronomically rare) — hold recoverable, never drop
}

// Return every item the enemy stole (boss leash reset), keeping only any we couldn't place.
export function returnStolen(zone, e) {
  e.stolen = e.stolen.filter((st) => !returnStolenItem(zone, e, st));
}

// Called by game.js when an enemy dies: drops loot + returns stolen items to their owners.
// ---------------------------------------------------------------------------
// Bestiary (#10): a "seen enemies" journal. Metadata is sourced straight from
// ENEMY_TYPES (single source of truth — the client's own name table is partial and
// carries no vuln/stats), so the server delivers a fully-formed catalog on request.
// Discovery is progressive: the more of a type you've killed, the more it reveals.
// ---------------------------------------------------------------------------
export const BESTIARY_REVEAL = { NAME: 1, HINT: 5, STATS: 20 };

// Human-readable susceptibility line for a type, generated from its WP-5E `vuln`
// table (+ the dungbeetle's crackUnderSlam flag) so a new vuln entry auto-describes
// itself. Mirrors the weapon-niche flavor the item tooltip already shows (ui.js).
const VULN_PHRASE = {
  // [ weak (mult > 1), resistant (mult < 1) ]
  melee: ['bites deep up close', 'shrugs off blades'],
  slam: ['caves under a belly-flop SLAM', 'ignores blunt blows'],
  aoe: ['scatters under a sweep', 'holds firm against area hits'],
  ranged: ['drops to a thrown acorn', 'flits away from shots'],
  armor: ['gives to armor-piercing', 'turns aside the point'],
};
export function vulnHint(def) {
  const parts = [];
  if (def.vuln && typeof def.vuln === 'object') {
    for (const [cat, mult] of Object.entries(def.vuln)) {
      const ph = VULN_PHRASE[cat];
      if (!ph || mult === 1) continue;
      parts.push(mult > 1 ? `⬆ ${ph[0]} (×${mult})` : `⬇ ${ph[1]} (×${mult})`);
    }
  }
  if (def.crackUnderSlam) parts.push('a SLAM cracks its shell: carve it fast while it lasts');
  return parts.length ? parts.join(' · ') : 'No notable weaknesses. Just outlast it.';
}

// The full killable roster: every ENEMY_TYPES entry except the training dummy (which
// never dies, so it can never be "discovered"). Frozen order = ENEMY_TYPES order.
const BESTIARY_ROSTER = Object.keys(ENEMY_TYPES).filter((t) => !ENEMY_TYPES[t].training);

// Build the wire payload for one character's bestiary. Undiscovered types are NOT
// named (no spoilers over the socket) — only their COUNT is sent, so the client can
// render that many "???" silhouettes. Discovered types reveal by threshold:
//   ≥1 kill  → name + level + boss flag        (the entry exists at all)
//   ≥5 kills → susceptibility hint             (its WP-5E weakness)
//   ≥20 kills→ full stat block                 (hp/dmg/speed/xp/aggro)
export function bestiaryFor(char) {
  const counts = (char && char.bestiary && typeof char.bestiary === 'object') ? char.bestiary : {};
  const entries = [];
  for (const type of BESTIARY_ROSTER) {
    const count = counts[type] | 0;
    if (count < BESTIARY_REVEAL.NAME) continue; // undiscovered → silhouette only, not named
    const def = ENEMY_TYPES[type];
    const entry = { type, count, name: def.name, lv: def.lv, boss: !!def.boss };
    if (count >= BESTIARY_REVEAL.HINT) entry.hint = vulnHint(def);
    if (count >= BESTIARY_REVEAL.STATS) {
      entry.stats = { hp: def.hp, dmg: def.dmg, speed: def.speed, xp: def.xp ?? 0, aggro: def.aggro ?? 0 };
    }
    entries.push(entry);
  }
  // Sort discovered entries by level then name — a stable, readable ordering for the journal.
  entries.sort((a, b) => a.lv - b.lv || a.name.localeCompare(b.name));
  return {
    t: 'bestiary',
    total: BESTIARY_ROSTER.length,
    discovered: entries.length,
    reveal: BESTIARY_REVEAL, // so the client can label the next unlock ("5 kills → weakness")
    entries,
  };
}

export function onEnemyDeath(zone, e, killer) {
  const def = ENEMY_TYPES[e.type];
  // W10-B/E8: SKYREAVER'S FALL silences the shadow-passes region-wide until she respawns. The
  // shadow she cast over every exterior Elderwood tier lifts — the sky goes quiet (game.js's
  // maybeShadowPass reads S.shadowHushUntil, a global flag, so all tiers fall still at once). She
  // respawns per the boss convention; the hush window matches her respawnAt (set just above in
  // game.js's death path). Players will feel it: no more darkness sweeping the bark.
  if (e.type === 'skyreaver') {
    S.shadowHushUntil = e.respawnAt || (Date.now() + (def.respawnMs || 600000));
    for (const z of S.zones.values()) {
      if (z.def?.shadowpass && z.players.size) broadcastZone(z.id, { t: 'chat', id: 0, name: '', text: 'The Redtail falls, and the shadow lifts from the boughs. The sky is quiet.' });
    }
  }
  // W10-B/E9: felling STORMCROWN — the spur superboss, the mountain king even Skyreaver feared —
  // earns the 'Mountainlord' Specs line (set once on the killer; the Stormfeather trophy is his
  // guaranteed drop). markDirty persists it; the flag surfaces on the next stats update.
  if (e.type === 'stormcrown' && killer) {
    if (!killer.char.mountainlord) { killer.char.mountainlord = 1; markDirty(); }
    broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: `Stormcrown falls to ${killer.char.name}, the Mountainlord of the Stonebough Spur!` });
  }
  // Endless Depths loot. A Warden (P7-5 elite) drops one guaranteed Heroic+ piece (BGS-4: "Epic"
  // is not a tier here — WARDEN_RARITY_WEIGHTS is [0,0,0,80,20]) and unlocks the
  // /dare on this landing; a trash mob rolls the rarity ladder at its own level (e.lv: rarity and
  // item tier climb with the mobs, server/loot.js endlessWeights; the killer's Dare boosts their own
  // odds). Neither runs the boss/bossDaily/party-loot paths.
  const dp = parseDepthsId(zone.id);
  if (dp && e.elite) {
    for (const item of rollWardenLoot(e.lv)) dropLoot(zone, item, e.x, e.z, killer ? killer.id : 0);
    zone.wardenDown = true; // gates /dare on this landing
    if (e.stolen.length) returnStolen(zone, e);
    broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: `The Depths Warden falls${killer ? ` to ${killer.char.name}` : ''}! Speak /dare to carry its curse deeper.` });
    broadcastZone(zone.id, { t: 'ev', k: 'wardendown' }); // WP-2A: additive — HZ-C, loot/chat above untouched
    return;
  }
  if (dp && !def.boss) {
    for (const item of rollDepthLoot(dp.landing, killer?.dareStacks || 0, killer?.diveBonus || 1, e.lv)) dropLoot(zone, item, e.x, e.z, killer ? killer.id : 0);
    if (e.stolen.length) returnStolen(zone, e);
    return;
  }
  // THE ENDLESS CLIMB, the same two rails mirrored (plan §3.6). The one difference that shows is the
  // NAME: a bough warden is one of five banded sky wardens (server/climb.js CLIMB_WARDENS), so the
  // chat line reads the enemy's own `e.name` rather than a literal, and a player who felled The
  // Hivewind at bough 10 is told so. Still elite, NEVER boss:true, so neither rail touches the
  // boss/bossDaily/party-loot paths and no warden can ever roll a boss gear-set piece.
  const cbp = parseClimbId(zone.id);
  if (cbp && e.elite) {
    for (const item of rollWardenLoot(e.lv)) dropLoot(zone, item, e.x, e.z, killer ? killer.id : 0);
    zone.wardenDown = true; // gates /dare on this bough
    if (e.stolen.length) returnStolen(zone, e);
    broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: `${e.name || 'The Climb Warden'} falls${killer ? ` to ${killer.char.name}` : ''}! Speak /dare to carry its curse higher.` });
    broadcastZone(zone.id, { t: 'ev', k: 'wardendown' }); // additive, the same frame the Depths send
    return;
  }
  if (cbp && !def.boss) {
    for (const item of rollClimbLoot(cbp.bough, killer?.dareStacks || 0, killer?.diveBonus || 1, e.lv)) dropLoot(zone, item, e.x, e.z, killer ? killer.id : 0);
    if (e.stolen.length) returnStolen(zone, e);
    return;
  }
  // PB-6: the FIRST kill of the (UTC) day per boss-TYPE per character keeps the generous drop
  // table (a daily hook); the standing table is tighter. Stamp is on the persisted char record.
  let firstOfDay = false;
  if (def.boss && killer) {
    const today = new Date().toISOString().slice(0, 10);
    if (!killer.char.bossDaily) killer.char.bossDaily = {};
    if (killer.char.bossDaily[e.type] !== today) {
      firstOfDay = true;
      killer.char.bossDaily[e.type] = today;
      markDirty();
    }
  }
  // BGS-1: `char` feeds the set row's dedupe scan (rollSetPiece), and the SAME firstOfDay flag that
  // already picks the generous gear weights also promotes the set row's 0.5 chance to a guarantee.
  for (const item of rollDrops(def.drops, { firstOfDay, char: killer ? killer.char : null })) {
    dropLoot(zone, item, e.x, e.z, killer ? killer.id : 0);
  }
  // WP-4B: Blight-spawn splitter — on its killing blow, spawn 1-2 blightling adds at
  // ~40% of its own hp/dmg. This fires on death, not on a tick (unlike gloomBurrow's
  // tick-time ambush above) — blightling itself has no split logic, so this is capped at
  // one generation regardless of how the blightspawn died (player kill OR a boss summon).
  if (e.type === 'blightspawn') {
    const n = 1 + (Math.random() < 0.5 ? 1 : 0); // 1-2 adds
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sx = e.x + Math.cos(a) * 1.5;
      const sz = e.z + Math.sin(a) * 1.5;
      if (isWalkableWorld(zone.dungeon, sx, sz, 0.4)) {
        const add = makeEnemy('blightling', sx, sz, zone.id);
        add.temporary = true;
        zone.enemies.push(add);
        broadcastZone(zone.id, { t: 'ev', k: 'e+', e: publicEnemy(add) });
      }
    }
  }
  // H4/A3: stolen gear goes back to its owner (online or offline), NEVER a free-for-all floor
  // drop a third party can grab, and never destroyed for an offline victim.
  if (e.stolen.length) returnStolen(zone, e);
  if (def.boss) {
    broadcastZone(zone.id, { t: 'chat', id: 0, name: '', text: `${def.name} has been slain by ${killer ? killer.char.name : 'the warren'}!` });
  }
}
