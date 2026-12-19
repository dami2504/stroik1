import { strFromU8, unzipSync } from 'fflate';
import { NoteDuration, NoteSlur, ScoreNote } from '../types';
import { FLAT_ORDER_STEPS, SHARP_ORDER_STEPS, getKeySharps } from './theory';

export interface ImportedScoreResult {
  title: string;
  composer: string;
  keySignature: string;
  timeSignature: { num: number; den: number };
  defaultBpm: number;
  notes: ScoreNote[];
  slurs?: NoteSlur[];
  warning?: string;
  error?: string;
}

const STEP_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
  H: 11,
};

const FIFTHS_TO_KEY: Record<number, string> = {
  [-3]: 'Eb',
  [-2]: 'Bb',
  [-1]: 'F',
  0: 'C',
  1: 'G',
  2: 'D',
  3: 'A',
  4: 'E',
};

function beatsToDuration(beats: number): NoteDuration {
  if (beats >= 3) return 'whole';
  if (beats >= 1.5) return 'half';
  if (beats >= 0.75) return 'quarter';
  return 'eighth';
}

function clampToViolinRange(midi: number): { midi: number; clamped: boolean } {
  let m = midi;
  let clamped = false;
  while (m < 55) {
    m += 12;
    clamped = true;
  }
  while (m > 88) {
    m -= 12;
    clamped = true;
  }
  return { midi: m, clamped };
}

/**
 * Extracts the main MusicXML document string from a compressed .mxl (ZIP) archive.
 */
export function extractXmlFromMxl(buffer: ArrayBuffer): { xml?: string; error?: string } {
  try {
    const files = unzipSync(new Uint8Array(buffer));
    const names = Object.keys(files);

    // Check META-INF/container.xml for the canonical rootfile path
    const containerKey = names.find((k) => k.toLowerCase() === 'meta-inf/container.xml');
    if (containerKey) {
      const containerText = strFromU8(files[containerKey]);
      const match = containerText.match(/full-path\s*=\s*["']([^"']+)["']/i);
      if (match?.[1] && files[match[1]]) {
        return { xml: strFromU8(files[match[1]]) };
      }
    }

    // Fallback: pick first non-META-INF .musicxml or .xml file
    const xmlKey = names.find(
      (k) =>
        !k.toLowerCase().startsWith('meta-inf/') &&
        (k.toLowerCase().endsWith('.musicxml') || k.toLowerCase().endsWith('.xml'))
    );
    if (xmlKey) {
      return { xml: strFromU8(files[xmlKey]) };
    }

    return { error: 'W archiwum .mxl nie znaleziono pliku nutowego XML.' };
  } catch {
    return { error: 'Nie udało się rozpakować pliku .mxl (plik może być uszkodzony).' };
  }
}

/**
 * Parses an uncompressed MusicXML (.xml / .musicxml) string in the browser using DOMParser.
 * Reads the first part/voice melody (skips rests and secondary chord notes).
 */
export function parseMusicXml(xmlText: string): ImportedScoreResult {
  const empty: ImportedScoreResult = {
    title: '',
    composer: '',
    keySignature: 'C',
    timeSignature: { num: 4, den: 4 },
    defaultBpm: 72,
    notes: [],
  };

  let doc: Document;
  try {
    const parser = new DOMParser();
    doc = parser.parseFromString(xmlText, 'application/xml');
    if (doc.querySelector('parsererror')) {
      return {
        ...empty,
        error: 'Plik nie wygląda na poprawny plik MusicXML (.xml / .musicxml).',
      };
    }
  } catch {
    return {
      ...empty,
      error: 'Nie udało się odczytać pliku XML.',
    };
  }

  const title =
    doc.querySelector('work > work-title')?.textContent?.trim() ||
    doc.querySelector('movement-title')?.textContent?.trim() ||
    'Zaimportowany utwór';

  const composer =
    doc.querySelector('identification > creator[type="composer"]')?.textContent?.trim() ||
    doc.querySelector('identification > creator')?.textContent?.trim() ||
    'Import MusicXML';

  const firstPart = doc.querySelector('part');
  if (!firstPart) {
    return { ...empty, error: 'Brak partii nutowych (<part>) w pliku MusicXML.' };
  }

  let divisions = 1;
  let keySignature = 'C';
  let timeSignature = { num: 4, den: 4 };
  let defaultBpm = 72;
  let gotTempo = false;
  let transposedCount = 0;

  const notes: ScoreNote[] = [];
  const slurs: NoteSlur[] = [];
  const openSlurs = new Map<string, number>();
  const openTies = new Map<number, number>();
  const measures = Array.from(firstPart.querySelectorAll(':scope > measure'));

  for (const measure of measures) {
    const divEl = measure.querySelector('attributes > divisions');
    if (divEl?.textContent) {
      const parsed = Number(divEl.textContent);
      if (parsed > 0) divisions = parsed;
    }

    const fifthsEl = measure.querySelector('attributes > key > fifths');
    if (fifthsEl?.textContent && notes.length === 0) {
      const fifths = Number(fifthsEl.textContent);
      if (Number.isFinite(fifths) && FIFTHS_TO_KEY[fifths]) {
        keySignature = FIFTHS_TO_KEY[fifths];
      }
    }

    const beatsEl = measure.querySelector('attributes > time > beats');
    const beatTypeEl = measure.querySelector('attributes > time > beat-type');
    if (beatsEl?.textContent && beatTypeEl?.textContent && notes.length === 0) {
      const num = Number(beatsEl.textContent);
      const den = Number(beatTypeEl.textContent);
      if (num > 0 && den > 0) timeSignature = { num, den };
    }

    if (!gotTempo) {
      const soundTempo = measure.querySelector('sound[tempo]')?.getAttribute('tempo');
      if (soundTempo) {
        const bpm = Math.round(Number(soundTempo));
        if (bpm >= 35 && bpm <= 190) {
          defaultBpm = bpm;
          gotTempo = true;
        }
      }
    }

    const noteEls = Array.from(measure.querySelectorAll(':scope > note'));
    for (const noteEl of noteEls) {
      if (noteEl.querySelector('rest')) continue;
      if (noteEl.querySelector('chord')) continue; // keep top/main voice line
      if (noteEl.querySelector('grace')) continue;

      const voice = noteEl.querySelector('voice')?.textContent?.trim();
      if (voice && voice !== '1') continue;

      const step = noteEl.querySelector('pitch > step')?.textContent?.trim().toUpperCase();
      const octaveStr = noteEl.querySelector('pitch > octave')?.textContent?.trim();
      if (!step || !octaveStr || STEP_SEMITONE[step] === undefined) continue;

      const alter = Number(noteEl.querySelector('pitch > alter')?.textContent?.trim() || '0');
      const octave = Number(octaveStr);
      const rawMidi = (octave + 1) * 12 + STEP_SEMITONE[step] + Math.round(alter);
      const { midi, clamped } = clampToViolinRange(rawMidi);
      if (clamped) transposedCount++;

      const durVal = Number(noteEl.querySelector('duration')?.textContent?.trim() || String(divisions));
      const beats = durVal / divisions;
      const duration = beatsToDuration(beats);

      const noteIdx = notes.length;
      notes.push({ midi, duration });

      // Parse MusicXML ties (<tie> and <notations><tied>) — process stop before start for tie chains
      const tieEls = Array.from(noteEl.querySelectorAll('tie, notations > tied'));
      const tieHasStop = tieEls.some((el) => el.getAttribute('type') === 'stop');
      const tieHasStart = tieEls.some((el) => el.getAttribute('type') === 'start');
      if (tieHasStop) {
        const startIdx = openTies.get(midi);
        if (startIdx !== undefined && noteIdx > startIdx) {
          slurs.push({ start: startIdx, end: noteIdx, kind: 'tie' });
        }
        openTies.delete(midi);
      }
      if (tieHasStart) {
        openTies.set(midi, noteIdx);
      }

      // Parse MusicXML slurs (<notations><slur>) — process stop before start for touching slurs
      const slurEls = Array.from(noteEl.querySelectorAll('notations > slur'));
      for (const slurEl of slurEls) {
        if (slurEl.getAttribute('type') !== 'stop') continue;
        const num = slurEl.getAttribute('number') || '1';
        const startIdx = openSlurs.get(num);
        if (startIdx !== undefined && noteIdx > startIdx) {
          slurs.push({ start: startIdx, end: noteIdx, kind: 'slur' });
        }
        openSlurs.delete(num);
      }
      for (const slurEl of slurEls) {
        if (slurEl.getAttribute('type') !== 'start') continue;
        const num = slurEl.getAttribute('number') || '1';
        openSlurs.set(num, noteIdx);
      }

      if (notes.length >= 96) break;
    }
    if (notes.length >= 96) break;
  }

  if (notes.length === 0) {
    return { ...empty, error: 'Nie znaleziono żadnych nut do gry w tym pliku MusicXML.' };
  }

  // Deduplicate identical spans and sort by start index
  const uniqueSlurs: NoteSlur[] = [];
  const seenSpan = new Set<string>();
  for (const s of slurs) {
    const key = `${s.kind ?? 'slur'}:${s.start}-${s.end}`;
    if (!seenSpan.has(key) && s.end > s.start && s.end < notes.length) {
      seenSpan.add(key);
      uniqueSlurs.push(s);
    }
  }
  uniqueSlurs.sort((a, b) => a.start - b.start || a.end - b.end);

  let warning: string | undefined;
  if (transposedCount > 0) {
    warning = `Przeniesiono oktawowo ${transposedCount} nut, aby mieściły się w zakresie skrzypiec.`;
  } else if (notes.length >= 96) {
    warning = 'Zaimportowano pierwsze 96 nut (optymalna długość do ćwiczeń w walidatorze).';
  }

  return {
    title,
    composer,
    keySignature,
    timeSignature,
    defaultBpm,
    notes,
    slurs: uniqueSlurs.length > 0 ? uniqueSlurs : undefined,
    warning,
  };
}

/**
 * Parses basic ABC notation (used widely across folk/classical sites like thesession.org / abcnotation.com).
 * Supports headers T:, C:, M:, L:, Q:, K: plus notes with ^ / _ / = accidentals, octave ' / , and durations.
 */
export function parseAbcNotation(abcText: string): ImportedScoreResult {
  const empty: ImportedScoreResult = {
    title: '',
    composer: '',
    keySignature: 'C',
    timeSignature: { num: 4, den: 4 },
    defaultBpm: 80,
    notes: [],
  };

  let title = 'Melodia ABC';
  let composer = 'Import ABC';
  let keySignature = 'C';
  let timeSignature = { num: 4, den: 4 };
  let defaultBpm = 80;
  let unitBeats = 0.5; // ABC default L:1/8 = 0.5 quarter beat

  const bodyLines: string[] = [];
  for (const rawLine of abcText.split(/\r?\n/)) {
    const line = rawLine.replace(/%.*$/, '').trim();
    if (!line) continue;

    if (/^[A-Za-z]:/.test(line)) {
      const tag = line[0];
      const val = line.slice(2).trim();
      if (tag === 'T' && title === 'Melodia ABC' && val) title = val;
      else if (tag === 'C' && val) composer = val;
      else if (tag === 'M') {
        const m = val.match(/^(\d+)\s*\/\s*(\d+)$/);
        if (m) timeSignature = { num: Number(m[1]), den: Number(m[2]) };
        else if (val === 'C') timeSignature = { num: 4, den: 4 };
        else if (val === 'C|') timeSignature = { num: 2, den: 2 };
      } else if (tag === 'L') {
        const m = val.match(/^(\d+)\s*\/\s*(\d+)$/);
        if (m) unitBeats = (Number(m[1]) / Number(m[2])) * 4;
      } else if (tag === 'Q') {
        const m = val.match(/(\d+)\s*$/);
        if (m) {
          const bpm = Number(m[1]);
          if (bpm >= 35 && bpm <= 190) defaultBpm = bpm;
        }
      } else if (tag === 'K') {
        const km = val.match(/^([A-G])([#b]?)(m?)/i);
        if (km) {
          const normalized = km[1].toUpperCase() + (km[2] || '') + (km[3] ? 'm' : '');
          keySignature = normalized;
        }
      }
    } else {
      bodyLines.push(line);
    }
  }

  const body = bodyLines.join(' ');
  if (!body.trim()) {
    return {
      ...empty,
      error: 'Wklej zapis ABC (np. linijka nut po nagłówku K:D).',
    };
  }

  const keySharps = getKeySharps(keySignature);
  const diatonicStepIdx: Record<string, number> = {
    C: 0,
    D: 1,
    E: 2,
    F: 3,
    G: 4,
    A: 5,
    B: 6,
  };
  const keyAccFor = (letter: string): number => {
    const step = diatonicStepIdx[letter.toUpperCase()];
    if (keySharps > 0 && SHARP_ORDER_STEPS.slice(0, keySharps).includes(step)) return 1;
    if (keySharps < 0 && FLAT_ORDER_STEPS.slice(0, Math.abs(keySharps)).includes(step)) return -1;
    return 0;
  };

  // Strip chord symbols like "G" or "Am" and decorations !trill!
  const cleaned = body.replace(/"[^"]*"/g, ' ').replace(/![^!]*!/g, ' ');
  const tokenRegex = /(\()|(\))|(\^{1,2}|_{1,2}|=)?([A-Ga-gz])([',]*)(\d*(?:\/\d*)?)(-?)/g;

  const notes: ScoreNote[] = [];
  const slurs: NoteSlur[] = [];
  const slurStack: number[] = [];
  let pendingSlurStarts = 0;
  let pendingTieStart: number | null = null;
  let transposedCount = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(cleaned)) !== null) {
    if (match[1] === '(') {
      pendingSlurStarts += 1;
      continue;
    }
    if (match[2] === ')') {
      const startIdx = slurStack.pop();
      const endIdx = notes.length - 1;
      if (startIdx !== undefined && endIdx > startIdx) {
        slurs.push({ start: startIdx, end: endIdx, kind: 'slur' });
      }
      continue;
    }

    const accTok = match[3] ?? '';
    const letterRaw = match[4];
    if (letterRaw === 'z') continue; // skip rests

    const octaveMarks = match[5] ?? '';
    const lenTok = match[6] ?? '';
    const hasTie = match[7] === '-';

    const upper = letterRaw.toUpperCase();
    const isLower = letterRaw === letterRaw.toLowerCase();
    let octave = isLower ? 5 : 4;
    for (const ch of octaveMarks) {
      if (ch === "'") octave += 1;
      else if (ch === ',') octave -= 1;
    }

    let alter = keyAccFor(upper);
    if (accTok === '^') alter = 1;
    else if (accTok === '^^') alter = 2;
    else if (accTok === '_') alter = -1;
    else if (accTok === '__') alter = -2;
    else if (accTok === '=') alter = 0;

    const rawMidi = (octave + 1) * 12 + STEP_SEMITONE[upper] + alter;
    const { midi, clamped } = clampToViolinRange(rawMidi);
    if (clamped) transposedCount++;

    let mult = 1;
    if (lenTok) {
      if (lenTok.includes('/')) {
        const [numStr, denStr] = lenTok.split('/');
        const num = numStr ? Number(numStr) : 1;
        const den = denStr ? Number(denStr) : 2;
        if (den > 0) mult = num / den;
      } else {
        const n = Number(lenTok);
        if (n > 0) mult = n;
      }
    }

    const noteIdx = notes.length;
    while (pendingSlurStarts > 0) {
      slurStack.push(noteIdx);
      pendingSlurStarts -= 1;
    }

    const duration = beatsToDuration(unitBeats * mult);
    notes.push({ midi, duration });

    if (pendingTieStart !== null && noteIdx > pendingTieStart) {
      slurs.push({ start: pendingTieStart, end: noteIdx, kind: 'tie' });
      pendingTieStart = null;
    }
    if (hasTie) {
      pendingTieStart = noteIdx;
    }

    if (notes.length >= 96) break;
  }

  if (notes.length === 0) {
    return { ...empty, error: 'Nie udało się odczytać żadnych nut z zapisu ABC.' };
  }

  slurs.sort((a, b) => a.start - b.start || a.end - b.end);

  let warning: string | undefined;
  if (transposedCount > 0) {
    warning = `Przeniesiono oktawowo ${transposedCount} nut, aby mieściły się w zakresie skrzypiec.`;
  }

  return {
    title,
    composer,
    keySignature,
    timeSignature,
    defaultBpm,
    notes,
    slurs: slurs.length > 0 ? slurs : undefined,
    warning,
  };
}
