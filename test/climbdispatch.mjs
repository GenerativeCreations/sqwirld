
import { tmpdir as sqwTmpdir } from 'node:os';
import { WebSocket } from 'ws';
import { startServer, stopServer, waitReady } from './_server.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { generateZone } from '../shared/dungeon.js';
import { addTileType, setTileType } from '../shared/leveledit.js';
import { serializeDungeon, stringifyLevel } from '../shared/levelformat.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// The port, the boot wait and the teardown come from test/_server.mjs. What stood here was a local
// copy of the same harness pinned to a hand-allotted port base, and two things were wrong with that
// beyond the duplication: the bases had already started colliding with each other as suites were
// added, and a FIXED port means whatever already listens there answers /healthz and the suite then
// asserts against a stranger (PR #136: Docker Desktop on 9000). The helper binds 0 for a free port
// and makes the child prove it is ours by echoing a per-run TEST_NONCE, so neither is reachable here.

// One WS session: join, fire `actions` once welcome arrives, resolve the full message list.
const session = (port, name, pass, actions = [], settleMs = 400) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const seen = [];
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, pass })));
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    seen.push(m);
    if (m.t === 'welcome') { for (const a of actions) ws.send(JSON.stringify(a)); setTimeout(() => { ws.close(); resolve(seen); }, settleMs); }
    if (m.t === 'joinfail') { setTimeout(() => { ws.close(); resolve(seen); }, 80); }
  });
  ws.on('error', () => resolve(seen));
});

const DATA_DIR = `${sqwTmpdir()}/sqw-climbdispatch-${process.pid}`;
fs.rmSync(DATA_DIR, { recursive: true, force: true });
fs.mkdirSync(path.join(DATA_DIR, 'levels'), { recursive: true });

// Seed a draft firsthollow (the fresh-account spawn zone) with a climbable bark column ONE tile
// east of the spawn tile, so a just-joined squirrel is already adjacent to a real climb surface
// — latch can succeed the moment the socket sends {t:'climb',a:'on'}.
const d = generateZone('firsthollow', 12345);
const sx = d.spawn.tx, sy = d.spawn.ty;
d.tiles[sy * d.W + (sx + 1)] = 1; // ensure the column cell is floor geometry (setTileType also forces this)
const barkId = addTileType(d, { key: 'bark', label: 'Tree bark', walkable: false, hex: 0x6b4a2b, climbable: true });
setTileType(d, [{ tx: sx + 1, ty: sy }], barkId);
fs.writeFileSync(path.join(DATA_DIR, 'levels', 'firsthollow.json'), stringifyLevel(serializeDungeon(d)));

const NAME = 'ClimbWireNut';
const PASS = 'climb-wire-pw'; // 8+ chars — clears the new-account passphrase floor

const servers = [];
try {
  const s1 = await startServer({ dataDir: DATA_DIR });
  servers.push(s1);
  ok(await waitReady(s1), 'server boots + answers /healthz');

  const r1 = await session(s1.port, NAME, PASS, [{ t: 'climb', a: 'on' }]);
  const w1 = r1.find((m) => m.t === 'welcome');
  ok(!!w1, 'account created + welcome received');
  const myId = w1 && w1.id;
  ok(w1 && w1.zone && w1.zone.id === 'firsthollow', 'fresh squirrel spawns in the seeded firsthollow zone');

  const latched = r1.some((m) => m.t === 'ev' && m.k === 'climb' && m.on === 1 && m.id === myId);
  ok(latched, "index.js's dispatch routes {t:'climb'} to game.handleClimb — saw the server's {ev,k:'climb',on:1} latch broadcast come back over the wire (a missing/renamed `case 'climb'` would silently drop this, exactly like the Wave 5 dead-on-the-wire bug)");

  ok(!/unhandledRejection|TypeError|ReferenceError/.test(s1.err), `no server-side crash/errors logged${s1.err ? ` (saw: ${s1.err.slice(0, 80)})` : ''}`);
} finally {
  for (const s of servers) { try { await stopServer(s); } catch { /* gone */ } }
  fs.rmSync(DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

console.log(failed ? `\nCLIMB DISPATCH FAIL (${failed})` : '\nCLIMB DISPATCH PASS');
process.exit(failed ? 1 : 0);
