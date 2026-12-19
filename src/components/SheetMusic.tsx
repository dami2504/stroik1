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

interface SheetMusicProps {
  piece: Piece;
  currentIndex: number;
  evaluations: NoteEvaluation[];
  liveCents: number | null;
  liveDetectedMidi: number | null;
  isFinished?: boolean;
  showFingerings: boolean;
  showNoteNames: boolean;
  notation: NotationSystem;
  lightStaff: boolean;
  compact?: boolean;
  printMode?: boolean;
  rangeStart?: number;
  rangeEnd?: number;
  onSelectNote?: (index: number) => void;
}

interface PlacedNote {
  index: number;
  x: number;
  diatonicPos: number;
  displayAccidental: -1 | 0 | 1 | 2 | null;
  duration: Piece['notes'][number]['duration'];
  midi: number;
  finger: 0 | 1 | 2 | 3 | 4;
  stringName: string;
}

interface StaffRow {
  rowIndex: number;
  notes: PlacedNote[];
  barlines: number[];
  isFirstRow: boolean;
  isLastRow: boolean;
}

const LINE_SPACING = 12; // px between staff lines
const HALF_STEP = LINE_SPACING / 2; // 6px per diatonic step
const ROW_HEIGHT = 172;
const STAFF_BOTTOM_OFFSET = 94; // distance from row top to bottom line (E4)

function yForPos(rowTop: number, diatonicPos: number): number {
  return rowTop + STAFF_BOTTOM_OFFSET - (diatonicPos - 30) * HALF_STEP;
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
  const baseDepth = isTie ? Math.min(12, Math.max(7, span * 0.22)) : Math.min(24, Math.max(13, span * 0.16));
  const midBaseY = (sy1 + sy2) / 2;
  const cx = (sx1 + sx2) / 2;
  const clearY = extremeY + dir * (isTie ? 11 : 15);
  const apexTarget =
    dir === 1 ? Math.max(midBaseY + baseDepth, clearY) : Math.min(midBaseY - baseDepth, clearY);
  // Quadratic Bézier hits y(0.5) = 0.25*sy1 + 0.5*cy + 0.25*sy2 => cy = 2*apex - 0.5*(sy1+sy2)
  const cy = 2 * apexTarget - midBaseY;
  const thick = isTie ? 2.4 : 3.2;
  return `M ${sx1.toFixed(1)} ${sy1.toFixed(1)} Q ${cx.toFixed(1)} ${(cy + dir * thick).toFixed(1)} ${sx2.toFixed(1)} ${sy2.toFixed(1)} Q ${cx.toFixed(1)} ${(cy - dir * thick * 0.35).toFixed(1)} ${sx1.toFixed(1)} ${sy1.toFixed(1)} Z`;
}

export const SheetMusic: React.FC<SheetMusicProps> = ({
  piece,
  currentIndex,
  evaluations,
  liveCents,
  liveDetectedMidi,
  isFinished = false,
  showFingerings,
  showNoteNames,
  notation,
  lightStaff,
  compact = false,
  printMode = false,
  rangeStart,
  rangeEnd,
  onSelectNote,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const activeNoteRef = useRef<SVGGElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(920);

  useEffect(() => {
    if (printMode) {
      setContainerWidth(760);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 260) setContainerWidth(w);
      }
    });
    ro.observe(el);
    setContainerWidth(Math.max(320, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, [printMode]);

  // Build rows grouped neatly by measures
  const layout = useMemo(() => {
    const beatsPerBar = (piece.timeSignature.num * 4) / piece.timeSignature.den;
    const sharpCount = Math.abs(piece.keySharps);
    const leftPad = 18;
    const rightPad = 24;
    const clefWidth = 42;
    const keySigWidth = sharpCount > 0 ? sharpCount * 11 + 8 : 0;
    const timeSigWidth = 26;
    const firstRowHeader = leftPad + clefWidth + keySigWidth + timeSigWidth + 14;
    const nextRowHeader = leftPad + clefWidth + keySigWidth + 14;

    const svgWidth = Math.max(340, containerWidth);

    // Compact single-row sliding window mode (ideal for iPhone / phone screens)
    if (compact) {
      const safeIdx = Math.max(0, Math.min(currentIndex, piece.notes.length - 1));
      const maxVisible = svgWidth < 430 ? 5 : svgWidth < 680 ? 7 : 10;
      const beforeCount = 1;
      let startIdx = Math.max(0, safeIdx - beforeCount);
      let endIdx = Math.min(piece.notes.length, startIdx + maxVisible);
      if (endIdx - startIdx < maxVisible) {
        startIdx = Math.max(0, endIdx - maxVisible);
      }

      const headerEnd = leftPad + clefWidth + keySigWidth + 14;
      const usableW = Math.max(180, svgWidth - rightPad - headerEnd);
      const count = Math.max(1, endIdx - startIdx);
      const stepX = usableW / count;
      const placedNotes: PlacedNote[] = [];
      const barlines: number[] = [];
      const beatsPerBarCompact = (piece.timeSignature.num * 4) / piece.timeSignature.den;

      // Track running beat count from start of piece to place accurate barlines
      let beatsBefore = 0;
      for (let i = 0; i < startIdx; i++) {
        beatsBefore += DURATION_BEATS[piece.notes[i].duration];
      }
      let barBeat = beatsBefore % beatsPerBarCompact;

      for (let i = startIdx; i < endIdx; i++) {
        const note = piece.notes[i];
        const diat = getDiatonicInfo(note.midi, piece.keySharps);
        const fing = getViolinFingering(note.midi, note.string, note.finger);
        const localIdx = i - startIdx;
        const x = headerEnd + stepX * (localIdx + 0.5);
        placedNotes.push({
          index: i,
          x,
          diatonicPos: diat.diatonicPos,
          displayAccidental: diat.displayAccidental,
          duration: note.duration,
          midi: note.midi,
          finger: fing.finger,
          stringName: fing.string,
        });
        barBeat += DURATION_BEATS[note.duration];
        if (Math.abs(barBeat - beatsPerBarCompact) < 0.001 || barBeat > beatsPerBarCompact) {
          if (i < endIdx - 1) {
            barlines.push(headerEnd + stepX * (localIdx + 1));
          } else {
            barlines.push(svgWidth - rightPad);
          }
          barBeat = barBeat >= beatsPerBarCompact ? barBeat - beatsPerBarCompact : 0;
        }
      }
      if (barlines.length === 0 || barlines[barlines.length - 1] < svgWidth - rightPad - 4) {
        barlines.push(svgWidth - rightPad);
      }

      return {
        rows: [
          {
            rowIndex: 0,
            notes: placedNotes,
            barlines,
            isFirstRow: false,
            isLastRow: endIdx >= piece.notes.length,
          },
        ],
        svgWidth,
        svgHeight: ROW_HEIGHT + 4,
        leftPad,
        rightPad,
        clefWidth,
        keySigWidth,
      };
    }

    // Group notes into measures
    const measures: Array<{ noteIndices: number[]; totalBeats: number }> = [];
    let currentMeasure: { noteIndices: number[]; totalBeats: number } = { noteIndices: [], totalBeats: 0 };

    piece.notes.forEach((note, idx) => {
      const b = DURATION_BEATS[note.duration];
      if (currentMeasure.noteIndices.length > 0 && currentMeasure.totalBeats + b > beatsPerBar + 0.001) {
        measures.push(currentMeasure);
        currentMeasure = { noteIndices: [], totalBeats: 0 };
      }
      currentMeasure.noteIndices.push(idx);
      currentMeasure.totalBeats += b;
      if (Math.abs(currentMeasure.totalBeats - beatsPerBar) < 0.001) {
        measures.push(currentMeasure);
        currentMeasure = { noteIndices: [], totalBeats: 0 };
      }
    });
    if (currentMeasure.noteIndices.length > 0) {
      measures.push(currentMeasure);
    }

    // Estimate width per measure
    const minNoteSpacing = svgWidth < 520 ? 38 : 48;
    const measureWidths = measures.map((m) =>
      Math.max(96, m.noteIndices.length * minNoteSpacing + 22)
    );

    // Pack measures into rows
    const rowsRaw: number[][] = [];
    let curRow: number[] = [];
    let curW = 0;
    for (let mi = 0; mi < measures.length; mi++) {
      const isFirst = rowsRaw.length === 0;
      const avail = svgWidth - rightPad - (isFirst ? firstRowHeader : nextRowHeader);
      const mw = measureWidths[mi];
      if (curRow.length > 0 && curW + mw > avail) {
        rowsRaw.push(curRow);
        curRow = [mi];
        curW = mw;
      } else {
        curRow.push(mi);
        curW += mw;
      }
    }
    if (curRow.length > 0) rowsRaw.push(curRow);

    const rows: StaffRow[] = rowsRaw.map((mIndices, rIdx) => {
      const isFirstRow = rIdx === 0;
      const isLastRow = rIdx === rowsRaw.length - 1;
      const headerEnd = isFirstRow ? firstRowHeader : nextRowHeader;
      const usableW = Math.max(180, svgWidth - rightPad - headerEnd);
      const sumW = mIndices.reduce((acc, mi) => acc + measureWidths[mi], 0);
      // Stretch rows slightly to fill nicely (except very short single-measure trailing rows)
      const stretch = !isLastRow || mIndices.length >= 2 || sumW > usableW * 0.55 ? usableW / sumW : 1;

      const placedNotes: PlacedNote[] = [];
      const barlines: number[] = [];
      let cursorX = headerEnd;

      mIndices.forEach((mi, localIdx) => {
        const m = measures[mi];
        const mw = measureWidths[mi] * stretch;
        const innerStart = cursorX + 16;
        const innerW = Math.max(20, mw - 28);
        const stepCount = Math.max(1, m.noteIndices.length);

        m.noteIndices.forEach((nIdx, k) => {
          const note = piece.notes[nIdx];
          const diat = getDiatonicInfo(note.midi, piece.keySharps);
          const fing = getViolinFingering(note.midi, note.string, note.finger);
          const x =
            stepCount === 1
              ? innerStart + innerW * 0.35
              : innerStart + (k / (stepCount - 0.3)) * innerW;

          placedNotes.push({
            index: nIdx,
            x,
            diatonicPos: diat.diatonicPos,
            displayAccidental: diat.displayAccidental,
            duration: note.duration,
            midi: note.midi,
            finger: fing.finger,
            stringName: fing.string,
          });
        });

        cursorX += mw;
        if (localIdx < mIndices.length - 1 || !isLastRow) {
          barlines.push(cursorX);
        } else {
          barlines.push(cursorX); // final double barline
        }
      });

      return {
        rowIndex: rIdx,
        notes: placedNotes,
        barlines,
        isFirstRow,
        isLastRow,
      };
    });

    return {
      rows,
      svgWidth,
      svgHeight: Math.max(ROW_HEIGHT, rows.length * ROW_HEIGHT + 16),
      leftPad,
      rightPad,
      clefWidth,
      keySigWidth,
    };
  }, [piece, containerWidth, compact, currentIndex]);

  // Colors adapting cleanly to print, light parchment, or dark studio staff
  const palette = printMode
    ? {
        bg: '#ffffff',
        border: 'transparent',
        line: '#222222',
        barline: '#000000',
        ink: '#000000',
        muted: '#333333',
        activeBg: 'transparent',
        activeStroke: '#000000',
        pure: '#000000',
        pureBg: 'transparent',
        adjusted: '#000000',
        off: '#000000',
        fingerText: '#111111',
        noteText: '#222222',
      }
    : lightStaff
    ? {
        bg: '#f4f6f9',
        border: '#cbd5e1',
        line: '#64748b',
        barline: '#475569',
        ink: '#0f172a',
        muted: '#475569',
        activeBg: 'rgba(107, 155, 224, 0.22)',
        activeStroke: '#2563eb',
        pure: '#3f7d06',
        pureBg: 'rgba(164, 224, 26, 0.2)',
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
        activeBg: 'rgba(107, 155, 224, 0.20)',
        activeStroke: '#6b9be0',
        pure: '#a4e01a',
        pureBg: 'rgba(164, 224, 26, 0.14)',
        adjusted: '#f0c04a',
        off: '#ff5e57',
        fingerText: '#8ab4f8',
        noteText: '#94a3b8',
      };

  // Gently scroll active note into view only in full multi-row score mode
  useEffect(() => {
    if (!printMode && !compact && activeNoteRef.current && !isFinished) {
      activeNoteRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [currentIndex, isFinished, compact, printMode]);

  const preferFlats = piece.keySharps < 0;

  return (
    <div
      ref={containerRef}
      className={
        printMode
          ? 'w-full overflow-visible'
          : 'w-full rounded-xl border overflow-hidden transition-colors'
      }
      style={{ backgroundColor: palette.bg, borderColor: palette.border }}
    >
      <svg
        width="100%"
        viewBox={`0 0 ${layout.svgWidth} ${layout.svgHeight}`}
        role="img"
        aria-label={`Nuty dla utworu ${piece.title}`}
        className="block select-none"
      >
        {layout.rows.map((row) => {
          const rowTop = row.rowIndex * ROW_HEIGHT + 8;
          const staffTopY = yForPos(rowTop, 38);
          const staffBottomY = yForPos(rowTop, 30);
          const linePositions = [30, 32, 34, 36, 38];
          const endX = row.barlines[row.barlines.length - 1] ?? layout.svgWidth - layout.rightPad;

          // Key signature positions
          const keyAccCount = Math.abs(piece.keySharps);
          const keyAccPositions =
            piece.keySharps > 0
              ? TREBLE_SHARP_POS.slice(0, keyAccCount)
              : TREBLE_FLAT_POS.slice(0, keyAccCount);

          // Group consecutive eighth notes in pairs for cleaner beaming
          const beamGroups: Array<[PlacedNote, PlacedNote]> = [];
          const beamedSet = new Set<number>();
          for (let i = 0; i < row.notes.length - 1; i++) {
            const a = row.notes[i];
            const b = row.notes[i + 1];
            if (
              a.duration === 'eighth' &&
              b.duration === 'eighth' &&
              Math.abs(b.x - a.x) < 76 &&
              !beamedSet.has(a.index) &&
              !row.barlines.some((bx) => bx > a.x && bx < b.x)
            ) {
              beamGroups.push([a, b]);
              beamedSet.add(a.index);
              beamedSet.add(b.index);
            }
          }

          return (
            <g key={row.rowIndex}>
              {/* 5 horizontal staff lines */}
              {linePositions.map((pos) => {
                const y = yForPos(rowTop, pos);
                return (
                  <line
                    key={pos}
                    x1={layout.leftPad}
                    y1={y}
                    x2={endX}
                    y2={y}
                    stroke={palette.line}
                    strokeWidth={1.1}
                  />
                );
              })}

              {/* Left vertical bar */}
              <line
                x1={layout.leftPad}
                y1={staffTopY}
                x2={layout.leftPad}
                y2={staffBottomY}
                stroke={palette.barline}
                strokeWidth={1.4}
              />

              {/* Treble clef (Klucz wiolinowy) */}
              <text
                x={layout.leftPad + 4}
                y={staffBottomY - 2}
                fontSize="68"
                fill={palette.ink}
                style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                aria-hidden="true"
              >
                𝄞
              </text>

              {/* Key signature accidentals */}
              {keyAccPositions.map((pos, idx) => (
                <text
                  key={`${row.rowIndex}-acc-${idx}`}
                  x={layout.leftPad + layout.clefWidth + idx * 11}
                  y={yForPos(rowTop, pos) + (piece.keySharps > 0 ? 5 : 4)}
                  fontSize="19"
                  fontWeight="600"
                  fill={palette.ink}
                  textAnchor="middle"
                >
                  {piece.keySharps > 0 ? '♯' : '♭'}
                </text>
              ))}

              {/* Time signature (first row only) */}
              {row.isFirstRow && (
                <g
                  fill={palette.ink}
                  textAnchor="middle"
                  style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontWeight: 700 }}
                >
                  <text
                    x={layout.leftPad + layout.clefWidth + layout.keySigWidth + 13}
                    y={yForPos(rowTop, 36) + 6}
                    fontSize="24"
                  >
                    {piece.timeSignature.num}
                  </text>
                  <text
                    x={layout.leftPad + layout.clefWidth + layout.keySigWidth + 13}
                    y={yForPos(rowTop, 32) + 6}
                    fontSize="24"
                  >
                    {piece.timeSignature.den}
                  </text>
                </g>
              )}

              {/* Barlines */}
              {row.barlines.map((bx, idx) => {
                const isFinal = row.isLastRow && idx === row.barlines.length - 1;
                if (isFinal) {
                  return (
                    <g key={`bar-${idx}`}>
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
                    key={`bar-${idx}`}
                    x1={bx}
                    y1={staffTopY}
                    x2={bx}
                    y2={staffBottomY}
                    stroke={palette.barline}
                    strokeWidth={1.2}
                  />
                );
              })}

              {/* Beams for paired eighth notes */}
              {beamGroups.map(([a, b]) => {
                const avgPos = (a.diatonicPos + b.diatonicPos) / 2;
                const stemUp = avgPos < 34;
                const ax = stemUp ? a.x + 6.5 : a.x - 6.5;
                const bx = stemUp ? b.x + 6.5 : b.x - 6.5;
                const ay = yForPos(rowTop, a.diatonicPos);
                const by = yForPos(rowTop, b.diatonicPos);
                const beamY1 = stemUp ? Math.min(ay, by) - 34 : Math.max(ay, by) + 34;
                const beamY2 = beamY1;

                return (
                  <g key={`beam-${a.index}`}>
                    <line x1={ax} y1={ay} x2={ax} y2={beamY1} stroke={palette.ink} strokeWidth={1.6} />
                    <line x1={bx} y1={by} x2={bx} y2={beamY2} stroke={palette.ink} strokeWidth={1.6} />
                    <line x1={ax - 0.8} y1={beamY1} x2={bx + 0.8} y2={beamY2} stroke={palette.ink} strokeWidth={4.2} />
                  </g>
                );
              })}

              {/* Legato slurs and ties */}
              {piece.slurs &&
                row.notes.length > 0 &&
                piece.slurs.map((slur, si) => {
                  const rowFirstIdx = row.notes[0].index;
                  const rowLastIdx = row.notes[row.notes.length - 1].index;
                  if (slur.end < rowFirstIdx || slur.start > rowLastIdx) return null;

                  const partialLeft = slur.start < rowFirstIdx;
                  const partialRight = slur.end > rowLastIdx;
                  const startNote =
                    row.notes.find((n) => n.index === Math.max(slur.start, rowFirstIdx)) ?? row.notes[0];
                  const endNote =
                    row.notes.find((n) => n.index === Math.min(slur.end, rowLastIdx)) ??
                    row.notes[row.notes.length - 1];
                  if (startNote.index === endNote.index && !partialLeft && !partialRight) return null;

                  const spanned = row.notes.filter(
                    (n) => n.index >= startNote.index && n.index <= endNote.index
                  );
                  const avgPos =
                    spanned.reduce((acc, n) => acc + n.diatonicPos, 0) / Math.max(1, spanned.length);
                  // Curve away from stems: below noteheads when stems go up, above when stems go down
                  const dir: 1 | -1 = avgPos < 34 ? 1 : -1;
                  const isTie = slur.kind === 'tie';

                  const sx1 = partialLeft ? Math.max(layout.leftPad + layout.clefWidth + layout.keySigWidth + 10, startNote.x - 16) : startNote.x + (isTie ? 5 : 2);
                  const sx2 = partialRight ? Math.min(endX - 4, endNote.x + 18) : endNote.x - (isTie ? 5 : 2);
                  if (sx2 <= sx1 + 4) return null;

                  const offset = isTie ? 8 : 10;
                  const sy1 = yForPos(rowTop, startNote.diatonicPos) + dir * offset;
                  const sy2 = yForPos(rowTop, endNote.diatonicPos) + dir * offset;
                  const extremeY =
                    dir === 1
                      ? Math.max(...spanned.map((n) => yForPos(rowTop, n.diatonicPos)))
                      : Math.min(...spanned.map((n) => yForPos(rowTop, n.diatonicPos)));

                  const d = buildSlurPath(sx1, sy1, sx2, sy2, dir, isTie, extremeY);
                  return (
                    <path
                      key={`slur-${row.rowIndex}-${si}`}
                      d={d}
                      fill={palette.ink}
                      fillOpacity={printMode ? 0.95 : 0.85}
                      aria-hidden="true"
                    />
                  );
                })}

              {/* Notes */}
              {row.notes.map((pn) => {
                const evalInfo = printMode ? undefined : evaluations[pn.index];
                const isActive = !printMode && !isFinished && pn.index === currentIndex;
                const status = evalInfo?.status ?? 'pending';
                const inPracticeRange =
                  rangeStart !== undefined &&
                  rangeEnd !== undefined &&
                  pn.index >= rangeStart &&
                  pn.index <= rangeEnd;
                const outsideRange =
                  !printMode &&
                  rangeStart !== undefined &&
                  rangeEnd !== undefined &&
                  !inPracticeRange;
                const ny = yForPos(rowTop, pn.diatonicPos);
                const isHollow = pn.duration === 'whole' || pn.duration === 'half';
                const hasStem = pn.duration !== 'whole';
                const isBeamed = beamedSet.has(pn.index);
                const stemUp = pn.diatonicPos < 34;

                let noteColor = palette.ink;
                if (status === 'pure') noteColor = palette.pure;
                else if (status === 'adjusted') noteColor = palette.adjusted;
                else if (status === 'off' || status === 'missed') noteColor = palette.off;
                else if (isActive) noteColor = palette.activeStroke;

                // Ledger lines below E4 (30) and above F5 (38)
                const ledgerLines: number[] = [];
                if (pn.diatonicPos <= 28) {
                  for (let lp = 28; lp >= pn.diatonicPos; lp -= 2) ledgerLines.push(lp);
                } else if (pn.diatonicPos >= 40) {
                  for (let lp = 40; lp <= pn.diatonicPos; lp += 2) ledgerLines.push(lp);
                }

                // Live pitch offset dot for the active target note
                let liveDotY: number | null = null;
                let liveDotColor = palette.off;
                if (isActive && liveCents !== null && liveDetectedMidi !== null) {
                  const clampedCents = Math.max(-180, Math.min(180, liveCents));
                  // Move slightly up for sharp (+cents), down for flat (-cents)
                  liveDotY = ny - (clampedCents / 50) * 10;
                  if (Math.abs(liveCents) <= 15) liveDotColor = palette.pure;
                  else if (Math.abs(liveCents) <= 35) liveDotColor = palette.adjusted;
                  else liveDotColor = palette.off;
                }

                return (
                  <g
                    key={pn.index}
                    ref={isActive ? activeNoteRef : undefined}
                    onClick={printMode ? undefined : () => onSelectNote?.(pn.index)}
                    className={printMode ? undefined : 'cursor-pointer'}
                    style={outsideRange ? { opacity: 0.3 } : undefined}
                    role={printMode ? undefined : 'button'}
                    tabIndex={printMode ? undefined : 0}
                    aria-label={`Nuta ${pn.index + 1}: ${formatNoteName(pn.midi, notation, preferFlats, true)}, struna ${pn.stringName}, palec ${pn.finger}`}
                    onKeyDown={
                      printMode
                        ? undefined
                        : (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onSelectNote?.(pn.index);
                            }
                          }
                    }
                  >
                    {/* Active target column highlight */}
                    {isActive && (
                      <rect
                        x={pn.x - 19}
                        y={rowTop + 10}
                        width={38}
                        height={ROW_HEIGHT - 22}
                        rx={8}
                        fill={palette.activeBg}
                        stroke={palette.activeStroke}
                        strokeWidth={1.3}
                      />
                    )}

                    {/* Completed pure subtle highlight */}
                    {status === 'pure' && !isActive && (
                      <rect
                        x={pn.x - 15}
                        y={staffTopY - 12}
                        width={30}
                        height={staffBottomY - staffTopY + 24}
                        rx={6}
                        fill={palette.pureBg}
                      />
                    )}

                    {/* Ledger lines */}
                    {ledgerLines.map((lp) => (
                      <line
                        key={`led-${lp}`}
                        x1={pn.x - 12}
                        y1={yForPos(rowTop, lp)}
                        x2={pn.x + 12}
                        y2={yForPos(rowTop, lp)}
                        stroke={palette.line}
                        strokeWidth={1.25}
                      />
                    ))}

                    {/* Accidental (only when deviating from key signature) */}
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

                    {/* Stem + single eighth flag (if not beamed) */}
                    {hasStem && !isBeamed && (
                      <>
                        <line
                          x1={stemUp ? pn.x + 6.5 : pn.x - 6.5}
                          y1={ny}
                          x2={stemUp ? pn.x + 6.5 : pn.x - 6.5}
                          y2={stemUp ? ny - 34 : ny + 34}
                          stroke={noteColor}
                          strokeWidth={1.8}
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

                    {/* Note head */}
                    <ellipse
                      cx={pn.x}
                      cy={ny}
                      rx={7.2}
                      ry={5.3}
                      transform={`rotate(-18 ${pn.x} ${ny})`}
                      fill={isHollow ? palette.bg : noteColor}
                      stroke={noteColor}
                      strokeWidth={isHollow ? 2.2 : 1}
                    />

                    {/* Status mark above staff (color + explicit direction symbol) */}
                    {status === 'pure' && (
                      <text
                        x={pn.x}
                        y={rowTop + 22}
                        fontSize="12"
                        fontWeight="700"
                        fill={palette.pure}
                        textAnchor="middle"
                      >
                        ✓
                      </text>
                    )}
                    {status === 'missed' && (
                      <text
                        x={pn.x}
                        y={rowTop + 22}
                        fontSize="12"
                        fontWeight="700"
                        fill={palette.off}
                        textAnchor="middle"
                      >
                        ×
                      </text>
                    )}
                    {(status === 'adjusted' || status === 'off') && (
                      <text
                        x={pn.x}
                        y={rowTop + 22}
                        fontSize="13"
                        fontWeight="700"
                        fill={status === 'off' ? palette.off : palette.adjusted}
                        textAnchor="middle"
                      >
                        {evalInfo?.avgCents !== null && evalInfo?.avgCents !== undefined
                          ? evalInfo.avgCents < -5
                            ? '↑'
                            : evalInfo.avgCents > 5
                            ? '↓'
                            : '≈'
                          : '×'}
                      </text>
                    )}

                    {/* Finger number + string label above staff */}
                    {showFingerings && (
                      <text
                        x={pn.x}
                        y={rowTop + 36}
                        fontSize="11"
                        fontWeight={isActive ? '700' : '600'}
                        fill={isActive ? palette.activeStroke : palette.fingerText}
                        textAnchor="middle"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {pn.stringName}·{pn.finger}
                      </text>
                    )}

                    {/* Note name below staff */}
                    {showNoteNames && (
                      <text
                        x={pn.x}
                        y={rowTop + ROW_HEIGHT - 22}
                        fontSize="11"
                        fontWeight={isActive ? '700' : '500'}
                        fill={isActive ? palette.ink : palette.noteText}
                        textAnchor="middle"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {formatNoteName(pn.midi, notation, preferFlats, false)}
                      </text>
                    )}

                    {/* Live detected pitch dot hovering next to the active target note */}
                    {liveDotY !== null && (
                      <g aria-hidden="true">
                        <line
                          x1={pn.x + 12}
                          y1={ny}
                          x2={pn.x + 12}
                          y2={liveDotY}
                          stroke={liveDotColor}
                          strokeWidth={1.6}
                          strokeDasharray="2 2"
                        />
                        <circle
                          cx={pn.x + 12}
                          cy={liveDotY}
                          r={4.2}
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
          );
        })}
      </svg>
    </div>
  );
};
