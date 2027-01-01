
import crypto from 'node:crypto';

export const WORLD_PASS_MIN = 5;

// The env var is named SERVER_PASSWORD (not WORLD_PASSWORD) to match the name the community plan
// §4.3 specifies and HOSTING.md will document. It reads correctly from a host's point of view:
// they are running a server, and this is its password.
const RAW = process.env.SERVER_PASSWORD;

// Trailing whitespace in an env var is invisible and would make the password undiscoverably wrong
// for everyone the host shares it with, so it is trimmed at BOTH ends — here and on the candidate
// — which makes the two sides agree by construction rather than by luck.
export function normalizeWorldPass(raw) {
  return String(raw ?? '').trim();
}

const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest();

// The gate as a FACTORY over its secret, with the module-level singleton built from the env just
// below. Two reasons, both about being able to prove this works: a factory can be exercised in
// Node against a dozen different secrets in one process (an env-only module can be tested against
// exactly one, whichever the harness was launched with), and it keeps the single configured
// secret in one closure instead of in module scope where a later edit could log it by accident.
export function makeWorldPassGate(raw) {
  const configured = normalizeWorldPass(raw);
  const passworded = configured.length > 0;
  const hash = passworded ? sha256(configured) : null;
  return {
    passworded,
    // TRUE means "let this join proceed to normal account auth".
    //
    // An unpassworded world returns true for everything, INCLUDING an absent candidate — the gate
    // is simply not there, and a client that sends `wp` to an open world is not punished for it
    // (an old or mis-configured client must never be worse off than a silent one).
    check(candidate) {
      if (!passworded) return true;
      // Bound the input before hashing. A 10MB string would otherwise be hashed on every attempt,
      // which is the amplifier this whole file exists to avoid; 256 is far past any real password
      // and the client never sends more. Truncation, not rejection: a too-long candidate is wrong.
      const given = normalizeWorldPass(candidate).slice(0, 256);
      // Hash BOTH sides before comparing. That is what makes the compare length-independent:
      // without it, timingSafeEqual throws on differing lengths, and the throw is a length oracle.
      return crypto.timingSafeEqual(sha256(given), hash);
    },
  };
}

const GATE = makeWorldPassGate(RAW);

// `passworded` — the field the server-entry contract (§S2) carries and the Worlds picker renders
// as a 🔒 chip. A boolean, never the password: /healthz is public, unauthenticated and CORS-open.
export const WORLD_PASSWORDED = GATE.passworded;

// The boot-time verdict, returned rather than thrown so index.js owns the exit and the tests can
// assert the message without a subprocess. `{ ok:false, reason }` means REFUSE TO BOOT.
export function validateWorldPassConfig(raw = RAW) {
  const v = normalizeWorldPass(raw);
  if (!v) return { ok: true, passworded: false };
  if (v.length < WORLD_PASS_MIN) {
    return {
      ok: false,
      passworded: true,
      reason: `SERVER_PASSWORD must be at least ${WORLD_PASS_MIN} characters (got ${v.length}). `
        + 'Refusing to start: a world password that is silently ignored would leave this world open '
        + 'while you believed it was private. Set a longer one, or unset SERVER_PASSWORD for an open world.',
    };
  }
  return { ok: true, passworded: true };
}

// This world's gate, bound to SERVER_PASSWORD. The one the request path calls.
export const checkWorldPass = (candidate) => GATE.check(candidate);

// The refusal text. FLAT and identical for "you sent nothing" and "you sent the wrong thing", for
// the same reason persistence.AUTH_FAIL_REASON is flat: a gate that distinguishes its failure
// modes tells a stranger which half they got right. The client does not need the distinction —
// it re-prompts on the machine-readable `code`, never on this string.
export const WORLD_PASS_FAIL_REASON = 'This world is private. Enter its world password to play here. 🔒';

// The machine-readable tag on the refusal. The client keys its re-prompt on THIS, not on the
// prose above — copy changes must never break the flow, and a stale client that has never heard
// of the code simply shows the sentence, which is a complete and honest explanation on its own.
export const WORLD_PASS_FAIL_CODE = 'worldpass';
