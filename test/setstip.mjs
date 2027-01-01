
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASES, RARITIES, AFFIXES } from '../shared/items.js';
import { SETS, SET_SLOTS, setOf } from '../shared/sets.js';
import { escapeHtml } from '../public/js/escape.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const UI = read('public/js/ui.js');
const HTML = read('public/index.html');

// Lift one top-level `export function NAME(...) { … }` out of the source: from its declaration to
// the first closing brace in column 0. Every function in ui.js is formatted that way, so this is
// exact rather than heuristic — and if it ever stops being exact, §5's wiring checks fail loudly.
function lift(name) {
  const start = UI.indexOf(`export function ${name}(`);
  if (start < 0) return null;
  const end = UI.indexOf('\n}\n', start);
  return end < 0 ? null : UI.slice(start, end + 2).replace(/^export /, '');
}

// Build a runnable copy of a lifted function with the module's imports handed in as parameters.
// `bases` is a seam so §3 can drive an OWNER-OVERRIDDEN name through the shipped markup.
function build(name, bases = BASES) {
  const src = lift(name);
  if (!src) return null;
  return new Function(
    'BASES', 'SETS', 'SET_SLOTS', 'AFFIXES', 'setOf', 'escapeHtml',
    `${src}\nreturn ${name};`,
  )(bases, SETS, SET_SLOTS, AFFIXES, setOf, escapeHtml);
}

const setBlockHtml = build('setBlockHtml');
const setProgress = build('setProgress');

// A set to drive the whole suite with. Moonscale is the right pick: all four of its pieces are
// SHIPPED bases (it is one of the three sets the plan gets for free), so nothing here depends on
// BGS-1's fifteen new bases surviving a rename.
const SET_ID = 'moonscale';
const SET = SETS[SET_ID];
const P = SET.pieces;
const item = (b, r = 3) => ({ b, r, s: 1234, q: 1 });
const equipOf = (...slots) => Object.fromEntries(slots.map((s) => [s, item(P[s])]));

// ===========================================================================
console.log('\nBGS-2 §1 — the block renders for a set piece, and only for a set piece');
// ===========================================================================
ok(typeof setBlockHtml === 'function', 'setBlockHtml is exported from ui.js and lifts cleanly');
ok(typeof setProgress === 'function', 'setProgress is exported from ui.js and lifts cleanly');
{
  const html = setBlockHtml(item(P.weapon), equipOf('weapon'));
  ok(html.includes('class="setblk"'), 'a set piece gets the set block');
  ok(html.includes(SET.name), `…headed by the set name (${SET.name})`);
  ok(html.includes('class="sname"'), '…in the set-name class, which is what carries the accent colour');
  for (const slot of SET_SLOTS) {
    ok(html.includes(BASES[P[slot]].name), `…and lists the ${slot} piece by name (${BASES[P[slot]].name})`);
  }
  ok((html.match(/class="spiece/g) || []).length === 4, 'exactly four piece rows, one per slot');

  // Both bonus lines are always shown: the one you have earned AND the one ahead of you. Showing
  // only the active line would hide the entire reason to keep chasing the set.
  ok((html.match(/class="sbon/g) || []).length === 2, 'both bonus lines are rendered (2/4 and 4/4)');
  ok(html.includes('>2/4</span>'), 'the first bonus line is labelled 2/4');
  ok(html.includes('>4/4</span>'), 'the second is labelled 4/4');
  const a2 = AFFIXES[SET.bonus[0]], a4 = AFFIXES[SET.bonus[1]];
  ok(html.includes(escapeHtml(a2.fmt(a2.perTier * SET.tier))), 'the 2-piece line prints the affix at the SET tier');
  ok(html.includes(escapeHtml(a4.fmt(a4.perTier * SET.tier))), '…and so does the 4-piece line');
}
{
  // A non-set piece must render NOTHING — not an empty block, not a header. `berryCharm` is in no
  // set; `acorn` is not even equippable.
  ok(setBlockHtml(item('berryCharm'), {}) === '', 'a non-set base gets no block at all');
  ok(setBlockHtml(item('acorn'), {}) === '', 'a material gets no block');
  ok(setBlockHtml(null, {}) === '', 'a null item is survivable (the tooltip calls this unconditionally)');
  ok(setBlockHtml(item(P.weapon), undefined) !== '', 'no equip block at all still renders the set (0/4)');
  ok(setBlockHtml(item(P.weapon), undefined).includes('>0/4</span>'), '…as 0/4');
}

// ===========================================================================
console.log('\nBGS-2 §2 — the count is true, and the earned line is the lit one');
// ===========================================================================
{
  const one = setBlockHtml(item(P.weapon), equipOf('weapon'));
  ok(one.includes('>1/4</span>'), 'one piece worn reads 1/4');
  ok(!/class="sbon is-on"/.test(one), '…and NO bonus line is lit at one piece (setBonuses grants nothing below two)');

  const two = setBlockHtml(item(P.weapon), equipOf('weapon', 'head'));
  ok(two.includes('>2/4</span>') && two.includes('class="sname"'), 'two pieces worn reads 2/4 in the header');
  ok((two.match(/class="sbon is-on"/g) || []).length === 1, '…exactly ONE bonus line lights up');
  ok(two.split('class="sbon is-on"')[1].includes(escapeHtml(AFFIXES[SET.bonus[0]].fmt(AFFIXES[SET.bonus[0]].perTier * SET.tier))),
    '…and it is the FIRST signature affix, not the second');

  const three = setBlockHtml(item(P.weapon), equipOf('weapon', 'head', 'body'));
  ok((three.match(/class="sbon is-on"/g) || []).length === 1,
    'three pieces still light only the first line (no 3-piece step — plan §3.1)');

  const four = setBlockHtml(item(P.weapon), equipOf('weapon', 'head', 'body', 'charm'));
  ok((four.match(/>4\/4<\/span>/g) || []).length >= 1, 'four pieces worn reads 4/4');
  ok((four.match(/class="sbon is-on"/g) || []).length === 2, '…and BOTH bonus lines light up');
  ok((four.match(/class="spiece is-on"/g) || []).length === 4, '…and all four piece rows read as equipped');

  // The equipped state is per PIECE, not "the first N rows". Wear only the charm and the charm row
  // is the lit one.
  const charmOnly = setBlockHtml(item(P.weapon), equipOf('charm'));
  const rows = charmOnly.match(/<div class="spiece[^"]*">[^<]*<\/div>/g) || [];
  ok(rows.length === 4 && /is-on/.test(rows[3]) && !/is-on/.test(rows[0]),
    'the lit row follows the piece you actually wear, not its position in the list');

  // Another set's gear must not count toward this one.
  const mixed = setBlockHtml(item(P.weapon), { weapon: item(P.weapon), head: item('oakenHelm') });
  ok(mixed.includes('>1/4</span>'), 'a piece from a DIFFERENT set does not raise this set\'s count');
}

// ===========================================================================
console.log('\nBGS-2 §3 — escaping: an owner-overridden piece name cannot inject markup');
// ===========================================================================
{
  const PAYLOAD = '<script>alert(1)</script>';
  // Exactly the shape applyCustomItems produces: the built-in id, the owner's name over the top.
  const overridden = { ...BASES, [P.head]: { ...BASES[P.head], name: PAYLOAD } };
  const esc = build('setBlockHtml', overridden);
  const html = esc(item(P.weapon), equipOf('weapon', 'head'));
  ok(!html.includes('<script'), 'no raw <script> tag survives into the tooltip markup');
  ok(!/<\/script>/.test(html), '…and no closing tag either');
  ok(html.includes('&lt;script&gt;'), '…the payload is present as escaped TEXT (it is not silently dropped)');
  ok(html.includes('>2/4</span>'), '…and the count still reads correctly around it');

  // The same seam on the equipped side: a payload in the WORN item's base is escaped too.
  const attr = '" onmouseover="alert(1)';
  const escAttr = build('setBlockHtml', { ...BASES, [P.body]: { ...BASES[P.body], name: attr } });
  const h2 = escAttr(item(P.weapon), equipOf('weapon', 'body'));
  ok(!h2.includes('onmouseover="alert'), 'an attribute-breakout payload cannot escape its element');
  ok(h2.includes('&quot;'), '…its quotes are escaped');

  // And the source itself: no interpolation in the block may skip escapeHtml. This catches a
  // FIELD ADDED LATER, which the two payloads above cannot.
  // Two shapes are legitimately unescaped, and both are named here rather than waved through by a
  // loose regex (test/xss.mjs's tracker scan makes the same exemption for `${tracked}`):
  //   - a CLASS-STATE ternary whose two branches are both string LITERALS (`' is-on'` / `''`) —
  //     there is no data in it to escape;
  //   - `${html}`, the accumulator, every part of which was escaped on the way in.
  const src = lift('setBlockHtml');
  const literalTernary = /^\$\{[^'"`]*\?\s*'[^']*'\s*:\s*'[^']*'\}$/;
  const raw = (src.match(/\$\{[^}]*\}/g) || [])
    .filter((m) => !m.includes('escapeHtml') && !literalTernary.test(m) && m !== '${html}');
  ok(raw.length === 0, `every data-carrying interpolation in setBlockHtml is escaped${raw.length ? ` (raw: ${raw.join(' , ')})` : ''}`);
}

// ===========================================================================
console.log('\nBGS-2 §4 — the set accent is ONE colour, and it is not a rarity colour');
// ===========================================================================
{
  const m = HTML.match(/--set-accent:\s*(#[0-9a-fA-F]{3,8})/);
  ok(!!m, 'index.html defines a --set-accent token');
  const accent = (m ? m[1] : '').toLowerCase();
  const ladder = RARITIES.map((r) => r.color.toLowerCase());
  ok(!ladder.includes(accent), `--set-accent (${accent}) is none of the five RARITIES colours [${ladder.join(', ')}]`);
  ok(accent !== '#74af4c', '…and it is not --accent either (the brand green a player already reads as "good")');

  // It has to be visibly distinct, not merely a different hex. Cheap perceptual floor: no rarity
  // colour may sit within 60 units of it in plain RGB distance.
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const dist = (a, b) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));
  const near = ladder.filter((c) => c.length === 7 && dist(accent, c) < 60);
  ok(near.length === 0, `no rarity colour is within 60 RGB units of it${near.length ? ` (near: ${near.join(', ')})` : ''}`);

  ok(/\.item-tip \.sname \{[^}]*var\(--set-accent\)/.test(HTML), 'the set NAME is painted with that token');
  ok(/\.item-tip \.spiece\.is-on \{[^}]*var\(--set-accent\)/.test(HTML), '…and so is an equipped piece row');
  // The block must not reach for a rarity colour anywhere.
  const block = HTML.slice(HTML.indexOf('--set-accent'), HTML.indexOf('.list-row {'));
  const rarityHex = ladder.filter((c) => block.toLowerCase().includes(c));
  ok(rarityHex.length === 0, `the set block's CSS quotes no rarity hex${rarityHex.length ? ` (found: ${rarityHex.join(', ')})` : ''}`);
}

// ===========================================================================
console.log('\nBGS-2 §5 — the wiring: showTip calls it, in the right place, and the panel shows progress');
// ===========================================================================
{
  const tip = UI.slice(UI.indexOf("function showTip(item, extra = '')"), UI.indexOf('function hideTip()'));
  ok(tip.includes('setBlockHtml(item, ctx?.state?.equip)'), 'showTip renders the block off the wearer\'s live equip');
  const iAff = tip.indexOf('for (const a of stats.affixes)');
  const iSet = tip.indexOf('setBlockHtml(');
  const iVs = tip.indexOf('if (base.vs &&');
  ok(iAff >= 0 && iSet > iAff, 'the block sits AFTER the affix loop (plan §4.2)');
  ok(iVs > iSet, '…and BEFORE the `vs` niche line, so the item\'s own stats read first');

  const specs = UI.slice(UI.indexOf('export function renderSpecs()'), UI.indexOf('// ---- Quests ----'));
  ok(specs.includes('setProgress(ctx?.state?.equip, ctx?.state?.inv)'),
    'the character panel builds its rows from equip AND the pack');
  ok(/Gear sets/.test(specs), '…under its own section heading');
  const rawSpecRows = (specs.slice(specs.indexOf('const setRows')).match(/\$\{[^}]*\}/g) || [])
    .filter((s) => !s.includes('escapeHtml') && !s.includes('tag'));
  ok(rawSpecRows.length === 0, `every interpolation in the panel rows is escaped${rawSpecRows.length ? ` (raw: ${rawSpecRows.join(' , ')})` : ''}`);
}

// ===========================================================================
console.log('\nBGS-2 §6 — setProgress: one row per partially-or-fully-owned set');
// ===========================================================================
{
  ok(setProgress({}, []).length === 0, 'a player with no set pieces gets no rows');
  ok(setProgress(undefined, undefined).length === 0, '…and undefined state is survivable');

  const rows = setProgress(equipOf('weapon', 'head'), [item(P.body), null, item('acorn')]);
  ok(rows.length === 1, 'one row for the one set the player has pieces of');
  ok(rows[0].name === SET.name, `…named ${SET.name}`);
  ok(rows[0].worn === 2, 'worn counts only what is equipped');
  ok(rows[0].held === 3, '…and held counts the pack too (2 worn + 1 in the bag)');
  ok(rows[0].total === 4, 'out of four');
  ok(rows[0].bonuses.length === 2 && rows[0].bonuses[0].active && !rows[0].bonuses[1].active,
    'the 2-piece bonus reads active at two worn, the 4-piece does not');

  // Two sets at once, and the deeper one leads: that is the chase the player is on.
  const two = setProgress({ weapon: item(P.weapon), head: item('oakenHelm') }, []);
  ok(two.length === 2, 'a player holding pieces of two sets gets two rows');
  ok(two[0].tier >= two[1].tier, '…deepest set first');
  ok(two.every((r) => r.worn === 1 && r.held === 1), '…each counted independently');

  // Duplicates must not inflate the count: two Moonpiercers is still one piece of the set.
  const dupe = setProgress(equipOf('weapon'), [item(P.weapon, 4), item(P.weapon, 0)]);
  ok(dupe[0].held === 1, 'holding three copies of one piece still counts as one piece found');

  // Nothing here may contain an em dash: these strings reach the character panel.
  const strings = rows.flatMap((r) => [r.name, ...r.bonuses.map((b) => b.label)]);
  ok(!strings.some((s) => s.includes('—')), 'no string the panel prints contains an em dash');
}

console.log(failed ? `\n✗ ${failed} check(s) failed` : '\n✓ all set-tooltip checks passed');
process.exit(failed ? 1 : 0);
