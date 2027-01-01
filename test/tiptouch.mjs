// ONBOARDING P1 §5 regression, RE-BASELINED FOR THE COACH (tutorial plan §6):
// NO TEACHING COPY MAY NAME A CONTROL A PHONE DOES NOT HAVE.
//
// The original defect, measured: `hud.tutorialTip(id, text)` took a BARE STRING and had no seam
// for a platform variant. That one line is why 14 of the 27 tips were wrong on phones — "Press J",
// "press F to talk", "Press 3–5", "W / S climb", "press T/P" (which have NO touch binding at all,
// so that tip was unactionable). And because every tip is one-shot-latched in localStorage
// (`sqTut_<id>`), a tip that was wrong was wrong PERMANENTLY for that player: it burned on first
// sight and never came back.
//
// WHAT CHANGED, AND WHY THIS FILE MOVED WITH IT. The tip system is retired. Sixteen of the 27 tips
// duplicated a step the COACH now teaches with one lit control at a time (`public/js/coach.js`,
// the ten beats); the survivors are FIELD CARDS in the same table, rendered in the same dock. So
// the copy this file audits lives in ONE file instead of at 27 call sites — which is a strictly
// wider net, because it now covers the beats' cards and their stuck rephrases too, not only the
// handful of strings that happened to be passed to `tutorialTip`.
//
// The two halves are unchanged in spirit:
//   (1) THE SEAM works — a {keys, touch} pair resolves against body.touch, exactly the signal
//       ui.js and main.js already use, and a plain string still passes through untouched. It lives
//       in coach.js now (the card table has to resolve it, and hud.js importing coach.js while
//       coach.js imported hud.js would be the import cycle hud.js's header rules out); hud.js
//       re-exports it so nothing that already imported it had to change.
//   (2) THE INVENTORY holds — every surviving lesson ships a touch variant, and no touch string
//       anywhere reintroduces keyboard-only vocabulary. Half (2) is the one that matters over
//       time: half (1) can't regress silently, but a new card added next month with "Press K" in
//       it absolutely can.
//
// Run: node test/tiptouch.mjs

import fs from 'node:fs';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const COACH = fs.readFileSync('public/js/coach.js', 'utf8');
const HUD = fs.readFileSync('public/js/hud.js', 'utf8');

// ---------------------------------------------------------------------------
// (1) The seam itself. coach.js reaches for `document`, `localStorage` and real DOM nodes, so
// rather than stand up a DOM we lift the resolver out of the source and run it against a fake
// body. That keeps the test honest about WHICH expression ships (it is read out of the file)
// without pulling in a DOM library the project does not depend on.
// ---------------------------------------------------------------------------
console.log('ONBOARDING P1 §5a: the coach resolves {keys, touch} at display time');
{
  ok(/export const pickVariant = /.test(COACH), 'coach.js defines the variant resolver');
  ok(/export \{ pickVariant \} from '\.\/coach\.js';/.test(HUD),
    '…and hud.js re-exports it, so every caller that already imported it from there is untouched');
  ok(/const line = keyToken\(pickVariant\(raw\), shown\.againKey\);/.test(COACH),
    'the card renders through it — the seam is actually in the render path, not just declared');
  ok(/fieldCard = \{ id, text: pickVariant\(body\) \};/.test(COACH),
    '…and so does a field card, which is where the eleven surviving tips ended up');

  // The signal MUST be body.touch, not matchMedia('(pointer: coarse)'). The codebase draws this
  // distinction deliberately: body.touch tracks the LAST INPUT DEVICE USED, the media query
  // tracks the PRIMARY pointer. A card is read at the moment of an action, so "what did you just
  // touch" is the right question — the same reason ui.js's greeter pick chose it.
  const resolver = COACH.slice(COACH.indexOf('export const pickVariant'), COACH.indexOf('function keyToken'));
  ok(/classList\.contains\('touch'\)/.test(resolver), 'it picks off body.touch — the last-input-device signal');
  ok(!/matchMedia/.test(resolver), '…and NOT matchMedia(pointer: coarse), which answers a different question (primary pointer)');

  // Run the real expression against a fake document, both ways.
  const src = resolver.slice(resolver.indexOf('export const pickVariant')).replace(/^export /, '');
  const build = (touch) => {
    if (!src.startsWith('const pickVariant')) return () => '<no resolver in this build>';
    return new Function('document', `${src}; return pickVariant;`)(
      { body: { classList: { contains: (c) => touch && c === 'touch' } } },
    );
  };
  const pick = build(false);
  const pickTouch = build(true);
  ok(pick('a plain string') === 'a plain string', 'a plain string passes through unchanged — copy that is already correct needs no edit');
  ok(pickTouch('a plain string') === 'a plain string', '…on touch too');
  ok(pick({ keys: 'Press J', touch: 'Tap 📜' }) === 'Press J', 'a variant pair resolves to `keys` on a pointer device');
  ok(pickTouch({ keys: 'Press J', touch: 'Tap 📜' }) === 'Tap 📜', '…and to `touch` on a touch device');

  // The seam's other half, new with the coach: a `keys` string may name a REBINDABLE control, and
  // it must read the player's actual bind rather than the shipped default. A touch string never
  // carries one, because there is no key to name.
  ok(/text\.replace\(\/\\\{key\\\}\/g, label\)/.test(COACH) && /keyName\(BIND\[action\]\)/.test(COACH),
    "{key} in a `keys` string is substituted with the player's ACTUAL bind, so a rebound control is never lied about");
}

// ---------------------------------------------------------------------------
// (2) The inventory. Plan §2.6: sixteen tips retire into the beats' cards; eleven survive as
// field cards. The six a first-session TOUCH player actually hits must each ship a pair.
// ---------------------------------------------------------------------------
console.log('\nONBOARDING P1 §5b: every surviving lesson that named a key ships a touch variant');

// The FIELD table, parsed out of coach.js as {id: {keys, touch}}. Read from the source rather
// than imported because coach.js's tail is DOM, and a DOM stub here would be a second thing to
// keep true.
const FIELD_SRC = COACH.slice(COACH.indexOf('export const FIELD = {'), COACH.indexOf('// THE PREDICATE BUS'));
function fieldEntries(src) {
  const out = {};
  const re = /^ {2}([a-zA-Z]+): \{\n((?:.*\n)*?) {2}\},$/gm;
  let m;
  while ((m = re.exec(src))) {
    const body = m[2];
    out[m[1]] = {
      keys: /keys:\s*'((?:\\.|[^'])*)'/.exec(body)?.[1],
      touch: /touch:\s*'((?:\\.|[^'])*)'/.exec(body)?.[1],
    };
  }
  return out;
}
const FIELD = fieldEntries(FIELD_SRC);

// §6's re-baseline, verbatim: the six survivors a touch player meets, as field cards.
const MUST_HAVE_VARIANT = ['heal', 'hotbar', 'dreyarrive', 'professions', 'shrine', 'social'];
for (const id of MUST_HAVE_VARIANT) {
  ok(!!FIELD[id], `§5b lesson '${id}' survives, as a field card`);
  ok(!!FIELD[id]?.keys && !!FIELD[id]?.touch, `§5b lesson '${id}' ships a touch variant`);
}

// The sixteen that retired must NOT have quietly become field cards as well: a lesson that is
// both a beat and a card is the two-surfaces-talking-at-once bug the whole plan exists to kill.
for (const id of ['welcome', 'quest', 'turnin', 'journal', 'attack', 'inventory', 'equip',
  'jump', 'climb', 'climbhint', 'glide', 'camera', 'ledge', 'shop', 'portal']) {
  ok(!FIELD[id], `retired tip '${id}' did not sneak back in as a field card — its lesson is a BEAT now`);
}

// THE CHANNEL. Every lesson goes through `coach.field` — either called directly, or through
// hud.js's `tutorialTip` shim, which exists precisely so the call sites W3 has not moved yet keep
// working unchanged. Both are counted, because both put the copy in the same one dock.
const CLIENT = ['public/js/net.js', 'public/js/main.js', 'public/js/hud.js',
  'public/js/entities.js', 'public/js/title.js'].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const fieldSites = (CLIENT.match(/coach\.field\(/g) || []).length
  + (CLIENT.match(/(?<!function )tutorialTip\(\s*'/g) || []).length;
ok(fieldSites >= 11, `the field-card channel carries at least the eleven survivors (${fieldSites} sites)`);
ok(/export function tutorialTip\(id, text\) \{ coach\.field\(id, text\); \}/.test(HUD),
  'the shim really is a shim — one line into coach.field, with no second dedupe or timer behind it');
ok(!/setTimeout\(hideTutorialTip/.test(HUD) && !/TUT_GAP/.test(HUD),
  'the 11 s auto-hide and the 15 s anti-stacking gap are GONE — nothing on this channel is on a clock');

// The collapse §5b called for, still holding: `touchsprint` was a hand-rolled second id carrying
// the same lesson as `sprint`, from before the seam existed — so a hybrid device could burn BOTH.
ok(!/'touchsprint'/.test(CLIENT), "the hand-rolled 'touchsprint' id is gone — sprint is one id with two strings");
ok((CLIENT.match(/coach\.field\('sprint'\)/g) || []).length === 2,
  '…and both sprint call sites (stick-ring and held-bind) go through the one field card');
ok(!!FIELD.sprint?.keys && !!FIELD.sprint?.touch,
  '…whose copy lives in the FIELD table with every other survivor, so this audit can see it');

// ---------------------------------------------------------------------------
// The vocabulary audit: no TOUCH string may name a keyboard or mouse control. This is the half
// that protects the fix from a well-meaning new card six months from now — and it now runs over
// EVERY touch string in coach.js: the ten beats' cards, their `again` rephrases, and the field
// cards. That is the widening the plan asked for.
// ---------------------------------------------------------------------------
console.log('\nONBOARDING P1 §5b: no touch variant names a key, on any card in the table');
const KEYBOARD_VOCAB = [
  [/\bPress\b\s+[A-Z0-9]/, 'names a key with "Press X"'],
  [/\bpress\b\s+(?:the\s+)?[A-Z0-9](?![a-z])/, 'names a key with "press X"'],
  [/\bW\s*\/\s*S\b|\bA\s*\/\s*D\b|\bA\/D\b|\bW\/S\b/, 'names WASD directions'],
  [/\bWASD\b/, 'names WASD'],
  [/\bclick\b/i, 'says click'],
  [/\bShift\b|\bEsc\b|\bSpace\b/, 'names a modifier/special key'],
  [/\bT\/P\b/, 'names the T/P binds, which have no touch equivalent at all'],
  [/\{key\}/, 'carries a {key} token — there is no key to substitute on a phone'],
];

const touchStrings = [...COACH.matchAll(/touch:\s*'((?:\\.|[^'])*)'/g)].map((m) => m[1]);
ok(touchStrings.length >= 30, `every touch string in the coach table is audited (${touchStrings.length})`);
for (const t of touchStrings) {
  for (const [re, why] of KEYBOARD_VOCAB) {
    ok(!re.test(t), `touch copy "${t.slice(0, 38)}${t.length > 38 ? '…' : ''}" never ${why}`);
  }
}

// A field card that reads the SAME on both devices (one wording that is correct everywhere) has
// no touch variant to catch it, so the audit runs over its single string for the same reason.
console.log('\nONBOARDING P1 §5b: device-neutral copy is still correct on a phone');
for (const [id, v] of Object.entries(FIELD)) {
  if (!v.keys || v.keys !== v.touch) continue;
  for (const [re, why] of KEYBOARD_VOCAB) {
    ok(!re.test(v.keys), `device-neutral field card '${id}' never ${why} — one wording must read correctly on BOTH devices`);
  }
}

// ---------------------------------------------------------------------------
// §5c: the equip lesson — the one piece of NON-tip copy with the same defect and the biggest
// consequence. It used to be 45 words of `tutReturn` quest text carrying a `textTouch` twin
// ("press I to open your pack" / "tap ☰ then 🎒"). Plan §2.3 makes equipping a BEAT (`tutWear`)
// whose quest text names no key on EITHER device, because the device split belongs in the card:
// a desktop cap and a touch target, one lesson, resolved at display time.
// ---------------------------------------------------------------------------
console.log('\nTUTORIAL §5c: the equip lesson names no key in its quest text, and both devices in its card');
{
  const ui = fs.readFileSync('public/js/ui.js', 'utf8');

  // THE CLIENT HALF — W1's, assertable now.
  const wear = COACH.slice(COACH.indexOf('tutWear: ['), COACH.indexOf('tutHop: ['));
  ok(wear.length > 0, 'COACH.tutWear exists — the equip beat has cards');
  const cards = [...wear.matchAll(/id: '(wear-[a-z]+)',([\s\S]*?)\n {4}\},/g)];
  ok(cards.length === 2, `…two of them: open the pack, then wear the piece (${cards.length})`);
  for (const [, id, body] of cards) {
    ok(/\n\s+cap: /.test(body) && !/cap: null/.test(body), `card '${id}' has a DESKTOP cap`);
    ok(/\n\s+touch: lit\(/.test(body), `card '${id}' has a TOUCH target — the real control, lit`);
  }
  ok(/touch: 'tap ☰ then 🎒'/.test(wear),
    '…and the touch rephrase names the ☰ before the 🎒, because 🎒 lives inside a closed drawer');
  ok(!/\{key\}/.test(wear.replace(/keys: '[^']*'/g, '')),
    '…while no touch string in the beat carries a {key} token');

  // THE SERVER HALF — W2 authors `tutWear`'s quest text (server/quests.js). Asserted when it is
  // there; reported, loudly, when it is not, because W1 and W2 land in parallel by design (plan
  // §4: "W1 does NOT wait for W2's server signals") and a silent skip would be a green test that
  // proves nothing. W3's integration branch has both and runs this for real.
  const quests = fs.readFileSync('server/quests.js', 'utf8');
  if (quests.includes("id: 'tutWear'")) {
    const def = quests.slice(quests.indexOf("id: 'tutWear'"), quests.indexOf("id: 'tutWear'") + 500);
    const text = /text:\s*(['"`])((?:\\.|(?!\1)[\s\S])*)\1/.exec(def)?.[2] ?? '';
    ok(text.length > 0, "tutWear carries quest text — Burrnip's voice, the WHY");
    ok(!/press|tap|click|WASD/i.test(text),
      '…which names NO control on EITHER device: the device split lives in the coach card, not in the quest');
    ok(!/textTouch:/.test(def),
      '…so it needs no `textTouch` twin at all — the field the old equip tutorial existed to fill');
  } else {
    console.log("  … PENDING W2: server/quests.js has no `tutWear` yet (the chain is W2's lane). "
      + 'The client half above is asserted; the quest-text half runs on the integration branch.');
  }

  // Unchanged: the quest-text resolver itself still ships, and still runs in both the dialog and
  // the journal. `textTouch` stays a supported wire field (harmless, used by nothing in the new
  // chain) — retiring the RESOLVER would break every non-tutorial quest that uses it.
  ok(/function questText\(q\)/.test(ui) && /q\.textTouch/.test(ui),
    "ui.js still resolves questText against body.touch, the greeter's exact precedent");
  ok((ui.match(/questText\(/g) || []).length >= 3,
    '…in BOTH the dialog and the journal — the journal is where an instruction is re-read after the dialog closes');
}

console.log(failed ? `\nTIP-TOUCH FAIL (${failed})` : '\n✓ every teaching line reads correctly on a phone, and cannot silently regress');
process.exit(failed ? 1 : 0);
