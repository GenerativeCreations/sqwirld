
import { register } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'acorn-stall-'));
register('./_threehook.mjs', import.meta.url);

// ONE TAB: a sessionStorage that survives from one guest to the next, as a real tab's does across
// Leave game (a reload), a deploy reload, or the landing page's Play.
const tab = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (tab.has(k) ? tab.get(k) : null),
  setItem: (k, v) => { tab.set(k, String(v)); },
  removeItem: (k) => { tab.delete(k); },
  key: (i) => [...tab.keys()][i] ?? null,
  get length() { return tab.size; },
  clear: () => tab.clear(),
};

const { S } = await import('../server/state.js');
const persistence = await import('../server/persistence.js');
const { buildZones } = await import('../server/zones.js');
const game = await import('../server/game.js');
const coach = await import('../public/js/coach.js');
const { store } = await import('../public/js/state.js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

class FakeSock {
  constructor() { this.msgs = []; this.OPEN = 1; this.readyState = 1; }
  send(data) { this.msgs.push(JSON.parse(data)); }
  got(type) { return this.msgs.filter((m) => m.t === type); }
  last(type) { const a = this.got(type); return a[a.length - 1]; }
  clear() { this.msgs = []; }
  close() {}
}

persistence.load();
buildZones(12345);

async function spawnGuest(name) {
  const auth = await persistence.authenticate(name, 'hunter2hunter2', { fur: 3 });
  if (!auth.ok) throw new Error(`auth failed for ${name}: ${auth.reason}`);
  const p = game.makeRuntimePlayer(auth.char);
  const sock = new FakeSock();
  S.players.set(p.id, p);
  S.sockets.set(p.id, sock);
  game.joinWorld(p);
  // What net.js does with the `you` frame: the character's name is the client's identity.
  store.me.name = p.char.name;
  return { p, sock };
}
// What net.js does with a `quests` frame, and what main.js's 4 Hz poll then does with it.
const sync = (sock) => coach.syncQuests(sock.last('quests'));
// main.js noteCamInput, a camera TURN: ask first, send, then note.
const turnCamera = (p) => { if (coach.wantsStep('look')) game.handleCoach(p, 'look'); coach.note('cam'); };
const tutLook = (p) => p.char.quests.active.tutLook;
// Beat 1 through the real handleMove: four legs at 90 degrees, as flows.js walks it.
function walkFourWays(p) {
  const step = (dx, dz) => { p.lastMoveAt = Date.now() - 600; game.handleMove(p, [p.x + dx, p.z + dz, 0, 1, 0, 0]); };
  step(1.4, 0); step(-1.4, 0); step(0, 1.4); step(0, -1.4);
}
const burrnipOf = (p) => S.zones.get(p.zone).npcs.find((n) => n.key === 'burrnip');
function standAtBurrnip(p) { const g = burrnipOf(p); p.x = g.x + 1; p.z = g.z; p.elev = g.elev || 0; return g; }

// ---------------------------------------------------------------------------
console.log('STALL 1: the first guest in the tab turns the camera, and leaves');
{
  const { p, sock } = await spawnGuest('Firstpaw');
  sync(sock);
  ok(coach.state_.beat === 'tutMove', 'the coach opens on beat 1');
  walkFourWays(p);
  sync(sock);
  ok(coach.state_.beat === 'tutLook' && coach.state_.card().id === 'look-drag', 'beat 2 opens on look-drag');
  turnCamera(p);
  sync(sock);
  ok(tutLook(p).n === 1, "the turn reached the server: tutLook 1/1");
  ok(coach.state_.card().id === 'look-zoom', '…and the cursor moved on to the zoom card');
  ok([...tab.keys()].some((k) => k.includes('tutLook')), '…and the cursor is saved in the tab, as it has to be for a reload');
  // The guest leaves (Leave game is a reload; guests are not saved). The tab keeps its storage.
  S.players.delete(p.id); S.sockets.delete(p.id);
}

// ---------------------------------------------------------------------------
console.log('\nSTALL 2: a second guest in the SAME tab plays beats 1 and 2 the way a person does');
{
  const { p, sock } = await spawnGuest('Secondpaw');
  sync(sock);
  ok(coach.state_.beat === 'tutMove' && coach.state_.card()?.id === 'move-up',
    "the new character starts at beat 1's first card, not at the previous guest's cursor");
  ok(![...tab.keys()].some((k) => k.startsWith(`sqCoach_${p.char.name}_`)),
    "…and the old guest's beat leaving is not read as it completing: nothing is saved under the new name");
  walkFourWays(p);
  sync(sock);
  ok(tutLook(p)?.n === 0, 'the server has a fresh beat 2 for the new character: tutLook 0/1');
  ok(coach.state_.beat === 'tutLook', 'the coach is on beat 2');
  ok(coach.state_.card()?.id === 'look-drag',
    `beat 2 opens on the card that proves it, not on the previous guest's cursor (card: ${coach.state_.card()?.id})`);
  turnCamera(p);
  sync(sock);
  ok(tutLook(p)?.n === 1, 'the camera turn reaches the server: tutLook 1/1');
  coach.note('zoom', { step: 0.3 });
  ok(coach.state_.card()?.id === 'look-talk', 'the zoom card completes on a real zoom, and the card says to talk to Burrnip');

  // At Burrnip: F opens his window, Turn in, F again, Accept.
  const guide = standAtBurrnip(p);
  sock.clear();
  game.handleInteract(p, guide.id);
  const row = sock.last('dialog')?.turnins?.find((t) => t.id === 'tutLook');
  ok(row && row.ready === true, "his window's Turn in is live, not disabled");
  ok(game.turnInQuest(p, 'tutLook', 'burrnip') === true, 'Turn in is honoured');
  sync(sock);
  ok(coach.state_.card()?.id === 'look-accept', 'the card moves to "Take the job"');
  sock.clear();
  game.handleInteract(p, guide.id);
  ok(sock.last('dialog')?.offer?.id === 'tutDummy', 'his window now offers the next beat, with Accept');
  game.qAccept(p, 'tutDummy');
  sync(sock);
  ok(!!p.char.quests.active.tutDummy, 'Accept is honoured by the server');
  ok(coach.state_.beat === 'tutDummy', 'and the coach moves on: the next card comes');
  S.players.delete(p.id); S.sockets.delete(p.id);
}

// ---------------------------------------------------------------------------
console.log('\nSTALL 3: a cursor the server contradicts never skips the proving card');
{
  // Even with the RIGHT character's key, a saved cursor past look-drag is only trustworthy if the
  // server has the look. A frame lost before a reload is the case: the cursor moved, the count
  // did not. Written under this character's own key, the way writeSub would have.
  const { p, sock } = await spawnGuest('Thirdpaw');
  for (const k of [...tab.keys()]) tab.delete(k);
  sync(sock);
  walkFourWays(p);
  // Plant a saved Accept-card cursor for this very character before the beat arrives.
  tab.set(`sqCoach_${p.char.name}_tutLook`, '3');
  sync(sock);
  ok(coach.state_.card()?.id === 'look-drag', 'a saved cursor of 3 against tutLook 0/1 resumes on look-drag');
  turnCamera(p);
  sync(sock);
  ok(tutLook(p)?.n === 1, '…and the turn is counted');
  S.players.delete(p.id); S.sockets.delete(p.id);
}

// ---------------------------------------------------------------------------
console.log('\nSTALL 4: a look frame lost in flight is asked for again, and only while the server is short');
{
  const m = coach.createCoach();
  m.setBeat('tutLook');
  m.setProgress({ n: 0, need: 1 });
  ok(m.wantsStep('look', 1000) === true, 'the drag card asks for the frame');
  m.note('cam');
  ok(m.card().id === 'look-zoom', 'the cursor moves on');
  ok(m.wantsStep('look', 1500) === false, 'a frame already in flight is not doubled inside the resend window');
  ok(m.wantsStep('look', 1000 + coach.STEP_RESEND_MS) === true,
    `past ${coach.STEP_RESEND_MS} ms with the server still short, a camera turn asks again from the zoom card`);
  ok(m.wantsStep('look', 1000 + coach.STEP_RESEND_MS + 10) === false, '…once, then waits again');
  m.setProgress({ n: 1, need: 1 });
  ok(m.wantsStep('look', 99999) === false, 'once the server has counted it, never again');
  const u = coach.createCoach();
  u.setBeat('tutLook');
  u.note('cam');
  ok(u.wantsStep('look', 99999) === false, 'with no server count known, the strict once-per-card rule stands');
  const mv = coach.createCoach();
  mv.setBeat('tutMove');
  mv.setProgress({ n: 0, need: 4 });
  ok(mv.wantsStep('look', 99999) === false, 'a beat with no proving card never asks for the look');
}

// ---------------------------------------------------------------------------
console.log('\nSTALL 5: a guest who claims their sqwirl mid-beat keeps their place');
{
  const { p, sock } = await spawnGuest('Fourthpaw');
  sync(sock);
  walkFourWays(p);
  sync(sock);
  turnCamera(p);
  sync(sock);
  ok(coach.state_.card()?.id === 'look-zoom', 'mid-beat, on the zoom card');
  // net.js's 'claimed' case: carry, then rename.
  coach.carryCursor(p.char.name, 'Claimedpaw');
  store.me.name = 'Claimedpaw';
  sync(sock);
  ok(coach.state_.card()?.id === 'look-zoom', 'the rename is not read as a new character: the card stays put');
  ok(tab.get('sqCoach_Claimedpaw_tutLook') === '1', '…and the saved cursor travels with the name');
  const net = fs.readFileSync('public/js/net.js', 'utf8');
  ok(/coach\.carryCursor\(store\.me\.name, msg\.name\);/.test(net), "net.js carries it on the 'claimed' frame, before the rename lands");
  S.players.delete(p.id); S.sockets.delete(p.id);
}

// ---------------------------------------------------------------------------
console.log('\nSTALL 6: resumeIndex, the reconciliation on its own');
{
  const L = coach.COACH.tutLook;
  ok(coach.resumeIndex(L, 3, { n: 0, need: 1 }) === 0, 'short: a cursor of 3 comes back to the proving card');
  ok(coach.resumeIndex(L, 2, { n: 1, need: 1 }) === 2, 'met: the saved cursor stands');
  ok(coach.resumeIndex(L, 3, null) === 3, 'unknown or done: the saved cursor stands (the held Accept card)');
  ok(coach.resumeIndex(L, 99, { n: 1, need: 1 }) === L.length - 1, 'out of range still clamps into the beat');
  ok(coach.resumeIndex(coach.COACH.tutMove, 3, { n: 0, need: 4 }) === 3,
    'a beat with no proving card keeps its cursor: the server counts headings, not cards');
  const proving = Object.values(coach.COACH).flat().filter((c) => c.step);
  ok(proving.length === 1 && proving[0].id === 'look-drag' && proving[0].done.sig === 'cam',
    'exactly one card proves a beat over the wire, and it is the camera drag');
  const src = fs.readFileSync('public/js/coach.js', 'utf8');
  ok(/const SUB_KEY = \(name, id\) => `sqCoach_\$\{name\}_\$\{id\}`;/.test(src),
    'the saved cursor is keyed by character as well as beat');
}

// ── ACCEPT BY KEY (fix/small-batch-0927, fix 1) ────────────────────────────────────────────
// THE REPORT: a focused Accept, Turn in or Take the job ignored Enter and Space. THE CAUSE: main.js's
// one window keydown handler takes Enter for chat and Space for jump and calls preventDefault on
// both, and preventDefault on a keydown is exactly what stops a focused button pressing (coach.js's
// Reset button had already worked round it for itself). The fix hands the two keys back to the
// browser while an enabled, drawn BUTTON inside an open `.window` has focus, and nowhere else.
//
// main.js reaches three.js and `document` at module scope, so the SHIPPED handler is lifted out of
// it by source (the house pattern: test/windowhit.mjs, test/setstip.mjs) and run inside a scope that
// stubs everything it touches. What is asserted is what it does with each key: does it call
// preventDefault (which kills the button's press), open chat, or begin a jump. The real-browser
// half (a real Enter and a real Space on a focused Accept, over CDP) is in the branch report.
console.log('\nACCEPT BY KEY: Enter and Space press a focused window button');
{
  const MAIN = fs.readFileSync('public/js/main.js', 'utf8');
  // The text of the block whose `{` is at `from`, skipping strings, comments and template literals.
  const block = (s, from) => {
    let depth = 0, i = from;
    const tpl = [];   // the brace depth each open template literal's ${ } began at
    while (i < s.length) {
      const c = s[i], n = s[i + 1];
      if (c === '/' && n === '/') { i = s.indexOf('\n', i); continue; }
      if (c === '/' && n === '*') { i = s.indexOf('*/', i) + 2; continue; }
      if (c === '"' || c === "'") { const q = c; i++; while (s[i] !== q) i += s[i] === '\\' ? 2 : 1; i++; continue; }
      if (c === '`' || (c === '}' && tpl.length && tpl[tpl.length - 1] === depth)) {
        if (c === '}') { tpl.pop(); depth--; }
        i++;
        while (i < s.length && s[i] !== '`') {
          if (s[i] === '\\') { i += 2; continue; }
          if (s[i] === '$' && s[i + 1] === '{') { depth++; tpl.push(depth); i += 2; break; }
          i++;
        }
        if (s[i] === '`') i++;
        continue;
      }
      if (c === '{') depth++;
      if (c === '}') { depth--; if (depth === 0) return s.slice(from, i + 1); }
      i++;
    }
    return null;
  };
  const lift = (sig) => { const at = MAIN.indexOf(sig); return at < 0 ? null : sig + ' ' + block(MAIN, MAIN.indexOf('{', at)); };
  // Absent (the pre-fix file) it lifts as "never", so the behaviour below still RUNS and says why it fails.
  const helperSrc = lift('function windowButtonFocused()') || 'function windowButtonFocused() { return false; }';
  const typingSrc = lift('function typingInUI()');
  ok(MAIN.includes('function windowButtonFocused()') && !!typingSrc, 'main.js defines windowButtonFocused() beside typingInUI()');
  const hAt = MAIN.indexOf("window.addEventListener('keydown', (e) => {");
  const handlerSrc = hAt < 0 ? null : block(MAIN, MAIN.indexOf('{', hAt + 30));
  ok(!!handlerSrc && /action === 'jump'/.test(handlerSrc) && /e\.key === 'Escape'/.test(handlerSrc),
    `the whole window keydown handler was lifted, jump and Escape included (${handlerSrc ? handlerSrc.length : 0} chars)`);

  // The FIRST statement is the guard, so it runs ahead of every preventDefault in the handler.
  const firstStmt = handlerSrc.slice(1).replace(/^\s*(\/\/[^\n]*\n\s*)*/, '').split('\n')[0].trim();
  ok(/windowButtonFocused\(\)/.test(firstStmt) && /'Enter'/.test(firstStmt) && /'Space'/.test(firstStmt) && /return;$/.test(firstStmt),
    `the handler's first statement hands Enter and Space to a focused window button: ${firstStmt}`);

  // Every identifier the handler reaches resolves in `scope`; `did` records what it did. `with` over
  // a Proxy is sloppy-mode only, which is what new Function gives. Real globals (Math, Set...) pass through.
  const run = ({ key, code, active, windowOpen }) => {
    const did = [];
    const scope = {
      store: { joined: true, me: { dead: false } },
      document: { activeElement: active },
      chatInput: { value: '' },
      ui: { anyWindowOpen: () => windowOpen, isPanelOpen: () => false, toggleWindow: () => did.push('window'), closeAll: () => did.push('closeAll'), toast: () => {}, cycleTab: () => {}, renderMenu: () => {} },
      el: () => ({ style: { display: 'none' } }),
      setChatOpen: (open) => did.push(open ? 'chat-open' : 'chat-close'),
      keys: new Set(),
      editor: { active: false },
      keybinds: { actionFor: (c) => (c === 'Space' ? 'jump' : c === 'KeyF' ? 'interact' : null), hotbarActionFor: () => null },
      jumpPress: () => did.push('jump'),   // the real one also bails while a window is open
      tryInteract: () => did.push('interact'),
      net: { netSend: () => did.push('send') },
    };
    const sandbox = new Proxy(scope, {
      has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
      get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : () => {}),
    });
    // eslint-disable-next-line no-new-func
    const handler = new Function('sandbox', `with (sandbox) { ${typingSrc}\n${helperSrc}\nreturn (e) => ${handlerSrc}; }`)(sandbox);
    let prevented = false;
    handler({ key, code, repeat: false, shiftKey: false, preventDefault: () => { prevented = true; } });
    return { prevented, did };
  };
  const win = { id: 'win-npc' };
  const btn = (over = {}) => ({ tagName: 'BUTTON', disabled: false, closest: (sel) => (sel === '.window' ? win : null), getClientRects: () => [{ width: 90 }], ...over });
  const hudBtn = btn({ closest: () => null });   // a HUD button that kept focus after a click
  const body = { tagName: 'BODY', closest: () => null, getClientRects: () => [{}] };
  const ENTER = { key: 'Enter', code: 'Enter' };
  const SPACE = { key: ' ', code: 'Space' };
  const said = (r) => `${r.prevented ? 'prevented' : 'not prevented'}; ${r.did.join(',') || 'nothing else'}`;

  let r = run({ ...ENTER, active: btn(), windowOpen: true });
  ok(!r.prevented && !r.did.length, `Enter on a focused Accept in an open window is left to the button (${said(r)})`);
  r = run({ ...SPACE, active: btn(), windowOpen: true });
  ok(!r.prevented && !r.did.length, `Space on a focused Accept in an open window is left to the button (${said(r)})`);
  r = run({ ...SPACE, active: body, windowOpen: false });
  ok(r.prevented && r.did.includes('jump'), `with nothing focused and no window open, Space is still the jump, still prevented (${said(r)})`);
  r = run({ ...SPACE, active: hudBtn, windowOpen: false });
  ok(r.prevented && r.did.includes('jump'), `a HUD button that kept focus after a click does NOT take Space: it jumps, as WP-5H intended (${said(r)})`);
  r = run({ ...SPACE, active: hudBtn, windowOpen: true });
  ok(r.prevented, `a button OUTSIDE the open window does not take Space either (${said(r)})`);
  r = run({ ...ENTER, active: body, windowOpen: false });
  ok(r.prevented && r.did.includes('chat-open'), `Enter with nothing focused still opens chat (${said(r)})`);
  r = run({ ...SPACE, active: btn({ disabled: true }), windowOpen: true });
  ok(r.prevented, `a DISABLED button (a locked Accept) does not take the key (${said(r)})`);
  r = run({ ...ENTER, active: btn({ getClientRects: () => [] }), windowOpen: true });
  ok(r.prevented, `a focused button whose window was hidden (display: none keeps no box) does not take the key (${said(r)})`);
  r = run({ ...ENTER, active: btn(), windowOpen: false });
  ok(r.prevented && r.did.includes('chat-open'), `with no window open the rule is off, whatever has focus (${said(r)})`);
  r = run({ key: 'f', code: 'KeyF', active: btn(), windowOpen: true });
  ok(r.did.includes('interact'), `only Enter and Space are handed over: F still reaches its bind (${said(r)})`);
}

console.log(failed ? `\nTUTORIAL STALL FAIL (${failed})` : '\n✓ a second guest in the same tab gets past Burrnip: the cursor is theirs, and the card that proves the beat is never skipped');
try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* best effort */ }
process.exit(failed ? 1 : 0);
