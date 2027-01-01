// ONE SOURCE FOR THE CRAFT ACCENTS.
//
// WHY IT EXISTS. PR #130 gave each craft window a palette and promised that the harvest ring
// drawn on the ground under a forage node reads as the same craft as the window it stocks.
// That promise was kept by three independent copies of the same hex: a `:root` rule in
// index.html, a CRAFT_DOT table in ui.js, and a 0x literal in actors.js. Nothing stopped an
// art pass from retuning one and leaving the other two behind, and a drift like that is
// invisible in code review because each copy looks correct on its own. So the hexes now live
// once, in public/js/craftpalette.js, and this check is the fence: it fails the moment a
// second copy of a craft accent appears anywhere the first one used to live.
//
// Run: node test/craftpalette.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JS_DIR = path.join(ROOT, 'public/js');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const { CRAFT_ACCENT, applyCraftAccents } = await import('../public/js/craftpalette.js');
const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');

// ===========================================================================
// 1 · THE TABLE ITSELF
// ===========================================================================
console.log('\nCRAFT 1 — craftpalette.js exports the three accents as CSS hexes');
for (const craft of ['forage', 'tinker', 'nutsmith']) {
  const hex = CRAFT_ACCENT[craft];
  ok(typeof hex === 'string' && /^#[0-9a-f]{6}$/.test(hex), `CRAFT_ACCENT.${craft} is a '#rrggbb' string (${hex})`);
}

// ===========================================================================
// 2 · THE STYLESHEET DECLARES NONE OF THEM, BUT STILL SPENDS THEM
// ===========================================================================
console.log('\nCRAFT 2 — index.html sets no --craft-* value of its own (ui.js declares them at boot)');
{
  const decl = html.match(/--craft-(forage|tinker|nutsmith)\s*:/g) || [];
  for (const d of decl) console.log(`      stray declaration: ${d}`);
  ok(decl.length === 0, `no --craft-forage/tinker/nutsmith declaration in the stylesheet (${decl.length} found)`);
  ok(html.includes('var(--craft-forage)'), 'the Gather prompt still reads var(--craft-forage)');
}

// ===========================================================================
// 3 · NO SECOND COPY OF A CRAFT HEX ANYWHERE
// ===========================================================================
// Both spellings count: '#8ec95c' for the DOM/CSS side and '0x8ec95c' for the three.js side.
// The needles come from CRAFT_ACCENT so retuning an accent moves the check with it.
console.log('\nCRAFT 3 — the hexes appear in craftpalette.js and nowhere else under public/js');
{
  const files = fs.readdirSync(JS_DIR).filter((f) => f.endsWith('.js') && f !== 'craftpalette.js');
  for (const craft of ['forage', 'tinker', 'nutsmith']) {
    const bare = CRAFT_ACCENT[craft].slice(1).toLowerCase(); // '8ec95c'
    const hits = [];
    for (const f of files) {
      const src = fs.readFileSync(path.join(JS_DIR, f), 'utf8').toLowerCase();
      if (src.includes('#' + bare) || src.includes('0x' + bare)) hits.push(f);
    }
    for (const h of hits) console.log(`      ${h} restates the ${craft} accent`);
    ok(hits.length === 0, `no module under public/js restates the ${craft} hex ${bare} (${hits.length} copy/copies)`);
  }
  // index.html is checked for the forage accent specifically: the harvest ring is the colour
  // this whole check was written for, and the ring's green must exist only in the JS table.
  // (The tinker hex still appears once in index.html as a literal gradient STOP on the drawer
  // pull, which is a highlight in that gradient rather than a second declaration of the token,
  // so it is left alone here rather than quietly rewritten by this fence.)
  const forage = CRAFT_ACCENT.forage.slice(1).toLowerCase();
  ok(!html.toLowerCase().includes(forage), `index.html carries no ${forage} literal at all`);
}

// ===========================================================================
// 4 · THE TWO CONSUMERS ACTUALLY IMPORT IT
// ===========================================================================
console.log('\nCRAFT 4 — the ring and the craft dots derive from the table');
for (const f of ['actors.js', 'ui.js']) {
  const src = fs.readFileSync(path.join(JS_DIR, f), 'utf8');
  ok(/from\s*['"]\.\/craftpalette\.js['"]/.test(src), `${f} imports from './craftpalette.js'`);
}

// ===========================================================================
// 5 · applyCraftAccents IS SAFE WITHOUT A DOM, AND CORRECT WITH ONE
// ===========================================================================
// ui.js calls it at import time, and the node suite imports ui.js with no document at all,
// so "no DOM" has to be a quiet no-op rather than a throw.
console.log('\nCRAFT 5 — applyCraftAccents(): a no-op with no DOM, three tokens with one');
{
  let threw = null;
  let result;
  try { result = applyCraftAccents(); } catch (e) { threw = e; }
  ok(threw === null, `no DOM: it does not throw (${threw ? threw.message : 'clean'})`);
  ok(result === null, 'no DOM: it returns null');

  const calls = [];
  const fakeRoot = { style: { setProperty(k, v) { calls.push([k, v]); } } };
  const back = applyCraftAccents(fakeRoot);
  ok(back === fakeRoot, 'with a root: it returns the element it styled');
  ok(calls.length === 3, `with a root: exactly three properties are set (${calls.length})`);
  const set = Object.fromEntries(calls);
  for (const craft of ['forage', 'tinker', 'nutsmith']) {
    ok(set['--craft-' + craft] === CRAFT_ACCENT[craft],
      `--craft-${craft} is set to ${CRAFT_ACCENT[craft]} (got ${set['--craft-' + craft]})`);
  }
}

console.log(failed ? `\n✗ CRAFT PALETTE: ${failed} check(s) failed` : '\n✓ CRAFT PALETTE: one source, no copies');
process.exit(failed ? 1 : 0);
