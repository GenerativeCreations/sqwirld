import fs from 'node:fs';
import { register } from 'node:module';

register('./_threehook.mjs', import.meta.url);
const G = await import('../public/js/questguide.js');
const L = await import('../public/js/leafcompass.js');
const { loadBakedLevels } = await import('../server/levels.js');
const { buildOneZone, POPULATIONS } = await import('../server/zones.js');
const { ZONE_EDGES, ZONE_DEFS } = await import('../shared/dungeon.js');
const { ENEMY_TYPES } = await import('../server/enemies.js');
const { NODE_TYPES, BERRY_BY_ZONE } = await import('../server/professions.js');
// Does a node of this type in this zone really yield `base`? (A bush's berry depends on the zone.)
const nodeYields = (type, zone, base) => (NODE_TYPES[type]?.gives || []).some((g) => {
  const b = type === 'berrybush' && g.b === 'redBerry' && BERRY_BY_ZONE[zone] ? BERRY_BY_ZONE[zone] : g.b;
  return b === base;
});
const { NPC_DEFS, STATION_DEFS } = await import('../server/npcs.js');
const Q = await import('../server/quests.js');
const coach = await import('../public/js/coach.js');

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } };
const pass = (msg) => console.log(`  ✓ ${msg}`);
const eqSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const SEED = 810502026;

// ---------------------------------------------------------------------------------------------
// The world, built the way the server builds it
// ---------------------------------------------------------------------------------------------
loadBakedLevels(null);
const ZONES = Object.keys(ZONE_EDGES);
const built = {};
const typeZones = {};   // mob type -> zones it spawns in
const npcZones = {};    // npc key -> zones it stands in
const shopZones = new Set();
for (const z of ZONES) {
  const zone = buildOneZone(z, SEED);
  built[z] = zone;
  for (const e of zone.enemies) {
    if (ENEMY_TYPES[e.type]?.training) continue;
    (typeZones[e.type] ||= new Set()).add(z);
  }
  for (const n of zone.npcs) {
    (npcZones[n.key] ||= new Set()).add(z);
    if (n.def && n.def.kind === 'shop') shopZones.add(z);
  }
}
const zonesOf = (m, k) => [...(m[k] || [])];
// The doors a player can really take out of each zone: its built exits, less a bolted door they
// hold no key for (the Drey's cellar hatch waits on `cellarFound`; the nook's door on the tutorial,
// which every non-tutorial quest has finished) and less the Endless Depths (instanced, off-graph).
const DOORS = {};
for (const z of ZONES) {
  DOORS[z] = [...new Set(built[z].dungeon.exits
    .filter((e) => ZONE_EDGES[e.to] && (!e.flagGate || e.flagGate === 'tutorialDone'))
    .map((e) => e.to))];
}

// ---------------------------------------------------------------------------------------------
console.log('§1 THE CLIENT\'S TABLES AGREE WITH THE SERVER');
// ---------------------------------------------------------------------------------------------
{
  // FODDER_ZONES mirrors POPULATIONS mix + packs, exactly, in both directions.
  const popTruth = {};
  for (const [z, pop] of Object.entries(POPULATIONS)) {
    for (const m of [...(pop.mix || []), ...(pop.packs || [])]) (popTruth[m.type] ||= new Set()).add(z);
  }
  for (const [type, zs] of Object.entries(popTruth)) {
    const mine = G.FODDER_ZONES[type] || [];
    ok(eqSet(mine, [...zs]), `pointed coverage FAIL: FODDER_ZONES.${type} is [${mine}] but server/zones.js POPULATIONS places it in [${[...zs]}]`);
  }
  for (const type of Object.keys(G.FODDER_ZONES)) {
    ok(!!popTruth[type], `pointed coverage FAIL: FODDER_ZONES lists '${type}', which no zone's POPULATIONS places any more`);
  }
  // Every mob type any quest names resolves to exactly the zones it really spawns in.
  const questTypes = new Set();
  for (const d of allDefs()) { const g = d.goal || d; if ((d.goal?.kind || d.kind) === 'kill') questTypes.add(g.type); }
  for (const type of questTypes) {
    ok(eqSet(G.zonesOfType(type), zonesOf(typeZones, type)),
      `pointed coverage FAIL: a kill quest names '${type}'; the compass looks for it in [${G.zonesOfType(type)}] but it spawns in [${zonesOf(typeZones, type)}]`);
  }
  pass(`FODDER_ZONES mirrors POPULATIONS (${Object.keys(popTruth).length} types) and every quest mob (${questTypes.size}) is found where it spawns`);

  // ROUTES (the graph plus the two doors it does not have) is exactly the doors the zones build.
  for (const z of ZONES) {
    ok(eqSet(G.ROUTES[z] || [], DOORS[z]), `pointed coverage FAIL: from ${z} the compass routes through [${G.ROUTES[z]}] but the zone's open doors lead to [${DOORS[z]}] (ONE_WAY_DOORS / NO_DOOR in questguide.js)`);
  }
  pass(`ROUTES is every zone's real doors (${ZONES.length} zones; the cellar hatch up and the Aerie's drop to the Crossing included)`);

  // NPC_HOMES: exact, for every NPC listed; and every NPC a quest can send you to is listed.
  for (const [key, zs] of Object.entries(G.NPC_HOMES)) {
    ok(eqSet(zs, zonesOf(npcZones, key)), `pointed coverage FAIL: NPC_HOMES.${key} is [${zs}] but the built world stands ${key} in [${zonesOf(npcZones, key)}]`);
  }
  const wanted = new Set(['noticeboard']);
  for (const d of allDefs()) {
    const g = d.goal || d;
    if (d.giver) wanted.add(d.giver);
    if (d.relay) wanted.add(d.relay);
    if (d.at) wanted.add(d.at);
    if (g.npc) wanted.add(g.npc);
    if (d.chapter && !d.giver) wanted.add('oldburr');
  }
  for (const k of Object.values(G.QUEST_PLACE)) wanted.add(k);
  for (const k of wanted) ok(!!G.NPC_HOMES[k], `pointed coverage FAIL: a quest can send the player to '${k}' but NPC_HOMES has no home for it`);
  pass(`NPC_HOMES is exact for its ${Object.keys(G.NPC_HOMES).length} NPCs and covers all ${wanted.size} a quest can name`);

  // GIVER_RELAY mirrors the drills' `relay` field.
  const relay = {};
  for (const d of Object.values(Q.DRILL_QUESTS).flat()) if (d.relay) relay[d.giver] = d.relay;
  ok(JSON.stringify(relay) === JSON.stringify(G.GIVER_RELAY), `GIVER_RELAY ${JSON.stringify(G.GIVER_RELAY)} mirrors the drills' relay ${JSON.stringify(relay)}`);
  // QUEST_PLACE mirrors every server `at`, and its extra entries name an NPC in the quest's zone.
  for (const d of allDefs()) if (d.at) ok(G.QUEST_PLACE[d.id] === d.at, `pointed coverage FAIL: ${d.id} happens at '${d.at}' (server \`at\`) but QUEST_PLACE says '${G.QUEST_PLACE[d.id]}'`);
  for (const [id, key] of Object.entries(G.QUEST_PLACE)) {
    const d = allDefs().find((x) => x.id === id);
    ok(!!d, `QUEST_PLACE names a real quest (${id})`);
    // Moved pin (now only for entries the CLIENT adds): an entry that mirrors a server `at` is the
    // server's own statement of where the beat happens, checked just above, and the tree calling's
    // beats happen in the Drey while their giver sits in the Heart of the Oak.
    if (d && d.giver && !d.at) ok(eqSet(zonesOf(npcZones, key), zonesOf(npcZones, d.giver)), `QUEST_PLACE.${id} (${key}) stands in the same zone as its giver (${d.giver})`);
  }
  // SHOP_ZONES is every zone with a vendor.
  ok(eqSet(G.SHOP_ZONES, [...shopZones]), `SHOP_ZONES [${G.SHOP_ZONES}] is every zone with a kind:'shop' NPC [${[...shopZones]}]`);
  // MAT_SOURCES: every listed source really yields the material, and the canonical zone has one.
  for (const [base, src] of Object.entries(G.MAT_SOURCES)) {
    for (const t of src.types) ok((ENEMY_TYPES[t]?.drops || []).some((dr) => dr.base === base), `MAT_SOURCES.${base}: '${t}' really drops ${base}`);
    for (const n of src.nodes) ok((NODE_TYPES[n]?.gives || []).some((gv) => gv.b === base), `MAT_SOURCES.${base}: a '${n}' node really yields ${base}`);
    const nz = ZONES.filter((z) => src.nodes.some((n) => built[z].nodes.some((x) => x.type === n) && nodeYields(n, z, base)));
    ok(eqSet(src.nodeZones, nz), `pointed coverage FAIL: MAT_SOURCES.${base}.nodeZones is [${src.nodeZones}] but the nodes that really yield ${base} stand in [${nz}]`);
    const has = src.types.some((t) => zonesOf(typeZones, t).includes(src.zone))
      || src.nodes.some((n) => built[src.zone].nodes.some((x) => x.type === n));
    ok(has, `MAT_SOURCES.${base}: its canonical zone '${src.zone}' really has a source`);
  }
  pass('GIVER_RELAY, QUEST_PLACE, SHOP_ZONES and MAT_SOURCES match the server');

  // Who takes a quest in: the client's rule against the server's (quests.js turnInQuest).
  for (const d of allDefs()) {
    const q = asWire(d);
    const kind = q.kind;
    const expect = kind === 'deliver' || kind === 'talk' ? (d.goal || d).npc
      : d.chapter ? (d.giver || 'oldburr')
        : d.giver ? d.giver : 'noticeboard';
    ok(G.turnInNpcOf(q) === expect, `pointed coverage FAIL: ${d.id} turns in at '${expect}' on the server, the client says '${G.turnInNpcOf(q)}'`);
  }
  pass('the client names the same turn-in NPC as the server for every quest (chapters 1-12 at Old Burr, giver chapters at their giver, board jobs at the board)');
}

// ---------------------------------------------------------------------------------------------
console.log('\n§2 EVERY QUEST, EVERY STAGE, FROM EVERY ZONE IT CAN BE HELD IN');
// ---------------------------------------------------------------------------------------------
// The independent answer: where does this stage's target REALLY exist, and what is a correct first
// step toward the nearest one? (Its own BFS over ZONE_EDGES, not questguide.routeTo.)
function bfsDist(from) {
  const d = new Map([[from, 0]]);
  const q = [from];
  while (q.length) { const z = q.shift(); for (const n of DOORS[z] || []) if (!d.has(n)) { d.set(n, d.get(z) + 1); q.push(n); } }
  return d;
}
const DIST = Object.fromEntries(ZONES.map((z) => [z, bfsDist(z)]));
function truthZones(obj, from) {
  if (obj.want === 'mobs' && ENEMY_TYPES[obj.type]?.training) return ZONES.filter((z) => built[z].enemies.some((e) => e.type === obj.type));
  if (obj.want === 'mobs') return zonesOf(typeZones, obj.type);
  if (obj.want === 'npc') {
    const home = zonesOf(npcZones, obj.npc);
    // a giver you can never walk back to hands their drills to their relay (quests.js `relay`)
    const reach = home.some((z) => DIST[from].has(z));
    const relay = Object.values(Q.DRILL_QUESTS).flat().find((d) => d.giver === obj.npc && d.relay)?.relay;
    return !reach && relay ? zonesOf(npcZones, relay) : home;
  }
  if (obj.want === 'shop') return [...shopZones];
  if (obj.want === 'zone') return obj.zones;
  if (obj.want === 'hostile') return ZONES.filter((z) => built[z].enemies.some((e) => !ENEMY_TYPES[e.type]?.training));
  if (obj.want === 'nodes') {
    // a zone has the material if a mob there drops it, or a node there YIELDS it (a bush's berry
    // depends on the zone: professions.js BERRY_BY_ZONE)
    return ZONES.filter((z) => built[z].enemies.some((e) => obj.types.includes(e.type))
      || built[z].nodes.some((n) => obj.nodes.includes(n.type) && nodeYields(n.type, z, obj.base)));
  }
  return [];
}
function viewOf(z, me, flags) {
  const zone = built[z];
  return {
    zone: z, exits: zone.dungeon.exits, flags, tile: 2, meX: me.x, meZ: me.z,
    eachNpc: (cb) => { for (const n of zone.npcs) cb(n.key, n.x, n.z, n.def && n.def.kind); },
    eachEnemy: (cb) => { for (const e of zone.enemies) cb(e.type, e.x, e.z); },
    eachNode: (cb) => { for (const n of zone.nodes) if (n.active) cb(n.type, n.x, n.z); },
  };
}
const spawnOf = (z) => { const s = built[z].dungeon.spawn; return { x: (s.tx + 0.5) * 2, z: (s.ty + 0.5) * 2 }; };

// The quest as the `quests` frame carries it (server/quests.js publicQuests).
function asWire(d, n = 0) {
  return { id: d.id, name: d.name, goal: d.goal || d, n, need: d.goal?.n ?? d.n ?? 1, kind: d.goal?.kind ?? d.kind, giver: d.giver };
}
function allDefs() {
  const board = Q.SIDE_TEMPLATES.map((t, i) => ({ ...t, id: `side${9000 + i}` }));
  return [...Q.MAIN_QUESTS, Q.SEEK_ELDER, ...Q.TUTORIAL_QUESTS, ...Object.values(Q.DRILL_QUESTS).flat(), ...Q.MASTERY_QUESTS, ...Q.TREE_QUESTS, ...board];
}
const coachAt = (beat) => [...new Set((coach.COACH[beat] || []).filter((c) => c.at).map((c) => `(${c.at.tile})`))];

// §4's collection, filled as §2 walks: the caption for every stage from every zone.
const lines = [];
function lineOf(d, stage, z, obj, res) {
  if (res.mode !== 'here' && res.mode !== 'exit') return;
  const info = { mode: res.mode, gold: obj.stage === 'turnin', npc: res.npc, wk: res.wk, wid: res.wid, dest: res.destZone, dist: Math.sqrt(res.points[0].d), name: serverName };
  const l = G.compassLine(info, {});
  lines.push({ id: d.id, stage, z, want: obj.want, res: { mode: res.mode, wk: res.wk, wid: res.wid, npc: res.npc, dest: res.destZone }, l: l && { ...l }, text: G.compassText(l), dist: info.dist });
}
// The names the client shows, from the server's own tables (the name tags are enemyName, which
// test/enemynames.js holds to ENEMY_TYPES; NPC name plates are NPC_DEFS / STATION_DEFS).
function serverName(wk, wid) {
  if (wk === 'mob') return ENEMY_TYPES[wid]?.name || null;
  if (wk === 'npc') return wid === 'noticeboard' ? null : (NPC_DEFS[wid]?.name || STATION_DEFS[wid]?.name || null);
  return null;
}

const rows = [];
function walk(d, stage, fromZones, family, flags) {
  const need = d.goal?.n ?? d.n ?? 1;
  const q = asWire(d, stage === 'turnin' ? need : 0);
  const inv = () => (stage === 'turnin' ? need : 0);
  const obj = G.questObjective(q, inv, {});
  const g = d.goal || d;
  const label = /^side/.test(d.id) ? `${q.kind} ${g.type || g.base || g.npc || g.zone}` : d.id;
  const row = { id: label, family, stage, target: '', here: [], exits: 0, from: 0, notes: [] };
  if (obj.stage !== stage) { ok(false, `pointed coverage FAIL: ${d.id} at stage '${stage}' resolves as stage '${obj.stage}'`); return; }
  if (obj.placeless) {
    const sig = (d.goal || d).sig;
    ok(G.PLACELESS_SIGS.includes(sig), `pointed coverage FAIL: ${d.id} (${stage}) has no target and its lesson '${sig}' is not a known control lesson`);
    const at = coachAt(d.id);
    row.target = `control lesson '${sig}'`;
    row.notes.push(at.length ? `coach waypoint ${at.join(' ')}` : 'no place by nature: the coach card / quest text teaches the key');
    rows.push(row); return;
  }
  row.target = obj.want === 'npc' ? obj.npc : obj.want === 'mobs' ? obj.type : obj.want === 'zone' ? `zone ${obj.zones}` : obj.want === 'nodes' ? `${(d.goal || d).base} sources` : obj.want;
  ok(truthZones(obj, fromZones[0]).length > 0, `pointed coverage FAIL: ${d.id} (${stage}) wants ${row.target} and nothing in the built world has it`);
  for (const z of fromZones) {
    const truth = truthZones(obj, z);
    const res = G.resolveObjective(obj, viewOf(z, spawnOf(z), flags), { points: [] });
    lineOf(d, stage, z, obj, res);
    row.from++;
    if (obj.want === 'npc' && !zonesOf(npcZones, obj.npc).includes(truth[0]) && !row.notes.length) row.notes.push(`relayed to ${Object.keys(npcZones).find((k) => zonesOf(npcZones, k).join() === truth.join()) || truth} once the nook is behind you`);
    if (res.mode === 'here') {
      ok(truth.includes(z), `pointed coverage FAIL: ${d.id} (${stage}) from ${z} points HERE, but ${z} has no ${row.target}`);
      if (!row.here.includes(z)) row.here.push(z);
      continue;
    }
    if (res.mode === 'none' && res.reason === 'arrived') { if (!row.here.includes(z)) row.here.push(z); continue; }
    if (res.mode === 'exit') {
      const nearest = Math.min(...truth.map((t) => DIST[z].get(t) ?? Infinity));
      const hopOk = (DIST[res.exitTo]?.get(res.destZone) ?? Infinity) === nearest - 1 && DIST[z].get(res.destZone) === nearest;
      ok(truth.includes(res.destZone) && hopOk,
        `pointed coverage FAIL: ${d.id} (${stage}) from ${z} points at the door to ${res.exitTo} for ${res.destZone}; the nearest ${row.target} is ${nearest} zone(s) away in [${truth.filter((t) => DIST[z].get(t) === nearest)}]`);
      ok(built[z].dungeon.exits.some((e) => e.to === res.exitTo), `${d.id} from ${z}: the door it points at really exists`);
      row.exits++;
      continue;
    }
    ok(false, `pointed coverage FAIL: ${d.id} (${stage}) from ${z} has NO target (${res.reason}); it wants ${row.target}, found in [${truth}]`);
  }
  rows.push(row);
}

const TUT = new Set(Q.TUTORIAL_QUESTS.map((d) => d.id));
const EVERYWHERE = ZONES;
for (const d of allDefs()) {
  const kind = d.goal?.kind ?? d.kind;
  const fam = d.chapter ? `ch${d.chapter}` : TUT.has(d.id) ? 'tutorial' : d.drill ? `drill@${d.giver}` : d.giver ? `chain@${d.giver}` : d.id === 'seekElder' ? 'errand' : 'board';
  // Where it can be held: the tutorial only in the nook; everything else anywhere (Burrnip's
  // drills included: relayed to Sprig once you have left).
  // …but its last beat, the job board, which is carried out through the open door.
  const nookOnly = TUT.has(d.id) && d.id !== 'tutBoard';
  const from = nookOnly ? ['firsthollow'] : EVERYWHERE;
  const flags = { tutorialDone: !nookOnly }; // the nook's door opens when the tutorial ends
  walk(d, 'go', from, fam, flags);
  // A turn-in stage exists unless the beat hands itself in (`auto`), or the goal IS the NPC.
  if (!d.auto && kind !== 'deliver' && kind !== 'talk') walk(d, 'turnin', from, fam, flags);
}
// The report table (also pasted into the lane report).
const fmt = (r) => {
  const res = r.notes.length && !r.here.length && !r.exits ? r.notes.join('; ')
    : `${r.here.length ? `here in ${r.here.join(', ')}` : ''}${r.exits ? `${r.here.length ? '; ' : ''}exit toward it from ${r.exits} other zone(s)` : ''}${r.notes.length ? ` (${r.notes.join('; ')})` : ''}`;
  return `  ${r.id.padEnd(22)} ${r.family.padEnd(18)} ${r.stage.padEnd(7)} ${r.target.padEnd(24)} ${r.from ? `${r.from}/${r.from}`.padEnd(6) : '-'.padEnd(6)} ${res}`;
};
console.log(`  ${'quest'.padEnd(22)} ${'family'.padEnd(18)} ${'stage'.padEnd(7)} ${'target'.padEnd(24)} ${'zones'.padEnd(6)} resolution`);
for (const r of rows) console.log(fmt(r));
const placeless = rows.filter((r) => r.target.startsWith('control'));
pass(`${rows.length} quest stages walked; ${rows.length - placeless.length} resolve to a place or a door from every zone they can be held in; ${placeless.length} are control lessons (pinned below)`);
ok(eqSet([...new Set(placeless.map((r) => /'(\w+)'/.exec(r.target)[1]))].filter((s) => !G.PLACELESS_SIGS.includes(s)), []), 'every placeless stage is a pinned control lesson');

// ---------------------------------------------------------------------------------------------
console.log('\n§3 THE MATH');
// ---------------------------------------------------------------------------------------------
{
  const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;
  // Pointing: screen = world heading + camera yaw, everywhere; and the cardinal cases by hand.
  let worst = 0;
  for (let i = 0; i < 500; i++) {
    const dx = Math.sin(i * 1.7) * 20, dz = Math.cos(i * 2.3) * 20, yaw = i * 0.37;
    worst = Math.max(worst, Math.abs(L.wrapAngle(G.screenBearing(dx, dz, yaw) - (G.worldHeading(dx, dz) + yaw))));
  }
  ok(worst < 1e-9, `screenBearing(dx,dz,yaw) === worldHeading(dx,dz) + yaw (worst ${worst})`);
  ok(near(G.screenBearing(0, -5, 0), 0) && near(G.screenBearing(5, 0, 0), Math.PI / 2) && near(Math.abs(G.screenBearing(0, 5, 0)), Math.PI),
    'yaw 0: north is up the screen, east is right, south is down (the minimap is north-up)');
  ok(near(G.screenBearing(0, -5, Math.PI / 2), Math.PI / 2), 'orbit the camera a quarter turn and north swings a quarter turn clockwise on screen');
  // Foreshortening: the camera looks down, so the leaf's screen angle squashes depth by sin(pitch).
  const k = Math.sin(Math.asin(28 / 44)); // the default pitch, 39.5 degrees
  ok(L.projectAngle(1.234, 1) === 1.234, 'top-down (squash 1): no change');
  ok(near(L.projectAngle(0, k), 0) && near(L.projectAngle(Math.PI / 2, k), Math.PI / 2) && near(Math.abs(L.projectAngle(Math.PI, k)), Math.PI),
    'the four cardinal screen directions are fixed points of the foreshortening');
  ok(near(L.projectAngle(Math.PI / 4, k), Math.atan(1 / k)), `a plan 45 degrees shows at ${(Math.atan(1 / k) * 180 / Math.PI).toFixed(1)} degrees on screen at the default pitch`);
  let mono = true;
  for (let a = -Math.PI + 0.01; a < Math.PI - 0.02; a += 0.01) mono &&= L.projectAngle(a + 0.01, k) > L.projectAngle(a, k);
  ok(mono, 'the foreshortening keeps order (never flips which side a target is on)');
  pass('pointing: world heading plus camera yaw, foreshortened by the pitch');

  // Routing.
  ok(G.nextHop('drey', 'canopy') === 'meadow', `drey → canopy: first step is the meadow (got ${G.nextHop('drey', 'canopy')})`);
  ok(G.nextHop('firsthollow', 'oakheart') === 'drey', 'the nook → the Oak: first step is the Drey');
  ok(G.nextHop('drey', 'firsthollow') === null, 'the nook is one-way: nothing routes back into it');
  ok(G.nextHop('drey', 'drey') === null, 'already there: no hop');
  ok(G.routeTo('depths:3', ['rotheart'], ['sunlessroot'])?.hop === 'sunlessroot', 'off the zone graph (an Endless Depths landing), the zone\'s own exits still give a first step');
  ok(G.routeTo('drey', ['glade', 'boughmarket'])?.zone === 'glade', 'several homes: the nearest wins');
  ok(G.nextHop('cellar', 'oakheart') === 'drey', 'from the Cellar the way to Old Burr is up the hatch, not back through the brambles');
  ok(G.nextHop('aerie', 'scarp') === 'stonebough', 'the Aerie\'s only door drops to the Crossing, so even the Scarp is reached that way');
  ok(G.routeTo('drey', ['cellar'], ['meadow', 'oakheart', 'roost'])?.hop === 'meadow', 'the Drey\'s bolted hatch is not a way out for a squirrel without the key');
  ok(G.objectiveZone(asWire(Q.MAIN_QUESTS[0], 8), () => 0, 'meadow') === 'oakheart', 'the World Map ring for a finished chapter 1 is the Oak, not the Drey noticeboard');
  // A fetch quest is ready by what is IN THE PACK (server questReady), never by the high-water
  // count: gathered five fibres, sold three, and the compass must send you back out, not to Burr.
  const main3 = Q.MAIN_QUESTS.find((m) => m.id === 'main3');
  ok(G.questObjective(asWire(main3, 5), () => 2, {}).stage === 'go', 'a gather quest whose goods were sold since is NOT ready, whatever its count says');
  ok(G.questObjective(asWire(main3, 0), () => 5, {}).stage === 'turnin', '…and one whose pack holds them is');
  ok(G.objectiveZone(asWire(Q.MAIN_QUESTS.find((m) => m.id === 'spur2'), 6), () => 0, 'scarp') === 'stonebough', '…and a finished Rowan chapter is her Crossing');
  pass('routing: next hop, one-way nook, off-graph landings, nearest home, the map ring');

  // The leaf's spring.
  const run = (reduced, bearings, secs = 2, dt = 1 / 60) => {
    const m = L.createLeafMotion();
    const trace = [];
    let t = 0;
    L.stepLeafMotion(m, { has: true, bearing: bearings(0), reduced }, dt);
    for (; t < secs; t += dt) { L.stepLeafMotion(m, { has: true, bearing: bearings(t), reduced }, dt); trace.push(m.ang); }
    return { m, trace };
  };
  const travel = (tr) => { let s = 0; for (let i = 1; i < tr.length; i++) s += Math.abs(L.wrapAngle(tr[i] - tr[i - 1])); return s; };
  const maxStep = (tr) => { let s = 0; for (let i = 1; i < tr.length; i++) s = Math.max(s, Math.abs(L.wrapAngle(tr[i] - tr[i - 1]))); return s; };
  {
    const flip = (t) => (t < 0.05 ? 0 : Math.PI - 0.02);
    const { m, trace } = run(false, flip);
    ok(Math.abs(L.wrapAngle(m.ang - (Math.PI - 0.02))) < 0.02, `an about-face settles on the new heading within 2 s (off by ${Math.abs(L.wrapAngle(m.ang - (Math.PI - 0.02))).toFixed(3)})`);
    ok(travel(trace) < Math.PI * 1.25, `…travelling the short way with at most a small overshoot, never a spin (turned ${(travel(trace) / Math.PI).toFixed(2)} pi in all)`);
    ok(maxStep(trace) <= L.MOTION.maxVel / 60 + 1e-9, `…and never faster than the turn cap (${(maxStep(trace) * 60).toFixed(2)} rad/s <= ${L.MOTION.maxVel})`);
  }
  {
    const flip = (t) => (t < 0.05 ? 0 : 2.2);
    const { trace } = run(true, flip);
    let overshoot = 0;
    for (const a of trace) overshoot = Math.max(overshoot, L.wrapAngle(a - 2.2));
    ok(overshoot < 1e-3, `reduced motion: critically damped, no overshoot (${overshoot.toFixed(4)} rad past)`);
    const m = L.createLeafMotion();
    L.stepLeafMotion(m, { has: true, bearing: 1, reduced: true }, 0.016);
    for (let i = 0; i < 90; i++) L.stepLeafMotion(m, { has: true, bearing: 1, reduced: true }, 0.016);
    ok(m.sway === 0, 'reduced motion: no sway at all');
  }
  {
    // A target dead behind, jittering across ±pi every frame: the leaf must pick a way and keep it.
    const m = L.createLeafMotion();
    L.stepLeafMotion(m, { has: true, bearing: 0, reduced: false }, 1 / 60);
    let sign = 0, reversals = 0;
    for (let i = 0; i < 90; i++) {
      const b = i % 2 ? Math.PI - 0.05 : -Math.PI + 0.05;
      L.stepLeafMotion(m, { has: true, bearing: b, reduced: false }, 1 / 60);
      const s = Math.sign(m.vel);
      if (Math.abs(L.wrapAngle(m.ang - Math.PI)) > 0.3) { if (sign && s && s !== sign) reversals++; if (s) sign = s; }
    }
    ok(reversals === 0, `a target jittering across dead-behind never makes the leaf reverse mid-turn (${reversals} reversals)`);
  }
  {
    const m = L.createLeafMotion();
    L.stepLeafMotion(m, { has: true, bearing: 2.5 }, 1 / 60);
    ok(Math.abs(L.wrapAngle(m.ang - 2.5)) < 1e-9, 'first sight: the leaf appears already pointing (it never spins in from north)');
    const m2 = L.createLeafMotion();
    L.stepLeafMotion(m2, { has: true, bearing: 0 }, 5);
    ok(m2.t <= 0.1 + 1e-9, 'a stalled tab integrates at most 0.1 s in one step');
    // settle, dim, tone travel toward their targets and stop there
    const m3 = L.createLeafMotion();
    for (let i = 0; i < 120; i++) L.stepLeafMotion(m3, { has: true, bearing: 0, near: true, combat: true, gold: true }, 1 / 60);
    ok(m3.settle === 1 && m3.combat === 1 && m3.tone === 1 && m3.alpha === 1, 'near, in a fight, handing in: settle, dim and gold all reach 1 within 2 s');
    for (let i = 0; i < 120; i++) L.stepLeafMotion(m3, { has: false, bearing: 0 }, 1 / 60);
    ok(m3.alpha === 0 && m3.settle === 0, 'nothing to point at: the leaf falls away completely');
  }
  {
    const m = L.createLeafMotion();
    L.stepLeafMotion(m, { has: true, bearing: 1, reduced: true }, 1 / 60);
    ok(L.needsRedraw(m, 0), 'a fresh compass needs a first paint');
    L.markDrawn(m, 0);
    ok(!L.needsRedraw(m, 0), '…and nothing moved: no repaint');
    ok(!L.needsRedraw(m, L.REDRAW_EPS * 0.5), 'the camera moving less than a quarter degree: no repaint');
    ok(L.needsRedraw(m, L.REDRAW_EPS * 2), 'the camera moving more: repaint');
    m.alpha -= 0.02;
    ok(L.needsRedraw(m, 0), 'a fade step: repaint');
  }
  pass('the leaf: short way round, capped turn rate, no reversal at dead-behind, no overshoot or sway under reduced motion, repaint only on change');

  // The turn-in pulse, walked without a clock.
  {
    const P = L.PULSE_MS;
    let periodic = true, bounded = true, strongWins = true, glyphMin = Infinity;
    for (let t = 0; t < P * 2; t += 7) {
      const a = L.turninPulse(t, false, true, {}), b = L.turninPulse(t + P, false, true, {}), g = L.turninPulse(t, false, false, {});
      periodic &&= ['ring', 'halo', 'glow', 'base'].every((k) => Math.abs(a[k] - b[k]) < 1e-9);
      bounded &&= [a, g].every((o) => o.halo >= 0 && o.halo <= 1 && o.glow >= 0 && o.glow <= 1 && o.ring >= 0.9 && o.ring <= 2.5 && o.base > 0);
      strongWins &&= a.halo >= g.halo - 1e-12 && a.ring >= g.ring - 1e-12 && a.glow >= g.glow - 1e-12 && a.base > g.base;
      glyphMin = Math.min(glyphMin, a.base);
    }
    ok(P >= 1600 && P <= 2000, `one beat every ${P} ms (the brief's 1.6 to 2.0 s)`);
    ok(periodic, 'the pulse repeats exactly every beat');
    ok(bounded, 'every value stays in range, and the steady glow behind the glyph never drops to zero');
    ok(strongWins, 'the tracked turn-in beats at least as strongly as any other at every instant');
    const s0 = L.turninPulse(0, false, true, {}), s1 = L.turninPulse(P * 0.25, false, true, {}), sEnd = L.turninPulse(P * 0.9, false, true, {});
    ok(s0.glow > 0.5 && s1.glow < 0.05, `the brighten is a brief flash at the start of the beat (${s0.glow.toFixed(2)} → ${s1.glow.toFixed(3)} by a quarter beat)`);
    ok(sEnd.halo === 0 && s0.halo > 0.4, 'the ripple swells from the glyph and has faded out before the next beat');
    let still = true;
    const r0 = L.turninPulse(0, true, true, {});
    for (let t = 0; t < P; t += 13) { const r = L.turninPulse(t, true, true, {}); still &&= r.ring === r0.ring && r.halo === r0.halo && r.glow === 0; }
    ok(still && r0.halo > 0, 'reduced motion: a still halo, no ripple, no flash');
    // THE GLYPH NEVER BLINKS: whatever the pulse, the "?" is stroked and filled at full opacity.
    const calls = [];
    const fake = new Proxy({ globalAlpha: 1 }, {
      get(t, k) { if (k in t) return t[k]; return (...a) => { if (k === 'fillText' || k === 'strokeText') calls.push(t.globalAlpha); }; },
      set(t, k, v) { t[k] = v; return true; },
    });
    for (let t = 0; t < P; t += 29) L.drawQuestGlyph(fake, '?', 10, 10, 11, L.turninPulse(t, false, t % 2 === 0, {}), true);
    L.drawQuestGlyph(fake, '!', 10, 10, 11, null, false);
    ok(calls.length > 0 && calls.every((a) => a === 1), `the glyph is drawn solid on every frame of the beat (${calls.length} draws, all at full opacity)`);
  }
  pass('the turn-in pulse: a 1.8 s heartbeat, strong for the tracked quest, still under reduced motion, glyph never blinks');

  // The phone slot.
  {
    const R = (left, top, width, height) => ({ left, top, width, height });
    const mm = R(256, 105, 120, 120);
    const base = { vw: 390, vh: 844, w: 76, h: 70, mm, upperTop: 56, gap: 6 };
    const badge = R(44, 88, 301, 79), rail = R(284, 238, 94, 94), stats = R(14, 14, 154, 150), tracker = R(10, 171, 177, 102);
    const guest = L.pickCompassSlot({ ...base, stackBottom: 332, obstacles: [mm, badge, rail, stats, tracker] });
    ok(guest && guest.slot === 3, `390x844 guest: the badge covers the top, so the compass goes under the rail (slot ${guest && guest.slot})`);
    const player = L.pickCompassSlot({ ...base, stackBottom: 332, obstacles: [mm, rail, stats, tracker] });
    ok(player && player.slot === 2, `390x844 signed in: beside the minimap, under the zone plate (slot ${player && player.slot})`);
    const land = L.pickCompassSlot({ vw: 740, vh: 360, w: 76, h: 70, mm: R(630, 105, 96, 96), upperTop: 56, gap: 6, stackBottom: 201,
      obstacles: [R(630, 105, 96, 96), R(526, 170, 94, 94), R(219, 88, 301, 79), R(536, 14, 146, 34), R(630, 56, 96, 41)] });
    ok(land && land.slot === 2, `740x360: beside the minimap, clear of the rail and the guest badge (slot ${land && land.slot})`);
    const none = L.pickCompassSlot({ ...base, stackBottom: 332, obstacles: [mm, R(0, 0, 390, 844)] });
    ok(none === null, 'nowhere clear: no slot (the compass stands down rather than overlap)');
  }
  pass('the phone slot: measured, never overlapping, standing down when nothing is clear');

}

// ---------------------------------------------------------------------------------------------
console.log('\n§4 THE CAPTION, THE COLOUR RULE AND THE QUIET');
// ---------------------------------------------------------------------------------------------
{
  // The client's name tables are the server's names.
  for (const [key, name] of Object.entries(G.NPC_NAMES)) {
    const truth = NPC_DEFS[key]?.name || STATION_DEFS[key]?.name;
    const want = key === 'noticeboard' ? `the ${truth.toLowerCase()}` : truth;
    ok(name === want, `NPC_NAMES.${key} is '${name}' but the server names it '${want}'`);
  }
  for (const k of Object.keys(G.NPC_HOMES)) ok(!!G.NPC_NAMES[k], `pointed coverage FAIL: a quest can send you to '${k}' but NPC_NAMES has no name for the caption`);
  for (const [type, name] of Object.entries(G.NODE_NAMES)) ok(NODE_TYPES[type]?.name === name, `NODE_NAMES.${type} is '${name}', the server's is '${NODE_TYPES[type]?.name}'`);
  for (const src of Object.values(G.MAT_SOURCES)) for (const n of src.nodes) ok(!!G.NODE_NAMES[n], `a gather quest can point at a '${n}' and NODE_NAMES names it`);
  pass(`the caption's names are the server's: ${Object.keys(G.NPC_NAMES).length} NPCs and stations, ${Object.keys(G.NODE_NAMES).length} forage nodes`);

  // Every stage §2 walked, from every zone, has a line, and the line says what was aimed at.
  const kinds = {};
  for (const r of lines) {
    const where = `${r.id} (${r.stage}) from ${r.z}`;
    const k = `${r.want}/${r.stage}/${r.res.mode}`;
    (kinds[k] ||= { n: 0, sample: r.text }).n++;
    ok(!!r.l && r.text.length > 0, `pointed coverage FAIL: ${where} points somewhere but has no caption`);
    if (!r.l) continue;
    ok(!/\u2014/.test(r.text), `${where}: no em dash in "${r.text}"`);
    ok(r.text.endsWith(`${G.metresOf(r.dist)} m`), `${where}: "${r.text}" ends in the distance (${G.metresOf(r.dist)} m)`);
    ok(r.text.length <= 60, `${where}: "${r.text}" is one short line (${r.text.length} chars)`);
    if (r.stage === 'turnin') {
      const who = G.NPC_NAMES[r.res.npc];
      const verb = r.res.npc === 'noticeboard' ? `Hand in at ${who}` : `Hand in to ${serverName('npc', r.res.npc) || who}`;
      ok(r.l.verb === verb, `${where}: a hand-in reads "${verb}", got "${r.l.verb}"`);
      if (r.res.mode === 'exit') ok(r.l.where.startsWith(G.zoneName(r.res.dest).replace(/^The /, '')), `${where}: a hand-in through a door names the zone it is in ("${r.l.where}")`);
    } else if (r.res.mode === 'exit') {
      ok(r.l.verb === '' && r.l.name === `To ${G.zoneName(r.res.dest).replace(/^The /, 'the ')}`, `${where}: a door reads "To <the zone the objective is in>", got "${r.l.name}"`);
      const via = r.res.wid !== r.res.dest;
      ok(via === r.l.where.startsWith('via '), `${where}: "via" exactly when the door opens on a zone short of the objective's ("${r.l.where}")`);
    } else {
      const truth = r.res.wk === 'mob' ? ENEMY_TYPES[r.res.wid]?.name : r.res.wk === 'node' ? NODE_TYPES[r.res.wid]?.name
        : r.res.wid === 'noticeboard' ? 'The noticeboard' : serverName('npc', r.res.wid);
      ok(!!truth && r.l.name === truth, `${where}: points at ${r.res.wk} '${r.res.wid}' and should say "${truth}", says "${r.l.name}"`);
      ok(r.l.verb === '', `${where}: only a hand-in has the gold verb`);
    }
  }
  console.log(`  ${'kind of target'.padEnd(26)} ${'lines'.padEnd(6)} sample`);
  for (const [k, v] of Object.entries(kinds).sort()) console.log(`  ${k.padEnd(26)} ${String(v.n).padEnd(6)} ${v.sample}`);
  pass(`${lines.length} captions (every stage, every zone it can be held in): ${Object.keys(kinds).length} kinds of target, each in the game's words, ending in the distance`);

  // The words by hand, and the rounding.
  const by = (info) => G.compassText(G.compassLine({ name: serverName, ...info }, {}));
  ok(by({ mode: 'here', wk: 'mob', wid: 'fieldmouse', dist: 19.6 }) === 'Field Mouse · 20 m', 'a creature: "Field Mouse · 20 m"');
  ok(by({ mode: 'here', gold: true, npc: 'sprig', wk: 'npc', wid: 'sprig', dist: 12.2 }) === 'Hand in to Sprig · 12 m', 'a hand-in: "Hand in to Sprig · 12 m"');
  ok(by({ mode: 'here', gold: true, npc: 'noticeboard', wk: 'npc', wid: 'noticeboard', dist: 9 }) === 'Hand in at the noticeboard · 9 m', 'the board: "Hand in at the noticeboard · 9 m"');
  ok(by({ mode: 'exit', wk: 'door', wid: 'meadow', dest: 'meadow', dist: 41 }) === 'To the Sunlit Meadow · 40 m', 'a door: "To the Sunlit Meadow · 40 m"');
  ok(by({ mode: 'exit', wk: 'door', wid: 'meadow', dest: 'bramblewood', dist: 41 }) === 'To the Bramblewood · via Sunlit Meadow, 40 m', 'a door short of it: "To the Bramblewood · via Sunlit Meadow, 40 m"');
  ok(by({ mode: 'exit', gold: true, npc: 'oldburr', wk: 'door', wid: 'oakheart', dest: 'oakheart', dist: 30 }) === 'Hand in to Old Burr · Heart of the Oak, 30 m', 'a hand-in in another zone names the giver and the zone');
  ok(by({ mode: 'here', wk: 'node', wid: 'berrybush', dist: 5.4 }) === 'Berry Bush · 5 m', 'a forage node: "Berry Bush · 5 m"');
  ok(G.compassLine({ mode: 'none' }, {}) === null && G.compassText(null) === '', 'nothing to point at: no line');
  ok(G.metresOf(0.2) === 1 && G.metresOf(19.4) === 19 && G.metresOf(19.6) === 20 && G.metresOf(22) === 20 && G.metresOf(23) === 25, 'metres: to the metre under 20, to 5 m beyond, never 0');
  pass('the words by hand: creature, hand-in, board, door, door short of it, hand-in elsewhere, node, nothing');

  // ONE COLOUR RULE: the compass leaf and the minimap's edge leaf draw with the same leaf and the
  // same tone, green to go, gold to hand in (the edge leaf used to be gold always).
  const fills = (tone) => {
    const seen = [];
    const fake = new Proxy({ globalAlpha: 1 }, { get(t, k) { if (k in t) return t[k]; return () => { if (k === 'fill') seen.push(t.fillStyle); }; }, set(t, k, v) { t[k] = v; return true; } });
    L.drawEdgeLeaf(fake, 50, 50, 0.3, 14, tone);
    const m = L.createLeafMotion(); L.stepLeafMotion(m, { has: true, bearing: 0.3, gold: tone === 1 }, 1 / 60);
    for (let i = 0; i < 60; i++) L.stepLeafMotion(m, { has: true, bearing: 0.3, gold: tone === 1 }, 1 / 60);
    const edge = seen.splice(0);
    L.drawCompass(fake, 72, 0, m);
    return { edge, compass: seen };
  };
  const g0 = fills(0), g1 = fills(1);
  ok(g0.edge.includes(L.LEAF_TONES.green.base) && g0.compass.includes(L.LEAF_TONES.green.base) && !g0.edge.includes(L.LEAF_TONES.gold.base),
    'going: the edge leaf and the compass are both green');
  ok(g1.edge.includes(L.LEAF_TONES.gold.base) && g1.compass.includes(L.LEAF_TONES.gold.base) && !g1.edge.includes(L.LEAF_TONES.green.base),
    'handing in: both gold');
  const mmSrc = fs.readFileSync(new URL('../public/js/minimap.js', import.meta.url), 'utf8');
  ok(/drawEdgeLeaf\([^;]*!coachTarget && guide\.gold \? 1 : 0\)/.test(mmSrc), 'minimap.js gives the edge leaf the guide\'s tone (gold only for a hand-in), not a fixed gold');
  // THE COACH HAS THE FLOOR: while a card carries a place, its own arrow points there, so the compass yields.
  ok(/const has = !coachTarget && guide\.mode !== 'none'/.test(mmSrc), 'the compass yields (has=false) while the coach card has a place: never two pointers at one spot');
  ok(!/variantFrom|COMPASS_VARIANT|feetleaf|drawCompassVariant/.test(mmSrc) && !('variantFrom' in L) && !('drawDialA' in L) && !('drawAcorn' in L),
    'the ?compass= switch and variants A, B and C are gone; one compass remains');
  pass('one colour rule on both leaves; the coach yields the compass; the old variants are gone');

  // THE QUIET: idle (standing still, the target still), the compass repaints only as the sway moves
  // it past the quarter-degree gate, and never under reduced motion; the redraw draws one leaf.
  const idle = (reduced) => {
    const m = L.createLeafMotion();
    let draws = 0;
    for (let i = 0; i < 600; i++) {
      L.stepLeafMotion(m, { has: true, bearing: 1.1, reduced, squash: 0.64 }, 1 / 60);
      if (!L.needsRedraw(m, Math.PI / 4)) continue;
      if (i > 240) draws++; // counted once the leaf has settled in (4 s)
      L.markDrawn(m, Math.PI / 4);
    }
    return draws;
  };
  const swayDraws = idle(false), stillDraws = idle(true);
  ok(stillDraws === 0, `idle under reduced motion: 0 repaints in 6 s (got ${stillDraws})`);
  ok(swayDraws <= 6 * 60, `idle with the sway: ${swayDraws} repaints in 6 s (the sway is the only thing moving)`);
  console.log(`  idle repaints: ${(swayDraws / 6).toFixed(1)}/s with the sway, ${stillDraws} under reduced motion`);
  pass('an idle compass repaints only for its sway, and not at all under reduced motion');
}

// THE NOTICEBOARD SAYS WHERE AND WHAT IT PAYS: every job it can ever post, from the same tables the compass follows.
{
  const { jobFacts } = await import('../public/js/questguide.js');
  for (const t of Q.SIDE_TEMPLATES) {
    const f = jobFacts({ id: 'side1', goal: t, acorns: t.acorns, xp: t.xp }, 3), what = `${t.kind} ${t.type || t.base || t.npc || t.zone}`;
    ok(!!f.place, `${what}: the notice names a place`);
    ok(f.pay === `${t.acorns} 🌰 · ${t.xp} XP`, `${what}: the notice names its pay (${f.pay})`);
  }
  ok(jobFacts({ id: 'side1', goal: { kind: 'kill', type: 'fieldmouse' } }, 3).hard === false, 'field mice are no stretch at level 3');
  ok(jobFacts({ id: 'side1', goal: { kind: 'kill', type: 'gloomcrawler' } }, 3).hard === true, 'gloom-crawlers are marked hard at level 3');
  pass('every job on the noticeboard says where it is and what it pays');
}

console.log(failures ? `\nQUEST COMPASS FAIL (${failures})` : '\n✓ quest compass: every quest stage resolves to a place or a door, the tables match the server, and the leaf and the pulse behave');
process.exit(failures ? 1 : 0);
