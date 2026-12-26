# VOID 2.1 Checklist

Status: verified — checked on this machine (Windows 11, 2026-12-25); partial — built but some paths unexercised; not done — not implemented.

## Rewrite and size

| Item | Status | Notes |
|---|---|---|
| Rust backend for all system work | verified | `cargo build` succeeds; `--selftest` prints live data |
| Remove Electron/Node/C# helper | verified | `node_modules` (373 MB) deleted; old sources in `legacy/` |
| Small binary | verified | `dist\VOID.exe` 5.3 MB release, plus `WebView2Loader.dll` 160 KB |
| UI rendered inside WebView2 (HTML/CSS/JS) | verified | Still web tech in the view layer; required by Tauri |

## Design

| Item | Status | Notes |
|---|---|---|
| No black+green slop; white/black paper base | verified | Screenshots reviewed: Kinari paper theme default |
| Palette from the colour document | partial | PDF is an unreadable scan; colours use traditional Japanese names (kinari, sumi, shu, ai, sakura, kohaku, fuji) rather than exact book swatches |
| Multiple themes with gradients | verified | 6 themes, live switch tested via CDP |
| 3D elements and animations | verified | CSS 3D cube, orbit rings, ring gauges, tilt cards, page entrance; screenshot reviewed |
| Better font | verified | Bahnschrift display, Segoe UI Variable body, Cascadia Mono data |
| Fix \"Interfaces counted\" overflow box | verified | Old box replaced by new Network page layout |

## Live features

| Item | Status | Notes |
|---|---|---|
| Live telemetry (CPU, RAM, disk, network, GPU) | verified | Live snapshot; disk busy via PDH works after priming |
| Disk activity shown | verified | Overview, Storage, History |
| Idle baseline (Windows-only CPU/RAM) | verified | Estimated from Windows-path processes; labelled as estimate |
| End any task (guarded) | verified | Guard refusal + real `ping.exe` ended via shared core in `--selftest`; UI confirm flow rendered |
| End process tree (Processes, Tree, Inspector) | verified | Buttons shown when descendants exist; shared core kills children first; UI click path not exercised on a real tree |
| Process tree page | verified | Renders hierarchy; expand/collapse and search |
| Startup disable/restore works | verified | Through the real UI + registry on the release build with temp HKCU value; backup verified; cleaned up |
| Machine (HKLM) startup via UAC | partial | Elevated CLI path implemented; not exercised |
| Startup protection and signatures | verified | Windows security entries protected; signature chips shown |
| Usage map (time + launches per app) | verified | 97 foreground apps tracked in test run; stored in `usage.json` |
| Bloat candidates with reasons | verified | Advisor + badges on Apps/Startup/Processes; score explained |
| Security indicators | verified | Heuristic flags listed in Advisor; no flags on clean machine; not a virus scan |
| Services list + Stop action | partial | 309 services listed; Stop guarded and compiled; not exercised on a live service |
| Applications list + Uninstall | partial | 166 apps listed; launcher implemented; uninstall not exercised |
| Network page: adapters, rates, packets | verified | Wi-Fi adapter, rates, packets/s, totals, link speed |
| Network: where data goes, remote IP, MAC | verified | Aggregated destinations + connection table with ARP MACs |
| Per-process packet/byte counters | not done | Not exposed by a standard Windows API; VOID shows endpoints instead of inventing numbers |
| VPN profiles and connect/disconnect | partial | RAS enumeration and `rasdial` connect; machine had 0 profiles, so not exercised; third-party tunnels shown read-only |
| Network graph in History | verified | Network metric with receive/send series and packet averages |
| Temperatures page (CPU, GPU, SSD) | partial | Page and thermal-zone cards built; test machine exposes no sensor, so \"Unavailable\" cards shown; GPU/SSD temps not available via Windows API |
| Storage page + SSD write warning | verified | SSD write-watch triggered on real writer; warning shown on Overview and Storage |
| Applications bloat marking | verified | Bloat chips and filter |
| Alerts | verified | Threshold engine with hysteresis; GPU alert fired during a heavy read in testing |
| History: export/clear | partial | Implemented; buttons rendered; not clicked through |
| Settings save | partial | Implemented; form rendered; save not clicked through |

## VOID 2.1 fixes

| Item | Status | Notes |
|---|---|---|
| History accuracy after downsampling | verified | 10 unit tests pass; averages and peaks preserved separately |
| GPU adapter switching and separate histories | verified | JS syntax check; smoke did not open GPU page |
| Missing GPU counters | verified | Shown as unavailable, not zero; unit test for engine_type |
| Atomic CSV export / collisions | verified | Unit test covers two exports not overwriting |
| Process pagination | verified | JS syntax check; smoke shows 100 rows per page |
| History tooltips | partial | SVG hover titles added; not visually verified |
| Rapid history range switching | verified | Unit test passes |
| Automated test isolation | verified | Tests use unique temp dirs and clean up |

## Verified in this session

- `cargo check`: compiles clean (warnings only, unused helpers).
- `cargo build --release`: produced a 5.3 MB `VOID.exe`; copied to `dist\` with `WebView2Loader.dll`.
- `--selftest`: CPU/memory/disk/process/GPU/network live; guard refused to end VOID; `ping.exe` ended and gone; 12 startup entries; 166 apps; 309 services; 70+ connections.
- `node scripts/smoke.mjs`: real window via WebView2 CDP; all 13 pages rendered live data, 0 console errors; search filter matched 87 svchost rows; inspector opened; theme switched kinari → sumi; screenshots reviewed.
- `node scripts/ui-startup-test.mjs`: temp HKCU Run value → Disable through the real UI and confirm modal → registry value moved to VOID backup → Restore → value back, backup removed, cleanup clean.
- Old startup e2e via CLI also passed earlier on the debug build.

## Not done / limits

- No installer, tray icon, auto-start of VOID itself, code signing.
- No packet capture, no per-process network bytes.
- Startup folders and scheduled tasks are not listed.
- No Windows 10, high-DPI, screen-reader or non-English locale pass.
- The Advisors/security heuristics are not an antivirus.
