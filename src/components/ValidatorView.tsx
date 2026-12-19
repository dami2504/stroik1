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
  Printer,
  Repeat,
  AudioLines,
  Pause,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { useVoiceCommands, VoiceCommand } from '../hooks/useVoiceCommands';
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
  FingerBiasStat,
  NoteEvaluation,
  Piece,
  PracticeRecord,
  PracticeSession,
  ProblemNoteStat,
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
  onSaveSession?: (session: PracticeSession) => void;
  practiceRecord?: PracticeRecord;
}

function createInitialEvaluations(count: number, activeIdx = 0): NoteEvaluation[] {
  return Array.from({ length: count }, (_, idx) => ({
    status: idx === activeIdx ? 'active' : 'pending',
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
  onSaveSession,
  practiceRecord,
}) => {
  const [bpm, setBpm] = useState(piece.defaultBpm);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [evaluations, setEvaluations] = useState<NoteEvaluation[]>(() =>
    createInitialEvaluations(piece.notes.length)
  );
  const [isFinished, setIsFinished] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isWaitingForNote, setIsWaitingForNote] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [isDemoPlaying, setIsDemoPlaying] = useState(false);
  const [countInValue, setCountInValue] = useState<number | null>(null);
  const [droneOn, setDroneOn] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const [useCountIn, setUseCountIn] = useState(true);
  const [showOptions, setShowOptions] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  );

  // Practice / Loop state (slowly drill a selected phrase or hard notes)
  const [showPractice, setShowPractice] = useState(false);
  const [practiceEnabled, setPracticeEnabled] = useState(false);
  const [rangeStart, setRangeStart] = useState(0);
  const [rangeEnd, setRangeEnd] = useState(Math.min(7, piece.notes.length - 1));
  const [loopEnabled, setLoopEnabled] = useState(true);

  // Voice commands ("reset", "od nowa", "jeszcze raz", "start", "stop")
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceToast, setVoiceToast] = useState<string | null>(null);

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

  const practiceEnabledRef = useRef(practiceEnabled);
  practiceEnabledRef.current = practiceEnabled;
  const rangeStartRef = useRef(rangeStart);
  rangeStartRef.current = rangeStart;
  const rangeEndRef = useRef(rangeEnd);
  rangeEndRef.current = rangeEnd;
  const loopEnabledRef = useRef(loopEnabled);
  loopEnabledRef.current = loopEnabled;
  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;
  const jumpTargetRef = useRef<{ idx: number; beat: number } | null>(null);

  const flashSyncNotice = useCallback((msg: string) => {
    setSyncNotice(msg);
    window.setTimeout(() => setSyncNotice((cur) => (cur === msg ? null : cur)), 2400);
  }, []);

  const stopContinuousLoop = useCallback(() => {
    if (tempoRafRef.current) {
      cancelAnimationFrame(tempoRafRef.current);
      tempoRafRef.current = 0;
    }
    demoModeRef.current = false;
    jumpTargetRef.current = null;
    isPausedRef.current = false;
    setSessionActive(false);
    setIsPaused(false);
    setIsWaitingForNote(false);
    setIsDemoPlaying(false);
    setCountInValue(null);
    stopReferenceTone();
  }, []);

  const resetPractice = useCallback(
    (newPiece?: Piece, overrideStartIdx?: number) => {
      stopContinuousLoop();
      const target = newPiece ?? piece;
      const startIdx =
        overrideStartIdx !== undefined
          ? Math.max(0, Math.min(overrideStartIdx, target.notes.length - 1))
          : !newPiece && practiceEnabledRef.current
          ? Math.max(0, Math.min(rangeStartRef.current, target.notes.length - 1))
          : 0;
      setCurrentIndex(startIdx);
      let startBeat = 0;
      for (let i = 0; i < startIdx; i++) {
        startBeat += DURATION_BEATS[target.notes[i].duration];
      }
      playheadBeatRef.current = startBeat;
      setEvaluations(createInitialEvaluations(target.notes.length, startIdx));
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
    setPracticeEnabled(false);
    setRangeStart(0);
    setRangeEnd(Math.min(7, piece.notes.length - 1));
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
      const offCount = finalEvals.filter((e) => e.status === 'off').length;
      const missedCount = finalEvals.filter((e) => e.status === 'missed').length;
      const accuracy = Math.round(((pureCount + adjustedCount * 0.65) / finalEvals.length) * 100);
      const validCents = finalEvals
        .map((e) => e.avgCents)
        .filter((v): v is number => v !== null);
      const avgCents =
        validCents.length > 0
          ? Math.round(validCents.reduce((a, b) => a + Math.abs(b), 0) / validCents.length)
          : 0;
      const nowIso = new Date().toISOString();

      onSaveRecord({
        pieceId: piece.id,
        bestAccuracy: accuracy,
        lastAccuracy: accuracy,
        lastAvgCents: avgCents,
        attempts: 1,
        lastPracticedAt: nowIso,
      });

      if (onSaveSession) {
        const fingerStats: Record<string, FingerBiasStat> = {};
        const stringStats: Partial<Record<ViolinStringName, FingerBiasStat>> = {};
        const problemMap = new Map<string, { midi: number; string: ViolinStringName; finger: number; sumCents: number; count: number }>();

        finalEvals.forEach((ev, idx) => {
          const note = piece.notes[idx];
          if (!note || ev.avgCents === null) return;
          const fing = getViolinFingering(note.midi, note.string, note.finger);
          const fKey = String(fing.finger);
          const prevF = fingerStats[fKey] ?? { sumCents: 0, sumAbsCents: 0, count: 0 };
          fingerStats[fKey] = {
            sumCents: prevF.sumCents + ev.avgCents,
            sumAbsCents: prevF.sumAbsCents + Math.abs(ev.avgCents),
            count: prevF.count + 1,
          };
          const prevS = stringStats[fing.string] ?? { sumCents: 0, sumAbsCents: 0, count: 0 };
          stringStats[fing.string] = {
            sumCents: prevS.sumCents + ev.avgCents,
            sumAbsCents: prevS.sumAbsCents + Math.abs(ev.avgCents),
            count: prevS.count + 1,
          };
          if (ev.status === 'adjusted' || ev.status === 'off') {
            const pk = `${note.midi}-${fing.string}-${fing.finger}`;
            const curP = problemMap.get(pk) ?? {
              midi: note.midi,
              string: fing.string,
              finger: fing.finger,
              sumCents: 0,
              count: 0,
            };
            curP.sumCents += ev.avgCents;
            curP.count += 1;
            problemMap.set(pk, curP);
          }
        });

        const problemNotes: ProblemNoteStat[] = Array.from(problemMap.values())
          .map((p) => ({
            midi: p.midi,
            string: p.string,
            finger: p.finger,
            avgCents: Math.round(p.sumCents / p.count),
            count: p.count,
          }))
          .sort((a, b) => Math.abs(b.avgCents) - Math.abs(a.avgCents))
          .slice(0, 8);

        onSaveSession({
          id: `ses-${Date.now()}`,
          timestamp: nowIso,
          pieceId: piece.id,
          pieceTitle: piece.title,
          category: piece.category,
          accuracy,
          avgAbsCents: avgCents,
          pureCount,
          adjustedCount,
          offCount,
          missedCount,
          totalNotes: finalEvals.length,
          fingerStats,
          stringStats,
          problemNotes,
        });
      }
    },
    [onSaveRecord, onSaveSession, piece]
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

      const effStart = practiceEnabledRef.current
        ? Math.max(0, Math.min(rangeStartRef.current, piece.notes.length - 1))
        : 0;
      const effEnd = practiceEnabledRef.current
        ? Math.max(effStart, Math.min(rangeEndRef.current, piece.notes.length - 1))
        : piece.notes.length - 1;

      if (idx + 1 > effEnd) {
        if (practiceEnabledRef.current && loopEnabledRef.current) {
          // Loop seamlessly back to start of practiced fragment
          setCurrentIndex(effStart);
          playheadBeatRef.current = noteTimeline.notes[effStart]?.start ?? 0;
          setEvaluations((prev) =>
            prev.map((ev, i) =>
              i >= effStart && i <= effEnd
                ? { status: i === effStart ? 'active' : 'pending', avgCents: null, lastCents: null, attempts: 0 }
                : ev
            )
          );
          return;
        }
        setIsFinished(true);
        setSimHolding(false);
        finalizePractice(nextEvals);
      } else {
        const nextIdx = idx + 1;
        setCurrentIndex(nextIdx);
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

  const findBarStartIndex = useCallback(
    (fromIdx: number): number => {
      const effStart = practiceEnabledRef.current
        ? Math.max(0, Math.min(rangeStartRef.current, piece.notes.length - 1))
        : 0;
      const beatsPerBar = (piece.timeSignature.num * 4) / piece.timeSignature.den;
      const curBeat = noteTimeline.notes[Math.max(0, Math.min(fromIdx, piece.notes.length - 1))]?.start ?? 0;
      let targetBarBeat = Math.floor(curBeat / beatsPerBar) * beatsPerBar;
      // If already near the start of the current bar, step back to the previous bar
      if (curBeat - targetBarBeat < 0.2 && targetBarBeat >= beatsPerBar) {
        targetBarBeat -= beatsPerBar;
      }
      targetBarBeat = Math.max(noteTimeline.notes[effStart]?.start ?? 0, targetBarBeat);
      for (let i = effStart; i < piece.notes.length; i++) {
        if (noteTimeline.notes[i].start >= targetBarBeat - 0.05) {
          return i;
        }
      }
      return effStart;
    },
    [piece.notes.length, piece.timeSignature, noteTimeline.notes]
  );

  // Smooth continuous scrolling engine with optional Elastic Tempo & Smart Re-Sync!
  const startSmoothRun = useCallback(
    (isDemo: boolean, startFromIndex?: number) => {
      stopContinuousLoop();
      const effStart =
        !isDemo && practiceEnabledRef.current
          ? Math.max(0, Math.min(rangeStartRef.current, piece.notes.length - 1))
          : 0;
      const effEnd =
        !isDemo && practiceEnabledRef.current
          ? Math.max(effStart, Math.min(rangeEndRef.current, piece.notes.length - 1))
          : piece.notes.length - 1;

      const clampedStart =
        !isDemo && startFromIndex !== undefined
          ? Math.max(effStart, Math.min(startFromIndex, effEnd))
          : effStart;
      const resumingMidPiece = clampedStart > effStart;

      const baseEvals = resumingMidPiece
        ? evaluationsRef.current
        : createInitialEvaluations(piece.notes.length);
      const freshEvals = baseEvals.map((ev, i) => {
        if (i >= clampedStart) {
          return {
            status: (i === clampedStart ? 'active' : 'pending') as NoteEvaluation['status'],
            avgCents: null,
            lastCents: null,
            attempts: 0,
          };
        }
        return ev;
      });
      setEvaluations(freshEvals);
      evaluationsRef.current = freshEvals;
      setIsFinished(false);
      savedForRunRef.current = false;
      setCurrentIndex(clampedStart);
      currentIndexRef.current = clampedStart;
      setIsPaused(false);
      isPausedRef.current = false;
      setIsWaitingForNote(false);

      const ctx = getAudioContext();
      const beatsPerBar = (piece.timeSignature.num * 4) / piece.timeSignature.den;
      const rangeStartBeat = noteTimeline.notes[effStart]?.start ?? 0;
      const initialNoteBeat = noteTimeline.notes[clampedStart]?.start ?? rangeStartBeat;
      const rangeEndBeat = noteTimeline.notes[effEnd]?.end ?? noteTimeline.totalBeats;
      const countInBeats = !isDemo && useCountIn ? Math.min(beatsPerBar, resumingMidPiece ? 2 : beatsPerBar) : 0;
      let runStartTargetBeat = initialNoteBeat;
      let beatPos = runStartTargetBeat - countInBeats;
      let lastFrameTime = performance.now();
      playheadBeatRef.current = beatPos;

      demoModeRef.current = isDemo;
      if (isDemo) setIsDemoPlaying(true);
      else setSessionActive(true);

      let lastClickBeat = Math.floor(beatPos) - 1;
      let activeIdx = -1;
      let perNoteSamples: number[] = [];
      let lastCountShown: number | null = null;
      let waitingLocal = false;
      let wrongHoldMs = 0;
      let earlyNextMs = 0;
      let candidateIdx: number | null = null;
      let candidateHoldMs = 0;

      const setWaitingState = (next: boolean) => {
        if (waitingLocal !== next) {
          waitingLocal = next;
          setIsWaitingForNote(next);
        }
      };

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
        const dtSec = Math.min(0.1, Math.max(0, (now - lastFrameTime) / 1000));
        lastFrameTime = now;

        // Handle instant "Takt wstecz" jump during an active run
        if (jumpTargetRef.current) {
          const jt = jumpTargetRef.current;
          jumpTargetRef.current = null;
          runStartTargetBeat = Math.min(runStartTargetBeat, jt.beat);
          beatPos = jt.beat;
          playheadBeatRef.current = beatPos;
          lastClickBeat = Math.floor(beatPos) - 1;
          activeIdx = jt.idx;
          perNoteSamples = [];
          wrongHoldMs = 0;
          earlyNextMs = 0;
          candidateIdx = null;
          candidateHoldMs = 0;
          setWaitingState(false);
          currentIndexRef.current = jt.idx;
          setCurrentIndex(jt.idx);
          const cleared = evaluationsRef.current.map((ev, i) =>
            i >= jt.idx && i <= effEnd
              ? {
                  status: (i === jt.idx ? 'active' : 'pending') as NoteEvaluation['status'],
                  avgCents: null,
                  lastCents: null,
                  attempts: 0,
                }
              : ev
          );
          evaluationsRef.current = cleared;
          setEvaluations(cleared);
          tempoRafRef.current = requestAnimationFrame(frame);
          return;
        }

        if (isPausedRef.current) {
          tempoRafRef.current = requestAnimationFrame(frame);
          return;
        }

        const elasticOn = !isDemo && settingsRef.current.elasticTempo;
        const inPlayRegion = beatPos >= runStartTargetBeat && beatPos < rangeEndBeat;
        let advanceBeat = true;

        // Gather live pitch before deciding whether to pause / advance / re-sync
        if (!isDemo && inPlayRegion && activeIdx >= effStart && activeIdx <= effEnd) {
          const curNote = piece.notes[activeIdx];
          const curTimeline = noteTimeline.notes[activeIdx];
          const targetFreq = midiToFreq(curNote.midi, settingsRef.current.a4);
          const freq =
            simEnabledRef.current && simHoldingRef.current
              ? targetFreq * Math.pow(2, simCentsRef.current / 1200)
              : detectedFreqRef.current;

          const curCents = freq && freq > 0 ? 1200 * Math.log2(freq / targetFreq) : null;
          const matchingCurrent = curCents !== null && Math.abs(curCents) <= 65;

          if (curCents !== null && Math.abs(curCents) <= 220) {
            perNoteSamples.push(curCents);
          }

          if (elasticOn) {
            if (matchingCurrent) {
              wrongHoldMs = 0;
              earlyNextMs = 0;
              candidateIdx = null;
              candidateHoldMs = 0;
              if (waitingLocal) {
                setWaitingState(false);
              }
            } else {
              // If player plays the NEXT note early after holding at least 45% of the current note, follow them!
              const nextIdx = activeIdx + 1;
              if (
                freq &&
                freq > 0 &&
                nextIdx <= effEnd &&
                piece.notes[nextIdx].midi !== curNote.midi &&
                (beatPos >= curTimeline.start + curTimeline.beats * 0.45 || waitingLocal)
              ) {
                const nextFreq = midiToFreq(piece.notes[nextIdx].midi, settingsRef.current.a4);
                const nextCents = 1200 * Math.log2(freq / nextFreq);
                if (Math.abs(nextCents) <= 42) {
                  earlyNextMs += dtSec * 1000;
                } else {
                  earlyNextMs = 0;
                }
              } else {
                earlyNextMs = 0;
              }

              if (earlyNextMs >= 100) {
                finalizeNoteAt(activeIdx);
                activeIdx = nextIdx;
                beatPos = noteTimeline.notes[nextIdx].start;
                perNoteSamples = [];
                wrongHoldMs = 0;
                earlyNextMs = 0;
                candidateIdx = null;
                candidateHoldMs = 0;
                setWaitingState(false);
                currentIndexRef.current = nextIdx;
                setCurrentIndex(nextIdx);
                advanceBeat = false;
              } else {
                // Track sustained wrong note for smart re-sync
                if (freq && freq > 0 && !matchingCurrent) {
                  wrongHoldMs += dtSec * 1000;
                } else if (!waitingLocal) {
                  wrongHoldMs = Math.max(0, wrongHoldMs - dtSec * 500);
                }

                // Auto-wait smoothly right at the end of a note if it hasn't been played yet
                const hasValidSample = perNoteSamples.some((c) => Math.abs(c) <= 65);
                if (!hasValidSample && beatPos >= curTimeline.end - 0.05) {
                  beatPos = curTimeline.end - 0.05;
                  advanceBeat = false;
                  setWaitingState(true);
                }

                // Smart catch-up / re-sync if lost (waiting or playing a different note stably)
                if (freq && freq > 0 && (waitingLocal || wrongHoldMs > 450)) {
                  const candidates = [
                    activeIdx + 1,
                    activeIdx + 2,
                    activeIdx + 3,
                    activeIdx - 1,
                    activeIdx - 2,
                  ].filter(
                    (ci) =>
                      ci >= effStart &&
                      ci <= effEnd &&
                      ci !== activeIdx &&
                      piece.notes[ci].midi !== curNote.midi
                  );
                  let matchedCand: number | null = null;
                  for (const ci of candidates) {
                    const cf = midiToFreq(piece.notes[ci].midi, settingsRef.current.a4);
                    const cc = 1200 * Math.log2(freq / cf);
                    if (Math.abs(cc) <= 35) {
                      matchedCand = ci;
                      break;
                    }
                  }
                  if (matchedCand !== null) {
                    if (candidateIdx === matchedCand) {
                      candidateHoldMs += dtSec * 1000;
                    } else {
                      candidateIdx = matchedCand;
                      candidateHoldMs = 0;
                    }
                    if (candidateHoldMs >= 260) {
                      if (waitingLocal) finalizeNoteAt(activeIdx);
                      activeIdx = matchedCand;
                      beatPos = noteTimeline.notes[matchedCand].start;
                      perNoteSamples = [];
                      wrongHoldMs = 0;
                      candidateIdx = null;
                      candidateHoldMs = 0;
                      setWaitingState(false);
                      currentIndexRef.current = matchedCand;
                      setCurrentIndex(matchedCand);
                      const updated = evaluationsRef.current.map((ev, i) =>
                        i === matchedCand ? { ...ev, status: 'active' as NoteEvaluation['status'] } : ev
                      );
                      evaluationsRef.current = updated;
                      setEvaluations(updated);
                      flashSyncNotice(`↺ Dostrojono do nuty ${matchedCand + 1}`);
                      advanceBeat = false;
                    }
                  } else {
                    candidateIdx = null;
                    candidateHoldMs = 0;
                  }
                }
              }
            }
          }
        }

        if (advanceBeat) {
          beatPos += dtSec * (bpmRef.current / 60);
        }
        playheadBeatRef.current = beatPos;

        // Metronome click on every integer beat (only while advancing!)
        const intBeat = Math.floor(beatPos);
        if (advanceBeat && !waitingLocal && intBeat > lastClickBeat && beatPos < rangeEndBeat) {
          lastClickBeat = intBeat;
          const isCountIn = intBeat < runStartTargetBeat;
          if (isCountIn || (!isDemo && settingsRef.current.playClickDuringPractice)) {
            const isDownbeat = ((intBeat % beatsPerBar) + beatsPerBar) % beatsPerBar === 0;
            scheduleMetronomeClick(ctx.currentTime + 0.005, isDownbeat ? 2 : 0);
          }
        }

        // Count-in indicator (4, 3, 2, 1)
        if (beatPos < runStartTargetBeat) {
          const val = Math.ceil(runStartTargetBeat - beatPos);
          if (val !== lastCountShown) {
            lastCountShown = val;
            setCountInValue(val);
          }
        } else if (lastCountShown !== null) {
          lastCountShown = null;
          setCountInValue(null);
        }

        // Find active note under the playhead
        if (beatPos >= runStartTargetBeat && beatPos < rangeEndBeat) {
          let foundIdx = effEnd;
          for (let i = effStart; i <= effEnd; i++) {
            const nt = noteTimeline.notes[i];
            if (beatPos >= nt.start && beatPos < nt.end) {
              foundIdx = i;
              break;
            }
          }

          if (foundIdx !== activeIdx) {
            if (!isDemo && activeIdx >= effStart && activeIdx < foundIdx) {
              finalizeNoteAt(activeIdx);
            }
            activeIdx = foundIdx;
            perNoteSamples = [];
            wrongHoldMs = 0;
            earlyNextMs = 0;
            setWaitingState(false);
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
        }

        // End of piece or Practice loop range
        if (beatPos >= rangeEndBeat) {
          if (!isDemo && activeIdx >= effStart) {
            finalizeNoteAt(activeIdx);
          }

          if (!isDemo && practiceEnabledRef.current && loopEnabledRef.current) {
            runStartTargetBeat = rangeStartBeat;
            beatPos = rangeStartBeat - (useCountIn ? Math.min(beatsPerBar, 2) : 0);
            lastClickBeat = Math.floor(beatPos) - 1;
            activeIdx = -1;
            perNoteSamples = [];
            wrongHoldMs = 0;
            earlyNextMs = 0;
            setWaitingState(false);
            setCurrentIndex(effStart);
            currentIndexRef.current = effStart;
            const cleared = evaluationsRef.current.map((ev, i) =>
              i >= effStart && i <= effEnd
                ? { status: (i === effStart ? 'active' : 'pending') as NoteEvaluation['status'], avgCents: null, lastCents: null, attempts: 0 }
                : ev
            );
            evaluationsRef.current = cleared;
            setEvaluations(cleared);
            tempoRafRef.current = requestAnimationFrame(frame);
            return;
          }

          playheadBeatRef.current = noteTimeline.notes[effEnd]?.start ?? noteTimeline.totalBeats - 0.5;
          setSessionActive(false);
          setIsPaused(false);
          setIsWaitingForNote(false);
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
    [piece, noteTimeline, useCountIn, stopContinuousLoop, finalizePractice, flashSyncNotice]
  );

  const handleJumpBarBack = useCallback(() => {
    const targetIdx = findBarStartIndex(currentIndexRef.current);
    const targetBeat = noteTimeline.notes[targetIdx]?.start ?? 0;
    if (sessionActiveRef.current) {
      jumpTargetRef.current = { idx: targetIdx, beat: targetBeat };
      flashSyncNotice(`↺ Cofnięto do nuty ${targetIdx + 1}`);
    } else {
      setIsFinished(false);
      setCurrentIndex(targetIdx);
      playheadBeatRef.current = targetBeat;
      setEvaluations((prev) =>
        prev.map((ev, i) =>
          i === targetIdx
            ? { ...ev, status: 'active' }
            : ev.status === 'active'
            ? { ...ev, status: 'pending' }
            : ev
        )
      );
      flashSyncNotice(`↺ Takt od nuty ${targetIdx + 1}`);
    }
  }, [findBarStartIndex, noteTimeline.notes, flashSyncNotice]);

  const handleSkipNote = useCallback(() => {
    const effEnd = practiceEnabledRef.current
      ? Math.max(rangeStartRef.current, Math.min(rangeEndRef.current, piece.notes.length - 1))
      : piece.notes.length - 1;
    const nextIdx = Math.min(effEnd, currentIndexRef.current + 1);
    if (nextIdx === currentIndexRef.current) return;
    holdStartRef.current = null;
    noteCentsSamplesRef.current = [];
    hadBadAttemptRef.current = false;
    setHoldProgress(0);
    setCurrentIndex(nextIdx);
    playheadBeatRef.current = noteTimeline.notes[nextIdx]?.start ?? 0;
    setEvaluations((prev) =>
      prev.map((ev, i) => {
        if (i === nextIdx) return { ...ev, status: 'active' };
        if (i === currentIndexRef.current && ev.status === 'active') return { ...ev, status: 'pending' };
        return ev;
      })
    );
  }, [piece.notes.length, noteTimeline.notes]);

  // Voice commands handler ("reset" / "od nowa" / "jeszcze raz" / "start" / "stop")
  const sessionActiveRef = useRef(sessionActive);
  sessionActiveRef.current = sessionActive;
  const flashVoiceToast = useCallback((msg: string) => {
    setVoiceToast(msg);
    window.setTimeout(() => setVoiceToast((cur) => (cur === msg ? null : cur)), 2000);
  }, []);

  const handleVoiceCommand = useCallback(
    (cmd: VoiceCommand) => {
      if (cmd === 'reset') {
        flashVoiceToast('↺ Głosowo: od nowa!');
        if (sessionActiveRef.current || settingsRef.current.validatorMode === 'tempo') {
          startSmoothRun(false);
        } else {
          resetPractice();
        }
      } else if (cmd === 'start') {
        flashVoiceToast('▶ Głosowo: start!');
        startSmoothRun(false);
      } else if (cmd === 'stop') {
        flashVoiceToast('■ Głosowo: stop');
        stopContinuousLoop();
      }
    },
    [flashVoiceToast, startSmoothRun, resetPractice, stopContinuousLoop]
  );

  const voice = useVoiceCommands(voiceEnabled, handleVoiceCommand);

  const handlePracticeHardNotes = () => {
    // Pick the first problem note and frame a slow 65% loop around it
    const badIndices: number[] = [];
    evaluations.forEach((ev, idx) => {
      if (ev.status === 'adjusted' || ev.status === 'off' || ev.status === 'missed') {
        badIndices.push(idx);
      }
    });
    const first = badIndices.length > 0 ? badIndices[0] : 0;
    const last = badIndices.length > 0 ? badIndices[Math.min(badIndices.length - 1, 3)] : Math.min(3, piece.notes.length - 1);
    const s = Math.max(0, first - 1);
    const e = Math.min(piece.notes.length - 1, Math.max(last + 1, s + 2));
    setPracticeEnabled(true);
    setShowPractice(true);
    setRangeStart(s);
    setRangeEnd(e);
    setLoopEnabled(true);
    setBpm(Math.max(30, Math.round(piece.defaultBpm * 0.65)));
    resetPractice(undefined, s);
  };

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
    <div>
      <div className="no-print space-y-3 sm:space-y-4">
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
            onClick={() => setShowPractice((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
              practiceEnabled || showPractice
                ? 'bg-[#6b9be0]/20 border-[#6b9be0] text-[#6b9be0]'
                : 'bg-[#1c2330] border-[#293345] text-[#cbd5e1] hover:text-white'
            }`}
            title="Powolne ćwiczenie wybranego fragmentu w pętli"
          >
            <Repeat className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Ćwicz</span>
          </button>

          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
              voiceEnabled && voice.listening
                ? 'bg-[#a4e01a]/20 border-[#a4e01a] text-[#a4e01a]'
                : 'bg-[#1c2330] border-[#293345] text-[#cbd5e1] hover:text-white'
            }`}
            title="Komendy głosowe: powiedz „reset”, „od nowa” lub „stop”"
          >
            <AudioLines className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Głos</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="p-2 rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] hover:text-white cursor-pointer"
            aria-label="Drukuj nuty"
            title="Drukuj nuty (A4 / AirPrint)"
          >
            <Printer className="w-4 h-4" />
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

      {/* Voice command status & feedback toast */}
      {(voiceToast || (voiceEnabled && (voice.error || voice.listening))) && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#141923] border border-[#293345] rounded-lg px-3 py-1.5 text-xs">
          {voiceToast ? (
            <span className="font-semibold text-[#a4e01a]">{voiceToast}</span>
          ) : voice.error ? (
            <span className="text-[#f0c04a]">{voice.error}</span>
          ) : (
            <span className="text-[#8fa0b5]">
              Słucham komend głosowych — powiedz <strong className="text-[#f1f5f9]">„reset”</strong> lub <strong className="text-[#f1f5f9]">„od nowa”</strong>
              {voice.lastHeard ? ` (usłyszano: ${voice.lastHeard})` : ''}
            </span>
          )}
          <button
            type="button"
            onClick={() => setVoiceEnabled(false)}
            className="text-[#8fa0b5] hover:text-white cursor-pointer"
          >
            Wyłącz głos
          </button>
        </div>
      )}

      {/* Practice / Slow Loop Panel */}
      {showPractice && (
        <div className="bg-[#141923] border border-[#6b9be0]/50 rounded-xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-sm font-medium text-[#f1f5f9] cursor-pointer">
              <input
                type="checkbox"
                checked={practiceEnabled}
                onChange={(e) => {
                  const on = e.target.checked;
                  setPracticeEnabled(on);
                  if (on) {
                    setCurrentIndex(rangeStart);
                    playheadBeatRef.current = noteTimeline.notes[rangeStart]?.start ?? 0;
                  }
                }}
                className="accent-[#a4e01a] w-4 h-4"
              />
              Tryb Practice — ćwicz wybrany fragment
            </label>

            <label className="inline-flex items-center gap-1.5 text-xs text-[#cbd5e1] cursor-pointer">
              <input
                type="checkbox"
                checked={loopEnabled}
                onChange={(e) => setLoopEnabled(e.target.checked)}
                className="accent-[#6b9be0]"
              />
              Powtarzaj w pętli
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs items-end">
            <label className="flex flex-col gap-1 text-[#8fa0b5]">
              <span>Od nuty</span>
              <select
                value={rangeStart}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setRangeStart(v);
                  if (v > rangeEnd) setRangeEnd(v);
                  setPracticeEnabled(true);
                  setCurrentIndex(v);
                  playheadBeatRef.current = noteTimeline.notes[v]?.start ?? 0;
                }}
                className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2.5 py-1.5 text-xs text-[#f1f5f9]"
              >
                {piece.notes.map((n, idx) => (
                  <option key={idx} value={idx}>
                    {idx + 1}. {formatNoteName(n.midi, settings.notation, preferFlats, true)}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-[#8fa0b5]">
              <span>Do nuty</span>
              <select
                value={rangeEnd}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setRangeEnd(Math.max(rangeStart, v));
                  setPracticeEnabled(true);
                }}
                className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2.5 py-1.5 text-xs text-[#f1f5f9]"
              >
                {piece.notes.map((n, idx) => (
                  <option key={idx} value={idx} disabled={idx < rangeStart}>
                    {idx + 1}. {formatNoteName(n.midi, settings.notation, preferFlats, true)}
                  </option>
                ))}
              </select>
            </label>

            <div className="col-span-2 flex flex-col gap-1">
              <span className="text-[#8fa0b5]">Prędkość ćwiczenia ({bpm} BPM)</span>
              <div className="flex gap-1 p-0.5 bg-[#0b0e14] rounded-lg border border-[#293345]">
                {[0.5, 0.65, 0.8, 1].map((mult) => {
                  const targetBpm = Math.max(30, Math.round(piece.defaultBpm * mult));
                  const isMatch = Math.abs(bpm - targetBpm) <= 1;
                  return (
                    <button
                      key={mult}
                      type="button"
                      onClick={() => setBpm(targetBpm)}
                      className={`flex-1 py-1.5 rounded-md font-mono cursor-pointer ${
                        isMatch
                          ? 'bg-[#a4e01a] text-[#0d1f05] font-semibold'
                          : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
                      }`}
                    >
                      {Math.round(mult * 100)}%
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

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
          isWaiting={isPaused || isWaitingForNote}
          rangeStart={practiceEnabled ? rangeStart : undefined}
          rangeEnd={practiceEnabled ? rangeEnd : undefined}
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
          rangeStart={practiceEnabled ? rangeStart : undefined}
          rangeEnd={practiceEnabled ? rangeEnd : undefined}
          onSelectNote={handleSelectNote}
        />
      )}

      {/* Mode & Action Strip directly under the staff */}
      {!isFinished && (
        <div className="bg-[#141923] border border-[#293345] rounded-xl px-3 py-2 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-0.5 p-0.5 bg-[#0b0e14] rounded-lg border border-[#293345]">
                <button
                  type="button"
                  onClick={() => {
                    stopContinuousLoop();
                    onUpdateSettings({ validatorMode: 'wait' });
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition cursor-pointer whitespace-nowrap ${
                    settings.validatorMode === 'wait' && !sessionActive
                      ? 'bg-[#a4e01a] text-[#0d1f05] font-semibold'
                      : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
                  }`}
                >
                  Krok po kroku
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ validatorMode: 'tempo' })}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition cursor-pointer whitespace-nowrap ${
                    settings.validatorMode === 'tempo' || sessionActive
                      ? 'bg-[#6b9be0] text-[#06142b] font-semibold'
                      : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
                  }`}
                >
                  W tempie
                </button>
              </div>

              {settings.validatorMode === 'tempo' || sessionActive ? (
                sessionActive ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setIsPaused((p) => {
                          const next = !p;
                          isPausedRef.current = next;
                          return next;
                        });
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition cursor-pointer whitespace-nowrap ${
                        isPaused
                          ? 'bg-[#a4e01a] text-[#0d1f05]'
                          : 'bg-[#1c2330] border border-[#293345] text-[#f1f5f9]'
                      }`}
                    >
                      {isPaused ? (
                        <Play className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Pause className="w-3.5 h-3.5" />
                      )}
                      {isPaused ? 'Wznów' : 'Pauza'}
                    </button>
                    <button
                      type="button"
                      onClick={handleJumpBarBack}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] hover:text-white cursor-pointer whitespace-nowrap"
                      title="Wróć na początek taktu"
                    >
                      <SkipBack className="w-3.5 h-3.5" />
                      Takt
                    </button>
                    <button
                      type="button"
                      onClick={stopContinuousLoop}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#ff5e57] text-white cursor-pointer whitespace-nowrap"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      Stop
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        startSmoothRun(
                          false,
                          currentIndex > (practiceEnabled ? rangeStart : 0) ? currentIndex : undefined
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs sm:text-sm font-semibold rounded-lg bg-[#a4e01a] text-[#0d1f05] hover:brightness-110 transition cursor-pointer whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      {currentIndex > (practiceEnabled ? rangeStart : 0)
                        ? `Start od ${currentIndex + 1}`
                        : 'Start'}
                    </button>
                    {currentIndex > (practiceEnabled ? rangeStart : 0) && (
                      <button
                        type="button"
                        onClick={() => startSmoothRun(false, practiceEnabled ? rangeStart : 0)}
                        className="px-2.5 py-1.5 text-xs rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] hover:text-white cursor-pointer whitespace-nowrap"
                      >
                        Od początku
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleJumpBarBack}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] hover:text-white cursor-pointer whitespace-nowrap"
                      title="Cofnij na początek taktu"
                    >
                      <SkipBack className="w-3.5 h-3.5" />
                      Takt
                    </button>
                  </>
                )
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleJumpBarBack}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] hover:text-white cursor-pointer whitespace-nowrap"
                    title="Cofnij na początek taktu"
                  >
                    <SkipBack className="w-3.5 h-3.5" />
                    Takt
                  </button>
                  <button
                    type="button"
                    onClick={handleSkipNote}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] hover:text-white cursor-pointer whitespace-nowrap"
                    title="Pomiń bieżącą nutę"
                  >
                    Pomiń
                    <SkipForward className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs">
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

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1 border-t border-[#293345]/60">
            {syncNotice ? (
              <span className="font-medium text-[#6b9be0]">{syncNotice}</span>
            ) : isWaitingForNote ? (
              <span className="font-medium text-[#f0c04a]">
                Czekam na Twój dźwięk — zagraj nutę lub kolejną, żeby płynnie wrócić na tor.
              </span>
            ) : isPaused ? (
              <span className="text-[#f0c04a]">Pauza — naciśnij „Wznów”, gdy będziesz gotowy.</span>
            ) : settings.validatorMode === 'tempo' ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#cbd5e1]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.elasticTempo}
                    onChange={(e) => onUpdateSettings({ elasticTempo: e.target.checked })}
                    className="accent-[#a4e01a]"
                  />
                  Elastyczne tempo (czeka i dostraja się, gdy się zgubisz)
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useCountIn}
                    onChange={(e) => setUseCountIn(e.target.checked)}
                    className="accent-[#6b9be0]"
                  />
                  Odliczanie
                </label>
              </div>
            ) : (
              <span className="text-[#8fa0b5]">
                Wskaźnik czeka na Ciebie — możesz też kliknąć dowolną nutę, żeby zacząć od niej.
              </span>
            )}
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
                onClick={handlePracticeHardNotes}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#6b9be0]/20 border border-[#6b9be0] text-[#6b9be0] cursor-pointer"
              >
                <Repeat className="w-3.5 h-3.5" />
                Ćwicz trudne nuty
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ compactStaff: false })}
                className="px-3 py-2 text-xs font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] cursor-pointer"
              >
                Całe nuty
              </button>
              <button
                type="button"
                onClick={() =>
                  settings.validatorMode === 'tempo' ? startSmoothRun(false) : resetPractice()
                }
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
                    checked={settings.elasticTempo}
                    onChange={(e) => onUpdateSettings({ elasticTempo: e.target.checked })}
                    className="accent-[#a4e01a]"
                  />
                  Elastyczne tempo
                </label>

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

      {/* Hidden on screen, pure black-and-white A4 printable sheet music */}
      <div id="printable-score" aria-hidden="true">
        <div style={{ borderBottom: '1.5px solid #000', paddingBottom: '8px', marginBottom: '14px' }}>
          <h1 style={{ fontSize: '22pt', fontWeight: 700, margin: 0, color: '#000' }}>{piece.title}</h1>
          <div style={{ fontSize: '10.5pt', color: '#333', marginTop: '4px' }}>
            {piece.composer} · Tonacja: {getKeyDisplayLabel(piece.keySignature, settings.notation)} · Metrum: {piece.timeSignature.num}/{piece.timeSignature.den} · Tempo: {piece.defaultBpm} BPM
          </div>
        </div>
        <SheetMusic
          piece={piece}
          currentIndex={-1}
          evaluations={[]}
          liveCents={null}
          liveDetectedMidi={null}
          isFinished={true}
          showFingerings={settings.showFingerings}
          showNoteNames={settings.showNoteNames}
          notation={settings.notation}
          lightStaff={true}
          printMode={true}
        />
        {piece.tips && (
          <p style={{ fontSize: '9.5pt', color: '#333', marginTop: '14px', borderTop: '1px solid #999', paddingTop: '8px' }}>
            <strong>Wskazówka:</strong> {piece.tips}
          </p>
        )}
      </div>
    </div>
  );
};
