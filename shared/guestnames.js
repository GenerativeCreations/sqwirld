// GUEST NAMES — the word lists and the minting rule for "just jump in".
//
// THE ASK (owner, verbatim): "as far as the guest names go, lets make them random based on words
// that would fit sqwirl world with a pattern like 'FirstWord'+'SecondWord'+'Number [if necessary
// to make sure no duplicate]'."
//
// So a guest is "MossyAcorn", not "Guest Hazel47". Two words, CamelCase, no space, and a number
// ONLY when that exact name is already spoken for. The number is not decoration — it is the
// collision escape hatch, and a world with one guest on it never shows one.
//
// WHY THIS FILE IS IN shared/. The server mints the name, but the client is the thing that has to
// RENDER it — the leaf marker below rides on every surface a guest's name appears on, and the
// client should be able to preview/validate the shape without a second, drifting copy of the word
// lists. One table, two runtimes, the same import path idiom every other shared/ module uses.
//
// WHAT CHANGED, AND WHAT DID NOT. The old scheme put guests in a RESERVED namespace ("Guest ..."),
// and the prefix was doing three jobs at once: it was the marker a human read, the thing that made
// the name un-registerable, and the collision story. Dropping the prefix drops only the FIRST of
// those onto new plumbing (GUEST_MARK, below, rendered from the `guest` flag the snapshot already
// carries) — the other two are unchanged and are argued in server/persistence.js's makeGuestName.
//
// THE WORD LISTS. Two constraints beyond taste, both PINNED BY TEST (test/guestnames.mjs):
//   · every FIRST×SECOND combination, with every suffix, must pass server/namefilter.js. The
//     filter normalizes (lowercase, leet-fold, strip separators) and substring-matches, so a
//     combination can be dirty even when neither half is — the boundary between two clean words
//     makes new letters adjacent, and a digit suffix folds to a LETTER (5 -> s, 7 -> t, 9 -> g).
//     That is not a hypothetical, and it is not rare. Five words were pulled from the first draft
//     by exactly this check, and not one of them is guessable by reading the word alone:
//       Leaf / Fluff / Rump's predecessor "Ruff" — any word ending in "f", plus the suffix 49,
//         folds to "f" + "a" + "g".
//       Dash — "Dash" + 17 folds to "dash" + "it", and "shit" is sitting across that seam.
//       Rowan — "Rowan" + any SECOND starting with K ("Knot", "Kernel") spells "wank" across the
//         join, with no digit involved at all.
//     3600 bases x 98 suffixes is cheap to check and impossible to eyeball, so the test checks it,
//     and any word added here has to survive the same sweep.
//   · no word may read as an existing NPC (server/npcs.js) or as a name a real player would
//     plausibly hold. "Guest Hazel47" was safe because the prefix disowned it; "HazelAcorn" would
//     not be, because Hazel is an NPC in the Drey. So Hazel, Maple, Bramble, Thistle, Sorrel,
//     Bracken, Nutmeg, Linden, Sprig, Tansy, Marrow, Quill, Wick, Filbert, Wren, Cobb, Rill, Pip,
//     Mast, Burr, Nibbles, Burrnip and Pemberton are all deliberately absent.
//
// LENGTH. server/index.js's normalizeName caps a name at 16 characters, and a name that gets
// truncated on the wire is a different name than the one the store checked. Every word here is
// at most 7 characters, so the longest base is 14 and a two-digit suffix still fits inside 16.
// GUEST_NAME_MAX is the ceiling the minter honours; the test pins the arithmetic.

export const GUEST_NAME_MAX = 16;

// THE LEAF. The name no longer says "Guest", so the marker has to. One character, prepended to
// the name wherever a human reads it (the plate over the head, the chat line), driven by the
// `guest` boolean the player snapshot already ships (server/game.js's `guest: p.guest || undefined`)
// rather than by parsing the name — which is the whole point of moving off a name prefix. It is
// the same leaf the guest toasts and the #guest-badge already use, so a player learns it once.
export const GUEST_MARK = '🍃';

// Prepend the leaf to a name iff this player is a guest. The one place the spacing is decided, so
// the nameplate, the chat log and the join/leave line cannot drift apart by a space.
export const guestLabel = (name, guest) => (guest ? `${GUEST_MARK} ${name}` : String(name));

// FIRST — a quality: how a squirrel looks, moves, or which corner of the wood it came out of.
// 60 words. Adjective-ish so "FirstSecond" reads as a description rather than as two nouns
// jammed together ("MossyAcorn", not "AcornMossy").
export const GUEST_FIRST = [
  'Mossy', 'Bristle', 'Fern', 'Dusky', 'Tufty', 'Amber', 'Cinder', 'Willow', 'Dapple', 'Rusty',
  'Nimble', 'Plucky', 'Brisk', 'Fuzzy', 'Perky', 'Sunny', 'Misty', 'Frosty', 'Golden', 'Silver',
  'Copper', 'Bronze', 'Autumn', 'Winter', 'Spring', 'Velvet', 'Downy', 'Silken', 'Snug', 'Cozy',
  'Spry', 'Bouncy', 'Chirpy', 'Zippy', 'Wiggly', 'Curly', 'Scruffy', 'Ruffled', 'Shaggy', 'Bushy',
  'Speckle', 'Freckle', 'Hollow', 'Meadow', 'Timber', 'Cedar', 'Birch', 'Alder', 'Aspen', 'Elder',
  'Larch', 'Juniper', 'Clover', 'Heather', 'Ivy', 'Laurel', 'Myrtle', 'Pebble', 'Ripple', 'Holly',
];

// SECOND — a thing out of this world specifically: squirrel anatomy, squirrel verbs, and the
// furniture of the Drey and the wood around it. 60 words.
export const GUEST_SECOND = [
  'Acorn', 'Paw', 'Tail', 'Nutkin', 'Bough', 'Burrow', 'Whisker', 'Drey', 'Twig', 'Cheek',
  'Tuft', 'Bark', 'Branch', 'Frond', 'Root', 'Seed', 'Cone', 'Sprout', 'Bud', 'Vine',
  'Muzzle', 'Scamper', 'Dart', 'Leap', 'Scurry', 'Chirp', 'Squeak', 'Snout', 'Claw', 'Pelt',
  'Rump', 'Stump', 'Knot', 'Nook', 'Den', 'Nest', 'Perch', 'Ledge', 'Ridge', 'Grove',
  'Glade', 'Thicket', 'Copse', 'Hedge', 'Brook', 'Creek', 'Pond', 'Fen', 'Stone', 'Boulder',
  'Shell', 'Husk', 'Kernel', 'Crown', 'Tassel', 'Feather', 'Sapling', 'Thorn', 'Berry', 'Cache',
];

// How many distinct two-word names exist before a single digit is spent. 3600 — comfortably more
// than MAX_PLAYERS on any world, which is what makes the plain, number-free name the common case.
export const GUEST_BASE_COUNT = GUEST_FIRST.length * GUEST_SECOND.length;

// The suffix ladder. 2 because "MossyAcorn" is the first one and "MossyAcorn1" would imply it was
// "MossyAcorn0"; the top is the point past which a longer number would not fit under 16 characters
// for the longest base anyway, and a world holding 99 guests on ONE base is far past capacity.
export const GUEST_SUFFIX_FIRST = 2;
export const GUEST_SUFFIX_LAST = 99;

// Uniform pick over the 3600 bases from a single random draw, so a seeded RNG reproduces exactly
// one name per call and the test can pin the sequence.
export function guestBaseFrom(r) {
  const n = Math.floor(r * GUEST_BASE_COUNT);
  const i = Math.min(Math.max(n, 0), GUEST_BASE_COUNT - 1);
  return GUEST_FIRST[Math.floor(i / GUEST_SECOND.length)] + GUEST_SECOND[i % GUEST_SECOND.length];
}

/**
 * Mint a guest name.
 *
 * `free(name)` is the CALLER's collision oracle — persistence.js passes one that answers "no
 * registered character, no look-alike of one, and nobody online is using it". This module owns the
 * words and the shape; it deliberately owns nothing about the store.
 *
 * THE RULE, in the owner's order:
 *   1. draw a base uniformly. Free? That is the name. No number. This is the overwhelming case.
 *   2. taken? walk the suffix ladder on THAT base — 2, 3, 4 ... — and take the first free one.
 *      The number is added only because it had to be.
 *   3. that base saturated? draw another and repeat, up to `tries`. A bounded loop rather than a
 *      "shuffle all 3600" pass because the expected number of iterations is one.
 *   4. everything collided? return '' and let the caller fall back. It never gets here on a world
 *      that has not exhausted 3600 bases x 98 suffixes.
 *
 * Returns '' rather than throwing: the join path's answer to "no name available" is a polite
 * joinfail, not a 500.
 */
export function mintGuestName(free, rand = Math.random, tries = 40) {
  const ok = typeof free === 'function' ? free : () => true;
  for (let t = 0; t < tries; t++) {
    const base = guestBaseFrom(rand());
    if (base.length <= GUEST_NAME_MAX && ok(base)) return base;
    for (let n = GUEST_SUFFIX_FIRST; n <= GUEST_SUFFIX_LAST; n++) {
      const cand = `${base}${n}`;
      if (cand.length <= GUEST_NAME_MAX && ok(cand)) return cand;
    }
  }
  return '';
}
