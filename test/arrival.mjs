
import fs from 'node:fs';
import { register } from 'node:module';

register('./_threehook.mjs', import.meta.url);
const A = await import('../public/js/arrival.js');
const { HUD_SURFACES } = await import('../public/js/hudlayout.js');
const {
  BEATS, TAIL, TAIL_MS, LAND_MS, SKIP_MS, CARD_WAIT_MS, CARD_GRACE_MS, WORLD_FADE_MS, REDUCED,
  createArrival, isFirstArrival,
} = A;

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const beat = (id) => BEATS.find((b) => b.id === id);
const read = (p) => fs.readFileSync(p, 'utf8');

// A first arrival driven to "the card has just lifted" at `lift`. Returns the machine.
function toCardLift({ reduced = false, lift = 4000 } = {}) {
  const m = createArrival({ reduced });
  m.begin(0, true);
  m.worldReady(500);
  m.cardPainted(520);
  m.cardGone(lift);
  return m;
}
// Every landing between `from` and `to`, one tick per ms step, stamped with the tick's time.
function run(m, from, to, step = 10) {
  const out = [];
  for (let t = from; t <= to; t += step) for (const l of m.tick(t)) out.push({ ...l, t });
  return out;
}

// ===========================================================================
console.log('ARRIVAL 1: who is first');
// ===========================================================================
{
  const fresh = { active: [], done: 0, chapter: 0, chapters: 21 };
  ok(isFirstArrival({ quests: fresh }) === true, 'a character with no quest history, no graduation and no intro latch is FIRST');
  ok(isFirstArrival({ quests: { ...fresh, active: [{ id: 'tutMove' }] } }) === false,
    'a character already carrying a beat (a reload mid-tutorial) is not: that is a returning arrival');
  ok(isFirstArrival({ quests: { ...fresh, done: 3 } }) === false, 'a character with quests done is not');
  ok(isFirstArrival({ quests: { ...fresh, chapter: 2 } }) === false, 'a character with a chapter behind them is not');
  ok(isFirstArrival({ quests: fresh, tutorialDone: true }) === false, 'a graduate is never first');
  ok(isFirstArrival({ quests: fresh, introGiven: true }) === false,
    'a character the coach has already given its first quest to is not: the SAME latch the quest-received window reads');
  ok(isFirstArrival({ quests: { ...fresh, done: ['a'] } }) === false, '`done` as a list is read too, not only as a count');

  // THE NO-OP. A returning player's arrival is today's arrival in every single hook.
  const m = createArrival();
  ok(m.begin(0, false) === false && m.phase === 'off', 'begin(false) leaves the machine off');
  m.worldReady(100); m.cardPainted(200); m.cardGone(3600);
  ok(m.phase === 'off' && !m.active(), '…and the world, the card and its lifting do not wake it');
  ok(run(m, 0, 20000, 100).length === 0, '…it never lands anything (nothing was held)');
  ok(m.input(5000).length === 0, '…input has nothing to skip');
  ok(m.allowsIntro(false) === true && m.allowsIntro(true) === true,
    '…the quest sheet opens exactly when it does today, card or no card (the card\'s own rules are unchanged)');
  ok(m.holdsCard(0) === false && m.holdsCoach() === false, '…and the act card neither waits nor reads the coach differently');
  // The DOM half, in a DOM-less process, is the same no-op: the zone fade keeps whatever
  // transition main.js asked for, which is how every zone TRAVEL keeps its 0.7 s fade.
  ok(A.worldReady('opacity 0.7s') === 'opacity 0.7s' && A.worldReady('none') === 'none',
    'arrival.worldReady hands the caller\'s own reveal back untouched when no arrival is running');
  ok(A.begin(true) === false, 'and begin() is inert without a document (so a test or a worker can never start one)');
}

// ===========================================================================
console.log('ARRIVAL 2: the card owns the screen');
// ===========================================================================
{
  const m = createArrival();
  m.begin(0, true);
  ok(m.phase === 'dark' && m.active(), 'a first arrival starts DARK: the world is still behind the black sheet');
  ok(m.holdsCard(0) && m.holdsCard(CARD_WAIT_MS - 1), 'the card waits for the world rather than opening on the black…');
  ok(!m.holdsCard(CARD_WAIT_MS), `…but only ${CARD_WAIT_MS} ms: past that a black screen with nothing on it reads as a hang, so the card opens on it`);
  ok(m.holdsCoach(), 'a coach card the arrival is holding OFF screen does not block the act card (it is not a screen that needs the room)');
  m.worldReady(400);
  ok(m.phase === 'await' && !m.holdsCard(400), 'the world is up: the card may paint');
  m.cardPainted(420);
  ok(m.phase === 'card' && !m.holdsCoach(), 'the card painted: from here the card\'s own coach rule applies again, unchanged');
  ok(run(m, 420, 3800).length === 0, 'NOTHING lands while the card is up: no HUD, no coach, no chat, no badge');
  ok(!m.allowsIntro(false) && !m.allowsIntro(true), 'and the quest sheet does not open on top of it');

  // The slowest machine: the card lifts before the world has come up.
  const s = createArrival();
  s.begin(0, true);
  s.cardPainted(CARD_WAIT_MS);
  s.cardGone(CARD_WAIT_MS + 3400);
  ok(run(s, CARD_WAIT_MS + 3400, 8000).length === 0, 'a card that lifts on the black does not start the HUD on the black…');
  s.worldReady(8000);
  const first = s.tick(8000);
  ok(first.length === 1 && first[0].id === 'frame', '…the beats wait for the world and start the moment it lifts');

  // No card at all (its latch already set): the beats still start, CARD_GRACE_MS after the world.
  const n = createArrival();
  n.begin(0, true);
  n.worldReady(300);
  ok(run(n, 300, 300 + CARD_GRACE_MS - 10).length === 0 && n.tick(300 + CARD_GRACE_MS)[0]?.id === 'frame',
    `with no card to wait for, the HUD begins ${CARD_GRACE_MS} ms after the world comes up`);
}

// ===========================================================================
console.log('ARRIVAL 3: the staged order and timings');
// ===========================================================================
{
  const LIFT = 4000;
  const m = toCardLift({ lift: LIFT });
  const lands = run(m, LIFT, LIFT + 12000, 1);
  const at = (id) => lands.find((l) => l.id === id)?.t - LIFT;
  const ids = lands.map((l) => l.id);
  ok(JSON.stringify(ids) === JSON.stringify(['frame', 'bar', 'tracker', 'coach', 'sheet', 'tail']),
    `the order is corners, bottom cluster, tracker, COACH, sheet, tail (got ${ids.join(' > ')})`);
  ok(at('frame') === 0 && at('bar') === 300 && at('tracker') === 650 && at('coach') === 1250 && at('sheet') === 2250,
    `each lands on its beat after the card lifts: ${['frame', 'bar', 'tracker', 'coach', 'sheet'].map((k) => `${k} ${at(k)}`).join(', ')} ms`);
  ok(at('coach') + LAND_MS <= 2000, `the HUD is fully down in about two seconds (the coach settles at ${at('coach') + LAND_MS} ms)`);
  const frame = lands.find((l) => l.id === 'frame').ids;
  ok(frame.includes('stats-panel') && frame.includes('minimap'), 'stats and minimap come FIRST');
  ok(lands.find((l) => l.id === 'tracker').ids.join() === 'tracker', 'the tracker comes on a beat of its own');
  ok(lands.find((l) => l.id === 'coach').ids.join() === 'coach', 'the coach card lands ALONE, on a beat of its own…');
  const gaps = BEATS.filter((b) => b.id !== 'sheet').map((b, i, a) => (i ? b.at - a[i - 1].at : 0));
  ok(beat('coach').at - beat('tracker').at === Math.max(...gaps), '…with the longest gap in the table in front of it');
  ok(lands.every((l) => l.id === 'tail' || l.ms === LAND_MS), `every HUD landing is a ${LAND_MS} ms fade-and-slide`);
  ok(lands.find((l) => l.id === 'bar').from === 'below' && lands.find((l) => l.id === 'frame').from === 'above'
    && lands.find((l) => l.id === 'tracker').from === 'left', 'small slides from the edge each surface lives on');
  ok(m.allowsIntro(false) && at('sheet') > at('coach'),
    'the quest sheet opens once the coach asks for it, after the coach card is down (it would cover it at desktop size)');
  const tail = lands.find((l) => l.id === 'tail');
  ok(at('tail') === at('coach') + TAIL_MS, `the chat lines, online pill and guest badge wait ${TAIL_MS} ms after the coach when nobody moves`);
  ok(['chat-panel', 'online-panel', 'guest-badge'].every((id) => tail.ids.includes(id)) && tail.stagger > 0,
    '…and then arrive a beat apart, not together');
  ok(m.phase === 'done' && !m.active(), 'and then the arrival is over');

  // THE COACH LANDS ALONE EVEN ON A LATE TICK. A backgrounded tab throttles rAF: a single tick
  // far past every beat must still not hand the coach out beside the sheet or the tail.
  const late = toCardLift({ lift: 0 });
  const burst = late.tick(60000);
  ok(burst.at(-1).id === 'coach' && !burst.some((l) => l.id === 'sheet' || l.id === 'tail'),
    'one very late tick lands everything UP TO the coach, and nothing after it on the same frame');
  ok(late.tick(60001).map((l) => l.id).join() === 'sheet', '…the sheet follows on the next frame');

  // The coach's first card done releases the tail early.
  const c = toCardLift({ lift: 0 });
  run(c, 0, 1300, 10);
  const early = c.coachAdvanced(1800);
  ok(early.some((l) => l.id === 'tail') && c.landed('tail'), 'the coach\'s first card done releases the tail at once, not TAIL_MS later');
  ok(createArrival().coachAdvanced(10).length === 0, 'and a coach advance before the coach has landed releases nothing');
}

// ===========================================================================
console.log('ARRIVAL 4: input skips');
// ===========================================================================
{
  const everyHeld = [...BEATS.flatMap((b) => b.ids), ...TAIL.ids].sort().join();

  const m = createArrival();
  m.begin(0, true); m.worldReady(400); m.cardPainted(420);
  const out = m.input(1500);
  const got = out.flatMap((l) => l.ids).sort().join();
  ok(got === everyHeld, 'a key pressed while the card is up lands EVERY held surface');
  ok(out.every((l) => l.delay === 0 && !l.stagger && l.ms === SKIP_MS && !l.from),
    `…at once: no delay, no stagger, no slide, a ${SKIP_MS} ms fade`);
  ok(m.phase === 'done' && m.skipped && run(m, 1500, 20000, 100).length === 0, '…and nothing is left to land afterwards');
  ok(!m.allowsIntro(true) && m.allowsIntro(false),
    'the skip hands the HUD back, but the quest sheet still never opens over the act card: it waits for the card to lift');

  const d = createArrival();
  d.begin(0, true);
  d.input(100);
  ok(!d.holdsCard(100) && !d.holdsCoach(), 'input on the black stops the card waiting for the world, and the coach rule is its own again');

  const b = toCardLift({ lift: 0 });
  run(b, 0, 700, 10); // frame, bar, tracker are down
  const rest = b.input(800);
  ok(rest.flatMap((l) => l.ids).includes('coach') && !rest.flatMap((l) => l.ids).includes('stats-panel'),
    'mid-beats, input lands only what is still held (the coach, the tail), never re-lands what is already down');

  const t = toCardLift({ lift: 0 });
  run(t, 0, 1300, 10); // the coach is down
  const after = t.input(1400);
  ok(after.length === 1 && after[0].id === 'tail' && after[0].stagger > 0 && after[0].ms === LAND_MS,
    'after the coach has landed only the tail is left, and it keeps its ordinary stagger (the player is acting on the coach)');
  ok(t.allowsIntro(false), '…and the sheet is released with it');
  ok(createArrival().input(10).length === 0, 'input with no arrival running does nothing at all');
}

// ===========================================================================
console.log('ARRIVAL 5: reduced motion');
// ===========================================================================
{
  const LIFT = 1000;
  const m = toCardLift({ reduced: true, lift: LIFT });
  const lands = run(m, LIFT, LIFT + 10000, 1);
  ok(lands.map((l) => l.id).join() === 'frame,bar,tracker,coach,sheet,tail', 'the same order');
  ok(lands.every((l) => !l.from), 'no slides');
  ok(lands.filter((l) => l.id !== 'tail').every((l) => l.ms === REDUCED.landMs) && REDUCED.landMs <= 200,
    `short fades (${REDUCED.landMs} ms)`);
  const coachAt = lands.find((l) => l.id === 'coach').t - LIFT;
  ok(coachAt === Math.round(beat('coach').at * REDUCED.beatScale), `the beats closer together (the coach at ${coachAt} ms)`);
  ok(m.worldFadeMs === REDUCED.worldFadeMs && REDUCED.worldFadeMs < WORLD_FADE_MS && REDUCED.worldFadeMs > 0,
    'and the world comes up from black quickly, but still as a fade, never a flash');
  const css = read('public/js/arrival.js');
  ok(/@media \(prefers-reduced-motion: reduce\)[^\n]*arr-land[^\n]*from \{ opacity: 0; \}/.test(css),
    'the stylesheet drops the translate under the media query too, so the preference holds even for a landing the machine did not shape');
}

// ===========================================================================
console.log('ARRIVAL 6: the wiring, and what it leaves alone');
// ===========================================================================
{
  const HTML = read('public/index.html');
  const held = [...BEATS.flatMap((b) => b.ids), ...TAIL.ids];
  const missing = held.filter((id) => !HTML.includes(`id="${id}"`));
  ok(!missing.length, `every held id is a real element in index.html${missing.length ? ` (missing: ${missing.join(', ')})` : ''}`);
  ok(new Set(held).size === held.length, 'no surface is held twice');

  // EVERY RESTING SURFACE IS HELD, directly or inside #touch-ui. A surface registered in
  // hudlayout.js and missing here would pop in under the act card, which is the defect.
  const open = HTML.indexOf('<div id="touch-ui">');
  let depth = 0; let close = open;
  for (const m of HTML.slice(open).matchAll(/<div\b|<\/div>/g)) {
    depth += m[0] === '</div>' ? -1 : 1;
    if (depth === 0) { close = open + m.index; break; }
  }
  const inTouch = (id) => { const i = HTML.indexOf(`id="${id}"`); return i > open && i < close; };
  const unheld = [...new Set(Object.values(HUD_SURFACES).flat())].filter((id) => !held.includes(id) && !inTouch(id));
  ok(open > 0 && !unheld.length, `every surface in hudlayout's registry is held during the card${unheld.length ? ` (not held: ${unheld.join(', ')})` : ''}`);

  const SRC = read('public/js/arrival.js');
  ok(!/classList\.(add|remove|toggle)\(/.test(SRC) && /setAttribute\('data-arr'/.test(SRC),
    'the hold is a data attribute, never a class: coach.js render() assigns className wholesale and would drop one');
  ok(!/pointer-events/.test(SRC.slice(SRC.indexOf('const CSS'), SRC.indexOf('let styled'))),
    'held surfaces keep their pointer events: a thumb on the invisible stick still steers');
  ok(!/^import /m.test(SRC), 'arrival.js imports nothing: main.js hands it the card and the coach, so it cannot open a cycle');
  ok(/'keydown', 'pointerdown', 'touchstart', 'wheel'/.test(SRC), 'any key, click, tap or wheel is an input that skips');

  const NET = read('public/js/net.js');
  ok(/store\.joined = true;[\s\S]{0,700}arrival\.begin\(arrival\.isFirstArrival\(\{[\s\S]{0,200}coach\.introGiven\(store\.me\.name\)/.test(NET),
    'net.js begins it on `welcome`, in the same task that switched the HUD on, off the coach\'s own first-session latch');
  const MAIN = read('public/js/main.js');
  ok(/fade\.style\.transition = arrival\.worldReady\(reveal\);/.test(MAIN) && /const reveal = store\.joined \? 'opacity 0\.7s' : 'none';/.test(MAIN),
    'main.js lifts the black through arrival.worldReady(reveal): travel keeps its 0.7 s fade, a returning join keeps its snap');
  ok(/if \(arrival\.allowsIntro\(\)\) \{\s*const given = coach\.wantsIntro\(\);/.test(MAIN),
    'the quest sheet is asked for only once the arrival allows it, and the coach gate is untouched until then');
  const TC = read('public/js/titlecard.js');
  ok(/if \(arrival\.holdsCard\(\)\) return;/.test(TC) && /if \(arrival\.holdsCoach\(\)\) coachCard = false;/.test(TC),
    'titlecard.js waits for the world and ignores a held coach card; canShow itself is unchanged');
  const COACH = read('public/js/coach.js');
  ok(/export function introGiven\(/.test(COACH) && !/from '\.\/arrival\.js'/.test(COACH),
    'coach.js exposes its intro latch read-only and does not know the arrival exists');
}

console.log(failed ? `\nARRIVAL FAIL (${failed})` : '\n✓ the first load: the card owns the screen, the HUD arrives a beat at a time, and input always wins');
process.exit(failed ? 1 : 0);
