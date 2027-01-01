import { register } from 'node:module';
import fs from 'node:fs';
register('./_threehook.mjs', import.meta.url);
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
// The portal labels are canvas sprites; Node has no canvas, so a do-nothing 2D context stands in
// (the other headless builds drop the exits instead, but a signpost's names ARE the exits).
const ctx2d = new Proxy({}, { get: (t, k) => (k === 'measureText' ? () => ({ width: 40 }) : (k in t ? t[k] : () => {})), set: (t, k, v) => { t[k] = v; return true; } });
globalThis.document = globalThis.document || { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d, style: {} }) };

const THREE = await import('../public/vendor/three/three.module.js');
const world = await import('../public/js/world.js');
const D = await import('../shared/dungeon.js');
for (const f of fs.readdirSync('shared/levels')) {
  if (f.endsWith('.json') && f !== 'index.json') D.registerBakedLevel(f.slice(0, -5), JSON.parse(fs.readFileSync(`shared/levels/${f}`, 'utf8')));
}
const SEED = 810502026;

let failed = 0, passed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (cond) passed++; else failed++; };

console.log('the names come from the zone graph');
{
  const fh = D.generateZone('firsthollow', SEED);
  const sign = (fh.props || []).find((p) => p.kind === 'sign');
  ok(!!sign, `the First Hollow has a signpost (${sign && [sign.tx, sign.ty]})`);
  const ex = fh.exits[0];
  ok(!!sign && Math.max(Math.abs(sign.tx - ex.tx), Math.abs(sign.ty - ex.ty)) <= 2 && D.isFloor(fh, sign.tx, sign.ty), '…on open floor, two tiles short of the door out');
  ok(JSON.stringify(D.signpostNames(fh, sign)) === JSON.stringify([D.ZONE_DEFS.drey.name]), `…and it names where that door goes: ${sign && D.signpostNames(fh, sign).join(', ')}`);
  ok(!!sign && Math.abs(Math.cos(sign.rot) * (ex.tx - sign.tx) - Math.sin(sign.rot) * (ex.ty - sign.ty)) > 0.9 * Math.hypot(ex.tx - sign.tx, ex.ty - sign.ty), '…with its arm turned toward the door');
  const meadow = D.generateZone('meadow', SEED);
  const names = D.signpostNames(meadow, { kind: 'lmBeacon' });
  const want = [...new Set(meadow.exits.map((e) => D.ZONE_DEFS[e.to]?.name).filter(Boolean))];
  ok(names.length >= 2 && JSON.stringify(names) === JSON.stringify(want), `the Meadow's waymark names every place its doors lead: ${names.join(', ')}`);
  ok(D.signpostNames(meadow, { points: ['nowhere', 'glade'] }).join() === D.ZONE_DEFS.glade.name, 'an authored `points` list wins, and a name that is not a zone is dropped');
}

console.log('every signpost in the game is one the pointer can read');
{
  let total = 0;
  const where = [];
  for (const id of Object.keys(D.ZONE_DEFS)) {
    let d;
    try { d = D.generateZone(id, SEED); } catch { continue; }
    const authored = (d.props || []).filter((p) => D.SIGNPOST_KINDS.has(p.kind)).length;
    const decor = await import('../public/js/decor.js');
    const dressed = (decor.extractDressing ? decor.extractDressing(d, id, {}) : []).filter((r) => D.SIGNPOST_KINDS.has(r.kind)).length;
    if (!authored && !dressed) continue;
    const built = world.buildZoneMeshes({ ...d, exits: d.exits }, id, new THREE.Scene());
    const posts = built.signposts || [];
    total += posts.length;
    where.push(`${id} ${posts.length}`);
    ok(posts.length === authored + dressed && posts.every((s) => s.names.length > 0 && s.box && !s.box.isEmpty() && s.box.containsPoint(new THREE.Vector3(s.x, s.y + 1, s.z))),
      `${id}: all ${authored + dressed} of its signposts carry a box around the post and the names it points to (${posts.map((s) => s.names.join(' / ')).join('; ')})`);
  }
  ok(total >= 2 && where.some((w) => w.startsWith('firsthollow')) && where.some((w) => w.startsWith('meadow')), `found ${total} signposts (${where.join(', ')}), the First Hollow's and the Meadow's among them`);
}

console.log('the client shows them on hover and on tap');
{
  const main = fs.readFileSync('public/js/main.js', 'utf8');
  const hud = fs.readFileSync('public/js/hud.js', 'utf8');
  const html = fs.readFileSync('public/index.html', 'utf8');
  ok(/const sign = hit \? null : signpostAt\(e\.clientX, e\.clientY\);\s*if \(sign\) hud\.showSignTip\(sign\.names, e\.clientX, e\.clientY\);/.test(main), 'desktop: the world-hover handler shows the card over a signpost (an enemy under the pointer wins)');
  ok(/if \(touch\) \{\s*const sign = signpostAt\(clientX, clientY\);\s*if \(sign\) \{ hud\.showSignTipTimed\(sign\.names, clientX, clientY\); return true; \}/.test(main), 'touch: a tap on a signpost shows the card for a few seconds, and is not a miss');
  ok(/store\.zoneMeshes && store\.zoneMeshes\.signposts/.test(main) && /export function showSignTip/.test(hud) && /<div id="sign-tip"><\/div>/.test(html), 'it reads the built zone\'s signposts and shows them in #sign-tip');
  ok(!/[—]/.test(hud.slice(hud.indexOf('export function showSignTip'), hud.indexOf('export function hideSignTip'))), 'the card carries no em dash');
}

console.log(failed ? `\nSIGNPOSTS FAIL (${failed} failed, ${passed} passed)` : `\nSIGNPOSTS PASS (${passed})`);
process.exit(failed ? 1 : 0);
