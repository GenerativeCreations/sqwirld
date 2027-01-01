
export const LOOK_TOKEN_VERSION = '1';

// The field order IS the format. Changing it changes the meaning of every token already in the
// wild, so it may only be appended to behind a new version digit — never reordered in place.
export const LOOK_FIELDS = ['fur', 'belly', 'eyes', 'ears', 'tail', 'patch', 'chonk', 'cheeks'];

export const LOOK_FORMATS = Object.freeze({ 1: LOOK_FIELDS, 2: Object.freeze([...LOOK_FIELDS, 'eyeShape', 'eyes2']), 3: Object.freeze([...LOOK_FIELDS, 'eyeShape', 'eyes2', 'tufts']) });

// Exactly the charset the site emits: a version digit then lower-case base-36 digits, one per field.
// Anything else is not a token this build reads. (Callers lower-case first, so a link that has
// been shouted through a URL-uppercasing mail client still works.)
const TOKEN_RE = /^(?:1[0-9a-z]{8}|2[0-9a-z]{10}|3[0-9a-z]{11})$/;

const clamp = (n, max) => (n < 0 ? 0 : n > max ? max : n);

/**
 * Decode a `?look=` token into a look object, clamped against the game's own ranges.
 *
 * @param {unknown} token   the raw parameter value, straight off the URL
 * @param {object}  ranges  { fur, belly, eyes, ears, tail, patch, chonk, cheeks } — COUNTS
 *                          (i.e. the valid index range is 0..count-1), built by the caller from
 *                          the pickers' own source arrays so widening a picker widens this too.
 * @returns {object|null}   a look object, or null for anything malformed. Never throws.
 */
export function decodeLookToken(token, ranges) {
  if (typeof token !== 'string') return null;
  const s = token.toLowerCase();
  if (!TOKEN_RE.test(s)) return null;
  const out = {}, fields = LOOK_FORMATS[s[0]];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    const n = parseInt(s[i + 1], 36);
    if (!Number.isFinite(n)) return null; // unreachable given TOKEN_RE, kept as the belt
    const count = ranges?.[f];
    if (!Number.isFinite(count) || count < 1) return null; // caller handed us a broken table
    out[f] = clamp(n, count - 1);
  }
  return out;
}

/**
 * Pull a look out of a query string. Pure: hand it `location.search`, get back a look or null.
 * A missing parameter, a duplicate, an empty value or a malformed token are all null — the
 * caller's no-parameter path — so "this link has no look" and "this link's look is nonsense"
 * are deliberately the same outcome rather than two behaviours to keep in sync.
 */
export function lookFromSearch(search, ranges) {
  let raw = null;
  try {
    raw = new URLSearchParams(search || '').get('look');
  } catch {
    return null; // URLSearchParams is total in practice; a throw here is still not our problem
  }
  return decodeLookToken(raw, ranges);
}

/**
 * THE DICE — one roll, shared by the 🎲 Randomize button, a first-timer's starting look and the
 * guest door. Lives here rather than in title.js only so that node can call it: the distribution
 * is a contract (test/titlelook.mjs asserts it), and a contract that cannot be executed outside a
 * browser is a comment.
 *
 * Every range is read from `ranges`, which title.js builds from the PICKERS' OWN SOURCE arrays —
 * so adding a fur colour or a tail style widens the dice for free, with no second table to
 * remember. Two deliberate exceptions, both pre-existing and both kept verbatim:
 *
 *  - chonk stays MODEST (3..7 of the slider's 0..10). A random sqwirl gets a little character,
 *    never a grotesque extreme; the slider still reaches 0/10 by hand.
 *  - THE EYES start as everyone's do, the button eye in near black (the owner's pick); only the Randomize
 *    button rolls them (randomEyes).
 *  - THE TUFTS start on, on whatever ears it rolls (the approved look wears them); the Randomize button rolls them.
 *  - CHEEK CARGO: `cheeks` is not randomized (and has no picker). It's derived from pack
 *    fullness server-side, so a random value here would preview a face the player never gets —
 *    the server rewrites it the moment they join. Pinned to 0, the empty-pack value, so the
 *    creation preview is honest: this is the sqwirl that walks out of the burrow with nothing
 *    in its pouch.
 */
export function randomLook(ranges) {
  const r = (n) => Math.floor(Math.random() * n);
  return {
    fur: r(ranges.fur),
    belly: r(ranges.belly),
    eyes: 0,
    eyeShape: 0,
    eyes2: 0,
    ears: r(ranges.ears),
    tufts: 1,
    tail: r(ranges.tail),
    patch: r(ranges.patch),
    chonk: 3 + r(5),
    cheeks: 0,
  };
}

/** The Randomize button's roll for the ear tufts and the eyes: any shape, any colour, and one time in ten two different ones. */
export function randomEyes(ranges) {
  const r = (n) => Math.floor(Math.random() * n);
  return { eyes: r(ranges.eyes), eyeShape: r(ranges.eyeShape), eyes2: r(10) ? 0 : r(ranges.eyes2), tufts: r(3) ? 1 : 0 };
}
