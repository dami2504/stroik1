import { AppSettings, FindNoteStats, Piece, PracticeRecord, PracticeSession, ViolinStringName } from './types';

const KEYS = {
  settings: 'skrzypce_studio_settings_v1',
  customPieces: 'skrzypce_studio_custom_pieces_v1',
  records: 'skrzypce_studio_records_v1',
  sessions: 'skrzypce_studio_sessions_v1',
  findStats: 'skrzypce_studio_find_stats_v1',
};

const EMPTY_FIND_STATS: FindNoteStats = {
  totalNotesCompleted: 0,
  totalStringsHit: 0,
  byString: {
    G: { count: 0, sumAbsCents: 0 },
    D: { count: 0, sumAbsCents: 0 },
    A: { count: 0, sumAbsCents: 0 },
    E: { count: 0, sumAbsCents: 0 },
  },
  lastPracticedAt: null,
};

export const DEFAULT_SETTINGS: AppSettings = {
  a4: 440,
  notation: 'B',
  tunerMode: 'violin',
  toleranceCents: 15,
  holdMs: 350,
  showFingerings: true,
  showNoteNames: true,
  lightStaff: true,
  compactStaff: typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  micSensitivity: 7,
  playClickDuringPractice: false,
  validatorMode: 'wait',
  elasticTempo: true,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(KEYS.settings);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(KEYS.settings, JSON.stringify(settings));
  } catch {
    // ignore quota/private errors
  }
}

export function loadCustomPieces(): Piece[] {
  try {
    const raw = localStorage.getItem(KEYS.customPieces);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomPieces(pieces: Piece[]): void {
  try {
    localStorage.setItem(KEYS.customPieces, JSON.stringify(pieces));
  } catch {
    // ignore
  }
}

export function loadPracticeRecords(): Record<string, PracticeRecord> {
  try {
    const raw = localStorage.getItem(KEYS.records);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function savePracticeRecord(record: PracticeRecord): Record<string, PracticeRecord> {
  const current = loadPracticeRecords();
  const prev = current[record.pieceId];
  const merged: PracticeRecord = {
    pieceId: record.pieceId,
    bestAccuracy: prev ? Math.max(prev.bestAccuracy, record.bestAccuracy) : record.bestAccuracy,
    lastAccuracy: record.lastAccuracy,
    lastAvgCents: record.lastAvgCents,
    attempts: (prev?.attempts ?? 0) + 1,
    lastPracticedAt: record.lastPracticedAt,
  };
  const next = { ...current, [record.pieceId]: merged };
  try {
    localStorage.setItem(KEYS.records, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function loadPracticeSessions(): PracticeSession[] {
  try {
    const raw = localStorage.getItem(KEYS.sessions);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendPracticeSession(session: PracticeSession): PracticeSession[] {
  const current = loadPracticeSessions();
  const next = [...current, session].slice(-120);
  try {
    localStorage.setItem(KEYS.sessions, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function clearAllProgressHistory(): {
  records: Record<string, PracticeRecord>;
  sessions: PracticeSession[];
  findStats: FindNoteStats;
} {
  try {
    localStorage.removeItem(KEYS.records);
    localStorage.removeItem(KEYS.sessions);
    localStorage.removeItem(KEYS.findStats);
  } catch {
    // ignore
  }
  return { records: {}, sessions: [], findStats: { ...EMPTY_FIND_STATS, byString: { G: { count: 0, sumAbsCents: 0 }, D: { count: 0, sumAbsCents: 0 }, A: { count: 0, sumAbsCents: 0 }, E: { count: 0, sumAbsCents: 0 } } } };
}

export function loadFindNoteStats(): FindNoteStats {
  try {
    const raw = localStorage.getItem(KEYS.findStats);
    if (!raw) return EMPTY_FIND_STATS;
    const parsed = JSON.parse(raw);
    return {
      totalNotesCompleted: Number(parsed?.totalNotesCompleted) || 0,
      totalStringsHit: Number(parsed?.totalStringsHit) || 0,
      byString: {
        G: parsed?.byString?.G ?? { count: 0, sumAbsCents: 0 },
        D: parsed?.byString?.D ?? { count: 0, sumAbsCents: 0 },
        A: parsed?.byString?.A ?? { count: 0, sumAbsCents: 0 },
        E: parsed?.byString?.E ?? { count: 0, sumAbsCents: 0 },
      },
      lastPracticedAt: typeof parsed?.lastPracticedAt === 'string' ? parsed.lastPracticedAt : null,
    };
  } catch {
    return EMPTY_FIND_STATS;
  }
}

export function recordFindNoteHit(
  stringName: ViolinStringName,
  absCents: number,
  completedWholeNote: boolean
): FindNoteStats {
  const cur = loadFindNoteStats();
  const prevStr = cur.byString[stringName] ?? { count: 0, sumAbsCents: 0 };
  const next: FindNoteStats = {
    totalNotesCompleted: cur.totalNotesCompleted + (completedWholeNote ? 1 : 0),
    totalStringsHit: cur.totalStringsHit + 1,
    byString: {
      ...cur.byString,
      [stringName]: {
        count: prevStr.count + 1,
        sumAbsCents: prevStr.sumAbsCents + Math.abs(absCents),
      },
    },
    lastPracticedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(KEYS.findStats, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export interface StudioBackupPayload {
  app: 'Skrzypce Studio';
  version: 1;
  exportedAt: string;
  settings: AppSettings;
  customPieces: Piece[];
  records: Record<string, PracticeRecord>;
  sessions: PracticeSession[];
  findStats: FindNoteStats;
}

export function exportBackupJson(): string {
  const payload: StudioBackupPayload = {
    app: 'Skrzypce Studio',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: loadSettings(),
    customPieces: loadCustomPieces(),
    records: loadPracticeRecords(),
    sessions: loadPracticeSessions(),
    findStats: loadFindNoteStats(),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Merges a JSON backup file into existing localStorage data without losing newer records/pieces.
 */
export function importBackupJson(jsonText: string): {
  error?: string;
  settings?: AppSettings;
  customPieces?: Piece[];
  records?: Record<string, PracticeRecord>;
  sessions?: PracticeSession[];
  findStats?: FindNoteStats;
  addedSessions?: number;
  addedPieces?: number;
} {
  let parsed: Partial<StudioBackupPayload>;
  try {
    parsed = JSON.parse(jsonText) as Partial<StudioBackupPayload>;
  } catch {
    return { error: 'Ten plik nie jest poprawną kopią zapasową JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || parsed.app !== 'Skrzypce Studio') {
    return { error: 'To nie jest plik kopii zapasowej z aplikacji Skrzypce Studio.' };
  }

  // Merge custom pieces by id
  const curPieces = loadCustomPieces();
  const pieceMap = new Map<string, Piece>();
  for (const p of curPieces) pieceMap.set(p.id, p);
  let addedPieces = 0;
  if (Array.isArray(parsed.customPieces)) {
    for (const p of parsed.customPieces) {
      if (p && typeof p.id === 'string' && Array.isArray(p.notes) && !pieceMap.has(p.id)) {
        pieceMap.set(p.id, p);
        addedPieces++;
      }
    }
  }
  const mergedPieces = Array.from(pieceMap.values());
  saveCustomPieces(mergedPieces);

  // Merge practice records (keep higher bestAccuracy & attempt count)
  const curRecords = loadPracticeRecords();
  const mergedRecords: Record<string, PracticeRecord> = { ...curRecords };
  if (parsed.records && typeof parsed.records === 'object') {
    for (const [id, rec] of Object.entries(parsed.records)) {
      if (!rec || typeof rec.bestAccuracy !== 'number') continue;
      const prev = mergedRecords[id];
      if (!prev) {
        mergedRecords[id] = rec;
      } else {
        const keepNewer = (rec.lastPracticedAt || '') >= (prev.lastPracticedAt || '');
        mergedRecords[id] = {
          pieceId: id,
          bestAccuracy: Math.max(prev.bestAccuracy, rec.bestAccuracy),
          lastAccuracy: keepNewer ? rec.lastAccuracy : prev.lastAccuracy,
          lastAvgCents: keepNewer ? rec.lastAvgCents : prev.lastAvgCents,
          attempts: Math.max(prev.attempts, rec.attempts),
          lastPracticedAt: keepNewer ? rec.lastPracticedAt : prev.lastPracticedAt,
        };
      }
    }
  }
  try {
    localStorage.setItem(KEYS.records, JSON.stringify(mergedRecords));
  } catch {
    // ignore
  }

  // Merge sessions by id sorted chronologically
  const curSessions = loadPracticeSessions();
  const sesMap = new Map<string, PracticeSession>();
  for (const s of curSessions) sesMap.set(s.id, s);
  let addedSessions = 0;
  if (Array.isArray(parsed.sessions)) {
    for (const s of parsed.sessions) {
      if (s && typeof s.id === 'string' && !sesMap.has(s.id)) {
        sesMap.set(s.id, s);
        addedSessions++;
      }
    }
  }
  const mergedSessions = Array.from(sesMap.values())
    .sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''))
    .slice(-200);
  try {
    localStorage.setItem(KEYS.sessions, JSON.stringify(mergedSessions));
  } catch {
    // ignore
  }

  // Merge FindNote stats (take larger counts if backup is ahead)
  const curFind = loadFindNoteStats();
  const incFind = parsed.findStats;
  let mergedFind = curFind;
  if (incFind && typeof incFind.totalStringsHit === 'number' && incFind.totalStringsHit > curFind.totalStringsHit) {
    mergedFind = {
      totalNotesCompleted: incFind.totalNotesCompleted || 0,
      totalStringsHit: incFind.totalStringsHit || 0,
      byString: {
        G: incFind.byString?.G ?? curFind.byString.G,
        D: incFind.byString?.D ?? curFind.byString.D,
        A: incFind.byString?.A ?? curFind.byString.A,
        E: incFind.byString?.E ?? curFind.byString.E,
      },
      lastPracticedAt: incFind.lastPracticedAt ?? curFind.lastPracticedAt,
    };
    try {
      localStorage.setItem(KEYS.findStats, JSON.stringify(mergedFind));
    } catch {
      // ignore
    }
  }

  const nextSettings =
    parsed.settings && typeof parsed.settings === 'object'
      ? { ...loadSettings(), ...parsed.settings }
      : loadSettings();
  saveSettings(nextSettings);

  return {
    settings: nextSettings,
    customPieces: mergedPieces,
    records: mergedRecords,
    sessions: mergedSessions,
    findStats: mergedFind,
    addedSessions,
    addedPieces,
  };
}

export function requestPersistentStorage(): void {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
  } catch {
    // ignore
  }
}
