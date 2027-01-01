
// ===========================================================================
// PASTORAL — the open field: flute and guitar, the brightest family in the game.
// ===========================================================================

const CLOVER = {
  id: 'pastoral-clover', name: 'Clover Hop', key: 'G major', bpm: 120, beats: 4, spb: 4, swing8: 0.18,
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    bVoice: ['kalimba', 'ocarina', 'musicbox'],
    answer: ['kalimba', 'musicbox'],
    aComp: ['strum', 'tresillo'],
    shaker: ['..h...h...h...h.', '..h...h...h.h.h.'],
    graces: [true, false],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.5,
      chords: 'G | D7sus4',
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.55, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.7 } },
    { tag: 'A', bars: 8, dyn: 0.68,
      chords: 'G | Em7 | C | D7 | G | E7 | Am7 D7 | G',
      mel: { inst: '$lead', vel: 0.85, graces: '$graces', notes:
        'B4/2 D5/2 g:F#5 G5/6 F#5/2 E5/4 | D5/4 B4/2 A4/2 G4/8 | C5/2 E5/2 g:G5 A5/6 G5/2 E5/4 | D5/4 C5/2 B4/2 A4/8 |'
        + ' B4/2 D5/2 g:F#5 G5/6 F#5/2 E5/4 | D5/4 B4/2 G#4/2 B4/8 | E5/2 D5/2 C5/2 A4/2 C5/2 B4/2 A4/2 F#4/2 | G4/8 r/8' },
      comp: { inst: 'guitar', pattern: '$aComp', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.8 },
      perc: '$shaker', percVel: 0.85 },
    { tag: 'A2', bars: 8, dyn: 0.76,
      chords: 'G | Em7 | C | D7 | G | E7 | Am7 D7 | G',
      mel: { inst: '$lead', vel: 0.85, graces: '$graces', notes:
        'B4/2 D5/2 g:F#5 G5/6 F#5/2 E5/4 | D5/4 B4/2 A4/2 G4/8 | C5/2 E5/2 g:G5 A5/6 G5/2 E5/4 | D5/4 C5/2 B4/2 A4/8 |'
        + ' B4/2 D5/2 g:F#5 G5/6 F#5/2 E5/4 | D5/4 B4/2 G#4/2 B4/8 | E5/2 D5/2 C5/2 A4/2 C5/2 B4/2 A4/2 F#4/2 | G4/8 r/8' },
      counter: { inst: '$answer', vel: 0.55, notes:
        'r/16 | r/10 B4/2 D5/2 G5/2 | r/16 | r/10 C5/2 E5/2 A5/2 | r/16 | r/10 G#4/2 B4/2 E5/2 | r/16 | r/8 B4/2 D5/2 G5/4' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.48, reg: [52, 71], max: 3 },
      bass: { pattern: 'walk', vel: 0.8 },
      perc: 'k.h...h.k.h...h.', percVel: 0.8 },
    { tag: 'B', bars: 8, dyn: 0.7,
      chords: 'C | Bm7 Em7 | Am7 | D7 | C | Bm7 E7 | Am7 | D7sus4 D7',
      mel: { inst: '$bVoice', vel: 0.8, notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | D5/4 B4/4 G4/8 | A4/2 B4/2 r/2 D5/2 E5/2 G5/6 | F#5/6 E5/2 D5/8 |'
        + ' G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | F#5/4 D5/4 B4/4 G#4/4 | A4/4 C5/4 E5/4 G5/4 | G5/6 F#5/2 D5/8' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.4 },
      bass: { pattern: 'root5', vel: 0.75 },
      pad: { vel: 0.5, reg: [53, 70] },
      perc: '..h.......h.....', percVel: 0.8 },
    { tag: 'A3', bars: 8, dyn: 0.84,
      chords: 'G | Em7 | C | D7 | G | E7 | Am7 D7 | G',
      mel: { inst: '$lead', vel: 0.85, graces: '$graces', notes:
        'B4/2 D5/2 g:F#5 G5/6 F#5/2 E5/4 | D5/4 B4/2 A4/2 G4/8 | C5/2 E5/2 g:G5 A5/6 G5/2 E5/4 | D5/4 C5/2 B4/2 A4/8 |'
        + ' B4/2 D5/2 g:F#5 G5/6 F#5/2 E5/4 | D5/4 B4/2 G#4/2 B4/8 | E5/2 D5/2 C5/2 A4/2 C5/2 B4/2 A4/2 F#4/2 | G4/8 r/8' },
      counter: { inst: '$answer', vel: 0.58, notes:
        'r/16 | r/10 B4/2 D5/2 G5/2 | r/16 | r/10 C5/2 E5/2 A5/2 | r/16 | r/10 G#4/2 B4/2 E5/2 | r/16 | r/8 B4/2 D5/2 G5/4' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'walk', vel: 0.85 },
      pad: { vel: 0.4, reg: [55, 72] },
      perc: 'k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k...............',
      percVel: 0.8 },
    // The turnaround: three notes of the motif's climb (D E . G), landing on A over the dominant,
    // so the top of the piece finishes the phrase.
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'G | D7sus4',
      mel: { inst: 'kalimba', vel: 0.6, notes: 'r/8 D5/2 E5/2 G5/4 | A5/8 r/8' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.48, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.7 } },
  ],
};

const DANDELION = {
  id: 'pastoral-dandelion', name: 'Dandelion Clock', key: 'Eb major', bpm: 108, beats: 3, spb: 4, swing8: 0.08,
  variants: {
    lead: ['ocarina', 'flute'],
    bVoice: ['kalimba', 'musicbox', 'flute'],
    seeds: ['musicbox', 'kalimba'],
    comp: ['guitar', 'guitar', 'kalimba'],
    brush: ['....h...h...', '........h...'],
  },
  sections: [
    { tag: 'intro', bars: 4, dyn: 0.5,
      chords: 'Eb | Abmaj7/Eb | Eb | Bb7sus4',
      comp: { inst: '$comp', pattern: 'arp34', vel: 0.52, reg: [55, 75] },
      bass: { pattern: 'waltz', vel: 0.7 } },
    { tag: 'A', bars: 8, dyn: 0.66,
      chords: 'Eb | Cm7 | Fm7 | Bb7 | Eb | Cm7 | Fm7 | Bb7',
      mel: { inst: '$lead', vel: 0.72, notes:
        'G5/6 F5/2 Eb5/4 | Bb4/8 C5/4 | Ab5/6 G5/2 F5/4 | D5/8 F5/4 |'
        + ' G5/6 F5/2 Eb5/4 | Bb5/6 Ab5/2 G5/4 | Ab5/4 F5/4 C5/4 | D5/8 r/4' },
      comp: { inst: '$comp', pattern: 'arp34', vel: 0.52, reg: [55, 75] },
      bass: { pattern: 'waltz', vel: 0.8 },
      perc: '$brush', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.74,
      chords: 'Eb | Cm7 | Fm7 | Bb7 | Eb | Cm7 | Fm7:6 Bb7:6 | Eb',
      mel: { inst: '$lead', vel: 0.72, notes:
        'G5/6 F5/2 Eb5/4 | Bb4/8 C5/4 | Ab5/6 G5/2 F5/4 | D5/8 F5/4 |'
        + ' G5/6 F5/2 Eb5/4 | Bb5/6 Ab5/2 G5/4 | Ab5/4 G5/2 F5/2 D5/4 | Eb5/8 r/4' },
      counter: { inst: '$seeds', vel: 0.5, notes:
        'r/12 | r/2 Eb5/2 G5/2 r/6 | r/12 | r/2 F5/2 Ab5/2 r/6 | r/12 | r/12 | r/12 | r/4 G5/2 Bb5/2 C6/4' },
      comp: { inst: '$comp', pattern: 'arp34', vel: 0.5, reg: [55, 75] },
      bass: { pattern: 'waltz', vel: 0.8 },
      pad: { vel: 0.46, reg: [55, 72] },
      perc: '....h...h...', percVel: 0.8 },
    { tag: 'B', bars: 8, dyn: 0.68,
      chords: 'Cm7 | Abmaj7 | Fm7 | Bb7 | Cm7 | Ab | F7 | Bb7sus4:6 Bb7:6',
      mel: { inst: '$bVoice', vel: 0.8, notes:
        'Bb4/2 C5/2 r/4 Eb5/4 | F5/4 G5/8 | Ab4/2 Bb4/2 r/4 C5/4 | D5/4 F5/8 |'
        + ' Bb4/2 C5/2 r/4 Eb5/4 | F5/4 G5/4 Ab5/4 | A5/6 G5/2 F5/4 | Eb5/6 D5/6' },
      comp: { inst: 'marimba', pattern: 'waltz', vel: 0.48, reg: [55, 77] },
      bass: { pattern: 'waltz', vel: 0.75 },
      pad: { vel: 0.5, reg: [53, 70] },
      perc: '........h...', percVel: 0.8 },
    { tag: 'A3', bars: 8, dyn: 0.82,
      chords: 'Eb | Cm7 | Fm7 | Bb7 | Eb | Cm7 | Fm7:6 Bb7:6 | Eb',
      mel: { inst: '$lead', vel: 0.72, notes:
        'G5/6 F5/2 Eb5/4 | Bb4/8 C5/4 | Ab5/6 G5/2 F5/4 | D5/8 F5/4 |'
        + ' G5/6 F5/2 Eb5/4 | Bb5/6 Ab5/2 G5/4 | Ab5/4 G5/2 F5/2 D5/4 | Eb5/8 r/4' },
      counter: { inst: '$seeds', vel: 0.52, notes:
        'r/12 | r/2 Eb5/2 G5/2 r/6 | r/12 | r/2 F5/2 Ab5/2 r/6 | r/12 | r/12 | r/12 | r/4 G5/2 Bb5/2 C6/4' },
      comp: { inst: '$comp', pattern: 'arp34', vel: 0.52, reg: [55, 75] },
      bass: { pattern: 'waltz', vel: 0.85 },
      pad: { vel: 0.5, reg: [55, 72] },
      perc: 'a...h...h...', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'Eb | Bb7sus4',
      mel: { inst: '$seeds', vel: 0.6, notes: 'G5/6 F5/2 Eb5/4 | r/12' },
      comp: { inst: '$comp', pattern: 'arp34', vel: 0.5, reg: [55, 75] },
      bass: { pattern: 'waltz', vel: 0.7 } },
  ],
};

const PICNIC = {
  id: 'pastoral-picnic', name: 'Picnic Blanket', key: 'A major', bpm: 110, beats: 4, spb: 4, swing8: 0,
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    bVoice: ['ocarina', 'kalimba'],
    answer: ['kalimba', 'musicbox', 'marimba'],
    clave: ['t..t..t...t.t...', '..t.t...t..t..t.'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.5,
      chords: 'Amaj7 | Bm7 E7',
      comp: { inst: 'guitar', pattern: 'bossa', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'bossa', vel: 0.7 },
      perc: '$clave', percVel: 0.7 },
    { tag: 'A', bars: 8, dyn: 0.68,
      chords: 'A6 | F#m7 | Bm7 | E7 | A6 | C#m7 F#7 | Bm7 E7 | A6',
      mel: { inst: '$lead', vel: 0.85, notes:
        'C#5/3 E5/3 C#5/2 B4/2 A4/6 | r/2 F#4/2 A4/2 C#5/10 | D5/3 F#5/3 D5/2 C#5/2 B4/6 | r/2 G#4/2 B4/2 D5/4 E5/6 |'
        + ' C#5/3 E5/3 C#5/2 B4/2 A4/6 | r/2 E5/2 G#5/2 E5/2 A#4/8 | B4/4 D5/4 G#4/4 B4/4 | A4/8 r/8' },
      comp: { inst: 'guitar', pattern: 'bossa', vel: 0.48, reg: [52, 71], max: 3 },
      bass: { pattern: 'bossa', vel: 0.8 },
      perc: '$clave', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.75,
      chords: 'A6 | F#m7 | Bm7 | E7 | A6 | C#m7 F#7 | Bm7 E7 | A6',
      mel: { inst: '$lead', vel: 0.85, notes:
        'C#5/3 E5/3 C#5/2 B4/2 A4/6 | r/2 F#4/2 A4/2 C#5/10 | D5/3 F#5/3 D5/2 C#5/2 B4/6 | r/2 G#4/2 B4/2 D5/4 E5/6 |'
        + ' C#5/3 E5/3 C#5/2 B4/2 A4/6 | r/2 E5/2 G#5/2 E5/2 A#4/8 | B4/4 D5/4 G#4/4 B4/4 | A4/8 r/8' },
      counter: { inst: '$answer', vel: 0.52, notes:
        'r/16 | r/10 E5/2 G#5/2 F#5/2 | r/16 | r/16 | r/16 | r/10 C#5/2 E5/2 F#5/2 | r/16 | r/8 C#5/2 E5/2 G#5/4' },
      comp: { inst: 'guitar', pattern: 'bossa', vel: 0.46, reg: [52, 71], max: 3 },
      bass: { pattern: 'bossa', vel: 0.8 },
      perc: 't..th.t...t.th..', percVel: 0.8 },
    { tag: 'B', bars: 8, dyn: 0.7,
      chords: 'Dmaj7 | Dm6 | C#m7 | F#7 | Bm7 | E7 | C#m7 F#7 | Bm7 E7',
      mel: { inst: '$bVoice', vel: 0.82, notes:
        'E4/2 F#4/2 r/2 A4/2 B4/2 C#5/6 | B4/4 A4/4 F4/8 | r/4 G#4/2 B4/2 E5/8 | E5/4 C#5/4 A#4/8 |'
        + ' D5/2 E5/2 r/2 F#5/2 A5/2 B5/6 | G#5/4 F#5/4 D5/8 | C#5/4 E5/4 A#4/4 C#5/4 | B4/4 D5/4 E5/8' },
      comp: { inst: 'guitar', pattern: 'tresillo', vel: 0.44, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.75 },
      pad: { vel: 0.5, reg: [53, 70] },
      perc: 't.....t...t.....', percVel: 0.75 },
    { tag: 'A3', bars: 8, dyn: 0.82,
      chords: 'A6 | F#m7 | Bm7 | E7 | A6 | C#m7 F#7 | Bm7 E7 | A6',
      mel: { inst: '$lead', vel: 0.85, notes:
        'C#5/3 E5/3 C#5/2 B4/2 A4/6 | r/2 F#4/2 A4/2 C#5/10 | D5/3 F#5/3 D5/2 C#5/2 B4/6 | r/2 G#4/2 B4/2 D5/4 E5/6 |'
        + ' C#5/3 E5/3 C#5/2 B4/2 A4/6 | r/2 E5/2 G#5/2 E5/2 A#4/8 | B4/4 D5/4 G#4/4 B4/4 | A4/8 r/8' },
      counter: { inst: '$answer', vel: 0.55, notes:
        'r/16 | r/10 E5/2 G#5/2 F#5/2 | r/16 | r/16 | r/16 | r/10 C#5/2 E5/2 F#5/2 | r/16 | r/8 C#5/2 E5/2 G#5/4' },
      comp: { inst: 'guitar', pattern: 'bossa', vel: 0.48, reg: [52, 71], max: 3 },
      bass: { pattern: 'bossa', vel: 0.85 },
      pad: { vel: 0.38, reg: [55, 72] },
      perc: 't..th.t...t.th..', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'A6 | E7sus4',
      mel: { inst: '$answer', vel: 0.6, notes: 'C#5/3 E5/3 C#5/2 B4/2 A4/6 | r/16' },
      comp: { inst: 'guitar', pattern: 'bossa', vel: 0.44, reg: [52, 71], max: 3 },
      bass: { pattern: 'bossa', vel: 0.7 } },
  ],
};

// ===========================================================================
// GROVE — dappled and a little mysterious: dorian, marimba and vibraphone, hand drums.
// ===========================================================================

const DAPPLED = {
  id: 'grove-dappled', name: 'Dappled Light', key: 'E dorian', bpm: 104, beats: 4, spb: 4, swing8: 0.12,
  variants: {
    lead: ['ocarina', 'ocarina', 'flute'],
    shimmer: ['vibes', 'vibes', 'kalimba'],
    aComp: ['bossa', 'bossa', 'arp8'],
    skins: ['o..b..b...b.b...', 'o..b..b...b.b..o'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.5,
      chords: 'Em7 | A7',
      comp: { inst: 'marimba', pattern: 'bossa', vel: 0.45, max: 3 },
      bass: { pattern: 'bossa', vel: 0.7 },
      perc: 'o.........b.b...', percVel: 0.7 },
    { tag: 'A', bars: 8, dyn: 0.68,
      chords: 'Em7 | A7 | Em7 | A7 | C | D | Cmaj7 Bm7 | A7sus4',
      mel: { inst: '$lead', vel: 0.85, notes:
        'G5/6 F#5/2 E5/4 B4/4 | C#5/6 D5/2 E5/8 | G5/6 A5/2 B5/4 G5/4 | E5/6 C#5/2 A4/8 |'
        + ' G5/6 F#5/2 E5/4 C5/4 | D5/6 E5/2 F#5/8 | E5/4 D5/4 B4/4 A4/4 | B4/8 r/8' },
      comp: { inst: 'marimba', pattern: '$aComp', vel: 0.42, max: 3 },
      bass: { pattern: 'bossa', vel: 0.8 },
      perc: '$skins', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.76,
      chords: 'Em7 | A7 | Em7 | A7 | C | D | Cmaj7 Bm7 | A7sus4',
      mel: { inst: '$lead', vel: 0.85, notes:
        'G5/6 F#5/2 E5/4 B4/4 | C#5/6 D5/2 E5/8 | G5/6 A5/2 B5/4 G5/4 | E5/6 C#5/2 A4/8 |'
        + ' G5/6 F#5/2 E5/4 C5/4 | D5/6 E5/2 F#5/8 | E5/4 D5/4 B4/4 A4/4 | B4/8 r/8' },
      counter: { inst: '$shimmer', vel: 0.5, notes:
        'r/16 | r/10 B5/2 A5/2 G5/2 | r/16 | r/10 E5/2 G5/2 A5/2 | r/16 | r/10 A5/2 F#5/2 D5/2 | r/16 | r/8 D5/2 E5/2 G5/4' },
      comp: { inst: 'marimba', pattern: 'bossa', vel: 0.42, max: 3 },
      bass: { pattern: 'bossa', vel: 0.82 },
      perc: 'o..b..b...b.b.t.', percVel: 0.8 },
    { tag: 'B', bars: 8, dyn: 0.7,
      chords: 'Gadd9 | D/F# | Em7 | C | Am7 | B7 | Em7 | A7sus4 A7',
      mel: { inst: '$shimmer', vel: 0.85, notes:
        'D5/2 E5/2 r/2 G5/2 A5/2 B5/6 | A5/4 F#5/4 D5/8 | B4/2 D5/2 r/2 E5/2 F#5/2 G5/6 | E5/4 C5/4 G4/8 |'
        + ' C5/2 D5/2 r/2 E5/2 G5/2 A5/6 | F#5/6 D#5/2 B4/8 | G5/4 E5/4 B4/4 D5/4 | D5/6 C#5/2 E5/8' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.38 },
      bass: { pattern: 'root5', vel: 0.75 },
      pad: { vel: 0.5, reg: [53, 70] },
      perc: '........o.......', percVel: 0.8 },
    { tag: 'A3', bars: 8, dyn: 0.84,
      chords: 'Em7 | A7 | Em7 | A7 | C | D | Cmaj7 Bm7 | A7sus4',
      mel: { inst: '$lead', vel: 0.85, notes:
        'G5/6 F#5/2 E5/4 B4/4 | C#5/6 D5/2 E5/8 | G5/6 A5/2 B5/4 G5/4 | E5/6 C#5/2 A4/8 |'
        + ' G5/6 F#5/2 E5/4 C5/4 | D5/6 E5/2 F#5/8 | E5/4 D5/4 B4/4 A4/4 | B4/8 r/8' },
      counter: { inst: '$shimmer', vel: 0.52, notes:
        'r/16 | r/10 B5/2 A5/2 G5/2 | r/16 | r/10 E5/2 G5/2 A5/2 | r/16 | r/10 A5/2 F#5/2 D5/2 | r/16 | r/8 D5/2 E5/2 G5/4' },
      comp: { inst: 'marimba', pattern: 'bossa', vel: 0.44, max: 3 },
      bass: { pattern: 'bossa', vel: 0.85 },
      pad: { vel: 0.4, reg: [55, 72] },
      perc: 'o..b..b...b.b..o', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'Cmaj7 | Em7',
      mel: { inst: '$shimmer', vel: 0.6, notes: 'r/8 B4/2 D5/2 E5/4 | r/16' },
      comp: { inst: 'marimba', pattern: 'bossa', vel: 0.4, max: 3 },
      bass: { pattern: 'bossa', vel: 0.7 } },
  ],
};

const BRAMBLE = {
  id: 'grove-bramble', name: 'Bramble Skip', key: 'D dorian', bpm: 116, beats: 5, spb: 4, swing8: 0.14,
  variants: {
    lead: ['kalimba', 'kalimba', 'marimba'],
    bVoice: ['flute', 'ocarina'],
    aComp: ['five', 'arp5'],
    skins: ['o...b...b...o...b...', 'o...t...b...o...t...'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.5,
      chords: 'Dm7 | G',
      comp: { inst: 'marimba', pattern: 'five', vel: 0.52 },
      bass: { pattern: 'five', vel: 0.7 },
      perc: 'o...............b...', percVel: 0.7 },
    { tag: 'A', bars: 8, dyn: 0.7,
      chords: 'Dm7 | G | Dm7 | C | Dm7 | G | Bb6 | A7sus4:12 A7:8',
      mel: { inst: '$lead', vel: 0.8, notes:
        'D5/6 E5/2 F5/4 A5/4 G5/4 | B4/6 C5/2 D5/4 G4/8 | D5/6 E5/2 F5/4 A5/4 B5/4 | G5/6 E5/2 C5/4 D5/8 |'
        + ' D5/6 E5/2 F5/4 A5/4 G5/4 | B4/6 C5/2 D5/4 F5/4 E5/4 | D5/6 C5/2 Bb4/4 A4/4 G4/4 | A4/12 r/8' },
      comp: { inst: 'marimba', pattern: '$aComp', vel: 0.52 },
      bass: { pattern: 'five', vel: 0.8 },
      perc: '$skins', percVel: 0.8 },
    { tag: 'B', bars: 8, dyn: 0.72,
      chords: 'Fadd9 | C/E | Dm7 | Am7 | Bb | F/A | Gm7 | A7sus4:12 A7:8',
      mel: { inst: '$bVoice', vel: 0.82, notes:
        'C5/2 D5/2 r/2 F5/2 G5/2 A5/10 | G5/6 E5/2 C5/4 D5/4 E5/4 | A4/2 C5/2 r/2 D5/2 E5/2 F5/10 | E5/6 C5/2 A4/4 G4/4 A4/4 |'
        + ' F5/6 D5/2 Bb4/4 C5/4 D5/4 | C5/12 A4/8 | Bb4/6 D5/2 G5/4 F5/4 E5/4 | D5/12 C#5/8' },
      comp: { inst: 'guitar', pattern: 'five', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'five', vel: 0.75 },
      pad: { vel: 0.48, reg: [53, 70] },
      perc: 'o...........o.......', percVel: 0.75 },
    { tag: 'A2', bars: 8, dyn: 0.82,
      chords: 'Dm7 | G | Dm7 | C | Dm7 | G | Bb6 | A7sus4:12 A7:8',
      mel: { inst: '$lead', vel: 0.8, notes:
        'D5/6 E5/2 F5/4 A5/4 G5/4 | B4/6 C5/2 D5/4 G4/8 | D5/6 E5/2 F5/4 A5/4 B5/4 | G5/6 E5/2 C5/4 D5/8 |'
        + ' D5/6 E5/2 F5/4 A5/4 G5/4 | B4/6 C5/2 D5/4 F5/4 E5/4 | D5/6 C5/2 Bb4/4 A4/4 G4/4 | A4/12 r/8' },
      counter: { inst: '$bVoice', vel: 0.52, notes:
        'r/20 | r/14 B4/2 D5/2 G5/2 | r/20 | r/14 C5/2 E5/2 G5/2 | r/20 | r/20 | r/20 | r/12 C#5/2 E5/2 A5/4' },
      comp: { inst: 'marimba', pattern: 'arp5', vel: 0.5 },
      bass: { pattern: 'five', vel: 0.85 },
      pad: { vel: 0.38, reg: [55, 72] },
      perc: 'o...b...b...o...b.b.', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'Dm7 | A7sus4',
      mel: { inst: '$lead', vel: 0.65, notes: 'D5/6 E5/2 F5/4 A5/8 | r/20' },
      comp: { inst: 'marimba', pattern: 'five', vel: 0.48 },
      bass: { pattern: 'five', vel: 0.7 } },
  ],
};

// ===========================================================================
// COZY — the towns: a clarinet, a squeezebox, a plucked bass, a brush. Home, but out of doors.
// ===========================================================================

const MARKET = {
  id: 'cozy-market', name: 'Market Day', key: 'Bb major', bpm: 112, beats: 4, spb: 4, swing8: 0,
  variants: {
    lead: ['reed', 'reed', 'flute'],
    crier: ['musicbox', 'flute', 'kalimba'],
    answer: ['accordion', 'accordion', 'marimba'],
    triangle: ['k..o..n.k..o..j.', 'k..o..n.k..o.nj.'],
    graces: [true, false],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'Bb | F7',
      comp: { inst: 'accordion', pattern: 'baiao', vel: 0.55, reg: [57, 74] },
      bass: { pattern: 'baiao', vel: 0.8 },
      perc: 'k..o....k..o....', percVel: 0.8 },
    { tag: 'A', bars: 8, dyn: 0.74,
      chords: 'Bb | Ab/Bb | Bb | F7 | Bb | Gm7 | Eb F7 | Bb',
      mel: { inst: '$lead', vel: 0.8, graces: '$graces', notes:
        'F4/2 Bb4/2 D5/3 F5/3 D5/2 C5/4 | Eb5/3 C5/3 Ab4/2 Bb4/8 | r/16 | r/16 |'
        + ' F4/2 Bb4/2 D5/3 F5/3 g:G5 Ab5/2 G5/4 | F5/3 Eb5/3 C5/2 D5/8 | Eb5/2 F5/2 G5/4 A5/2 F5/2 C5/4 | Bb4/8 r/8' },
      counter: { inst: '$answer', vel: 0.55, notes:
        'r/16 | r/16 | D5/2 D5/2 r/2 F5/2 D5/2 Bb4/2 C5/4 | C5/2 C5/2 r/2 Eb5/2 C5/2 Bb4/2 A4/4 | r/16 | r/16 | r/16 | r/16' },
      comp: { inst: 'accordion', pattern: 'baiao', vel: 0.55, reg: [57, 74] },
      bass: { pattern: 'baiao', vel: 0.9 },
      perc: '$triangle', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.8,
      chords: 'Bb | Ab/Bb | Bb | F7 | Bb | Gm7 | Eb F7 | Bb',
      mel: { inst: '$lead', vel: 0.8, graces: '$graces', notes:
        'F4/2 Bb4/2 D5/3 F5/3 D5/2 C5/4 | Eb5/3 C5/3 Ab4/2 Bb4/8 | r/16 | r/16 |'
        + ' F4/2 Bb4/2 D5/3 F5/3 g:G5 Ab5/2 G5/4 | F5/3 Eb5/3 C5/2 D5/8 | Eb5/2 F5/2 G5/4 A5/2 F5/2 C5/4 | Bb4/8 r/8' },
      counter: { inst: '$answer', vel: 0.58, notes:
        'r/16 | r/16 | D5/2 D5/2 r/2 F5/2 D5/2 Bb4/2 C5/4 | C5/2 C5/2 r/2 Eb5/2 C5/2 Bb4/2 A4/4 | r/16 | r/8 F5/2 D5/2 Bb4/4 | r/16 | r/8 Bb4/2 D5/2 F5/4' },
      comp: { inst: 'accordion', pattern: 'baiao', vel: 0.55, reg: [57, 74] },
      bass: { pattern: 'baiao', vel: 0.92 },
      perc: 'k..o..n.k..o..j.', percVel: 0.85 },
    { tag: 'B', bars: 8, dyn: 0.74,
      chords: 'D7 | D7 | G7 | G7 | C7 | C7 | F7 | F7sus4 F7',
      mel: { inst: '$crier', vel: 0.82, notes:
        'A4/2 B4/2 r/2 D5/2 E5/2 F#5/6 | r/2 F#5/2 E5/2 C5/2 A4/8 | D5/2 E5/2 r/2 G5/2 A5/2 B5/6 | r/2 B5/2 A5/2 F5/2 D5/8 |'
        + ' G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | r/2 E5/2 D5/2 Bb4/2 G4/8 | C5/2 D5/2 r/2 F5/2 G5/2 A5/6 | G5/4 F5/4 Eb5/8' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.52, reg: [52, 71], max: 3 },
      bass: { pattern: 'baiao', vel: 0.85 },
      pad: { vel: 0.4, reg: [50, 66] },
      perc: 'k..o....k..o..n.', percVel: 0.75 },
    { tag: 'A3', bars: 8, dyn: 0.86,
      chords: 'Bb | Ab/Bb | Bb | F7 | Bb | Gm7 | Eb F7 | Bb',
      mel: { inst: '$lead', vel: 0.8, graces: '$graces', notes:
        'F4/2 Bb4/2 D5/3 F5/3 D5/2 C5/4 | Eb5/3 C5/3 Ab4/2 Bb4/8 | r/16 | r/16 |'
        + ' F4/2 Bb4/2 D5/3 F5/3 g:G5 Ab5/2 G5/4 | F5/3 Eb5/3 C5/2 D5/8 | Eb5/2 F5/2 G5/4 A5/2 F5/2 C5/4 | Bb4/8 r/8' },
      counter: { inst: '$answer', vel: 0.6, notes:
        'r/16 | r/16 | D5/2 D5/2 r/2 F5/2 D5/2 Bb4/2 C5/4 | C5/2 C5/2 r/2 Eb5/2 C5/2 Bb4/2 A4/4 | r/16 | r/8 F5/2 D5/2 Bb4/4 | r/16 | r/8 Bb4/2 D5/2 F5/4' },
      comp: { inst: 'accordion', pattern: 'baiao', vel: 0.58, reg: [57, 74] },
      bass: { pattern: 'baiao', vel: 0.95 },
      pad: { vel: 0.34, reg: [55, 70] },
      perc: 'k..o..n.k..o.nj.|k..o..n.k..o..j.|k..o..n.k..o.nj.|k..o..n.k..o..j.|k..o..n.k..o.nj.|k..o..n.k..o..j.|k..o..n.k..o.nj.|k...............',
      percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'Bb | F7sus4',
      mel: { inst: '$lead', vel: 0.65, notes: 'r/8 D5/2 F5/2 G5/4 | F5/8 r/8' },
      comp: { inst: 'accordion', pattern: 'baiao', vel: 0.5, reg: [57, 74] },
      bass: { pattern: 'baiao', vel: 0.75 },
      perc: 'k..o....k.......', percVel: 0.75 },
  ],
};

// PINECONE POLKA — a toy-box polka for the Heart of the Oak and the Roost. F major, 2/4 at 108.
// A bassoon plays the "oom", a squeezebox the "pah", and the clarinet a tune of hops and little
// stops (C F A~ | G F .). B is the motif on a music box (C D . F | G A~) over the IV, answered
// the polka way, with a climb up the dominant (Bb C . E G Bb~) to turn it home.
const POLKA = {
  id: 'cozy-polka', name: 'Pinecone Polka', key: 'F major', bpm: 108, beats: 2, spb: 4, swing8: 0,
  variants: {
    lead: ['reed', 'reed', 'ocarina'],
    bVoice: ['musicbox', 'musicbox', 'flute'],
    oom: ['bassoon', 'bassoon', 'pizzbass'],
    graces: [true, false],
  },
  sections: [
    { tag: 'intro', bars: 4, dyn: 0.5,
      chords: 'F | F | C7 | C7',
      comp: { inst: 'accordion', pattern: 'polka', vel: 0.5, reg: [57, 74] },
      bass: { inst: '$oom', pattern: 'polka', vel: 0.75 },
      perc: 'k.......', percVel: 0.7 },
    { tag: 'A', bars: 16, dyn: 0.66,
      chords: 'F | F | C7 | C7 | C7 | C7 | F | F | F | F | Bb | Bb | F/C | C7 | F | F',
      mel: { inst: '$lead', vel: 0.75, graces: '$graces', notes:
        'C5/2 F5/2 A5/4 | G5/2 F5/2 r/4 | Bb4/2 E5/2 G5/4 | F5/2 E5/2 r/4 | g:F5 G5/2 C5/2 E5/2 G5/2 | Bb4/4 G4/4 | A4/2 C5/2 F5/2 C5/2 | A4/4 r/4 |'
        + ' C5/2 F5/2 A5/4 | G5/2 F5/2 r/4 | D5/2 F5/2 Bb4/4 | D5/2 C5/2 r/4 | C5/4 A4/2 F4/2 | G4/2 Bb4/2 E4/4 | F4/4 r/4 | r/8' },
      comp: { inst: 'accordion', pattern: 'polka', vel: 0.56, reg: [57, 74] },
      bass: { inst: '$oom', pattern: 'polka', vel: 0.8 },
      perc: 'k...n...', percVel: 0.75 },
    { tag: 'A2', bars: 16, dyn: 0.72,
      chords: 'F | F | C7 | C7 | C7 | C7 | F | F | F | F | Bb | Bb | F/C | C7 | F | F',
      mel: { inst: '$lead', vel: 0.75, graces: '$graces', notes:
        'C5/2 F5/2 A5/4 | G5/2 F5/2 r/4 | Bb4/2 E5/2 G5/4 | F5/2 E5/2 r/4 | g:F5 G5/2 C5/2 E5/2 G5/2 | Bb4/4 G4/4 | A4/2 C5/2 F5/2 C5/2 | A4/4 r/4 |'
        + ' C5/2 F5/2 A5/4 | G5/2 F5/2 r/4 | D5/2 F5/2 Bb4/4 | D5/2 C5/2 r/4 | C5/4 A4/2 F4/2 | G4/2 Bb4/2 E4/4 | F4/4 r/4 | r/8' },
      counter: { inst: '$bVoice', vel: 0.5, notes:
        'r/8 | r/4 C5/2 D5/2 | r/8 | r/4 Bb4/2 C5/2 | r/8 | r/8 | r/8 | r/4 F5/2 G5/2 |'
        + ' r/8 | r/4 C5/2 D5/2 | r/8 | r/4 F5/2 D5/2 | r/8 | r/8 | r/4 A4/2 C5/2 | F5/4 r/4' },
      comp: { inst: 'accordion', pattern: 'polka', vel: 0.56, reg: [57, 74] },
      bass: { inst: '$oom', pattern: 'polka', vel: 0.8 },
      perc: 'k...n...|k...n.n.', percVel: 0.75 },
    { tag: 'B', bars: 16, dyn: 0.7,
      chords: 'Bb | Bb | F | F | C7 | C7 | F | F | Bb | Bb | F | Dm | Gm7 | C7 | F | C7',
      mel: { inst: '$bVoice', vel: 0.82, notes:
        'C5/2 D5/2 r/2 F5/2 | G5/2 A5/6 | G5/4 F5/4 | C5/4 r/4 | Bb4/2 C5/2 r/2 E5/2 | G5/2 Bb5/6 | A5/4 F5/4 | C5/4 r/4 |'
        + ' C5/2 D5/2 r/2 F5/2 | G5/2 A5/6 | A5/4 F5/4 | D5/4 A4/4 | Bb4/2 D5/2 F5/4 | E5/2 G5/2 Bb5/4 | A5/4 r/4 | r/8' },
      comp: { inst: 'guitar', pattern: 'polka', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { inst: '$oom', pattern: 'polka', vel: 0.75 },
      pad: { vel: 0.4, reg: [53, 70] },
      perc: 'k.......', percVel: 0.7 },
    { tag: 'A3', bars: 16, dyn: 0.8,
      chords: 'F | F | C7 | C7 | C7 | C7 | F | F | F | F | Bb | Bb | F/C | C7 | F | F',
      mel: { inst: '$lead', vel: 0.75, graces: '$graces', notes:
        'C5/2 F5/2 A5/4 | G5/2 F5/2 r/4 | Bb4/2 E5/2 G5/4 | F5/2 E5/2 r/4 | g:F5 G5/2 C5/2 E5/2 G5/2 | Bb4/4 G4/4 | A4/2 C5/2 F5/2 C5/2 | A4/4 r/4 |'
        + ' C5/2 F5/2 A5/4 | G5/2 F5/2 r/4 | D5/2 F5/2 Bb4/4 | D5/2 C5/2 r/4 | C5/4 A4/2 F4/2 | G4/2 Bb4/2 E4/4 | F4/4 r/4 | r/8' },
      counter: { inst: '$bVoice', vel: 0.52, notes:
        'r/8 | r/4 C5/2 D5/2 | r/8 | r/4 Bb4/2 C5/2 | r/8 | r/8 | r/8 | r/4 F5/2 G5/2 |'
        + ' r/8 | r/4 C5/2 D5/2 | r/8 | r/4 F5/2 D5/2 | r/8 | r/8 | r/4 A4/2 C5/2 | F5/4 r/4' },
      comp: { inst: 'accordion', pattern: 'polka', vel: 0.5, reg: [57, 74] },
      bass: { inst: '$oom', pattern: 'polka', vel: 0.85 },
      pad: { vel: 0.34, reg: [55, 72] },
      perc: 'k...n.s.|k...n.n.', percVel: 0.75 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'F | C7sus4',
      mel: { inst: '$lead', vel: 0.65, notes: 'C5/2 F5/2 A5/4 | G5/4 r/4' },
      comp: { inst: 'accordion', pattern: 'polka', vel: 0.56, reg: [57, 74] },
      bass: { inst: '$oom', pattern: 'polka', vel: 0.7 } },
  ],
};

const WINDOW = {
  id: 'cozy-window', name: 'Window Seat', key: 'Ab major', bpm: 66, beats: 2, spb: 6, swing8: 0,
  variants: {
    voice: ['ocarina', 'ocarina', 'flute', 'reed'],
    hum: ['reed', 'ocarina'],
    twinkle: ['musicbox', 'kalimba'],
    comp: ['guitar', 'guitar', 'kalimba'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.5,
      chords: 'Ab | Eb7sus4',
      comp: { inst: '$comp', pattern: 'barc68', vel: 0.48, reg: [55, 74], max: 3 },
      bass: { pattern: 'rock68', vel: 0.65 } },
    { tag: 'A', bars: 8, dyn: 0.72,
      chords: 'Ab | Db | Fm7 | Eb7 | Ab | Db Dbm6 | Bbm7 Eb7 | Ab',
      mel: { inst: '$voice', vel: 0.78, notes:
        'Eb4/4 Ab4/2 C5/6 | Db5/4 C5/2 Bb4/6 | Ab4/4 C5/2 F5/6 | Eb5/6 r/6 |'
        + ' Eb4/4 Ab4/2 C5/6 | Db5/4 F5/2 Ab5/6 | G5/4 F5/2 Eb5/4 Db5/2 | C5/6 r/6' },
      comp: { inst: '$comp', pattern: 'barc68', vel: 0.46, reg: [55, 74], max: 3 },
      bass: { pattern: 'rock68', vel: 0.8 },
      pad: { vel: 0.36, reg: [53, 70] },
      perc: '..........h.', percVel: 0.65 },
    { tag: 'A2', bars: 8, dyn: 0.76,
      chords: 'Ab | Db | Fm7 | Eb7 | Ab | Db Dbm6 | Bbm7 Eb7 | Ab',
      mel: { inst: '$voice', vel: 0.78, notes:
        'Eb4/4 Ab4/2 C5/6 | Db5/4 C5/2 Bb4/6 | Ab4/4 C5/2 F5/6 | Eb5/6 r/6 |'
        + ' Eb4/4 Ab4/2 C5/6 | Db5/4 F5/2 Ab5/6 | G5/4 F5/2 Eb5/4 Db5/2 | C5/6 r/6' },
      counter: { inst: 'bassoon', vel: 0.5, notes:
        'r/6 Ab3/6 | r/6 F3/6 | r/6 C4/6 | r/6 G3/6 | r/6 Eb3/6 | r/6 Fb3/6 | r/6 G3/6 | r/6 Ab3/6' },
      comp: { inst: '$comp', pattern: 'barc68', vel: 0.46, reg: [55, 74], max: 3 },
      bass: { pattern: 'rock68', vel: 0.8 },
      pad: { vel: 0.38, reg: [53, 70] },
      perc: '......h...h.', percVel: 0.65 },
    { tag: 'B', bars: 8, dyn: 0.7,
      chords: 'Fm7 | Bbm7 | Eb7 | Ab | Fm7 | Db | Bbm7 Eb7 | Eb7sus4 Eb7',
      mel: { inst: '$hum', vel: 0.82, notes:
        'Eb4/2 F4/2 r/2 Ab4/2 Bb4/2 C5/2 | Db5/6 C5/4 Bb4/2 | Bb4/6 G4/4 Eb4/2 | C5/12 |'
        + ' Eb4/2 F4/2 r/2 Ab4/2 Bb4/2 C5/2 | F5/6 Eb5/4 Db5/2 | C5/4 Db5/2 Bb4/4 G4/2 | Ab4/6 G4/6' },
      comp: { inst: '$comp', pattern: 'barc68', vel: 0.44, reg: [55, 74], max: 3 },
      bass: { pattern: 'rock68', vel: 0.75 },
      pad: { vel: 0.46, reg: [53, 70] } },
    { tag: 'A3', bars: 8, dyn: 0.82,
      chords: 'Ab | Db | Fm7 | Eb7 | Ab | Db Dbm6 | Bbm7 Eb7 | Ab',
      mel: { inst: '$voice', vel: 0.78, notes:
        'Eb4/4 Ab4/2 C5/6 | Db5/4 C5/2 Bb4/6 | Ab4/4 C5/2 F5/6 | Eb5/6 r/6 |'
        + ' Eb4/4 Ab4/2 C5/6 | Db5/4 F5/2 Ab5/6 | G5/4 F5/2 Eb5/4 Db5/2 | C5/6 r/6' },
      counter: { inst: '$twinkle', vel: 0.48, notes:
        'r/6 Eb5/2 Ab5/2 C6/2 | r/6 F5/2 Ab5/2 Db6/2 | r/6 Ab5/2 C6/2 F5/2 | r/6 G5/2 Bb5/2 Eb5/2 | r/6 Eb5/2 Ab5/2 C6/2 | r/12 | r/12 | r/6 Eb5/2 Ab5/2 C6/2' },
      comp: { inst: '$comp', pattern: 'barc68', vel: 0.48, reg: [55, 74], max: 3 },
      bass: { pattern: 'rock68', vel: 0.85 },
      pad: { vel: 0.4, reg: [53, 70] },
      perc: '......h...h.', percVel: 0.7 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'Ab | Eb7sus4',
      mel: { inst: '$twinkle', vel: 0.55, notes: 'Eb5/4 Ab5/2 C6/6 | r/12' },
      comp: { inst: '$comp', pattern: 'barc68', vel: 0.44, reg: [55, 74], max: 3 },
      bass: { pattern: 'rock68', vel: 0.65 } },
  ],
};

// ===========================================================================
// DUNGEON — wary, minor, but a sqwirl's idea of danger: tiptoe, scurry, giggle.
// ===========================================================================

const TIPTOE = {
  id: 'dungeon-tiptoe', name: 'Tiptoe', key: 'A minor', bpm: 104, beats: 4, spb: 4, swing8: 0.12,
  variants: {
    lead: ['bassoon', 'bassoon', 'reed'],
    secret: ['ocarina', 'musicbox'],
    tick: ['a.t...t...t...t.', 'a.t...t.a.t...t.'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.5,
      chords: 'Am | E7',
      comp: { inst: 'pizz', pattern: 'tiptoe', vel: 0.4, reg: [57, 76] },
      bass: { pattern: 'tiptoe', vel: 0.7 },
      perc: '..t...t...t...t.', percVel: 0.7 },
    { tag: 'A', bars: 8, dyn: 0.68,
      chords: 'Am | Am | Dm6 | E7 | Am | F | Dm6 E7 | Am',
      mel: { inst: '$lead', vel: 0.9, notes:
        'A3/2 r/2 C4/2 r/2 E4/2 r/2 D#4/2 E4/2 | C4/2 B3/2 A3/4 r/8 | D4/2 r/2 F4/2 r/2 A4/2 r/2 G#4/2 A4/2 | B4/2 G#4/2 E4/4 r/8 |'
        + ' A3/2 r/2 C4/2 r/2 E4/2 r/2 D#4/2 E4/2 | F4/2 E4/2 D#4/2 E4/2 C5/4 r/4 | B4/2 A4/2 F4/2 D4/2 E4/4 G#3/4 | A3/4 r/12' },
      comp: { inst: 'pizz', pattern: 'tiptoe', vel: 0.38, reg: [57, 76] },
      bass: { pattern: 'tiptoe', vel: 0.8 },
      perc: '$tick', percVel: 0.68 },
    { tag: 'A2', bars: 8, dyn: 0.74,
      chords: 'Am | Am | Dm6 | E7 | Am | F | Dm6 E7 | Am',
      mel: { inst: '$lead', vel: 0.9, notes:
        'A3/2 r/2 C4/2 r/2 E4/2 r/2 D#4/2 E4/2 | C4/2 B3/2 A3/4 r/8 | D4/2 r/2 F4/2 r/2 A4/2 r/2 G#4/2 A4/2 | B4/2 G#4/2 E4/4 r/8 |'
        + ' A3/2 r/2 C4/2 r/2 E4/2 r/2 D#4/2 E4/2 | F4/2 E4/2 D#4/2 E4/2 C5/4 r/4 | B4/2 A4/2 F4/2 D4/2 E4/4 G#3/4 | A3/4 r/12' },
      counter: { inst: '$secret', vel: 0.5, notes:
        'r/16 | r/8 E5/2 D#5/2 E5/4 | r/16 | r/8 E5/2 G#5/2 B5/4 | r/16 | r/16 | r/16 | r/4 A4/2 C5/2 E5/8' },
      comp: { inst: 'pizz', pattern: 'tiptoe', vel: 0.36, reg: [57, 76] },
      bass: { pattern: 'tiptoe', vel: 0.8 },
      perc: 'a.t...t.a.t...t.', percVel: 0.68 },
    { tag: 'B', bars: 8, dyn: 0.7,
      chords: 'C | G | Am7 | Em7 | F | C/E | Dm7 | E7sus4 E7',
      mel: { inst: '$secret', vel: 0.82, notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | D5/4 B4/4 G4/8 | A4/2 B4/2 r/2 C5/2 D5/2 E5/6 | G5/4 E5/4 B4/8 |'
        + ' A4/2 C5/2 r/2 F5/2 E5/2 C5/6 | G5/4 E5/4 C5/8 | F5/4 D5/4 A4/4 C5/4 | B4/6 A4/2 G#4/8' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.38, reg: [52, 72] },
      bass: { pattern: 'root5', vel: 0.72 },
      pad: { vel: 0.48, reg: [53, 70] },
      perc: 'a...............', percVel: 0.7 },
    { tag: 'A3', bars: 8, dyn: 0.8,
      chords: 'Am | Am | Dm6 | E7 | Am | F | Dm6 E7 | Am',
      mel: { inst: '$lead', vel: 0.9, notes:
        'A3/2 r/2 C4/2 r/2 E4/2 r/2 D#4/2 E4/2 | C4/2 B3/2 A3/4 r/8 | D4/2 r/2 F4/2 r/2 A4/2 r/2 G#4/2 A4/2 | B4/2 G#4/2 E4/4 r/8 |'
        + ' A3/2 r/2 C4/2 r/2 E4/2 r/2 D#4/2 E4/2 | F4/2 E4/2 D#4/2 E4/2 C5/4 r/4 | B4/2 A4/2 F4/2 D4/2 E4/4 G#3/4 | A3/4 r/12' },
      counter: { inst: '$secret', vel: 0.52, notes:
        'r/16 | r/8 E5/2 D#5/2 E5/4 | r/16 | r/8 E5/2 G#5/2 B5/4 | r/16 | r/16 | r/16 | r/4 A4/2 C5/2 E5/8' },
      comp: { inst: 'pizz', pattern: 'tiptoe', vel: 0.38, reg: [57, 76] },
      bass: { pattern: 'tiptoe', vel: 0.85 },
      perc: 'a.t...t.a.t.n.t.|a.t...t.a.t...t.', percVel: 0.68 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'Am | E7sus4',
      mel: { inst: '$lead', vel: 0.8, notes: 'A3/2 r/2 C4/2 r/2 E4/4 r/4 | r/16' },
      comp: { inst: 'pizz', pattern: 'tiptoe', vel: 0.36, reg: [57, 76] },
      bass: { pattern: 'tiptoe', vel: 0.7 },
      perc: '..t...t...t.....', percVel: 0.7 },
  ],
};

const TUNNEL = {
  id: 'dungeon-tunnel', name: 'Tunnel Tag', key: 'D minor', bpm: 94, beats: 2, spb: 6, swing8: 0,
  variants: {
    lead: ['flute', 'ocarina', 'kalimba'],
    bVoice: ['ocarina', 'flute'],
    scurry: ['pizz', 'pizz', 'marimba'],
    skins: ['o.....b...b.', 'o.....b.b...'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.5,
      chords: 'Dm | A7',
      comp: { inst: '$scurry', pattern: 'scurry68', vel: 0.45, reg: [57, 76] },
      bass: { pattern: 'dotted', vel: 0.7 },
      perc: 'o.....b.....', percVel: 0.7 },
    { tag: 'A', bars: 8, dyn: 0.68,
      chords: 'Dm | C | Bb | A7 | Dm | C | Bb A7 | Dm',
      mel: { inst: '$lead', vel: 0.85, notes:
        'D5/2 E5/2 F5/2 A5/4 F5/2 | G5/2 F5/2 E5/2 C5/6 | F5/2 E5/2 D5/2 Bb4/4 D5/2 | C#5/2 D5/2 E5/2 A4/6 |'
        + ' D5/2 E5/2 F5/2 A5/4 F5/2 | G5/2 A5/2 G5/2 E5/6 | F5/4 D5/2 E5/4 C#5/2 | D5/6 r/6' },
      comp: { inst: '$scurry', pattern: 'scurry68', vel: 0.42, reg: [57, 76] },
      bass: { pattern: 'dotted', vel: 0.8 },
      perc: '$skins', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.74,
      chords: 'Dm | C | Bb | A7 | Dm | C | Bb A7 | Dm',
      mel: { inst: '$lead', vel: 0.85, notes:
        'D5/2 E5/2 F5/2 A5/4 F5/2 | G5/2 F5/2 E5/2 C5/6 | F5/2 E5/2 D5/2 Bb4/4 D5/2 | C#5/2 D5/2 E5/2 A4/6 |'
        + ' D5/2 E5/2 F5/2 A5/4 F5/2 | G5/2 A5/2 G5/2 E5/6 | F5/4 D5/2 E5/4 C#5/2 | D5/6 r/6' },
      counter: { inst: 'kalimba', vel: 0.5, notes:
        'r/12 | r/8 E5/2 G5/2 | r/12 | r/8 C#5/2 E5/2 | r/12 | r/8 C5/2 E5/2 | r/12 | r/6 A4/2 D5/2 F5/2' },
      comp: { inst: '$scurry', pattern: 'scurry68', vel: 0.4, reg: [57, 76] },
      bass: { pattern: 'dotted', vel: 0.8 },
      perc: 'o.....b...b.', percVel: 0.8 },
    { tag: 'B', bars: 8, dyn: 0.66,
      chords: 'F | C | Bb | F | Gm | Dm | Bb | A7',
      mel: { inst: '$bVoice', vel: 0.82, notes:
        'C5/2 D5/2 r/2 F5/2 G5/2 A5/2 | G5/12 | D5/2 C5/2 Bb4/2 D5/6 | C5/12 |'
        + ' Bb4/2 C5/2 r/2 D5/2 F5/2 G5/2 | F5/12 | D5/4 F5/2 Bb4/6 | E5/6 C#5/6' },
      comp: { inst: 'kalimba', pattern: 'arp68', vel: 0.38, reg: [57, 79] },
      bass: { pattern: 'dotted', vel: 0.72 },
      pad: { vel: 0.46, reg: [53, 70] },
      perc: 'o...........', percVel: 0.7 },
    { tag: 'bridge', bars: 4, dyn: 0.6,
      chords: 'Dm | Dm | Bb | A7',
      mel: { inst: 'kalimba', vel: 0.75, notes: 'r/12 | C5/2 D5/2 r/2 F5/2 G5/2 A5/2 | r/12 | r/12' },
      comp: { inst: '$scurry', pattern: 'scurry68', vel: 0.42, reg: [57, 76] },
      bass: { pattern: 'dotted', vel: 0.75 },
      perc: 'o.....b...b.|o.....b...b.|o.....b.b.b.|o.b.b.o.b.b.', percVel: 0.8 },
    { tag: 'A3', bars: 8, dyn: 0.8,
      chords: 'Dm | C | Bb | A7 | Dm | C | Bb A7 | Dm',
      mel: { inst: '$lead', vel: 0.85, notes:
        'D5/2 E5/2 F5/2 A5/4 F5/2 | G5/2 F5/2 E5/2 C5/6 | F5/2 E5/2 D5/2 Bb4/4 D5/2 | C#5/2 D5/2 E5/2 A4/6 |'
        + ' D5/2 E5/2 F5/2 A5/4 F5/2 | G5/2 A5/2 G5/2 E5/6 | F5/4 D5/2 E5/4 C#5/2 | D5/6 r/6' },
      counter: { inst: 'kalimba', vel: 0.52, notes:
        'r/12 | r/8 E5/2 G5/2 | r/12 | r/8 C#5/2 E5/2 | r/12 | r/8 C5/2 E5/2 | r/12 | r/6 A4/2 D5/2 F5/2' },
      comp: { inst: '$scurry', pattern: 'scurry68', vel: 0.42, reg: [57, 76] },
      bass: { pattern: 'dotted', vel: 0.85 },
      pad: { vel: 0.32, reg: [53, 70] },
      perc: 'o.....b...b.|o.....b.b...', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'Dm | A7sus4',
      mel: { inst: '$lead', vel: 0.65, notes: 'D5/2 E5/2 F5/2 A5/6 | r/12' },
      comp: { inst: '$scurry', pattern: 'scurry68', vel: 0.4, reg: [57, 76] },
      bass: { pattern: 'dotted', vel: 0.7 } },
  ],
};

const FIELD_TRIP = {
  id: 'surface-fieldtrip', name: 'Field Trip', key: 'D major', bpm: 126, beats: 4, spb: 4, swing8: 0.1,
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    answer: ['kalimba', 'marimba', 'musicbox'],
    aComp: ['strum', 'tresillo'],
    groove: ['k.h...h.k.h...h.', 'k.h...h.k...h.h.'],
    graces: [true, false],
  },
  sections: [
    { tag: 'intro', bars: 4, dyn: 0.5,
      chords: 'D | D | G | A7sus4',
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.7 },
      perc: 'k.......k.......', percVel: 0.75 },
    { tag: 'A', bars: 8, dyn: 0.7,
      chords: 'D | G | Em7 | A7 | D | B7 | Em7 A7 | D',
      mel: { inst: '$lead', vel: 0.85, graces: '$graces', notes:
        'A4/4 D5/3 E5/1 F#5/6 r/2 | G5/2 F#5/2 E5/2 D5/2 B4/8 | B4/4 E5/3 F#5/1 G5/6 r/2 | F#5/2 E5/2 C#5/2 A4/2 E5/8 |'
        + ' A4/4 D5/3 E5/1 F#5/6 r/2 | g:C#5 D#5/2 F#5/2 A5/2 F#5/2 B4/8 | E5/4 G5/4 F#5/2 E5/2 C#5/4 | D5/8 r/8' },
      comp: { inst: 'guitar', pattern: '$aComp', vel: 0.48, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.8 },
      perc: '$groove', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.78,
      chords: 'D | G | Em7 | A7 | D | B7 | Em7 A7 | D',
      mel: { inst: '$lead', vel: 0.85, graces: '$graces', notes:
        'A4/4 D5/3 E5/1 F#5/6 r/2 | G5/2 F#5/2 E5/2 D5/2 B4/8 | B4/4 E5/3 F#5/1 G5/6 r/2 | F#5/2 E5/2 C#5/2 A4/2 E5/8 |'
        + ' A4/4 D5/3 E5/1 F#5/6 r/2 | g:C#5 D#5/2 F#5/2 A5/2 F#5/2 B4/8 | E5/4 G5/4 F#5/2 E5/2 C#5/4 | D5/8 r/8' },
      counter: { inst: '$answer', vel: 0.52, notes:
        'r/16 | r/10 D5/2 G5/2 B5/2 | r/16 | r/10 A5/2 G5/2 E5/2 | r/16 | r/10 D#5/2 F#5/2 A5/2 | r/16 | r/8 A4/2 D5/2 F#5/4' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.46, reg: [52, 71], max: 3 },
      bass: { pattern: 'walk', vel: 0.8 },
      perc: 'k.h.s.h.k.h.s.h.', percVel: 0.78 },
    { tag: 'B', bars: 8, dyn: 0.7,
      chords: 'Bm7 | Gmaj7 | Em7 | A7 | Bm7 | G | Em7 | A7sus4 A7',
      mel: { inst: '$answer', vel: 0.85, notes:
        'A4/2 B4/2 r/2 D5/2 E5/2 F#5/6 | E5/4 D5/4 B4/8 | G4/2 A4/2 r/2 B4/2 D5/2 E5/6 | C#5/4 E5/4 A4/8 |'
        + ' A4/2 B4/2 r/2 D5/2 E5/2 F#5/6 | G5/4 F#5/4 D5/8 | E5/4 B4/4 G4/4 E4/4 | D5/6 C#5/2 A4/8' },
      comp: { inst: 'marimba', pattern: 'chick', vel: 0.42 },
      bass: { pattern: 'root5', vel: 0.75 },
      pad: { vel: 0.48, reg: [53, 70] },
      perc: '..h...h...h...h.', percVel: 0.75 },
    { tag: 'bridge', bars: 4, dyn: 0.62,
      chords: 'Gmaj7/A | A7 | Gmaj7/A | A7',
      mel: { inst: 'kalimba', vel: 0.75, notes: 'A4/2 B4/2 r/2 D5/2 E5/2 F#5/6 | r/16 | B4/2 C#5/2 r/2 E5/2 F#5/2 A5/6 | r/16' },
      comp: { inst: 'marimba', pattern: 'chick', vel: 0.4 },
      bass: { pattern: 'root5', pedal: 'A2', vel: 0.75 },
      pad: { vel: 0.5, reg: [55, 72] },
      perc: 'k...k...k...k...|k...k...k...k...|k.h.k.h.k.h.k.h.|k.h.k.h.k.h.kkhk', percVel: 0.75 },
    { tag: 'A3', bars: 8, dyn: 0.88,
      chords: 'D | G | Em7 | A7 | D | B7 | Em7 A7 | D',
      mel: { inst: '$lead', vel: 0.85, graces: '$graces', notes:
        'A4/4 D5/3 E5/1 F#5/6 r/2 | G5/2 F#5/2 E5/2 D5/2 B4/8 | B4/4 E5/3 F#5/1 G5/6 r/2 | F#5/2 E5/2 C#5/2 A4/2 E5/8 |'
        + ' A4/4 D5/3 E5/1 F#5/6 r/2 | g:C#5 D#5/2 F#5/2 A5/2 F#5/2 B4/8 | E5/4 G5/4 F#5/2 E5/2 C#5/4 | D5/8 r/8' },
      counter: { inst: '$answer', vel: 0.55, notes:
        'r/16 | r/10 D5/2 G5/2 B5/2 | r/16 | r/10 A5/2 G5/2 E5/2 | r/16 | r/10 D#5/2 F#5/2 A5/2 | r/16 | r/8 A4/2 D5/2 F#5/4' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.48, reg: [52, 71], max: 3 },
      bass: { pattern: 'walk', vel: 0.85 },
      perc: 'k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k.h.s.h.k.h.s.h.|k...............',
      percVel: 0.8 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'D | A7sus4',
      mel: { inst: '$answer', vel: 0.6, notes: 'r/8 A4/2 B4/2 D5/4 | E5/8 r/8' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.45, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.7 } },
  ],
};


// HACKLES UP — the first boss track (its name answers Whiskers Up, the first piece a sqwirl
// hears). E minor, 4/4 at 138. Pizzicato strings saw away at a 3+3+2 ostinato from the first
// beat; a big hand drum beats under them. The tune is the SQWIRL MOTIF turned fierce: low on the
// bassoon, D E . G A B over E minor (the same five notes, now the flat seventh up to the fifth),
// answered by a fall to the root. In A2 the clarinet doubles it an octave up and the drum gains
// a backbeat. B raises the stakes: a flute's long minor line over a diminished seventh and a
// half-diminished chord, the squeezebox stabbing like a bandoneón. A four-bar break of drums
// builds to a roll, and the last A is the loudest, busiest thing in the game.
const HACKLES = {
  id: 'danger-hackles', name: 'Hackles Up', key: 'E minor', bpm: 138, beats: 4, spb: 4, swing8: 0,
  danger: true,
  variants: {
    double: ['reed', 'reed', 'ocarina'],
    stakes: ['flute', 'ocarina'],
    stabs: ['accordion', 'accordion', 'guitar'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.7,
      chords: 'Em | B7',
      ost: { inst: 'pizz', vel: 0.7, notes:
        'E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | D#4/2! B4/2 D#4/2 F#4/2! B4/2 D#4/2 A4/2! B4/2' },
      bass: { pattern: 'gallop', vel: 0.75 },
      perc: 'D.......d.......', percVel: 0.8 },
    { tag: 'A', bars: 8, dyn: 0.8,
      chords: 'Em | Em | C | B7 | Em | Em | Am6 B7 | Em',
      mel: { inst: 'bassoon', vel: 0.95, notes:
        'D3/2 E3/2 r/2 G3/2 A3/2 B3/6 | r/4 B3/2 A3/2 G3/2 F#3/2 E3/4 | D3/2 E3/2 r/2 G3/2 A3/2 B3/6 | r/4 C4/2 B3/2 A3/2 F#3/2 D#3/4 |'
        + ' D3/2 E3/2 r/2 G3/2 A3/2 B3/2 E4/4 | E4/2 B3/2 G3/2 E3/2 r/8 | C4/4 A3/4 B3/4 D#4/4 | E4/4 r/12' },
      counter: { inst: '$double', vel: 0.45, notes:
        'D4/2 E4/2 r/2 G4/2 A4/2 B4/6 | r/4 B4/2 A4/2 G4/2 F#4/2 E4/4 | D4/2 E4/2 r/2 G4/2 A4/2 B4/6 | r/4 C5/2 B4/2 A4/2 F#4/2 D#4/4 |'
        + ' D4/2 E4/2 r/2 G4/2 A4/2 B4/2 E5/4 | E5/2 B4/2 G4/2 E4/2 r/8 | C5/4 A4/4 B4/4 D#5/4 | E5/4 r/12' },
      ost: { inst: 'pizz', vel: 0.54, notes:
        'E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! C5/2 E4/2 G4/2! C5/2 E4/2 D5/2! C5/2 | D#4/2! B4/2 D#4/2 F#4/2! B4/2 D#4/2 A4/2! B4/2 |'
        + ' E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! A4/2 C5/2 F#4/2! A4/2 D#4/2 F#4/2! B4/2 | E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2' },
      bass: { pattern: 'gallop', vel: 0.85 },
      perc: 'D..d..d.D..d..d.', percVel: 0.75 },
    { tag: 'A2', bars: 8, dyn: 0.86,
      chords: 'Em | Em | C | B7 | Em | Em | Am6 B7 | Em',
      mel: { inst: 'bassoon', vel: 0.95, notes:
        'D3/2 E3/2 r/2 G3/2 A3/2 B3/6 | r/4 B3/2 A3/2 G3/2 F#3/2 E3/4 | D3/2 E3/2 r/2 G3/2 A3/2 B3/6 | r/4 C4/2 B3/2 A3/2 F#3/2 D#3/4 |'
        + ' D3/2 E3/2 r/2 G3/2 A3/2 B3/2 E4/4 | E4/2 B3/2 G3/2 E3/2 r/8 | C4/4 A3/4 B3/4 D#4/4 | E4/4 r/12' },
      counter: { inst: '$double', vel: 0.62, notes:
        'D4/2 E4/2 r/2 G4/2 A4/2 B4/6 | r/4 B4/2 A4/2 G4/2 F#4/2 E4/4 | D4/2 E4/2 r/2 G4/2 A4/2 B4/6 | r/4 C5/2 B4/2 A4/2 F#4/2 D#4/4 |'
        + ' D4/2 E4/2 r/2 G4/2 A4/2 B4/2 E5/4 | E5/2 B4/2 G4/2 E4/2 r/8 | C5/4 A4/4 B4/4 D#5/4 | E5/4 r/12' },
      ost: { inst: 'pizz', vel: 0.62, notes:
        'E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! C5/2 E4/2 G4/2! C5/2 E4/2 D5/2! C5/2 | D#4/2! B4/2 D#4/2 F#4/2! B4/2 D#4/2 A4/2! B4/2 |'
        + ' E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! A4/2 C5/2 F#4/2! A4/2 D#4/2 F#4/2! B4/2 | E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2' },
      comp: { inst: '$stabs', pattern: 'stab', vel: 0.5, reg: [52, 72], max: 3 },
      bass: { pattern: 'gallop', vel: 0.88 },
      perc: 'D..dt.d.D..dt.d.', percVel: 0.85 },
    { tag: 'B', bars: 8, dyn: 0.8,
      chords: 'Am | D#dim7 | Em/B | C | Am | F#m7b5 | B7sus4 | B7',
      mel: { inst: '$stakes', vel: 0.88, notes:
        'C5/6 B4/2 A4/8 | F#5/6 E5/2 D#5/8 | E5/6 G5/2 B5/8 | A5/4 G5/4 E5/8 |'
        + ' C5/6 B4/2 A4/8 | A5/6 E5/2 F#5/8 | E5/8 F#5/8 | D#5/8 r/8' },
      ost: { inst: 'pizz', vel: 0.58, notes:
        'E4/2! A4/2 C5/2 E4/2! A4/2 C5/2 E5/2! A4/2 | D#4/2! F#4/2 A4/2 D#4/2! F#4/2 A4/2 C5/2! A4/2 | E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! C5/2 E4/2 G4/2! C5/2 E4/2 B4/2! C5/2 |'
        + ' E4/2! A4/2 C5/2 E4/2! A4/2 C5/2 E5/2! A4/2 | F#4/2! A4/2 C5/2 E4/2! A4/2 C5/2 E5/2! C5/2 | E4/2! A4/2 B4/2 F#4/2! A4/2 B4/2 E5/2! B4/2 | D#4/2! B4/2 D#4/2 F#4/2! B4/2 D#4/2 A4/2! B4/2' },
      comp: { inst: '$stabs', pattern: 'stab', vel: 0.48, reg: [52, 72], max: 3 },
      bass: { pattern: 'half', vel: 0.8 },
      pad: { vel: 0.45, reg: [50, 66] },
      perc: 'D.......t.......', percVel: 0.8 },
    { tag: 'break', bars: 4, dyn: 0.78,
      chords: 'C | C | D#dim7 | B7',
      mel: { inst: '$double', vel: 0.8, notes: 'r/16 | D4/2 E4/2 r/2 G4/2 A4/2 B4/6 | r/16 | r/16' },
      ost: { inst: 'pizz', vel: 0.6, notes:
        'E4/2! C5/2 E4/2 G4/2! C5/2 E4/2 D5/2! C5/2 | E4/2! C5/2 E4/2 G4/2! C5/2 E4/2 D5/2! C5/2 | D#4/2! F#4/2 A4/2 D#4/2! F#4/2 A4/2 C5/2! A4/2 | D#4/2! B4/2 D#4/2 F#4/2! B4/2 D#4/2 A4/2! B4/2' },
      bass: { pattern: 'gallop', vel: 0.85 },
      perc: 'D...d...D...d...|D.d.d.d.D.d.d.d.|D.dd.ddoD.dd.ddo|DoooDoooDoooOOOO', percVel: 0.85 },
    { tag: 'A3', bars: 8, dyn: 0.94,
      chords: 'Em | Em | C | B7 | Em | Em | Am6 B7 | Em',
      mel: { inst: 'bassoon', vel: 0.95, notes:
        'D3/2 E3/2 r/2 G3/2 A3/2 B3/6 | r/4 B3/2 A3/2 G3/2 F#3/2 E3/4 | D3/2 E3/2 r/2 G3/2 A3/2 B3/6 | r/4 C4/2 B3/2 A3/2 F#3/2 D#3/4 |'
        + ' D3/2 E3/2 r/2 G3/2 A3/2 B3/2 E4/4 | E4/2 B3/2 G3/2 E3/2 r/8 | C4/4 A3/4 B3/4 D#4/4 | E4/4 r/12' },
      counter: { inst: '$double', vel: 0.66, notes:
        'D4/2 E4/2 r/2 G4/2 A4/2 B4/6 | r/4 B4/2 A4/2 G4/2 F#4/2 E4/4 | D4/2 E4/2 r/2 G4/2 A4/2 B4/6 | r/4 C5/2 B4/2 A4/2 F#4/2 D#4/4 |'
        + ' D4/2 E4/2 r/2 G4/2 A4/2 B4/2 E5/4 | E5/2 B4/2 G4/2 E4/2 r/8 | C5/4 A4/4 B4/4 D#5/4 | E5/4 r/12' },
      ost: { inst: 'pizz', vel: 0.64, notes:
        'E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! C5/2 E4/2 G4/2! C5/2 E4/2 D5/2! C5/2 | D#4/2! B4/2 D#4/2 F#4/2! B4/2 D#4/2 A4/2! B4/2 |'
        + ' E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | E4/2! A4/2 C5/2 F#4/2! A4/2 D#4/2 F#4/2! B4/2 | E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2' },
      comp: { inst: '$stabs', pattern: 'stab', vel: 0.55, reg: [52, 72], max: 3 },
      bass: { pattern: 'gallop', vel: 0.92 },
      perc: 'D..dt.dhD..dt.dh', percVel: 0.9 },
    { tag: 'tag', bars: 2, dyn: 0.72,
      chords: 'Em | B7',
      ost: { inst: 'pizz', vel: 0.66, notes:
        'E4/2! B4/2 E4/2 G4/2! B4/2 E4/2 D5/2! B4/2 | D#4/2! B4/2 D#4/2 F#4/2! B4/2 D#4/2 A4/2! B4/2' },
      bass: { pattern: 'gallop', vel: 0.8 },
      perc: 'D..d..d.D..d..d.|D..d..d.DoooOOOO', percVel: 0.85 },
  ],
};

export const DANGER_SONG_SPECS = [HACKLES];

// ===========================================================================
// The registry. music.js builds FAMILIES from these (with songbook-later.js's) and puts
// FIELD_TRIP at the head of SURFACE_ZONES' rotations.
// ===========================================================================
export const FAMILY_SONG_SPECS = {
  pastoral: [CLOVER, DANDELION, PICNIC],
  grove: [DAPPLED, BRAMBLE],
  cozy: [MARKET, POLKA, WINDOW],
  dungeon: [TIPTOE, TUNNEL],
};
export const SURFACE_LEAD_SPEC = FIELD_TRIP;

const TRIMS = {
  'danger-hackles': 0.87,
  'surface-fieldtrip': 0.89, 'pastoral-clover': 0.92, 'pastoral-dandelion': 0.97, 'pastoral-picnic': 0.94,
  'grove-dappled': 0.85, 'grove-bramble': 1.0, 'cozy-market': 0.93, 'cozy-polka': 1.05, 'cozy-window': 0.92,
  'dungeon-tiptoe': 1.22, 'dungeon-tunnel': 0.88,
};
for (const spec of [...Object.values(FAMILY_SONG_SPECS).flat(), FIELD_TRIP, ...DANGER_SONG_SPECS]) spec.trim = TRIMS[spec.id] || 1;
