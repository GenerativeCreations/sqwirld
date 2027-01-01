
import { tmpdir as sqwTmpdir } from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { WebSocket } from 'ws';
import { startServer, waitReady } from './_server.mjs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const HUD = read('public/js/hud.js');
const UI = read('public/js/ui.js');
const MAIN = read('public/js/main.js');
const HTML = read('public/index.html');

// ===========================================================================
// 1 · THE COLLISION IS REAL — the card's narrow/touch geometry IS the window's
//
// Asserted first, because everything below only matters if these two boxes genuinely land on
// each other. If a future restyle moves the card out of the window's box this suite should be
// re-read, not silently kept green by a suppression that no longer buys anything.
// ===========================================================================
console.log('GREETER CARD 1 — below the 860px floor the card and the dialog occupy the same box');
{
  const rule = (sel) => {
    const i = HTML.indexOf(sel);
    return i < 0 ? '' : HTML.slice(i, HTML.indexOf('}', i));
  };
  const overlay = rule('body.touch #controls-hint,');
  const win = rule('\n    .window {');
  ok(/top:\s*50%/.test(overlay) && /left:\s*50%/.test(overlay) && /translate\(-50%, -50%\)/.test(overlay),
    'the card is centred on both axes below the floor (body.touch / body.narrow-vp)');
  ok(/top:\s*50%/.test(win) && /left:\s*50%/.test(win) && /translate\(-50%, -50%\)/.test(win),
    '…and `.window` — which #win-npc is — is centred on exactly the same point');
  const zCard = Number(/z-index:\s*(\d+)/.exec(overlay)?.[1]);
  const zWin = Number(/z-index:\s*(\d+)/.exec(win)?.[1]);
  ok(zCard > zWin, `…and the card stacks OVER it (z-index ${zCard} vs ${zWin}) — so the card is the thing the player sees`);
  ok(/id="win-npc" class="window panel"/.test(HTML), 'the tutorial\'s NPC windows really are rendered into a .window (#win-npc — Burrnip\'s dialog and Tansy\'s shop both)');
}

console.log('\nGREETER CARD 2 — a fresh guest is met by NO server-opened window at all');

// A FREE port, and a child that proves it is ours. 8971 was this suite's pinned number, inside the
// 8970-8979 block its header claimed as a private lane -- a lane test/worldpass.mjs had also started
// marching through from 8970. Both problems go away with an OS-assigned port plus the TEST_NONCE
// check in test/_server.mjs: nothing to collide with, and nothing to mistake for our own server.
const srvState = await startServer({
  dataDir: `${sqwTmpdir()}/sqw-greetercard-${process.pid}-${Date.now()}`,
  env: { ADMIN_TOKEN: '' },
  cwd: ROOT,
});
const PORT = srvState.port;
const DATA_DIR = srvState.dataDir;
fs.mkdirSync(DATA_DIR, { recursive: true });
const srv = srvState.srv;

const GET = (p) => new Promise((res) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => {
    let b = ''; r.on('data', (c) => (b += c));
    r.on('end', () => { let j = null; try { j = JSON.parse(b); } catch { /* not JSON */ } res(j); });
  }).on('error', () => res(null));
});

let dialogFrame = null;
{
  const ready = await waitReady(srvState);
  ok(ready, `a scratch server is up on ${PORT}`);

  if (ready) {
    // The same guest join test/guest.mjs uses — the shortest path to a brand-new character,
    // which is precisely the population the retired maybeGreetNewcomer used to fire for.
    const frames = [];
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', guest: true, look: { fur: 2 } })));
    ws.on('message', (raw) => { try { frames.push(JSON.parse(raw.toString())); } catch { /* non-JSON */ } });
    // Wait for the JOIN to have actually happened — otherwise "no dialog" would pass against a
    // socket that received nothing at all. `welcome` is the frame the whole burst hangs off.
    let welcomed = false;
    for (let i = 0; i < 160 && !welcomed; i++) {
      welcomed = frames.some((f) => f.t === 'welcome');
      if (!welcomed) await sleep(50);
    }
    await sleep(1200); // and give the retired greeter every chance to arrive late
    dialogFrame = frames.find((f) => f.t === 'dialog');
    try { ws.close(); } catch { /* closing */ }

    ok(welcomed, 'a brand-new guest really does join (the `welcome` burst lands)');
    ok(!dialogFrame,
      'NOT ONE dialog is pushed at them: the greeter is retired, so the card has nothing to land on at join');
    // The tracker row IS the notification now — assert the chain actually started, so "no dialog"
    // is the tutorial working rather than the tutorial missing.
    const quests = frames.filter((f) => f.t === 'quests').pop();
    ok(!!quests, '…and a `quests` frame arrives instead — the tracker row the coach docks under');
    const active = (quests?.active || []).map((a) => a.id);
    ok(active.includes('tutMove'),
      `…carrying the chain's first beat, accepted silently (${JSON.stringify(active)}) — the beat replaced the dialog, it did not go missing`);
    ok(!frames.some((f) => f.auto), 'nothing in the whole join burst is flagged `auto` — no frame claims the player did not ask for it');
  }
}

// The retirement, at the source: a dialog exists only where a player asks for one.
{
  const GAME = read('server/game.js');
  const senders = (GAME.match(/t: 'dialog'/g) || []).length;
  ok(senders === 1, `server/game.js composes a dialog frame in exactly one place (${senders})`);
  const at = GAME.indexOf("t: 'dialog'");
  const branch = GAME.lastIndexOf("def.kind === 'quest'", at);
  ok(branch > 0 && at - branch < 1200,
    '…inside the interact handler\'s quest-NPC branch — a window the PLAYER opens, never one pushed at them');
  ok(!/maybeGreetNewcomer\s*\(/.test(GAME) && /function startTutorialChain\(/.test(GAME),
    'maybeGreetNewcomer is gone and startTutorialChain took its place — the greeter is deleted, not merely gated');
  ok(!/controls: GREETER_CONTROLS/.test(GAME) && !/GREETER_CONTROLS\s*=/.test(GAME),
    '…and the `controls` summary retired with it: the second controls vocabulary is off the WIRE, not merely unread');
}
try { srv.kill(); } catch { /* already gone */ }
await sleep(300); // let the shutdown save land before the directory goes
try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* best-effort, as test/guest.mjs does */ }

// ===========================================================================
// 3 · THE FIX — the shipped code, run on the tutorial's first window, does not draw the card
//
// The window here is Burrnip's walk-up dialog: the ONE dialog in the whole tutorial, opened by
// the player's own `interact` (§2 pins that at the source; test/tutorialwalk.mjs §2 walks it).
// It is still #win-npc, still a `.window`, still centred on the card's own box below 860px — so
// it is the same collision, now reached the way the tutorial actually reaches it.
//
// THE CARD IS OPTED IN FIRST, and that is the whole difference from the pre-tutorial suite. A
// player who has never pressed `?` cannot see this bug at all now (asserted first, because it is
// the tutorial's own share of the fix); a player who HAS pressed it is who the rest of this
// section is about.
// ===========================================================================
console.log('\nGREETER CARD 3 — the shipped visibility logic hides the card while the dialog is up');

// The DOM the two lifted blocks share. `style.display` starts '' on every node, exactly as an
// untouched inline style reads in a browser.
const makeDom = () => ({
  'controls-hint': { style: { display: '' } },
  'set-show-hints': { checked: null },
  'win-npc': { style: { display: 'none' } },
  'win-trade': { style: { display: 'none' } },
  'char-panel': { style: { display: 'none' } },
});

// hud.js's delimited controls-helper visibility block, lifted verbatim (controlshelper.mjs §4).
function liftHud(nodes, store = new Map()) {
  const a = HUD.indexOf('// ── controls-helper visibility');
  const b = HUD.indexOf('// ── end controls-helper visibility');
  if (a < 0 || b <= a) return null;
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const api = Function('localStorage', 'el', `${HUD.slice(a, b).replace(/\bexport /g, '')}
    return { controlsHintOn, setControlsHint, suppressControlsHint, toggleControlsHint, hideControlsHint };`)(
    localStorage, (id) => nodes[id] ?? null);
  return { api, store };
}

// ui.js's window predicate, lifted verbatim — the same four declarations, in source order.
function liftUi(nodes) {
  const pick = (re, what) => {
    const m = re.exec(UI);
    if (!m) throw new Error(`ui.js no longer declares ${what}`);
    return m[0];
  };
  const src = [
    pick(/const CONTEXT_WINDOWS = \[[^\]]*\];/, 'CONTEXT_WINDOWS'),
    pick(/const panelEl = \(\) => el\('char-panel'\);/, 'panelEl'),
    pick(/export const isPanelOpen = [^\n]*;/, 'isPanelOpen'),
    pick(/export function anyWindowOpen\(\) \{[\s\S]*?\n\}/, 'anyWindowOpen'),
  ].join('\n').replace(/\bexport /g, '');
  return Function('el', `${src}\nreturn { anyWindowOpen, isPanelOpen };`)((id) => nodes[id] ?? null);
}

{
  const nodes = makeDom();
  const lifted = liftHud(nodes);
  ok(!!lifted, 'hud.js still carries the delimited controls-helper visibility block');
  let ui = null;
  try { ui = liftUi(nodes); } catch (e) { ok(false, e.message); }

  if (lifted && ui) {
    const { api, store } = lifted;
    // main.js's per-frame glue, in one place so the simulation cannot drift from what ships.
    const frame = () => api.suppressControlsHint(ui.anyWindowOpen());

    api.setControlsHint(api.controlsHintOn()); // hud.js's boot line, verbatim
    frame();
    ok(nodes['controls-hint'].style.display === 'none',
      'a brand-new client (empty storage) draws NO card — the tutorial\'s half of the fix: reference is opt-in, so the screenshot cannot happen to a new player at all');
    // The boot line DOES write the dismissal key on the way through (it round-trips
    // `controlsHintOn()` — false — back through the setter, which is what makes the three
    // affordances one state). Harmless: it restates the state the player is already in. What
    // must never happen is the reverse — a boot that writes the OPT-IN key and turns the card on
    // for somebody who never asked, which is the failure the default flip exists to prevent.
    ok(!store.has('sqwShowControlsHint'),
      '…and the boot line never writes the opt-in key — nothing can silently opt a new player back in');

    // From here on: the player who pressed `?`. THEY are who the suppression is for.
    api.setControlsHint(true);
    frame();
    ok(nodes['controls-hint'].style.display === '',
      'a player who opted in with `?` sees the card with nothing open — the pref is honoured, not overridden');

    // Burrnip's walk-up dialog opens. ui.js's renderDialog ends on exactly this write (§4).
    nodes['win-npc'].style.display = 'block';
    frame();
    ok(nodes['controls-hint'].style.display === 'none',
      'THE BUG, FIXED: with Burrnip\'s walk-up dialog on screen the card is not drawn — no two windows on top of each other');
    ok(store.has('sqwHideControlsHint') === false && store.get('sqwShowControlsHint') === '1',
      '…without spending the player\'s own preference on it (the opt-in still stands, no dismissal was written)');
    ok(nodes['set-show-hints'].checked === true,
      '…and the Settings checkbox still reads the PREF, not what is momentarily drawn');

    // Escape / the ✕ / accepting the quest — every one of them ends in this same write.
    nodes['win-npc'].style.display = 'none';
    frame();
    ok(nodes['controls-hint'].style.display === '',
      '…and the card comes back by itself the moment the dialog closes, exactly as it was');

    // A player who dismissed it stays dismissed across the whole cycle.
    api.hideControlsHint();
    nodes['win-npc'].style.display = 'block';
    frame();
    ok(nodes['controls-hint'].style.display === 'none', 'a dismissed card stays hidden while a window is open…');
    nodes['win-npc'].style.display = 'none';
    frame();
    ok(nodes['controls-hint'].style.display === 'none', '…and does NOT come back when it closes — suppression never un-dismisses');

    // Every other menu surface, not just the greeting: the character panel and the trade window
    // are the other two things anyWindowOpen() knows about.
    api.setControlsHint(true);
    for (const id of ['char-panel', 'win-trade']) {
      nodes[id].style.display = 'block';
      frame();
      ok(nodes['controls-hint'].style.display === 'none', `#${id} hides it too — the rule is "any window", not "the greeting"`);
      nodes[id].style.display = 'none';
      frame();
      ok(nodes['controls-hint'].style.display === '', `…and #${id} closing brings it back`);
    }

    // The `?` hotkey must still work while a window is up — it sets the pref for AFTER.
    nodes['win-npc'].style.display = 'block';
    frame();
    ok(api.toggleControlsHint() === false && nodes['controls-hint'].style.display === 'none',
      '`?` pressed while a window is open still flips the pref (and the card stays hidden either way)');
    ok(api.toggleControlsHint() === true && nodes['controls-hint'].style.display === 'none',
      '…and flipping it back on does not punch the card through the open window');
  }
}

// ===========================================================================
// 4 · THE WIRING — one writer, one predicate, called above the joined guard
// ===========================================================================
console.log('\nGREETER CARD 4 — the suppression has exactly one caller, in the frame loop');
{
  ok((HUD.match(/card\.style\.display =/g) || []).length === 1,
    'hud.js writes the card\'s display in exactly one place (paintControlsHint)');
  ok(/hintBlocked/.test(HUD) && /export function suppressControlsHint/.test(HUD),
    '…and that one place ANDs the pref with the suppression flag');

  const calls = MAIN.match(/hud\.suppressControlsHint\(([^)]*)\)/g) || [];
  ok(calls.length === 1, `main.js calls it exactly once (${calls.length}) — a poll, not a hook at every opener`);
  ok(/hud\.suppressControlsHint\(ui\.anyWindowOpen\(\)\)/.test(MAIN),
    '…passing ui.anyWindowOpen(), the predicate ~14 movement/ability gates already read — one source of truth for "a menu is up"');

  const animate = MAIN.slice(MAIN.indexOf('function animate() {'));
  const at = animate.indexOf('hud.suppressControlsHint(');
  const joinedGuard = animate.indexOf('if (store.joined && store.me.entity && store.dungeon) {');
  ok(at > 0, 'the call is inside animate() — so it re-evaluates every frame and can never go stale');
  ok(at > 0 && joinedGuard > at,
    '…and ABOVE the `store.joined` guard: the card must be right while dead, still loading, and on the very first frame a brand-new character sees');

  // The write this whole suite simulates.
  const renderDialog = UI.slice(UI.indexOf('export function renderDialog(msg) {'));
  ok(/w\.style\.display = 'block';/.test(renderDialog.slice(0, renderDialog.indexOf('\n}'))),
    'renderDialog still shows #win-npc by setting display:block — the exact write §3 replays');
  // The `auto` branch survives in renderDialog as a client-side guard with no live sender (§2
  // pins that the server no longer flags any frame `auto`). Left standing deliberately — it is
  // one line, it is correct, and a future server-opened window would need it back — but pinned
  // here as DORMANT so nobody reads its presence as evidence the greeter still exists.
  ok(/if \(!msg\.auto\) closeAll\('win-npc'\);/.test(renderDialog),
    'renderDialog still carries the `auto` guard — dormant now that nothing sends `auto`, and correct if anything ever does again');

  // EVERY window the coach walks the player into is covered, by one of the predicate's two arms.
  // Burrnip's dialog AND Tansy's shop are both rendered into #win-npc (ui.js npcWin), which is a
  // CONTEXT_WINDOW; the pack and the journal are tabs of #char-panel, which is isPanelOpen()'s
  // whole job. So the tutorial cannot route the player to a window this rule does not know about.
  const ctxWindows = /const CONTEXT_WINDOWS = \[([^\]]*)\]/.exec(UI)?.[1] ?? '';
  ok(ctxWindows.includes("'win-npc'"),
    'anyWindowOpen() counts #win-npc — Burrnip\'s walk-up dialog AND Tansy\'s shop, the tutorial\'s two NPC windows');
  ok(/isPanelOpen\(\) \|\| CONTEXT_WINDOWS\.some/.test(UI),
    '…and ORs in isPanelOpen(), which is what covers the pack and the journal the coach sends them to (both #char-panel tabs)');
  for (const id of ['win-inventory', 'win-quests']) {
    ok(new RegExp(`PANEL_TABS = \\[[^\\]]*'${id}'`).test(UI),
      `#${id} really is a #char-panel tab, so isPanelOpen() is the arm that catches it`);
  }
}

// ===========================================================================
// 5 · PROVEN-FAIL — the pre-fix line, on the same frames, reproduces the screenshot
// ===========================================================================
console.log('\nGREETER CARD 5 — the code as it shipped really does draw the card over the window');
{
  const nodes = makeDom();
  const ui = liftUi(nodes);
  // Verbatim what hud.js's setControlsHint used to do: pref in, display out, no second input.
  const preFix = (on) => { nodes['controls-hint'].style.display = on ? '' : 'none'; };

  // Driven by the SHIPPED pref reader, for a player who opted in — so the sibling fails for the
  // reason the fix exists (no second input) and not for the reason the default moved. Reading
  // controlsHintOn() out of the real file also means the day the opt-in key changes, this
  // sibling follows it instead of quietly testing a hardcoded `true` forever.
  const lifted = liftHud(nodes, new Map([['sqwShowControlsHint', '1']]));
  ok(!!lifted && lifted.api.controlsHintOn() === true, 'an opted-in player\'s pref reads as ON…');

  preFix(lifted.api.controlsHintOn());       // boot, the pre-fix way: pref straight to display
  nodes['win-npc'].style.display = 'block';   // Burrnip's walk-up dialog lands
  ok(ui.anyWindowOpen() === true, '…the predicate agrees a window is open…');
  ok(nodes['controls-hint'].style.display === '',
    'PROVEN FAIL: with no suppression the card is still drawn — over a window centred on the same point, on top of it by z-index. That is the screenshot, and the tutorial did not fix it; the suppression did.');
}

console.log(failed ? `\nGREETER CARD FAIL (${failed})` : '\n✓ the controls card never lands on a window — and comes back the moment it closes');
process.exit(failed ? 1 : 0);
