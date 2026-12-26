# VOID

VOID is a local-only Windows system monitor. Version 1.1.0 adds hardware and I/O depth, process inspection, a process tree, startup control with rollback, app/service inventory, a necessity advisor, local SQLite history, configurable alerts, and settings to the live monitor that was previously called Deb.

Data is real system data. VOID uses Win32, PDH, DXGI, the registry, and the Windows signature APIs through a small compiled C# helper and never fills gaps with mock values. When Windows denies access, the UI says so.

## Stack and documented deviation

The specification proposed React, TypeScript, Vite, Tailwind CSS, Recharts, and Lucide. VOID keeps the already verified stack instead:

- Electron 45.8.2 with vanilla ES modules, static HTML, and hand-written CSS
- Inline SVG for sparklines and the history chart, with stroke icons drawn in the renderer
- A C# 5 helper compiled by the in-box .NET Framework 4.x `csc.exe` (Win32, PDH, DXGI, registry, `WinVerifyTrust`, SHA-256)
- Node's built-in `node:sqlite` (`DatabaseSync`) for local history

This avoids adding a bundler, TypeScript toolchain, or UI framework to a working app. The UI is a dark, multi-page renderer with no remote code and no network access. The helper executable keeps the name `dist/agent/DebTelemetry.exe` for continuity with earlier builds.

## Requirements

- Windows 10 or 11 x64
- Node.js 22 or newer and npm
- For building the helper from source: the C# compiler included with .NET Framework 4.x (`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`), present on standard Windows installs

## Run

```bash
npm install
npm start
```

`npm start` builds `dist/agent/DebTelemetry.exe` from the C# files in `src/native/`, then opens VOID. No administrator rights are needed.

Local history and the action log are stored under `%APPDATA%\VOID\` (`void-history.sqlite`, `actions.jsonl`).

## Checks

```bash
npm test       # unit tests plus live helper and inventory integration tests
npm run smoke  # hidden Electron window, real telemetry, live DOM checks, screenshot
npm run check  # helper build plus npm test
```

Verified on 2026-12-25 on this machine:

- `npm run check`: 75 tests passed, 0 failed. This includes live helper tests, real inventory and process-inspection calls, SQLite history round-trips, alert hysteresis, settings clamps, startup guard rules, process tree, necessity advisor, process actions/guards, and schema v2 validation.
- `npm run smoke`: 8 live overview process rows, 2 GPU adapters, 8 samples; selected `Freebuff.exe`, copied its path through the real IPC action and compared it with the clipboard, and saw the toast. Search, GPU-active filter, memory sort, and protected-process guard DOM checks passed. Every page rendered rows: tree=266, gpu=2, hardware=1, startup=12, services=309, apps=107, advisor=12, alerts=1, history=4, settings=1. Screenshot saved to `%TEMP%\void-smoke.png` and reviewed.

The smoke test uses a hidden offscreen Electron window with an in-memory history database and a 2-second history interval. It does not open the app window on your desktop.

## What is in VOID 1.1

Pages: Overview, Processes, Process tree, GPU, Hardware, Startup, Services, Applications, Necessity advisor, Alerts, History, and Settings.

- **Live telemetry (schema 2):** system and per-process CPU (user/system split), per-core CPU load, physical cores and nominal clock, physical memory, commit charge, disk active time and read/write rates, network receive/send rates, DXGI adapters, per-adapter GPU load and memory, and per-process GPU engine attribution.
- **Processes:** search by name, PID, path or user; sort by CPU, memory, GPU, I/O, threads, PID or name; GPU-active filter; inspector with owner, command line, executable signature status, SHA-256 hash, I/O rates, version info, file reveal, copy path, and guarded end task.
- **Process tree:** parent/child hierarchy with CPU share and expandable branches.
- **GPU intelligence:** per-adapter cards with load, dedicated/shared memory, and engine breakdown, plus a compact table of processes with GPU activity.
- **Hardware:** CPU, memory, storage and network summary, adapter facts, sensor capability status, and data-source notes.
- **Startup:** 12 live entries from allowlisted HKCU/HKLM Run and RunOnce locations, with publisher, signature, description and protection status. Disable and restore are available for ordinary user entries; each change is confirmed, backed up, verified, and recorded.
- **Services and Applications:** read-only local inventory with search, filters, signature/state badges, and necessity hints. Services cannot be started, stopped, or reconfigured here. Apps cannot be uninstalled here.
- **Necessity advisor:** heuristic classification (essential, system, optional, unknown) with reasons and advice for startup, services, and apps. It never labels an unrecognized item optional.
- **Alerts:** CPU, memory, disk, and GPU thresholds with 5-point hysteresis, plus a telemetry-unavailable notice. Active alerts appear in the top alert bar and the Alerts page. No automatic process termination.
- **History:** SQLite samples at a configurable interval, recorded alert events and actions, a range selector (15m, 1h, 6h, 24h, 7d), a chart for recorded metrics, and CSV/JSON export. History can be cleared while keeping settings.
- **Settings:** alerts on/off, four alert thresholds, history interval (2-60 s), sample retention (1-90 days), and alert retention (1-180 days), with clamping.

## Safety rules

- **End task:** VOID refuses PID 0-4, its own process, its telemetry helper, and critical Windows processes (System, Registry, Memory Compression, Secure System, smss, csrss, wininit, services, lsass, winlogon, svchost, fontdrvhost, dwm). Main repeats the guard, shows a native confirmation dialog with Cancel as the default, re-checks PID, name, and start time, and reports access denial plainly. It never elevates.
- **Startup changes:** only six allowlisted Run/RunOnce locations. Security-related entries are blocked. Machine entries require an already elevated process. Disable first copies the value to `HKCU\Software\VOID\StartupBackup\<locationId>` and then deletes it from the original location. Restore copies it back and verifies both locations. Each action has a native confirmation, post-change verification, an action-log entry, and a history action record.
- **No automatic cleanup:** VOID never terminates a process, deletes a file, disables a startup entry, or changes a service on its own, including when an alert fires.
- The renderer has no Node access. Main accepts only validated payloads, and the helper takes fixed commands with fixed arguments, never arbitrary shell strings.

## Limits

- VOID runs as the current user. Protected or administrator-owned processes can have a denied executable path, missing memory or I/O values, or refuse termination. This is a Windows access limit, not a VOID error.
- Per-process GPU memory is not exposed by the Windows GPU Engine counter. VOID shows per-process GPU use and per-adapter GPU memory separately.
- Startup control covers registry Run/RunOnce entries only, not Startup folders or scheduled tasks. It does not disable scheduled tasks or services.
- The debloat center, service manager actions, storage cleaner, uninstall flow, and resource optimization engine from the specification are not implemented. Services and apps are read-only.
- The necessity advisor is a local heuristic rule set, not a full installed-software alternative analysis, and it does not persist user feedback or a requirement profile.
- Alerts cover CPU, memory, disk, and GPU thresholds plus telemetry warnings. New-startup/new-process/unknown-executable/service-change/crash alerts and VRAM-capacity alerts are not implemented. Alerts are in-app only, not Windows notifications.
- History stores system samples, alert events, and action records. Per-process samples, cleanup reports, startup inventory reports, and a separate human-readable report format are not stored or exported. CSV and JSON export exist but were not exercised in this session.
- Settings do not include theme, accent color, VOID startup behavior, background monitoring, notification behavior, export preferences, privacy controls, or recommendation preferences. There is no settings reset button.
- Battery, temperature, fan, tray icon, and close-to-tray are not implemented. Metrics share one 1-second telemetry loop; only history sampling has its own interval.
- Only one Windows 11 machine was tested. Windows 10 and high-DPI checks were not run. No screen-reader pass was done.
- There is no installer, app icon, or code signing yet. VOID runs from source.

## Project documents

- `docs/ARCHITECTURE.md` — components, data sources, schema v2, history, alerts, startup rollback, security, limits
- `docs/IMPLEMENTATION_PLAN.md` — phases, gates, verification log, remaining work
- `CHECKLIST.md` — completed, partial, and unimplemented features
