
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pluralNoun, countNoun } from '../public/js/plural.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

const HTML = read('public/index.html');
const NET = read('public/js/net.js');
const UI = read('public/js/ui.js');

// ===========================================================================
console.log('\nCOUNT NOUNS 1 — the rule');
// ===========================================================================
ok(pluralNoun(1, 'sqwirl') === 'sqwirl', '1 takes the singular');
ok(pluralNoun(2, 'sqwirl') === 'sqwirls', '2 takes the plural');
ok(pluralNoun(0, 'quest') === 'quests', '0 takes the plural, which is what English does');
ok(pluralNoun('1', 'sqwirl') === 'sqwirl', 'a count that arrived as a string still reads as one');
ok(pluralNoun(1.5, 'acorn') === 'acorns', 'and a fraction is never singular');
ok(pluralNoun(1, 'mouse', 'mice') === 'mouse' && pluralNoun(3, 'mouse', 'mice') === 'mice',
  'a noun that does not take a plain -s can say so');
ok(countNoun(1, 'quest') === '1 quest' && countNoun(0, 'quest') === '0 quests' && countNoun(7, 'kill') === '7 kills',
  'countNoun writes the number and its noun together');

// ===========================================================================
console.log('\nCOUNT NOUNS 2 — the online pill, running the shipped snapshot writer');
// ===========================================================================
{
  ok(/<span id="online-count">1<\/span> <span id="online-noun">sqwirl<\/span> online/.test(HTML),
    'the markup ships the SINGULAR: a client that never sees a snapshot still reads "1 sqwirl online"');
  ok(/#online-count \{[^}]*color:/.test(HTML.replace(/\s+/g, ' ')),
    '…and the count keeps its own span, so it keeps its own colour');

  // Lift net.js's two lines out of the snapshot case and run them.
  const start = NET.indexOf("el('online-count').textContent = msg.n;");
  ok(start > 0, 'net.js still writes #online-count on the snapshot');
  const end = NET.indexOf('\n', NET.indexOf("pluralNoun(msg.n, 'sqwirl')", start));
  const snippet = NET.slice(start, end);
  const run = new Function('el', 'msg', 'pluralNoun', snippet);

  const draw = (n, withNoun = true) => {
    const nodes = { 'online-count': { textContent: '' }, 'online-noun': withNoun ? { textContent: '' } : null };
    run((id) => nodes[id], { n }, pluralNoun);
    return `${nodes['online-count'].textContent} ${withNoun ? nodes['online-noun'].textContent : ''} online`.replace(/\s+/g, ' ');
  };
  ok(draw(1) === '1 sqwirl online', `one player alone reads "1 sqwirl online" (got "${draw(1)}")`);
  ok(draw(2) === '2 sqwirls online', `two reads "2 sqwirls online" (got "${draw(2)}")`);
  ok(draw(11) === '11 sqwirls online', 'and eleven reads the plural');
  let threw = null;
  try { draw(3, false); } catch (e) { threw = e; }
  ok(threw === null,
    'a stale cached index.html with no #online-noun does NOT throw: the snapshot handler drives every remote player');
}

// ===========================================================================
console.log('\nCOUNT NOUNS 3 — the bench shortage line, running the shipped craftBlocker');
// ===========================================================================
{
  const start = UI.indexOf('function craftBlocker(');
  ok(start > 0, 'ui.js still has craftBlocker()');
  const src = UI.slice(start, UI.indexOf('\n}\n', start) + 2);
  const make = (have) => new Function('CRAFTS', 'larderHave', 'myAcorns', 'matName', 'pluralNoun',
    `${src}\nreturn craftBlocker;`)(
    { tinker: { name: 'Tinkering' } },
    (b) => have.mats[b] || 0,
    () => have.acorns,
    (b) => ({ silkFiber: 'Silk Fiber', nutshellScrap: 'Nutshell Scrap' })[b] || b,
    pluralNoun,
  );
  const msg = { prof: 'tinker', known: true, mastered: true, level: 9 };
  const one = make({ mats: { silkFiber: 2 }, acorns: 99 })({ lv: 1, mats: { silkFiber: 3 } }, msg);
  ok(/1 more Silk Fiber\./.test(one), `one short of a material is singular (got "${one}")`);
  const three = make({ mats: { silkFiber: 0 }, acorns: 99 })({ lv: 1, mats: { silkFiber: 3 } }, msg);
  ok(/3 more Silk Fibers\./.test(three), `three short is plural, which it never was (got "${three}")`);
  const acorn = make({ mats: {}, acorns: 4 })({ lv: 1, mats: {}, acorns: 5 }, msg);
  ok(/1 more acorn\./.test(acorn), `one acorn short is "1 more acorn" (got "${acorn}")`);
  const acorns = make({ mats: {}, acorns: 0 })({ lv: 1, mats: {}, acorns: 12 }, msg);
  ok(/12 more acorns\./.test(acorns), `twelve short is "12 more acorns" (got "${acorns}")`);
  const both = make({ mats: { nutshellScrap: 0 }, acorns: 0 })({ lv: 1, mats: { nutshellScrap: 1 }, acorns: 1 }, msg);
  ok(/1 more Nutshell Scrap, 1 more acorn\./.test(both), `and both halves agree at once (got "${both}")`);
}

// ===========================================================================
console.log('\nCOUNT NOUNS 4 — the two inside the big renderers, and a sweep for the rest');
// ===========================================================================
ok(/countNoun\(q\.done, 'quest'\) \} completed|countNoun\(q\.done, 'quest'\)\} completed/.test(UI),
  'the journal header counts quests through the rule');
ok(!/\$\{q\.done\} quests completed/.test(UI), '…and no longer says "1 quests completed"');
ok(/countNoun\(r\.kills, 'kill'\)/.test(UI), 'the leaderboard counts kills through the rule');
ok(!/\$\{r\.kills\} kills/.test(UI), '…and no longer says "1 kills"');

// The sweep: a number interpolated straight into a plural noun, anywhere a player can read it.
// Anything new that does it has to come through plural.js or explain itself here.
{
  const files = fs.readdirSync(path.join(ROOT, 'public/js')).filter((f) => f.endsWith('.js'));
  const NOUNS = 'sqwirls|quests|kills|acorns|items|players|members|floors|parcels|notices|charges|stacks|pages';
  const re = new RegExp(`\\$\\{[^{}]*\\}\\s+(?:more\\s+)?(?:${NOUNS})\\b`, 'g');
  const hits = [];
  for (const f of files) {
    if (f === 'editor.js') continue; // the world editor is an owner tool, not a player-facing HUD
    const src = read(`public/js/${f}`);
    for (const line of src.split('\n')) {
      if (/^\s*(\/\/|\*)/.test(line)) continue;
      if (re.test(line) && !/===\s*1|!==\s*1|pluralNoun|countNoun/.test(line)) hits.push(`${f}: ${line.trim().slice(0, 90)}`);
      re.lastIndex = 0;
    }
  }
  ok(hits.length === 0, `no client string counts into a bare plural${hits.length ? `:\n      ${hits.join('\n      ')}` : ''}`);
  // The MARKUP only: index.html's stylesheet comments quote the owner's own report of the bug
  // ("the 1 sqwirls online / ping pill"), and a reader should not have to delete history to keep
  // this green.
  const markup = HTML.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  ok(!/\bsqwirls online\b/.test(markup), 'and the markup carries no frozen plural either');
}

console.log(failed ? `\nCOUNT-NOUN FAIL (${failed})` : '\n✓ counts agree with their nouns');
process.exit(failed ? 1 : 0);
