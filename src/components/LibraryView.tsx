import React, { useMemo, useState } from 'react';
import { Plus, Trash2, Play, X } from 'lucide-react';
import {
  getKeyDisplayLabel,
  getKeySharps,
  parseCustomNotes,
} from '../music/theory';
import {
  NotationSystem,
  Piece,
  PieceCategory,
  PracticeRecord,
} from '../types';
import { SheetMusic } from './SheetMusic';

interface LibraryViewProps {
  pieces: Piece[];
  records: Record<string, PracticeRecord>;
  notation: NotationSystem;
  lightStaff: boolean;
  onPracticePiece: (piece: Piece) => void;
  onAddCustomPiece: (piece: Piece) => void;
  onDeleteCustomPiece: (id: string) => void;
}

const FILTER_TABS: Array<{ id: 'all' | PieceCategory; label: string }> = [
  { id: 'all', label: 'Wszystkie' },
  { id: 'gama', label: 'Gamy' },
  { id: 'cwiczenie', label: 'Ćwiczenia' },
  { id: 'utwor', label: 'Utwory' },
  { id: 'wlasny', label: 'Własne' },
];

const CATEGORY_LABEL: Record<PieceCategory, string> = {
  gama: 'Gama',
  cwiczenie: 'Ćwiczenie',
  utwor: 'Utwór',
  wlasny: 'Własny',
};

export const LibraryView: React.FC<LibraryViewProps> = ({
  pieces,
  records,
  notation,
  lightStaff,
  onPracticePiece,
  onAddCustomPiece,
  onDeleteCustomPiece,
}) => {
  const [filter, setFilter] = useState<'all' | PieceCategory>('all');
  const [builderOpen, setBuilderOpen] = useState(false);

  // Custom piece builder state
  const [title, setTitle] = useState('');
  const [keySig, setKeySig] = useState('D');
  const [timeNum, setTimeNum] = useState(4);
  const [timeDen, setTimeDen] = useState(4);
  const [bpm, setBpm] = useState(72);
  const [noteInput, setNoteInput] = useState('D4 E4 F#4 G4 A4 G4 F#4 E4 D4:h');

  const filtered = useMemo(() => {
    if (filter === 'all') return pieces;
    return pieces.filter((p) => p.category === filter);
  }, [pieces, filter]);

  const parsedPreview = useMemo(() => parseCustomNotes(noteInput), [noteInput]);

  const previewPiece: Piece | null = useMemo(() => {
    if (parsedPreview.error || parsedPreview.notes.length === 0) return null;
    return {
      id: 'preview',
      title: title.trim() || 'Podgląd',
      composer: 'Własny zapis',
      category: 'wlasny',
      difficulty: 'Początkujący',
      keySignature: keySig,
      keySharps: getKeySharps(keySig),
      timeSignature: { num: timeNum, den: timeDen },
      defaultBpm: bpm,
      description: '',
      tips: '',
      notes: parsedPreview.notes,
      isCustom: true,
    };
  }, [parsedPreview, title, keySig, timeNum, timeDen, bpm]);

  const handleSaveCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!previewPiece) return;
    const cleanTitle = title.trim() || 'Moje ćwiczenie';
    const newPiece: Piece = {
      ...previewPiece,
      id: `custom-${Date.now()}`,
      title: cleanTitle,
      description: `Własna sekwencja (${previewPiece.notes.length} nut).`,
      tips: 'Kliknij dowolną nutę na pięciolinii, aby usłyszeć jej wzorcowy dźwięk.',
    };
    onAddCustomPiece(newPiece);
    setTitle('');
    setBuilderOpen(false);
    setFilter('wlasny');
  };

  // Overall progress summary
  const practicedCount = Object.keys(records).length;
  const avgBest = useMemo(() => {
    const vals = Object.values(records).map((r) => r.bestAccuracy);
    if (vals.length === 0) return null;
    return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  }, [records]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#f1f5f9]">
            Biblioteka utworów i gam
          </h1>
          <p className="text-sm text-[#8fa0b5] mt-1">
            Wybierz ćwiczenie do walidatora lub stwórz własną melodię.
            <span className="mx-2" aria-hidden="true">·</span>
            Przećwiczone: <span className="font-mono tabular-nums text-[#f1f5f9]">{practicedCount}/{pieces.length}</span>
            {avgBest !== null && (
              <>
                <span className="mx-2" aria-hidden="true">·</span>
                Śr. rekord: <span className="font-mono tabular-nums text-[#a4e01a]">{avgBest}%</span>
              </>
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setBuilderOpen((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-xl bg-[#a4e01a] text-[#0d1f05] hover:brightness-110 transition cursor-pointer whitespace-nowrap shrink-0"
        >
          {builderOpen ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {builderOpen ? 'Zamknij edytor' : 'Dodaj własny utwór'}
        </button>
      </div>

      {/* Custom Piece Builder */}
      {builderOpen && (
        <form
          onSubmit={handleSaveCustom}
          className="bg-[#141923] border border-[#293345] rounded-xl p-6 space-y-5"
        >
          <div>
            <h2 className="text-lg font-semibold text-[#f1f5f9]">Nowe ćwiczenie lub utwór</h2>
            <p className="text-xs text-[#8fa0b5] mt-1">
              Wpisz nuty oddzielone spacją w zakresie I pozycji (G3–E6). Opcjonalnie dodaj długość: <code className="font-mono text-[#6b9be0]">:w</code> (cała), <code className="font-mono text-[#6b9be0]">:h</code> (półnuta), <code className="font-mono text-[#6b9be0]">:e</code> (ósemka).
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <label className="md:col-span-2 text-xs text-[#8fa0b5] flex flex-col gap-1.5">
              <span>Nazwa</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="np. Rozgrzewka D-dur"
                className="bg-[#0b0e14] border border-[#293345] rounded-lg px-3.5 py-2.5 text-sm text-[#f1f5f9]"
              />
            </label>

            <label className="text-xs text-[#8fa0b5] flex flex-col gap-1.5">
              <span>Tonacja</span>
              <select
                value={keySig}
                onChange={(e) => setKeySig(e.target.value)}
                className="bg-[#0b0e14] border border-[#293345] rounded-lg px-3 py-2.5 text-sm text-[#f1f5f9]"
              >
                <option value="C">C-dur</option>
                <option value="G">G-dur (1♯)</option>
                <option value="D">D-dur (2♯)</option>
                <option value="A">A-dur (3♯)</option>
                <option value="F">F-dur (1♭)</option>
                <option value="Am">a-moll</option>
              </select>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                <span>Metrum</span>
                <select
                  value={`${timeNum}/${timeDen}`}
                  onChange={(e) => {
                    const [n, d] = e.target.value.split('/').map(Number);
                    setTimeNum(n);
                    setTimeDen(d);
                  }}
                  className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2 py-2.5 text-sm text-[#f1f5f9]"
                >
                  <option value="4/4">4/4</option>
                  <option value="3/4">3/4</option>
                  <option value="2/4">2/4</option>
                </select>
              </label>

              <label className="text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                <span>BPM</span>
                <input
                  type="number"
                  min={40}
                  max={180}
                  value={bpm}
                  onChange={(e) => setBpm(Math.max(40, Math.min(180, Number(e.target.value) || 72)))}
                  className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2 py-2.5 text-sm font-mono text-[#f1f5f9] text-center"
                />
              </label>
            </div>
          </div>

          <label className="text-xs text-[#8fa0b5] flex flex-col gap-1.5">
            <span>Sekwencja nut</span>
            <textarea
              rows={2}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="D4 E4 F#4 G4 A4:h"
              className="bg-[#0b0e14] border border-[#293345] rounded-lg px-3.5 py-2.5 text-sm font-mono text-[#f1f5f9]"
            />
          </label>

          {parsedPreview.error && (
            <p className="text-sm text-[#ff5e57]" role="alert">
              {parsedPreview.error}
            </p>
          )}

          {previewPiece && (
            <div className="space-y-2">
              <span className="text-xs text-[#8fa0b5]">Podgląd pięciolinii</span>
              <SheetMusic
                piece={previewPiece}
                currentIndex={-1}
                evaluations={[]}
                liveCents={null}
                liveDetectedMidi={null}
                isFinished={true}
                showFingerings={true}
                showNoteNames={true}
                notation={notation}
                lightStaff={lightStaff}
              />
            </div>
          )}

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setBuilderOpen(false)}
              className="px-4 py-2 text-sm text-[#8fa0b5] hover:text-[#f1f5f9] cursor-pointer"
            >
              Anuluj
            </button>
            <button
              type="submit"
              disabled={!previewPiece}
              className="px-5 py-2 text-sm font-semibold rounded-lg bg-[#a4e01a] text-[#0d1f05] disabled:opacity-40 cursor-pointer"
            >
              Zapisz do biblioteki
            </button>
          </div>
        </form>
      )}

      {/* Filter Segmented Control */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#141923] border border-[#293345] rounded-xl">
        {FILTER_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setFilter(t.id)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              filter === t.id
                ? 'bg-[#6b9be0] text-[#06142b] font-semibold'
                : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Pieces Grid */}
      {filtered.length === 0 ? (
        <div className="bg-[#141923] border border-[#293345] rounded-xl p-10 text-center">
          <p className="text-sm text-[#8fa0b5]">
            Nie masz jeszcze własnych utworów. Kliknij <strong className="text-[#f1f5f9]">Dodaj własny utwór</strong>, aby zapisać pierwszą melodię.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((piece) => {
            const rec = records[piece.id];
            return (
              <div
                key={piece.id}
                className="bg-[#141923] border border-[#293345] hover:border-[#38465e] rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#8fa0b5]">
                    <span>
                      {CATEGORY_LABEL[piece.category]}
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      {piece.difficulty}
                    </span>
                    {piece.isCustom && (
                      <button
                        type="button"
                        onClick={() => onDeleteCustomPiece(piece.id)}
                        className="text-[#8fa0b5] hover:text-[#ff5e57] p-1 cursor-pointer"
                        aria-label={`Usuń ${piece.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <h3 className="text-lg font-semibold text-[#f1f5f9] leading-snug">
                    {piece.title}
                  </h3>

                  <p className="text-sm text-[#8fa0b5] leading-relaxed">
                    {piece.description}
                  </p>
                </div>

                <div className="pt-3 border-t border-[#293345] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8fa0b5] font-mono tabular-nums">
                    <span>
                      {getKeyDisplayLabel(piece.keySignature, notation)}
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      {piece.timeSignature.num}/{piece.timeSignature.den}
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      {piece.defaultBpm} BPM
                    </span>
                    {rec ? (
                      <span className="text-[#a4e01a]">Rekord: {rec.bestAccuracy}%</span>
                    ) : (
                      <span>{piece.notes.length} nut</span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onPracticePiece(piece)}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#1c2330] border border-[#293345] text-sm font-medium text-[#f1f5f9] hover:bg-[#6b9be0] hover:text-[#06142b] hover:border-[#6b9be0] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Ćwicz z walidatorem
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
