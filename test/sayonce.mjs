import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = process.env.SRC || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
let bad = 0, good = 0;
const ok = (c, m) => { if (c) good++; else { bad++; console.log('  ✗ FAIL:', m); } };
const between = (s, a, b) => {
  const i = s.indexOf(a), j = s.indexOf(b, i + a.length);
  if (i < 0 || j < 0) throw new Error(`sayonce: cannot find the screen between "${a}" and "${b}"`);
  return s.slice(i, j);
};
const words = (html) => html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

const html = read('index.html'), ui = read('js/ui.js'), title = read('js/title.js');
const front = words(between(html, '<div id="title-screen"', '<div id="hud">'));
const always = front.slice(0, front.indexOf('id="mode-select"'));        // over every title screen
const chooser = words(between(html, '<div id="mode-select">', '<button id="lost-pass"'));
const create = words(between(html, '<div id="creator">', '<div id="maker"')) + words(between(title, "if (mode === 'new')", '} else'));
const win = (from, to) => words(between(ui, from, to));

const SCREENS = [
  ['title, make a sqwirl', always + create, { 'there is no email': /no email/gi, 'what is saved': /\bsaved?s?\b|to keep\b/gi, 'no sign-up': /sign-up/gi }],
  ['title, chooser', always + chooser, { 'there is no email or sign-up': /no email|sign-up/gi, 'what is saved': /is saved/gi }],
  ['save this sqwirl', win('w.innerHTML = windowHeader(\'SAVE THIS SQWIRL\'', '// .value rather than'), { 'why save': /to keep\b|keeps your/gi }],
  ['leave the game', win('function renderLeaveConfirm', "body.querySelector('#leave-claim')"), { 'how to save': /save (it|this|your)/gi }],
  ['bestiary', win("windowHeader('BESTIARY'", 'body.innerHTML = html'), { 'fell more to learn more': /fell more|to learn its/gi, 'how many are left': /still out there|found</gi }],
  ['top sqwirls', win("windowHeader('TOP SQWIRLS'", 'wireClose(w)'), { 'nobody has the place': /unclaimed|nobody yet/gi }],
  ['mirror', win("windowHeader('PREENING MIRROR'", 'wireClose(w)'), { 'the price': /msg\.cost\}/g }],
  ['carve a mark', win("windowHeader('CARVE A MARK'", 'wireClose(w)'), { 'the price': /msg\.cost\}/g }],
  ['settings', win('<h4>View and help</h4>', '</section></div>'), { 'the view eases back': /eases? (back|the camera back)|settles back/gi, 'the ? key': /\(\?\)|<b>\?<\/b>/g }],
];
for (const [name, text, facts] of SCREENS) {
  for (const [fact, re] of Object.entries(facts)) {
    const n = (text.match(re) || []).length;
    ok(n >= 1, `${name}: "${fact}" is not told at all, so this check is looking at the wrong words`);
    ok(n <= 1, `${name}: "${fact}" is told ${n} times (${(text.match(re) || []).join(' / ')})`);
  }
}
console.log(bad ? `SAYONCE FAIL (${bad})` : `SAYONCE PASS (${good} checks)`);
process.exit(bad ? 1 : 0);
