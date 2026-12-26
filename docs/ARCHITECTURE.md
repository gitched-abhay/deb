# VOID 2.0 Architecture

## Overview

```
+--------------------------- VOID.exe (Rust + Tauri 2) ---------------------------+
|  main.rs            Tauri commands, CLI modes (--startup-cli, --service-cli, --selftest) |
|  telemetry.rs       one 1-second sampler thread: sysinfo System/Disks/Networks/         |
|                     Gpus/Components/Users + PDH disk busy + foreground window + heuristics |
|  netinfo.rs         GetExtendedTcpTable v4/v6, GetExtendedUdpTable v4/v6, arp.exe cache   |
|  win.rs             WinVerifyTrust signature check, PDH query, registry startup backup,    |
|                     SCM service list/stop, uninstall registry enumeration, RAS VPN, UAC    |
|  store.rs           settings.json, history.jsonl (samples + downsample + CSV export),      |
|                     usage.json (focus time, launches, session writes), alert hysteresis    |
|  advice.rs          verdict rules (essential / system / optional / unknown)                |
|  util.rs            paths, time, wide strings, safe command splitting                      |
+---------------------------------------------------------------------------------+
              | Tauri IPC (window.__TAURI__.core.invoke)
              v
+--------------------------- WebView2 (Windows runtime) --------------------------+
|  ui/index.html, ui/styles.css, ui/app.js                                        |
|  13 pages, 6 themes, SVG charts, CSS 3D cube, inspector drawer, confirm modals  |
+---------------------------------------------------------------------------------+
```

## Data flow

1. `Inner::new()` loads settings, history and usage, creates sysinfo collectors and the PDH disk-busy counter.
2. The sampler thread locks the state mutex, calls `Inner::tick()` every second, and releases it.
3. `tick()` refreshes sysinfo, computes rates from total deltas (network, disk), resolves process users and signatures (cached by path), runs advice and security heuristics, updates usage tracking, alerts and history, then stores a `serde_json::Value` snapshot.
4. The renderer polls `get_snapshot` every second and re-renders the active page, keeping the focused filter input and scroll position. Other data (startup, services, apps, connections, VPN, history, flags) is fetched on demand with small caches.

## Sources

| Data | Source |
|---|---|
| CPU, memory, processes, per-process CPU/memory/disk I/O, users, disks, network adapters, GPUs, thermal zones | `sysinfo` 0.40 (Windows counters / PDH / WMI) |
| Disk busy % | PDH `\PhysicalDisk(_Total)\% Disk Time` (primed to give a value on the first tick) |
| TCP/UDP endpoints | `GetExtendedTcpTable` / `GetExtendedUdpTable` (owner PID) |
| Next-hop MAC | Windows ARP cache parsed from `arp.exe -a` |
| Signature | `WinVerifyTrust` (cache-only revocation) |
| Startup | Registry Run/RunOnce in HKCU, HKLM 64-bit and 32-bit views; backups in `HKCU\Software\VOID\StartupBackup\<locationId>` as `REG_BINARY` (4-byte type + raw bytes) |
| Services | SCM `EnumServicesStatusExW` + `QueryServiceConfigW`; stop via `ControlService` |
| Apps | Uninstall keys in HKLM/HKCU 64/32 views |
| VPN profiles | `RasEnumEntriesW`; connect/disconnect via `rasdial.exe` |
| Foreground app | `GetForegroundWindow` + `GetWindowThreadProcessId` |
| Elevation | `OpenProcessToken` + `TokenElevation`; UAC through `ShellExecuteExW` `runas` on `VOID.exe --startup-cli ...` / `--service-cli stop ...` |

## Usage map and bloat score

- `usage.json`: per exe name — total foreground seconds, today's seconds, launches today, total launches, last used timestamp. Stored under `%APPDATA%\VOID\usage.json` every 20 s when dirty.
- First scan after start seeds known PIDs without counting launches.
- Score: starts with Windows +2; not used today +2 (or under 5 min today +1); rarely launched +1; 40+ MB +1 or 100+ MB +2. Optional apps flag at 3+; unknown third-party items flag at 4+ only when they auto-start. Nothing is removed automatically.
- Session writes: non-system processes over 1 MB/s or 512 MB this session get an SSD write warning.

## Security heuristics

Flags (never called “malware” as fact):
- Uses a Windows system process name (svchost, lsass, csrss, winlogon, services, wininit, explorer, taskhostw, spoolsv, smss, dwm) from a non-Windows path.
- Runs from a temp, public, or downloads folder (higher severity when unsigned).
- Listens on TCP and has no valid signature from a non-Windows path.
- Uses 25%+ CPU for 5 consecutive samples (higher severity when unsigned and non-Windows).
VOID never flags itself. Signature check results are cached per executable path.

## Startup rollback

- Disable: read raw value, verify not protected, write `type + bytes` to backup key, delete original, verify both.
- Restore: read backup, write original with stored type, verify bytes, delete backup.
- HKLM entries: if not elevated, `run_elevated(["--startup-cli", action, location, name])` shows the UAC prompt, waits for exit, then verifies the registry state in the UI. The elevated copy only accepts the fixed CLI form.

## History

`history.jsonl` lines: `{t, cpu, mem, disk, rx, tx, gpu, procs, rx_pps, tx_pps, temp}`. Query downsamples to at most 360 buckets by averaging for the chart; CSV export writes full samples for the selected range to Documents.

## UI notes

- Theme tokens are CSS custom properties on `html[data-theme]`; no green is used in any theme.
- The 3D cube is CSS-only (`transform-style: preserve-3d`), with CSS animations disabled under `prefers-reduced-motion`.
- Charts are generated as SVG strings in `app.js`.
- Full page re-render is used every second; the entrance animation class is removed after 1 s so live updates do not replay the fade.
