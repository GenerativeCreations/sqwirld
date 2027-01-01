const DRILLS = {
  move: 'Walk each way', look: 'Look around', dummy: 'Bonk the dummy', block: 'Block a bite', equip: 'Wear your find',
  jump: 'Jump', perch: 'Climb to the perch', emote: 'Wave hello', sell: 'Sell to Tansy', chest: 'Open the chest', stash: 'Stash something',
  board: 'Take a job', ability: 'Use an ability', lock: 'Lock on to a mouse', sprint: 'Sprint', leap: 'Leap', chat: 'Say something',
  bag: 'Open your bag', hollow: 'Open a tree hollow', lookout: 'Reach the lookout', treeleap: 'Leap from tree to tree',
};
// Who to see about each thing the Larder keeps, for its empty jar. test/goalwords.mjs holds every one to what that creature drops.
export const MAT_FROM = {
  scrap: { words: 'from rats and mice', types: ['rat', 'fieldmouse'] }, fiber: { words: 'from spiders', types: ['spider', 'spiderling'] },
  sapGlob: { words: 'from rootlings', types: ['rootling'] }, shinyButton: { words: 'from dusk bats', types: ['bat'] },
};
const NPCS = { oldburr: 'Old Burr' };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// a boss is SHOUTED on its own name plate; in a quest line it is only a name
const quiet = (s) => (s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase()).replace(/ (The|Of) /g, (c) => c.toLowerCase()) : s);

// The words alone, or '' where there are none.
export function goalWords(quest, names = {}) {
  const g = (quest && quest.goal) || {}, kind = (quest && quest.kind) || g.kind;
  const person = (k) => (k ? NPCS[k] || cap(String(k)) : '');
  if (kind === 'drill' || kind === 'coach') return DRILLS[g.sig] || '';
  if (kind === 'kill') { const n = g.type && names.enemy ? names.enemy(g.type) : ''; return n && n !== g.type ? quiet(n) : ''; }
  if (kind === 'gather') return (g.base && names.item && names.item(g.base)) || '';
  if (kind === 'talk') return g.npc ? `Speak with ${person(g.npc)}` : '';
  if (kind === 'deliver') return g.npc ? `Take the parcel to ${person(g.npc)}` : 'Deliver the parcel';
  if (kind === 'deliverzone') { const z = g.zone && names.zone && names.zone(g.zone); return z ? `Reach ${z.replace(/^The /, 'the ')}` : ''; }
  return '';
}
// The whole line: "Field Mouse 0/2", "Block a bite", or the bare number as before.
export function goalLine(quest, names) {
  const words = goalWords(quest, names), need = Number(quest.need) || 1, count = `${quest.n}/${quest.need}`;
  const kind = quest.kind || quest.goal?.kind;
  if (!words) return count;
  return need > 1 || kind === 'kill' || kind === 'gather' ? `${words} ${count}` : words;
}
