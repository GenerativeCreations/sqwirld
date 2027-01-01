
import fs from 'node:fs';
import { register } from 'node:module';

// titlecard.js is a BROWSER module (it imports '/shared/acts.js' root-absolute, and reaches
// state.js and coach.js which reach three). The same hook test/coach.mjs uses maps those onto
// the repo, so what is under test is the exact file that ships.
register('./_threehook.mjs', import.meta.url);
const tc = await import('../public/js/titlecard.js');
const acts = await import('../shared/acts.js');
const { MAIN_QUESTS } = await import('../server/quests.js');

const { ACTS, actForChapter, actByNumber, reachedChapter, roman } = acts;
const { createActGate, canShow, actFromSearch, latchKey, TIMING, TOTAL_MS, CHAPTER_CARDS } = tc;

const DASH = '—'; // EM DASH, never written literally below so this file cannot trip itself
let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// The gate's persistence seam, in memory. Same two calls localStorage answers in the browser.
function memGate() {
  const seen = new Set();
  const g = createActGate({
    seen: (n, a) => seen.has(`${n}/${a}`),
    latch: (n, a) => seen.add(`${n}/${a}`),
  });
  g.seen_ = seen;
  return g;
}
// The world as `canShow` wants it, in the state a player spends almost all of their time in.
const PLAYING = { live: false, titleScreen: false, joined: true, dead: false, coachCard: false };
const q = (chapter) => ({ chapter, active: [], done: 0, chapters: MAIN_QUESTS.length });

// ===========================================================================
// 1 · THE ACT TABLE COVERS THE CHAPTER LINE, EXACTLY ONCE EACH
// ===========================================================================
console.log('TITLECARD 1 — the act table vs. the chapters it partitions');
{
  ok(ACTS.length >= 1, `the table has acts (${ACTS.length})`);
  ok(ACTS.every((a, i) => a.n === i + 1), 'act numbers are 1..N in order, so ACTS[i].n is never a surprise');

  const bounds = ACTS.map((a) => a.firstChapter);
  ok(bounds.every((b, i) => i === 0 || b > bounds[i - 1]),
    'firstChapter is STRICTLY ascending — actForChapter walks the rows in order and a tie would hide an act');
  ok(new Set(bounds).size === bounds.length, 'no two acts start on the same chapter');
  ok(bounds[0] === 1, 'act I starts at chapter 1 — no chapter of the main line is outside the acts');

  // THE COVERAGE CLAIM, run against the REAL chapter list rather than a copy of it: whatever
  // MAIN_QUESTS holds today, every one of its chapters lands in exactly one act.
  const chapters = MAIN_QUESTS.map((m) => m.chapter);
  ok(chapters.every((c, i) => c === i + 1),
    `MAIN_QUESTS' own invariant still holds (chapter === index + 1), so these numbers mean what the table thinks (${chapters.length} chapters)`);
  const tally = new Map(ACTS.map((a) => [a.n, 0]));
  let unmapped = 0;
  for (const c of chapters) {
    const a = actForChapter(c);
    if (!a) { unmapped++; continue; }
    tally.set(a.n, tally.get(a.n) + 1);
  }
  ok(unmapped === 0, `every chapter maps to an act (${unmapped} unmapped)`);
  const counted = [...tally.values()].reduce((s, n) => s + n, 0);
  ok(counted === chapters.length,
    `…and to exactly ONE act — the counts sum to the chapter list (${counted} of ${chapters.length})`);
  for (const [n, count] of tally) {
    const a = actByNumber(n);
    console.log(`      act ${n} '${a.name}' — from chapter ${a.firstChapter}: ${count} chapter(s)`);
  }
  // Every act owns chapters now: the fold gave act III the Elderwood beats (13-17) and Act IV gave
  // 18-21 to the Spur, so nothing in the table is empty. The rule is kept as written rather than
  // tightened to "none may be empty", because a future act may legitimately be declared one
  // chapter before its first chapter is authored. Only a MIDDLE act with none is a hole.
  const empties = [...tally.entries()].filter(([, c]) => c === 0).map(([n]) => n);
  ok(empties.every((n) => n === ACTS[ACTS.length - 1].n),
    `no act in the MIDDLE of the line is empty (empty: ${empties.length ? empties.join(',') : 'none'})`);

  // Chapter 0 is "nothing completed yet", not a chapter. It must not resolve to an act, or a
  // fresh character would be inside act I before they had been handed anything.
  ok(actForChapter(0) === null, 'chapter 0 belongs to no act — it is the absence of a chapter');
  ok(actForChapter('nonsense') === null && actForChapter(undefined) === null,
    'and junk resolves to no act rather than throwing — this number comes off the wire');
}

// ===========================================================================
// 2 · THE BOUNDARIES ARE THE ONES THE CODEBASE STATES
// ===========================================================================
// shared/acts.js claims to have DERIVED its numbers rather than picked them. These assertions
// are that claim, executable: if the story worker re-numbers the chapters, whichever chapter
// carries these ids moves with them and the table has to follow.
console.log('\nTITLECARD 2 — the derivation, held to the files it was derived from');
{
  const byId = (id) => MAIN_QUESTS.find((m) => m.id === id);
  const descent = byId('main8');       // "Into the Deep" — the rotgrub chapter, "Go down, young one"
  ok(!!descent, "main8 ('Into the Deep') is still in the chapter line");
  const actOfDescent = actForChapter(descent.chapter);
  ok(actOfDescent && actOfDescent.firstChapter === descent.chapter,
    `Act ${actOfDescent?.n} STARTS on the descent chapter (main8 = chapter ${descent.chapter}) — the boundary enemies.js's "Act II" tag on the Hollow Deep points at`);

  const canopy = byId('main7');        // "The Moon-Owl" — above the clouds, the last of act I
  ok(canopy && actForChapter(canopy.chapter).n === actOfDescent.n - 1,
    'the Moon-Owl (main7) is the act BEFORE it — the High Canopy carries no Act tag in enemies.js and is not the descent');

  const finale = byId('main10');       // "The Heartrot" — the Act II finale
  ok(finale && actForChapter(finale.chapter).n === actOfDescent.n,
    'the Heartrot (main10) closes that same act');
  ok(actForChapter(reachedChapter(q(finale.chapter))).n === actOfDescent.n + 1,
    'and COMPLETING it crosses into the next act — reachedChapter is last-completed + 1, which is the whole Elderwood boundary');

  // The Hollow Deep's own Act tag, read out of the file, so this is not a memory of a comment.
  const enemiesSrc = fs.readFileSync('server/enemies.js', 'utf8');
  ok(/The Hollow Deep \(Act II/.test(enemiesSrc),
    "server/enemies.js still tags the Hollow Deep block 'Act II' — the source of the boundary above");
}

// ===========================================================================
// 3 · ROMAN NUMERALS — the card cannot print a number it cannot spell
// ===========================================================================
console.log('\nTITLECARD 3 — numerals');
{
  const cases = [[1, 'I'], [2, 'II'], [3, 'III'], [4, 'IV'], [5, 'V'], [9, 'IX'], [10, 'X'], [12, 'XII'], [14, 'XIV']];
  for (const [n, want] of cases) ok(roman(n) === want, `roman(${n}) === '${want}'`);
  ok(ACTS.every((a) => roman(a.n).length > 0), 'every act in the table spells');
  ok(MAIN_QUESTS.every((m) => roman(m.chapter).length > 0), 'every chapter spells too — the chapter card can print any of them');
  ok(roman(0) === '' && roman(-3) === '' && roman(NaN) === '' && roman('x') === '',
    'and a number outside the range is an empty string, never a throw or a hang');
}

// ===========================================================================
// 4 · ONCE PER ACT, PER CHARACTER
// ===========================================================================
console.log('\nTITLECARD 4 — the trigger fires once per act per character');
{
  const g = memGate();
  g.prime('Nutkin', q(0));                       // brand new: nothing to prime
  ok(g.seen_.size === 0, 'a fresh character has no act latched — act I is still ahead of them');
  ok(g.sync('Nutkin', q(0))?.n === 1, 'their first quest sync queues ACT I');
  ok(g.take(PLAYING)?.n === 1, '…and it paints');

  let extra = 0;
  for (let i = 0; i < 20; i++) if (g.sync('Nutkin', q(0))) extra++;
  ok(extra === 0, 'twenty more syncs at the same chapter queue NOTHING — the latch, not a debounce');
  ok(g.take(PLAYING) === null, 'and nothing is left waiting to paint');

  // Walk them up the chapter line one turn-in at a time. Exactly one card per boundary.
  const fired = [];
  for (const m of MAIN_QUESTS) {
    const a = g.sync('Nutkin', q(m.chapter));
    if (a) { fired.push([m.chapter, a.n]); ok(!!g.take(PLAYING), `act ${a.n} paints on completing chapter ${m.chapter}`); }
  }
  const expected = ACTS.filter((a) => a.firstChapter > 1).map((a) => a.n);
  ok(fired.map(([, n]) => n).join() === expected.join(),
    `walking the whole chapter line fires each remaining act exactly once, in order (${fired.map(([c, n]) => `ch${c}->act${n}`).join(' ') || 'none'})`);

  // A SECOND CHARACTER on the same device is a different story, and gets their own cards.
  ok(g.sync('Hazel', q(0))?.n === 1, 'a second character on the same device gets their own ACT I');
  ok(latchKey('Nutkin', 2) !== latchKey('Hazel', 2), 'the latch key is per character, not per device');
  ok(latchKey('Nutkin', 2) === 'sqAct_Nutkin_2', 'and its shape is the coach one-shot shape, sqAct_<name>_<act>');
}

// ===========================================================================
// 5 · THE PRIME — a returning veteran is not ambushed
// ===========================================================================
console.log('\nTITLECARD 5 — logging in mid-story shows nothing for an act you already cleared');
{
  const last = ACTS[ACTS.length - 1];
  const mid = ACTS.length > 1 ? ACTS[1] : ACTS[0];

  // Deep in the story, and NOT parked on a boundary: everything behind them is marked seen.
  // (A character parked exactly ON a boundary is the case three blocks down, and it is the one
  // case where a login SHOULD produce a card, so it is deliberately excluded here.)
  const boundary = new Set(ACTS.map((a) => a.firstChapter));
  const deep = Math.max(...MAIN_QUESTS.map((m) => m.chapter).filter((c) => !boundary.has(reachedChapter(q(c)))));
  const vet = memGate();
  vet.prime('Burr', q(deep));
  ok(vet.sync('Burr', q(deep)) === null,
    `a character who logs in having completed chapter ${deep} is shown nothing`);
  ok(vet.take(PLAYING) === null, '…and nothing is queued behind it either');

  // …and the boundary case it excludes, stated so the exclusion is not mistaken for a gap: the
  // chapter that ENTERS the last act is the one whose completion owes that act's card.
  //
  // ACT IV moved which chapter that is, and the move is the whole point of the act. This used to
  // read "finishing the LAST chapter is the crossing into the last act", which was true only
  // because the last act owned no chapters at all: the Elderwood was a giver chain, so act IV began
  // one past the end of the line and its card was the chapter line running out. Chapters 18-21 gave
  // the last act a body, so the entering chapter is `firstChapter - 1` and the last chapter is now
  // the END of the story rather than the door into it. Derived from the table either way, so
  // filling in a future act moves this line for free.
  const entering = last.firstChapter - 1;
  const crown = memGate();
  crown.prime('Burr', q(entering));
  ok(crown.sync('Burr', q(entering))?.n === last.n,
    `completing chapter ${entering} crosses into act ${last.n}, the last one, and IS owed a card`);

  // Halfway: the acts behind them are silent, the one ahead still works.
  const half = memGate();
  half.prime('Sprig', q(mid.firstChapter));      // they are INSIDE mid, one chapter past its start
  ok(half.sync('Sprig', q(mid.firstChapter)) === null, `logging in inside act ${mid.n} shows nothing`);
  const nextAct = ACTS.find((a) => a.firstChapter > mid.firstChapter);
  if (nextAct) {
    ok(half.sync('Sprig', q(nextAct.firstChapter - 1))?.n === nextAct.n,
      `…but the NEXT boundary still fires when they reach it (act ${nextAct.n})`);
  }

  // The exact-boundary case, stated so nobody "fixes" it later: a player who logged out having
  // just finished the chapter before an act starts has crossed the boundary and never saw the
  // card. They get it once, at the top of the session they are about to spend in that act.
  const edge = memGate();
  edge.prime('Acorn', q(mid.firstChapter - 1));
  ok(edge.sync('Acorn', q(mid.firstChapter - 1))?.n === mid.n,
    `a player who logs in having just crossed INTO act ${mid.n} gets the card once, on arrival`);
  // ACT IV: every act in the table now OWNS chapters, the last one included. Before chapters 18-21
  // this asserted the opposite (the last act started past the end of the chapter line, because the
  // Elderwood was a giver chain and nothing above it was written at all), and that hole is exactly
  // what Act IV closed: the story runs to the end of the line rather than off it.
  ok(MAIN_QUESTS.some((m) => m.chapter >= last.firstChapter),
    `the last act owns chapters of its own (from ${last.firstChapter} up), so the chapter line no longer runs out before the acts do`);
}

// ===========================================================================
// 6 · THE GUARDS — never on the title screen, never while dead, and never dropped
// ===========================================================================
console.log('\nTITLECARD 6 — where a card refuses to paint (and waits instead)');
{
  const BLOCKS = [
    ['the title screen is up', { titleScreen: true }],
    ['the player has not joined the world', { joined: false }],
    ['the player is dead', { dead: true }],
    ['a coach card is lit', { coachCard: true }],
    ['a card is already on screen', { live: true }],
  ];
  for (const [why, over] of BLOCKS) ok(canShow({ ...PLAYING, ...over }) === false, `no card while ${why}`);
  ok(canShow(PLAYING) === true, 'and a card paints during ordinary play');
  ok(canShow(null) === false && canShow(undefined) === false, 'a missing world is not a green light');

  for (const [why, over] of BLOCKS) {
    const g = memGate();
    g.sync('Nutkin', q(0));
    ok(g.take({ ...PLAYING, ...over }) === null, `…take() refuses while ${why}`);
    ok(g.pending()?.n === 1, '…and the card is STILL PENDING — the guard is a delay, not a drop');
    ok(g.take(PLAYING)?.n === 1, '…so it lands the moment the block clears');
    ok(g.pending() === null, '…exactly once');
  }

  // The whole point of latching at DECISION time: syncs that arrive while a card waits out a
  // death cannot queue it a second time.
  const g = memGate();
  g.sync('Nutkin', q(0));
  for (let i = 0; i < 10; i++) { g.take({ ...PLAYING, dead: true }); g.sync('Nutkin', q(0)); }
  ok(g.take(PLAYING)?.n === 1, 'ten syncs during a death still yield ONE card');
  ok(g.take(PLAYING) === null, '…and not a second one behind it');
}

// ===========================================================================
// 7 · THE DEBUG QUERY
// ===========================================================================
console.log('\nTITLECARD 7 — ?titlecard=N previews one act, and nothing else does anything');
{
  ok(actFromSearch('?titlecard=2')?.n === 2, '?titlecard=2 resolves act 2');
  ok(actFromSearch('?look=1h2153050&titlecard=1')?.n === 1, '…alongside the other link parameters');
  for (const s of ['', '?', '?titlecard=', '?titlecard=0', '?titlecard=99', '?titlecard=abc', '?other=2', null, undefined]) {
    ok(actFromSearch(s) === null, `${JSON.stringify(s)} is the no-parameter path, not a throw`);
  }
}

// ===========================================================================
// 8 · THE STRINGS
// ===========================================================================
console.log('\nTITLECARD 8 — every string the card can print');
{
  const printed = [];
  for (const a of ACTS) { printed.push(`ACT ${roman(a.n)}`, a.name); }
  for (const m of MAIN_QUESTS) { printed.push(`CHAPTER ${roman(m.chapter)}`, m.name); }
  const hits = printed.filter((s) => s.includes(DASH));
  for (const h of hits) console.log(`      ${JSON.stringify(h)}`);
  ok(hits.length === 0, `dash-free (${hits.length} offender(s) across ${printed.length} strings)`);
  ok(ACTS.every((a) => typeof a.name === 'string' && a.name.trim().length > 0), 'every act is named');
  ok(ACTS.every((a) => a.name.length <= 28),
    `no act name is long enough to wrap under the numeral at 390px (longest ${Math.max(...ACTS.map((a) => a.name.length))} chars)`);
}

// ===========================================================================
// 8b · THE TREE CALLING HOLDS ACT II — a HELD act is not latched, so it can come later
// ===========================================================================
// Completing chapter 9 crosses into Act II, but Old Burr's calling closes Act I first and has its
// own card. The gate's optional `held` seam lets the DOM half say "not yet" without spending the
// one-shot latch, so the same sync queues the act once the hold lifts (after the calling's card).
console.log('\nTITLECARD 8b — a held act waits without being spent');
{
  const seen = new Set();
  let hold = true;
  const g = createActGate({
    seen: (n, a) => seen.has(`${n}/${a}`),
    latch: (n, a) => seen.add(`${n}/${a}`),
    held: (act) => hold && act.n === 2,
  });
  const ch9 = q(9); // chapter 9 done: the act table reads Act II
  ok(acts.actForChapter(acts.reachedChapter(ch9))?.n === 2, 'finishing chapter 9 reaches Act II in the act table');
  ok(g.sync('Mothwing', ch9) === null && !seen.has('Mothwing/2') && !g.pending(), 'while held, the sync queues nothing AND latches nothing');
  hold = false;
  ok(g.sync('Mothwing', ch9)?.n === 2 && seen.has('Mothwing/2'), 'the same sync after the hold lifts queues Act II, once');
  ok(g.sync('Mothwing', ch9) === null, '…and never twice');
  const plain = memGate();
  ok(plain.sync('Plain', ch9)?.n === 2, 'a gate with no `held` seam behaves exactly as before');
  const SRC = fs.readFileSync('public/js/titlecard.js', 'utf8');
  ok(/held: heldAct/.test(SRC) && /return !store\.me\?\.treeForm \|\| treeCardOwed\(\);/.test(SRC),
    'the live gate holds Act II until the squirrel is a tree squirrel and the calling\'s own card has had its turn');
}

console.log('\nTITLECARD 9 — the overlay cannot take the game away from you');
{
  const SRC = fs.readFileSync('public/js/titlecard.js', 'utf8');
  ok(/#titlecard\s*\{[^}]*pointer-events:\s*none/.test(SRC), 'the overlay is pointer-events: none');
  ok(/#titlecard \* \{ pointer-events: none/.test(SRC), '…and so is every child of it');
  const z = SRC.match(/#titlecard\s*\{[^}]*z-index:\s*(\d+)/);
  ok(!!z && Number(z[1]) > 10 && Number(z[1]) < 20,
    `z-index ${z?.[1]} sits above the HUD (10) and below every window (20+), the zone fade (40), the title screen (50) and the toasts (60)`);
  ok(/prefers-reduced-motion: reduce/.test(SRC), 'reduced motion is honoured');
  ok(/tc-still/.test(SRC), '…and forceable, so the shot harness can render the same still without lying about a preference');
  ok(!/innerHTML\s*=\s*[^;]*\$\{\s*(label|name)/.test(SRC) && /textContent = label/.test(SRC) && /textContent = name/.test(SRC),
    'the two player-visible strings go in through textContent, never innerHTML — showChapter takes a caller-supplied name');
  ok(!/addEventListener/.test(SRC), 'the card binds no listeners at all: no focus trap, no key handler, no pause');

  ok(TOTAL_MS === TIMING.fadeIn + TIMING.grow + TIMING.hold + TIMING.fadeOut,
    `the timeline adds up (${TIMING.fadeIn} + ${TIMING.grow} + ${TIMING.hold} + ${TIMING.fadeOut} = ${TOTAL_MS}ms)`);
  ok(TIMING.hold >= 1000, "…and it 'stays on screen for a second', as asked");
  ok(TOTAL_MS <= 4000, '…without outstaying its welcome');
  ok(CHAPTER_CARDS === false,
    'CHAPTER_CARDS is off: acts first, and the chapter half is one boolean away when Robin wants to see it');
}

console.log(failed ? `\nTITLECARD FAIL (${failed})` : '\n✓ the act card: one table, one card per act per character, and never over a screen that needs the room');
process.exit(failed ? 1 : 0);
