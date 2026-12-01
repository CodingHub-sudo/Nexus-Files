import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { FileFilter, Plan } from '../types';
import {
  resolvePlacement,
  type MigrationDecision,
  type UnmatchedMode,
  normalizeExtensionToken,
} from './migrationDecisions';

const PROTECTED_NAMES = new Set([
  '.git', '.svn', 'node_modules', '.venv', 'venv', '__pycache__',
  'desktop.ini', 'thumbs.db', '.ds_store', '$recycle.bin', '.nexus_undo',
]);

export interface OrganizeOptions {
  organizeLooseOnly: boolean;
  shieldDiverseFolders: boolean;
  autoRemoveDupes: boolean;
  detectCorrupted: boolean;
  cleanEmptyDirs: boolean;
  /** Empty or omitted keeps the extension-rule sort. */
  decisions?: MigrationDecision[];
  /** Used only when at least one decision names a file type. */
  unmatched?: UnmatchedMode;
  /** Strict scope: files outside this filter are not opened or acted on. */
  fileFilter?: FileFilter;
}

interface UndoManifest {
  timestamp: string;
  dryRun: boolean;
  moves: { src: string; dst: string }[];
  quarantined: { src: string; dst: string }[];
  removedDirs: string[];
}

export function computeSHA256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk: Buffer) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function matchesFileFilter(filePath: string, filter: FileFilter | undefined, rules: Record<string, string>): boolean {
  if (!filter || filter.mode === 'all') return true;
  const ext = path.extname(filePath).toLowerCase();
  if (filter.mode === 'category') {
    const selectedCategory = filter.category.trim().toUpperCase();
    return Boolean(selectedCategory) && (rules[ext] || 'MISC').trim().toUpperCase() === selectedCategory;
  }
  const extensions = new Set(
    filter.extensions
      .map((token) => normalizeExtensionToken(token))
      .filter((token): token is string => Boolean(token) && token !== '*'),
  );
  return extensions.has(ext);
}

async function isDiverseProjectFolder(dirPath: string, rules: Record<string, string>): Promise<boolean> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    const categoriesFound = new Set<string>();

    for (const entry of entries) {
      if (entry.name.startsWith('.') || PROTECTED_NAMES.has(entry.name.toLowerCase())) {
        continue;
      }
      if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        categoriesFound.add(rules[ext] || 'MISC');
        if (categoriesFound.size >= 2) return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function reserveDestination(used: Set<string>, desired: string): string {
  const key = (value: string) => path.resolve(value).toLowerCase();
  if (!used.has(key(desired))) {
    used.add(key(desired));
    return desired;
  }
  const ext = path.extname(desired);
  const base = desired.slice(0, desired.length - ext.length);
  let n = 2;
  let next = `${base}-${n}${ext}`;
  while (used.has(key(next))) {
    n += 1;
    next = `${base}-${n}${ext}`;
  }
  used.add(key(next));
  return next;
}

export async function analyzeWorkspace(
  sources: string[],
  destination: string,
  rules: Record<string, string>,
  options: OrganizeOptions,
  onProgress?: (msg: string) => void
): Promise<Plan> {
  const plan: Plan = {
    fileFilter: options.fileFilter ?? { mode: 'all' },
    moves: [],
    duplicates: {},
    duplicateDeletes: [],
    corruptedFiles: {},
    unreadableFiles: {},
    filesSkippedByFilter: 0,
    emptyDirs: [],
    categoryCounts: {},
    filesScanned: 0,
    filesHashed: 0,
    recoveredParentsCount: 0,
    leftBehind: 0,
  };

  const decisions = options.decisions ?? [];
  const unmatched = options.unmatched ?? 'rules';
  const placementFor = (file: string) => resolvePlacement(
    path.extname(file).toLowerCase(),
    decisions,
    unmatched,
    rules,
    destination,
  );

  const candidateFiles: string[] = [];
  const openedDirs: string[] = [];

  for (const srcRoot of sources) {
    const entries = await fs.readdir(srcRoot, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(srcRoot, entry.name);
      if (PROTECTED_NAMES.has(entry.name.toLowerCase())) continue;

      if (entry.isFile()) {
        candidateFiles.push(fullPath);
        continue;
      }

      if (!entry.isDirectory() || options.organizeLooseOnly) continue;

      if (options.shieldDiverseFolders && await isDiverseProjectFolder(fullPath, rules)) {
        continue;
      }

      const subEntries = await fs.readdir(fullPath, { withFileTypes: true });
      openedDirs.push(fullPath);
      for (const sub of subEntries) {
        if (sub.isFile() && !PROTECTED_NAMES.has(sub.name.toLowerCase())) {
          candidateFiles.push(path.join(fullPath, sub.name));
        }
      }
    }
  }

  const sizeMap = new Map<number, string[]>();

  for (const file of candidateFiles) {
    if (!matchesFileFilter(file, options.fileFilter, rules)) {
      plan.filesSkippedByFilter++;
      continue;
    }
    plan.filesScanned++;
    if (onProgress && plan.filesScanned % 20 === 0) {
      onProgress(`Inspecting: ${plan.filesScanned} items...`);
    }

    if (placementFor(file).kind === 'leave') {
      plan.leftBehind += 1;
      continue;
    }

    try {
      const stat = await fs.stat(file);
      try {
        const handle = await fs.open(file, 'r');
        await handle.close();
      } catch {
        plan.unreadableFiles[file] = 'Could not open file for reading; left in place';
        continue;
      }
      if (options.detectCorrupted && stat.size === 0 && !file.endsWith('.gitkeep') && !file.endsWith('.keep')) {
        plan.corruptedFiles[file] = 'Empty 0-byte file';
        continue;
      }
      const list = sizeMap.get(stat.size) || [];
      list.push(file);
      sizeMap.set(stat.size, list);
    } catch {
      plan.unreadableFiles[file] = 'Could not read file metadata; left in place';
    }
  }

  const hashMap = new Map<string, string[]>();
  for (const [, files] of sizeMap.entries()) {
    if (files.length > 1 && options.autoRemoveDupes) {
      for (const file of files) {
        try {
          const hash = await computeSHA256(file);
          plan.filesHashed++;
          const group = hashMap.get(hash) || [];
          group.push(file);
          hashMap.set(hash, group);
        } catch {
          plan.unreadableFiles[file] = 'Could not read file contents; left in place';
        }
      }
    } else {
      for (const file of files) {
        hashMap.set(`unique_${file}`, [file]);
      }
    }
  }

  const reserved = new Set<string>();
  for (const [hashKey, files] of hashMap.entries()) {
    const ranked = await Promise.all(files.map(async (file) => {
      try {
        const stat = await fs.stat(file);
        return { file, mtime: stat.mtimeMs, size: stat.size };
      } catch {
        return { file, mtime: 0, size: 0 };
      }
    }));
    ranked.sort((a, b) => b.mtime - a.mtime || a.file.length - b.file.length);
    const ordered = ranked.map((item) => item.file);
    const isDupe = !hashKey.startsWith('unique_') && ordered.length > 1;
    if (isDupe) {
      plan.duplicates[hashKey] = ordered;
      plan.duplicateDeletes.push(...ordered.slice(1));
    }

    const keeper = ranked[0];
    const placement = placementFor(keeper.file);
    if (placement.kind === 'leave') continue;
    const category = placement.folder;
    const desired = path.join(placement.destinationRoot, category, path.basename(keeper.file));
    const plannedDst = reserveDestination(reserved, desired);
    if (path.resolve(keeper.file) === path.resolve(plannedDst)) continue;

    plan.moves.push({
      src: keeper.file,
      plannedDst,
      category,
      sourceRoot: sources[0] || '',
      relPath: path.basename(keeper.file),
      size: keeper.size,
      mtime: keeper.mtime,
      contentHash: isDupe ? hashKey : '',
      reason: placement.kind,
    });
    plan.categoryCounts[category] = (plan.categoryCounts[category] || 0) + 1;
  }

  const hasStrictFileFilter = options.fileFilter && options.fileFilter.mode !== 'all';
  // A scoped run must not clean directories: an unselected file may be inside.
  if (options.cleanEmptyDirs && !hasStrictFileFilter) {
    const leaving = new Set<string>([
      ...plan.moves.map((move) => path.resolve(move.src)),
      ...plan.duplicateDeletes.map((file) => path.resolve(file)),
      ...Object.keys(plan.corruptedFiles).map((file) => path.resolve(file)),
    ]);
    for (const dir of openedDirs) {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const staying = entries.filter((entry) => {
        if (!entry.isFile()) return true;
        return !leaving.has(path.resolve(path.join(dir, entry.name)));
      });
      // Never delete hidden/OS-junk contents as a side effect of folder cleanup.
      if (staying.length === 0) plan.emptyDirs.push(dir);
    }
  }

  return plan;
}

async function writeManifest(undoDir: string, manifest: UndoManifest): Promise<string> {
  await fs.mkdir(undoDir, { recursive: true });
  const manifestPath = path.join(undoDir, `undo_${Date.now()}.json`);
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  return manifestPath;
}

export async function executePlanLive(
  plan: Plan,
  undoDir: string,
  onProgress?: (current: number, total: number, label?: string) => void,
  dryRun = true,
): Promise<string> {
  const manifest: UndoManifest = {
    timestamp: new Date().toISOString(),
    dryRun,
    moves: [],
    quarantined: [],
    removedDirs: [],
  };

  const hold = [...plan.duplicateDeletes, ...Object.keys(plan.corruptedFiles)];
  const total = plan.moves.length + hold.length + plan.emptyDirs.length;
  let count = 0;
  const tick = async (action: string, name: string) => {
    count += 1;
    const mode = dryRun ? 'Dry run' : 'Executing';
    onProgress?.(count, Math.max(total, 1), `${mode}: ${action} ${count} of ${total} — ${name}`);
    await new Promise((resolve) => setImmediate(resolve));
  };

  const changed = () => manifest.moves.length + manifest.quarantined.length + manifest.removedDirs.length > 0;

  try {
    for (const move of plan.moves) {
      await tick('moving', path.basename(move.src));
      if (dryRun || path.resolve(move.src) === path.resolve(move.plannedDst)) continue;
      await fs.mkdir(path.dirname(move.plannedDst), { recursive: true });
      let dest = move.plannedDst;
      try {
        await fs.access(dest);
        const ext = path.extname(dest);
        dest = `${dest.slice(0, dest.length - ext.length)}-${Date.now()}${ext}`;
      } catch {
        // Destination is free.
      }
      await fs.rename(move.src, dest);
      manifest.moves.push({ src: move.src, dst: dest });
    }

    const quarantine = path.join(undoDir, 'quarantine');
    for (const file of hold) {
      await tick('quarantine', path.basename(file));
      if (dryRun) continue;
      try {
        await fs.access(file);
      } catch {
        continue;
      }
      await fs.mkdir(quarantine, { recursive: true });
      const dest = path.join(quarantine, `${Date.now()}-${count}-${path.basename(file)}`);
      await fs.rename(file, dest);
      manifest.quarantined.push({ src: file, dst: dest });
    }

    for (const dir of plan.emptyDirs) {
      await tick('removing empty folder', path.basename(dir));
      if (dryRun) continue;
      try {
        const left = await fs.readdir(dir);
        if (left.length === 0) {
          // Non-recursive removal is a final guard against deleting any contents.
          await fs.rmdir(dir);
          manifest.removedDirs.push(dir);
        }
      } catch {
        // The folder was already gone, non-empty, or inaccessible; leave it alone.
      }
    }
  } catch (error) {
    const saved = changed() ? await writeManifest(undoDir, manifest) : '';
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(saved ? `${message} Partial changes were recorded at ${saved}.` : message);
  }

  if (!changed()) return '';
  return writeManifest(undoDir, manifest);
}

export async function undoLastRun(manifestPath: string): Promise<number> {
  const content = await fs.readFile(manifestPath, 'utf-8');
  const manifest = JSON.parse(content) as Partial<UndoManifest> & { moves?: { src: string; dst: string }[] };
  if (manifest.dryRun) return 0;

  let restored = 0;
  const moves = manifest.moves ?? [];
  const quarantined = manifest.quarantined ?? [];
  for (const item of [...moves, ...quarantined].reverse()) {
    try {
      await fs.mkdir(path.dirname(item.src), { recursive: true });
      await fs.rename(item.dst, item.src);
      restored += 1;
    } catch (err) {
      console.error(`Failed to restore ${item.dst} -> ${item.src}`, err);
    }
  }
  for (const dir of manifest.removedDirs ?? []) {
    await fs.mkdir(dir, { recursive: true });
  }
  return restored;
}
