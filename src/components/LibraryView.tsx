import React, { useMemo, useRef, useState } from 'react';
import {
  Camera,
  ExternalLink,
  FileUp,
  Image as ImageIcon,
  Loader2,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  getKeyDisplayLabel,
  getKeySharps,
  parseCustomNotes,
} from '../music/theory';
import { ETUDE_TEMPLATES } from '../music/library';
import { extractXmlFromMxl, parseAbcNotation, parseMusicXml } from '../music/importers';
import {
  DifficultyLevel,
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

type AddMode = 'photo' | 'search' | 'import' | 'manual';

interface SearchSource {
  url: string;
  title?: string;
}

interface SearchApiResult {
  title: string;
  composer: string;
  category: PieceCategory;
  difficulty: DifficultyLevel;
  keySignature: string;
  timeSignature: { num: number; den: number };
  defaultBpm: number;
  description: string;
  tips: string;
  notesText: string;
  copyrightNote?: string;
}

const FILTER_TABS: Array<{ id: 'all' | PieceCategory; label: string }> = [
  { id: 'all', label: 'Wszystkie' },
  { id: 'gama', label: 'Gamy' },
  { id: 'etiuda', label: 'Etiudy' },
  { id: 'cwiczenie', label: 'Ćwiczenia' },
  { id: 'utwor', label: 'Utwory' },
  { id: 'wlasny', label: 'Własne' },
];

const CATEGORY_LABEL: Record<PieceCategory, string> = {
  gama: 'Gama',
  etiuda: 'Etiuda',
  cwiczenie: 'Ćwiczenie',
  utwor: 'Utwór',
  wlasny: 'Własny',
};

const SAMPLE_ABC = `T: Wiosenna etiuda (przykład)
M: 4/4
L: 1/4
Q: 1/4=76
K: D
D E F G | A G F E | F A d c | B A2 z |`;

async function compressImageToBase64(
  file: File
): Promise<{ base64: string; dataUrl: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Nie udało się odczytać pliku obrazu.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Nieprawidłowy format zdjęcia.'));
      img.onload = () => {
        const maxSide = 1600;
        let w = img.width;
        let h = img.height;
        if (w > maxSide || h > maxSide) {
          if (w >= h) {
            h = Math.round((h * maxSide) / w);
            w = maxSide;
          } else {
            w = Math.round((w * maxSide) / h);
            h = maxSide;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Brak wsparcia dla przetwarzania obrazu.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        const base64 = dataUrl.split(',')[1] ?? '';
        resolve({ base64, dataUrl, mimeType: 'image/jpeg' });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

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
  const [addMode, setAddMode] = useState<AddMode>('search');

  // Search tab state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCategory, setSearchCategory] = useState<'utwor' | 'etiuda'>('utwor');
  const [searchDifficulty, setSearchDifficulty] = useState<DifficultyLevel>('Początkujący');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResult, setSearchResult] = useState<SearchApiResult | null>(null);
  const [searchSources, setSearchSources] = useState<SearchSource[]>([]);

  // Photo (OMR) tab state
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [photoMimeType, setPhotoMimeType] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [photoCategory, setPhotoCategory] = useState<'utwor' | 'etiuda'>('utwor');
  const [photoDifficulty, setPhotoDifficulty] = useState<DifficultyLevel>('Początkujący');
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoResult, setPhotoResult] = useState<SearchApiResult | null>(null);

  // Import (MusicXML / ABC) tab state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [abcInput, setAbcInput] = useState(SAMPLE_ABC);
  const [importCategory, setImportCategory] = useState<'utwor' | 'etiuda' | 'wlasny'>('etiuda');
  const [importDifficulty, setImportDifficulty] = useState<DifficultyLevel>('Początkujący');
  const [importError, setImportError] = useState<string | null>(null);
  const [importWarning, setImportWarning] = useState<string | null>(null);
  const [importedPiece, setImportedPiece] = useState<Piece | null>(null);

  // Manual builder state
  const [title, setTitle] = useState('');
  const [composer, setComposer] = useState('');
  const [category, setCategory] = useState<PieceCategory>('etiuda');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('Początkujący');
  const [keySig, setKeySig] = useState('D');
  const [timeNum, setTimeNum] = useState(4);
  const [timeDen, setTimeDen] = useState(4);
  const [bpm, setBpm] = useState(72);
  const [tips, setTips] = useState('');
  const [noteInput, setNoteInput] = useState('D4 E4 F#4 G4 A4 G4 F#4 E4 D4:h');

  const filtered = useMemo(() => {
    if (filter === 'all') return pieces;
    return pieces.filter((p) => p.category === filter);
  }, [pieces, filter]);

  // Manual preview
  const parsedPreview = useMemo(() => parseCustomNotes(noteInput), [noteInput]);
  const previewPiece: Piece | null = useMemo(() => {
    if (parsedPreview.error || parsedPreview.notes.length === 0) return null;
    return {
      id: 'preview',
      title: title.trim() || 'Podgląd',
      composer: composer.trim() || (category === 'etiuda' ? 'Etiuda własna' : 'Własny zapis'),
      category,
      difficulty,
      keySignature: keySig,
      keySharps: getKeySharps(keySig),
      timeSignature: { num: timeNum, den: timeDen },
      defaultBpm: bpm,
      description: '',
      tips: tips.trim(),
      notes: parsedPreview.notes,
      isCustom: true,
    };
  }, [parsedPreview, title, composer, category, difficulty, keySig, timeNum, timeDen, bpm, tips]);

  // Web search preview piece
  const searchPreviewPiece: Piece | null = useMemo(() => {
    if (!searchResult) return null;
    const parsed = parseCustomNotes(searchResult.notesText);
    if (parsed.error || parsed.notes.length === 0) return null;
    return {
      id: 'search-preview',
      title: searchResult.title,
      composer: searchResult.composer,
      category: searchResult.category,
      difficulty: searchResult.difficulty,
      keySignature: searchResult.keySignature,
      keySharps: getKeySharps(searchResult.keySignature),
      timeSignature: searchResult.timeSignature,
      defaultBpm: searchResult.defaultBpm,
      description: searchResult.description,
      tips: searchResult.tips,
      notes: parsed.notes,
      isCustom: true,
    };
  }, [searchResult]);

  // Photo preview piece
  const photoPreviewPiece: Piece | null = useMemo(() => {
    if (!photoResult) return null;
    const parsed = parseCustomNotes(photoResult.notesText);
    if (parsed.error || parsed.notes.length === 0) return null;
    return {
      id: 'photo-preview',
      title: photoResult.title,
      composer: photoResult.composer,
      category: photoResult.category,
      difficulty: photoResult.difficulty,
      keySignature: photoResult.keySignature,
      keySharps: getKeySharps(photoResult.keySignature),
      timeSignature: photoResult.timeSignature,
      defaultBpm: photoResult.defaultBpm,
      description: photoResult.description,
      tips: photoResult.tips,
      notes: parsed.notes,
      isCustom: true,
    };
  }, [photoResult]);

  const handlePhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError(null);
    setPhotoResult(null);
    try {
      const compressed = await compressImageToBase64(file);
      setPhotoPreviewUrl(compressed.dataUrl);
      setPhotoBase64(compressed.base64);
      setPhotoMimeType(compressed.mimeType);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Nie udało się wczytać zdjęcia.');
    } finally {
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleAnalyzePhoto = async () => {
    if (!photoBase64) {
      setPhotoError('Najpierw zrób zdjęcie lub wybierz obraz z galerii.');
      return;
    }
    setPhotoLoading(true);
    setPhotoError(null);
    setPhotoResult(null);

    try {
      const resp = await fetch('/api/songs/from-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: photoBase64,
          mimeType: photoMimeType,
          category: photoCategory,
          difficulty: photoDifficulty,
        }),
      });
      const contentType = resp.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        setPhotoError(
          'Rozpoznawanie nut ze zdjęcia wymaga serwera aplikacji (nie działa na statycznej stronie GitHub Pages). Skorzystaj z importu MusicXML / ABC lub edytora ręcznego.'
        );
        return;
      }
      const data = (await resp.json()) as { result?: SearchApiResult; error?: string };
      if (!resp.ok || !data.result) {
        setPhotoError(data.error ?? 'Nie udało się odczytać nut ze zdjęcia.');
        return;
      }
      setPhotoResult(data.result);
    } catch {
      setPhotoError(
        'Brak połączenia z serwerem analizy zdjęć. Upewnij się, że otwierasz aplikację w podglądzie AI Studio.'
      );
    } finally {
      setPhotoLoading(false);
    }
  };

  const handleWebSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchError('Wpisz tytuł piosenki lub etiudy (min. 2 znaki).');
      return;
    }

    setSearchLoading(true);
    setSearchError(null);
    setSearchResult(null);
    setSearchSources([]);

    try {
      const resp = await fetch('/api/songs/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          category: searchCategory,
          difficulty: searchDifficulty,
        }),
      });

      const contentType = resp.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        setSearchError(
          'Wyszukiwanie internetowe wymaga serwera aplikacji (nie działa na statycznej stronie GitHub Pages). Skorzystaj z zakładki „Import (MusicXML / ABC)” albo „Ręcznie / Szablony”.'
        );
        return;
      }

      const data = (await resp.json()) as {
        result?: SearchApiResult;
        sources?: SearchSource[];
        error?: string;
      };

      if (!resp.ok || !data.result) {
        setSearchError(
          data.error ??
            'Nie udało się pobrać utworu z wyszukiwarki. Spróbuj innego tytułu lub zaimportuj plik MusicXML.'
        );
        if (Array.isArray(data.sources)) setSearchSources(data.sources);
        return;
      }

      setSearchResult(data.result);
      setSearchSources(Array.isArray(data.sources) ? data.sources : []);

      // Quick sanity check on notes format
      const check = parseCustomNotes(data.result.notesText);
      if (check.error) {
        setSearchError(
          'Wyszukiwarka zwróciła niepełny zapis nut — możesz go poprawić ręcznie poniżej lub zaimportować plik MusicXML.'
        );
      }
    } catch {
      setSearchError(
        'Brak połączenia z serwerem wyszukiwania. Na wersji offline/GitHub Pages użyj zakładki „Import (MusicXML / ABC)” lub „Ręcznie / Szablony”.'
      );
    } finally {
      setSearchLoading(false);
    }
  };

  const handleSaveAndOpen = (pieceToSave: Piece, openNow: boolean) => {
    const finalPiece: Piece = {
      ...pieceToSave,
      id: `custom-${Date.now()}`,
      isCustom: true,
      description:
        pieceToSave.description ||
        `${CATEGORY_LABEL[pieceToSave.category]} · ${pieceToSave.notes.length} nut.`,
      tips:
        pieceToSave.tips ||
        'Kliknij dowolną nutę na pięciolinii, aby usłyszeć jej wzorcowy dźwięk.',
    };
    onAddCustomPiece(finalPiece);
    setBuilderOpen(false);
    setFilter(finalPiece.category);
    if (openNow) {
      onPracticePiece(finalPiece);
    }
  };

  const handleSaveCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!previewPiece) return;
    handleSaveAndOpen(
      {
        ...previewPiece,
        title: title.trim() || (category === 'etiuda' ? 'Moja etiuda' : 'Moje ćwiczenie'),
      },
      false
    );
    setTitle('');
    setComposer('');
    setTips('');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportWarning(null);
    setImportedPiece(null);
    try {
      const lower = file.name.toLowerCase();
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const isZip = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;

      let parsed;
      if (lower.endsWith('.mxl') || isZip) {
        const extracted = extractXmlFromMxl(buffer);
        if (extracted.error || !extracted.xml) {
          setImportError(extracted.error ?? 'Nie udało się odczytać pliku .mxl.');
          return;
        }
        parsed = parseMusicXml(extracted.xml);
      } else {
        const text = new TextDecoder('utf-8').decode(bytes);
        const trimmed = text.trimStart();
        const looksLikeXml =
          trimmed.startsWith('<') || lower.endsWith('.xml') || lower.endsWith('.musicxml');
        parsed = looksLikeXml ? parseMusicXml(text) : parseAbcNotation(text);
      }

      if (parsed.error || parsed.notes.length === 0) {
        setImportError(parsed.error ?? 'Nie znaleziono nut w pliku.');
        return;
      }
      setImportWarning(parsed.warning ?? null);
      const slurCount = parsed.slurs?.length ?? 0;
      const slurText = slurCount > 0 ? `, ${slurCount} łuków legato` : '';
      setImportedPiece({
        id: 'import-preview',
        title: parsed.title || file.name.replace(/\.[^.]+$/, ''),
        composer: parsed.composer,
        category: importCategory,
        difficulty: importDifficulty,
        keySignature: parsed.keySignature,
        keySharps: getKeySharps(parsed.keySignature),
        timeSignature: parsed.timeSignature,
        defaultBpm: parsed.defaultBpm,
        description: `Zaimportowano z pliku ${file.name} (${parsed.notes.length} nut${slurText}).`,
        tips: 'Kliknij nutę, aby posłuchać wzorca. Trudne fragmenty ćwicz wolniej w trybie Ćwicz.',
        notes: parsed.notes,
        slurs: parsed.slurs,
        isCustom: true,
      });
    } catch {
      setImportError('Nie udało się odczytać wybranego pliku.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleParseAbc = () => {
    setImportError(null);
    setImportWarning(null);
    const parsed = parseAbcNotation(abcInput);
    if (parsed.error || parsed.notes.length === 0) {
      setImportError(parsed.error ?? 'Nie znaleziono nut w zapisie ABC.');
      setImportedPiece(null);
      return;
    }
    setImportWarning(parsed.warning ?? null);
    const slurCount = parsed.slurs?.length ?? 0;
    const slurText = slurCount > 0 ? `, ${slurCount} łuków legato` : '';
    setImportedPiece({
      id: 'import-preview',
      title: parsed.title,
      composer: parsed.composer,
      category: importCategory,
      difficulty: importDifficulty,
      keySignature: parsed.keySignature,
      keySharps: getKeySharps(parsed.keySignature),
      timeSignature: parsed.timeSignature,
      defaultBpm: parsed.defaultBpm,
      description: `Zaimportowano z notacji ABC (${parsed.notes.length} nut${slurText}).`,
      tips: 'Kliknij nutę, aby posłuchać wzorca. Trudne takty możesz zapętlić w trybie Ćwicz.',
      notes: parsed.notes,
      slurs: parsed.slurs,
      isCustom: true,
    });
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
            Biblioteka utworów, gam i etiud
          </h1>
          <p className="text-sm text-[#8fa0b5] mt-1">
            Wybierz materiał do walidatora, wyszukaj piosenkę lub dodaj własną etiudę.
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
          {builderOpen ? 'Zamknij panel' : 'Dodaj piosenkę / etiudę'}
        </button>
      </div>

      {/* Add Song / Etude Panel */}
      {builderOpen && (
        <div className="bg-[#141923] border border-[#293345] rounded-xl p-4 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0b0e14] border border-[#293345] rounded-xl w-fit">
            {(
              [
                { id: 'photo', label: 'Ze zdjęcia' },
                { id: 'search', label: 'Szukaj w sieci' },
                { id: 'import', label: 'Import (MusicXML / ABC)' },
                { id: 'manual', label: 'Ręcznie / Szablony' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAddMode(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap ${
                  addMode === tab.id
                    ? 'bg-[#6b9be0] text-[#06142b] font-semibold'
                    : 'text-[#8fa0b5] hover:text-[#f1f5f9]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* TAB 0: From Sheet-Music Photo (OMR) */}
          {addMode === 'photo' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-base sm:text-lg font-semibold text-[#f1f5f9]">
                  Dodaj nuty ze zdjęcia
                </h2>
                <p className="text-xs text-[#8fa0b5] mt-1">
                  Zrób wyraźne zdjęcie strony z nutami (klucz wiolinowy, na wprost, dobre światło). Rozpoznane nuty możesz od razu sprawdzić i poprawić przed zapisaniem.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                <label className="text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                  <span>Zapisz jako</span>
                  <select
                    value={photoCategory}
                    onChange={(e) => setPhotoCategory(e.target.value as 'utwor' | 'etiuda')}
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2.5 py-2 text-sm text-[#f1f5f9]"
                  >
                    <option value="utwor">Piosenka / utwór</option>
                    <option value="etiuda">Etiuda / ćwiczenie</option>
                  </select>
                </label>

                <label className="text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                  <span>Poziom</span>
                  <select
                    value={photoDifficulty}
                    onChange={(e) => setPhotoDifficulty(e.target.value as DifficultyLevel)}
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2.5 py-2 text-sm text-[#f1f5f9]"
                  >
                    <option value="Początkujący">Początkujący</option>
                    <option value="Podstawowy">Podstawowy</option>
                    <option value="Średni">Średni</option>
                  </select>
                </label>

                <div>
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handlePhotoFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="w-full h-[38px] inline-flex items-center justify-center gap-2 px-3 rounded-lg bg-[#1c2330] border border-[#6b9be0]/60 text-[#6b9be0] hover:bg-[#242d3d] text-xs font-semibold cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    Zrób zdjęcie
                  </button>
                </div>

                <div>
                  <input
                    ref={galleryInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="w-full h-[38px] inline-flex items-center justify-center gap-2 px-3 rounded-lg bg-[#1c2330] border border-[#293345] text-[#f1f5f9] hover:border-[#6b9be0] text-xs font-semibold cursor-pointer"
                  >
                    <ImageIcon className="w-4 h-4" />
                    Wybierz z galerii
                  </button>
                </div>
              </div>

              {photoPreviewUrl && (
                <div className="bg-[#0b0e14] border border-[#293345] rounded-xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center gap-4">
                  <img
                    src={photoPreviewUrl}
                    alt="Podgląd zdjęcia nut"
                    className="w-full sm:w-44 max-h-40 object-contain rounded-lg bg-white/95 border border-[#293345]"
                  />
                  <div className="space-y-2.5 flex-1">
                    <div className="text-xs text-[#cbd5e1]">
                      Zdjęcie gotowe do odczytu. Kliknij przycisk poniżej, aby rozpoznać pięciolinię, tonację i rytm.
                    </div>
                    <button
                      type="button"
                      disabled={photoLoading}
                      onClick={handleAnalyzePhoto}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#a4e01a] text-[#0d1f05] text-sm font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {photoLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Search className="w-4 h-4" />
                      )}
                      {photoLoading ? 'Odczytuję nuty…' : 'Rozpoznaj nuty ze zdjęcia'}
                    </button>
                  </div>
                </div>
              )}

              {photoError && (
                <div className="bg-[#f0c04a]/10 border border-[#f0c04a]/50 rounded-lg px-3.5 py-2.5 text-xs text-[#f0c04a]" role="alert">
                  {photoError}
                </div>
              )}

              {photoResult && (
                <div className="bg-[#0b0e14] border border-[#293345] rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-xs text-[#6b9be0]">
                        {CATEGORY_LABEL[photoResult.category]} · {photoResult.difficulty} · {getKeyDisplayLabel(photoResult.keySignature, notation)} · {photoResult.timeSignature.num}/{photoResult.timeSignature.den} · {photoResult.defaultBpm} BPM
                      </div>
                      <h3 className="text-lg font-semibold text-[#f1f5f9] mt-0.5">
                        {photoResult.title}
                      </h3>
                      <p className="text-xs text-[#8fa0b5] mt-0.5">
                        {photoResult.composer} — {photoResult.description}
                      </p>
                    </div>
                  </div>

                  {photoResult.copyrightNote && (
                    <p className="text-xs text-[#f0c04a] bg-[#f0c04a]/10 border border-[#f0c04a]/30 rounded-lg px-3 py-2">
                      {photoResult.copyrightNote}
                    </p>
                  )}

                  {photoPreviewPiece ? (
                    <SheetMusic
                      piece={photoPreviewPiece}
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
                  ) : (
                    <p className="text-xs text-[#ff5e57]">
                      Popraw zapis nut poniżej (format np. <code className="font-mono">D4 E4 F#4 G4 A4:h</code>):
                    </p>
                  )}

                  <label className="text-xs text-[#8fa0b5] flex flex-col gap-1">
                    <span>Rozpoznane nuty (możesz ręcznie poprawić jeśli trzeba)</span>
                    <textarea
                      rows={2}
                      value={photoResult.notesText}
                      onChange={(e) =>
                        setPhotoResult((prev) => (prev ? { ...prev, notesText: e.target.value } : prev))
                      }
                      className="bg-[#141923] border border-[#293345] rounded-lg px-3 py-2 text-xs font-mono text-[#f1f5f9]"
                    />
                  </label>

                  {photoResult.tips && (
                    <p className="text-xs text-[#cbd5e1]">
                      <strong className="text-[#a4e01a]">Wskazówka:</strong> {photoResult.tips}
                    </p>
                  )}

                  {photoPreviewPiece && (
                    <div className="flex flex-wrap justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => handleSaveAndOpen(photoPreviewPiece, false)}
                        className="px-4 py-2 text-xs font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#f1f5f9] cursor-pointer"
                      >
                        Zapisz do biblioteki
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveAndOpen(photoPreviewPiece, true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#a4e01a] text-[#0d1f05] cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Zapisz i ćwicz teraz
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 1: Search Web (Live TheSession.org + Gemini structured JSON) */}
          {addMode === 'search' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-base sm:text-lg font-semibold text-[#f1f5f9]">
                  Wyszukaj piosenkę lub etiudę w internecie
                </h2>
                <p className="text-xs text-[#8fa0b5] mt-1">
                  Podaj tytuł i poziom trudności — wyszukiwarka znajdzie opracowanie w I pozycji (oraz wskaże legalne źródła nut, np. IMSLP / MuseScore).
                </p>
              </div>

              <form onSubmit={handleWebSearch} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <label className="md:col-span-6 text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                  <span>Tytuł piosenki, utworu lub etiudy</span>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="np. Greensleeves, Wohlfahrt op. 45 nr 1, Wśród nocnej ciszy"
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-3.5 py-2.5 text-sm text-[#f1f5f9]"
                  />
                </label>

                <label className="md:col-span-2 text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                  <span>Typ</span>
                  <select
                    value={searchCategory}
                    onChange={(e) => setSearchCategory(e.target.value as 'utwor' | 'etiuda')}
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2.5 py-2.5 text-sm text-[#f1f5f9]"
                  >
                    <option value="utwor">Piosenka / utwór</option>
                    <option value="etiuda">Etiuda / ćwiczenie</option>
                  </select>
                </label>

                <label className="md:col-span-2 text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                  <span>Poziom</span>
                  <select
                    value={searchDifficulty}
                    onChange={(e) => setSearchDifficulty(e.target.value as DifficultyLevel)}
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2.5 py-2.5 text-sm text-[#f1f5f9]"
                  >
                    <option value="Początkujący">Początkujący</option>
                    <option value="Podstawowy">Podstawowy</option>
                    <option value="Średni">Średni</option>
                  </select>
                </label>

                <button
                  type="submit"
                  disabled={searchLoading}
                  className="md:col-span-2 h-[42px] inline-flex items-center justify-center gap-2 px-4 rounded-lg bg-[#a4e01a] text-[#0d1f05] text-sm font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {searchLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Search className="w-4 h-4" />
                  )}
                  {searchLoading ? 'Szukam…' : 'Szukaj'}
                </button>
              </form>

              {searchError && (
                <div className="bg-[#f0c04a]/10 border border-[#f0c04a]/50 rounded-lg px-3.5 py-2.5 text-xs text-[#f0c04a]" role="alert">
                  {searchError}
                </div>
              )}

              {searchResult && (
                <div className="bg-[#0b0e14] border border-[#293345] rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-[#6b9be0]">
                        {CATEGORY_LABEL[searchResult.category]} · {searchResult.difficulty} · {getKeyDisplayLabel(searchResult.keySignature, notation)} · {searchResult.timeSignature.num}/{searchResult.timeSignature.den} · {searchResult.defaultBpm} BPM
                      </div>
                      <h3 className="text-lg font-semibold text-[#f1f5f9] mt-0.5">
                        {searchResult.title}
                      </h3>
                      <p className="text-xs text-[#8fa0b5] mt-0.5">
                        {searchResult.composer} — {searchResult.description}
                      </p>
                    </div>
                  </div>

                  {searchResult.copyrightNote && (
                    <p className="text-xs text-[#f0c04a] bg-[#f0c04a]/10 border border-[#f0c04a]/30 rounded-lg px-3 py-2">
                      {searchResult.copyrightNote}
                    </p>
                  )}

                  {searchPreviewPiece ? (
                    <SheetMusic
                      piece={searchPreviewPiece}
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
                  ) : (
                    <p className="text-xs text-[#ff5e57]">
                      Popraw zapis nut poniżej (format np. <code className="font-mono">D4 E4 F#4 G4 A4:h</code>):
                    </p>
                  )}

                  <label className="text-xs text-[#8fa0b5] flex flex-col gap-1">
                    <span>Sekwencja nut (możesz edytować przed zapisaniem)</span>
                    <textarea
                      rows={2}
                      value={searchResult.notesText}
                      onChange={(e) =>
                        setSearchResult((prev) => (prev ? { ...prev, notesText: e.target.value } : prev))
                      }
                      className="bg-[#141923] border border-[#293345] rounded-lg px-3 py-2 text-xs font-mono text-[#f1f5f9]"
                    />
                  </label>

                  {searchResult.tips && (
                    <p className="text-xs text-[#cbd5e1]">
                      <strong className="text-[#a4e01a]">Wskazówka:</strong> {searchResult.tips}
                    </p>
                  )}

                  {searchSources.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-[#293345]">
                      <span className="text-xs text-[#8fa0b5] font-medium">Źródła znalezione w sieci:</span>
                      <div className="flex flex-wrap gap-2">
                        {searchSources.map((src) => (
                          <a
                            key={src.url}
                            href={src.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-[#6b9be0] hover:underline bg-[#141923] border border-[#293345] rounded-md px-2.5 py-1"
                          >
                            <ExternalLink className="w-3 h-3" />
                            {src.title || src.url.replace(/^https?:\/\//, '').split('/')[0]}
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  {searchPreviewPiece && (
                    <div className="flex flex-wrap justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => handleSaveAndOpen(searchPreviewPiece, false)}
                        className="px-4 py-2 text-xs font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#f1f5f9] cursor-pointer"
                      >
                        Zapisz do biblioteki
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveAndOpen(searchPreviewPiece, true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#a4e01a] text-[#0d1f05] cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Zapisz i ćwicz teraz
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Client-side Import (MusicXML / ABC) — works 100% offline & on GitHub Pages */}
          {addMode === 'import' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-base sm:text-lg font-semibold text-[#f1f5f9]">
                  Importuj nuty z pliku MusicXML lub tekstu ABC
                </h2>
                <p className="text-xs text-[#8fa0b5] mt-1">
                  Działa też offline i na GitHub Pages. Wybierz plik <code className="font-mono text-[#6b9be0]">.musicxml</code>, <code className="font-mono text-[#6b9be0]">.mxl</code>, <code className="font-mono text-[#6b9be0]">.xml</code> (np. z MuseScore lub IMSLP) albo <code className="font-mono text-[#6b9be0]">.abc</code>.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <label className="text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                  <span>Zapisz jako</span>
                  <select
                    value={importCategory}
                    onChange={(e) => setImportCategory(e.target.value as 'utwor' | 'etiuda' | 'wlasny')}
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2.5 py-2 text-sm text-[#f1f5f9]"
                  >
                    <option value="etiuda">Etiuda / ćwiczenie</option>
                    <option value="utwor">Piosenka / utwór</option>
                    <option value="wlasny">Własny</option>
                  </select>
                </label>

                <label className="text-xs text-[#8fa0b5] flex flex-col gap-1.5">
                  <span>Poziom trudności</span>
                  <select
                    value={importDifficulty}
                    onChange={(e) => setImportDifficulty(e.target.value as DifficultyLevel)}
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2.5 py-2 text-sm text-[#f1f5f9]"
                  >
                    <option value="Początkujący">Początkujący</option>
                    <option value="Podstawowy">Podstawowy</option>
                    <option value="Średni">Średni</option>
                  </select>
                </label>

                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    onChange={handleImportFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full h-[38px] inline-flex items-center justify-center gap-2 px-4 rounded-lg bg-[#1c2330] border border-[#6b9be0]/60 text-[#6b9be0] hover:bg-[#242d3d] text-xs font-semibold cursor-pointer"
                  >
                    <FileUp className="w-4 h-4" />
                    Wybierz plik .musicxml / .mxl / .xml / .abc
                  </button>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-[#293345]">
                <label className="text-xs text-[#8fa0b5] block">
                  Lub wklej zapis ABC:
                </label>
                <textarea
                  rows={4}
                  value={abcInput}
                  onChange={(e) => setAbcInput(e.target.value)}
                  className="w-full bg-[#0b0e14] border border-[#293345] rounded-lg px-3 py-2 text-xs font-mono text-[#f1f5f9]"
                />
                <button
                  type="button"
                  onClick={handleParseAbc}
                  className="px-4 py-1.5 rounded-lg bg-[#1c2330] border border-[#293345] text-xs font-medium text-[#f1f5f9] hover:border-[#6b9be0] cursor-pointer"
                >
                  Podgląd z notacji ABC
                </button>
              </div>

              {importError && (
                <p className="text-xs text-[#ff5e57]" role="alert">{importError}</p>
              )}
              {importWarning && (
                <p className="text-xs text-[#f0c04a]">{importWarning}</p>
              )}

              {importedPiece && (
                <div className="bg-[#0b0e14] border border-[#293345] rounded-xl p-4 space-y-3">
                  <div className="text-sm font-semibold text-[#f1f5f9]">
                    {importedPiece.title}
                    <span className="text-xs font-normal text-[#8fa0b5] ml-2">
                      ({importedPiece.notes.length} nut · {getKeyDisplayLabel(importedPiece.keySignature, notation)} · {importedPiece.timeSignature.num}/{importedPiece.timeSignature.den})
                    </span>
                  </div>
                  <SheetMusic
                    piece={importedPiece}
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
                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => handleSaveAndOpen({ ...importedPiece, category: importCategory, difficulty: importDifficulty }, false)}
                      className="px-4 py-2 text-xs font-medium rounded-lg bg-[#1c2330] border border-[#293345] text-[#f1f5f9] cursor-pointer"
                    >
                      Zapisz do biblioteki
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveAndOpen({ ...importedPiece, category: importCategory, difficulty: importDifficulty }, true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#a4e01a] text-[#0d1f05] cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Zapisz i ćwicz teraz
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Manual Editor & Etude Templates */}
          {addMode === 'manual' && (
            <form onSubmit={handleSaveCustom} className="space-y-4">
              <div>
                <h2 className="text-base sm:text-lg font-semibold text-[#f1f5f9]">
                  Własna etiuda, piosenka lub ćwiczenie
                </h2>
                <p className="text-xs text-[#8fa0b5] mt-1">
                  Wpisz nuty oddzielone spacją (G3–E6) z opcjonalną długością: <code className="font-mono text-[#6b9be0]">:w</code> (cała), <code className="font-mono text-[#6b9be0]">:h</code> (półnuta), <code className="font-mono text-[#6b9be0]">:e</code> (ósemka).
                </p>
              </div>

              {/* One-tap etude templates */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#8fa0b5]">Szablony etiud:</span>
                {ETUDE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setTitle(tpl.title);
                      setComposer('Szablon etiudy');
                      setCategory(tpl.category);
                      setDifficulty(tpl.difficulty);
                      setKeySig(tpl.keySignature);
                      const [tn, td] = tpl.timeSignature.split('/').map(Number);
                      setTimeNum(tn);
                      setTimeDen(td);
                      setBpm(tpl.bpm);
                      setNoteInput(tpl.notes);
                      setTips(tpl.tips);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#0b0e14] border border-[#293345] hover:border-[#6b9be0] text-[#cbd5e1] cursor-pointer"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <label className="md:col-span-2 text-xs text-[#8fa0b5] flex flex-col gap-1">
                  <span>Nazwa</span>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="np. Etiuda nr 4 — płynne zmiany strun"
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-3 py-2 text-sm text-[#f1f5f9]"
                  />
                </label>

                <label className="text-xs text-[#8fa0b5] flex flex-col gap-1">
                  <span>Kategoria</span>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as PieceCategory)}
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2.5 py-2 text-sm text-[#f1f5f9]"
                  >
                    <option value="etiuda">Etiuda ćwiczebna</option>
                    <option value="cwiczenie">Ćwiczenie</option>
                    <option value="utwor">Piosenka / utwór</option>
                    <option value="gama">Gama</option>
                    <option value="wlasny">Własny</option>
                  </select>
                </label>

                <label className="text-xs text-[#8fa0b5] flex flex-col gap-1">
                  <span>Poziom trudności</span>
                  <select
                    value={difficulty}
                    onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2.5 py-2 text-sm text-[#f1f5f9]"
                  >
                    <option value="Początkujący">Początkujący</option>
                    <option value="Podstawowy">Podstawowy</option>
                    <option value="Średni">Średni</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <label className="text-xs text-[#8fa0b5] flex flex-col gap-1">
                  <span>Kompozytor / źródło</span>
                  <input
                    type="text"
                    value={composer}
                    onChange={(e) => setComposer(e.target.value)}
                    placeholder="np. F. Wohlfahrt"
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-3 py-2 text-sm text-[#f1f5f9]"
                  />
                </label>

                <label className="text-xs text-[#8fa0b5] flex flex-col gap-1">
                  <span>Tonacja</span>
                  <select
                    value={keySig}
                    onChange={(e) => setKeySig(e.target.value)}
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2.5 py-2 text-sm text-[#f1f5f9]"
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
                  <label className="text-xs text-[#8fa0b5] flex flex-col gap-1">
                    <span>Metrum</span>
                    <select
                      value={`${timeNum}/${timeDen}`}
                      onChange={(e) => {
                        const [n, d] = e.target.value.split('/').map(Number);
                        setTimeNum(n);
                        setTimeDen(d);
                      }}
                      className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2 py-2 text-sm text-[#f1f5f9]"
                    >
                      <option value="4/4">4/4</option>
                      <option value="3/4">3/4</option>
                      <option value="2/4">2/4</option>
                    </select>
                  </label>

                  <label className="text-xs text-[#8fa0b5] flex flex-col gap-1">
                    <span>BPM</span>
                    <input
                      type="number"
                      min={40}
                      max={180}
                      value={bpm}
                      onChange={(e) => setBpm(Math.max(40, Math.min(180, Number(e.target.value) || 72)))}
                      className="bg-[#0b0e14] border border-[#293345] rounded-lg px-2 py-2 text-sm font-mono text-[#f1f5f9] text-center"
                    />
                  </label>
                </div>

                <label className="text-xs text-[#8fa0b5] flex flex-col gap-1">
                  <span>Wskazówka (opcjonalnie)</span>
                  <input
                    type="text"
                    value={tips}
                    onChange={(e) => setTips(e.target.value)}
                    placeholder="np. Pilnuj niskiego 2. palca"
                    className="bg-[#0b0e14] border border-[#293345] rounded-lg px-3 py-2 text-sm text-[#f1f5f9]"
                  />
                </label>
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
        </div>
      )}

      {/* Filter Segmented Control */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#141923] border border-[#293345] rounded-xl">
        {FILTER_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setFilter(t.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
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
            Brak pozycji w tej kategorii. Kliknij <strong className="text-[#f1f5f9]">Dodaj piosenkę / etiudę</strong>, aby dodać nowy materiał.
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
