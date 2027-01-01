// Endless Depths (P7): the instance manager. Landings are lazily built, party-cohesive sharded,
// and culled when empty. Generation itself is deterministic + shared (shared/dungeon.js) — this
// module only decides WHICH shard a diver enters and reaps the empties.
import { S } from './state.js';
import { parseDepthsId, hashStr, mulberry32 } from '../shared/dungeon.js';
import { buildOneZone } from './zones.js';
import { getParty } from './party.js';

// Per-shard soft cap — SEPARATE from A6's world-wide MAX_PLAYERS (HZ-H). Env-overridable so tests
// can force new shards with a small population.
const DEPTHS_SHARD_CAP = Number(process.env.DEPTHS_SHARD_CAP || 12);
const CULL_GRACE_MS = 60000;

const shards = new Map(); // landing:number -> [shard zoneId strings]

export function isDepths(id) { return typeof id === 'string' && id.startsWith('depths:'); }

// Floor affixes (P7-5): each landing carries one deterministic affix, folded into the P7-3 scale
// hooks at build time (zero per-tick cost). The Dare piles extra affixes on top.
const AFFIXES = {
  frenzied: { dmgMult: 1.25, speedMult: 1.25, label: 'Frenzied, mobs hit harder and faster' },
  swarming: { densityMult: 1.4, label: 'Swarming, the packs run thick' },
  ironhide: { hpMult: 1.3, label: 'Ironhide, hides turned to bark' },
  gloom: { aggroBonus: 4, label: 'Gloom, they sense you from farther off' },
};
const AFFIX_KEYS = Object.keys(AFFIXES);
export function affixLabels(affix) { return (affix || []).map((a) => AFFIXES[a]?.label || a); }

// The population for landing N: a pool of the deep-zone bestiary (Hollow Deep grubs/crawlers +
// Roots/Canopy predators), scaled up per floor. Level, HP, damage and XP all climb with depth
// (HZ-D — makeEnemy stamps these as per-entity overrides); density ramps gently so the landings
// stay tense but not a wall. Curves are start points — the depth-scaling test is the fitness gate.
// worldSeed makes the affix deterministic per landing; dareStacks (P7-5) piles on extra affixes.
export function depthsPopulation(zoneId, worldSeed = 0, dareStacks = 0) {
  const dp = parseDepthsId(zoneId);
  if (!dp) return { acorns: 0, nodes: {} };
  const N = dp.landing;

  // one base affix from the landing seed; the Dare adds one more per stack (same stream → varied).
  const rand = mulberry32((worldSeed ^ hashStr('depths:affix:' + N)) >>> 0);
  const affix = [AFFIX_KEYS[Math.floor(rand() * AFFIX_KEYS.length)]];
  for (let i = 0; i < dareStacks; i++) affix.push(AFFIX_KEYS[Math.floor(rand() * AFFIX_KEYS.length)]);

  // hpMult carries a flat "elite of the deep" premium (1.18) so even the frailest surface mob is
  // meaty at landing 1, then climbs per floor; affixes multiply in.
  let hpMult = 1.18 + 0.12 * N;
  let dmgMult = 1 + 0.08 * N;
  let speedMult = 1; let aggroBonus = 0; let densityMult = 1;
  for (const a of affix) {
    const f = AFFIXES[a];
    if (f.hpMult) hpMult *= f.hpMult;
    if (f.dmgMult) dmgMult *= f.dmgMult;
    if (f.speedMult) speedMult *= f.speedMult;
    if (f.aggroBonus) aggroBonus += f.aggroBonus;
    if (f.densityMult) densityMult *= f.densityMult;
  }

  const pop = {
    scatter: Math.min(32, Math.round((14 + 0.4 * N) * densityMult)), // ~14 → ~22 by N=20, swarming pushes higher
    minDist: 14,
    mix: [
      { type: 'rotgrub', w: 0.30 },
      { type: 'gloomcrawler', w: 0.24 },
      { type: 'rootling', w: 0.20 },
      { type: 'thornbeast', w: 0.12 },
      { type: 'hornet', w: 0.09 },
      { type: 'shrike', w: 0.05 },
    ],
    acorns: 0,
    nodes: {},
    // WP-4C/HZ-4-D: the Depths entry moved from the Canopy (L15) to the Sunless Root (L33) —
    // zoneDefOf (shared/dungeon.js) already displays landings as [33+N, 35+N]; this scale.lv MUST
    // track that same 33+N offset (was 15+N, the pre-move Canopy-frontier level) or the displayed
    // level and the actual mob level desync (landing 1 reads "L34+" but mobs fight like lv16).
    // hpMult/dmgMult/xpMult curves are untouched — only the level number moves to match display.
    scale: { lv: 33 + N, hpMult, dmgMult, speedMult, aggroBonus, xpMult: 1 + 0.10 * N },
    affix,
  };
  // milestone Warden (P7-5): one elite guardian on every 5th landing — ×4 HP, ×1.5 dmg atop the
  // landing+affix scale. NEVER boss:true (HZ-E); buildOneZone flags it e.elite + names it.
  if (N % 5 === 0) {
    pop.warden = { lv: 33 + N, hpMult: hpMult * 4, dmgMult: dmgMult * 1.5, speedMult, aggroBonus, xpMult: (1 + 0.10 * N) * 3 };
  }
  return pop;
}

// --- X-3: TREASURE GROWS WITH DEPTH ----------------------------------------------------
// Chest TIER is the single knob: it drives the loot table (loot.js rollChest) AND the chest's
// on-screen size (entities.js chestGrade — T1 cache / T2-3 chest / T4 trove / T5+ hoard). So the
// curve below is read by the player as SILHOUETTE: the boxes literally get bigger as you descend.
//
//   landing        plan            grade seen
//   1-4            2 × tier 2      "chest"  — starter caches, the descent's small change
//   5,10,15,…      1 × tier 5      "HOARD"  — the P7-4 milestone cache, unchanged
//   6-9            2 × tier 3      "chest"  — one step up, still not worth a detour on its own
//   11-19 (non-5)  2 × tier 4      "trove"  — banded, obviously richer
//   21+   (non-5)  3 × tier 4      "trove"  — depth past the tier ceiling pays in COUNT, not size
//
// Why the baseline stops at tier 4: the every-5th milestone cache must stay the biggest thing on
// screen (spec §2). A T5 hoard next to T4 troves reads instantly at a glance; a T5 baseline would
// make the milestone just "another one of those". Depth beyond landing 20 therefore adds a third
// trove rather than a fifth tier — the milestone keeps its monopoly on the hoard silhouette.
export function depthsChestPlan(landing) {
  const N = Math.max(1, Math.floor(landing));
  if (N % 5 === 0) return { n: 1, tier: N >= 30 ? 7 : N >= 20 ? 6 : 5 };
  if (N <= 4) return { n: 2, tier: 2 };
  if (N <= 9) return { n: 2, tier: 3 };
  if (N <= 19) return { n: 2, tier: 4 };
  return { n: 3, tier: 4 };
}

// Build (or return the cached) depths instance and register its shard. dareStacks (the building
// diver's, P7-5) bakes extra affixes into a freshly-minted landing.
export function buildDepthsZone(zoneId, dareStacks = 0) {
  if (S.zones.has(zoneId)) return S.zones.get(zoneId);
  const zone = buildOneZone(zoneId, S.worldSeed, depthsPopulation(zoneId, S.worldSeed, dareStacks));
  zone.emptySince = 0;
  S.zones.set(zoneId, zone);
  const { landing } = parseDepthsId(zoneId);
  const list = shards.get(landing) || [];
  if (!list.includes(zoneId)) list.push(zoneId);
  shards.set(landing, list);
  return zone;
}

// Which shard of `landing` should p enter? Party cohesion is ABSOLUTE (§2.4): if any party member
// is already on a shard of this landing, join it (cap ignored). Else the first shard under the
// soft cap. Else mint a fresh parallel shard. Returns the shard zone id (built + cached).
export function resolveShard(p, landing) {
  const list = shards.get(landing) || [];
  const party = getParty(p);
  if (party) {
    for (const id of list) {
      const z = S.zones.get(id);
      if (z && [...z.players].some((pid) => party.members.has(pid))) return id;
    }
  }
  for (const id of list) {
    const z = S.zones.get(id);
    if (z && z.players.size < DEPTHS_SHARD_CAP) return id;
  }
  const k = list.length; // first shard is bare `depths:N` (matches the canopy portal); then #1, #2…
  const id = k === 0 ? `depths:${landing}` : `depths:${landing}#${k}`;
  buildDepthsZone(id, p.dareStacks || 0); // the builder's Dare curses the fresh landing (P7-5)
  return id;
}

// Reap depths instances that have been empty past the grace window (HZ-F: only depths ids, never
// a zone with players; a culled landing is rebuilt on demand — generation is deterministic).
export function cullDepths(now) {
  for (const [landing, list] of shards) {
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
    if (list.length === 0) shards.delete(landing);
  }
}

// test/debug hook
export function _depthsShardCount(landing) { return (shards.get(landing) || []).length; }
