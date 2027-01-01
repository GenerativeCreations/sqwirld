// THE COACH, FRONT AND CENTRE — the three claims the centring pass added, pinned.
//
// test/coach.mjs already walks the card TABLE headlessly and is untouched by this wave. What that
// suite cannot see is everything the pass added AROUND the table:
//
//   §1  THE TRACKER'S READY STATE. "look around 1/1 part of quest unclear how to complete"
//       (owner, live). A met counter on a quest that still has to be carried somewhere is a
//       contradiction, and a player reads a contradiction as a bug. ui.js's `readyLine` is the
//       fix and it is a PURE function over one quest row, so it is tested as one — lifted out of
//       the shipped file rather than paraphrased, the house pattern (test/greetercard.mjs §3,
//       test/controlshelper.mjs §4).
//
//   §2  THE QUEST-RECEIVED LATCH. "I expect a quest when you load in that teaches you how to
//       move." The window opens ONCE per character and never again, and the second way out — the
//       player's first step — is the one that matters, because a tutorial standing in front of
//       the lesson it teaches is the exact defect the coach exists to remove. "Once, ever" is a
//       claim about a latch, and a latch that has grown a DOM and a localStorage around it cannot
//       be tested at all; `createIntroGate` takes its storage as two functions for precisely that
//       reason, so this walks open → dismiss → re-sync → reload with no browser.
//
//   §3  BURRNIP'S GOLD ? IS REAL. The brief said to VERIFY the world marker already goes `ready`
//       the moment the camera goal is met, and extend it if not. It does — no code changed — and
//       "verified by reading zoneQuestMarkers" is worth nothing six months from now, so it is
//       verified over a real socket against a real server instead: turn the camera, read the
//       `markers` map on the very next `quests` frame.
//
// Run: node test/coachcenter.mjs
// The server port is picked free at run time by test/_server.mjs, which also makes the child PROVE
// it is ours before a single assertion runs; nothing here is pinned to 9000.

import { tmpdir as sqwTmpdir } from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import { WebSocket } from 'ws';
import { fileURLToPath } from 'node:url';
import { startServer, waitReady, waitForIn } from './_server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// coach.js is a BROWSER module (root-absolute '/shared/…' imports). Same loader hook
// test/coach.mjs and test/tutorialwalk.mjs use, so the module under test is the file that ships.
register('./_threehook.mjs', import.meta.url);
const { createIntroGate, INTRO_BEAT } = await import('../public/js/coach.js');

// ===========================================================================
console.log('COACH-CENTRE 1 — the tracker says what is LEFT, not what is finished');
// ===========================================================================
//
// `readyLine` is lifted out of the shipped ui.js and run against a stub `store`. Lifting rather
// than importing is deliberate: ui.js pulls in three.js-adjacent module graphs and a DOM, and a
// paraphrase of the rule would pass while the shipped rule rotted. If the function is renamed or
// its shape changes, the lift fails loudly here rather than silently testing nothing.
{
  const UI = read('public/js/ui.js');
  const grab = (re, what) => {
    const m = re.exec(UI);
    if (!m) { ok(false, `could not lift ${what} out of ui.js — it has been renamed or reshaped`); return ''; }
    return m[0];
  };
  const src = [
    grab(/const GIVER_HOME = \{[\s\S]*?\};/, 'GIVER_HOME'),
    grab(/function giverName\(key\) \{[\s\S]*?\n\}/, 'giverName'),
    grab(/export function readyLine\(quest\) \{[\s\S]*?\n\}/, 'readyLine'),
  ].join('\n').replace(/\bexport /g, '');
  ok(src.length > 200, `lifted the shipped ready-state rule out of ui.js (${src.length} chars)`);

  // The NPC registry the client already holds: keyed by server id, `data.key` is the flat giver
  // key the quest row carries. Two NPCs, so the lookup has to actually match rather than take
  // the first thing it finds.
  const npcs = new Map([
    [11, { data: { key: 'tansy', name: 'Tansy' } }],
    [12, { data: { key: 'burrnip', name: 'Burrnip' } }],
  ]);
  const readyLine = Function('store', `${src}\nreturn readyLine;`)({ npcs });

  const q = (o) => ({ id: 'tutLook', name: 'Look Around', giver: 'burrnip', n: 0, need: 1, ...o });

  // THE BUG, AS REPORTED. tutLook's camera goal is met — 1/1 — and the beat is turned in AT
  // Burrnip by proximity. The row used to say "1/1" and stop, which is where the owner got stuck.
  ok(readyLine(q({ n: 1, need: 1 })) === '✓ Talk to Burrnip',
    'a MET goal with a giver reads "✓ Talk to Burrnip" — the errand, not the arithmetic');
  ok(readyLine(q({ n: 0, need: 1 })) === null,
    '…and an UNMET goal is left entirely alone, so the row still counts while there is counting to do');
  ok(readyLine(q({ n: 3, need: 2 })) === '✓ Talk to Burrnip',
    '…over-shooting the count is still ready (the server\'s questReady compares the same way: >=)');
  ok(readyLine(q({ n: 2, need: 2, giver: 'tansy' })) === '✓ Talk to Tansy',
    '…and it names the quest\'s OWN giver, not a hardcoded Burrnip');

  // CORRECT-OR-OMIT, the rule this codebase applies everywhere a name might not resolve.
  ok(readyLine(q({ n: 1, need: 1, giver: 'oldmast' })) === '✓ Ready to hand in',
    'a giver who is not in this zone has no name we can trust — the row says so rather than inventing one');
  ok(readyLine(q({ n: 1, need: 1, giver: undefined })) === '✓ Ready to hand in',
    '…and a quest with no giver at all (a board job) gets the same honest fallback');
  ok(readyLine(q({ n: 1, need: 1, giver: 'noticeboard' })) === '✓ Talk to the noticeboard',
    '…while the board, which is a giver but not a squirrel, is named from the one place that knows');
  ok(readyLine(null) === null, 'and no quest is not a crash');

  // THE STATE IS UNREACHABLE FOR AN AUTO BEAT, and that is why the server needed no new field:
  // autoTurnIn fires inside the same questProgress call that met the count and only THEN syncs,
  // so a client never observes n>=need for one. Asserted against the server source, because if
  // that ordering ever changes, every auto beat would flash "✓ Talk to Burrnip" for one frame.
  const QUESTS = read('server/quests.js');
  const prog = QUESTS.slice(QUESTS.indexOf('export function questProgress'));
  const autoAt = prog.indexOf('autoTurnIn(p, id, def)');
  const syncAt = prog.indexOf('syncQuests(p)');
  ok(autoAt > 0 && (syncAt < 0 || autoAt < syncAt),
    'an `auto` beat turns in BEFORE the sync that would have shown it as ready — the flash is structurally impossible');
}

// ===========================================================================
console.log('\nCOACH-CENTRE 2 — the quest you are GIVEN opens once per character, ever');
// ===========================================================================
{
  ok(INTRO_BEAT === 'tutMove', "the window is for the movement beat and nothing else (it is the only force-accepted one)");

  // The injected store, standing in for `localStorage` keyed on the character name.
  const mkGate = (seen = {}) => {
    let key = 'Nutkin';
    const gate = createIntroGate({ read: () => !!seen[key], write: () => { seen[key] = 1; } });
    return { gate, seen, as(n) { key = n; } };
  };
  const sync = { active: [{ id: 'tutMove', name: 'Paws Under You', text: 'Up you get, fluffball.' }] };
  const later = { active: [{ id: 'tutHunt', name: 'Bonk the Mice' }] };

  {
    const { gate, seen } = mkGate();
    ok(gate.sync({ active: [] }) === null, 'a sync with no quests at all shows nothing — and does NOT settle');
    const given = gate.sync(sync);
    ok(given && given.id === 'tutMove', 'the first sync carrying tutMove hands back the quest to show');
    ok(gate.open === true, '…and the gate reports itself open, so the caller need not track that');
    ok(seen.Nutkin === 1, '…latched at OPEN time, not at dismiss — a crash mid-read is not a reason to re-teach');
    ok(gate.sync(sync) === null, 'every later sync of the same quest is silent — the 4 Hz poll cannot re-open it');
    ok(gate.dismiss() === true, '"Got it" (or the first step) closes it, and says that it was the one that did');
    ok(gate.open === false, '…the gate is shut');
    ok(gate.dismiss() === false,
      '…and a SECOND dismiss is false — which is what stops the movement watcher closing a window the player opened later');
    ok(gate.sync(sync) === null, 'and it never comes back in this session');
  }

  // A RELOAD. New gate, same character, the latch survives in storage.
  {
    const seen = { Nutkin: 1 };
    const { gate } = mkGate(seen);
    ok(gate.sync(sync) === null, 'a character who has already been given it is never shown it again, across reloads');
    ok(gate.open === false, '…and nothing opens');
  }

  // TWO SQUIRRELS ON ONE MACHINE ARE TWO FIRST SESSIONS. The latch is per character name, not
  // per browser — a shared-computer household would otherwise silently skip the tutorial's
  // opening for everyone after the first player.
  {
    const seen = { Nutkin: 1 };
    const h = mkGate(seen);
    h.as('Acorn');
    const given = h.gate.sync(sync);
    ok(given && given.id === 'tutMove', 'a DIFFERENT character on the same machine still gets their own first quest');
  }

  // A RETURNING PLAYER, MID-CHAIN. They are past tutMove, so there is nothing to give — and the
  // gate must not sit armed waiting for a beat that will never come back round.
  {
    const { gate, seen } = mkGate();
    ok(gate.sync(later) === null, 'a player carrying a LATER beat is shown nothing');
    ok(seen.Nutkin === undefined, '…and nothing is latched for them, so a fresh alt is unaffected');
  }

  // THE WIRING, at both ends. The gate is only useful if somebody opens the window and somebody
  // closes it on the first step; both live in main.js, because coach.js owns neither ui.js nor
  // the DOM (the same division of labour `wantsStep('look')` uses for the one wire frame).
  const MAIN = read('public/js/main.js');
  const COACH = read('public/js/coach.js');
  const UI = read('public/js/ui.js');
  ok(/const given = coach\.wantsIntro\(\);/.test(MAIN) && /ui\.renderQuestGiven\(given,/.test(MAIN),
    'main.js opens the window off coach.wantsIntro() — coach.js never imports ui.js');
  ok(/function coachWatchMove\(dir\) \{[\s\S]{0,900}?coach\.dismissIntro\(\)/.test(MAIN),
    '…and the first MOVEMENT input dismisses it, so a player already walking is never blocked');
  ok(/ui\.closeQuestGiven\(\)/.test(MAIN) && /export function closeQuestGiven\(\)/.test(UI),
    '…through a latched close, because #win-npc is a shared tenement and may be showing a shop by then');
  ok(/questGivenUp = false;/.test(UI.slice(UI.indexOf('function npcWin(cut)'), UI.indexOf('function wireClose'))),
    '…and the latch is cleared at npcWin(), the ONE point every tenant fetches the window through');
  ok(!/from '\.\/ui\.js'/.test(COACH), 'coach.js still imports no ui.js — the announce/open split is real, not decorative');
  ok(/export function renderQuestGiven/.test(UI) && !/qaccept/.test(UI.slice(UI.indexOf('export function renderQuestGiven'), UI.indexOf('function npcWin') > 0 ? UI.length : UI.length).slice(0, 1600)),
    'the card sends NO qaccept — it is a receipt for a beat the server already accepted, so nothing can desync');
}

// ===========================================================================
console.log('\nCOACH-CENTRE 3 — Burrnip really does light up the moment the camera goal is met');
// ===========================================================================
//
// Layer three of the "1/1, now what?" fix, and the only one that needed VERIFYING rather than
// writing: zoneQuestMarkers already resolves a chain beat whose count is met to 'ready', and
// entities.js already draws 'ready' as the gold ?. Reading that and believing it is worth nothing
// in six months, so it is proved over a socket against a real server.
{
  const srvState = await startServer({
    dataDir: `${sqwTmpdir()}/sqw-coachcentre-${process.pid}-${Date.now()}`,
    env: { ADMIN_TOKEN: '' },
    cwd: ROOT,
  });
  const { port, dataDir } = srvState;
  fs.mkdirSync(dataDir, { recursive: true });
  const srv = srvState.srv;
  const ready = await waitReady(srvState);
  if (!ready) {
    console.log(`  ! no scratch server on ${port} (stderr: ${(srvState.err || '(none)').slice(-300)})`);
    ok(false, `a scratch server is up on ${port}`);
  } else {
    ok(true, `a scratch server is up on ${port}`);
    const frames = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.on('message', (raw) => { try { frames.push(JSON.parse(raw.toString())); } catch { /* non-JSON */ } });
    await new Promise((res) => { ws.on('open', res); ws.on('error', res); });
    ws.send(JSON.stringify({ t: 'join', guest: true, look: { fur: 2 } }));

    // Same bounded frame wait, now the shared one (test/_server.mjs waitForIn) so this suite and
    // abilitydispatch cannot drift apart on how long "wait for the frame" means.
    const waitFor = (pred, ms = 10000) => waitForIn(frames, pred, ms);
    const welcome = await waitFor((m) => m.t === 'welcome', 12000);
    ok(!!welcome && welcome.zone?.id === 'firsthollow', 'a guest wakes in the First Hollow');
    // The nook's guide, read off the join payload so the marker can be looked up by his SERVER
    // id rather than by guesswork — `markers` is keyed by id, `key` is the flat giver key.
    const burrnip = (welcome?.zone?.npcs || []).find((n) => n.key === 'burrnip');
    ok(!!burrnip, `Burrnip is in the zone payload (${(welcome?.zone?.npcs || []).length} NPCs)`);

    // BEFORE — the control for the assertion at the bottom. tutMove is the live beat and tutLook
    // has not been accepted, so he is showing the in-progress glyph and not the turn-in one.
    const before = await waitFor((m) => m.t === 'quests' && m.active?.some((a) => a.id === 'tutMove'), 10000);
    ok(!!before, 'the fresh guest is already carrying tutMove — force-accepted at spawn, which is what the given-window is for');
    ok(!!before && !!burrnip && before.markers?.[burrnip.id] !== 'ready',
      `…and Burrnip is NOT yet gold-? (marker: ${JSON.stringify(before?.markers?.[burrnip?.id] ?? null)})`);

    // WALK FOUR WAYS. The server credits the heading of MOTION off the displacement it actually
    // performed (game.js noteMoveSegment: ≥1 unit of ground, ≥60° off the last credited heading),
    // so this steps out and back on two axes — four headings — resyncing from the server's own
    // snapshot each time, exactly as test/tutorialwalk.mjs's walker does. tutMove is `next:'auto'`,
    // so finishing it accepts tutLook with no dialog.
    const myId = welcome?.id;
    const home = { x: welcome?.zone?.x ?? 0, z: welcome?.zone?.z ?? 0 };
    const at = { ...home };
    const resync = () => {
      for (let i = frames.length - 1; i >= 0; i--) {
        const row = frames[i].t === 's' && (frames[i].p || []).find((r) => r[0] === myId);
        if (row) { at.x = row[1]; at.z = row[2]; return; }
      }
    };
    const stepTo = async (x, z) => {
      ws.send(JSON.stringify({ t: 'm', d: [x, z, Math.atan2(x - at.x, z - at.z), 1, 0, 0] }));
      await sleep(200);
      resync();
    };
    for (const [dx, dz] of [[0, 1.6], [0, -1.6], [1.6, 0], [-1.6, 0]]) {
      // Two nudges per heading: one unit of walked ground is what closes a segment, and the
      // server's clamp may eat part of the first.
      for (let i = 0; i < 3; i++) await stepTo(at.x + dx, at.z + dz);
    }
    const look = await waitFor((m) => m.t === 'quests' && m.active?.some((a) => a.id === 'tutLook'), 12000);
    ok(!!look, 'four headings finish the movement beat and the chain auto-accepts tutLook — the camera beat');

    if (look) {
      const mk2 = frames.length;
      ws.send(JSON.stringify({ t: 'coach', step: 'look' }));
      const until = Date.now() + 8000;
      let met = null;
      while (!met && Date.now() < until) {
        met = frames.slice(mk2).find((m) => m.t === 'quests'
          && m.active?.some((a) => a.id === 'tutLook' && (a.n || 0) >= (a.need || 1)));
        if (!met) await sleep(25);
      }
      ok(!!met, 'the camera goal reads 1/1 the moment the client reports the turn');
      // THE WHOLE POINT. The count is met, the beat is still active (it is turned in AT him), and
      // the server has ALREADY moved his marker to `ready` — which entities.js draws as the gold
      // ?. So the world layer of "1/1 — unclear how to complete" needed no code, only proof.
      ok(!!met && !!burrnip && met.markers?.[burrnip.id] === 'ready',
        '…and on that SAME frame Burrnip is `ready` — the gold ? the player has to walk to '
        + `(marker: ${JSON.stringify(met?.markers?.[burrnip?.id] ?? null)})`);
    }
    try { ws.close(); } catch { /* closing */ }
  }
  try { srv.kill(); } catch { /* already gone */ }
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* best-effort */ }
}

// ===========================================================================
console.log('\nCOACH-CENTRE 4 — a real camera drag actually reports the camera beat');
// ===========================================================================
//
// A SHIPPED BLOCKER, found by driving a real right-drag in headless Chrome while capturing the
// stills for this pass — not by a test, because every test in the repo sends {t:'coach',
// step:'look'} by hand (test/tutorialwalk.mjs §2 does exactly that, which is why the suite was
// green while beat 2 was uncompletable in the actual game).
//
// main.js's noteCamInput had the two calls the wrong way round:
//
//     coach.note('cam');                                    // ← advances PAST the look card
//     if (coach.wantsStep('look')) net.netSend(...);         // ← asks the NEXT card
//
// `wantsStep` answers about the LIVE card ("is the card on screen the one whose predicate is
// `cam`?"). Once `note('cam')` has advanced the cursor, the live card is look-talk, whose
// predicate is `beat` — so the answer was always false, the frame was never sent, and tutLook's
// `{kind:'coach', sig:'look'}` goal (which nothing else on the wire credits) sat at 0/1 for
// every player who turned their camera. Measured live: right-drag → coach card advanced to
// "Go find Burrnip", server still reporting tutLook 0/1 and Burrnip still `active`.
//
// Pinned two ways, because either alone is weak: the ORDER in the shipped file, and the
// BEHAVIOUR through the real machine, so a future refactor that keeps the order but breaks the
// meaning still fails.
{
  const MAIN = read('public/js/main.js');
  const fn = MAIN.slice(MAIN.indexOf('const noteCamInput = ('), MAIN.indexOf('const UI_SELECTOR'));
  const wants = fn.indexOf('coach.wantsStep(\'look\')');
  const note = fn.indexOf('coach.note(\'cam\')');
  ok(wants > 0 && note > 0, 'found both calls in noteCamInput');
  ok(wants < note,
    'the wire frame is asked for BEFORE the card is advanced — the other order asks the next card and never sends');

  // …and the same claim, through the real machine rather than through a regex.
  const { createCoach } = await import('../public/js/coach.js');
  const m = createCoach();
  m.setBeat('tutLook');
  ok(m.card().id === 'look-drag', 'the camera beat opens on the drag card');
  ok(m.wantsStep('look') === true, 'asked while THAT card is live, the machine wants the frame');
  m.note('cam');
  // (look-zoom since the zoom card landed between them; its predicate is `zoom`, so the point stands.)
  ok(m.card().id === 'look-zoom', '…and the same input advances past the drag card, to the zoom card');
  ok(m.wantsStep('look') === false,
    'asked after the advance it wants nothing — which is the bug, stated as the machine sees it');

  // The other half of `wantsStep`'s contract, unchanged: at most once per live card, so a player
  // who keeps dragging cannot spam the socket.
  const m2 = createCoach();
  m2.setBeat('tutLook');
  ok(m2.wantsStep('look') === true && m2.wantsStep('look') === false,
    'and it is still ONCE per card — a held drag sends one frame, not sixty');
}

console.log(failed
  ? `\nCOACH-CENTRE FAIL (${failed})`
  : '\n✓ the tracker names the errand, the first quest is GIVEN exactly once, and the guide lights up when the goal is met');
process.exit(failed ? 1 : 0);
