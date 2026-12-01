import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { DEFAULT_RULES } from '../rules';
import { analyzeWorkspace, executePlanLive } from './organizerEngine';
import type { Plan } from '../types';
import { parseExtensionList, resolvePlacement, type MigrationDecision } from './migrationDecisions';

const rules = DEFAULT_RULES;
const baseOptions = {
  organizeLooseOnly: true,
  shieldDiverseFolders: true,
  autoRemoveDupes: true,
  detectCorrupted: true,
  cleanEmptyDirs: false,
};

describe('parseExtensionList', () => {
  it('accepts several types in one field', () => {
    assert.deepEqual(parseExtensionList(' PNG, jpg .webp;gif '), ['.png', '.jpg', '.webp', '.gif']);
  });

  it('keeps a catch-all star', () => {
    assert.deepEqual(parseExtensionList('all, png'), ['*', '.png']);
  });
});

describe('resolvePlacement', () => {
  const run = 'D:\\Library';

  it('follows extension rules when no decision names a type', () => {
    const placed = resolvePlacement('.png', [], 'leave', rules, run);
    assert.equal(placed.kind, 'rules');
    assert.equal(placed.folder, 'PHOTOS');
    assert.equal(placed.destinationRoot, run);
  });

  it('groups every listed type into one folder and destination', () => {
    const decisions: MigrationDecision[] = [{
      id: 'stills',
      extensions: ['.png', '.jpg'],
      action: 'group',
      destination: 'D:\\Stills',
      folder: '',
    }];
    const png = resolvePlacement('.png', decisions, 'leave', rules, run);
    const jpg = resolvePlacement('.jpg', decisions, 'leave', rules, run);
    assert.equal(png.kind, 'group');
    assert.equal(png.folder, 'GROUPED');
    assert.equal(png.destinationRoot, 'D:\\Stills');
    assert.deepEqual(jpg, png);
  });

  it('moves with a blank folder through the category map', () => {
    const decisions: MigrationDecision[] = [{
      id: 'docs',
      extensions: ['.pdf'],
      action: 'move',
      destination: '',
      folder: '',
    }];
    const placed = resolvePlacement('.pdf', decisions, 'rules', rules, run);
    assert.equal(placed.kind, 'move');
    assert.equal(placed.folder, 'DOCS');
    assert.equal(placed.destinationRoot, run);
  });

  it('lets the first matching decision win', () => {
    const decisions: MigrationDecision[] = [
      { id: 'skip', extensions: ['.png'], action: 'exclude', destination: '', folder: '' },
      { id: 'later', extensions: ['.png', '.jpg'], action: 'group', destination: 'D:\\Stills', folder: 'STILLS' },
    ];
    assert.equal(resolvePlacement('.png', decisions, 'rules', rules, run).kind, 'leave');
    assert.equal(resolvePlacement('.jpg', decisions, 'rules', rules, run).folder, 'STILLS');
  });

  it('leaves unmatched files only after a real decision exists', () => {
    const decisions: MigrationDecision[] = [{
      id: 'png',
      extensions: ['.png'],
      action: 'move',
      destination: '',
      folder: 'PNG-ONLY',
    }];
    assert.equal(resolvePlacement('.txt', decisions, 'leave', rules, run).kind, 'leave');
    assert.equal(resolvePlacement('.txt', decisions, 'rules', rules, run).folder, 'DOCS');
  });
});

describe('analyzeWorkspace decisions', () => {
  const root = path.join(os.tmpdir(), `nexus-decisions-${Date.now()}`);
  const source = path.join(root, 'in');
  const dest = path.join(root, 'out');
  const stills = path.join(root, 'stills');

  after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('moves, groups, and excludes across more than one type', async () => {
    await fs.mkdir(source, { recursive: true });
    await fs.writeFile(path.join(source, 'shot.png'), 'png-bytes');
    await fs.writeFile(path.join(source, 'shot-copy.png'), 'png-bytes');
    await fs.writeFile(path.join(source, 'frame.jpg'), 'jpg-bytes');
    await fs.writeFile(path.join(source, 'notes.pdf'), 'pdf-bytes');
    await fs.writeFile(path.join(source, 'readme.txt'), 'txt-bytes');
    await fs.writeFile(path.join(source, 'empty.png'), '');

    const plan = await analyzeWorkspace([source], dest, rules, {
      ...baseOptions,
      unmatched: 'leave',
      decisions: [
        {
          id: 'stills',
          extensions: ['.png', '.jpg'],
          action: 'group',
          destination: stills,
          folder: 'STILLS',
        },
        {
          id: 'pdf',
          extensions: ['.pdf'],
          action: 'exclude',
          destination: '',
          folder: '',
        },
      ],
    });

    const moved = plan.moves.map((move) => path.basename(move.src)).sort();
    assert.deepEqual(moved.filter((name) => name.endsWith('.jpg')), ['frame.jpg']);
    assert.equal(moved.filter((name) => name.endsWith('.png')).length, 1);
    for (const move of plan.moves) {
      assert.equal(path.dirname(move.plannedDst), path.join(stills, 'STILLS'));
      assert.equal(move.reason, 'group');
    }
    assert.equal(plan.duplicateDeletes.length, 1);
    assert.equal(path.extname(plan.duplicateDeletes[0]), '.png');
    assert.equal(plan.leftBehind, 2);
    assert.equal(Object.keys(plan.corruptedFiles).length, 1);
    assert.equal(path.basename(Object.keys(plan.corruptedFiles)[0]), 'empty.png');
  });

  it('does not quarantine a type that was excluded', async () => {
    const isolated = path.join(root, 'exclude-only');
    await fs.mkdir(isolated, { recursive: true });
    await fs.writeFile(path.join(isolated, 'a.pdf'), 'same');
    await fs.writeFile(path.join(isolated, 'b.pdf'), 'same');

    const plan = await analyzeWorkspace([isolated], dest, rules, {
      ...baseOptions,
      unmatched: 'leave',
      decisions: [{
        id: 'pdf',
        extensions: ['.pdf'],
        action: 'exclude',
        destination: '',
        folder: '',
      }],
    });

    assert.equal(plan.moves.length, 0);
    assert.equal(plan.duplicateDeletes.length, 0);
    assert.equal(plan.leftBehind, 2);
  });
});

describe('strict processing scope', () => {
  const root = path.join(os.tmpdir(), `nexus-scope-${Date.now()}`);
  const dest = path.join(root, 'out');

  after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('only hashes and plans exact extensions, counts skipped files, and suppresses cleanup', async () => {
    const source = path.join(root, 'extensions-in');
    const nested = path.join(source, 'nested-junk');
    await fs.mkdir(nested, { recursive: true });
    await fs.writeFile(path.join(source, 'one.png'), 'same-image');
    await fs.writeFile(path.join(source, 'two.png'), 'same-image');
    await fs.writeFile(path.join(source, 'outside-a.txt'), 'same-outside-content');
    await fs.writeFile(path.join(source, 'outside-b.txt'), 'same-outside-content');
    await fs.writeFile(path.join(source, 'outside-empty.txt'), '');
    await fs.writeFile(path.join(nested, '.DS_Store'), 'os metadata');

    const plan = await analyzeWorkspace([source], dest, rules, {
      ...baseOptions,
      organizeLooseOnly: false,
      shieldDiverseFolders: false,
      cleanEmptyDirs: true,
      fileFilter: { mode: 'extensions', extensions: ['PNG'] },
    });

    assert.equal(plan.filesScanned, 2);
    assert.equal(plan.filesSkippedByFilter, 3);
    assert.equal(plan.filesHashed, 2);
    assert.equal(plan.duplicateDeletes.length, 1);
    assert.equal(path.extname(plan.duplicateDeletes[0]), '.png');
    assert.equal(Object.keys(plan.corruptedFiles).length, 0);
    assert.equal(Object.keys(plan.unreadableFiles).some((file) => path.basename(file).startsWith('outside-')), false);
    assert.equal(plan.emptyDirs.length, 0);
    assert.ok(plan.moves.every((move) => path.extname(move.src).toLowerCase() === '.png'));
  });

  it('filters category scope using the extension-category map before file checks', async () => {
    const source = path.join(root, 'category-in');
    await fs.mkdir(source, { recursive: true });
    await fs.writeFile(path.join(source, 'photo.png'), 'photo');
    await fs.writeFile(path.join(source, 'empty-document.pdf'), '');

    const plan = await analyzeWorkspace([source], dest, rules, {
      ...baseOptions,
      fileFilter: { mode: 'category', category: 'photos' },
    });

    assert.equal(plan.filesScanned, 1);
    assert.equal(plan.filesSkippedByFilter, 1);
    assert.equal(plan.moves.length, 1);
    assert.equal(Object.keys(plan.corruptedFiles).length, 0);
    assert.ok(plan.moves.every((move) => path.extname(move.src).toLowerCase() === '.png'));
  });


  it('only plans truly empty folders for cleanup, preserving OS metadata files', async () => {
    const source = path.join(root, 'cleanup-in');
    const emptyDir = path.join(source, 'actually-empty');
    const metadataDir = path.join(source, 'has-metadata');
    await fs.mkdir(emptyDir, { recursive: true });
    await fs.mkdir(metadataDir, { recursive: true });
    await fs.writeFile(path.join(metadataDir, '.DS_Store'), 'keep this metadata');

    const plan = await analyzeWorkspace([source], dest, rules, {
      ...baseOptions,
      organizeLooseOnly: false,
      shieldDiverseFolders: false,
      cleanEmptyDirs: true,
    });

    assert.deepEqual(plan.emptyDirs.map((dir) => path.resolve(dir)), [path.resolve(emptyDir)]);
    assert.equal(await fs.readFile(path.join(metadataDir, '.DS_Store'), 'utf8'), 'keep this metadata');

    // The executor also refuses a stale/malformed cleanup entry for non-empty dirs.
    const unsafeCleanupPlan: Plan = { ...plan, emptyDirs: [metadataDir] };
    const manifest = await executePlanLive(unsafeCleanupPlan, path.join(root, '.nexus_undo'), undefined, false);
    assert.equal(manifest, '');
    assert.equal(await fs.readFile(path.join(metadataDir, '.DS_Store'), 'utf8'), 'keep this metadata');
  });
});

describe('unreadable files are report-only', () => {
  it('never quarantines files listed as unreadable during live execution', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-unreadable-'));
    const unreadablePath = path.join(root, 'keep.txt');
    await fs.writeFile(unreadablePath, 'keep me');
    const plan: Plan = {
      fileFilter: { mode: 'all' },
      moves: [],
      duplicates: {},
      duplicateDeletes: [],
      corruptedFiles: {},
      unreadableFiles: { [unreadablePath]: 'Could not open file for reading; left in place' },
      filesSkippedByFilter: 0,
      emptyDirs: [],
      categoryCounts: {},
      filesScanned: 1,
      filesHashed: 0,
      recoveredParentsCount: 0,
      leftBehind: 0,
    };

    const manifest = await executePlanLive(plan, path.join(root, '.nexus_undo'), undefined, false);
    assert.equal(manifest, '');
    assert.equal(await fs.readFile(unreadablePath, 'utf8'), 'keep me');
    await fs.rm(root, { recursive: true, force: true });
  });
});

describe('execute progress', () => {
  it('reports every step and leaves the disk alone on a dry run', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-exec-'));
    const src = path.join(root, 'note.txt');
    const hold = path.join(root, 'copy.txt');
    await fs.writeFile(src, 'note');
    await fs.writeFile(hold, 'copy');
    const plan: Plan = {
      fileFilter: { mode: 'all' },
      moves: [{
        src,
        plannedDst: path.join(root, 'DOCS', 'note.txt'),
        category: 'DOCS',
        sourceRoot: root,
        relPath: 'note.txt',
        size: 4,
        mtime: 0,
      }],
      duplicates: {},
      duplicateDeletes: [hold],
      corruptedFiles: {},
      unreadableFiles: {},
      filesSkippedByFilter: 0,
      emptyDirs: [path.join(root, 'empty')],
      categoryCounts: { DOCS: 1 },
      filesScanned: 2,
      filesHashed: 0,
      recoveredParentsCount: 0,
      leftBehind: 0,
    };
    const seen: number[] = [];
    const manifest = await executePlanLive(plan, path.join(root, '.nexus_undo'), (current, total) => {
      seen.push(current);
      assert.equal(total, 3);
    }, true);

    assert.equal(manifest, '');
    assert.deepEqual(seen, [1, 2, 3]);
    assert.equal(await fs.readFile(src, 'utf8'), 'note');
    await fs.rm(root, { recursive: true, force: true });
  });
});
