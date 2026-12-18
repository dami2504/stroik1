import { useEffect, useRef, useState } from 'react';

export type VoiceCommand = 'reset' | 'start' | 'stop';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
  isFinal: boolean;
  length: number;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function useVoiceCommands(
  enabled: boolean,
  onCommand: (cmd: VoiceCommand, rawText: string) => void
) {
  const [supported] = useState<boolean>(() => getSpeechRecognitionCtor() !== null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastHeard, setLastHeard] = useState<string | null>(null);

  const onCommandRef = useRef(onCommand);
  onCommandRef.current = onCommand;
  const lastTriggerRef = useRef(0);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    if (!enabled) {
      setListening(false);
      setError(null);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Ta przeglądarka nie obsługuje rozpoznawania mowy (Web Speech API).');
      setListening(false);
      return;
    }

    let cancelled = false;
    let fatalError = false;
    let restartTimer: number | null = null;
    const recognition = new Ctor();
    recognition.lang = 'pl-PL';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    const matchCommand = (text: string): VoiceCommand | null => {
      const normalized = text.toLowerCase().trim();
      if (/\b(reset|rezet|od nowa|jeszcze raz|powtórz|powtorz|restart)\b/.test(normalized)) {
        return 'reset';
      }
      if (/\b(stop|zatrzymaj|pauza)\b/.test(normalized)) {
        return 'stop';
      }
      if (/\b(start|graj|zaczynamy)\b/.test(normalized)) {
        return 'start';
      }
      return null;
    };

    recognition.onresult = (event) => {
      let combined = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        combined += ' ' + (event.results[i][0]?.transcript ?? '');
      }
      const clean = combined.trim();
      if (!clean) return;
      setLastHeard(clean.slice(-28));

      const cmd = matchCommand(clean);
      if (cmd) {
        const now = Date.now();
        if (now - lastTriggerRef.current > 1600) {
          lastTriggerRef.current = now;
          onCommandRef.current(cmd, clean);
        }
      }
    };

    recognition.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') {
        return; // normal during quiet practice
      }
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        fatalError = true;
        setError('Brak zgody na rozpoznawanie mowy w przeglądarce.');
        setListening(false);
        return;
      }
      if (event.error === 'audio-capture') {
        fatalError = true;
        setError('Na tym urządzeniu rozpoznawanie mowy nie może działać jednocześnie z mikrofonem stroika.');
        setListening(false);
        return;
      }
    };

    recognition.onend = () => {
      if (!cancelled && !fatalError && enabledRef.current) {
        restartTimer = window.setTimeout(() => {
          if (!cancelled && !fatalError && enabledRef.current) {
            try {
              recognition.start();
            } catch {
              // ignore rapid double-start
            }
          }
        }, 350);
      } else {
        setListening(false);
      }
    };

    try {
      setError(null);
      recognition.start();
      setListening(true);
    } catch {
      fatalError = true;
      setError('Nie udało się uruchomić komend głosowych (na iOS czasem trzeba wyłączyć mikrofon stroika).');
      setListening(false);
    }

    return () => {
      cancelled = true;
      if (restartTimer !== null) window.clearTimeout(restartTimer);
      try {
        recognition.onend = null;
        recognition.abort();
      } catch {
        // ignore
      }
      setListening(false);
    };
  }, [enabled]);

  return { supported, listening, error, lastHeard };
}
