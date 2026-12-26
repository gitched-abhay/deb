# VOID 2.1

VOID is a local-only Windows system monitor, rewritten in Rust. It replaces the Electron 1.1 build with a native Rust backend and a Tauri 2 shell that uses the WebView2 runtime that already ships with Windows. There is no Node runtime, no Electron, and no 400 MB `node_modules` folder in the app anymore.

The UI is a new ink-on-paper design built from traditional Japanese colour names (kinari, sumi, shu, ai, sakura, kohaku, fuji), with six themes and no green. The attached colour-dictionary PDF is a scan whose text cannot be read reliably, so the palette uses those named colours rather than claiming exact values from the book.

## Run

A built release executable is at `dist\VOID.exe` (5.2 MB). Keep `dist\WebView2Loader.dll` (160 KB) next to it. Double-click `VOID.exe`, or:

```powershell
cargo run --release
```

Requirements to build from source:

- Windows 10 or 11 x64 with WebView2 (present on Windows 11 and updated Windows 10)
- Rust stable (`rustc`/`cargo`)
- The `x86_64-pc-windows-gnu` toolchain works on this machine; MSVC works too if you have the Visual Studio C++ build tools

Local data lives in `%APPDATA%\VOID\`: `settings.json`, `history.jsonl`, `usage.json`. Nothing is uploaded.

## Build and checks

```powershell
cargo build --release          # builds target\release\void.exe; copy it and WebView2Loader.dll to dist\
cargo test                     # 10 unit tests (store, win)
cargo run --release -- --selftest         # live backend self-test, prints to console in debug builds
node scripts/smoke.mjs target/release/void.exe   # real window, CDP walk of all 13 pages, screenshots in %TEMP%
node scripts/ui-startup-test.mjs          # real registry disable/restore through the real UI, cleans up
```

`--selftest` in the release build has no console window (Windows subsystem), so run it from a debug build or redirect output.

## What is in VOID 2.0

**Pages (14):** Overview, Processes, Process tree, Network, Temperatures, Storage, GPU, Startup, Services, Applications, Advisor, History, Alerts, Settings.

- **Overview:** CPU ring, memory ring, 3D VOID cube (turns on hover), disk activity with read/write rates, network rates, GPU load and VRAM, Windows-only idle baseline (estimated from live process data), volumes, SSD write warning, bloat candidates, busiest processes.
- **Processes:** search, filters (user apps, Windows, optional, security flagged, listening), sort by CPU/memory/read/write/name/PID, signature status, verdict chip, security badge, per-process session disk writes, and an inspector drawer with command line, path, user, usage, copy path, End process, and End process tree when children exist. End task and End tree buttons are on every unprotected row.
- **Process tree:** parent/child hierarchy, expand/collapse, search, per-branch End tree (skips protected children), the same buttons as Processes.
- **Network:** adapter switcher, live throughput, MAC, IPs, link speed, MTU, totals, packets/s, live multi-series chart, VPN profile list with Connect/Disconnect (Windows RAS profiles through `rasdial`), detected VPN tunnels, “Where data goes” aggregate (remote IP, next-hop MAC from ARP, apps, ports), and a live connection table (TCP/UDP, local/remote, state, owning process, next-hop MAC).
- **Temperatures:** live cards for Windows thermal zones with history chart. When Windows exposes no sensor, three cards say “Unavailable” and explain why; no guessed values.
- **Storage:** volumes with media type (SSD/HDD/Unknown), free space, disk busy and rates, SSD write-watch warnings (non-system processes over 1 MB/s or over 512 MB this session), top disk writers.
- **GPU:** adapters with name, manufacturer, dedicated/shared VRAM, live utilization gauge, engine monitoring (3D, compute, copy, video encode/decode), per-process GPU usage, multiple-adapter switching, temperature (shown as unavailable when Windows does not expose it), and rolling utilization/VRAM history.
- **Startup:** 6 allowlisted Run/RunOnce locations (HKCU and HKLM 64/32), search, verdicts and signatures, and working Disable/Restore. Disable copies the value into `HKCU\Software\VOID\StartupBackup\<location>` then removes it; Restore puts the exact value back and verifies. Machine entries ask Windows for administrator approval through an elevated copy of VOID; security entries are protected.
- **Services:** full local service list with state, start type, PID, binary, verdict, and a guarded Stop action (protected core/security services cannot be stopped; UAC is requested if needed).
- **Applications:** uninstall-registry list with search, filters, verdicts, bloat badges, and Uninstall which launches the app’s own uninstaller.
- **Advisor:** three tabs — Bloat candidates (with transparent score and reasons), Security indicators (heuristic, not antivirus), and Usage map (foreground time today/total, launches, session disk writes per app).
- **History:** recorded samples in `history.jsonl`, ranges 15m/1h/6h/24h/7d, metrics CPU & memory, **network graph** (receive/send + packets), disk, GPU, temperature, averages and peaks, CSV export, clear history.
- **Alerts:** CPU, memory, disk and GPU thresholds with 5-sample hysteresis; in-app only.
- **Settings:** six themes (kinari, sumi, ai, sakura, kohaku, fuji), alert enable and thresholds, history interval (2–300 s) and retention (1–90 days), save, export, clear, and About.

**Other new pieces:**

- **Bloat flagging:** an internal usage map tracks foreground time per app and launch counts, combines it with memory use and startup state, and flags candidates with reasons. Nothing is removed automatically.
- **Security indicators:** flags processes that mimic Windows system names from other folders, run from temp/public folders, listen on the network without a valid signature, or keep using 25%+ CPU for five seconds or more. Flags are labelled indicators, not a virus verdict; VOID does not quarantine files.
- **Faster and lighter:** 1-second sampling in one Rust thread; a 5.2 MB release binary (plus a 160 KB WebView2 loader) instead of Electron’s ~400 MB dev tree; no C# helper process. The window stays quiet: no idle background animations, the page re-draws at most every 2 s, and a hidden window does not re-draw at all. Measured on the test PC: VOID used about 8% of one core in Rust and about 5% in its web view, down from 20–40% and 300–400%.

## Safety rules

- VOID never terminates, uninstalls, disables, deletes or stops anything on its own, including when an alert fires. Every action needs a confirmation dialog.
- Protected processes cannot be ended: PID 0–4, VOID itself, System, Registry, Memory Compression, Secure System, smss, csrss, wininit, services, lsass, winlogon, svchost, fontdrvhost, dwm, Defender processes.
- Startup guard: allowlisted locations only, no Windows security entries, exact-value backup and verification, administrator prompt for machine entries.
- Protected services (core Windows, audio, network, update and security) cannot be stopped.
- VOID never runs shell commands. Uninstallers are launched without a shell; VPN uses `rasdial.exe` only for names enumerated from Windows RAS profiles.
- Renderer has no Node access. CSP blocks remote scripts; all assets are local.

## VOID 2.1 additions

- **History accuracy:** downsampling now stores per-bucket averages in the main fields and peaks in matching `*_peak` fields; displayed statistics and CSV exports use the original recorded samples.
- **GPU switching:** separate rolling histories per adapter ID; switching GPUs shows the correct history; unavailable readings stay null instead of becoming zero.
- **CSV exports:** atomic exclusive file creation (`create_new`), safe under simultaneous exports, and the saved path is shown in the toast.
- **Process pagination:** the process table paginates (100 rows per page) with total, filtered and visible counts; search and sort stay responsive.
- **Automated test isolation:** unit tests use unique temporary directories and clean up; they never touch real user history or exports.
- **GPU monitoring:** rolling graphs for 3D, compute, copy, video encode and video decode where counters exist, per adapter.
- **History tooltips:** hover shows timestamp and values; aggregated (bucketed) samples are distinguished from individual samples.
- **Regression tests:** 10 Rust unit tests (averages/peaks, export collisions, GPU counters, range switching, etc.) plus `cargo check`, `cargo test`, `node --check`.

## Known limits (honest list)

- **Rust scope:** the backend, app shell and windowing are Rust. The visible UI is still HTML/CSS/JS inside WebView2, because Tauri renders a web view. If “everything in Rust” means a native-drawn UI (egui/wgpu), that is a further rewrite.
- **Per-process network bytes/packets:** Windows does not expose packet counts per process through a standard API. VOID shows per-process connections, remote IPs/ports, next-hop MACs, and per-adapter byte/packet rates and totals; it does not capture packets.
- **Adapters:** only adapters Windows reports through the network list (this machine showed Wi-Fi). Disconnected adapters may not be listed.
- **GPU load:** read from the Windows GPU Engine counters. For each adapter, VOID adds all processes for one engine type (3D, copy, video decode…) and shows the busiest engine type, the same rule Task Manager uses. An earlier build added every engine together, which made the integrated GPU read up to 100% at idle; that is fixed. VRAM in use comes from the GPU Adapter Memory counter.
- **Temperatures:** no thermal zone was exposed on the test machine, so the live temperature cards were not seen on real data; GPU and SSD temperatures are not exposed without vendor drivers and are shown as unavailable.
- **VPN:** only Windows RAS/dial-up profiles can be connected from VOID. The test machine had none, so Connect/Disconnect was not exercised. Third-party VPN adapters are displayed read-only.
- **Uninstall and service stop were not exercised** in this session to avoid changing system state. The guarded flows compile and render; test them on an app/service you are willing to remove or stop.
- **HKLM startup elevation** (UAC path) was not exercised; only HKCU disable/restore was tested end to end through the real UI and registry.
- **Security flags** are heuristics with false positives/negatives and no file scanning.
- **History export/clear and settings save** are implemented but were not clicked through in the smoke run.
- **No installer, code signing, tray icon, or auto-start of VOID itself.** Run `dist\VOID.exe` directly.
- Startup folders and scheduled tasks are not listed. Services/startup changes on Windows 10, high-DPI, screen readers and other locales were not tested.

## Project layout

- `src\` — Rust backend (`main.rs` commands, `telemetry.rs` sampler, `netinfo.rs` connections/ARP, `win.rs` signature/PDH/registry/services/apps/VPN, `store.rs` settings/history/usage/alerts, `advice.rs` verdict rules)
- `ui\` — HTML, CSS and vanilla JS renderer
- `icons\` — app icon
- `scripts\` — smoke and startup end-to-end tests
- `docs\` — architecture and implementation notes
- `legacy\` — the old Electron 1.1 sources for reference (`node_modules` removed)

## Legacy size

The old tree was 374 MB, almost all of it `node_modules` (373 MB, Electron). That folder is deleted. The new app keeps no dependency folder in the project; `Cargo.lock` pins crates and `cargo build --release` fetches them on demand in the shared Cargo cache.
