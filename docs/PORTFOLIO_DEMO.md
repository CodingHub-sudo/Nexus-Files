# NEXUS portfolio demo (about 3 minutes)

Use only the disposable sample below. Keep **Dry Run** enabled for the entire walkthrough; do not point NEXUS at personal folders.

## Prepare a tiny sandbox (PowerShell)

```powershell
$demoRoot = Join-Path $env:TEMP ("nexus-demo-" + [guid]::NewGuid().ToString('N'))
$source = Join-Path $demoRoot 'source'
$destination = Join-Path $demoRoot 'organized'
New-Item -ItemType Directory -Force -Path $source, $destination | Out-Null
Set-Content -Path (Join-Path $source 'photo-a.png') -Value 'synthetic demo bytes' -NoNewline -Encoding ascii
Copy-Item (Join-Path $source 'photo-a.png') (Join-Path $source 'photo-b.png')
New-Item -ItemType File -Path (Join-Path $source 'notes.txt') | Out-Null
Write-Host "Source:      $source"
Write-Host "Destination: $destination"
```

These are synthetic bytes named by extension only; the current milestone routes by extension and does not validate PNG image structure.

## Walkthrough

1. **Show the product direction.** Point out the dark industrial palette, switch to light mode, and explain that both themes use the same layout.
2. **Set the boundary.** Add the printed `source` and `destination` folders. Leave “Organize Root Loose Files Only” and “Dry Run” checked.
3. **Demonstrate strict scope.** Choose **Specific extension(s)** and enter `.png`. Analyze. The two `.png` files form one SHA-256 duplicate set; `notes.txt` appears in the skipped count and is not read, hashed, checked, moved, quarantined, or used for cleanup.
4. **Review and export, don't apply.** Open the duplicate review to see the automatic newest-file keeper and quarantine candidate. Export the Markdown plan if useful, then show the Live Telemetry tab. Execute the dry run; the source remains unchanged. Do not switch Dry Run off for the portfolio demo.
5. **Explain the engineering trade-off.** The scope check happens in the engine before file checks. Unreadable in-scope files are reported and stay in place. Corruption checking is intentionally limited to zero-byte detection; this is a small, testable safety milestone rather than a claim of full auditing.

## Suggested 20-second summary

> “NEXUS separates where files would go from which files are eligible for a run. I made the filter an engine-level boundary—not just a UI preference—so out-of-scope files never reach hashing, duplicate or zero-byte checks, moves, quarantine, or cleanup. The demo is dry-run only, and tests cover that boundary.”

## Reset

Close the app, then remove only the printed disposable `$demoRoot` folder if you want to clean up. No personal files should be inside it.
