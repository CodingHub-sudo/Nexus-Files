import React, { useEffect, useState } from 'react';
import '../nexus-theme.css';
import { parseExtensionList, type MigrationAction, type UnmatchedMode } from '../engine/migrationDecisions';
import { DEFAULT_RULES } from '../rules';
import type { DesktopExecuteResult, FileFilter, Plan } from '../types';
import { EXECUTION_CANCELLED_MESSAGE } from '../engine/executionRequest';

interface DecisionDraft {
    id: string;
    types: string;
    action: MigrationAction;
    destination: string;
    folder: string;
}

declare global {
    interface Window {
        electronAPI?: {
            openDirectory: () => Promise<string | null>;
            analyze: (request: {
                sources: string[];
                destination: string;
                rules: Record<string, string>;
                options: {
                    shieldDiverseFolders: boolean;
                    organizeLooseOnly: boolean;
                    autoRemoveDupes: boolean;
                    detectCorrupted: boolean;
                    cleanEmptyDirs: boolean;
                    decisions: {
                        id: string;
                        extensions: string[];
                        action: MigrationAction;
                        destination: string;
                        folder: string;
                    }[];
                    unmatched: UnmatchedMode;
                    fileFilter: FileFilter;
                };
            }) => Promise<Plan>;
            execute: (request: { plan: Plan; undoDir: string; dryRun: boolean }) => Promise<DesktopExecuteResult>;
            undo: (manifestPath: string) => Promise<number>;
            onProgress: (callback: (message: string) => void) => () => void;
            onExecuteProgress: (callback: (update: { current: number; total: number; label: string }) => void) => () => void;
        };
    }
}

export const NexusOrganizer: React.FC = () => {
    const [sources, setSources] = useState<string[]>([]);
    const [destination, setDestination] = useState<string>('');
    const [statusMsg, setStatusMsg] = useState<string>('Choose a source folder and a destination, then analyze. Nothing is moved until you execute.');
    const [progressPct, setProgressPct] = useState<number>(0);
    const [activeTab, setActiveTab] = useState<'plan' | 'integrity' | 'telemetry' | 'rules'>('rules');
    const [lastManifest, setLastManifest] = useState<string | null>(null);
    const [telemetryLog, setTelemetryLog] = useState<string[]>(['NEXUS ready. Analysis is separate from execution.']);
    const [planContextKey, setPlanContextKey] = useState('');
    const [theme, setTheme] = useState<'dark' | 'light'>(() => {
        try {
            return window.localStorage.getItem('nexus-theme') === 'light' ? 'light' : 'dark';
        } catch {
            return 'dark';
        }
    });
    const [scopeMode, setScopeMode] = useState<'all' | 'category' | 'extensions'>('all');
    const [scopeCategory, setScopeCategory] = useState('PHOTOS');
    const [scopeExtensions, setScopeExtensions] = useState('.png');

    // Policy Toggles
    const [policies, setPolicies] = useState({
        dryRun: true,
        shieldDiverseFolders: true, // SHIELDS project/diverse folders from being opened
        organizeLooseOnly: true,
        autoRemoveDupes: true,
        detectCorrupted: true,
        deleteEmptyJunk: true,
    });

    const [plan, setPlan] = useState<Plan>({
        fileFilter: { mode: 'all' },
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
    });

    const [decisions, setDecisions] = useState<DecisionDraft[]>([]);
    const [unmatched, setUnmatched] = useState<UnmatchedMode>('rules');

    const [rulesText, setRulesText] = useState<string>(
        Object.entries(DEFAULT_RULES).map(([ext, cat]) => `${ext}=${cat}`).sort().join('\n')
    );
    const parsedRules: Record<string, string> = {};
    rulesText.split('\n').forEach((line) => {
        const [ext, cat] = line.split('=');
        if (ext?.trim() && cat?.trim()) parsedRules[ext.trim().toLowerCase()] = cat.trim().toUpperCase();
    });
    const categories = Array.from(new Set([...Object.values(parsedRules), 'MISC', scopeCategory])).sort();
    const contextKey = JSON.stringify({ sources, destination, policies, decisions, unmatched, rulesText, scopeMode, scopeCategory, scopeExtensions });
    const planIsCurrent = Boolean(planContextKey) && planContextKey === contextKey;
    const analyzedScopeLabel = plan.fileFilter.mode === 'all'
        ? 'All file types'
        : plan.fileFilter.mode === 'category'
            ? `Category: ${plan.fileFilter.category}`
            : `Extensions: ${plan.fileFilter.extensions.join(', ')}`;

    useEffect(() => {
        setPlanContextKey('');
    }, [contextKey]);

    useEffect(() => {
        try {
            window.localStorage.setItem('nexus-theme', theme);
        } catch {
            // Keep the selected theme for this session if storage is unavailable.
        }
    }, [theme]);

    const togglePolicy = (key: keyof typeof policies) => {
        setPolicies(prev => ({ ...prev, [key]: !prev[key] }));
    };

    const recordEvent = (message: string) => {
        const timestamp = new Date().toLocaleTimeString();
        setTelemetryLog((previous) => [...previous.slice(-199), `${timestamp}  ${message}`]);
    };

    const decisionsActive = decisions.some((decision) => parseExtensionList(decision.types).length > 0);

    const updateDecision = (id: string, patch: Partial<DecisionDraft>) => {
        setDecisions((prev) => prev.map((decision) => (decision.id === id ? { ...decision, ...patch } : decision)));
    };

    const addDecision = () => {
        setDecisions((prev) => [
            ...prev,
            { id: crypto.randomUUID(), types: '', action: 'move', destination: '', folder: '' },
        ]);
    };

    const moveDecision = (index: number, direction: -1 | 1) => {
        setDecisions((prev) => {
            const next = index + direction;
            if (next < 0 || next >= prev.length) return prev;
            const copy = prev.slice();
            const [row] = copy.splice(index, 1);
            copy.splice(next, 0, row);
            return copy;
        });
    };

    // Browse Directory Dialogs
    const handleAddSource = async () => {
        if (window.electronAPI) {
            const selected = await window.electronAPI.openDirectory();
            if (selected && !sources.includes(selected)) {
                setSources(prev => [...prev, selected]);
            }
        } else {
            const dir = prompt('Enter source directory path:');
            if (dir) setSources(prev => [...prev, dir]);
        }
    };

    const handleBrowseDest = async () => {
        if (window.electronAPI) {
            const selected = await window.electronAPI.openDirectory();
            if (selected) setDestination(selected);
        } else {
            const dir = prompt('Enter destination directory path:');
            if (dir) setDestination(dir);
        }
    };

    // Run Analysis with Diverse Folder Shield
    const handleAnalyze = async () => {
        if (sources.length === 0 || !destination) {
            alert('Please configure at least one source and a destination folder.');
            return;
        }

        if (scopeMode === 'category' && !scopeCategory.trim()) {
            alert('Choose a category for the processing scope.');
            return;
        }
        const selectedExtensions = parseExtensionList(scopeExtensions);
        if (scopeMode === 'extensions' && (selectedExtensions.length === 0 || selectedExtensions.includes('*'))) {
            alert('Enter one or more exact extensions, such as .png or .jpg, .png.');
            return;
        }

        if (!window.electronAPI?.analyze) {
            setStatusMsg('Folder analysis runs in the desktop app. Start it with npm run electron:dev.');
            return;
        }

        const fileFilter: FileFilter = scopeMode === 'category'
            ? { mode: 'category', category: scopeCategory.trim() }
            : scopeMode === 'extensions'
                ? { mode: 'extensions', extensions: selectedExtensions }
                : { mode: 'all' };

        setPlanContextKey('');
        setProgressPct(20);
        setStatusMsg('Scanning files and verifying folder diversity...');
        recordEvent('Analysis started. Only files inside the selected processing scope will be examined.');
        const stopProgress = window.electronAPI.onProgress((message) => {
            setStatusMsg(message);
            recordEvent(message);
        });

        try {
            const result = await window.electronAPI.analyze({
                sources,
                destination,
                rules: parsedRules,
                options: {
                    shieldDiverseFolders: policies.shieldDiverseFolders,
                    organizeLooseOnly: policies.organizeLooseOnly,
                    autoRemoveDupes: policies.autoRemoveDupes,
                    detectCorrupted: policies.detectCorrupted,
                    cleanEmptyDirs: policies.deleteEmptyJunk,
                    unmatched,
                    fileFilter,
                    decisions: decisions
                        .map((decision) => ({
                            id: decision.id,
                            extensions: parseExtensionList(decision.types),
                            action: decision.action,
                            destination: decision.destination.trim(),
                            folder: decision.folder.trim(),
                        }))
                        .filter((decision) => decision.extensions.length > 0),
                },
            });

            setPlan(result);
            setPlanContextKey(contextKey);
            setProgressPct(100);
            const summary = `Analysis complete: ${result.moves.length} moves, ${result.duplicateDeletes.length} duplicate quarantines, ${Object.keys(result.corruptedFiles).length} zero-byte files, ${Object.keys(result.unreadableFiles).length} unreadable left in place, ${result.filesSkippedByFilter} skipped by scope.`;
            setStatusMsg(`${summary}${result.leftBehind > 0 ? ` ${result.leftBehind} left in place by a decision.` : ''}`);
            recordEvent(summary);
        } catch (err: any) {
            setStatusMsg(`Analysis failed: ${err.message}`);
            recordEvent(`Analysis failed: ${err.message}`);
            setProgressPct(0);
        } finally {
            stopProgress();
        }
    };

    // Execute Live Move
    const handleExecute = async () => {
        if (!destination) {
            alert('Choose a destination folder first.');
            return;
        }
        if (!planIsCurrent) {
            alert('The settings changed after this plan was built. Run Analyze again before executing.');
            return;
        }
        if (plan.moves.length === 0 && plan.duplicateDeletes.length === 0 && plan.emptyDirs.length === 0 && Object.keys(plan.corruptedFiles).length === 0) {
            const unreadable = Object.keys(plan.unreadableFiles).length;
            alert(unreadable > 0
                ? `${unreadable} unreadable file(s) were reported and left in place. There are no changes to execute.`
                : 'Nothing to execute. Run Analyze first.');
            return;
        }

        if (!window.electronAPI?.execute) {
            setStatusMsg('Execution runs in the desktop app. Start it with npm run electron:dev.');
            return;
        }

        if (!policies.dryRun) {
            const confirm = window.confirm(
                `Apply this plan?\n\n• Moves: ${plan.moves.length}\n• Duplicate files to quarantine: ${plan.duplicateDeletes.length}\n• Zero-byte files to quarantine: ${Object.keys(plan.corruptedFiles).length}\n• Out-of-scope files skipped: ${plan.filesSkippedByFilter}\n• Unreadable files stay in place: ${Object.keys(plan.unreadableFiles).length}\n• Diverse folders stay shielded`
            );
            if (!confirm) {
                setStatusMsg(EXECUTION_CANCELLED_MESSAGE);
                recordEvent(EXECUTION_CANCELLED_MESSAGE);
                setProgressPct(0);
                return;
            }
        }

        setProgressPct(0);
        setStatusMsg(policies.dryRun ? 'Simulating the plan...' : 'Executing organization plan...');
        recordEvent(policies.dryRun ? 'Dry-run execution started; no filesystem changes will be applied.' : 'Live execution started after confirmation.');
        const stopExecuteProgress = window.electronAPI.onExecuteProgress((update) => {
            const pct = update.total > 0 ? Math.round((update.current / update.total) * 100) : 100;
            setProgressPct(pct);
            if (update.label) {
                setStatusMsg(update.label);
                recordEvent(update.label);
            }
        });
        try {
            const result = await window.electronAPI.execute({
                plan,
                undoDir: `${destination}\\.nexus_undo`,
                dryRun: policies.dryRun,
            });
            if (result.cancelled) {
                setStatusMsg(result.message);
                recordEvent(result.message);
                setProgressPct(0);
                return;
            }
            if (result.manifestPath) setLastManifest(result.manifestPath);
            setProgressPct(100);
            const completion = policies.dryRun
                ? `Dry run complete. ${plan.moves.length} moves and ${plan.duplicateDeletes.length + Object.keys(plan.corruptedFiles).length} quarantines were not applied; ${Object.keys(plan.unreadableFiles).length} unreadable files remain untouched.`
                : 'Execution finished. Undo Last Run can put completed moves and quarantines back.';
            setStatusMsg(completion);
            recordEvent(completion);
        } catch (err: any) {
            setStatusMsg(`Execution error: ${err.message}`);
            recordEvent(`Execution error: ${err.message}`);
        } finally {
            stopExecuteProgress();
        }
    };

    const handleExportAudit = () => {
        if (!planIsCurrent) {
            alert('Run Analyze again after changing settings before exporting this plan.');
            return;
        }
        const lines = [
            '# NEXUS Structure Audit',
            '',
            `Generated: ${new Date().toLocaleString()}`,
            `Processing scope: ${analyzedScopeLabel}`,
            `Files scanned in scope: ${plan.filesScanned}`,
            `Files skipped by scope: ${plan.filesSkippedByFilter}`,
            `Files hashed: ${plan.filesHashed}`,
            `Planned moves: ${plan.moves.length}`,
            `Duplicate copies to quarantine: ${plan.duplicateDeletes.length}`,
            `Zero-byte findings: ${Object.keys(plan.corruptedFiles).length}`,
            `Unreadable files left in place: ${Object.keys(plan.unreadableFiles).length}`,
            `Truly empty directories eligible for cleanup: ${plan.emptyDirs.length}`,
            '',
            '## Planned moves',
            ...(plan.moves.length ? plan.moves.map((move) => `- \`${move.src}\` → \`${move.plannedDst}\` (${move.category})`) : ['- None']),
            '',
            '## Duplicate groups (first path is the planned keeper)',
            ...Object.entries(plan.duplicates).flatMap(([hash, files]) => [
                `- SHA-256 \`${hash}\``,
                ...files.map((file, index) => `  - ${index === 0 ? 'KEEP' : 'QUARANTINE'}: \`${file}\``),
            ]),
            ...(Object.keys(plan.duplicates).length ? [] : ['- None']),
            '',
            '## Zero-byte findings',
            ...Object.entries(plan.corruptedFiles).map(([file, reason]) => `- \`${file}\` — ${reason}`),
            ...(Object.keys(plan.corruptedFiles).length ? [] : ['- None']),
            '',
            '## Unreadable files (left in place)',
            ...Object.entries(plan.unreadableFiles).map(([file, reason]) => `- \`${file}\` — ${reason}`),
            ...(Object.keys(plan.unreadableFiles).length ? [] : ['- None']),
            '',
            '## Cleanup candidates (truly empty only)',
            ...plan.emptyDirs.map((directory) => `- \`${directory}\``),
            ...(plan.emptyDirs.length ? [] : ['- None']),
            '',
            '> This is a plan report, not proof of execution. Review it and keep a separate backup before live changes.',
        ];
        const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = `nexus-audit-${new Date().toISOString().replace(/[:.]/g, '-')}.md`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
        recordEvent('Exported Markdown structure-audit report for the current plan.');
    };

    const handleReviewDuplicates = () => {
        setActiveTab('integrity');
        recordEvent('Opened the duplicate and file-health review tab.');
    };

    // Rollback / Undo
    const handleUndo = async () => {
        if (!lastManifest) {
            alert('No undo manifest found for this session.');
            return;
        }
        if (!window.electronAPI?.undo) {
            alert('Undo runs in the desktop app.');
            return;
        }
        const restored = await window.electronAPI.undo(lastManifest);
        alert(`Rollback complete: ${restored} file(s) restored to original locations.`);
        setStatusMsg(`Restored ${restored} files.`);
        recordEvent(`Undo complete: restored ${restored} file(s).`);
    };

    return (
        <div data-theme={theme} className= "app-shell w-screen h-screen text-slate-200 p-3 flex flex-col gap-3 font-sans box-border select-none overflow-hidden" >

        {/* ── HEADER ── */ }
        <header className = "flex justify-between items-center px-4 py-2 metal-chassis" >
            <div className="rivet top-2 left-2" />
                <div className="rivet bottom-2 left-2" />
                    <div>
                    <h1 className="text-2xl font-black tracking-widest text-slate-100 font-['Chakra_Petch'] leading-tight" >
                        NEXUS
                        </h1>
                        <p className = "text-xs text-slate-400 font-semibold tracking-wide" >
                            Root-first file sorter • SHA-256 duplicate detection • Safety-first planning
                                </p>
                                </div>

                                <div className = "flex gap-2" >
                                    <div className="bevel-btn px-3 py-1 rounded text-xs tracking-wider flex items-center gap-1.5 border-slate-600" >
                                        <span className="text-slate-400" > SHIELD: </span>
                                            <span className = "text-cyan-400 font-bold uppercase" > { policies.shieldDiverseFolders ? 'DIVERSE SAFE' : 'OFF' } </span>
                                                </div>
                                                <div className = "bevel-btn px-3 py-1 rounded text-xs tracking-wider flex items-center gap-1.5 border-slate-600" >
                                                    <span className="text-slate-400" > MODE: </span>
                                                        <span className = "text-emerald-400 font-bold" > { decisionsActive ? 'DECISIONS' : 'CATEGORY BUCKETS' } </span>
                                                            </div>
                                                                <button
                                                        type="button"
                                                        onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}
                                                        aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
                                                        aria-pressed={theme === 'light'}
                                                        className="bevel-btn px-3 py-1 rounded text-xs tracking-wider"
                                                    >
                                                        THEME · {theme.toUpperCase()}
                                                    </button>
                                                </div>
                                                            </header>

    {/* ── MAIN WORKSPACE ── */ }
    <div className="flex-1 flex gap-3 min-h-0" >

    {/* ── SCROLLABLE LEFT COMMAND SIDEBAR ── */ }
        <aside className = "w-[380px] metal-chassis p-4 flex flex-col gap-4 overflow-y-auto min-h-0" >
            <div className="rivet top-2 left-2" />
                <div className="rivet top-2 right-2" />

                {/* 1. SOURCE FOLDERS */ }
                    <section className = "flex flex-col gap-1.5" >
                        <h2 className="text-xs font-bold text-cyan-400 tracking-wider" > 1. SOURCE FOLDERS </h2>
                            <div className = "inset-well p-2 h-20 text-xs font-mono overflow-y-auto text-slate-300" >
                            { sources.map((s, i) => <div key={ i } > { s } </div>) }
                                </div>
                                <div className = "grid grid-cols-3 gap-1.5" >
                                    <button onClick={ handleAddSource } className = "bevel-btn py-1 px-2 rounded text-xs" > + Add Source </button>
                                        <button onClick = {() => { if (sources[0]) setDestination(sources[0]); }} className = "bevel-btn py-1 px-2 rounded text-[11px] text-cyan-300" > In - Place Dest </button>
                                            <button onClick = {() => setSources([])} className = "bevel-btn py-1 px-2 rounded text-xs text-red-400" > Clear </button>
                                                </div>
                                                </section>

{/* 2. DESTINATION ROOT */ }
<section className="flex flex-col gap-1.5" >
    <h2 className="text-xs font-bold text-cyan-400 tracking-wider" > 2. DESTINATION ROOT </h2>
        <div className = "flex gap-2" >
            <input
                type="text"
readOnly
value = { destination }
className = "inset-well flex-1 px-2.5 py-1 text-xs font-mono text-slate-300 focus:outline-none"
    />
    <button onClick={ handleBrowseDest } className = "bevel-btn px-3 py-1 rounded text-xs" > Browse...</button>
        </div>
        </section>

{/* 3. PROCESSING SCOPE — independent of routing rules */ }
<section className="flex flex-col gap-1.5">
    <h2 className="text-xs font-bold text-cyan-400 tracking-wider">3. PROCESSING SCOPE</h2>
    <div className="inset-well p-2 flex flex-col gap-2 text-xs">
        <label className="flex items-center justify-between gap-2 text-slate-300">
            <span>Files eligible for this run</span>
            <select
                value={scopeMode}
                onChange={(event) => setScopeMode(event.target.value as 'all' | 'category' | 'extensions')}
                className="inset-well px-2 py-1 text-xs text-slate-200 bg-transparent"
            >
                <option value="all">All file types</option>
                <option value="category">One category</option>
                <option value="extensions">Specific extension(s)</option>
            </select>
        </label>
        {scopeMode === 'category' && (
            <label className="flex items-center justify-between gap-2 text-slate-300">
                <span>Category</span>
                <select
                    value={scopeCategory}
                    onChange={(event) => setScopeCategory(event.target.value)}
                    className="inset-well px-2 py-1 text-xs text-slate-200 bg-transparent"
                >
                    {categories.map((category) => <option key={category} value={category}>{category}</option>)}
                </select>
            </label>
        )}
        {scopeMode === 'extensions' && (
            <label className="flex flex-col gap-1 text-slate-300">
                <span>Exact extensions (comma, space, or semicolon separated)</span>
                <input
                    value={scopeExtensions}
                    onChange={(event) => setScopeExtensions(event.target.value)}
                    placeholder=".png"
                    spellCheck={false}
                    className="inset-well px-2 py-1 text-xs font-mono text-slate-200 bg-transparent"
                />
            </label>
        )}
        <p className="text-[10px] text-slate-400 leading-snug">
            Outside this scope: no hashing, duplicate or corruption checks, moves, quarantine, or cleanup. Skipped files are counted.
        </p>
    </div>
</section>

{/* 4. STRUCTURE & INTEGRITY POLICY */ }
<section className="flex flex-col gap-2" >
    <h2 className="text-xs font-bold text-cyan-400 tracking-wider" > 4. STRUCTURE & INTEGRITY POLICY </h2>
        <div className = "inset-well p-3 flex flex-col gap-2.5 text-xs" >
        {
            [
            { key: 'shieldDiverseFolders', label: 'Shield Diverse Folders (NEVER extract/break projects)', highlight: true },
            { key: 'organizeLooseOnly', label: 'Organize Root Loose Files Only (Skip subfolders)' },
            { key: 'dryRun', label: 'Dry Run (simulate only — no disk changes)' },
            { key: 'autoRemoveDupes', label: 'Quarantine SHA-256 duplicates (keep newest)' },
            { key: 'detectCorrupted', label: 'Quarantine confirmed 0-byte files only' },
            { key: 'deleteEmptyJunk', label: 'Remove truly empty folders only' },
              ].map(({ key, label, highlight }) => (
                <label key= { key } className = "flex items-center gap-2 cursor-pointer group" >
                <input
                    type="checkbox"
                    checked = {(policies as any)[key]}
onChange = {() => togglePolicy(key as any)}
className = "hidden"
    />
    <div className={
        `w-3.5 h-3.5 rounded border flex items-center justify-center transition-colors ${(policies as any)[key]
            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300 shadow-[0_0_8px_rgba(0,217,255,0.4)]'
            : 'bg-[#10141d] border-slate-700'
        }`
}>
    {(policies as any)[key] && <span className="text-[10px] font-bold" >✓</span>}
</div>
    <span className = {`${highlight ? 'text-cyan-300 font-bold' : 'text-slate-300'} group-hover:text-white transition-colors`}>
    { label }
        </span>
        </label>
              ))}
</div>
    </section>

{/* 5. COMMAND ACTIONS */ }
<section className="flex flex-col gap-2 mt-auto" >
    <h2 className="text-xs font-bold text-cyan-400 tracking-wider" > 5. COMMAND ACTIONS </h2>

        <button type="button" onClick={handleAnalyze} className="neon-action-card w-full p-3 text-left cursor-pointer group hover:brightness-110 active:scale-[0.99] transition-all">
            <div className="flex items-center gap-2.5" >
                <span className="px-1.5 py-0.5 rounded bg-cyan-950 border border-cyan-400 text-cyan-300 text-xs font-bold" > SCAN </span>
                    <span className = "text-sm font-bold text-white tracking-wide" > Analyze & Build Plan </span>
                        </div>
                        <p className = "text-[11px] text-cyan-300/70 mt-1 pl-1" >
                            Analyze in-scope files only; preview before any disk changes.
                                </p>
                                </button>

                                <div className="grid grid-cols-2 gap-2">
                                    <button
                                        type="button"
                                        onClick={handleExportAudit}
                                        disabled={!planIsCurrent}
                                        className="bevel-btn p-2 rounded-lg text-left text-cyan-300 disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        <span className="block text-xs font-bold">AUDIT · EXPORT</span>
                                        <span className="block text-[10px] text-slate-400">Markdown plan report</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleReviewDuplicates}
                                        disabled={!planIsCurrent}
                                        className="bevel-btn p-2 rounded-lg text-left text-purple-400 disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        <span className="block text-xs font-bold">DUPE · REVIEW</span>
                                        <span className="block text-[10px] text-slate-400">Inspect keeper and holds</span>
                                    </button>
                                </div>

                                <button
                                    type="button"
                                    onClick={handleExecute}
                                    disabled={!planIsCurrent || (plan.moves.length === 0 && plan.duplicateDeletes.length === 0 && plan.emptyDirs.length === 0 && Object.keys(plan.corruptedFiles).length === 0)}
                                    title={planIsCurrent ? 'Execute the current analyzed plan' : 'Run Analyze after changing settings'}
                                    className="bevel-btn p-3 rounded-lg border-emerald-500/60 text-emerald-400 hover:text-emerald-300 font-bold flex items-center justify-between disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                    <span className="flex items-center gap-2 text-sm" >
                                        <span className="px-1.5 py-0.5 bg-emerald-950 border border-emerald-500 rounded text-xs" > EXEC </span>
                {planIsCurrent ? 'Execute Current Plan' : 'Analyze Before Execute'}
    </span>
    <span className = "text-[11px] text-emerald-400/70 font-normal" >
    { policies.dryRun ? 'Simulate plan' : 'Live apply' }
        </span>
        </button>

        <div className = "flex justify-between items-center mt-1" >
            <button onClick={ handleUndo } className = "bevel-btn px-3 py-1 rounded text-xs text-amber-400" >
                ↺ Undo Last Run
    </button>
        <span className={`text-[10px] font-mono ${planIsCurrent ? 'text-emerald-400' : 'text-amber-400'}`}>
            {planIsCurrent ? 'PLAN CURRENT' : 'SETTINGS CHANGED · RE-ANALYZE'}
        </span>
    </div>
    </section>
    </aside>

{/* ── RIGHT MAIN DISPLAY VIEWPORT ── */ }
<main className="flex-1 flex flex-col gap-3 min-h-0" >

{/* Telemetry Stat Cards Grid */ }
    <div className = "grid grid-cols-7 gap-2" >
        {
            [
            { title: 'SCANNED', val: plan.filesScanned, sub: `${plan.filesHashed} hashed`, color: '#00d9ff' },
            { title: 'PLANNED MOVES', val: plan.moves.length, sub: plan.leftBehind > 0 ? `${Object.keys(plan.categoryCounts).length} categories · ${plan.leftBehind} left` : `${Object.keys(plan.categoryCounts).length} Categories`, color: '#38bdf8' },
            { title: 'DUPES TO HOLD', val: plan.duplicateDeletes.length, sub: `${Object.keys(plan.duplicates).length} sets`, color: '#c084fc' },
            { title: 'ZERO-BYTE', val: Object.keys(plan.corruptedFiles).length, sub: 'Only if enabled', color: '#f87171' },
            { title: 'UNREADABLE', val: Object.keys(plan.unreadableFiles).length, sub: 'Reported · left in place', color: '#fbbf24' },
            { title: 'SKIPPED', val: plan.filesSkippedByFilter, sub: 'Outside scope', color: '#94a3b8' },
            { title: 'EMPTY DIRS', val: plan.emptyDirs.length, sub: 'Truly empty only', color: '#d49b3d' },
            ].map((s, idx) => (
                <div key= { idx } className = "metal-chassis p-3 flex flex-col justify-between border-slate-700/80" >
                <div className="flex justify-between items-center text-[11px] text-slate-400 font-bold tracking-wider" >
                <span>{ s.title } </span>
            <div className = "w-2 h-2 rounded-full" style = {{ backgroundColor: s.color, boxShadow: `0 0 8px ${s.color}` }} />
        </div>
        <div
            className="text-3xl font-extrabold my-1 font-['Chakra_Petch']"
            style={{
                color: theme === 'light' ? ({
                    '#00d9ff': '#006d92', '#38bdf8': '#136f99', '#c084fc': '#70409b',
                    '#f87171': '#a82f35', '#fbbf24': '#8a5b00', '#94a3b8': '#536a7b', '#d49b3d': '#815600',
                }[s.color] ?? '#29465d') : s.color,
                textShadow: theme === 'light' ? 'none' : `0 0 12px ${s.color}50`,
            }}
        >
        { s.val }
            </div>
            <div className = "text-[10px] text-slate-400 font-medium truncate" > { s.sub } </div>
                </div>
            ))}
</div>

{/* Telemetry Status Line & Progress Bar */ }
<div className="metal-chassis px-3 py-2 flex items-center justify-between gap-4" >
    <span className="text-xs text-slate-300 font-mono flex-1 truncate" > { statusMsg } </span>
        <span className="text-[10px] text-cyan-300 font-mono w-9 text-right">{progressPct}%</span>
        <div className = "w-56 h-3.5 inset-well overflow-hidden p-0.5" >
            <div
                className="h-full rounded-sm bg-gradient-to-r from-cyan-600 to-cyan-400 shadow-[0_0_10px_rgba(0,217,255,0.7)] transition-all duration-300"
style = {{ width: `${progressPct}%` }}
              />
    </div>
    </div>

{/* Tabbed Content Chamber */ }
<div className="flex-1 metal-chassis p-3 flex flex-col min-h-0" >
    <div className="flex gap-1.5 border-b border-[#2a3242] pb-2 mb-2" >
    {
        [
        { id: 'rules', label: 'Extension Rules' },
        { id: 'plan', label: `Planned Moves (${plan.moves.length})` },
        { id: 'integrity', label: `Integrity & Unreadable (${plan.duplicateDeletes.length + Object.keys(plan.corruptedFiles).length + Object.keys(plan.unreadableFiles).length})` },
        { id: 'telemetry', label: 'Live Telemetry Log' },
              ].map(tab => (
            <button
                  key= { tab.id }
                  onClick = {() => setActiveTab(tab.id as any)}
className = {`px-3 py-1 text-xs font-bold rounded-t transition-all ${activeTab === tab.id
        ? 'bg-[#1e2533] text-cyan-400 border-t-2 border-cyan-400 shadow-[0_-2px_8px_rgba(0,217,255,0.2)]'
        : 'text-slate-400 hover:text-slate-200'
    }`}
                >
{ tab.label }
    </button>
              ))}
</div>

{
    activeTab === 'rules' && (
        <div className="flex-1 flex flex-col min-h-0 gap-2" >
            <div className="flex flex-col gap-2 max-h-[46%] overflow-y-auto pr-1">
                <p className="text-[11px] text-slate-400 font-mono">
                    Routing rules decide where eligible files go. The processing-scope filter is separate and runs first; out-of-scope files are not opened, hashed, checked, moved, quarantined, or cleaned up. Excluded routing decisions are also left alone.
                </p>
                <div className="flex items-center gap-2">
                    <label className="text-xs text-slate-300 flex items-center gap-2">
                        Files with no decision
                        <select
                            value={unmatched}
                            onChange={(event) => setUnmatched(event.target.value as UnmatchedMode)}
                            className="inset-well px-2 py-1 text-xs text-slate-200 bg-transparent"
                        >
                            <option value="rules">Follow extension rules</option>
                            <option value="leave">Leave them in place</option>
                        </select>
                    </label>
                    <button type="button" onClick={addDecision} className="bevel-btn px-2 py-1 rounded text-xs text-cyan-300">+ Add decision</button>
                </div>
                {decisions.map((decision, index) => {
                    const exclude = decision.action === 'exclude';
                    return (
                        <div key={decision.id} className="inset-well p-2 flex flex-wrap items-center gap-1.5">
                            <input
                                value={decision.types}
                                onChange={(event) => updateDecision(decision.id, { types: event.target.value })}
                                placeholder=".png, .jpg, .webp"
                                className="inset-well px-2 py-1 text-xs font-mono text-cyan-300 w-40 bg-transparent"
                                spellCheck={false}
                            />
                            <select
                                value={decision.action}
                                onChange={(event) => updateDecision(decision.id, { action: event.target.value as MigrationAction })}
                                className="inset-well px-2 py-1 text-xs text-slate-200 bg-transparent"
                            >
                                <option value="move">Move</option>
                                <option value="group">Group</option>
                                <option value="exclude">Exclude</option>
                            </select>
                            <input
                                value={decision.folder}
                                disabled={exclude}
                                onChange={(event) => updateDecision(decision.id, { folder: event.target.value })}
                                placeholder={decision.action === 'group' ? 'Folder (blank = GROUPED)' : 'Folder (blank = category rule)'}
                                className="inset-well px-2 py-1 text-xs font-mono text-slate-300 w-52 bg-transparent disabled:opacity-40"
                            />
                            <input
                                value={decision.destination}
                                disabled={exclude}
                                onChange={(event) => updateDecision(decision.id, { destination: event.target.value })}
                                placeholder="Destination (blank = root)"
                                className="inset-well px-2 py-1 text-xs font-mono text-slate-300 flex-1 min-w-[10rem] bg-transparent disabled:opacity-40"
                            />
                            <button
                                type="button"
                                disabled={exclude}
                                onClick={async () => {
                                    const selected = window.electronAPI
                                        ? await window.electronAPI.openDirectory()
                                        : prompt('Destination for this decision:');
                                    if (selected) updateDecision(decision.id, { destination: selected });
                                }}
                                className="bevel-btn px-2 py-1 rounded text-[11px] disabled:opacity-40"
                            >Browse</button>
                            <button type="button" onClick={() => moveDecision(index, -1)} className="bevel-btn px-2 py-1 rounded text-[11px]">Up</button>
                            <button type="button" onClick={() => moveDecision(index, 1)} className="bevel-btn px-2 py-1 rounded text-[11px]">Down</button>
                            <button type="button" onClick={() => setDecisions((prev) => prev.filter((row) => row.id !== decision.id))} className="bevel-btn px-2 py-1 rounded text-[11px] text-red-400">Remove</button>
                        </div>
                    );
                })}
            </div>
            <p className="text-[11px] text-slate-400 font-mono" >
                Map file extensions to category subfolders(ext = CATEGORY). A move with a blank folder uses this map:
    </p>
        <textarea
    value = { rulesText }
    onChange = { e => setRulesText(e.target.value) }
    className = "flex-1 inset-well p-3 text-xs font-mono text-cyan-300/90 leading-relaxed focus:outline-none resize-none overflow-y-auto"
    spellCheck = { false}
        />
        </div>
            )
}

{
    activeTab === 'plan' && (
        <div className="flex-1 inset-well p-2 overflow-y-auto text-xs font-mono" >
            <div className="mb-3 rounded border border-slate-700 p-2 text-slate-400">
                Analyzed scope: {analyzedScopeLabel}. Scope skipped {plan.filesSkippedByFilter} candidate file(s); skipped files were not hashed, checked, moved, quarantined, or used to trigger cleanup.
            </div>
            {
                plan.moves.length === 0 ? (
                    <div className= "text-slate-500 p-4" > No moves planned.Run Analyze to preview.</div>
                ) : (
                        plan.moves.slice(0, 500).map((m, i) => (
                            <div key= { i } className = "py-1 border-b border-slate-800 flex justify-between" >
                            <span className="text-slate-300 truncate w-1/2" > { m.src } </span>
                        <span className = "text-cyan-400 font-bold" >➔ [{ m.category }{ m.reason && m.reason !== 'rules' ? ` · ${m.reason}` : '' }] </span>
                        <span className = "text-slate-400 truncate w-1/3" > { m.plannedDst } </span>
                        </div>
                        ))
                )
}
</div>
            )}

{
    activeTab === 'integrity' && (
        <div className="flex-1 inset-well p-2 overflow-y-auto text-xs font-mono">
            <div className="text-purple-400 font-bold mb-2">Duplicate groups · newest kept automatically</div>
            {Object.entries(plan.duplicates).length === 0 && <div className="text-slate-500">No exact duplicate groups in this plan.</div>}
            {Object.entries(plan.duplicates).map(([hash, files]) => (
                <section key={hash} className="mb-3 rounded border border-slate-700 p-2">
                    <div className="text-purple-300 mb-1">SHA-256 {hash.slice(0, 18)}… · {files.length} matching files</div>
                    {files.map((file, index) => (
                        <div key={file} className={index === 0 ? 'text-emerald-400 py-0.5' : 'text-red-400 py-0.5'}>
                            {index === 0 ? 'KEEP' : 'QUARANTINE'}: {file}
                        </div>
                    ))}
                </section>
            ))}
            <div className="text-amber-400 font-bold mt-4 mb-2">Zero-byte files (quarantined only when enabled):</div>
            {Object.entries(plan.corruptedFiles).map(([file, reason]) => <div key={file} className="text-amber-300 py-0.5">! {file} — ({reason})</div>)}
            {Object.keys(plan.corruptedFiles).length === 0 && <div className="text-slate-500">None.</div>}
            <div className="text-amber-400 font-bold mt-4 mb-2">Unreadable files (reported, left in place):</div>
            {Object.entries(plan.unreadableFiles).map(([file, reason]) => <div key={file} className="text-amber-300 py-0.5">! {file} — ({reason})</div>)}
            {Object.keys(plan.unreadableFiles).length === 0 && <div className="text-slate-500">None.</div>}
        </div>
    )
}

{
    activeTab === 'telemetry' && (
        <div className="flex-1 inset-well p-2 overflow-y-auto text-xs font-mono">
            <div className="flex items-center justify-between mb-2">
                <div className="text-cyan-400 font-bold">LIVE TELEMETRY · THIS SESSION</div>
                <button type="button" onClick={() => setTelemetryLog([])} className="bevel-btn px-2 py-1 rounded text-[10px]">Clear log</button>
            </div>
            <div role="log" aria-live="polite" className="space-y-1">
                {telemetryLog.length === 0 ? <div className="text-slate-500">No events recorded yet.</div> : telemetryLog.map((entry, index) => (
                    <div key={`${index}-${entry}`} className="border-b border-slate-800 py-1 text-slate-300">{entry}</div>
                ))}
            </div>
        </div>
    )
}
</div>
    </main>
    </div>
    </div>
  );
};

export default NexusOrganizer;
