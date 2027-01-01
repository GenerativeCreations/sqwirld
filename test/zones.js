// Zone sanity: BFS from each zone's spawn using the real movement rules
// (4-neighbor tile steps, elevation limits, and dual-layer bridge tiles) and
// assert every POI, NPC, station, exit, and boss location is reachable.
// Also proves true bridges: walkable across the top AND underneath.
// Run: node test/zones.js
import { TIER } from '../shared/terrain.js';
import { readFileSync, existsSync } from 'node:fs';
import { generateZone, ZONE_DEFS, isFloor, bridgeAt, registerBakedLevel, clearBakedLevels, hasBakedLevel } from '../shared/dungeon.js';
import { terraceCells, walkFailures } from '../shared/terraces.js';
import { BOUGH_STYLE_ID } from '../shared/canopytree.js';
import { reachable, checkZoneReachable, reachedNear, checkSaveGate } from '../shared/reachability.js';
import { deserializeDungeon, serializeDungeon } from '../shared/levelformat.js';
import { buildOneZone } from '../server/zones.js';
import { sanitizeCustomNpc } from '../server/npcs.js';
import { surveyZones, ZONE_RUMORS } from '../server/game.js';

let failures = 0;

function check(zone, seen, label, tx, ty, fuzzy = 2) {
  for (let dy = -fuzzy; dy <= fuzzy; dy++) {
    for (let dx = -fuzzy; dx <= fuzzy; dx++) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (nx >= 0 && ny >= 0 && nx < zone.W && ny < zone.H && seen[ny * zone.W + nx]) return true;
    }
  }
  console.log(`  ✗ ${zone.id}: "${label}" at tile (${tx},${ty}) is UNREACHABLE from spawn`);
  failures++;
  return false;
}

const WORLD_SEEDS = [12345, 999, 2026, 7, 42];
for (const worldSeed of WORLD_SEEDS) {
  console.log(`world seed ${worldSeed}:`);
  for (const zoneId of Object.keys(ZONE_DEFS)) {
    const d = generateZone(zoneId, worldSeed);
    if (!isFloor(d, d.spawn.tx, d.spawn.ty)) {
      console.log(`  ✗ ${zoneId}: spawn tile is not floor`);
      failures++;
      continue;
    }
    const { seenTiles, states } = reachable(d);
    let floorCount = 0;
    let reachCount = 0;
    const high = terraceCells(d);   // (reached by a tree, not on foot: test/terraces.mjs holds every one of them)
    for (let i = 0; i < d.W * d.H; i++) {
      if (high.has(i)) continue;
      // a tile is a walkable surface if it has ground OR a suspended plank
      if (d.tiles[i] || (d.bridges && d.bridges[i] >= 0)) floorCount++;
      if (seenTiles[i]) reachCount++;
    }
    for (const exit of d.exits) check(d, seenTiles, `exit->${exit.to}`, exit.tx, exit.ty);
    if (d.pois.boss) check(d, seenTiles, 'boss', d.pois.boss.tx, d.pois.boss.ty);
    for (const [k, p] of Object.entries(d.pois.npcs || {})) check(d, seenTiles, `npc:${k}`, p.tx, p.ty);
    for (const [k, p] of Object.entries(d.pois.stations || {})) check(d, seenTiles, `station:${k}`, p.tx, p.ty);
    const pct = Math.round((reachCount / floorCount) * 100);
    console.log(`  ${zoneId}: ${floorCount} floor tiles, ${pct}% reachable from spawn`);
    if (pct < 70) {
      console.log(`  ✗ ${zoneId}: too much unreachable floor (${pct}%)`);
      failures++;
    }

    // Suspended-woodwork assertions:
    //  - deck tiles (tiles=1 + bridge): reachable on TOP and walkable BELOW
    //  - ramp tiles (tiles=0 + bridge): reachable on TOP only (no walk-under)
    //  - every plank surface must be reachable from spawn
    if (zoneId === 'drey') {
      let deckTiles = 0;
      let deckBoth = 0;
      let plankTiles = 0;
      let plankTop = 0;
      for (let ty = 0; ty < d.H; ty++) {
        for (let tx = 0; tx < d.W; tx++) {
          const b = bridgeAt(d, tx, ty);
          if (b < 0) continue;
          const hs = states.get(`${tx},${ty}`) || new Set();
          const hasTop = [...hs].some((h) => Math.abs(h - b) < 0.6);
          if (isFloor(d, tx, ty)) {
            deckTiles++;
            const hasGround = [...hs].some((h) => h < 1);
            if (hasGround && hasTop) deckBoth++;
          } else {
            plankTiles++;
            if (hasTop) plankTop++;
          }
        }
      }
      console.log(`  drey decks: ${deckBoth}/${deckTiles} walkable above AND below · ramps: ${plankTop}/${plankTiles} climbable`);
      if (deckTiles === 0 || deckBoth !== deckTiles) {
        console.log('  ✗ drey: deck tiles are not dual-layer walkable');
        failures++;
      }
      if (plankTiles === 0 || plankTop !== plankTiles) {
        console.log('  ✗ drey: some plank-ramp tiles are unreachable');
        failures++;
      }
    }
  }
}

// Committed baked level files are what production actually serves once they exist, so
// they must deserialize and stay beatable. This is the gate that blocks merging a
// broken edited zone.
const idxUrl = new URL('../shared/levels/index.json', import.meta.url);
if (existsSync(idxUrl)) {
  console.log('baked level files:');
  const ids = JSON.parse(readFileSync(idxUrl, 'utf8'));
  for (const id of ids) {
    const fileUrl = new URL(`../shared/levels/${id}.json`, import.meta.url);
    if (!existsSync(fileUrl)) { console.log(`  ✗ ${id}: in manifest but file missing`); failures++; continue; }
    const d = deserializeDungeon(JSON.parse(readFileSync(fileUrl, 'utf8')));
    const res = checkZoneReachable(d);
    console.log(`  ${id}: ${res.pct}% reachable · ${res.deck.deckTiles} deck / ${res.deck.plankTiles} ramp tiles`);
    if (!res.ok) {
      const gate = checkSaveGate(d, { full: true });
      const walkerOnly = res.failures.filter((f) => f.kind !== 'deck' && f.kind !== 'ramp' && f.kind !== 'floor');
      if (!gate.ok || walkerOnly.length) {
        for (const f of [...(gate.ok ? [] : gate.failures), ...walkerOnly]) console.log(`  ✗ ${id}: ${f.kind} ${f.label} — ${f.msg}`);
        failures++;
      } else {
        console.log(`  ${id}: the walker misses ${res.failures.map((f) => f.label).join(' and ')} that only a climb reaches; a ground squirrel finishes it (the climb-aware gate)`);
      }
    }
    if (id === 'drey' && res.deck.deckTiles === 0) { console.log('  ✗ drey: baked file has no deck tiles'); failures++; }
  }
}

// ---------------------------------------------------------------------------
// WP-F: custom (author-defined) NPCs. buildOneZone must spawn a townsfolk from a level
// fixture's pois.npcs[key].custom, and sanitizeCustomNpc — the trust boundary, since the
// def now originates from client data — must refuse every escalation/abuse vector.
console.log('custom NPCs (WP-F):');
{
  const s = sanitizeCustomNpc;
  const T = (cond, label) => { if (!cond) { console.log(`  ✗ custom-npc: ${label}`); failures++; } };
  const hasCtrl = (str) => [...String(str)].some((ch) => { const c = ch.charCodeAt(0); return c < 0x20 || c === 0x7f; });

  // allowlist: kind is FORCED to townsfolk, and escalation fields are never copied out
  const esc = s({ name: 'Rowan', title: 'Banker', kind: 'bank', stock: [{ b: 'x' }], prof: 'tinker', quest: 'main1', idle: 'hi' });
  T(esc.kind === 'townsfolk', 'kind:bank escalation is forced to townsfolk');
  T(esc.stock === undefined && esc.prof === undefined && esc.quest === undefined, 'shop stock / prof / quest wiring not copied out');
  T(esc.name === 'Rowan' && esc.title === 'Banker' && esc.idle === 'hi', 'benign name/title/idle survive');
  for (const k of ['shop', 'bank', 'quest', 'craft', 'admin', '']) T(s({ name: 'N', kind: k, idle: 'x' }).kind === 'townsfolk', `kind:'${k}' → townsfolk`);

  // length caps
  T(s({ name: 'A'.repeat(99), idle: 'x' }).name.length <= 24, 'name capped at 24');
  T(s({ name: 'N', title: 'B'.repeat(99), idle: 'x' }).title.length <= 24, 'title capped at 24');
  T(s({ name: 'N', idle: 'x'.repeat(999) }).idle.length <= 160, 'idle capped at 160');

  // moderation: profane + reserved/impersonation names and profane idle fall back
  T(s({ name: 'Fuckface', idle: 'hi' }).name === 'Townsfolk', 'profane name refused → fallback');
  T(s({ name: 'admin', idle: 'hi' }).name === 'Townsfolk', 'reserved/impersonation name refused → fallback');
  T(s({ name: 'N', idle: 'you fucking loser' }).idle === '...', 'profane idle refused → fallback');

  // control chars / newline injection stripped (XSS-ish)
  const ctrl = s({ name: 'Ro' + String.fromCharCode(10) + 'wan' + String.fromCharCode(9), idle: 'a' + String.fromCharCode(0) + 'b<script>' });
  T(!hasCtrl(ctrl.name) && !hasCtrl(ctrl.idle), 'control chars stripped from name/idle');

  // look clamps + hat allowlist
  const look = s({ name: 'N', idle: 'x', look: { fur: 999, belly: -5, tail: 7, eyes: 2.9, hat: 'wizard' } }).look;
  T(look.fur === 17 && look.belly === 0 && look.tail === 5 && look.eyes === 2, 'look fields clamped to valid ranges (ints)'); // tail max 4→5 (adds curved)
  T(look.hat === undefined, 'non-allowlisted hat dropped');
  T(s({ name: 'N', idle: 'x', look: { hat: 'hood' } }).look.hat === 'hood', 'allowlisted hat kept');

  // malformed input never crashes / never escalates
  for (const bad of [null, undefined, 'str', 42, [], { look: 'nope' }, { look: [] }]) {
    const d = s(bad);
    T(d && d.kind === 'townsfolk' && typeof d.name === 'string' && d.look && typeof d.look.fur === 'number', 'malformed custom → safe townsfolk (' + JSON.stringify(bad) + ')');
  }

  // spawn from a fixture level through the real zone builder
  clearBakedLevels();
  const base = generateZone('drey', 12345);
  const sp = base.spawn;
  base.pois = base.pois || {};
  base.pois.npcs = { ...(base.pois.npcs || {}), custom_baker_x: { tx: sp.tx, ty: sp.ty, custom: { name: 'Rowan', title: 'Baker', idle: 'Fresh bread!', kind: 'shop', look: { fur: 4, hat: 'apron' } } } };
  registerBakedLevel('drey', JSON.parse(JSON.stringify(serializeDungeon(base))));
  const zone = buildOneZone('drey', 12345);
  const spawned = zone.npcs.find((n) => n.key === 'custom_baker_x');
  T(!!spawned, 'custom NPC spawns into the built zone');
  T(spawned && spawned.def && spawned.def.kind === 'townsfolk', 'spawned custom NPC is townsfolk (shop escalation refused at spawn)');
  T(spawned && spawned.def.name === 'Rowan' && spawned.def.idle === 'Fresh bread!', 'spawned custom NPC keeps its authored name + idle');
  T(spawned && !spawned.def.stock, 'spawned custom NPC has no shop stock');
  clearBakedLevels();
  console.log(`  custom-npc: ${failures === 0 ? 'all checks passed' : failures + ' failure(s)'}`);
}

// ---------------------------------------------------------------------------
// WP-5B: authored LOOT anchors. buildOneZone must spawn persistent ground loot from a level
// fixture's pois.loot list, keep the authored rarity, and skip an unknown/removed base (safe).
console.log('authored loot anchors (WP-5B):');
{
  const before = failures;
  const L = (cond, label) => { if (!cond) { console.log(`  ✗ loot-anchor: ${label}`); failures++; } };
  clearBakedLevels();
  const base = generateZone('drey', 12345);
  const sp = base.spawn;
  base.pois = base.pois || {};
  base.pois.loot = [
    { tx: sp.tx, ty: sp.ty, item: { b: 'twigSword', r: 2 } },
    { tx: sp.tx + 1, ty: sp.ty, item: { b: 'ghostItemXYZ', r: 0 } }, // unknown base → skipped
  ];
  registerBakedLevel('drey', JSON.parse(JSON.stringify(serializeDungeon(base))));
  const zone = buildOneZone('drey', 12345);
  const loots = [...zone.loots.values()];
  const placed = loots.find((l) => l.item && l.item.b === 'twigSword');
  L(!!placed, 'a pois.loot anchor spawns a ground-loot item at boot');
  L(placed && placed.item.r === 2, 'the spawned loot keeps its authored rarity');
  L(placed && placed.despawnAt === Infinity, 'authored loot is persistent (never despawns)');
  L(!loots.some((l) => l.item && l.item.b === 'ghostItemXYZ'), 'an unknown base in a loot anchor is skipped (safe)');
  clearBakedLevels();
  console.log(`  loot-anchor: ${failures === before ? 'all checks passed' : (failures - before) + ' failure(s)'}`);
}

// ---------------------------------------------------------------------------
// W10-A WP-2 — the Rotheart re-dress (dressRotheart wraps generateRoots). The signature
// growth-ring/vein/deck/aperture decorator must be deterministic across shards, must leave
// the base 'roots' zone byte-identical, and must keep the zone reachable AFTER tile-type
// resolution (glow-moss veins are walkable; bark columns + sightline sills are NOT — they
// must open sightlines/climb flavor without stranding a pocket or the growth-ring chambers).
console.log('W10-A WP-2 (Rotheart re-dress):');
{
  const W2 = (cond, label) => { if (!cond) { console.log(`  ✗ rotheart: ${label}`); failures++; } };
  const snap = (d) => JSON.stringify({
    tiles: [...d.tiles], bridges: [...d.bridges],
    tileType: d.tileType ? [...d.tileType] : null,
    floorStyle: d.floorStyle ? [...d.floorStyle] : null,
    bridgeStyle: d.bridgeStyle ? [...d.bridgeStyle] : null,
    tileTypes: d.tileTypes || null,
  });

  for (const worldSeed of WORLD_SEEDS) {
    // (1) deterministic regen — every shard builds the identical decorated zone.
    W2(snap(generateZone('rotheart', worldSeed)) === snap(generateZone('rotheart', worldSeed)),
      `dressRotheart is non-deterministic at seed ${worldSeed}`);

    // (2) base 'roots' byte-lock — the decorator must NOT touch the generator's output: the
    //     Hollowed Roots carries none of the new paint channels and no suspended bridges.
    const roots = generateZone('roots', worldSeed);
    W2(!roots.floorStyle && (roots.tileTypes || []).every((t) => t.crown === 1) && !(roots.bridgeStyle && roots.bridgeStyle.some((s) => s && s !== BOUGH_STYLE_ID)),
      `base 'roots' leaked a WP-2 paint channel at seed ${worldSeed}`);
    // (the lay of the land, shared/terrain.js, may bridge two of its own shelves: always at a whole tier)
    const planks = new Set((roots.pois.terraces || []).map((t) => t.h));   // (…and two terraces may be joined, at their own height)
    W2([...roots.bridges].every((b, i) => b === -1 || b % TIER === 0 || roots.bridgeStyle[i] === BOUGH_STYLE_ID || [...planks].some((h) => Math.abs(h - b) < 0.76)),
      `base 'roots' grew a bridge/deck the terrain pass did not lay at seed ${worldSeed}`);

    // (3) reachability post-tile-type-resolution: checkZoneReachable honors `walkable`, so a
    //     non-walkable sill/bark cell can't hide an unreachable pocket, and every deck it
    //     carries must be dual-layer walkable (ground below + top via the walkable ramp).
    const d = generateZone('rotheart', worldSeed);
    const res = checkSaveGate(d, { full: true });
    W2(res.walkOnly.failures.every((f) => ['deck', 'ramp', 'floor'].includes(f.kind)), `a door or marker is off the walker's map at seed ${worldSeed}`);
    W2(res.ok, `checkZoneReachable failed at seed ${worldSeed}: ` +
      res.failures.map((f) => `${f.kind}/${f.label} ${f.msg}`).join('; '));
    W2(res.deck.deckTiles > 0 && res.deck.deckBoth === res.deck.deckTiles,
      `fungal-shelf decks not all dual-layer walkable at seed ${worldSeed} (${res.deck.deckBoth}/${res.deck.deckTiles})`);

    // (4) the growth-ring compass chambers stay reachable (rings + apertures didn't strand them).
    const cxr = Math.round(d.W / 2), cyr = Math.round(d.H / 2);
    for (const [ox, oy, name] of [[23, 0, 'E'], [0, 23, 'S'], [-23, 0, 'W'], [0, -23, 'N']]) {
      W2(reachedNear(d, res.seenTiles, cxr + ox, cyr + oy, 4),
        `growth-ring ${name} chamber unreachable at seed ${worldSeed}`);
    }

    // (5) the signature paint actually landed: glow-moss veins (emissive/heartbeat carrier),
    //     ash rot-scar (R3), heartwood ring floors, and non-walkable sightline sills (R1).
    let veins = 0, scar = 0, rings = 0, sills = 0;
    const typeId = (key) => (d.tileTypes.find((t) => t.key === key) || {}).id;
    const GM = typeId('glowmoss'), SILL = typeId('rotsill');
    for (let i = 0; i < d.W * d.H; i++) {
      if (d.tileType[i] === GM) veins++;
      if (d.tileType[i] === SILL) sills++;
      if (d.floorStyle[i] === 7) scar++;                 // ash = rot-scar
      if (d.floorStyle[i] === 4 || d.floorStyle[i] === 2) rings++; // sand/dirt heartwood rings
    }
    W2(veins > 20, `too few glow-moss vein cells at seed ${worldSeed} (${veins})`);
    W2(scar > 10, `rot-scar stripe too faint at seed ${worldSeed} (${scar})`);
    W2(rings > 30, `growth-ring floors too sparse at seed ${worldSeed} (${rings})`);
    W2(sills > 3, `too few sightline apertures at seed ${worldSeed} (${sills})`);
    // apertures must be NON-walkable (a window, never a door/shortcut).
    W2(d.tileTypes.find((t) => t.key === 'rotsill').walkable === false, 'rotsill aperture is walkable (must be see-through, not a door)');
    W2(d.tileTypes.find((t) => t.key === 'rotsill').climbable !== true, 'rotsill aperture is climbable (a squirrel could climb through the window)');
  }
  console.log(`  rotheart: ${failures === 0 ? 'all WP-2 checks passed' : failures + ' failure(s)'}`);
}

// ---------------------------------------------------------------------------
// W12-B (zone-atlas F1) — BAKED-vs-GENERATOR PARITY.
//
// generateZone() returns the committed shared/levels/<id>.json VERBATIM and skips all graph
// wiring when one exists (shared/dungeon.js:2653-2660). The generator is only the bake SOURCE
// and the procedural fallback — so anything the generator authors that the baked file lacks is
// INVISIBLE in production. Nothing caught that: the whole flows.js suite builds zones from the
// generator, so a station or door could vanish from the shipping world with a green suite.
// Both real losses (the Drey's `vista` station and its `{24,19}` Roost return door) had been
// live for weeks before the zone atlas found them by reading the JSON by hand.
//
// The rule: every generator STATION key and every generator EXIT (tile + destination) must
// exist in the baked file, unless it is listed in DOCUMENTED_REMOVALS below with the commit
// that removed it. A removal that claims the thing MOVED must name the zone(s) that now carry
// it, and this test proves those zones really do — so the table can never be used to paper
// over a genuine loss, only to record a deliberate relocation.
//
// Exit identity is (tx, ty, to) — deliberately NOT the label, so a generator-side copy edit
// doesn't fail CI. Label drift is reported as a WARNING instead, because it is still a real
// (if softer) problem: an edited label in the generator does not reach players until the zone
// is re-baked.
console.log('baked-vs-generator parity (W12-B / atlas F1):');
{
  const before = failures;
  const B = (cond, label) => { if (!cond) { console.log(`  ✗ parity: ${label}`); failures++; } };

  const DOCUMENTED_REMOVALS = { drey: { exits: [[56, 47, 'oakheart'], [37, 53, 'roost'], [31, 43, 'roost']].map(([tx, ty, to]) => ({ tx, ty, to, why: 'the doors are in the bark now, tree-town.mjs section 5' })) } };

  const removedStations = (id) => new Set(((DOCUMENTED_REMOVALS[id] || {}).stations || []).map((r) => r.key));
  const removedExits = (id) => new Set(((DOCUMENTED_REMOVALS[id] || {}).exits || []).map((r) => `${r.tx},${r.ty}->${r.to}`));

  clearBakedLevels(); // generateZone must run the GENERATOR here, not echo the baked file back
  const LEVELS_DIR = new URL('../shared/levels/', import.meta.url);
  const bakedIds = JSON.parse(readFileSync(new URL('index.json', LEVELS_DIR), 'utf8'));
  B(Array.isArray(bakedIds) && bakedIds.length > 0, 'shared/levels/index.json lists the baked zones');

  for (const id of bakedIds) {
    const file = new URL(`${id}.json`, LEVELS_DIR);
    if (!existsSync(file)) { B(false, `${id}: listed in index.json but has no level file`); continue; }
    const baked = JSON.parse(readFileSync(file, 'utf8'));
    if (!ZONE_DEFS[id]) continue; // a custom/editor map has no generator to compare against
    const gen = generateZone(id, baked.seed || 810502026);

    const bakedStations = new Set(Object.keys((baked.pois || {}).stations || {}));
    const skipStation = removedStations(id);
    for (const key of Object.keys((gen.pois || {}).stations || {})) {
      if (skipStation.has(key)) continue;
      B(bakedStations.has(key), `${id}: the generator authors station '${key}' but shared/levels/${id}.json has lost it (re-bake, or record it in DOCUMENTED_REMOVALS)`);
    }

    const bakedExits = new Map((baked.exits || []).map((e) => [`${e.tx},${e.ty}->${e.to}`, e]));
    const skipExit = removedExits(id);
    for (const e of gen.exits || []) {
      const k = `${e.tx},${e.ty}->${e.to}`;
      if (skipExit.has(k)) continue;
      const hit = bakedExits.get(k);
      B(!!hit, `${id}: the generator authors an exit at (${e.tx},${e.ty}) → ${e.to} ("${e.label}") but shared/levels/${id}.json has lost it (re-bake, or record it in DOCUMENTED_REMOVALS)`);
      if (hit && hit.label !== e.label) {
        console.log(`  ⚠ parity: ${id} exit (${e.tx},${e.ty})→${e.to} label drift — generator "${e.label}" vs baked "${hit.label}". The baked label is what ships; re-bake this zone to land the copy edit.`);
      }
    }
  }

  // Every DOCUMENTED_REMOVALS entry must still be TRUE (the thing really is absent) and, when it
  // claims a relocation, the new home must really carry it. This is what keeps the table honest.
  for (const [id, rec] of Object.entries(DOCUMENTED_REMOVALS)) {
    const baked = JSON.parse(readFileSync(new URL(`${id}.json`, LEVELS_DIR), 'utf8'));
    for (const r of rec.stations || []) {
      B(typeof r.why === 'string' && r.why.length > 20, `${id}: documented removal of station '${r.key}' must cite why/which commit`);
      B(!Object.prototype.hasOwnProperty.call((baked.pois || {}).stations || {}, r.key),
        `${id}: station '${r.key}' is recorded as REMOVED but shared/levels/${id}.json has it — delete the stale DOCUMENTED_REMOVALS row`);
      for (const dest of r.movedTo || []) {
        const destBaked = JSON.parse(readFileSync(new URL(`${dest}.json`, LEVELS_DIR), 'utf8'));
        B(Object.prototype.hasOwnProperty.call((destBaked.pois || {}).stations || {}, r.key),
          `${id}: station '${r.key}' is documented as moved to '${dest}', but shared/levels/${dest}.json has no such station`);
      }
    }
    for (const r of rec.exits || []) {
      B(typeof r.why === 'string' && r.why.length > 20, `${id}: documented removal of exit (${r.tx},${r.ty})→${r.to} must cite why/which commit`);
      B(!(baked.exits || []).some((e) => e.tx === r.tx && e.ty === r.ty && e.to === r.to),
        `${id}: exit (${r.tx},${r.ty})→${r.to} is recorded as REMOVED but shared/levels/${id}.json has it — delete the stale DOCUMENTED_REMOVALS row`);
    }
  }
  clearBakedLevels();
  console.log(`  parity: ${failures === before ? 'all checks passed' : (failures - before) + ' failure(s)'}`);
}

console.log('P13-2 WP-3B: the Summit Hold — every POI reachable ON FOOT across the root terrain');
{
  const before = failures;
  const { poiPoints } = await import('../shared/reachability.js');
  const S = (cond, label) => { if (!cond) { console.log(`  ✗ summithold: ${label}`); failures++; } };

  clearBakedLevels();
  const d = generateZone('summithold', 810502026);
  S(!hasBakedLevel('summithold'), 'the Hold is generated, not baked — so this gate runs on the shipped geometry');
  const res = checkZoneReachable(d, { minFloorPct: 100 });
  const pts = poiPoints(d.pois).filter((p) => !p.exempt);
  console.log(`  summithold: ${res.pct}% floor · ${pts.length} POI targets · ` + pts.map((p) => `${p.path}(${p.tx},${p.ty})`).join(' '));

  const stranded = res.failures.filter((f) => ['poi', 'boss', 'npc', 'station', 'exit'].includes(f.kind));
  S(stranded.length === 0, `all ${pts.length} POIs and exits reachable on foot from spawn — stranded: `
    + (stranded.map((f) => `${f.label}@${f.tx},${f.ty}`).join(', ') || 'none'));
  const walked = walkFailures(d, res.failures);
  S(checkSaveGate(d, { full: true }).ok, 'the boughs and the terraces are honestly climbed to');
  S(!walked.length, `checkZoneReachable end to end at 100% floor — ${walked.map((f) => `${f.kind}:${f.label} ${f.msg}`).join('; ') || 'clean'}`);
  S(res.pct === 100, `floor coverage is ${res.pct}% (a town has no authored unreachable pocket)`);

  const high = terraceCells(d), upThere = (e) => { const o = e.path.split(/[.[\]]+/).filter(Boolean).reduce((v, k) => v && v[k], d.pois); return o && high.has(o.ty * d.W + o.tx) && /^(spawns|furniture)/.test(e.path); };
  S(res.exempt.every((e) => e.exempt === 'area' || upThere(e)), `the only POI exemptions are AREA anchors and what lies on the terraces — got: ${res.exempt.map((e) => `${e.path}:${e.exempt}`).join(', ') || 'none'}`);

  // THE ROOT TERRAIN ITSELF, asserted as terrain rather than inferred from the sweep passing.
  // Three properties, each of which is a way the ridges could be built wrong and still look
  // right in a screenshot:
  const hAt = (tx, ty) => d.heights[ty * d.W + tx];
  //  (a) the north band really is uncarved WALL — the trunk is a wall, not a disc, and if this
  //      ever becomes floor the world tree gains a far side and the whole effect dies.
  let northFloor = 0;
  for (let ty = 0; ty < 12; ty++) for (let tx = 0; tx < d.W; tx++) if (d.tiles[ty * d.W + tx]) northFloor++;
  S(northFloor === 0, `the north band (ty<12) is solid bark — ${northFloor} floor tiles leaked into it`);
  //  (b) every vertical step ANYWHERE in the zone is within STEP_MAX. The BFS above proves the
  //      POIs are reachable; this proves it is not reachable by luck of where the POIs happen to
  //      sit, i.e. that there is no walkable seam a player can find that the BFS route missed.
  //      A cliff is fine — that is a step you cannot take at all, in either direction; what must
  //      not exist is a step BIGGER than STEP_MAX between two tiles the player can stand between.
  let ridgeTiles = 0, maxRidge = 0;
  for (let ty = 12; ty < d.H; ty++) for (let tx = 1; tx < d.W - 1; tx++) {
    const h = hAt(tx, ty);
    if (h > 0) { ridgeTiles++; if (h > maxRidge) maxRidge = h; }
    if (h > 0 && d.tiles[ty * d.W + tx] && ty + 1 < d.H && d.tiles[(ty + 1) * d.W + tx]) {
      const step = Math.abs(h - hAt(tx, ty + 1));
      // Along a ridge SPINE (both tiles raised) the grade must be exactly the authored 0.5.
      if (hAt(tx, ty + 1) > 0 && step > 0.5 + 1e-9) {
        S(false, `a spine step at (${tx},${ty}) is ${step} — the roots must fall exactly 0.5/row`);
        ty = d.H; break;
      }
    }
  }
  S(ridgeTiles > 300, `the roots are real terrain, not a detail — ${ridgeTiles} raised tiles`);
  S(maxRidge === 8, `the tallest root crowns at 8 units (got ${maxRidge}) — the knothole door sits on it`);
  //  (c) the up-door really is on that crown, at that height. The exit's `elev` and the terrain
  //      must agree or a player arrives inside a root.
  const up = d.exits.find((e) => e.to === 'elderwood1');
  S(!!up && hAt(up.tx, up.ty) === up.elev && up.elev === 8,
    `the Roothold door sits ON the tallest crown (exit elev ${up?.elev} vs terrain ${up && hAt(up.tx, up.ty)})`);
  //  (d) …and the reciprocal: the Roothold's BAKED down-exit must land on that same tile at that
  //      same layer. This is the pair that a re-bake can silently half-land, and it is what the
  //      player falls through if it is wrong.
  const ew1 = JSON.parse(readFileSync(new URL('../shared/levels/elderwood1.json', import.meta.url), 'utf8'));
  const down = (ew1.exits || []).find((e) => e.to === 'summithold');
  S(!!down, 'the BAKED Roothold carries a down-exit to the Summit Hold (npm run bake elderwood1 ran)');
  S(down && down.toTile.tx === up.tx && down.toTile.ty === up.ty && down.toElev === up.elev,
    `the baked Roothold door lands exactly on the Hold's crown door (${down?.toTile?.tx},${down?.toTile?.ty}@${down?.toElev})`);
  S(!((ew1.pois || {}).npcs || {}).oldmast, 'WP-3F: Old Mast is GONE from the baked Roothold (removed from the JSON, not just the generator)');
  S(!(ew1.pois || {}).den1 && !(ew1.pois || {}).forage, 'WP-3F: …and his den + pinned forage went with him');

  console.log(`  summithold: ${failures === before ? 'all WP-3B checks passed' : (failures - before) + ' failure(s)'}`);
}

// ---------------------------------------------------------------------------
// ACT III/IV §3.5: ROWAN, WARDEN OF THE CROSSING — the Stonebough forward camp.
//
// Same shape as the WP-3F pair above, and for the same reason. The Crossing is BAKED, so the
// generator alone proving anything is worth nothing: a placement that lives only in
// generateStonebough and never reached shared/levels/stonebough.json is invisible to every
// player, and the suite would still be green. So this pins BOTH ends, the way the Roothold's
// oldmast removal is pinned:
//   (a) the committed JSON carries her, which is the assertion that `npm run bake stonebough`
//       actually ran and was actually committed, and
//   (b) the zone the server BUILDS off that JSON really spawns an npc keyed `rowan` with her
//       NPC_DEFS entry attached, which is the assertion that the key resolves rather than
//       falling through sanitizeCustomNpc's unknown-key fallback.
// Her reachability is not re-derived here; test/zones.js's own top-level sweep walks
// pois.npcs.* from spawn for every zone and seed, and travelgates.mjs runs the strict version.
console.log('ACT IV §3.5: Rowan on the Stonebough Crossing (baked + built)');
{
  const before = failures;
  const R = (cond, label) => { if (!cond) { console.log(`  ✗ stonebough: ${label}`); failures++; } };

  const sb = JSON.parse(readFileSync(new URL('../shared/levels/stonebough.json', import.meta.url), 'utf8'));
  const poi = ((sb.pois || {}).npcs || {}).rowan;
  R(!!poi, 'the BAKED Crossing carries pois.npcs.rowan (npm run bake -- stonebough ran and was committed)');
  R(!!poi && poi.tx === 16 && poi.ty === 18,
    `she stands at (16,18), two tiles east of the catch deck's rim and off the centre line (got ${poi?.tx},${poi?.ty})`);
  // The two things the placement is FOR, restated as arithmetic so a future move has to answer
  // them: clear of the catch tile a faller lands on, and clear of both doors.
  const cat = (sb.pois || {}).catch;
  R(!!cat && !!poi && Math.abs(poi.tx - cat.tx) + Math.abs(poi.ty - cat.ty) >= 3,
    `she is at least three tiles clear of the catch tile at (${cat?.tx},${cat?.ty})`);
  const doors = (sb.exits || []).map((e) => `${e.tx},${e.ty}`);
  R(!!poi && !doors.includes(`${poi.tx},${poi.ty}`),
    `she does not stand on an exit tile (doors: ${doors.join(' ')})`);

  // (b) the BUILT zone. registerBakedLevel is what server/levels.js does at boot, so this is
  // the shipped path end to end: committed JSON -> BAKED registry -> buildOneZone -> npc list.
  clearBakedLevels();
  registerBakedLevel('stonebough', sb);
  const z = buildOneZone('stonebough', 810502026);
  const npc = (z.npcs || []).find((n) => n.key === 'rowan');
  R(!!npc, 'the built Crossing spawns an npc keyed `rowan`');
  R(!!npc && npc.def.name === 'Rowan' && npc.def.title === 'Warden of the Crossing',
    `…resolved from NPC_DEFS, not the unknown-key fallback (got ${JSON.stringify(npc?.def?.name)} / ${JSON.stringify(npc?.def?.title)})`);
  R(!!npc && npc.def.kind === 'quest', 'she is a quest giver, so Act IV can hang chapters 19 to 21 on her');
  R(!!npc && typeof npc.def.idle === 'string' && npc.def.idle.length > 0, 'she has an idle line to say');
  clearBakedLevels();

  console.log(`  stonebough: ${failures === before ? 'all Rowan checks passed' : (failures - before) + ' failure(s)'}`);
}

// ---------------------------------------------------------------------------
// Vista periscope zone list (surveyZones): must stay derived from ZONE_DEFS, not a
// hand-maintained id list that silently stops growing (that was the original bug —
// every zone shipped since the original 5 was invisible to the periscope browser).
console.log('periscope survey (surveyZones):');
{
  const P = (cond, label) => { if (!cond) { console.log(`  ✗ periscope: ${label}`); failures++; } };
  const HUB_IDS = ['drey', 'oakheart', 'roost'];
  // W12-B (atlas F2): the hub exclusion is RELATIVE now — surveyZones takes the zone the
  // periscope stands in. The Boughmarket's Vista sits twenty zones from the hub complex and
  // shares no door with it, so from THERE the whole complex must be reachable; from inside the
  // complex the neighbours stay implicit (they're one door away, which was always the point).
  const survey = surveyZones('boughmarket');
  const surveyedIds = survey.map((z) => z.id);
  const expected = Object.keys(ZONE_DEFS).filter((id) => id !== 'boughmarket' && id !== 'firsthollow');

  P(surveyedIds.length === expected.length && expected.every((id) => surveyedIds.includes(id)),
    `surveyZones covers every other non-tutorial ZONE_DEFS id (got ${surveyedIds.length}, expected ${expected.length}; missing: ${expected.filter((id) => !surveyedIds.includes(id)).join(',') || 'none'})`);
  for (const id of HUB_IDS) P(surveyedIds.includes(id), `hub zone '${id}' IS a periscope target from a non-adjacent Vista (atlas F2)`);
  P(!surveyedIds.includes('boughmarket'), 'the zone the periscope stands in is never its own target');
  P(!surveyedIds.includes('firsthollow'), "the tutorial nook 'firsthollow' is not a periscope target");
  P(!surveyedIds.some((id) => /^depths:/.test(id)), 'no Endless Depths landing/shard id ever appears in the survey');

  // …and the relative rule itself: standing in a hub hides that hub and the hubs it shares a
  // door with, and nothing else. (ZONE_EDGES: drey ⇄ oakheart, drey ⇄ roost; oakheart and the
  // roost are two doors apart.)
  const from = (id) => surveyZones(id).map((z) => z.id);
  const fromDrey = from('drey');
  for (const id of HUB_IDS) P(!fromDrey.includes(id), `standing in the Drey, hub '${id}' stays implicit (itself or one door away)`);
  // ZONE REORDER D2/D3: the Drey and the Cellar no longer share a ZONE_EDGES door, so `cellar`
  // stopped being a neighbour case and this label was claiming to demonstrate something it no
  // longer demonstrated. The assertion still PASSED, which is exactly why it needed fixing
  // rather than deleting. The meadow is a genuine Drey neighbour before and after; the cellar
  // becomes the explicit NON-neighbour control, which makes the rule sharper — only HUBS are
  // ever hidden, so a field zone is surveyed whether it is adjacent or not.
  P(fromDrey.includes('meadow'), 'adjacency hides only HUBS — the Drey still surveys its neighbouring Sunlit Meadow');
  P(fromDrey.includes('cellar'), 'a NON-neighbour field zone (the cellar, two doors away since D2) is surveyed too — only hubs are ever hidden');
  const fromOak = from('oakheart');
  P(!fromOak.includes('oakheart') && !fromOak.includes('drey'), 'the Heart of the Oak hides itself and the adjacent Drey');
  P(fromOak.includes('roost'), 'the Roost is two doors from the Oak, so it stays a target there');
  P(from('aerie').filter((id) => HUB_IDS.includes(id)).length === HUB_IDS.length, 'from deep content the whole hub complex is surveyable');
  // No vantage point (a caller that passes nothing) hides nothing but the tutorial nook.
  P(HUB_IDS.every((id) => surveyZones().map((z) => z.id).includes(id)), 'with no vantage point given, no hub is hidden');

  // Every surveyed zone must carry a REAL rumor line (not the "no word yet" fallback the
  // server uses defensively for a hypothetical future zone that ships without one).
  for (const z of survey) {
    P(typeof ZONE_RUMORS[z.id] === 'string' && ZONE_RUMORS[z.id].length > 0, `zone '${z.id}' has a real ZONE_RUMORS entry (not the fallback)`);
    P(z.rumor === ZONE_RUMORS[z.id], `zone '${z.id}' survey rumor matches ZONE_RUMORS`);
  }

  // Sorted sensibly — ascending by level band (the min level of each zone's range).
  const lvls = survey.map((z) => z.lvl?.[0] ?? 0);
  P(lvls.every((v, i) => i === 0 || lvls[i - 1] <= v), `survey is sorted by level band ascending (got: ${lvls.join(',')})`);

  console.log(`  surveyed ${surveyedIds.length} zones: ${surveyedIds.join(', ')}`);
  console.log(`  periscope: ${failures === 0 ? 'all checks passed' : failures + ' failure(s)'}`);
}

// --- authored spawn ANCHORS (pois.spawns) — buildOneZone consumption -----------------------
// The editor's "move an enemy = author its spawn" feature: buildOneZone consumes pois.spawns
// FIRST (enemies/nodes/chests at authored tiles) and scatters only the remainder. The training
// dummy is promoted to an anchor; zones without the entry fall back to the old hardcode.
{
  clearBakedLevels();
  console.log('authored spawn anchors (pois.spawns):');
  const WORLD_SEED = 810502026;
  const { worldToTile } = await import('../shared/dungeon.js');
  const ck = (cond, label) => { if (!cond) { console.log(`  ✗ spawn-anchor: ${label}`); failures++; } };

  // (1) The First Hollow's dummy is now an authored anchor, spawning at that exact tile.
  const fh = buildOneZone('firsthollow', WORLD_SEED);
  const fhSpawns = fh.dungeon.pois.spawns;
  ck(Array.isArray(fhSpawns) && fhSpawns.some((s) => s.type === 'dummy'), 'firsthollow authors its dummy as a pois.spawns anchor');
  const fhDummies = fh.enemies.filter((e) => e.type === 'dummy');
  ck(fhDummies.length === 1, `firsthollow spawns exactly one dummy (got ${fhDummies.length})`);
  if (fhDummies.length === 1) {
    const anchor = fhSpawns.find((s) => s.type === 'dummy');
    const t = worldToTile(fhDummies[0].x, fhDummies[0].z);
    ck(t.tx === anchor.tx && t.ty === anchor.ty, `firsthollow dummy spawns at its authored tile (${anchor.tx},${anchor.ty}) — got (${t.tx},${t.ty})`);
  }

  // (2) Old levels without the entry fall back to the hardcode (byte-compatible): drey keeps 3.
  const drey = buildOneZone('drey', WORLD_SEED);
  ck(!drey.dungeon.pois.spawns, 'drey carries no pois.spawns (uses the fallback)');
  ck(drey.enemies.filter((e) => e.type === 'dummy').length === 3, 'drey falls back to its 3 hardcoded training dummies');

  // (3) A synthetic zone: an authored enemy anchor spawns at its tile, and a mix-type anchor
  //     consumes one scatter slot (anchors first, scatter the remainder).
  const scatterBaseline = buildOneZone('meadow', WORLD_SEED).enemies.length; // control: static POPULATIONS
  const base = generateZone('meadow', WORLD_SEED);
  base.pois = base.pois || {};
  const at = { tx: base.spawn.tx + 20, ty: base.spawn.ty };
  base.pois.spawns = [{ id: 'e1', kind: 'enemy', type: 'fieldmouse', tx: at.tx, ty: at.ty }];
  registerBakedLevel('meadow', serializeDungeon(base));
  const anchored = buildOneZone('meadow', WORLD_SEED);
  const mouseAtAnchor = anchored.enemies.some((e) => { const t = worldToTile(e.x, e.z); return t.tx === at.tx && t.ty === at.ty && e.type === 'fieldmouse'; });
  ck(mouseAtAnchor, 'an authored fieldmouse anchor spawns a fieldmouse at its tile');
  ck(anchored.enemies.length === scatterBaseline, `a scatter-type anchor consumes one scatter slot (baseline ${scatterBaseline}, got ${anchored.enemies.length})`);
  clearBakedLevels();
  console.log(`  spawn anchors: ${failures === 0 ? 'all checks passed' : failures + ' failure(s)'}`);
}

// --- ONBOARDING PHASE 2 · THE TUTORIAL IS THE SAME GAME ON EVERY SEED -----------------------
// The determinism gate, and the reason Phase 2 exists at all. The First Hollow is played once
// per character, by a first-timer, and the audience for this build is small batches of friends.
// If the first kill, the berry patch or the starter chest move with the world seed, a ten-player
// sample is ten different games and the funnel counters (plan §9) measure noise — so every
// object on the required path is PINNED DATA, not `reachableFloorWorld(rand)`.
//
// This boots the zone across ten seeds and asserts the pinned objects land on identical tiles,
// which is the property that can silently rot: deleting a `pois.spawns` entry does not break a
// build, it just quietly hands the object back to the scatter loop. Two of the assertions below
// also encode WHY each tile was chosen — the mice must be OUTSIDE the safe bubble (or the hunt
// is unwinnable from the den) and the chest INSIDE it (or the first chest a player ever walks
// to can be contested by a mouse) — so a well-meaning nudge of a coordinate fails loudly.
{
  console.log('ONBOARDING P2: the First Hollow is identical on every seed:');
  const before = failures;
  const ck = (cond, label) => { if (!cond) { console.log(`  ✗ p2-determinism: ${label}`); failures++; } };
  const { worldToTile, inSafeBubble, tileToWorld: tileToWorldT } = await import('../shared/dungeon.js');
  const SEEDS = [810502026, 1, 7, 42, 999, 2026, 12345, 65535, 1234567, 2147483647];
  const key = (list) => list.map((e) => { const t = worldToTile(e.x, e.z); return `${t.tx},${t.ty}`; }).sort().join(' | ');

  // NOTE on method: "is this mouse the anchored one?" cannot be answered by tile alone — at seed
  // 65535 a SCATTERED mouse happens to land on (18,14) too, which is harmless in the game and
  // would be a false failure here. The property under test is OCCUPANCY: on every seed, a field
  // mouse stands on each authored tile. That is exactly what the player's first fight depends on,
  // and it stays true whatever the scatter loop does around it.
  let anchorKey = null, chestKey = null, forageKey = null, dummyKey = null;
  for (const seed of SEEDS) {
    const z = buildOneZone('firsthollow', seed);
    const mice = z.enemies.filter((e) => e.type === 'fieldmouse');
    const berries = z.nodes.filter((n) => n.type === 'berrybush');
    const dummies = z.enemies.filter((e) => e.type === 'dummy');
    const mouseTiles = new Set(mice.map((m) => { const t = worldToTile(m.x, m.z); return `${t.tx},${t.ty}`; }));
    const mouseAnchors = (z.dungeon.pois.spawns || []).filter((s) => s.type === 'fieldmouse');
    const ak0 = (list) => list.map((a) => `${a.tx},${a.ty}`).sort().join(' | ');
    const fk = key(berries);

    // TUTORIAL ONBOARDING §3: THREE anchors now. mouse2 (27,14) is authored for beat 4 (block),
    // whose signal needs something that actually swings at you — three scattered mice could not
    // promise one on the path. The scatter budget absorbs it (3 → 2), so `mice.length === 5` below
    // is the assertion that keeps the population honest.
    ck(mouseAnchors.length === 3, `seed ${seed}: the level authors three tutorial-mouse anchors (got ${mouseAnchors.length})`);
    ck(mouseAnchors.every((a) => mouseTiles.has(`${a.tx},${a.ty}`)),
      `seed ${seed}: a field mouse stands on EVERY authored anchor tile (${mouseAnchors.map((a) => `${a.tx},${a.ty}`).join(' ')})`);
    ck(z.chests.length === 1, `seed ${seed}: exactly one starter chest (got ${z.chests.length})`);
    ck(berries.length === 3, `seed ${seed}: three pinned berry bushes (got ${berries.length})`);
    ck(mice.length === 5, `seed ${seed}: anchoring did not change the mouse population — anchors consume the scatter budget (got ${mice.length})`);

    // TUTORIAL ONBOARDING §3 — the tiles themselves, not merely "the same on every seed". Both
    // sets are load-bearing for a specific beat, and a well-meant nudge should fail loudly here
    // rather than quietly lengthen the loop: the anchors ARE beats 3 and 4, and the berries are
    // beat 9, four paces from the counter beat 10 sells at (Tansy, (30,33)).
    ck(ak0(mouseAnchors) === '18,14 | 23,15 | 27,14', `seed ${seed}: the mouse anchors are the authored tiles (got ${ak0(mouseAnchors)})`);
    ck(fk === '28,32 | 31,34 | 33,32', `seed ${seed}: the berry patch is on the south-east bend by Tansy's barrow (got ${fk})`);
    const ak = mouseAnchors.map((a) => `${a.tx},${a.ty}`).sort().join(' | ');
    const chk = key(z.chests), dk = key(dummies);
    if (anchorKey === null) { anchorKey = ak; chestKey = chk; forageKey = fk; dummyKey = dk; }
    ck(ak === anchorKey, `seed ${seed}: the mouse anchors are the same tiles as every other seed (${ak} vs ${anchorKey})`);
    ck(chk === chestKey, `seed ${seed}: the starter chest is on the same tile as every other seed (${chk} vs ${chestKey})`);
    ck(fk === forageKey, `seed ${seed}: the berry patch is on the same tiles as every other seed (${fk} vs ${forageKey})`);
    ck(dk === dummyKey, `seed ${seed}: the practice dummy is on the same tile as every other seed (${dk} vs ${dummyKey})`);

    // WHY those tiles — the two rules the coordinates are load-bearing for.
    ck(mouseAnchors.every((a) => { const w = tileToWorldT(a.tx, a.ty); return !inSafeBubble(z.dungeon, z.def, w.x, w.z); }),
      `seed ${seed}: all three mouse anchors sit OUTSIDE the 10-tile safe bubble (WP-7 — a mouse inside it can never be fought)`);
    ck(z.chests.every((c) => inSafeBubble(z.dungeon, z.def, c.x, c.z)),
      `seed ${seed}: the starter chest sits INSIDE the bubble, in sight of the wake point`);
  }

  // …and the anchors are reachable on foot, not stranded scenery. Same BFS the CI gate above
  // runs, so "reachable" means what it means everywhere else.
  {
    const z = buildOneZone('firsthollow', 810502026);
    const seen = reachable(z.dungeon).seenTiles;
    const at = (x, zz) => { const t = worldToTile(x, zz); return !!seen[t.ty * z.dungeon.W + t.tx]; };
    ck(z.enemies.every((e) => at(e.x, e.z)), 'every anchored enemy stands on a tile the player can walk to');
    ck(z.chests.every((c) => at(c.x, c.z)), 'the starter chest stands on a tile the player can walk to');
    ck(z.nodes.every((n) => at(n.x, n.z)), 'every forage node stands on a tile the player can walk to');
    // TUTORIAL ONBOARDING §2.8/§3 — THE DOOR MOVED, so its tile and its reachability are pinned
    // here rather than left to the generic exit sweep. It sits by Burrnip's den now, not 32 tiles
    // east across the mouse field (where the researcher's wire bot died to those mice twice).
    ck(z.dungeon.pois.exit.tx === 8 && z.dungeon.pois.exit.ty === 13,
      `the exit sits at (8,13) off the guide's den (got ${z.dungeon.pois.exit.tx},${z.dungeon.pois.exit.ty})`);
    const exitW = tileToWorldT(8, 13);
    ck(at(exitW.x, exitW.z), 'the exit at (8,13) stands on a tile the player can walk to');
    // …and Tansy, the trade beat's counter, on the south-east bend.
    const tansy = z.dungeon.pois.npcs.tansy;
    ck(!!tansy && tansy.tx === 30 && tansy.ty === 33, 'Tansy keeps her barrow at (30,33) on the return leg');
    ck(z.npcs.every((n) => at(n.x, n.z)), 'every nook NPC stands on a tile the player can walk to');
  }
  console.log(`  p2 determinism: ${failures === before ? `all checks passed across ${SEEDS.length} seeds` : `${failures - before} failure(s)`}`);
}

console.log(failures === 0 ? 'ZONES PASS' : `ZONES FAIL (${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
