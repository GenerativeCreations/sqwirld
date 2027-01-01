// NO EM DASHES — a fence around every string a player can read.
//
// WHY IT EXISTS. The owner's ask was flat: "no em dashes in the dialogue or menus anywhere".
// A one-off sweep of the tree satisfies that for exactly one commit; the next authored NPC
// line, quest text or tooltip puts one straight back, because an em dash is what a writer
// reaches for without thinking. So the rule is pinned here instead of remembered.
//
// WHAT IT READS, AND WHY IT READS TABLES RATHER THAN FILES. Grepping source for U+2014 cannot
// tell an authored line from a comment, and this repo's comments are long and dash-heavy on
// purpose. So the content checks IMPORT the real tables and walk their VALUES: whatever comes
// back is, by construction, a string the game is prepared to show. Comments and code cannot
// reach it. The one file that is not a module — public/index.html — is parsed instead, and
// only its text nodes and the attributes a player actually reads (title / aria-label /
// placeholder / alt, plus the <meta> content that becomes the tab title and the share card)
// are considered; its <style>, <script> and <!-- --> blocks are not player-facing text.
//
// WHAT IT DOES NOT TOUCH. En dashes (U+2013) are fine and are LEFT ALONE: "Lv 34–37" and
// "2–4" are numeric ranges, not punctuation. Ellipses are fine. Code comments are fine.
// Console/audit output (server logs an operator reads in a terminal) is not player-facing and
// is not imported here.
//
// THE COACH IS ITS OWN CHECK, deliberately. public/js/coach.js is owned by another branch as
// this lands, so its lines are audited under a separate heading: the failure names each
// remaining string so the integrator can sweep them in one pass and watch this check go green
// without touching anything else.
//
// Run: node test/noemdash.mjs

import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DASH = '—'; // EM DASH. Never written literally below, so this file never trips itself.

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// Walk any authored table and yield every string in it, with the path that reached it.
// Cycles are impossible in these tables, but a seen-set costs nothing and makes the walker
// safe to point at anything.
function* walkStrings(value, trail = '', seen = new Set()) {
  if (typeof value === 'string') { yield [trail, value]; return; }
  if (!value || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (value instanceof Set || value instanceof Map) {
    for (const v of value.values()) yield* walkStrings(v, `${trail}[]`, seen);
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    yield* walkStrings(v, trail ? `${trail}.${k}` : k, seen);
  }
}

// One named check over a set of {label -> table} entries. Returns the offenders it found so a
// caller can print them itself (the coach check does).
function auditTables(heading, tables) {
  console.log(`\n${heading}`);
  const hits = [];
  for (const [label, table] of Object.entries(tables)) {
    for (const [trail, s] of walkStrings(table)) {
      if (s.includes(DASH)) hits.push(`${label}.${trail}: ${JSON.stringify(s)}`);
    }
  }
  return hits;
}

// ===========================================================================
// 1 · NPC DIALOG — idle lines, shop notes, station copy, townsfolk barks
// ===========================================================================
const npcs = await import('../server/npcs.js');
{
  const hits = auditTables('NO-DASH 1 — NPC dialog tables (server/npcs.js)', {
    NPC_DEFS: npcs.NPC_DEFS,
    STATION_DEFS: npcs.STATION_DEFS,
  });
  for (const h of hits) console.log(`      ${h}`);
  ok(hits.length === 0, `every authored NPC string is dash-free (${hits.length} offender(s))`);

  // The line that started this: Burrnip's idle must also be TRUE. The nook's runway is where
  // tutHunt and tutGuard send the player to be bitten, so a blanket "nothing bites" is a lie.
  const burr = npcs.NPC_DEFS.burrnip.idle;
  ok(!/nothing bites/i.test(burr), "Burrnip makes no promise that nothing bites (tutHunt/tutGuard falsify it)");
}

// ===========================================================================
// 2 · QUEST TEXT — every chain, the board templates, and the tutorial
// ===========================================================================
const quests = await import('../server/quests.js');
{
  const hits = auditTables('NO-DASH 2 — quest tables (server/quests.js)', {
    MAIN_QUESTS: quests.MAIN_QUESTS,
    TUTORIAL_QUESTS: quests.TUTORIAL_QUESTS,
    DRILL_QUESTS: quests.DRILL_QUESTS,
    ELDERWOOD_QUESTS: quests.ELDERWOOD_QUESTS,
    MASTERY_QUESTS: quests.MASTERY_QUESTS,
    SIDE_TEMPLATES: quests.SIDE_TEMPLATES,
    SEEK_ELDER: quests.SEEK_ELDER,
  });
  for (const h of hits) console.log(`      ${h}`);
  ok(hits.length === 0, `every quest name, text, objective and pointer is dash-free (${hits.length} offender(s))`);

  // TUTORIAL_QUESTS is the one a new player reads first, so it gets its own line.
  const tut = [...walkStrings(quests.TUTORIAL_QUESTS)].filter(([, s]) => s.includes(DASH));
  ok(tut.length === 0, 'the ten tutorial beats specifically carry none');
}

// ===========================================================================
// 3 · SHARED CONTENT — item, enemy and zone names, descriptions and exit labels
// ===========================================================================
{
  const items = await import('../shared/items.js');
  const dungeon = await import('../shared/dungeon.js');
  const enemies = await import('../server/enemies.js');
  const hits = auditTables('NO-DASH 3 — item / enemy / zone tables (shared/ + server/enemies.js)', {
    BASES: items.BASES,
    RARITIES: items.RARITIES,
    AFFIXES: items.AFFIXES,
    ZONE_DEFS: dungeon.ZONE_DEFS,
    ENEMY_TYPES: enemies.ENEMY_TYPES,
  });
  for (const h of hits) console.log(`      ${h}`);
  ok(hits.length === 0, `every item, enemy and zone name/description is dash-free (${hits.length} offender(s))`);

  // Zone names are generated for the Endless Depths, so the generator gets checked too rather
  // than just the static table it sits beside.
  const generated = [1, 6, 11, 16, 21].map((n) => dungeon.zoneDefOf(`depths:${n}`)?.name || '');
  ok(generated.every((n) => !n.includes(DASH)), 'the generated Endless Depths landing names are dash-free too');
  // The Endless Climb's boughs are generated the same way, from CLIMB_REACHES, so the reach table and
  // the generated bough names get the same check.
  const reaches = dungeon.CLIMB_REACHES || [];
  ok(reaches.length > 0 && reaches.every((n) => !n.includes(DASH)), 'the Endless Climb reach names are dash-free');
  const climbNames = [1, 6, 11, 16, 21, 26].map((n) => dungeon.zoneDefOf(`climb:${n}`)?.name || '');
  ok(climbNames.every((n) => n && !n.includes(DASH)), 'the generated Endless Climb bough names are dash-free too');
}

// ===========================================================================
// 4 · public/index.html — text nodes and the attributes a player reads
// ===========================================================================
{
  console.log('\nNO-DASH 4 — public/index.html (text nodes + title / aria-label / placeholder / alt / meta content)');
  const src = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  const READ_ATTRS = new Set(['title', 'aria-label', 'placeholder', 'alt', 'content', 'value', 'label']);
  const lineOf = (i) => src.slice(0, i).split('\n').length;
  const hits = [];
  let i = 0; let text = ''; let textAt = 0;
  const flush = () => {
    if (text.includes(DASH)) hits.push(`index.html:${lineOf(textAt)} text: ${JSON.stringify(text.trim().slice(0, 120))}`);
    text = '';
  };
  while (i < src.length) {
    if (src.startsWith('<!--', i)) { flush(); const e = src.indexOf('-->', i); i = e === -1 ? src.length : e + 3; continue; }
    if (src[i] === '<') {
      flush();
      const close = src.indexOf('>', i);
      const tag = src.slice(i, close + 1);
      const name = (tag.match(/^<\/?\s*([a-zA-Z0-9-]+)/) || [])[1] || '';
      const attrRe = /([a-zA-Z-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let m;
      while ((m = attrRe.exec(tag))) {
        const av = m[3] !== undefined ? m[3] : m[4];
        if (READ_ATTRS.has(m[1].toLowerCase()) && av.includes(DASH)) {
          hits.push(`index.html:${lineOf(i)} ${m[1]}=: ${JSON.stringify(av.slice(0, 120))}`);
        }
      }
      i = close + 1;
      // <style> and <script> bodies are not player-facing text — skip them wholesale.
      if (/^(script|style)$/i.test(name) && !tag.startsWith('</')) {
        const em = src.slice(i).match(new RegExp(`</${name}\\s*>`, 'i'));
        i = em ? i + em.index : src.length;
      }
      continue;
    }
    if (text === '') textAt = i;
    text += src[i];
    i++;
  }
  flush();
  for (const h of hits) console.log(`      ${h}`);
  ok(hits.length === 0, `every visible string in index.html is dash-free (${hits.length} offender(s))`);

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/manifest.webmanifest'), 'utf8'));
  const manHits = [...walkStrings(manifest)].filter(([, s]) => s.includes(DASH));
  ok(manHits.length === 0, 'the PWA manifest (the install prompt a player reads) is dash-free');
}

// ===========================================================================
// 5 · THE COACH — its own check, because coach.js is owned elsewhere right now
// ===========================================================================
{
  console.log('\nNO-DASH 5 — the coach (public/js/coach.js: COACH cards, their `again` rephrases, and FIELD tips)');
  // coach.js is a BROWSER module importing '/shared/...' by root-absolute path; the same hook
  // test/coach.mjs uses maps those onto the repo, so this reads the exact file that ships.
  register('./_threehook.mjs', import.meta.url);
  const coach = await import('../public/js/coach.js');
  const hits = [];
  for (const [beat, cards] of Object.entries(coach.COACH)) {
    for (const card of cards) {
      for (const [trail, s] of walkStrings({ line: card.line, again: card.again, cap: card.cap?.label, touch: card.touch?.label })) {
        if (s.includes(DASH)) hits.push(`COACH.${beat}/${card.id}.${trail}: ${JSON.stringify(s)}`);
      }
    }
  }
  for (const [trail, s] of walkStrings(coach.FIELD)) {
    if (s.includes(DASH)) hits.push(`FIELD.${trail}: ${JSON.stringify(s)}`);
  }
  for (const h of hits) console.log(`      ${h}`);
  ok(hits.length === 0, `every coach line, rephrase and field tip is dash-free (${hits.length} offender(s))`);
}

console.log(failed ? `\n✗ NO EM DASHES: ${failed} check(s) failed` : '\n✓ NO EM DASHES: nothing a player reads carries one');
process.exit(failed ? 1 : 0);
