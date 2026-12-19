import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Play,
  Target,
  Trash2,
  TrendingUp,
  Upload,
  Volume2,
} from 'lucide-react';
import { formatNoteName, midiToFreq } from '../music/theory';
import { playReferenceTone } from '../audio/engine';
import { exportBackupJson, importBackupJson } from '../storage';
import {
  AppSettings,
  FindNoteStats,
  Piece,
  PracticeRecord,
  PracticeSession,
  ViolinStringName,
} from '../types';

interface ProgressViewProps {
  sessions: PracticeSession[];
  records: Record<string, PracticeRecord>;
  findStats: FindNoteStats;
  pieces: Piece[];
  settings: AppSettings;
  onPracticePiece: (piece: Piece) => void;
  onGoToFindNote: () => void;
  onClearHistory: () => void;
  onBackupImported: (data: {
    settings?: AppSettings;
    customPieces?: Piece[];
    records?: Record<string, PracticeRecord>;
    sessions?: PracticeSession[];
    findStats?: FindNoteStats;
  }) => void;
}

const STRING_ORDER: ViolinStringName[] = ['G', 'D', 'A', 'E'];

function computeDayStreak(sessions: PracticeSession[]): number {
  if (sessions.length === 0) return 0;
  const days = new Set<string>();
  for (const s of sessions) {
    const d = new Date(s.timestamp);
    if (!Number.isNaN(d.getTime())) {
      days.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`);
    }
  }
  const today = new Date();
  let streak = 0;
  for (let i = 0; i < 365; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (days.has(key)) streak++;
    else if (i === 0) continue; // still keep streak if practiced yesterday
    else break;
  }
  return streak;
}

export const ProgressView: React.FC<ProgressViewProps> = ({
  sessions,
  records,
  findStats,
  pieces,
  settings,
  onPracticePiece,
  onGoToFindNote,
  onClearHistory,
  onBackupImported,
}) => {
  const [confirmClear, setConfirmClear] = useState(false);
  const [backupMsg, setBackupMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const handleExportBackup = () => {
    try {
      const json = exportBackupJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `skrzypce-studio-kopia-${dateStamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupMsg({ text: 'Zapisano kopię zapasową (plik .json). Możesz ją schować w iCloud / Plikach.' });
    } catch {
      setBackupMsg({ text: 'Nie udało się utworzyć kopii zapasowej.', isError: true });
    }
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = importBackupJson(text);
      if (res.error) {
        setBackupMsg({ text: res.error, isError: true });
        return;
      }
      onBackupImported({
        settings: res.settings,
        customPieces: res.customPieces,
        records: res.records,
        sessions: res.sessions,
        findStats: res.findStats,
      });
      setBackupMsg({
        text: `Przywrócono kopię zapasową (nowe sesje: ${res.addedSessions ?? 0}, nowe utwory/etiudy: ${res.addedPieces ?? 0}).`,
      });
    } catch {
      setBackupMsg({ text: 'Nie udało się odczytać pliku kopii.', isError: true });
    } finally {
      if (backupInputRef.current) backupInputRef.current.value = '';
    }
  };

  const analytics = useMemo(() => {
    const totalSessions = sessions.length;
    const totalNotes = sessions.reduce((acc, s) => acc + s.totalNotes, 0);
    const avgAccuracy =
      totalSessions > 0
        ? Math.round(sessions.reduce((acc, s) => acc + s.accuracy, 0) / totalSessions)
        : 0;
    const avgAbsCents =
      totalSessions > 0
        ? Math.round(sessions.reduce((acc, s) => acc + s.avgAbsCents, 0) / totalSessions)
        : 0;

    // Trend: compare average of last 3 sessions vs first 3 sessions
    let accuracyDelta: number | null = null;
    if (totalSessions >= 2) {
      const n = Math.min(3, Math.floor(totalSessions / 2));
      const firstAvg =
        sessions.slice(0, n).reduce((a, b) => a + b.accuracy, 0) / n;
      const lastAvg =
        sessions.slice(-n).reduce((a, b) => a + b.accuracy, 0) / n;
      accuracyDelta = Math.round(lastAvg - firstAvg);
    }

    // Aggregate per-finger bias (1..4)
    const fingerAgg: Record<number, { sumCents: number; sumAbs: number; count: number }> = {
      1: { sumCents: 0, sumAbs: 0, count: 0 },
      2: { sumCents: 0, sumAbs: 0, count: 0 },
      3: { sumCents: 0, sumAbs: 0, count: 0 },
      4: { sumCents: 0, sumAbs: 0, count: 0 },
    };
    const stringAgg: Record<ViolinStringName, { sumCents: number; sumAbs: number; count: number }> = {
      G: { sumCents: 0, sumAbs: 0, count: 0 },
      D: { sumCents: 0, sumAbs: 0, count: 0 },
      A: { sumCents: 0, sumAbs: 0, count: 0 },
      E: { sumCents: 0, sumAbs: 0, count: 0 },
    };
    const noteMap = new Map<
      string,
      { midi: number; string: ViolinStringName; finger: number; sumCents: number; sumAbs: number; count: number }
    >();

    for (const s of sessions) {
      for (const fKey of ['1', '2', '3', '4']) {
        const fs = s.fingerStats[fKey];
        if (fs && fs.count > 0) {
          const f = Number(fKey);
          fingerAgg[f].sumCents += fs.sumCents;
          fingerAgg[f].sumAbs += fs.sumAbsCents;
          fingerAgg[f].count += fs.count;
        }
      }
      for (const str of STRING_ORDER) {
        const ss = s.stringStats[str];
        if (ss && ss.count > 0) {
          stringAgg[str].sumCents += ss.sumCents;
          stringAgg[str].sumAbs += ss.sumAbsCents;
          stringAgg[str].count += ss.count;
        }
      }
      for (const pn of s.problemNotes) {
        const key = `${pn.midi}-${pn.string}-${pn.finger}`;
        const cur = noteMap.get(key) ?? {
          midi: pn.midi,
          string: pn.string,
          finger: pn.finger,
          sumCents: 0,
          sumAbs: 0,
          count: 0,
        };
        cur.sumCents += pn.avgCents * pn.count;
        cur.sumAbs += Math.abs(pn.avgCents) * pn.count;
        cur.count += pn.count;
        noteMap.set(key, cur);
      }
    }

    const fingerRows = [1, 2, 3, 4].map((f) => {
      const a = fingerAgg[f];
      return {
        finger: f,
        count: a.count,
        avgCents: a.count > 0 ? Math.round(a.sumCents / a.count) : 0,
        avgAbs: a.count > 0 ? Math.round(a.sumAbs / a.count) : 0,
      };
    });

    const stringRows = STRING_ORDER.map((str) => {
      const a = stringAgg[str];
      return {
        string: str,
        count: a.count,
        avgCents: a.count > 0 ? Math.round(a.sumCents / a.count) : 0,
        avgAbs: a.count > 0 ? Math.round(a.sumAbs / a.count) : 0,
      };
    });

    const worstNotes = Array.from(noteMap.values())
      .map((n) => ({
        midi: n.midi,
        string: n.string,
        finger: n.finger,
        count: n.count,
        avgCents: Math.round(n.sumCents / n.count),
        avgAbs: Math.round(n.sumAbs / n.count),
      }))
      .sort((a, b) => b.count * b.avgAbs - a.count * a.avgAbs)
      .slice(0, 6);

    // Build concrete, actionable Polish coaching tips
    const suggestions: Array<{
      title: string;
      detail: string;
      actionLabel?: string;
      piece?: Piece;
    }> = [];

    const worstFinger = [...fingerRows]
      .filter((f) => f.count >= 2 && f.avgAbs >= 10)
      .sort((a, b) => b.avgAbs - a.avgAbs)[0];

    if (worstFinger) {
      const dir = worstFinger.avgCents < 0 ? 'zaniżasz' : 'zawyżasz';
      const tip =
        worstFinger.avgCents < 0
          ? 'stawiaj go minimalnie wyżej (bliżej podstawka).'
          : 'cofaj go lekko bliżej prożka.';
      const targetPiece =
        worstFinger.finger === 4
          ? pieces.find((p) => p.id === 'etude-finger-independence')
          : worstFinger.finger === 2
          ? pieces.find((p) => p.id === 'etude-half-steps')
          : pieces.find((p) => p.id === 'finger-drill-a');

      suggestions.push({
        title: `${worstFinger.finger}. palec wymaga uwagi (śr. ±${worstFinger.avgAbs}¢)`,
        detail: `Najczęściej ${dir} ${worstFinger.finger}. palec (${worstFinger.avgCents > 0 ? '+' : ''}${worstFinger.avgCents}¢ z ${worstFinger.count} nut) — ${tip}`,
        actionLabel: targetPiece ? `Ćwicz: ${targetPiece.title}` : undefined,
        piece: targetPiece,
      });
    }

    const worstString = [...stringRows]
      .filter((s) => s.count >= 3 && s.avgAbs >= 10)
      .sort((a, b) => b.avgAbs - a.avgAbs)[0];

    if (worstString) {
      const crossEtude = pieces.find((p) => p.id === 'etude-string-crossings');
      suggestions.push({
        title: `Struna ${worstString.string} ma największy rozrzut (±${worstString.avgAbs}¢)`,
        detail: `Poćwicz spokojne zmiany smyczka i ustawienie palców na strunie ${worstString.string} w trybie Practice (65% tempa).`,
        actionLabel: crossEtude ? 'Etiuda na przeskoki strun' : undefined,
        piece: crossEtude,
      });
    }

    // Recommend lowest-accuracy practiced piece or next unpracticed piece
    const weakestRecord = Object.values(records)
      .filter((r) => r.bestAccuracy < 85)
      .sort((a, b) => a.bestAccuracy - b.bestAccuracy)[0];

    if (weakestRecord) {
      const p = pieces.find((x) => x.id === weakestRecord.pieceId);
      if (p) {
        suggestions.push({
          title: `Warto powtórzyć: ${p.title} (rekord ${weakestRecord.bestAccuracy}%)`,
          detail: 'Spróbuj uruchomić tryb Ćwicz (pętla) w wolniejszym tempie na najtrudniejszych nutach.',
          actionLabel: 'Otwórz w walidatorze',
          piece: p,
        });
      }
    }

    if (suggestions.length === 0 && totalSessions > 0) {
      const unpracticed = pieces.find((p) => !records[p.id]);
      suggestions.push({
        title: 'Bardzo równa intonacja!',
        detail: unpracticed
          ? `Świetnie sobie radzisz (śr. ${avgAccuracy}%). Czas spróbować czegoś nowego.`
          : 'Wszystkie zapisane utwory przećwiczone — dodaj nową etiudę lub piosenkę w zakładce Utwory.',
        actionLabel: unpracticed ? `Zagraj: ${unpracticed.title}` : undefined,
        piece: unpracticed,
      });
    }

    return {
      totalSessions,
      totalNotes,
      avgAccuracy,
      avgAbsCents,
      accuracyDelta,
      streakDays: computeDayStreak(sessions),
      fingerRows,
      stringRows,
      worstNotes,
      suggestions,
      recentSessions: [...sessions].reverse().slice(0, 12),
    };
  }, [sessions, records, pieces]);

  const hasData = sessions.length > 0 || findStats.totalStringsHit > 0;

  // Mini SVG chart coordinates (last 16 sessions)
  const chartSessions = sessions.slice(-16);
  const chartW = 560;
  const chartH = 148;
  const padX = 28;
  const padY = 18;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#f1f5f9]">
            Twoje postępy i wskazówki
          </h1>
          <p className="text-sm text-[#8fa0b5] mt-1">
            Aplikacja automatycznie zbiera statystyki intonacji i podpowiada, co ćwiczyć dalej. Dane zapisują się lokalnie na urządzeniu.
          </p>
        </div>

        {hasData && (
          <div>
            {confirmClear ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[#f0c04a]">Usunąć całą historię?</span>
                <button
                  type="button"
                  onClick={() => {
                    onClearHistory();
                    setConfirmClear(false);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#ff5e57] text-white font-semibold cursor-pointer"
                >
                  Tak, usuń
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-3 py-1.5 rounded-lg bg-[#1c2330] border border-[#293345] text-[#cbd5e1] cursor-pointer"
                >
                  Anuluj
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1c2330] border border-[#293345] text-xs text-[#8fa0b5] hover:text-[#ff5e57] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Wyczyść historię
              </button>
            )}
          </div>
        )}
      </div>

      {/* Local backup bar (portable .json independent of browser updates or domain changes) */}
      <div className="bg-[#141923] border border-[#293345] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className="text-[#8fa0b5]">
          Dane zostają po aktualizacjach aplikacji na tym samym adresie. Zrób kopię, aby przenieść postępy np. między telefonem a komputerem:
        </span>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportBackup}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1c2330] border border-[#293345] text-[#f1f5f9] hover:border-[#6b9be0] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#6b9be0]" />
            Eksportuj kopię
          </button>
          <input
            ref={backupInputRef}
            type="file"
            onChange={handleImportBackup}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => backupInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1c2330] border border-[#293345] text-[#f1f5f9] hover:border-[#a4e01a] cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[#a4e01a]" />
            Przywróć z pliku
          </button>
        </div>
      </div>

      {backupMsg && (
        <div
          className={`rounded-lg px-3.5 py-2 text-xs border ${
            backupMsg.isError
              ? 'bg-[#ff5e57]/12 border-[#ff5e57]/50 text-[#ff9f9b]'
              : 'bg-[#a4e01a]/12 border-[#a4e01a]/50 text-[#a4e01a]'
          }`}
        >
          {backupMsg.text}
        </div>
      )}

      {!hasData ? (
        <div className="bg-[#141923] border border-[#293345] rounded-xl p-8 text-center space-y-4">
          <div className="text-lg font-semibold text-[#f1f5f9]">
            Brak zapisanych sesji ćwiczeń
          </div>
          <p className="text-sm text-[#8fa0b5] max-w-md mx-auto">
            Zagraj dowolną gamę, etiudę lub utwór do końca w zakładce <strong className="text-[#f1f5f9]">Nauka</strong> albo znajdź kilka dźwięków w zakładce <strong className="text-[#f1f5f9]">Dźwięki</strong>. Pojawi się tutaj analiza Twoich palców, strun i trend postępów.
          </p>
          <div className="flex flex-wrap justify-center gap-2.5 pt-1">
            {pieces[0] && (
              <button
                type="button"
                onClick={() => onPracticePiece(pieces[2] ?? pieces[0])}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-xl bg-[#a4e01a] text-[#0d1f05] cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                Rozpocznij grę
              </button>
            )}
            <button
              type="button"
              onClick={onGoToFindNote}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-xl bg-[#1c2330] border border-[#293345] text-[#f1f5f9] cursor-pointer"
            >
              <Target className="w-4 h-4" />
              Ćwicz dźwięki (I pozycja)
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#141923] border border-[#293345] rounded-xl p-4">
              <div className="text-xs text-[#8fa0b5]">Sesje gry</div>
              <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#f1f5f9] mt-1">
                {analytics.totalSessions}
              </div>
              <div className="text-xs text-[#6b9be0] mt-1 font-mono tabular-nums">
                {analytics.totalNotes} ocenionych nut
              </div>
            </div>

            <div className="bg-[#141923] border border-[#293345] rounded-xl p-4">
              <div className="text-xs text-[#8fa0b5]">Średnia dokładność</div>
              <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#a4e01a] mt-1">
                {analytics.totalSessions > 0 ? `${analytics.avgAccuracy}%` : '—'}
              </div>
              <div className="text-xs mt-1 font-mono tabular-nums">
                {analytics.accuracyDelta !== null ? (
                  <span className={analytics.accuracyDelta >= 0 ? 'text-[#a4e01a]' : 'text-[#f0c04a]'}>
                    {analytics.accuracyDelta >= 0 ? `+${analytics.accuracyDelta}%` : `${analytics.accuracyDelta}%`} trend
                  </span>
                ) : (
                  <span className="text-[#8fa0b5]">±{analytics.avgAbsCents}¢ śr. błąd</span>
                )}
              </div>
            </div>

            <div className="bg-[#141923] border border-[#293345] rounded-xl p-4">
              <div className="text-xs text-[#8fa0b5]">Seria dni</div>
              <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#f0c04a] mt-1">
                {analytics.streakDays}
              </div>
              <div className="text-xs text-[#8fa0b5] mt-1">
                {analytics.streakDays === 1 ? 'dzień ćwiczeń' : 'dni z rzędu'}
              </div>
            </div>

            <div className="bg-[#141923] border border-[#293345] rounded-xl p-4">
              <div className="text-xs text-[#8fa0b5]">Ćwiczenie „Dźwięki”</div>
              <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#6b9be0] mt-1">
                {findStats.totalNotesCompleted}
              </div>
              <div className="text-xs text-[#8fa0b5] mt-1 font-mono tabular-nums">
                {findStats.totalStringsHit} trafionych strun
              </div>
            </div>
          </div>

          {/* Coaching Suggestions */}
          {analytics.suggestions.length > 0 && (
            <div className="bg-[#141923] border border-[#6b9be0]/50 rounded-xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#f1f5f9]">
                <TrendingUp className="w-4 h-4 text-[#a4e01a]" />
                Co poprawić w najbliższych ćwiczeniach
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {analytics.suggestions.map((s, idx) => (
                  <div
                    key={idx}
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg p-3.5 flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <div className="text-sm font-semibold text-[#f1f5f9]">{s.title}</div>
                      <p className="text-xs text-[#8fa0b5] mt-1 leading-relaxed">{s.detail}</p>
                    </div>
                    {s.piece && s.actionLabel && (
                      <button
                        type="button"
                        onClick={() => onPracticePiece(s.piece!)}
                        className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#6b9be0]/20 border border-[#6b9be0]/60 text-[#6b9be0] hover:bg-[#6b9be0] hover:text-[#06142b] transition cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        {s.actionLabel}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Progress Chart */}
          {chartSessions.length >= 2 && (
            <div className="bg-[#141923] border border-[#293345] rounded-xl p-4 sm:p-5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <h2 className="text-sm font-semibold text-[#f1f5f9]">
                  Dokładność ostatnich {chartSessions.length} sesji
                </h2>
                <span className="font-mono text-[#8fa0b5]">0% – 100%</span>
              </div>
              <svg
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="w-full h-36 sm:h-44 select-none"
                role="img"
                aria-label="Wykres dokładności w kolejnych sesjach"
              >
                {[0, 50, 100].map((val) => {
                  const y = chartH - padY - (val / 100) * (chartH - 2 * padY);
                  return (
                    <g key={val}>
                      <line
                        x1={padX}
                        y1={y}
                        x2={chartW - 10}
                        y2={y}
                        stroke="#293345"
                        strokeDasharray={val === 50 ? '4 4' : undefined}
                      />
                      <text
                        x={padX - 6}
                        y={y + 4}
                        fontSize="10"
                        fill="#8fa0b5"
                        textAnchor="end"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {val}
                      </text>
                    </g>
                  );
                })}
                {(() => {
                  const stepX = (chartW - padX - 18) / Math.max(1, chartSessions.length - 1);
                  const pts = chartSessions.map((s, i) => ({
                    x: padX + 4 + i * stepX,
                    y: chartH - padY - (s.accuracy / 100) * (chartH - 2 * padY),
                    s,
                  }));
                  const polyline = pts.map((p) => `${p.x},${p.y}`).join(' ');
                  return (
                    <>
                      <polyline
                        fill="none"
                        stroke="#6b9be0"
                        strokeWidth={2.5}
                        strokeLinejoin="round"
                        points={polyline}
                      />
                      {pts.map((p, i) => (
                        <circle
                          key={i}
                          cx={p.x}
                          cy={p.y}
                          r={4}
                          fill={p.s.accuracy >= 80 ? '#a4e01a' : p.s.accuracy >= 55 ? '#f0c04a' : '#ff5e57'}
                          stroke="#0b0e14"
                          strokeWidth={1.5}
                        >
                          <title>{`${p.s.pieceTitle}: ${p.s.accuracy}%`}</title>
                        </circle>
                      ))}
                    </>
                  );
                })()}
              </svg>
            </div>
          )}

          {/* Finger & String Bias Analysis */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[#141923] border border-[#293345] rounded-xl p-4 sm:p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#f1f5f9]">
                Analiza palców (1–4)
              </h2>
              <div className="space-y-2.5 text-xs">
                {analytics.fingerRows.map((row) => {
                  const pct = Math.max(0, Math.min(100, 50 + (row.avgCents / 35) * 50));
                  const statusColor =
                    row.count === 0
                      ? '#64748b'
                      : row.avgAbs <= 10
                      ? '#a4e01a'
                      : row.avgCents < 0
                      ? '#f0c04a'
                      : '#ff5e57';
                  return (
                    <div key={row.finger} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[#cbd5e1]">
                          {row.finger}. palec
                          <span className="text-[#64748b] ml-1.5 font-mono">({row.count}×)</span>
                        </span>
                        <span className="font-mono tabular-nums" style={{ color: statusColor }}>
                          {row.count === 0
                            ? 'brak danych'
                            : row.avgAbs <= 10
                            ? `czysto (±${row.avgAbs}¢)`
                            : row.avgCents < 0
                            ? `↑ wyżej (${row.avgCents}¢)`
                            : `↓ niżej (+${row.avgCents}¢)`}
                        </span>
                      </div>
                      <div className="relative h-2.5 rounded-full bg-[#0b0e14] border border-[#293345]">
                        <div className="absolute left-1/2 top-0 bottom-0 w-px bg-[#a4e01a]/70" />
                        {row.count > 0 && (
                          <div
                            className="absolute top-0 bottom-0 w-2.5 -translate-x-1/2 rounded-full"
                            style={{ left: `${pct}%`, backgroundColor: statusColor }}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-between text-[11px] font-mono text-[#64748b] pt-1">
                <span>za nisko (↑ wyżej)</span>
                <span>idealnie</span>
                <span>za wysoko (↓ niżej)</span>
              </div>
            </div>

            <div className="bg-[#141923] border border-[#293345] rounded-xl p-4 sm:p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#f1f5f9]">
                Analiza strun (G, D, A, E)
              </h2>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                {analytics.stringRows.map((row) => {
                  const findS = findStats.byString[row.string];
                  const hasAny = row.count > 0 || findS.count > 0;
                  const good = row.count > 0 && row.avgAbs <= 12;
                  return (
                    <div
                      key={row.string}
                      className="bg-[#0b0e14] border border-[#293345] rounded-lg p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#f1f5f9]">Struna {row.string}</span>
                        {row.count > 0 && (
                          <span className="font-mono text-[11px]" style={{ color: good ? '#a4e01a' : '#f0c04a' }}>
                            ±{row.avgAbs}¢
                          </span>
                        )}
                      </div>
                      <div className="text-[#8fa0b5]">
                        {!hasAny ? (
                          'Jeszcze brak danych'
                        ) : (
                          <>
                            {row.count > 0 && <div>Walidator: {row.count} nut</div>}
                            {findS.count > 0 && (
                              <div>Dźwięki: {findS.count}× (śr. ±{Math.round(findS.sumAbsCents / findS.count)}¢)</div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Hardest Notes & Recent Sessions */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[#141923] border border-[#293345] rounded-xl p-4 sm:p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#f1f5f9]">
                Najczęściej poprawiane nuty
              </h2>
              {analytics.worstNotes.length === 0 ? (
                <p className="text-xs text-[#8fa0b5]">Brak powtarzających się błędów — dobra robota!</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {analytics.worstNotes.map((n) => (
                    <button
                      key={`${n.midi}-${n.string}-${n.finger}`}
                      type="button"
                      onClick={() => playReferenceTone(midiToFreq(n.midi, settings.a4), 1.0, 0.22)}
                      className="w-full flex items-center justify-between bg-[#0b0e14] border border-[#293345] hover:border-[#6b9be0] rounded-lg px-3 py-2 cursor-pointer transition"
                    >
                      <span className="flex items-center gap-2">
                        <Volume2 className="w-3.5 h-3.5 text-[#6b9be0]" />
                        <strong className="font-mono text-[#f1f5f9]">
                          {formatNoteName(n.midi, settings.notation, false, true)}
                        </strong>
                        <span className="text-[#8fa0b5]">
                          {n.string} · {n.finger === 0 ? 'pusta' : `${n.finger}. palec`} · {n.count}×
                        </span>
                      </span>
                      <span className={`inline-flex items-center gap-1 font-mono ${n.avgCents < 0 ? 'text-[#f0c04a]' : 'text-[#ff5e57]'}`}>
                        {n.avgCents < 0 ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />}
                        {n.avgCents > 0 ? `+${n.avgCents}` : n.avgCents}¢
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-[#141923] border border-[#293345] rounded-xl p-4 sm:p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#f1f5f9]">
                Ostatnie sesje
              </h2>
              {analytics.recentSessions.length === 0 ? (
                <p className="text-xs text-[#8fa0b5]">Zakończ pierwszy utwór, aby zobaczyć historię.</p>
              ) : (
                <div className="divide-y divide-[#293345] text-xs">
                  {analytics.recentSessions.map((s) => {
                    const dt = new Date(s.timestamp);
                    const dateLabel = Number.isNaN(dt.getTime())
                      ? ''
                      : dt.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' });
                    return (
                      <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[#f1f5f9] font-medium truncate">{s.pieceTitle}</div>
                          <div className="text-[#64748b] font-mono">
                            {dateLabel} · ±{s.avgAbsCents}¢ · {s.pureCount}/{s.totalNotes} czystych
                          </div>
                        </div>
                        <span
                          className={`font-mono font-semibold tabular-nums shrink-0 ${
                            s.accuracy >= 80
                              ? 'text-[#a4e01a]'
                              : s.accuracy >= 55
                              ? 'text-[#f0c04a]'
                              : 'text-[#ff5e57]'
                          }`}
                        >
                          {s.accuracy}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
