// B8 restore drill — the export→restore ROUND TRIP for the custom-content stores + uploaded item
// icons that were the offsite-backup gap. Seeds a DATA_DIR with custom items / materials / assets /
// a custom NPC (embedded in a level draft) / a real icon PNG, builds an export via the REAL
// persistence.exportAll(), runs the REAL scripts/restore-export.mjs into a fresh DATA_DIR as a
// subprocess, and asserts every store — and the icon BYTES — come back byte-identical. Also drills
// the script's safety rails (clobber refusal, --force, malformed export). Node built-ins only.
// Run: node test/exportrestore.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SRC_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'exprt-src-'));
process.env.DATA_DIR = SRC_DIR; // persistence.js captures DATA_DIR at import — set before importing

const persistence = await import('../server/persistence.js');
const RESTORE = fileURLToPath(new URL('../scripts/restore-export.mjs', import.meta.url));

let failures = 0;
const ok = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); failures++; } else { console.log(`  ✓ ${msg}`); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// A genuine 1×1 PNG (67 bytes) — proves binary icon bytes survive the base64 JSON hop intact.
const ICON_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

// --- seed the source volume with every store the export must now cover -----------------------
const CHARS = [{ name: 'Acorna', passHash: 'ph', salt: 'sa', resumeHash: 'SECRET-resume', resetCodeHash: 'SECRET-reset' }];
const DEVS = ['Owner'];
// Custom NPC lives INSIDE a level-draft POI (pois.npcs[key].custom) — proving NPC coverage rides
// the levels export, not a separate store.
const LEVEL = { id: 'testzone', gen: 'custom', pois: { npcs: { villager1: { tx: 5, ty: 5, custom: { name: 'Nutkin', title: 'Villager', idle: 'A fine day for acorns!', look: { fur: 2 } } } } } };
const ITEMS = { items: [{ id: 'custom-1', slot: 'weapon', name: 'Test Blade', tier: 2, dmg: 12, spd: 1, iconV: 1 }] };
const MATERIALS = { floor: [{ id: 'mf1', hex: '#aabbcc' }], struct: [{ id: 'ms1', hex: '#ddeeff' }] };
const ASSETS = { assets: [{ id: 'a1', key: 'rock', name: 'Mossy Rock', spec: { kind: 'box' } }] };

fs.writeFileSync(path.join(SRC_DIR, 'characters.json'), JSON.stringify(CHARS));
fs.writeFileSync(path.join(SRC_DIR, 'devs.json'), JSON.stringify(DEVS));
fs.mkdirSync(path.join(SRC_DIR, 'levels'), { recursive: true });
fs.writeFileSync(path.join(SRC_DIR, 'levels', 'testzone.json'), JSON.stringify(LEVEL));
fs.writeFileSync(path.join(SRC_DIR, 'items.json'), JSON.stringify(ITEMS));
fs.writeFileSync(path.join(SRC_DIR, 'materials.json'), JSON.stringify(MATERIALS));
fs.writeFileSync(path.join(SRC_DIR, 'assets.json'), JSON.stringify(ASSETS));
fs.mkdirSync(path.join(SRC_DIR, 'itemicons'), { recursive: true });
fs.writeFileSync(path.join(SRC_DIR, 'itemicons', 'custom-1.png'), ICON_PNG);

// --- 1) exportAll() captures everything --------------------------------------------------------
const exp = persistence.exportAll();
ok(eq(exp.items, ITEMS), 'exportAll captures items.json verbatim ({items:[…]})');
ok(eq(exp.materials, MATERIALS), 'exportAll captures materials.json verbatim ({floor,struct})');
ok(eq(exp.assets, ASSETS), 'exportAll captures assets.json verbatim ({assets:[…]})');
ok(exp.itemicons && exp.itemicons['custom-1'] === ICON_PNG.toString('base64'), 'exportAll base64-encodes the icon PNG under its item id');
ok(exp.levels && exp.levels.testzone && exp.levels.testzone.pois.npcs.villager1.custom.name === 'Nutkin', 'exportAll carries the custom NPC embedded in the level draft (NPC coverage via levels)');
const exChar = exp.characters.find((c) => c.name === 'Acorna');
ok(exChar && !('resumeHash' in exChar) && !('resetCodeHash' in exChar), 'exportAll still strips resumeHash + resetCodeHash from characters');
ok(exChar && exChar.passHash === 'ph' && exChar.salt === 'sa', 'exportAll keeps passHash + salt (login continuity preserved)');

// --- 2) restore into a FRESH volume via the real script, then compare byte-for-byte ------------
const EXPORT_JSON = path.join(SRC_DIR, 'export.json');
fs.writeFileSync(EXPORT_JSON, JSON.stringify(exp));
const DST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'exprt-dst-'));
execFileSync(process.execPath, [RESTORE, EXPORT_JSON, DST_DIR], { stdio: 'pipe' });

const rd = (rel) => JSON.parse(fs.readFileSync(path.join(DST_DIR, rel), 'utf8'));
ok(eq(rd('items.json'), ITEMS), 'restore writes items.json to the exact boot path, content identical');
ok(eq(rd('materials.json'), MATERIALS), 'restore writes materials.json identical');
ok(eq(rd('assets.json'), ASSETS), 'restore writes assets.json identical');
ok(eq(rd('levels/testzone.json'), LEVEL), 'restore writes levels/testzone.json identical (custom NPC intact)');
const restoredIcon = fs.readFileSync(path.join(DST_DIR, 'itemicons', 'custom-1.png'));
ok(restoredIcon.equals(ICON_PNG), 'restore decodes the icon back to itemicons/custom-1.png — BYTES identical to the original PNG');
const rChar = rd('characters.json').find((c) => c.name === 'Acorna');
ok(rChar && !('resumeHash' in rChar) && !('resetCodeHash' in rChar), 'restored characters.json carries no leaked secrets');

// --- 2b) a restored volume re-loads consistently through the boot loaders ----------------------
process.env.DATA_DIR = DST_DIR;
// Fresh module instance bound to the restored DATA_DIR (query-string busts the ESM cache).
const p2 = await import('../server/persistence.js?restored=1');
ok(eq(p2.loadCustomItems(), ITEMS.items), 'loadCustomItems() reads the restored items.json (boot-loader path matches)');
ok(eq(p2.loadCustomAssets(), ASSETS.assets), 'loadCustomAssets() reads the restored assets.json');
const rm = p2.loadCustomMaterials();
ok(eq(rm.floor, MATERIALS.floor) && eq(rm.struct, MATERIALS.struct), 'loadCustomMaterials() reads the restored materials.json');
ok(p2.readItemIcon('custom-1') && p2.readItemIcon('custom-1').equals(ICON_PNG), 'readItemIcon() serves the restored icon bytes');
process.env.DATA_DIR = SRC_DIR;

// --- 3) safety: refuse to clobber a non-empty live store without --force -----------------------
let clobberRefused = false;
try { execFileSync(process.execPath, [RESTORE, EXPORT_JSON, DST_DIR], { stdio: 'pipe' }); }
catch { clobberRefused = true; }
ok(clobberRefused, 'restore REFUSES to overwrite a non-empty live volume without --force (non-zero exit)');
// …and --force lets it through.
let forced = true;
try { execFileSync(process.execPath, [RESTORE, EXPORT_JSON, DST_DIR, '--force'], { stdio: 'pipe' }); }
catch { forced = false; }
ok(forced, 'restore with --force overwrites the non-empty volume (exit 0)');

// --- 4) safety: a malformed export exits non-zero ----------------------------------------------
const BAD1 = path.join(SRC_DIR, 'bad-shape.json');
fs.writeFileSync(BAD1, JSON.stringify({ nope: 1 }));
let badShapeRejected = false;
try { execFileSync(process.execPath, [RESTORE, BAD1, fs.mkdtempSync(path.join(os.tmpdir(), 'exprt-bad-'))], { stdio: 'pipe' }); }
catch { badShapeRejected = true; }
ok(badShapeRejected, 'restore rejects an export missing the core shape (no .characters) with a non-zero exit');

const BAD2 = path.join(SRC_DIR, 'bad-icons.json');
fs.writeFileSync(BAD2, JSON.stringify({ characters: [], itemicons: ['not', 'an', 'object'] }));
let badIconsRejected = false;
try { execFileSync(process.execPath, [RESTORE, BAD2, fs.mkdtempSync(path.join(os.tmpdir(), 'exprt-bad2-'))], { stdio: 'pipe' }); }
catch { badIconsRejected = true; }
ok(badIconsRejected, 'restore rejects a malformed .itemicons (not an { id: base64 } object) with a non-zero exit');

console.log(`\n${failures === 0 ? 'EXPORT/RESTORE PASS' : 'EXPORT/RESTORE FAIL'} (${failures} failing)`);
process.exit(failures === 0 ? 0 : 1);
