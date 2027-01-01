// DOS-2c: the KEY every per-IP anti-abuse window buckets on (connection cap, join-attempt
// window, new-account cap, /admin throttle).
//
// IPv4 is scarce, so one address is a meaningful unit of identity and keys on itself.
// IPv6 is NOT: the smallest block an ISP hands a single customer is a /64, and every one of
// the 2^64 addresses inside it is free to mint from the same machine. Keying those windows on
// the full 128-bit address therefore made MAX_CONN_PER_IP (and every sibling window) a no-op
// for any IPv6 client — 12 connections per address, unlimited addresses, one customer. Folding
// to the /64 makes one customer one bucket again, exactly like one IPv4 address.
//
// Deliberately NOT used for the ban list: game.js records the EXACT address it saw
// (BANNED_IPS), so banning one griefer never blackholes a stranger's whole /64.

// Expand an IPv6 literal to its 8 zero-padded hextets, or null if it isn't parseable as one.
function expandV6(addr) {
  let s = addr;
  // an embedded IPv4 tail (2001:db8::192.0.2.1) is two hextets in disguise
  const m = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (m) {
    const o = m[2].split('.').map(Number);
    if (o.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      s = `${m[1]}${(((o[0] << 8) | o[1]) >>> 0).toString(16)}:${(((o[2] << 8) | o[3]) >>> 0).toString(16)}`;
    }
  }
  const halves = s.split('::');
  if (halves.length > 2) return null; // '::' may appear at most once
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  let groups;
  if (halves.length === 1) {
    if (head.length !== 8) return null;
    groups = head;
  } else {
    const fill = 8 - head.length - tail.length;
    if (fill < 0) return null;
    groups = [...head, ...Array(fill).fill('0'), ...tail];
  }
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups.map((g) => g.toLowerCase().padStart(4, '0'));
}

export function ipBucket(ip) {
  // strip a [bracketed] literal and any %eth0-style zone id before parsing
  const a = String(ip || '').replace(/^\[/, '').replace(/\]$/, '').replace(/%.*$/, '');
  if (!a) return 'unknown';
  // ::ffff:1.2.3.4 is an IPv4 address wearing a v6 coat — bucket it as the IPv4 it is
  const mapped = a.replace(/^::ffff:/i, '');
  if (!a.includes(':') || /^::ffff:/i.test(a)) return mapped;
  const groups = expandV6(a);
  if (!groups) return a; // unparseable — fall back to the literal (never widen by accident)
  return `${groups.slice(0, 4).join(':')}::/64`;
}
