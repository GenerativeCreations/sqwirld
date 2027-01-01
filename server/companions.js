// SQWARRIORS (#43): hireable mercenary squirrel companions. A companion is a per-owner
// ally that follows its owner, assists in combat (only ever fighting what already aggroed
// on — or is being attacked by — the owner, never initiating), can body-block hits and be
// knocked out, and despawns on logout / re-hire. It is NOT a persisted entity: companions
// are session-only runtime state, exactly like a temp return portal.
//
// W-D — session-only is NOT zone-only. A companion FOLLOWS its owner through every travel route
// the game has: portal/door, return-home scroll, the Greater scroll's temp return portal,
// periscope, Depths entry / hatch descent / surface exit, fall-through, death respawn, the level
// editor's zone picker, and the two same-zone teleports (/unstick, safe-zone respawn). It arrives
// beside them, same tier, same HP FRACTION — a half-dead sqwarrior stays half-dead. In the Depths
// it joins the owner's own INSTANCE (placeInZone is handed the resolved shard id, so the hook is
// instance-correct for free), never the shared landing. All of it funnels through onOwnerPlaced
// (below), the single reposition hook — which is why travel spam can't duplicate or strand one.
// Logout and re-hire still despawn, unchanged.
//
// AI shape: the enemy AI loop (server/enemies.js tickEnemies/moveToward) inverted — the
// target is the nearest enemy aggroed on the OWNER, not the owner. All combat routes through
// game.js's damageEnemy with the OWNER as the acting player, so kill credit / XP / loot
// ownership stay the owner's by construction — a companion can never steal them.
//
// Wire: companions render as squirrels (createSquirrel + applyGear), not enemy meshes, so
// they ride their OWN additive channel rather than the enemy `e` array — a new `co` add/remove
// message (spawn/despawn) + an additive `c` array on the per-zone `s` snapshot + an additive
// `companions` field on zonePayload. That's a new WS message shape → one PROTO bump (see
// shared/proto.js), which the later-bucket plan already earmarked for this feature.

import { canMoveTo } from '../shared/dungeon.js';
import { mobHeightAt } from './reach.js';
import { standOn, walkTo } from './walk.js';
import { S, nid, broadcastZone, sendTo, round2 } from './state.js';
import { setCompanionIntercept } from './enemies.js';
import { getParty, partyMembers } from './party.js';
import { spendAcorns } from './loot.js';
import { bossPad } from '../shared/bosssize.js';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

// Mercenary tiers offered at the Captain. Stats scale to the OWNER's level so a companion
// stays relevant without ever out-shining its owner (the damage-share cap below is the real
// governor). Gear here is COSMETIC — it drives the client's applyGear render only, it grants
// the companion no stats. hp/dmg = base + perLvl * ownerLevel.
export const MERC_TIERS = {
  recruit: {
    name: 'Recruit', title: 'green but eager', cost: 60, gearTier: 1,
    hpBase: 55, hpPerLvl: 13, dmgBase: 5, dmgPerLvl: 2.0,
    speed: 4.7, attackRange: 1.8, attackMs: 1300, leash: 9,
    eq: { w: ['twigSword', 0], h: ['leafCap', 0], b: ['mossCloak', 0] },
  },
  veteran: {
    name: 'Veteran', title: 'scarred and steady', cost: 150, gearTier: 2,
    hpBase: 105, hpPerLvl: 21, dmgBase: 9, dmgPerLvl: 3.2,
    speed: 4.9, attackRange: 1.9, attackMs: 1100, leash: 10,
    eq: { w: ['acornMace', 0], h: ['mossHood', 0], b: ['barkVest', 0] },
  },
};

const MAX_HIRE_PARTY = 2;   // solo/duo aid only — never let a big group stack an army (plan #43)
const DAMAGE_SHARE_CAP = 0.35; // a companion may never account for >35% of the damage dealt to a foe
const INTERCEPT_CHANCE = 0.45; // chance a companion body-blocks an enemy melee aimed at its owner
const INTERCEPT_RANGE = 2.6;   // how close the companion must be to the striking enemy to soak it
const FOLLOW_STOP = 2.2;    // stop this far from the owner when idling
const TELEPORT_DIST = 22;   // snap to the owner if we somehow fall this far behind (stuck / lag)

const MERC_NAMES = ['Nutkin', 'Bramble', 'Thistle', 'Pommel', 'Bracken', 'Sorrel', 'Hazelrah', 'Fenwick', 'Rowan', 'Juniper'];

// ---------------------------------------------------------------------------
// State + injected combat
// ---------------------------------------------------------------------------

// companionId -> companion runtime. Also indexed by owner via p.companionId (set on hire).
const companions = new Map();

// damageEnemy is injected by game.js (avoids a circular import, mirroring enemies.js's
// setDamagePlayer). Signature: (zone, e, dmg, ownerPlayer, crit, category).
let damageEnemy = () => {};
export function initCompanions(hooks) {
  damageEnemy = hooks.damageEnemy;
}

// Stand beside the owner, on the owner's own layer.
function settle(c, owner) {
  c.elev = owner.elev || 0;
  const zone = S.zones.get(c.zoneId);
  if (!zone) return;
  standOn(zone.dungeon, c, c.elev);
  c.elev = mobHeightAt(zone.dungeon, c);
}

export function companionOf(p) {
  return p?.companionId ? companions.get(p.companionId) : null;
}

// ---------------------------------------------------------------------------
// Public views
// ---------------------------------------------------------------------------

function publicCompanion(c) {
  return {
    id: c.id, ownerId: c.ownerId, name: c.name, tier: c.tier,
    look: c.look, eq: c.eq,
    x: round2(c.x), z: round2(c.z), rot: round2(c.rot), elev: round2(c.elev || 0),
    hp: Math.round(c.hp), maxHp: c.maxHp,
  };
}

// zonePayload's additive `companions` field — every companion currently in this zone, so a
// player arriving in the zone (or the owner returning) sees companions spawned before they got here.
export function companionsPayload(zone) {
  const out = [];
  for (const c of companions.values()) if (c.zoneId === zone.id) out.push(publicCompanion(c));
  return out;
}

// The additive `c` array folded into the per-zone `s` snapshot: [id, x, z, rot, hp, moving, elev].
export function companionSnapshot(zone) {
  const out = [];
  for (const c of companions.values()) {
    if (c.zoneId !== zone.id) continue;
    out.push([c.id, round2(c.x), round2(c.z), round2(c.rot), Math.round(c.hp), c.moving ? 1 : 0, round2(c.elev || 0)]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Hire / dismiss / despawn
// ---------------------------------------------------------------------------

export function mercTierList() {
  return Object.entries(MERC_TIERS).map(([id, t]) => ({
    id, name: t.name, title: t.title, cost: t.cost, gearTier: t.gearTier,
  }));
}

function makeLook(seed) {
  // A deterministic-ish body so a companion reads as its own squirrel (not a clone of the owner).
  const r = (n, mod) => (seed * 2654435761 + n * 40503) % mod;
  return {
    fur: r(1, 12), belly: r(2, 4), eyes: r(3, 4), eyeShape: r(7, 6), ears: r(4, 4), tail: r(5, 3), patch: r(6, 3),
  };
}

// Attempt to hire tier `tierId` for player `p`. Returns { ok, msg }.
export function hireCompanion(p, tierId) {
  // SEC-2: `MERC_TIERS[tierId]` with a client-supplied string resolves INHERITED keys —
  // '__proto__' returns Object.prototype (truthy!), 'constructor'/'toString' return functions.
  // Each sails past a plain `if (!tier)` with `tier.cost === undefined`, and an
  // `acorns -= undefined` debit turns the wallet into NaN — which makes EVERY price gate in the
  // game (`acorns < price` → false) pass forever. Own-key lookup + a cost shape check; the debit
  // itself then routes through the guarded wallet helper as a second line of defence.
  const tier = (typeof tierId === 'string' && Object.prototype.hasOwnProperty.call(MERC_TIERS, tierId))
    ? MERC_TIERS[tierId]
    : null;
  if (!tier || !Number.isFinite(tier.cost)) return { ok: false, msg: 'No such sqwarrior for hire.' };
  if (companionOf(p)) return { ok: false, msg: 'You already have a sqwarrior at your side.' };
  // Party-size gate (plan #43): solo/duo aid only, never a zerg force multiplier.
  const party = getParty(p);
  const size = party ? partyMembers(p).length : 1;
  if (size > MAX_HIRE_PARTY) {
    return { ok: false, msg: `Sqwarriors only aid small bands: ${MAX_HIRE_PARTY} sqwirls or fewer in your party.` };
  }
  if (!spendAcorns(p.char, tier.cost)) {
    return { ok: false, msg: `That sqwarrior costs ${tier.cost} 🌰. You're short.` };
  }

  const level = p.char.level || 1;
  const hp = Math.round(tier.hpBase + tier.hpPerLvl * level);
  const seed = nid();
  const eqSeed = (Math.random() * 0xffffffff) >>> 0;
  const eq = {};
  for (const [slot, [base]] of Object.entries(tier.eq)) eq[slot] = [base, 0, eqSeed];
  const c = {
    id: nid(),
    tier: tierId,
    ownerId: p.id,
    ownerName: p.char.name,
    zoneId: p.zone,
    name: `${MERC_NAMES[seed % MERC_NAMES.length]} the ${tier.name}`,
    look: makeLook(seed),
    eq,
    x: p.x, z: p.z, rot: p.rot || 0, elev: p.elev || 0,
    moving: false,
    hp, maxHp: hp,
    dmg: Math.round(tier.dmgBase + tier.dmgPerLvl * level),
    speed: tier.speed, attackRange: tier.attackRange, attackMs: tier.attackMs, leash: tier.leash,
    targetId: 0, nextAttackAt: 0,
  };
  settle(c, p);
  companions.set(c.id, c);
  p.companionId = c.id;
  broadcastZone(p.zone, { t: 'co', add: publicCompanion(c) });
  sendTo(p.id, { t: 'toast', msg: `🗡️ ${c.name} joins you for ${tier.cost} 🌰!` });
  return { ok: true };
}

// Remove a companion from the world. `reason` (optional) drives the owner toast; a silent
// despawn (logout) passes none.
function despawn(c, reason) {
  companions.delete(c.id);
  const owner = S.players.get(c.ownerId);
  if (owner && owner.companionId === c.id) owner.companionId = 0;
  broadcastZone(c.zoneId, { t: 'co', remove: c.id });
  if (reason && owner) sendTo(owner.id, { t: 'toast', msg: reason });
}

// Owner voluntarily dismisses (or leaves the world). Silent when `reason` is omitted.
export function dismissCompanion(p, reason) {
  const c = companionOf(p);
  if (!c) return false;
  despawn(c, reason);
  return true;
}

// ---------------------------------------------------------------------------
// Zone travel: a companion teleports with its owner. Called at the tail of placeInZone (AFTER
// the owner has been added to the destination zone) and from the two SAME-ZONE repositionings
// that don't route through placeInZone — /unstick and the safe-zone death respawn (game.js).
// ---------------------------------------------------------------------------

// THE ONE "stand next to somebody" routine. A body arrives a step BEHIND the thing it is joining,
// never inside it. Landing on the exact x/z looked harmless but isn't: for a companion the follow
// AI halts at FOLLOW_STOP (2.2u), so one that starts at distance 0 is already "close enough" and
// never steps back out — it stands in the owner's model until the next fight drags it away; for an
// arriving admin (game.js adminTeleport) the symptom is instead two squirrel models occluding each
// other, which reads as a bug. Candidates are tried behind → flanks → the subject's own tile, each
// validated through the same collision discipline as movement, so a doorway arrival can never park
// a body inside a wall.
//
// TP-1 P2: `/tpto` shipped with a private copy of this function in game.js carrying a NOTE FOR THE
// INTEGRATOR asking for exactly this hoist. Two collision-validated "stand beside" routines with
// the same candidate order and the same 1.7u constant are two things that drift; there is now one,
// exported, and arrivalSpot() is a thin adapter onto it.
const ARRIVE_DIST = 1.7;
export function spotNear(zone, x, z, rot) {
  if (!zone) return { x, z };
  const r = rot || 0; // heading, atan2(dx, dz) — the convention used everywhere here
  for (const a of [r + Math.PI, r + Math.PI / 2, r - Math.PI / 2, r]) {
    const nx = x + Math.sin(a) * ARRIVE_DIST;
    const nz = z + Math.cos(a) * ARRIVE_DIST;
    if (canMoveTo(zone.dungeon, x, z, nx, nz, 0.4)) return { x: nx, z: nz };
  }
  return { x, z }; // boxed in — share the tile rather than clip through geometry
}
function arrivalSpot(p) { return spotNear(S.zones.get(p.zone), p.x, p.z, p.rot || 0); }

// The owner has been (re)placed: bring the companion to them. ONE path for every travel route —
// portal/door, return scroll, the Greater scroll's temp portal, periscope, Depths entry / hatch
// descent / surface exit, fall-through, death respawn and the editor's zone picker — because all
// of them funnel through placeInZone, plus the two same-zone teleports that don't.
//
// Idempotent by construction (a straight assignment to a Map-held runtime, no allocation, no
// async), so travel spam, two travel messages in one tick, or a re-place into the zone you're
// already in can never mint a second companion or leave a stray behind in the old one.
export function onOwnerPlaced(p) {
  const c = companionOf(p);
  if (!c) return;
  const crossed = c.zoneId !== p.zone;
  // Drop out of the old zone's view FIRST, while c.zoneId still names it — every other player
  // there gets the despawn, and the arriving zone gets exactly one matching spawn below.
  if (crossed) broadcastZone(c.zoneId, { t: 'co', remove: c.id });
  // HP travels as a FRACTION of maxHp, never as a flat value and never as a heal: a half-dead
  // sqwarrior steps out of the portal still half-dead. Identity arithmetic while maxHp is fixed
  // per hire — written as the fraction anyway so the guarantee survives any future rescale
  // (level-up, tier change) rather than silently becoming a full heal or a flat-hp clamp.
  const frac = c.maxHp > 0 ? c.hp / c.maxHp : 1;
  const spot = arrivalSpot(p);
  c.zoneId = p.zone;
  c.targetId = 0;    // whatever it was fighting is a zone (or a teleport) away now
  c.moving = false;  // arrive at rest — otherwise the client keeps playing a run cycle in place
  c.x = spot.x;
  c.z = spot.z;
  settle(c, p);
  c.rot = p.rot || 0;
  c.hp = Math.min(c.maxHp, Math.round(frac * c.maxHp));
  if (crossed) broadcastZone(c.zoneId, { t: 'co', add: publicCompanion(c) });
  // Same-zone repositioning needs no message at all: x/z/hp ride the per-zone `s` snapshot's
  // additive `c` array, which every client in the zone already reads. No wire change (PROTO
  // untouched) — the whole feature rides the add/remove flow that shipped with #43.
}

// ---------------------------------------------------------------------------
// Combat: body-block (injected into enemies.js). Returns true if a companion soaked the
// hit an enemy `e` aimed at player `target` — the enemy's blow then never reaches the owner.
// ---------------------------------------------------------------------------

function companionIntercept(zone, e, target, dmg) {
  const c = target.companionId ? companions.get(target.companionId) : null;
  if (!c || c.zoneId !== zone.id) return false;
  if (Math.hypot(e.x - c.x, e.z - c.z) > INTERCEPT_RANGE) return false;
  if (Math.random() > INTERCEPT_CHANCE) return false;
  c.hp -= dmg;
  broadcastZone(zone.id, { t: 'ev', k: 'hit', kind: 'c', tid: c.id, dmg });
  if (c.hp <= 0) {
    despawn(c, `💥 ${c.name} was knocked out cold! Hire another at the Captain.`);
    broadcastZone(zone.id, { t: 'ev', k: 'coko', id: c.id });
  }
  return true;
}
setCompanionIntercept(companionIntercept);

// ---------------------------------------------------------------------------
// AI tick — one zone. Mirrors tickEnemies but ally-side.
// ---------------------------------------------------------------------------

export function tickCompanions(zone, now, dt) {
  for (const c of companions.values()) {
    if (c.zoneId !== zone.id) continue;
    const owner = S.players.get(c.ownerId);
    // Owner gone from this zone / dead / logged out: hold still (the placeInZone hook moves us
    // on a real zone change; a dead owner's companion just idles until they respawn).
    if (!owner || owner.zone !== zone.id || owner.dead) { c.moving = false; continue; }

    // Locomotion P1 interaction: a companion CANNOT climb. While its owner is latched to a wall
    // (owner.elev rising up a vertical face, owner.x/z pinned at the column), the companion must
    // never ride owner.elev up into mid-air — it holds its own ground height and waits/leashes at
    // the foot of the wall until the owner tops out or drops back down.
    const ownerClimbing = !!owner.climbing;

    // Snap back if we've fallen hopelessly behind (got stuck on geometry, or a lag spike). Never
    // snap onto a climbing owner — that would teleport us mid-wall; wait below on the ground instead.
    if (!ownerClimbing && Math.hypot(owner.x - c.x, owner.z - c.z) > TELEPORT_DIST) {
      c.x = owner.x; c.z = owner.z; standOn(zone.dungeon, c, owner.elev); c.targetId = 0;
    }
    // Layer: the surface under OUR feet, wherever the owner's are. Up the same hill or on the same
    // bridge that is their height; on the way there, or waiting at the foot of a wall they are
    // climbing, it is not, and we must not be drawn in the air at theirs.
    c.elev = mobHeightAt(zone.dungeon, c);

    // Target: the nearest LIVE enemy that is aggroed on (or being attacked by) the owner —
    // e.targetId === owner.id captures both, since damageEnemy stamps the owner as the target
    // when the owner hits. Never acquire anything the owner isn't already engaged with.
    let target = c.targetId ? zone.enemies.find((e) => e.id === c.targetId) : null;
    if (target && (target.dead || target.targetId !== owner.id ||
        Math.hypot(target.x - owner.x, target.z - owner.z) > c.leash * 1.6)) {
      target = null; c.targetId = 0;
    }
    if (!target) {
      let bestD = Infinity;
      for (const e of zone.enemies) {
        if (e.dead || e.targetId !== owner.id) continue;
        const d = Math.hypot(e.x - owner.x, e.z - owner.z);
        if (d <= c.leash && d < bestD) { bestD = d; target = e; }
      }
      if (target) c.targetId = target.id;
    }

    if (target) {
      const d = Math.hypot(target.x - c.x, target.z - c.z);
      c.rot = Math.atan2(target.x - c.x, target.z - c.z);
      if (d > c.attackRange + bossPad(target.type)) {
        c.moving = true;
        walkTo(zone.dungeon, c, { x: target.x, z: target.z, elev: mobHeightAt(zone.dungeon, target) }, c.speed, dt, now);
      } else {
        c.moving = false;
        if (now >= c.nextAttackAt && underShareCap(target, c.dmg)) {
          c.nextAttackAt = now + c.attackMs;
          target.compDmg = (target.compDmg || 0) + c.dmg;
          // Route the hit through the OWNER so kill credit / XP / loot ownership are the owner's.
          damageEnemy(zone, target, c.dmg, owner, false, 'melee');
          broadcastZone(zone.id, { t: 'ev', k: 'swing', id: c.id });
        }
      }
    } else {
      // Follow the owner, halting a couple units short so we don't shove them.
      const d = Math.hypot(owner.x - c.x, owner.z - c.z);
      if (d > FOLLOW_STOP) {
        c.moving = true;
        c.rot = Math.atan2(owner.x - c.x, owner.z - c.z);
        walkTo(zone.dungeon, c, owner, c.speed, dt, now);
      } else {
        c.moving = false;
      }
    }
  }
}

// test/debug hook (mirrors depths.js's _depthsShardCount): every companion alive ANYWHERE in the
// world, including any that a zone payload can no longer see. Tests use it to prove that travel
// never duplicates a companion and never strands one in a zone the owner has left.
export function _allCompanions() { return [...companions.values()]; }

// Damage-share cap: a companion may never account for more than DAMAGE_SHARE_CAP of the total
// damage dealt to an enemy this life. Because companion hits are credited to the owner in
// e.dmgBy, we track the companion's own contribution separately in e.compDmg and compare it
// against the running total. Early in a fight (owner hasn't hit yet) this yields ~0, so the
// companion cannot solo anything the owner hasn't engaged — it only ever assists.
function underShareCap(e, dmg) {
  let total = 0;
  if (e.dmgBy) for (const v of Object.values(e.dmgBy)) total += v;
  const compAfter = (e.compDmg || 0) + dmg;
  const totalAfter = total + dmg;
  return compAfter <= DAMAGE_SHARE_CAP * totalAfter;
}
