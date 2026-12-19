import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  EyeOff,
  RotateCcw,
  Shuffle,
  SkipForward,
  Sliders,
  Volume2,
} from 'lucide-react';
import {
  ALL_PITCH_CLASSES,
  FirstPositionOccurrence,
  NATURAL_PITCH_CLASSES,
  centsBetween,
  formatNoteName,
  formatPitchClassName,
  freqToMidi,
  getDiatonicInfo,
  getFirstPositionMidiPool,
  getFirstPositionOccurrencesForMidi,
  getFirstPositionOccurrencesForPitchClass,
  midiToFreq,
} from '../music/theory';
import {
  getAudioContext,
  playReferenceTone,
  scheduleMetronomeClick,
  sensitivityToRmsThreshold,
} from '../audio/engine';
import { AppSettings, ViolinStringName } from '../types';
import { CompletedFingerMarker, ViolinFingerboard } from './ViolinFingerboard';

type DrillMode = 'pitch-class' | 'exact';
type AccidentalFilter = 'natural' | 'sharps' | 'flats';

interface FindNoteViewProps {
  detectedFreq: number | null;
  micActive: boolean;
  micLevel: number;
  onToggleMic: () => void;
  settings: AppSettings;
  onRecordStringHit?: (stringName: ViolinStringName, absCents: number, completedWholeNote: boolean) => void;
}

const STRING_ORDER: ViolinStringName[] = ['G', 'D', 'A', 'E'];

interface StringProgress {
  done: boolean;
  cents: number | null;
}

const MiniStaffNote: React.FC<{
  midi: number;
  keySharps: number;
  statusColor: string;
}> = ({ midi, keySharps, statusColor }) => {
  const lineGap = 11;
  const topLineY = 34; // F5 (pos 38)
  const bottomLineY = topLineY + 4 * lineGap; // E4 (pos 30)
  const yForPos = (pos: number) => bottomLineY - (pos - 30) * (lineGap / 2);

  const info = getDiatonicInfo(midi, keySharps);
  const noteY = yForPos(info.diatonicPos);
  const noteX = 76;

  const ledgerYs: number[] = [];
  if (info.diatonicPos <= 28) {
    for (let p = 28; p >= info.diatonicPos; p -= 2) {
      ledgerYs.push(yForPos(p));
    }
  } else if (info.diatonicPos >= 40) {
    for (let p = 40; p <= info.diatonicPos; p += 2) {
      ledgerYs.push(yForPos(p));
    }
  }

  const accGlyph =
    info.accidental === 1 ? '♯' : info.accidental === -1 ? '♭' : '';

  return (
    <svg
      viewBox="0 0 116 124"
      className="w-24 sm:w-28 h-auto shrink-0 select-none"
      role="img"
      aria-label="Nuta na pięciolinii"
    >
      <rect x={1} y={1} width={114} height={122} rx={10} fill="#0b0e14" stroke="#293345" />
      {[0, 1, 2, 3, 4].map((i) => {
        const y = topLineY + i * lineGap;
        return (
          <line
            key={i}
            x1={10}
            y1={y}
            x2={106}
            y2={y}
            stroke="#38465e"
            strokeWidth={1.2}
          />
        );
      })}
      {/* Treble clef */}
      <text
        x={14}
        y={bottomLineY - 5}
        fontSize="50"
        fill="#8fa0b5"
        style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
      >
        𝄞
      </text>
      {/* Ledger lines */}
      {ledgerYs.map((ly) => (
        <line
          key={ly}
          x1={noteX - 13}
          y1={ly}
          x2={noteX + 13}
          y2={ly}
          stroke="#64748b"
          strokeWidth={1.3}
        />
      ))}
      {/* Accidental */}
      {accGlyph && (
        <text
          x={noteX - 16}
          y={noteY + 6}
          fontSize="19"
          fontWeight="600"
          fill={statusColor}
          textAnchor="middle"
        >
          {accGlyph}
        </text>
      )}
      {/* Whole/oval note head */}
      <ellipse
        cx={noteX}
        cy={noteY}
        rx={7.6}
        ry={5.6}
        transform={`rotate(-18 ${noteX} ${noteY})`}
        fill={statusColor}
      />
    </svg>
  );
};

export const FindNoteView: React.FC<FindNoteViewProps> = ({
  detectedFreq,
  micActive,
  micLevel,
  onToggleMic,
  settings,
  onRecordStringHit,
}) => {
  const [drillMode, setDrillMode] = useState<DrillMode>('pitch-class');
  const [accidentalFilter, setAccidentalFilter] = useState<AccidentalFilter>('natural');
  const [showHints, setShowHints] = useState(false);
  const [autoNext, setAutoNext] = useState(true);
  const [randomOrder, setRandomOrder] = useState(true);

  const [completedCount, setCompletedCount] = useState(0);
  const [streak, setStreak] = useState(0);

  // Target selection
  const [targetPitchClass, setTargetPitchClass] = useState<number>(9); // Start on A (all 4 strings!)
  const [targetMidi, setTargetMidi] = useState<number>(69); // A4 (unison D4 + A0)
  const [activeString, setActiveString] = useState<ViolinStringName>('G');
  const [stringProgress, setStringProgress] = useState<Record<ViolinStringName, StringProgress>>({
    G: { done: false, cents: null },
    D: { done: false, cents: null },
    A: { done: false, cents: null },
    E: { done: false, cents: null },
  });
  const [allDone, setAllDone] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const [switchNotice, setSwitchNotice] = useState<string | null>(null);

  // Optional simulator without mic
  const [simEnabled, setSimEnabled] = useState(false);
  const [simCents, setSimCents] = useState(0);
  const [simHolding, setSimHolding] = useState(false);

  const preferFlats = accidentalFilter === 'flats';
  const keySharps = preferFlats ? -1 : 0;

  const pitchClassPool = useMemo(
    () => (accidentalFilter === 'natural' ? NATURAL_PITCH_CLASSES : ALL_PITCH_CLASSES),
    [accidentalFilter]
  );

  const midiPool = useMemo(
    () => getFirstPositionMidiPool(accidentalFilter),
    [accidentalFilter]
  );

  const occurrences = useMemo(() => {
    return drillMode === 'pitch-class'
      ? getFirstPositionOccurrencesForPitchClass(targetPitchClass)
      : getFirstPositionOccurrencesForMidi(targetMidi);
  }, [drillMode, targetPitchClass, targetMidi]);

  const existingStrings = useMemo(
    () => STRING_ORDER.filter((s) => occurrences[s] !== null),
    [occurrences]
  );

  const holdStartRef = useRef<number | null>(null);
  const lastPureSeenRef = useRef<number>(0);
  const centsSamplesRef = useRef<number[]>([]);
  const nextReadyAtRef = useRef<number>(0);
  const autoNextTimerRef = useRef<number | null>(null);
  const seqIdxRef = useRef<number>(0);

  const clearTimers = useCallback(() => {
    if (autoNextTimerRef.current !== null) {
      window.clearTimeout(autoNextTimerRef.current);
      autoNextTimerRef.current = null;
    }
  }, []);

  const resetProgressForOccurrences = useCallback(
    (occMap: Record<ViolinStringName, FirstPositionOccurrence | null>) => {
      clearTimers();
      setStringProgress({
        G: { done: false, cents: null },
        D: { done: false, cents: null },
        A: { done: false, cents: null },
        E: { done: false, cents: null },
      });
      const first = STRING_ORDER.find((s) => occMap[s] !== null) ?? 'G';
      setActiveString(first);
      setAllDone(false);
      setHoldProgress(0);
      setSwitchNotice(null);
      holdStartRef.current = null;
      lastPureSeenRef.current = 0;
      centsSamplesRef.current = [];
      nextReadyAtRef.current = 0;
      setSimHolding(false);
    },
    [clearTimers]
  );

  const pickNextChallenge = useCallback(
    (modeOverride?: DrillMode, filterOverride?: AccidentalFilter) => {
      const m = modeOverride ?? drillMode;
      const f = filterOverride ?? accidentalFilter;

      if (m === 'pitch-class') {
        const pool = f === 'natural' ? NATURAL_PITCH_CLASSES : ALL_PITCH_CLASSES;
        let nextPc = pool[0];
        if (randomOrder) {
          const candidates = pool.filter((p) => p !== targetPitchClass);
          nextPc = candidates[Math.floor(Math.random() * candidates.length)] ?? pool[0];
        } else {
          seqIdxRef.current = (seqIdxRef.current + 1) % pool.length;
          nextPc = pool[seqIdxRef.current];
        }
        setTargetPitchClass(nextPc);
        resetProgressForOccurrences(getFirstPositionOccurrencesForPitchClass(nextPc));
      } else {
        const pool = getFirstPositionMidiPool(f);
        let nextMidi = pool[0];
        if (randomOrder) {
          // Slightly favor unison notes (D4=62, A4=69, E5=76) so multi-string practice shines
          const candidates = pool.filter((x) => x !== targetMidi);
          nextMidi = candidates[Math.floor(Math.random() * candidates.length)] ?? pool[0];
        } else {
          seqIdxRef.current = (seqIdxRef.current + 1) % pool.length;
          nextMidi = pool[seqIdxRef.current];
        }
        setTargetMidi(nextMidi);
        resetProgressForOccurrences(getFirstPositionOccurrencesForMidi(nextMidi));
      }
    },
    [drillMode, accidentalFilter, randomOrder, targetPitchClass, targetMidi, resetProgressForOccurrences]
  );

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  // Reset active string if current string has no occurrence in the new map
  useEffect(() => {
    if (!occurrences[activeString]) {
      const first = STRING_ORDER.find((s) => occurrences[s] !== null);
      if (first) setActiveString(first);
    }
  }, [occurrences, activeString]);

  const currentOcc = occurrences[activeString] ?? occurrences[existingStrings[0]] ?? null;
  const activeMidi = currentOcc?.midi ?? (drillMode === 'exact' ? targetMidi : 69);

  const effectiveFreq = useMemo(() => {
    if (simEnabled && simHolding) {
      return midiToFreq(activeMidi, settings.a4) * Math.pow(2, simCents / 1200);
    }
    return detectedFreq;
  }, [simEnabled, simHolding, simCents, activeMidi, settings.a4, detectedFreq]);

  const evaluation = useMemo(() => {
    if (!currentOcc) {
      return { state: 'idle' as const, cents: null as number | null, detectedMidi: null as number | null, headline: '', detail: '' };
    }
    const targetName = formatNoteName(currentOcc.midi, settings.notation, preferFlats, true);
    const targetPc = ((currentOcc.midi % 12) + 12) % 12;

    if (!effectiveFreq || effectiveFreq <= 0) {
      return {
        state: 'idle' as const,
        cents: null,
        detectedMidi: null,
        headline: `Zagraj ${targetName} na strunie ${currentOcc.string}`,
        detail: showHints
          ? `${currentOcc.fingerLabel} na strunie ${currentOcc.string}`
          : `Znajdź ten dźwięk w I pozycji na strunie ${currentOcc.string}`,
      };
    }

    const targetFreq = midiToFreq(currentOcc.midi, settings.a4);
    const cents = centsBetween(effectiveFreq, targetFreq);
    const detMidi = Math.round(freqToMidi(effectiveFreq, settings.a4));
    const detPc = ((detMidi % 12) + 12) % 12;
    const detName = formatNoteName(detMidi, settings.notation, preferFlats, true);

    if (Math.abs(cents) <= settings.toleranceCents) {
      return {
        state: 'pure' as const,
        cents,
        detectedMidi: detMidi,
        headline: 'Czysto! Trzymaj dźwięk',
        detail: `Struna ${currentOcc.string} · ${currentOcc.fingerLabel}`,
      };
    }

    if (Math.abs(cents) > 75) {
      const samePitchClass = detPc === targetPc;
      return {
        state: 'wrong' as const,
        cents,
        detectedMidi: detMidi,
        headline: samePitchClass
          ? 'Dobra nazwa, ale inna oktawa'
          : cents < 0
          ? 'Inny dźwięk — za nisko'
          : 'Inny dźwięk — za wysoko',
        detail: samePitchClass
          ? `Wykryto ${detName}. Na strunie ${currentOcc.string} potrzebujesz ${targetName} (${cents < 0 ? 'wyżej' : 'niżej'}).`
          : `Wykryto ${detName}. Poszukaj ${targetName} na strunie ${currentOcc.string}.`,
      };
    }

    if (cents < 0) {
      return {
        state: 'flat' as const,
        cents,
        detectedMidi: detMidi,
        headline: currentOcc.finger === 0 ? `Za nisko · struna ${currentOcc.string}` : 'Palec WYŻEJ ↑',
        detail:
          currentOcc.finger === 0
            ? `Pusta struna ${currentOcc.string} jest za niska o ${Math.abs(Math.round(cents))}¢ — sprawdź w stroiku.`
            : `Przesuń palec bliżej podstawka (${Math.round(cents)}¢).`,
      };
    }

    return {
      state: 'sharp' as const,
      cents,
      detectedMidi: detMidi,
      headline: currentOcc.finger === 0 ? `Za wysoko · struna ${currentOcc.string}` : 'Palec NIŻEJ ↓',
      detail:
        currentOcc.finger === 0
          ? `Sprawdź, czy nie dotykasz struny ${currentOcc.string} (+${Math.round(cents)}¢).`
          : `Cofnij palec bliżej prożka (+${Math.round(cents)}¢).`,
    };
  }, [currentOcc, effectiveFreq, settings.a4, settings.notation, settings.toleranceCents, preferFlats, showHints]);

  const completeCurrentString = useCallback(
    (fallbackCents: number) => {
      if (!currentOcc || allDone) return;
      const samples = centsSamplesRef.current;
      const avgCents =
        samples.length > 0
          ? Math.round(samples.reduce((a, b) => a + b, 0) / samples.length)
          : Math.round(fallbackCents);

      holdStartRef.current = null;
      lastPureSeenRef.current = 0;
      centsSamplesRef.current = [];
      setHoldProgress(0);
      setSimHolding(false);

      // Gentle confirmation click
      try {
        scheduleMetronomeClick(getAudioContext().currentTime + 0.01, 2);
      } catch {
        // ignore audio ctx errors
      }

      const nextProg: Record<ViolinStringName, StringProgress> = {
        ...stringProgress,
        [currentOcc.string]: { done: true, cents: avgCents },
      };
      setStringProgress(nextProg);

      const remaining = existingStrings.filter((s) => !nextProg[s].done);
      onRecordStringHit?.(currentOcc.string, Math.abs(avgCents), remaining.length === 0);
      if (remaining.length === 0) {
        setAllDone(true);
        setSwitchNotice(null);
        setCompletedCount((c) => c + 1);
        setStreak((st) => st + 1);
        if (autoNext) {
          clearTimers();
          autoNextTimerRef.current = window.setTimeout(() => {
            pickNextChallenge();
          }, 1400);
        }
      } else {
        const nextStr = remaining[0];
        const nextOcc = occurrences[nextStr];
        const isUnison = nextOcc && nextOcc.midi === currentOcc.midi;
        setActiveString(nextStr);
        nextReadyAtRef.current = performance.now() + (isUnison ? 900 : 400);
        if (isUnison && nextOcc) {
          setSwitchNotice(
            `✓ Struna ${currentOcc.string} zaliczona! Unison — zagraj teraz ten sam dźwięk na strunie ${nextStr}.`
          );
        } else {
          setSwitchNotice(`✓ Struna ${currentOcc.string} zaliczona! Teraz struna ${nextStr}.`);
        }
      }
    },
    [currentOcc, allDone, stringProgress, existingStrings, occurrences, autoNext, clearTimers, pickNextChallenge, onRecordStringHit]
  );

  // Clear transition notice after 3.5s
  useEffect(() => {
    if (!switchNotice) return;
    const id = window.setTimeout(() => setSwitchNotice(null), 3500);
    return () => window.clearTimeout(id);
  }, [switchNotice]);

  // Live pitch hold detector with 180ms grace period
  useEffect(() => {
    if (allDone || !currentOcc) return;
    const now = performance.now();
    if (now < nextReadyAtRef.current) return;

    if (evaluation.state === 'pure') {
      lastPureSeenRef.current = now;
      if (evaluation.cents !== null) {
        centsSamplesRef.current.push(evaluation.cents);
        if (centsSamplesRef.current.length > 50) centsSamplesRef.current.shift();
      }
      if (holdStartRef.current === null) {
        holdStartRef.current = now;
      }
      const p = Math.min(1, (now - holdStartRef.current) / settings.holdMs);
      setHoldProgress(p);
      if (p >= 1) {
        completeCurrentString(evaluation.cents ?? 0);
      }
      return;
    }

    if (holdStartRef.current !== null && now - lastPureSeenRef.current > 180) {
      holdStartRef.current = null;
      setHoldProgress(0);
    }
  }, [effectiveFreq, evaluation, allDone, currentOcc, settings.holdMs, completeCurrentString]);

  useEffect(() => {
    if (allDone || evaluation.state !== 'pure') return;
    const id = window.setInterval(() => {
      if (holdStartRef.current === null) return;
      if (performance.now() < nextReadyAtRef.current) return;
      const p = Math.min(1, (performance.now() - holdStartRef.current) / settings.holdMs);
      setHoldProgress(p);
      if (p >= 1) {
        completeCurrentString(0);
      }
    }, 40);
    return () => window.clearInterval(id);
  }, [allDone, evaluation.state, settings.holdMs, completeCurrentString]);

  const handleSkipString = () => {
    if (!currentOcc) return;
    const remaining = existingStrings.filter((s) => !stringProgress[s].done && s !== currentOcc.string);
    if (remaining.length > 0) {
      setActiveString(remaining[0]);
      holdStartRef.current = null;
      setHoldProgress(0);
    } else {
      setStreak(0);
      pickNextChallenge();
    }
  };

  const completedMarkers = useMemo<CompletedFingerMarker[]>(() => {
    const out: CompletedFingerMarker[] = [];
    for (const s of STRING_ORDER) {
      const occ = occurrences[s];
      if (occ && stringProgress[s].done) {
        out.push({ string: s, semitones: occ.semitones, finger: occ.finger });
      }
    }
    return out;
  }, [occurrences, stringProgress]);

  const targetDisplayName =
    drillMode === 'pitch-class'
      ? formatPitchClassName(targetPitchClass, settings.notation, preferFlats)
      : formatNoteName(targetMidi, settings.notation, preferFlats, true);

  const markerPct =
    evaluation.cents !== null ? Math.max(0, Math.min(100, 50 + (evaluation.cents / 50) * 50)) : 50;
  const tolWidthPct = (settings.toleranceCents / 50) * 100;
  const gateMarkerPct = Math.min(
    100,
    Math.sqrt(sensitivityToRmsThreshold(settings.micSensitivity) / 0.08) * 100
  );
  const micPct = Math.round(micLevel * 100);

  const doneCountForNote = existingStrings.filter((s) => stringProgress[s].done).length;
  const currentStringDone = stringProgress[activeString]?.done ?? false;

  const staffColor =
    allDone || evaluation.state === 'pure'
      ? '#a4e01a'
      : evaluation.state === 'flat' || evaluation.state === 'sharp'
      ? '#f0c04a'
      : evaluation.state === 'wrong'
      ? '#ff5e57'
      : '#f1f5f9';

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Compact top control bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 p-0.5 bg-[#141923] rounded-lg border border-[#293345] text-xs">
            <button
              type="button"
              onClick={() => {
                setDrillMode('pitch-class');
                resetProgressForOccurrences(getFirstPositionOccurrencesForPitchClass(targetPitchClass));
              }}
              className={`px-2.5 py-1.5 rounded-md font-medium cursor-pointer whitespace-nowrap ${
                drillMode === 'pitch-class'
                  ? 'bg-[#6b9be0] text-[#06142b]'
                  : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
              }`}
            >
              Nazwa dźwięku
            </button>
            <button
              type="button"
              onClick={() => {
                setDrillMode('exact');
                resetProgressForOccurrences(getFirstPositionOccurrencesForMidi(targetMidi));
              }}
              className={`px-2.5 py-1.5 rounded-md font-medium cursor-pointer whitespace-nowrap ${
                drillMode === 'exact'
                  ? 'bg-[#6b9be0] text-[#06142b]'
                  : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
              }`}
            >
              Konkretna nuta
            </button>
          </div>

          <select
            aria-label="Zakres znaków chromatycznych"
            value={accidentalFilter}
            onChange={(e) => {
              const nextF = e.target.value as AccidentalFilter;
              setAccidentalFilter(nextF);
              pickNextChallenge(drillMode, nextF);
            }}
            className="bg-[#141923] border border-[#293345] rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#f1f5f9] cursor-pointer"
          >
            <option value="natural">Naturalne</option>
            <option value="sharps">Z krzyżykami (♯)</option>
            <option value="flats">Z bemolami (♭)</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowHints((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              showHints
                ? 'bg-[#6b9be0]/20 border-[#6b9be0] text-[#6b9be0]'
                : 'bg-[#1c2330] border-[#293345] text-[#cbd5e1] hover:text-white'
            }`}
            title="Pokaż lub ukryj palcowanie i miejsce na podstrunnicy"
          >
            {showHints ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>{showHints ? 'Ukryj palce' : 'Pokaż palce'}</span>
          </button>

          <button
            type="button"
            onClick={() => pickNextChallenge()}
            className="px-2.5 py-1.5 rounded-lg border border-[#293345] bg-[#1c2330] text-xs font-medium text-[#f1f5f9] hover:bg-[#242d3d] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Nowy dźwięk</span>
          </button>
        </div>
      </div>

      {/* Main 2-column stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-stretch">
        <div className="lg:col-span-8 flex flex-col gap-3">
          <div className="bg-[#141923] border border-[#293345] rounded-xl p-4 sm:p-5 flex-1 flex flex-col gap-4">
            {/* Hero Note Prompt + Mini Treble Staff */}
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs text-[#8fa0b5] font-medium flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>
                    {drillMode === 'pitch-class'
                      ? 'Zagraj na każdej strunie (I pozycja)'
                      : 'Zagraj tę wysokość na każdej strunie (I pozycja)'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-[#a4e01a]">
                    Ukończone: {completedCount}
                  </span>
                  {streak > 1 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-[#f0c04a]">
                        Seria: {streak}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex items-baseline gap-3 mt-1.5">
                  <div className="text-5xl sm:text-6xl font-bold font-mono tracking-tight text-[#f1f5f9] leading-none">
                    {targetDisplayName}
                  </div>
                  <div className="text-sm font-mono tabular-nums text-[#6b9be0]">
                    {doneCountForNote}/{existingStrings.length} {existingStrings.length === 1 ? 'struna' : existingStrings.length < 5 ? 'struny' : 'strun'}
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-[#8fa0b5] mt-2">
                  {allDone
                    ? `Świetnie! Wszystkie wystąpienia dźwięku ${targetDisplayName} w I pozycji zagrane.`
                    : `Aktywna struna: ${activeString} (${currentOcc ? formatNoteName(currentOcc.midi, settings.notation, preferFlats, true) : ''})`}
                </p>
              </div>

              <MiniStaffNote
                midi={activeMidi}
                keySharps={keySharps}
                statusColor={staffColor}
              />
            </div>

            {/* 4 String Progress Cards: G, D, A, E */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {STRING_ORDER.map((strName) => {
                const occ = occurrences[strName];
                const prog = stringProgress[strName];
                const exists = occ !== null;
                const isActive = exists && activeString === strName && !allDone;
                const isDone = exists && prog.done;
                const revealDetails = isDone || showHints;

                return (
                  <button
                    key={strName}
                    type="button"
                    disabled={!exists}
                    onClick={() => {
                      if (!exists || !occ) return;
                      setActiveString(strName);
                      holdStartRef.current = null;
                      setHoldProgress(0);
                      playReferenceTone(midiToFreq(occ.midi, settings.a4), 0.9, 0.2);
                    }}
                    className={`rounded-xl p-3 border text-left transition ${
                      !exists
                        ? 'bg-[#0b0e14]/50 border-[#293345]/60 border-dashed opacity-50 cursor-default'
                        : isDone
                        ? 'bg-[#a4e01a]/12 border-[#a4e01a] cursor-pointer'
                        : isActive
                        ? 'bg-[#6b9be0]/15 border-[#6b9be0] cursor-pointer'
                        : 'bg-[#0b0e14] border-[#293345] hover:border-[#38465e] cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-[#cbd5e1]">
                        Struna {strName}
                      </span>
                      {isDone ? (
                        <Check className="w-4 h-4 text-[#a4e01a] stroke-[2.5]" />
                      ) : isActive ? (
                        <span className="text-[11px] font-mono text-[#6b9be0]">teraz</span>
                      ) : null}
                    </div>

                    {!exists ? (
                      <div className="mt-2">
                        <div className="text-lg font-mono text-[#64748b] leading-none">—</div>
                        <div className="text-[11px] text-[#64748b] mt-1">brak w I poz.</div>
                      </div>
                    ) : (
                      <div className="mt-2">
                        <div className="text-lg font-mono font-semibold text-[#f1f5f9] leading-none">
                          {formatNoteName(occ.midi, settings.notation, preferFlats, true)}
                        </div>
                        <div
                          className={`text-[11px] mt-1 ${
                            isDone ? 'text-[#a4e01a]' : revealDetails ? 'text-[#6b9be0]' : 'text-[#8fa0b5]'
                          }`}
                        >
                          {revealDetails
                            ? `${occ.finger === 0 ? 'pusta' : `${occ.finger}. palec`}${isDone && prog.cents !== null ? ` (${prog.cents > 0 ? '+' : ''}${prog.cents}¢)` : ''}`
                            : 'ukryty palec'}
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Transition notice (especially helpful for unison pairs D4/A4/E5) */}
            {switchNotice && (
              <div className="bg-[#a4e01a]/12 border border-[#a4e01a]/60 rounded-lg px-3 py-2 text-xs font-medium text-[#a4e01a]">
                {switchNotice}
              </div>
            )}

            {/* Completion banner or Live Directional Feedback */}
            {allDone ? (
              <div className="bg-[#a4e01a]/15 border border-[#a4e01a] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-base sm:text-lg font-semibold text-[#a4e01a]">
                    ✓ Zaliczony dźwięk {targetDisplayName}!
                  </div>
                  <p className="text-xs text-[#cbd5e1] mt-0.5">
                    {autoNext
                      ? 'Za chwilę pojawi się kolejny dźwięk…'
                      : 'Kliknij „Następny dźwięk”, aby ćwiczyć dalej.'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => resetProgressForOccurrences(occurrences)}
                    className="px-3 py-2 text-xs font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] cursor-pointer"
                  >
                    Powtórz
                  </button>
                  <button
                    type="button"
                    onClick={() => pickNextChallenge()}
                    className="px-4 py-2 text-sm font-semibold rounded-lg bg-[#a4e01a] text-[#0d1f05] hover:brightness-110 cursor-pointer"
                  >
                    Następny dźwięk
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Live hint box */}
                <div
                  className={`rounded-xl p-3.5 border flex items-center justify-between gap-3 transition-colors ${
                    evaluation.state === 'pure'
                      ? 'bg-[#a4e01a]/15 border-[#a4e01a]'
                      : evaluation.state === 'flat' || evaluation.state === 'sharp'
                      ? 'bg-[#f0c04a]/12 border-[#f0c04a]/80'
                      : evaluation.state === 'wrong'
                      ? 'bg-[#ff5e57]/15 border-[#ff5e57]/80'
                      : 'bg-[#0b0e14] border-[#293345]'
                  }`}
                  aria-live="polite"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 font-bold ${
                        evaluation.state === 'pure'
                          ? 'bg-[#a4e01a] text-[#0d1f05]'
                          : evaluation.state === 'flat'
                          ? 'bg-[#f0c04a] text-[#1a1302]'
                          : evaluation.state === 'sharp'
                          ? 'bg-[#ff5e57] text-white'
                          : evaluation.state === 'wrong'
                          ? 'bg-[#ff5e57] text-white'
                          : 'bg-[#1c2330] text-[#6b9be0]'
                      }`}
                    >
                      {evaluation.state === 'pure' ? (
                        <Check className="w-6 h-6 stroke-[3]" />
                      ) : evaluation.state === 'flat' ||
                        (evaluation.state === 'wrong' && (evaluation.cents ?? 0) < 0) ? (
                        <ArrowUp className="w-6 h-6 stroke-[2.5]" />
                      ) : evaluation.state === 'sharp' ||
                        (evaluation.state === 'wrong' && (evaluation.cents ?? 0) > 0) ? (
                        <ArrowDown className="w-6 h-6 stroke-[2.5]" />
                      ) : (
                        <span className="font-mono text-lg">{activeString}</span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div
                        className={`text-base sm:text-xl font-semibold leading-tight ${
                          evaluation.state === 'pure'
                            ? 'text-[#a4e01a]'
                            : evaluation.state === 'flat' || evaluation.state === 'sharp'
                            ? 'text-[#f0c04a]'
                            : evaluation.state === 'wrong'
                            ? 'text-[#ff5e57]'
                            : 'text-[#f1f5f9]'
                        }`}
                      >
                        {evaluation.headline}
                      </div>
                      <p className="text-xs text-[#cbd5e1] mt-0.5 leading-snug">
                        {evaluation.detail}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums text-sm text-[#6b9be0]">
                    {evaluation.cents !== null
                      ? `${evaluation.cents > 0 ? '+' : ''}${Math.round(evaluation.cents)}¢`
                      : `±${settings.toleranceCents}¢`}
                  </div>
                </div>

                {/* Cents tuning bar + Hold bar */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] font-mono text-[#8fa0b5]">
                    <span>−50¢ wyżej ↑</span>
                    <span className="text-[#a4e01a]">±{settings.toleranceCents}¢</span>
                    <span>+50¢ niżej ↓</span>
                  </div>
                  <div className="relative h-5 rounded-lg bg-[#0b0e14] border border-[#293345] overflow-hidden">
                    <div
                      className="absolute top-0 h-full left-1/2 -translate-x-1/2 bg-[#a4e01a]/15 border-x border-[#a4e01a]/50"
                      style={{ width: `${tolWidthPct}%` }}
                    />
                    <div className="absolute left-1/2 top-0 h-full w-px bg-[#a4e01a]/80" />
                    {evaluation.cents !== null && (
                      <div
                        className="absolute top-1 bottom-1 w-2.5 -translate-x-1/2 rounded-sm transition-transform duration-75"
                        style={{
                          left: `${markerPct}%`,
                          backgroundColor:
                            evaluation.state === 'pure'
                              ? '#a4e01a'
                              : evaluation.state === 'wrong'
                              ? '#ff5e57'
                              : '#f0c04a',
                        }}
                      />
                    )}
                  </div>
                  <div className="flex items-center gap-2.5 pt-0.5">
                    <span className="text-[11px] text-[#8fa0b5] whitespace-nowrap">
                      Postęp
                    </span>
                    <div className="flex-1 h-2 bg-[#0b0e14] rounded-full overflow-hidden border border-[#293345]">
                      <div
                        className="h-full bg-[#a4e01a] transition-all duration-75"
                        style={{ width: `${Math.round(holdProgress * 100)}%` }}
                      />
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-[#8fa0b5] w-8 text-right">
                      {Math.round(holdProgress * 100)}%
                    </span>
                  </div>
                </div>
              </>
            )}

            {/* Live Mic Level Meter or Mic Prompt */}
            {micActive ? (
              <div className="flex items-center gap-2 pt-2 border-t border-[#293345]">
                <span className="text-[11px] text-[#8fa0b5] whitespace-nowrap">
                  Sygnał mikr.
                </span>
                <div className="relative flex-1 h-2.5 bg-[#0b0e14] rounded-full overflow-hidden border border-[#293345]">
                  <div
                    className="h-full transition-all duration-75"
                    style={{
                      width: `${micPct}%`,
                      backgroundColor: effectiveFreq ? '#a4e01a' : '#6b9be0',
                    }}
                  />
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-[#ff5e57]"
                    style={{ left: `${gateMarkerPct}%` }}
                    title="Próg wykrywania dźwięku"
                  />
                </div>
                <span className="text-[11px] font-mono tabular-nums text-[#cbd5e1] whitespace-nowrap">
                  {effectiveFreq
                    ? `${formatNoteName(Math.round(freqToMidi(effectiveFreq, settings.a4)), settings.notation, preferFlats, true)} · ${Math.round(effectiveFreq)} Hz`
                    : 'cisza'}
                </span>
              </div>
            ) : !simEnabled ? (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#293345]">
                <button
                  type="button"
                  onClick={onToggleMic}
                  className="px-4 py-2 text-sm font-semibold rounded-xl bg-[#a4e01a] text-[#0d1f05] hover:brightness-110 cursor-pointer"
                >
                  Włącz mikrofon
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSimEnabled(true);
                    setSimHolding(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] cursor-pointer"
                >
                  <Sliders className="w-3.5 h-3.5" />
                  Test bez mikrofonu
                </button>
              </div>
            ) : null}

            {/* Simulator panel */}
            {simEnabled && (
              <div className="bg-[#0b0e14] border border-[#293345] rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#cbd5e1] font-medium">Symulator intonacji</span>
                  <span className="font-mono text-[#6b9be0]">
                    {simCents > 0 ? `+${simCents}` : simCents}¢
                  </span>
                </div>
                <input
                  type="range"
                  min={-45}
                  max={45}
                  value={simCents}
                  onChange={(e) => {
                    setSimCents(Number(e.target.value));
                    setSimHolding(true);
                  }}
                  className="w-full studio-range"
                  aria-label="Odchylenie symulowanego palca"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSimCents(-26);
                      setSimHolding(true);
                      playReferenceTone(
                        midiToFreq(activeMidi, settings.a4) * Math.pow(2, -26 / 1200),
                        0.6,
                        0.15
                      );
                    }}
                    className="px-2.5 py-1 text-xs rounded-lg bg-[#1c2330] border border-[#293345] text-[#f0c04a] cursor-pointer"
                  >
                    −26¢
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSimCents(0);
                      setSimHolding(true);
                      playReferenceTone(midiToFreq(activeMidi, settings.a4), 0.7, 0.16);
                    }}
                    className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#a4e01a] text-[#0d1f05] cursor-pointer"
                  >
                    Czysto
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSimCents(24);
                      setSimHolding(true);
                      playReferenceTone(
                        midiToFreq(activeMidi, settings.a4) * Math.pow(2, 24 / 1200),
                        0.6,
                        0.15
                      );
                    }}
                    className="px-2.5 py-1 text-xs rounded-lg bg-[#1c2330] border border-[#293345] text-[#ff5e57] cursor-pointer"
                  >
                    +24¢
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSimHolding(false);
                      setSimEnabled(false);
                    }}
                    className="px-2.5 py-1 text-xs text-[#8fa0b5] ml-auto cursor-pointer"
                  >
                    Zamknij
                  </button>
                </div>
              </div>
            )}

            {/* Utility strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#293345] text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => playReferenceTone(midiToFreq(activeMidi, settings.a4), 1.1, 0.22)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1c2330] border border-[#293345] text-[#6b9be0] hover:bg-[#242d3d] cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Odsłuchaj
                </button>
                <button
                  type="button"
                  onClick={handleSkipString}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] hover:text-white cursor-pointer"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  Pomiń
                </button>
                <button
                  type="button"
                  onClick={() => resetProgressForOccurrences(occurrences)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1c2330] border border-[#293345] text-[#8fa0b5] hover:text-white cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Od nowa
                </button>
              </div>

              <div className="flex items-center gap-3 text-[#8fa0b5]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={randomOrder}
                    onChange={(e) => setRandomOrder(e.target.checked)}
                    className="accent-[#6b9be0]"
                  />
                  Losowo
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoNext}
                    onChange={(e) => setAutoNext(e.target.checked)}
                    className="accent-[#a4e01a]"
                  />
                  Auto-dalej
                </label>
              </div>
            </div>
          </div>

          {/* Quick reference info line */}
          <div className="bg-[#141923] border border-[#293345] rounded-xl px-4 py-2.5 text-xs text-[#8fa0b5] flex flex-wrap items-center justify-between gap-2">
            <span>
              I pozycja: G (G3–D4) · D (D4–A4) · A (A4–E5) · E (E5–{settings.notation === 'H' ? 'H5' : 'B5'})
            </span>
            <span className="font-mono tabular-nums text-[#6b9be0]">
              {drillMode === 'pitch-class'
                ? `${pitchClassPool.length} dźwięków`
                : `${midiPool.length} nut`}
            </span>
          </div>
        </div>

        {/* Right / Below: Fingerboard (hidden target until revealed or completed!) */}
        <div className="lg:col-span-4">
          <ViolinFingerboard
            targetNote={{
              midi: activeMidi,
              duration: 'quarter',
              string: activeString,
              finger: currentOcc?.finger,
            }}
            detectedCents={evaluation.cents}
            detectedFreq={effectiveFreq}
            toleranceCents={settings.toleranceCents}
            a4={settings.a4}
            notation={settings.notation}
            keySharps={keySharps}
            hideTarget={!showHints && !currentStringDone && !allDone}
            completedMarkers={completedMarkers}
            onPlayFinger={(midi) => playReferenceTone(midiToFreq(midi, settings.a4), 0.85, 0.2)}
          />
        </div>
      </div>
    </div>
  );
};
