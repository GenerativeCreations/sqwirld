// THE QUEST GUIDE: where is the thing this quest wants, from where I am standing?
//
// ONE RESOLVER, READ BY EVERY WAYFINDING SURFACE. The minimap's gold objective dots, the world
// beacon, the minimap's edge leaf, the leaf compass and the World Map's quest ring all ask this
// module the same question, so they can never point at two different places. It used to be three
// half-answers in minimap.js (computeQuestTargets for the red flash, recomputeQuestObjectiveTargets
// for the gold layer, trackedQuestTargetZone for the World Map), each with its own idea of where a
// quest turns in, and the gold layer had no cross-zone answer at all except for parcels: a kill
// quest for a mob two zones away put nothing on the map and nothing in the world.
//
// PURE. No DOM, no store, no THREE. It imports only shared/dungeon.js (the zone graph and the zone
// table, which the client already has). Everything the resolver needs about the live zone arrives
// through a small `view` object the caller builds (minimap.js from the store, the coverage test from
// the server's own built zones), so test/questcompass.mjs can walk every quest in the game at every
// stage from every zone without a browser. That walk is what keeps the three tables below honest:
// each one is checked against the server data it mirrors, so a new mob, a moved NPC or a new giver
// fails the suite with a pointed message instead of quietly pointing a player at nothing.
//
// NO WIRE CHANGE. Everything here is derived from what the `quests` frame already carries
// (id, kind, goal, n, need, giver) plus the zone the client is standing in.
import { ZONE_EDGES, ZONE_DEFS } from '/shared/dungeon.js';

// ---------------------------------------------------------------------------------------------
// THE THREE TABLES (each mirrored from server data and checked by test/questcompass.mjs)
// ---------------------------------------------------------------------------------------------

// Where each FODDER mob lives: a mirror of server/zones.js POPULATIONS (mix + packs). Bosses are
// NOT listed: they are read straight off ZONE_DEFS[zone].boss below, which the client already has,
// so a new boss needs no edit here. A type in several zones lists them all; routing picks the
// nearest by the zone graph.
export const FODDER_ZONES = {
  fieldmouse: ['meadow', 'firsthollow'],
  dungbeetle: ['meadow', 'bramblewood'],
  thornling: ['meadow', 'bramblewood'],
  spiderling: ['bramblewood', 'warren'],
  rat: ['cellar'],
  spider: ['cellar'],
  bat: ['warren'],
  broodspider: ['warren'],
  rootling: ['roots'],
  thornbeast: ['roots'],
  hornet: ['canopy'],
  shrike: ['canopy'],
  rotgrub: ['hollowdeep'],
  gloomcrawler: ['hollowdeep'],
  hollowed: ['rotheart'],
  blightspawn: ['rotheart'],
  rootwyrm: ['sunlessroot'],
  gravecap: ['sunlessroot'],
  coilrun: ['elderwood1', 'elderwood2', 'elderwood3', 'elderwood4'],
  peckwarden: ['elderwood3', 'elderwood4', 'elderwood5'],
  condor: ['stonebough', 'scarp', 'aerie', 'shadegate'],
  stonewing: ['shadegate', 'coldmarrow'],
  marrowgrub: ['coldmarrow', 'watchthrone'],
  palewatch: ['watchthrone'],
};

// Where each quest NPC (and station) stands: a mirror of the `pois.npcs` the server builds each
// zone from. Only the NPCs a quest can send you to are listed. Several homes route to the nearest.
export const NPC_HOMES = {
  oldburr: ['oakheart'],
  sprig: ['drey'],
  maple: ['drey', 'glade'],
  hazel: ['drey'],
  nibbles: ['drey'],
  noticeboard: ['drey', 'glade', 'boughmarket'],
  burrnip: ['firsthollow'],
  tansy: ['firsthollow'],
  guildmaster: ['boughmarket'],
  oldmast: ['summithold'],
  rowan: ['stonebough'],
  lookout: ['drey'], // THE TREE CALLING: the Drey Almanac on the Lookout Oak's porch (a station)
};

// A giver whose home cannot be walked back to (the First Hollow is one-way) hands their unfinished
// drills to someone who can be. Mirrors the `relay` field of server/quests.js DRILL_QUESTS.
export const GIVER_RELAY = { burrnip: 'sprig' };

// Where a crafting material comes from on the client's side of the wire: the mob types that drop
// it, the forage node types that yield it and the zones whose nodes of that type really do (a
// berry bush gives a DIFFERENT berry below the Cellar: professions.js BERRY_BY_ZONE, so a warren
// bush is no use to a Red Berry lesson). `zone` is the canonical source zone. Fiber is mob-only on
// purpose: a toadstool ring yields it only sometimes (0 to 1), which is no place to send anyone.
export const MAT_SOURCES = {
  scrap: { types: ['rat', 'fieldmouse', 'dungbeetle'], nodes: [], nodeZones: [], zone: 'cellar' },
  fiber: { types: ['spider', 'spiderling', 'broodspider'], nodes: [], nodeZones: [], zone: 'warren' },
  sapGlob: {
    types: ['rootling'], nodes: ['sapnode'], zone: 'roots',
    nodeZones: ['warren', 'roots', 'canopy', 'hollowdeep', 'rotheart', 'sunlessroot', 'elderwood1', 'summithold',
      'elderwood3', 'elderwood4', 'stonebough', 'scarp', 'shadegate', 'coldmarrow', 'watchthrone'],
  },
  redBerry: { // tutForage: only bushes give it
    types: [], nodes: ['berrybush'], zone: 'firsthollow',
    nodeZones: ['meadow', 'bramblewood', 'cellar', 'glade', 'firsthollow', 'elderwood1', 'elderwood2', 'elderwood3',
      'elderwood4', 'elderwood5', 'scarp', 'aerie'],
  },
};

// Beats whose PLACE is an NPC the goal itself does not name. tutTrade mirrors the server's own
// `at: 'tansy'` (quests.js, the rung that puts the gold ? over her barrow; `at` is not on the
// wire). tutWave's lesson is an emote that works anywhere, but its words send you to Tansy ("Give
// her a wave before you go rummaging"), and her barrow is where the next two beats happen.
// THE TREE CALLING's three beats mirror their server `at` the same way: Nibbles, then the Almanac on
// the Lookout Oak's porch for the climb and for the leap off it.
export const QUEST_PLACE = { tutWave: 'tansy', tutTrade: 'tansy', tutBoard: 'noticeboard', treeOwl: 'nibbles', treeLook: 'lookout', treeLeap: 'lookout' };

const DRILL_WANTS = { block: 'hostile', lock: 'hostile', sell: 'shop', board: 'board', dummy: 'dummy' };
export const PLACELESS_SIGS = ['move', 'look', 'jump', 'sprint', 'leap', 'perch', 'equip', 'emote', 'ability', 'chat', 'bag', 'map', 'chest', 'stash'];

// Zones with at least one vendor (npcKind 'shop'), for the sell lesson when no counter is here (the Meadow's is Thimble, up the Oakrest oak).
export const SHOP_ZONES = ['drey', 'meadow', 'bramblewood', 'canopy', 'elderwood4', 'firsthollow', 'glade', 'boughmarket', 'summithold'];

// ---------------------------------------------------------------------------------------------
// THE ZONE GRAPH
// ---------------------------------------------------------------------------------------------

// Every zone a mob type lives in: its fodder homes plus any zone whose boss it is.
const BOSS_ZONES = {};
for (const [id, def] of Object.entries(ZONE_DEFS)) if (def && def.boss) (BOSS_ZONES[def.boss] ||= []).push(id);
export function zonesOfType(type) {
  const a = FODDER_ZONES[type] || [];
  const b = BOSS_ZONES[type] || [];
  return b.length ? a.concat(b) : a;
}
const HOSTILE_ZONES = [...new Set(Object.values(FODDER_ZONES).flat())];

// THE DOORS, not just the graph. ZONE_EDGES is the symmetric graph respawn walks; the doors a
// player can actually take differ in two places, and routing by the graph alone sent people the
// long way round (or at a door that is not there):
//   · the Mossy Cellar has a hatch UP into the Drey (ZONE_EDGES severed that edge on purpose, D2/D3:
//     the Drey side is bolted until `cellarFound`, but the cellar side opens), so a Cellar player
//     heading for Old Burr goes up the hatch, two doors, not back through the brambles, four;
//   · the Aerie's only door drops you at the Crossing and skips the Scarp (atlas F7), so the Aerie
//     has no door to the Scarp at all.
// Mirrored from the built zones' exits and checked by test/questcompass.mjs, like the tables above.
export const ONE_WAY_DOORS = { cellar: ['drey'], aerie: ['stonebough'] };
export const NO_DOOR = { aerie: ['scarp'] };
export const ROUTES = {};
for (const [z, ns] of Object.entries(ZONE_EDGES)) {
  const gone = NO_DOOR[z] || [];
  ROUTES[z] = ns.filter((n) => !gone.includes(n)).concat(ONE_WAY_DOORS[z] || []);
}

// Can this player use this door? A door with a `flagGate` (the nook's exit before the tutorial is
// done, the Drey's bolted cellar hatch) opens only for a character holding that flag: the same
// rule world.js's portal build and the minimap's padlock glyph use.
export const doorOpen = (e, flags) => !e.flagGate || !!(flags && flags[e.flagGate] === true);

// Breadth-first over the doors. `here` is the list of zones the zone you are standing in REALLY
// has open doors to (its own exits, flags applied); when given, it replaces the table for that
// first step, which is what keeps routing honest off the graph (an Endless Depths landing, a temp
// portal) and at a door the table does not know about. Returns { hop, dist, zone } toward the
// NEAREST of `targets`, or null when none is reachable (the First Hollow is one-way: nothing
// leads back in).
export function routeTo(from, targets, here = null, edges = ROUTES) {
  if (!from || !targets || !targets.length) return null;
  if (targets.includes(from)) return { hop: null, dist: 0, zone: from };
  const prev = new Map([[from, null]]);
  const dist = new Map([[from, 0]]);
  const queue = [from];
  while (queue.length) {
    const z = queue.shift();
    const next = z === from && here ? here : (edges[z] || []);
    for (const n of next) {
      if (prev.has(n)) continue;
      prev.set(n, z);
      dist.set(n, dist.get(z) + 1);
      if (targets.includes(n)) {
        let step = n;
        while (prev.get(step) !== from) step = prev.get(step);
        return { hop: step, dist: dist.get(n), zone: n };
      }
      queue.push(n);
    }
  }
  return null;
}

// The first step toward ONE zone (the shape minimap.js's old nextHopTo had).
export function nextHop(from, to, here = null, edges = ROUTES) {
  if (!to || to === from) return null;
  const r = routeTo(from, [to], here, edges);
  return r ? r.hop : null;
}

// ---------------------------------------------------------------------------------------------
// WHAT A QUEST WANTS RIGHT NOW
// ---------------------------------------------------------------------------------------------

const isBoardId = (id) => /^side/.test(id) || /^cq-\d+$/.test(id);

// Who takes this quest in. The server's rule (quests.js turnInQuest), restated on the client's
// side of the wire: a quest with a `giver` turns in at the giver (a chapter's giver too: Old Mast,
// Rowan); a board job at the noticeboard; a chapter with NO giver, which is chapters 1 to 12, at
// Old Burr. The old client guessed "main" from `id.startsWith('main')`, which sent chapters 1 and
// 2 (`meadow1`, `meadow2`) and every giver chapter to the noticeboard.
export function turnInNpcOf(q) {
  const goal = q.goal || q;
  const kind = q.kind || goal.kind;
  if (kind === 'deliver' || kind === 'talk') return goal.npc || null;
  if (q.giver) return q.giver;
  if (isBoardId(q.id)) return 'noticeboard';
  return 'oldburr';
}

// Is this quest's goal met, so the next step is handing it in? Mirrors questReady (quests.js): a
// gather goal is met by what is IN THE PACK unless it counts from accept (`sinceAccept`).
export function questIsReady(q, invCount) {
  const goal = q.goal || q;
  const kind = q.kind || goal.kind;
  const need = q.need || goal.n || 1;
  if (kind === 'deliver' || kind === 'talk') return false; // the goal IS the NPC: always "go there"
  if (kind === 'deliverzone') return (q.n || 0) >= 1;
  if (kind === 'gather' && !goal.sinceAccept) {
    // The PACK decides, exactly as the server's questReady does: `n` is a high-water mark that
    // never drops when the goods are sold or eaten, so trusting it would send a player to hand in
    // fibres they no longer carry (and the server would refuse). `n` only stands in when no pack
    // reader is given.
    return typeof invCount === 'function' ? invCount(goal.base) >= need : (q.n || 0) >= need;
  }
  return (q.n || 0) >= need;
}

// The objective as DATA: what to look for here, and which zones have it. Fills and returns `out`
// (reused by the caller, so the 2 Hz recompute allocates nothing it keeps).
//   stage   'go' | 'turnin'
//   want    'mobs' | 'nodes' | 'npc' | 'hostile' | 'shop' | 'zone' | 'none'
//   type/types/nodes/npc   what to scan the zone for
//   zones   where the want can be satisfied
//   placeless  true when the stage is a control lesson with no place (the `none` want)
export function questObjective(q, invCount, out = {}) {
  out.stage = 'go'; out.want = 'none'; out.type = null; out.types = null; out.nodes = null;
  out.npc = null; out.zones = null; out.nodeZones = null; out.base = null; out.placeless = false; out.questId = q ? q.id : null;
  if (!q) return out;
  const goal = q.goal || q;
  const kind = q.kind || goal.kind;
  if (questIsReady(q, invCount)) {
    out.stage = 'turnin';
    out.want = 'npc';
    out.npc = turnInNpcOf(q);
    return out;
  }
  const place = QUEST_PLACE[q.id];
  if (place) { out.want = 'npc'; out.npc = place; return out; }
  if (kind === 'kill') {
    out.want = 'mobs'; out.type = goal.type; out.zones = zonesOfType(goal.type);
  } else if (kind === 'gather') {
    const src = MAT_SOURCES[goal.base];
    if (!src) return out;
    out.want = 'nodes'; out.base = goal.base; out.types = src.types; out.nodes = src.nodes; out.nodeZones = src.nodeZones;
    const zs = new Set([src.zone, ...src.nodeZones]);
    for (const t of src.types) for (const z of zonesOfType(t)) zs.add(z);
    out.zones = [...zs];
  } else if (kind === 'deliver' || kind === 'talk') {
    out.want = 'npc'; out.npc = goal.npc;
  } else if (kind === 'deliverzone') {
    out.want = 'zone'; out.zones = [goal.zone];
  } else if (kind === 'drill' || kind === 'coach') {
    const w = DRILL_WANTS[goal.sig];
    if (w === 'hostile') { out.want = 'hostile'; out.zones = HOSTILE_ZONES; }
    else if (w === 'shop') { out.want = 'shop'; out.zones = SHOP_ZONES; }
    else if (w === 'board') { out.want = 'npc'; out.npc = 'noticeboard'; }
    else if (w === 'dummy') { out.want = 'mobs'; out.type = 'dummy'; out.zones = zonesOfType('dummy'); }
    else out.placeless = true;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// WHERE, FROM HERE
// ---------------------------------------------------------------------------------------------
// `view` is the live zone, supplied by the caller:
//   zone            the zone id you are standing in
//   exits           [{ to, tx, ty, flagGate? }] (store.dungeon.exits, or the built zone's)
//   flags           the character's flags, for gated doors (store.me: tutorialDone, …)
//   tile            world units per tile (TILE)
//   meX, meZ        where you are
//   eachNpc(cb)     cb(key, x, z, npcKind) for every NPC in the zone
//   eachEnemy(cb)   cb(type, x, z) for every LIVE, visible enemy
//   eachNode(cb)    cb(type, x, z) for every ACTIVE forage node
//   nodeTypes       optional Set of node types this zone has at all
// Fills `out` (reused) and returns it:
//   mode       'here' | 'exit' | 'none'
//   points     [{x, z}] in this zone, nearest first, at most `max` (a reused pool)
//   n          how many of `points` are live
//   exitTo     the zone the chosen exit leads to (the next hop), when mode === 'exit'
//   destZone   the zone the objective is actually in (the far end of the route)
//   reason     why mode is 'none': 'placeless' | 'unreachable' | 'respawning' | 'arrived' | 'nothing'
//   npc        the NPC actually aimed at (a relay stands in for a giver you cannot walk back to)
//   wk, wid    what stands at the point aimed at: 'npc' + key, 'mob' + type, 'node' + type, or
//              'door' + the zone it opens on (the compass caption names it)
export function resolveObjective(obj, view, out, max = 8) {
  out.mode = 'none'; out.n = 0; out.exitTo = null; out.destZone = null; out.reason = 'nothing'; out.wk = null; out.wid = null;
  out.npc = obj && obj.want === 'npc' ? obj.npc : null;
  out.x = 0; out.z = 0;
  if (!out.points) out.points = [];
  if (!obj || obj.want === 'none') { out.reason = obj && obj.placeless ? 'placeless' : 'nothing'; return out; }
  // Each point carries WHAT stands there (`wk` npc | mob | node, `wid` its key or type), so the
  // compass can name the nearest one in its caption. Two plain fields, no string building.
  const push = (x, z, wk, wid) => {
    const d = (x - view.meX) ** 2 + (z - view.meZ) ** 2;
    // insertion into a sorted, capped pool: nearest first, no allocation past the pool's high-water
    let i = out.n;
    if (i >= max && d >= out.points[max - 1].d) return;
    if (i >= max) i = max - 1; else out.n++;
    const slot = out.points[i] || (out.points[i] = { x: 0, z: 0, d: 0, wk: null, wid: null });
    while (i > 0 && out.points[i - 1].d > d) { const p = out.points[i - 1]; out.points[i - 1] = slot; out.points[i] = p; i--; }
    slot.x = x; slot.z = z; slot.d = d; slot.wk = wk; slot.wid = wid;
  };
  let zones = obj.zones;
  if (obj.want === 'npc') {
    view.eachNpc((key, x, z) => { if (key === obj.npc) push(x, z, 'npc', key); });
    zones = NPC_HOMES[obj.npc] || null;
    // A giver who cannot be walked back to (one-way nook) hands off to their relay.
    if (!out.n && zones && GIVER_RELAY[obj.npc] && !routeTo(view.zone, zones, exitTargets(view))) {
      const relay = GIVER_RELAY[obj.npc];
      view.eachNpc((key, x, z) => { if (key === relay) push(x, z, 'npc', key); });
      zones = NPC_HOMES[relay] || null;
      out.npc = relay;
    }
  } else if (obj.want === 'mobs') {
    view.eachEnemy((type, x, z) => { if (type === obj.type) push(x, z, 'mob', type); });
  } else if (obj.want === 'hostile') {
    // Something that swings back: a training dummy (dmg 0) can never prove a block.
    view.eachEnemy((type, x, z) => { if (type !== 'dummy') push(x, z, 'mob', type); });
  } else if (obj.want === 'shop') {
    view.eachNpc((key, x, z, kind) => { if (kind === 'shop') push(x, z, 'npc', key); });
  } else if (obj.want === 'nodes') {
    if (obj.types && obj.types.length) view.eachEnemy((type, x, z) => { if (obj.types.includes(type)) push(x, z, 'mob', type); });
    if (obj.nodes && obj.nodes.length && (!obj.nodeZones || obj.nodeZones.includes(view.zone))) {
      view.eachNode((type, x, z) => { if (obj.nodes.includes(type)) push(x, z, 'node', type); });
    }
  } else if (obj.want === 'zone') {
    if (zones && zones.includes(view.zone)) { out.reason = 'arrived'; return out; }
  }
  if (out.n) {
    out.mode = 'here'; out.destZone = view.zone;
    out.x = out.points[0].x; out.z = out.points[0].z; out.wk = out.points[0].wk; out.wid = out.points[0].wid;
    return out;
  }
  if (!zones || !zones.length) return out;
  // Here is one of the homes but nothing is standing in it right now (a mob respawning, a boss
  // already down, an NPC list not synced yet): stay put rather than march the player to a farther
  // copy of the same field.
  if (zones.includes(view.zone)) { out.reason = 'respawning'; return out; }
  const r = routeTo(view.zone, zones, exitTargets(view));
  if (!r || !r.hop) { out.reason = 'unreachable'; return out; }
  let best = null, bestD = Infinity;
  for (const e of view.exits || []) {
    if (e.to !== r.hop || !doorOpen(e, view.flags)) continue;
    const x = (e.tx + 0.5) * view.tile, z = (e.ty + 0.5) * view.tile;
    const d = (x - view.meX) ** 2 + (z - view.meZ) ** 2;
    if (d < bestD) { bestD = d; best = e; out.x = x; out.z = z; }
  }
  if (!best) { out.reason = 'unreachable'; return out; }
  out.mode = 'exit'; out.exitTo = r.hop; out.destZone = r.zone;
  const slot = out.points[0] || (out.points[0] = { x: 0, z: 0, d: 0, wk: null, wid: null });
  slot.x = out.x; slot.z = out.z; slot.d = bestD; slot.wk = 'door'; slot.wid = best.to; out.n = 1;
  out.wk = 'door'; out.wid = best.to;
  return out;
}
function exitTargets(view) {
  if (!view.exits || !view.exits.length) return null;
  const s = [];
  for (const e of view.exits) if (e.to && doorOpen(e, view.flags) && !s.includes(e.to)) s.push(e.to);
  return s;
}

// A noticeboard job's two facts, the ones a sqwirl weighs it by: where it is (with that place's levels, `hard`
// when they are well over yours) and what it pays. A safe place has no levels worth saying.
export function jobFacts(q, level = 60) {
  const z = q.goal ? ZONE_DEFS[objectiveZone({ id: q.id, goal: q.goal }, () => 0, 'drey')] : null;
  const lv = z && !z.safe && Array.isArray(z.level) ? z.level : null;
  const pay = [q.acorns ? `${q.acorns} 🌰` : '', q.xp ? `${q.xp} XP` : ''].filter(Boolean).join(' · ');
  return { place: z ? z.name : '', levels: lv ? `Lv ${lv[0]} to ${lv[1]}` : '', hard: !!lv && lv[0] > level + 2, pay };
}

// The zone a quest's objective is finally in, for the World Map's gold ring. Walks the same
// objective the compass follows, so the map and the needle can never disagree. `here` is the zone
// you are in (an objective in it resolves to it). Null for a placeless stage.
export function objectiveZone(q, invCount, here) {
  const o = questObjective(q, invCount, {});
  if (o.want === 'none') return null;
  let zones = o.zones;
  if (o.want === 'npc') {
    zones = NPC_HOMES[o.npc] || null;
    if (zones && GIVER_RELAY[o.npc] && here && !routeTo(here, zones)) zones = NPC_HOMES[GIVER_RELAY[o.npc]];
  }
  if (!zones || !zones.length) return null;
  if (here && zones.includes(here)) return here;
  const r = here ? routeTo(here, zones) : null;
  return r ? r.zone : zones[0];
}

// ---------------------------------------------------------------------------------------------
// POINTING
// ---------------------------------------------------------------------------------------------
// The direction to (dx, dz) IN SCREEN TERMS: 0 is straight up the screen, positive is clockwise,
// in radians. The camera orbits (right-drag), so a world bearing is corrected by its yaw. The
// basis is main.js camBasis(): forward (-sin yaw, -cos yaw), right (cos yaw, -sin yaw), the same
// one the coach card's arrow already turns by.
export function screenBearing(dx, dz, camYaw) {
  const s = Math.sin(camYaw), c = Math.cos(camYaw);
  const fwd = dx * -s + dz * -c;
  const right = dx * c + dz * -s;
  return Math.atan2(right, fwd);
}

// The same direction as a WORLD heading: 0 is north (-z, the minimap's up), clockwise toward +x.
// The leaf compass eases this one (so a camera orbit never makes the needle lag) and adds the yaw
// only when it draws: screenBearing(dx, dz, yaw) === worldHeading(dx, dz) + yaw, which the test pins.
export function worldHeading(dx, dz) {
  return Math.atan2(dx, -dz);
}

// The zone's display name, for the compass caption ("The Great Drey").
export function zoneName(id) {
  return (ZONE_DEFS[id] && ZONE_DEFS[id].name) || id || '';
}

// ---------------------------------------------------------------------------------------------
// THE CAPTION: what the leaf points at, and how far, in the game's own words
// ---------------------------------------------------------------------------------------------
// The compass's line (feat/compass-clarity, option R): "Field Mouse · 20 m", "Hand in to Sprig ·
// 12 m", "To the Sunlit Meadow · 40 m". Built from what resolveObjective found (`wk`/`wid`) and the
// names below, so every kind of target the resolver knows has words; test/questcompass.mjs walks
// every quest at every stage from every zone and checks each line.

// The names the caption uses, each mirrored from the server and checked by the test: NPCs a quest
// can send you to (server/npcs.js NPC_DEFS / STATION_DEFS; the client only holds the NPCs of the
// zone it stands in, and a hand-in two zones away still needs a name) and forage nodes
// (server/professions.js NODE_TYPES). The board is "the noticeboard", as the quest tracker says it.
export const NPC_NAMES = {
  oldburr: 'Old Burr', sprig: 'Sprig', maple: 'Maple', hazel: 'Hazel', nibbles: 'Nibbles', noticeboard: 'the noticeboard',
  burrnip: 'Burrnip', tansy: 'Tansy', guildmaster: 'Master Wren', oldmast: 'Old Mast', rowan: 'Rowan', lookout: 'The Drey Almanac',
};
export const NODE_NAMES = { berrybush: 'Berry Bush', mushroom: 'Toadstool Ring', sapnode: 'Weeping Sap' };

// Metres are world units (a tile is 2 m), rounded to the metre under 20 and to 5 m beyond, so the
// number does not flicker as you walk.
export function metresOf(d) {
  return d < 20 ? Math.max(1, Math.round(d)) : Math.round(d / 5) * 5;
}
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const theZone = (id) => zoneName(id).replace(/^The /, 'the ');
const bareZone = (id) => zoneName(id).replace(/^The /, '');

// `info`: { mode 'here' | 'exit', gold, npc (the NPC aimed at, for a hand-in), wk, wid, dest (the zone
// at the far end), dist (world units to the point), name(wk, wid) (the live display name, or null) }.
// Fills `out` { verb, name, where } and returns it, or returns null when there is nothing to say.
//   verb   the gold words ("Hand in to Sprig"), '' otherwise
//   name   what the leaf points at ("Field Mouse", "To the Sunlit Meadow")
//   where  how far, and by which way when it runs on past a door ("40 m", "via Sunlit Meadow, 40 m")
export function compassLine(info, out = {}) {
  out.verb = ''; out.name = ''; out.where = '';
  if (!info || (info.mode !== 'here' && info.mode !== 'exit')) return null;
  const m = `${metresOf(info.dist)} m`;
  const named = (wk, wid) => (info.name && info.name(wk, wid)) || (wk === 'npc' ? NPC_NAMES[wid] : wk === 'node' ? NODE_NAMES[wid] : null) || null;
  if (info.gold) {
    const who = named('npc', info.npc) || NPC_NAMES[info.npc] || null;
    out.verb = who ? `Hand in ${info.npc === 'noticeboard' ? 'at' : 'to'} ${who}` : 'Hand in';
    out.where = info.mode === 'exit' && info.dest ? `${bareZone(info.dest)}, ${m}` : m;
    return out;
  }
  if (info.mode === 'exit') {
    const hop = info.wid;
    const dest = info.dest || hop;
    out.name = `To ${theZone(dest)}`;
    out.where = hop && hop !== dest ? `via ${bareZone(hop)}, ${m}` : m;
    return out;
  }
  out.name = cap(named(info.wk, info.wid) || '');
  out.where = m;
  return out;
}
// The caption as one line of text (the test, the proof harness and the screen reader read this).
export function compassText(l) {
  if (!l) return '';
  const head = l.verb && l.name ? `${l.verb} ${l.name}` : (l.verb || l.name);
  return head ? `${head} · ${l.where}` : l.where;
}
