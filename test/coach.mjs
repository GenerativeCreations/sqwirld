// THE COACH — the tutorial's one teaching channel, driven headlessly.
//
// WHY THIS TEST EXISTS, AND WHY IT HAS NO DOM AND NO CLOCK. The coach's central claim is
// "a card completes on the ACTION, never on a timer". That is exactly the claim a DOM test
// cannot check: to prove a timer does NOT fire you have to wait for it, and waiting is the
// bug. So `createCoach()` is a pure machine — a card table, a cursor, and a predicate match,
// with no DOM, no storage, no network and no clock of its own — and this file walks all ten
// beats through it by feeding it the same signal names main.js feeds the live one.
//
// What it pins:
//   1. THE CONTRACT WITH THE SERVER — the ten beat ids, in the plan's order. W2 authors the
//      chain against these same ids in server/quests.js; if either side renames one, the
//      coach silently shows nothing for that beat, which is the worst possible failure (no
//      error, no crash, just a new player with no instruction).
//   2. THE CARD SHAPE — every card has a predicate, a ≤6-word imperative line, an `again`
//      rephrase or an explicit null, and — unless it is a WAYPOINT (a place to go rather
//      than a control to press) — a desktop cap AND a touch target. Touch parity per beat is
//      a shape rule here, not a hope.
//   3. THE ACTION RULE — every beat completes only on its signal, and the card that ENDS a
//      beat completes only on the server's `quests` sync ({sig:'beat'}).
//   4. THE STUCK TIMER CANNOT ADVANCE ANYTHING — 60 s buys one rephrase and a harder pulse,
//      and an hour buys exactly the same. Asserted by running the clock a hundredfold past
//      the threshold and reading the cursor.
//   5. THE ONE WIRE FRAME — `{t:'coach', step:'look'}` goes out at most ONCE per live look
//      card, so a camera the player keeps dragging cannot spam the socket.
//
// Run: node test/coach.mjs

import { register } from 'node:module';
import fs from 'node:fs';

// coach.js is a BROWSER module: it imports '/shared/...' by root-absolute path. The same hook
// test/npcfacing.mjs uses maps those onto the repo, so the module under test is the exact file
// that ships — not a copy of it that could drift.
register('./_threehook.mjs', import.meta.url);
const coach = await import('../public/js/coach.js');
const { COACH, BEAT_ORDER, FIELD, createCoach, matches, STUCK_MS } = coach;
// The guard beat teaches a PANEL DIGIT now, so the card's label has to be checked against the
// constant the strip dispatches rather than against a literal typed twice.
const { keyName, HOTBAR_BLOCK_KEY } = await import('../public/js/keybinds.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

console.log('COACH 1 — the ten beats, and the ids W2 keys on independently');
{
  const EXPECTED = ['tutMove', 'tutLook', 'tutDummy', 'tutHunt', 'tutGuard', 'tutWear',
    'tutHop', 'tutClimb', 'tutWave', 'tutForage', 'tutTrade', 'tutChest', 'tutStash', 'tutBoard'];
  ok(BEAT_ORDER.length === 14, `the chain is fourteen beats (${BEAT_ORDER.length})`);
  ok(BEAT_ORDER.join() === EXPECTED.join(), 'the ids and their ORDER match the plan exactly — this is the contract with server/quests.js');
  for (const id of EXPECTED) ok(Array.isArray(COACH[id]) && COACH[id].length > 0, `beat '${id}' has cards`);
  ok(Object.keys(COACH).length === 14, 'and the table holds nothing but the fourteen — a stray beat would show a card the server never completes');

  ok(BEAT_ORDER[0] === 'tutMove' && BEAT_ORDER[1] === 'tutLook' && BEAT_ORDER[2] === 'tutDummy' && BEAT_ORDER[3] === 'tutHunt',
    "…opening on Robin's spine: movement, then camera moves, then attacking (the dummy, then the mice)");
  ok(BEAT_ORDER.slice(-4).join() === 'tutTrade,tutChest,tutStash,tutBoard', '…ending as the owner asked: the sale, a chest, the Hollow, then a job off the board in town');
}

// ===========================================================================
// 2 · THE CARD SHAPE — including touch parity, as a shape rule
// ===========================================================================
console.log('\nCOACH 2 — every card is complete: a predicate, six words, and BOTH devices');
{
  const words = (s) => s.trim().split(/\s+/).length;
  let waypoints = 0;
  for (const beat of BEAT_ORDER) {
    for (const card of COACH[beat]) {
      const at = `${beat}/${card.id}`;
      ok(!!card.id, `${at} has an id`);
      ok(!!card.done && typeof card.done.sig === 'string', `${at} has a PREDICATE — the only thing that can advance it`);
      // A line is one string, or a {keys, touch} pair where the two devices use different
      // gestures for the same lesson (look-zoom: scroll vs pinch). Every half obeys every rule.
      const lines = typeof card.line === 'string' ? [card.line]
        : (card.line && typeof card.line.keys === 'string' && typeof card.line.touch === 'string'
          ? [card.line.keys, card.line.touch] : []);
      ok(lines.length > 0 && lines.every((l) => l.length > 0), `${at} has a line`);
      for (const l of lines) {
        ok(words(l) <= 6, `${at} line is ≤ 6 words ("${l}" = ${words(l)})`);
        // Lore ≠ instruction. The quest's own text (Burrnip's voice, the WHY) lives in the
        // tracker and the journal; the coach line is the HOW, and it is imperative.
        ok(!/[.!?]$/.test(l), `${at} line is an imperative, not a sentence — no full stop`);
      }
      // `again` must be DECIDED: a pair, or an explicit null meaning "this card just pulses".
      ok(card.again === null || (card.again && typeof card.again.keys === 'string' && typeof card.again.touch === 'string'),
        `${at} declares its ONE stuck rephrase, or an explicit null`);

      // TOUCH PARITY. The one legal way to have neither a cap nor a touch target is a
      // WAYPOINT card — a place to go rather than a control to press — and it has to say so.
      const waypoint = card.cap === null && card.touch === null;
      if (waypoint) {
        waypoints++;
        ok(card.arrow === true, `${at} is a waypoint, and is marked with an arrow`);
        ok(card.again === null, '…and a waypoint has no rephrase: there is no control to rephrase');
      } else {
        ok(!!card.cap, `${at} has a DESKTOP affordance (a keycap, a hold cap, a mouse glyph or a window button)`);
        ok(!!card.touch && Array.isArray(card.touch.sel) && card.touch.sel.length > 0,
          `${at} has a TOUCH target — the real on-screen control, lit`);
      }
    }
  }
  ok(waypoints >= 2, `the table uses waypoint cards where a direction is the instruction (${waypoints})`);

  // Cap kinds must be ones the renderer can actually draw. A typo here is a blank strip.
  const KINDS = new Set(['cross', 'key', 'hold', 'mouse', 'ui']);
  for (const beat of BEAT_ORDER) {
    for (const card of COACH[beat]) {
      if (!card.cap) continue;
      ok(KINDS.has(card.cap.kind), `${beat}/${card.id} cap kind '${card.cap.kind}' is one the renderer draws`);
      if (card.cap.kind === 'mouse') {
        ok(['left', 'rdrag', 'wheel'].includes(card.cap.mode), `…and its mouse mode '${card.cap.mode}' is one capHtml labels`);
      }
      // A cap either reads the player's live bind (`action`) or ships a literal label. One or
      // the other, never neither — `keyName(BIND[undefined])` is how a cap renders as "—".
      if (card.cap.kind !== 'cross' && card.cap.kind !== 'mouse') {
        ok(card.cap.action !== undefined || card.cap.label !== undefined,
          `…and names either a rebindable action or a literal label`);
      }
    }
  }

  const dirs = COACH.tutMove.map((c) => c.cap.dir);
  ok(COACH.tutMove.length === 4, 'the movement beat is FOUR cards — one control lit at a time');
  ok(dirs.join() === 'up,down,left,right', "…in Robin's order: forward, then back, then the two sidesteps");
  ok(COACH.tutMove.every((c) => c.cap.kind === 'cross'), '…each drawn as the WASD cross with its arrow twin, one arm lit');
  ok(COACH.tutMove.every((c) => c.touch.wedge === c.cap.dir),
    '…and on touch the SAME direction as a wedge on the joystick — one lesson, two clothes');
}

// ===========================================================================
// 3 · THE ACTION RULE — the walk, all ten beats, headless
// ===========================================================================
console.log('\nCOACH 3 — every card completes on its ACTION, and nothing else');
{
  // The signals main.js actually feeds the live machine, in the order a player produces them.
  // `beat` is the server's `quests` sync moving the beat to done — the only thing that can
  // finish a beat, so the XP and the ✓ can never disagree.
  const WALK = [
    ['tutMove', [['move', { dir: 'up' }], ['move', { dir: 'down' }], ['move', { dir: 'left' }], ['move', { dir: 'right' }]]],
    ['tutLook', [['cam', {}], ['zoom', { step: 0.2 }], ['beat', {}], ['accept', { id: 'tutDummy' }]]],
    ['tutDummy', [['beat', {}]]],
    ['tutHunt', [['near', { type: 'fieldmouse' }], ['beat', {}]]],
    ['tutGuard', [['beat', {}]]],
    ['tutWear', [['window', { id: 'win-inventory' }], ['beat', {}]]],
    ['tutHop', [['atSlot', {}], ['beat', {}]]],
    ['tutClimb', [['climb', { on: 1, elev: 0.4 }], ['climb', { on: 0, elev: 4.5 }], ['beat', {}]]],
    ['tutWave', [['window', { id: 'emote-palette' }], ['beat', {}]]],
    ['tutForage', [['beat', {}]]],
    ['tutTrade', [['shop', { key: 'tansy' }], ['beat', {}]]],
    ['tutChest', [['beat', {}]]],
    ['tutStash', [['hollow', {}], ['beat', {}]]],
    ['tutBoard', [['left', {}], ['board', {}], ['beat', {}]]],
  ];
  const m = createCoach();
  for (const [beat, steps] of WALK) {
    m.setBeat(beat);
    ok(m.beat === beat && m.index === 0, `${beat}: the beat opens on its first card`);
    ok(COACH[beat].length === steps.length, `${beat}: the walk drives every card (${steps.length})`);
    for (let i = 0; i < steps.length; i++) {
      const [sig, data] = steps[i];
      // A WRONG signal must move nothing. This is the assertion that makes the rest mean
      // something: without it, a machine that advanced on anything would pass the walk.
      const before = m.index;
      m.note('somethingelse', {});
      ok(m.index === before, `${beat} card ${i}: an unrelated signal advances nothing`);
      ok(m.note(sig, data) === true, `${beat} card ${i} ('${COACH[beat][i].id}') completes on '${sig}'`);
      ok(m.index === before + 1, '…and exactly one card, never two');
    }
    ok(m.card() === null, `${beat}: the beat's cards are exhausted`);
  }

  // The card that ENDS a beat completes on the server, and on NOTHING the client can assert —
  // so the XP, the ✓ and the tracker can never disagree about whether a beat is finished.
  //
  // `tutMove` is the ONE named exception, and it is an exception in the safe direction. Its four
  // cards are the four HEADINGS, each completed by a local displacement; the server credits four
  // headings ≥60° apart independently (the wire carries the heading of MOTION, not which key was
  // pressed — plan §5.2), so there is no single client moment that IS the beat's end. The beat
  // still ends only on the sync: `setBeat` tears the strip down when the quests frame drops it
  // from `active`, and the machine's `beatDone` is set by that same `{sig:'beat'}` note. The caps
  // are the lesson, the server's count is the proof.
  for (const beat of BEAT_ORDER) {
    const enders = COACH[beat].filter((c) => c.done.sig === 'beat');
    if (beat === 'tutMove') {
      ok(enders.length === 0 && COACH[beat].every((c) => c.done.sig === 'move'),
        'tutMove is the named exception: four heading cards, and the SERVER counts the four headings');
      continue;
    }
    ok(enders.length === 1, `${beat} has exactly one card that ends on the server's own quests sync`);
    // …and it is the last card that is not a POST-BEAT card (Accept, the send-off), so the ✓
    // lands on the thing the player actually did to finish the beat.
    const tail = COACH[beat].filter((c) => !c.postBeat);
    ok(tail[tail.length - 1].done.sig === 'beat', `…and it is ${beat}'s last non-post-beat card`);
  }

  // THE ✓ BELONGS TO THE CARD THE PLAYER JUST FINISHED. Only bumping the cursor would put the
  // tick on the NEXT card's cap — congratulating the player on a control they have not touched
  // yet — so the completed card is held for the flash and the renderer draws that one, ticked.
  {
    const mf = createCoach();
    mf.setBeat('tutMove');
    mf.note('move', { dir: 'up' });
    ok(mf.flashing === true, 'completing a card starts the ✓ flip');
    ok(mf.flashCard?.id === 'move-up', '…on the card that was just COMPLETED, not the one that follows');
    ok(mf.card().id === 'move-down', '…while the cursor has already moved, so the next predicate is live throughout');
    // …and a fast player cannot lose an action to the animation.
    ok(mf.note('move', { dir: 'down' }) === true, 'an action landing DURING the ✓ still counts');
    ok(mf.flashCard?.id === 'move-down', '…and the ✓ follows it');
    // The flip is bounded, and expiring is itself a reason to re-render.
    ok(mf.tick(700, true) === true, 'the flash expiring reports a render');
    ok(mf.flashing === false && mf.flashCard === null, '…and clears — the ✓ is 600 ms, not a state');
    // Entering a new beat never inherits the last beat's ✓.
    mf.note('move', { dir: 'left' });
    mf.setBeat('tutGuard');
    ok(mf.flashing === false && mf.flashCard === null, 'a new beat opens clean, with no ✓ carried over');
  }

  // A wrong DIRECTION is a wrong signal — walking east does not tick the "back up" card.
  {
    const m2 = createCoach();
    m2.setBeat('tutMove');
    ok(m2.note('move', { dir: 'down' }) === false, 'a movement card is direction-specific: the wrong way ticks nothing');
    ok(m2.note('move', { dir: 'up' }) === true, '…and the right way ticks exactly it');
  }

  // The climb card wants ALTITUDE, not merely a release: hopping off at ankle height is not
  // the climb. (The server's own perch flag carries the same ≥4 u guard, for the same reason.)
  {
    const m3 = createCoach();
    m3.setBeat('tutClimb');
    m3.note('climb', { on: 1, elev: 0.4 });
    ok(m3.note('climb', { on: 0, elev: 1.5 }) === false, 'letting go of the trunk at deck height does NOT complete the climb card');
    ok(m3.note('climb', { on: 0, elev: 4.5 }) === true, '…the perch does — the drop is what proves the climb');
  }

  {
    const m4 = createCoach();
    m4.setBeat('tutDummy');
    const card = m4.card();
    ok(card?.id === 'dummy-swing' && !card.optional && card.done.sig === 'beat',
      'the dummy card is required and ends on the server\'s quests sync, like the last card of every beat');
    ok(m4.note('near', { type: 'fieldmouse' }) === false && m4.note('hit', { type: 'dummy' }) === false && m4.card() === card,
      '…so neither a mouse wandering close nor any client-side signal takes it down');
    ok(m4.note('beat', { id: 'tutDummy' }) === true && m4.flashCard === card && m4.card() === null,
      '…and the sync that moves the beat to done ticks it ✓');
    m4.setBeat('tutHunt');
    ok(m4.card()?.id === 'hunt-go' && m4.card().line === 'Up the runway east', 'then the mice take over: "Up the runway east" first…');
    ok(m4.note('near', { type: 'fieldmouse' }) === true && m4.card()?.id === 'hunt-swing' && m4.card().line === 'Swing',
      '…then "Swing" once a mouse is in reach');
  }

  // OPTIONAL sub-cards are skipped by a later card's own signal: a player who walked to Burrnip
  // before zooming must land on the Accept card rather than be pinned to the zoom.
  {
    const m4b = createCoach();
    m4b.setBeat('tutLook');
    m4b.note('cam', {});
    ok(COACH.tutLook[1].optional === true, 'the zoom card is optional');
    ok(m4b.note('beat', {}) === true && m4b.card()?.id === 'look-accept', '…and the turn-in skips it, landing on the Accept card');
  }

  // POST-BEAT cards outlive their beat: the Accept button and the send-off are the two places
  // a player learns a UI verb, and both happen after the beat that led them there is done.
  {
    const m5 = createCoach();
    m5.setBeat('tutLook');
    m5.note('cam', {});
    m5.note('beat', {});
    ok(m5.card()?.postBeat === true, 'the Accept card is a post-beat card');
    ok(m5.setBeat(null) === false, '…and a quests sync with no active beat does NOT tear it off screen');
    ok(m5.note('accept', { id: 'tutDummy' }) === true, '…it goes when the player presses Accept');
  }
}

// ===========================================================================
// 4 · THE STUCK TIMER CANNOT ADVANCE A CARD
// ===========================================================================
console.log('\nCOACH 4 — 60 s of being stuck buys one rephrase, and never a step');
{
  ok(STUCK_MS === 60000, 'the stuck threshold is 60 s of FOCUSED play');
  const m = createCoach();
  m.setBeat('tutMove');
  const card0 = m.card();

  // Just under: nothing has happened yet.
  m.tick(STUCK_MS - 1);
  ok(m.stuck === false, 'at 59.999 s the card is still on its first wording');
  ok(m.text() === card0.line, '…which is its own line');

  // Over: ONE rephrase, and the cursor has not moved.
  ok(m.tick(2) === true, 'crossing 60 s fires the rephrase, once');
  ok(m.stuck === true && m.index === 0, '…and the CURSOR HAS NOT MOVED — nothing on this strip advances on its own');
  ok(m.text() === card0.again, '…the line is the card\'s ONE rephrase');

  // An hour later: still the same card, still the same second wording. No third line.
  for (let i = 0; i < 100; i++) m.tick(60000);
  ok(m.index === 0, 'a hundred minutes later the cursor is STILL on the same card');
  ok(m.text() === card0.again, '…and still on the same second line — there is no third');

  // Only the action moves it.
  ok(m.note('move', { dir: 'up' }) === true, 'the ACTION is what moves it, as it always was');
  ok(m.stuck === false, '…and the next card starts its own 60 s from scratch');

  // PAUSED time does not count. A player reading their pack, tabbed out, or dead is not stuck —
  // main.js withholds those milliseconds, and the machine must respect that rather than
  // second-guessing it.
  const m2 = createCoach();
  m2.setBeat('tutMove');
  for (let i = 0; i < 200; i++) m2.tick(1000, true);
  ok(m2.stuck === false, 'time spent with a window open / tab hidden / dead never accumulates');
  ok(m2.index === 0, '…and, as ever, moves no card');

  // Every non-waypoint card must be able to say something the second time. A card whose only
  // recourse when a player is lost is to pulse harder had better be a deliberate choice.
  let pulseOnly = 0;
  for (const beat of BEAT_ORDER) for (const c of COACH[beat]) if (c.again === null) pulseOnly++;
  const waypointIds = BEAT_ORDER.flatMap((b) => COACH[b]).filter((c) => c.cap === null && c.touch === null).map((c) => c.id);
  ok(pulseOnly === waypointIds.length && pulseOnly === 2, `exactly the waypoint cards (${waypointIds.join(', ')}) pulse without rephrasing (${pulseOnly}); every CONTROL card has a second wording`);
}

// ===========================================================================
// 5 · THE ONE WIRE FRAME — {t:'coach', step:'look'}
// ===========================================================================
console.log("\nCOACH 5 — the camera is the one client-reported step, and it is fenced");
{
  const m = createCoach();
  m.setBeat('tutLook');
  ok(m.card().done.sig === 'cam', 'the look card completes on the camera actually moving');
  ok(m.wantsStep('look') === true, 'the frame goes out once while that card is live');
  ok(m.wantsStep('look') === false, '…and NOT a second time — a player who keeps dragging cannot spam the socket');

  // On any other card the frame is never wanted at all: the server would drop it (a `coach`
  // frame only advances an ACTIVE beat whose goal is {kind:'coach', sig:step}), but the client
  // should not be sending frames it knows are no-ops.
  m.note('cam', {});
  ok(m.wantsStep('look') === false, 'once the card is done, the frame is never wanted again');
  const m2 = createCoach();
  m2.setBeat('tutMove');
  ok(m2.wantsStep('look') === false, '…and it is never wanted from a beat that does not carry a coach goal');

  // Re-entering the beat re-arms it — a reload mid-beat must still be able to report the look.
  const m3 = createCoach();
  m3.setBeat('tutLook');
  m3.wantsStep('look');
  m3.setBeat(null);
  m3.setBeat('tutLook');
  ok(m3.wantsStep('look') === true, 'a fresh entry into the beat re-arms the one frame');

  // main.js is the only sender, and it asks first. coach.js must never import net.js — that is
  // what keeps the machine pure enough for this whole file to exist.
  const src = fs.readFileSync('public/js/coach.js', 'utf8');
  ok(!/from '\.\/net\.js'/.test(src), 'coach.js never imports net.js — the machine has no socket of its own');
  const main = fs.readFileSync('public/js/main.js', 'utf8');
  ok(/if \(coach\.wantsStep\('look'\)\) net\.netSend\(\{ t: 'coach', step: 'look' \}\);/.test(main),
    "…main.js asks before it sends, at noteCamInput — the camera's one moment");
  ok((main.match(/t: 'coach', step:/g) || []).length === 1,
    '…from exactly ONE place in the client');
}

// ===========================================================================
// 6 · PERSISTENCE OF THE VISUAL STATE — a reload resumes the beat, never restarts it
// ===========================================================================
console.log('\nCOACH 6 — a reload resumes the current beat at its first un-done card');
{
  const m = createCoach();
  m.setBeat('tutMove');
  m.note('move', { dir: 'up' });
  m.note('move', { dir: 'down' });
  ok(m.index === 2, 'two of the four movement cards are done');

  // …a reload, and the sub-card cursor comes back from sessionStorage.
  const after = createCoach();
  after.setBeat('tutMove');
  after.resume(2);
  ok(after.index === 2, 'the restored cursor lands on the third card, not back at the first');
  ok(after.card().id === 'move-left', '…which is the first un-done one');

  // A cursor from a DIFFERENT (longer) beat, or a corrupt one, must clamp rather than throw or
  // point past the end — the worst case a bad value may cost is re-pressing a key.
  const c = createCoach();
  c.setBeat('tutGuard'); // one card
  c.resume(99);
  ok(c.index === 0, 'an out-of-range cursor clamps into the beat instead of blanking the strip');
  c.resume(-5);
  ok(c.index === 0, '…and so does a negative one');
  c.resume('nonsense');
  ok(c.index === 0, '…and so does a corrupt one');

  // The BEAT itself is never client state: it is whatever the server's quests sync says.
  const src = fs.readFileSync('public/js/coach.js', 'utf8');
  ok(/sessionStorage/.test(src) && !/localStorage\.setItem\('sqCoach/.test(src),
    'the sub-card cursor is SESSION state — the beat is the server\'s, and a second persisted step counter could disagree with it');
  ok(/const next = BEAT_ORDER\.find\(\(id\) => ids\.has\(id\)\)/.test(src),
    'the active beat is read off the quests sync, in chain order — a board job taken alongside the chain cannot hijack the strip');
}

// ===========================================================================
// 6b · THE GUARD BEAT TEACHES THE KEY THE STRIP ACTUALLY DISPATCHES
//
// Block moved onto panel slot 2 this wave, so the card teaches that digit instead of whatever
// letter `block` happened to be bound to. Two things can rot here and nothing else would catch
// either: the cap could drift from HOTBAR_BLOCK_KEY (the card would teach a key the dispatch does
// not honour), and the lit targets could lose one of the two homes (the card would point at
// nothing on one device). The HOLD affordance is pinned with them — block is the one beat where
// "how long" is the lesson, so a plain key cap here would be a quiet downgrade.
// ===========================================================================
console.log('\n6b · the guard beat teaches key 2, and lights it where it lives');
{
  const guard = COACH.tutGuard[0];
  ok(guard.cap.kind === 'hold',
    'the cap is a HOLD cap — the rim and the "hold" sublabel say the one thing a bare keycap cannot');
  ok(guard.cap.label === keyName(HOTBAR_BLOCK_KEY),
    `…labelled with the strip's own block key ("${guard.cap.label}" === keyName(${HOTBAR_BLOCK_KEY})), so the card cannot teach a key the dispatch ignores`);
  ok(typeof guard.again.keys === 'string' && guard.again.keys.includes(keyName(HOTBAR_BLOCK_KEY)),
    'the stuck rephrase names the same digit as the cap');
  ok(!/\{key\}/.test(guard.again.keys),
    '…and carries no {key} token, which would substitute the rebindable block bind and disagree with the cap');
  ok(guard.touch.sel[0] === '#btn-block' && guard.touch.sel.includes('#hotbar .block-slot'),
    'it lights BOTH homes, thumb button FIRST: on touch 🛡️ is visible and wins the chain, on desktop the slot is what exists');
  ok(!/[0-9]/.test(guard.again.touch) && guard.again.touch.includes('🛡️'),
    'the touch rephrase names the shield and never a digit (the rule test/tiptouch.mjs enforces on every teaching line)');

  const src = fs.readFileSync('public/js/coach.js', 'utf8');
  ok(/const BOTH_DEVICES = \[[^\]]*'#hotbar '/.test(src),
    "…and '#hotbar ' is still a both-devices prefix — that is what lets the DESKTOP card light the slot in place rather than falling back to the cap alone");
  ok(!/Hold \{key\} while it swings/.test(src), 'the old letter-based rephrase is gone');
}

// ===========================================================================
// 7 · FIELD CARDS — the eleven survivors, in the same dock, one at a time
// ===========================================================================
console.log('\nCOACH 7 — the surviving tips are field cards in the same one dock');
{
  const ids = Object.keys(FIELD);
  ok(ids.length >= 11, `the eleven survivors have a home (${ids.length})`);
  for (const [id, v] of Object.entries(FIELD)) {
    ok(typeof v.keys === 'string' && v.keys.length > 0, `field card '${id}' has a keys wording`);
    ok(typeof v.touch === 'string' && v.touch.length > 0, `field card '${id}' has a touch wording`);
  }
  // §2.6's list, so a survivor cannot be dropped in a later edit without this saying so.
  for (const id of ['death', 'boss', 'dash', 'walljump', 'hotbar', 'professions',
    'heal', 'shrine', 'social', 'periscope', 'dreyarrive']) {
    ok(!!FIELD[id], `§2.6 survivor '${id}' is a field card`);
  }
  const src = fs.readFileSync('public/js/coach.js', 'utf8');
  ok(/if \(machine\.card\(\)\) return;/.test(src),
    'a live BEAT card outranks every field card — the nine channels collapse to one, and one thing speaks at a time');
  ok(/localStorage\.getItem\('sqTut_' \+ id\)/.test(src),
    "…and a field card is one-shot under the tip system's own key, so a returning player is never re-taught");
}

// ===========================================================================
// 8 · THE PREDICATE BUS is pure
// ===========================================================================
console.log('\nCOACH 8 — matches() is a pure function over plain data');
{
  ok(matches({ sig: 'move', dir: 'up' }, 'move', { dir: 'up' }) === true, 'a matching direction matches');
  ok(matches({ sig: 'move', dir: 'up' }, 'move', { dir: 'left' }) === false, 'a different direction does not');
  ok(matches({ sig: 'move', dir: 'up' }, 'cam', {}) === false, 'a different signal never matches, whatever the data');
  ok(matches({ sig: 'window', id: 'win-inventory' }, 'window', { id: 'win-npc' }) === false, 'the wrong window does not open the card');
  ok(matches({ sig: 'shop', key: 'tansy' }, 'shop', { key: 'tansy' }) === true, "a shopkeeper's window opening matches her card");
  ok(matches({ sig: 'shop', key: 'tansy' }, 'shop', { key: 'maple' }) === false, "…and another shopkeeper's does not");
  ok(matches({ sig: 'shop', key: 'tansy' }, 'window', { id: 'win-npc' }) === false, '…and #win-npc opening for anybody else (Burrnip\'s dialog) is not her shop');
  ok(matches({ sig: 'accept' }, 'accept', { id: 'anything' }) === true, 'an unqualified predicate accepts any payload');
  ok(matches({ sig: 'accept', id: 'meadow1' }, 'accept', { id: 'tutHunt' }) === false, '…a qualified one does not');
  ok(matches(null, 'move', {}) === false, 'a missing predicate matches nothing rather than throwing');
  ok(matches({ sig: 'climb', on: 0, minElev: 4 }, 'climb', { on: 0 }) === false, 'a missing elevation reads as ground level, not as a pass');
}

console.log('\nCOACH 8b — every predicate in the table has a producer in the shipped client');
{
  const src = ['main.js', 'net.js', 'hud.js', 'titlecard.js', 'coach.js']
    .map((f) => fs.readFileSync(new URL(`../public/js/${f}`, import.meta.url), 'utf8')).join('\n');
  const produced = new Set([...src.matchAll(/\bnote\(\s*'(\w+)'\s*[,)]/g)].map((m) => m[1]));
  const KNOWN_DEAD = new Set([]);
  const used = new Map();
  for (const beat of BEAT_ORDER) {
    for (const c of COACH[beat]) {
      if (!c.done?.sig) continue;
      if (!used.has(c.done.sig)) used.set(c.done.sig, []);
      used.get(c.done.sig).push(`${beat}/${c.id}`);
    }
  }
  for (const [sig, cards] of used) {
    if (KNOWN_DEAD.has(sig)) continue;
    ok(produced.has(sig), `'${sig}' (${cards.join(', ')}) is noted somewhere in the client`);
  }
  for (const sig of KNOWN_DEAD) {
    ok(!produced.has(sig), `'${sig}' is still a KNOWN dead predicate: if it has a producer now, take it off this list`);
  }
  ok(KNOWN_DEAD.size === 0, 'and the dead list is empty: every card in the table can be completed by something the client really sends');
  ok(!used.has('hit'), 'and no card waits on `hit` any more: the dummy card ends on the server\'s sync');
}

console.log('\nCOACH 8c — every window a card waits on, and every control it lights, is one the page can draw');
{
  const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
  const html = read('../public/index.html');
  const jsDir = new URL('../public/js/', import.meta.url);
  const js = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js') && f !== 'coach.js')
    .map((f) => fs.readFileSync(new URL(f, jsDir), 'utf8')).join('\n');
  const ids = new Set([...html.matchAll(/\bid="([\w-]+)"/g), ...js.matchAll(/\bid="([\w-]+)"/g),
    ...js.matchAll(/\.id\s*=\s*['"]([\w-]+)['"]/g)].map((m) => m[1]));
  const classes = new Set();
  const addTokens = (str) => { for (const t of String(str).replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)) if (/^[\w-]+$/.test(t)) classes.add(t); };
  for (const m of html.matchAll(/\bclass="([^"]*)"/g)) addTokens(m[1]);
  for (const m of js.matchAll(/\bclass=\\?["']([^"'\\]*)\\?["']/g)) addTokens(m[1]);
  for (const m of js.matchAll(/\bclassName\s*\+?=\s*([^;\n]*)/g)) {
    for (const q of m[1].matchAll(/(['"`])((?:(?!\1).)*)\1/g)) addTokens(q[2]);
  }
  for (const m of js.matchAll(/\bclassList\.(?:add|toggle)\(\s*(['"`])([^'"`]*)\1/g)) addTokens(m[2]);
  const hasData = (name, value) => {
    const lit = value === undefined ? new RegExp(`\\bdata-${name}\\b`) : new RegExp(`\\bdata-${name}="${value}"`);
    if (lit.test(html) || lit.test(js)) return true;
    const camel = name.replace(/-(\w)/g, (_, c) => c.toUpperCase());
    if (!new RegExp(`\\.dataset\\.${camel}\\s*=`).test(js)) return false;
    return value === undefined || new RegExp(`['"]${value}['"]`).test(js);
  };
  // Why a selector cannot match, or null when every part of it is something the page can draw.
  const unresolved = (sel) => {
    const bad = [];
    for (const m of sel.matchAll(/#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)) {
      if (m[1] && !ids.has(m[1])) bad.push(`#${m[1]} is no element`);
      if (m[2] && !classes.has(m[2])) bad.push(`.${m[2]} is a class nothing draws`);
      if (m[3] && m[3].startsWith('data-') && !hasData(m[3].slice(5), m[4])) bad.push(`[${m[3]}${m[4] !== undefined ? `="${m[4]}"` : ''}] is never written`);
    }
    // A ring on "the first button in the window" is a ring on whatever happens to be first (it was
    // the header's Close): a lit control inside a shared window must be named, not counted.
    const last = sel.trim().split(/\s+/).pop();
    if (/^#win-/.test(sel) && /^[a-z]+$/.test(last)) bad.push(`ends on a bare <${last}>`);
    return bad.length ? bad.join('; ') : null;
  };
  // The fence bites: the selectors and the window that stalled Tansy, and the other stale names the
  // walk found, all fail it.
  ok(unresolved('#win-shop .shop-sell') !== null && !ids.has('win-shop'), 'the fence rejects the old Tansy targets: #win-shop is no element');
  ok(unresolved('#win-npc button') !== null, '…and a bare "#win-npc button", which lit the Close for "Take the job"');
  ok(unresolved('#win-inventory .inv-slot.is-new') !== null, '…and `.is-new`, a class the pack never drew');

  const mainSrc = read('../public/js/main.js');
  const watchedM = /const COACH_WINDOWS = \[([^\]]*)\]/.exec(mainSrc);
  const watched = new Set([...(watchedM ? watchedM[1].matchAll(/'([\w-]+)'/g) : [])].map((m) => m[1]).concat('emote-palette'));
  ok(!!watchedM, 'main.js still declares the windows the coach watches (COACH_WINDOWS)');
  for (const id of watched) ok(ids.has(id), `the watched window #${id} is an element in the page`);
  for (const beat of BEAT_ORDER) {
    for (const c of COACH[beat]) {
      const at = `${beat}/${c.id}`;
      if (c.done?.sig === 'window') {
        ok(ids.has(c.done.id), `${at} waits on #${c.done.id}, which is an element in the page`);
        ok(watched.has(c.done.id), `…and main.js watches it, so the signal can carry that id`);
      }
      const sels = [...(c.touch?.sel || []), ...(c.lack ? [c.lack.within, c.lack.sel] : [])];
      for (const sel of sels) {
        const why = unresolved(sel);
        ok(why === null, `${at} lights "${sel}"${why ? `: ${why}` : ', which the page can draw'}`);
      }
      if (c.lack) {
        const n = c.lack.line.trim().split(/\s+/).length;
        ok(n <= 6 && !/[.!?]$/.test(c.lack.line), `${at}'s lacking line is ≤ 6 words and imperative ("${c.lack.line}")`);
      }
    }
  }
}

// ===========================================================================
// 9 · THE QUEST-GIVEN LATCH SURVIVES "SAVE THIS SQWIRL"
// ===========================================================================
// The latch is keyed on the character's NAME (coach.js INTRO_KEY) because the name is this
// client's only stable character identity. Claiming a guest renames that character in place
// (net.js `case 'claimed'`), which left the squirrel that had already been given its first quest
// reading a key nobody ever wrote — so the card was handed out a second time on the next load.
// `carryIntroLatch` copies it across, and this walks every branch of that copy over a real
// localStorage shim so the KEY SHAPE is under test too, not just the branching.
console.log('\nCOACH 9 — the quest-given latch is carried across a rename');
{
  const cell = {};
  globalThis.localStorage = {
    getItem: (k) => (k in cell ? cell[k] : null),
    setItem: (k, v) => { cell[k] = String(v); },
  };
  const { carryIntroLatch } = coach;
  const KEY = (n) => `sqCoachGiven_${n}`;

  // The defect itself: a guest who was given the card, then claimed.
  cell[KEY('Acorn42')] = '1';
  ok(carryIntroLatch('Acorn42', 'Nutmeg') === true, 'a latched guest name carries its latch to the claimed name');
  ok(cell[KEY('Nutmeg')] === '1', '…and the new name reads as already-given, so the card is not handed out twice');
  ok(cell[KEY('Acorn42')] === '1', '…leaving the old key alone: a copy, not a move, so a half-written rename cannot lose it');

  // A player who claims BEFORE they are given the quest must still get it.
  ok(carryIntroLatch('Hazel', 'Filbert') === false, 'an unlatched name carries nothing');
  ok(cell[KEY('Filbert')] === undefined, '…so claiming early does not silently cost the player their first quest');

  // Nothing to do, and nothing to throw on.
  ok(carryIntroLatch('Acorn42', 'Acorn42') === false, 'a rename to the same name is a no-op');
  ok(carryIntroLatch('', 'Pecan') === false, 'a missing old name is a no-op rather than a latch on the empty string');
  ok(carryIntroLatch('Acorn42', '') === false, 'a missing new name is a no-op');
  ok(carryIntroLatch('Acorn42', undefined) === false, '…including an absent one, which is what a failed claim reply looks like');
  ok(cell[KEY('')] === undefined, 'and no empty-name key was ever written, which would latch EVERY future nameless read');

  // An existing latch is never rewritten — the claimed name may be a returning account.
  cell[KEY('Walnut')] = '1';
  ok(carryIntroLatch('Acorn42', 'Walnut') === false, 'a name that is already latched is left exactly as it is');

  // Private mode: storage throws on every touch. The card is shown, not remembered, and the
  // claim must not die on the way past.
  globalThis.localStorage = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
  };
  let threw = false;
  try { ok(carryIntroLatch('Acorn42', 'Nutmeg') === false, 'blocked storage carries nothing'); } catch { threw = true; }
  ok(!threw, '…and does not throw out of the claim handler, which would strand the rename half-applied');
  delete globalThis.localStorage;

  // The WIRE. carryIntroLatch is worth nothing unless the one event that renames calls it, and
  // calls it while the OLD name is still readable off the store.
  const NET = fs.readFileSync('public/js/net.js', 'utf8');
  const claimed = NET.slice(NET.indexOf("case 'claimed':"));
  const call = claimed.indexOf('coach.carryIntroLatch(');
  const rename = claimed.indexOf('store.me.name = msg.name');
  ok(call > -1, "net.js's 'claimed' case calls coach.carryIntroLatch");
  ok(call > -1 && rename > -1 && call < rename,
    '…BEFORE it overwrites store.me.name, or the old key it needs to read is already gone');

  // And the gate's own key is built from one shared shape, so the carry cannot drift from it.
  const SRC = fs.readFileSync('public/js/coach.js', 'utf8');
  ok((SRC.match(/sqCoachGiven_/g) || []).length === 1,
    'the latch key is spelled exactly once in coach.js — the carry and the gate cannot disagree about it');
}


// ===========================================================================
// 10 · WHERE — the beats that send a player somewhere carry the place
//
// Owner, live: "When it says jump the gap, where? When it says up the bark, where? What trunk or
// bark? The tutorial could use blinking, more obvious icons on the minimap explaining where to go."
// So the cards of beats 6 and 7 carry `at`, a tile in the nook: main.js hands it to minimap.js,
// which stands the world beacon on it and blinks an objective marker there, and turns the card's
// arrow toward it. The tiles are checked against the GENERATED zone here, so a re-authored nook
// fails in this file rather than pointing a player at a patch of grass.
// ===========================================================================
console.log('\nCOACH 10 — the place each beat is about, checked against the nook itself');
{
  const dun = await import('../shared/dungeon.js');
  const cue = await import('../public/js/climbcue.js');
  const d = dun.generateZone('firsthollow', 810502026);
  const hAt = (tx, ty) => dun.topHeightAt(d, tx, ty);

  const placed = [];
  for (const beat of BEAT_ORDER) for (const c of COACH[beat]) if (c.at) placed.push(`${beat}/${c.id}`);
  // Moved pin: the third climb card is `climb-down` since the tree calling made beat 7 climb-only.
  ok(placed.join() === 'tutHop/hop-go,tutHop/hop-jump,tutClimb/climb-latch,tutClimb/climb-up,tutClimb/climb-down,tutChest/chest-open,tutStash/stash-open,tutBoard/board-door,tutBoard/board-find,tutBoard/board-take',
    `exactly the ten cards that send a player somewhere carry a place (${placed.join(', ')})`);
  {
    const dz = dun.generateFirstHollow(810502026);
    const chest = (dz.pois.spawns || []).find((x) => x.kind === 'chest');
    ok(chest && COACH.tutChest[0].at.tile.join() === [chest.tx, chest.ty].join(), `the chest card stands on the nook's chest (${chest && [chest.tx, chest.ty]})`);
    const door = dz.pois.stations && dz.pois.stations.hollowdoor;
    ok(door && COACH.tutStash[0].at.tile.join() === [door.tx, door.ty].join(), `the Hollow card stands on the knothole (${door && [door.tx, door.ty]})`);
    ok(door && dz.tiles[door.ty * dz.W + door.tx] === 1, '…which is floor a player can walk to');
    const out = d.exits.find((e) => e.to === 'drey'), nb = JSON.parse(fs.readFileSync(new URL('../shared/levels/drey.json', import.meta.url), 'utf8')).pois.stations.noticeboard; // the baked town, which is the one served
    ok(COACH.tutBoard[0].at.tile.join() === [out.tx, out.ty].join(), `the portal card stands on the door to the Drey (${[out.tx, out.ty]})`);
    ok(COACH.tutBoard.slice(1).every((c) => c.at.zone === 'drey' && c.at.tile.join() === [nb.tx, nb.ty].join()), `the job cards stand on the Drey's noticeboard (${[nb.tx, nb.ty]})`);
  }
  for (const beat of ['tutHop', 'tutClimb']) {
    for (const c of COACH[beat]) {
      ok(c.at.zone === 'firsthollow' && Array.isArray(c.at.tile) && c.at.tile.length === 2 && c.at.tile.every(Number.isInteger),
        `${beat}/${c.id} names a tile of the nook (${c.at.tile})`);
      ok(typeof c.hint === 'string' && c.hint.length > 0, `…and a hint that says where it is ("${c.hint}")`);
      ok(c.arrow === true, '…and shows the direction arrow');
    }
  }

  // THE GAP. Both hop cards point at the slot: ground level, with the deck standing 1.5 either side.
  const [gx, gy] = COACH.tutHop[0].at.tile;
  ok(COACH.tutHop[1].at.tile.join() === [gx, gy].join(), 'both hop cards stand on the same spot: the gap is where you go AND what you jump');
  ok(hAt(gx, gy) === 0 && hAt(gx - 1, gy) === 1.5 && hAt(gx + 1, gy) === 1.5,
    `(${gx},${gy}) is the slot: ground level, with a 1.5 deck half either side of it`);
  const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
  ok(MAIN.includes(`const JUMP_SLOT_TILE = [${gx}, ${gy}];`),
    '…the same tile main.js already watches for the beat\'s own `atSlot` signal, so the marker and the signal cannot drift apart');

  // THE TRUNK. The latch card stands the player on the deck tile the grab tops out from: from its
  // centre, the F command's aim (climbcue) and the shared latch helper agree on a column with a
  // mantle. That is the difference between stepping onto the perch and hanging at 4.5.
  const [lx, ly] = COACH.tutClimb[0].at.tile;
  const stand = dun.tileToWorld(lx, ly);
  ok(hAt(lx, ly) === 1.5, `(${lx},${ly}) is a deck tile a squirrel can stand on`);
  const face = cue.nearestClimbFace(d, stand.x, stand.z, 1.5);
  const grab = face && dun.climbLatchTargetAt(d, stand.x, stand.z, face.aimX, face.aimZ, 1.5);
  ok(!!grab && cue.topsOutAt(d, grab.tx, grab.ty, grab.col), `…and from it the climb command grabs (${grab && [grab.tx, grab.ty]}), a column that TOPS OUT`);

  // THE PERCH, and that it is the very deck the grabbed column tops out onto.
  const [px, py] = COACH.tutClimb[1].at.tile;
  const m = grab && (grab.col.mantle || dun.mantleTargetAt(d, grab.tx, grab.ty, grab.col.top));
  const mt = m && dun.worldToTile(m.x, m.z);
  ok(hAt(px, py) === 4.5 && mt && mt.tx === px && mt.ty === py,
    `the climb card stands on (${px},${py}) at 4.5, which is exactly where that column puts you (${mt && [mt.tx, mt.ty]})`);

  // THE WAY DOWN. Moved pin (was the glide card's landing on open ground): since the tree calling
  // the beat is climb-only, and the third card points at the deck cell a hop off the perch lands
  // on: a walkable neighbour of the perch, below the server's ≥ 4 u perch line, so the landing is
  // what fires `drill perch`.
  const [ax, ay] = COACH.tutClimb[2].at.tile;
  const nearPerch = Math.abs(ax - px) + Math.abs(ay - py) === 1;
  ok(dun.isFloor(d, ax, ay) && hAt(ax, ay) === 1.5 && hAt(ax, ay) < 4 && nearPerch,
    `the way-down card points at (${ax},${ay}), the deck at 1.5 right beside the perch (${px},${py})`);

  // THE SIGNALS ARE UNTOUCHED. The server proves these; a place is a picture, never a predicate.
  const sig = (b, i) => JSON.stringify(COACH[b][i].done);
  ok(sig('tutHop', 0) === '{"sig":"atSlot"}' && sig('tutHop', 1) === '{"sig":"beat"}', 'the hop beat still completes on `atSlot` then the server');
  ok(sig('tutClimb', 0) === '{"sig":"climb","on":1}' && sig('tutClimb', 1) === '{"sig":"climb","on":0,"minElev":4}' && sig('tutClimb', 2) === '{"sig":"beat"}',
    'the climb beat still completes on the latch, the mantle above 4, and the server\'s own perch signal');

  // THE LIVE CARD'S PLACE follows the cursor, and goes out with the last card.
  const m2 = createCoach();
  m2.setBeat('tutClimb');
  const live = () => { const c = m2.card(); return c && c.at ? c.at.tile.join() : null; };
  ok(live() === [lx, ly].join(), 'the live place is the latch card\'s while that card is up');
  m2.note('climb', { on: 1 });
  ok(live() === [px, py].join(), '…the perch once the player is on the wall');
  m2.note('climb', { on: 0, elev: 4.5 });
  ok(live() === [ax, ay].join(), '…and the landing once they are on the perch');
  m2.note('beat', {});
  ok(live() === null && coach.cardTarget() !== undefined, '…and nothing at all once the beat is done');

  // THE BLINK the marker is drawn with: on, off, on. Under reduced motion it is simply on.
  const B = coach.OBJECTIVE_BLINK_MS;
  ok(coach.objectiveBlink(0, false) === true && coach.objectiveBlink(B + 1, false) === false && coach.objectiveBlink(2 * B + 1, false) === true,
    `the objective marker blinks on and off every ${B} ms, rather than fading (a fade at 3 px reads as ambience)`);
  ok([0, B + 1, 2 * B + 1, 9999].every((t) => coach.objectiveBlink(t, true) === true),
    '…and under prefers-reduced-motion it holds ON: a static marker, never a flicker');

  // THE WIRING. The coach says WHERE; main.js carries it to the module that draws places, and turns
  // the arrow. Neither belongs in this file, so both are pinned by shape.
  const SRC = fs.readFileSync('public/js/coach.js', 'utf8');
  ok(/const place = coach\.cardTarget\(\);[\s\S]{0,260}minimap\.setCoachTarget\(here\);/.test(MAIN),
    'main.js hands the live card\'s place to minimap.js on the same 4 Hz poll the beat sync rides');
  ok(/coach\.aimArrow\(!objective \|\| Math\.hypot\(dx, dz\) < TILE \? null/.test(MAIN),
    '…and turns the card\'s arrow toward it every frame, dropping it once the player is standing there');
  ok(/shown\.at \? ' <span class="coach-dir"/.test(SRC), 'a card with a place renders the turnable arrow; one without keeps the old onward glyph');
  ok(!/from '\.\/minimap\.js'/.test(SRC) && !/from '\.\/net\.js'/.test(SRC),
    'and coach.js still imports neither minimap.js nor net.js: it names the place, it does not draw it');
}

console.log('\nCOACH 11 — the zoom card completes on a real zoom, and only on a zoom');
{
  const ids = COACH.tutLook.map((c) => c.id);
  ok(ids.join() === 'look-drag,look-zoom,look-talk,look-accept',
    `the zoom card sits directly after the drag card (${ids.join(', ')})`);
  const card = COACH.tutLook[1];
  ok(card.line.keys === 'Scroll to zoom' && card.line.touch === 'Pinch to zoom',
    '…reading "Scroll to zoom" with a mouse and "Pinch to zoom" on a phone');
  ok(card.cap.kind === 'mouse' && card.cap.mode === 'wheel', '…with the mouse-wheel cap on desktop');
  ok(card.tglyph === '🤏', '…and a picture of the pinch on touch');
  ok(card.done.sig === 'zoom' && card.done.min > 0 && card.done.min <= 0.15,
    `…completing on a zoom past a SMALL threshold (${card.done.min} of |ln ratio|, about a 10% zoom)`);

  // Under the threshold nothing moves; the running total gets there.
  const m = createCoach();
  m.setBeat('tutLook');
  m.note('cam', {});
  ok(m.card().id === 'look-zoom', 'turning the camera lands on the zoom card');
  ok(m.note('zoom', { step: 0.04 }) === false, 'one stray wheel tick (0.04) does not complete it');
  ok(m.note('zoom', { step: 0.04 }) === false, '…nor does a second (0.08 in total)');
  ok(m.note('zoom', { step: 0.04 }) === true,
    '…the third crosses 0.1 and does: travel is summed, so a slow scroll gets there too');
  ok(m.card().id === 'look-talk', '…and the beat moves on to Burrnip');

  // A clamped zoom reports a zero step, and zero is not travel. Out counts as much as in.
  const m2 = createCoach();
  m2.setBeat('tutLook');
  m2.note('cam', {});
  for (let i = 0; i < 200; i++) m2.note('zoom', { step: 0 });
  ok(m2.card().id === 'look-zoom', 'a wheel rolled against the zoom stop (step 0) never completes it, however long');
  ok(m2.note('zoom', { step: -0.12 }) === true, '…while a real zoom OUT counts exactly as a zoom in does');

  // A zoom is not a turn: it never completes the drag card, and never pre-fills the zoom card.
  const m3 = createCoach();
  m3.setBeat('tutLook');
  ok(m3.note('zoom', { step: 5 }) === false && m3.card().id === 'look-drag',
    'zooming does NOT complete "Look around": the drag card wants the camera to turn');
  m3.note('cam', {});
  ok(m3.note('zoom', { step: 0.05 }) === false,
    '…and a zoom made before the card appeared does not count toward it: the total starts with the card');

  // The wire frame belongs to the turn alone.
  const m4 = createCoach();
  m4.setBeat('tutLook');
  m4.note('cam', {});
  ok(m4.wantsStep('look') === false, "the zoom card never asks for the beat's wire frame: the server goal is still the turn");

  // Optional: a player who walks to Burrnip first is not pinned here.
  const m5 = createCoach();
  m5.setBeat('tutLook');
  m5.note('cam', {});
  ok(m5.note('beat', {}) === true, 'turning in at Burrnip before zooming skips the zoom card…');
  ok(m5.card()?.id === 'look-accept', '…straight onto the Accept card, which a new player must still see');

  ok(matches({ sig: 'zoom', min: 0.1 }, 'zoom', { travel: 0.1 }) === true, 'matches(): travel AT the threshold counts');
  ok(matches({ sig: 'zoom', min: 0.1 }, 'zoom', { travel: 0.099 }) === false, 'matches(): just under it does not');
  ok(matches({ sig: 'zoom', min: 0.1 }, 'zoom', {}) === false, 'matches(): a zoom report with no travel does not');

  // THE WIRING in main.js: both zoom writers report the step they made, and the zoom branch
  // returns before the turn's wire frame and its `cam` note.
  const main = fs.readFileSync('public/js/main.js', 'utf8');
  const fn = main.slice(main.indexOf('const noteCamInput = ('), main.indexOf('const UI_SELECTOR'));
  const zb = fn.indexOf("coach.note('zoom', { step: zoomStep }); return;");
  ok(zb > 0 && zb < fn.indexOf("coach.wantsStep('look')") && zb < fn.indexOf("coach.note('cam')"),
    "noteCamInput reports a zoom as 'zoom' and returns BEFORE the turn's wire frame and 'cam'");
  ok((main.match(/noteCamInput\(Math\.abs\(Math\.log\(camZoomBase \/ before\)\)\);/g) || []).length === 2,
    '…and both zoom writers (the wheel, and zoomBy for pinch and +/−) pass the step they made, after the clamp');
}

// ===========================================================================
// 12 · THE CARD AND THE WINDOW IT IS ABOUT — never under it, never on its lit control
// ===========================================================================
// "Sell a berry" lights a button in Tansy's window, and her window grows a row for every thing in
// your pack. The v45 release run that found it: at 1280x720 with three Sell rows her window ran from
// y160 to y561, no room above or below, and the card's words were measured under something. So the
// pure placement (coach.js windowDock) is walked at every window height on both screens, and at each
// one the card must be out from under the window or drawn over it, inside the free band, and clear of
// the lit control.
console.log('\nCOACH 12 — the card clears the window its control is in, at any height');
{
  const { windowDock } = coach;
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  // The two screens as measured: the card's column and height, the floor (top of the controls under
  // its column, minus the gap) and the ceiling (bottom of the chrome over it, plus the gap).
  const SCREENS = [
    { name: 'desktop 1280x720', card: { left: 440, right: 840 }, h: 71, floor: 591, ceil: 156, win: { left: 340, right: 940 }, vh: 720, maxH: 0.76 },
    { name: 'phone 390x844', card: { left: 65, right: 325 }, h: 70, floor: 614, ceil: 191, win: { left: 16, right: 374 }, vh: 844, maxH: 0.68 },
  ];
  let cases = 0, under = 0, onLit = 0, outside = 0;
  for (const sc of SCREENS) {
    for (let wh = 180; wh <= Math.round(sc.vh * sc.maxH); wh += 12) {
      const top = Math.round(sc.vh / 2 - wh / 2), win = { ...sc.win, top, bottom: top + wh };
      // the lit Sell row anywhere inside the window, from the first row to the last
      for (let ly = win.top + 60; ly + 32 <= win.bottom - 10; ly += 24) {
        const lit = { left: sc.card.left + 270 > sc.card.right ? sc.card.left + 90 : sc.card.left + 270, right: sc.card.left + 360 > sc.card.right ? sc.card.left + 180 : sc.card.left + 360, top: ly, bottom: ly + 32 };
        const at = windowDock({ card: sc.card, h: sc.h, win, floor: sc.floor, ceil: sc.ceil, lit });
        cases++;
        if (!at) { under++; continue; }
        const box = { ...sc.card, top: at.top, bottom: at.top + sc.h };
        if (!at.over && overlap(box, win)) under++;
        if (overlap(box, lit)) onLit++;
        if (box.top < sc.ceil || box.bottom > sc.floor) outside++;
      }
    }
  }
  ok(cases > 100, `walked ${cases} window heights x lit-row positions on two screens`);
  ok(under === 0, `the card is never left under the window (${under})`);
  ok(onLit === 0, `the card never lands on the lit control (${onLit})`);
  ok(outside === 0, `…and always inside the band between the chrome and the controls (${outside})`);
  // The release run's own numbers: three Sell rows, the lit Sell 1 at y408-438.
  const rel = windowDock({ card: { left: 440, right: 840 }, h: 71, win: { left: 340, right: 940, top: 160, bottom: 561 }, floor: 591, ceil: 156,
    lit: { left: 715, right: 808, top: 408, bottom: 438 } });
  ok(rel && rel.over && rel.top === 520, `the release case: over her window's foot, at y520 (${JSON.stringify(rel)})`);
  // A short window: the card simply moves below it.
  const short = windowDock({ card: { left: 440, right: 840 }, h: 71, win: { left: 340, right: 940, top: 250, bottom: 470 }, floor: 591, ceil: 156, lit: null });
  ok(short && !short.over && short.top === 476, 'a short window: the card sits just below it, not over it');
  // The character panel is never drawn over.
  // On a desk the card sits along the pack's foot instead: seen, and off its rail and its cells.
  { const foot = windowDock({ card: { left: 440, right: 840 }, h: 64, win: { left: 280, right: 1000, top: 58, bottom: 662 }, floor: 591, ceil: 6, panel: true, foot: 714 });
    ok(!!foot && foot.over && foot.top >= 662 - 24 && foot.top + 64 <= 714, `the pack at 1280x720 leaves the card its foot (${JSON.stringify(foot)})`); }
  ok(windowDock({ card: { left: 440, right: 840 }, h: 71, win: { left: 300, right: 980, top: 70, bottom: 630 }, floor: 591, ceil: 156, panel: true }) === null,
    'the character panel is never covered: the card stays where it was');
  const src = fs.readFileSync(new URL('../public/js/coach.js', import.meta.url), 'utf8');
  ok(/const at = windowDock\(\{ card: own, h, win, floor, ceil, lit, panel: win\.panel, foot: .*\}\);/.test(src), 'and the live dock asks windowDock, with the real lit control');
}

console.log(failed ? `\nCOACH FAIL (${failed})` : '\n✓ the coach: ten beats, one lit control at a time, completing on the action and never on a clock');
process.exit(failed ? 1 : 0);
