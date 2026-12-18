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
import { ViolinFingerboard } from './ViolinFingerboard';

interface ValidatorViewProps {
  piece: Piece;
  allPieces: Piece[];
  onSelectPiece: (piece: Piece) => void;
  detectedFreq: number | null;
  micActive: boolean;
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
  const [droneOn, setDroneOn] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0); // 0..1

  // Optional microphone-free test/simulation controls
  const [simEnabled, setSimEnabled] = useState(false);
  const [simCents, setSimCents] = useState(0);
  const [simHolding, setSimHolding] = useState(false);

  const holdStartRef = useRef<number | null>(null);
  const noteCentsSamplesRef = useRef<number[]>([]);
  const hadBadAttemptRef = useRef(false);
  const demoTimerRef = useRef<number | null>(null);
  const tempoTimerRef = useRef<number | null>(null);
  const savedForRunRef = useRef(false);

  // Refs for latest values inside intervals/loops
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

  const stopDemo = useCallback(() => {
    if (demoTimerRef.current !== null) {
      window.clearTimeout(demoTimerRef.current);
      demoTimerRef.current = null;
    }
    setIsDemoPlaying(false);
    stopReferenceTone();
  }, []);

  const stopTempoSession = useCallback(() => {
    if (tempoTimerRef.current !== null) {
      window.clearTimeout(tempoTimerRef.current);
      tempoTimerRef.current = null;
    }
    setSessionActive(false);
  }, []);

  const resetPractice = useCallback(
    (newPiece?: Piece) => {
      stopDemo();
      stopTempoSession();
      const target = newPiece ?? piece;
      setCurrentIndex(0);
      setEvaluations(createInitialEvaluations(target.notes.length));
      setIsFinished(false);
      setHoldProgress(0);
      holdStartRef.current = null;
      noteCentsSamplesRef.current = [];
      hadBadAttemptRef.current = false;
      savedForRunRef.current = false;
    },
    [piece, stopDemo, stopTempoSession]
  );

  // Reset when piece changes
  useEffect(() => {
    setBpm(piece.defaultBpm);
    resetPractice(piece);
    if (droneOn) {
      startDroneTone(midiToFreq(piece.notes[0].midi, settings.a4));
    }
  }, [piece.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopDemo();
      stopTempoSession();
      stopDroneTone();
    };
  }, [stopDemo, stopTempoSession]);

  // Toggle drone for root note of current scale/piece
  const handleToggleDrone = () => {
    if (droneOn) {
      stopDroneTone();
      setDroneOn(false);
    } else {
      const rootFreq = midiToFreq(piece.notes[0].midi, settings.a4);
      startDroneTone(rootFreq);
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

  // Effective input frequency: real microphone OR transparent simulator when toggled on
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

  // Save practice record once finished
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

  // WAIT (Krok po kroku) mode live pitch validation loop
  useEffect(() => {
    if (settings.validatorMode !== 'wait' || isFinished || isDemoPlaying) return;
    if (!effectiveFreq) {
      holdStartRef.current = null;
      setHoldProgress(0);
      return;
    }

    if (hint.state === 'flat' || hint.state === 'sharp') {
      hadBadAttemptRef.current = true;
      if (hint.cents !== null) {
        noteCentsSamplesRef.current.push(hint.cents);
        if (noteCentsSamplesRef.current.length > 40) noteCentsSamplesRef.current.shift();
      }
      holdStartRef.current = null;
      setHoldProgress(0);
      return;
    }

    if (hint.state === 'pure') {
      const now = performance.now();
      if (hint.cents !== null) {
        noteCentsSamplesRef.current.push(hint.cents);
      }
      if (holdStartRef.current === null) {
        holdStartRef.current = now;
      }
      const elapsed = now - holdStartRef.current;
      const progress = Math.min(1, elapsed / settings.holdMs);
      setHoldProgress(progress);

      if (progress >= 1) {
        // Complete current note and advance!
        const samples = noteCentsSamplesRef.current;
        const avgCents =
          samples.length > 0
            ? Math.round(samples.reduce((a, b) => a + b, 0) / samples.length)
            : 0;
        const status = hadBadAttemptRef.current ? 'adjusted' : 'pure';

        const nextEvals = evaluationsRef.current.map((ev, idx) => {
          if (idx === currentIndex) {
            return {
              status,
              avgCents,
              lastCents: hint.cents !== null ? Math.round(hint.cents) : 0,
              attempts: ev.attempts + 1,
            } as NoteEvaluation;
          }
          if (idx === currentIndex + 1) {
            return { ...ev, status: 'active' } as NoteEvaluation;
          }
          return ev;
        });

        setEvaluations(nextEvals);
        holdStartRef.current = null;
        noteCentsSamplesRef.current = [];
        hadBadAttemptRef.current = false;
        setHoldProgress(0);

        if (settings.playClickDuringPractice) {
          scheduleMetronomeClick(getAudioContext().currentTime + 0.01, 2);
        }

        if (currentIndex + 1 >= piece.notes.length) {
          setIsFinished(true);
          setSimHolding(false);
          finalizePractice(nextEvals);
        } else {
          setCurrentIndex(currentIndex + 1);
        }
      }
      return;
    }

    // wrong-note -> reset hold timer
    holdStartRef.current = null;
    setHoldProgress(0);
  }, [
    effectiveFreq,
    hint,
    settings.validatorMode,
    settings.holdMs,
    settings.playClickDuringPractice,
    isFinished,
    isDemoPlaying,
    currentIndex,
    piece.notes.length,
    finalizePractice,
  ]);

  // Smooth polling for hold progress when a steady simulated/mic note is held
  useEffect(() => {
    if (settings.validatorMode !== 'wait' || isFinished || isDemoPlaying) return;
    if (hint.state !== 'pure') return;
    const id = window.setInterval(() => {
      if (holdStartRef.current === null) return;
      const elapsed = performance.now() - holdStartRef.current;
      const progress = Math.min(1, elapsed / settings.holdMs);
      setHoldProgress(progress);
      if (progress >= 1) {
        const idx = currentIndexRef.current;
        const samples = noteCentsSamplesRef.current;
        const avgCents =
          samples.length > 0
            ? Math.round(samples.reduce((a, b) => a + b, 0) / samples.length)
            : 0;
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
        noteCentsSamplesRef.current = [];
        hadBadAttemptRef.current = false;
        setHoldProgress(0);
        if (idx + 1 >= piece.notes.length) {
          setIsFinished(true);
          setSimHolding(false);
          finalizePractice(nextEvals);
        } else {
          setCurrentIndex(idx + 1);
        }
      }
    }, 45);
    return () => window.clearInterval(id);
  }, [hint.state, settings.validatorMode, settings.holdMs, isFinished, isDemoPlaying, piece.notes.length, finalizePractice]);

  // TEMPO (W tempie) play-along mode
  const startTempoSession = () => {
    stopDemo();
    resetPractice();
    setSessionActive(true);
    const ctx = getAudioContext();

    const stepNote = (idx: number) => {
      if (idx >= piece.notes.length) {
        setSessionActive(false);
        setIsFinished(true);
        finalizePractice(evaluationsRef.current);
        return;
      }

      setCurrentIndex(idx);
      setEvaluations((prev) =>
        prev.map((ev, i) => (i === idx ? { ...ev, status: 'active' } : ev))
      );

      const note = piece.notes[idx];
      const beats = DURATION_BEATS[note.duration];
      const durMs = (beats * 60000) / bpm;

      if (settings.playClickDuringPractice) {
        scheduleMetronomeClick(ctx.currentTime + 0.01, idx === 0 ? 2 : 1);
      }

      const samples: number[] = [];
      const sampleInterval = window.setInterval(() => {
        const freq = simEnabledRef.current && simHoldingRef.current
          ? midiToFreq(note.midi, settings.a4) * Math.pow(2, simCentsRef.current / 1200)
          : detectedFreqRef.current;
        if (freq && freq > 0) {
          const c = 1200 * Math.log2(freq / midiToFreq(note.midi, settings.a4));
          samples.push(c);
        }
      }, 60);

      tempoTimerRef.current = window.setTimeout(() => {
        window.clearInterval(sampleInterval);
        let status: NoteEvaluation['status'] = 'missed';
        let avgCents: number | null = null;
        if (samples.length > 0) {
          avgCents = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
          const absAvg = Math.abs(avgCents);
          if (absAvg <= settings.toleranceCents) status = 'pure';
          else if (absAvg <= settings.toleranceCents * 2) status = 'adjusted';
          else status = 'off';
        }
        setEvaluations((prev) => {
          const updated = prev.map((ev, i) =>
            i === idx ? { status, avgCents, lastCents: avgCents, attempts: ev.attempts + 1 } : ev
          );
          evaluationsRef.current = updated;
          return updated;
        });
        stepNote(idx + 1);
      }, durMs);
    };

    stepNote(0);
  };

  // Play reference melody (Odtwórz wzór)
  const toggleDemoPlayback = () => {
    if (isDemoPlaying) {
      stopDemo();
      return;
    }
    stopTempoSession();
    setIsFinished(false);
    setIsDemoPlaying(true);

    const playAt = (idx: number) => {
      if (idx >= piece.notes.length) {
        setIsDemoPlaying(false);
        return;
      }
      setCurrentIndex(idx);
      const note = piece.notes[idx];
      const beats = DURATION_BEATS[note.duration];
      const durSec = (beats * 60) / bpm;
      playReferenceTone(midiToFreq(note.midi, settings.a4), Math.max(0.22, durSec * 0.92), 0.22);
      demoTimerRef.current = window.setTimeout(() => {
        playAt(idx + 1);
      }, durSec * 1000);
    };

    playAt(currentIndex >= piece.notes.length - 1 ? 0 : currentIndex);
  };

  const handleSelectNote = (idx: number) => {
    stopDemo();
    setIsFinished(false);
    setCurrentIndex(idx);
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

  // Summary metrics
  const summary = useMemo(() => {
    const pureCount = evaluations.filter((e) => e.status === 'pure').length;
    const adjustedCount = evaluations.filter((e) => e.status === 'adjusted').length;
    const offCount = evaluations.filter((e) => e.status === 'off' || e.status === 'missed').length;
    const total = evaluations.length;
    const accuracy = Math.round(((pureCount + adjustedCount * 0.65) / total) * 100);
    const centsVals = evaluations.map((e) => e.avgCents).filter((v): v is number => v !== null);
    const avgAbsCents =
      centsVals.length > 0
        ? Math.round(centsVals.reduce((a, b) => a + Math.abs(b), 0) / centsVals.length)
        : 0;

    // Group worst notes
    const problemMap = new Map<number, { count: number; centsSum: number; string: ViolinStringName; finger: number }>();
    evaluations.forEach((ev, idx) => {
      if ((ev.status === 'adjusted' || ev.status === 'off') && ev.avgCents !== null) {
        const note = piece.notes[idx];
        const fing = getViolinFingering(note.midi, note.string, note.finger);
        const cur = problemMap.get(note.midi) ?? {
          count: 0,
          centsSum: 0,
          string: fing.string,
          finger: fing.finger,
        };
        cur.count += 1;
        cur.centsSum += ev.avgCents;
        problemMap.set(note.midi, cur);
      }
    });

    const problems = Array.from(problemMap.entries())
      .map(([midi, data]) => ({
        midi,
        name: formatNoteName(midi, settings.notation, preferFlats, true),
        avgCents: Math.round(data.centsSum / data.count),
        string: data.string,
        finger: data.finger,
      }))
      .sort((a, b) => Math.abs(b.avgCents) - Math.abs(a.avgCents))
      .slice(0, 4);

    return { pureCount, adjustedCount, offCount, total, accuracy, avgAbsCents, problems };
  }, [evaluations, piece.notes, settings.notation, preferFlats]);

  const nextPiece = useMemo(() => {
    const idx = allPieces.findIndex((p) => p.id === piece.id);
    return allPieces[(idx + 1) % allPieces.length];
  }, [allPieces, piece.id]);

  // Cents bar visual math (-50..+50)
  const markerPct = hint.cents !== null ? Math.max(0, Math.min(100, 50 + (hint.cents / 50) * 50)) : 50;
  const tolWidthPct = (settings.toleranceCents / 50) * 100;

  return (
    <div className="space-y-5">
      {/* Header row with piece selector & action buttons */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#8fa0b5] mb-1">
            <span>{piece.composer}</span>
            <span aria-hidden="true">·</span>
            <span>{getKeyDisplayLabel(piece.keySignature, settings.notation)}</span>
            <span aria-hidden="true">·</span>
            <span>{piece.timeSignature.num}/{piece.timeSignature.den}</span>
            <span aria-hidden="true">·</span>
            <span>{piece.notes.length} nut</span>
            {practiceRecord && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#a4e01a] font-mono tabular-nums">
                  Rekord: {practiceRecord.bestAccuracy}%
                </span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-[#f1f5f9]">
              {piece.title}
            </h1>
            <select
              aria-label="Wybierz gamę lub utwór"
              value={piece.id}
              onChange={(e) => {
                const found = allPieces.find((p) => p.id === e.target.value);
                if (found) onSelectPiece(found);
              }}
              className="bg-[#141923] border border-[#293345] rounded-lg px-3 py-1.5 text-sm text-[#f1f5f9] hover:border-[#38465e] cursor-pointer"
            >
              {allPieces.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Action controls */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleDemoPlayback}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isDemoPlaying
                ? 'bg-[#ff5e57] border-[#ff5e57] text-white'
                : 'bg-[#1c2330] border-[#293345] text-[#f1f5f9] hover:bg-[#242d3d]'
            }`}
          >
            {isDemoPlaying ? <Square className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            {isDemoPlaying ? 'Stop wzoru' : 'Odtwórz wzór'}
          </button>

          <button
            type="button"
            onClick={() => playReferenceTone(midiToFreq(targetNote.midi, settings.a4), 1.3, 0.22)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#f1f5f9] hover:bg-[#242d3d] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Volume2 className="w-4 h-4 text-[#6b9be0]" />
            Dźwięk nuty
          </button>

          <button
            type="button"
            onClick={handleToggleDrone}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              droneOn
                ? 'bg-[#a4e01a] border-[#a4e01a] text-[#0d1f05]'
                : 'bg-[#1c2330] border-[#293345] text-[#8fa0b5] hover:text-[#f1f5f9]'
            }`}
          >
            {droneOn ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            Burdon
          </button>

          <button
            type="button"
            onClick={() => resetPractice()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#8fa0b5] hover:text-[#f1f5f9] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Zacznij od początku"
          >
            <RotateCcw className="w-4 h-4" />
            Od nowa
          </button>
        </div>
      </div>

      {/* Sheet music toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#141923] border border-[#293345] rounded-xl px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center gap-1 p-0.5 bg-[#0b0e14] rounded-lg border border-[#293345]">
            <button
              type="button"
              onClick={() => {
                stopTempoSession();
                onUpdateSettings({ validatorMode: 'wait' });
              }}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer ${
                settings.validatorMode === 'wait'
                  ? 'bg-[#6b9be0] text-[#06142b]'
                  : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
              }`}
            >
              Krok po kroku
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ validatorMode: 'tempo' })}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer ${
                settings.validatorMode === 'tempo'
                  ? 'bg-[#6b9be0] text-[#06142b]'
                  : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
              }`}
            >
              W tempie
            </button>
          </div>

          <span className="text-[#8fa0b5] font-mono tabular-nums">
            Nuta {Math.min(currentIndex + 1, piece.notes.length)} / {piece.notes.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="inline-flex items-center gap-1.5 text-[#cbd5e1] cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={settings.showFingerings}
              onChange={(e) => onUpdateSettings({ showFingerings: e.target.checked })}
              className="accent-[#6b9be0]"
            />
            Palcowanie
          </label>
          <label className="inline-flex items-center gap-1.5 text-[#cbd5e1] cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={settings.showNoteNames}
              onChange={(e) => onUpdateSettings({ showNoteNames: e.target.checked })}
              className="accent-[#6b9be0]"
            />
            Nazwy nut
          </label>
          <button
            type="button"
            onClick={() => onUpdateSettings({ lightStaff: !settings.lightStaff })}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#1c2330] border border-[#293345] text-[#cbd5e1] hover:text-white cursor-pointer whitespace-nowrap"
            aria-label="Przełącz kolor pięciolinii"
          >
            {settings.lightStaff ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            {settings.lightStaff ? 'Ciemna pięciolinia' : 'Jasna pięciolinia'}
          </button>
        </div>
      </div>

      {/* Interactive SVG Sheet Music */}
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
        onSelectNote={handleSelectNote}
      />

      {/* Finish Summary Banner */}
      {isFinished && (
        <div className="bg-[#141923] border border-[#a4e01a]/60 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-[#a4e01a]">
                ✓ Ukończono: {piece.title}
              </h2>
              <p className="text-sm text-[#8fa0b5] mt-1">
                Świetna robota! Oto podsumowanie intonacji dla tego podejścia.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => resetPractice()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#f1f5f9] hover:bg-[#242d3d] cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Powtórz
              </button>
              <button
                type="button"
                onClick={() => onSelectPiece(nextPiece)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#a4e01a] text-[#0d1f05] hover:brightness-110 cursor-pointer"
              >
                Następny utwór
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t border-[#293345]">
            <div>
              <div className="text-xs text-[#8fa0b5]">Dokładność</div>
              <div className="text-3xl font-semibold font-mono tabular-nums text-[#a4e01a] mt-1">
                {summary.accuracy}%
              </div>
            </div>
            <div>
              <div className="text-xs text-[#8fa0b5]">Czyste nuty</div>
              <div className="text-3xl font-semibold font-mono tabular-nums text-[#f1f5f9] mt-1">
                {summary.pureCount}/{summary.total}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#8fa0b5]">Poprawione</div>
              <div className="text-3xl font-semibold font-mono tabular-nums text-[#f0c04a] mt-1">
                {summary.adjustedCount}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#8fa0b5]">Śr. odchylenie</div>
              <div className="text-3xl font-semibold font-mono tabular-nums text-[#6b9be0] mt-1">
                ±{summary.avgAbsCents}¢
              </div>
            </div>
          </div>

          {summary.problems.length > 0 && (
            <div className="pt-3 border-t border-[#293345]">
              <h3 className="text-sm font-semibold text-[#f1f5f9] mb-2">
                Nuty do poćwiczenia
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
                {summary.problems.map((p) => (
                  <div
                    key={p.midi}
                    className="flex items-center justify-between bg-[#0b0e14] border border-[#293345] rounded-lg px-3.5 py-2.5"
                  >
                    <div>
                      <span className="font-mono font-semibold text-[#f1f5f9]">{p.name}</span>
                      <span className="text-[#8fa0b5] text-xs ml-2">
                        struna {p.string}, {p.finger === 0 ? 'pusta' : `${p.finger}. palec`}
                      </span>
                    </div>
                    <span className="text-xs font-medium text-[#f0c04a]">
                      {p.avgCents < 0 ? `↑ wyżej (${p.avgCents}¢)` : `↓ niżej (+${p.avgCents}¢)`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Lower 2-column educational sandbox: Validator feedback + Fingerboard */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Live Validator Stage */}
        <div className="lg:col-span-8 flex flex-col gap-5">
          <div className="bg-[#141923] border border-[#293345] rounded-xl p-6 flex-1 flex flex-col justify-between gap-6">
            {/* Directional Finger Hint Callout */}
            <div
              className={`rounded-xl p-5 border flex items-center justify-between gap-4 transition-colors ${
                hint.state === 'pure'
                  ? 'bg-[#a4e01a]/12 border-[#a4e01a]'
                  : hint.state === 'flat' || hint.state === 'sharp'
                  ? 'bg-[#f0c04a]/10 border-[#f0c04a]/70'
                  : hint.state === 'wrong-note'
                  ? 'bg-[#ff5e57]/12 border-[#ff5e57]/70'
                  : 'bg-[#0b0e14] border-[#293345]'
              }`}
              aria-live="polite"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div
                  className={`w-14 h-14 rounded-xl flex items-center justify-center shrink-0 font-bold ${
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
                    <Check className="w-8 h-8 stroke-[3]" />
                  ) : hint.direction === 'up' ? (
                    <ArrowUp className="w-8 h-8 stroke-[2.5]" />
                  ) : hint.direction === 'down' ? (
                    <ArrowDown className="w-8 h-8 stroke-[2.5]" />
                  ) : (
                    <span className="font-mono text-2xl">{targetFing.finger}</span>
                  )}
                </div>
                <div className="min-w-0">
                  <div
                    className={`text-xl sm:text-2xl font-semibold tracking-tight ${
                      hint.state === 'pure'
                        ? 'text-[#a4e01a]'
                        : hint.state === 'flat' || hint.state === 'sharp'
                        ? 'text-[#f0c04a]'
                        : hint.state === 'wrong-note'
                        ? 'text-[#ff5e57]'
                        : 'text-[#f1f5f9]'
                    }`}
                  >
                    {hint.headline}
                  </div>
                  <p className="text-sm text-[#cbd5e1] mt-1">{hint.detail}</p>
                </div>
              </div>

              <div className="text-right shrink-0">
                <div className="text-xs text-[#8fa0b5]">Docelowa nuta</div>
                <div className="text-3xl font-semibold font-mono tabular-nums text-[#f1f5f9]">
                  {formatNoteName(targetNote.midi, settings.notation, preferFlats, true)}
                </div>
                <div className="text-xs font-mono tabular-nums text-[#6b9be0]">
                  {hint.cents !== null
                    ? `${hint.cents > 0 ? '+' : ''}${Math.round(hint.cents)}¢`
                    : `${midiToFreq(targetNote.midi, settings.a4).toFixed(1)} Hz`}
                </div>
              </div>
            </div>

            {/* Precision Horizontal Intonation Bar */}
            <div className="space-y-2">
              <div className="flex justify-between text-xs font-mono text-[#8fa0b5]">
                <span>−50¢ (palec wyżej ↑)</span>
                <span className="text-[#a4e01a]">czysto ±{settings.toleranceCents}¢</span>
                <span>+50¢ (palec niżej ↓)</span>
              </div>
              <div className="relative h-7 rounded-lg bg-[#0b0e14] border border-[#293345] overflow-hidden">
                {/* Tolerance zone */}
                <div
                  className="absolute top-0 h-full left-1/2 -translate-x-1/2 bg-[#a4e01a]/15 border-x border-[#a4e01a]/50"
                  style={{ width: `${tolWidthPct}%` }}
                />
                {/* Center line */}
                <div className="absolute left-1/2 top-0 h-full w-px bg-[#a4e01a]/80" />
                {/* Live marker */}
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

              {/* Hold-to-advance bar (in Wait mode) */}
              {settings.validatorMode === 'wait' && !isFinished && (
                <div className="flex items-center gap-3 pt-1">
                  <span className="text-xs text-[#8fa0b5] whitespace-nowrap">
                    Utrzymanie nuty
                  </span>
                  <div className="flex-1 h-2 bg-[#0b0e14] rounded-full overflow-hidden border border-[#293345]">
                    <div
                      className="h-full bg-[#a4e01a] transition-all duration-75"
                      style={{ width: `${Math.round(holdProgress * 100)}%` }}
                    />
                  </div>
                  <span className="text-xs font-mono tabular-nums text-[#8fa0b5] w-10 text-right">
                    {Math.round(holdProgress * 100)}%
                  </span>
                </div>
              )}
            </div>

            {/* Tempo mode Start/Stop CTA or Microphone prompt */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#293345]">
              <div className="flex flex-wrap items-center gap-2">
                {settings.validatorMode === 'tempo' && (
                  <button
                    type="button"
                    onClick={sessionActive ? stopTempoSession : startTempoSession}
                    className={`inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl transition cursor-pointer ${
                      sessionActive
                        ? 'bg-[#ff5e57] text-white'
                        : 'bg-[#a4e01a] text-[#0d1f05]'
                    }`}
                  >
                    {sessionActive ? <Square className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                    {sessionActive ? 'Zatrzymaj walidację' : 'Start w tempie'}
                  </button>
                )}

                {!micActive && !simEnabled && (
                  <button
                    type="button"
                    onClick={onToggleMic}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl bg-[#a4e01a] text-[#0d1f05] hover:brightness-110 transition cursor-pointer"
                  >
                    Włącz mikrofon
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setSimEnabled((v) => !v);
                    setSimHolding(false);
                    setSimCents(0);
                  }}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition cursor-pointer ${
                    simEnabled
                      ? 'bg-[#6b9be0]/20 border-[#6b9be0] text-[#6b9be0]'
                      : 'bg-[#1c2330] border-[#293345] text-[#8fa0b5] hover:text-[#f1f5f9]'
                  }`}
                >
                  <Sliders className="w-3.5 h-3.5" />
                  {simEnabled ? 'Ukryj symulator palca' : 'Test bez mikrofonu'}
                </button>
              </div>

              <span className="text-xs text-[#8fa0b5] max-w-md">
                {piece.tips}
              </span>
            </div>

            {/* Transparent Simulator Panel (when no mic is available) */}
            {simEnabled && (
              <div className="bg-[#0b0e14] border border-[#293345] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#cbd5e1]">
                    Symulator intonacji palca — przesuń suwak, aby zobaczyć podpowiedzi
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[#6b9be0]">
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
                  aria-label="Odchylenie symulowanego palca w centach"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSimCents(-28);
                      setSimHolding(true);
                      playReferenceTone(midiToFreq(targetNote.midi, settings.a4) * Math.pow(2, -28 / 1200), 0.7, 0.16);
                    }}
                    className="px-3 py-1.5 text-xs rounded-lg bg-[#1c2330] border border-[#293345] text-[#f0c04a] hover:bg-[#242d3d] cursor-pointer"
                  >
                    Za nisko (−28¢)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSimCents(0);
                      setSimHolding(true);
                      playReferenceTone(midiToFreq(targetNote.midi, settings.a4), 0.8, 0.18);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#a4e01a] text-[#0d1f05] hover:brightness-110 cursor-pointer"
                  >
                    Czysto (0¢)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSimCents(26);
                      setSimHolding(true);
                      playReferenceTone(midiToFreq(targetNote.midi, settings.a4) * Math.pow(2, 26 / 1200), 0.7, 0.16);
                    }}
                    className="px-3 py-1.5 text-xs rounded-lg bg-[#1c2330] border border-[#293345] text-[#ff5e57] hover:bg-[#242d3d] cursor-pointer"
                  >
                    Za wysoko (+26¢)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSimHolding(false)}
                    className="px-3 py-1.5 text-xs rounded-lg text-[#8fa0b5] hover:text-[#f1f5f9] ml-auto cursor-pointer"
                  >
                    Puść dźwięk
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Validator Settings Strip */}
          <div className="bg-[#141923] border border-[#293345] rounded-xl px-5 py-4 grid grid-cols-1 sm:grid-cols-4 gap-4 items-center">
            <div>
              <span className="block text-xs text-[#8fa0b5] mb-1.5">Tolerancja</span>
              <div className="flex gap-1 p-0.5 bg-[#0b0e14] rounded-lg border border-[#293345]">
                {([25, 15, 8] as const).map((tol) => (
                  <button
                    key={tol}
                    type="button"
                    onClick={() => onUpdateSettings({ toleranceCents: tol })}
                    className={`flex-1 py-1 text-xs font-mono rounded-md cursor-pointer ${
                      settings.toleranceCents === tol
                        ? 'bg-[#6b9be0] text-[#06142b] font-semibold'
                        : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
                    }`}
                  >
                    ±{tol}¢
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-xs text-[#8fa0b5] mb-1.5">Czas trzymania</span>
              <div className="flex gap-1 p-0.5 bg-[#0b0e14] rounded-lg border border-[#293345]">
                {([200, 350, 550] as const).map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    onClick={() => onUpdateSettings({ holdMs: ms })}
                    className={`flex-1 py-1 text-xs font-mono rounded-md cursor-pointer ${
                      settings.holdMs === ms
                        ? 'bg-[#6b9be0] text-[#06142b] font-semibold'
                        : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
                    }`}
                  >
                    {(ms / 1000).toFixed(2)}s
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-[#8fa0b5] mb-1.5">
                <span>Tempo</span>
                <span className="font-mono tabular-nums text-[#f1f5f9]">{bpm} BPM</span>
              </div>
              <input
                type="range"
                min={40}
                max={160}
                value={bpm}
                onChange={(e) => setBpm(Number(e.target.value))}
                className="w-full studio-range"
                aria-label="Tempo utworu"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs text-[#cbd5e1] cursor-pointer sm:justify-end">
              <input
                type="checkbox"
                checked={settings.playClickDuringPractice}
                onChange={(e) =>
                  onUpdateSettings({ playClickDuringPractice: e.target.checked })
                }
                className="accent-[#a4e01a] w-4 h-4"
              />
              Klik przy przejściu
            </label>
          </div>
        </div>

        {/* Right: Interactive Violin Fingerboard */}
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
