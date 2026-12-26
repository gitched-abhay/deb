# VOID feature checklist

Updated after VOID v1.1.0. Status meanings: **Done** = implemented and checked; **Partial** = implemented, with a named check or part missing; **Not implemented** = no product behavior yet.

## Verification snapshot (2026-12-25)

- `npm run check`: 75 tests passed, 0 failed, helper reported up to date. New coverage includes schema v2 validation, per-core/disk/network/I/O field checks, process tree, startup guard, settings clamps, alert hysteresis, SQLite history (insert, bucket, range, prune, actions, alerts, settings, clear), necessity advisor, and live inventory/process-inspection integration.
- Live helper data on this machine: 169 applications (62 marked as system components), 12 startup entries, 309 services; self-inspection returned owner, command line, valid signature, and SHA-256. Capabilities: DXGI, GPU engine counters, adapter memory counters, disk counters, network counters, and per-core CPU all true. Host: Windows 11 Home Single Language build 26300.9974, Intel Core 5 210H (8 cores, 12 logical), 23.64 GB RAM, Intel + NVIDIA GeForce RTX 4050 Laptop GPU.
- `npm run smoke`: passed. 8 overview process rows, 2 GPU adapters, 8 live samples; selected `Freebuff.exe`; copy path matched the clipboard; toast read as `Executable path copied.`; DOM checks passed for search, GPU-active filter, memory sort, and protected-process guard. Page render checks: tree=266, gpu=2, hardware=1, startup=12, services=309, apps=107, advisor=12, alerts=1, history=4, settings=1.
- Screenshot `%TEMP%\void-smoke.png` (276,337 bytes, 1478×863 offscreen) reviewed: dark sidebar with 12 pages, four metric cards with live values, top-process table, machine facts, sensor status chips, and copy toast. No clipping or overlap seen. Only the Overview page was viewed in the screenshot; other pages were checked by DOM counts, not visually.
- Startup disable/restore end to end with a temporary HKCU Run value (`VOID Startup Test 1798194979699`): entry listed as enabled and toggleable; disable moved it to `HKCU\Software\VOID\StartupBackup\hkcu-run` and inventory showed the `off:` entry; restore put it back in HKCU Run and removed the backup; cleanup removed both values. This ran against the helper CLI and registry, not through the app's native confirmation dialog.

## Milestone 1: Real telemetry helper (Done)

| Status | Item | Notes |
| --- | --- | --- |
| Done | Build script for native helper | `scripts/build-agent.mjs` compiles four C# sources with in-box `csc.exe` into `dist/agent/DebTelemetry.exe`; skips when up to date, `--force` rebuilds. |
| Done | System and per-process CPU | `GetSystemTimes` + `GetProcessTimes` deltas; per-process user/system split. |
| Done | Per-core CPU and hardware depth | `NtQuerySystemInformation` per-core load, physical cores, nominal clock. |
| Done | Physical, per-process, and commit memory | `GlobalMemoryStatusEx` + `GetProcessMemoryInfo`; commit limit/available/used, with fallback handle for memory when refused. |
| Done | Disk and network totals | PDH physical-disk active/read/write and filtered network totals; capability flags and nulls when unavailable. |
| Done | Process list, paths, owner, I/O | Toolhelp32, `QueryFullProcessImageNameW`, owner SID/name mapping, I/O read/write rates; `pathStatus` is `ok`, `denied`, or `unavailable`. |
| Done | GPU adapter discovery and attribution | DXGI adapters by LUID, PDH GPU Engine and Adapter Memory, per-process engine attribution, adapter index and shared totals. |
| Done | Inventory and inspection helper commands | `--inventory apps|startup|services`, `--inspect-process <pid>`, `--startup-action disable|restore <locationId> <name>`. |
| Done | Live-agent and inventory integration tests | Five live telemetry tests plus inventory, inspection, and validation tests pass against this machine. |

## Milestone 2: Electron shell, live UI, safe actions (Done)

| Status | Item | Notes |
| --- | --- | --- |
| Done | Electron window and strict preload bridge | Electron 45.8.2, sandbox, context isolation, disabled Node integration, local CSP, no network. Bridge is `window.void` with a `window.deb` alias. |
| Done | Helper lifecycle and reconnect handling | Normal start/stop and validated samples exercised. Restart backoff, malformed-line rejection, and status events are implemented; a forced helper crash was not injected. |
| Done | Live page and GPU panels | Live metric cards, sparklines, per-core grid, GPU adapters and engine breakdown, top processes. |
| Done | Process register and inspector | Search, GPU-active filter, I/O sort, live DOM checks passed; inspector shows action/owner/signature/hash facts and guard state. |
| Done | Guarded end-task flow | Guard rules, confirmation step, stale-target re-check, access-denied mapping, and JSONL audit log tested with injected dependencies. Real dialog and real termination not run automatically. |
| Done | Copy path | Exercised end to end in smoke against the real clipboard. |

## Milestone 3: VOID 1.1 features

| Status | Item | Notes |
| --- | --- | --- |
| Done | Process tree | Parent/child build, orphan handling, PID-reuse cycle safety, expandable UI; 266 rows rendered in smoke. |
| Done | Startup inventory and rollback | Allowlisted six Run/RunOnce locations, protected security pattern, admin check, backup, restore, post-verification, audit, and history action record. Helper-level disable/restore verified end to end; native GUI confirmation path not clicked through. |
| Done | Services and apps inventory | 309 services and 107 non-system apps rendered live; read-only. |
| Done | Necessity advisor | Heuristic classification for startup, services, and apps with reasons and advice; never marks unknown items optional. Limited taxonomy, no feedback memory. |
| Done | SQLite history and export UI | Schema, bucketing, retention prune, clear, CSV/JSON export dialog; range selector 15m-7d. Export and clear buttons were not exercised through the GUI. |
| Done | Alerts | CPU/memory/disk/GPU thresholds with 5-point hysteresis and telemetry notice; alert bar and Alerts page rendered live. In-app only. |
| Done | Settings | Alerts toggle, four thresholds, history interval, sample and alert retention; persisted in SQLite, clamped. Settings form save was not exercised through the GUI in smoke. |
| Done | Dark multi-page renderer and smoke checks | 12 pages, delegated events, live updates, toast, responsive layout. Smoke checks every page for rendered rows and reviews Overview screenshot. |
| Partial | Empty, error, denied, and reconnect states | Denied paths and zero/no-GPU states were seen live. Empty-list, helper-missing, malformed-sample, and reconnect views exist but were not fault-injected or visually reviewed. |
| Partial | Hardware monitor | CPU, memory, storage, network, GPU, capability status shown. No battery, temperature, or fan data. |
| Partial | Startup change through the UI | Main's apply path includes fresh-inventory check, guard, native confirm, helper call, post-state check, and audit. Verified at guard/helper/registry level only; the renderer click and native dialog were not clicked through. |
| Partial | History coverage | System samples, alert events, and actions only. No per-process samples, cleanup/startup inventory reports, or human-readable report export. |

## Not implemented from the specification

| Status | Item | Notes |
| --- | --- | --- |
| Not implemented | Debloat center and uninstall flow | No app removal, leftovers, or restore point creation. |
| Not implemented | Safe service manager actions | Services are read-only; no start/stop/disable/config change. |
| Not implemented | Storage cleaner | No scans or file deletion. |
| Not implemented | Resource optimization engine | No tuning, priority changes, or automatic actions. |
| Not implemented | Advanced alerts | No new-startup, new-process, unknown-executable, service-change, or crash-loop detection; no VRAM threshold; no Windows notifications. |
| Not implemented | Full settings set | No theme/accent picker, VOID startup behavior, background monitoring, notification behavior, export preferences, privacy controls, requirement profile, recommendation feedback, or reset-to-defaults button. No per-metric polling frequencies. |
| Not implemented | Battery, temperature, fan, tray | No tray icon or close-to-tray. |
| Not implemented | Full advisor taxonomy and feedback | No persisted ignored/retained recommendations; category set is simplified. |
| Not implemented | Installer, icon, signing | App runs from source; version is 1.1.0 in `package.json`. |
| Not implemented | Windows 10 and high-DPI checks | Only this Windows 11 machine at one offscreen size was checked. |
| Not implemented | Accessibility audit | Semantic controls, focus-visible styles, and labels exist; no keyboard-only or screen-reader pass. |

## Not exercised

- Native confirmation dialogs for end task and startup changes, and the renderer-to-main startup click path. Guard logic, helper actions, and registry effects were tested separately.
- Real end-task termination and File Explorer reveal through the UI, to avoid ending a real process or opening Explorer on the user's desktop.
- History export/clear, settings save/reset, and the History chart beyond page render counts.
- Visual review of pages other than Overview (all pages were checked for rendered rows by the smoke DOM check only).
- Startup management of HKLM entries (requires elevation; not available in this non-elevated session) and blocking of protected entries through the GUI.
- Fault injection for helper crash, malformed JSON line, missing helper binary, and empty process list.
- A visible `npm start` window left open; the same Electron main, preload, and renderer ran in hidden offscreen smoke mode.
