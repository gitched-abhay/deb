# VOID architecture

## Purpose

VOID (version 1.1.0, formerly Deb) is a Windows desktop field monitor. It shows live CPU, memory, disk, network, process, executable path, and GPU data from the local machine. It adds a process tree, startup control with rollback, read-only service and application inventory, a necessity advisor, local SQLite history, alerts, and settings.

VOID targets Windows 10 and Windows 11 x64. It runs without administrator rights. A metric that Windows denies or does not expose is shown as unavailable, never as a made-up value.

## Environment findings

- Workspace: `deb`, not a Git repository.
- Available runtimes: Node 24.21.0, npm 11.19.0, Bun 1.4.2, Python 3.12.10, Windows PowerShell 5.1, .NET Framework 4.x C# compiler (`csc.exe`).
- Missing runtimes: .NET SDK, Rust, Go. A WinUI or Tauri build is not practical here.
- Test machine: Windows 11 Home build 26300, Intel Core 5 210H (8 cores, 12 logical processors), 24 GB RAM, Intel Graphics and NVIDIA GeForce RTX 4050 Laptop GPU, non-elevated user.
- Verified sources: GPU Engine and GPU Adapter Memory PDH counters exist; physical disk and network PDH counters work; `NtQuerySystemInformation` returns per-core CPU load.

## Stack decision and documented deviation

The specification proposed Electron, React, TypeScript, Vite, Tailwind CSS, Recharts, and Lucide. VOID keeps the verified stack from the first working milestone:

- Electron 45.8.2, vanilla ES modules, static HTML, custom CSS
- Inline SVG for the sparkline and history chart; stroke icons in the renderer
- C# 5 compiled by the in-box `csc.exe` (Win32, PDH, DXGI, registry, signature verification, SHA-256)
- Node's built-in `node:sqlite` (`DatabaseSync`) for local history

Reason: the existing stack already builds and runs in this environment, and adding a bundler, TypeScript, and a UI framework would add toolchain risk without adding telemetry capability. The helper keeps the executable name `DebTelemetry.exe`.

## Components

```
+--------------------------- Electron renderer ---------------------------+
| index.html | styles.css | views.js | app.js (no Node access, CSP)       |
+----------------------------------+--------------------------------------+
                                   | window.void (alias window.deb)
+---------------------------------- v ------------------------------------+
| Electron main (src/main/main.js)                                       |
|  - window lifecycle, IPC validation, native dialogs                    |
|  - AgentClient: spawn, parse JSON lines, restart with backoff          |
|  - InventoryClient, HistoryStore (SQLite), alerts, settings            |
|  - end task, show in folder, copy text, inspection, startup rollback   |
+---------------------+---------------------------+----------------------+
                      | stdout JSON lines         | fixed CLI args
+--------------------- v -------------------------- v -------------------+
| DebTelemetry.exe                                                        |
|  - DebTelemetry.cs: live sample loop, schema 2 snapshot                |
|  - VoidInventory.cs: apps, startup, startup actions, signature, hash   |
|  - VoidServices.cs: service inventory                                   |
|  - VoidProcessInspector.cs: owner, command line, signature, hash       |
+----------------------------------+--------------------------------------+
                                   | Windows kernel, PDH, DXGI, registry
                              real system data
```

### File map

| Path | Responsibility |
| --- | --- |
| `src/native/DebTelemetry.cs` | Native sampler and JSON line output; schema 2. |
| `src/native/VoidInventory.cs` | Inventory dispatcher, apps, startup list, startup disable/restore, authenticity and hashing. |
| `src/native/VoidServices.cs` | Service enumeration (read-only). |
| `src/native/VoidProcessInspector.cs` | Single-process inspection. |
| `scripts/build-agent.mjs` | Compile all four helper sources with the Windows C# compiler. |
| `src/main/main.js` | Electron entry, window, IPC handlers, storage, alerts, startup rollback, smoke mode. |
| `src/main/preload.cjs` | Context-isolated bridge exposing named calls. |
| `src/main/agent-client.js` | Helper process lifecycle, line parsing, restart and status. |
| `src/main/inventory-client.js` | One-shot inventory and inspection helper calls. |
| `src/main/history-store.js` | SQLite samples, alerts, actions, settings, retention. |
| `src/main/process-actions.js` | End-process flow, show-in-folder, audit callback. |
| `src/shared/format.js` | Pure formatting, escaping, sparkline helpers. |
| `src/shared/process-view.js` | Pure process filter and sort (name, PID, path, user, GPU, I/O). |
| `src/shared/process-tree.js` | Pure parent/child tree builder with cycle and orphan handling. |
| `src/shared/process-guard.js` | Pure end-process safety rules used by main and UI. |
| `src/shared/startup-guard.js` | Startup locations, protected pattern, and action checks. |
| `src/shared/necessity.js` | Heuristic necessity classification and advice. |
| `src/shared/alerts.js` | Threshold alert evaluation with hysteresis. |
| `src/shared/settings.js` | Defaults and clamping for settings. |
| `src/shared/telemetry.js` | Snapshot shape validation (schema 2). |
| `src/renderer/index.html` | Shell: sidebar, topbar with search, live badge, alert bar, page, toast. |
| `src/renderer/views.js` | Page templates and render helpers. |
| `src/renderer/app.js` | State, navigation, rendering, events, IPC calls, live updates. |
| `src/renderer/styles.css` | Dark theme for all pages and states. |
| `tests/*.test.mjs` | Node test runner unit and live integration tests. |
| `scripts/smoke.mjs` | Hidden Electron smoke runner. |

## Telemetry sources

| Metric | Source | Notes |
| --- | --- | --- |
| System CPU | `GetSystemTimes` | Busy kernel + user minus idle over wall-clock time. |
| Per-process CPU | `GetProcessTimes` | User and system deltas; divided by wall time and logical processors. New processes start at 0%. |
| Per-core CPU | `NtQuerySystemInformation` | Per-logical-processor idle/active deltas; capability `cpuPerCore`. |
| CPU identity | Registry / firmware | Name, physical cores, logical processors, nominal clock. |
| Memory | `GlobalMemoryStatusEx` | Used = total - available; commit limit, available, used, utilization. |
| Per-process memory | `GetProcessMemoryInfo` | Private bytes for the memory column; working set kept for details. |
| Disk | PDH physical disk counters | Total active time, read and write bytes/sec; capability `diskCounters`. |
| Network | PDH network interface counters | Filtered interface totals, receive and send bytes/sec; capability `networkCounters`. |
| Process list | `CreateToolhelp32Snapshot`, `Process32FirstW/NextW` | PID, parent PID, name, threads; PID 0 omitted. |
| Process metadata | Win32 process APIs | Executable path with status, owner, command line, user/system CPU, I/O rates. |
| Adapters | DXGI `CreateDXGIFactory1` + `EnumAdapters1` | Name, vendor, LUID, index, dedicated/shared totals; software adapters skipped. |
| GPU load | PDH `\GPU Engine(*)\Utilization Percentage` | Per-process and per-adapter engine load; process total capped at 100%. |
| GPU memory | PDH `\GPU Adapter Memory(*)\Dedicated Usage` and `Shared Usage` | Joined to DXGI adapters by LUID. |
| Startup inventory | Registry Run/RunOnce keys | HKCU and HKLM (64/32-bit views); publisher, description, signature, protected flag. |
| Startup change | Registry, via helper CLI | Copy to backup, delete from source; restore copies back. |
| Services inventory | Service Control Manager | 309 live services, read-only; state and start mode. |
| Applications inventory | Registry uninstall keys | Installed apps with publisher, version, signature; system-component heuristic. |
| Process inspection | Helper `--inspect-process` | Owner, command line, signature status, SHA-256, version metadata. |

No network calls are made. No sample is synthesized. When a source fails, the helper adds a warning and sets the metric or capability accordingly.

## Snapshot shape (schema version 2)

Schema 1 fields remain. Schema 2 adds optional v1.1 fields; tests validate both the base and the new fields.

```json
{
  "schemaVersion": 2,
  "timestamp": "2026-12-25T10:00:00.000Z",
  "intervalMs": 1000,
  "system": {
    "hostname": "PC",
    "osName": "Windows 11 Home Single Language",
    "osVersion": "25H2",
    "osBuild": "26300.9974",
    "uptimeSec": 1234,
    "processCount": 210,
    "threadCount": 3200,
    "cpu": {
      "name": "Intel(R) Core(TM) 5 210H",
      "logicalProcessors": 12,
      "physicalCores": 8,
      "clockMhz": 2688,
      "utilizationPercent": 12.3,
      "perCoreAvailable": true,
      "perCore": [10.2, 14.8, 9.0]
    },
    "memory": {
      "totalBytes": 25300000000,
      "usedBytes": 12000000000,
      "availableBytes": 13300000000,
      "utilizationPercent": 47.4,
      "commitLimitBytes": 30000000000,
      "commitAvailableBytes": 18000000000,
      "committedBytes": 12000000000,
      "commitUtilizationPercent": 40.0
    }
  },
  "disk": { "available": true, "activePercent": 6.6, "readBytesPerSec": 193400, "writeBytesPerSec": 13300 },
  "network": { "available": true, "receivedBytesPerSec": 372, "sentBytesPerSec": 77 },
  "adapters": [
    {
      "id": "luid_0x00000000_0x000117cc",
      "adapterIndex": 0,
      "name": "Intel(R) Graphics",
      "vendor": "Intel",
      "vendorId": 32902,
      "utilizationPercent": 31.2,
      "memoryTotalBytes": 128000000,
      "memoryUsedBytes": 0,
      "sharedMemoryTotalBytes": 8000000000,
      "sharedMemoryUsedBytes": 0,
      "engines": [{ "engine": 0, "engineType": "3D", "utilizationPercent": 8.4 }]
    }
  ],
  "processes": [
    {
      "pid": 1234, "ppid": 100, "name": "app.exe", "path": "C:\\Apps\\app.exe",
      "pathStatus": "ok", "user": "PC\\name",
      "cpuPercent": 4.2, "cpuUserPercent": 3.0, "cpuSystemPercent": 1.2,
      "gpuPercent": 8.4, "memoryBytes": 120000000,
      "workingSetBytes": 150000000, "threads": 24,
      "ioReadBytesPerSec": 0, "ioWriteBytesPerSec": 512,
      "startTime": "2026-12-25T09:30:00.000Z",
      "gpuEngines": [{ "luid": "luid_0x00000000_0x000117cc", "engine": 0, "engineType": "3D", "percent": 8.4 }]
    }
  ],
  "sources": { "cpu": "...", "memory": "...", "gpu": "...", "adapters": "...", "cpuPerCore": "...", "disk": "...", "network": "..." },
  "capabilities": {
    "dxgi": true, "gpuEngineCounters": true, "adapterMemoryCounters": true,
    "diskCounters": true, "networkCounters": true, "cpuPerCore": true
  },
  "warnings": [],
  "debAgentPid": 5678,
  "voidAgentPid": 5678
}
```

Rules: percentages are clamped to 0-100. `path` is null when denied or missing; `pathStatus` is `ok`, `denied`, or `unavailable`. Memory and I/O fields are null when the process handle cannot be queried. When disk or network is `available`, all its values must be finite numbers. `debAgentPid` is kept and `voidAgentPid` is added as an optional alias. Values come from the sample in `timestamp`; the UI never extrapolates between samples.

## Helper commands

- Live mode: `DebTelemetry.exe --interval-ms 1000 --parent-pid <pid>` prints one snapshot line per interval and exits when the parent is gone. `--once` prints one sample.
- Inventory: `--inventory apps|startup|services` returns one JSON object.
- Inspection: `--inspect-process <pid>` returns metadata for that PID only.
- Startup change: `--startup-action disable|restore <locationId> <valueName>`; locations are `hkcu-run`, `hkcu-runonce`, `hklm-run-64`, `hklm-run-32`, `hklm-runonce-64`, `hklm-runonce-32`.
- The helper validates arguments itself and repeats startup safety checks.

## History store

SQLite database at `%APPDATA%\VOID\void-history.sqlite` (smoke mode uses `:memory:`), opened with `node:sqlite` (`DatabaseSync`), WAL mode.

- `samples`: timestamp, CPU, memory, commit used, disk active, network rx/tx, max GPU, process count.
- `alerts`: timestamp, type, severity, title, detail, value, threshold.
- `actions`: timestamp, action, ok, code, message, target.
- `settings`: one JSON row.

Samples are inserted at the configured `historyIntervalSec` (default 5 s, smoke 2 s) rather than at the 1-second telemetry rate. Retention pruning runs at startup and periodically. Bucketed history uses integer second grouping. CSV and JSON export are built in main behind a save dialog. Clear removes samples, alerts, and actions while keeping settings. If the database cannot be opened, main keeps running without history and reports the error in app info.

## Alerts and settings

`alerts.js` evaluates CPU, memory, disk active time, and busiest-adapter GPU load against thresholds from settings. An active alert stays until the value falls 5 points below its threshold, keeping the original `since` time; hysteresis prevents alert spam. Telemetry warnings produce an info alert. New events are stored in the `alerts` table. Alerts never trigger an action. Settings (`settings.js`) are clamped and rounded: thresholds 50-100 (memory/GPU from 60), history interval 2-60 s, sample retention 1-90 days, alert retention 1-180 days.

## Startup rollback flow

1. Main loads a fresh startup inventory; the renderer cannot supply a command or path.
2. `checkStartupAction` validates action, location, name, current entry, protected security pattern, and elevation for machine locations.
3. A native confirmation dialog shows the entry, location, and what will happen. Cancel is the default.
4. The helper re-checks and performs the change. Disable copies the value (kind preserved) to `HKCU\Software\VOID\StartupBackup\<locationId>` under the original value name, then deletes it from the source key. Restore copies it back and removes the backup.
5. Main verifies the result, reloads inventory, records an action-log entry in `actions.jsonl` and the history actions table, and returns the updated state. Conflicts (`name-in-use`, backup already present) are reported without overwriting.

Only user entries can be changed without elevation. The UI disables machine buttons and protected entries for a non-elevated process.

## Security and safe operations

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The renderer gets only the functions in `preload.cjs` (`window.void`, with `window.deb` kept as an alias).
- Strict Content Security Policy: local scripts and styles only, no network connections.
- All process names, paths, adapter names, command lines, and inventory strings are HTML-escaped before insertion.
- End task accepts only a numeric PID; main resolves the target from the latest snapshot, runs `process-guard.js`, asks for native confirmation, and re-checks PID, name, and start time.
- Blocked from ending: invalid PID, PID 0-4, VOID's PID, the helper PID, and critical Windows processes (System, Idle, Registry, Memory Compression, Secure System, smss, csrss, wininit, services, lsass, winlogon, svchost, fontdrvhost, dwm).
- Starting, stopping, reconfiguring services and uninstalling apps are not exposed. There is no arbitrary shell command channel.
- Clipboard writes go through main with a size cap; show-in-folder only reveals a path from the latest snapshot that still exists.
- Smoke mode uses an offscreen window and an in-memory history database.

## IPC surface

Preload `window.void`: `getState`, `onSnapshot`, `onStatus`, `onAlerts`, `endProcess`, `showInFolder`, `copyText`, `getInventory`, `inspectProcess`, `setStartup`, `getHistory`, `listAlerts`, `listActions`, `clearHistory`, `exportHistory`, `updateSettings`, `openDataFolder`. App info is returned by `getState`.

Main channels: `telemetry:get-state`, `telemetry:snapshot`, `telemetry:status`, `alerts:update`, `action:end-process`, `action:show-in-folder`, `clipboard:write`, `inventory:get`, `process:inspect`, `startup:set`, `history:get`, `history:alerts`, `history:actions`, `history:clear`, `history:export`, `settings:update`, `app:open-data-folder`.

## UI design direction

Dark operations-console theme: near-black background (`#070a0f`), navy panels, mint (`#7cf5c4`) for live and positive states, blue for graphics/secondary, amber for warnings, red for destructive actions. Bahnschrift carries headings and large numbers; Cascadia Mono carries measured values; Segoe UI is the body fallback.

Layout: fixed left sidebar with three groups (Monitor, System, Records), topbar with title, global process search, live badge, and clock, then an alert bar when alerts are active. Pages use cards, flush tables, and a sticky process inspector. Responsive breakpoints collapse metric grids, the process layout, and the sidebar. All controls are native buttons, inputs, checkboxes, and selects with visible focus styles.

## Verification notes

- `scripts/smoke.mjs` launches Electron in hidden offscreen smoke mode and runs the live DOM checks: rows and adapters, copy-path clipboard round trip, search, GPU-active filter, memory sort, protected-process guard, and a rendered-rows count for each page. It copies the screenshot to `%TEMP%\void-smoke.png`.
- The startup disable/restore path was verified end to end through the helper CLI and the real registry with a temporary HKCU Run value, which was then removed. The native confirmation dialog and renderer click path were not exercised in that test.

## Known limits

- Non-elevated VOID cannot read paths or end processes owned by administrators or protected by Windows, and cannot change HKLM startup entries. It reports the limit.
- Toolhelp names are used for process identity. Names are never trusted for safety without the main-process guard.
- GPU load is derived from Windows performance counters; a process using several engines can reach the 100% cap. Per-process GPU memory is not available from the GPU Engine counter.
- Disk and network rates are whole-machine totals. Battery, temperature, fan, and tray are absent. One telemetry loop serves all live metrics.
- Startup control covers registry Run/RunOnce entries only. Services and apps are read-only. The debloat center, storage cleaner, uninstall flow, and optimization engine are not implemented.
- The necessity advisor is a local heuristic classifier without persisted user feedback. Alerts are in-app only and cover four resource thresholds plus telemetry warnings.
- CSV/JSON history export, history clear, and the settings form save were implemented and tested at module level or rendered in smoke, but not clicked through the GUI.
- Packaging, icon, and code signing are not done. The app runs from source with `npm start`.

## Build and run

```bash
npm install
npm start          # builds helper, opens Electron app
npm test           # builds helper, runs unit and live-agent tests
npm run check      # helper build plus unit and live tests
npm run smoke      # hidden Electron smoke test with real telemetry and a screenshot
```
