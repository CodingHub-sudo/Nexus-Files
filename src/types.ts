export interface MoveItem {
  src: string;
  plannedDst: string;
  category: string;
  sourceRoot: string;
  relPath: string;
  size: number;
  mtime: number;
  contentHash?: string;
  duplicateGroup?: string;
  restoredParent?: string;
  reason?: string;
}

export type FileFilter =
  | { mode: 'all' }
  | { mode: 'category'; category: string }
  | { mode: 'extensions'; extensions: string[] };

export interface AnalyzeProgress {
  phase: 'walk' | 'hash' | 'plan' | 'execute' | 'undo' | 'audit' | 'done';
  message: string;
  scanned: number;
  hashed: number;
  processed: number;
  total: number | null;
}

export interface AnalyzeOptions {
  structureMode: 'category' | 'preserve' | 'mirror';
  dupeKeeper: 'newest' | 'oldest' | 'shortest_path';
  batchLimit: number | null;
  detectCorrupted: boolean;
  autoRemoveDupes: boolean;
}

export interface Plan {
  /** Processing scope used to build this plan; separate from routing decisions. */
  fileFilter: FileFilter;
  moves: MoveItem[];
  duplicates: Record<string, string[]>;
  duplicateDeletes: string[];
  corruptedFiles: Record<string, string>;
  /** Access/read errors are reported here and never auto-quarantined. */
  unreadableFiles: Record<string, string>;
  /** Candidate files intentionally excluded by a strict type/category filter. */
  filesSkippedByFilter: number;
  emptyDirs: string[];
  categoryCounts: Record<string, number>;
  filesScanned: number;
  filesHashed: number;
  recoveredParentsCount: number;
  /** Files a migration decision told the pass to leave where they are. */
  leftBehind: number;
}

export interface UndoRecord {
  kind: 'move' | 'quarantine' | 'rmdir';
  from: string;
  to: string;
}

export type DesktopExecuteResult =
  | { cancelled: true; changed: false; message: string }
  | { cancelled: false; manifestPath: string };

export interface ExecuteResult {
  dryRun: boolean;
  moved: number;
  quarantined: number;
  removedDirs: number;
  skipped: number;
  errors: string[];
  journal: UndoRecord[];
  log: string[];
}
