import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Play,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
  Sun,
  Moon,
  ChevronRight,
  Sliders,
  Settings2,
} from 'lucide-react';
import {
  DURATION_BEATS,
  evaluatePitchAgainstTarget,
  formatNoteName,
  getKeyDisplayLabel,
  getViolinFingering,
  midiToFreq,
} from '../music/theory';
import {
  getAudioContext,
  playReferenceTone,
  scheduleMetronomeClick,
  sensitivityToRmsThreshold,
  startDroneTone,
  stopDroneTone,
  stopReferenceTone,
} from '../audio/engine';
import {
  AppSettings,
  NoteEvaluation,
  Piece,
  PracticeRecord,
  ViolinStringName,
} from '../types';
import { SheetMusic } from './SheetMusic';
import { ScrollingStaff } from './ScrollingStaff';
import { ViolinFingerboard } from './ViolinFingerboard';

interface ValidatorViewProps {
  piece: Piece;
  allPieces: Piece[];
  onSelectPiece: (piece: Piece) => void;
  detectedFreq: number | null;
  micActive: boolean;
  micLevel: number;
  onToggleMic: () => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onSaveRecord: (record: PracticeRecord) => void;
  practiceRecord?: PracticeRecord;
}

function createInitialEvaluations(count: number): NoteEvaluation[] {
  return Array.from({ length: count }, (_, idx) => ({
    status: idx === 0 ? 'active' : 'pending',
    avgCents: null,
    lastCents: null,
    attempts: 0,
  }));
}

export const ValidatorView: React.FC<ValidatorViewProps> = ({
  piece,
  allPieces,
  onSelectPiece,
  detectedFreq,
  micActive,
  micLevel,
  onToggleMic,
  settings,
  onUpdateSettings,
  onSaveRecord,
  practiceRecord,
}) => {
  const [bpm, setBpm] = useState(piece.defaultBpm);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [evaluations, setEvaluations] = useState<NoteEvaluation[]>(() =>
    createInitialEvaluations(piece.notes.length)
  );
  const [isFinished, setIsFinished] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [isDemoPlaying, setIsDemoPlaying] = useState(false);
  const [countInValue, setCountInValue] = useState<number | null>(null);
  const [droneOn, setDroneOn] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const [useCountIn, setUseCountIn] = useState(true);
  const [showOptions, setShowOptions] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  );

  // Optional microphone-free test/simulation controls
  const [simEnabled, setSimEnabled] = useState(false);
  const [simCents, setSimCents] = useState(0);
  const [simHolding, setSimHolding] = useState(false);

  // Exact fractional beat position shared directly with ScrollingStaff (60/120fps rAF)
  const playheadBeatRef = useRef<number>(0);

  // Precompute start/end beat for every note
  const noteTimeline = useMemo(() => {
    let cursor = 0;
    const arr = piece.notes.map((n) => {
      const beats = DURATION_BEATS[n.duration];
      const entry = { start: cursor, end: cursor + beats, beats };
      cursor += beats;
      return entry;
    });
    return { notes: arr, totalBeats: cursor };
  }, [piece.notes]);

  const holdStartRef = useRef<number | null>(null);
  const lastPureSeenRef = useRef<number>(0);
  const noteCentsSamplesRef = useRef<number[]>([]);
  const hadBadAttemptRef = useRef(false);
  const tempoRafRef = useRef<number>(0);
  const savedForRunRef = useRef(false);
  const demoModeRef = useRef(false);

  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;
  const evaluationsRef = useRef(evaluations);
  evaluationsRef.current = evaluations;
  const simEnabledRef = useRef(simEnabled);
  simEnabledRef.current = simEnabled;
  const simCentsRef = useRef(simCents);
  simCentsRef.current = simCents;
  const simHoldingRef = useRef(simHolding);
  simHoldingRef.current = simHolding;
  const detectedFreqRef = useRef(detectedFreq);
  detectedFreqRef.current = detectedFreq;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;

  const stopContinuousLoop = useCallback(() => {
    if (tempoRafRef.current) {
      cancelAnimationFrame(tempoRafRef.current);
      tempoRafRef.current = 0;
    }
    demoModeRef.current = false;
    setSessionActive(false);
    setIsDemoPlaying(false);
    setCountInValue(null);
    stopReferenceTone();
  }, []);

  const resetPractice = useCallback(
    (newPiece?: Piece) => {
      stopContinuousLoop();
      const target = newPiece ?? piece;
      setCurrentIndex(0);
      playheadBeatRef.current = 0;
      setEvaluations(createInitialEvaluations(target.notes.length));
      setIsFinished(false);
      setHoldProgress(0);
      holdStartRef.current = null;
      lastPureSeenRef.current = 0;
      noteCentsSamplesRef.current = [];
      hadBadAttemptRef.current = false;
      savedForRunRef.current = false;
    },
    [piece, stopContinuousLoop]
  );

  useEffect(() => {
    setBpm(piece.defaultBpm);
    resetPractice(piece);
    if (droneOn) {
      startDroneTone(midiToFreq(piece.notes[0].midi, settings.a4));
    }
  }, [piece.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => {
      stopContinuousLoop();
      stopDroneTone();
    };
  }, [stopContinuousLoop]);

  const handleToggleDrone = () => {
    if (droneOn) {
      stopDroneTone();
      setDroneOn(false);
    } else {
      startDroneTone(midiToFreq(piece.notes[0].midi, settings.a4));
      setDroneOn(true);
    }
  };

  useEffect(() => {
    if (droneOn) {
      startDroneTone(midiToFreq(piece.notes[0].midi, settings.a4));
    }
  }, [settings.a4, droneOn, piece.notes]);

  const targetNote = piece.notes[Math.min(currentIndex, piece.notes.length - 1)];
  const targetFing = getViolinFingering(targetNote.midi, targetNote.string, targetNote.finger);
  const preferFlats = piece.keySharps < 0;

  const effectiveFreq = useMemo(() => {
    if (simEnabled && simHolding) {
      const tf = midiToFreq(targetNote.midi, settings.a4);
      return tf * Math.pow(2, simCents / 1200);
    }
    return detectedFreq;
  }, [simEnabled, simHolding, simCents, targetNote.midi, settings.a4, detectedFreq]);

  const hint = useMemo(
    () =>
      evaluatePitchAgainstTarget(
        effectiveFreq,
        targetNote,
        settings.toleranceCents,
        settings.a4,
        settings.notation,
        piece.keySharps
      ),
    [effectiveFreq, targetNote, settings.toleranceCents, settings.a4, settings.notation, piece.keySharps]
  );

  const finalizePractice = useCallback(
    (finalEvals: NoteEvaluation[]) => {
      if (savedForRunRef.current) return;
      savedForRunRef.current = true;
      const pureCount = finalEvals.filter((e) => e.status === 'pure').length;
      const adjustedCount = finalEvals.filter((e) => e.status === 'adjusted').length;
      const accuracy = Math.round(((pureCount + adjustedCount * 0.65) / finalEvals.length) * 100);
      const validCents = finalEvals
        .map((e) => e.avgCents)
        .filter((v): v is number => v !== null);
      const avgCents =
        validCents.length > 0
          ? Math.round(validCents.reduce((a, b) => a + Math.abs(b), 0) / validCents.length)
          : 0;

      onSaveRecord({
        pieceId: piece.id,
        bestAccuracy: accuracy,
        lastAccuracy: accuracy,
        lastAvgCents: avgCents,
        attempts: 1,
        lastPracticedAt: new Date().toISOString(),
      });
    },
    [onSaveRecord, piece.id]
  );

  const advanceToNextNote = useCallback(
    (fallbackCents: number) => {
      const idx = currentIndexRef.current;
      const samples = noteCentsSamplesRef.current;
      const avgCents =
        samples.length > 0
          ? Math.round(samples.reduce((a, b) => a + b, 0) / samples.length)
          : Math.round(fallbackCents);
      const status = hadBadAttemptRef.current ? 'adjusted' : 'pure';
      const nextEvals = evaluationsRef.current.map((ev, i) => {
        if (i === idx) {
          return {
            status,
            avgCents,
            lastCents: avgCents,
            attempts: ev.attempts + 1,
          } as NoteEvaluation;
        }
        if (i === idx + 1) {
          return { ...ev, status: 'active' } as NoteEvaluation;
        }
        return ev;
      });
      setEvaluations(nextEvals);
      holdStartRef.current = null;
      lastPureSeenRef.current = 0;
      noteCentsSamplesRef.current = [];
      hadBadAttemptRef.current = false;
      setHoldProgress(0);

      if (settings.playClickDuringPractice) {
        scheduleMetronomeClick(getAudioContext().currentTime + 0.01, 2);
      }

      if (idx + 1 >= piece.notes.length) {
        setIsFinished(true);
        setSimHolding(false);
        finalizePractice(nextEvals);
      } else {
        const nextIdx = idx + 1;
        setCurrentIndex(nextIdx);
        // Smoothly glide playhead target beat to the next note
        playheadBeatRef.current = noteTimeline.notes[nextIdx]?.start ?? 0;
      }
    },
    [piece.notes.length, noteTimeline.notes, settings.playClickDuringPractice, finalizePractice]
  );

  // Keep playhead synced smoothly in wait mode when idle
  useEffect(() => {
    if (!sessionActive && !isDemoPlaying) {
      playheadBeatRef.current = noteTimeline.notes[currentIndex]?.start ?? 0;
    }
  }, [currentIndex, sessionActive, isDemoPlaying, noteTimeline.notes]);

  // WAIT (Krok po kroku) mode live pitch validation with 180ms grace period
  useEffect(() => {
    if (settings.validatorMode !== 'wait' || sessionActive || isFinished || isDemoPlaying) return;
    const now = performance.now();

    if (hint.state === 'pure') {
      lastPureSeenRef.current = now;
      if (hint.cents !== null) {
        noteCentsSamplesRef.current.push(hint.cents);
        if (noteCentsSamplesRef.current.length > 60) noteCentsSamplesRef.current.shift();
      }
      if (holdStartRef.current === null) {
        holdStartRef.current = now;
      }
      const progress = Math.min(1, (now - holdStartRef.current) / settings.holdMs);
      setHoldProgress(progress);
      if (progress >= 1) {
        advanceToNextNote(hint.cents ?? 0);
      }
      return;
    }

    if (hint.state === 'flat' || hint.state === 'sharp') {
      hadBadAttemptRef.current = true;
      if (hint.cents !== null) {
        noteCentsSamplesRef.current.push(hint.cents);
        if (noteCentsSamplesRef.current.length > 40) noteCentsSamplesRef.current.shift();
      }
    }

    if (holdStartRef.current !== null && now - lastPureSeenRef.current > 180) {
      holdStartRef.current = null;
      setHoldProgress(0);
    }
  }, [
    effectiveFreq,
    hint,
    settings.validatorMode,
    settings.holdMs,
    sessionActive,
    isFinished,
    isDemoPlaying,
    advanceToNextNote,
  ]);

  useEffect(() => {
    if (settings.validatorMode !== 'wait' || sessionActive || isFinished || isDemoPlaying) return;
    if (hint.state !== 'pure') return;
    const id = window.setInterval(() => {
      if (holdStartRef.current === null) return;
      const elapsed = performance.now() - holdStartRef.current;
      const progress = Math.min(1, elapsed / settings.holdMs);
      setHoldProgress(progress);
      if (progress >= 1) {
        advanceToNextNote(0);
      }
    }, 40);
    return () => window.clearInterval(id);
  }, [hint.state, settings.validatorMode, settings.holdMs, sessionActive, isFinished, isDemoPlaying, advanceToNextNote]);

  // Smooth continuous scrolling engine (shared for Play-Along Validation AND Demo Playback!)
  const startSmoothRun = useCallback(
    (isDemo: boolean) => {
      stopContinuousLoop();
      const freshEvals = createInitialEvaluations(piece.notes.length);
      setEvaluations(freshEvals);
      evaluationsRef.current = freshEvals;
      setIsFinished(false);
      savedForRunRef.current = false;
      setCurrentIndex(0);
      currentIndexRef.current = 0;

      const ctx = getAudioContext();
      const beatsPerBar = (piece.timeSignature.num * 4) / piece.timeSignature.den;
      const startBeat = !isDemo && useCountIn ? -beatsPerBar : 0;
      const startTime = performance.now();
      playheadBeatRef.current = startBeat;

      demoModeRef.current = isDemo;
      if (isDemo) setIsDemoPlaying(true);
      else setSessionActive(true);

      let lastClickBeat = Math.floor(startBeat) - 1;
      let activeIdx = -1;
      let perNoteSamples: number[] = [];
      let lastCountShown: number | null = null;

      const finalizeNoteAt = (idx: number) => {
        if (idx < 0 || idx >= piece.notes.length) return;
        const samples = perNoteSamples;
        let status: NoteEvaluation['status'] = 'missed';
        let avgCents: number | null = null;
        if (samples.length > 0) {
          avgCents = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
          const absAvg = Math.abs(avgCents);
          const tol = settingsRef.current.toleranceCents;
          if (absAvg <= tol) status = 'pure';
          else if (absAvg <= tol * 2.2) status = 'adjusted';
          else status = 'off';
        }
        const updated = evaluationsRef.current.map((ev, i) =>
          i === idx
            ? { status, avgCents, lastCents: avgCents, attempts: ev.attempts + 1 }
            : ev
        );
        evaluationsRef.current = updated;
        setEvaluations(updated);
      };

      const frame = (now: number) => {
        const elapsedSec = (now - startTime) / 1000;
        const beatPos = startBeat + elapsedSec * (bpmRef.current / 60);
        playheadBeatRef.current = beatPos;

        // Metronome click on every integer beat (including count-in!)
        const intBeat = Math.floor(beatPos);
        if (intBeat > lastClickBeat && beatPos < noteTimeline.totalBeats) {
          lastClickBeat = intBeat;
          const isCountIn = intBeat < 0;
          if (isCountIn || (!isDemo && settingsRef.current.playClickDuringPractice)) {
            const isDownbeat = ((intBeat % beatsPerBar) + beatsPerBar) % beatsPerBar === 0;
            scheduleMetronomeClick(ctx.currentTime + 0.005, isDownbeat ? 2 : 0);
          }
        }

        // Count-in indicator (4, 3, 2, 1)
        if (beatPos < 0) {
          const val = Math.ceil(-beatPos);
          if (val !== lastCountShown) {
            lastCountShown = val;
            setCountInValue(val);
          }
        } else if (lastCountShown !== null) {
          lastCountShown = null;
          setCountInValue(null);
        }

        // Find active note under the playhead
        if (beatPos >= 0 && beatPos < noteTimeline.totalBeats) {
          let foundIdx = noteTimeline.notes.length - 1;
          for (let i = 0; i < noteTimeline.notes.length; i++) {
            const nt = noteTimeline.notes[i];
            if (beatPos >= nt.start && beatPos < nt.end) {
              foundIdx = i;
              break;
            }
          }

          if (foundIdx !== activeIdx) {
            if (!isDemo && activeIdx >= 0) {
              finalizeNoteAt(activeIdx);
            }
            activeIdx = foundIdx;
            perNoteSamples = [];
            currentIndexRef.current = foundIdx;
            setCurrentIndex(foundIdx);

            if (isDemo) {
              const note = piece.notes[foundIdx];
              const durSec = (noteTimeline.notes[foundIdx].beats * 60) / bpmRef.current;
              playReferenceTone(
                midiToFreq(note.midi, settingsRef.current.a4),
                Math.max(0.22, durSec * 0.9),
                0.22
              );
            }
          }

          // Sample live pitch continuously while note glides across the playhead
          if (!isDemo && activeIdx >= 0) {
            const note = piece.notes[activeIdx];
            const targetFreq = midiToFreq(note.midi, settingsRef.current.a4);
            const freq =
              simEnabledRef.current && simHoldingRef.current
                ? targetFreq * Math.pow(2, simCentsRef.current / 1200)
                : detectedFreqRef.current;
            if (freq && freq > 0) {
              const c = 1200 * Math.log2(freq / targetFreq);
              // Keep samples within reasonable proximity so stray ambient sounds don't skew mean too wildly
              if (Math.abs(c) <= 220) {
                perNoteSamples.push(c);
              }
            }
          }
        }

        // Piece finished!
        if (beatPos >= noteTimeline.totalBeats) {
          if (!isDemo && activeIdx >= 0) {
            finalizeNoteAt(activeIdx);
          }
          playheadBeatRef.current = noteTimeline.totalBeats - 0.5;
          setSessionActive(false);
          setIsDemoPlaying(false);
          setCountInValue(null);
          demoModeRef.current = false;
          if (!isDemo) {
            setIsFinished(true);
            setSimHolding(false);
            finalizePractice(evaluationsRef.current);
          }
          return;
        }

        tempoRafRef.current = requestAnimationFrame(frame);
      };

      tempoRafRef.current = requestAnimationFrame(frame);
    },
    [piece, noteTimeline, useCountIn, stopContinuousLoop, finalizePractice]
  );

  const handleSelectNote = (idx: number) => {
    stopContinuousLoop();
    setIsFinished(false);
    setCurrentIndex(idx);
    playheadBeatRef.current = noteTimeline.notes[idx]?.start ?? 0;
    playReferenceTone(midiToFreq(piece.notes[idx].midi, settings.a4), 1.0, 0.2);
    setEvaluations((prev) =>
      prev.map((ev, i) => {
        if (i === idx) return { ...ev, status: 'active' };
        if (ev.status === 'active') return { ...ev, status: 'pending' };
        return ev;
      })
    );
  };

  const handlePlayFinger = (midi: number, _str: ViolinStringName, _finger: 0 | 1 | 2 | 3 | 4) => {
    playReferenceTone(midiToFreq(midi, settings.a4), 0.85, 0.2);
  };

  // Detailed post-play summary highlighting WHICH FINGERS need adjustment!
  const summary = useMemo(() => {
    const pureCount = evaluations.filter((e) => e.status === 'pure').length;
    const adjustedCount = evaluations.filter((e) => e.status === 'adjusted').length;
    const offCount = evaluations.filter((e) => e.status === 'off' || e.status === 'missed').length;
    const missedCount = evaluations.filter((e) => e.status === 'missed').length;
    const total = evaluations.length;
    const accuracy = Math.round(((pureCount + adjustedCount * 0.65) / total) * 100);
    const centsVals = evaluations.map((e) => e.avgCents).filter((v): v is number => v !== null);
    const avgAbsCents =
      centsVals.length > 0
        ? Math.round(centsVals.reduce((a, b) => a + Math.abs(b), 0) / centsVals.length)
        : 0;

    // Group worst notes
    const problemMap = new Map<
      string,
      { midi: number; count: number; centsSum: number; string: ViolinStringName; finger: number }
    >();
    // Group worst finger tendencies (1, 2, 3, 4)
    const fingerTendency = new Map<number, { count: number; centsSum: number }>();

    evaluations.forEach((ev, idx) => {
      if ((ev.status === 'adjusted' || ev.status === 'off') && ev.avgCents !== null) {
        const note = piece.notes[idx];
        const fing = getViolinFingering(note.midi, note.string, note.finger);
        const key = `${note.midi}-${fing.string}-${fing.finger}`;
        const cur = problemMap.get(key) ?? {
          midi: note.midi,
          count: 0,
          centsSum: 0,
          string: fing.string,
          finger: fing.finger,
        };
        cur.count += 1;
        cur.centsSum += ev.avgCents;
        problemMap.set(key, cur);

        if (fing.finger > 0) {
          const ft = fingerTendency.get(fing.finger) ?? { count: 0, centsSum: 0 };
          ft.count += 1;
          ft.centsSum += ev.avgCents;
          fingerTendency.set(fing.finger, ft);
        }
      }
    });

    const problems = Array.from(problemMap.values())
      .map((data) => ({
        midi: data.midi,
        name: formatNoteName(data.midi, settings.notation, preferFlats, true),
        avgCents: Math.round(data.centsSum / data.count),
        count: data.count,
        string: data.string,
        finger: data.finger,
      }))
      .sort((a, b) => Math.abs(b.avgCents) - Math.abs(a.avgCents))
      .slice(0, 6);

    const fingerAdvice = Array.from(fingerTendency.entries())
      .map(([finger, data]) => {
        const avg = Math.round(data.centsSum / data.count);
        return { finger, avgCents: avg, count: data.count };
      })
      .filter((f) => Math.abs(f.avgCents) >= 8)
      .sort((a, b) => Math.abs(b.avgCents) - Math.abs(a.avgCents));

    return {
      pureCount,
      adjustedCount,
      offCount,
      missedCount,
      total,
      accuracy,
      avgAbsCents,
      problems,
      fingerAdvice,
    };
  }, [evaluations, piece.notes, settings.notation, preferFlats]);

  const nextPiece = useMemo(() => {
    const idx = allPieces.findIndex((p) => p.id === piece.id);
    return allPieces[(idx + 1) % allPieces.length];
  }, [allPieces, piece.id]);

  const markerPct =
    hint.cents !== null ? Math.max(0, Math.min(100, 50 + (hint.cents / 50) * 50)) : 50;
  const tolWidthPct = (settings.toleranceCents / 50) * 100;
  const gateMarkerPct = Math.min(
    100,
    Math.sqrt(sensitivityToRmsThreshold(settings.micSensitivity) / 0.08) * 100
  );
  const micPct = Math.round(micLevel * 100);

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Compact top control bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <select
            aria-label="Wybierz gamę lub utwór"
            value={piece.id}
            onChange={(e) => {
              const found = allPieces.find((p) => p.id === e.target.value);
              if (found) onSelectPiece(found);
            }}
            className="bg-[#141923] border border-[#293345] rounded-lg px-2.5 py-1.5 text-sm font-medium text-[#f1f5f9] max-w-full truncate cursor-pointer"
          >
            {allPieces.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
          <span className="hidden md:inline text-xs text-[#8fa0b5] whitespace-nowrap">
            {getKeyDisplayLabel(piece.keySignature, settings.notation)}
            <span className="mx-1.5" aria-hidden="true">·</span>
            {piece.timeSignature.num}/{piece.timeSignature.den}
            {practiceRecord && (
              <>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span className="text-[#a4e01a] font-mono tabular-nums">
                  Rekord: {practiceRecord.bestAccuracy}%
                </span>
              </>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onUpdateSettings({ compactStaff: !settings.compactStaff })}
            className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] hover:text-white cursor-pointer whitespace-nowrap"
          >
            {settings.compactStaff ? 'Cały utwór' : 'Przewijana linia'}
          </button>

          <button
            type="button"
            onClick={() => playReferenceTone(midiToFreq(targetNote.midi, settings.a4), 1.3, 0.22)}
            className="p-2 rounded-lg bg-[#1c2330] border border-[#293345] text-[#6b9be0] hover:bg-[#242d3d] cursor-pointer"
            aria-label="Odtwórz dźwięk bieżącej nuty"
            title="Dźwięk bieżącej nuty"
          >
            <Volume2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => (isDemoPlaying ? stopContinuousLoop() : startSmoothRun(true))}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
              isDemoPlaying
                ? 'bg-[#ff5e57] border-[#ff5e57] text-white'
                : 'bg-[#1c2330] border-[#293345] text-[#f1f5f9] hover:bg-[#242d3d]'
            }`}
            title="Posłuchaj utworu z płynącym zapisem"
          >
            {isDemoPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
            <span className="hidden sm:inline">{isDemoPlaying ? 'Stop wzoru' : 'Wzór'}</span>
          </button>

          <button
            type="button"
            onClick={() => resetPractice()}
            className="p-2 rounded-lg bg-[#1c2330] border border-[#293345] text-[#8fa0b5] hover:text-[#f1f5f9] cursor-pointer"
            aria-label="Zacznij od nowa"
            title="Od nowa"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowOptions((v) => !v)}
            className={`p-2 rounded-lg border cursor-pointer ${
              showOptions
                ? 'bg-[#6b9be0] border-[#6b9be0] text-[#06142b]'
                : 'bg-[#1c2330] border-[#293345] text-[#cbd5e1]'
            }`}
            aria-label="Opcje walidatora"
            title="Opcje"
          >
            <Settings2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Sheet Music: Smooth 60/120fps Scrolling Staff OR Full Multi-Row Score */}
      {settings.compactStaff ? (
        <ScrollingStaff
          piece={piece}
          playheadBeatRef={playheadBeatRef}
          currentIndex={currentIndex}
          evaluations={evaluations}
          liveCents={isFinished ? null : hint.cents}
          liveDetectedMidi={isFinished ? null : hint.detectedMidi}
          isRunningTempo={sessionActive || isDemoPlaying}
          isFinished={isFinished}
          countInValue={countInValue}
          showFingerings={settings.showFingerings}
          showNoteNames={settings.showNoteNames}
          notation={settings.notation}
          lightStaff={settings.lightStaff}
          toleranceCents={settings.toleranceCents}
          onSelectNote={handleSelectNote}
        />
      ) : (
        <SheetMusic
          piece={piece}
          currentIndex={currentIndex}
          evaluations={evaluations}
          liveCents={isFinished ? null : hint.cents}
          liveDetectedMidi={isFinished ? null : hint.detectedMidi}
          isFinished={isFinished}
          showFingerings={settings.showFingerings}
          showNoteNames={settings.showNoteNames}
          notation={settings.notation}
          lightStaff={settings.lightStaff}
          compact={false}
          onSelectNote={handleSelectNote}
        />
      )}

      {/* Prominent Play-Along Action Strip directly under the staff */}
      {!isFinished && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#141923] border border-[#293345] rounded-xl px-3 py-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                sessionActive ? stopContinuousLoop() : startSmoothRun(false)
              }
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition cursor-pointer whitespace-nowrap ${
                sessionActive
                  ? 'bg-[#ff5e57] text-white hover:brightness-110'
                  : 'bg-[#a4e01a] text-[#0d1f05] hover:brightness-110'
              }`}
            >
              {sessionActive ? (
                <Square className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              {sessionActive ? 'Zatrzymaj' : 'Start płynnej gry'}
            </button>

            <label className="hidden sm:inline-flex items-center gap-1.5 text-xs text-[#cbd5e1] cursor-pointer">
              <input
                type="checkbox"
                checked={useCountIn}
                onChange={(e) => setUseCountIn(e.target.checked)}
                className="accent-[#a4e01a]"
              />
              Odliczanie
            </label>
          </div>

          <div className="flex items-center gap-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setBpm((v) => Math.max(35, v - 5))}
                className="w-7 h-7 rounded-md bg-[#1c2330] border border-[#293345] font-mono text-[#cbd5e1] cursor-pointer"
                aria-label="Wolniej"
              >
                −
              </button>
              <span className="font-mono tabular-nums text-[#f1f5f9] min-w-[54px] text-center">
                {bpm} BPM
              </span>
              <button
                type="button"
                onClick={() => setBpm((v) => Math.min(160, v + 5))}
                className="w-7 h-7 rounded-md bg-[#1c2330] border border-[#293345] font-mono text-[#cbd5e1] cursor-pointer"
                aria-label="Szybciej"
              >
                +
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rich Post-Play Summary — specifically which FINGERS need adjustment! */}
      {isFinished && (
        <div className="bg-[#141923] border border-[#a4e01a]/60 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-[#a4e01a]">
                ✓ Podsumowanie gry: {piece.title}
              </h2>
              <p className="text-xs text-[#8fa0b5] mt-0.5">
                Dokładność: <strong className="text-[#a4e01a] font-mono">{summary.accuracy}%</strong>
                <span className="mx-1.5" aria-hidden="true">·</span>
                Czyste: {summary.pureCount}/{summary.total}
                <span className="mx-1.5" aria-hidden="true">·</span>
                Śr. błąd: ±{summary.avgAbsCents}¢
                {summary.missedCount > 0 && (
                  <>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    Pominięte: {summary.missedCount}
                  </>
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onUpdateSettings({ compactStaff: false })}
                className="px-3 py-2 text-xs font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#6b9be0] cursor-pointer"
              >
                Zobacz całe nuty
              </button>
              <button
                type="button"
                onClick={() => startSmoothRun(false)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#f1f5f9] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Powtórz
              </button>
              <button
                type="button"
                onClick={() => onSelectPiece(nextPiece)}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg bg-[#a4e01a] text-[#0d1f05] cursor-pointer"
              >
                Następny
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {summary.fingerAdvice.length > 0 && (
            <div className="bg-[#0b0e14] border border-[#f0c04a]/40 rounded-lg p-3 space-y-1.5">
              <h3 className="text-xs font-semibold text-[#f0c04a]">
                Które palce poprawić ogólnie
              </h3>
              <ul className="space-y-1 text-xs text-[#cbd5e1]">
                {summary.fingerAdvice.map((fa) => (
                  <li key={fa.finger}>
                    <strong className="text-[#f1f5f9]">{fa.finger}. palec</strong>:{' '}
                    {fa.avgCents < 0 ? (
                      <>
                        śr. <span className="font-mono text-[#f0c04a]">{fa.avgCents}¢</span> ({fa.count}×) —{' '}
                        <strong className="text-[#f0c04a]">↑ stawiaj wyżej</strong> (bliżej podstawka)
                      </>
                    ) : (
                      <>
                        śr. <span className="font-mono text-[#ff5e57]">+{fa.avgCents}¢</span> ({fa.count}×) —{' '}
                        <strong className="text-[#ff5e57]">↓ cofaj niżej</strong> (bliżej prożka)
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {summary.problems.length > 0 ? (
            <div className="space-y-2 pt-1 border-t border-[#293345]">
              <h3 className="text-xs font-semibold text-[#f1f5f9]">
                Szczegóły nut do poprawy (dotknij, aby posłuchać wzoru)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {summary.problems.map((p) => (
                  <button
                    key={`${p.midi}-${p.string}-${p.finger}`}
                    type="button"
                    onClick={() => playReferenceTone(midiToFreq(p.midi, settings.a4), 1.0, 0.22)}
                    className="flex items-center justify-between bg-[#0b0e14] border border-[#293345] hover:border-[#6b9be0] rounded-lg px-3 py-2 text-left cursor-pointer transition"
                  >
                    <span>
                      <strong className="font-mono text-[#f1f5f9]">{p.name}</strong>
                      <span className="text-[#8fa0b5] ml-1.5">
                        struna {p.string}, {p.finger === 0 ? 'pusta' : `${p.finger}. palec`}
                      </span>
                    </span>
                    <span className={p.avgCents < 0 ? 'text-[#f0c04a] font-medium' : 'text-[#ff5e57] font-medium'}>
                      {p.avgCents < 0 ? `↑ wyżej (${p.avgCents}¢)` : `↓ niżej (+${p.avgCents}¢)`}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            summary.missedCount === 0 && (
              <p className="text-sm text-[#a4e01a]">
                Wszystkie nuty zagrane czysto — nie ma palców do poprawy!
              </p>
            )
          )}
        </div>
      )}

      {/* Main 2-column stage: Live Finger Hints right below the staff */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-stretch">
        <div className="lg:col-span-8 flex flex-col gap-3">
          <div className="bg-[#141923] border border-[#293345] rounded-xl p-4 sm:p-5 flex-1 flex flex-col gap-4">
            {/* BIG Directional Finger Hint Card */}
            <div
              className={`rounded-xl p-3.5 sm:p-4 border flex items-center justify-between gap-3 transition-colors ${
                hint.state === 'pure'
                  ? 'bg-[#a4e01a]/15 border-[#a4e01a]'
                  : hint.state === 'flat' || hint.state === 'sharp'
                  ? 'bg-[#f0c04a]/12 border-[#f0c04a]/80'
                  : hint.state === 'wrong-note'
                  ? 'bg-[#ff5e57]/15 border-[#ff5e57]/80'
                  : 'bg-[#0b0e14] border-[#293345]'
              }`}
              aria-live="polite"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-12 h-12 sm:w-14 sm:h-14 rounded-xl flex items-center justify-center shrink-0 font-bold ${
                    hint.state === 'pure'
                      ? 'bg-[#a4e01a] text-[#0d1f05]'
                      : hint.direction === 'up'
                      ? 'bg-[#f0c04a] text-[#1a1302]'
                      : hint.direction === 'down'
                      ? 'bg-[#ff5e57] text-white'
                      : 'bg-[#1c2330] text-[#6b9be0]'
                  }`}
                >
                  {hint.state === 'pure' ? (
                    <Check className="w-7 h-7 stroke-[3]" />
                  ) : hint.direction === 'up' ? (
                    <ArrowUp className="w-7 h-7 stroke-[2.5]" />
                  ) : hint.direction === 'down' ? (
                    <ArrowDown className="w-7 h-7 stroke-[2.5]" />
                  ) : (
                    <span className="font-mono text-2xl">{targetFing.finger}</span>
                  )}
                </div>

                <div className="min-w-0">
                  <div
                    className={`text-lg sm:text-2xl font-semibold leading-tight tracking-tight ${
                      hint.state === 'pure'
                        ? 'text-[#a4e01a]'
                        : hint.state === 'flat' || hint.state === 'sharp'
                        ? 'text-[#f0c04a]'
                        : hint.state === 'wrong-note'
                        ? 'text-[#ff5e57]'
                        : 'text-[#f1f5f9]'
                    }`}
                  >
                    {countInValue !== null ? `Przygotuj się… ${countInValue}` : hint.headline}
                  </div>
                  <p className="text-xs sm:text-sm text-[#cbd5e1] mt-0.5 leading-snug">
                    {countInValue !== null
                      ? `Pierwsza nuta: ${formatNoteName(piece.notes[0].midi, settings.notation, preferFlats, true)}`
                      : hint.detail}
                  </p>
                </div>
              </div>

              <div className="text-right shrink-0">
                <div className="text-[11px] text-[#8fa0b5] font-mono tabular-nums">
                  {Math.min(currentIndex + 1, piece.notes.length)}/{piece.notes.length}
                </div>
                <div className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums text-[#f1f5f9] leading-none mt-0.5">
                  {formatNoteName(targetNote.midi, settings.notation, preferFlats, true)}
                </div>
                <div className="text-xs font-mono tabular-nums text-[#6b9be0] mt-1">
                  {hint.cents !== null
                    ? `${hint.cents > 0 ? '+' : ''}${Math.round(hint.cents)}¢`
                    : `${targetFing.string}·${targetFing.finger}`}
                </div>
              </div>
            </div>

            {/* Precision Horizontal Cents Bar */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] font-mono text-[#8fa0b5]">
                <span>−50¢ wyżej ↑</span>
                <span className="text-[#a4e01a]">±{settings.toleranceCents}¢</span>
                <span>+50¢ niżej ↓</span>
              </div>
              <div className="relative h-6 rounded-lg bg-[#0b0e14] border border-[#293345] overflow-hidden">
                <div
                  className="absolute top-0 h-full left-1/2 -translate-x-1/2 bg-[#a4e01a]/15 border-x border-[#a4e01a]/50"
                  style={{ width: `${tolWidthPct}%` }}
                />
                <div className="absolute left-1/2 top-0 h-full w-px bg-[#a4e01a]/80" />
                {hint.cents !== null && (
                  <div
                    className="absolute top-1 bottom-1 w-2.5 -translate-x-1/2 rounded-sm transition-transform duration-75"
                    style={{
                      left: `${markerPct}%`,
                      backgroundColor:
                        hint.state === 'pure'
                          ? '#a4e01a'
                          : hint.state === 'wrong-note'
                          ? '#ff5e57'
                          : '#f0c04a',
                    }}
                  />
                )}
              </div>

              {settings.validatorMode === 'wait' && !sessionActive && !isFinished && (
                <div className="flex items-center gap-2.5 pt-0.5">
                  <span className="text-[11px] text-[#8fa0b5] whitespace-nowrap">
                    Postęp nuty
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
              )}
            </div>

            {/* Live Microphone Level Meter */}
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
                    ? `${formatNoteName(Math.round(69 + 12 * Math.log2(effectiveFreq / settings.a4)), settings.notation, preferFlats, true)} · ${Math.round(effectiveFreq)} Hz`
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
                      setSimCents(-28);
                      setSimHolding(true);
                      playReferenceTone(
                        midiToFreq(targetNote.midi, settings.a4) * Math.pow(2, -28 / 1200),
                        0.6,
                        0.15
                      );
                    }}
                    className="px-2.5 py-1 text-xs rounded-lg bg-[#1c2330] border border-[#293345] text-[#f0c04a] cursor-pointer"
                  >
                    −28¢
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSimCents(0);
                      setSimHolding(true);
                      playReferenceTone(midiToFreq(targetNote.midi, settings.a4), 0.7, 0.16);
                    }}
                    className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#a4e01a] text-[#0d1f05] cursor-pointer"
                  >
                    Czysto
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSimCents(26);
                      setSimHolding(true);
                      playReferenceTone(
                        midiToFreq(targetNote.midi, settings.a4) * Math.pow(2, 26 / 1200),
                        0.6,
                        0.15
                      );
                    }}
                    className="px-2.5 py-1 text-xs rounded-lg bg-[#1c2330] border border-[#293345] text-[#ff5e57] cursor-pointer"
                  >
                    +26¢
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
          </div>

          {/* Collapsible Options Drawer */}
          {showOptions && (
            <div className="bg-[#141923] border border-[#293345] rounded-xl p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-center">
                <div>
                  <div className="flex items-center justify-between text-xs text-[#8fa0b5] mb-1">
                    <span>Czułość mikrofonu</span>
                    <span className="font-mono text-[#6b9be0]">{settings.micSensitivity}/10</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    step={1}
                    value={settings.micSensitivity}
                    onChange={(e) =>
                      onUpdateSettings({ micSensitivity: Number(e.target.value) })
                    }
                    className="w-full studio-range"
                    aria-label="Czułość mikrofonu"
                  />
                </div>

                <div>
                  <span className="block text-xs text-[#8fa0b5] mb-1">Tolerancja</span>
                  <div className="flex gap-1 p-0.5 bg-[#0b0e14] rounded-lg border border-[#293345]">
                    {([25, 15, 8] as const).map((tol) => (
                      <button
                        key={tol}
                        type="button"
                        onClick={() => onUpdateSettings({ toleranceCents: tol })}
                        className={`flex-1 py-1 text-xs font-mono rounded-md cursor-pointer ${
                          settings.toleranceCents === tol
                            ? 'bg-[#6b9be0] text-[#06142b] font-semibold'
                            : 'text-[#8fa0b5]'
                        }`}
                      >
                        ±{tol}¢
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-xs text-[#8fa0b5] mb-1">Czas trzymania (krok po kroku)</span>
                  <div className="flex gap-1 p-0.5 bg-[#0b0e14] rounded-lg border border-[#293345]">
                    {([200, 350, 550] as const).map((ms) => (
                      <button
                        key={ms}
                        type="button"
                        onClick={() => onUpdateSettings({ holdMs: ms })}
                        className={`flex-1 py-1 text-xs font-mono rounded-md cursor-pointer ${
                          settings.holdMs === ms
                            ? 'bg-[#6b9be0] text-[#06142b] font-semibold'
                            : 'text-[#8fa0b5]'
                        }`}
                      >
                        {(ms / 1000).toFixed(2)}s
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs text-[#8fa0b5] mb-1">
                    <span>Tempo</span>
                    <span className="font-mono text-[#f1f5f9]">{bpm} BPM</span>
                  </div>
                  <input
                    type="range"
                    min={35}
                    max={160}
                    value={bpm}
                    onChange={(e) => setBpm(Number(e.target.value))}
                    className="w-full studio-range"
                    aria-label="Tempo utworu"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-3 border-t border-[#293345] text-xs">
                <div className="flex items-center gap-1 p-0.5 bg-[#0b0e14] rounded-lg border border-[#293345]">
                  <button
                    type="button"
                    onClick={() => {
                      stopContinuousLoop();
                      onUpdateSettings({ validatorMode: 'wait' });
                    }}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${
                      settings.validatorMode === 'wait'
                        ? 'bg-[#6b9be0] text-[#06142b] font-semibold'
                        : 'text-[#8fa0b5]'
                    }`}
                  >
                    Krok po kroku
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ validatorMode: 'tempo' })}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${
                      settings.validatorMode === 'tempo'
                        ? 'bg-[#6b9be0] text-[#06142b] font-semibold'
                        : 'text-[#8fa0b5]'
                    }`}
                  >
                    W tempie
                  </button>
                </div>

                <label className="inline-flex items-center gap-1.5 text-[#cbd5e1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useCountIn}
                    onChange={(e) => setUseCountIn(e.target.checked)}
                    className="accent-[#a4e01a]"
                  />
                  Odliczanie przed startem
                </label>

                <label className="inline-flex items-center gap-1.5 text-[#cbd5e1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.showFingerings}
                    onChange={(e) => onUpdateSettings({ showFingerings: e.target.checked })}
                    className="accent-[#6b9be0]"
                  />
                  Palcowanie
                </label>

                <label className="inline-flex items-center gap-1.5 text-[#cbd5e1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.showNoteNames}
                    onChange={(e) => onUpdateSettings({ showNoteNames: e.target.checked })}
                    className="accent-[#6b9be0]"
                  />
                  Nazwy nut
                </label>

                <label className="inline-flex items-center gap-1.5 text-[#cbd5e1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.playClickDuringPractice}
                    onChange={(e) =>
                      onUpdateSettings({ playClickDuringPractice: e.target.checked })
                    }
                    className="accent-[#a4e01a]"
                  />
                  Metronom podczas gry
                </label>

                <button
                  type="button"
                  onClick={handleToggleDrone}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border cursor-pointer ${
                    droneOn
                      ? 'bg-[#a4e01a] border-[#a4e01a] text-[#0d1f05] font-semibold'
                      : 'bg-[#1c2330] border-[#293345] text-[#cbd5e1]'
                  }`}
                >
                  {droneOn ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  Burdon
                </button>

                <button
                  type="button"
                  onClick={() => onUpdateSettings({ lightStaff: !settings.lightStaff })}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1c2330] border border-[#293345] text-[#cbd5e1] cursor-pointer"
                >
                  {settings.lightStaff ? (
                    <Moon className="w-3.5 h-3.5" />
                  ) : (
                    <Sun className="w-3.5 h-3.5" />
                  )}
                  {settings.lightStaff ? 'Ciemna' : 'Jasna'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSimEnabled((v) => !v);
                    setSimHolding(false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1c2330] border border-[#293345] text-[#cbd5e1] cursor-pointer"
                >
                  <Sliders className="w-3.5 h-3.5" />
                  Symulator
                </button>
              </div>
              <p className="text-xs text-[#8fa0b5]">{piece.tips}</p>
            </div>
          )}
        </div>

        {/* Right / Below: Interactive Fingerboard */}
        <div className="lg:col-span-4">
          <ViolinFingerboard
            targetNote={targetNote}
            detectedCents={hint.cents}
            detectedFreq={effectiveFreq}
            toleranceCents={settings.toleranceCents}
            a4={settings.a4}
            notation={settings.notation}
            keySharps={piece.keySharps}
            onPlayFinger={handlePlayFinger}
          />
        </div>
      </div>
    </div>
  );
};
