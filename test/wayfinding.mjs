// W12-A — WAYFINDING. Locks the seven zone-atlas §4 findings this bundle fixes, so the
// signage/graph regressions they describe can never silently return:
//   F3  the Endless Depths return burrow surfaces at DEPTHS_ENTRY_ZONE (not the Canopy)
//   F5  meadow1's breadcrumb points SOUTH (the Drey's meadow gate is the southern border)
//   F7  the Aerie's only exit says out loud that it does NOT pass the Scarp
//   F9  the Canopy's level band is closed ([12,16]), so the periscope survey + map dot
//       stop reading as endgame content
//   F10 the Stonebough Crossing carries its level, like every other Act-II seam
//   F11 the Glade / Bramblewood / Cellar meadow returns land on the gate you came in by
//   F14 SIDE_TEMPLATES posts real work above L33 (the Boughmarket board)
// Pure data — headless under Node, no server boot. Run: node test/wayfinding.mjs
import {
  generateZone, ZONE_DEFS, DEPTHS_ENTRY_ZONE, zoneDefOf, isFloor,
} from '../shared/dungeon.js';
import { MAIN_QUESTS, SIDE_TEMPLATES } from '../server/quests.js';
import { ENEMY_TYPES } from '../server/enemies.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log('  ✗ ' + msg); failures++; } };
const SEEDS = [12345, 999, 2026, 7, 42];
const exitTo = (d, to) => d.exits.find((e) => e.to === to);

// A committed baked level REPLACES the generator wholesale — generateZone returns the BAKED
// clone and skips the exit-wiring block entirely. So for a baked zone the label a player
// actually reads lives in shared/levels/<id>.json, NOT in the generator, and a generator-only
// signage edit never ships (W12-B's parity test warns on exactly this drift). Every label
// assertion below therefore checks BOTH layers and requires them to agree.
const LEVELS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'levels');
const BAKED_IDS = new Set(JSON.parse(readFileSync(join(LEVELS_DIR, 'index.json'), 'utf8')));
const bakedExitTo = (id, to) => (JSON.parse(readFileSync(join(LEVELS_DIR, `${id}.json`), 'utf8')).exits || []).find((e) => e.to === to);

// ── F3 — the Depths return burrow surfaces where you dived in ────────────────────────
// The landing generator runs BEFORE the baked-level lookup in generateZone (a depths id has
// no ZONE_DEFS entry and no shared/levels file), so this exit is ALWAYS generated — the fix
// reaches production with no re-bake.
console.log('F3 — Endless Depths return burrow:');
for (const seed of [810502026, 4242]) {
  for (const N of [1, 2, 7, 20, 31]) {
    const d = generateZone(`depths:${N}`, seed);
    const burrow = exitTo(d, DEPTHS_ENTRY_ZONE);
    ok(!!burrow, `depths:${N} (seed ${seed}) return burrow targets DEPTHS_ENTRY_ZONE ('${DEPTHS_ENTRY_ZONE}')`);
    ok(!exitTo(d, 'canopy'), `depths:${N} (seed ${seed}) no longer dumps divers in the Canopy`);
    if (burrow) {
      const surfaceName = zoneDefOf(DEPTHS_ENTRY_ZONE).name;
      ok(burrow.label.includes(surfaceName.replace(/^The /, '')),
        `depths:${N} burrow label is derived from zoneDefOf ('${burrow.label}' names ${surfaceName})`);
    }
  }
}

// ── F5 — chapter 1 points at the RIGHT border ────────────────────────────────────────
// The Drey's meadow gate is {cx, cy+28} — the SOUTHERN border (dungeon.js pois.meadowGate,
// "down at the southern border"); the northern gate is the Cellar's. ZONE_MAP_POS agrees.
console.log('F5 — meadow1 breadcrumb:');
{
  const q = MAIN_QUESTS.find((m) => m.id === 'meadow1');
  ok(!!q, 'meadow1 exists');
  ok(/south/i.test(q.text), `meadow1 text sends you SOUTH through the hedge (got: "${q.text}")`);
  ok(!/north/i.test(q.text), 'meadow1 text no longer says north (the north gate is the Cellar)');

  // WORD BUDGET. meadow1 is the last thing a new player reads before their first fight, so its
  // length is part of the onboarding funnel's "words before first mouse" number, not just taste.
  // The funnel measured 231 against a ~210 target and meadow1's 41 words were the only slack
  // left; it was cut to 22. Budgeted rather than pinned to an exact string, so the copy can still
  // be edited — it just cannot quietly grow back and re-break a number measured in another file.
  // Asserted on the CONTENT of the objective too, so a trim can never buy words by dropping the
  // thing the quest is about.
  const words = q.text.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length;
  ok(words <= 25, `meadow1 stays inside its onboarding word budget: ${words} words (<= 25)`);
  ok(/eight/i.test(q.text) && /mice/i.test(q.text), 'meadow1 still names the objective (eight field mice), not just the direction');
  ok(/report back|tell me|come back/i.test(q.text), 'meadow1 still points back at Old Burr for the turn-in');
  // ZONE REORDER D3 re-baseline. This asserted `meadowGate.ty > cellarGate.ty` against the
  // Drey's NORTH cellar tunnel, which is retired: `drey.pois.cellarGate` no longer exists, so
  // the old line would have thrown on `undefined.ty` rather than failing cleanly.
  //
  // The MEANING is preserved and is in fact stronger now. The point was never "north is the
  // cellar's" — it was "chapter 1 says SOUTH for a reason a reader can verify". After D3 the
  // Drey has exactly ONE field gate, the southern one, so there is no other direction the
  // breadcrumb could name. The hatch is asserted to be neither a field gate nor southern.
  const drey = generateZone('drey', SEEDS[0]);
  const meadowGate = drey.pois.meadowGate;
  const fieldExits = drey.exits.filter((e) => e.to === 'meadow');
  ok(fieldExits.length === 1, `(precondition) the Drey has exactly ONE field gate (got ${fieldExits.length})`);
  ok(!drey.pois.cellarGate, '(precondition) the Drey no longer carries a cellarGate tunnel — D3 retired it');
  const hatch = drey.pois.cellarHatch;
  ok(!!hatch, "(precondition) the Drey carries the cellar HATCH poi instead");
  ok(!!hatch && meadowGate.ty > hatch.ty,
    `the Drey's only field gate (ty ${meadowGate.ty}) is SOUTH of the cellar hatch (ty ${hatch && hatch.ty}) — so "south" is the only way out to a field`);
}

// ── F7 — the Aerie exit is honest about skipping the Scarp ───────────────────────────
console.log('F7 — Aerie exit label:');
for (const seed of SEEDS) {
  const d = generateZone('aerie', seed);
  const out = exitTo(d, 'stonebough');
  ok(!!out, `aerie (seed ${seed}) still exits to the Crossing`);
  ok(!!out && /scarp/i.test(out.label),
    `aerie exit label names the Scarp it skips (got: "${out && out.label}")`);
  ok(!d.exits.some((e) => e.to === 'scarp'), '(precondition) there is still no direct Aerie→Scarp ledge');
}
{
  // aerie IS baked, so this file — not the generator — is what players read.
  ok(BAKED_IDS.has('aerie'), '(precondition) aerie ships a baked level, so its label must be fixed there too');
  const baked = bakedExitTo('aerie', 'stonebough');
  ok(!!baked, 'baked aerie.json still carries the Crossing exit');
  ok(!!baked && /scarp/i.test(baked.label), `baked aerie.json label names the Scarp (got: "${baked && baked.label}")`);
  ok(!!baked && baked.label === exitTo(generateZone('aerie', SEEDS[0]), 'stonebough').label,
    'baked aerie.json and the generator agree on the Crossing exit label (no drift)');
  // The SCARP's own descent is a DIFFERENT exit and legitimately keeps the plain label —
  // it really does go straight down to the Crossing and skips nothing. Guard it against a
  // careless bulk find-and-replace of the old string.
  const scarpOut = bakedExitTo('scarp', 'stonebough');
  ok(!!scarpOut && !/skips/i.test(scarpOut.label),
    `baked scarp.json keeps its own plain descent label (got: "${scarpOut && scarpOut.label}")`);
}

// ── F9 — the Canopy stops over-promising ─────────────────────────────────────────────
console.log('F9 — Canopy level band:');
{
  const lv = ZONE_DEFS.canopy.level;
  ok(lv[1] === 16, `canopy band closes at 16 (got [${lv.join(',')}])`);
  ok(lv[1] < ZONE_DEFS.hollowdeep.level[1],
    `canopy's ceiling (${lv[1]}) sits below Act II's first zone's (hollowdeep ${ZONE_DEFS.hollowdeep.level[1]}) — it reads as the L15 leaf it is, not endgame`);
  ok(lv[1] - lv[0] <= (ZONE_DEFS.roots.level[1] - ZONE_DEFS.roots.level[0]) + 1,
    `canopy's band width (${lv[1] - lv[0]}) is in line with its neighbour roots (${ZONE_DEFS.roots.level[1] - ZONE_DEFS.roots.level[0]})`);
  // No other FIELD zone carries the open-ended 99 ceiling (only the safe towns do).
  const openEnded = Object.entries(ZONE_DEFS).filter(([, def]) => !def.safe && def.level[1] === 99).map(([id]) => id);
  ok(openEnded.length === 0, `no unsafe zone keeps an open-ended [.,99] band (offenders: ${openEnded.join(', ') || 'none'})`);
}

// ── F10 — every difficulty seam carries its level ────────────────────────────────────
console.log('F10 — Stonebough Crossing signage:');
for (const seed of SEEDS) {
  const d = generateZone('elderwood4', seed);
  const cross = exitTo(d, 'stonebough');
  ok(!!cross, `elderwood4 (seed ${seed}) exits onto the Crossing`);
  ok(!!cross && /L40\+/.test(cross.label),
    `the Crossing exit carries its level like every other seam (got: "${cross && cross.label}")`);
}
{
  // The seam label lives on ELDERWOOD4's exit (Crownreach is the source; stonebough is the
  // destination and carries no such label) — and elderwood4 is baked, so fix it there too.
  ok(BAKED_IDS.has('elderwood4'), '(precondition) elderwood4 ships a baked level, so its label must be fixed there too');
  const baked = bakedExitTo('elderwood4', 'stonebough');
  ok(!!baked, 'baked elderwood4.json still carries the Crossing exit');
  ok(!!baked && /L40\+/.test(baked.label), `baked elderwood4.json label carries L40+ (got: "${baked && baked.label}")`);
  ok(!!baked && baked.label === exitTo(generateZone('elderwood4', SEEDS[0]), 'stonebough').label,
    'baked elderwood4.json and the generator agree on the Crossing exit label (no drift)');
}

// ── F11 — asymmetric returns land on the gate you used ───────────────────────────────
// The meadow's gate POIs are seed-independent constants (generateMeadow), so the returning
// zone can address them directly. Assert the toTile matches the live meadow AND is floor.
console.log('F11 — meadow return gates:');
for (const seed of SEEDS) {
  const meadow = generateZone('meadow', seed);
  const pairs = [
    ['glade', meadow.pois.gladeGate, 'northern gladeGate'],
    ['bramblewood', meadow.pois.briarGate, 'southern briarGate'],
  ];
  for (const [zoneId, gate, name] of pairs) {
    const d = generateZone(zoneId, seed);
    const back = exitTo(d, 'meadow');
    ok(!!back, `${zoneId} (seed ${seed}) has a meadow return`);
    ok(!!back && !!back.toTile, `${zoneId} return carries a toTile (else travel() drops you at the meadow spawn)`);
    if (back && back.toTile) {
      ok(back.toTile.tx === gate.tx && back.toTile.ty === gate.ty,
        `${zoneId} returns to the ${name} (${gate.tx},${gate.ty}) — got (${back.toTile.tx},${back.toTile.ty})`);
      ok(isFloor(meadow, back.toTile.tx, back.toTile.ty),
        `${zoneId}'s arrival tile is floor in the live meadow (seed ${seed})`);
      ok(!(back.toTile.tx === meadow.spawn.tx && back.toTile.ty === meadow.spawn.ty),
        `${zoneId} no longer teleports you to the meadow's western Drey gate`);
    }
  }
}

// ── F14 — the Boughmarket board posts work worth a master's time ─────────────────────
console.log('F14 — side jobs above L33:');
{
  const zones = new Set(SIDE_TEMPLATES.filter((t) => t.kind === 'deliverzone').map((t) => t.zone));
  for (const z of ['elderwood1', 'elderwood3', 'elderwood5', 'stonebough']) {
    ok(zones.has(z), `SIDE_TEMPLATES posts a supply run to ${ZONE_DEFS[z].name} (${z})`);
  }
  const culls = new Set(SIDE_TEMPLATES.filter((t) => t.kind === 'kill').map((t) => t.type));
  for (const t of ['coilrun', 'peckwarden', 'condor']) {
    ok(culls.has(t), `SIDE_TEMPLATES posts a cull for ${t} (the Elderwood/Spur fodder)`);
  }
  // Every template must resolve — questTitle/questText dereference these tables directly.
  for (const t of SIDE_TEMPLATES) {
    if (t.kind === 'kill') ok(!!ENEMY_TYPES[t.type], `cull template type '${t.type}' exists in ENEMY_TYPES`);
    if (t.kind === 'deliverzone') ok(!!ZONE_DEFS[t.zone], `deliverzone template zone '${t.zone}' exists in ZONE_DEFS`);
    ok(Number.isFinite(t.xp) && Number.isFinite(t.acorns) && t.xp > 0 && t.acorns > 0,
      `template ${t.kind}:${t.type || t.zone || t.base || t.npc} pays finite xp/acorns`);
  }
  // The reward curve must actually rise: the new L33+ jobs out-pay the Sunless Root tier.
  const sunless = SIDE_TEMPLATES.find((t) => t.kind === 'deliverzone' && t.zone === 'sunlessroot');
  const spur = SIDE_TEMPLATES.find((t) => t.kind === 'deliverzone' && t.zone === 'stonebough');
  ok(!!sunless && !!spur && spur.xp > sunless.xp,
    `the Spur supply run out-pays the Sunless Root one (${spur && spur.xp} > ${sunless && sunless.xp})`);
}

console.log(failures ? `\nWAYFINDING (W12-A) FAIL (${failures})` : '\n✓ wayfinding (W12-A · atlas F3/F5/F7/F9/F10/F11/F14) — all checks pass');
process.exit(failures ? 1 : 0);
