// WP-4A: scene-decoration effects — projectiles, damage numbers, sparkles,
// telegraphs, carvings, chat + speech bubbles. Pure scene-decoration: reads
// `store` (me/myId/remotePlayers/dungeon/effects/projectiles/boomerangs) but never
// writes back into it (mirrors the WP-4A plan's fx.js contract). Needs the live THREE
// `scene` to add/remove meshes into, which main.js owns — injected via init(ctx),
// the same dependency-injection pattern editor.js's init(ctx) already established.
import * as THREE from 'three';
import { TILE, tileToWorld } from '/shared/dungeon.js';
import { createDamageNumber } from './actors.js';
import { sfx } from './audio.js';
import * as ui from './ui.js';
import { store, entityY } from './state.js';
import { guestLabel } from '/shared/guestnames.js'; // GUEST PLAY: the 🍃 leaf beside a guest's name in chat

const el = (id) => document.getElementById(id);

let ctx = null; // { scene, camera } — set once by init()

export function init(context) {
  ctx = context;
}

// ---------------------------------------------------------------------------
// Chat log + speech bubbles
// ---------------------------------------------------------------------------
const chatLog = el('chat-log');
const speechBubbles = []; // active over-head chat bubbles {ent, sprite, born}

// GUEST PLAY: `guest` is the sender's flag off the wire ({t:'chat'} carries it, server/index.js),
// NOT something derived from the name — the minted name is now an ordinary sqwirl name and there
// is nothing in it to read. Optional and defaulted false, so the two dozen existing callers
// (system lines, quest chatter, the welcome banner) are untouched.
// TOP SQWIRL: `crown` marks a line spoken by the current holder — net.js passes
// topsqwirl.isTopSqwirl(msg.name), which is a name comparison against the server's own answer,
// never anything the speaker can put in their message. Rendered as its own span BEFORE the name
// (the same position the [G] tag already occupies) so the glyph is never part of the name string
// and can never be mistaken for one: every piece here goes in through textContent, so a player
// name still cannot reach an HTML sink (test/xss.mjs).
export function addChat(name, text, system = false, scope = 'local', guest = false, crown = false) {
  const div = document.createElement('div');
  if (system) {
    div.className = 'sys';
    div.textContent = text;
  } else {
    if (scope === 'global') {
      const tag = document.createElement('span');
      tag.className = 'chat-global';
      tag.textContent = '[G] ';
      div.appendChild(tag);
    }
    if (crown) {
      const c = document.createElement('span');
      c.style.cssText = 'color:#ffd24a;';
      c.title = 'Top Sqwirl';
      c.textContent = '\u{1F451} ';
      div.appendChild(c);
    }
    const nameSpan = document.createElement('span');
    nameSpan.className = 'name';
    // textContent, like every other line in this log — the leaf is a plain character in a text
    // node, never markup, so this stays out of test/xss.mjs's way.
    nameSpan.textContent = guestLabel(name, guest) + ': ';
    div.appendChild(nameSpan);
    div.appendChild(document.createTextNode(text));
  }
  chatLog.appendChild(div);
  while (chatLog.children.length > 60) chatLog.removeChild(chatLog.firstChild);
  chatLog.scrollTop = chatLog.scrollHeight;
  announceLine({
    kind: system ? 'sys' : scope === 'global' ? 'global' : 'local',
    name, label: system ? '' : guestLabel(name, guest), text,
    self: !system && !!store.me?.name && name === store.me.name,
  });
}

// ONE SIGNAL PER LINE, AFTER IT IS IN THE LOG. Every line the log shows passes through addChat or
// addWhisper, so this is the one place that knows "a line just arrived, and what kind". The phone
// HUD (phonehud.js) listens to decide whether it earns a preview and a tick on the unread count;
// nothing else does, and with nobody listening a dispatch is all it costs. An event rather than an
// import, so this file does not learn that the phone HUD exists. Plain data only in `detail`:
// the text is player-authored, and whoever renders it must use textContent (test/xss.mjs).
function announceLine(detail) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent('sqw:chatline', { detail }));
}

// X-2 WHISPERS: a private line in the SAME log, deliberately unmistakable at a glance — purple,
// italic, and prefixed "From «name»:" / "To «name»:" rather than the bare "name:" a public line
// uses. The read that matters is "this one nobody else saw", and a colour alone doesn't carry it
// on a phone in sunlight, so the direction word does the work and the colour reinforces it.
// Styled INLINE rather than via a CSS class because the stylesheet lives in public/index.html,
// which another worker owns this wave. All text goes in via textContent/createTextNode — the
// whisper log is player-authored text and must never touch innerHTML (see test/xss.mjs).
const WHISPER_INK = '#c9a4f5';
// `id` is the other party's entity id off the frame (the sender's for 'in', the target's for 'out'),
// passed through so a listener can find a squirrel to bubble over. Optional: absent, nothing here
// changes.
export function addWhisper(dir, name, text, guest = false, id = null) {
  const div = document.createElement('div');
  div.className = 'whisper';
  div.style.cssText = `color:${WHISPER_INK};font-style:italic;`;
  const tag = document.createElement('span');
  tag.style.cssText = 'font-style:normal;font-weight:bold;';
  // GUEST PLAY: the leaf goes INSIDE the guillemets, next to the name it qualifies, so «🍃 MossyAcorn»
  // reads as one identity rather than as a leaf floating beside the direction word.
  tag.textContent = `${dir === 'out' ? 'To' : 'From'} «${guestLabel(name, guest)}»: `;
  div.appendChild(tag);
  div.appendChild(document.createTextNode(text));
  chatLog.appendChild(div);
  while (chatLog.children.length > 60) chatLog.removeChild(chatLog.firstChild);
  chatLog.scrollTop = chatLog.scrollHeight;
  announceLine({ kind: 'whisper', dir: dir === 'out' ? 'out' : 'in', id, name, label: guestLabel(name, guest), text });
}

// LIVING DREY P2 — AMBIENT CHATTER, a client-local preference.
//
// A bark comes from an NPC, and the mute list (store.mutedPlayers) keys on player NAMES, so it
// offers nothing to a player who finds the town too talkative. This is that courtesy in the
// shape the rest of the client uses for taste settings: localStorage, no server state, no wire.
// Absent key = ON, because opt-in ambience is ambience almost nobody ever sees.
const AMBIENT_CHATTER_KEY = 'sqwAmbientChatter';
export function ambientChatterOn() {
  try { return localStorage.getItem(AMBIENT_CHATTER_KEY) !== '0'; } catch { return true; }
}
export function setAmbientChatter(on) {
  try { localStorage.setItem(AMBIENT_CHATTER_KEY, on ? '1' : '0'); } catch { /* unsaved, still live */ }
  return on;
}

// THE BUBBLE'S SIZE ON A PHONE. The sprite is sized in world units for a desktop frame, where its
// 24px canvas type lands at ~17 screen px. A phone frame fits far more world into far fewer pixels
// (the portrait frustum floor, camassist.js MIN_ASPECT), so the same bubble prints its words at
// ~7px: over the speaker's head and unreadable. The phone HUD (phonehud.js bubbleScaleFor) sets a
// factor that brings them back to a readable size at the resting zoom; everyone else keeps 1.
let bubbleScale = 1;
export function setBubbleScale(k) {
  bubbleScale = Number.isFinite(k) && k > 0 ? k : 1;
  return bubbleScale;
}

// `opts.whisper` draws the whisper form (see createSpeechBubble). Only the phone HUD passes it.
export function showSpeechBubble(id, text, opts = null) {
  // LIVING DREY P2: NPCs were missing from this lookup, so an NPC id resolved to nothing and the
  // bubble silently never appeared. store.npcs is keyed by the same global nid() counter as
  // players, so there is no id-space collision to disambiguate.
  const ent = id === store.myId ? store.me.entity
    : (store.remotePlayers.get(id)?.entity || store.npcs.get(id)?.entity);
  if (!ent) return; // speaker isn't visible here (e.g. global chat from another zone)
  if (ent._bubble) { ent.group.remove(ent._bubble.sprite); ent._bubble = null; }
  const sprite = createSpeechBubble(text, opts); // wraps + caps to a few lines internally
  if (bubbleScale !== 1) sprite.scale.multiplyScalar(bubbleScale);
  sprite.position.y = 1.95 + sprite.scale.y / 2; // tail sits just above the head
  ent.group.add(sprite);
  ent._bubble = { sprite };
  speechBubbles.push({ ent, sprite, born: performance.now() });
  sfx.chitter({ gain: 0.7 });
}

// A speech bubble (canvas sprite) on the same cream paper as the quest cards, inked in brown. Word-wraps the message to a few lines and
// truncates anything past ~5 lines with an ellipsis, so a wall of text stays compact.
//
// THE WHISPER FORM (`opts.whisper`): the comic-strip convention for a whisper is a DASHED
// balloon, and that is the whole difference, plus the whisper ink the log already uses
// (addWhisper's WHISPER_INK) on the rim and italic text. A private line must never read as one
// said out loud to the square, and the dashes say "quietly" before a word is read.
export function createSpeechBubble(text, opts = null) {
  const whisper = !!(opts && opts.whisper);
  const fontPx = 24, padX = 16, padY = 12, maxLines = 5, maxW = 280;
  const lineH = Math.round(fontPx * 1.28);
  const font = `${whisper ? 'italic ' : ''}500 ${fontPx}px Fredoka, Trebuchet MS, sans-serif`;
  const m = document.createElement('canvas').getContext('2d');
  m.font = font;
  // greedy word-wrap to maxW
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const word of words) {
    const trial = cur ? cur + ' ' + word : word;
    if (m.measureText(trial).width <= maxW || !cur) cur = trial;
    else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  // cap at maxLines, ellipsing the last visible line
  if (lines.length > maxLines) {
    lines.length = maxLines;
    let last = lines[maxLines - 1].replace(/\s+\S*$/, ''); // drop a partial trailing word
    while (last && m.measureText(last + ' …').width > maxW) last = last.replace(/\s+\S*$/, '').slice(0, last.length - 1);
    lines[maxLines - 1] = (last || lines[maxLines - 1]) + ' …';
  }
  const tw = Math.min(maxW, Math.max(1, ...lines.map((l) => m.measureText(l).width)));
  const canvas = document.createElement('canvas');
  const w = Math.ceil(tw) + padX * 2, bh = lines.length * lineH + padY * 2, h = bh + 16, fine = 2; // room for the tail; drawn twice as fine as it is shown
  canvas.width = w * fine; canvas.height = h * fine;
  const c = canvas.getContext('2d');
  c.scale(fine, fine);
  c.font = font;
  c.textBaseline = 'middle';
  // one outline, balloon and tail together, with the tail curling to one side
  const rim = whisper ? WHISPER_INK : '#6b4a26', x0 = 4, y0 = 3, x1 = w - 4, y1 = bh - 4, R = Math.min(20, (y1 - y0) / 2), mx = w / 2;
  c.beginPath();
  c.moveTo(x0 + R, y0); c.arcTo(x1, y0, x1, y1, R); c.arcTo(x1, y1, x0, y1, R);
  c.lineTo(mx + 13, y1); c.quadraticCurveTo(mx + 7, y1 + 9, mx - 5, y1 + 15); c.quadraticCurveTo(mx - 1, y1 + 7, mx - 6, y1);
  c.arcTo(x0, y1, x0, y0, R); c.arcTo(x0, y0, x1, y0, R); c.closePath();
  const paper = c.createLinearGradient(0, y0, 0, y1); paper.addColorStop(0, '#fdf4de'); paper.addColorStop(1, '#efdfbd');
  c.fillStyle = paper; c.fill();
  c.strokeStyle = rim; c.lineWidth = 3; c.lineJoin = 'round';
  if (whisper) c.setLineDash([7, 5]);
  c.stroke();
  if (whisper) c.setLineDash([]); // only a whisper ever set one, so only a whisper touches it
  // text: ink, left-justified for multi-line readability
  c.fillStyle = whisper ? '#5a3f86' : '#3a2512';
  c.textAlign = 'left';
  for (let i = 0; i < lines.length; i++) c.fillText(lines[i], padX, padY + lineH * i + lineH / 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true }));
  sprite.renderOrder = 10001; // above even damage popups
  const wp = 0.0115; // world units per canvas px — keeps text size constant across line counts
  sprite.scale.set(w * wp, h * wp, 1);
  return sprite;
}

// Fade + retire over-head chat bubbles after a few seconds.
export function updateSpeechBubbles() {
  const now = performance.now();
  for (let i = speechBubbles.length - 1; i >= 0; i--) {
    const b = speechBubbles[i];
    const age = now - b.born;
    if (age > 4200 || b.sprite.parent !== b.ent.group) {
      b.ent.group.remove(b.sprite);
      if (b.ent._bubble && b.ent._bubble.sprite === b.sprite) b.ent._bubble = null;
      speechBubbles.splice(i, 1);
      continue;
    }
    b.sprite.material.opacity = age > 3700 ? Math.max(0, (4200 - age) / 500) : 1;
  }
}

// ---------------------------------------------------------------------------
// Combat + world FX
// ---------------------------------------------------------------------------
export function spawnProjectile(from, to, kind) {
  // A proper, readable projectile (unlit so it pops even in dark zones).
  const g = new THREE.Group();
  if (kind === 'arrow') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.5, 5), new THREE.MeshBasicMaterial({ color: 0xcfa86a }));
    shaft.rotation.z = Math.PI / 2;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 5), new THREE.MeshBasicMaterial({ color: 0xb8b8b8 }));
    tip.rotation.z = -Math.PI / 2; tip.position.x = 0.3;
    g.add(shaft, tip);
  } else if (kind === 'pinecone') {
    g.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.17, 0), new THREE.MeshBasicMaterial({ color: 0x6a4a26 })));
  } else { // acorn — a little nut with a cap
    const nut = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 7), new THREE.MeshBasicMaterial({ color: 0xc89858 }));
    nut.scale.set(1, 1.25, 1);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x6a4226 }));
    cap.position.y = 0.11;
    g.add(nut, cap);
  }
  g.rotation.y = Math.atan2(to.x - from.x, to.z - from.z) - Math.PI / 2; // point +x along flight (arrows)
  ctx.scene.add(g);
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  store.projectiles.push({
    mesh: g,
    x0: from.x, y0: from.y + 0.7, z0: from.z,
    x1: to.x, y1: to.y + 0.7, z1: to.z,
    t: 0, dur: Math.max(0.12, dist / 22),
    spin: kind === 'arrow' ? 0 : 7, // arrows fly true; nuts & cones tumble
  });
}

// A spinning wooden boomerang that arcs out across the front and curves back to
// the thrower, tracing the AoE sweep. Two angled arms = the classic silhouette.
export function spawnBoomerang(px, py, pz, rot, range) {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0x9a6a30 });
  // Two flat wings hinged at a shared elbow (geometry shifted so one end is the
  // pivot), splayed ~130° → the classic bent-boomerang silhouette, not two crossed
  // bars. Thin in Y so it reads as a flat blade spinning about the vertical axis.
  const wing = (sign) => {
    const geo = new THREE.BoxGeometry(0.62, 0.05, 0.15);
    geo.translate(0.31, 0, 0); // pivot at the inner end (the elbow)
    const m = new THREE.Mesh(geo, mat);
    m.rotation.y = sign * 1.13; // ±65° from forward → ~130° opening
    return m;
  };
  const elbow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.16), mat); // join the wings
  g.add(wing(1), wing(-1), elbow);
  ctx.scene.add(g);
  store.boomerangs.push({ mesh: g, px, py: py + 0.7, pz, rot, range, t: 0, dur: 0.7 });
}

let fan = 0;
const SEATS = [[0.8, 0], [-0.8, 0], [1.45, 0.1], [-1.45, 0.1], [0.75, 0.75], [-0.75, 0.75], [1.5, 0.85], [-1.5, 0.85]]; // across the screen, up
export function spawnDamageNumber(x, y, z, text, color, big = false) {
  // small blows landing together on the same body add up into one figure, or a pack buries you in numbers
  const val = !big && /^-\d+$/.test(text) ? -text : 0;
  if (val) for (const e of store.effects) if (e.kind === 'dmg' && e.val && e.color === color && (e.age || 0) < 0.22 && Math.hypot(e.ax - x, e.az - z) < 0.8) {
    const s = createDamageNumber(`-${e.val += val}`, color); e.sprite.material.map?.dispose(); e.sprite.material.map = s.material.map; s.material.map = null; s.material.dispose();
    e.life = 0.9; return;
  }
  const sprite = createDamageNumber(text, color);
  sprite.scale.multiplyScalar(0.82);
  if (big) sprite.scale.multiplyScalar(1.5); // crits land harder
  // They fan out to either side of the head they rise from, never on your name, and each takes the first seat
  // with no other number in it: two blows landing together used to print one figure over the other.
  const m = ctx.camera?.matrixWorld?.elements, rx = m ? m[0] : 1, rz = m ? m[2] : 0;
  let seat = null, room = -1; fan = (fan + 1) % 2;
  for (let k = 0; k < SEATS.length; k++) {
    const q = SEATS[k ^ fan], X = x + rx * q[0], Y = y + q[1], Z = z + rz * q[0]; let near = 9;
    for (const e of store.effects) if (e.kind === 'dmg') { const p = e.sprite.position, w = (e.sprite.scale.x + sprite.scale.x) * 0.36, h = (e.sprite.scale.y + sprite.scale.y) * 0.36; near = Math.min(near, Math.max(Math.abs((p.x - X) * rx + (p.z - Z) * rz) / w, Math.abs(p.y - Y) / h)); }
    if (near > room) { room = near; seat = q; }
    if (near >= 1) break;
  }
  const side = seat[0];
  sprite.position.set(x + rx * side, y + seat[1], z + rz * side);
  ctx.scene.add(sprite);
  store.effects.push({ kind: 'dmg', sprite, val, color, ax: x, az: z, life: big ? 1.15 : 0.9, vy: big ? 2.6 : 2.2, sx: rx * side * 1.2, sz: rz * side * 1.2 });
}

// #33 (WP-E) acorn pickup sparkle — a handful of tiny gold shards pop outward and
// fade. Reuses the `effects` array/loop pattern (see kind:'spark' below); pickups
// are event-driven (not per-frame), so the small per-pickup allocation here is fine
// — it's the animate() bob/spin tick that has to stay allocation-free (HZ-7).
export function spawnAcornSparkle(x, y, z, golden) {
  const n = golden ? 6 : 4;
  const color = golden ? 0xfff2a0 : 0xffd860;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + Math.random() * 0.5;
    const mesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(golden ? 0.075 : 0.06, 0),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, depthWrite: false }),
    );
    mesh.position.set(x, y, z);
    ctx.scene.add(mesh);
    const speed = golden ? 1.5 : 1.1;
    store.effects.push({
      kind: 'spark', sprite: mesh, life: 0.45, total: 0.45,
      dx: Math.cos(ang) * speed, dz: Math.sin(ang) * speed,
    });
  }
}

// #14 (WP-3B): quest-complete burst — 6 gold shards pop off the player. Copies
// spawnAcornSparkle's golden-tier shape (same effects kind:'spark' pool/loop)
// but kept as its own function so a turn-in doesn't borrow acorn-pickup
// semantics; event-driven (fires once per turn-in), so this small allocation
// is fine — same reasoning as spawnAcornSparkle above (HZ-7 is about the
// per-frame animate() tick, not one-off triggers like this).
export function spawnQuestCompleteBurst(x, y, z) {
  const n = 6;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + Math.random() * 0.5;
    const mesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.085, 0),
      new THREE.MeshBasicMaterial({ color: 0xffd870, transparent: true, opacity: 1, depthWrite: false }),
    );
    mesh.position.set(x, y, z);
    ctx.scene.add(mesh);
    store.effects.push({
      kind: 'spark', sprite: mesh, life: 0.5, total: 0.5,
      dx: Math.cos(ang) * 1.6, dz: Math.sin(ang) * 1.6,
    });
  }
}

// The server's success signal for BOTH turn-in paths (turnInQuest at an NPC/
// board, and completeTalkQuest when a 'talk' quest's target is spoken to) is a
// `{t:'toast', msg:'Quest complete: <name>'}` — see the case 'toast' handler.
// It has a chime of its own (sfx.quest). It shared the level-up's once, and a hand-in
// that also levelled you played the same four notes twice on top of themselves.
export function onQuestComplete(text) {
  ui.toast(`✅ ${text}`, 'toast-quest');
  sfx.quest();
  spawnQuestCompleteBurst(store.me.x, store.me.y + 1.1, store.me.z);
}

// WP-4F: Burrow Dash — a kick of earthy dust behind the launch point, as if the
// squirrel dove into the ground and burst out again. Reuses the 'spark' effects-pool
// shape spawnAcornSparkle already established (outward-drifting, rising, spinning,
// fading meshes animated in main.js's animate() loop) rather than inventing a new
// pooled-effect kind for one ability. Velocity direction follows the SAME forward
// convention movement/attack code uses (sin(rot), cos(rot)) — the dust fans out
// behind `rot` (the dash's direction of travel), not a plain radial burst.
export function spawnDashBurst(x, y, z, rot) {
  const n = 9;
  const back = rot + Math.PI;
  for (let i = 0; i < n; i++) {
    const ang = back + (Math.random() - 0.5) * 1.6; // fan out behind the launch point
    const speed = 1.1 + Math.random() * 1.3;
    const mesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.09 + Math.random() * 0.05, 0),
      new THREE.MeshBasicMaterial({ color: 0x6a4a26, transparent: true, opacity: 1, depthWrite: false }),
    );
    mesh.position.set(x, y + 0.1, z);
    ctx.scene.add(mesh);
    store.effects.push({
      kind: 'spark', sprite: mesh, life: 0.4, total: 0.4,
      dx: Math.sin(ang) * speed, dz: Math.cos(ang) * speed,
    });
  }
}

// MOTION BUILD: the landing puff (motion.js motionHooks.land, installed by main.js). A ring of soft
// dust kicked out along the ground from under the feet, sized by the landing's strength (0..1.3:
// a tap jump ~0.6, a 3 u drop ~1). Same one-shot store.effects idiom as the dash burst, its own
// 'dust' kind so it can spread low and slow down instead of rising and spinning like a spark.
// Event-driven (a touchdown, not a frame), so the small allocation is the same trade as the others.
export function spawnLandDust(x, y, z, strength) {
  if (!ctx) return;
  const k = Math.max(0, Math.min(1.3, strength || 0));
  const n = 4 + Math.round(k * 5);
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + Math.random() * 0.6;
    const speed = (0.9 + Math.random() * 0.8) * (0.6 + 0.6 * k);
    const mesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.07 + Math.random() * 0.04 + 0.04 * k, 0),
      new THREE.MeshBasicMaterial({ color: 0xcdb38c, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    mesh.position.set(x + Math.sin(ang) * 0.25, y + 0.05, z + Math.cos(ang) * 0.25);
    ctx.scene.add(mesh);
    const life = 0.34 + 0.12 * k;
    store.effects.push({ kind: 'dust', sprite: mesh, life, total: life, dx: Math.sin(ang) * speed, dz: Math.cos(ang) * speed });
  }
}

// TOP SQWIRL — the crown handoff. The outgoing holder's gold acorn does not simply vanish (a
// badge that pops out of existence reads as a rendering glitch, not as a title changing hands);
// it BREAKS UP into a handful of leaves that lift, tumble and fall. Autumn leaves rather than
// gold sparks because that is this world's vocabulary for "a thing came off the tree" — the
// ambient bed already plays a `leaf` rustle, and props.js's canopies are built from the same
// browns and greens these flakes are tinted with.
//
// Built on the pooled store.effects idiom every other one-shot here uses (main.js's animate loop
// owns the 'crownleaf' kind: drift, gravity, tumble, fade) rather than a bespoke animation, so it
// is disposed by the same code path that disposes sparks and pings, and cannot leak a mesh if the
// zone changes mid-flight.
const CROWN_LEAF_TINTS = [0xd8a52c, 0xc0702e, 0x8fa63a, 0xe0be55];
export function spawnCrownLeaves(x, y, z) {
  if (!ctx) return;
  for (let i = 0; i < 11; i++) {
    const ang = Math.random() * Math.PI * 2;
    const speed = 0.5 + Math.random() * 1.0;
    // A flattened box: a leaf at play distance is an oriented FLAKE, and a flake is the cheapest
    // shape that still tumbles convincingly (an octahedron reads as a spark, and a plane
    // disappears edge-on every half turn).
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.15, 0.022, 0.1),
      new THREE.MeshBasicMaterial({
        color: CROWN_LEAF_TINTS[i % CROWN_LEAF_TINTS.length],
        transparent: true, opacity: 1, depthWrite: false, side: THREE.DoubleSide,
      }),
    );
    mesh.position.set(x + (Math.random() - 0.5) * 0.3, y + (Math.random() - 0.5) * 0.3, z + (Math.random() - 0.5) * 0.3);
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    ctx.scene.add(mesh);
    store.effects.push({
      kind: 'crownleaf', sprite: mesh, life: 1.5, total: 1.5,
      dx: Math.sin(ang) * speed, dz: Math.cos(ang) * speed,
      dy: 0.9 + Math.random() * 0.5,       // the initial lift, before gravity takes it back down
      spin: 1.6 + Math.random() * 2.6,
    });
  }
}

// THE TREE CALLING — the membrane's first unfurl. When a squirrel becomes a tree squirrel the
// transformation IS the first glide, and the moment the wings open for the very first time a
// small burst of DOWN comes off them: soft cream and fawn tufts that lift, drift and settle, the
// fur a young glider sheds. Built on the 'crownleaf' kind (lift, gravity, decaying drift, tumble,
// hold-then-fade) rather than a new effect kind, so main.js disposes it on the same path. Small
// rounded tufts rather than flat flakes, because down is fluff, not leaves. One-shot, once per
// character, so the allocation is the same trade every other burst in this file makes.
const DOWN_TINTS = [0xf4ead8, 0xe8d6b8, 0xfaf4ea, 0xd9c09a];
export function spawnDownBurst(x, y, z) {
  if (!ctx) return;
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const speed = 0.7 + Math.random() * 0.9;
    const mesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.05 + Math.random() * 0.035, 0),
      new THREE.MeshBasicMaterial({ color: DOWN_TINTS[i % DOWN_TINTS.length], transparent: true, opacity: 1, depthWrite: false }),
    );
    mesh.scale.set(1, 0.7, 1.25); // a tuft, not a bead
    mesh.position.set(x + Math.sin(ang) * 0.35, y + (Math.random() - 0.5) * 0.2, z + Math.cos(ang) * 0.35);
    ctx.scene.add(mesh);
    store.effects.push({
      kind: 'crownleaf', sprite: mesh, life: 1.7, total: 1.7,
      dx: Math.sin(ang) * speed, dz: Math.cos(ang) * speed,
      dy: 1.1 + Math.random() * 0.6,      // puffed up off the wings, then gravity brings it down
      spin: 0.8 + Math.random() * 1.4,
    });
  }
}

// W-E2 — click ping: a small, quick, cool-white ring on the ground where a click/tap
// resolved to nothing targetable. Deliberately quieter than omens.js's mark (which is the
// loud red "something is about to hit you" ring): this only has to say "your click
// registered, there was nothing there", so a miss is never silently indistinguishable
// from a dropped input. main.js's effect loop drives the 'ping' kind.
export function spawnClickPing(x, z) {
  if (!ctx) return;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.2, 0.3, 24),
    new THREE.MeshBasicMaterial({ color: 0xcfe6ff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(x, entityY(x, z) + 0.06, z);
  ctx.scene.add(ring);
  store.effects.push({ kind: 'ping', sprite: ring, life: 0.34, total: 0.34 });
}

// W10-B/E8 — a shadow-pass: a big soft dark blob glides across the ground as Skyreaver's
// shadow crosses overhead. Pure scene-dressing (dread by silhouette) — no damage, no gameplay.
// It slides through the player's area along `dir` over `ms`, fading in as it approaches and out
// as it leaves. main.js's effect loop advances + fades the 'shadow' kind.
export function spawnShadowPass(dir, ms) {
  if (!ctx) return;
  const life = ms / 1000;
  const cx = store.me?.x ?? 0, cz = store.me?.z ?? 0, cy = store.me?.y ?? 0;
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(9, 40),
    new THREE.MeshBasicMaterial({ color: 0x070910, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }),
  );
  disc.rotation.x = -Math.PI / 2;
  const dx = Math.sin(dir), dz = Math.cos(dir), span = 36;
  disc.position.set(cx - dx * span / 2, cy + 0.14, cz - dz * span / 2);
  ctx.scene.add(disc);
  store.effects.push({ kind: 'shadow', sprite: disc, life, total: life, dx: (dx * span) / life, dz: (dz * span) / life });
}

// Player carvings on the Great Oak: short text plaques fanned across its south
// face. Refreshed on zone load and whenever a new carving is broadcast.
let carvingSprites = [];
export function makeCarvingSprite(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 44;
  const c = canvas.getContext('2d');
  c.font = 'bold 24px Trebuchet MS, sans-serif';
  c.textAlign = 'center';
  c.lineWidth = 5;
  c.strokeStyle = 'rgba(36,22,10,0.95)';
  c.strokeText(text, 128, 30);
  c.fillStyle = '#e8cf9c';
  c.fillText(text, 128, 30);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  const w = Math.min(5, 1.4 + text.length * 0.16);
  sp.scale.set(w, w * (44 / 256), 1);
  return sp;
}
export function clearCarvings() {
  for (const s of carvingSprites) ctx.scene.remove(s);
  carvingSprites = [];
}
export function spawnCarvings(list) {
  clearCarvings();
  const t = store.dungeon?.pois?.trunk;
  if (!t || !list || !list.length) return;
  const tw = tileToWorld(t.cx, t.cy);
  const baseX = tw.x - TILE / 2;
  const baseZ = tw.z - TILE / 2;
  const r = t.r * TILE * 1.06;
  const recent = list.slice(-12);
  recent.forEach((c, i) => {
    const a = Math.PI / 2 + (i - (recent.length - 1) / 2) * 0.32; // fan across the south face
    const sp = makeCarvingSprite(c.text);
    sp.position.set(baseX + Math.cos(a) * r, 1.4 + (i % 4) * 0.95, baseZ + Math.sin(a) * r);
    ctx.scene.add(sp);
    carvingSprites.push(sp);
  });
}
