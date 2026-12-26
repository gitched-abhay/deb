# VOID implementation plan

> For an agent: execute tasks in order. Each phase must end with running software and a passing check.

**Goal:** A working local Windows monitor (VOID 1.1.0) with real CPU, memory, disk, network, process, executable-path, and GPU telemetry; process inspection and tree; startup rollback; read-only service and app inventory; a necessity advisor; SQLite history; alerts; settings; and safe process actions.

**Architecture:** Electron (renderer + main) with a compiled C# 5 Win32 helper. The helper is the only code that reads OS telemetry, inventory, and the registry. Main owns helper lifecycle, storage, alerts, and system actions. See `docs/ARCHITECTURE.md`.

**Tech stack:** Node 24, Electron 45.8.2, vanilla ES modules, custom CSS, inline SVG charts, C# 5 compiled by the in-box .NET Framework 4.x `csc.exe`, Win32/PDH/DXGI/registry, `node:sqlite`, Node test runner.

**Documented deviation from the specification:** React, TypeScript, Vite, Tailwind CSS, Recharts, and Lucide were not added. The already verified Electron + vanilla ESM + C# helper stack was kept, with custom dark CSS and SVG charts. This is recorded in `README.md` and `docs/ARCHITECTURE.md`.

**Spec:** `.cloud-attachments/331ea383146f7040d4828ed520bbe37bfa60efa4b0b48867ff467b976f9bc2c9.txt` (Deb v1.1).

## Global constraints

- No mock telemetry in the product. Every displayed value must come from the helper's live OS query.
- The app runs as a standard user. Access limits are visible, not hidden.
- Safety checks run in main and in the helper; the renderer is untrusted input.
- Only a numeric PID crosses the action IPC for end task and show-in-folder. Startup changes cross as action, allowlisted location ID, and value name; main reloads the entry from fresh inventory.
- No network requests, no remote code, no arbitrary shell execution.
- No automatic cleanup, process termination, or service/startup change from an alert or background task.
- Windows 10/11 x64 is the target; only Windows 11 was tested.

## Review focus

- A process that exits or is replaced between UI sample and confirmation: main re-checks name and start time and refuses the stale target.
- A protected process with no readable path or memory: UI shows "unavailable"/"—", not zero or a blank that looks like success.
- GPU/disk/network counters unavailable or idle: capability flags and warnings explain missing data; zero load stays distinct from a failed counter.
- Startup change: backup first, then delete; restore copies back and verifies; protected, machine, conflicting, and stale entries are refused.
- Malformed helper output or helper crash: previous sample stays visible, reconnect status shows clearly, and history restarts after reconnect.
- Special characters in process names, paths, adapter names, or registry values: must render as text, never HTML.
- History must stay local; if SQLite fails, the live monitor still runs and reports that history is unavailable.

## Phase 0: Environment and architecture (done)

- [x] Inspect workspace, runtimes, compiler availability, Windows version, GPUs, PDH counters, and installed skills.
- [x] Choose Electron + compiled C# helper and record alternatives and limits.
- [x] Write architecture, this plan, and the living checklist.

## Phase 1: Native telemetry helper (done, schema 2)

**Deliverable:** `npm run build:agent` produces `dist/agent/DebTelemetry.exe` from four sources; `--once` prints a validated schema 2 snapshot.

**Files:** `src/native/DebTelemetry.cs`, `VoidInventory.cs`, `VoidServices.cs`, `VoidProcessInspector.cs`, `scripts/build-agent.mjs`, `tests/telemetry.test.mjs`, `tests/agent.integration.test.mjs`, `tests/inventory.integration.test.mjs`.

- [x] System info, CPU baseline, per-process CPU delta with user/system split, memory, Toolhelp process list, executable paths with status.
- [x] Per-core CPU via `NtQuerySystemInformation`, physical cores, nominal clock.
- [x] Commit charge fields and disk/network PDH totals with capability flags.
- [x] Owner, command-line, I/O rates, and GPU engine attribution per process.
- [x] DXGI adapter enumeration, LUID mapping, adapter index, shared memory totals.
- [x] Inventory commands: apps, startup, services; process inspection; startup disable/restore.
- [x] Signature verification (`WinVerifyTrust`), SHA-256, version info, publisher/description.
- [x] Reject malformed snapshot fields in validation tests; live tests pass with all capabilities true.

**Gate:** tests pass, live sample shows real adapters and process GPU activity, no field is fabricated when access is denied. Met.

## Phase 2: Electron shell, live UI, and safe actions (done)

**Deliverable:** `npm start` opens the live monitor with process register, inspector, GPU panels, and safe actions.

- [x] AgentClient with schema validation, line parsing, backoff, and status events.
- [x] Electron main, preload, CSP, native confirmation dialog, audit log, and strict action validation.
- [x] Shared modules: formatting, process filter/sort, process guard, snapshot validation.
- [x] Guarded end-task flow and copy-path action; show-in-folder with existing-path check.
- [x] Hidden Electron smoke mode with real telemetry.

**Gate:** tests pass, smoke finds live rows and adapters, no mock data. Met.

## Phase 3: VOID 1.1 (done for the implemented scope)

**Deliverable:** dark multi-page VOID 1.1.0 with process inspection/tree, startup rollback, inventory, advisor, history, alerts, and settings.

- [x] Schema 2 validation and live fields (per-core, commit, disk, network, owner, I/O).
- [x] Process tree builder and UI; search by user; I/O sort.
- [x] Inventory client and read-only startup/services/apps pages with signature/state badges.
- [x] Startup guard, fresh-inventory check, native confirmation, helper change, post-verification, audit, and history record.
- [x] Necessity advisor for startup, services, and apps with essential/system/optional/unknown verdicts.
- [x] SQLite `HistoryStore` (samples, alerts, actions, settings, retention, clear, export) and History page with range chart and table.
- [x] Alerts with hysteresis, alert bar, Alerts page, and recorded alert events.
- [x] Settings form, sanitize/clamp, persistence, and data-folder button.
- [x] Hard-case tests: hysteresis, retention prune, bad settings, stale/protected/machine startup entries, PID-reuse tree cycles, alert/action storage.
- [x] Dark renderer rewrite: shell, sidebar, 12 pages, delegated events, toasts, responsive layout.
- [x] Smoke runner updated for VOID names and page checks; smoke passed and Overview screenshot reviewed.
- [x] Startup disable/restore tested end to end with a temporary HKCU Run value; value and backup removed afterwards.

**Deferred inside Phase 3 (not implemented, recorded in `CHECKLIST.md`):** debloat center and uninstall flow, service manager actions, storage cleaner, resource optimization engine, advanced alerts, full settings set, tray, battery/temperature/fan, full advisor taxonomy and feedback.

## Verification log (2026-12-25)

- `npm run check`: 75 passed, 0 failed. Helper reported up to date. Includes 5 live telemetry tests, 3 inventory/process-inspection integration tests, history store, alerts, settings, startup guard, process tree, necessity, guards, filtering, formatting, and schema 2 validation.
- `npm run smoke`: hidden offscreen Electron window with real telemetry: 8 overview process rows, 2 GPU adapters, 8 samples; selected `Freebuff.exe`; copy path matched the clipboard; toast `Executable path copied.`; DOM checks search, GPU filter, memory sort, protected guard passed; every page rendered rows (tree=266, gpu=2, hardware=1, startup=12, services=309, apps=107, advisor=12, alerts=1, history=4, settings=1). Screenshot saved to `%TEMP%\void-smoke.png` and reviewed.
- Startup end-to-end test (helper CLI + real registry, temporary HKCU Run value `VOID Startup Test 1798194979699`): entry listed enabled/toggleable; disable backed up the value under `HKCU\Software\VOID\StartupBackup\hkcu-run` and removed the Run value; inventory showed `off:hkcu-run:<name>`; restore copied it back and removed the backup; inventory showed `on:` again; cleanup removed both registry values. Test script was temporary and deleted.
- Defect found and fixed during smoke: the search DOM assertion looked only at process names while the filter also matches paths and users; the smoke assertion now checks full row text. Main also re-reads the overview summary after UI checks so the log shows real overview row and adapter counts.
- Not exercised: native startup/end-task confirmation dialogs and the UI startup click path; real end-task termination; File Explorer reveal; history export/clear; settings save; visual review of pages other than Overview; HKLM startup changes; forced helper crash/reconnect; empty-list and missing-helper UI. See `CHECKLIST.md`.

## Phase 4: Remaining work (not required for 1.1.0)

- [ ] Debloat center and uninstall flow with explicit confirmation and honest rollback statement (no claim that uninstall is reversible).
- [ ] Service manager actions with backup, confirmation, verification, and restore; elevated helper option with consent.
- [ ] Storage cleaner with preview and explicit selection; no automatic deletion.
- [ ] Resource optimization engine limited to recommendations and reversible, confirmed changes.
- [ ] Advanced alerts: new startup entry, new process, unknown executable, service change, repeated crash, VRAM capacity; optional Windows notifications.
- [ ] Full settings: theme/accent, VOID startup behavior, background monitoring, notification behavior, export preferences, privacy controls, requirement profile, recommendation feedback, reset-to-defaults; per-metric polling intervals and lower idle overhead.
- [ ] Battery, temperature, and fan data where Windows exposes it.
- [ ] Per-process history samples, startup inventory reports, cleanup reports, and human-readable report export.
- [ ] System tray and close-to-tray behavior.
- [ ] electron-builder NSIS installer, app icon, and code signing.
- [ ] Windows 10 compatibility test and high-DPI visual check.
- [ ] Accessibility audit with keyboard-only and screen-reader passes.
- [ ] Fault-injection checks for helper crash, malformed line, missing helper, and empty process list.

## Phase 5: Distribution

- [ ] Reproducible release build that ships the precompiled helper (end users do not need `csc.exe`).
- [ ] Signed installer and update channel.
- [ ] Privacy and permission notes for release artifacts.
