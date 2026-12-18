export type ViolinStringName = 'G' | 'D' | 'A' | 'E';

export type NoteDuration = 'whole' | 'half' | 'quarter' | 'eighth';

export type PieceCategory = 'gama' | 'cwiczenie' | 'utwor' | 'wlasny';

export type DifficultyLevel = 'Początkujący' | 'Podstawowy' | 'Średni';

export type NotationSystem = 'B' | 'H';

export type AppView = 'nauka' | 'pozycje' | 'stroik' | 'metronom' | 'utwory';

export interface ViolinStringDef {
  name: ViolinStringName;
  octave: number;
  midi: number;
  semiFromA4: number;
}

export interface ScoreNote {
  midi: number;
  duration: NoteDuration;
  string?: ViolinStringName;
  finger?: 0 | 1 | 2 | 3 | 4;
  lyric?: string;
}

export interface Piece {
  id: string;
  title: string;
  composer: string;
  category: PieceCategory;
  difficulty: DifficultyLevel;
  keySignature: string; // e.g. 'G', 'D', 'A', 'C', 'Am', 'F'
  keySharps: number; // positive for sharps, negative for flats
  timeSignature: { num: number; den: number };
  defaultBpm: number;
  description: string;
  tips: string;
  notes: ScoreNote[];
  isCustom?: boolean;
}

export type NoteEvalStatus = 'pending' | 'active' | 'pure' | 'adjusted' | 'off' | 'missed';

export interface NoteEvaluation {
  status: NoteEvalStatus;
  avgCents: number | null;
  lastCents: number | null;
  attempts: number;
}

export interface PracticeRecord {
  pieceId: string;
  bestAccuracy: number;
  lastAccuracy: number;
  lastAvgCents: number;
  attempts: number;
  lastPracticedAt: string;
}

export interface AppSettings {
  a4: number;
  notation: NotationSystem;
  tunerMode: 'violin' | 'chrom';
  toleranceCents: 8 | 15 | 25;
  holdMs: 200 | 350 | 550;
  showFingerings: boolean;
  showNoteNames: boolean;
  lightStaff: boolean;
  compactStaff: boolean;
  micSensitivity: number; // 1 (low) to 10 (high)
  playClickDuringPractice: boolean;
  validatorMode: 'wait' | 'tempo';
}

export interface ActivePitch {
  freq: number;
  rms: number;
  midiFloat: number;
  centsFromTarget?: number;
}
