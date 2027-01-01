
import { tmpdir as sqwTmpdir } from 'node:os';
import { WebSocket } from 'ws';
import { startServer, stopServer, waitReady } from './_server.mjs';
import fs from 'node:fs';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// ---------------------------------------------------------------------------
// Part 1 — the client binding (public/js/keybinds.js, imported straight into Node)
//
// keybinds.js is pure logic with no DOM beyond localStorage, so it loads here as-is. Each case
// needs its OWN module instance because the migration runs once at import time, hence the
// cache-busting query on the specifier (ESM caches by resolved URL, query included).
// ---------------------------------------------------------------------------
let fakeStore = {};
globalThis.localStorage = {
  getItem: (k) => (k in fakeStore ? fakeStore[k] : null),
  setItem: (k, v) => { fakeStore[k] = String(v); },
};
const loadKeybinds = async (tag, seed = {}) => {
  fakeStore = { ...seed };
  return import(`../public/js/keybinds.js?case=${tag}`);
};

console.log('W11-E1 part 1: the panel digit strip (client binding)');
{
  const kb = await loadKeybinds('fresh');

  const one = kb.hotbarActionFor('Digit1');
  ok(one && one.kind === 'attack', "key 1 maps to the ATTACK slot — hotbarActionFor('Digit1') === {kind:'attack'} (this is the binding the whole feature rests on)");

  ok(kb.HOTBAR_ATTACK_KEY === 'Digit1', 'the attack slot advertises Digit1 as its key (ui.js labels the slot from this constant, so the label can never drift from the binding)');

  // SLOT 2 IS BLOCK (this wave). Owner: "block should also be 2 on your action bar, so 1 to attack
  // and 2 to block." The kind is what main.js switches on, so it is the thing worth pinning.
  const two = kb.hotbarActionFor('Digit2');
  ok(two && two.kind === 'block', "key 2 maps to the BLOCK slot — hotbarActionFor('Digit2') === {kind:'block'}");
  ok(kb.HOTBAR_BLOCK_KEY === 'Digit2', 'the block slot advertises Digit2 as its key (ui.js labels the slot from this constant, so the cap cannot drift from the binding)');

  const cons = ['Digit3', 'Digit4', 'Digit5'].map((c) => kb.hotbarActionFor(c));
  ok(cons.every((r, i) => r && r.kind === 'consumable' && r.slot === i),
    'the three consumable slots shifted to keys 3–5, in order (slot indexes 0,1,2 — main.js indexes state.hotbarMap with these)');

  ok(kb.hotbarActionFor('Digit6') === null && kb.hotbarActionFor('KeyQ') === null,
    'a key outside the strip is not a panel slot (Digit6 belongs to an ability now; KeyQ to the camera)');

  // Digit5 can only be the third consumable if no ability is still parked on it.
  const abilityKeys = [kb.BIND.ability1, kb.BIND.ability2, kb.BIND.ability3];
  ok(!abilityKeys.includes('Digit5'),
    `no ability sits on Digit5 any more — it is the third consumable slot (abilities: ${abilityKeys.join(', ')})`);
  ok(abilityKeys.join(',') === 'Digit6,Digit7,Digit8', 'default abilities moved 5–7 → 6–8');
  ok(!abilityKeys.includes('Digit2'), '…and none of them sits on the block slot either');

  // Precedence: a rebindable action always outranks a panel digit. main.js checks actionFor()
  // first and only falls through to the strip, so hotbarActionFor must agree or the two would
  // disagree about who owns a contested key.
  kb.setBind('bag', 'Digit1');
  ok(kb.hotbarActionFor('Digit1') === null,
    'a player who rebinds a real action ONTO Digit1 wins it — the panel strip yields, exactly as main.js\'s if/else order does');
  // …and the same for the block slot, which matters more than it looks: main.js's per-frame hold
  // asks hotbarActionFor rather than comparing the code, so this is what stops a rebound `2` from
  // both opening a panel AND raising a guard.
  kb.setBind('specs', 'Digit2');
  ok(kb.hotbarActionFor('Digit2') === null, 'a real action rebound onto Digit2 takes it from the block slot too');
}

{
  // v1 → v3, in one load. Simulates a returning player who opened the Controls tab back when the
  // abilities defaulted to 4–6: setBind persists the WHOLE BIND object, so their blob pins the old
  // keys. They have to ride BOTH hops (4 → 5 → 6), which is exactly why the v3 pass reads the live
  // value rather than the frozen snapshot a second time.
  const legacy = {
    squirrelKeybinds: JSON.stringify({
      moveUp: 'KeyW', attack: 'KeyV', jump: 'Space',
      ability1: 'Digit4', ability2: 'Digit5', ability3: 'Digit6',
      bag: 'KeyI', bestiary: 'KeyH', // rebound something once → whole snapshot persisted
    }),
    // no version key at all — that IS the v1 marker
  };
  const kb = await loadKeybinds('legacy', legacy);
  ok([kb.BIND.ability1, kb.BIND.ability2, kb.BIND.ability3].join(',') === 'Digit6,Digit7,Digit8',
    'v1→v3: a blob still on the 4–6 defaults rides both hops to 6–8 (stopping at 5–7 would leave Digit5 shadowing a consumable slot)');
  const c3 = kb.hotbarActionFor('Digit5');
  ok(c3 && c3.kind === 'consumable' && c3.slot === 2, 'v1→v3: Digit5 is genuinely free for the third consumable afterwards');
  const blk = kb.hotbarActionFor('Digit2');
  ok(blk && blk.kind === 'block', '…and Digit2 genuinely reaches the block slot');
  ok(kb.BIND.bestiary === 'KeyH' && kb.BIND.attack === 'KeyV', 'v1→v3 touches ONLY the three ability binds — every other stored key survives');
  ok(fakeStore.squirrelKeybindsV === '3', 'the migration stamps the schema version so it runs exactly once');
}

{
  // v2 → v3 on its own: the wave's own returning player, stamped v2, sitting on 5–7.
  const v2 = {
    squirrelKeybinds: JSON.stringify({ moveUp: 'KeyW', ability1: 'Digit5', ability2: 'Digit6', ability3: 'Digit7', mute: 'KeyM' }),
    squirrelKeybindsV: '2',
  };
  const kb = await loadKeybinds('v2', v2);
  ok([kb.BIND.ability1, kb.BIND.ability2, kb.BIND.ability3].join(',') === 'Digit6,Digit7,Digit8',
    'v2→v3 migration: the v2 ability defaults 5–7 move to 6–8, clearing Digit5 for the third consumable');
  ok(kb.BIND.mute === 'KeyM' && kb.BIND.moveUp === 'KeyW', '…and nothing else in the snapshot moves');
  ok(fakeStore.squirrelKeybindsV === '3', '…and the blob is restamped to 3');
}

{
  // A deliberate choice is not a default and must survive untouched — the promise both hops make.
  const chosen = {
    squirrelKeybinds: JSON.stringify({ ability1: 'KeyZ', ability2: 'Digit6', ability3: 'Digit7' }),
    squirrelKeybindsV: '2',
  };
  const kb = await loadKeybinds('chosen', chosen);
  ok(kb.BIND.ability1 === 'KeyZ', 'a key the player deliberately picked is left alone (only binds still sitting on the old DEFAULT are moved)');
  ok(kb.BIND.ability2 === 'Digit7' && kb.BIND.ability3 === 'Digit8', '…while the two still on defaults beside it still move');
}

{
  // The same promise one version deeper: a v1 player whose ability1 was deliberately NOT the v1
  // default. The v2 pass left it alone, so the v3 pass must too — otherwise the older the player,
  // the more likely we confiscate the key they chose.
  const kb = await loadKeybinds('v1chosen', {
    squirrelKeybinds: JSON.stringify({ ability1: 'Digit5', ability2: 'Digit4', ability3: 'Digit6' }),
  });
  ok(kb.BIND.ability1 === 'Digit5', 'a v1 player who deliberately picked Digit5 keeps it — neither hop applies to a non-default');
  ok(kb.BIND.ability3 === 'Digit8', '…while their default-sitting ability3 still rides 6 → 7 → 8');
}

{
  // Idempotence: a blob already stamped v3 is not touched by anything above.
  const kb = await loadKeybinds('v3', {
    squirrelKeybinds: JSON.stringify({ ability1: 'Digit6', ability2: 'Digit7', ability3: 'Digit8' }),
    squirrelKeybindsV: '3',
  });
  ok([kb.BIND.ability1, kb.BIND.ability2, kb.BIND.ability3].join(',') === 'Digit6,Digit7,Digit8',
    'a v3 blob is left exactly as it is — the migrations run once, not on every boot');
}

// ---------------------------------------------------------------------------
// Part 1c — ATTACK HAS NO DEFAULT LETTER ANY MORE.
//
// Owner, live: "change the 'v' attack to just 1 or left click to attack (reduce the controls and
// simplify)." W11-E1 put the basic attack on the hotbar's leftmost slot precisely because nothing
// on screen said how to swing; once key 1 is DRAWN with its own key cap, a third way in that
// exists only as a letter on a card is a line of controls copy buying nothing. So `attack` ships
// as `null` — a real, first-class value in the table, not a hole — and the row survives in the
// Controls tab as a spare a player can fill.
//
// DELIBERATELY NO MIGRATION, and this is the half worth pinning: the version gate exists for a
// default that moves ONTO a key another control now owns. This one moves OFF a key. A stored
// `attack:'KeyV'` is now the ONLY way anyone has V at all, and Object.assign(BIND, DEFAULTS,
// stored) already lets it win — so the do-nothing path is exactly the behaviour the ask wants,
// and a migration here could only confiscate a bind someone chose.
// ---------------------------------------------------------------------------
console.log('\nCONTROLS SIMPLIFY: attack is key 1 or left-click — no default letter');
{
  const kb = await loadKeybinds('noattack');
  ok(kb.BIND.attack === null, 'a fresh client gets NO keyboard attack bind (was KeyV, before that Space)');
  ok(kb.actionFor('KeyV') === null, "…so V does nothing: actionFor('KeyV') finds no action");
  ok(kb.actionFor(null) === null, '…and a null bind can never be matched by a keydown, whose `code` is always a string');
  ok(kb.keyName(kb.BIND.attack) === 'None', 'the Controls tab renders the empty row as "None" rather than blank or "null"');
  ok(kb.ACTIONS.some(([a]) => a === 'attack'), '…and the Attack row is still LISTED, so the key is one click away from coming back');

  const one = kb.hotbarActionFor('Digit1');
  ok(one && one.kind === 'attack', 'key 1 still reaches the attack — removing the letter did not remove the key that replaced it');

  // The row is a working spare, not a decoration.
  kb.setBind('attack', 'KeyV');
  ok(kb.actionFor('KeyV') === 'attack', 'binding V back in the Controls tab makes V attack again');
}
{
  // A returning player who ever opened the Controls tab carries a frozen snapshot of that day's
  // DEFAULTS — including attack:'KeyV'. They keep it, which is the conservative direction: the
  // only wrong move available here is taking a key away from someone who is using it.
  const kb = await loadKeybinds('storedv', {
    squirrelKeybinds: JSON.stringify({ moveUp: 'KeyW', attack: 'KeyV', jump: 'Space', ability1: 'Digit6', ability2: 'Digit7', ability3: 'Digit8' }),
    squirrelKeybindsV: '3',
  });
  ok(kb.BIND.attack === 'KeyV' && kb.actionFor('KeyV') === 'attack',
    'a stored attack bind keeps working — the new empty default never overwrites a persisted one (Object.assign order), so nobody loses a key mid-session');
}

// ---------------------------------------------------------------------------
// Part 1b — panel slots must activate on POINTERUP, never on a bare `click`.
//
// Reported bug: on mobile the hotbar slots did nothing when tapped. On touch a `click` is a
// SYNTHESIZED event the browser withholds if anything cancelled the touch sequence, and the
// touch HUD preventDefault()s constantly (joystick touchstart/touchmove, look-drag, every
// .tbtn). Slots therefore bind pointerdown/pointerup with a movement threshold instead.
// A source check, in the idiom of test/xss.mjs's sink audit: there is no DOM in this suite, so
// the thing worth pinning is that nobody quietly reinstates `slot.addEventListener('click',…)`
// and reintroduces a bug that only reproduces on a phone.
// ---------------------------------------------------------------------------
console.log('\nW11-E1 part 1b: panel slots activate on pointerup, not click');
{
  const uiSrc = fs.readFileSync(new URL('../public/js/ui.js', import.meta.url), 'utf8');
  const mainSrc = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');

  ok(/export function bindSlotTap\(/.test(uiSrc), 'ui.js exports bindSlotTap — the one activation helper every panel slot shares');
  ok(/addEventListener\('pointerdown'/.test(uiSrc) && /addEventListener\('pointerup'/.test(uiSrc),
    'bindSlotTap listens on pointerdown + pointerup (one path for mouse AND touch)');
  ok(/addEventListener\('pointercancel'/.test(uiSrc), 'bindSlotTap drops the gesture on pointercancel (a phone call / gesture takeover must not leave a slot armed)');
  ok(/setPointerCapture/.test(uiSrc), 'bindSlotTap captures the pointer so finger drift off a 46px slot still delivers the pointerup');
  ok(/TAP_SLOP/.test(uiSrc), 'bindSlotTap rejects a drag via a movement threshold — a look/scroll gesture that merely STARTED on a slot must not fire it');

  // The regression itself: a `click` binding anywhere in the hotbar renderer or the ability-bar
  // wiring. Both blocks are matched by name so unrelated click handlers elsewhere don't trip it.
  const hotbarFn = uiSrc.slice(uiSrc.indexOf('export function renderHotbar'), uiSrc.indexOf('export function setAttackCooldown'));
  ok(hotbarFn.length > 100 && !/addEventListener\('click'/.test(hotbarFn),
    'renderHotbar binds NO click listener — the attack slot and every consumable slot go through bindSlotTap');
  const abilityFn = mainSrc.slice(mainSrc.indexOf('function initAbilityBar'), mainSrc.indexOf('function initEmotePicker'));
  ok(abilityFn.length > 100 && !/addEventListener\('click'/.test(abilityFn) && /bindSlotTap/.test(abilityFn),
    'initAbilityBar binds NO click listener either — the ability slots use the same bindSlotTap');

  // The other half of the mobile bug is pure CSS: #joy-zone (z-index 15, left:0/bottom:0,
  // 45vw × 55vh) overlapped the leftmost panel slots and simply WON the hit test, so the tap
  // never reached a slot at all. The panel rows must outrank it on touch.
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  ok(/body\.touch #hotbar, body\.touch #ability-bar \{ z-index: 16;/.test(html),
    'on touch the panel rows sit at z-index 16, above #joy-zone (15) — without this the joystick zone is the hit target over the leftmost slots and they are simply untappable');
  ok(/\.hotslot \{ width: 46px; height: 46px;/.test(html), 'slots are 46px square — already past the 44px tap-target floor, so the fix is the hit TEST (z-index + pointerup), not bigger art');
  ok(/body\.touch #hotbar, body\.touch #ability-bar \{ z-index: 16; padding: 7px 4px; \}/.test(html),
    'the touch rows trade side padding for the attack slot\'s width, so the 4-wide row still clears #btn-attack at 375px');
  ok(/touch-action: manipulation/.test(html), 'slots set touch-action:manipulation so the browser does not hold a tap back waiting on double-tap-zoom');
  ok(/body\.touch #hotbar \{ bottom: 96px; \}/.test(html), 'the portrait-phone relief that lifts the bar off the right-thumb cluster is intact');
  ok(!/body\.touch #ability-bar \{ display: none/.test(html), 'the ability row is no longer display:none on touch — it has to exist to be tappable');
}

// ---------------------------------------------------------------------------
// Part 1d — SLOT 2 IS A HOLD, not a press.
//
// The whole point of putting block on the strip is that it behaves like the key it replaces on the
// card: hold to guard, release to drop it. A one-shot press, or a toggle, would be a different
// verb wearing the same icon — and it is the kind of thing that reads fine in a diff and is wrong
// in the hand. There is no DOM in this suite, so these are source checks in the idiom of part 1b.
// ---------------------------------------------------------------------------
console.log('\nBLOCK SLOT: key 2 is a HOLD, on the one blocking expression');
{
  const mainSrc = fs.readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const uiSrc = fs.readFileSync(new URL('../public/js/ui.js', import.meta.url), 'utf8');

  // The dispatch branch fires NOTHING. A queued one-shot here would be the bug this pins.
  const strip = mainSrc.slice(mainSrc.indexOf('const hb = keybinds.hotbarActionFor(e.code);'),
    mainSrc.indexOf("} else if (hb?.kind === 'consumable'"));
  ok(/hb\?\.kind === 'block'/.test(strip), 'the digit strip has a block branch in main.js');
  const branch = strip.slice(strip.indexOf("hb?.kind === 'block'")).replace(/\/\/[^\n]*/g, '');
  ok(!/attackQueued|netSend|sfx\./.test(branch),
    '…and it queues nothing and sends nothing: a hold is read per frame, never fired on keydown (auto-repeat would strobe it)');

  // The per-frame read: the digit comes out of the same held-keys set BIND.block is read from.
  ok(/const blockSlotHeld = \(\) =>/.test(mainSrc), 'main.js derives the slot hold in exactly one place');
  ok(/keys\.has\(keybinds\.HOTBAR_BLOCK_KEY\)/.test(mainSrc),
    '…from the live held-keys set, the same mechanism BIND.block uses — so 2 and B are one hold, not two');
  ok(/hotbarActionFor\(keybinds\.HOTBAR_BLOCK_KEY\)\?\.kind === 'block'/.test(mainSrc),
    '…and it yields the digit to a rebindable action bound onto it, the same precedence the keydown chain applies');
  ok(/\(keys\.has\(keybinds\.BIND\.block\) \|\| blockSlotHeld\(\) \|\| touchBlockHeld\)/.test(mainSrc),
    'all three inputs OR into the ONE store.me.blocking expression, so every guard is shared');

  // A pointer press on the slot is the same hold, and every exit releases it.
  ok(/export function bindSlotHold\(/.test(uiSrc), 'ui.js exports bindSlotHold — the tap helper cannot express a hold');
  const hold = uiSrc.slice(uiSrc.indexOf('export function bindSlotHold('), uiSrc.indexOf('export function bindSlotTap('));
  ok(/'pointerup', 'pointercancel', 'lostpointercapture'/.test(hold),
    '…releasing on pointerup, pointercancel AND a lost capture — a guard stuck up forever is the one failure this must not have');
  ok(!/TAP_SLOP/.test(hold), '…and deliberately WITHOUT the tap-slop test: a pointer dragged off a raised guard is still a raised guard');
  ok((mainSrc.match(/blockSlotPointerHeld = false/g) || []).length >= 2,
    'blur and visibilitychange drop the pointer hold too (a lost pointerup must not leave you blocking)');
  ok(/bindSlotHold\(blk,/.test(uiSrc), 'the rendered block slot is bound with it');
}

// ---------------------------------------------------------------------------
// Part 2 — the wire (real server process, real socket)
// ---------------------------------------------------------------------------
// The port, the boot wait and the teardown come from test/_server.mjs. What stood here was a local
// copy of the same harness pinned to a hand-allotted port base, and two things were wrong with that
// beyond the duplication: the bases had already started colliding with each other as suites were
// added, and a FIXED port means whatever already listens there answers /healthz and the suite then
// asserts against a stranger (PR #136: Docker Desktop on 9000). The helper binds 0 for a free port
// and makes the child prove it is ours by echoing a per-run TEST_NONCE, so neither is reachable here.

const session = (port, name, pass, actions = [], settleMs = 300) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const seen = [];
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, pass })));
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    seen.push(m);
    if (m.t === 'welcome') { for (const a of actions) ws.send(JSON.stringify(a)); setTimeout(() => { ws.close(); resolve(seen); }, settleMs); }
    if (m.t === 'joinfail') { setTimeout(() => { ws.close(); resolve(seen); }, 80); }
  });
  ws.on('error', () => resolve(seen));
});

const DATA_DIR = `${sqwTmpdir()}/sqw-attackdispatch-${process.pid}`;
fs.rmSync(DATA_DIR, { recursive: true, force: true });
const NAME = 'SwingNut';
const PASS = 'wire-attack-pw'; // 8+ chars — clears the new-account password floor

const servers = [];
try {
  console.log('\nW11-E1 part 2: {t:\'attack\'} on the real wire');
  const s = await startServer({ dataDir: DATA_DIR });
  servers.push(s);
  ok(await waitReady(s), 'server boots + answers /healthz');

  const r = await session(s.port, NAME, PASS, [
    { t: 'attack', aim: 0 },
    { t: 'leaderboard' },
  ]);
  const w = r.find((m) => m.t === 'welcome');
  ok(!!w, 'joined (fresh account created)');
  const myId = w && w.id;

  const swung = r.some((m) => m.t === 'ev' && m.k === 'swing' && m.id === myId);
  ok(swung, "index.js's dispatch routes {t:'attack'} to game.handleAttack — saw the server's {t:'ev',k:'swing'} broadcast come back over the wire (a missing/renamed `case 'attack'` would silently drop it, the Wave-5 abilities bug all over again)");

  // --- W-E1 part 2: kills still counted, just not printed in the top bar ---
  // hud.updateStatsUI() is fed by BOTH the welcome's `stats` sub-object (the join seed) and every
  // later standalone 'stats' message — sendStats() builds the same fields for both. A quiet
  // 300ms session only guarantees the join seed, so that's the assertion; any standalone refresh
  // that did arrive is checked too.
  ok(!!w && w.stats && typeof w.stats.kills === 'number',
    "the join payload still carries `kills` even though the HUD no longer prints it (this assertion replaces the deleted #kill-count reader — without it, kills could fall off the wire unnoticed)");
  ok(r.filter((m) => m.t === 'stats').every((m) => typeof m.kills === 'number'),
    "every standalone 'stats' refresh carries `kills` too (sendStats builds the same field set)");

  const lbRow = ((r.find((m) => m.t === 'leaderboard') || {}).rows || [])[0];
  ok(!!lbRow && typeof lbRow.kills === 'number',
    'the leaderboard reply still carries `kills` per row — the surface that actually renders the count now (ui.js renderRanks: "⚔️ N kills")');

  ok(!/unhandledRejection|TypeError|ReferenceError/.test(s.err), `no server-side crash/errors logged${s.err ? ` (saw: ${s.err.slice(0, 120)})` : ''}`);
} finally {
  // Await each child's real exit before removing DATA_DIR — a killed server can still be mid-flush
  // (atomicWrite's write→fsync→rename), and rmSync racing that is the ENOTEMPTY that has failed CI.
  for (const s of servers) { try { await stopServer(s); } catch { /* already gone */ } }
  fs.rmSync(DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

console.log(failed ? `\nATTACK DISPATCH FAIL (${failed})` : '\nATTACK DISPATCH PASS');
process.exit(failed ? 1 : 0);
