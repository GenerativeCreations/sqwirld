
import { spawn, fork } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(__filename), '..');

// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const a = { max: 600, step: 50, hold: 34_000, start: 50, url: null, health: null, budgetMs: 25 * 60_000 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--max') { a.max = Number(v); i++; }
    else if (k === '--step') { a.step = Number(v); i++; }
    else if (k === '--start') { a.start = Number(v); i++; }
    else if (k === '--hold') { a.hold = Number(v); i++; }
    else if (k === '--url') { a.url = v; i++; }
    else if (k === '--health') { a.health = v; i++; }
    else if (k === '--shards') { a.shards = Number(v); i++; }
    else if (k === '--budget') { a.budgetMs = Number(v) * 60_000; i++; }
  }
  return a;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(url) {
  return new Promise((res) => {
    http.get(url, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { try { res(JSON.parse(b)); } catch { res(null); } }); })
      .on('error', () => res(null));
  });
}

async function runSoak() {
  const args = parseArgs(process.argv.slice(2));
  // Leave two cores for the server under test and this driver; give every other core a shard.
  // Under-sharding is the classic load-test lie — the bots saturate first and the report blames
  // the server.
  const shards = args.shards || Math.max(1, Math.min(12, os.cpus().length - 2));

  // ---- the server under test -------------------------------------------------------------
  let srv = null;
  let dataDir = null;
  let wsUrl = args.url;
  let healthUrl = args.health;

  if (!wsUrl) {
    const port = 3900 + (process.pid % 60);
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqw-soak-'));
    // The caps are lifted OUT OF THE WAY on purpose. We are measuring where the tick breaks, not
    // where the current placeholder stops admitting people — leaving MAX_PLAYERS at 150 would
    // "prove" a ceiling of 150 by refusing the 151st join, which is the circular answer this
    // whole exercise exists to escape. CAP_LOOPBACK stays unset so the per-IP caps don't fire
    // on a driver that is, necessarily, one IP.
    srv = spawn('node', ['server/index.js'], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir,
        MAX_PLAYERS: '100000', MAX_SOCKETS: '200000', MAX_UNAUTH_SOCKETS: '100000',
        ADMIN_TOKEN: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let serr = '';
    srv.stderr.on('data', (d) => { serr += d; });
    srv.stdout.on('data', () => { /* the boot banner is noise here */ });
    wsUrl = `ws://127.0.0.1:${port}`;
    healthUrl = `http://127.0.0.1:${port}/healthz`;
    process.stdout.write(`booting a server on ${wsUrl} (DATA_DIR=${dataDir})`);
    let up = false;
    for (let i = 0; i < 200; i++) {
      if (await getJson(healthUrl)) { up = true; break; }
      if (/EADDRINUSE/.test(serr)) break;
      process.stdout.write('.');
      await sleep(150);
    }
    process.stdout.write('\n');
    if (!up) { console.error('server never came up:\n' + serr); process.exit(1); }
  }
  if (!healthUrl) healthUrl = wsUrl.replace(/^ws/, 'http').replace(/\/$/, '') + '/healthz';

  const h0 = await getJson(healthUrl);
  const TICK_MS = 100;                 // game.js TICK_MS
  const BREACH_P95 = TICK_MS * 0.5;    // the server's own "slow tick" threshold (index.js recordTick)

  console.log('');
  console.log('  SQWIRLD SOAK — where does one process stop keeping up?');
  console.log(`  host        : ${os.cpus()[0]?.model || 'unknown'} · ${os.cpus().length} cores · node ${process.version}`);
  console.log(`  target      : ${wsUrl}  (world ${h0?.worldId ?? '?'}, proto ${h0?.proto ?? '?'}, advertised cap ${h0?.cap ?? '?'})`);
  console.log(`  breach at   : tick p95 > ${BREACH_P95}ms (half the ${TICK_MS}ms budget — the threshold the server itself warns on)`);
  console.log(`  ramp        : ${args.start} → ${args.max} in steps of ${args.step}, ${Math.round(args.hold / 1000)}s hold per step, ${shards} bot shard(s)`);
  console.log('');
  console.log('   players | tick p95 | tick max |  rss  | snap/s |  drops | shard cpu');
  console.log('  ---------+----------+----------+-------+--------+--------+----------');

  // ---- the bot shards --------------------------------------------------------------------
  const kids = [];
  for (let i = 0; i < shards; i++) {
    const kid = fork(__filename, [], { cwd: ROOT, env: { ...process.env, SOAK_SHARD: String(i), SOAK_URL: wsUrl }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    kids.push({ kid, stats: null });
  }
  const askShards = (msg) => Promise.all(kids.map(({ kid }) => new Promise((res) => {
    const onMsg = (m) => { if (m && m.re === msg.t) { kid.off('message', onMsg); res(m); } };
    kid.on('message', onMsg);
    kid.send(msg);
  })));

  const rows = [];
  let ceiling = null;
  let live = 0;
  const t0 = Date.now();

  for (let target = args.start; target <= args.max; target += args.step) {
    // Spread the target across shards, then let them join the delta.
    const per = Math.ceil((target - live) / shards);
    await askShards({ t: 'spawn', n: per });
    live = target;

    // Hold. The p95 ring is 300 samples = 30s at 10Hz, so anything shorter measures a blend of
    // this step and the last one.
    await sleep(args.hold);

    const h = await getJson(healthUrl);
    const shardStats = await askShards({ t: 'stats' });
    const connected = shardStats.reduce((a, s) => a + s.connected, 0);
    const snaps = shardStats.reduce((a, s) => a + s.snaps, 0);
    const drops = shardStats.reduce((a, s) => a + s.closed + s.errors, 0);
    const shardCpu = Math.max(...shardStats.map((s) => s.loopLagMs));

    if (!h) { console.log('  !! /healthz stopped answering — the box is past saturation, stopping here'); break; }
    const row = {
      target, connected, pop: h.players, p95: h.tick.p95, max: h.tick.max,
      rssMb: h.rssMb, snapsPerSec: Math.round(snaps / (args.hold / 1000)), drops, shardCpu,
    };
    rows.push(row);
    console.log(`  ${String(row.pop).padStart(8)} | ${String(row.p95).padStart(7)}ms | ${String(row.max).padStart(7)}ms | ${String(row.rssMb).padStart(4)}M | ${String(row.snapsPerSec).padStart(6)} | ${String(row.drops).padStart(6)} | ${shardCpu.toFixed(1)}ms`);

    if (row.p95 > BREACH_P95) { ceiling = row; break; }
    if (connected < target * 0.9) { console.log(`  !! only ${connected}/${target} bots are connected — the SERVER is refusing or dropping them; stopping`); ceiling = row; break; }
    if (Date.now() - t0 > args.budgetMs) { console.log('  !! wall-clock budget reached before a breach — the ceiling is ABOVE the last row'); break; }
  }

  // ---- the verdict -----------------------------------------------------------------------
  const lastClean = [...rows].reverse().find((r) => r.p95 <= BREACH_P95) || null;
  console.log('');
  if (ceiling) {
    console.log(`  BREACH at ${ceiling.pop} players (tick p95 ${ceiling.p95}ms > ${BREACH_P95}ms).`);
    console.log(`  Last healthy step: ${lastClean ? `${lastClean.pop} players @ p95 ${lastClean.p95}ms, rss ${lastClean.rssMb}MB` : 'none — the first step already breached'}`);
  } else {
    console.log(`  NO BREACH up to ${rows.length ? rows[rows.length - 1].pop : 0} players (tick p95 ${rows.length ? rows[rows.length - 1].p95 : '?'}ms).`);
    console.log('  The ceiling is ABOVE this ramp — re-run with a larger --max to find it.');
  }
  if (lastClean && ceiling) {
    // A cap is not a ceiling. Leave real headroom below the measured breach: the soak is a
    // best-case shape (bots spread across zones, no editor traffic, loopback) and prod is not.
    const suggested = Math.floor((lastClean.pop * 0.6) / 25) * 25;
    console.log('');
    console.log(`  SUGGESTED MAX_PLAYERS: ${suggested}  (60% of the last healthy step, rounded to 25)`);
    console.log('  — 60% because a cap should sit where the world is still PLEASANT, not where it is still');
    console.log('    technically alive: the last healthy step already has a p95 well above idle, and the');
    console.log('    step after it is unplayable. Adjust upward only against a soak run on the real box.');
  } else if (lastClean) {
    // No breach ⇒ no ceiling ⇒ no defensible cap. Refusing to name one here is the point: a
    // suggestion derived from "we stopped looking" is exactly the guess this exercise exists to
    // replace, and it would read as measured.
    console.log('');
    console.log(`  NO SUGGESTED CAP — the ramp ended without a breach, so ${lastClean.pop} is a FLOOR, not a ceiling.`);
    console.log('  Re-run with a larger --max before changing MAX_PLAYERS off this run.');
  }
  console.log('');
  console.log('  Read the caveats in the header of this file before quoting the number.');

  for (const { kid } of kids) kid.kill();
  if (srv) srv.kill();
  if (dataDir) { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* best-effort */ } }
  process.exit(0);
}

// ---------------------------------------------------------------------------
// The bot shard. Keeps N sockets alive, moves them at the real 10 Hz client cadence, and reports
// its OWN event-loop lag so a saturated driver is visible instead of being read as a slow server.
// ---------------------------------------------------------------------------
async function runShard() {
  const { WebSocket } = await import('ws');
  const { generateZone, canMoveTo } = await import('../shared/dungeon.js');
  const shard = process.env.SOAK_SHARD;
  const URL = process.env.SOAK_URL;

  const bots = [];
  const zoneCache = new Map();
  let snaps = 0, closed = 0, errors = 0, seq = 0;

  // Event-loop lag: schedule a 50ms timer and measure how late it actually fires. If this climbs,
  // the DRIVER is the bottleneck and every server number in that step is suspect — which is the
  // single most important thing a load test can lie about. Reported as the WORST lag seen since
  // the last stats read (and reset there), so each step's number describes that step's window
  // rather than dragging a spike from the ramp through the whole run.
  let loopLagMs = 0;
  let lagLast = performance.now();
  setInterval(() => { const now = performance.now(); loopLagMs = Math.max(loopLagMs, now - lagLast - 50); lagLast = now; }, 50);

  function makeBot() {
    const i = seq++;
    const name = `Soak${shard}x${i}`;
    const ws = new WebSocket(URL);
    const bot = { ws, id: 0, x: 0, z: 0, zone: null, rot: Math.random() * 6.28, joined: false };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, pass: `soakpass${shard}${i}`, look: { fur: i % 12 } })));
    ws.on('error', () => { errors++; });
    ws.on('close', () => { closed++; bot.joined = false; });
    ws.on('message', (raw) => {
      // Snapshots are ~95% of inbound volume and the driver does not need their CONTENTS — only
      // that they arrived. Sniffing the 8-byte prefix instead of parsing is the difference
      // between measuring the server and measuring this script's JSON parser: at a few hundred
      // bots, full-parsing every snapshot saturates the shard's event loop, the shard starts
      // sending its 10 Hz movement in bursts, and the server's tick p95 rises in response to the
      // MEASUREMENT. (game.js builds the frame with `t` first, so the prefix is stable; anything
      // that doesn't match still takes the full parse path below.)
      if (raw.length > 8 && raw[0] === 0x7b && raw[2] === 0x74 && raw[6] === 0x73) { snaps++; return; } // {"t":"s"
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t === 'welcome' || m.t === 'zone') {
        if (m.t === 'welcome') { bot.id = m.id; bot.joined = true; bot.worldSeed = m.worldSeed; }
        bot.x = m.zone.x; bot.z = m.zone.z;
        if (!zoneCache.has(m.zone.id)) zoneCache.set(m.zone.id, generateZone(m.zone.id, bot.worldSeed));
        bot.zone = zoneCache.get(m.zone.id);
      } else if (m.t === 's') snaps++;
    });
    bots.push(bot);
  }

  // 10 Hz — the real client cadence. Anything faster measures a flood, not a population.
  setInterval(() => {
    for (const b of bots) {
      if (!b.joined || b.ws.readyState !== 1 || !b.zone) continue;
      if (Math.random() < 0.1) b.rot = Math.random() * 6.28;
      const step = 7 * 0.1;
      const nx = b.x + Math.sin(b.rot) * step;
      const nz = b.z + Math.cos(b.rot) * step;
      if (canMoveTo(b.zone, b.x, b.z, nx, nz)) { b.x = nx; b.z = nz; } else { b.rot = Math.random() * 6.28; }
      b.ws.send(JSON.stringify({ t: 'm', d: [b.x, b.z, b.rot, 1] }));
      if (Math.random() < 0.15) b.ws.send(JSON.stringify({ t: 'attack' }));
      if (Math.random() < 0.004) b.ws.send(JSON.stringify({ t: 'chat', text: 'squeak!' }));
    }
  }, 100);

  process.on('message', async (m) => {
    if (m.t === 'spawn') {
      // Staggered: each new account costs a scrypt, and slamming N of them at once queues the
      // libuv threadpool and produces a join storm that looks like a tick problem but isn't.
      for (let i = 0; i < m.n; i++) { makeBot(); await new Promise((r) => setTimeout(r, 25)); }
      // Zero the lag high-water AFTER the ramp. Joining costs a one-off `generateZone` per zone
      // per shard (hundreds of ms of pure CPU), which is a spawn artifact, not saturation —
      // leaving it in the number makes every step look like the driver is drowning.
      loopLagMs = 0;
      process.send({ re: 'spawn', ok: true });
    } else if (m.t === 'stats') {
      const connected = bots.filter((b) => b.joined && b.ws.readyState === 1).length;
      process.send({ re: 'stats', connected, snaps, closed, errors, loopLagMs });
      snaps = 0;
      loopLagMs = 0; // per-step window (see the lag sampler above)
    }
  });
}

// ---------------------------------------------------------------------------
// Entry. LAST in the file on purpose: this module is one file playing two roles, and the shard
// role's helpers are `const` bindings — dispatching at the top would run runSoak() before they
// are initialized.
// ---------------------------------------------------------------------------
if (process.env.SOAK_SHARD) await runShard();
else await runSoak();
