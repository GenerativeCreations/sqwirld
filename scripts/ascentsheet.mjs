#!/usr/bin/env node
// ascentsheet.mjs — the ASCENT CONTACT SHEET.
//
// artshots.mjs answers "is this zone a good frame?". It cannot answer the question the
// Yggdrasil ascent actually poses, which is a question about a SEQUENCE: do eight zones,
// seen in climb order, read as one continuous journey up one colossal tree? A zone that
// looks good alone and breaks the sequence is invisible to a per-zone review and is the
// whole failure mode here — so the run has to be judged as a run.
//
// This lays the shots out the way the player meets them: one ROW per zone, in climb order,
// top to bottom, with every named column (before / after / …) side by side in that row. The
// eye reads DOWN a column to judge the arc and ACROSS a row to judge a change.
//
// Usage:
//   node scripts/ascentsheet.mjs --out sheet.png [--html sheet.html] label=dir [label=dir ...]
//   node scripts/ascentsheet.mjs --out sheet.png --zones a,b,c before=shots/before after=shots/after
//
// Each `dir` is an artshots.mjs output directory. Missing shots render as a placeholder
// rather than failing the sheet, so a partial run is still reviewable.
// Env: CHROME (browser binary), ART_CDP (debug port, default 9378).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// THE ASCENT, in climb order. This ordering IS the artefact — it is the sequence the brief
// is about, and it is deliberately not alphabetical, not ZONE_DEFS order, and not level
// order (the Crossing sits at 40-41 between the summit and its two spurs).
const ASCENT = [
  ['elderwood1', 'The Roothold', '33-35', 'the buttress base · entered from below'],
  ['elderwood2', 'The Underbough', '34-37', 'INTERIOR — inside the trunk'],
  ['elderwood3', 'The Spiral', '36-39', 'the winding climb · the postcard tier'],
  ['elderwood4', 'Crownreach', '38-40', 'up among the crown boughs'],
  ['elderwood5', 'The Sunthrone', '40', 'the summit'],
  ['stonebough', 'The Stonebough Crossing', '40-41', 'the catch deck both spurs fall to'],
  ['scarp', 'The Scarp', '41-43', 'spur · falls route back to the Crossing'],
  ['aerie', 'The Aerie', '43-45', 'spur · falls route back to the Crossing'],
];

const args = process.argv.slice(2);
const takeFlag = (name, dflt = null) => {
  const i = args.indexOf(name);
  if (i < 0) return dflt;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const OUT = takeFlag('--out');
const HTML_OUT = takeFlag('--html');
const ZONES_ARG = takeFlag('--zones');
const TITLE = takeFlag('--title', 'THE ASCENT — eight zones in climb order');
const cols = args.filter((a) => a.includes('=')).map((a) => {
  const i = a.indexOf('=');
  return { label: a.slice(0, i), dir: path.resolve(a.slice(i + 1)) };
});
if (!OUT || !cols.length) {
  console.error('usage: node scripts/ascentsheet.mjs --out sheet.png [--html sheet.html] label=dir [label=dir ...]');
  process.exit(2);
}

const rows = ZONES_ARG
  ? ZONES_ARG.split(',').map((z) => ASCENT.find((r) => r[0] === z) || [z, z, '', ''])
  : ASCENT;

// ── Build the page. Images are inlined as data: URIs so the HTML is a standalone artefact
// (shareable, archivable) rather than a set of file:// references that rot the moment the
// scratch directory is cleaned up.
const dataUri = (file) => {
  try { return 'data:image/png;base64,' + fs.readFileSync(file).toString('base64'); } catch { return null; }
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const SHOT_W = 620; // rendered width per shot; 1280x800 sources land at 620x387
const cellsHtml = rows.map(([zone, name, lvl, note], ri) => {
  const shots = cols.map(({ dir }) => dataUri(path.join(dir, zone.replace(/:/g, '-') + '.png')));
  return `<tr>
    <th scope="row"><span class="n">${ri + 1}</span><span class="z">${esc(name)}</span>
      <span class="l">lv ${esc(lvl)}</span><span class="id">${esc(zone)}</span>
      <span class="note">${esc(note)}</span></th>
    ${shots.map((src) => `<td>${src ? `<img src="${src}" width="${SHOT_W}">` : '<div class="miss">no shot</div>'}</td>`).join('')}
  </tr>`;
}).join('\n');

const html = `<!doctype html><meta charset="utf-8"><title>${esc(TITLE)}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #101012; color: #e8e4dc;
         font: 13px/1.45 ui-sans-serif, -apple-system, "Helvetica Neue", sans-serif; }
  h1 { font-size: 17px; letter-spacing: .12em; text-transform: uppercase; margin: 0; padding: 20px 24px 6px; font-weight: 600; }
  .sub { padding: 0 24px 18px; color: #8d8880; font-size: 12px; }
  table { border-collapse: collapse; }
  th, td { padding: 0; vertical-align: top; }
  thead th { position: sticky; top: 0; background: #101012; padding: 8px 10px; text-align: left;
             font-size: 12px; letter-spacing: .16em; text-transform: uppercase; color: #b9b2a6; }
  tbody th { width: 190px; text-align: left; padding: 12px 14px 12px 24px; border-top: 1px solid #26262a; }
  tbody td { border-top: 1px solid #26262a; border-left: 1px solid #26262a; }
  img { display: block; }
  .n { display: inline-block; min-width: 20px; color: #55525a; font-variant-numeric: tabular-nums; }
  .z { font-weight: 600; font-size: 14px; }
  .l, .id, .note { display: block; margin-left: 20px; }
  .l { color: #c9a14a; font-size: 11px; letter-spacing: .06em; margin-top: 2px; }
  .id { color: #55525a; font-size: 11px; font-family: ui-monospace, Menlo, monospace; }
  .note { color: #8d8880; font-size: 11px; margin-top: 6px; }
  .miss { width: ${SHOT_W}px; height: ${Math.round(SHOT_W * 800 / 1280)}px; display: grid; place-items: center; color: #55525a; }
</style>
<h1>${esc(TITLE)}</h1>
<div class="sub">Read DOWN a column for the arc; ACROSS a row for the change. ${esc(cols.map((c) => c.label).join(' · '))}</div>
<table>
  <thead><tr><th></th>${cols.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr></thead>
  <tbody>${cellsHtml}</tbody>
</table>`;

const htmlFile = HTML_OUT ? path.resolve(HTML_OUT) : path.join(os.tmpdir(), `ascentsheet-${process.pid}.html`);
fs.writeFileSync(htmlFile, html);
if (HTML_OUT) console.log('html →', htmlFile);

// ── Rasterize the page to one PNG through the same headless Chrome the shot harness uses. ──
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP = Number(process.env.ART_CDP || 9378);
const PORT = await new Promise((res) => {
  const s = http.createServer((req, r) => {
    if (req.url === '/sheet.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(html); return; }
    r.writeHead(404); r.end();
  });
  s.listen(0, '127.0.0.1', () => res(s.address().port));
});

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ascentsheet-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore'] });
const cleanup = () => { try { chrome.kill(); } catch {} try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on('exit', cleanup);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function cdpJson(p, method = 'GET') {
  let last;
  for (let i = 0; i < 80; i++) {
    try { return JSON.parse(await (await fetch(`http://127.0.0.1:${CDP}${p}`, { method })).text()); }
    catch (e) { last = e.message; }
    await sleep(250);
  }
  throw new Error('chrome never came up: ' + last);
}
await cdpJson('/json/version');
const tab = await cdpJson('/json/new?about:blank', 'PUT');
const ws = new WebSocket(tab.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 512 * 1024 * 1024 });
await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
let msgId = 0;
const pending = new Map();
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
  }
});
const send = (method, params = {}) => new Promise((res, rej) => {
  const n = ++msgId;
  pending.set(n, { res, rej });
  ws.send(JSON.stringify({ id: n, method, params }));
});
await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1200, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/sheet.html` });
// Wait for layout to settle: every <img> decoded, then one more frame.
for (let i = 0; i < 200; i++) {
  const r = await send('Runtime.evaluate', {
    expression: '[...document.images].every(i => i.complete) && document.readyState === "complete"',
    returnByValue: true,
  });
  if (r.result.value) break;
  await sleep(200);
}
await sleep(400);
const { contentSize } = await send('Page.getLayoutMetrics');
const shot = await send('Page.captureScreenshot', {
  format: 'png',
  captureBeyondViewport: true,
  clip: { x: 0, y: 0, width: Math.ceil(contentSize.width), height: Math.ceil(contentSize.height), scale: 1 },
});
fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(path.resolve(OUT), Buffer.from(shot.data, 'base64'));
console.log('sheet →', path.resolve(OUT),
  `${Math.ceil(contentSize.width)}x${Math.ceil(contentSize.height)}`,
  fs.statSync(path.resolve(OUT)).size, 'bytes');
ws.close();
cleanup();
process.exit(0);
