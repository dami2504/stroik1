import { NotationSystem, NoteDuration, ScoreNote, ViolinStringDef, ViolinStringName } from '../types';

export const VIOLIN_STRINGS: ViolinStringDef[] = [
  { name: 'G', octave: 3, midi: 55, semiFromA4: -14 },
  { name: 'D', octave: 4, midi: 62, semiFromA4: -7 },
  { name: 'A', octave: 4, midi: 69, semiFromA4: 0 },
  { name: 'E', octave: 5, midi: 76, semiFromA4: 7 },
];

export const DURATION_BEATS: Record<NoteDuration, number> = {
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
};

const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

// Diatonic index per semitone inside an octave (0=C, 1=D, 2=E, 3=F, 4=G, 5=A, 6=B/H)
const SHARP_DIATONIC: Array<{ step: number; acc: number }> = [
  { step: 0, acc: 0 },
  { step: 0, acc: 1 },
  { step: 1, acc: 0 },
  { step: 1, acc: 1 },
  { step: 2, acc: 0 },
  { step: 3, acc: 0 },
  { step: 3, acc: 1 },
  { step: 4, acc: 0 },
  { step: 4, acc: 1 },
  { step: 5, acc: 0 },
  { step: 5, acc: 1 },
  { step: 6, acc: 0 },
];

const FLAT_DIATONIC: Array<{ step: number; acc: number }> = [
  { step: 0, acc: 0 },
  { step: 1, acc: -1 },
  { step: 1, acc: 0 },
  { step: 2, acc: -1 },
  { step: 2, acc: 0 },
  { step: 3, acc: 0 },
  { step: 4, acc: -1 },
  { step: 4, acc: 0 },
  { step: 5, acc: -1 },
  { step: 5, acc: 0 },
  { step: 6, acc: -1 },
  { step: 6, acc: 0 },
];

// Order of sharps and flats on treble clef as diatonic step (0=C..6=B)
export const SHARP_ORDER_STEPS = [3, 0, 4, 1, 5, 2, 6]; // F, C, G, D, A, E, B
export const FLAT_ORDER_STEPS = [6, 2, 5, 1, 4, 0, 3]; // B, E, A, D, G, C, F

// Absolute diatonic positions (octave * 7 + step) for treble clef key signature symbols
export const TREBLE_SHARP_POS = [
  5 * 7 + 3, // F5
  5 * 7 + 0, // C5
  5 * 7 + 4, // G5
  5 * 7 + 1, // D5
  4 * 7 + 5, // A4
  5 * 7 + 2, // E5
  4 * 7 + 6, // B4
];

export const TREBLE_FLAT_POS = [
  4 * 7 + 6, // B4
  5 * 7 + 2, // E5
  4 * 7 + 5, // A4
  5 * 7 + 1, // D5
  4 * 7 + 4, // G4
  5 * 7 + 0, // C5
  4 * 7 + 3, // F4
];

export function midiToFreq(midi: number, a4 = 440): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq: number, a4 = 440): number {
  return 69 + 12 * Math.log2(freq / a4);
}

export function centsBetween(freq: number, targetFreq: number): number {
  return 1200 * Math.log2(freq / targetFreq);
}

export function formatNoteName(
  midi: number,
  notation: NotationSystem = 'B',
  preferFlats = false,
  includeOctave = true
): string {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  let name = (preferFlats ? FLAT_NAMES : SHARP_NAMES)[pc];
  if (notation === 'H') {
    if (name === 'B') name = 'H';
    else if (name === 'B♭') name = 'B';
  }
  return includeOctave ? `${name}${oct}` : name;
}

export function splitNoteName(
  midi: number,
  notation: NotationSystem = 'B',
  preferFlats = false
): { letter: string; accidental: string; octave: number } {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  let raw = (preferFlats ? FLAT_NAMES : SHARP_NAMES)[pc];
  if (notation === 'H') {
    if (raw === 'B') raw = 'H';
    else if (raw === 'B♭') raw = 'B';
  }
  const letter = raw[0];
  const accidental = raw.slice(1);
  return { letter, accidental, octave };
}

export function getDiatonicInfo(midi: number, keySharps = 0): {
  diatonicPos: number; // relative to C0 (C4 = 28, E4 = 30 bottom line of treble staff)
  step: number;
  octave: number;
  accidental: number; // -1 flat, 0 natural, 1 sharp
  displayAccidental: -1 | 0 | 1 | 2 | null; // null if covered by key signature, 2 = natural sign
} {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const useFlats = keySharps < 0;
  const info = (useFlats ? FLAT_DIATONIC : SHARP_DIATONIC)[pc];
  const diatonicPos = octave * 7 + info.step;

  // Determine key signature accidental for this step
  let sigAcc = 0;
  if (keySharps > 0 && SHARP_ORDER_STEPS.slice(0, keySharps).includes(info.step)) {
    sigAcc = 1;
  } else if (keySharps < 0 && FLAT_ORDER_STEPS.slice(0, Math.abs(keySharps)).includes(info.step)) {
    sigAcc = -1;
  }

  let displayAccidental: -1 | 0 | 1 | 2 | null = null;
  if (info.acc !== sigAcc) {
    if (info.acc === 0) displayAccidental = 2; // natural sign (kasownik)
    else if (info.acc === 1) displayAccidental = 1; // sharp
    else if (info.acc === -1) displayAccidental = -1; // flat
  }

  return {
    diatonicPos,
    step: info.step,
    octave,
    accidental: info.acc,
    displayAccidental,
  };
}

/**
 * Returns first-position violin fingering (string + finger number 0-4 + semitone offset from open string).
 * Favors 4th finger only when requested; otherwise defaults to open string on D5/A5/E5 where natural for beginners.
 */
export function getViolinFingering(
  midi: number,
  explicitString?: ViolinStringName,
  explicitFinger?: 0 | 1 | 2 | 3 | 4
): { string: ViolinStringName; finger: 0 | 1 | 2 | 3 | 4; semitones: number; fingerLabel: string } {
  if (explicitString && explicitFinger !== undefined) {
    const strDef = VIOLIN_STRINGS.find((s) => s.name === explicitString) ?? VIOLIN_STRINGS[2];
    const semitones = midi - strDef.midi;
    return {
      string: explicitString,
      finger: explicitFinger,
      semitones,
      fingerLabel: fingerLabelFor(explicitFinger, semitones),
    };
  }

  let chosen = VIOLIN_STRINGS[0];
  if (midi >= 76) chosen = VIOLIN_STRINGS[3]; // E5+
  else if (midi >= 69) chosen = VIOLIN_STRINGS[2]; // A4..D#5
  else if (midi >= 62) chosen = VIOLIN_STRINGS[1]; // D4..G#4
  else chosen = VIOLIN_STRINGS[0]; // G3..C#4

  const semitones = Math.max(0, Math.min(7, midi - chosen.midi));
  const finger = semitonesToFinger(semitones);
  return {
    string: chosen.name,
    finger,
    semitones,
    fingerLabel: fingerLabelFor(finger, semitones),
  };
}

function semitonesToFinger(semitones: number): 0 | 1 | 2 | 3 | 4 {
  if (semitones <= 0) return 0;
  if (semitones <= 2) return 1;
  if (semitones <= 4) return 2;
  if (semitones <= 5) return 3;
  return 4;
}

function fingerLabelFor(finger: 0 | 1 | 2 | 3 | 4, semitones: number): string {
  if (finger === 0) return 'Pusta struna';
  if (finger === 1) return semitones === 1 ? '1. palec (niski)' : '1. palec';
  if (finger === 2) return semitones === 3 ? '2. palec (niski)' : '2. palec (wysoki)';
  if (finger === 3) return semitones === 6 ? '3. palec (wysoki)' : '3. palec';
  return '4. palec';
}

export interface FirstPositionOccurrence {
  string: ViolinStringName;
  midi: number;
  semitones: number;
  finger: 0 | 1 | 2 | 3 | 4;
  fingerLabel: string;
}

/**
 * Finds where a pitch class (0=C .. 11=B/H) exists on each violin string in 1st position (0..7 semitones).
 */
export function getFirstPositionOccurrencesForPitchClass(
  pitchClass: number
): Record<ViolinStringName, FirstPositionOccurrence | null> {
  const pc = ((pitchClass % 12) + 12) % 12;
  const result: Record<ViolinStringName, FirstPositionOccurrence | null> = {
    G: null,
    D: null,
    A: null,
    E: null,
  };

  for (const str of VIOLIN_STRINGS) {
    for (let semi = 0; semi <= 7; semi++) {
      const midi = str.midi + semi;
      if (((midi % 12) + 12) % 12 === pc) {
        const finger = semitonesToFinger(semi);
        result[str.name] = {
          string: str.name,
          midi,
          semitones: semi,
          finger,
          fingerLabel: fingerLabelFor(finger, semi),
        };
        break;
      }
    }
  }
  return result;
}

/**
 * Finds on which violin strings an exact MIDI pitch exists in 1st position (0..7 semitones).
 * Unisons (D4, A4, E5) appear on two adjacent strings (4th finger & open string).
 */
export function getFirstPositionOccurrencesForMidi(
  midi: number
): Record<ViolinStringName, FirstPositionOccurrence | null> {
  const result: Record<ViolinStringName, FirstPositionOccurrence | null> = {
    G: null,
    D: null,
    A: null,
    E: null,
  };

  for (const str of VIOLIN_STRINGS) {
    const semi = midi - str.midi;
    if (semi >= 0 && semi <= 7) {
      const finger = semitonesToFinger(semi);
      result[str.name] = {
        string: str.name,
        midi,
        semitones: semi,
        finger,
        fingerLabel: fingerLabelFor(finger, semi),
      };
    }
  }
  return result;
}

export function formatPitchClassName(
  pitchClass: number,
  notation: NotationSystem = 'B',
  preferFlats = false
): string {
  return formatNoteName(60 + (((pitchClass % 12) + 12) % 12), notation, preferFlats, false);
}

export const NATURAL_PITCH_CLASSES = [0, 2, 4, 5, 7, 9, 11]; // C, D, E, F, G, A, H/B
export const ALL_PITCH_CLASSES = [7, 2, 9, 4, 11, 0, 5, 6, 1, 8, 3, 10]; // circle-friendly order

/**
 * Returns sorted MIDI pitches playable in 1st position (G3=55 .. B5=83).
 */
export function getFirstPositionMidiPool(
  accidentals: 'natural' | 'sharps' | 'flats'
): number[] {
  const allowed = accidentals === 'natural' ? new Set(NATURAL_PITCH_CLASSES) : null;
  const pool: number[] = [];
  for (let midi = 55; midi <= 83; midi++) {
    const pc = ((midi % 12) + 12) % 12;
    if (!allowed || allowed.has(pc)) {
      pool.push(midi);
    }
  }
  return pool;
}

export function getTempoName(bpm: number): string {
  if (bpm < 40) return 'Grave';
  if (bpm < 60) return 'Largo';
  if (bpm < 66) return 'Larghetto';
  if (bpm < 76) return 'Adagio';
  if (bpm < 108) return 'Andante';
  if (bpm < 120) return 'Moderato';
  if (bpm < 156) return 'Allegro';
  if (bpm < 176) return 'Vivace';
  return 'Presto';
}

export function getKeyDisplayLabel(keySignature: string, notation: NotationSystem): string {
  if (notation === 'H') {
    if (keySignature === 'B') return 'H-dur';
    if (keySignature === 'Bb') return 'B-dur';
  }
  const map: Record<string, string> = {
    C: 'C-dur',
    G: 'G-dur (1♯)',
    D: 'D-dur (2♯)',
    A: 'A-dur (3♯)',
    E: 'E-dur (4♯)',
    F: 'F-dur (1♭)',
    Am: 'a-moll',
    Dm: 'd-moll (1♭)',
    Em: 'e-moll (1♯)',
  };
  return map[keySignature] ?? keySignature;
}

export function getKeySharps(keySignature: string): number {
  const map: Record<string, number> = {
    C: 0,
    Am: 0,
    G: 1,
    Em: 1,
    D: 2,
    Bm: 2,
    A: 3,
    F: -1,
    Dm: -1,
    Bb: -2,
  };
  return map[keySignature] ?? 0;
}

export interface FingerHint {
  state: 'idle' | 'pure' | 'flat' | 'sharp' | 'wrong-note';
  headline: string;
  detail: string;
  direction: 'up' | 'down' | 'ok' | 'none';
  cents: number | null;
  detectedMidi: number | null;
}

/**
 * Generates explicit, practical Polish violin feedback telling the learner
 * whether to slide the finger higher (toward the bridge) or lower (toward the nut).
 */
export function evaluatePitchAgainstTarget(
  detectedFreq: number | null,
  targetNote: ScoreNote,
  toleranceCents: number,
  a4: number,
  notation: NotationSystem,
  keySharps: number
): FingerHint {
  const targetFing = getViolinFingering(targetNote.midi, targetNote.string, targetNote.finger);
  const preferFlats = keySharps < 0;
  const targetName = formatNoteName(targetNote.midi, notation, preferFlats, true);

  if (!detectedFreq || detectedFreq <= 0) {
    return {
      state: 'idle',
      headline: `Zagraj ${targetName}`,
      detail:
        targetFing.finger === 0
          ? `Pusta struna ${targetFing.string}`
          : `Struna ${targetFing.string} · ${targetFing.fingerLabel}`,
      direction: 'none',
      cents: null,
      detectedMidi: null,
    };
  }

  const targetFreq = midiToFreq(targetNote.midi, a4);
  const cents = centsBetween(detectedFreq, targetFreq);
  const detectedMidi = Math.round(freqToMidi(detectedFreq, a4));
  const detectedName = formatNoteName(detectedMidi, notation, preferFlats, true);

  // Within tolerance: PURE!
  if (Math.abs(cents) <= toleranceCents) {
    return {
      state: 'pure',
      headline: 'Czysto! Trzymaj dźwięk',
      detail:
        targetFing.finger === 0
          ? `Pusta struna ${targetFing.string} stroi idealnie`
          : `${targetFing.fingerLabel} na strunie ${targetFing.string} trafiony czysto`,
      direction: 'ok',
      cents,
      detectedMidi,
    };
  }

  // Far from target note (> 75 cents away -> wrong note or wrong string)
  if (Math.abs(cents) > 75) {
    const semiDiff = targetNote.midi - detectedMidi;
    const isFlatSide = cents < 0;
    const detectedFing = getViolinFingering(detectedMidi);
    let detail = `Wykryto ${detectedName}, potrzeba ${targetName}.`;

    if (detectedFing.string !== targetFing.string) {
      detail = `Wykryto ${detectedName} (struna ${detectedFing.string}) — przejdź na strunę ${targetFing.string}.`;
    } else if (Math.abs(semiDiff) === 1) {
      detail = isFlatSide
        ? `O pół tonu za nisko (${detectedName}) — ${targetFing.finger === 0 ? `sprawdź strunę ${targetFing.string}` : `przesuń ${targetFing.finger}. palec wyżej (bliżej podstawka)`}.`
        : `O pół tonu za wysoko (${detectedName}) — ${targetFing.finger === 0 ? `puść palec i zagraj pustą strunę ${targetFing.string}` : `cofnij ${targetFing.finger}. palec niżej (bliżej prożka)`}.`;
    } else if (Math.abs(semiDiff) === 12) {
      detail = isFlatSide
        ? `Grasz oktawę za nisko (${detectedName}). Zagraj ${targetName}.`
        : `Grasz oktawę za wysoko (${detectedName}). Zagraj ${targetName}.`;
    }

    return {
      state: 'wrong-note',
      headline: isFlatSide ? `Inna nuta — za nisko` : `Inna nuta — za wysoko`,
      detail,
      direction: isFlatSide ? 'up' : 'down',
      cents,
      detectedMidi,
    };
  }

  // Close to target note (intonation adjustment needed!)
  if (cents < 0) {
    if (targetFing.finger === 0) {
      return {
        state: 'flat',
        headline: `Za nisko · struna ${targetFing.string}`,
        detail: `Dźwięk jest niższy o ${Math.abs(Math.round(cents))}¢. Sprawdź strój struny ${targetFing.string} w stroiku.`,
        direction: 'up',
        cents,
        detectedMidi,
      };
    }
    return {
      state: 'flat',
      headline: `${targetFing.finger}. palec WYŻEJ`,
      detail: `Przesuń ${targetFing.finger}. palec lekko bliżej podstawka (wyższy dźwięk).`,
      direction: 'up',
      cents,
      detectedMidi,
    };
  }

  // cents > 0
  if (targetFing.finger === 0) {
    return {
      state: 'sharp',
      headline: `Za wysoko · struna ${targetFing.string}`,
      detail: `Dźwięk jest wyższy o ${Math.round(cents)}¢. Sprawdź, czy nie dotykasz struny palcem lub dostrój w stroiku.`,
      direction: 'down',
      cents,
      detectedMidi,
    };
  }
  return {
    state: 'sharp',
    headline: `${targetFing.finger}. palec NIŻEJ`,
    detail: `Cofnij ${targetFing.finger}. palec lekko bliżej prożka (niższy dźwięk).`,
    direction: 'down',
    cents,
    detectedMidi,
  };
}

/**
 * Parses a user-entered note sequence like "D4 E4 F#4 G4 A4:2" into ScoreNote[].
 * Supported format per token: Note[#|b]Octave[:duration] where duration is w, h, q, e (or 4, 2, 1, 0.5).
 */
export function parseCustomNotes(input: string): { notes: ScoreNote[]; error: string | null } {
  const tokens = input
    .trim()
    .split(/[\s,;]+/)
    .filter(Boolean);
  if (tokens.length === 0) {
    return { notes: [], error: 'Wpisz przynajmniej jedną nutę, np. D4 E4 F#4 G4 A4.' };
  }

  const baseSemitone: Record<string, number> = {
    C: 0,
    D: 2,
    E: 4,
    F: 5,
    G: 7,
    A: 9,
    B: 11,
    H: 11,
  };

  const notes: ScoreNote[] = [];
  for (const raw of tokens) {
    const m = raw.match(/^([A-Ha-h])([#♯b♭]?)(\d)(?::([whqeWHQE]|4|2|1|0\.5))?$/);
    if (!m) {
      return {
        notes: [],
        error: `Nie rozpoznano nuty „${raw}”. Użyj zapisu np. G3, A4, F#4, C#5 lub D4:h.`,
      };
    }
    const letter = m[1].toUpperCase();
    const accStr = m[2];
    const octave = parseInt(m[3], 10);
    const durStr = (m[4] || 'q').toLowerCase();

    let semi = baseSemitone[letter];
    if (accStr === '#' || accStr === '♯') semi += 1;
    else if (accStr === 'b' || accStr === '♭') semi -= 1;

    const midi = (octave + 1) * 12 + semi;
    if (midi < 55 || midi > 88) {
      return {
        notes: [],
        error: `Nuta „${raw}” jest poza zakresem I pozycji skrzypiec (G3–E6).`,
      };
    }

    let duration: NoteDuration = 'quarter';
    if (durStr === 'w' || durStr === '4') duration = 'whole';
    else if (durStr === 'h' || durStr === '2') duration = 'half';
    else if (durStr === 'e' || durStr === '0.5') duration = 'eighth';

    notes.push({ midi, duration });
  }

  if (notes.length > 64) {
    return { notes: [], error: 'Maksymalna długość własnego ćwiczenia to 64 nuty.' };
  }

  return { notes, error: null };
}

export function serializeNotes(notes: ScoreNote[]): string {
  const durShort: Record<NoteDuration, string> = {
    whole: ':w',
    half: ':h',
    quarter: '',
    eighth: ':e',
  };
  return notes
    .map((n) => {
      const { letter, accidental, octave } = splitNoteName(n.midi, 'B', false);
      const asciiAcc = accidental === '♯' ? '#' : accidental === '♭' ? 'b' : '';
      return `${letter}${asciiAcc}${octave}${durShort[n.duration]}`;
    })
    .join(' ');
}
