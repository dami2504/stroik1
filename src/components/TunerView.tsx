import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, VolumeX, Settings2 } from 'lucide-react';
import {
  VIOLIN_STRINGS,
  formatNoteName,
  midiToFreq,
  splitNoteName,
} from '../music/theory';
import { playReferenceTone, startDroneTone, stopDroneTone } from '../audio/engine';
import { AppSettings } from '../types';

interface TunerViewProps {
  detectedFreq: number | null;
  micActive: boolean;
  onToggleMic: () => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

const CX = 200;
const CY = 230;
const SPAN = 55;
const MAX_HISTORY = 120;

function polarPt(c: number, R: number): [number, number] {
  const a = ((c / 50) * SPAN * Math.PI) / 180;
  return [CX + Math.sin(a) * R, CY - Math.cos(a) * R];
}

export const TunerView: React.FC<TunerViewProps> = ({
  detectedFreq,
  micActive,
  onToggleMic,
  settings,
  onUpdateSettings,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<Array<number | null>>([]);
  const lastPushRef = useRef(0);
  const [droneIdx, setDroneIdx] = useState<number | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  // Stop drone when leaving tuner view
  useEffect(() => {
    return () => {
      stopDroneTone();
    };
  }, []);

  const analysis = useMemo(() => {
    if (!detectedFreq || detectedFreq <= 0) return null;

    if (settings.tunerMode === 'violin') {
      let bestIdx = 0;
      let bestCents = Infinity;
      VIOLIN_STRINGS.forEach((s, i) => {
        const tf = midiToFreq(s.midi, settings.a4);
        const c = 1200 * Math.log2(detectedFreq / tf);
        if (Math.abs(c) < Math.abs(bestCents)) {
          bestCents = c;
          bestIdx = i;
        }
      });
      const str = VIOLIN_STRINGS[bestIdx];
      return {
        letter: str.name,
        accidental: '',
        octave: str.octave,
        cents: bestCents,
        targetFreq: midiToFreq(str.midi, settings.a4),
        stringIdx: bestIdx,
        lowLabel: 'za nisko',
        highLabel: 'za wysoko',
      };
    }

    const midiFloat = 69 + 12 * Math.log2(detectedFreq / settings.a4);
    const midiInt = Math.round(midiFloat);
    const { letter, accidental, octave } = splitNoteName(midiInt, settings.notation, false);
    const stringIdx = VIOLIN_STRINGS.findIndex((s) => s.midi === midiInt);
    return {
      letter,
      accidental,
      octave,
      cents: (midiFloat - midiInt) * 100,
      targetFreq: midiToFreq(midiInt, settings.a4),
      stringIdx,
      lowLabel: formatNoteName(midiInt - 1, settings.notation, false, true),
      highLabel: formatNoteName(midiInt + 1, settings.notation, false, true),
    };
  }, [detectedFreq, settings.a4, settings.notation, settings.tunerMode]);

  // Draw intonation history graph
  const drawHistory = () => {
    const cv = canvasRef.current;
    if (!cv) return;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    const L = 38;
    const T = 10;
    const B = h - 10;
    const Y = (c: number) => T + ((40 - c) / 80) * (B - T);

    // ±10¢ target band
    g.fillStyle = 'rgba(107, 155, 224, 0.22)';
    g.fillRect(L, Y(10), w - L, Y(-10) - Y(10));

    g.lineWidth = 1;
    g.strokeStyle = '#293345';
    g.font = '11px "JetBrains Mono", monospace';
    g.textBaseline = 'middle';

    for (let c = -40; c <= 40; c += 10) {
      g.beginPath();
      g.moveTo(L, Y(c));
      g.lineTo(w, Y(c));
      g.stroke();
      g.fillStyle = Math.abs(c) <= 10 ? '#a4e01a' : '#8fa0b5';
      g.fillText(c > 0 ? `+${c}` : String(c), 4, Y(c));
    }

    for (let i = 0; i <= 16; i++) {
      const x = L + (i * (w - L)) / 16;
      g.beginPath();
      g.moveTo(x, T);
      g.lineTo(x, B);
      g.stroke();
    }

    const H = histRef.current;
    const step = (w - L) / (MAX_HISTORY - 1);
    let prev: { x: number; y: number; v: number } | null = null;
    g.lineWidth = 2.2;

    for (let j = 0; j < H.length; j++) {
      const v = H[j];
      const x = L + (j + MAX_HISTORY - H.length) * step;
      if (v === null) {
        prev = null;
        continue;
      }
      const clamped = Math.max(-40, Math.min(40, v));
      const y = Y(clamped);
      const color = Math.abs(v) <= 5 ? '#a4e01a' : Math.abs(v) <= 15 ? '#f0c04a' : '#ff5e57';
      g.strokeStyle = color;
      g.fillStyle = color;
      if (prev && Math.abs(prev.v - v) < 25) {
        g.beginPath();
        g.moveTo(prev.x, prev.y);
        g.lineTo(x, y);
        g.stroke();
      } else {
        g.fillRect(x - 1.5, y - 1.5, 3, 3);
      }
      prev = { x, y, v };
    }
  };

  useEffect(() => {
    const now = Date.now();
    if (now - lastPushRef.current >= 55) {
      lastPushRef.current = now;
      histRef.current.push(analysis ? analysis.cents : null);
      if (histRef.current.length > MAX_HISTORY) histRef.current.shift();
      drawHistory();
    }
  }, [analysis]);

  useEffect(() => {
    drawHistory();
    const onResize = () => drawHistory();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Precompute arc ticks
  const ticks = useMemo(() => {
    const arr: Array<{
      c: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      qx: number;
      qy: number;
      major: boolean;
      green: boolean;
    }> = [];
    for (let c = -50; c <= 50; c++) {
      const len = c % 10 === 0 ? 24 : c % 5 === 0 ? 18 : 11;
      const [x1, y1] = polarPt(c, 205);
      const [x2, y2] = polarPt(c, 205 - len);
      const [qx, qy] = polarPt(c, 220);
      arr.push({
        c,
        x1,
        y1,
        x2,
        y2,
        qx,
        qy,
        major: c % 10 === 0,
        green: Math.abs(c) <= 10,
      });
    }
    return arr;
  }, []);

  const wedgePath = useMemo(() => {
    const [ax, ay] = polarPt(-10, 195);
    const [bx, by] = polarPt(10, 195);
    return `M${CX} ${CY} L${ax} ${ay} A195 195 0 0 1 ${bx} ${by} Z`;
  }, []);

  const clampedCents = analysis ? Math.max(-50, Math.min(50, analysis.cents)) : 0;
  const absCents = analysis ? Math.abs(analysis.cents) : 999;
  const isPure = absCents <= 5;
  const needleColor = !analysis ? '#64748b' : isPure ? '#a4e01a' : absCents <= 15 ? '#f0c04a' : '#ff5e57';

  const handleToggleDrone = (idx: number) => {
    if (droneIdx === idx) {
      stopDroneTone();
      setDroneIdx(null);
    } else {
      startDroneTone(midiToFreq(VIOLIN_STRINGS[idx].midi, settings.a4));
      setDroneIdx(idx);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#f1f5f9]">
            Stroik skrzypcowy
          </h1>
          <p className="text-sm text-[#8fa0b5] mt-1">
            A4 = <span className="font-mono tabular-nums text-[#f1f5f9]">{settings.a4} Hz</span>
            <span className="mx-2" aria-hidden="true">·</span>
            Tryb: {settings.tunerMode === 'violin' ? 'Skrzypce (G, D, A, E)' : 'Chromatyczny'}
            <span className="mx-2" aria-hidden="true">·</span>
            Dokładny środek: ±5 centów
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowSettings((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-[#1c2330] text-[#f1f5f9] hover:bg-[#242d3d] border border-[#293345] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Settings2 className="w-4 h-4 text-[#6b9be0]" />
          Ustawienia
        </button>
      </div>

      {showSettings && (
        <div className="bg-[#141923] border border-[#293345] rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-6">
          <div>
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="tuner-a4" className="text-sm font-medium text-[#f1f5f9]">
                Kamerton A4
              </label>
              <output className="text-sm font-mono tabular-nums text-[#6b9be0]">
                {settings.a4} Hz
              </output>
            </div>
            <input
              id="tuner-a4"
              type="range"
              min={430}
              max={450}
              step={1}
              value={settings.a4}
              onChange={(e) => {
                const nextA4 = Number(e.target.value);
                onUpdateSettings({ a4: nextA4 });
                if (droneIdx !== null) {
                  startDroneTone(midiToFreq(VIOLIN_STRINGS[droneIdx].midi, nextA4));
                }
              }}
              className="w-full studio-range"
            />
            <div className="flex justify-between text-xs text-[#8fa0b5] font-mono mt-1">
              <span>430</span>
              <span>440</span>
              <span>450</span>
            </div>
          </div>

          <div>
            <span className="block text-sm font-medium text-[#f1f5f9] mb-2">Tryb stroika</span>
            <div className="flex gap-1 p-1 bg-[#0b0e14] rounded-lg border border-[#293345]">
              <button
                type="button"
                onClick={() => onUpdateSettings({ tunerMode: 'violin' })}
                className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  settings.tunerMode === 'violin'
                    ? 'bg-[#6b9be0] text-[#06142b]'
                    : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
                }`}
              >
                Skrzypce
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ tunerMode: 'chrom' })}
                className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  settings.tunerMode === 'chrom'
                    ? 'bg-[#6b9be0] text-[#06142b]'
                    : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
                }`}
              >
                Chromatyczny
              </button>
            </div>
          </div>

          <div>
            <span className="block text-sm font-medium text-[#f1f5f9] mb-2">Nazewnictwo nut</span>
            <div className="flex gap-1 p-1 bg-[#0b0e14] rounded-lg border border-[#293345]">
              <button
                type="button"
                onClick={() => onUpdateSettings({ notation: 'B' })}
                className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  settings.notation === 'B'
                    ? 'bg-[#6b9be0] text-[#06142b]'
                    : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
                }`}
              >
                A, B (międzynar.)
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ notation: 'H' })}
                className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  settings.notation === 'H'
                    ? 'bg-[#6b9be0] text-[#06142b]'
                    : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
                }`}
              >
                A, H (polskie)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* String selector row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {VIOLIN_STRINGS.map((str, idx) => {
          const freq = midiToFreq(str.midi, settings.a4);
          const isMatched = analysis?.stringIdx === idx;
          const isDrone = droneIdx === idx;
          return (
            <div
              key={str.name}
              className={`rounded-xl border transition-colors p-3 flex flex-col gap-2 ${
                isMatched
                  ? 'bg-[#1c2918] border-[#a4e01a]'
                  : 'bg-[#141923] border-[#293345] hover:border-[#38465e]'
              }`}
            >
              <button
                type="button"
                onClick={() => playReferenceTone(freq, 2.0, 0.22)}
                className="flex items-center justify-between w-full text-left cursor-pointer"
                aria-label={`Odtwórz dźwięk wzorcowy struny ${str.name}`}
              >
                <div>
                  <span
                    className={`text-3xl font-semibold leading-none ${
                      isMatched ? 'text-[#a4e01a]' : 'text-[#f1f5f9]'
                    }`}
                  >
                    {str.name}
                  </span>
                  <span className="text-sm text-[#8fa0b5] ml-1">{str.octave}</span>
                </div>
                <span className="text-xs font-mono tabular-nums text-[#8fa0b5]">
                  {freq.toFixed(1)} Hz
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleToggleDrone(idx)}
                className={`inline-flex items-center justify-center gap-1.5 w-full py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  isDrone
                    ? 'bg-[#a4e01a] text-[#0d1f05]'
                    : 'bg-[#1c2330] text-[#8fa0b5] hover:text-[#f1f5f9]'
                }`}
              >
                {isDrone ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                {isDrone ? 'Wyłącz burdon' : 'Burdon'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Main 2-column stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Arc gauge + note readout */}
        <div className="lg:col-span-7 bg-[#141923] border border-[#293345] rounded-xl overflow-hidden flex flex-col">
          <div className="relative px-4 pt-4">
            <svg
              viewBox="0 0 400 198"
              role="img"
              aria-label="Wskazówka odchylenia intonacji w centach"
              className="w-full h-auto block"
            >
              <path d={wedgePath} fill="rgba(164, 224, 26, 0.12)" />
              {ticks.map((t) => (
                <g key={t.c}>
                  <line
                    x1={t.x1}
                    y1={t.y1}
                    x2={t.x2}
                    y2={t.y2}
                    stroke={t.green ? '#a4e01a' : '#6b9be0'}
                    strokeWidth={t.major ? 2.5 : 1.3}
                    strokeOpacity={t.green ? 1 : 0.75}
                  />
                  {t.major && (
                    <text
                      x={t.qx}
                      y={t.qy}
                      textAnchor="middle"
                      fontSize="11"
                      fill={t.green ? '#a4e01a' : '#8fa0b5'}
                      style={{ fontFamily: 'var(--font-mono)' }}
                      transform={`rotate(${(t.c / 50) * SPAN} ${t.qx} ${t.qy})`}
                    >
                      {t.c > 0 ? `+${t.c}` : String(t.c)}
                    </text>
                  )}
                </g>
              ))}
              <g
                style={{
                  transformOrigin: `${CX}px ${CY}px`,
                  transform: `rotate(${(clampedCents / 50) * SPAN}deg)`,
                  transition: 'transform 0.12s linear',
                }}
              >
                <line
                  x1={CX}
                  y1={CY}
                  x2={CX}
                  y2={38}
                  stroke={needleColor}
                  strokeWidth={4.5}
                  strokeLinecap="round"
                />
              </g>
            </svg>

            <div className="flex items-center justify-between text-xs text-[#8fa0b5] font-mono px-2 pb-2">
              <span>{analysis?.lowLabel ?? '−50¢'}</span>
              <span
                className={`text-base font-semibold tabular-nums px-3 py-0.5 rounded-md border ${
                  !analysis
                    ? 'text-[#8fa0b5] border-[#293345] bg-[#1c2330]'
                    : isPure
                    ? 'text-[#a4e01a] border-[#a4e01a]/50 bg-[#a4e01a]/10'
                    : 'text-[#6b9be0] border-[#6b9be0]/40 bg-[#6b9be0]/10'
                }`}
              >
                {analysis ? `${analysis.cents > 0 ? '+' : ''}${Math.round(analysis.cents)}¢` : '–'}
              </span>
              <span>{analysis?.highLabel ?? '+50¢'}</span>
            </div>
          </div>

          {/* Center ±5¢ bar */}
          <div className="h-4 bg-[#0b0e14] relative border-y border-[#293345]">
            <div
              className={`absolute left-1/2 top-0 h-full w-1/3 -translate-x-1/2 transition-colors ${
                analysis && isPure ? 'bg-[#a4e01a]' : 'bg-[#293345]'
              }`}
            />
          </div>

          {/* Big Note Readout */}
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center min-h-[210px]">
            {!micActive ? (
              <div className="space-y-4">
                <p className="text-base text-[#8fa0b5]">
                  Włącz mikrofon, aby rozpocząć strojenie na żywo.
                </p>
                <button
                  type="button"
                  onClick={onToggleMic}
                  className="px-7 py-3.5 text-base font-semibold rounded-xl bg-[#a4e01a] text-[#0d1f05] hover:brightness-110 transition cursor-pointer"
                >
                  Włącz mikrofon
                </button>
              </div>
            ) : !analysis ? (
              <div>
                <p className="text-3xl font-medium text-[#8fa0b5]">Zagraj dźwięk</p>
                <p className="text-sm text-[#8fa0b5]/80 mt-2">
                  Pociągnij smyczkiem po strunie G, D, A lub E
                </p>
              </div>
            ) : (
              <div>
                <div className="flex items-start justify-center leading-none">
                  <span
                    className={`text-8xl sm:text-9xl font-medium tracking-tight ${
                      isPure ? 'text-[#a4e01a]' : 'text-[#f1f5f9]'
                    }`}
                  >
                    {analysis.letter}
                  </span>
                  {analysis.accidental && (
                    <span className="text-4xl text-[#6b9be0] mt-2 ml-0.5">
                      {analysis.accidental}
                    </span>
                  )}
                  <span className="text-3xl text-[#8fa0b5] self-end mb-3 ml-1 font-mono">
                    {analysis.octave}
                  </span>
                </div>
                <p className="text-sm font-mono tabular-nums text-[#8fa0b5] mt-2">
                  wykryto {detectedFreq?.toFixed(1)} Hz · wzorzec {analysis.targetFreq.toFixed(1)} Hz
                </p>
                <p
                  className="text-lg font-semibold mt-3"
                  style={{
                    color: isPure ? '#a4e01a' : absCents > 20 ? '#ff5e57' : '#f0c04a',
                  }}
                  aria-live="polite"
                >
                  {isPure
                    ? '✓ Czysto'
                    : analysis.cents < 0
                    ? '↑ Za nisko — dokręć strunę / mikrostroik'
                    : '↓ Za wysoko — poluzuj strunę / mikrostroik'}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Right: History Chart & Tuning Guide */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          <div className="bg-[#141923] border border-[#293345] rounded-xl p-5 flex-1 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-[#f1f5f9]">Historia intonacji</h2>
              <span className="text-xs font-mono text-[#8fa0b5]">±40 centów</span>
            </div>
            <div className="flex-1 min-h-[200px] bg-[#0b0e14] rounded-lg border border-[#293345] p-2">
              <canvas
                ref={canvasRef}
                className="w-full h-full min-h-[190px] block"
                aria-label="Wykres historii intonacji w czasie"
              />
            </div>
            <p className="text-xs text-[#8fa0b5] mt-3 leading-relaxed">
              Linia na środku (niebieski pas ±10¢) pomaga ocenić stabilność dźwięku podczas długiego smyczka.
            </p>
          </div>

          <div className="bg-[#141923] border border-[#293345] rounded-xl p-5">
            <h2 className="text-sm font-semibold text-[#f1f5f9] mb-2">Wskazówki do strojenia</h2>
            <ul className="space-y-1.5 text-sm text-[#8fa0b5] leading-relaxed">
              <li>Kliknij kafelek struny u góry, aby usłyszeć wzorcowy dźwięk.</li>
              <li>Użyj przycisku <strong className="text-[#f1f5f9]">Burdon</strong>, aby ćwiczyć gamy na tle stałego dźwięku.</li>
              <li>Małe odchylenia (±15¢) najbezpieczniej poprawiać mikrostroikiem przy strunociągu.</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
