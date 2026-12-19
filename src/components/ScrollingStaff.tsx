import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DURATION_BEATS,
  TREBLE_FLAT_POS,
  TREBLE_SHARP_POS,
  formatNoteName,
  getDiatonicInfo,
  getViolinFingering,
} from '../music/theory';
import { NotationSystem, NoteEvaluation, Piece } from '../types';

interface ScrollingStaffProps {
  piece: Piece;
  playheadBeatRef: React.MutableRefObject<number>;
  currentIndex: number;
  evaluations: NoteEvaluation[];
  liveCents: number | null;
  liveDetectedMidi: number | null;
  isRunningTempo: boolean;
  isFinished: boolean;
  countInValue: number | null; // e.g. 4, 3, 2, 1 during count-in
  showFingerings: boolean;
  showNoteNames: boolean;
  notation: NotationSystem;
  lightStaff: boolean;
  toleranceCents: number;
  isWaiting?: boolean;
  rangeStart?: number;
  rangeEnd?: number;
  onSelectNote?: (index: number) => void;
}

interface ScrollNoteItem {
  index: number;
  startBeat: number;
  beats: number;
  x: number;
  diatonicPos: number;
  displayAccidental: -1 | 0 | 1 | 2 | null;
  duration: Piece['notes'][number]['duration'];
  midi: number;
  finger: 0 | 1 | 2 | 3 | 4;
  stringName: string;
}

const LINE_SPACING = 12;
const HALF_STEP = LINE_SPACING / 2;
const HEIGHT = 176;
const STAFF_BOTTOM = 98; // E4 bottom line

function yForPos(diatonicPos: number): number {
  return STAFF_BOTTOM - (diatonicPos - 30) * HALF_STEP;
}

function buildSlurPath(
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  dir: 1 | -1,
  isTie: boolean,
  extremeY: number
): string {
  const span = Math.max(12, sx2 - sx1);
  const baseDepth = isTie ? Math.min(12, Math.max(7, span * 0.2)) : Math.min(24, Math.max(13, span * 0.14));
  const midBaseY = (sy1 + sy2) / 2;
  const cx = (sx1 + sx2) / 2;
  const clearY = extremeY + dir * (isTie ? 11 : 15);
  const apexTarget =
    dir === 1 ? Math.max(midBaseY + baseDepth, clearY) : Math.min(midBaseY - baseDepth, clearY);
  const cy = 2 * apexTarget - midBaseY;
  const thick = isTie ? 2.4 : 3.2;
  return `M ${sx1.toFixed(1)} ${sy1.toFixed(1)} Q ${cx.toFixed(1)} ${(cy + dir * thick).toFixed(1)} ${sx2.toFixed(1)} ${sy2.toFixed(1)} Q ${cx.toFixed(1)} ${(cy - dir * thick * 0.35).toFixed(1)} ${sx1.toFixed(1)} ${sy1.toFixed(1)} Z`;
}

export const ScrollingStaff: React.FC<ScrollingStaffProps> = ({
  piece,
  playheadBeatRef,
  currentIndex,
  evaluations,
  liveCents,
  liveDetectedMidi,
  isRunningTempo,
  isFinished,
  countInValue,
  showFingerings,
  showNoteNames,
  notation,
  lightStaff,
  toleranceCents,
  isWaiting = false,
  rangeStart,
  rangeEnd,
  onSelectNote,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<SVGGElement>(null);
  const displayBeatRef = useRef<number>(playheadBeatRef.current);
  const isRunningRef = useRef(isRunningTempo);
  isRunningRef.current = isRunningTempo;
  const [containerWidth, setContainerWidth] = useState(420);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 260) setContainerWidth(w);
      }
    });
    ro.observe(el);
    setContainerWidth(Math.max(300, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  const svgWidth = Math.max(320, containerWidth);
  const pxPerBeat = svgWidth < 500 ? 78 : 98;
  const keyAccCount = Math.abs(piece.keySharps);
  const headerWidth = 54 + (keyAccCount > 0 ? keyAccCount * 11 + 8 : 0);
  const playheadX = Math.max(headerWidth + 34, svgWidth < 500 ? 118 : 178);

  const pxPerBeatRef = useRef(pxPerBeat);
  pxPerBeatRef.current = pxPerBeat;
  const playheadXRef = useRef(playheadX);
  playheadXRef.current = playheadX;

  // Compute exact proportional beat layout for notes & barlines
  const score = useMemo(() => {
    const beatsPerBar = (piece.timeSignature.num * 4) / piece.timeSignature.den;
    const items: ScrollNoteItem[] = [];
    let beatCursor = 0;

    piece.notes.forEach((note, idx) => {
      const beats = DURATION_BEATS[note.duration];
      const diat = getDiatonicInfo(note.midi, piece.keySharps);
      const fing = getViolinFingering(note.midi, note.string, note.finger);
      items.push({
        index: idx,
        startBeat: beatCursor,
        beats,
        x: beatCursor * pxPerBeat,
        diatonicPos: diat.diatonicPos,
        displayAccidental: diat.displayAccidental,
        duration: note.duration,
        midi: note.midi,
        finger: fing.finger,
        stringName: fing.string,
      });
      beatCursor += beats;
    });

    const totalBeats = beatCursor;
    const barlineBeats: number[] = [];
    for (let b = 0; b <= totalBeats + 0.001; b += beatsPerBar) {
      barlineBeats.push(b);
    }
    if (barlineBeats[barlineBeats.length - 1] < totalBeats - 0.01) {
      barlineBeats.push(totalBeats);
    }

    // Group consecutive eighth notes inside the same bar for clean beaming
    const beamGroups: Array<[ScrollNoteItem, ScrollNoteItem]> = [];
    const beamedSet = new Set<number>();
    for (let i = 0; i < items.length - 1; i++) {
      const a = items[i];
      const b = items[i + 1];
      const sameBar =
        Math.floor((a.startBeat + 0.001) / beatsPerBar) ===
        Math.floor((b.startBeat + 0.001) / beatsPerBar);
      if (
        sameBar &&
        a.duration === 'eighth' &&
        b.duration === 'eighth' &&
        !beamedSet.has(a.index)
      ) {
        beamGroups.push([a, b]);
        beamedSet.add(a.index);
        beamedSet.add(b.index);
      }
    }

    return { items, barlineBeats, totalBeats, beamGroups, beamedSet };
  }, [piece, pxPerBeat]);

  // Smooth 60/120fps DOM transform loop — zero React re-renders per frame!
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const target = playheadBeatRef.current;
      if (isRunningRef.current) {
        // Exact real-time linear glide during playback/tempo mode
        displayBeatRef.current = target;
      } else {
        // Gentle damped glide when advancing step-by-step or jumping to a note
        const diff = target - displayBeatRef.current;
        if (Math.abs(diff) < 0.002) {
          displayBeatRef.current = target;
        } else {
          displayBeatRef.current += diff * 0.14;
        }
      }
      if (trackRef.current) {
        const tx = playheadXRef.current - displayBeatRef.current * pxPerBeatRef.current;
        trackRef.current.setAttribute('transform', `translate(${tx.toFixed(2)}, 0)`);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playheadBeatRef]);

  const palette = lightStaff
    ? {
        bg: '#f4f6f9',
        border: '#cbd5e1',
        line: '#64748b',
        barline: '#475569',
        ink: '#0f172a',
        muted: '#64748b',
        playhead: '#2563eb',
        playheadFill: 'rgba(37, 99, 235, 0.11)',
        pure: '#3f7d06',
        pureBg: 'rgba(164, 224, 26, 0.22)',
        adjusted: '#b45309',
        off: '#dc2626',
        fingerText: '#1e3a8a',
        noteText: '#334155',
      }
    : {
        bg: '#10151f',
        border: '#293345',
        line: '#46536a',
        barline: '#64748b',
        ink: '#f1f5f9',
        muted: '#94a3b8',
        playhead: '#6b9be0',
        playheadFill: 'rgba(107, 155, 224, 0.13)',
        pure: '#a4e01a',
        pureBg: 'rgba(164, 224, 26, 0.16)',
        adjusted: '#f0c04a',
        off: '#ff5e57',
        fingerText: '#8ab4f8',
        noteText: '#94a3b8',
      };

  const preferFlats = piece.keySharps < 0;
  const staffTopY = yForPos(38);
  const staffBottomY = yForPos(30);
  const linePositions = [30, 32, 34, 36, 38];
  const keyAccPositions =
    piece.keySharps > 0
      ? TREBLE_SHARP_POS.slice(0, keyAccCount)
      : TREBLE_FLAT_POS.slice(0, keyAccCount);

  const clipId = `scroll-clip-${piece.id}`;
  const fadeGradId = `scroll-fade-${lightStaff ? 'light' : 'dark'}`;

  return (
    <div
      ref={containerRef}
      className="relative w-full rounded-xl border overflow-hidden transition-colors"
      style={{ backgroundColor: palette.bg, borderColor: palette.border }}
    >
      <svg
        width="100%"
        viewBox={`0 0 ${svgWidth} ${HEIGHT}`}
        role="img"
        aria-label={`Przewijane nuty dla utworu ${piece.title}`}
        className="block select-none"
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={headerWidth - 4} y={0} width={svgWidth - headerWidth + 4} height={HEIGHT} />
          </clipPath>
          <linearGradient id={fadeGradId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={palette.bg} stopOpacity={1} />
            <stop offset="72%" stopColor={palette.bg} stopOpacity={0.96} />
            <stop offset="100%" stopColor={palette.bg} stopOpacity={0} />
          </linearGradient>
        </defs>

        {/* Continuous horizontal staff lines */}
        {linePositions.map((pos) => (
          <line
            key={pos}
            x1={10}
            y1={yForPos(pos)}
            x2={svgWidth - 10}
            y2={yForPos(pos)}
            stroke={palette.line}
            strokeWidth={1.1}
          />
        ))}

        {/* Fixed subtle playhead lane */}
        <rect
          x={playheadX - 18}
          y={14}
          width={36}
          height={HEIGHT - 28}
          rx={8}
          fill={isWaiting ? 'rgba(240, 192, 74, 0.16)' : palette.playheadFill}
        />
        <line
          x1={playheadX}
          y1={14}
          x2={playheadX}
          y2={HEIGHT - 14}
          stroke={isWaiting ? palette.adjusted : palette.playhead}
          strokeWidth={2}
          strokeOpacity={0.8}
        />

        {/* Smoothly scrolling track */}
        <g clipPath={`url(#${clipId})`}>
          <g
            ref={trackRef}
            transform={`translate(${(playheadX - displayBeatRef.current * pxPerBeat).toFixed(2)}, 0)`}
          >
            {/* Barlines */}
            {score.barlineBeats.map((b, i) => {
              const bx = b * pxPerBeat - pxPerBeat * 0.35;
              const isFinal = i === score.barlineBeats.length - 1;
              if (i === 0) return null;
              if (isFinal) {
                return (
                  <g key={`bar-${i}`}>
                    <line
                      x1={bx - 5}
                      y1={staffTopY}
                      x2={bx - 5}
                      y2={staffBottomY}
                      stroke={palette.barline}
                      strokeWidth={1.3}
                    />
                    <line
                      x1={bx}
                      y1={staffTopY}
                      x2={bx}
                      y2={staffBottomY}
                      stroke={palette.ink}
                      strokeWidth={3.2}
                    />
                  </g>
                );
              }
              return (
                <line
                  key={`bar-${i}`}
                  x1={bx}
                  y1={staffTopY}
                  x2={bx}
                  y2={staffBottomY}
                  stroke={palette.barline}
                  strokeWidth={1.2}
                />
              );
            })}

            {/* Subtle duration bar beneath each note so rhythm is visually intuitive */}
            {score.items.map((pn) => {
              const evalInfo = evaluations[pn.index];
              const status = evalInfo?.status ?? 'pending';
              const isActive = !isFinished && pn.index === currentIndex;
              let barColor = palette.line;
              let opacity = 0.2;
              if (status === 'pure') {
                barColor = palette.pure;
                opacity = 0.45;
              } else if (status === 'adjusted') {
                barColor = palette.adjusted;
                opacity = 0.45;
              } else if (status === 'off' || status === 'missed') {
                barColor = palette.off;
                opacity = 0.4;
              } else if (isActive) {
                barColor = palette.playhead;
                opacity = 0.35;
              }
              const w = Math.max(18, pn.beats * pxPerBeat - 14);
              return (
                <rect
                  key={`dur-${pn.index}`}
                  x={pn.x - 10}
                  y={HEIGHT - 16}
                  width={w}
                  height={4}
                  rx={2}
                  fill={barColor}
                  fillOpacity={opacity}
                />
              );
            })}

            {/* Beamed eighth-note pairs */}
            {score.beamGroups.map(([a, b]) => {
              const avgPos = (a.diatonicPos + b.diatonicPos) / 2;
              const stemUp = avgPos < 34;
              const ax = stemUp ? a.x + 6.5 : a.x - 6.5;
              const bx = stemUp ? b.x + 6.5 : b.x - 6.5;
              const ay = yForPos(a.diatonicPos);
              const by = yForPos(b.diatonicPos);
              const beamY = stemUp ? Math.min(ay, by) - 34 : Math.max(ay, by) + 34;
              return (
                <g key={`beam-${a.index}`}>
                  <line x1={ax} y1={ay} x2={ax} y2={beamY} stroke={palette.ink} strokeWidth={1.6} />
                  <line x1={bx} y1={by} x2={bx} y2={beamY} stroke={palette.ink} strokeWidth={1.6} />
                  <line x1={ax - 0.8} y1={beamY} x2={bx + 0.8} y2={beamY} stroke={palette.ink} strokeWidth={4.2} />
                </g>
              );
            })}

            {/* Legato slurs and ties */}
            {piece.slurs &&
              piece.slurs.map((slur, si) => {
                const startNote = score.items[slur.start];
                const endNote = score.items[slur.end];
                if (!startNote || !endNote || endNote.index <= startNote.index) return null;

                const spanned = score.items.slice(startNote.index, endNote.index + 1);
                const avgPos =
                  spanned.reduce((acc, n) => acc + n.diatonicPos, 0) / Math.max(1, spanned.length);
                const dir: 1 | -1 = avgPos < 34 ? 1 : -1;
                const isTie = slur.kind === 'tie';

                const sx1 = startNote.x + (isTie ? 5 : 2);
                const sx2 = endNote.x - (isTie ? 5 : 2);
                if (sx2 <= sx1 + 4) return null;

                const offset = isTie ? 8 : 10;
                const sy1 = yForPos(startNote.diatonicPos) + dir * offset;
                const sy2 = yForPos(endNote.diatonicPos) + dir * offset;
                const extremeY =
                  dir === 1
                    ? Math.max(...spanned.map((n) => yForPos(n.diatonicPos)))
                    : Math.min(...spanned.map((n) => yForPos(n.diatonicPos)));

                const outsideRange =
                  rangeStart !== undefined &&
                  rangeEnd !== undefined &&
                  (slur.end < rangeStart || slur.start > rangeEnd);

                return (
                  <path
                    key={`slur-${si}`}
                    d={buildSlurPath(sx1, sy1, sx2, sy2, dir, isTie, extremeY)}
                    fill={palette.ink}
                    fillOpacity={outsideRange ? 0.2 : 0.85}
                    aria-hidden="true"
                  />
                );
              })}

            {/* Notes */}
            {score.items.map((pn) => {
              const evalInfo = evaluations[pn.index];
              const isActive = !isFinished && pn.index === currentIndex;
              const status = evalInfo?.status ?? 'pending';
              const ny = yForPos(pn.diatonicPos);
              const isHollow = pn.duration === 'whole' || pn.duration === 'half';
              const hasStem = pn.duration !== 'whole';
              const isBeamed = score.beamedSet.has(pn.index);
              const stemUp = pn.diatonicPos < 34;

              let noteColor = palette.ink;
              if (status === 'pure') noteColor = palette.pure;
              else if (status === 'adjusted') noteColor = palette.adjusted;
              else if (status === 'off' || status === 'missed') noteColor = palette.off;
              else if (isActive) noteColor = palette.playhead;

              // Explicit directional correction symbol for passed notes
              let markSymbol = '';
              let markColor = palette.pure;
              if (status === 'pure') {
                markSymbol = '✓';
                markColor = palette.pure;
              } else if (status === 'adjusted' || status === 'off') {
                if (evalInfo?.avgCents !== null && evalInfo?.avgCents !== undefined) {
                  if (evalInfo.avgCents < -toleranceCents * 0.6) {
                    markSymbol = '↑';
                    markColor = status === 'off' ? palette.off : palette.adjusted;
                  } else if (evalInfo.avgCents > toleranceCents * 0.6) {
                    markSymbol = '↓';
                    markColor = status === 'off' ? palette.off : palette.adjusted;
                  } else {
                    markSymbol = '≈';
                    markColor = palette.adjusted;
                  }
                } else {
                  markSymbol = '×';
                  markColor = palette.off;
                }
              } else if (status === 'missed') {
                markSymbol = '×';
                markColor = palette.off;
              }

              const ledgerLines: number[] = [];
              if (pn.diatonicPos <= 28) {
                for (let lp = 28; lp >= pn.diatonicPos; lp -= 2) ledgerLines.push(lp);
              } else if (pn.diatonicPos >= 40) {
                for (let lp = 40; lp <= pn.diatonicPos; lp += 2) ledgerLines.push(lp);
              }

              let liveDotY: number | null = null;
              let liveDotColor = palette.off;
              if (isActive && liveCents !== null && liveDetectedMidi !== null) {
                const clamped = Math.max(-160, Math.min(160, liveCents));
                liveDotY = ny - (clamped / 50) * 10;
                if (Math.abs(liveCents) <= toleranceCents) liveDotColor = palette.pure;
                else if (Math.abs(liveCents) <= 35) liveDotColor = palette.adjusted;
                else liveDotColor = palette.off;
              }

              const outsideRange =
                rangeStart !== undefined &&
                rangeEnd !== undefined &&
                (pn.index < rangeStart || pn.index > rangeEnd);

              return (
                <g
                  key={pn.index}
                  onClick={() => onSelectNote?.(pn.index)}
                  className="cursor-pointer"
                  style={outsideRange ? { opacity: 0.28 } : undefined}
                >
                  {status === 'pure' && (
                    <rect
                      x={pn.x - 14}
                      y={staffTopY - 10}
                      width={28}
                      height={staffBottomY - staffTopY + 20}
                      rx={6}
                      fill={palette.pureBg}
                    />
                  )}

                  {ledgerLines.map((lp) => (
                    <line
                      key={`led-${lp}`}
                      x1={pn.x - 12}
                      y1={yForPos(lp)}
                      x2={pn.x + 12}
                      y2={yForPos(lp)}
                      stroke={palette.line}
                      strokeWidth={1.3}
                    />
                  ))}

                  {pn.displayAccidental !== null && (
                    <text
                      x={pn.x - 15}
                      y={ny + 5}
                      fontSize="16"
                      fontWeight="600"
                      fill={noteColor}
                      textAnchor="middle"
                    >
                      {pn.displayAccidental === 1
                        ? '♯'
                        : pn.displayAccidental === -1
                        ? '♭'
                        : '♮'}
                    </text>
                  )}

                  {hasStem && !isBeamed && (
                    <>
                      <line
                        x1={stemUp ? pn.x + 6.5 : pn.x - 6.5}
                        y1={ny}
                        x2={stemUp ? pn.x + 6.5 : pn.x - 6.5}
                        y2={stemUp ? ny - 34 : ny + 34}
                        stroke={noteColor}
                        strokeWidth={1.9}
                      />
                      {pn.duration === 'eighth' && (
                        <path
                          d={
                            stemUp
                              ? `M ${pn.x + 6.5} ${ny - 34} Q ${pn.x + 16} ${ny - 25} ${pn.x + 14} ${ny - 12}`
                              : `M ${pn.x - 6.5} ${ny + 34} Q ${pn.x + 3} ${ny + 25} ${pn.x + 2} ${ny + 12}`
                          }
                          fill="none"
                          stroke={noteColor}
                          strokeWidth={2.2}
                          strokeLinecap="round"
                        />
                      )}
                    </>
                  )}

                  <ellipse
                    cx={pn.x}
                    cy={ny}
                    rx={7.6}
                    ry={5.6}
                    transform={`rotate(-18 ${pn.x} ${ny})`}
                    fill={isHollow ? palette.bg : noteColor}
                    stroke={noteColor}
                    strokeWidth={isHollow ? 2.3 : 1}
                  />

                  {/* Status arrow / check mark above staff */}
                  {markSymbol && (
                    <text
                      x={pn.x}
                      y={22}
                      fontSize="14"
                      fontWeight="700"
                      fill={markColor}
                      textAnchor="middle"
                    >
                      {markSymbol}
                    </text>
                  )}

                  {/* Finger & string label */}
                  {showFingerings && (
                    <text
                      x={pn.x}
                      y={38}
                      fontSize="11"
                      fontWeight={isActive ? '700' : '600'}
                      fill={isActive ? palette.playhead : palette.fingerText}
                      textAnchor="middle"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {pn.stringName}·{pn.finger}
                    </text>
                  )}

                  {/* Note name */}
                  {showNoteNames && (
                    <text
                      x={pn.x}
                      y={HEIGHT - 24}
                      fontSize="11.5"
                      fontWeight={isActive ? '700' : '500'}
                      fill={isActive ? palette.ink : palette.noteText}
                      textAnchor="middle"
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      {formatNoteName(pn.midi, notation, preferFlats, false)}
                    </text>
                  )}

                  {/* Live detected pitch dot */}
                  {liveDotY !== null && (
                    <g aria-hidden="true">
                      <line
                        x1={pn.x + 13}
                        y1={ny}
                        x2={pn.x + 13}
                        y2={liveDotY}
                        stroke={liveDotColor}
                        strokeWidth={1.6}
                        strokeDasharray="2 2"
                      />
                      <circle
                        cx={pn.x + 13}
                        cy={liveDotY}
                        r={4.5}
                        fill={liveDotColor}
                        stroke={palette.bg}
                        strokeWidth={1.2}
                      />
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        </g>

        {/* Pinned left treble clef + key signature panel with soft fade edge */}
        <rect x={0} y={0} width={headerWidth + 14} height={HEIGHT} fill={`url(#${fadeGradId})`} />
        {linePositions.map((pos) => (
          <line
            key={`hdr-${pos}`}
            x1={10}
            y1={yForPos(pos)}
            x2={headerWidth}
            y2={yForPos(pos)}
            stroke={palette.line}
            strokeWidth={1.1}
          />
        ))}
        <line
          x1={10}
          y1={staffTopY}
          x2={10}
          y2={staffBottomY}
          stroke={palette.barline}
          strokeWidth={1.4}
        />
        <text
          x={13}
          y={staffBottomY - 2}
          fontSize="68"
          fill={palette.ink}
          style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
          aria-hidden="true"
        >
          𝄞
        </text>
        {keyAccPositions.map((pos, idx) => (
          <text
            key={`k-${idx}`}
            x={54 + idx * 11}
            y={yForPos(pos) + (piece.keySharps > 0 ? 5 : 4)}
            fontSize="19"
            fontWeight="600"
            fill={palette.ink}
            textAnchor="middle"
          >
            {piece.keySharps > 0 ? '♯' : '♭'}
          </text>
        ))}

        {/* Count-in overlay number directly above the playhead */}
        {countInValue !== null && (
          <g>
            <circle cx={playheadX} cy={HEIGHT / 2 - 4} r={28} fill="#0b0e14" fillOpacity={0.88} stroke="#a4e01a" strokeWidth={2.5} />
            <text
              x={playheadX}
              y={HEIGHT / 2 + 8}
              fontSize="32"
              fontWeight="700"
              fill="#a4e01a"
              textAnchor="middle"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {countInValue}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
};
