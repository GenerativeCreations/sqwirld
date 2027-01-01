// Server-side name moderation for new squirrels. No filter is perfect — this stops
// the obvious stuff; a report/rename path is the real backstop for what slips by.
//
// How it works (mirrors how most systems do it):
//   1. NORMALIZE so evasions collapse to the same string: lowercase, map common
//      leet chars (0->o, 4->a, @->a, $->s, …), drop separators/punctuation, and
//      a deduped copy so "fuuuck" -> "fuck".
//   2. Substring-match a BLOCKLIST of genuine profanity/slurs/sexual terms.
//   3. An ALLOWLIST rescues legit names that happen to contain a blocked substring
//      (the "Scunthorpe problem": Peacock, Dickens, raccoon, Spicy, shiitake …).
//   4. Reserve a few impersonation names (admin/staff/system).
// Biased to over-block; tune the lists below.

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'i', '|': 'i' };

function normalize(s) {
  let out = '';
  for (const ch of String(s).toLowerCase()) {
    const c = LEET[ch] ?? ch;
    if (c >= 'a' && c <= 'z') out += c;
  }
  return out;
}
const dedupe = (s) => s.replace(/(.)\1+/g, '$1'); // collapse repeats: fuuuck -> fuck

// Genuine profanity / slurs / sexual terms, substring-matched on the normalized
// name. Kept specific enough to avoid most legit-word collisions; the rest are
// caught by ALLOW below. Add terms here as needed.
const BLOCKED = [
  'fuck', 'shit', 'cunt', 'bitch', 'bastard', 'asshole', 'jackass', 'dumbass',
  'dick', 'cock', 'douche', 'pussy', 'whore', 'slut', 'dildo', 'wank', 'jizz',
  'boner', 'porn', 'rape', 'rapist', 'molest', 'pedo', 'pedophile',
  'nazi', 'hitler', 'faggot', 'fag', 'retard', 'nigger', 'nigga',
  'chink', 'kike', 'tranny', 'coon', 'gook', 'beaner', 'wetback',
];

// Reserved to stop impersonation of staff/system. Matched as a name PREFIX so
// "admin123"/"Server1" are caught, while "Modest"/"Downer" (which don't start with
// a reserved word) pass fine.
//
// GUEST PLAY: 'guest' is reserved for the same reason the rest of this list is — it is a name that
// MEANS something to whoever reads it. Nobody may register an account that reads as a guest, in
// any case, with any punctuation: normalize() lowercases and folds leet before this runs, so
// "GUEST", "Gu3st" and "G.u.e.s.t" all land in this branch too.
//
// It no longer describes the names guests actually GET. Since the owner's "FirstWord + SecondWord
// + Number" ask, persistence.makeGuestName mints ordinary sqwirl names ("MossyAcorn") out of
// shared/guestnames.js, and what marks a guest to a human is the 🍃 leaf the client renders from
// the `guest` flag — not a name prefix. This entry still guards the reserved fallback names
// ("Guest 4821") and the bare word. The reasoning for that split, and the deliberate decision
// that a real player MAY register a name a guest is currently using, are written out above
// makeGuestName in server/persistence.js.
const RESERVED = ['admin', 'administrator', 'moderator', 'owner', 'staff', 'system', 'server', 'official', 'sqwirld', 'guest'];

// Legit words that contain a blocked substring — allowed despite the match.
const ALLOW = [
  'raccoon', 'spicy', 'spice', 'peacock', 'hancock', 'woodcock', 'cockpit',
  'cockatoo', 'shuttlecock', 'dickens', 'dickinson', 'cockburn', 'shiitake',
  'shitake', 'scunthorpe', 'assassin', 'analyst',
];

// The per-word core, shared by checkName and checkChat: normalize → ALLOW rescue → BLOCKED
// substring (on both the normalized and deduped forms). True = clean.
function wordClean(word) {
  const norm = normalize(word);
  if (!norm) return true; // all-symbols token; harmless
  if (ALLOW.includes(norm)) return true;
  const forms = [norm, dedupe(norm)];
  for (const w of BLOCKED) {
    if (forms.some((f) => f.includes(w))) return false;
  }
  return true;
}

export function checkName(name) {
  const norm = normalize(name);
  if (!norm) return { ok: true }; // all-symbols name; harmless, length is checked elsewhere
  if (ALLOW.includes(norm)) return { ok: true }; // exact-match rescue (before the RESERVED prefix check)
  if (!wordClean(name)) return { ok: false, reason: 'Please pick a friendlier name.' };
  if (RESERVED.some((r) => norm.startsWith(r))) return { ok: false, reason: 'That name is reserved. Pick another.' };
  return { ok: true };
}

// A7: chat blocklist. Check EACH word, not the whole string — normalizing a whole sentence into
// one letter-blob makes "look at the peacock" contain `cock` with no possible ALLOW rescue, so
// whole-string checking would false-positive half of casual chat. Over-blocking a single word is
// acceptable (same bias as names); /mute + /kick are the backstop for what slips through.
export function checkChat(text) {
  for (const word of String(text).split(/\s+/)) {
    if (word && !wordClean(word)) return { ok: false };
  }
  return { ok: true };
}
