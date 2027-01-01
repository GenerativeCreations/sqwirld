import { register } from 'node:module';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
register('./_threehook.mjs', import.meta.url);
const { CLOSING, GREETING, greetingFor, closingFor } = await import('../shared/storytalk.js');
const { MAIN_QUESTS } = await import('../server/quests.js');
const { NPC_DEFS: NPCS } = await import('../server/npcs.js');
const { beaconFor, CROWN_CHAPTER } = await import('../public/js/storyfires.js');
const { PAGES, STAGE, ELDERS, SEAT, LAST_CHAPTER, castPlan } = await import('../public/js/finale.js');
const { generateZone, isFloor, tileToWorld, worldToTile, layersAt } = await import('../shared/dungeon.js');
let n = 0; const ok = (what, v) => { assert.ok(v, what); n++; };

ok('the story still has the chapters the ending counts', MAIN_QUESTS.length === LAST_CHAPTER);
for (const q of MAIN_QUESTS) ok(`chapter ${q.chapter} (${q.id}) has a closing line`, typeof closingFor(q.id) === 'string' && closingFor(q.id).length > 20);
ok('no closing line is left over from a chapter that is gone', Object.keys(CLOSING).every((id) => MAIN_QUESTS.some((q) => q.id === id)));
ok('a side quest, a stranger and an inherited name have none', !closingFor('nope') && !closingFor('constructor') && greetingFor('constructor', 9, 'hi') === 'hi' && greetingFor('nobody', 9, 'hi') === 'hi');
for (const [who, rows] of Object.entries(GREETING)) {
  ok(`${who} is somebody`, !!NPCS[who]);
  ok(`${who}'s lines are in story order`, rows.every((r, i) => !i || r[0] > rows[i - 1][0]));
  ok(`${who} has the old line until the first is reached`, rows[0][0] === 0 || greetingFor(who, 0, 'old') === 'old');
  for (const [at, line] of rows) ok(`${who} says the line for chapter ${at}`, greetingFor(who, at, 'old') === line && greetingFor(who, at + 0, 'old') === line);
  ok(`${who}'s last word stays the last word`, greetingFor(who, 99, 'old') === rows[rows.length - 1][1]);
}
const words = [...Object.values(CLOSING), ...Object.values(GREETING).flat().map((r) => r[1]), ...PAGES.map((p) => p.text)];
ok('no em dashes in anything a player reads', words.every((w) => !/[\u2013\u2014]/.test(w)));

// the beacons: cold until your own story lights them
const crown = generateZone('elderwood5', 1), npc = [{ key: 'beacon', x: 1, y: 2, z: 3 }];
ok('the crown has its beacon', !!crown.pois.beacon);
ok('the crown is cold before its chapter closes', beaconFor('elderwood5', crown, [], { chapter: CROWN_CHAPTER - 1 }) === null);
ok('and burns after it', beaconFor('elderwood5', crown, [], { chapter: CROWN_CHAPTER })?.h > 3);
ok('the Hold\'s beacon is cold for someone who has not climbed', beaconFor('summithold', crown, npc, { chapter: 3 }) === null);
ok('and answers once they have', beaconFor('summithold', crown, npc, { chapter: 3, summited: true })?.x === 1);

// the ending
const d = generateZone(STAGE.zone, 1), c = tileToWorld(STAGE.tx, STAGE.ty), cast = castPlan();
ok('the three who sent you are at the fire', ['oldburr', 'oldmast', 'rowan'].every((w) => cast.some((p) => p.who === w)));
for (const w of Object.keys(ELDERS)) assert.deepEqual(ELDERS[w], NPCS[w].look, `${w} is dressed as the server dresses them`), n++;
ok('the town turned out', cast.length >= 24 && cast.length <= 48);
const spots = [...cast.map((p) => [p.a, p.r]), SEAT];
const xy = spots.map(([a, r]) => [c.x + Math.sin(a) * r, c.z + Math.cos(a) * r]);
ok('everyone stands on the green, on the ground', xy.every(([x, z]) => { const t = worldToTile(x, z); return isFloor(d, t.tx, t.ty) && (layersAt(d, t.tx, t.ty)[0] || 0) < 0.3; }));
ok('nobody stands in anybody', xy.every((p, i) => xy.every((q, j) => i >= j || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.85)));
ok('nobody stands in the lens', PAGES.every((P) => [P.a, P.b].every(([a, r, h]) => h > 2.4 || xy.every(([x, z]) => Math.hypot(x - c.x - Math.sin(a) * r, z - c.z - Math.cos(a) * r) > 0.9))));
ok('every page is up long enough to read', PAGES.every((P) => P.s >= P.text.split(' ').length / 3.2));
const ui = readFileSync(new URL('../public/js/ui.js', import.meta.url), 'utf8');
ok('Burr can send you out again', /Go out to the fire/.test(ui) && /askForEnding/.test(ui));
console.log(`storytalk: ${n} checks passed`);
