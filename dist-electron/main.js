"use strict";
const electron = require("electron");
const path = require("node:path");
const node_fs = require("node:fs");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
function normalizeExtensionToken(token) {
  const trimmed = token.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === "*" || trimmed === ".*" || trimmed === "all") return "*";
  return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}
function activeDecisions(decisions) {
  return decisions.filter((decision) => decision.extensions.length > 0);
}
function resolvePlacement(ext, decisions, unmatched, rules, runDestination) {
  const normalizedExt = ext.toLowerCase();
  const active = activeDecisions(decisions);
  const match = active.find(
    (decision) => decision.extensions.includes("*") || decision.extensions.includes(normalizedExt)
  );
  if (!match) {
    if (active.length > 0 && unmatched === "leave") {
      return { kind: "leave", destinationRoot: runDestination, folder: "" };
    }
    return {
      kind: "rules",
      destinationRoot: runDestination,
      folder: rules[normalizedExt] || "MISC"
    };
  }
  if (match.action === "exclude") {
    return { kind: "leave", destinationRoot: runDestination, folder: "" };
  }
  const root = match.destination.trim() || runDestination;
  if (match.action === "group") {
    return { kind: "group", destinationRoot: root, folder: match.folder.trim() || "GROUPED" };
  }
  return {
    kind: "move",
    destinationRoot: root,
    folder: match.folder.trim() || rules[normalizedExt] || "MISC"
  };
}
const PROTECTED_NAMES = /* @__PURE__ */ new Set([
  ".git",
  ".svn",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  "desktop.ini",
  "thumbs.db",
  ".ds_store",
  "$recycle.bin",
  ".nexus_undo"
]);
function computeSHA256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = node_fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}
function matchesFileFilter(filePath, filter, rules) {
  if (!filter || filter.mode === "all") return true;
  const ext = path.extname(filePath).toLowerCase();
  if (filter.mode === "category") {
    const selectedCategory = filter.category.trim().toUpperCase();
    return Boolean(selectedCategory) && (rules[ext] || "MISC").trim().toUpperCase() === selectedCategory;
  }
  const extensions = new Set(
    filter.extensions.map((token) => normalizeExtensionToken(token)).filter((token) => Boolean(token) && token !== "*")
  );
  return extensions.has(ext);
}
async function isDiverseProjectFolder(dirPath, rules) {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    const categoriesFound = /* @__PURE__ */ new Set();
    for (const entry of entries) {
      if (entry.name.startsWith(".") || PROTECTED_NAMES.has(entry.name.toLowerCase())) {
        continue;
      }
      if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        categoriesFound.add(rules[ext] || "MISC");
        if (categoriesFound.size >= 2) return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}
function reserveDestination(used, desired) {
  const key = (value) => path.resolve(value).toLowerCase();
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
async function analyzeWorkspace(sources, destination, rules, options, onProgress) {
  const plan = {
    fileFilter: options.fileFilter ?? { mode: "all" },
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
    leftBehind: 0
  };
  const decisions = options.decisions ?? [];
  const unmatched = options.unmatched ?? "rules";
  const placementFor = (file) => resolvePlacement(
    path.extname(file).toLowerCase(),
    decisions,
    unmatched,
    rules,
    destination
  );
  const candidateFiles = [];
  const openedDirs = [];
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
  const sizeMap = /* @__PURE__ */ new Map();
  for (const file of candidateFiles) {
    if (!matchesFileFilter(file, options.fileFilter, rules)) {
      plan.filesSkippedByFilter++;
      continue;
    }
    plan.filesScanned++;
    if (onProgress && plan.filesScanned % 20 === 0) {
      onProgress(`Inspecting: ${plan.filesScanned} items...`);
    }
    if (placementFor(file).kind === "leave") {
      plan.leftBehind += 1;
      continue;
    }
    try {
      const stat = await fs.stat(file);
      try {
        const handle = await fs.open(file, "r");
        await handle.close();
      } catch {
        plan.unreadableFiles[file] = "Could not open file for reading; left in place";
        continue;
      }
      if (options.detectCorrupted && stat.size === 0 && !file.endsWith(".gitkeep") && !file.endsWith(".keep")) {
        plan.corruptedFiles[file] = "Empty 0-byte file";
        continue;
      }
      const list = sizeMap.get(stat.size) || [];
      list.push(file);
      sizeMap.set(stat.size, list);
    } catch {
      plan.unreadableFiles[file] = "Could not read file metadata; left in place";
    }
  }
  const hashMap = /* @__PURE__ */ new Map();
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
          plan.unreadableFiles[file] = "Could not read file contents; left in place";
        }
      }
    } else {
      for (const file of files) {
        hashMap.set(`unique_${file}`, [file]);
      }
    }
  }
  const reserved = /* @__PURE__ */ new Set();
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
    const isDupe = !hashKey.startsWith("unique_") && ordered.length > 1;
    if (isDupe) {
      plan.duplicates[hashKey] = ordered;
      plan.duplicateDeletes.push(...ordered.slice(1));
    }
    const keeper = ranked[0];
    const placement = placementFor(keeper.file);
    if (placement.kind === "leave") continue;
    const category = placement.folder;
    const desired = path.join(placement.destinationRoot, category, path.basename(keeper.file));
    const plannedDst = reserveDestination(reserved, desired);
    if (path.resolve(keeper.file) === path.resolve(plannedDst)) continue;
    plan.moves.push({
      src: keeper.file,
      plannedDst,
      category,
      sourceRoot: sources[0] || "",
      relPath: path.basename(keeper.file),
      size: keeper.size,
      mtime: keeper.mtime,
      contentHash: isDupe ? hashKey : "",
      reason: placement.kind
    });
    plan.categoryCounts[category] = (plan.categoryCounts[category] || 0) + 1;
  }
  const hasStrictFileFilter = options.fileFilter && options.fileFilter.mode !== "all";
  if (options.cleanEmptyDirs && !hasStrictFileFilter) {
    const leaving = /* @__PURE__ */ new Set([
      ...plan.moves.map((move) => path.resolve(move.src)),
      ...plan.duplicateDeletes.map((file) => path.resolve(file)),
      ...Object.keys(plan.corruptedFiles).map((file) => path.resolve(file))
    ]);
    for (const dir of openedDirs) {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const staying = entries.filter((entry) => {
        if (!entry.isFile()) return true;
        return !leaving.has(path.resolve(path.join(dir, entry.name)));
      });
      if (staying.length === 0) plan.emptyDirs.push(dir);
    }
  }
  return plan;
}
async function writeManifest(undoDir, manifest) {
  await fs.mkdir(undoDir, { recursive: true });
  const manifestPath = path.join(undoDir, `undo_${Date.now()}.json`);
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  return manifestPath;
}
async function executePlanLive(plan, undoDir, onProgress, dryRun = true) {
  const manifest = {
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    dryRun,
    moves: [],
    quarantined: [],
    removedDirs: []
  };
  const hold = [...plan.duplicateDeletes, ...Object.keys(plan.corruptedFiles)];
  const total = plan.moves.length + hold.length + plan.emptyDirs.length;
  let count = 0;
  const tick = async (action, name) => {
    count += 1;
    const mode = dryRun ? "Dry run" : "Executing";
    onProgress?.(count, Math.max(total, 1), `${mode}: ${action} ${count} of ${total} — ${name}`);
    await new Promise((resolve) => setImmediate(resolve));
  };
  const changed = () => manifest.moves.length + manifest.quarantined.length + manifest.removedDirs.length > 0;
  try {
    for (const move of plan.moves) {
      await tick("moving", path.basename(move.src));
      if (dryRun || path.resolve(move.src) === path.resolve(move.plannedDst)) continue;
      await fs.mkdir(path.dirname(move.plannedDst), { recursive: true });
      let dest = move.plannedDst;
      try {
        await fs.access(dest);
        const ext = path.extname(dest);
        dest = `${dest.slice(0, dest.length - ext.length)}-${Date.now()}${ext}`;
      } catch {
      }
      await fs.rename(move.src, dest);
      manifest.moves.push({ src: move.src, dst: dest });
    }
    const quarantine = path.join(undoDir, "quarantine");
    for (const file of hold) {
      await tick("quarantine", path.basename(file));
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
      await tick("removing empty folder", path.basename(dir));
      if (dryRun) continue;
      try {
        const left = await fs.readdir(dir);
        if (left.length === 0) {
          await fs.rmdir(dir);
          manifest.removedDirs.push(dir);
        }
      } catch {
      }
    }
  } catch (error) {
    const saved = changed() ? await writeManifest(undoDir, manifest) : "";
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(saved ? `${message} Partial changes were recorded at ${saved}.` : message);
  }
  if (!changed()) return "";
  return writeManifest(undoDir, manifest);
}
async function undoLastRun(manifestPath) {
  const content = await fs.readFile(manifestPath, "utf-8");
  const manifest = JSON.parse(content);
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
const EXECUTION_CANCELLED_MESSAGE = "Execution cancelled. No files were changed.";
async function executeWithConfirmation(dryRun, confirm, execute) {
  if (!dryRun && !await confirm()) {
    return { cancelled: true, changed: false, message: EXECUTION_CANCELLED_MESSAGE };
  }
  return { cancelled: false, manifestPath: await execute() };
}
let win = null;
function createWindow() {
  win = new electron.BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 650,
    title: "NEXUS File Organizer",
    backgroundColor: "#06090e",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}
electron.ipcMain.handle("dialog:openDirectory", async () => {
  if (!win) return null;
  const { canceled, filePaths } = await electron.dialog.showOpenDialog(win, {
    properties: ["openDirectory"]
  });
  if (canceled || filePaths.length === 0) return null;
  return filePaths[0];
});
electron.ipcMain.handle("analyze:run", async (_event, request) => {
  return analyzeWorkspace(
    request.sources,
    request.destination,
    request.rules,
    request.options,
    (message) => {
      if (win && !win.isDestroyed()) win.webContents.send("analyze:progress", message);
    }
  );
});
electron.ipcMain.handle("execute:run", async (_event, request) => {
  return executeWithConfirmation(request.dryRun, async () => {
    if (!win || win.isDestroyed()) return false;
    const choice = await electron.dialog.showMessageBox(win, {
      type: "warning",
      buttons: ["Execute", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      title: "Execute plan",
      message: "This will move files and quarantine duplicate or enabled zero-byte findings. Unreadable files stay in place.",
      detail: "Dry Run is off. Review the plan carefully. Undo Last Run can restore completed moves and quarantines."
    });
    return choice.response === 0;
  }, () => executePlanLive(
    request.plan,
    request.undoDir,
    (current, total, label) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send("execute:progress", { current, total, label: label ?? "" });
      }
    },
    request.dryRun
  ));
});
electron.ipcMain.handle("execute:undo", async (_event, manifestPath) => {
  return undoLastRun(manifestPath);
});
electron.app.whenReady().then(createWindow);
electron.app.on("window-all-closed", () => {
  if (process.platform !== "darwin") electron.app.quit();
});
