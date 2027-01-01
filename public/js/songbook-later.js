
// ===========================================================================
// DEEP ROOTS — the Hollowed Roots and the Hollow Deep: heavy, earthy, low, a groove you feel.
// ===========================================================================

// ROOTBOUND — the Hollowed Roots. C minor, 4/4 at 100: a half-time groove on a frame drum and a
// conga, marimba rolling low, and a clarinet in its dark chalumeau register singing a sighing tune
// (G~ Ab G Eb | F~ G D~~) over the old Andalusian walk down (Cm Bb Ab G). In B the motif rises
// out of the minor pentatonic (Bb C . Eb F G over Cm7) on a vibraphone, a glimmer in the dark.
const ROOTBOUND = {
  id: 'deeproots-rootbound', name: 'Rootbound', key: 'C minor', bpm: 100, beats: 4, spb: 4, swing8: 0.1,
  variants: {
    glim: ['vibes', 'kalimba'],
    bVoice: ['vibes', 'marimba'],
    drum: ['D.....o.d...o...', 'D.....o.d..oo...'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.52,
      chords: 'Cm | G7',
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.44, reg: [48, 67] },
      bass: { pattern: 'half', vel: 0.8 },
      perc: 'D.....o.........', percVel: 0.75 },
    { tag: 'A', bars: 8, dyn: 0.7,
      chords: 'Cm | Bb | Ab | G7 | Cm | Bb | Ab G7 | Cm',
      mel: { inst: 'reed', vel: 0.88, notes:
        'G4/6 Ab4/2 G4/4 Eb4/4 | F4/6 G4/2 D4/8 | Eb4/6 F4/2 Eb4/4 C4/4 | B3/8 D4/4 F4/4 |'
        + ' G4/6 Ab4/2 G4/4 C5/4 | D5/6 C5/2 Bb4/8 | C5/4 Ab4/4 B4/4 G4/4 | C5/8 r/8' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.42, reg: [48, 67] },
      bass: { pattern: 'half', vel: 0.85 },
      perc: '$drum', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.76,
      chords: 'Cm | Bb | Ab | G7 | Cm | Bb | Ab G7 | Cm',
      mel: { inst: 'reed', vel: 0.88, notes:
        'G4/6 Ab4/2 G4/4 Eb4/4 | F4/6 G4/2 D4/8 | Eb4/6 F4/2 Eb4/4 C4/4 | B3/8 D4/4 F4/4 |'
        + ' G4/6 Ab4/2 G4/4 C5/4 | D5/6 C5/2 Bb4/8 | C5/4 Ab4/4 B4/4 G4/4 | C5/8 r/8' },
      counter: { inst: '$glim', vel: 0.5, notes:
        'r/16 | r/10 D5/2 F5/2 Bb5/2 | r/16 | r/8 G4/2 B4/2 D5/4 | r/16 | r/10 F5/2 D5/2 Bb4/2 | r/16 | r/8 Eb5/2 G5/2 C6/4' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.42, reg: [48, 67] },
      bass: { pattern: 'half', vel: 0.85 },
      pad: { vel: 0.36, reg: [50, 66] },
      perc: 'D.....o.d...o...', percVel: 0.8 },
    { tag: 'B', bars: 8, dyn: 0.72,
      chords: 'Cm7 | Fm7 | Bb7 | Eb6 | Ab6 | Fm7 | Dm7b5 | G7',
      mel: { inst: '$bVoice', vel: 0.85, notes:
        'Bb3/2 C4/2 r/2 Eb4/2 F4/2 G4/6 | Ab4/4 F4/4 C4/8 | D4/2 F4/2 r/2 Ab4/2 Bb4/2 D5/6 | G4/4 Eb4/4 Bb3/8 |'
        + ' C4/2 Eb4/2 r/2 G4/2 Ab4/2 C5/6 | Ab4/4 G4/4 F4/8 | F4/4 Ab4/4 D4/8 | B3/6 D4/2 G4/8' },
      comp: { inst: 'guitar', pattern: 'tresillo', vel: 0.46, reg: [50, 67], max: 3 },
      bass: { pattern: 'root5', vel: 0.8 },
      pad: { vel: 0.46, reg: [50, 66] },
      perc: 'o.......o.......', percVel: 0.75 },
    { tag: 'A3', bars: 8, dyn: 0.84,
      chords: 'Cm | Bb | Ab | G7 | Cm | Bb | Ab G7 | Cm',
      mel: { inst: 'reed', vel: 0.88, notes:
        'G4/6 Ab4/2 G4/4 Eb4/4 | F4/6 G4/2 D4/8 | Eb4/6 F4/2 Eb4/4 C4/4 | B3/8 D4/4 F4/4 |'
        + ' G4/6 Ab4/2 G4/4 C5/4 | D5/6 C5/2 Bb4/8 | C5/4 Ab4/4 B4/4 G4/4 | C5/8 r/8' },
      counter: { inst: '$glim', vel: 0.52, notes:
        'r/16 | r/10 D5/2 F5/2 Bb5/2 | r/16 | r/8 G4/2 B4/2 D5/4 | r/16 | r/10 F5/2 D5/2 Bb4/2 | r/16 | r/8 Eb5/2 G5/2 C6/4' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.44, reg: [48, 67] },
      bass: { pattern: 'half', vel: 0.9 },
      pad: { vel: 0.36, reg: [50, 66] },
      perc: 'D..o..o.d...o.o.', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.52,
      chords: 'Cm | G7sus4',
      mel: { inst: 'reed', vel: 0.75, notes: 'G4/6 Ab4/2 G4/8 | r/16' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.4, reg: [48, 67] },
      bass: { pattern: 'half', vel: 0.75 },
      perc: 'D...............', percVel: 0.7 },
  ],
};

// HOLLOW WALTZ — the Hollow Deep, a carousel in a cave. G minor, 3/4 at 120 (STAKES): a pizzicato
// tune that turns on its upper neighbour (G A G D), a bassoon's "oom" and a marimba's
// "pah-pah", a conga and a bongo. The minor waltz is uneasy and the tempo keeps you moving. In B a
// music box finds the motif in the relative major (C D . F G A over F), a lantern in the hollow.
const HOLLOW_WALTZ = {
  id: 'deeproots-hollowwaltz', name: 'Hollow Waltz', key: 'G minor', bpm: 120, beats: 3, spb: 4, swing8: 0,
  intensity: 'stakes',
  variants: {
    oom: ['bassoon', 'bassoon', 'pizzbass'],
    twinkle: ['musicbox', 'kalimba'],
    skins: ['o...b...b...', 'o...b..bb...'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'Gm | D7',
      comp: { inst: 'marimba', pattern: 'pahpah', vel: 0.38, reg: [55, 72], max: 3 },
      bass: { inst: '$oom', pattern: 'waltz', vel: 0.8 },
      perc: 'o...........', percVel: 0.75 },
    { tag: 'A', bars: 8, dyn: 0.72,
      chords: 'Gm | D7 | Gm | Cm | Gm | D7 | Gm | D7',
      mel: { inst: 'pizz', vel: 1, notes:
        'G4/4 A4/2 G4/2 D5/4 | C5/4 A4/2 F#4/2 D4/4 | G4/4 A4/2 G4/2 Bb4/4 | Eb5/8 C5/4 |'
        + ' D5/4 C#5/2 D5/2 G5/4 | F#5/4 D5/2 C5/2 A4/4 | Bb4/4 A4/2 G4/2 D4/4 | F#4/8 r/4' },
      comp: { inst: 'marimba', pattern: 'pahpah', vel: 0.37, reg: [55, 72], max: 3 },
      bass: { inst: '$oom', pattern: 'waltz', vel: 0.85 },
      perc: '$skins', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.78,
      chords: 'Gm | D7 | Gm | Cm | Gm | D7 | Gm | D7',
      mel: { inst: 'pizz', vel: 1, notes:
        'G4/4 A4/2 G4/2 D5/4 | C5/4 A4/2 F#4/2 D4/4 | G4/4 A4/2 G4/2 Bb4/4 | Eb5/8 C5/4 |'
        + ' D5/4 C#5/2 D5/2 G5/4 | F#5/4 D5/2 C5/2 A4/4 | Bb4/4 A4/2 G4/2 D4/4 | F#4/8 r/4' },
      counter: { inst: '$twinkle', vel: 0.48, notes:
        'r/12 | r/12 | r/12 | r/8 G5/2 Bb5/2 | r/12 | r/12 | r/12 | r/8 A5/2 C6/2' },
      comp: { inst: 'marimba', pattern: 'pahpah', vel: 0.37, reg: [55, 72], max: 3 },
      bass: { inst: '$oom', pattern: 'waltz', vel: 0.85 },
      pad: { vel: 0.32, reg: [53, 70] },
      perc: 'o...b...b...|o...b..bb...', percVel: 0.8 },
    { tag: 'B', bars: 8, dyn: 0.74,
      chords: 'F | Bb | Eb | Bb | Cm | D7 | Gm | D7',
      mel: { inst: 'musicbox', vel: 0.85, notes:
        'C5/2 D5/2 r/2 F5/2 G5/2 A5/2 | D5/8 F5/4 | G5/4 Eb5/4 Bb4/4 | D5/12 |'
        + ' Eb5/4 G5/4 C5/4 | F#5/4 A5/4 D5/4 | G5/4 Bb4/4 D5/4 | C5/4 D5/4 A4/4' },
      comp: { inst: 'pizz', pattern: 'waltz', vel: 0.44, reg: [55, 74] },
      bass: { pattern: 'waltz', vel: 0.8 },
      pad: { vel: 0.44, reg: [53, 70] },
      perc: 'o...........', percVel: 0.75 },
    { tag: 'A3', bars: 8, dyn: 0.86,
      chords: 'Gm | D7 | Gm | Cm | Gm | D7 | Gm | D7',
      mel: { inst: 'pizz', vel: 1, notes:
        'G4/4 A4/2 G4/2 D5/4 | C5/4 A4/2 F#4/2 D4/4 | G4/4 A4/2 G4/2 Bb4/4 | Eb5/8 C5/4 |'
        + ' D5/4 C#5/2 D5/2 G5/4 | F#5/4 D5/2 C5/2 A4/4 | Bb4/4 A4/2 G4/2 D4/4 | F#4/8 r/4' },
      counter: { inst: '$twinkle', vel: 0.5, notes:
        'r/12 | r/12 | r/12 | r/8 G5/2 Bb5/2 | r/12 | r/12 | r/12 | r/8 A5/2 C6/2' },
      comp: { inst: 'marimba', pattern: 'pahpah', vel: 0.38, reg: [55, 72], max: 3 },
      bass: { inst: '$oom', pattern: 'waltz', vel: 0.9 },
      pad: { vel: 0.32, reg: [53, 70] },
      perc: 'o..bb...b.b.|o...b.bbb...', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'Gm | D7',
      mel: { inst: 'pizz', vel: 0.9, notes: 'G4/4 A4/2 G4/2 D5/4 | r/12' },
      comp: { inst: 'marimba', pattern: 'pahpah', vel: 0.35, reg: [55, 72], max: 3 },
      bass: { inst: '$oom', pattern: 'waltz', vel: 0.75 },
      perc: 'o...........', percVel: 0.7 },
  ],
};

// ===========================================================================
// CORRUPTED — the Rotheart and the Sunless Root. Genuinely uneasy: a heartbeat under everything
// (pulse 'heart': a kick on every bar's downbeat, the bar a heartbeat long, locked to ambient.js's
// amber wash), the flat second, the tritone, a chromatic creep. A sqwirl's dread, not a horror film.
// ===========================================================================

// HEARTROT — the Rotheart. E minor leaning phrygian, 4/4 at 100 (a bar is 2.4 s, one heartbeat;
// STAKES). The flute creeps up the chord and slips through the tritone on its way to the fifth
// (E G Bb B~), answered from the flat second (F); a vibraphone trembles the chords, a bassoon
// answers from far below. B is the motif in A minor (G A . C D E) over the Neapolitan B flat.
const HEARTROT = {
  id: 'corrupted-heartrot', name: 'Heartrot', key: 'E phrygian', bpm: 100, beats: 4, spb: 4, swing8: 0,
  intensity: 'stakes', pulse: 'heart',
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    bVoice: ['ocarina', 'flute'],
    shimmer: ['vibes', 'vibes', 'marimba'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'Em | F/E',
      comp: { inst: '$shimmer', pattern: 'roll', vel: 0.42, reg: [52, 72] },
      bass: { pattern: 'half', vel: 0.8 },
      pad: { vel: 0.4, reg: [50, 66] },
      perc: 'K.k.............', percVel: 0.8 },
    { tag: 'A', bars: 8, dyn: 0.72,
      chords: 'Em | F | Em7 | F | Am | F | Dm | B7',
      mel: { inst: '$lead', vel: 0.85, notes:
        'E4/4 G4/4 Bb4/2 B4/6 | C5/4 A4/4 F4/8 | E4/4 G4/4 Bb4/2 B4/2 D5/4 | C5/8 r/8 |'
        + ' A4/4 C5/4 Eb5/2 E5/6 | F5/4 E5/4 C5/8 | D5/4 F5/2 E5/2 D5/4 B4/4 | D#5/8 r/8' },
      comp: { inst: '$shimmer', pattern: 'roll', vel: 0.4, reg: [52, 72] },
      bass: { pattern: 'half', vel: 0.85 },
      pad: { vel: 0.36, reg: [50, 66] },
      perc: 'K.k.....d.......', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.78,
      chords: 'Em | F | Em7 | F | Am | F | Dm | B7',
      mel: { inst: '$lead', vel: 0.85, notes:
        'E4/4 G4/4 Bb4/2 B4/6 | C5/4 A4/4 F4/8 | E4/4 G4/4 Bb4/2 B4/2 D5/4 | C5/8 r/8 |'
        + ' A4/4 C5/4 Eb5/2 E5/6 | F5/4 E5/4 C5/8 | D5/4 F5/2 E5/2 D5/4 B4/4 | D#5/8 r/8' },
      counter: { inst: 'bassoon', vel: 0.55, notes:
        'r/16 | r/16 | r/16 | r/8 C3/2 F3/2 A3/4 | r/16 | r/16 | r/16 | r/8 B2/2 D#3/2 F#3/4' },
      comp: { inst: '$shimmer', pattern: 'roll', vel: 0.4, reg: [52, 72] },
      bass: { pattern: 'half', vel: 0.85 },
      pad: { vel: 0.36, reg: [50, 66] },
      perc: 'K.k.....d...d...', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.74,
      chords: 'Am | F | Dm | E7 | Am | F | Bb | E7',
      mel: { inst: '$bVoice', vel: 0.85, notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | F5/4 E5/4 C5/8 | F4/2 A4/2 r/2 D5/2 E5/2 F5/6 | G#5/4 E5/4 B4/8 |'
        + ' G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | A5/4 G5/4 F5/8 | F5/4 D5/4 Bb4/8 | G#4/8 B4/8' },
      comp: { inst: '$shimmer', pattern: 'roll', vel: 0.4, reg: [52, 72] },
      bass: { pattern: 'root5', vel: 0.8 },
      pad: { vel: 0.44, reg: [50, 66] },
      perc: 'K.......d.......', percVel: 0.78 },
    { tag: 'A3', bars: 8, dyn: 0.86,
      chords: 'Em | F | Em7 | F | Am | F | Dm | B7',
      mel: { inst: '$lead', vel: 0.85, notes:
        'E4/4 G4/4 Bb4/2 B4/6 | C5/4 A4/4 F4/8 | E4/4 G4/4 Bb4/2 B4/2 D5/4 | C5/8 r/8 |'
        + ' A4/4 C5/4 Eb5/2 E5/6 | F5/4 E5/4 C5/8 | D5/4 F5/2 E5/2 D5/4 B4/4 | D#5/8 r/8' },
      counter: { inst: 'bassoon', vel: 0.58, notes:
        'r/16 | r/16 | r/16 | r/8 C3/2 F3/2 A3/4 | r/16 | r/16 | r/16 | r/8 B2/2 D#3/2 F#3/4' },
      comp: { inst: '$shimmer', pattern: 'roll', vel: 0.42, reg: [52, 72] },
      bass: { pattern: 'half', vel: 0.9 },
      pad: { vel: 0.38, reg: [50, 66] },
      perc: 'K.k.d...d.k.d...', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'Em | B7',
      mel: { inst: '$lead', vel: 0.75, notes: 'E4/4 G4/4 Bb4/2 B4/6 | r/16' },
      comp: { inst: '$shimmer', pattern: 'roll', vel: 0.38, reg: [52, 72] },
      bass: { pattern: 'half', vel: 0.75 },
      perc: 'K.k.............', percVel: 0.75 },
  ],
};

// SUNLESS CRAWL — the Sunless Root. C minor, a slow 12/8 shuffle at 108 (a bar is 2.22 s, one
// heartbeat). A bassoon crawls up the minor seventh chord and down again, bluesy, with the flat
// fifth of an Ab7 for company; a music box answers it from somewhere it should not be. B is the
// motif on a clarinet in the relative major (Bb C . Eb F G), the one warm minute down here.
const SUNLESS = {
  id: 'corrupted-sunless', name: 'Sunless Crawl', key: 'C minor', bpm: 108, beats: 4, spb: 3, swing8: 0,
  pulse: 'heart',
  variants: {
    music: ['musicbox', 'musicbox', 'kalimba'],
    comp: ['guitar', 'marimba'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.52,
      chords: 'Cm | G7',
      comp: { inst: '$comp', pattern: 'shuffle', vel: 0.46, reg: [52, 70], max: 3 },
      bass: { pattern: 'dotted', vel: 0.8 },
      perc: 'K...........', percVel: 0.75 },
    { tag: 'A', bars: 8, dyn: 0.7,
      chords: 'Cm7 | Fm | Cm | G7 | Ab7 | G7 | Cm:6 G7:6 | G7',
      mel: { inst: 'bassoon', vel: 0.92, notes:
        'C4/3 Eb4/2 G4/1 Bb4/6 | Ab4/3 G4/2 F4/1 C4/6 | C4/3 Eb4/2 G4/1 C5/6 | B4/3 Ab4/2 G4/1 F4/3 D4/3 |'
        + ' Ab4/3 C5/2 Ab4/1 Gb4/6 | F4/3 D4/3 B3/6 | C4/3 Eb4/3 D4/3 B3/3 | G3/6 r/6' },
      comp: { inst: '$comp', pattern: 'shuffle', vel: 0.44, reg: [52, 70], max: 3 },
      bass: { pattern: 'dotted', vel: 0.85 },
      perc: 'K.....n.....', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.76,
      chords: 'Cm7 | Fm | Cm | G7 | Ab7 | G7 | Cm:6 G7:6 | G7',
      mel: { inst: 'bassoon', vel: 0.92, notes:
        'C4/3 Eb4/2 G4/1 Bb4/6 | Ab4/3 G4/2 F4/1 C4/6 | C4/3 Eb4/2 G4/1 C5/6 | B4/3 Ab4/2 G4/1 F4/3 D4/3 |'
        + ' Ab4/3 C5/2 Ab4/1 Gb4/6 | F4/3 D4/3 B3/6 | C4/3 Eb4/3 D4/3 B3/3 | G3/6 r/6' },
      counter: { inst: '$music', vel: 0.46, notes:
        'r/8 G5/2 Eb5/2 | r/12 | r/8 G5/2 C6/2 | r/12 | r/8 Eb5/2 C5/2 | r/12 | r/12 | r/6 B4/2 D5/2 F5/2' },
      comp: { inst: '$comp', pattern: 'shuffle', vel: 0.44, reg: [52, 70], max: 3 },
      bass: { pattern: 'dotted', vel: 0.85 },
      pad: { vel: 0.34, reg: [50, 66] },
      perc: 'K.....n.....', percVel: 0.8 },
    { tag: 'B', bars: 8, dyn: 0.72,
      chords: 'Ebmaj7 | Cm7 | Ab6 | G7 | Ebmaj7 | Cm7 | Dm7b5 | G7',
      mel: { inst: 'reed', vel: 0.85, notes:
        'Bb3/2 C4/1 r/2 Eb4/1 F4/2 G4/4 | Bb4/3 G4/3 Eb4/6 | C4/2 Eb4/1 r/2 G4/1 Ab4/2 C5/4 | B4/3 D5/3 G4/6 |'
        + ' Bb3/2 C4/1 r/2 Eb4/1 F4/2 G4/4 | Eb5/3 D5/3 C5/6 | Ab4/3 F4/3 D4/6 | F4/3 D4/3 B3/6' },
      comp: { inst: 'marimba', pattern: 'shuffle', vel: 0.42, reg: [52, 70], max: 3 },
      bass: { pattern: 'dotted', vel: 0.8 },
      pad: { vel: 0.44, reg: [50, 66] },
      perc: 'K...........', percVel: 0.75 },
    { tag: 'A3', bars: 8, dyn: 0.84,
      chords: 'Cm7 | Fm | Cm | G7 | Ab7 | G7 | Cm:6 G7:6 | G7',
      mel: { inst: 'bassoon', vel: 0.92, notes:
        'C4/3 Eb4/2 G4/1 Bb4/6 | Ab4/3 G4/2 F4/1 C4/6 | C4/3 Eb4/2 G4/1 C5/6 | B4/3 Ab4/2 G4/1 F4/3 D4/3 |'
        + ' Ab4/3 C5/2 Ab4/1 Gb4/6 | F4/3 D4/3 B3/6 | C4/3 Eb4/3 D4/3 B3/3 | G3/6 r/6' },
      counter: { inst: '$music', vel: 0.48, notes:
        'r/8 G5/2 Eb5/2 | r/12 | r/8 G5/2 C6/2 | r/12 | r/8 Eb5/2 C5/2 | r/12 | r/12 | r/6 B4/2 D5/2 F5/2' },
      comp: { inst: '$comp', pattern: 'shuffle', vel: 0.46, reg: [52, 70], max: 3 },
      bass: { pattern: 'dotted', vel: 0.9 },
      pad: { vel: 0.34, reg: [50, 66] },
      perc: 'K..t..n..t..', percVel: 0.82 },
    { tag: 'tag', bars: 2, dyn: 0.52,
      chords: 'Cm7 | G7',
      mel: { inst: 'bassoon', vel: 0.8, notes: 'C4/3 Eb4/2 G4/1 Bb4/6 | r/12' },
      comp: { inst: '$comp', pattern: 'shuffle', vel: 0.42, reg: [52, 70], max: 3 },
      bass: { pattern: 'dotted', vel: 0.75 },
      perc: 'K...........', percVel: 0.75 },
  ],
};

// ===========================================================================
// UNDERBOUGH — the Underbough, the lantern-lit workshop inside the World Tree: the breather
// between the climb's exterior tiers. Wood, clockwork, a reel for when the work is done.
// ===========================================================================

// LANTERNWORK — the workshop at work. G dorian, swung 4/4 at 108: a kalimba's clockwork tune (Bb D F
// D G . | E G E C Bb .), each bar ending on a breath, a marimba's off-beats, a wood block and a
// snap; in the second verse a clarinet hums a slow line under it. B is the motif on a flute in Bb.
const LANTERNWORK = {
  id: 'underbough-lanternwork', name: 'Lanternwork', key: 'G dorian', bpm: 108, beats: 4, spb: 4, swing8: 0.2,
  variants: {
    lead: ['kalimba', 'kalimba', 'musicbox'],
    bVoice: ['flute', 'ocarina'],
    tick: ['t...n...t...n...', 't.....n.t...n...'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.52,
      chords: 'Gm7 | C7',
      comp: { inst: 'marimba', pattern: 'chick', vel: 0.48, reg: [55, 72] },
      bass: { pattern: 'walk', vel: 0.75 },
      perc: 't...n...t...n...', percVel: 0.72 },
    { tag: 'A', bars: 8, dyn: 0.7,
      chords: 'Gm7 | C7 | Gm7 | C7 | Eb6 | D7 | Gm7 C7 | D7',
      mel: { inst: '$lead', vel: 0.9, notes:
        'Bb4/2 D5/2 F5/2 D5/2 G5/4 r/4 | E5/2 G5/2 E5/2 C5/2 Bb4/4 r/4 | Bb4/2 D5/2 F5/2 D5/2 A5/4 r/4 | G5/4 E5/4 C5/8 |'
        + ' G5/2 Bb5/2 G5/2 Eb5/2 F5/4 r/4 | F#5/4 A5/4 D5/8 | Bb4/4 D5/4 E5/4 C5/4 | D5/8 r/8' },
      comp: { inst: 'marimba', pattern: 'chick', vel: 0.46, reg: [55, 72] },
      bass: { pattern: 'walk', vel: 0.82 },
      perc: '$tick', percVel: 0.78 },
    { tag: 'A2', bars: 8, dyn: 0.76,
      chords: 'Gm7 | C7 | Gm7 | C7 | Eb6 | D7 | Gm7 C7 | D7',
      mel: { inst: '$lead', vel: 0.9, notes:
        'Bb4/2 D5/2 F5/2 D5/2 G5/4 r/4 | E5/2 G5/2 E5/2 C5/2 Bb4/4 r/4 | Bb4/2 D5/2 F5/2 D5/2 A5/4 r/4 | G5/4 E5/4 C5/8 |'
        + ' G5/2 Bb5/2 G5/2 Eb5/2 F5/4 r/4 | F#5/4 A5/4 D5/8 | Bb4/4 D5/4 E5/4 C5/4 | D5/8 r/8' },
      counter: { inst: 'reed', vel: 0.48, notes:
        'r/8 D4/8 | r/8 E4/8 | r/8 F4/8 | r/8 G4/8 | r/8 Bb4/8 | r/8 A4/8 | r/8 G4/8 | r/8 F#4/8' },
      comp: { inst: 'marimba', pattern: 'chick', vel: 0.46, reg: [55, 72] },
      bass: { pattern: 'walk', vel: 0.82 },
      pad: { vel: 0.3, reg: [53, 70] },
      perc: 't...n.h.t...n.h.', percVel: 0.78 },
    { tag: 'B', bars: 8, dyn: 0.72,
      chords: 'Bb | F/A | Gm7 | Eb | Bb/D | Cm7 | Am7b5 | D7',
      mel: { inst: '$bVoice', vel: 0.85, notes:
        'F4/2 G4/2 r/2 Bb4/2 C5/2 D5/6 | C5/4 A4/4 F4/8 | G4/2 A4/2 r/2 C5/2 D5/2 F5/6 | G5/4 Eb5/4 Bb4/8 |'
        + ' F4/2 G4/2 r/2 Bb4/2 C5/2 D5/6 | Eb5/4 C5/4 G4/8 | C5/4 Eb5/4 A4/8 | F#4/8 A4/8' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.48, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.78 },
      pad: { vel: 0.42, reg: [53, 70] },
      perc: 't...n.......n...', percVel: 0.72 },
    { tag: 'A3', bars: 8, dyn: 0.84,
      chords: 'Gm7 | C7 | Gm7 | C7 | Eb6 | D7 | Gm7 C7 | D7',
      mel: { inst: '$lead', vel: 0.9, notes:
        'Bb4/2 D5/2 F5/2 D5/2 G5/4 r/4 | E5/2 G5/2 E5/2 C5/2 Bb4/4 r/4 | Bb4/2 D5/2 F5/2 D5/2 A5/4 r/4 | G5/4 E5/4 C5/8 |'
        + ' G5/2 Bb5/2 G5/2 Eb5/2 F5/4 r/4 | F#5/4 A5/4 D5/8 | Bb4/4 D5/4 E5/4 C5/4 | D5/8 r/8' },
      counter: { inst: 'reed', vel: 0.5, notes:
        'r/8 D4/8 | r/8 E4/8 | r/8 F4/8 | r/8 G4/8 | r/8 Bb4/8 | r/8 A4/8 | r/8 G4/8 | r/8 F#4/8' },
      comp: { inst: 'marimba', pattern: 'chick', vel: 0.48, reg: [55, 72] },
      bass: { pattern: 'walk', vel: 0.88 },
      pad: { vel: 0.32, reg: [53, 70] },
      perc: 't...n.h.t...n.h.|t...n.h.t.t.n.h.', percVel: 0.82 },
    { tag: 'tag', bars: 2, dyn: 0.52,
      chords: 'Gm7 | D7sus4',
      mel: { inst: '$lead', vel: 0.75, notes: 'Bb4/2 D5/2 F5/2 D5/2 G5/4 r/4 | r/16' },
      comp: { inst: 'marimba', pattern: 'chick', vel: 0.44, reg: [55, 72] },
      bass: { pattern: 'walk', vel: 0.72 },
      perc: 't...n...........', percVel: 0.7 },
  ],
};

// KNOTHOLE REEL — the workshop when the work is done. A major with a mixolydian G natural, a 6/8
// reel at a dotted-quarter of 100 (STAKES): a flute's jig (A C# E . C# | D B G~), a squeezebox
// chopping the off-beats, a frame drum played like a bodhrán. B is the motif on an ocarina over D.
const KNOTHOLE = {
  id: 'underbough-knothole', name: 'Knothole Reel', key: 'A major', bpm: 100, beats: 2, spb: 6, swing8: 0,
  intensity: 'stakes',
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    answer: ['kalimba', 'marimba'],
    bodhran: ['D..d..D..d..', 'D..d.dD..d..'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'A | G',
      comp: { inst: 'accordion', pattern: 'jig68', vel: 0.5, reg: [57, 74] },
      bass: { pattern: 'dotted', vel: 0.8 },
      perc: 'D.....D.....', percVel: 0.75 },
    { tag: 'A', bars: 8, dyn: 0.72,
      chords: 'A | G | A | E7 | A | D | G E7 | A',
      mel: { inst: '$lead', vel: 0.85, notes:
        'A4/4 C#5/2 E5/4 C#5/2 | D5/4 B4/2 G4/6 | A4/4 C#5/2 E5/4 A5/2 | G#5/4 E5/2 B4/6 |'
        + ' A5/4 G5/2 E5/4 C#5/2 | D5/4 F#5/2 A5/6 | G5/4 D5/2 E5/4 B4/2 | A4/6 r/6' },
      comp: { inst: 'accordion', pattern: 'jig68', vel: 0.48, reg: [57, 74] },
      bass: { pattern: 'dotted', vel: 0.85 },
      perc: '$bodhran', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.78,
      chords: 'A | G | A | E7 | A | D | G E7 | A',
      mel: { inst: '$lead', vel: 0.85, notes:
        'A4/4 C#5/2 E5/4 C#5/2 | D5/4 B4/2 G4/6 | A4/4 C#5/2 E5/4 A5/2 | G#5/4 E5/2 B4/6 |'
        + ' A5/4 G5/2 E5/4 C#5/2 | D5/4 F#5/2 A5/6 | G5/4 D5/2 E5/4 B4/2 | A4/6 r/6' },
      counter: { inst: '$answer', vel: 0.48, notes:
        'r/12 | r/6 B4/2 D5/2 G5/2 | r/12 | r/6 E5/2 G#5/2 B5/2 | r/12 | r/6 F#5/2 D5/2 A4/2 | r/12 | r/6 C#5/2 E5/2 A5/2' },
      comp: { inst: 'accordion', pattern: 'jig68', vel: 0.48, reg: [57, 74] },
      bass: { pattern: 'dotted', vel: 0.85 },
      perc: 'D..d..D..d..', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.74,
      chords: 'D | A | G | D | Bm | F#m | G | E7',
      mel: { inst: 'ocarina', vel: 0.85, notes:
        'A4/2 B4/2 r/2 D5/2 E5/2 F#5/2 | E5/12 | G4/2 A4/2 r/2 B4/2 D5/2 E5/2 | F#5/12 |'
        + ' B4/4 D5/2 F#5/4 D5/2 | C#5/4 A4/2 F#4/6 | G4/4 B4/2 D5/6 | E5/6 G#4/6' },
      comp: { inst: 'guitar', pattern: 'barc68', vel: 0.46, reg: [52, 71], max: 3 },
      bass: { pattern: 'dotted', vel: 0.8 },
      pad: { vel: 0.4, reg: [53, 70] },
      perc: 'D.....d.....', percVel: 0.76 },
    { tag: 'A3', bars: 8, dyn: 0.86,
      chords: 'A | G | A | E7 | A | D | G E7 | A',
      mel: { inst: '$lead', vel: 0.85, notes:
        'A4/4 C#5/2 E5/4 C#5/2 | D5/4 B4/2 G4/6 | A4/4 C#5/2 E5/4 A5/2 | G#5/4 E5/2 B4/6 |'
        + ' A5/4 G5/2 E5/4 C#5/2 | D5/4 F#5/2 A5/6 | G5/4 D5/2 E5/4 B4/2 | A4/6 r/6' },
      counter: { inst: '$answer', vel: 0.5, notes:
        'r/12 | r/6 B4/2 D5/2 G5/2 | r/12 | r/6 E5/2 G#5/2 B5/2 | r/12 | r/6 F#5/2 D5/2 A4/2 | r/12 | r/6 C#5/2 E5/2 A5/2' },
      comp: { inst: 'accordion', pattern: 'jig68', vel: 0.5, reg: [57, 74] },
      bass: { pattern: 'dotted', vel: 0.9 },
      perc: 'D..d.dD..d..|D..d.dD.dd.d', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'A | E7',
      mel: { inst: '$lead', vel: 0.75, notes: 'A4/4 C#5/2 E5/4 C#5/2 | r/12' },
      comp: { inst: 'accordion', pattern: 'jig68', vel: 0.46, reg: [57, 74] },
      bass: { pattern: 'dotted', vel: 0.75 },
      perc: 'D.....D.....', percVel: 0.72 },
  ],
};


// ROOTHOLD — the foot of the World Tree. A minor, 4/4 at 112 (STAKES): a flute's heroic folk tune
// that climbs and falls back (A~ B C E | D~ B G~~), a strummed guitar, a frame drum and a conga.
// B turns to C major for the motif (G A . C D E), the tree's crown in sight.
const ROOTHOLD = {
  id: 'worldtree-roothold', name: 'Roothold', key: 'A minor', bpm: 112, beats: 4, spb: 4, swing8: 0.06,
  intensity: 'stakes',
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    answer: ['musicbox', 'kalimba'],
    aComp: ['strum', 'tresillo'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'Am | E7',
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.8 },
      perc: 'D.......d.......', percVel: 0.75 },
    { tag: 'A', bars: 8, dyn: 0.74,
      chords: 'Am | G | F | E7 | Am | C | F G | Am',
      mel: { inst: '$lead', vel: 0.85, notes:
        'A4/6 B4/2 C5/4 E5/4 | D5/6 B4/2 G4/8 | A4/6 B4/2 C5/4 F5/4 | E5/8 G#4/8 |'
        + ' A4/6 B4/2 C5/4 E5/4 | G5/6 E5/2 C5/8 | F5/4 E5/4 D5/4 B4/4 | A4/8 r/8' },
      comp: { inst: 'guitar', pattern: '$aComp', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.85 },
      perc: 'D...d.o.D...d.o.', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.8,
      chords: 'Am | G | F | E7 | Am | C | F G | Am',
      mel: { inst: '$lead', vel: 0.85, notes:
        'A4/6 B4/2 C5/4 E5/4 | D5/6 B4/2 G4/8 | A4/6 B4/2 C5/4 F5/4 | E5/8 G#4/8 |'
        + ' A4/6 B4/2 C5/4 E5/4 | G5/6 E5/2 C5/8 | F5/4 E5/4 D5/4 B4/4 | A4/8 r/8' },
      counter: { inst: '$answer', vel: 0.5, notes:
        'r/16 | r/10 B4/2 D5/2 G5/2 | r/16 | r/8 B4/2 E5/2 G#5/4 | r/16 | r/10 C5/2 E5/2 G5/2 | r/16 | r/8 C5/2 E5/2 A5/4' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'walk', vel: 0.85 },
      perc: 'D...d.o.D..dd.o.', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.76,
      chords: 'C | G/B | Am | Em | F | C/E | Dm7 | E7',
      mel: { inst: 'ocarina', vel: 0.85, notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | D5/4 B4/4 G4/8 | A4/2 B4/2 r/2 C5/2 E5/2 A5/6 | G5/4 E5/4 B4/8 |'
        + ' A4/2 C5/2 r/2 F5/2 G5/2 A5/6 | G5/4 E5/4 C5/8 | F5/4 D5/4 A4/4 C5/4 | B4/6 D5/2 E5/8' },
      comp: { inst: 'marimba', pattern: 'arp8', vel: 0.4 },
      bass: { pattern: 'root5', vel: 0.8 },
      pad: { vel: 0.44, reg: [53, 70] },
      perc: 'D.......d...o...', percVel: 0.78 },
    { tag: 'A3', bars: 8, dyn: 0.88,
      chords: 'Am | G | F | E7 | Am | C | F G | Am',
      mel: { inst: '$lead', vel: 0.85, notes:
        'A4/6 B4/2 C5/4 E5/4 | D5/6 B4/2 G4/8 | A4/6 B4/2 C5/4 F5/4 | E5/8 G#4/8 |'
        + ' A4/6 B4/2 C5/4 E5/4 | G5/6 E5/2 C5/8 | F5/4 E5/4 D5/4 B4/4 | A4/8 r/8' },
      counter: { inst: '$answer', vel: 0.52, notes:
        'r/16 | r/10 B4/2 D5/2 G5/2 | r/16 | r/8 B4/2 E5/2 G#5/4 | r/16 | r/10 C5/2 E5/2 G5/2 | r/16 | r/8 C5/2 E5/2 A5/4' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.52, reg: [52, 71], max: 3 },
      bass: { pattern: 'walk', vel: 0.9 },
      pad: { vel: 0.34, reg: [53, 70] },
      perc: 'D..dd.o.D..dd.oo|D..dd.o.D..dd.o.', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'Am | E7',
      mel: { inst: '$lead', vel: 0.75, notes: 'A4/6 B4/2 C5/4 E5/4 | r/16' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.46, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.75 },
      perc: 'D...............', percVel: 0.72 },
  ],
};

// BARKCLIMB — a bold minor waltz up the bark. B minor, 3/4 at 132 (STAKES): the flute leaps a
// fourth and climbs a third and holds (F# B D~~), a marimba rolls the eighths, a conga and a bongo
// mark the one-in-a-bar. B is the motif in D (A B . D E F#), reaching for the light.
const BARKCLIMB = {
  id: 'worldtree-barkclimb', name: 'Barkclimb', key: 'B minor', bpm: 132, beats: 3, spb: 4, swing8: 0,
  intensity: 'stakes',
  variants: {
    lead: ['flute', 'ocarina'],
    answer: ['kalimba', 'vibes'],
    skins: ['o...b...b...', 'o...b.b.b...'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'Bm | F#7',
      comp: { inst: 'marimba', pattern: 'arp34', vel: 0.48, reg: [55, 74] },
      bass: { pattern: 'waltz', vel: 0.8 },
      perc: 'o...........', percVel: 0.75 },
    { tag: 'A', bars: 8, dyn: 0.74,
      chords: 'Bm | A | G | F#7 | Bm | Em | G:4 A:8 | F#7',
      mel: { inst: '$lead', vel: 0.85, notes:
        'F#4/2 B4/2 D5/8 | C#5/4 E5/4 A4/4 | B4/2 D5/2 G5/8 | F#5/8 E5/4 |'
        + ' F#4/2 B4/2 D5/8 | E5/4 G5/4 B4/4 | D5/4 C#5/4 B4/4 | A#4/8 C#5/4' },
      comp: { inst: 'marimba', pattern: 'arp34', vel: 0.46, reg: [55, 74] },
      bass: { pattern: 'waltz', vel: 0.85 },
      perc: '$skins', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.8,
      chords: 'Bm | A | G | F#7 | Bm | Em | G:4 A:8 | F#7',
      mel: { inst: '$lead', vel: 0.85, notes:
        'F#4/2 B4/2 D5/8 | C#5/4 E5/4 A4/4 | B4/2 D5/2 G5/8 | F#5/8 E5/4 |'
        + ' F#4/2 B4/2 D5/8 | E5/4 G5/4 B4/4 | D5/4 C#5/4 B4/4 | A#4/8 C#5/4' },
      counter: { inst: '$answer', vel: 0.48, notes:
        'r/6 F#5/2 A5/2 B5/2 | r/12 | r/6 B5/2 G5/2 D5/2 | r/12 | r/6 F#5/2 A5/2 B5/2 | r/12 | r/12 | r/8 E5/2 F#5/2' },
      comp: { inst: 'marimba', pattern: 'arp34', vel: 0.46, reg: [55, 74] },
      bass: { pattern: 'waltz', vel: 0.88 },
      pad: { vel: 0.3, reg: [53, 70] },
      perc: 'o...b.b.b...', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.76,
      chords: 'D | A | Bm | F#m | G | D/F# | Em7 | F#7',
      mel: { inst: 'ocarina', vel: 0.85, notes:
        'A4/2 B4/2 r/2 D5/2 E5/2 F#5/2 | E5/8 C#5/4 | B4/2 C#5/2 r/2 D5/2 F#5/2 A5/2 | A5/8 F#5/4 |'
        + ' B4/2 D5/2 r/2 E5/2 G5/2 B5/2 | A5/8 F#5/4 | G5/4 E5/4 D5/4 | C#5/8 A#4/4' },
      comp: { inst: 'guitar', pattern: 'pahpah', vel: 0.46, reg: [52, 71], max: 3 },
      bass: { pattern: 'waltz', vel: 0.82 },
      pad: { vel: 0.42, reg: [53, 70] },
      perc: 'o.......b...', percVel: 0.76 },
    { tag: 'A3', bars: 8, dyn: 0.88,
      chords: 'Bm | A | G | F#7 | Bm | Em | G:4 A:8 | F#7',
      mel: { inst: '$lead', vel: 0.85, notes:
        'F#4/2 B4/2 D5/8 | C#5/4 E5/4 A4/4 | B4/2 D5/2 G5/8 | F#5/8 E5/4 |'
        + ' F#4/2 B4/2 D5/8 | E5/4 G5/4 B4/4 | D5/4 C#5/4 B4/4 | A#4/8 C#5/4' },
      counter: { inst: '$answer', vel: 0.5, notes:
        'r/6 F#5/2 A5/2 B5/2 | r/12 | r/6 B5/2 G5/2 D5/2 | r/12 | r/6 F#5/2 A5/2 B5/2 | r/12 | r/12 | r/8 E5/2 F#5/2' },
      comp: { inst: 'marimba', pattern: 'arp34', vel: 0.48, reg: [55, 74] },
      bass: { pattern: 'waltz', vel: 0.9 },
      pad: { vel: 0.32, reg: [53, 70] },
      perc: 'o..bb.b.b...|o...b.b.bob.', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'Bm | F#7',
      mel: { inst: '$lead', vel: 0.75, notes: 'F#4/2 B4/2 D5/8 | r/12' },
      comp: { inst: 'marimba', pattern: 'arp34', vel: 0.44, reg: [55, 74] },
      bass: { pattern: 'waltz', vel: 0.75 },
      perc: 'o...........', percVel: 0.72 },
  ],
};

// THE SPIRAL — the Spiral's own lead (music.js ZONE_LEADS), a notch higher in stakes than the
// Roothold below it. C minor, 4/4 at 128: the motif climbs in sequence, a step higher each time
// it comes round (Bb C . Eb F G, then C D . F G A), the bass gallops (3+3+2) and the drum keeps
// pushing. B is a long climb of held notes, each bar a step up the trunk.
const SPIRAL = {
  id: 'worldtree-spiral', name: 'The Spiral', key: 'C minor', bpm: 128, beats: 4, spb: 4, swing8: 0,
  intensity: 'stakes',
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    aComp: ['strum', 'tresillo'],
    hold: ['reed', 'reed', 'bassoon'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.56,
      chords: 'Cm | G7',
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'gallop', vel: 0.8 },
      perc: 'D.......D.......', percVel: 0.75 },
    { tag: 'A', bars: 8, dyn: 0.76,
      chords: 'Cm | Ab | Bb | G7 | Cm | Ab | Fm G7 | Cm',
      mel: { inst: '$lead', vel: 0.85, notes:
        'Bb4/2 C5/2 r/2 Eb5/2 F5/2 G5/6 | F5/4 Eb5/4 C5/8 | C5/2 D5/2 r/2 F5/2 G5/2 A5/6 | G5/4 F5/4 D5/4 B4/4 |'
        + ' Bb4/2 C5/2 r/2 Eb5/2 F5/2 G5/6 | Ab5/4 G5/4 Eb5/8 | F5/4 C5/4 D5/4 B4/4 | C5/8 r/8' },
      comp: { inst: 'guitar', pattern: '$aComp', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'gallop', vel: 0.85 },
      perc: 'D..d.dd.D..d..d.', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.82,
      chords: 'Cm | Ab | Bb | G7 | Cm | Ab | Fm G7 | Cm',
      mel: { inst: '$lead', vel: 0.85, notes:
        'Bb4/2 C5/2 r/2 Eb5/2 F5/2 G5/6 | F5/4 Eb5/4 C5/8 | C5/2 D5/2 r/2 F5/2 G5/2 A5/6 | G5/4 F5/4 D5/4 B4/4 |'
        + ' Bb4/2 C5/2 r/2 Eb5/2 F5/2 G5/6 | Ab5/4 G5/4 Eb5/8 | F5/4 C5/4 D5/4 B4/4 | C5/8 r/8' },
      counter: { inst: '$hold', vel: 0.46, notes:
        'G4/16 | Ab4/16 | Bb4/16 | B4/16 | C5/16 | C5/16 | C5/8 B4/8 | C5/16' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'gallop', vel: 0.88 },
      perc: 'D..d.dd.D..d.dd.', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.78,
      chords: 'Ab | Bb | Cm | Bb | Ab | Fm | Dm7b5 | G7',
      mel: { inst: 'ocarina', vel: 0.85, notes:
        'C5/8 Eb5/8 | D5/8 F5/8 | Eb5/8 G5/8 | F5/8 Bb5/8 | Ab5/8 G5/8 | F5/8 Ab5/8 | D5/8 F5/8 | G5/8 B4/8' },
      comp: { inst: 'marimba', pattern: 'arp8', vel: 0.42 },
      bass: { pattern: 'root5', vel: 0.82 },
      pad: { vel: 0.44, reg: [53, 70] },
      perc: 'D...d...d...d...', percVel: 0.78 },
    { tag: 'A3', bars: 8, dyn: 0.9,
      chords: 'Cm | Ab | Bb | G7 | Cm | Ab | Fm G7 | Cm',
      mel: { inst: '$lead', vel: 0.85, notes:
        'Bb4/2 C5/2 r/2 Eb5/2 F5/2 G5/6 | F5/4 Eb5/4 C5/8 | C5/2 D5/2 r/2 F5/2 G5/2 A5/6 | G5/4 F5/4 D5/4 B4/4 |'
        + ' Bb4/2 C5/2 r/2 Eb5/2 F5/2 G5/6 | Ab5/4 G5/4 Eb5/8 | F5/4 C5/4 D5/4 B4/4 | C5/8 r/8' },
      counter: { inst: '$hold', vel: 0.48, notes:
        'G4/16 | Ab4/16 | Bb4/16 | B4/16 | C5/16 | C5/16 | C5/8 B4/8 | C5/16' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.52, reg: [52, 71], max: 3 },
      bass: { pattern: 'gallop', vel: 0.92 },
      perc: 'D..d.dd.D..d.ddo|D..d.dd.D..d.dd.', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.56,
      chords: 'Cm | G7',
      mel: { inst: '$lead', vel: 0.75, notes: 'Bb4/2 C5/2 r/2 Eb5/2 F5/2 G5/6 | r/16' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.46, reg: [52, 71], max: 3 },
      bass: { pattern: 'gallop', vel: 0.75 },
      perc: 'D.......D.......', percVel: 0.72 },
  ],
};

// ===========================================================================
// AIRY — Crownreach, high in the World Tree's crown: thin bright air, lydian (the raised fourth
// that sounds like going up), a vibraphone's shimmer, the wind in gusts.
// ===========================================================================

// CROWNREACH — Bb lydian, 4/4 at 124 (STAKES). A flute climbs the scale to the lydian E natural
// and leans on it (F Bb C D E | G~ E C), over the lydian II (C over Bb); vibraphone arpeggios, a
// shaker and a frame drum. B is the motif in F (C D . F G A).
const CROWNREACH = {
  id: 'airy-crownreach', name: 'Crownreach', key: 'Bb lydian', bpm: 124, beats: 4, spb: 4, swing8: 0,
  intensity: 'stakes',
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    sparkle: ['kalimba', 'musicbox'],
    air: ['D...h.h.d...h.h.', 'D.h.h...d.h.h...'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'Bb | C/Bb',
      comp: { inst: 'vibes', pattern: 'arp8', vel: 0.44, reg: [55, 74] },
      bass: { pattern: 'root5', vel: 0.78 },
      perc: 'h...h...h...h...', percVel: 0.7 },
    { tag: 'A', bars: 8, dyn: 0.74,
      chords: 'Bb | C/Bb | Bb | Gm7 | Ebmaj7 | F | C/Bb | Bb',
      mel: { inst: '$lead', vel: 0.85, notes:
        'F4/4 Bb4/2 C5/2 D5/4 E5/4 | G5/8 E5/4 C5/4 | F4/4 Bb4/2 C5/2 D5/4 F5/4 | G5/8 D5/8 |'
        + ' G4/4 Bb4/2 C5/2 D5/4 G5/4 | F5/8 C5/8 | E5/4 D5/4 C5/4 Bb4/4 | D5/8 r/8' },
      comp: { inst: 'vibes', pattern: 'arp8', vel: 0.42, reg: [55, 74] },
      bass: { pattern: 'root5', vel: 0.82 },
      perc: '$air', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.8,
      chords: 'Bb | C/Bb | Bb | Gm7 | Ebmaj7 | F | C/Bb | Bb',
      mel: { inst: '$lead', vel: 0.85, notes:
        'F4/4 Bb4/2 C5/2 D5/4 E5/4 | G5/8 E5/4 C5/4 | F4/4 Bb4/2 C5/2 D5/4 F5/4 | G5/8 D5/8 |'
        + ' G4/4 Bb4/2 C5/2 D5/4 G5/4 | F5/8 C5/8 | E5/4 D5/4 C5/4 Bb4/4 | D5/8 r/8' },
      counter: { inst: '$sparkle', vel: 0.46, notes:
        'r/16 | r/10 G5/2 C6/2 E5/2 | r/16 | r/8 Bb5/2 D6/2 G5/4 | r/16 | r/8 A5/2 C6/2 F5/4 | r/16 | r/8 F5/2 Bb5/2 D6/4' },
      comp: { inst: 'vibes', pattern: 'arp8', vel: 0.42, reg: [55, 74] },
      bass: { pattern: 'walk', vel: 0.82 },
      perc: 'D...h.h.d...h.h.', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.76,
      chords: 'F | Dm7 | Gm7 | C7 | F | Dm7 | Ebmaj7 | C/Bb',
      mel: { inst: 'ocarina', vel: 0.85, notes:
        'C5/2 D5/2 r/2 F5/2 G5/2 A5/6 | C5/4 A4/4 F4/8 | D5/2 F5/2 r/2 G5/2 A5/2 Bb5/6 | G5/4 E5/4 C5/8 |'
        + ' C5/2 D5/2 r/2 F5/2 G5/2 A5/6 | F5/4 D5/4 A4/8 | G5/4 Bb4/4 D5/8 | E5/8 C5/8' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.42 },
      bass: { pattern: 'root5', vel: 0.8 },
      pad: { vel: 0.46, reg: [53, 70] },
      perc: 'h...b...h...b...', percVel: 0.75 },
    { tag: 'A3', bars: 8, dyn: 0.88,
      chords: 'Bb | C/Bb | Bb | Gm7 | Ebmaj7 | F | C/Bb | Bb',
      mel: { inst: '$lead', vel: 0.85, notes:
        'F4/4 Bb4/2 C5/2 D5/4 E5/4 | G5/8 E5/4 C5/4 | F4/4 Bb4/2 C5/2 D5/4 F5/4 | G5/8 D5/8 |'
        + ' G4/4 Bb4/2 C5/2 D5/4 G5/4 | F5/8 C5/8 | E5/4 D5/4 C5/4 Bb4/4 | D5/8 r/8' },
      counter: { inst: '$sparkle', vel: 0.48, notes:
        'r/16 | r/10 G5/2 C6/2 E5/2 | r/16 | r/8 Bb5/2 D6/2 G5/4 | r/16 | r/8 A5/2 C6/2 F5/4 | r/16 | r/8 F5/2 Bb5/2 D6/4' },
      comp: { inst: 'vibes', pattern: 'arp8', vel: 0.44, reg: [55, 74] },
      bass: { pattern: 'walk', vel: 0.88 },
      pad: { vel: 0.32, reg: [53, 70] },
      perc: 'D.h.d.hbD.h.d.hb', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'Bb | F',
      mel: { inst: '$lead', vel: 0.75, notes: 'F4/4 Bb4/2 C5/2 D5/8 | r/16' },
      comp: { inst: 'vibes', pattern: 'arp8', vel: 0.4, reg: [55, 74] },
      bass: { pattern: 'root5', vel: 0.72 },
      perc: 'h...h...........', percVel: 0.7 },
  ],
};

// GALE — the wind at the top of the tree. G lydian, 6/8 at 104 (STAKES): a flute's gust, three
// quick notes up to a held G (B C# D G~), the lydian II (A over G) blowing through; marimba
// arpeggios and a conga. B is the motif in D (A B . D E F#), the wind dropping for a moment.
const GALE = {
  id: 'airy-gale', name: 'Gale', key: 'G lydian', bpm: 104, beats: 2, spb: 6, swing8: 0,
  intensity: 'stakes',
  variants: {
    lead: ['flute', 'ocarina'],
    gust: ['o.....b.b...', 'o..o..b.....'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'G | A/G',
      comp: { inst: 'marimba', pattern: 'arp68', vel: 0.46, reg: [55, 74] },
      bass: { pattern: 'dotted', vel: 0.78 },
      perc: 'o.....b.....', percVel: 0.72 },
    { tag: 'A', bars: 8, dyn: 0.74,
      chords: 'G | A/G | G | D | Em | A/G | C D | G',
      mel: { inst: '$lead', vel: 0.85, notes:
        'B4/2 C#5/2 D5/2 G5/6 | F#5/4 E5/2 C#5/6 | B4/2 C#5/2 D5/2 A5/6 | F#5/6 D5/6 |'
        + ' E5/4 G5/2 B5/6 | A5/4 F#5/2 E5/6 | E5/6 D5/6 | B4/12' },
      comp: { inst: 'marimba', pattern: 'lilt68', vel: 0.44, reg: [55, 74] },
      bass: { pattern: 'dotted', vel: 0.82 },
      perc: '$gust', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.8,
      chords: 'G | A/G | G | D | Em | A/G | C D | G',
      mel: { inst: '$lead', vel: 0.85, notes:
        'B4/2 C#5/2 D5/2 G5/6 | F#5/4 E5/2 C#5/6 | B4/2 C#5/2 D5/2 A5/6 | F#5/6 D5/6 |'
        + ' E5/4 G5/2 B5/6 | A5/4 F#5/2 E5/6 | E5/6 D5/6 | B4/12' },
      counter: { inst: 'vibes', vel: 0.46, notes:
        'r/12 | r/8 A5/2 E5/2 | r/12 | r/8 A5/2 F#5/2 | r/12 | r/8 C#6/2 A5/2 | r/12 | r/6 D5/2 G5/2 B5/2' },
      comp: { inst: 'marimba', pattern: 'lilt68', vel: 0.44, reg: [55, 74] },
      bass: { pattern: 'dotted', vel: 0.85 },
      pad: { vel: 0.3, reg: [53, 70] },
      perc: 'o..o..b.b...', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.76,
      chords: 'D | Bm | G | A | D | Bm | Em7 | A7',
      mel: { inst: 'ocarina', vel: 0.85, notes:
        'A4/2 B4/2 r/2 D5/2 E5/2 F#5/2 | F#5/12 | G4/2 A4/2 r/2 B4/2 D5/2 E5/2 | E5/12 |'
        + ' A4/2 B4/2 r/2 D5/2 E5/2 F#5/2 | D5/6 B4/6 | G5/6 E5/6 | C#5/6 E5/6' },
      comp: { inst: 'guitar', pattern: 'barc68', vel: 0.46, reg: [52, 71], max: 3 },
      bass: { pattern: 'dotted', vel: 0.8 },
      pad: { vel: 0.42, reg: [53, 70] },
      perc: 'o.....b.....', percVel: 0.75 },
    { tag: 'A3', bars: 8, dyn: 0.88,
      chords: 'G | A/G | G | D | Em | A/G | C D | G',
      mel: { inst: '$lead', vel: 0.85, notes:
        'B4/2 C#5/2 D5/2 G5/6 | F#5/4 E5/2 C#5/6 | B4/2 C#5/2 D5/2 A5/6 | F#5/6 D5/6 |'
        + ' E5/4 G5/2 B5/6 | A5/4 F#5/2 E5/6 | E5/6 D5/6 | B4/12' },
      counter: { inst: 'vibes', vel: 0.48, notes:
        'r/12 | r/8 A5/2 E5/2 | r/12 | r/8 A5/2 F#5/2 | r/12 | r/8 C#6/2 A5/2 | r/12 | r/6 D5/2 G5/2 B5/2' },
      comp: { inst: 'marimba', pattern: 'arp68', vel: 0.46, reg: [55, 74] },
      bass: { pattern: 'dotted', vel: 0.9 },
      pad: { vel: 0.32, reg: [53, 70] },
      perc: 'o..o.bb.b.b.', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'G | D',
      mel: { inst: '$lead', vel: 0.75, notes: 'B4/2 C#5/2 D5/2 G5/6 | r/12' },
      comp: { inst: 'marimba', pattern: 'arp68', vel: 0.42, reg: [55, 74] },
      bass: { pattern: 'dotted', vel: 0.72 },
      perc: 'o...........', percVel: 0.7 },
  ],
};

// ===========================================================================
// DAWN — the Sunthrone, the summit of the World Tree: the lift the whole climb was for.
// ===========================================================================

// TOP OF THE WORLD — C major, 4/4 at 126 (STAKES): a fanfare (G. G C E G | A~ G F~~) on a flute
// with a clarinet a third below it, a strummed guitar, the frame drum rolling into each section.
// B is the motif in A minor, a breath of awe, before the fanfare comes back with everything.
const TOPWORLD = {
  id: 'dawn-topworld', name: 'Top of the World', key: 'C major', bpm: 126, beats: 4, spb: 4, swing8: 0,
  intensity: 'stakes',
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    third: ['marimba', 'kalimba', 'reed'],
    drive: ['D.h.d.o.D.h.d.o.', 'D..dd.o.D.h.d.o.'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.56,
      chords: 'C | G',
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.8 },
      perc: 'D.......d.......|D.......d...dddd', percVel: 0.75 },
    { tag: 'A', bars: 8, dyn: 0.76,
      chords: 'C | F | C | G | Am7 | F | Dm7 G7 | C',
      mel: { inst: '$lead', vel: 0.85, notes:
        'G4/3 G4/1 C5/4 E5/4 G5/4 | A5/6 G5/2 F5/8 | E5/3 E5/1 G5/4 E5/4 C5/4 | D5/12 r/4 |'
        + ' C5/3 C5/1 E5/4 A5/4 G5/4 | F5/6 E5/2 D5/8 | F5/4 E5/4 D5/4 B4/4 | C5/8 r/8' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.85 },
      perc: '$drive', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.82,
      chords: 'C | F | C | G | Am7 | F | Dm7 G7 | C',
      mel: { inst: '$lead', vel: 0.85, notes:
        'G4/3 G4/1 C5/4 E5/4 G5/4 | A5/6 G5/2 F5/8 | E5/3 E5/1 G5/4 E5/4 C5/4 | D5/12 r/4 |'
        + ' C5/3 C5/1 E5/4 A5/4 G5/4 | F5/6 E5/2 D5/8 | F5/4 E5/4 D5/4 B4/4 | C5/8 r/8' },
      counter: { inst: '$third', vel: 0.5, notes:
        'E4/3 E4/1 G4/4 C5/4 E5/4 | F5/6 E5/2 C5/8 | C5/3 C5/1 E5/4 C5/4 G4/4 | B4/12 r/4 |'
        + ' A4/3 A4/1 C5/4 E5/4 C5/4 | C5/6 C5/2 A4/8 | D5/4 C5/4 B4/4 G4/4 | E4/8 r/8' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'walk', vel: 0.85 },
      perc: 'D..dd.o.D.hdd.o.', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.76,
      chords: 'Am | F | C | G | Am | F | Dm7 | G7sus4 G7',
      mel: { inst: 'ocarina', vel: 0.85, notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | F5/4 E5/4 C5/8 | G4/2 A4/2 r/2 C5/2 E5/2 G5/6 | D5/8 B4/8 |'
        + ' A4/2 B4/2 r/2 C5/2 E5/2 A5/6 | A5/4 G5/4 F5/8 | F5/4 D5/4 A4/8 | C5/8 B4/8' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.42 },
      bass: { pattern: 'root5', vel: 0.8 },
      pad: { vel: 0.46, reg: [53, 70] },
      perc: 'D...h...d...h...', percVel: 0.76 },
    { tag: 'A3', bars: 8, dyn: 0.9,
      chords: 'C | F | C | G | Am7 | F | Dm7 G7 | C',
      mel: { inst: '$lead', vel: 0.85, notes:
        'G4/3 G4/1 C5/4 E5/4 G5/4 | A5/6 G5/2 F5/8 | E5/3 E5/1 G5/4 E5/4 C5/4 | D5/12 r/4 |'
        + ' C5/3 C5/1 E5/4 A5/4 G5/4 | F5/6 E5/2 D5/8 | F5/4 E5/4 D5/4 B4/4 | C5/8 r/8' },
      counter: { inst: '$third', vel: 0.52, notes:
        'E4/3 E4/1 G4/4 C5/4 E5/4 | F5/6 E5/2 C5/8 | C5/3 C5/1 E5/4 C5/4 G4/4 | B4/12 r/4 |'
        + ' A4/3 A4/1 C5/4 E5/4 C5/4 | C5/6 C5/2 A4/8 | D5/4 C5/4 B4/4 G4/4 | E4/8 r/8' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.52, reg: [52, 71], max: 3 },
      bass: { pattern: 'walk', vel: 0.9 },
      pad: { vel: 0.34, reg: [53, 70] },
      perc: 'D..dd.o.D..dd.oo|D..dd.o.D..dd.o.|D..dd.o.D..dd.oo|D...d...d...dddd', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.56,
      chords: 'C | G',
      mel: { inst: '$lead', vel: 0.75, notes: 'G4/3 G4/1 C5/4 E5/4 G5/4 | r/16' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.46, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.75 },
      perc: 'D...............', percVel: 0.72 },
  ],
};

// SUNWHEEL — the sun turning over the summit. G major, a fast 3/4 at 138 (STAKES): a spinning
// tune (B D G | E~ C | B D A | F#~ D), a marimba's waltz, a conga and a bongo. B is the motif in
// G (D E . G A B), then a run back to the top.
const SUNWHEEL = {
  id: 'dawn-sunwheel', name: 'Sunwheel', key: 'G major', bpm: 138, beats: 3, spb: 4, swing8: 0,
  intensity: 'stakes',
  variants: {
    lead: ['flute', 'ocarina'],
    answer: ['kalimba', 'musicbox'],
    skins: ['o...b.h.b...', 'o...b..bb.h.'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'G | D7',
      comp: { inst: 'marimba', pattern: 'waltz', vel: 0.48, reg: [55, 74] },
      bass: { pattern: 'waltz', vel: 0.8 },
      perc: 'o...........', percVel: 0.72 },
    { tag: 'A', bars: 8, dyn: 0.74,
      chords: 'G | C | G | D7 | Em | C | D7 | G',
      mel: { inst: '$lead', vel: 0.85, notes:
        'B4/4 D5/4 G5/4 | E5/8 C5/4 | B4/4 D5/4 A5/4 | F#5/8 D5/4 |'
        + ' G5/4 E5/4 B4/4 | C5/4 E5/4 G5/4 | F#5/4 A5/4 C5/4 | B4/8 r/4' },
      comp: { inst: 'marimba', pattern: 'waltz', vel: 0.46, reg: [55, 74] },
      bass: { pattern: 'waltz', vel: 0.85 },
      perc: '$skins', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.8,
      chords: 'G | C | G | D7 | Em | C | D7 | G',
      mel: { inst: '$lead', vel: 0.85, notes:
        'B4/4 D5/4 G5/4 | E5/8 C5/4 | B4/4 D5/4 A5/4 | F#5/8 D5/4 |'
        + ' G5/4 E5/4 B4/4 | C5/4 E5/4 G5/4 | F#5/4 A5/4 C5/4 | B4/8 r/4' },
      counter: { inst: '$answer', vel: 0.48, notes:
        'r/12 | r/4 G5/2 E5/2 C5/4 | r/12 | r/4 A5/2 F#5/2 D5/4 | r/12 | r/12 | r/12 | r/4 D5/2 G5/2 B5/4' },
      comp: { inst: 'marimba', pattern: 'waltz', vel: 0.46, reg: [55, 74] },
      bass: { pattern: 'waltz', vel: 0.88 },
      pad: { vel: 0.3, reg: [53, 70] },
      perc: 'o.h.b..bb.h.', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.76,
      chords: 'G | Em | C | D | G | Em | Am7 | D7',
      mel: { inst: 'ocarina', vel: 0.85, notes:
        'D5/2 E5/2 r/2 G5/2 A5/2 B5/2 | G5/8 E5/4 | C5/2 D5/2 r/2 E5/2 G5/2 A5/2 | F#5/8 D5/4 |'
        + ' B4/2 D5/2 r/2 E5/2 G5/2 B5/2 | G5/8 B4/4 | C5/4 E5/4 A4/4 | F#5/4 D5/4 C5/4' },
      comp: { inst: 'guitar', pattern: 'pahpah', vel: 0.46, reg: [52, 71], max: 3 },
      bass: { pattern: 'waltz', vel: 0.82 },
      pad: { vel: 0.42, reg: [53, 70] },
      perc: 'o.......b...', percVel: 0.76 },
    { tag: 'A3', bars: 8, dyn: 0.88,
      chords: 'G | C | G | D7 | Em | C | D7 | G',
      mel: { inst: '$lead', vel: 0.85, notes:
        'B4/4 D5/4 G5/4 | E5/8 C5/4 | B4/4 D5/4 A5/4 | F#5/8 D5/4 |'
        + ' G5/4 E5/4 B4/4 | C5/4 E5/4 G5/4 | F#5/4 A5/4 C5/4 | B4/8 r/4' },
      counter: { inst: '$answer', vel: 0.5, notes:
        'r/12 | r/4 G5/2 E5/2 C5/4 | r/12 | r/4 A5/2 F#5/2 D5/4 | r/12 | r/12 | r/12 | r/4 D5/2 G5/2 B5/4' },
      comp: { inst: 'marimba', pattern: 'waltz', vel: 0.48, reg: [55, 74] },
      bass: { pattern: 'waltz', vel: 0.9 },
      pad: { vel: 0.32, reg: [53, 70] },
      perc: 'o..bb.b.b...|o...b.b.bob.', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'G | D7',
      mel: { inst: '$lead', vel: 0.75, notes: 'B4/4 D5/4 G5/4 | r/12' },
      comp: { inst: 'marimba', pattern: 'waltz', vel: 0.44, reg: [55, 74] },
      bass: { pattern: 'waltz', vel: 0.75 },
      perc: 'o...........', percVel: 0.7 },
  ],
};

// ===========================================================================
// STONECOLD — the Stonebough Spur and the Shade (the Crossing, the Scarp, the Aerie, the Shade
// Gate, the Cold Marrow, the Watcher's Throne): cold stone, wind, a long way from home.
// ===========================================================================

// COLD STONE — A minor pentatonic, 4/4 at 92: austere and lonely, an ocarina's tune with long
// silences in it (E~ G E D | B~~ .), a bassoon walking slowly down under it in the second verse,
// a wood block now and then. B warms a little in C (the motif, G A . C D E).
const COLDSTONE = {
  id: 'stonecold-coldstone', name: 'Cold Stone', key: 'A minor', bpm: 92, beats: 4, spb: 4, swing8: 0,
  variants: {
    lead: ['ocarina', 'ocarina', 'flute'],
    comp: ['marimba', 'kalimba'],
    knock: ['t.......a.......', 't...........a...'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.5,
      chords: 'Am | Em',
      comp: { inst: '$comp', pattern: 'roll', vel: 0.38, reg: [55, 72] },
      bass: { pattern: 'half', vel: 0.7 },
      pad: { vel: 0.42, reg: [50, 66] } },
    { tag: 'A', bars: 8, dyn: 0.68,
      chords: 'Am | Em | C | G | Am7 | Em7 | Dm7 | Am',
      mel: { inst: '$lead', vel: 0.85, notes:
        'E5/6 G5/2 E5/4 D5/4 | B4/8 r/8 | C5/6 D5/2 E5/4 G5/4 | D5/8 r/8 |'
        + ' E5/6 G5/2 A5/4 G5/4 | E5/4 D5/4 B4/8 | D5/4 C5/4 A4/8 | A4/8 r/8' },
      comp: { inst: '$comp', pattern: 'roll', vel: 0.38, reg: [55, 72] },
      bass: { pattern: 'half', vel: 0.8 },
      pad: { vel: 0.4, reg: [50, 66] },
      perc: '$knock', percVel: 0.75 },
    { tag: 'A2', bars: 8, dyn: 0.74,
      chords: 'Am | Em | C | G | Am7 | Em7 | Dm7 | Am',
      mel: { inst: '$lead', vel: 0.85, notes:
        'E5/6 G5/2 E5/4 D5/4 | B4/8 r/8 | C5/6 D5/2 E5/4 G5/4 | D5/8 r/8 |'
        + ' E5/6 G5/2 A5/4 G5/4 | E5/4 D5/4 B4/8 | D5/4 C5/4 A4/8 | A4/8 r/8' },
      counter: { inst: 'bassoon', vel: 0.55, notes:
        'r/8 A3/8 | r/8 G3/8 | r/8 E3/8 | r/8 D3/8 | r/8 C3/8 | r/8 B2/8 | r/8 A2/8 | r/16' },
      comp: { inst: '$comp', pattern: 'roll', vel: 0.38, reg: [55, 72] },
      bass: { pattern: 'half', vel: 0.8 },
      pad: { vel: 0.4, reg: [50, 66] },
      perc: 't.......a.......', percVel: 0.75 },
    { tag: 'B', bars: 8, dyn: 0.72,
      chords: 'C | G | Am7 | Em | F | C/E | Dm7 | E7sus4 E7',
      mel: { inst: 'flute', vel: 0.82, notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/6 | D5/8 B4/8 | A4/2 C5/2 r/2 D5/2 E5/2 G5/6 | E5/8 B4/8 |'
        + ' A4/2 C5/2 r/2 F5/2 E5/2 C5/6 | G5/8 E5/8 | F5/8 D5/8 | A4/8 G#4/8' },
      comp: { inst: 'guitar', pattern: 'roll', vel: 0.4, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.75 },
      pad: { vel: 0.46, reg: [50, 66] },
      perc: 't...............', percVel: 0.72 },
    { tag: 'A3', bars: 8, dyn: 0.8,
      chords: 'Am | Em | C | G | Am7 | Em7 | Dm7 | Am',
      mel: { inst: '$lead', vel: 0.85, notes:
        'E5/6 G5/2 E5/4 D5/4 | B4/8 r/8 | C5/6 D5/2 E5/4 G5/4 | D5/8 r/8 |'
        + ' E5/6 G5/2 A5/4 G5/4 | E5/4 D5/4 B4/8 | D5/4 C5/4 A4/8 | A4/8 r/8' },
      counter: { inst: 'bassoon', vel: 0.58, notes:
        'r/8 A3/8 | r/8 G3/8 | r/8 E3/8 | r/8 D3/8 | r/8 C3/8 | r/8 B2/8 | r/8 A2/8 | r/16' },
      comp: { inst: '$comp', pattern: 'roll', vel: 0.4, reg: [55, 72] },
      bass: { pattern: 'half', vel: 0.85 },
      pad: { vel: 0.42, reg: [50, 66] },
      perc: 't...a...t...a...', percVel: 0.78 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'Am | E7sus4',
      mel: { inst: '$lead', vel: 0.7, notes: 'E5/6 G5/2 E5/8 | r/16' },
      comp: { inst: '$comp', pattern: 'roll', vel: 0.36, reg: [55, 72] },
      bass: { pattern: 'half', vel: 0.7 },
      pad: { vel: 0.4, reg: [50, 66] } },
  ],
};

// THE LONG WATCH — the Shade, where the game ends. F# minor, 6/8 at 96 (STAKES): pizzicato strings
// scurry under a flute's lonely, heroic tune, a watchman's call (C# C# C# F#~ | D~~), a frame drum
// that grows, the musicbox answering in the held notes. B
// lifts into A major for the motif (E F# . A B C#): the far side of the mountain, still standing.
const LONGWATCH = {
  id: 'stonecold-longwatch', name: 'The Long Watch', key: 'F# minor', bpm: 96, beats: 2, spb: 6, swing8: 0,
  intensity: 'stakes',
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    cold: ['musicbox', 'kalimba'],
    drum: ['D.....d.....', 'D..d..d.....'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'F#m | C#7',
      comp: { inst: 'pizz', pattern: 'scurry68', vel: 0.44, reg: [57, 76] },
      bass: { pattern: 'dotted', vel: 0.78 },
      perc: 'D.....d.....', percVel: 0.72 },
    { tag: 'A', bars: 8, dyn: 0.74,
      chords: 'F#m | D | Bm | C#7 | F#m | D | Bm C#7 | F#m',
      mel: { inst: '$lead', vel: 0.85, notes:
        'C#5/3 C#5/1 C#5/2 F#5/6 | D5/12 | B4/3 B4/1 B4/2 D5/6 | C#5/12 |'
        + ' C#5/3 C#5/1 C#5/2 A5/6 | F#5/3 E5/3 D5/6 | D5/6 E#5/6 | F#5/6 r/6' },
      comp: { inst: 'pizz', pattern: 'scurry68', vel: 0.42, reg: [57, 76] },
      bass: { pattern: 'dotted', vel: 0.85 },
      perc: '$drum', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.8,
      chords: 'F#m | D | Bm | C#7 | F#m | D | Bm C#7 | F#m',
      mel: { inst: '$lead', vel: 0.85, notes:
        'C#5/3 C#5/1 C#5/2 F#5/6 | D5/12 | B4/3 B4/1 B4/2 D5/6 | C#5/12 |'
        + ' C#5/3 C#5/1 C#5/2 A5/6 | F#5/3 E5/3 D5/6 | D5/6 E#5/6 | F#5/6 r/6' },
      counter: { inst: '$cold', vel: 0.46, notes:
        'r/12 | r/6 F#5/2 E5/2 D5/2 | r/12 | r/6 G#5/2 B5/2 C#6/2 | r/12 | r/6 A5/2 F#5/2 D5/2 | r/12 | r/6 C#5/2 F#5/2 A5/2' },
      comp: { inst: 'pizz', pattern: 'scurry68', vel: 0.42, reg: [57, 76] },
      bass: { pattern: 'dotted', vel: 0.85 },
      pad: { vel: 0.3, reg: [53, 70] },
      perc: 'D..d..d.....', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.76,
      chords: 'A | E | F#m | C#m | D | A/C# | Bm7 | C#7',
      mel: { inst: 'ocarina', vel: 0.85, notes:
        'E4/2 F#4/2 r/2 A4/2 B4/2 C#5/2 | B4/12 | F#4/2 G#4/2 r/2 A4/2 C#5/2 E5/2 | E5/12 |'
        + ' D5/4 F#5/2 A5/6 | E5/6 C#5/6 | D5/6 B4/6 | G#4/6 E#4/6' },
      comp: { inst: 'guitar', pattern: 'barc68', vel: 0.46, reg: [52, 71], max: 3 },
      bass: { pattern: 'dotted', vel: 0.8 },
      pad: { vel: 0.44, reg: [53, 70] },
      perc: 'D...........', percVel: 0.75 },
    { tag: 'A3', bars: 8, dyn: 0.88,
      chords: 'F#m | D | Bm | C#7 | F#m | D | Bm C#7 | F#m',
      mel: { inst: '$lead', vel: 0.85, notes:
        'C#5/3 C#5/1 C#5/2 F#5/6 | D5/12 | B4/3 B4/1 B4/2 D5/6 | C#5/12 |'
        + ' C#5/3 C#5/1 C#5/2 A5/6 | F#5/3 E5/3 D5/6 | D5/6 E#5/6 | F#5/6 r/6' },
      counter: { inst: '$cold', vel: 0.48, notes:
        'r/12 | r/6 F#5/2 E5/2 D5/2 | r/12 | r/6 G#5/2 B5/2 C#6/2 | r/12 | r/6 A5/2 F#5/2 D5/2 | r/12 | r/6 C#5/2 F#5/2 A5/2' },
      comp: { inst: 'pizz', pattern: 'scurry68', vel: 0.44, reg: [57, 76] },
      bass: { pattern: 'dotted', vel: 0.9 },
      pad: { vel: 0.32, reg: [53, 70] },
      perc: 'D..d.dD..d.d|D..d.dD.dd.d', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'F#m | C#7',
      mel: { inst: '$lead', vel: 0.75, notes: 'C#5/3 C#5/1 C#5/2 F#5/6 | r/12' },
      comp: { inst: 'pizz', pattern: 'scurry68', vel: 0.42, reg: [57, 76] },
      bass: { pattern: 'dotted', vel: 0.72 },
      perc: 'D...........', percVel: 0.7 },
  ],
};

// ===========================================================================
// THE ENDLESS DEPTHS — two base pieces; music.js depthsPieces() lowers them a semitone and adds a
// frame drum with every stratum (deeper is heavier), so they are written with room below them.
// ===========================================================================

// DEEPER STILL — F minor, 4/4 at 96 (STAKES): the lament bass walks down (F Eb Db C) under a
// clarinet that keeps reaching up and being pulled back (F Ab C db-C | Bb~ Ab~), a marimba rolling
// low. B is the motif in A flat (Eb F . Ab Bb C) on a vibraphone, a lantern held up in the dark.
const DEEPER = {
  id: 'depths-deeper', name: 'Deeper Still', key: 'F minor', bpm: 96, beats: 4, spb: 4, swing8: 0,
  intensity: 'stakes',
  variants: {
    bVoice: ['vibes', 'marimba'],
    drum: ['D.......d.......', 'D.......d...o...'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'Fm | C7',
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.44, reg: [53, 70] },
      bass: { pattern: 'half', vel: 0.8 },
      pad: { vel: 0.4, reg: [53, 69] },
      perc: 'D...............', percVel: 0.75 },
    { tag: 'A', bars: 8, dyn: 0.74,
      chords: 'Fm | Fm/Eb | Db | C7 | Fm | Bbm | Gm7b5 C7 | Fm',
      mel: { inst: 'reed', vel: 0.88, notes:
        'F4/4 Ab4/4 C5/4 Db5/1 C5/3 | Bb4/8 Ab4/8 | F4/4 Ab4/4 Db5/4 F5/2 Eb5/2 | E5/8 C5/8 |'
        + ' F5/4 Eb5/2 Db5/2 C5/4 Ab4/4 | Db5/8 Bb4/8 | Bb4/4 Db5/4 E5/4 G5/4 | F5/8 r/8' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.42, reg: [53, 70] },
      bass: { pattern: 'half', vel: 0.85 },
      pad: { vel: 0.34, reg: [53, 69] },
      perc: '$drum', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.8,
      chords: 'Fm | Fm/Eb | Db | C7 | Fm | Bbm | Gm7b5 C7 | Fm',
      mel: { inst: 'reed', vel: 0.88, notes:
        'F4/4 Ab4/4 C5/4 Db5/1 C5/3 | Bb4/8 Ab4/8 | F4/4 Ab4/4 Db5/4 F5/2 Eb5/2 | E5/8 C5/8 |'
        + ' F5/4 Eb5/2 Db5/2 C5/4 Ab4/4 | Db5/8 Bb4/8 | Bb4/4 Db5/4 E5/4 G5/4 | F5/8 r/8' },
      counter: { inst: 'bassoon', vel: 0.55, notes:
        'r/16 | r/8 Eb3/8 | r/16 | r/8 G3/4 Bb3/4 | r/16 | r/8 F3/8 | r/16 | r/8 Ab3/4 C4/4' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.42, reg: [53, 70] },
      bass: { pattern: 'half', vel: 0.85 },
      pad: { vel: 0.34, reg: [53, 69] },
      perc: 'D.......d...o...', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.76,
      chords: 'Ab | Eb/G | Fm | C7 | Db | Ab/C | Bbm7 | C7',
      mel: { inst: '$bVoice', vel: 0.85, notes:
        'Eb4/2 F4/2 r/2 Ab4/2 Bb4/2 C5/6 | Bb4/4 G4/4 Eb4/8 | F4/2 G4/2 r/2 Ab4/2 C5/2 Eb5/6 | E5/4 C5/4 G4/8 |'
        + ' F4/2 Ab4/2 r/2 Db5/2 Eb5/2 F5/6 | Eb5/4 C5/4 Ab4/8 | Db5/4 Bb4/4 F4/8 | G4/8 E4/8' },
      comp: { inst: 'guitar', pattern: 'roll', vel: 0.42, reg: [52, 70], max: 3 },
      bass: { pattern: 'root5', vel: 0.8 },
      pad: { vel: 0.44, reg: [53, 69] },
      perc: 'D...............', percVel: 0.75 },
    { tag: 'A3', bars: 8, dyn: 0.88,
      chords: 'Fm | Fm/Eb | Db | C7 | Fm | Bbm | Gm7b5 C7 | Fm',
      mel: { inst: 'reed', vel: 0.88, notes:
        'F4/4 Ab4/4 C5/4 Db5/1 C5/3 | Bb4/8 Ab4/8 | F4/4 Ab4/4 Db5/4 F5/2 Eb5/2 | E5/8 C5/8 |'
        + ' F5/4 Eb5/2 Db5/2 C5/4 Ab4/4 | Db5/8 Bb4/8 | Bb4/4 Db5/4 E5/4 G5/4 | F5/8 r/8' },
      counter: { inst: 'bassoon', vel: 0.58, notes:
        'r/16 | r/8 Eb3/8 | r/16 | r/8 G3/4 Bb3/4 | r/16 | r/8 F3/8 | r/16 | r/8 Ab3/4 C4/4' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.44, reg: [53, 70] },
      bass: { pattern: 'half', vel: 0.9 },
      pad: { vel: 0.36, reg: [53, 69] },
      perc: 'D..d....d.d.....', percVel: 0.85 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'Fm | C7',
      mel: { inst: 'reed', vel: 0.75, notes: 'F4/4 Ab4/4 C5/4 Db5/1 C5/3 | r/16' },
      comp: { inst: 'marimba', pattern: 'roll', vel: 0.4, reg: [53, 70] },
      bass: { pattern: 'half', vel: 0.75 },
      perc: 'D...............', percVel: 0.72 },
  ],
};

// UNDERDEEP — E phrygian, a slow 6/8 at 72: a kalimba plinking in the dark around a flat second
// (B G E~ | A C F~), a marimba rocking, a conga like a far heartbeat. B is the motif in C (G A . C
// D E), the moment the tunnel opens out, then the dark again.
const UNDERDEEP = {
  id: 'depths-underdeep', name: 'Underdeep', key: 'E phrygian', bpm: 72, beats: 2, spb: 6, swing8: 0,
  variants: {
    lead: ['kalimba', 'kalimba', 'vibes'],
    bVoice: ['ocarina', 'flute'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.5,
      chords: 'Em | F/E',
      comp: { inst: 'marimba', pattern: 'barc68', vel: 0.44, reg: [55, 72] },
      bass: { pattern: 'dotted', vel: 0.75 },
      pad: { vel: 0.4, reg: [53, 69] },
      perc: 'o...........', percVel: 0.7 },
    { tag: 'A', bars: 8, dyn: 0.7,
      chords: 'Em | F/E | Em | F/E | Am/E | F/E | B7 | Em',
      mel: { inst: '$lead', vel: 0.9, notes:
        'B4/4 G4/2 E4/6 | A4/4 C5/2 F4/6 | B4/4 D5/2 E5/6 | F5/6 E5/6 |'
        + ' C5/4 B4/2 A4/6 | A4/4 F4/2 C5/6 | D#5/6 B4/6 | E4/12' },
      comp: { inst: 'marimba', pattern: 'barc68', vel: 0.42, reg: [55, 72] },
      bass: { pattern: 'dotted', vel: 0.8 },
      pad: { vel: 0.36, reg: [53, 69] },
      perc: 'o.....o.....', percVel: 0.75 },
    { tag: 'A2', bars: 8, dyn: 0.76,
      chords: 'Em | F/E | Em | F/E | Am/E | F/E | B7 | Em',
      mel: { inst: '$lead', vel: 0.9, notes:
        'B4/4 G4/2 E4/6 | A4/4 C5/2 F4/6 | B4/4 D5/2 E5/6 | F5/6 E5/6 |'
        + ' C5/4 B4/2 A4/6 | A4/4 F4/2 C5/6 | D#5/6 B4/6 | E4/12' },
      counter: { inst: 'vibes', vel: 0.44, notes:
        'r/12 | r/6 E5/2 F5/2 A5/2 | r/12 | r/6 A5/2 C6/2 F5/2 | r/12 | r/12 | r/6 F#5/2 A5/2 B5/2 | r/6 G5/2 B5/2 E6/2' },
      comp: { inst: 'marimba', pattern: 'barc68', vel: 0.42, reg: [55, 72] },
      bass: { pattern: 'dotted', vel: 0.8 },
      pad: { vel: 0.36, reg: [53, 69] },
      perc: 'o.....o.....', percVel: 0.76 },
    { tag: 'B', bars: 8, dyn: 0.72,
      chords: 'C | Am | F | E | C | Am | Dm | B7',
      mel: { inst: '$bVoice', vel: 0.85, notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/2 | A4/12 | F4/2 G4/2 r/2 A4/2 C5/2 D5/2 | G#4/12 |'
        + ' G4/2 A4/2 r/2 C5/2 D5/2 E5/2 | E5/6 C5/6 | D5/6 F4/6 | D#5/6 F#4/6' },
      comp: { inst: 'guitar', pattern: 'barc68', vel: 0.42, reg: [52, 70], max: 3 },
      bass: { pattern: 'dotted', vel: 0.76 },
      pad: { vel: 0.44, reg: [53, 69] },
      perc: 'o...........', percVel: 0.72 },
    { tag: 'A3', bars: 8, dyn: 0.82,
      chords: 'Em | F/E | Em | F/E | Am/E | F/E | B7 | Em',
      mel: { inst: '$lead', vel: 0.9, notes:
        'B4/4 G4/2 E4/6 | A4/4 C5/2 F4/6 | B4/4 D5/2 E5/6 | F5/6 E5/6 |'
        + ' C5/4 B4/2 A4/6 | A4/4 F4/2 C5/6 | D#5/6 B4/6 | E4/12' },
      counter: { inst: 'vibes', vel: 0.46, notes:
        'r/12 | r/6 E5/2 F5/2 A5/2 | r/12 | r/6 A5/2 C6/2 F5/2 | r/12 | r/12 | r/6 F#5/2 A5/2 B5/2 | r/6 G5/2 B5/2 E6/2' },
      comp: { inst: 'marimba', pattern: 'barc68', vel: 0.44, reg: [55, 72] },
      bass: { pattern: 'dotted', vel: 0.85 },
      pad: { vel: 0.38, reg: [53, 69] },
      perc: 'o.....o..o..', percVel: 0.8 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'Em | B7',
      mel: { inst: '$lead', vel: 0.8, notes: 'B4/4 G4/2 E4/6 | r/12' },
      comp: { inst: 'marimba', pattern: 'barc68', vel: 0.4, reg: [55, 72] },
      bass: { pattern: 'dotted', vel: 0.72 },
      perc: 'o...........', percVel: 0.7 },
  ],
};

// ===========================================================================
// THE ENDLESS CLIMB — two base pieces; music.js climbPieces() raises them a semitone and quickens
// them 3% with every reach (and adds a shaker from the third), so they are written low.
// ===========================================================================

// UPDRAFT — Bb major, 4/4 at 116 (STAKES): a flute's leap up and a turn (F Bb D~ C D | Eb~ D Bb~),
// a guitar strum, a soft kick and a shaker. B is the motif in Bb (F G . Bb C D) over a walk.
const UPDRAFT = {
  id: 'climb-updraft', name: 'Updraft', key: 'Bb major', bpm: 116, beats: 4, spb: 4, swing8: 0.08,
  intensity: 'stakes',
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    answer: ['kalimba', 'marimba'],
    beat: ['k.h...h.k.h...h.', 'k.h...h.k...h.h.'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.55,
      chords: 'Bb | F',
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 70], max: 3 },
      bass: { pattern: 'root5', vel: 0.78 },
      perc: 'k...h...k...h...', percVel: 0.72 },
    { tag: 'A', bars: 8, dyn: 0.74,
      chords: 'Bb | Eb | Gm | F | Bb | Eb | Cm7 F7 | Bb',
      mel: { inst: '$lead', vel: 0.85, notes:
        'F4/2 Bb4/2 D5/6 C5/2 D5/4 | Eb5/6 D5/2 Bb4/8 | D4/2 G4/2 Bb4/6 A4/2 Bb4/4 | C5/8 A4/8 |'
        + ' F4/2 Bb4/2 D5/6 Eb5/2 F5/4 | G5/6 F5/2 Eb5/8 | Eb5/4 C5/4 A4/4 F4/4 | Bb4/8 r/8' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 70], max: 3 },
      bass: { pattern: 'root5', vel: 0.82 },
      perc: '$beat', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.8,
      chords: 'Bb | Eb | Gm | F | Bb | Eb | Cm7 F7 | Bb',
      mel: { inst: '$lead', vel: 0.85, notes:
        'F4/2 Bb4/2 D5/6 C5/2 D5/4 | Eb5/6 D5/2 Bb4/8 | D4/2 G4/2 Bb4/6 A4/2 Bb4/4 | C5/8 A4/8 |'
        + ' F4/2 Bb4/2 D5/6 Eb5/2 F5/4 | G5/6 F5/2 Eb5/8 | Eb5/4 C5/4 A4/4 F4/4 | Bb4/8 r/8' },
      counter: { inst: '$answer', vel: 0.48, notes:
        'r/16 | r/10 Bb4/2 Eb5/2 G5/2 | r/16 | r/8 F4/2 A4/2 C5/4 | r/16 | r/10 G4/2 Bb4/2 Eb5/2 | r/16 | r/8 D5/2 F5/2 Bb5/4' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 70], max: 3 },
      bass: { pattern: 'walk', vel: 0.82 },
      perc: 'k.h...h.k.h.s.h.', percVel: 0.8 },
    { tag: 'B', bars: 8, dyn: 0.76,
      chords: 'Bb | F/A | Gm | D7 | Eb | Bb/D | Cm7 | F7',
      mel: { inst: 'ocarina', vel: 0.85, notes:
        'F4/2 G4/2 r/2 Bb4/2 C5/2 D5/6 | C5/4 A4/4 F4/8 | D5/2 F5/2 r/2 G5/2 F5/2 D5/6 | F#4/8 A4/8 |'
        + ' G4/2 Bb4/2 r/2 Eb5/2 F5/2 G5/6 | F5/4 D5/4 Bb4/8 | Eb5/4 C5/4 G4/8 | A4/8 C5/8' },
      comp: { inst: 'marimba', pattern: 'chick', vel: 0.42, reg: [55, 72] },
      bass: { pattern: 'root5', vel: 0.8 },
      pad: { vel: 0.42, reg: [53, 69] },
      perc: 'k.......h.......', percVel: 0.75 },
    { tag: 'A3', bars: 8, dyn: 0.88,
      chords: 'Bb | Eb | Gm | F | Bb | Eb | Cm7 F7 | Bb',
      mel: { inst: '$lead', vel: 0.85, notes:
        'F4/2 Bb4/2 D5/6 C5/2 D5/4 | Eb5/6 D5/2 Bb4/8 | D4/2 G4/2 Bb4/6 A4/2 Bb4/4 | C5/8 A4/8 |'
        + ' F4/2 Bb4/2 D5/6 Eb5/2 F5/4 | G5/6 F5/2 Eb5/8 | Eb5/4 C5/4 A4/4 F4/4 | Bb4/8 r/8' },
      counter: { inst: '$answer', vel: 0.5, notes:
        'r/16 | r/10 Bb4/2 Eb5/2 G5/2 | r/16 | r/8 F4/2 A4/2 C5/4 | r/16 | r/10 G4/2 Bb4/2 Eb5/2 | r/16 | r/8 D5/2 F5/2 Bb5/4' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.52, reg: [52, 70], max: 3 },
      bass: { pattern: 'walk', vel: 0.88 },
      pad: { vel: 0.32, reg: [53, 69] },
      perc: 'k.h.s.h.k.h.s.h.', percVel: 0.82 },
    { tag: 'tag', bars: 2, dyn: 0.55,
      chords: 'Bb | F',
      mel: { inst: '$lead', vel: 0.75, notes: 'F4/2 Bb4/2 D5/6 C5/2 D5/4 | r/16' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.46, reg: [52, 70], max: 3 },
      bass: { pattern: 'root5', vel: 0.72 },
      perc: 'k...h...........', percVel: 0.7 },
  ],
};

// THIN AIR — E lydian, a floating 6/8 at 92: a kalimba's arpeggio up to a held fifth and the
// lydian A sharp beside it (E G# B~ | A# C# F#~), a vibraphone's lilt, a shaker breath (STAKES: it
// quickens with the reaches). B is the
// motif in B (F# G# . B C# D#) on a flute.
const THINAIR = {
  id: 'climb-thinair', name: 'Thin Air', key: 'E lydian', bpm: 92, beats: 2, spb: 6, swing8: 0,
  intensity: 'stakes',
  variants: {
    lead: ['kalimba', 'kalimba', 'marimba'],
    bVoice: ['flute', 'ocarina'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.5,
      chords: 'E | F#/E',
      comp: { inst: 'vibes', pattern: 'lilt68', vel: 0.42, reg: [55, 72] },
      bass: { pattern: 'dotted', vel: 0.72 },
      perc: 'h...........', percVel: 0.7 },
    { tag: 'A', bars: 8, dyn: 0.7,
      chords: 'E | F#/E | E | B | C#m | A | F#m7 B7 | E',
      mel: { inst: '$lead', vel: 0.9, notes:
        'E4/4 G#4/2 B4/6 | A#4/4 C#5/2 F#4/6 | E4/4 G#4/2 C#5/6 | B4/12 |'
        + ' C#5/4 E5/2 G#4/6 | A4/4 C#5/2 E5/6 | F#4/6 D#5/6 | B4/12' },
      comp: { inst: 'vibes', pattern: 'lilt68', vel: 0.4, reg: [55, 72] },
      bass: { pattern: 'dotted', vel: 0.78 },
      perc: 'h.....h.....', percVel: 0.72 },
    { tag: 'A2', bars: 8, dyn: 0.76,
      chords: 'E | F#/E | E | B | C#m | A | F#m7 B7 | E',
      mel: { inst: '$lead', vel: 0.9, notes:
        'E4/4 G#4/2 B4/6 | A#4/4 C#5/2 F#4/6 | E4/4 G#4/2 C#5/6 | B4/12 |'
        + ' C#5/4 E5/2 G#4/6 | A4/4 C#5/2 E5/6 | F#4/6 D#5/6 | B4/12' },
      counter: { inst: 'musicbox', vel: 0.44, notes:
        'r/12 | r/6 C#5/2 F#5/2 A#5/2 | r/12 | r/6 D#5/2 F#5/2 B5/2 | r/12 | r/6 C#5/2 E5/2 A5/2 | r/12 | r/6 G#5/2 B5/2 E5/2' },
      comp: { inst: 'vibes', pattern: 'lilt68', vel: 0.4, reg: [55, 72] },
      bass: { pattern: 'dotted', vel: 0.78 },
      pad: { vel: 0.3, reg: [53, 69] },
      perc: 'h.....h.....', percVel: 0.74 },
    { tag: 'B', bars: 8, dyn: 0.72,
      chords: 'B | G#m | E | F#/E | B | G#m | C#m7 | B7',
      mel: { inst: '$bVoice', vel: 0.85, notes:
        'F#4/2 G#4/2 r/2 B4/2 C#5/2 D#5/2 | G#4/12 | E4/2 F#4/2 r/2 G#4/2 B4/2 C#5/2 | A#4/12 |'
        + ' F#4/2 G#4/2 r/2 B4/2 C#5/2 D#5/2 | D#5/6 B4/6 | E5/6 C#5/6 | D#5/6 A4/6' },
      comp: { inst: 'guitar', pattern: 'barc68', vel: 0.42, reg: [52, 70], max: 3 },
      bass: { pattern: 'dotted', vel: 0.74 },
      pad: { vel: 0.42, reg: [53, 69] },
      perc: 'h...........', percVel: 0.7 },
    { tag: 'A3', bars: 8, dyn: 0.82,
      chords: 'E | F#/E | E | B | C#m | A | F#m7 B7 | E',
      mel: { inst: '$lead', vel: 0.9, notes:
        'E4/4 G#4/2 B4/6 | A#4/4 C#5/2 F#4/6 | E4/4 G#4/2 C#5/6 | B4/12 |'
        + ' C#5/4 E5/2 G#4/6 | A4/4 C#5/2 E5/6 | F#4/6 D#5/6 | B4/12' },
      counter: { inst: 'musicbox', vel: 0.46, notes:
        'r/12 | r/6 C#5/2 F#5/2 A#5/2 | r/12 | r/6 D#5/2 F#5/2 B5/2 | r/12 | r/6 C#5/2 E5/2 A5/2 | r/12 | r/6 G#5/2 B5/2 E5/2' },
      comp: { inst: 'vibes', pattern: 'lilt68', vel: 0.42, reg: [55, 72] },
      bass: { pattern: 'dotted', vel: 0.82 },
      pad: { vel: 0.32, reg: [53, 69] },
      perc: 'h.....h..h..', percVel: 0.76 },
    { tag: 'tag', bars: 2, dyn: 0.5,
      chords: 'E | B7',
      mel: { inst: '$lead', vel: 0.8, notes: 'E4/4 G#4/2 B4/6 | r/12' },
      comp: { inst: 'vibes', pattern: 'lilt68', vel: 0.38, reg: [55, 72] },
      bass: { pattern: 'dotted', vel: 0.7 },
      perc: 'h...........', percVel: 0.68 },
  ],
};


// THE LONG WAY DOWN — the deep places' guest (the Hollow Deep, the Rotheart, the Sunless Root, the
// Endless Depths). D minor, 4/4 at 80, two and a half minutes: an ocarina's slow tune (A~ D F |
// F~ E D~), the motif in F, then a climax over the lament bass (D C Bb A G F E A) with the whole
// band and a clarinet singing in thirds, and a quiet way back to the top.
const LONGWAYDOWN = {
  id: 'guest-longwaydown', name: 'The Long Way Down', key: 'D minor', bpm: 80, beats: 4, spb: 4, swing8: 0,
  variants: {
    lead: ['ocarina', 'ocarina', 'flute'],
    comp: ['marimba', 'guitar'],
  },
  sections: [
    { tag: 'intro', bars: 4, dyn: 0.5,
      chords: 'Dm | Bb | Gm | A7',
      comp: { inst: '$comp', pattern: 'roll', vel: 0.42, reg: [52, 70], max: 3 },
      bass: { pattern: 'half', vel: 0.75 },
      pad: { vel: 0.42, reg: [53, 69] } },
    { tag: 'A', bars: 8, dyn: 0.62,
      chords: 'Dm | Bb | Gm | A7 | Dm | C | Bb A7 | Dm',
      mel: { inst: '$lead', vel: 0.85, notes:
        'A4/8 D5/4 F5/4 | F5/6 E5/2 D5/8 | D5/8 G5/4 Bb5/4 | A5/8 G5/4 E5/4 |'
        + ' A4/8 D5/4 F5/4 | G5/8 E5/4 C5/4 | D5/4 F5/4 E5/4 C#5/4 | D5/16' },
      comp: { inst: '$comp', pattern: 'roll', vel: 0.4, reg: [52, 70], max: 3 },
      bass: { pattern: 'half', vel: 0.8 },
      pad: { vel: 0.38, reg: [53, 69] } },
    { tag: 'A2', bars: 8, dyn: 0.7,
      chords: 'Dm | Bb | Gm | A7 | Dm | C | Bb A7 | Dm',
      mel: { inst: '$lead', vel: 0.85, notes:
        'A4/8 D5/4 F5/4 | F5/6 E5/2 D5/8 | D5/8 G5/4 Bb5/4 | A5/8 G5/4 E5/4 |'
        + ' A4/8 D5/4 F5/4 | G5/8 E5/4 C5/4 | D5/4 F5/4 E5/4 C#5/4 | D5/16' },
      counter: { inst: 'bassoon', vel: 0.55, notes:
        'r/8 D3/8 | r/8 F3/8 | r/8 G3/8 | r/8 E3/8 | r/8 F3/8 | r/8 E3/8 | r/8 C#3/8 | r/16' },
      comp: { inst: '$comp', pattern: 'roll', vel: 0.4, reg: [52, 70], max: 3 },
      bass: { pattern: 'half', vel: 0.82 },
      pad: { vel: 0.38, reg: [53, 69] },
      perc: 'o...............', percVel: 0.7 },
    { tag: 'B', bars: 8, dyn: 0.72,
      chords: 'F | C/E | Dm | Am | Bb | F/A | Gm7 | A7',
      mel: { inst: 'flute', vel: 0.82, notes:
        'C5/2 D5/2 r/2 F5/2 G5/2 A5/6 | G5/8 E5/8 | A4/2 C5/2 r/2 D5/2 E5/2 F5/6 | E5/8 C5/8 |'
        + ' D5/2 F5/2 r/2 Bb5/2 A5/2 F5/6 | C5/8 A4/8 | Bb4/8 D5/8 | C#5/8 E5/8' },
      comp: { inst: 'marimba', pattern: 'arp8', vel: 0.38, reg: [52, 72] },
      bass: { pattern: 'root5', vel: 0.8 },
      pad: { vel: 0.44, reg: [53, 69] },
      perc: 'o.......o.......', percVel: 0.72 },
    { tag: 'C', bars: 8, dyn: 0.9,
      chords: 'Dm | C | Bb | A7 | Gm | Dm/F | Em7b5 | A7',
      mel: { inst: 'flute', vel: 0.88, notes:
        'D5/8 F5/8 | E5/4 G5/4 E5/8 | F5/8 D5/8 | C#5/4 E5/4 G5/8 | Bb4/8 D5/8 | A4/4 D5/4 F5/8 | G5/8 E5/8 | G5/4 E5/4 C#5/8' },
      counter: { inst: 'reed', vel: 0.6, notes:
        'F4/8 A4/8 | G4/8 C5/8 | D4/8 F4/8 | E4/8 A4/8 | G4/8 Bb4/8 | F4/8 A4/8 | Bb4/8 G4/8 | A4/8 E4/8' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 70], max: 3 },
      bass: { pattern: 'root5', vel: 0.9 },
      pad: { vel: 0.46, reg: [53, 69] },
      perc: 'D.......d.......|D.......d...o...', percVel: 0.82 },
    { tag: 'A3', bars: 8, dyn: 0.76,
      chords: 'Dm | Bb | Gm | A7 | Dm | C | Bb A7 | Dm',
      mel: { inst: '$lead', vel: 0.85, notes:
        'A4/8 D5/4 F5/4 | F5/6 E5/2 D5/8 | D5/8 G5/4 Bb5/4 | A5/8 G5/4 E5/4 |'
        + ' A4/8 D5/4 F5/4 | G5/8 E5/4 C5/4 | D5/4 F5/4 E5/4 C#5/4 | D5/16' },
      counter: { inst: 'bassoon', vel: 0.56, notes:
        'r/8 D3/8 | r/8 F3/8 | r/8 G3/8 | r/8 E3/8 | r/8 F3/8 | r/8 E3/8 | r/8 C#3/8 | r/16' },
      comp: { inst: '$comp', pattern: 'roll', vel: 0.42, reg: [52, 70], max: 3 },
      bass: { pattern: 'half', vel: 0.85 },
      pad: { vel: 0.4, reg: [53, 69] },
      perc: 'o.......o.......', percVel: 0.72 },
    { tag: 'coda', bars: 4, dyn: 0.5,
      chords: 'Dm | Bb | Gm | A7',
      mel: { inst: 'kalimba', vel: 0.7, notes: 'A4/8 D5/4 F5/4 | F5/4 D5/12 | r/16 | r/16' },
      comp: { inst: '$comp', pattern: 'roll', vel: 0.38, reg: [52, 70], max: 3 },
      bass: { pattern: 'half', vel: 0.72 },
      pad: { vel: 0.4, reg: [53, 69] } },
  ],
};

// THE WORLD TREE — the high places' guest (all five tiers of the Elderwood, the Stonebough Spur,
// the Shade, the Endless Climb). G major, 4/4 at 88: the sqwirl motif as an anthem, slow and broad
// (D . E . . G A | B~~), on a clarinet; a minor passage with stakes in it; and the anthem again
// with the whole band and a flute's descant over it. The theme of the climb.
const WORLDTREE_ANTHEM = {
  id: 'guest-worldtree', name: 'The World Tree', key: 'G major', bpm: 88, beats: 4, spb: 4, swing8: 0,
  variants: {
    voice: ['reed', 'reed', 'ocarina'],
    comp: ['guitar', 'marimba'],
  },
  sections: [
    { tag: 'intro', bars: 4, dyn: 0.5,
      chords: 'G | Em | C | D',
      comp: { inst: '$comp', pattern: 'roll', vel: 0.42, reg: [52, 71], max: 3 },
      bass: { pattern: 'half', vel: 0.75 },
      pad: { vel: 0.42, reg: [53, 70] } },
    { tag: 'A', bars: 8, dyn: 0.64,
      chords: 'G | Em | C | D | G | Em7 | C D7 | G',
      mel: { inst: '$voice', vel: 0.85, notes:
        'D4/4 E4/2 r/2 G4/4 A4/4 | B4/12 A4/2 G4/2 | G4/4 A4/2 r/2 C5/4 D5/4 | E5/12 D5/4 |'
        + ' D4/4 E4/2 r/2 G4/4 A4/4 | B4/8 D5/8 | E5/4 D5/4 C5/4 A4/4 | G4/16' },
      comp: { inst: '$comp', pattern: 'roll', vel: 0.4, reg: [52, 71], max: 3 },
      bass: { pattern: 'half', vel: 0.8 },
      pad: { vel: 0.38, reg: [53, 70] } },
    { tag: 'B', bars: 8, dyn: 0.74,
      chords: 'Em | C | G | D | Em | C | Am7 | D7',
      mel: { inst: 'ocarina', vel: 0.85, notes:
        'B4/6 A4/2 G4/8 | E5/6 D5/2 C5/8 | B4/6 C5/2 D5/8 | A4/12 r/4 |'
        + ' B4/6 A4/2 G4/8 | G5/6 F#5/2 E5/8 | C5/4 B4/4 A4/4 E5/4 | F#5/12 r/4' },
      comp: { inst: 'marimba', pattern: 'arp8', vel: 0.4, reg: [52, 72] },
      bass: { pattern: 'root5', vel: 0.82 },
      pad: { vel: 0.44, reg: [53, 70] },
      perc: 'o.......o.......', percVel: 0.72 },
    { tag: 'C', bars: 8, dyn: 0.9,
      chords: 'G | Em | C | D | G | Em7 | C D7 | G',
      mel: { inst: '$voice', vel: 0.88, notes:
        'D4/4 E4/2 r/2 G4/4 A4/4 | B4/12 A4/2 G4/2 | G4/4 A4/2 r/2 C5/4 D5/4 | E5/12 D5/4 |'
        + ' D4/4 E4/2 r/2 G4/4 A4/4 | B4/8 D5/8 | E5/4 D5/4 C5/4 A4/4 | G4/16' },
      counter: { inst: 'flute', vel: 0.55, notes:
        'B5/8 A5/8 | G5/16 | E5/8 D5/8 | F#5/16 | B5/8 A5/8 | G5/8 F#5/8 | G5/4 E5/4 F#5/4 A5/4 | G5/16' },
      comp: { inst: 'guitar', pattern: 'strum', vel: 0.5, reg: [52, 71], max: 3 },
      bass: { pattern: 'root5', vel: 0.9 },
      pad: { vel: 0.44, reg: [53, 70] },
      perc: 'D.......d.......|D.......d...o...', percVel: 0.82 },
    { tag: 'A2', bars: 8, dyn: 0.7,
      chords: 'G | Em | C | D | G | Em7 | C D7 | G',
      mel: { inst: 'kalimba', vel: 0.85, notes:
        'D5/4 E5/2 r/2 G5/4 A5/4 | B5/12 A5/2 G5/2 | G5/4 A5/2 r/2 C6/4 B5/4 | A5/12 F#5/4 |'
        + ' D5/4 E5/2 r/2 G5/4 A5/4 | B5/8 G5/8 | E5/4 D5/4 C5/4 A4/4 | G4/16' },
      comp: { inst: '$comp', pattern: 'roll', vel: 0.4, reg: [52, 71], max: 3 },
      bass: { pattern: 'half', vel: 0.8 },
      pad: { vel: 0.4, reg: [53, 70] } },
    { tag: 'coda', bars: 4, dyn: 0.5,
      chords: 'G | Em | C | D',
      mel: { inst: 'kalimba', vel: 0.7, notes: 'D5/4 E5/2 r/2 G5/4 A5/4 | B5/16 | r/16 | r/16' },
      comp: { inst: '$comp', pattern: 'roll', vel: 0.38, reg: [52, 71], max: 3 },
      bass: { pattern: 'half', vel: 0.72 },
      pad: { vel: 0.4, reg: [53, 70] } },
  ],
};

// ===========================================================================
// THE DANGER FAMILY, CONTINUED — a boss track for the deep places and one for the high places
// (music.js BOSS picks by where the fight is; Hackles Up keeps the early world's fights).
// ===========================================================================

// TEETH IN THE DARK — the deep places' boss (the roots, the Rotheart, the Sunless Root, the
// Depths). F# phrygian, 4/4 at 130 (DANGER): a pizzicato ostinato grinding on the flat second
// (F# G F# C#), a frame drum's double heartbeat, the sqwirl motif low on a bassoon as a threat (E
// F# . A B C#, answered by a fall through the flat second), a squeezebox stabbing; in B a flute
// cries over a half-diminished chord; a drum break; the last A with everything.
const TEETH = {
  id: 'danger-teeth', name: 'Teeth in the Dark', key: 'F# phrygian', bpm: 130, beats: 4, spb: 4, swing8: 0,
  danger: true,
  variants: {
    double: ['reed', 'reed', 'ocarina'],
    stabs: ['accordion', 'accordion', 'guitar'],
    cry: ['flute', 'ocarina'],
  },
  sections: [
    { tag: 'intro', bars: 2, dyn: 0.72,
      chords: 'F#m | F#m',
      ost: { inst: 'pizz', vel: 0.68, notes:
        'F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 A4/2 C#5/2' },
      bass: { pattern: 'gallop', vel: 0.75 },
      perc: 'D.d.....D.d.....', percVel: 0.8 },
    { tag: 'A', bars: 8, dyn: 0.8,
      chords: 'F#m | G | F#m | C#7 | F#m | G | Bm C#7 | F#m',
      mel: { inst: 'bassoon', vel: 0.95, notes:
        'E3/2 F#3/2 r/2 A3/2 B3/2 C#4/6 | r/4 D4/2 B3/2 G3/2 F#3/2 G3/4 | E3/2 F#3/2 r/2 A3/2 B3/2 C#4/6 | r/4 E#4/2 C#4/2 B3/2 G#3/2 E#3/4 |'
        + ' E3/2 F#3/2 r/2 A3/2 B3/2 C#4/2 F#4/4 | G4/2 D4/2 B3/2 G3/2 r/8 | D4/4 B3/4 C#4/4 E#4/4 | F#4/4 r/12' },
      counter: { inst: '$double', vel: 0.42, notes:
        'E4/2 F#4/2 r/2 A4/2 B4/2 C#5/6 | r/4 D5/2 B4/2 G4/2 F#4/2 G4/4 | E4/2 F#4/2 r/2 A4/2 B4/2 C#5/6 | r/4 E#5/2 C#5/2 B4/2 G#4/2 E#4/4 |'
        + ' E4/2 F#4/2 r/2 A4/2 B4/2 C#5/2 F#5/4 | G5/2 D5/2 B4/2 G4/2 r/8 | D5/4 B4/4 C#5/4 E#5/4 | F#5/4 r/12' },
      ost: { inst: 'pizz', vel: 0.54, notes:
        'F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | G4/2! B4/2 G4/2 D5/2! G4/2 B4/2 G4/2 D5/2 | F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | E#4/2! G#4/2 B4/2 C#5/2! E#4/2 G#4/2 B4/2 C#5/2 |'
        + ' F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | G4/2! B4/2 G4/2 D5/2! G4/2 B4/2 G4/2 D5/2 | F#4/2! B4/2 D5/2 B4/2 E#4/2! G#4/2 B4/2 G#4/2 | F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2' },
      bass: { pattern: 'gallop', vel: 0.85 },
      perc: 'D.d.....D.d.....', percVel: 0.8 },
    { tag: 'A2', bars: 8, dyn: 0.86,
      chords: 'F#m | G | F#m | C#7 | F#m | G | Bm C#7 | F#m',
      mel: { inst: 'bassoon', vel: 0.95, notes:
        'E3/2 F#3/2 r/2 A3/2 B3/2 C#4/6 | r/4 D4/2 B3/2 G3/2 F#3/2 G3/4 | E3/2 F#3/2 r/2 A3/2 B3/2 C#4/6 | r/4 E#4/2 C#4/2 B3/2 G#3/2 E#3/4 |'
        + ' E3/2 F#3/2 r/2 A3/2 B3/2 C#4/2 F#4/4 | G4/2 D4/2 B3/2 G3/2 r/8 | D4/4 B3/4 C#4/4 E#4/4 | F#4/4 r/12' },
      counter: { inst: '$double', vel: 0.6, notes:
        'E4/2 F#4/2 r/2 A4/2 B4/2 C#5/6 | r/4 D5/2 B4/2 G4/2 F#4/2 G4/4 | E4/2 F#4/2 r/2 A4/2 B4/2 C#5/6 | r/4 E#5/2 C#5/2 B4/2 G#4/2 E#4/4 |'
        + ' E4/2 F#4/2 r/2 A4/2 B4/2 C#5/2 F#5/4 | G5/2 D5/2 B4/2 G4/2 r/8 | D5/4 B4/4 C#5/4 E#5/4 | F#5/4 r/12' },
      ost: { inst: 'pizz', vel: 0.56, notes:
        'F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | G4/2! B4/2 G4/2 D5/2! G4/2 B4/2 G4/2 D5/2 | F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | E#4/2! G#4/2 B4/2 C#5/2! E#4/2 G#4/2 B4/2 C#5/2 |'
        + ' F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | G4/2! B4/2 G4/2 D5/2! G4/2 B4/2 G4/2 D5/2 | F#4/2! B4/2 D5/2 B4/2 E#4/2! G#4/2 B4/2 G#4/2 | F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2' },
      comp: { inst: '$stabs', pattern: 'stab', vel: 0.5, reg: [52, 72], max: 3 },
      bass: { pattern: 'gallop', vel: 0.88 },
      perc: 'D.d.t...D.d.t.d.', percVel: 0.82 },
    { tag: 'B', bars: 8, dyn: 0.8,
      chords: 'Bm | G | C#7 | F#m | Bm | G#m7b5 | C#7sus4 | C#7',
      mel: { inst: '$cry', vel: 0.88, notes:
        'D5/6 C#5/2 B4/8 | F#5/6 E5/2 D5/8 | E#5/8 G#5/8 | A5/12 r/4 |'
        + ' D5/6 C#5/2 B4/8 | D5/6 B4/2 G#4/8 | F#5/8 B4/4 C#5/4 | E#5/12 r/4' },
      ost: { inst: 'pizz', vel: 0.5, notes:
        'F#4/2! B4/2 D5/2 F#4/2 B4/2 D5/2 F#4/2 B4/2 | G4/2! B4/2 D5/2 G4/2 B4/2 D5/2 F#5/2 D5/2 | E#4/2! G#4/2 B4/2 E#4/2 G#4/2 B4/2 C#5/2 B4/2 | F#4/2! A4/2 C#5/2 F#4/2 A4/2 C#5/2 F#5/2 C#5/2 |'
        + ' F#4/2! B4/2 D5/2 F#4/2 B4/2 D5/2 F#4/2 B4/2 | G#4/2! B4/2 D5/2 G#4/2 B4/2 D5/2 F#5/2 D5/2 | F#4/2! G#4/2 B4/2 F#4/2 G#4/2 B4/2 C#5/2 B4/2 | E#4/2! G#4/2 B4/2 E#4/2 G#4/2 B4/2 C#5/2 B4/2' },
      comp: { inst: '$stabs', pattern: 'stab', vel: 0.48, reg: [52, 72], max: 3 },
      bass: { pattern: 'half', vel: 0.82 },
      pad: { vel: 0.42, reg: [50, 66] },
      perc: 'D.......t.......', percVel: 0.8 },
    { tag: 'break', bars: 4, dyn: 0.78,
      chords: 'F#m | F#m | G#m7b5 | C#7',
      mel: { inst: '$double', vel: 0.8, notes: 'r/16 | E4/2 F#4/2 r/2 A4/2 B4/2 C#5/6 | r/16 | r/16' },
      ost: { inst: 'pizz', vel: 0.58, notes:
        'F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | G#4/2! B4/2 D5/2 G#4/2 B4/2 D5/2 F#5/2 D5/2 | E#4/2! G#4/2 B4/2 C#5/2! E#4/2 G#4/2 B4/2 C#5/2' },
      bass: { pattern: 'gallop', vel: 0.85 },
      perc: 'D...d...D...d...|D.d.d.d.D.d.d.d.|D.dd.ddoD.dd.ddo|DoooDoooDoooOOOO', percVel: 0.85 },
    { tag: 'A3', bars: 8, dyn: 0.94,
      chords: 'F#m | G | F#m | C#7 | F#m | G | Bm C#7 | F#m',
      mel: { inst: 'bassoon', vel: 0.95, notes:
        'E3/2 F#3/2 r/2 A3/2 B3/2 C#4/6 | r/4 D4/2 B3/2 G3/2 F#3/2 G3/4 | E3/2 F#3/2 r/2 A3/2 B3/2 C#4/6 | r/4 E#4/2 C#4/2 B3/2 G#3/2 E#3/4 |'
        + ' E3/2 F#3/2 r/2 A3/2 B3/2 C#4/2 F#4/4 | G4/2 D4/2 B3/2 G3/2 r/8 | D4/4 B3/4 C#4/4 E#4/4 | F#4/4 r/12' },
      counter: { inst: '$double', vel: 0.64, notes:
        'E4/2 F#4/2 r/2 A4/2 B4/2 C#5/6 | r/4 D5/2 B4/2 G4/2 F#4/2 G4/4 | E4/2 F#4/2 r/2 A4/2 B4/2 C#5/6 | r/4 E#5/2 C#5/2 B4/2 G#4/2 E#4/4 |'
        + ' E4/2 F#4/2 r/2 A4/2 B4/2 C#5/2 F#5/4 | G5/2 D5/2 B4/2 G4/2 r/8 | D5/4 B4/4 C#5/4 E#5/4 | F#5/4 r/12' },
      ost: { inst: 'pizz', vel: 0.58, notes:
        'F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | G4/2! B4/2 G4/2 D5/2! G4/2 B4/2 G4/2 D5/2 | F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | E#4/2! G#4/2 B4/2 C#5/2! E#4/2 G#4/2 B4/2 C#5/2 |'
        + ' F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | G4/2! B4/2 G4/2 D5/2! G4/2 B4/2 G4/2 D5/2 | F#4/2! B4/2 D5/2 B4/2 E#4/2! G#4/2 B4/2 G#4/2 | F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2' },
      comp: { inst: '$stabs', pattern: 'stab', vel: 0.55, reg: [52, 72], max: 3 },
      bass: { pattern: 'gallop', vel: 0.92 },
      perc: 'D.d.t.dhD.d.t.dh', percVel: 0.9 },
    { tag: 'tag', bars: 2, dyn: 0.72,
      chords: 'F#m | C#7',
      ost: { inst: 'pizz', vel: 0.62, notes:
        'F#4/2! G4/2 F#4/2 C#5/2! F#4/2 G4/2 F#4/2 C#5/2 | E#4/2! G#4/2 B4/2 C#5/2! E#4/2 G#4/2 B4/2 C#5/2' },
      bass: { pattern: 'gallop', vel: 0.8 },
      perc: 'D.d.....D.d.....|D.d.....DoooOOOO', percVel: 0.85 },
  ],
};

// TALONS — the high places' boss (the World Tree, the Stonebough Spur, the Shade, the Climb).
// A minor, a 6/8 gallop at a dotted-quarter of 126 (DANGER): pizzicato strings galloping
// (da-di da-di), the motif flung up on a flute and held at the top like a bird of prey hanging on
// the wind (G A . C D E | A~~), a frame drum like wingbeats; in B a clarinet's long line over a
// half-diminished chord; a drum break; the last A with everything.
const TALONS = {
  id: 'danger-talons', name: 'Talons', key: 'A minor', bpm: 126, beats: 2, spb: 6, swing8: 0,
  danger: true,
  variants: {
    lead: ['flute', 'flute', 'ocarina'],
    stabs: ['accordion', 'guitar'],
    long: ['reed', 'reed', 'bassoon'],
  },
  sections: [
    { tag: 'intro', bars: 4, dyn: 0.72,
      chords: 'Am | Am | Am | E7',
      ost: { inst: 'pizz', vel: 0.66, notes:
        'A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! E5/2 | G#4/4! B4/2 G#4/4! D5/2' },
      bass: { pattern: 'dotted', vel: 0.8 },
      perc: 'D.....d.....|D.....d.....|D.....d.....|D..d..D.dd.d', percVel: 0.8 },
    { tag: 'A', bars: 8, dyn: 0.82,
      chords: 'Am | Am | F | G | Am | Am | Dm | E7',
      mel: { inst: '$lead', vel: 0.85, notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/2 | A5/12 | A5/4 G5/2 F5/4 C5/2 | D5/6 B4/6 |'
        + ' G4/2 A4/2 r/2 C5/2 D5/2 E5/2 | E5/12 | F5/4 E5/2 D5/4 F5/2 | E5/6 G#4/6' },
      ost: { inst: 'pizz', vel: 0.52, notes:
        'A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! F5/2 | G4/4! B4/2 G4/4! D5/2 |'
        + ' A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! E5/2 | A4/4! D5/2 A4/4! F5/2 | G#4/4! B4/2 G#4/4! D5/2' },
      bass: { pattern: 'dotted', vel: 0.85 },
      perc: 'D.....d.....', percVel: 0.82 },
    { tag: 'A2', bars: 8, dyn: 0.86,
      chords: 'Am | Am | F | G | Am | Am | Dm | E7',
      mel: { inst: '$lead', vel: 0.85, notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/2 | A5/12 | A5/4 G5/2 F5/4 C5/2 | D5/6 B4/6 |'
        + ' G4/2 A4/2 r/2 C5/2 D5/2 E5/2 | E5/12 | F5/4 E5/2 D5/4 F5/2 | E5/6 G#4/6' },
      counter: { inst: '$long', vel: 0.52, notes:
        'E4/12 | C5/6 E5/6 | F4/6 A4/6 | G4/6 B4/6 | E4/12 | C5/6 A4/6 | D4/6 F4/6 | B4/6 E4/6' },
      ost: { inst: 'pizz', vel: 0.54, notes:
        'A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! F5/2 | G4/4! B4/2 G4/4! D5/2 |'
        + ' A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! E5/2 | A4/4! D5/2 A4/4! F5/2 | G#4/4! B4/2 G#4/4! D5/2' },
      comp: { inst: '$stabs', pattern: 'jig68', vel: 0.48, reg: [52, 72], max: 3 },
      bass: { pattern: 'dotted', vel: 0.88 },
      perc: 'D..d..d.....|D..d..d..d..', percVel: 0.84 },
    { tag: 'B', bars: 8, dyn: 0.8,
      chords: 'F | C | Dm | E7 | F | Dm | Bm7b5 | E7',
      mel: { inst: '$long', vel: 0.88, notes:
        'A4/12 | G4/6 E4/6 | F4/6 A4/6 | G#4/12 | C5/12 | D5/6 F5/6 | F5/6 D5/6 | B4/6 G#4/6' },
      ost: { inst: 'pizz', vel: 0.48, notes:
        'A4/4! C5/2 A4/4! F5/2 | G4/4! C5/2 G4/4! E5/2 | A4/4! D5/2 A4/4! F5/2 | G#4/4! B4/2 G#4/4! D5/2 |'
        + ' A4/4! C5/2 A4/4! F5/2 | A4/4! D5/2 A4/4! F5/2 | A4/4! B4/2 A4/4! D5/2 | G#4/4! B4/2 G#4/4! D5/2' },
      comp: { inst: '$stabs', pattern: 'jig68', vel: 0.46, reg: [52, 72], max: 3 },
      bass: { pattern: 'dotted', vel: 0.82 },
      pad: { vel: 0.44, reg: [50, 66] },
      perc: 'D.....d.....', percVel: 0.8 },
    { tag: 'break', bars: 4, dyn: 0.78,
      chords: 'Am | Am | Bm7b5 | E7',
      mel: { inst: '$lead', vel: 0.8, notes: 'r/12 | G4/2 A4/2 r/2 C5/2 D5/2 E5/2 | r/12 | r/12' },
      ost: { inst: 'pizz', vel: 0.56, notes:
        'A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! E5/2 | A4/4! B4/2 A4/4! D5/2 | G#4/4! B4/2 G#4/4! D5/2' },
      bass: { pattern: 'dotted', vel: 0.85 },
      perc: 'D..d..D..d..|D.dd.dD.dd.d|DoooooDooooo|DoDoDoOOOOOO', percVel: 0.85 },
    { tag: 'A3', bars: 8, dyn: 0.94,
      chords: 'Am | Am | F | G | Am | Am | Dm | E7',
      mel: { inst: '$lead', vel: 0.85, notes:
        'G4/2 A4/2 r/2 C5/2 D5/2 E5/2 | A5/12 | A5/4 G5/2 F5/4 C5/2 | D5/6 B4/6 |'
        + ' G4/2 A4/2 r/2 C5/2 D5/2 E5/2 | E5/12 | F5/4 E5/2 D5/4 F5/2 | E5/6 G#4/6' },
      counter: { inst: '$long', vel: 0.56, notes:
        'E4/12 | C5/6 E5/6 | F4/6 A4/6 | G4/6 B4/6 | E4/12 | C5/6 A4/6 | D4/6 F4/6 | B4/6 E4/6' },
      ost: { inst: 'pizz', vel: 0.56, notes:
        'A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! F5/2 | G4/4! B4/2 G4/4! D5/2 |'
        + ' A4/4! C5/2 A4/4! E5/2 | A4/4! C5/2 A4/4! E5/2 | A4/4! D5/2 A4/4! F5/2 | G#4/4! B4/2 G#4/4! D5/2' },
      comp: { inst: '$stabs', pattern: 'jig68', vel: 0.52, reg: [52, 72], max: 3 },
      bass: { pattern: 'dotted', vel: 0.92 },
      perc: 'D..d.dD..d.d|D..d.dD.dd.d', percVel: 0.88 },
    { tag: 'tag', bars: 2, dyn: 0.72,
      chords: 'Am | E7',
      ost: { inst: 'pizz', vel: 0.6, notes: 'A4/4! C5/2 A4/4! E5/2 | G#4/4! B4/2 G#4/4! D5/2' },
      bass: { pattern: 'dotted', vel: 0.8 },
      perc: 'D.....d.....|D..d..DoooOO', percVel: 0.82 },
  ],
};

// ===========================================================================
// The registry, read by music.js.
// ===========================================================================
export const LATER_FAMILY_SPECS = {
  deeproots: [ROOTBOUND, HOLLOW_WALTZ],
  corrupted: [HEARTROT, SUNLESS],
  underbough: [LANTERNWORK, KNOTHOLE],
  worldtree: [ROOTHOLD, BARKCLIMB],
  airy: [CROWNREACH, GALE],
  dawn: [TOPWORLD, SUNWHEEL],
  stonecold: [COLDSTONE, LONGWATCH],
};
// A zone's own lead piece, played first on a first visit (music.js ZONE_LEADS).
export const LATER_LEAD_SPECS = { elderwood3: SPIRAL };
export const DEPTHS_SPECS = [DEEPER, UNDERDEEP];
export const CLIMB_SPECS = [UPDRAFT, THINAIR];
export const GUEST_SPECS = { deep: LONGWAYDOWN, high: WORLDTREE_ANTHEM };
export const LATER_DANGER_SPECS = { deep: TEETH, high: TALONS };

const TRIMS = {
  'deeproots-rootbound': 1.05, 'deeproots-hollowwaltz': 1.23,
  'corrupted-heartrot': 0.92, 'corrupted-sunless': 1.07,
  'underbough-lanternwork': 0.97, 'underbough-knothole': 0.81,
  'worldtree-roothold': 0.85, 'worldtree-barkclimb': 0.76, 'worldtree-spiral': 0.72,
  'airy-crownreach': 0.79, 'airy-gale': 0.74,
  'dawn-topworld': 0.78, 'dawn-sunwheel': 0.74,
  'stonecold-coldstone': 0.94, 'stonecold-longwatch': 0.8,
  'depths-deeper': 0.83, 'depths-underdeep': 1.15, 'climb-updraft': 0.81, 'climb-thinair': 0.94,
  'guest-longwaydown': 0.87, 'guest-worldtree': 0.95,
  'danger-teeth': 0.86, 'danger-talons': 0.67,
};
for (const spec of [
  ...Object.values(LATER_FAMILY_SPECS).flat(), ...Object.values(LATER_LEAD_SPECS), ...DEPTHS_SPECS,
  ...CLIMB_SPECS, ...Object.values(GUEST_SPECS), ...Object.values(LATER_DANGER_SPECS),
]) spec.trim = TRIMS[spec.id] || 1;
