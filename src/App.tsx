import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { BUILTIN_PIECES } from './music/library';
import { computeRms, detectPitchYin, getAudioContext, setAudioSessionMode } from './audio/engine';
import {
  loadCustomPieces,
  loadPracticeRecords,
  loadSettings,
  saveCustomPieces,
  savePracticeRecord,
  saveSettings,
} from './storage';
import { AppSettings, AppView, Piece, PracticeRecord } from './types';
import { ValidatorView } from './components/ValidatorView';
import { TunerView } from './components/TunerView';
import { MetronomeView } from './components/MetronomeView';
import { LibraryView } from './components/LibraryView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';

const NAV_ITEMS: Array<{ id: AppView; label: string }> = [
  { id: 'nauka', label: 'Nauka' },
  { id: 'utwory', label: 'Utwory' },
  { id: 'stroik', label: 'Stroik' },
  { id: 'metronom', label: 'Metronom' },
];

export default function App() {
  const [view, setView] = useState<AppView>('nauka');
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [customPieces, setCustomPieces] = useState<Piece[]>(() => loadCustomPieces());
  const [records, setRecords] = useState<Record<string, PracticeRecord>>(() =>
    loadPracticeRecords()
  );

  const allPieces = useMemo(
    () => [...BUILTIN_PIECES, ...customPieces],
    [customPieces]
  );

  const [selectedPieceId, setSelectedPieceId] = useState<string>('scale-g-major');
  const activePiece = useMemo(
    () => allPieces.find((p) => p.id === selectedPieceId) ?? allPieces[0],
    [allPieces, selectedPieceId]
  );

  // Live microphone & YIN pitch detection state
  const [micActive, setMicActive] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [detectedFreq, setDetectedFreq] = useState<number | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const bufferRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const rafRef = useRef<number>(0);
  const micActiveRef = useRef(false);
  const medianHistRef = useRef<number[]>([]);
  const silentFramesRef = useRef(0);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const stopMic = useCallback(() => {
    micActiveRef.current = false;
    setMicActive(false);
    setDetectedFreq(null);
    medianHistRef.current = [];
    silentFramesRef.current = 0;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    analyserRef.current = null;
    bufferRef.current = null;
    setAudioSessionMode('auto');
  }, []);

  const pitchLoop = useCallback(() => {
    if (!micActiveRef.current || !analyserRef.current || !bufferRef.current) return;
    const analyser = analyserRef.current;
    const buf = bufferRef.current;
    analyser.getFloatTimeDomainData(buf);
    const rms = computeRms(buf);

    if (rms > 0.008) {
      const ctx = getAudioContext();
      const freq = detectPitchYin(buf, ctx.sampleRate);
      if (freq > 0) {
        const hist = medianHistRef.current;
        hist.push(freq);
        if (hist.length > 5) hist.shift();
        const sorted = [...hist].sort((a, b) => a - b);
        const median = sorted[sorted.length >> 1];
        silentFramesRef.current = 0;
        setDetectedFreq(median);
      }
    } else if (++silentFramesRef.current > 20) {
      medianHistRef.current = [];
      setDetectedFreq(null);
    }

    rafRef.current = requestAnimationFrame(pitchLoop);
  }, []);

  const toggleMic = useCallback(async () => {
    if (micActiveRef.current) {
      stopMic();
      return;
    }

    setMicError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicError(
        'Ta przeglądarka nie udostępnia mikrofonu. Otwórz aplikację przez HTTPS w Chrome lub Safari — możesz też użyć opcji „Test bez mikrofonu” w widoku Nauka.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      const ctx = getAudioContext();
      setAudioSessionMode('play-and-record');
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      const buf = new Float32Array(analyser.fftSize);
      source.connect(analyser);

      streamRef.current = stream;
      analyserRef.current = analyser;
      bufferRef.current = buf;
      micActiveRef.current = true;
      setMicActive(true);
      pitchLoop();
    } catch (err) {
      const e = err as { name?: string };
      let msg = `Brak dostępu do mikrofonu (${e?.name ?? 'nieznany błąd'}).`;
      if (e?.name === 'NotAllowedError') {
        msg += ' Zezwól na mikrofon w ustawieniach przeglądarki lub skorzystaj z opcji „Test bez mikrofonu”.';
      } else if (e?.name === 'NotFoundError') {
        msg += ' Nie znaleziono podłączonego mikrofonu.';
      } else if (e?.name === 'NotReadableError') {
        msg += ' Mikrofon jest aktualnie używany przez inną aplikację.';
      }
      setMicError(msg);
    }
  }, [pitchLoop, stopMic]);

  useEffect(() => {
    return () => {
      stopMic();
    };
  }, [stopMic]);

  const handleSaveRecord = useCallback((record: PracticeRecord) => {
    setRecords(savePracticeRecord(record));
  }, []);

  const handleAddCustomPiece = useCallback((piece: Piece) => {
    setCustomPieces((prev) => {
      const next = [...prev, piece];
      saveCustomPieces(next);
      return next;
    });
  }, []);

  const handleDeleteCustomPiece = useCallback(
    (id: string) => {
      setCustomPieces((prev) => {
        const next = prev.filter((p) => p.id !== id);
        saveCustomPieces(next);
        return next;
      });
      if (selectedPieceId === id) {
        setSelectedPieceId(BUILTIN_PIECES[0].id);
      }
    },
    [selectedPieceId]
  );

  const handleSelectPiece = useCallback((piece: Piece) => {
    setSelectedPieceId(piece.id);
    setView('nauka');
  }, []);

  return (
    <div className="min-h-screen bg-[#0b0e14] text-[#f1f5f9] flex flex-col">
      {/* Strict 3-zone Top Bar */}
      <header className="sticky top-0 z-30 safe-top bg-[#0b0e14]/95 backdrop-blur border-b border-[#293345]">
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setView('nauka')}
            className="text-lg font-semibold tracking-tight text-[#f1f5f9] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Skrzypce Studio
          </button>

          {/* Zone 2: 4 clean single-line text navigation links */}
          <nav
            aria-label="Nawigacja główna"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'text-[#f1f5f9] border-[#a4e01a]'
                      : 'text-[#8fa0b5] border-transparent hover:text-[#f1f5f9]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={toggleMic}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 ${
                micActive
                  ? 'bg-[#ff5e57] text-white hover:brightness-110'
                  : 'bg-[#a4e01a] text-[#0d1f05] hover:brightness-110'
              }`}
            >
              {micActive ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              {micActive ? 'Wyłącz mikrofon' : 'Włącz mikrofon'}
            </button>
          </div>
        </div>

        {/* Mobile single-row navigation strip */}
        <nav
          aria-label="Nawigacja mobilna"
          className="md:hidden flex items-center justify-around border-t border-[#293345] px-2 h-11 text-xs font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`px-3 py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'text-[#f1f5f9] border-[#a4e01a]'
                    : 'text-[#8fa0b5] border-transparent'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1240px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {micError && (
          <div
            role="alert"
            className="mb-5 bg-[#ff5e57]/12 border border-[#ff5e57]/50 text-[#ffb4ae] rounded-xl px-4 py-3 text-sm flex items-start justify-between gap-4"
          >
            <span>{micError}</span>
            <button
              type="button"
              onClick={() => setMicError(null)}
              className="text-xs underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Zamknij
            </button>
          </div>
        )}

        {view === 'nauka' && (
          <ValidatorView
            piece={activePiece}
            allPieces={allPieces}
            onSelectPiece={handleSelectPiece}
            detectedFreq={detectedFreq}
            micActive={micActive}
            onToggleMic={toggleMic}
            settings={settings}
            onUpdateSettings={updateSettings}
            onSaveRecord={handleSaveRecord}
            practiceRecord={records[activePiece.id]}
          />
        )}

        {view === 'utwory' && (
          <LibraryView
            pieces={allPieces}
            records={records}
            notation={settings.notation}
            lightStaff={settings.lightStaff}
            onPracticePiece={handleSelectPiece}
            onAddCustomPiece={handleAddCustomPiece}
            onDeleteCustomPiece={handleDeleteCustomPiece}
          />
        )}

        {view === 'stroik' && (
          <TunerView
            detectedFreq={detectedFreq}
            micActive={micActive}
            onToggleMic={toggleMic}
            settings={settings}
            onUpdateSettings={updateSettings}
          />
        )}

        {view === 'metronom' && <MetronomeView />}
      </main>

      <footer className="border-t border-[#293345] py-5 mt-auto safe-bottom">
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6 flex flex-wrap items-center justify-between gap-3 text-xs text-[#8fa0b5]">
          <span>Skrzypce Studio · nauka intonacji, nuty i metronom</span>
          <div className="flex flex-wrap items-center gap-3">
            <span className="hidden sm:inline">Postępy zapisywane są lokalnie na urządzeniu</span>
            <PWAInstallButton />
          </div>
        </div>
      </footer>
      <OfflineIndicator />
    </div>
  );
}
