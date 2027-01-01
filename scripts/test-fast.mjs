#!/usr/bin/env node
// The same test files as `npm test`, several at a time.
//
//   node scripts/test-fast.mjs                 every file in the `npm test` chain
//   node scripts/test-fast.mjs climb flows     only files whose name contains one of these words
//   node scripts/test-fast.mjs --jobs 2        how many run at once (default: CPU count, at most 8)
//
// The list is read from package.json, so a file added to `npm test` is picked up here on its own.
// Every file runs even when one fails. A file that fails is run once more ALONE: if it then passes it
// is reported as "passed only when run alone" and the run still exits 1, because a file that cannot
// share the machine is something to fix, not something to hide. `npm test` stays the reference.
// Files in SOLO measure how fast the code is, so they run last, one at a time, with nothing beside them.
// Full output of each file: output/test-fast/<file>.log (and <file>.alone.log for a second try)
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'output', 'test-fast');

const SOLO = new Set(['layercombat.mjs']);

const args = process.argv.slice(2);
let jobs = Math.min(8, availableParallelism());
const words = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--jobs') {
    jobs = Number(args[++i]);
    if (!Number.isInteger(jobs) || jobs < 1) die('--jobs needs a whole number, 1 or more');
  } else if (args[i].startsWith('--')) die(`unknown option ${args[i]}`);
  else words.push(args[i]);
}

const chain = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts.test
  .split('&&').map((s) => s.trim());
const odd = chain.filter((c) => !/^node \S+( [\w-]+)*$/.test(c));
if (odd.length) die(`cannot split these steps of \`npm test\`: ${odd.join(' | ')}`);
const files = chain.map((c) => c.slice('node '.length))
  .filter((f) => !words.length || words.some((w) => basename(f).includes(w)));
if (!files.length) die(`no test file matches: ${words.join(', ')}`);

mkdirSync(OUT, { recursive: true });
const t0 = Date.now();

function run(file, log = '.log') {
  return new Promise((done) => {
    const start = Date.now();
    const chunks = [];
    const child = spawn(process.execPath, file.split(' '), { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => chunks.push(d));
    child.on('error', (e) => chunks.push(Buffer.from(String(e))));
    child.on('close', (code) => {
      const text = Buffer.concat(chunks).toString();
      writeFileSync(join(OUT, `${basename(file.split(' ')[0])}${log}`), text);
      done({ file, ok: code === 0, secs: (Date.now() - start) / 1000, text });
    });
  });
}

const isSolo = (f) => SOLO.has(basename(f.split(' ')[0]));
const queue = files.filter((f) => !isSolo(f));
const results = [];
const drain = async () => {
  while (queue.length) {
    const r = await run(queue.shift());
    results.push(r);
    if (!r.ok) console.log(`FAIL ${r.file} (${r.secs.toFixed(1)}s)`);
  }
};
await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, drain));
queue.push(...files.filter(isSolo));
await drain();

const failed = [];
const aloneOnly = [];
for (const r of results.filter((x) => !x.ok)) {
  const again = await run(r.file, '.alone.log');
  (again.ok ? aloneOnly : failed).push(again.ok ? r : again);
}

console.log(`\nslowest: ${[...results].sort((a, b) => b.secs - a.secs).slice(0, 8)
  .map((r) => `${basename(r.file)} ${r.secs.toFixed(0)}s`).join(', ')}`);
for (const r of aloneOnly) console.log(`\n--- ${r.file} passed only when run alone. What it said the first time: ---\n${r.text.split('\n').slice(-25).join('\n')}`);
for (const r of failed) console.log(`\n--- ${r.file} ---\n${r.text.split('\n').slice(-25).join('\n')}`);
console.log(`\n${results.length - failed.length - aloneOnly.length} of ${results.length} files passed, `
  + `${aloneOnly.length} only when run alone, ${failed.length} failed. `
  + `${((Date.now() - t0) / 1000).toFixed(0)}s with ${jobs} at once.`);
process.exit(failed.length || aloneOnly.length ? 1 : 0);

function die(msg) { console.error(`test-fast: ${msg}`); process.exit(2); }
