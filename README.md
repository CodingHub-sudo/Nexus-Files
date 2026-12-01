# NEXUS File Organizer

NEXUS is a desktop file organizer built with Electron, React, TypeScript, and Vite. It turns a folder into a reviewable organization plan, with an emphasis on narrow scope and reversible changes—not a full file-integrity or malware audit.

## First-milestone behavior

- **Dry Run starts enabled.** Analyze creates a plan; it does not change files. Execution is a separate action.
- **Root-level loose files are the default.** Subfolders are left alone unless the user explicitly changes the setting. The diverse-folder shield is also enabled by default.
- **Processing scope is separate from routing rules.** Choose all file types, one category from the extension map, or exact extensions such as `.png` or `.jpg, .png`. The engine applies this filter before file metadata/read checks, hashing, duplicate or zero-byte checks, moves, quarantine, and cleanup. The plan reports the number of candidate files skipped by the scope filter.
- **Unreadable files are report-only.** Metadata/open/hash read failures are listed and left in place; they are not moved or quarantined.
- **Duplicate detection is conservative.** Equal-size candidates are compared with streaming SHA-256. Duplicate copies are moved to the undo quarantine, not permanently deleted. The review panel shows the planned keeper (newest by default) and the copies marked for quarantine; keeper selection is not yet editable.
- **Corruption checks are intentionally limited.** The current milestone recognizes zero-byte files only; it does not validate every file format or reproduce the Python edition's full audit.
- **Folder cleanup is narrow.** Only truly empty folders can be removed. A strict processing-scope filter disables cleanup altogether, and folders containing hidden/OS metadata are preserved.
- **Plan tools are available.** Export the current plan as a Markdown audit report, and review in-session analysis/execution messages in the Live Telemetry tab. Telemetry is session-only, not a persistent log browser.
- **Plans are invalidated when settings change.** Analyze again before applying a plan built from different source, destination, routing, policy, or scope settings.
- **Pre-run cancellation is a normal result.** Declining either execution confirmation reports that no files changed. Cancellation and dry runs preserve the previous in-session undo record. Stopping an operation already in progress is not implemented.
- **Dark and light themes** share one layout; the selected theme is remembered on the device.

## Run locally

Use a supported Node.js/npm installation, then:

```sh
npm install
npm run electron:dev
```

Useful checks:

```sh
npm test
npm run build
```

`npm run dev:ui` starts a renderer-only browser preview. The folder picker, file analysis, execution, and undo are desktop-only and require Electron.

## Safety notes

Review the plan before any live execution and keep a separate backup of important files. Undo manifests record completed moves and quarantines, but are not a substitute for a backup. File moves use filesystem renames; a cross-volume move can fail and should be tested on a disposable folder first.

## Project status and deliberate limits

This is a focused first milestone, not feature parity with the Python organizer or every item in the older NEXUS screen reference. The default scan is shallow and root-only; zero-byte detection is not full corruption validation; and the app does not recursively audit project folders. Parent-folder recovery from history, manual duplicate-keeper selection, batch limits, in-progress cancellation, and persistent log-file browsing are not implemented yet; the UI does not pretend those actions work. The test suite covers routing decisions, exact-extension and category scopes, skipped-file isolation, unreadable-file handling, cleanup safety, and dry-run execution.

See [`docs/PORTFOLIO_DEMO.md`](docs/PORTFOLIO_DEMO.md) for a short, safe walkthrough using disposable files.

