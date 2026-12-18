import React from 'react';
import {
  VIOLIN_STRINGS,
  formatNoteName,
  getViolinFingering,
  midiToFreq,
} from '../music/theory';
import { NotationSystem, ScoreNote, ViolinStringName } from '../types';

export interface CompletedFingerMarker {
  string: ViolinStringName;
  semitones: number;
  finger: 0 | 1 | 2 | 3 | 4;
  label?: string;
}

interface ViolinFingerboardProps {
  targetNote: ScoreNote;
  detectedCents: number | null;
  detectedFreq: number | null;
  toleranceCents: number;
  a4: number;
  notation: NotationSystem;
  keySharps: number;
  hideTarget?: boolean;
  completedMarkers?: CompletedFingerMarker[];
  onPlayFinger?: (midi: number, stringName: ViolinStringName, finger: 0 | 1 | 2 | 3 | 4) => void;
}

const STRING_WIDTHS = [3.6, 2.8, 2.1, 1.4]; // G, D, A, E
const STRING_COLORS = ['#94a3b8', '#a8b5c7', '#cbd5e1', '#e2e8f0'];
const SEMITONE_POSITIONS = [0, 1, 2, 3, 4, 5, 6, 7];

// Subtle first-position reference tape markers (semitones from open string)
const TAPE_SEMITONES = [
  { semi: 2, label: '1' },
  { semi: 4, label: '2' },
  { semi: 5, label: '3' },
  { semi: 7, label: '4' },
];

export const ViolinFingerboard: React.FC<ViolinFingerboardProps> = ({
  targetNote,
  detectedCents,
  detectedFreq,
  toleranceCents,
  a4,
  notation,
  keySharps,
  hideTarget = false,
  completedMarkers = [],
  onPlayFinger,
}) => {
  const target = getViolinFingering(targetNote.midi, targetNote.string, targetNote.finger);
  const preferFlats = keySharps < 0;

  const W = 280;
  const H = 372;
  const nutY = 48;
  const bottomY = 336;
  const boardX = 48;
  const boardW = 184;
  const stringX = (idx: number) => boardX + 22 + idx * ((boardW - 44) / 3);
  const yForSemiFloat = (semi: number) => nutY + (Math.max(0, Math.min(7.5, semi)) / 7.5) * (bottomY - nutY);

  const targetStrIdx = VIOLIN_STRINGS.findIndex((s) => s.name === target.string);
  const targetY = yForSemiFloat(target.semitones);
  const targetX = stringX(targetStrIdx >= 0 ? targetStrIdx : 2);

  // Live dot position along the target string based on cent offset
  let liveY: number | null = null;
  let liveColor = '#6b9be0';
  let liveIsOk = false;
  if (detectedFreq && detectedCents !== null && Math.abs(detectedCents) <= 150) {
    const semiFloat = target.semitones + detectedCents / 100;
    liveY = Math.max(nutY - 4, Math.min(bottomY + 4, yForSemiFloat(semiFloat)));
    if (Math.abs(detectedCents) <= toleranceCents) {
      liveColor = '#a4e01a';
      liveIsOk = true;
    } else if (Math.abs(detectedCents) <= 35) {
      liveColor = '#f0c04a';
    } else {
      liveColor = '#ff5e57';
    }
  }

  return (
    <div className="bg-[#141923] border border-[#293345] rounded-xl p-4 flex flex-col h-full">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="text-sm font-semibold text-[#f1f5f9]">Podstrunnica (I pozycja)</h3>
        <span className="text-xs text-[#8fa0b5] font-mono tabular-nums">
          Kliknij, aby posłuchać
        </span>
      </div>

      <div className="flex-1 flex items-center justify-center">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full max-w-[270px] h-auto select-none"
          role="img"
          aria-label="Podstrunnica skrzypiec w pierwszej pozycji"
        >
          {/* Ebony fingerboard silhouette (subtle taper) */}
          <polygon
            points={`${boardX + 6},${nutY} ${boardX + boardW - 6},${nutY} ${boardX + boardW + 6},${bottomY} ${boardX - 6},${bottomY}`}
            fill="#0d1016"
            stroke="#293345"
            strokeWidth={1.5}
          />

          {/* Nut (Prożek) */}
          <rect
            x={boardX + 4}
            y={nutY - 7}
            width={boardW - 8}
            height={7}
            rx={2}
            fill="#cbd5e1"
          />
          <text x={boardX - 10} y={nutY - 1} fontSize="10" fill="#8fa0b5" textAnchor="end">
            Prożek
          </text>

          {/* Reference tape lines for fingers 1, 2(high), 3, 4 */}
          {TAPE_SEMITONES.map((tape) => {
            const y = yForSemiFloat(tape.semi);
            return (
              <g key={tape.semi}>
                <line
                  x1={boardX + 4}
                  y1={y}
                  x2={boardX + boardW - 4}
                  y2={y}
                  stroke="#38465e"
                  strokeWidth={1.2}
                  strokeDasharray="4 4"
                />
                <text
                  x={boardX - 12}
                  y={y + 4}
                  fontSize="11"
                  fill="#8fa0b5"
                  textAnchor="end"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {tape.label}.
                </text>
              </g>
            );
          })}

          {/* Open string labels above nut */}
          {VIOLIN_STRINGS.map((str, idx) => {
            const x = stringX(idx);
            const isActiveString = str.name === target.string;
            return (
              <text
                key={str.name}
                x={x}
                y={26}
                fontSize="15"
                fontWeight="700"
                fill={isActiveString ? '#a4e01a' : '#8fa0b5'}
                textAnchor="middle"
                className="cursor-pointer"
                onClick={() => onPlayFinger?.(str.midi, str.name, 0)}
              >
                {str.name}
              </text>
            );
          })}

          {/* 4 strings (slightly fanned toward bridge) */}
          {VIOLIN_STRINGS.map((str, idx) => {
            const xTop = stringX(idx);
            const xBot = xTop + (idx - 1.5) * 4;
            const isActive = str.name === target.string;
            return (
              <line
                key={`s-${str.name}`}
                x1={xTop}
                y1={nutY}
                x2={xBot}
                y2={bottomY}
                stroke={isActive ? '#6b9be0' : STRING_COLORS[idx]}
                strokeOpacity={isActive ? 0.95 : 0.45}
                strokeWidth={STRING_WIDTHS[idx]}
              />
            );
          })}

          {/* Invisible interactive click targets for every semitone on every string */}
          {VIOLIN_STRINGS.map((str, sIdx) => {
            const xTop = stringX(sIdx);
            return SEMITONE_POSITIONS.map((semi) => {
              const midi = str.midi + semi;
              const y = yForSemiFloat(semi);
              const x = xTop + (sIdx - 1.5) * 4 * (semi / 7.5);
              const finger: 0 | 1 | 2 | 3 | 4 =
                semi === 0 ? 0 : semi <= 2 ? 1 : semi <= 4 ? 2 : semi <= 5 ? 3 : 4;
              const isTarget = str.name === target.string && semi === target.semitones;
              return (
                <g
                  key={`hit-${str.name}-${semi}`}
                  onClick={() => onPlayFinger?.(midi, str.name, finger)}
                  className="cursor-pointer group"
                >
                  <circle
                    cx={x}
                    cy={y}
                    r={isTarget ? 18 : 13}
                    fill="transparent"
                  />
                  {!isTarget && (
                    <circle
                      cx={x}
                      cy={y}
                      r={3.5}
                      fill="#46536a"
                      className="opacity-35 hover:opacity-100 transition-opacity"
                    />
                  )}
                </g>
              );
            });
          })}

          {/* Completed markers (e.g. already found strings in Find Note drill) */}
          {completedMarkers.map((mk) => {
            const sIdx = VIOLIN_STRINGS.findIndex((s) => s.name === mk.string);
            if (sIdx < 0) return null;
            const x = stringX(sIdx) + (sIdx - 1.5) * 4 * (mk.semitones / 7.5);
            const y = mk.semitones === 0 ? nutY - 3 : yForSemiFloat(mk.semitones);
            return (
              <g key={`done-${mk.string}-${mk.semitones}`} pointerEvents="none">
                <circle
                  cx={x}
                  cy={y}
                  r={12}
                  fill="#a4e01a"
                  stroke="#0b1905"
                  strokeWidth={2}
                />
                <text
                  x={x}
                  y={y + 4}
                  fontSize="11"
                  fontWeight="700"
                  fill="#0b1905"
                  textAnchor="middle"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {mk.finger}
                </text>
              </g>
            );
          })}

          {/* Target note ring */}
          {!hideTarget &&
            (() => {
              const x = targetX + (targetStrIdx - 1.5) * 4 * (target.semitones / 7.5);
              const label = formatNoteName(targetNote.midi, notation, preferFlats, false);
              return (
                <g pointerEvents="none">
                  <circle
                    cx={x}
                    cy={target.semitones === 0 ? nutY - 3 : targetY}
                    r={15}
                    fill={liveIsOk ? '#a4e01a' : '#1c2330'}
                    stroke={liveIsOk ? '#a4e01a' : '#6b9be0'}
                    strokeWidth={2.8}
                  />
                  <text
                    x={x}
                    y={(target.semitones === 0 ? nutY - 3 : targetY) + 4.5}
                    fontSize="13"
                    fontWeight="700"
                    fill={liveIsOk ? '#0b1905' : '#f1f5f9'}
                    textAnchor="middle"
                    style={{ fontFamily: 'var(--font-mono)' }}
                  >
                    {target.finger}
                  </text>
                  <text
                    x={boardX + boardW + 12}
                    y={(target.semitones === 0 ? nutY - 3 : targetY) + 4}
                    fontSize="12"
                    fontWeight="600"
                    fill={liveIsOk ? '#a4e01a' : '#6b9be0'}
                    style={{ fontFamily: 'var(--font-mono)' }}
                  >
                    {label}
                  </text>
                </g>
              );
            })()}

          {/* Live pitch indicator dot + correction arrow */}
          {!hideTarget && liveY !== null && !liveIsOk && (
            <g pointerEvents="none">
              {(() => {
                const x = targetX + (targetStrIdx - 1.5) * 4 * (target.semitones / 7.5);
                const tY = target.semitones === 0 ? nutY - 3 : targetY;
                const dir = liveY < tY ? 1 : -1;
                return (
                  <>
                    <line
                      x1={x}
                      y1={liveY}
                      x2={x}
                      y2={tY - dir * 16}
                      stroke={liveColor}
                      strokeWidth={2.5}
                      strokeLinecap="round"
                    />
                    <circle
                      cx={x}
                      cy={liveY}
                      r={7}
                      fill={liveColor}
                      stroke="#0b0e14"
                      strokeWidth={2}
                    />
                  </>
                );
              })()}
            </g>
          )}

          {/* Orientation cues */}
          <text x={W / 2} y={bottomY + 22} fontSize="11" fill="#8fa0b5" textAnchor="middle">
            ↓ wyższy dźwięk (bliżej podstawka)
          </text>
          <text x={W / 2} y={10} fontSize="10" fill="#8fa0b5" textAnchor="middle">
            niższy dźwięk (bliżej główki)
          </text>
        </svg>
      </div>

      <div className="pt-2 border-t border-[#293345] flex items-center justify-between text-xs text-[#8fa0b5]">
        <span>
          Struna <strong className="text-[#f1f5f9]">{target.string}</strong>
          <span className="mx-1.5" aria-hidden="true">·</span>
          {hideTarget ? 'ukryte palcowanie' : target.finger === 0 ? 'pusta' : `${target.finger}. palec`}
        </span>
        <span className="font-mono tabular-nums">
          {hideTarget ? '— Hz' : `${midiToFreq(targetNote.midi, a4).toFixed(1)} Hz`}
        </span>
      </div>
    </div>
  );
};
