// Zone runtime: builds each zone's dungeon, populates enemies/acorns/forage
// nodes, wires portals, and implements density-adaptive respawn delays.

import {
  generateZone, ZONE_DEFS, zoneDefOf, parseDepthsId, parseClimbId, CLIMB_ENTRY_ZONE,
  tileToWorld, worldToTile, randomFloorWorld, mulberry32,
  heightAtWorld, topHeightAt, inSafeBubble, canMoveTo, TILE, resolveHeight, layersAt,
} from '../shared/dungeon.js';
import {
  validatePatrolLoop, patrolLoopsOf, wanderRadius, PATROL_WANDER_MAX,
} from '../shared/patrolpath.js';
import { reachable } from '../shared/reachability.js';
import { sanitizeTier } from '../shared/leveledit.js';
import { S, nid, round2 } from './state.js';
import { makeEnemy, ENEMY_TYPES } from './enemies.js';
import { makeNode } from './professions.js';
import { besideSolid } from './reach.js';
import { NPC_DEFS, STATION_DEFS, sanitizeCustomNpc, NPC_EMOTES } from './npcs.js';
import { BASES, RARITIES } from '../shared/items.js';
// X-3: the landing→chest-tier curve lives with the rest of the depth scaling (depths.js). This is
// a cycle (depths.js imports buildOneZone from here) but a benign one — both sides only touch the
// other's exports at CALL time, never at module-evaluation time.
import { depthsChestPlan } from './depths.js';
// THE ENDLESS CLIMB: the bough→chest-tier curve, for the same reason and on the same terms (the
// cycle is climb.js importing buildOneZone from here; both sides are call-time only).
import { climbChestPlan } from './climb.js';

// P12-1 — THE CROSS-STORE QUEST-GIVER ESCALATION (plan §5.2, generalised past custom NPCs per the
// owner's "any quest … assigned to any npc" amendment). Another benign call-time-only cycle, the
// depths.js one directly below's twin.
//
// WHAT THIS IS NOT: it is NOT a relaxation of npcs.js sanitizeCustomNpc, whose `kind: 'townsfolk'`
// stays FORCED and never read from input. That two-word line is the allowlist, and making it
// conditional would turn an invariant into a policy to be re-argued at every future call site.
//
// WHAT IT IS: a reference resolved against a SECOND owner-gated store. An NPC becomes a quest-giver
// only when the sanitized quest store says a quest is hung on its key — never because a level draft
// said so. A hostile draft claiming to be the Guildmaster resolves against this store or resolves
// to nothing, and an unresolvable reference leaves a mute townsfolk: the same shape as the unknown
// station key skipped below, and as pois.loot's BASES check. Never a crash, never an escalation.
//
// The escalated def is a COPY (NPC_DEFS entries are shared module objects — mutating one would
// escalate that NPC in every zone, forever, including after the store entry is deleted) and gains
// exactly `kind:'quest'`: no stock, no prof, no master, no bank. Everything it can SAY is already
// through the chat filter; everything it can GIVE is already clamped by the quest sanitizer.
// Old Burr is untouched by construction — the store refuses to hang anything on him.
import { questStoreHasGiver } from './quests-store.js';

// Is this spot in the ring of ground round a climbable tree where you walk up to take hold of it?
export const atTreeFoot = (d, p) => (d.pois?.canopyTrees || []).some((t) => { const c = tileToWorld(t.tx, t.ty); return Math.hypot(p.x - c.x, p.z - c.z) < ((t.r || 1) + 1.6) * 2; });
function questGiverEscalated(key, def) {
  if (def.kind !== 'townsfolk') return def;      // only a townsfolk is ever escalated
  if (!questStoreHasGiver(key)) return def;      // …and only when the store names it
  return { ...def, kind: 'quest' };
}

export function refreshQuestGivers() {
  for (const zone of S.zones.values()) {
    for (const n of zone.npcs || []) {
      if (!n.rawDef) continue;
      n.def = questGiverEscalated(n.key, n.rawDef);
    }
  }
}

const ACORN_BASE_RESPAWN = 20000;

const CHEST_PLAN = {
  meadow: { n: 3, tier: 1 }, cellar: { n: 3, tier: 2 }, warren: { n: 3, tier: 3 },
  roots: { n: 3, tier: 4 }, canopy: { n: 3, tier: 5 }, drey: { n: 1, tier: 1 },
  bramblewood: { n: 3, tier: 2 }, firsthollow: { n: 1, tier: 1 }, // one starter chest in the tutorial nook
  hollowdeep: { n: 3, tier: 5 },
  rotheart: { n: 3, tier: 5 }, // WP-4B: same T5 tier as hollowdeep (master plan §4.1: more of the same T5 bases)
  // WP-4C: tier 6 — the real ceiling. (Historical note: this row shipped while rollChest still
  // clamped to Math.min(5, tier), so it degraded to T5 loot. WP-4E landed the fix — loot.js now
  // clamps to 6 and the chest rarity table has a genuine tier-6 row — so T6 is live, not aspirational.)
  sunlessroot: { n: 3, tier: 6 },
  // THE ELDERWOOD (W10-B): a climb rewarded with loot — the Spiral's summit tier drops the T6
  // ceiling like the Sunless Root.
  elderwood1: { n: 2, tier: 5 },
  elderwood2: { n: 1, tier: 5 },
  elderwood3: { n: 2, tier: 6 },
  // X-3 / atlas F6: elderwood4-5 + the whole Stonebough Spur used to spawn ZERO chests — the five
  // HARDEST zones in the world (L38-45, above Skyreaver) were the only ones with no treasure at
  // all. The reward curve has to peak where the difficulty peaks, so they all take the T6 ceiling;
  // counts stay lean because these are short, dense, boss-gated decks, not farming grounds.
  elderwood4: { n: 2, tier: 6 },
  elderwood5: { n: 1, tier: 6 }, // the Sunthrone summit: one hoard beside Skyreaver's perch
  stonebough: { n: 1, tier: 6 }, // the Crossing is a threshold, not a floor — a single cache
  scarp: { n: 2, tier: 6 },
  aerie: { n: 1, tier: 6 },      // Stormcrown's nest — one hoard; the boss table is the real prize
  // ACT IV — THE SHADE. The first T7 chests in the game, which is the reward curve peaking where
  // the difficulty peaks exactly as the F6 pass argued: nothing above the Sunless Root may pay less
  // than it does, and the Shade sits two rungs above it. Counts stay lean for the same reason the
  // Spur's do (short, dense, boss-gated decks, not farming grounds), and the Throne takes one
  // because Graveclaw's own table is the real prize there.
  shadegate: { n: 2, tier: 7 },
  coldmarrow: { n: 2, tier: 7 },
  watchthrone: { n: 1, tier: 7 },
};

// Exported (WP-4) so the balance gate can DERIVE its coverage from the live populations: every mob
// type placed here must have a balance Z-row, or `balance-report.js --assert` (→ CI) fails. This is
// the enforcement arm — a populated mob can no longer skip TTK/TTB testing silently.
export const POPULATIONS = {
  meadow: { scatter: 36, minDist: 16, mix: [{ type: 'fieldmouse', w: 0.45 }, { type: 'dungbeetle', w: 0.35 }, { type: 'thornling', w: 0.20 }], acorns: 80, nodes: { berrybush: 10, mushroom: 2 } },
  bramblewood: { scatter: 26, minDist: 16, mix: [{ type: 'thornling', w: 0.5 }, { type: 'spiderling', w: 0.3 }, { type: 'dungbeetle', w: 0.2 }], acorns: 55, nodes: { berrybush: 8, mushroom: 4 } },
  cellar: { packs: [{ type: 'rat', w: 0.7 }, { type: 'spider', w: 0.3 }], packSize: [2, 4], acorns: 60, nodes: { berrybush: 8, mushroom: 4 } },
  warren: { scatter: 40, minDist: 24, mix: [{ type: 'spiderling', w: 0.5 }, { type: 'broodspider', w: 0.3 }, { type: 'bat', w: 0.2 }], acorns: 70, nodes: { berrybush: 6, mushroom: 8, sapnode: 4 } },
  roots: { scatter: 34, minDist: 24, mix: [{ type: 'rootling', w: 0.7 }, { type: 'thornbeast', w: 0.3 }], acorns: 50, nodes: { berrybush: 5, mushroom: 4, sapnode: 10 } },
  canopy: { scatter: 30, minDist: 20, mix: [{ type: 'hornet', w: 0.55 }, { type: 'shrike', w: 0.45 }], acorns: 40, nodes: { berrybush: 5, sapnode: 6, mushroom: 4 } },
  drey: { acorns: 10, nodes: {} },
  // SECOND TOWN P1: the Boughmarket is a SAFE hub — no enemy mix/packs (so it needs no balance
  // Z-rows; balance-coverage stays green), just a little market life: a few acorns + berry stalls.
  boughmarket: { acorns: 14, nodes: { berrybush: 4 } },
  // P13-2 WP-3E: town three, the same shape and for the same reason — NO `mix`/`packs`, so
  // balance-report.js --assert needs no new Z-row and balance-coverage stays green with zero
  // balance edits (the precedent is the row above). A little forage under the roots and nothing
  // else: the Hold's draw is the view, and a safe zone that pays out is a farm route, not a town.
  summithold: { acorns: 12, nodes: { berrybush: 4, sapnode: 2 } },
  firsthollow: { scatter: 5, minDist: 4, mix: [{ type: 'fieldmouse', w: 1 }], acorns: 6, nodes: { berrybush: 3 } }, // tutorial: 5 weak mice (~first level) + acorns + a forage corner
  glade: { acorns: 25, nodes: { berrybush: 5 } }, // safe cozy forage nook — no enemies
  hollowdeep: { scatter: 38, minDist: 22, mix: [{ type: 'rotgrub', w: 0.62 }, { type: 'gloomcrawler', w: 0.38 }], acorns: 45, nodes: { mushroom: 8, sapnode: 6, berrybush: 3 } },
  // WP-4B: hollowed is the fodder majority so blightspawn's death-split reads as the
  // zone's signature trick rather than the norm (mirrors hollowdeep's rotgrub/gloomcrawler split).
  rotheart: { scatter: 40, minDist: 24, mix: [{ type: 'hollowed', w: 0.65 }, { type: 'blightspawn', w: 0.35 }], acorns: 48, nodes: { mushroom: 8, sapnode: 7, berrybush: 3 } },
  // WP-4C: gravecap (ranged/AoE) is the minority so its telegraph reads as a distinct
  // threat against the rootwyrm brute majority ("hits like a truck, no trick").
  sunlessroot: { scatter: 42, minDist: 26, mix: [{ type: 'rootwyrm', w: 0.6 }, { type: 'gravecap', w: 0.4 }], acorns: 50, nodes: { mushroom: 9, sapnode: 8, berrybush: 3 } },

  oakheart: { acorns: 4, nodes: {} }, // a few acorns tucked in the heartwood; no enemies
  roost: { acorns: 3, nodes: {} },    // the lookout chamber; no enemies

  // THE ELDERWOOD (W10-B / E8 "Elderwood fauna & the First Drey"): the real sky bestiary,
  // NATIVELY statted to the L33–40 band (server/enemies.js — no pop.scale, like the Sunless
  // Root's gravecap/rootwyrm). coilruns coil the low boughs (levels 1-2, ambush snakes);
  // peckwardens perch the Spiral trunk (level 3, ranged turrets) — E8: "Peckwardens season
  // levels 3-4." Match balance-report.js --assert's elderwood rows. The rest dens near spawn
  // stay enemy-free (scatter skips within minDist of the spawn).
  elderwood1: { scatter: 14, minDist: 14, mix: [{ type: 'coilrun', w: 1 }], acorns: 30, nodes: { berrybush: 4, sapnode: 3 } },
  elderwood2: { scatter: 5, minDist: 8, mix: [{ type: 'coilrun', w: 1 }], acorns: 14, nodes: { berrybush: 3 } }, // sparse/safe-ish interior
  elderwood3: { scatter: 16, minDist: 16, mix: [{ type: 'peckwarden', w: 0.55 }, { type: 'coilrun', w: 0.45 }], acorns: 28, nodes: { berrybush: 4, sapnode: 4 } },
  // Levels 4-5 (E8 crown): peckwardens season level 4 (E8) — trunk-turrets perched on the
  // storm-bare branches — with coilruns coiled in the knothole tunnels. The Sunthrone summit
  // is sparse (Skyreaver IS the encounter — a couple of peckwardens as her perched wing). All
  // NATIVE L33-40 (no pop.scale), so balance-report reads their base stats straight.
  elderwood4: { scatter: 18, minDist: 16, mix: [{ type: 'peckwarden', w: 0.6 }, { type: 'coilrun', w: 0.4 }], acorns: 26, nodes: { berrybush: 4, sapnode: 3 } },
  elderwood5: { scatter: 6, minDist: 18, mix: [{ type: 'peckwarden', w: 1 }], acorns: 18, nodes: { berrybush: 3 } },
  // THE STONEBOUGH SPUR (E9/E10) — mineral, wind-scoured, tuned ABOVE Skyreaver. The Crossing is a
  // near-empty threshold (a couple of condors drifting in on the wind); the Scarp's Boneledge is
  // circled by carrion CONDORS placed as ELITES (pop.elite → gold nameplate, no seal — the
  // Depths-Warden convention) with Longshadow stalking; the Aerie is sparse (Stormcrown IS the
  // encounter). All NATIVE L41-44 (no pop.scale) so balance-report reads their base stats straight.
  stonebough: { scatter: 3, minDist: 16, mix: [{ type: 'condor', w: 1 }], acorns: 10, nodes: { sapnode: 2 } },
  scarp: { scatter: 4, minDist: 14, mix: [{ type: 'condor', w: 1 }], elite: true, acorns: 16, nodes: { berrybush: 3, sapnode: 3 } },
  aerie: { scatter: 3, minDist: 16, mix: [{ type: 'condor', w: 1 }], elite: true, acorns: 12, nodes: { berrybush: 2 } },
  // ACT IV — THE SHADE (act-scaling §3.5). NO `scale` block, deliberately, exactly as the Elderwood
  // and the Spur carry none: these mobs are statted straight to L47/52/57 in ENEMY_TYPES and their
  // rows read base stats. A pop.scale here would put the numbers in two places and let the balance
  // sheet and the world drift apart.
  //
  // The condor is REUSED at the Gate as the bridge from the Spur (it is the same mountain), so the
  // Gate's mix is the old fauna thinning out under the new. `elite: true` is NOT set on the Gate:
  // the condor is an elite on the Spur where it is the apex, and the Shade is where it stops being
  // one. The Marrow and the Throne keep the flag on their own natives.
  shadegate:   { scatter: 5, minDist: 14, mix: [{ type: 'condor', w: 0.35 }, { type: 'stonewing', w: 0.65 }], acorns: 18, nodes: { berrybush: 3, sapnode: 3 } },
  coldmarrow:  { scatter: 6, minDist: 12, mix: [{ type: 'stonewing', w: 0.4 }, { type: 'marrowgrub', w: 0.6 }], elite: true, acorns: 20, nodes: { mushroom: 4, sapnode: 4, berrybush: 2 } },
  watchthrone: { scatter: 5, minDist: 14, mix: [{ type: 'marrowgrub', w: 0.45 }, { type: 'palewatch', w: 0.55 }], elite: true, acorns: 16, nodes: { berrybush: 2, sapnode: 2 } },
};

function weightedPick(rand, mix) {
  let roll = rand();
  for (const m of mix) {
    roll -= m.w;
    if (roll <= 0) return m.type;
  }
  return mix[0].type;
}

export function buildZones(worldSeed) {
  for (const zoneId of Object.keys(ZONE_DEFS)) S.zones.set(zoneId, buildOneZone(zoneId, worldSeed));
}

// One zone's runtime (dungeon + enemies/acorns/nodes/chests/npcs/portals). Extracted
// so the level editor can rebuild a single edited zone without disturbing the others.
export function buildOneZone(zoneId, worldSeed, popOverride) {
    const dungeon = generateZone(zoneId, worldSeed);
    const rand = mulberry32((worldSeed ^ 0xa5a5) + zoneId.length * 7919);
    // popOverride lets a caller (the Depths instance manager) inject a per-landing population;
    // otherwise the static POPULATIONS map, or an empty pop for custom/editor maps.
    const pop = popOverride || POPULATIONS[zoneId] || { acorns: 0, nodes: {} };
    const def = ZONE_DEFS[zoneId] || zoneDefOf(zoneId); // HZ-B: depths instances get a synthesized def
    const spawnWorld = tileToWorld(dungeon.spawn.tx, dungeon.spawn.ty);

    // --- W12-D · STRANDED PLACEMENT (atlas: the Crownreach pocket) ------------------------
    // randomFloorWorld only promises "a floor tile". elderwood4 carries ~6% of its floor in a
    // pocket the walking BFS cannot enter, and every seed dropped mobs, forage nodes, acorns
    // and (since X-3's F6 rows) chests into it — measured 111 stranded objects in 2160 over 40
    // seeds. Loot you can see and can never reach is worse than no loot.
    //
    // REACHABILITY METHOD: shared/reachability.js `reachable(d)` — the SAME BFS the CI gate
    // (test/zones.js), the editor's beatability ribbon and handleSaveZone already run. It walks
    // (tile, layer-height) states from d.spawn with the real movement rules (4-neighbour steps
    // through canMoveTo, STEP_MAX elevation limits, dual-layer bridge/deck tiles), so "reachable"
    // here means exactly what it means everywhere else in the codebase — no second, drifting
    // definition of walkable. It is deliberately the WALKING graph: climb/glide reach more, so
    // this only ever rejects a tile no walker can stand on, and the generator keeps the pocket
    // as scenery (cheaper and far safer than reshaping the Elderwood geometry).
    //
    // COST: one BFS per zone build — measured 1.5ms (elderwood4) to 43ms (hollowdeep), ~300ms
    // across all 23 static zones at boot, ~4-13ms per Endless Depths shard. Boot-time and
    // shard-creation-time only; nothing per tick.
    //
    // BYTE-COMPATIBILITY: a rejection is the ONLY thing that consumes extra rand(), so every
    // zone with a fully-connected floor (all of them but elderwood3/4 today) lays out
    // identically to before — same seed, same positions.
    const reachedTiles = reachable(dungeon).seenTiles;
    const tileReached = (x, z) => {
      const t = worldToTile(x, z);
      if (t.tx < 0 || t.ty < 0 || t.tx >= dungeon.W || t.ty >= dungeon.H) return false;
      return !!reachedTiles[t.ty * dungeon.W + t.tx];
    };
    // A random floor point the player can actually walk to. Falls back to the raw pick after 24
    // rejections so a pathological level (a broken spawn → an almost-empty BFS) degrades to
    // today's behaviour instead of an empty zone or a spin.
    const reachableFloorWorld = (rnd, minRoomIndex = 0) => {
      let pos = randomFloorWorld(dungeon, rnd, minRoomIndex);
      for (let i = 0; i < 24 && !tileReached(pos.x, pos.z); i++) pos = randomFloorWorld(dungeon, rnd, minRoomIndex);
      return pos;
    };
    // A bush or a chest never stands where people arrive: on the spawn or a doorway it swallowed the squirrel
    // whole. Such a pick is moved with dice of its own, so everything else lands exactly where it did before.
    const doors = [spawnWorld, ...(dungeon.exits || []).map((e) => tileToWorld(e.tx, e.ty))];
    const inTheWay = (p) => doors.some((d) => Math.hypot(p.x - d.x, p.z - d.z) < 5) || atTreeFoot(dungeon, p);
    const standingRoom = (rnd) => {
      let pos = reachableFloorWorld(rnd);
      const own = mulberry32(Math.round(pos.x * 97 + pos.z * 8191) >>> 0);
      for (let i = 0; i < 24 && inTheWay(pos); i++) pos = reachableFloorWorld(own);
      return pos;
    };

    const zone = {
      id: zoneId,
      def,
      dungeon,
      spawnWorld,
      players: new Set(),
      bossLock: 0, // enemy id of the boss sealing this zone (0 = open)
      enemies: [],
      chests: [],
      loots: new Map(),
      nodes: [],
      acorns: [],
      delayed: [],
      npcs: [],
      portals: dungeon.exits.map((e) => {
        const w = tileToWorld(e.tx, e.ty);
        // elev = the layer this door sits on (so the warp only fires when the
        // player is on that floor); toElev = the layer to arrive on at the dest.
        return {
          x: w.x, z: w.z, to: e.to, label: e.label, toTile: e.toTile, toElev: e.toElev,
          // fix/world-notes: a door that names a POI of the level it leads to arrives there
          // (resolved at travel time against the live destination; game.js portalArrival).
          toPoi: e.toPoi || null,
          elev: e.elev !== undefined ? e.elev : topHeightAt(dungeon, e.tx, e.ty),
          r: e.r > 0 ? Math.min(1.6, e.r) : 1.6,   // how near it takes you: a door beside a path takes only who walks into it
          // W10-B (WP-1D): a def-flagged SEALED portal (the Elderwood summit tease) refuses
          // travel with a toast — the way up is gated on the PORTAL, not on geometry a climb
          // could beat (HZ-SeqBreak). Carried through so the loop's portal check can refuse it.
          sealed: !!e.sealed, sealMsg: e.sealMsg || null,
          // W10-B/E8: a BOSS-GATED ascent portal (the Elderwood crown bosses) refuses travel
          // while this zone's def.boss is alive — kill the boss to climb. Same portal-not-
          // geometry discipline as `sealed`; enforced in game.js's portal loop.
          bossGate: !!e.bossGate,
          // ZONE REORDER D3: a FLAG-GATED portal names a per-character boolean on the char
          // record (the Drey's cellar hatch → 'cellarFound'). The portal exists in the shared
          // geometry for everyone — the client regenerates the zone locally from its id + seed,
          // so per-character geometry is structurally impossible (HZ-A) — and the SERVER decides
          // whether it opens, in the same portal loop as the two gate kinds above. A string, not
          // a boolean: it is the name of the field to read.
          flagGate: typeof e.flagGate === 'string' && e.flagGate ? e.flagGate : null,
          // ACT IV: a DEED-gated portal names a quest id AND a persisted grandfather flag, either
          // of which opens it (see the deedGate check in game.js's portal tick for why one key and
          // strict-true could not express this door). Re-built here rather than passed through, so
          // authored geometry can never smuggle an extra field onto a portal.
          deedGate: e.deedGate && typeof e.deedGate.quest === 'string' && e.deedGate.quest
            ? { quest: e.deedGate.quest, flag: typeof e.deedGate.flag === 'string' ? e.deedGate.flag : null }
            : null,
        };
      }),
      // Density-adaptive respawn: crowded spots respawn fast, lonely ones slow.
      // Tuned generous so 2+ players sharing a zone aren't acorn/forage-starved
      // (d=2 ≈ 0.7×, d=4 ≈ 0.43×, vs a lonely 2× ceiling).
      respawnDelay(x, z, base) {
        let density = 0;
        for (const pid of this.players) {
          const p = S.players.get(pid);
          if (p && !p.dead && Math.hypot(p.x - x, p.z - z) <= 30) density++;
        }
        const factor = Math.min(2.0, Math.max(0.18, 1 / (0.5 + 0.45 * density)));
        return base * factor;
      },
      // Roaming respawns (GDD 3.12): fresh random point per the zone's policy.
      roamSpot(e) {
        if (ENEMY_TYPES[e.type]?.boss || ENEMY_TYPES[e.type]?.training) {
          return { x: e.homeX, z: e.homeZ };
        }
        for (let i = 0; i < 40; i++) {
          const candidate = randomFloorWorld(this.dungeon, Math.random, this.dungeon.rooms.length > 1 ? 1 : 0);
          if (!tileReached(candidate.x, candidate.z)) continue; // W12-D: a ROAMING respawn strands a mob just as thoroughly
          if (pop.scatter && Math.hypot(candidate.x - spawnWorld.x, candidate.z - spawnWorld.z) < (pop.minDist || 24)) continue;
          if (inSafeBubble(this.dungeon, def, candidate.x, candidate.z)) continue; // never respawn inside a zone's safe bubble (WP-7)
          if (this.dungeon.pois.bossRoom) {
            const br = this.dungeon.pois.bossRoom;
            const t = worldToTile(candidate.x, candidate.z);
            if (t.tx >= br.x && t.tx < br.x + br.w && t.ty >= br.y && t.ty < br.y + br.h) continue;
          }
          return candidate;
        }
        return { x: e.homeX, z: e.homeZ };
      },
    };

    // This zone's chest plan — a static CHEST_PLAN row, or (for an Endless Depths landing) the
    // depth curve. X-3 resolves it HERE rather than at the chest-spawn site further down so an
    // authored chest with no explicit tier inherits the same tier the random ones get: one
    // mapping, no drift between the editor's chests and the generator's.
    //
    // THE ENDLESS CLIMB reads its own curve the same way, beside the Depths' rather than folded
    // into it: climbChestPlan is a tier-for-tier copy (plan §3.8), so the two ladders agree by
    // construction and a future re-tune of one cannot silently move the other.
    const dp = parseDepthsId(zoneId);
    const cbp = parseClimbId(zoneId);
    const cp = CHEST_PLAN[zoneId]
      || (dp ? depthsChestPlan(dp.landing) : null)
      || (cbp ? climbChestPlan(cbp.bough) : null);

    // --- authored spawn anchors (dungeon.pois.spawns): the level editor pins enemies /
    // nodes / chests to author-chosen tiles. Consumed FIRST; the random populations below
    // fill only the REMAINDER (the pinned-forage precedent, WP-3D, generalized). A zone with
    // no anchors runs byte-identically to before. Each anchor is { id, kind, type, tx, ty }.
    const anchors = Array.isArray(dungeon.pois.spawns) ? dungeon.pois.spawns : [];
    let scatterAnchored = 0;              // authored enemies of a scatter-mix type → shrink the random scatter budget
    const anchoredNode = {};              // per-type authored node count → shrink the random node counts
    let chestAnchored = 0;                // authored chests → shrink the random chest count
    for (const a of anchors) {
      const kind = a.kind || 'enemy';
      const w = tileToWorld(a.tx, a.ty);
      // TREE WORLD V2 (F32): an anchor that carries `elev` (shared/leveledit.js addSpawn) is on THAT
      // layer of its tile, resolved against the live geometry (the layer nearest it, so a platform
      // edited away under it brings it down to what is there rather than leaving it in the air).
      // Without one it is on the ground height, exactly as every anchor always was.
      const anchorElev = Number.isFinite(a.elev) ? (resolveHeight(dungeon, w.x, w.z, a.elev) ?? heightAtWorld(dungeon, w.x, w.z)) : heightAtWorld(dungeon, w.x, w.z);
      if (kind === 'node') {
        const node = makeNode(a.type, w.x, w.z);
        node.elev = anchorElev;
        if (Number.isFinite(a.elev)) node.home = { x: node.x, z: node.z, elev: node.elev }; // a node up a tree regrows up the tree
        zone.nodes.push(node);
        anchoredNode[a.type] = (anchoredNode[a.type] || 0) + 1;
      } else if (kind === 'chest') {
        zone.chests.push({
          id: nid(), x: round2(w.x), z: round2(w.z), elev: anchorElev,
          // An AUTHORED tier always wins (X-3 §4: editor-anchored chests keep what the level says,
          // they only pick up the size mapping). Untiered anchors inherit the zone/depth tier.
          //
          // W12-D: sanitizeTier is the LOAD-BEARING rail, not addSpawn's. pois.spawns rides the
          // level JSON verbatim (levelformat clones pois wholesale), so a hostile `savezone` can
          // put ANY value here without ever calling addSpawn — and `a.tier || …` happily passed
          // 'six'/{}/true through to rollChest, whose acorn arithmetic then returned NaN and
          // poisoned the opener's balance forever. Junk → null → inherit, same as untiered.
          active: true, respawnAt: 0, tier: sanitizeTier(a.tier) ?? (cp ? cp.tier : 1),
        });
        chestAnchored++;
      } else { // enemy (incl. the training dummy)
        if (!ENEMY_TYPES[a.type]) continue; // ignore an unknown/removed type rather than crash the whole zone
        // A training dummy never scales; a real mob rides the zone's population scale like its scattered kin.
        const m = makeEnemy(a.type, w.x, w.z, zoneId, ENEMY_TYPES[a.type].training ? undefined : pop.scale);
        zone.enemies.push(m);
        if (pop.mix && pop.mix.some((x) => x.type === a.type)) scatterAnchored++;
      }
    }

    // --- enemies
    if (pop.packs) {
      for (let ri = 1; ri < dungeon.rooms.length; ri++) {
        const room = dungeon.rooms[ri];
        if (dungeon.pois.bossRoom === room) continue;
        const size = pop.packSize[0] + Math.floor(rand() * (pop.packSize[1] - pop.packSize[0] + 1));
        for (let i = 0; i < size; i++) {
          const pos = reachableFloorWorld(rand, ri);
          zone.enemies.push(makeEnemy(weightedPick(rand, pop.packs), pos.x, pos.z, zoneId, pop.scale));
        }
      }
    } else if (pop.scatter) {
      const scatterBudget = Math.max(0, pop.scatter - scatterAnchored); // authored anchors consume the budget first
      let placed = 0;
      let guard = 0;
      while (placed < scatterBudget && guard++ < 2000) {
        const pos = reachableFloorWorld(rand);
        if (Math.hypot(pos.x - spawnWorld.x, pos.z - spawnWorld.z) < (pop.minDist || 24)) continue;
        if (inSafeBubble(dungeon, def, pos.x, pos.z)) continue; // no mouse ever scatters into the safe bubble (WP-7 defense in depth)
        const m = makeEnemy(weightedPick(rand, pop.mix), pos.x, pos.z, zoneId, pop.scale);
        if (pop.elite) m.elite = true; // W10-B/E9: the Scarp/Aerie condors are carrion ELITES (gold nameplate, no seal)
        zone.enemies.push(m);
        placed++;
      }
    }

    // --- boss
    if (zone.def.boss && dungeon.pois.boss) {
      const bw = tileToWorld(dungeon.pois.boss.tx, dungeon.pois.boss.ty);
      const b = makeEnemy(zone.def.boss, bw.x, bw.z, zoneId);
      // W10-B/E8: an ELITE boss (noSeal — Skyreaver at the Sunthrone) never seals the zone and
      // wears the gold elite nameplate (the Depths-Warden convention), so the summit postcard
      // stays enterable as the payoff the moment you top out.
      if (ENEMY_TYPES[zone.def.boss].noSeal) b.elite = true;
      zone.enemies.push(b);
    }

    // --- Endless Depths floor affix + Warden (P7-5), and the Endless Climb's sky curse + Warden
    zone.affix = pop.affix || null; // stashed for the on-entry toast
    // THE ENDLESS CLIMB's one PLAYER-side curse knob (thinair, plan §3.5). Stashed on the zone
    // beside the affix list for exactly the same reason: it is resolved once at build time and read
    // once per player per tick (game.js's stamina-regen branch), so the curse costs nothing per
    // tick. 1 for every bough whose curse is not thinair, and for every zone that is not a bough.
    zone.staminaRegenMult = Number.isFinite(pop.staminaRegenMult) && pop.staminaRegenMult > 0
      ? pop.staminaRegenMult : 1;
    if (pop.warden) {
      // one elite guardian at the onward exit — a scaled normal-type mob, NEVER boss:true (HZ-E):
      // no zone seal, no bossDaily/party-loot paths; its loot + the /dare unlock ride on e.elite.
      //
      // THE ENDLESS CLIMB names five wardens by band (plan §3.6) where the Depths use one nameless
      // archetype at every depth, so `pop.warden` may carry its own `type` and `name`. When it does
      // they are used VERBATIM and the zone's mix is not consulted: a warden whose type is picked
      // from the scatter mix is the reason every Depths Warden feels the same, and "The Long
      // Drifter" has to actually be a condor for the name to mean anything. Every named type is a
      // NON-boss that already exists (climb.js CLIMB_WARDENS); stormcrown and skyreaver are
      // boss:true and are never named there.
      const onward = dungeon.exits.find((e) => String(e.to).startsWith('depths:') || String(e.to).startsWith('climb:'));
      const wp = onward ? tileToWorld(onward.tx, onward.ty) : spawnWorld;
      const type = pop.warden.type && ENEMY_TYPES[pop.warden.type] && !ENEMY_TYPES[pop.warden.type].boss
        ? pop.warden.type : weightedPick(rand, pop.mix);
      const warden = makeEnemy(type, wp.x, wp.z, zoneId, pop.warden);
      warden.elite = true;
      warden.name = pop.warden.name || 'Depths Warden';
      zone.enemies.push(warden);
    }

    // --- acorns (spawn on the ground layer; under decks is fair game)
    for (let i = 0; i < pop.acorns; i++) {
      const pos = reachableFloorWorld(rand);
      zone.acorns.push({
        id: nid(), x: round2(pos.x), z: round2(pos.z), active: true, respawnAt: 0,
        elev: heightAtWorld(dungeon, pos.x, pos.z),
        golden: S.event === 'golden_acorns' && rand() < 0.1,
      });
    }

    // --- forage nodes
    // A zone may pin its berrybush nodes to authored tiles (dungeon.pois.forage — the
    // First Hollow's teaching corner, WP-3D); any count beyond the pinned spots (and
    // every other node type) scatters at random as before.
    //
    // A PINNED NODE KEEPS ITS TILE FOR GOOD — `home`, and it is the fix for the prologue's berry
    // quest (owner: "I think the berry quest gets stuck"). A pin only ever held until the FIRST
    // pick: the tick's respawn sweep relocates every spent node to a random floor tile for
    // anti-farming (GDD 3.12), so the teaching patch four tiles from Tansy's barrow scattered
    // itself across the nook the moment a player used it. Measured on a live server: one of the
    // three First Hollow bushes came back at tile (11,26), up by Burrnip's den, twenty-two tiles
    // from the quest that says "berries grow by Tansy's barrow" — and a player who eats one of the
    // two berries the beat asks for then has to search the zone for the third.
    //
    // `home` is carried by the NODE rather than looked up per respawn so the rule survives an
    // edited zone, and it is set ONLY on the pinned ones: every scattered node in every other zone
    // keeps today's relocation exactly.
    const pinned = (dungeon.pois.forage || []).map((t) => tileToWorld(t.tx, t.ty));
    for (const [type, count] of Object.entries(pop.nodes)) {
      const remaining = Math.max(0, count - (anchoredNode[type] || 0)); // authored node anchors consume the count first
      for (let i = 0; i < remaining; i++) {
        const home = (type === 'berrybush' && pinned[i]) ? pinned[i] : null;
        const pos = home || standingRoom(rand);
        const node = makeNode(type, pos.x, pos.z);
        node.elev = heightAtWorld(dungeon, pos.x, pos.z);
        if (home) node.home = { x: node.x, z: node.z, elev: node.elev }; // an authored patch stays put
        zone.nodes.push(node);
      }
    }

    // --- treasure chests (tier scales with the zone → higher epic-drop odds AND a bigger box;
    // see the CHEST_PLAN header). A static zone reads its row; an Endless Depths landing reads
    // the DEPTH CURVE (depthsChestPlan — every 5th landing is still the T5 milestone cache that
    // doubles as the re-entry-waypoint marker; shard suffix is irrelevant, it keys on the landing).
    // `cp` is resolved above the anchor loop so authored chests share the exact same mapping.
    if (cp) {
      const chestBudget = Math.max(0, cp.n - chestAnchored); // authored chest anchors consume the count first
      for (let i = 0; i < chestBudget; i++) {
        const pos = standingRoom(rand);
        zone.chests.push({
          id: nid(), x: round2(pos.x), z: round2(pos.z),
          elev: heightAtWorld(dungeon, pos.x, pos.z),
          active: true, respawnAt: 0, tier: cp.tier,
        });
      }
    }

    // --- training dummies near the spawn burrow (hub + the tutorial nook). FALLBACK ONLY:
    // fires when the level didn't AUTHOR its own dummy as a spawn anchor (pois.spawns), so a
    // zone without the entry (e.g. the baked Drey) keeps today's exact dummies byte-for-byte,
    // while a level that promotes its dummy to an editable anchor (the First Hollow) drives it
    // from the anchor instead. Non-dummy anchors don't suppress this — adding one mob to the
    // Drey mustn't wipe its training dummies.
    const hasAuthoredDummy = anchors.some((a) => (a.kind || 'enemy') === 'enemy' && a.type === 'dummy');
    if (!hasAuthoredDummy) {
      if (zoneId === 'drey') {
        for (const [ox, oz] of [[-2, 6], [0, 6], [2, 6]]) {
          zone.enemies.push(makeEnemy('dummy', spawnWorld.x + ox, spawnWorld.z + oz, zoneId));
        }
      } else if (zoneId === 'firsthollow') {
        zone.enemies.push(makeEnemy('dummy', spawnWorld.x + 3, spawnWorld.z + 2, zoneId)); // one practice dummy by the den
      }
    }

    // Nothing is put down inside a log or a boulder: beside it.
    for (const e of zone.enemies) { const p = besideSolid(dungeon, e.x, e.z); e.x = e.homeX = e.wanderX = p.x; e.z = e.homeZ = e.wanderZ = p.z; }
    for (const o of [...zone.acorns, ...zone.nodes.filter((n) => !n.home), ...zone.chests]) { const p = besideSolid(dungeon, o.x, o.z); if (p.x !== o.x || p.z !== o.z) { o.x = round2(p.x); o.z = round2(p.z); if (o.elev !== undefined) o.elev = heightAtWorld(dungeon, o.x, o.z); } }

    // --- NPCs + stations (any zone that defines them — hub + interiors)
    // A code-known key uses its NPC_DEFS entry; an author-defined key (level editor,
    // WP-F) is spawned from its sanitized `poi.custom` — hard-gated to townsfolk-only
    // (flavor + idle text), never a shop/bank/quest-giver. sanitizeCustomNpc also yields
    // a safe fallback for an unknown key with no custom, so `def` is never undefined.
    for (const [key, poi] of Object.entries(dungeon.pois.npcs || {})) {
      const w = tileToWorld(poi.tx, poi.ty);
      const rawDef = NPC_DEFS[key] || sanitizeCustomNpc(poi.custom);
      // on the layer the level names (Lane O): with stacked platforms the top layer over a tile can
      // be a higher walkway than the one the NPC was placed on (the Canopy Ring over the Bough Hall)
      const npc = { id: nid(), key, kind: 'npc', rawDef, def: questGiverEscalated(key, rawDef), x: w.x, z: w.z, elev: authoredLayer(dungeon, poi) };
      // Editor-correctness: an authored facing (poi.rot, atan2(dx,dz) radians) overrides the
      // client's default. Sanitized on this safe spawn path (alongside sanitizeCustomNpc) — a
      // non-finite/hostile value is dropped so it can never reach the client's rotation.
      if (Number.isFinite(poi.rot)) npc.rot = poi.rot;
      // Drey patrols (#3): a hand-authored waypoint loop turns a static NPC into an
      // ambient walker. The Watch strolls the ground plaza (elev 0), so it starts on
      // its first waypoint at ground level regardless of any deck overhead.
      //
      // LIVING DREY P1 — PHASE OFFSET. Every walker used to start on wps[0], mode 'walk',
      // pauseUntil 0. With two guards on very different loops that was survivable; with five
      // walkers it is a metronome — same start, same speed, so any two loops of similar length
      // stay in step forever and the plaza reads as clockwork rather than as a town. So each
      // walker starts at a RANDOM point along its own loop: a random leg, a random fraction
      // into it, and a fair chance of already standing at its post part-way through a dwell.
      // Drawn from the zone's seeded `rand` (not Math.random) so a boot is reproducible — the
      // desync comes from the walkers differing from EACH OTHER, which successive draws give
      // for free. Nothing after this loop consumes `rand`, so the extra draws shift no other
      // spawn. The interpolated start is on the loop's centre line, i.e. inside the same
      // corridor test/patrolpaths.mjs proved clean — a phase offset can never place a walker
      // somewhere the validator did not check.
      if (Array.isArray(poi.path) && poi.path.length > 1) {
        const wps = poi.path.map((t) => tileToWorld(t.tx, t.ty)).map((p) => ({ x: p.x, z: p.z }));
        const dwell = Math.max(0, (poi.dwell ?? 2.5) * 1000);
        const idx = Math.min(wps.length - 1, Math.floor(rand() * wps.length)); // the post it last left
        const atPost = rand() < 0.25;                                          // a quarter start mid-dwell
        const from = wps[idx];
        const to = wps[(idx + 1) % wps.length];
        const f = atPost ? 0 : rand();                                         // how far along that leg
        npc.elev = 0;
        npc.x = from.x + (to.x - from.x) * f;
        npc.z = from.z + (to.z - from.z) * f;
        npc.patrol = {
          wps, idx, dwell,
          mode: atPost ? 'pause' : 'walk',
          pauseUntil: atPost ? Date.now() + rand() * dwell : 0,
          // LIVING DREY P2 — the three optional per-walker tuning fields, all AUTHORED in the
          // level document and all CLAMPED here. The level doc is author data (a draft saved
          // from the in-game editor rides the same path as the committed bake), so every one of
          // these is a number a hostile document can name: `speed: 1e9` would teleport a
          // townsfolk across the plaza in one tick and step clean over every collision probe
          // below, and `wander: 40` would put one inside the Great Oak. Clamp, never trust.
          speed: clampNum(poi.speed, PATROL_SPEED_MIN, PATROL_SPEED_MAX, PATROL_SPEED),
          dwellJitter: clampNum(poi.dwellJitter, 0, DWELL_JITTER_MAX, DWELL_JITTER),
          wander: clampNum(poi.wander, 0, PATROL_WANDER_MAX, 0),
          off: { x: 0, z: 0 },  // this leg's lateral offset; re-rolled at every arrival
          // An authored post-emote list, filtered through the NPC_EMOTES allowlist — an unknown
          // or hostile string is DROPPED, never forwarded to a client that would then look up a
          // pose branch that does not exist. Absent/empty → the code def's own `emotes`.
          emotes: Array.isArray(poi.emotes)
            ? poi.emotes.slice(0, 8).filter((e) => NPC_EMOTES.has(e))
            : null,
        };
        // Roll the offset for the leg the walker is starting on, so lap one already wanders.
        npc.patrol.off = legOffset(npc.patrol, idx);
      }
      zone.npcs.push(npc);
    }

    // LIVING DREY P2 — RE-VALIDATE AUTHORED LOOPS AT BUILD TIME.
    //
    // test/patrolpaths.mjs proves every loop in the GENERATORS and the COMMITTED BAKES. Neither
    // is what a live server necessarily serves: `DATA_DIR/levels/<zone>.json` — a draft saved
    // from the in-game editor — overrides the committed bake wholesale (server/levels.js), and
    // CI has never seen it. Move one waypoint in the editor and the walker starts ghosting
    // through a stall with no complaint anywhere. So the same validator runs here, on whatever
    // geometry this build actually got, and the result rides the zone for handleSaveZone to
    // toast the owner with (server/leveledit.js).
    //
    // It is NOT a gate. A blocked loop still spawns — P2's try-then-slide mover keeps the walker
    // out of the mesh, so the correct outcome is a walker that paces oddly plus a warning, not a
    // town that loses its townsfolk. Refusing to spawn would be a bigger, quieter regression.
    //
    // COST: only zones with authored loops pay it (every Endless Depths shard skips it entirely),
    // once per build — measured ~1.5 ms for the Drey's five loops at boot. Nothing per tick.
    zone.blockedPatrols = [];
    for (const l of patrolLoopsOf(dungeon)) {
      const wander = clampNum(l.wander, 0, PATROL_WANDER_MAX, 0);
      const r = validatePatrolLoop(dungeon, l.path, wanderRadius(wander));
      if (r.clean) continue;
      const why = r.badWaypoints.length ? `post(s) inside collision ${r.badWaypoints.join(' ')}`
        : r.blocked ? `${r.blocked} blocked step(s) on ${r.blockedLegs.join(' ')}`
          : `${r.offGround.length} sample(s) off the ground layer`;
      zone.blockedPatrols.push({ key: l.key, why });
      console.warn(`[patrol] ${zoneId}: '${l.key}' loop is NOT collision-clean — ${why}`);
    }

    // SEC: an UNKNOWN station key is SKIPPED, exactly as pois.loot skips an unknown item base
    // just below. Stations have no sanitizeCustomNpc-style fallback (unlike npcs above), so
    // `def: STATION_DEFS[key]` used to yield undefined for an authored/renamed/hostile key — and
    // publicNpc then threw on `n.def.name` while building the zone snapshot, killing EVERY join
    // attempt for that zone, persistently, across restarts. Skipping loses one decorative
    // station; not skipping loses the whole zone.
    for (const [key, poi] of Object.entries(dungeon.pois.stations || {})) {
      const def = Object.prototype.hasOwnProperty.call(STATION_DEFS, key) ? STATION_DEFS[key] : null;
      if (!def) continue;
      const w = tileToWorld(poi.tx, poi.ty);
      const station = { id: nid(), key, kind: 'station', def, x: w.x, z: w.z, elev: authoredLayer(dungeon, poi) }; // the authored layer, as an NPC's
      if (Number.isFinite(poi.rot)) station.rot = poi.rot; // editor-authored facing (sanitized)
      zone.npcs.push(station);
    }

    // --- THE ACORN CACHES (the Drey playground) ------------------------------------------------
    // pois.caches: [{ id, tx, ty, elev?, climbOnly? }]. One station each, on the layer the level
    // names (a cache up a tree stands on its deck, not on the lawn under it). An entry without an id
    // or a tile is skipped. climbOnly is the level's own honesty flag (shared/reachability.js): a
    // cache only a climb reaches is reported, never silently counted as walkable.
    for (const c of Array.isArray(dungeon.pois.caches) ? dungeon.pois.caches.slice(0, 32) : []) {
      if (!c || typeof c.id !== 'string' || !Number.isFinite(c.tx) || !Number.isFinite(c.ty)) continue;
      const w = tileToWorld(c.tx, c.ty);
      zone.npcs.push({
        id: nid(), key: 'cache', kind: 'station', def: STATION_DEFS.cache, cacheId: c.id.slice(0, 24),
        x: w.x, z: w.z, elev: Number.isFinite(c.elev) ? c.elev : topHeightAt(dungeon, c.tx, c.ty),
      });
    }

    // --- THE SKYWARD DOOR (the Endless Climb's entrance, plan §2.2) ------------------------
    //
    // WHY IT IS INJECTED HERE AND NOT AUTHORED INTO THE LEVEL. elderwood5 is a BAKED zone
    // (shared/levels/elderwood5.json) and generateZone returns the baked clone directly, skipping
    // the graph-wiring block. So an authored door on the Sunthrone would mean `npm run bake --
    // elderwood5`: a geometry-affecting operation against the one zone that EW-3, EW-4 and EW-5 all
    // pin, for the sake of one exit. Rejected. This is a SERVER-SIDE interactable standing at the
    // summit's EXISTING beacon POI (dungeon.pois.beacon, already in the baked file), on exactly the
    // NPC_DEFS rail the Answering Beacon uses: a `kind` with one branch in game.js and nothing else.
    // Zero geometry change, zero re-bake, zero EW-3/EW-4/EW-5 exposure.
    //
    // IT IS NOT A PORTAL, and that is load-bearing twice over. The client never names `climb:1`
    // (HZ-Vertical is preserved by construction: interacting sends an npc id, and the SERVER decides
    // the destination), and the summit's portal set is untouched, so nothing on the ascent ladder
    // changes. The STORY GATE lives in game.js, in two places for defence in depth: zonePayload
    // omits this npc entirely for a player who has not passed it (so an ungated player sees an
    // ordinary summit, and the first arrival after Skyreaver falls is untouched), and the interact
    // branch re-checks before travelling, because npc ids are sequential and therefore guessable.
    if (zoneId === CLIMB_ENTRY_ZONE && dungeon.pois.beacon && NPC_DEFS.skyward) {
      const b = dungeon.pois.beacon;
      const w = tileToWorld(b.tx, b.ty);
      zone.npcs.push({
        id: nid(), key: 'skyward', kind: 'npc', rawDef: NPC_DEFS.skyward, def: NPC_DEFS.skyward,
        x: w.x, z: w.z, elev: topHeightAt(dungeon, b.tx, b.ty),
      });
    }

    // WP-5B: authored LOOT anchors — persistent ground loot spawned at boot from the level draft
    // (the pois placement precedent; the format round-trips pois verbatim, so no LEVEL_FORMAT bump).
    // Each {tx,ty,item:{b,r}} drops a free-for-all, NON-despawning ground item at its tile (despawnAt
    // Infinity, ownerUntil 0). Explicit placement only (v1) — never fed into the RNG loot economy;
    // an unknown/removed base is skipped (safe, the touchpoint-13 property). Works for custom bases
    // because loadItems() merged them into BASES before zones build.
    for (const poi of Array.isArray(dungeon.pois.loot) ? dungeon.pois.loot : []) {
      if (!poi || !poi.item || typeof poi.item.b !== 'string' || !BASES[poi.item.b]) continue;
      const w = tileToWorld(poi.tx, poi.ty);
      const item = { b: poi.item.b, r: Math.max(0, Math.min(RARITIES.length - 1, poi.item.r || 0)), s: ((poi.tx * 73856093) ^ (poi.ty * 19349663)) >>> 0 };
      const id = nid();
      zone.loots.set(id, { id, item, x: round2(w.x), z: round2(w.z), elev: round2(heightAtWorld(dungeon, w.x, w.z)), ownerId: 0, ownerUntil: 0, despawnAt: Infinity });
    }

    return zone;
}

export function publicChest(c) {
  return { id: c.id, x: c.x, z: c.z, elev: c.elev || 0, active: c.active, tier: c.tier };
}

// The layer an NPC or station stands on (Lane O): the one its level record names, when its tile really
// has a layer there (an editor move can leave a stale name behind), else the tile's top layer as before.
function authoredLayer(dungeon, poi) {
  if (Number.isFinite(poi.elev) && layersAt(dungeon, poi.tx, poi.ty).some((L) => Math.abs(L - poi.elev) < 0.01)) return poi.elev;
  return topHeightAt(dungeon, poi.tx, poi.ty);
}

export function publicNpc(n) {
  return {
    id: n.id, key: n.key, kind: n.kind, x: n.x, z: n.z, elev: n.elev || 0,
    name: n.def.name, title: n.def.title || '', npcKind: n.def.kind,
    look: n.def.look || null,
    eq: n.def.eq || null,        // optional worn gear (the Drey Watch's nutshell armor)
    patrol: n.patrol ? 1 : 0,    // tells the client to interpolate + walk-animate this NPC
    ...(Number.isFinite(n.rot) ? { rot: n.rot } : {}), // editor-authored facing (sparse)
  };
}

// Drey ambient patrols (#3): advance each patrolling NPC along its waypoint loop.
// A few NPCs at a slow amble — trivial CPU. Movement is server-authoritative; the
// walked positions ride the existing per-tick snapshot (game.js `np` field), and the
// walk cycle animates client-side from the position delta, exactly like remote
// players / enemies. Returns true if any patrol NPC moved this tick.
// Exported so test/patrolpaths.mjs can sample authored loops at the REAL per-tick step
// (PATROL_SPEED × TICK_MS) rather than at a number copied into the test and left to rot.
export const PATROL_SPEED = 1.5; // world units/sec — a slow watch amble (players run ~6)

// LIVING DREY P2 — the authorable band around it. Below 0.8 a walker reads as broken; above
// 2.2 it outruns a strolling player and, more importantly, its per-tick step grows past what
// the corridor validator samples at. Both ends are enforced at spawn, never trusted from data.
export const PATROL_SPEED_MIN = 0.8;
export const PATROL_SPEED_MAX = 2.2;

// LIVING DREY P1 — per-stop DWELL JITTER. A fixed dwell makes one walker its own
// metronome: identical lap after identical lap, so a player standing in the plaza sees
// the same squirrel hit the same corner on the same beat. ±30% per stop means no lap is
// ever quite the last one, and it also stops two walkers that happen to drift into step
// from staying there. Costs one Math.random() per arrival (a few per minute, zone-wide).
const DWELL_JITTER = 0.3;
const DWELL_JITTER_MAX = 0.9; // ±90%: past this a "3s dwell" means anything from 0.3s to 5.7s

// The walker's body radius for runtime collision — the same 0.4 companions.js uses, so an
// ambient townsfolk and a hired sqwarrior squeeze through exactly the same gaps. CI validates
// authored loops at 0.45 (shared/patrolpath.js), a deliberate margin over this.
const PATROL_BODY_R = 0.4;

// LIVING DREY P2 — PLAYERS IN THE WAY. Strollers are walk-through and must STAY walk-through:
// a solid townsfolk means a player can body-block the market lane or pin one against the trunk.
// These are PACING rules, not physics.
const YIELD_DIST = 1.2;      // "excuse me" — hold rather than slide through someone
const YIELD_MAX_MS = 2000;   // …but resume regardless, so standing on a walker can't freeze it
const POST_SPACE = 1.5;      // someone standing ON the post: dwell short of them instead of inside them

// LIVING DREY P2 — THE STRANDED-WALKER RESCUE (companions.js TELEPORT_DIST, in a different suit).
// A validated loop cannot strand a walker; an EDITED one can — reshape the plaza under a live
// loop and the try-then-slide mover below will happily grind along a new wall forever. If a
// walker is this far off the segment it is supposed to be on for this long, it gives up and
// snaps to the post it was heading for.
const STRAND_DIST = 6;
const STRAND_MS = 5000;

// Author data → a number in a band, or the default. Rejects NaN/Infinity/strings/objects
// outright rather than coercing them (Number('') === 0 is exactly the kind of quiet coercion
// that turned a hostile chest tier into NaN acorns in W12-D).
function clampNum(v, lo, hi, dflt) {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt;
}

// LIVING DREY P2 — THE PER-LEG LATERAL WANDER (plan §2.2: "perfect lines read as a rail").
// One random perpendicular displacement, drawn ONCE per leg (not per tick), applied to the
// leg's target post. Every lap traces a slightly different line for the cost of one vector
// build per arrival.
//
// It is provably inside the corridor the validator measured: a leg runs from (postA + dA) to
// (postB + dB) with |dA|,|dB| ≤ wander, so the point at t is centre(t) + (1−t)·dA + t·dB — a
// convex combination, hence never more than `wander` off the authored centre line ANYWHERE
// along the leg. shared/patrolpath.js wanderRadius() is the other half of that argument, and
// test/patrolpaths.mjs asserts every authored wander fits its own loop's measured corridor.
// This is why the wander is sized PER LOOP: the market lane's corridor is 0.90u and the plan's
// suggested blanket ±0.6u would have put Cobb inside a stall.
function legOffset(pt, idx) {
  if (!pt.wander) return { x: 0, z: 0 };
  const a = pt.wps[idx];
  const b = pt.wps[(idx + 1) % pt.wps.length];
  const dx = b.x - a.x, dz = b.z - a.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return { x: 0, z: 0 };
  const m = (Math.random() * 2 - 1) * pt.wander;
  return { x: (-dz / d) * m, z: (dx / d) * m }; // the leg's left normal, scaled
}

// THE COLLISION MEMO — why the try-then-slide does not cost what the plan budgeted.
//
// MEASURED, not assumed, and measured twice because the first reading lied. The plan's §4.1
// quotes canMoveTo at 0.232 µs/call. Against the real baked Drey it measures ~0.8-1.2 µs on an
// idle machine and 6-13 µs on a loaded one — it does a resolveHeight plus a layersAt at each of
// the body's four corners, and layersAt allocates an array per corner. Probing once per moving
// walker per tick put five walkers at ~7 µs/tick idle and 32 µs under load: at the top end,
// 65% of the plan's entire 50 µs world-wide ambient-AI budget, paid forever, on a town that
// ticks with nobody in it. That is not a ceiling to raise; it is a redundancy to remove. With
// the memo the same five walkers measure ~3 µs — P1's pure-lerp cost, with the collision
// discipline on top.
//
// THE REDUNDANCY: canMoveTo is TILE-QUANTIZED end to end. heightAtWorld → worldToTile →
// heightAt; resolveHeight → worldToTile → layersAt; and each of the four corner checks →
// worldToTile → layersAt. Nothing in it reads a sub-tile coordinate. So its answer is a pure
// function of six tile lookups: the source tile, the destination tile, and the four corner
// tiles. A walker crossing a 2-unit tile at 0.15 u/tick re-derives the SAME answer for a dozen
// consecutive ticks. This memo asks the question once per tile-quad instead.
//
// It is an EXACT memo, not an approximation or a sampling rate — the key is precisely the set
// of inputs the function reads. It lives on the walker (so it dies with the zone rebuild that
// could invalidate it) and it is checked by test/patrolpaths.mjs, which re-verifies every step
// the memoized mover takes against a LIVE canMoveTo. If somebody ever makes collision
// sub-tile-continuous, that test goes red rather than this going quietly wrong.
const tileOf = (v) => Math.floor(v * (1 / TILE));
function stepAllowed(pt, d, x0, z0, x1, z1) {
  const k = pt.ck || (pt.ck = new Int32Array(8));
  const a = tileOf(x0), b = tileOf(z0), c = tileOf(x1), e = tileOf(z1);
  const f = tileOf(x1 - PATROL_BODY_R), g = tileOf(x1 + PATROL_BODY_R);
  const h = tileOf(z1 - PATROL_BODY_R), i = tileOf(z1 + PATROL_BODY_R);
  if (pt.ckHas && k[0] === a && k[1] === b && k[2] === c && k[3] === e
    && k[4] === f && k[5] === g && k[6] === h && k[7] === i) return pt.ckVal;
  k[0] = a; k[1] = b; k[2] = c; k[3] = e; k[4] = f; k[5] = g; k[6] = h; k[7] = i;
  pt.ckHas = true;
  pt.ckVal = canMoveTo(d, x0, z0, x1, z1, PATROL_BODY_R);
  return pt.ckVal;
}

// Distance from a point to a segment — the stranded-walker test. Inlined arithmetic (no
// allocation) because it runs per walker per tick.
function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

// Re-run the authored-loop validator over a LIVE zone. Exported for server/leveledit.js, which
// calls it after an editor save so the owner learns immediately that the wall they just drew
// crosses Cobb's market round. Reads the build-time result rather than re-walking the geometry.
export function blockedPatrolsOf(zone) {
  return (zone && zone.blockedPatrols) || [];
}

// LIVING DREY P1 — STOP WHEN ADDRESSED. handleInteract's proximity gate is 4u, comfortably
// wider than the 0.15u a walker covers between a click and its reply, so REACHING a stroller
// was never the problem — holding a conversation with one that keeps strolling away was.
// game.js calls this the moment an interact clears its range/layer gate, which parks the
// walker where it stands for long enough to read the toast (and, in P2, a dialog). It
// resumes on its own afterwards; a player cannot pin a townsfolk indefinitely because each
// interact only extends the hold, and the hold is short.
//
// Pausing mid-leg is safe: tickPatrols steers from the walker's CURRENT position toward
// wps[idx+1], so it simply finishes the remainder of the same proven-clean leg on resume.
export const ADDRESSED_PAUSE_MS = 6000;
export function pauseForConversation(npc, now, ms = ADDRESSED_PAUSE_MS) {
  const pt = npc && npc.patrol;
  if (!pt) return false;
  pt.mode = 'pause';
  pt.pauseUntil = Math.max(pt.pauseUntil, now + ms); // never SHORTEN an existing hold
  return true;
}

export function tickPatrols(zone, now, dt) {
  let moved = false;
  const d = zone.dungeon;
  // The player scan is built ONCE per zone per tick and only when somebody is here. The Drey
  // ticks 24/7 with zero occupants (game.js), so an empty town pays nothing for the whole of
  // P2's proximity behaviour — the always-on cost stays the P1 lerp plus collision probes.
  let occupants = null;
  if (zone.players.size) {
    occupants = [];
    for (const pid of zone.players) {
      const p = S.players.get(pid);
      if (p && !p.dead) occupants.push(p);
    }
    if (!occupants.length) occupants = null;
  }
  const nearestPlayerDist = (x, z) => {
    let best = Infinity;
    if (!occupants) return best;
    for (const p of occupants) { const dd = Math.hypot(p.x - x, p.z - z); if (dd < best) best = dd; }
    return best;
  };

  for (const n of zone.npcs) {
    const pt = n.patrol;
    if (!pt) continue;
    if (pt.mode === 'pause') {
      if (now < pt.pauseUntil) continue; // hold at the post
      pt.mode = 'walk';
    }

    // --- YIELD (plan §5.3). Someone is right in front of us: stop for a beat rather than
    // sliding through them. `yielding` (not `mode`) carries it, because this is a momentary
    // courtesy, not a dwell — it must not consume the post's pause budget or roll a post
    // emote — and game.js's `np` snapshot reads it so the client's walk cycle stops too.
    // The MAX is the whole design: a player who parks on a walker gets two seconds of
    // politeness and then gets walked past, so a stroller can never be griefed to a halt.
    if (occupants && nearestPlayerDist(n.x, n.z) < YIELD_DIST) {
      if (!pt.yieldFrom) pt.yieldFrom = now;
      if (now - pt.yieldFrom < YIELD_MAX_MS) { pt.yielding = true; moved = true; continue; }
    } else {
      pt.yieldFrom = 0;
    }
    pt.yielding = false;

    const post = pt.wps[(pt.idx + 1) % pt.wps.length];
    const tgtX = post.x + pt.off.x;   // the leg's wandered target
    const tgtZ = post.z + pt.off.z;
    const dx = tgtX - n.x;
    const dz = tgtZ - n.z;
    const dist = Math.hypot(dx, dz);
    const step = pt.speed * dt;

    // --- STRANDED RESCUE. Measured against the segment the walker is SUPPOSED to be on, so a
    // wander offset (bounded by `wander`) and a personal-space stop (bounded by POST_SPACE)
    // never trip it — only geometry that has actually moved under a live loop can.
    const from = pt.wps[pt.idx];
    if (distToSegment(n.x, n.z, from.x, from.z, tgtX, tgtZ) > STRAND_DIST) {
      if (!pt.strandedFrom) pt.strandedFrom = now;
      else if (now - pt.strandedFrom > STRAND_MS) {
        n.x = post.x; n.z = post.z;                     // snap to the POST, not the wandered target
        pt.idx = (pt.idx + 1) % pt.wps.length;
        pt.off = legOffset(pt, pt.idx);
        pt.strandedFrom = 0;
        pt.mode = 'walk';
        moved = true;
        continue;
      }
    } else {
      pt.strandedFrom = 0;
    }

    // --- PERSONAL SPACE AT POSTS. Somebody is standing on the spot we were going to stand on:
    // dwell a body-length short of them instead of inside them. This is the ONE rule that can
    // leave a walker off the validated centre line, which is exactly why the try-then-slide
    // mover below landed first — the next leg starts up to POST_SPACE back along the *incoming*
    // leg (still inside its corridor) and is collision-checked step by step from there.
    const crowdedPost = occupants ? nearestPlayerDist(post.x, post.z) < POST_SPACE : false;

    if (dist <= step || dist < 1e-4 || (crowdedPost && dist <= POST_SPACE)) {
      if (dist <= step || dist < 1e-4) { n.x = tgtX; n.z = tgtZ; } // snap only if we truly arrived
      pt.idx = (pt.idx + 1) % pt.wps.length;
      pt.off = legOffset(pt, pt.idx);   // re-roll the wander for the leg we're about to walk
      pt.mode = 'pause';
      pt.arrivedAt = now;               // game.js's social pass rolls post emotes off this stamp
      // dwell, then walk to the next — jittered ±dwellJitter so the loop never metronomes
      pt.pauseUntil = now + pt.dwell * (1 - pt.dwellJitter + Math.random() * pt.dwellJitter * 2);
    } else {
      // --- TRY-THEN-SLIDE, stolen wholesale from companions.js moveToward. A blocked diagonal
      // degrades to an axis slide rather than a stop, so a walker that clips a stall corner
      // keeps walking ALONG it instead of ghosting through the mesh (which is exactly what P1's
      // unvalidated lerp did — silently, and only visible for one second of a 63-second lap).
      // On a validated loop the first probe succeeds every time and the other two never run.
      const nx = n.x + (dx / dist) * step;
      const nz = n.z + (dz / dist) * step;
      // Only the DIAGONAL is memoized (see stepAllowed): it is the probe that answers "yes" a
      // dozen ticks running as the walker crosses a tile. The two axis slides only run when the
      // diagonal already failed — a corner-grind, which is rare by construction on a validated
      // loop — so caching them would add key-thrash for no win.
      if (stepAllowed(pt, d, n.x, n.z, nx, nz)) { n.x = nx; n.z = nz; }
      else if (canMoveTo(d, n.x, n.z, nx, n.z, PATROL_BODY_R)) { n.x = nx; }
      else if (canMoveTo(d, n.x, n.z, n.x, nz, PATROL_BODY_R)) { n.z = nz; }
    }
    moved = true;
  }
  return moved;
}
