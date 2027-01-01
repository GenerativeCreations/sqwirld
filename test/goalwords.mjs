import * as Q from '../server/quests.js';
import { goalLine, goalWords, MAT_FROM } from '../public/js/goalwords.js';
import { ZONE_DEFS } from '../shared/dungeon.js';
import { BASES, isLarderMaterial } from '../shared/items.js';
import { ENEMY_TYPES } from '../server/enemies.js';
let fail = 0; const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } };
const names = { enemy: (t) => ENEMY_TYPES[t]?.name, zone: (z) => ZONE_DEFS[z]?.name, item: (b) => BASES[b]?.name };
let seen = 0;
// the story, the lessons, the drills, the trades and every job the board can post
const all = [...Q.MAIN_QUESTS, Q.SEEK_ELDER, ...Q.TUTORIAL_QUESTS, ...Object.values(Q.DRILL_QUESTS).flat(), ...Q.MASTERY_QUESTS, ...Q.TREE_QUESTS, ...Q.SIDE_TEMPLATES];
for (const d of all) {
  const goal = d.goal || d;
  const q = { id: d.id, name: d.name, goal, kind: goal.kind, n: 0, need: goal.n ?? 1 }; seen++;
  const w = goalWords(q, names), line = goalLine(q, names);
  ok(w, `${d.id || 'job'} (${goal.kind} ${goal.sig || goal.type || goal.base || goal.zone || ''}) has no words`);
  ok(line.length <= 46, `${d.id}: "${line}" is too long for the tracker`);
  ok(!/undefined|NaN|\bdrag\b|\bhover\b|\u2014/.test(line), `${d.id}: "${line}"`);
  if (q.need > 1) ok(line.endsWith(`0/${q.need}`), `${d.id}: "${line}" lost its count`);
}
ok(seen === all.length && seen > 80, `only ${seen} quests were read`);
const move = { goal: { kind: 'drill', sig: 'move' }, kind: 'drill', n: 1, need: 4 };
ok(goalLine(move, names) === 'Walk each way 1/4', goalLine(move, names));
ok(goalLine({ goal: { kind: 'later' }, kind: 'later', n: 2, need: 5 }, names) === '2/5', 'a goal with no words keeps its number');
ok(goalLine({ goal: { kind: 'kill', type: 'nobody' }, kind: 'kill', n: 0, need: 3 }, { enemy: (t) => t }) === '0/3', 'a raw id is never shown');
for (const [b, s] of Object.entries(MAT_FROM)) for (const t of s.types) ok(BASES[b] && ENEMY_TYPES[t]?.drops.some((d) => d.base === b), `${t} does not drop ${b}`);
for (const b of Object.keys(BASES).filter(isLarderMaterial)) ok(MAT_FROM[b], `${b}: its jar does not say where it comes from`);
if (fail) { console.log(`goalwords: ${fail} FAILED`); process.exit(1); }
console.log(`goalwords: ok (${seen} quests)`);
