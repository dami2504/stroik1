import React, { useState } from 'react';
import { Download, Share, PlusSquare, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1c2330] border border-[#293345] text-xs font-medium text-[#f1f5f9] hover:border-[#6b9be0] transition cursor-pointer whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5 text-[#6b9be0]" />
        Zainstaluj aplikację
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowIOSGuide(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1c2330] border border-[#293345] text-xs font-medium text-[#cbd5e1] hover:text-[#f1f5f9] hover:border-[#6b9be0] transition cursor-pointer whitespace-nowrap shrink-0"
      >
        <Share className="w-3.5 h-3.5 text-[#6b9be0]" />
        {isIOS ? 'Dodaj na ekran iPhone' : 'Instalacja na iOS'}
      </button>

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ios-install-title"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#141923] border border-[#293345] p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="ios-install-title" className="text-lg font-semibold text-[#f1f5f9]">
                  Dodaj Skrzypce Studio na iPhone / iPad
                </h2>
                <p className="text-xs text-[#8fa0b5] mt-1">
                  Działa jak natywna aplikacja — pełny ekran i tryb offline.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="p-1 text-[#8fa0b5] hover:text-[#f1f5f9] cursor-pointer"
                aria-label="Zamknij"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <ol className="space-y-3 text-sm text-[#cbd5e1]">
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-md bg-[#1c2330] border border-[#293345] flex items-center justify-center font-mono text-xs text-[#6b9be0] shrink-0">
                  1
                </span>
                <span>
                  Otwórz stronę w przeglądarce <strong className="text-[#f1f5f9]">Safari</strong> (przez HTTPS, np. z GitHub Pages).
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-md bg-[#1c2330] border border-[#293345] flex items-center justify-center font-mono text-xs text-[#6b9be0] shrink-0">
                  2
                </span>
                <span className="flex flex-wrap items-center gap-1">
                  Dotknij ikony <strong className="text-[#f1f5f9] inline-flex items-center gap-1"><Share className="w-3.5 h-3.5" /> Udostępnij</strong> na dolnym pasku Safari.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-md bg-[#1c2330] border border-[#293345] flex items-center justify-center font-mono text-xs text-[#6b9be0] shrink-0">
                  3
                </span>
                <span className="flex flex-wrap items-center gap-1">
                  Przewiń i wybierz <strong className="text-[#f1f5f9] inline-flex items-center gap-1"><PlusSquare className="w-3.5 h-3.5" /> Do ekranu początkowego</strong>, a potem <strong className="text-[#a4e01a]">Dodaj</strong>.
                </span>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2.5 rounded-xl bg-[#a4e01a] text-[#0d1f05] text-sm font-semibold hover:brightness-110 transition cursor-pointer"
            >
              Rozumiem
            </button>
          </div>
        </div>
      )}
    </>
  );
};
