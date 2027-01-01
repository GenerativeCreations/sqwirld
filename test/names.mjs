// Unit test for the name moderation filter.
import { checkName } from '../server/namefilter.js';

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + msg); if (!cond) failed++; };

// legit squirrel names pass — including the classic false-positive collisions
for (const n of ['Nutkin', 'Hazel', 'Sir Bushytail', "O'Acorn", 'Spicy', 'Raccoon', 'Peacock', 'Dickens', 'Grass', 'Modest']) {
  ok(checkName(n).ok, `allows "${n}"`);
}
// obvious bad names + evasions are blocked
for (const n of ['fuck', 'Sh1t', 'b!tch', 'a$$hole', 'f.u.c.k', 'fuuuck', 'F U C K', 'p3do', 'ni99a']) {
  ok(!checkName(n).ok, `blocks "${n}"`);
}
// reserved / impersonation
ok(!checkName('Admin').ok, 'blocks reserved "Admin"');
ok(!checkName('admin123').ok, 'blocks "admin123" (digits stripped → admin)');

console.log(failed ? `\nNAMES FAIL (${failed})` : '\nNAMES PASS');
process.exit(failed ? 1 : 0);
