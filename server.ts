import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface SourceCitation {
  url: string;
  title?: string;
}

const SONG_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    composer: { type: 'string' },
    category: { type: 'string', enum: ['utwor', 'etiuda', 'gama', 'cwiczenie'] },
    difficulty: { type: 'string', enum: ['Początkujący', 'Podstawowy', 'Średni'] },
    keySignature: {
      type: 'string',
      enum: ['C', 'G', 'D', 'A', 'E', 'F', 'Am', 'Dm', 'Em', 'Bb'],
    },
    timeNum: { type: 'integer' },
    timeDen: { type: 'integer', enum: [2, 4, 8] },
    defaultBpm: { type: 'integer' },
    description: { type: 'string' },
    tips: { type: 'string' },
    notesText: { type: 'string' },
    copyrightNote: { type: 'string' },
  },
  required: [
    'title',
    'composer',
    'category',
    'difficulty',
    'keySignature',
    'timeNum',
    'timeDen',
    'defaultBpm',
    'description',
    'tips',
    'notesText',
  ],
};

function sanitizeSongJson(
  parsed: Record<string, unknown>,
  fallbackTitle: string,
  fallbackCategory: string,
  fallbackDifficulty: string
) {
  const validCats = ['utwor', 'etiuda', 'gama', 'cwiczenie'];
  const validDiffs = ['Początkujący', 'Podstawowy', 'Średni'];
  const validKeys = ['C', 'G', 'D', 'A', 'E', 'F', 'Am', 'Dm', 'Em', 'Bb'];
  const timeDenRaw = Number(parsed.timeDen);
  const timeNumRaw = Number(parsed.timeNum);
  const bpmRaw = Number(parsed.defaultBpm);

  return {
    title:
      typeof parsed.title === 'string' && parsed.title.trim()
        ? parsed.title.trim()
        : fallbackTitle,
    composer:
      typeof parsed.composer === 'string' && parsed.composer.trim()
        ? parsed.composer.trim()
        : 'Skrzypce Studio',
    category: validCats.includes(String(parsed.category))
      ? String(parsed.category)
      : fallbackCategory,
    difficulty: validDiffs.includes(String(parsed.difficulty))
      ? String(parsed.difficulty)
      : fallbackDifficulty,
    keySignature: validKeys.includes(String(parsed.keySignature))
      ? String(parsed.keySignature)
      : 'G',
    timeSignature: {
      num: Number.isFinite(timeNumRaw) ? Math.max(2, Math.min(6, Math.round(timeNumRaw))) : 4,
      den: timeDenRaw === 8 ? 8 : timeDenRaw === 2 ? 2 : 4,
    },
    defaultBpm: Number.isFinite(bpmRaw) ? Math.max(40, Math.min(160, Math.round(bpmRaw))) : 76,
    description: typeof parsed.description === 'string' ? parsed.description.trim() : '',
    tips: typeof parsed.tips === 'string' ? parsed.tips.trim() : '',
    notesText: typeof parsed.notesText === 'string' ? parsed.notesText.trim() : '',
    copyrightNote:
      typeof parsed.copyrightNote === 'string' && parsed.copyrightNote.trim()
        ? parsed.copyrightNote.trim()
        : undefined,
  };
}

/**
 * Fetches live traditional/folk fiddle tune ABC notation from thesession.org (public JSON API, no key needed).
 */
async function searchTheSession(
  query: string
): Promise<{ name: string; url: string; key: string; meter: string; abc: string } | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const searchResp = await fetch(
      `https://thesession.org/tunes/search?q=${encodeURIComponent(query)}&format=json`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!searchResp.ok) return null;
    const data = (await searchResp.json()) as {
      tunes?: Array<{ id?: number; name?: string; url?: string }>;
    };
    const first = data.tunes?.[0];
    if (!first?.id) return null;

    const controller2 = new AbortController();
    const timer2 = setTimeout(() => controller2.abort(), 5000);
    const detailResp = await fetch(
      `https://thesession.org/tunes/${first.id}?format=json`,
      { signal: controller2.signal }
    );
    clearTimeout(timer2);
    if (!detailResp.ok) return null;
    const detail = (await detailResp.json()) as {
      name?: string;
      settings?: Array<{ key?: string; meter?: string; abc?: string }>;
    };
    const setting = detail.settings?.[0];
    if (!setting?.abc) return null;
    return {
      name: detail.name || first.name || query,
      url: first.url || `https://thesession.org/tunes/${first.id}`,
      key: setting.key || '',
      meter: setting.meter || '',
      abc: setting.abc.slice(0, 1200),
    };
  } catch {
    return null;
  }
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      searchAvailable: Boolean(process.env.GEMINI_API_KEY),
      photoAvailable: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // Search song / etude (uses free live TheSession.org lookup + Gemini structured JSON conversion — avoids google_search 429 limits)
  app.post('/api/songs/search', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error:
          'Wyszukiwanie wymaga klucza API po stronie serwera. Skorzystaj z importu MusicXML/ABC lub edytora ręcznego.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const query = typeof body.query === 'string' ? body.query.trim().slice(0, 120) : '';
    const difficulty =
      body.difficulty === 'Podstawowy' || body.difficulty === 'Średni'
        ? body.difficulty
        : 'Początkujący';
    const category =
      body.category === 'etiuda' || body.category === 'gama' || body.category === 'cwiczenie'
        ? body.category
        : 'utwor';

    if (query.length < 2) {
      res.status(400).json({ error: 'Wpisz tytuł piosenki lub etiudy (min. 2 znaki).' });
      return;
    }

    try {
      // Step 1: check live public fiddle tune catalog (thesession.org)
      const sessionMatch = category === 'utwor' ? await searchTheSession(query) : null;
      const sources: SourceCitation[] = [];
      if (sessionMatch) {
        sources.push({
          url: sessionMatch.url,
          title: `TheSession.org — ${sessionMatch.name}`,
        });
      }
      // Helpful legal sheet music reference links for the user
      sources.push({
        url: `https://musescore.com/sheetmusic?text=${encodeURIComponent(query + ' violin')}`,
        title: `MuseScore — szukaj „${query}”`,
      });
      if (category === 'etiuda' || category === 'utwor') {
        sources.push({
          url: `https://imslp.org/index.php?search=${encodeURIComponent(query)}`,
          title: `IMSLP — domena publiczna`,
        });
      }

      const systemInstruction = `Jesteś doświadczonym nauczycielem gry na skrzypcach (I pozycja, zakres G3–B5) dla polskich uczniów.
Zwracaj poprawny obiekt JSON zgodny ze schematem.
Format pola notesText: 12 do 36 nut oddzielonych spacją, WYŁĄCZNIE tokeny postaci Note[#|b]Octave[:w|:h|:e], np.:
"D4 E4 F#4 G4 A4:h G4 F#4 E4 D4:h"
Dozwolone nuty: TYLKO od G3 do B5 (bez pauz, bez kresek taktowych, bez liter z/r, bez nawiasów).
Dźwięki używają wyłącznie angielskiego B (nie H) oraz # lub b (np. F#4, Bb3, C#5).
Czas trwania: brak przyrostka = ćwierćnuta, :w = cała, :h = półnuta, :e = ósemka.
Zasady praw autorskich:
- Dla utworów tradycyjnych, ludowych, kolęd, klasyki (domena publiczna: Bach, Vivaldi, Mozart, Beethoven, Wohlfahrt, Kayser, Ševčík itp.) oraz podanego zapisu ABC zwróć wierną, poprawną melodię dopasowaną do poziomu "${difficulty}" w I pozycji skrzypiec.
- Dla współczesnych piosenek chronionych prawem autorskim NIE odtwarzaj pełnej chronionej melodii nuta w nutę: wpisz w copyrightNote krótką informację po polsku i ułóż w notesText krótkie edukacyjne ćwiczenie w tonacji utworu do rozgrzewki.`;

      const promptParts = [
        `Utwórz opracowanie na skrzypce (I pozycja) dla zapytania: "${query}".`,
        `Typ: ${category === 'etiuda' ? 'etiuda / ćwiczenie skrzypcowe' : 'piosenka / utwór'}.`,
        `Poziom trudności: ${difficulty}.`,
      ];
      if (sessionMatch) {
        promptParts.push(
          `Znaleziono w TheSession.org prawdziwą melodię "${sessionMatch.name}" (tonacja: ${sessionMatch.key}, metrum: ${sessionMatch.meter}). Przetłumacz główną linię (pierwsze 16–32 nuty) z tego zapisu ABC na format notesText (G3–B5):\n${sessionMatch.abc}`
        );
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: promptParts.join('\n'),
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SONG_SCHEMA,
        },
        store: false,
      });

      const raw = interaction.output_text?.trim() ?? '';
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      if (!parsed || typeof parsed.notesText !== 'string' || !parsed.notesText.trim()) {
        res.status(502).json({
          error: 'Nie udało się utworzyć zapisu nut dla tego zapytania. Spróbuj innego tytułu lub dodaj zdjęcie nut.',
          sources,
        });
        return;
      }

      res.json({
        result: sanitizeSongJson(parsed, query, category, difficulty),
        sources,
      });
    } catch (err) {
      const e = err as { status?: number; message?: string };
      console.error('[/api/songs/search] Error:', e?.status, e?.message);
      if (e?.status === 403 || e?.status === 401) {
        res.status(403).json({
          error: 'Klucz API jest nieprawidłowy lub nieaktywny. Sprawdź panel Settings > Secrets.',
        });
        return;
      }
      if (e?.status === 429) {
        res.status(429).json({
          error: 'Przekroczono chwilowy limit zapytań. Spróbuj ponownie za kilka sekund.',
        });
        return;
      }
      res.status(500).json({
        error: 'Nie udało się wyszukać utworu. Spróbuj ponownie lub wczytaj zdjęcie / plik MusicXML.',
      });
    }
  });

  // Recognize sheet music from a photo (OMR via Gemini multimodal Interactions API)
  app.post('/api/songs/from-image', async (req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error:
          'Rozpoznawanie nut ze zdjęcia wymaga klucza API po stronie serwera. Na statycznym GitHub Pages skorzystaj z importu MusicXML/ABC lub edytora ręcznego.',
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mimeType =
      body.mimeType === 'image/png' || body.mimeType === 'image/webp'
        ? body.mimeType
        : 'image/jpeg';
    const difficulty =
      body.difficulty === 'Podstawowy' || body.difficulty === 'Średni'
        ? body.difficulty
        : 'Początkujący';
    const category =
      body.category === 'etiuda' || body.category === 'gama' || body.category === 'cwiczenie'
        ? body.category
        : 'utwor';

    if (!imageBase64 || imageBase64.length < 200) {
      res.status(400).json({ error: 'Brak poprawnego zdjęcia nut. Wybierz wyraźne zdjęcie strony.' });
      return;
    }
    if (imageBase64.length > 7_500_000) {
      res.status(413).json({ error: 'Zdjęcie jest zbyt duże. Użyj mniejszego pliku (do ok. 5 MB).' });
      return;
    }

    const systemInstruction = `Jesteś precyzyjnym systemem OMR (Optical Music Recognition) oraz nauczycielem skrzypiec.
Odczytaj nuty z przesłanego zdjęcia partytury / podręcznika skrzypcowego (klucz wiolinowy, kolejno pięciolinie od góry do dołu, takty od lewej do prawej).
Zwróć uwagę na:
1. Znaki przykluczowe (krzyżyki # lub bemole b) oraz znaki przygodne (krzyżyk, bemol, kasownik) — zastosuj je do wszystkich kolejnych nut tej samej wysokości w takcie!
2. Metrum i rytm (cała :w, półnuta :h, ćwierćnuta bez przyrostka, ósemka :e).
3. Jeśli na zdjęciu są dwie linie (np. skrzypce + fortepian), odczytaj wyłącznie górną linię melodyczną (skrzypce).
4. Format notesText: oddzielone spacją tokeny Note[#|b]Octave[:w|:h|:e], np. "G3 A3 B3 C4 D4:h". Używaj wyłącznie angielskiego B (nie H). Bez pauz i kresek taktowych. Jeśli zdjęcie zawiera ponad 48 nut, odczytaj pierwsze 48 nut i napisz o tym w copyrightNote.
5. Jeśli któraś nuta jest rozmazana lub nieczytelna, wpisz najlepszy odczyt i w polu copyrightNote zamieść krótką uwagę po polsku, które takty warto sprawdzić przed grą.
6. Jeśli na zdjęciu NIE ma żadnych nut, wpisz w notesText pusty string "" i wyjaśnij w description po polsku.`;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: imageBase64,
          },
          {
            type: 'text',
            text: `Odczytaj nuty z tego zdjęcia na skrzypce. Kategoria docelowa: ${category}, poziom: ${difficulty}. Odczytaj tytuł i kompozytora jeśli są widoczne.`,
          },
        ],
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'medium' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SONG_SCHEMA,
        },
        store: false,
      });

      const raw = interaction.output_text?.trim() ?? '';
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      if (!parsed || typeof parsed.notesText !== 'string' || !parsed.notesText.trim()) {
        res.status(422).json({
          error:
            (parsed && typeof parsed.description === 'string' && parsed.description) ||
            'Nie udało się odczytać nut z tego zdjęcia. Zrób ostrzejsze, dobrze oświetlone zdjęcie pojedynczej pięciolinii na wprost.',
        });
        return;
      }

      res.json({
        result: sanitizeSongJson(parsed, 'Nuty ze zdjęcia', category, difficulty),
      });
    } catch (err) {
      const e = err as { status?: number; message?: string };
      console.error('[/api/songs/from-image] Error:', e?.status, e?.message);
      if (e?.status === 403 || e?.status === 401) {
        res.status(403).json({
          error: 'Klucz API jest nieprawidłowy lub nieaktywny. Sprawdź panel Settings > Secrets.',
        });
        return;
      }
      if (e?.status === 429) {
        res.status(429).json({
          error: 'Przekroczono chwilowy limit zapytań. Spróbuj ponownie za kilka sekund.',
        });
        return;
      }
      res.status(500).json({
        error: 'Wystąpił błąd podczas analizy zdjęcia. Spróbuj ponownie z mniejszym lub jaśniejszym zdjęciem.',
      });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/.*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Skrzypce Studio server running on http://0.0.0.0:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
