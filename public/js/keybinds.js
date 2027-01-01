// Rebindable keyboard controls, persisted to localStorage. Movement and action
// keys both read from the single live BIND object (mutated in place so hot-path
// callers can read BIND.moveUp directly without re-allocating each frame).

const DEFAULTS = {
  moveUp: 'KeyW', moveDown: 'KeyS', moveLeft: 'KeyA', moveRight: 'KeyD',
  // ATTACK HAS NO DEFAULT KEYBOARD BIND. Owner, live: "change the 'v' attack to just 1 or
  // left click to attack (reduce the controls and simplify)." Attack is reachable two ways
  // that TEACH THEMSELVES — the hotbar's leftmost slot on key `1` (HOTBAR_ATTACK_KEY below,
  // drawn on screen with its own key cap and tappable on touch) and left-click — so a third
  // default letter bought nothing but an extra line on the controls card. (History: this was
  // 'Space', then WP-5H swapped it to 'KeyV'; that is the bind being removed here.)
  //
  // `null` is a first-class value in this table, not a hole: setBind() already writes null into
  // whichever action loses a contested key, actionFor() can never match it (no keydown carries a
  // null `code` — and actionFor bails on a falsy one regardless), and keyName(null) renders "None".
  // So the Attack row stays in the Controls tab and a player who wants V back is one click away.
  //
  // NO BIND_VERSION BUMP, deliberately. The version gate below exists for a default that MOVES
  // ONTO a key another control now owns — this one moves OFF a key, and Object.assign(BIND,
  // DEFAULTS, stored) already gives a stored `attack:'KeyV'` (the only way anyone now HAS KeyV)
  // priority over the default. A migration here could only take away a bind someone chose.
  attack: null, interact: 'KeyF', sprint: 'ShiftLeft', jump: 'Space',
  bag: 'KeyI', specs: 'KeyO', quests: 'KeyJ', professions: 'KeyK', ranks: 'KeyL',
  // #10: Bestiary. 'B' (the natural mnemonic) is taken by Block since WP-5D, and 'N' by
  // the World Map (built in the same wave) — so 'H' (Handbook of beasts). Rebindable.
  bestiary: 'KeyH',
  trade: 'KeyT', mute: 'KeyM',
  // W8 world map. The conventional 'M' is already mute (see above), so the default is
  // the free, adjacent 'N'; rebindable in the Controls menu like every other action.
  worldmap: 'KeyN',
  dash: 'KeyG', // WP-4F: Burrow Dash (Act II finale unlock) — G was unbound
  // WP-5C: ability hotbar keys, originally 4–6 (continuing what was then a 1–3 consumable
  // row). W11-E1 shifted them one place right to 5–7: the panel's leftmost slot became the
  // BASIC ATTACK on key 1, which pushed the three consumable slots onto 2–4. THIS WAVE shifts
  // them one place further, to 6–8, for the same reason one slot to the left: BLOCK takes panel
  // slot 2 on Digit2 (owner, live: "block should also be 2 on your action bar, so 1 to attack
  // and 2 to block"), so the consumables move to 3–5 and Digit5 stops being free.
  //
  // Digit8 IS free. The only other claim on it is editor.js's TOOL_KEYS, and that is a
  // capture-phase handler which returns unless the level editor is open (editor.js onKey:
  // `if (!state.active) return;`) — it already shadows digits 1–7 on exactly the same terms, so
  // 8 is in no worse a position than the digits the strip has used since W11-E1.
  //
  // Rebindable in the Controls menu; stored binds still sitting on an old default are carried
  // by the v1→v2 and v2→v3 migrations below.
  ability1: 'Digit6', ability2: 'Digit7', ability3: 'Digit8',
  // X-6: target lock-on. 'Tab' is the genre default (WoW/FF/Zelda all cycle targets on it) and
  // it is FREE here: the only other Tab handler in the client is main.js's panel-tab cycler,
  // which is gated on ui.isPanelOpen() and returns before the keybind lookup — so Tab cycles
  // TABS while the character panel is open and TARGETS the rest of the time, which is what a
  // player expects of it in both contexts. Rebindable like everything else; main.js
  // preventDefault()s it so it can never walk DOM focus off the canvas.
  lockon: 'Tab',
  // WP-5D: hold-to-block. NOTE: the plan first suggested 'KeyC', but KeyC is already the
  // hardcoded follow-camera toggle (main.js) that WP-5G leaves unchanged — a HELD block
  // key there would flip the camera on every press. 'KeyB' (mnemonic: Block) is free and
  // the plan explicitly permitted "or similar free key". Rebindable in the Controls menu.
  //
  // B IS THE SPARE NOW, not the only way in: block also sits on the panel's slot 2
  // (HOTBAR_BLOCK_KEY below), which is the home a player can SEE — the same fix W11-E1 made for
  // the attack. Both are HOLDS and both feed the single `store.me.blocking` expression in
  // main.js, so there is no second block state to drift. B is kept because the owner asked for
  // "also", and because this table does not take a working key away from someone using it.
  block: 'KeyB',
  // CONTROLS TOGGLE: show/hide the on-screen controls card (#controls-hint). 'Slash' IS the
  // '?' key (Shift+/) — the genre-standard "help" key, and one of the very few codes still
  // free here: WASD / Shift / Space / V / F / B / Tab / Q / E / I / O / J / K / H / L / N /
  // T / M / G and the digits 1–8 are all claimed above or by the fixed hotbar strip, Enter
  // and Escape are handled ahead of the keybind lookup (chat + menu, main.js), and P (party
  // invite) / C (follow camera) are main.js's two hardcoded keys. Binding on the CODE means
  // the unshifted '/' works too, which is the forgiving behaviour for a player who reads "?"
  // on the card and does not think about Shift.
  //
  // No BIND_VERSION bump: this is a BRAND-NEW action on a previously-unbound key, so the
  // Object.assign(BIND, DEFAULTS, stored) below hands it to returning players for free. The
  // version gate exists for defaults that MOVE ONTO an owned key; nothing moved.
  helper: 'Slash',
  // CAMERA PITCH — the one genuine gap in the camera controls. Q/E have always been the only
  // KEYBOARD camera controls and they are yaw-only, so a player who never discovered
  // right-drag had literally never seen the camera tilt. These are the pitch axis of Q/E.
  //
  // WHY NOT R/F, the convention this obviously wants. `KeyF` is `interact` above, and pitch is
  // a HELD control: holding F to tilt would fire interact on every key-repeat, opening the
  // chest you were standing next to. `KeyR` IS free in gameplay (editor.js claims it for
  // rotate-selection, but behind a capture-phase handler, and main.js gates the pitch
  // integration on !editor.active anyway), so R keeps the ask's letter and `KeyX` — the
  // nearest genuinely unbound key — takes the other half. Rebindable, unlike Q/E: their
  // un-rebindability is a papercut, not a precedent to copy.
  //
  // No BIND_VERSION bump: brand-new actions on previously-unbound keys, which is exactly the
  // case the version gate is documented NOT to be for (see `helper` above).
  pitchDown: 'KeyR', pitchUp: 'KeyX',
};

// Display order + friendly labels for the Controls tab.
export const ACTIONS = [
  ['moveUp', 'Move Forward'], ['moveDown', 'Move Back'],
  ['moveLeft', 'Move Left'], ['moveRight', 'Move Right'],
  ['sprint', 'Sprint'], ['jump', 'Jump'], ['dash', 'Burrow Dash'], ['attack', 'Attack (spare key)'], ['interact', 'Interact / Talk'],
  ['block', 'Block'], ['lockon', 'Lock On / Next Target'], ['ability1', 'Tail Sweep'], ['ability2', 'Belly Flop'], ['ability3', 'Acorn Throw'],
  ['bag', 'Open Bag'], ['specs', 'Character Specs'], ['quests', 'Quest Log'], ['professions', 'Professions'],
  ['bestiary', 'Bestiary'], ['ranks', 'Leaderboard'], ['worldmap', 'World Map'], ['trade', 'Accept Trade'], ['mute', 'Mute Sound'],
  ['pitchDown', 'Tilt Camera Down'], ['pitchUp', 'Tilt Camera Up'],
  ['helper', 'Controls Card'],
];

// Stored-binds schema version. setBind()/resetBinds() persist the WHOLE BIND object, so any
// player who ever opened the Controls tab carries a frozen snapshot of the DEFAULTS of that
// day — changing a default does nothing for them. Bump this (and add a remap below) whenever a
// default MOVES ONTO a key some other control now owns, or those players keep a stale bind
// that silently shadows the new one.
const BIND_VERSION = 3;
const STORE_KEY = 'squirrelKeybinds';
const VERSION_KEY = 'squirrelKeybindsV';

// v1 → v2 (W11-E1): the abilities moved Digit4/5/6 → Digit5/6/7 to clear Digit4 for the third
// consumable slot (the attack slot took key 1 and pushed the consumable row to 2–4). Read as
// [oldDefault, newDefault]: a stored bind is only moved if it is still sitting on its v1
// DEFAULT, so a key the player deliberately chose is never yanked out from under them. Applied
// from the stored snapshot, not from BIND, so the three moves can't cascade into each other.
const V2_MOVES = { ability1: ['Digit4', 'Digit5'], ability2: ['Digit5', 'Digit6'], ability3: ['Digit6', 'Digit7'] };

// v2 → v3 (this wave): BLOCK took panel slot 2 on Digit2, so the consumables moved to 3–5 and the
// abilities one more place right, 5–7 → 6–8. Same shape and same promise as V2_MOVES above: a
// stored bind moves ONLY if it is still sitting on the v2 default, so a key the player chose is
// never yanked out from under them. Without it, a returning player's stored `ability1: 'Digit5'`
// would shadow the first consumable slot forever — actionFor() outranks the strip by design.
const V3_MOVES = { ability1: ['Digit5', 'Digit6'], ability2: ['Digit6', 'Digit7'], ability3: ['Digit7', 'Digit8'] };

export const BIND = {};
(function init() {
  let stored = {};
  let version = BIND_VERSION; // no stored blob at all → nothing to migrate; take the defaults as-is
  try {
    stored = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    if (Object.keys(stored).length) version = Number(localStorage.getItem(VERSION_KEY)) || 1;
  } catch { stored = {}; }
  Object.assign(BIND, DEFAULTS, stored);
  if (version < 2) for (const a in V2_MOVES) if (stored[a] === V2_MOVES[a][0]) BIND[a] = V2_MOVES[a][1];
  // v2 → v3 reads the LIVE value, not `stored`: a v1 blob was just carried 4–6 → 5–7 by the line
  // above and has to ride this hop too (4 → 5 → 6), which a second read of the frozen snapshot
  // could not do. The two passes still cannot cascade into each other, because every entry only
  // ever reads and writes its OWN action. The `wasDefault` clause keeps v1's promise intact: if a
  // v1 player had deliberately chosen the key that v1 called non-default, the pass above left it
  // alone and this one must too.
  if (version < 3) {
    for (const a in V3_MOVES) {
      const wasDefault = version >= 2 || stored[a] === undefined || stored[a] === V2_MOVES[a][0];
      if (wasDefault && BIND[a] === V3_MOVES[a][0]) BIND[a] = V3_MOVES[a][1];
    }
  }
  if (version < BIND_VERSION) persist(); // one-time rewrite; stamps the new version
})();

function persist() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(BIND));
    localStorage.setItem(VERSION_KEY, String(BIND_VERSION));
  } catch { /* private mode / quota — binds stay live for this session, just unsaved */ }
}

// Which action (if any) a physical key code is bound to.
// The `!code` bail-out is what makes `null` safe as a BIND value (attack ships unbound): without
// it, actionFor(undefined) would match every unbound action and hand back the first one. Every
// real caller passes a KeyboardEvent.code — always a non-empty string — so this only ever fires
// for a programmatic lookup, which is exactly where the wrong answer would be hardest to spot.
export function actionFor(code) {
  if (!code) return null;
  for (const a in BIND) if (BIND[a] === code) return a;
  return null;
}

export const HOTBAR_ATTACK_KEY = 'Digit1';
export const HOTBAR_BLOCK_KEY = 'Digit2';
export const HOTBAR_CONSUMABLE_KEYS = ['Digit3', 'Digit4', 'Digit5'];

export function hotbarActionFor(code) {
  if (!code || actionFor(code)) return null;
  if (code === HOTBAR_ATTACK_KEY) return { kind: 'attack' };
  if (code === HOTBAR_BLOCK_KEY) return { kind: 'block' };
  const slot = HOTBAR_CONSUMABLE_KEYS.indexOf(code);
  return slot >= 0 ? { kind: 'consumable', slot } : null;
}

export function setBind(action, code) {
  // a key drives at most one action — steal it from whoever else held it
  for (const a in BIND) if (BIND[a] === code && a !== action) BIND[a] = null;
  BIND[action] = code;
  persist();
}

export function resetBinds() {
  for (const k of Object.keys(BIND)) delete BIND[k];
  Object.assign(BIND, DEFAULTS);
  persist();
}

// Human-friendly key name for the UI.
export function keyName(code) {
  if (!code) return 'None';
  const map = {
    Space: 'Space', ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift',
    ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl', AltLeft: 'L-Alt', AltRight: 'R-Alt',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Tab: 'Tab', Enter: 'Enter', Backquote: '`', Minus: '-', Equal: '=',
    // Shown as the shifted glyph the card and the Settings note both name, not "Slash".
    Slash: '?', Comma: ',', Period: '.', Semicolon: ';', Quote: "'",
  };
  if (map[code]) return map[code];
  return code.replace(/^Key/, '').replace(/^Digit/, '');
}
