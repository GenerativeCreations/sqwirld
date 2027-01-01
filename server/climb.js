import { S } from './state.js';
import { parseClimbId, climbBand, hashStr, mulberry32, CLIMB_LEVEL_BASE } from '../shared/dungeon.js';
import { buildOneZone } from './zones.js';
import { getParty } from './party.js';

// Per-shard soft cap, SEPARATE from A6's world-wide MAX_PLAYERS (HZ-H), and separate from the
// Depths' own cap so one ladder cannot be tuned into the other by accident. Env-overridable so
// tests can force new shards with a small population.
const CLIMB_SHARD_CAP = Number(process.env.CLIMB_SHARD_CAP || 12);
const CULL_GRACE_MS = 60000;

const shards = new Map(); // bough:number -> [shard zoneId strings]

export function isClimb(id) { return typeof id === 'string' && id.startsWith('climb:'); }

// THE FOUR SKY CURSES (§3.5). One per bough, deterministic in the bough seed, folded into the
// population scale at build time so they cost nothing per tick. The Dare piles extra ones on top,
// exactly as the Depths' affixes do.
//
// `thinair` is the one genuinely new mechanic in the plan and it is deliberate: every Depths affix
// is a mob-stat multiplier, and on a level whose whole vocabulary is climbing and gliding a
// stamina-regen curse changes WHAT YOU DO. It costs one multiplier read in the player stamina-regen
// path (game.js) and one field on the zone.
const AFFIXES = {
  gusting: { speedMult: 1.35, label: 'Gusting, the wind carries them at you' },
  glare: { aggroBonus: 5, label: 'Glare, the sun is in your eyes and they are not' },
  hailfall: { dmgMult: 1.15, densityMult: 1.2, label: 'Hailfall, the sky throws stones with them' },
  thinair: { staminaRegenMult: 0.6, label: 'Thin air, your breath comes short up here' },
};
const AFFIX_KEYS = Object.keys(AFFIXES);
// A stacked Dare can roll `thinair` more than once (0.6 x 0.6 x ...). Floored so no number of
// stacks can reach zero regen: at zero a climber who ran their bar dry on a bark column could
// never climb or glide again and would be soft-locked on the bough with no way but a fall. The
// floor is the line between "a cruel curse" and "a stuck player", so it is a constant, not a
// judgement call at the call site.
const STAMINA_REGEN_FLOOR = 0.3;
export function affixLabels(affix) { return (affix || []).map((a) => AFFIXES[a]?.label || a); }
// Exported so test/noemdash and test/climbscale can walk the real table rather than a copy.
export const CLIMB_AFFIXES = AFFIXES;

// THE FIVE BANDED WARDENS (§3.6), indexed by climbBand: band 0 is bough 5, band 1 is bough 10, and
// band 4 is every milestone from 25 up, the endless one, mirroring The Empty Above. `type` is an
// ENEMY_TYPES key and every one of them is a NON-boss already in the game:
//   shrike and hornet are the two flyers the Depths' own mix already carries, so no new bestiary
//   entry is needed at the low bands; `condor` is a non-boss elite by design ("the Depths-Warden
//   convention: gold nameplate, no zone seal", server/enemies.js:267-271), which makes it the
//   correct chassis for the three high bands.
// `hp` / `dmg` are the per-warden premium ON TOP of the shared x4 hp / x1.5 dmg warden multiplier:
// only "Stormcrown's Get" carries one, because §3.6 calls it a heavier condor and because it has a
// job to do five boughs before the bough-25 Regalia hoard it advertises.
export const CLIMB_WARDENS = [
  { name: 'The Shrike Marshal', type: 'shrike', hp: 1, dmg: 1 },
  { name: 'The Hivewind', type: 'hornet', hp: 1, dmg: 1 },
  { name: 'The Long Drifter', type: 'condor', hp: 1, dmg: 1 },
  { name: "Stormcrown's Get", type: 'condor', hp: 1.25, dmg: 1.15 },
  { name: 'The Nameless Wing', type: 'condor', hp: 1, dmg: 1 },
];
// Total for every bough, the way climbReachName is: a milestone past the last named band is
// The Nameless Wing forever.
export function climbWarden(N) { return CLIMB_WARDENS[Math.min(CLIMB_WARDENS.length - 1, climbBand(N))]; }

// The population for bough N: the sky bestiary (the two Depths flyers plus the Aerie's condor, a
// thornbeast for a ground threat and a waxborn for chaff), scaled up per bough on the Depths' OWN
// curves. Level, HP, damage and XP all climb (HZ-D: makeEnemy stamps these as per-entity
// overrides); density ramps gently so a bough stays tense rather than a wall. The curves are
// transcribed deliberately: two endless ladders whose difficulty curves disagree would be a
// balance argument nobody asked for, and test/climbscale.js is the fitness gate either way.
// worldSeed makes the curse deterministic per bough; dareStacks piles on extra curses.
export function climbPopulation(zoneId, worldSeed = 0, dareStacks = 0) {
  const cp = parseClimbId(zoneId);
  if (!cp) return { acorns: 0, nodes: {} };
  const N = cp.bough;

  // one base curse from the bough seed; the Dare adds one more per stack (same stream, so varied).
  const rand = mulberry32((worldSeed ^ hashStr('climb:affix:' + N)) >>> 0);
  const affix = [AFFIX_KEYS[Math.floor(rand() * AFFIX_KEYS.length)]];
  for (let i = 0; i < dareStacks; i++) affix.push(AFFIX_KEYS[Math.floor(rand() * AFFIX_KEYS.length)]);

  // hpMult carries the same flat "elite of the sky" premium (1.18) the Depths give the deep, then
  // climbs per bough; curses multiply in.
  let hpMult = 1.18 + 0.12 * N;
  let dmgMult = 1 + 0.08 * N;
  let speedMult = 1; let aggroBonus = 0; let densityMult = 1; let staminaRegenMult = 1;
  for (const a of affix) {
    const f = AFFIXES[a];
    if (f.hpMult) hpMult *= f.hpMult;
    if (f.dmgMult) dmgMult *= f.dmgMult;
    if (f.speedMult) speedMult *= f.speedMult;
    if (f.aggroBonus) aggroBonus += f.aggroBonus;
    if (f.densityMult) densityMult *= f.densityMult;
    if (f.staminaRegenMult) staminaRegenMult *= f.staminaRegenMult;
  }
  staminaRegenMult = Math.max(STAMINA_REGEN_FLOOR, staminaRegenMult);

  const pop = {
    scatter: Math.min(32, Math.round((14 + 0.4 * N) * densityMult)),
    minDist: 14,
    // All five types exist today with existing art and existing behaviour (§3.6): no new enemies,
    // no new assets. Two flyers lead the mix because the sky should read as a sky.
    mix: [
      { type: 'shrike', w: 0.34 },
      { type: 'hornet', w: 0.30 },
      { type: 'condor', w: 0.16 },
      { type: 'thornbeast', w: 0.12 },
      { type: 'waxborn', w: 0.08 },
    ],
    acorns: 0,
    nodes: {},
    // THE ONE NUMBER, READ NOT TYPED. zoneDefOf displays a bough as [CLIMB_LEVEL_BASE + N,
    // CLIMB_LEVEL_BASE + 2 + N] from this same import, so the displayed level and the fought level
    // are the same constant read twice. The Depths' display/scale desync hazard cannot exist here,
    // and the future move of the base to 60 is a one-line edit in shared/dungeon.js plus the
    // char.reentryClimb migration.
    scale: { lv: CLIMB_LEVEL_BASE + N, hpMult, dmgMult, speedMult, aggroBonus, xpMult: 1 + 0.10 * N },
    affix,
    // The player-side knob. Rides the zone (zones.js stashes it beside zone.affix) and is read in
    // game.js's regen branch; 1 for every bough whose curse is not thinair, and for every zone in
    // the game that is not a bough.
    staminaRegenMult,
  };
  // MILESTONE WARDEN, every fifth bough: x4 hp, x1.5 dmg, x3 xp atop the bough+curse scale, plus
  // the band's own premium. NEVER boss:true (HZ-E), which is not a style note: boss:true drags in
  // the zone seal, the bossDaily path and the party-loot path, and would make a warden eligible for
  // the boss-gear-set roll, which the plan explicitly does not want (an endless mode that hands out
  // set pieces from trash trivialises seven authored bosses). zones.js flags it e.elite and names it.
  if (N % 5 === 0) {
    const w = climbWarden(N);
    pop.warden = {
      lv: CLIMB_LEVEL_BASE + N,
      hpMult: hpMult * 4 * w.hp,
      dmgMult: dmgMult * 1.5 * w.dmg,
      speedMult,
      aggroBonus,
      xpMult: (1 + 0.10 * N) * 3,
      // The two fields the Depths' warden does not need: WHICH type to instantiate and WHAT to
      // call it. zones.js reads both instead of picking from the zone's mix.
      type: w.type,
      name: w.name,
    };
  }
  return pop;
}

// --- TREASURE GROWS WITH HEIGHT -------------------------------------------------------------
// A DIRECT COPY of depthsChestPlan (server/depths.js:103-114), tier for tier, and copying rather
// than re-deriving is the point (§3.8): two endless ladders whose treasure curves disagree would be
// a balance argument nobody asked for, and test/chesttier.mjs already pins tier to silhouette.
//
// Chest TIER is the single knob: it drives the loot table (loot.js rollChest) AND the chest's
// on-screen size (entities.js chestGrade, T1 cache / T2-3 chest / T4 trove / T5+ hoard). So the
// curve is read by the player as SILHOUETTE: the boxes literally get bigger as you climb.
//
//   bough          plan            grade seen
//   1-4            2 x tier 2      "chest"
//   5,10,15,...    1 x tier 5      "HOARD"  (tier 6 from bough 20, tier 7 from bough 30)
//   6-9            2 x tier 3      "chest"
//   11-19 (non-5)  2 x tier 4      "trove"
//   21+   (non-5)  3 x tier 4      "trove"  height past the tier ceiling pays in COUNT, not size
//
// The every-fifth milestone keeps its monopoly on the hoard silhouette, which is what makes the
// warden boughs read as the marquee stops from across the bough.
export function climbChestPlan(bough) {
  const N = Math.max(1, Math.floor(bough));
  // ACT IV: the T7 graduation at 30 is COPIED from depthsChestPlan, not decided here. The two
  // ladders are one curve by design and test/climbscale.js asserts them equal for boughs 1-40
  // precisely so a re-tune of one cannot silently fork the other — which is exactly what the
  // Depths-side edit did until this line followed it. If one moves, both move.
  if (N % 5 === 0) return { n: 1, tier: N >= 30 ? 7 : N >= 20 ? 6 : 5 };
  if (N <= 4) return { n: 2, tier: 2 };
  if (N <= 9) return { n: 2, tier: 3 };
  if (N <= 19) return { n: 2, tier: 4 };
  return { n: 3, tier: 4 };
}

// Build (or return the cached) climb instance and register its shard. dareStacks (the building
// climber's) bakes extra curses into a freshly-minted bough.
export function buildClimbZone(zoneId, dareStacks = 0) {
  if (S.zones.has(zoneId)) return S.zones.get(zoneId);
  const zone = buildOneZone(zoneId, S.worldSeed, climbPopulation(zoneId, S.worldSeed, dareStacks));
  zone.emptySince = 0;
  S.zones.set(zoneId, zone);
  const { bough } = parseClimbId(zoneId);
  const list = shards.get(bough) || [];
  if (!list.includes(zoneId)) list.push(zoneId);
  shards.set(bough, list);
  return zone;
}

// Which shard of `bough` should p enter? Party cohesion is ABSOLUTE: if any party member is already
// on a shard of this bough, join it (cap ignored). Else the first shard under the soft cap. Else
// mint a fresh parallel shard. Returns the shard zone id (built and cached).
export function resolveClimbShard(p, bough) {
  const list = shards.get(bough) || [];
  const party = getParty(p);
  if (party) {
    for (const id of list) {
      const z = S.zones.get(id);
      if (z && [...z.players].some((pid) => party.members.has(pid))) return id;
    }
  }
  for (const id of list) {
    const z = S.zones.get(id);
    if (z && z.players.size < CLIMB_SHARD_CAP) return id;
  }
  const k = list.length; // first shard is bare `climb:N` (matches the Skyward Door); then #1, #2...
  const id = k === 0 ? `climb:${bough}` : `climb:${bough}#${k}`;
  buildClimbZone(id, p.dareStacks || 0); // the builder's Dare curses the fresh bough
  return id;
}

// Reap climb instances that have been empty past the grace window (HZ-F: only climb ids, never a
// zone with players; a culled bough is rebuilt on demand, generation is deterministic).
export function cullClimb(now) {
  for (const [bough, list] of shards) {
    for (let i = list.length - 1; i >= 0; i--) {
      const id = list[i];
      const z = S.zones.get(id);
      if (!z) { list.splice(i, 1); continue; }
      if (z.players.size > 0) { z.emptySince = 0; continue; }
      if (!z.emptySince) { z.emptySince = now; continue; }
      if (now - z.emptySince > CULL_GRACE_MS) {
        S.zones.delete(id);
        list.splice(i, 1);
      }
    }
    if (list.length === 0) shards.delete(bough);
  }
}

// test/debug hook
export function _climbShardCount(bough) { return (shards.get(bough) || []).length; }
