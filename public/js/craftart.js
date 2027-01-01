// THE WORK OF EACH TRADE, drawn: what stands on the bench while it is being done. Flat shapes with one light (upper left)
// and one dark outline, like the rest of the painted icons; static markup, no image files.
const O = '#2a180c', wrap = (inner) => `<svg viewBox="0 0 120 96" aria-hidden="true"><g stroke="${O}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round">${inner}</g></svg>`;
const berry = (x, y, r, a, b) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${a}"/><path d="M${x - r * 0.5} ${y - r * 0.15}a${r * 0.55} ${r * 0.55} 0 0 1 ${r * 0.5}-${r * 0.45}" fill="none" stroke="${b}" stroke-width="2"/>`;
const leaf = (x, y, turn, c) => `<path transform="translate(${x} ${y}) rotate(${turn})" d="M0 0C6-9 17-9 23 0 17 8 6 8 0 0Z" fill="${c}"/>`;
export const CRAFT_SCENE = {
  // a full basket
  forage: wrap(`<path d="M27 46C27 4 93 4 93 46" fill="none" stroke-width="8"/><path d="M27 46C27 4 93 4 93 46" fill="none" stroke="#b98a4a" stroke-width="4"/>
    ${leaf(20, 40, -28, '#6f9c3a')}${leaf(80, 34, 14, '#83b247')}
    ${berry(38, 41, 10, '#c8352f', '#ff9c86')}${berry(82, 42, 10, '#e58f2b', '#ffd98c')}${berry(66, 36, 11, '#4b56b8', '#a9b4ff')}
    <path d="M44 42c-2-15 23-17 23 0Z" fill="#c43c3c"/><path d="M50 42h11v8H50Z" fill="#f5e8cf"/><circle cx="51" cy="35" r="1.8" fill="#fff4e0" stroke="none"/><circle cx="58" cy="32" r="2.2" fill="#fff4e0" stroke="none"/>
    <path d="M18 47h84l-9 38a5 5 0 0 1-5 4H32a5 5 0 0 1-5-4Z" fill="#a9763a"/>
    <path d="M22 60h76M25 73h70" fill="none" stroke="#7a5124"/><path d="M36 49l4 38M50 49l2 38M70 49l-2 38M84 49l-4 38" fill="none" stroke="#7a5124"/>
    <path d="M15 43h90v9H15Z" fill="#c99652"/><path d="M19 45.600h80" fill="none" stroke="#eac387" stroke-width="2"/>`),
  // a tail charm half made: a brass ring with a button and feathers, the pliers beside it
  tinker: wrap(`<path d="M7 74h106v15H7Z" fill="#9a6b3a"/><path d="M11 77.500h97" fill="none" stroke="#c99a5e" stroke-width="2"/>
    <path d="M41 14C41 3 57 3 57 14" fill="none" stroke="#b98a2e" stroke-width="4"/>
    <path d="M36 44c-8 9-11 18-8 28 9-5 13-14 13-26Z" fill="#e8e2d2"/><path d="M62 44c8 9 11 18 8 28-9-5-13-14-13-26Z" fill="#d9705a"/><path d="M49 48c-6 9-6 17 0 25 6-8 6-16 0-25Z" fill="#6fae9c"/>
    <path d="M33 52l-3 14M65 52l3 14M49 55v13" fill="none" stroke-width="1.500"/>
    <circle cx="49" cy="33" r="19" fill="#e3b23c"/><circle cx="49" cy="33" r="12.500" fill="#4d8fae"/><path d="M34 26a17 17 0 0 1 11-9" fill="none" stroke="#ffe7a0" stroke-width="2.600"/>
    <circle cx="45" cy="30" r="1.900" fill="${O}" stroke="none"/><circle cx="53" cy="30" r="1.900" fill="${O}" stroke="none"/><circle cx="45" cy="37" r="1.900" fill="${O}" stroke="none"/><circle cx="53" cy="37" r="1.900" fill="${O}" stroke="none"/>
    <path d="M84 73c-3-12-3-20 5-29l5 3c-5 8-4 16 0 26Z" fill="#b8483a"/><path d="M104 73c3-12 3-20-5-29l-5 3c5 8 4 16 0 26Z" fill="#c95a48"/><path d="M88 46c-4-9-3-17 3-23l3 9 3-9c6 6 7 14 3 23Z" fill="#aeb9c4"/><circle cx="94" cy="44" r="4" fill="#dfe6ec"/>`),
  // the anvil, a hot blade across it, the hammer coming down
  nutsmith: wrap(`<path d="M36 89c0-9 5-10 10-13h28c5 3 10 4 10 13Z" fill="#6b4a2c"/><path d="M50 60h20l3 17H47Z" fill="#59616b"/>
    <path d="M12 44h26v-6h56v10c-9 1-14 6-17 14H45C40 55 26 54 12 44Z" fill="#7d8794"/><path d="M41 41.500h50" fill="none" stroke="#c3ccd6" stroke-width="2.200"/>
    <path d="M30 37l52-8 14 3-13 5-51 5Z" fill="#ff8a2c"/><path d="M38 37.500l44-6" fill="none" stroke="#ffe08a" stroke-width="2.400"/>
    <path d="M69 25l26-20 5 6-25 20Z" fill="#a9743c"/><path d="M58 14l17 21-10 8-17-21Z" fill="#aab4bf"/><path d="M59.500 17.500l12 15" fill="none" stroke="#e6ecf1" stroke-width="2.200"/>
    <path d="M44 27l-9-7M41 33l-13-4M52 20l-3-10" fill="none" stroke="#ffcf5a" stroke-width="3"/><circle cx="29" cy="15" r="2" fill="#ffcf5a" stroke="none"/><circle cx="20" cy="27" r="1.700" fill="#ffcf5a" stroke="none"/>`),
};
