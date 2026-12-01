import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { analyzeWorkspace, executePlanLive, undoLastRun } from '../../src/engine/organizerEngine';
import { DEFAULT_RULES } from '../../src/rules';

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-assessment-'));
  const source = path.join(root, 'source');
  const destination = path.join(root, 'organized');
  await fs.mkdir(source);
  const options = { organizeLooseOnly: true, shieldDiverseFolders: false, autoRemoveDupes: true, detectCorrupted: true, cleanEmptyDirs: true, fileFilter: { mode: 'extensions' as const, extensions: ['PNG'] } };
  const checks: Record<string, unknown> = {};
  const snapshot = async (dir: string): Promise<Record<string, string>> => {
    const result: Record<string, string> = {};
    async function walk(current: string) {
      for (const entry of await fs.readdir(current, { withFileTypes: true })) {
        const file = path.join(current, entry.name);
        if (entry.isDirectory()) await walk(file);
        else result[path.relative(dir, file)] = crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
      }
    }
    await walk(dir); return result;
  };
  await fs.writeFile(path.join(source, 'a.png'), 'identical synthetic bytes');
  await fs.writeFile(path.join(source, 'b.PNG'), 'identical synthetic bytes');
  await fs.writeFile(path.join(source, 'notes.txt'), 'out of scope');
  const before = await snapshot(source);
  const plan = await analyzeWorkspace([source], destination, DEFAULT_RULES, options);
  assert.equal(plan.filesScanned, 2); assert.equal(plan.filesHashed, 2);
  assert.equal(plan.filesSkippedByFilter, 1); assert.equal(plan.moves.length, 1);
  assert.equal(plan.duplicateDeletes.length, 1);
  const dryManifest = await executePlanLive(plan, path.join(destination, '.nexus_undo'), undefined, true);
  assert.equal(dryManifest, ''); assert.deepEqual(await snapshot(source), before);
  const manifest = await executePlanLive(plan, path.join(destination, '.nexus_undo'), undefined, false);
  const afterExecution = await snapshot(root);
  const restored = await undoLastRun(manifest);
  assert.equal(restored, 2); assert.deepEqual(await snapshot(source), before);
  checks.liveUndo = { passed: true, counts: { scanned: plan.filesScanned, hashed: plan.filesHashed, skipped: plan.filesSkippedByFilter, moves: plan.moves.length, quarantines: plan.duplicateDeletes.length, restored }, before, afterExecution, afterUndo: await snapshot(root), manifest: JSON.parse(await fs.readFile(manifest, 'utf8')) };
  const nested = path.join(root, 'nested');
  await fs.mkdir(path.join(nested, 'child', 'grandchild'), { recursive: true });
  for (const relative of ['root.png', 'child/one.png', 'child/grandchild/two.png']) await fs.writeFile(path.join(nested, relative), relative);
  const rootPlan = await analyzeWorkspace([nested], destination, DEFAULT_RULES, options);
  const shallowPlan = await analyzeWorkspace([nested], destination, DEFAULT_RULES, { ...options, organizeLooseOnly: false });
  assert.equal(rootPlan.filesScanned, 1); assert.equal(shallowPlan.filesScanned, 2);
  checks.scanDepth = { rootOnly: rootPlan.filesScanned, rootPlusOneLevel: shallowPlan.filesScanned, deepestFileOmitted: true };
  const repeated = await analyzeWorkspace([source, source], destination, DEFAULT_RULES, options);
  checks.repeatedSource = { scanned: repeated.filesScanned, quarantinePaths: repeated.duplicateDeletes, keeperAlsoQuarantined: repeated.moves.some(m => repeated.duplicateDeletes.includes(m.src)) };
  const mutable = path.join(root, 'mutable');
  await fs.mkdir(mutable); await fs.writeFile(path.join(mutable, 'item.png'), 'before');
  const stalePlan = await analyzeWorkspace([mutable], path.join(root, 'changed-out'), DEFAULT_RULES, options);
  await fs.writeFile(path.join(mutable, 'item.png'), 'changed after analysis');
  const staleManifest = await executePlanLive(stalePlan, path.join(root, 'changed-undo'), undefined, false);
  checks.staleContent = { movedChangedBytesWithoutReanalysis: (await fs.readFile(stalePlan.moves[0].plannedDst, 'utf8')) === 'changed after analysis' };
  await undoLastRun(staleManifest);
  const report = { timestamp: new Date().toISOString(), workspace: process.cwd(), node: process.version, os: { platform: os.platform(), release: os.release(), arch: os.arch() }, fixtureRoot: root, checks };
  await fs.writeFile(path.join(process.cwd(), 'docs/assessment-evidence/probe-results.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
