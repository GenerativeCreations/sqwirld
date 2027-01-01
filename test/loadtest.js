// Transport load test: N bot squirrels log in with passphrases, wander the
// Drey (with real collision rules), attack, and chat. Verifies welcomes,
// snapshots, and events flow at scale. Run: node test/loadtest.js [N]
import WebSocket from 'ws';
import { generateZone, canMoveTo } from '../shared/dungeon.js';

const N = Number(process.argv[2] || 110);
const URL = process.env.URL || 'ws://localhost:3000';
const bots = [];
let welcomes = 0;
let snapshots = 0;
let events = 0;
let chats = 0;
let errors = 0;
let zoneCache = new Map();

function makeBot(i) {
  const ws = new WebSocket(URL);
  const bot = { ws, id: 0, x: 0, z: 0, dungeon: null, rot: Math.random() * 6.28 };
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name: `Bot${i}`, pass: `passbot${i}`, look: { fur: i % 12 } }))); // >=8 chars (B5a new-account minimum)
  ws.on('error', () => { errors++; });
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.t === 'welcome') {
      welcomes++;
      bot.id = msg.id;
      bot.x = msg.zone.x;
      bot.z = msg.zone.z;
      if (!zoneCache.has(msg.zone.id)) zoneCache.set(msg.zone.id, generateZone(msg.zone.id, msg.worldSeed));
      bot.dungeon = zoneCache.get(msg.zone.id);
      bot.worldSeed = msg.worldSeed;
    } else if (msg.t === 'zone') {
      bot.x = msg.zone.x;
      bot.z = msg.zone.z;
      if (!zoneCache.has(msg.zone.id)) zoneCache.set(msg.zone.id, generateZone(msg.zone.id, bot.worldSeed));
      bot.dungeon = zoneCache.get(msg.zone.id);
    } else if (msg.t === 's') {
      snapshots++;
    } else if (msg.t === 'ev') {
      events++;
    } else if (msg.t === 'chat') {
      chats++;
    }
  });
  bots.push(bot);
}

for (let i = 0; i < N; i++) setTimeout(() => makeBot(i), i * 15);

const mover = setInterval(() => {
  for (const b of bots) {
    if (!b.id || b.ws.readyState !== WebSocket.OPEN || !b.dungeon) continue;
    if (Math.random() < 0.1) b.rot = Math.random() * 6.28;
    const step = 7 * 0.1;
    const nx = b.x + Math.sin(b.rot) * step;
    const nz = b.z + Math.cos(b.rot) * step;
    if (canMoveTo(b.dungeon, b.x, b.z, nx, nz)) {
      b.x = nx;
      b.z = nz;
    } else {
      b.rot = Math.random() * 6.28;
    }
    b.ws.send(JSON.stringify({ t: 'm', d: [b.x, b.z, b.rot, 1] }));
    if (Math.random() < 0.2) b.ws.send(JSON.stringify({ t: 'attack' }));
    if (Math.random() < 0.005) b.ws.send(JSON.stringify({ t: 'chat', text: 'squeak!' }));
  }
}, 100);

setTimeout(() => {
  clearInterval(mover);
  const open = bots.filter((b) => b.ws.readyState === WebSocket.OPEN).length;
  console.log(`bots connected: ${open}/${N}`);
  console.log(`welcomes: ${welcomes}, snapshots: ${snapshots}, events: ${events}, chats: ${chats}, ws errors: ${errors}`);
  const ok = welcomes === N && open === N && snapshots > N * 10 && errors === 0;
  console.log(ok ? 'LOAD TEST PASS' : 'LOAD TEST FAIL');
  for (const b of bots) b.ws.close();
  process.exit(ok ? 0 : 1);
}, 15000);
