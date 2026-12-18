import { AppSettings, Piece, PracticeRecord } from './types';

const KEYS = {
  settings: 'skrzypce_studio_settings_v1',
  customPieces: 'skrzypce_studio_custom_pieces_v1',
  records: 'skrzypce_studio_records_v1',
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
