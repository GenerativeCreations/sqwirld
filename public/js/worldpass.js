
// The cache key is WORLD-QUALIFIED for the same reason the identity keys are (Stage 1/1F): one
// browser can visit many worlds, and handing world B the key it cached for world A would refuse
// the join with a "wrong password" that the player cannot act on. Built here from a worldId
// passed IN rather than imported, so this module stays Node-safe and unit-testable.
export function worldPassKey(worldId) {
  return `sqwWorldPass@${String(worldId || 'world1')}`;
}

// Every storage access is wrapped: storage can be absent (Node), disabled (Safari private mode,
// a locked-down profile) or throw on read as well as write. A blocked storage must cost the
// player a re-type, never the title screen.
export function readCachedWorldPass(storage, worldId) {
  try {
    const v = storage && storage.getItem(worldPassKey(worldId));
    return typeof v === 'string' ? v : '';
  } catch { return ''; }
}

export function writeCachedWorldPass(storage, worldId, value) {
  try {
    const v = String(value ?? '');
    if (!v) { storage.removeItem(worldPassKey(worldId)); return false; }
    storage.setItem(worldPassKey(worldId), v);
    return true;
  } catch { return false; }
}

export function clearCachedWorldPass(storage, worldId) {
  try { storage.removeItem(worldPassKey(worldId)); return true; } catch { return false; }
}

// Trimmed on BOTH sides of the wire — server/worldpass.js normalizes identically — so a password
// pasted out of a chat message with a trailing space is not a mystery failure. Length-capped to
// match the server's own bound so the two can never disagree about what was sent.
export const WORLD_PASS_MAX = 256;
export function normalizeWorldPass(raw) {
  return String(raw ?? '').trim().slice(0, WORLD_PASS_MAX);
}

// The message shown above the field. Distinguishes the two cases the player can actually be in,
// because "that was wrong" and "we need this" call for different next actions — and because a
// retry prompt that says nothing about the previous attempt reads as a UI that ignored you.
export function promptCopy(hadWrongAttempt) {
  return hadWrongAttempt
    ? 'That world password was not right. Ask whoever runs this world for the current one.'
    : 'This world is private. Enter its world password to play here. It is NOT your sqwirl’s own passphrase, and it is the same for everyone on this world.';
}

// ---------------------------------------------------------------------------
// DOM — nothing below this line runs, or is even reachable, outside a browser
// ---------------------------------------------------------------------------

const PROMPT_CSS = `
#wpass{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:rgba(8,5,2,.82);backdrop-filter:blur(3px)}
#wpass .wp-frame{background:rgba(22,15,8,.96);border:2px solid var(--accent,#74af4c);border-radius:16px;padding:16px;width:min(430px,94vw);box-shadow:0 18px 60px rgba(0,0,0,.6);color:var(--ink,#f3e7cf)}
#wpass .wp-title{font-weight:bold;letter-spacing:.06em;margin-bottom:9px}
#wpass p{font-size:13px;line-height:1.55;margin:0 0 12px;color:var(--ink-soft,#e3d3b2)}
#wpass input{width:100%;box-sizing:border-box;padding:9px 11px;border-radius:9px;font-size:14px;background:rgba(0,0,0,.28);border:1.5px solid rgba(243,231,207,.24);color:var(--ink,#f3e7cf)}
#wpass .wp-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:12px}
#wpass button{padding:7px 14px;border-radius:9px;cursor:pointer;font-size:13px}
#wpass .wp-go{font-weight:bold;background:color-mix(in oklab,var(--accent,#74af4c) 22%,transparent);border:1.5px solid var(--accent,#74af4c);color:var(--ink,#f3e7cf)}
#wpass .wp-cancel{background:rgba(243,231,207,.08);border:1.5px solid rgba(243,231,207,.24);color:var(--ink-mute,#cdb78f)}
`;

// The prompt. Built from createElement + textContent throughout rather than from an HTML string:
// there is no stranger-authored text in this dialog today, but a dialog that asks for a secret is
// the last place to rely on remembering to escape, and the DOM API makes the question moot.
//
// Returns a close function so a caller that is torn down (a superseded socket, a player who
// pressed Play again) can dismiss a prompt it no longer owns.
export function showWorldPassPrompt({ hadWrongAttempt = false, initial = '', onSubmit, onCancel } = {}) {
  if (typeof document === 'undefined') return null;
  const prior = document.getElementById('wpass');
  if (prior) prior.remove();

  if (!document.getElementById('wpass-style')) {
    const st = document.createElement('style');
    st.id = 'wpass-style';
    st.textContent = PROMPT_CSS;
    document.head.appendChild(st);
  }

  const overlay = document.createElement('div');
  overlay.id = 'wpass';
  const frame = document.createElement('div');
  frame.className = 'wp-frame';

  const title = document.createElement('div');
  title.className = 'wp-title';
  title.textContent = '🔒 PRIVATE WORLD';

  const copy = document.createElement('p');
  copy.textContent = promptCopy(hadWrongAttempt);

  const input = document.createElement('input');
  input.type = 'password';
  // A world password is shared out loud and typed once a session, so let the browser help: a
  // dedicated autocomplete token keeps it out of the "your password for this site" bucket that
  // the account passphrase field would claim, which is exactly the conflation to avoid.
  input.autocomplete = 'one-time-code';
  input.maxLength = WORLD_PASS_MAX;
  input.placeholder = 'World password';
  input.value = initial || '';

  const actions = document.createElement('div');
  actions.className = 'wp-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'wp-cancel';
  cancel.textContent = 'Back';
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'wp-go';
  go.textContent = 'Enter world';

  let settled = false;
  const close = () => { if (overlay.parentNode) overlay.remove(); };
  const finish = (fn, arg) => { if (settled) return; settled = true; close(); if (fn) fn(arg); };

  go.addEventListener('click', () => {
    const v = normalizeWorldPass(input.value);
    if (!v) { input.focus(); return; } // an empty submit is a no-op, not a failed round trip
    finish(onSubmit, v);
  });
  cancel.addEventListener('click', () => finish(onCancel));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });

  actions.append(cancel, go);
  frame.append(title, copy, input, actions);
  overlay.append(frame);
  document.body.appendChild(overlay);
  try { input.focus(); } catch { /* focus is a nicety */ }

  return close;
}
