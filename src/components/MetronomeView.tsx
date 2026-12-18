import React, { useEffect, useRef, useState } from 'react';
import { Play, Square, Hand } from 'lucide-react';
import { getAudioContext, scheduleMetronomeClick, setAudioSessionMode } from '../audio/engine';
import { getTempoName } from '../music/theory';

const SIGS = [
  { label: '2/4', beats: 2, midAccents: [] as number[] },
  { label: '3/4', beats: 3, midAccents: [] as number[] },
  { label: '4/4', beats: 4, midAccents: [2] },
  { label: '6/8', beats: 6, midAccents: [3] },
];

export const MetronomeView: React.FC = () => {
  const [bpm, setBpm] = useState(80);
  const [sigIdx, setSigIdx] = useState(2); // 4/4
  const [running, setRunning] = useState(false);
  const [activeBeat, setActiveBeat] = useState<number | null>(null);
  const [barCount, setBarCount] = useState(0);

  // Gradual acceleration (Stopniowe przyspieszanie)
  const [accOn, setAccOn] = useState(false);
  const [accStep, setAccStep] = useState(4);
  const [accBars, setAccBars] = useState(4);
  const [accMax, setAccMax] = useState(120);

  const stateRef = useRef({
    bpm: 80,
    sigIdx: 2,
    running: false,
    nextTime: 0,
    beat: 0,
    bar: 0,
    accOn: false,
    accStep: 4,
    accBars: 4,
    accMax: 120,
    queue: [] as Array<{ t: number; b: number; bar: number }>,
  });
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number>(0);
  const tapRef = useRef<number[]>([]);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    stateRef.current.bpm = bpm;
  }, [bpm]);

  useEffect(() => {
    stateRef.current.sigIdx = sigIdx;
    stateRef.current.beat = 0;
  }, [sigIdx]);

  useEffect(() => {
    stateRef.current.accOn = accOn;
    stateRef.current.accStep = accStep;
    stateRef.current.accBars = accBars;
    stateRef.current.accMax = accMax;
  }, [accOn, accStep, accBars, accMax]);

  const stop = () => {
    stateRef.current.running = false;
    setRunning(false);
    setActiveBeat(null);
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    setAudioSessionMode('auto');
    try {
      wakeLockRef.current?.release();
      wakeLockRef.current = null;
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    return () => stop();
  }, []);

  const schedule = () => {
    const ctx = getAudioContext();
    const st = stateRef.current;
    while (st.nextTime < ctx.currentTime + 0.12) {
      const sig = SIGS[st.sigIdx];
      const level: 0 | 1 | 2 =
        st.beat === 0 ? 2 : sig.midAccents.includes(st.beat) ? 1 : 0;
      scheduleMetronomeClick(st.nextTime, level);
      st.queue.push({ t: st.nextTime, b: st.beat, bar: st.bar });

      st.nextTime += 60 / st.bpm;
      st.beat++;
      if (st.beat >= sig.beats) {
        st.beat = 0;
        st.bar++;
        if (st.accOn && st.accBars > 0 && st.bar % st.accBars === 0 && st.bpm < st.accMax) {
          const nextBpm = Math.min(st.accMax, st.bpm + Math.max(1, st.accStep));
          st.bpm = nextBpm;
          setBpm(nextBpm);
        }
      }
    }
  };

  const visualLoop = () => {
    if (!stateRef.current.running) return;
    const ctx = getAudioContext();
    const now = ctx.currentTime;
    const q = stateRef.current.queue;
    while (q.length && q[0].t <= now) {
      const e = q.shift()!;
      setActiveBeat(e.b);
      setBarCount(e.bar + 1);
    }
    rafRef.current = requestAnimationFrame(visualLoop);
  };

  const start = () => {
    const ctx = getAudioContext();
    setAudioSessionMode('playback');
    try {
      navigator.wakeLock?.request('screen').then((wl) => {
        wakeLockRef.current = wl;
      }).catch(() => {});
    } catch {
      // ignore
    }
    stateRef.current.running = true;
    stateRef.current.beat = 0;
    stateRef.current.bar = 0;
    stateRef.current.queue = [];
    stateRef.current.nextTime = ctx.currentTime + 0.08;
    setRunning(true);
    setBarCount(1);
    schedule();
    timerRef.current = window.setInterval(schedule, 25);
    visualLoop();
  };

  const clampBpm = (val: number) => setBpm(Math.max(30, Math.min(240, Math.round(val))));

  const handleTap = () => {
    const now = Date.now();
    if (tapRef.current.length && now - tapRef.current[tapRef.current.length - 1] > 2000) {
      tapRef.current = [];
    }
    tapRef.current.push(now);
    if (tapRef.current.length > 6) tapRef.current.shift();
    if (tapRef.current.length >= 2) {
      const span = tapRef.current[tapRef.current.length - 1] - tapRef.current[0];
      clampBpm(60000 / (span / (tapRef.current.length - 1)));
    }
  };

  const currentSig = SIGS[sigIdx];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#f1f5f9]">Metronom</h1>
        <p className="text-sm text-[#8fa0b5] mt-1">
          Precyzyjny impuls audio z metrum, wystukiwaniem tempa i stopniowym przyspieszaniem.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Main Tempo Stage */}
        <div className="lg:col-span-7 bg-[#141923] border border-[#293345] rounded-xl p-6 sm:p-8 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-base font-medium text-[#6b9be0]">{getTempoName(bpm)}</span>
            <span className="text-xs font-mono tabular-nums text-[#8fa0b5]">
              {running ? `Takt ${barCount}` : `Metrum ${currentSig.label}`}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4 my-8">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => clampBpm(bpm - 5)}
                className="w-11 h-11 rounded-lg bg-[#1c2330] border border-[#293345] text-sm font-mono text-[#8fa0b5] hover:text-[#f1f5f9] hover:bg-[#242d3d] transition cursor-pointer"
                aria-label="Zmniejsz tempo o 5 BPM"
              >
                −5
              </button>
              <button
                type="button"
                onClick={() => clampBpm(bpm - 1)}
                className="w-14 h-14 rounded-xl bg-[#1c2330] border border-[#293345] text-3xl leading-none text-[#f1f5f9] hover:bg-[#242d3d] transition cursor-pointer"
                aria-label="Wolniej o 1 BPM"
              >
                −
              </button>
            </div>

            <div className="text-center">
              <div className="text-7xl sm:text-8xl font-semibold tracking-tight leading-none font-mono tabular-nums text-[#f1f5f9]">
                {bpm}
              </div>
              <div className="text-xs text-[#8fa0b5] mt-2 font-mono">BPM</div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => clampBpm(bpm + 1)}
                className="w-14 h-14 rounded-xl bg-[#1c2330] border border-[#293345] text-3xl leading-none text-[#f1f5f9] hover:bg-[#242d3d] transition cursor-pointer"
                aria-label="Szybciej o 1 BPM"
              >
                +
              </button>
              <button
                type="button"
                onClick={() => clampBpm(bpm + 5)}
                className="w-11 h-11 rounded-lg bg-[#1c2330] border border-[#293345] text-sm font-mono text-[#8fa0b5] hover:text-[#f1f5f9] hover:bg-[#242d3d] transition cursor-pointer"
                aria-label="Zwiększ tempo o 5 BPM"
              >
                +5
              </button>
            </div>
          </div>

          <input
            type="range"
            min={30}
            max={240}
            value={bpm}
            onChange={(e) => clampBpm(Number(e.target.value))}
            aria-label="Suwak tempa BPM"
            className="w-full studio-range mb-8"
          />

          {/* Beat indicators */}
          <div className="flex items-center justify-center gap-4 min-h-[42px]">
            {Array.from({ length: currentSig.beats }).map((_, idx) => {
              const isAccent = idx === 0;
              const isMid = currentSig.midAccents.includes(idx);
              const isOn = activeBeat === idx;
              return (
                <div
                  key={idx}
                  className={`rounded-full flex items-center justify-center font-mono text-xs font-semibold transition-transform duration-100 ${
                    isAccent ? 'w-11 h-11' : isMid ? 'w-9 h-9' : 'w-8 h-8'
                  } ${
                    isOn
                      ? isAccent
                        ? 'bg-[#a4e01a] text-[#0d1f05] scale-110'
                        : 'bg-[#6b9be0] text-[#06142b] scale-105'
                      : 'bg-[#1c2330] text-[#8fa0b5] border border-[#293345]'
                  }`}
                >
                  {idx + 1}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Controls & Gradual Acceleration */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          <div className="bg-[#141923] border border-[#293345] rounded-xl p-5 space-y-4">
            <div>
              <span className="block text-sm font-medium text-[#f1f5f9] mb-2">Metrum</span>
              <div className="grid grid-cols-4 gap-1.5 p-1 bg-[#0b0e14] rounded-lg border border-[#293345]">
                {SIGS.map((s, idx) => (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => setSigIdx(idx)}
                    className={`py-2.5 text-sm font-mono font-semibold rounded-md transition-colors cursor-pointer ${
                      sigIdx === idx
                        ? 'bg-[#6b9be0] text-[#06142b]'
                        : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={running ? stop : start}
              className={`w-full py-4 rounded-xl text-base font-semibold inline-flex items-center justify-center gap-2 transition cursor-pointer ${
                running
                  ? 'bg-[#ff5e57] text-white hover:brightness-110'
                  : 'bg-[#a4e01a] text-[#0d1f05] hover:brightness-110'
              }`}
            >
              {running ? <Square className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
              {running ? 'Zatrzymaj metronom' : 'Start'}
            </button>

            <button
              type="button"
              onClick={handleTap}
              className="w-full py-3 rounded-xl text-sm font-medium bg-[#1c2330] border border-[#293345] text-[#f1f5f9] hover:bg-[#242d3d] inline-flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <Hand className="w-4 h-4 text-[#6b9be0]" />
              Wystukaj tempo
            </button>
          </div>

          <div className="bg-[#141923] border border-[#293345] rounded-xl p-5 flex-1">
            <label className="flex items-center gap-3 text-sm font-medium text-[#f1f5f9] cursor-pointer">
              <input
                type="checkbox"
                checked={accOn}
                onChange={(e) => setAccOn(e.target.checked)}
                className="w-4 h-4 accent-[#a4e01a] rounded"
              />
              Stopniowe przyspieszanie
            </label>

            <div className="grid grid-cols-3 gap-3 mt-4">
              <label className="text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                <span>o (BPM)</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={accStep}
                  onChange={(e) => setAccStep(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                  className="bg-[#0b0e14] border border-[#293345] rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-[#f1f5f9] text-center"
                />
              </label>
              <label className="text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                <span>co (taktów)</span>
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={accBars}
                  onChange={(e) => setAccBars(Math.max(1, Math.min(32, Number(e.target.value) || 1)))}
                  className="bg-[#0b0e14] border border-[#293345] rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-[#f1f5f9] text-center"
                />
              </label>
              <label className="text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                <span>do (BPM)</span>
                <input
                  type="number"
                  min={40}
                  max={240}
                  value={accMax}
                  onChange={(e) => setAccMax(Math.max(40, Math.min(240, Number(e.target.value) || 120)))}
                  className="bg-[#0b0e14] border border-[#293345] rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-[#f1f5f9] text-center"
                />
              </label>
            </div>

            <p className="text-xs text-[#8fa0b5] mt-4 leading-relaxed">
              W metrum 6/8 tempo liczone jest w ósemkach. Jeśli nie słychać kliknięcia na telefonie, sprawdź przełącznik trybu cichego i głośność.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
