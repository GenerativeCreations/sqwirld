
import { register } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-stallhint-'));
register('./_threehook.mjs', import.meta.url);

const tab = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (tab.has(k) ? tab.get(k) : null),
  setItem: (k, v) => { tab.set(k, String(v)); },
  removeItem: (k) => { tab.delete(k); },
  key: (i) => [...tab.keys()][i] ?? null,
  get length() { return tab.size; },
};
// A document with no body: coach.js's renderer stays off (hasDom is false), but its focused clock
// can read `document.hidden`, which is the one piece of it this file needs to flip.
globalThis.document = { hidden: false };

const { createStallClock, questStallTarget, STALL_MS } = await import('../public/js/stall.js');
const coach = await import('../public/js/coach.js');
const { store, charState } = await import('../public/js/state.js');
const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
const quests = await import('../server/quests.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// ===========================================================================
console.log('STALL HINT 1: the clock');
{
  ok(STALL_MS === 60000, 'the limit is 60 s');
  const c = createStallClock();
  ok(c.tick(STALL_MS * 10) === false && !c.stalled, 'nothing watched: no amount of time stalls');
  c.observe('tutLook|0|0');
  for (let t = 0; t < 59; t++) c.tick(1000);
  ok(!c.stalled, '59 s of focused play: not yet');
  ok(c.tick(1000) === true && c.stalled, 'the 60th second fires, once');
  ok(c.tick(1000) === false && c.stalled, '…and never fires again on the same signature');
  ok(c.observe('tutLook|1|1') === true && !c.stalled && c.ms === 0, 'progress (a new signature) takes the stall down and restarts the clock');
  for (let t = 0; t < 120; t++) c.tick(1000, true);
  ok(!c.stalled && c.ms === 0, 'two minutes PAUSED add nothing');
  c.tick(30000); c.observe('tutLook|1|1'); c.tick(29999);
  ok(!c.stalled, 'the same signature observed again does NOT restart it (59.999 s so far)');
  c.tick(1);
  ok(c.stalled, '…so the next millisecond crosses');
  c.restart();
  ok(!c.stalled && c.ms === 0, 'restart() starts over on the same signature');
}

// ===========================================================================
console.log('\nSTALL HINT 2: the tutorial clock, through the real coach tick, and its pauses');
{
  store.me.name = 'Pausepaw';
  store.me.dead = false;
  const m = coach.state_;
  coach.syncQuests({ active: [{ id: 'tutLook', n: 0, need: 1 }] });
  ok(m.beat === 'tutLook' && m.card().id === 'look-drag', 'on beat 2, card 1');
  let now = 1000;
  coach.tick(now); // the first call only starts the clock
  const run = (ms, windowOpen = false) => { for (let t = 0; t < ms; t += 250) { now += 250; coach.tick(now, windowOpen); } };
  run(59000);
  ok(!m.stalled, '59 s of focused play: no hint yet');
  run(120000, true);
  ok(!m.stalled, 'two minutes with a WINDOW OPEN add nothing (reading a dialog is not being stuck)');
  document.hidden = true; run(120000); document.hidden = false;
  ok(!m.stalled, 'two minutes with the TAB HIDDEN add nothing');
  store.me.dead = true; run(120000); store.me.dead = false;
  ok(!m.stalled, 'two minutes DEAD add nothing');
  run(1000);
  ok(m.stalled, 'the 60th focused second puts the hint up');
  ok(m.card().id === 'look-drag' && m.index === 0, '…and moves nothing: the card is where it was');
  coach.note('cam');
  run(250);
  ok(!m.stalled, 'finishing the card is progress: the hint comes down');
  run(59000);
  coach.syncQuests({ active: [{ id: 'tutLook', n: 1, need: 1 }] });
  run(2000);
  ok(!m.stalled, "the server's count moving is progress too: 59 s on the card, then the look lands, and the clock restarts");
}

// ===========================================================================
console.log('\nSTALL HINT 3: Reset this step, through the real coach and the real server');
persistence.load();
buildZones(12345);
class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  last(type) { const a = this.msgs.filter((m) => m.t === type); return a[a.length - 1]; }
  clear() { this.msgs = []; }
  close() {}
}
async function spawn(name) {
  const auth = await persistence.authenticate(name, 'hunter2hunter2', { fur: 3 });
  const p = game.makeRuntimePlayer(auth.char);
  const sock = new FakeSock();
  S.players.set(p.id, p);
  S.sockets.set(p.id, sock);
  game.joinWorld(p);
  store.me.name = p.char.name;
  return { p, sock };
}
{
  const { p, sock } = await spawn('Resetpaw');
  const sent = [];
  // main.js's hook, with the socket replaced by the dispatcher's own call.
  coach.setHooks({ sendReset: (id) => { sent.push(id); p.lastQResetAt = 0; game.handleQuestReset(p, id); } });
  const sync = () => coach.syncQuests(sock.last('quests'));
  const step = (dx, dz) => { p.lastMoveAt = Date.now() - 600; game.handleMove(p, [p.x + dx, p.z + dz, 0, 1, 0, 0]); };
  sync();
  step(1.4, 0); step(-1.4, 0); step(0, 1.4); step(0, -1.4);
  sync();
  ok(coach.state_.beat === 'tutLook', 'beat 2');
  if (coach.wantsStep('look')) game.handleCoach(p, 'look');
  coach.note('cam');
  coach.note('zoom', { step: 0.3 });
  sync();
  ok(coach.state_.card().id === 'look-talk' && p.char.quests.active.tutLook.n === 1, 'on "Talk to Burrnip" with the look counted (1/1)');

  // Stuck here. The player presses Reset this step.
  ok(coach.resetStep() === true, 'Reset this step does something');
  ok(sent.length === 1 && sent[0] === 'tutLook', "…it asks the server to re-issue THIS beat ({t:'qreset', id:'tutLook'})");
  ok(coach.state_.card().id === 'look-drag' && coach.state_.index === 0, 'the beat is re-armed from its first card');
  ok(p.char.quests.active.tutLook.n === 0, 'the server re-issued the step as a fresh accept would: tutLook 0/1');
  ok(sock.last('quests')?.active?.find((a) => a.id === 'tutLook')?.n === 0, '…and sent the quests frame that says so');
  sync();
  ok(coach.state_.card().id === 'look-drag', 'the client agrees with it after the sync');
  ok(tab.get(`sqCoach_${p.char.name}_tutLook`) === '0', 'the saved cursor agrees too, so a reload lands on the same card');
  // …and the retry works cleanly from there.
  p.lastCoachAt = 0;
  if (coach.wantsStep('look')) game.handleCoach(p, 'look');
  coach.note('cam');
  sync();
  ok(p.char.quests.active.tutLook.n === 1 && coach.state_.card().id === 'look-zoom', 'the retry counts: the camera turn lands again, 1/1');

  // Held on the Accept card: the beat is DONE on the server, so there is nothing to zero.
  const guide = S.zones.get(p.zone).npcs.find((n) => n.key === 'burrnip');
  p.x = guide.x + 1; p.z = guide.z; p.elev = guide.elev || 0;
  ok(game.turnInQuest(p, 'tutLook', 'burrnip') === true, 'turned in at Burrnip');
  sync();
  ok(coach.state_.card().id === 'look-accept', 'held on "Take the job"');
  sent.length = 0;
  coach.resetStep();
  ok(coach.state_.card().id === 'look-accept', 'a reset there re-arms AT the Accept card: the beat before it is done');
  ok(sent[0] === 'tutLook' && p.char.quests.done.includes('tutLook') && !p.char.quests.active.tutLook,
    '…and the server, asked anyway, leaves a finished beat finished');
  game.qAccept(p, 'tutDummy');
  sync();
  ok(coach.state_.beat === 'tutDummy', 'and Accept still moves the chain on');
  quests.drillProgress(p, 'dummy');
  sync();
  ok(coach.state_.beat === 'tutHunt', '…and the dummy beat hands over to the mice on its own');

  // Mid-beat on a kill count: the reset zeroes it.
  p.char.quests.active.tutHunt.n = 1;
  game.handleQuestReset(p, 'tutHunt');
  ok(p.char.quests.active.tutHunt.n === 1, 'the server throttles resets to one per 2 s per player');
  p.lastQResetAt = 0;
  game.handleQuestReset(p, 'tutHunt');
  ok(p.char.quests.active.tutHunt.n === 0, 'an active beat mid-count is re-issued at 0/2');

  // The fence.
  p.lastQResetAt = 0;
  p.char.quests.active.side1 = { n: 3, def: { id: 'side1', name: 'Scraps', goal: { kind: 'kill', type: 'fieldmouse', n: 5 } } };
  game.handleQuestReset(p, 'side1');
  ok(p.char.quests.active.side1.n === 3, 'a quest that is not a tutorial beat is never touched (it has Abandon)');
  delete p.char.quests.active.side1;
  ok(quests.resetTutorialStep(p, 'tutTrade') === false && !p.char.quests.active.tutTrade,
    'a tutorial beat that is not active is never issued by a reset: it cannot skip ahead or re-offer');
  const doneBefore = p.char.quests.done.length;
  ok(quests.resetTutorialStep(p, 'tutMove') === false && p.char.quests.done.length === doneBefore && p.char.quests.done.includes('tutMove'),
    '…nor re-open or re-grant a finished one');
  p.dead = true; p.lastQResetAt = 0; p.char.quests.active.tutHunt.n = 1;
  game.handleQuestReset(p, 'tutHunt');
  ok(p.char.quests.active.tutHunt.n === 1, 'a dead player cannot reset');
  p.dead = false;
  const idx = fs.readFileSync('server/index.js', 'utf8');
  ok(/case 'qreset': game\.handleQuestReset\(p, String\(msg\.id \|\| ''\)\); break;/.test(idx), "the dispatcher routes {t:'qreset'} to the handler");
  const main = fs.readFileSync('public/js/main.js', 'utf8');
  ok(/sendReset: \(id\) => net\.netSend\(\{ t: 'qreset', id \}\)/.test(main), 'main.js sends it through the coach hook');
  coach.setHooks({ sendReset: null });
  S.players.delete(p.id); S.sockets.delete(p.id);
}

// ===========================================================================
console.log('\nSTALL HINT 4: outside the tutorial, the tracked quest points at Abandon');
{
  const T = coach.BEAT_ORDER;
  const board = { id: 'board_mice', n: 1, need: 5 };
  ok(questStallTarget([board], 'board_mice', T)?.id === 'board_mice', 'a tracked board job in progress is watched');
  ok(questStallTarget([board], 'board_mice', T)?.key === 'board_mice:1', '…and its count is the progress signature');
  ok(questStallTarget([{ id: 'tutHunt', n: 0, need: 2 }], 'tutHunt', T) === null, 'a tutorial beat is never watched here (it has the reset)');
  ok(questStallTarget([{ id: 'board_mice', n: 5, need: 5 }], 'board_mice', T) === null,
    'a quest whose count is met is never watched: it needs handing in, and abandoning it would be the worst advice');
  ok(questStallTarget([board], 'other', T) === null && questStallTarget([board], null, T) === null, 'nothing tracked, nothing watched');

  // Through the real coach tick: no tutorial beat on the strip, a board job tracked.
  const changes = [];
  coach.setHooks({ questStallChanged: (id) => changes.push(id) });
  store.me.name = 'Boardpaw';
  charState.quests = { active: [board] };
  coach.syncQuests(charState.quests);
  let now = 5_000_000;
  coach.tick(now); // the clock's own catch-up tick (capped at 1 s) lands before anything is tracked
  store.trackedQuestId = 'board_mice';
  const run = (ms, windowOpen = false) => { for (let t = 0; t < ms; t += 250) { now += 250; coach.tick(now, windowOpen); } };
  run(59000);
  ok(coach.stalledQuestId() === null, '59 s: not yet');
  run(300000, true);
  ok(coach.stalledQuestId() === null, 'five minutes with a window open add nothing');
  run(1000);
  ok(coach.stalledQuestId() === 'board_mice' && changes.at(-1) === 'board_mice', 'the 60th focused second marks it, and tells the tracker');
  ok(!coach.state_.card(), '…and there is no coach card in play: this is the tracker\'s line, not the reset');
  charState.quests = { active: [{ ...board, n: 2 }] };
  run(250);
  ok(coach.stalledQuestId() === null && changes.at(-1) === null, 'a kill is progress: the line comes down');
  run(60000);
  store.trackedQuestId = 'tutHunt';
  charState.quests = { active: [{ ...board, n: 2 }, { id: 'tutHunt', n: 0, need: 2 }] };
  run(250);
  ok(coach.stalledQuestId() === null, 'tracking a tutorial beat instead takes it down');
  coach.setHooks({ questStallChanged: null });

  const ui = fs.readFileSync('public/js/ui.js', 'utf8');
  const tracker = (ui.split('export function renderTracker()')[1] || '').split('\n}\n')[0];
  ok(/\+ \(quest\.id === stalledId \? TRACKER_STALL_LINE : ''\)/.test(tracker), 'renderTracker draws the line on the stalled row only');
  ok(/toggleWindow\('win-quests', renderQuests\)/.test(tracker), "…and its button opens the journal, where Abandon lives");
  ok(!/qabandon/.test(tracker), '…and never abandons anything itself');
  const journal = (ui.split('export function renderQuests()')[1] || '').split('\n}\n')[0];
  ok(/leaf-stall/.test(journal) && /is-stalled/.test(journal), 'the journal marks the stalled page beside its Abandon');
}

// ===========================================================================
console.log('\nSTALL HINT 5: the copy');
{
  const src = fs.readFileSync('public/js/coach.js', 'utf8');
  const line = (src.match(/const STALL_LINE = ([\s\S]*?);\n/) || [])[1] || '';
  ok(/Stuck\?/.test(line) && /Reset this step/.test(line), 'the coach line asks "Stuck?" and offers "Reset this step"');
  ok(!/\$\{/.test(line), 'nothing is interpolated into it');
  const ui = fs.readFileSync('public/js/ui.js', 'utf8');
  const tl = (ui.match(/const TRACKER_STALL_LINE = ([\s\S]*?);\n/) || [])[1] || '';
  ok(/Stuck\?/.test(tl) && /Open journal/.test(tl) && !/\$\{/.test(tl), 'the tracker line is static too');
  const all = [line, tl, 'Stuck? Abandon it here, then take it again where you found it.'].join(' ');
  ok(!/[—–]/.test(all), 'no em or en dashes in any of it');
  const css = fs.readFileSync('public/index.html', 'utf8');
  ok(/@media \(prefers-reduced-motion: reduce\) \{\s*#coach \.coach-stall, #tracker \.tq-stall \{ animation: none; \}/.test(css),
    'both lines drop their fade-in under prefers-reduced-motion');
}

console.log(failed ? `\nSTALL HINT FAIL (${failed})` : '\n✓ the stall hint: 60 focused seconds, a reset for the tutorial, the journal for everything else');
try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* best effort */ }
process.exit(failed ? 1 : 0);
