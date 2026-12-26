use crate::advice;
use crate::store::*;
use crate::util::*;
use crate::win::{is_elevated, signature_status, DiskBusy, GpuMonitor};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use sysinfo::{Components, Disks, Networks, ProcessesToUpdate, System, Users};
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

const MIMIC_NAMES: &[&str] = &[
    "svchost.exe", "lsass.exe", "csrss.exe", "winlogon.exe", "services.exe", "wininit.exe",
    "explorer.exe", "taskhostw.exe", "spoolsv.exe", "smss.exe", "dwm.exe", "lsm.exe",
];

pub struct Sampler {
    sys: System,
    disks: Disks,
    nets: Networks,
    gpus: GpuMonitor,
    comps: Components,
    users: Users,
    pdh: DiskBusy,
    disks_at: u64,
    comps_at: u64,
    users_at: u64,
    prev_net: HashMap<String, (u64, u64, u64, u64, u64)>,
    prev_busy: Option<f64>,
    temp_streak: HashMap<u32, u32>,
    sig_cache: HashMap<String, String>,
    cores: usize,
    pub boot_time: u64,
    pub host: String,
    pub os: String,
    pub cpu_brand: String,
    pub physical: usize,
}

impl Sampler {
    pub fn new() -> Self {
        let mut sys = System::new_all().expect("sysinfo");
        sys.refresh_cpu_all();
        let cores = sys.cpus().len().max(1);
        let physical = System::physical_core_count().unwrap_or(0);
        let cpu_brand = sys.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_default();
        let host = System::host_name().unwrap_or_default();
        let os = System::long_os_version().unwrap_or_default();
        let boot_time = System::boot_time().unwrap_or(0);
        let disks = Disks::new_with_refreshed_list().expect("disks");
        let nets = Networks::new_with_refreshed_list().expect("networks");
        let gpus = GpuMonitor::new();
        let comps = Components::new_with_refreshed_list().expect("components");
        let users = Users::new_with_refreshed_list().expect("users");
        let pdh = DiskBusy::new();
        Sampler {
            sys, disks, nets, gpus, comps, users, pdh,
            disks_at: 0, comps_at: 0, users_at: 0,
            prev_net: HashMap::new(), prev_busy: None, temp_streak: HashMap::new(), sig_cache: HashMap::new(),
            cores, boot_time, host, os, cpu_brand, physical,
        }
    }

    fn sig(&mut self, exe: Option<&str>) -> String {
        let Some(path) = exe else { return "unknown".to_string() };
        if path.is_empty() {
            return "unknown".to_string();
        }
        if advice::is_windows_path(path) {
            return "windows".to_string();
        }
        if let Some(cached) = self.sig_cache.get(path) {
            return cached.clone();
        }
        let status = signature_status(path).to_string();
        if self.sig_cache.len() < 2000 {
            self.sig_cache.insert(path.to_string(), status.clone());
        }
        status
    }
}

fn is_temp_path(lower: &str) -> bool {
    ["\\appdata\\local\\temp\\", "\\windows\\temp\\", "\\users\\public\\", "\\downloads\\", "\\temp\\"]
        .iter()
        .any(|k| lower.contains(k))
}

fn is_writable_path(lower: &str) -> bool {
    ["\\appdata\\", "\\programdata\\", "\\users\\public\\", "\\downloads\\", "\\desktop\\", "\\documents\\"]
        .iter()
        .any(|k| lower.contains(k))
}

pub fn security_flags(name: &str, exe: Option<&str>, sig: &str, cpu: f64, streak: u32, listening: bool) -> (Vec<String>, &'static str) {
    let mut flags: Vec<String> = Vec::new();
    let mut severity: u8 = 0;
    let lower_name = name.to_lowercase();
    let lower_exe = exe.unwrap_or("").to_lowercase();
    let in_windows = lower_exe.starts_with("c:\\windows\\");
    let unsigned = sig == "unsigned";

    if exe.is_some() && !in_windows && MIMIC_NAMES.contains(&lower_name.as_str()) {
        flags.push(format!("Uses the Windows system name \"{}\" but runs from a different folder", name));
        severity = severity.max(3);
    }
    if exe.is_some() && is_temp_path(&lower_exe) {
        flags.push("Runs from a temporary or public folder".to_string());
        severity = severity.max(if unsigned { 3 } else { 2 });
    }
    if unsigned && listening && !in_windows {
        flags.push("Listens for network connections and has no valid signature".to_string());
        severity = severity.max(2);
    }
    if streak >= 5 && cpu >= 25.0 {
        if unsigned && !in_windows {
            flags.push(format!("Keeps using {:.0}% CPU for 5 or more seconds and has no valid signature", cpu));
            severity = severity.max(3);
        } else {
            flags.push(format!("Keeps using {:.0}% CPU for 5 or more seconds", cpu));
            severity = severity.max(2);
        }
    }
    let level = match severity {
        3 => "high",
        2 => "medium",
        _ => "none",
    };
    (flags, level)
}

pub fn listening_pids() -> HashSet<u32> {
    crate::netinfo::listening_pids()
}

pub struct Inner {
    pub sampler: Sampler,
    pub settings: Settings,
    pub history: History,
    pub usage: UsageFile,
    pub alerts: AlertTracker,
    pub snapshot: Value,
    pub elevated: bool,
    pub app_pid: u32,
    pub started_at: u64,
    pub last_rewrite: u64,
    pub startup_cache: Option<(u64, Value)>,
    pub apps_cache: Option<(u64, Value)>,
    pub services_cache: Option<(u64, Value)>,
}

impl Inner {
    pub fn new() -> Self {
        let settings = Settings::load();
        let usage = UsageFile::load();
        let history = History::new();
        let mut inner = Inner {
            sampler: Sampler::new(),
            settings,
            history,
            usage,
            alerts: AlertTracker::default(),
            snapshot: Value::Null,
            elevated: is_elevated(),
            app_pid: std::process::id(),
            started_at: now_ms(),
            last_rewrite: now_ms(),
            startup_cache: None,
            apps_cache: None,
            services_cache: None,
        };
        inner.history.prune(inner.settings.sample_retention_days);
        inner
    }

    pub fn tick(&mut self) {
        let dt_ms = {
            let now = now_ms();
            now.saturating_sub(if self.snapshot.is_null() { now.saturating_sub(1000) } else { self.snapshot["ts"].as_u64().unwrap_or(now.saturating_sub(1000)) })
        };
        let dt = (dt_ms as f64 / 1000.0).max(0.2);
        let now = now_ms();

        self.sampler.sys.refresh_cpu_all();
        self.sampler.sys.refresh_memory();
        self.sampler.sys.refresh_processes(ProcessesToUpdate::All, true);
        self.sampler.nets.refresh(true);
        // Slow-changing data is refreshed less often to keep VOID light on CPU.
        if now.saturating_sub(self.sampler.disks_at) >= 5000 {
            self.sampler.disks.refresh(true);
            self.sampler.disks_at = now;
        }
        if now.saturating_sub(self.sampler.comps_at) >= 10000 {
            self.sampler.comps.refresh(true);
            self.sampler.comps_at = now;
        }
        if now.saturating_sub(self.sampler.users_at) >= 60000 {
            self.sampler.users.refresh();
            self.sampler.users_at = now;
        }
        let busy = self.sampler.pdh.sample().or(self.sampler.prev_busy);
        self.sampler.prev_busy = busy;

        let cores = self.sampler.cores as f32;
        let global_cpu = self.sampler.sys.global_cpu_usage() as f64;
        let total_mem = self.sampler.sys.total_memory();
        let used_mem = self.sampler.sys.used_memory();
        let avail_mem = self.sampler.sys.available_memory();
        let mem_percent = if total_mem > 0 { used_mem as f64 / total_mem as f64 * 100.0 } else { 0.0 };
        let swap_total = self.sampler.sys.total_swap();
        let swap_used = self.sampler.sys.used_swap();
        let commit_percent = if swap_total > 0 { swap_used as f64 / swap_total as f64 * 100.0 } else { 0.0 };

        let per_core: Vec<f64> = self.sampler.sys.cpus().iter().map(|c| round2(c.usage() as f64)).collect();
        let freq_mhz = self.sampler.sys.cpus().first().map(|c| c.frequency()).unwrap_or(0);

        // Foreground app for the usage map.
        let fg_pid = unsafe {
            let hwnd = GetForegroundWindow();
            let mut pid = 0u32;
            if !hwnd.0.is_null() {
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
            }
            pid
        };

        let listening = listening_pids();
        let users = &self.sampler.users;
        let mut processes: Vec<Value> = Vec::with_capacity(self.sampler.sys.processes().len());
        let mut observe_list: Vec<(u32, String, String)> = Vec::new();
        let mut result_writes: Vec<(String, u64)> = Vec::new();
        let mut sys_mem: u64 = 0;
        let mut sys_cpu: f64 = 0.0;
        let mut total_written: f64 = 0.0;
        let mut total_read: f64 = 0.0;

        let mut entries: Vec<(u32, String, Option<String>, String, String, String, u32, f32, u64, u64, u64, u64)> = Vec::new();
        for (pid, proc_) in self.sampler.sys.processes() {
            let pid_u = pid.as_u32();
            if pid_u == 0 {
                continue;
            }
            let name = proc_.name().to_string_lossy().to_string();
            let exe = proc_.exe().map(|p| p.to_string_lossy().to_string());
            let cmd = proc_.cmd().iter().map(|s| s.to_string_lossy().to_string()).collect::<Vec<_>>().join(" ");
            let user = proc_.user_id().and_then(|uid| users.get_user_by_id(uid)).map(|u| u.name().to_string()).unwrap_or_default();
            let parent = proc_.parent().map(|p| p.as_u32()).unwrap_or(0);
            let status = format!("{:?}", proc_.status());
            let start = proc_.start_time();
            let du = proc_.disk_usage();
            entries.push((pid_u, name, exe, cmd, user, status, parent, proc_.cpu_usage(), proc_.memory(), du.read_bytes, du.written_bytes, start));
        }

        for (pid_u, name, exe, cmd, user, status, parent, raw_cpu, memory, read_b, write_b, start) in entries {
            let exe_str = exe.clone().unwrap_or_default();
            let lower = exe_str.to_lowercase();
            let is_sys = lower.starts_with("c:\\windows\\")
                || matches!(name.to_lowercase().as_str(), "system" | "registry" | "memory compression" | "secure system");
            let cpu = round2((raw_cpu as f64 / cores as f64).clamp(0.0, 100.0));
            if is_sys {
                sys_mem += memory;
                sys_cpu += cpu;
            }
            let sig = if is_sys { "windows".to_string() } else { self.sampler.sig(exe.as_deref()) };
            let streak = {
                let s = self.sampler.temp_streak.entry(pid_u).or_insert(0);
                if cpu >= 25.0 { *s += 1 } else { *s = 0 }
                *s
            };
            let (mut flags, mut severity) = security_flags(&name, exe.as_deref(), &sig, cpu, streak, listening.contains(&pid_u));
            if pid_u == std::process::id() {
                // VOID never flags itself: it is the unsigned development build you are running.
                flags.clear();
                severity = "none";
            }
            let verdict = advice::advise_process(&name, exe.as_deref(), &user);
            let protected = advice::is_protected_process_name(&name) || pid_u <= 4 || pid_u == std::process::id();
            let read_bps = (read_b as f64 / dt).round();
            let write_bps = (write_b as f64 / dt).round();
            total_read += read_bps;
            total_written += write_bps;
            let name_key = name.to_lowercase();
            observe_list.push((pid_u, name_key.clone(), name.clone()));
            if !is_sys && write_b > 0 {
                result_writes.push((name_key.clone(), write_b));
            }
            processes.push(json!({
                "pid": pid_u, "ppid": parent, "name": name, "cpu": cpu, "mem": memory,
                "user": user, "exe": exe, "exeDenied": exe.is_none(),
                "cmd": if cmd.chars().count() > 600 { format!("{}...", cmd.chars().take(600).collect::<String>()) } else { cmd },
                "status": status, "startTime": start,
                "readBps": read_bps, "writeBps": write_bps,
                "sig": sig, "verdict": verdict, "flags": flags, "severity": severity,
                "listening": listening.contains(&pid_u), "protected": protected,
                "isSystem": is_sys,
                "sessionWrites": self.usage.session_writes.get(&name_key).copied().unwrap_or(0) + write_b,
                "isForeground": pid_u == fg_pid,
            }));
        }

        // Usage tracker: focus time, launches, session disk writes.
        if let Some(row) = processes.iter().find(|p| p["pid"].as_u64() == Some(fg_pid as u64)) {
            let key = row["name"].as_str().unwrap_or("").to_lowercase();
            let nm = row["name"].as_str().unwrap_or("");
            if !key.is_empty() && key != "void.exe" && key != "explorer.exe" {
                self.usage.add_focus(&key, nm, dt);
            }
        }
        self.usage.observe(&observe_list);
        for (key, bytes) in result_writes {
            self.usage.add_writes(&key, bytes);
        }
        self.usage.save_if_due();

        // Disk activity.
        let mut volumes: Vec<Value> = Vec::new();
        let mut ssd_writes: Vec<Value> = Vec::new();
        for d in &self.sampler.disks {
            let total = d.total_space();
            if total == 0 {
                continue;
            }
            let mp = d.mount_point().to_string_lossy().to_string();
            let fs = d.file_system().to_string_lossy().to_string();
            if fs.is_empty() && mp.is_empty() {
                continue;
            }
            volumes.push(json!({
                "mount": if mp.is_empty() { d.name().to_string_lossy().to_string() } else { mp },
                "name": d.name().to_string_lossy().to_string(),
                "fs": fs,
                "kind": match d.kind() { sysinfo::DiskKind::SSD => "SSD", sysinfo::DiskKind::HDD => "HDD", _ => "Unknown" },
                "total": total, "free": d.available_space(),
                "removable": d.is_removable(),
            }));
        }
        let has_ssd = volumes.iter().any(|v| v["kind"].as_str() == Some("SSD") || v["kind"].as_str() == Some("Unknown"));
        {
            let mut by_name: HashMap<String, (f64, u64)> = HashMap::new();
            for p in &processes {
                let wb = p["writeBps"].as_f64().unwrap_or(0.0);
                let nm = p["name"].as_str().unwrap_or("").to_string();
                let session = p["sessionWrites"].as_u64().unwrap_or(0);
                let e = by_name.entry(nm).or_insert((0.0, 0));
                e.0 += wb;
                e.1 = e.1.max(session);
            }
            for (nm, (rate, session)) in by_name {
                if rate >= 1_048_576.0 || session >= 512 * 1_048_576 {
                    if p_is_system_name(&nm) {
                        continue;
                    }
                    ssd_writes.push(json!({
                        "name": nm, "writeBps": rate.round(), "sessionBytes": session,
                        "level": if rate >= 10_485_760.0 || session >= 2 * 1_073_741_824 { "high" } else { "watch" },
                    }));
                }
            }
            ssd_writes.sort_by(|a, b| b["writeBps"].as_f64().unwrap_or(0.0).partial_cmp(&a["writeBps"].as_f64().unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));
        }

        // Network adapters.
        let mut adapters: Vec<Value> = Vec::new();
        let mut total_rx = 0.0;
        let mut total_tx = 0.0;
        let mut total_rx_pps = 0.0;
        let mut total_tx_pps = 0.0;
        for (name_os, data) in &self.sampler.nets {
            let name = name_os.to_string_lossy().to_string();
            let rx_total = data.total_received();
            let tx_total = data.total_transmitted();
            let rx_pk = data.total_packets_received();
            let tx_pk = data.total_packets_transmitted();
            let (rx_bps, tx_bps, rx_pps, tx_pps, up) = if let Some((prx, ptx, prp, ptp, pt)) = self.sampler.prev_net.get(&name) {
                let edt = ((now.saturating_sub(*pt)) as f64 / 1000.0).max(0.2);
                (
                    rx_total.saturating_sub(*prx) as f64 / edt,
                    tx_total.saturating_sub(*ptx) as f64 / edt,
                    rx_pk.saturating_sub(*prp) as f64 / edt,
                    tx_pk.saturating_sub(*ptp) as f64 / edt,
                    true,
                )
            } else {
                (0.0, 0.0, 0.0, 0.0, false)
            };
            self.sampler.prev_net.insert(name.clone(), (rx_total, tx_total, rx_pk, tx_pk, now));
            let lower = name.to_lowercase();
            let virtual_adapter = ["virtual", "vethernet", "hyper-v", "bluetooth", "loopback", "pseudo", "wan miniport", "vmware", "virtualbox", "docker", "wsl", "tailscale", "zerotier", "wintun", "wireguard", "openvpn", "tap-windows"].iter().any(|k| lower.contains(k));
            let is_vpn = ["vpn", "wintun", "wireguard", "openvpn", "tap-windows", "tailscale", "zerotier", "ras async", "ppp", "l2tp", "sstp", "ikev2"].iter().any(|k| lower.contains(k));
            let ips: Vec<String> = data.ip_networks().iter().map(|n| n.to_string()).collect();
            let mac = if data.mac_address().is_unspecified() { String::new() } else { data.mac_address().to_string() };
            if !virtual_adapter {
                total_rx += rx_bps;
                total_tx += tx_bps;
                total_rx_pps += rx_pps;
                total_tx_pps += tx_pps;
            }
            adapters.push(json!({
                "name": name, "mac": mac, "ips": ips,
                "rxBps": rx_bps.round(), "txBps": tx_bps.round(),
                "rxPps": round2(rx_pps), "txPps": round2(tx_pps),
                "rxTotal": rx_total, "txTotal": tx_total,
                "rxPackets": rx_pk, "txPackets": tx_pk,
                "linkRx": data.receive_link_speed().unwrap_or(0),
                "linkTx": data.transmit_link_speed().unwrap_or(0),
                "mtu": data.mtu(),
                "vpn": is_vpn, "virtual": virtual_adapter,
                "up": !ips.is_empty() || rx_total > 0,
            }));
        }
        adapters.sort_by(|a, b| b["rxBps"].as_f64().unwrap_or(0.0).partial_cmp(&a["rxBps"].as_f64().unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));

        // GPUs: busiest engine type per adapter (not a sum of all engines), plus dedicated VRAM in use.
        let gpus: Vec<Value> = self.sampler.gpus.sample();
        let mut gpu_max = 0.0f64;
        for g in &gpus {
            if let Some(u) = g["usage"].as_f64() {
                gpu_max = gpu_max.max(u);
            }
        }

        // Temperatures.
        let mut components: Vec<Value> = Vec::new();
        let mut temp_max: Option<f64> = None;
        for c in &self.sampler.comps {
            if let Some(t) = c.temperature() {
                let t = t as f64;
                if let Some(m) = temp_max { temp_max = Some(m.max(t)); } else { temp_max = Some(t); }
                components.push(json!({
                    "label": c.label(), "tempC": round1(t),
                    "max": c.max().map(|v| v as f64), "critical": c.critical().map(|v| v as f64),
                }));
            }
        }

        // Alerts with 5-sample hysteresis.
        self.alerts.evaluate(
            &[
                ("cpu".to_string(), "CPU load".to_string(), global_cpu, self.settings.alert_cpu, "%"),
                ("mem".to_string(), "Memory use".to_string(), mem_percent, self.settings.alert_mem, "%"),
                ("disk".to_string(), "Disk activity".to_string(), busy.unwrap_or(0.0), self.settings.alert_disk, "%"),
                ("gpu".to_string(), "GPU load".to_string(), gpu_max, self.settings.alert_gpu, "%"),
            ],
            self.settings.alerts_enabled,
        );

        // History.
        let now_secs_v = now_secs();
        if now_secs_v.saturating_sub(self.history.last_append) >= self.settings.history_interval_sec {
            self.history.last_append = now_secs_v;
            self.history.append(Sample {
                t: now_secs_v,
                cpu: round2(global_cpu),
                mem: round2(mem_percent),
                disk: round2(busy.unwrap_or(0.0)),
                rx: total_rx.round(),
                tx: total_tx.round(),
                gpu: round2(gpu_max),
                procs: processes.len() as u64,
                rx_pps: round2(total_rx_pps),
                tx_pps: round2(total_tx_pps),
                temp: temp_max,
                ..Default::default()
            });
        }
        if now.saturating_sub(self.history.last_prune) >= 600_000 {
            self.history.last_prune = now;
            self.history.prune(self.settings.sample_retention_days);
            if now.saturating_sub(self.last_rewrite) >= 3_600_000 {
                self.last_rewrite = now;
                self.history.rewrite();
            }
        }

        // Sort processes by CPU share first, then memory.
        processes.sort_by(|a, b| {
            let ac = a["cpu"].as_f64().unwrap_or(0.0);
            let bc = b["cpu"].as_f64().unwrap_or(0.0);
            bc.partial_cmp(&ac)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b["mem"].as_u64().unwrap_or(0).cmp(&a["mem"].as_u64().unwrap_or(0)))
        });

        let baseline_cpu = round2(sys_cpu.clamp(0.0, 100.0));
        let baseline_mem = sys_mem;
        let app_mem = used_mem.saturating_sub(baseline_mem);
        let app_cpu = round2((global_cpu - sys_cpu).max(0.0));
        let flagged: Vec<Value> = processes
            .iter()
            .filter(|p| p["severity"].as_str() != Some("none"))
            .take(40)
            .cloned()
            .collect();

        self.snapshot = json!({
            "ts": now,
            "app": {
                "version": env!("CARGO_PKG_VERSION"), "pid": self.app_pid, "elevated": self.elevated,
                "name": "VOID", "engine": "Rust + Tauri", "dataDir": data_dir().to_string_lossy(),
            },
            "cpu": {
                "usage": round2(global_cpu), "perCore": per_core, "brand": self.sampler.cpu_brand,
                "cores": self.sampler.cores, "physical": self.sampler.physical, "freqMhz": freq_mhz,
            },
            "memory": {
                "total": total_mem, "used": used_mem, "available": avail_mem, "percent": round2(mem_percent),
                "swapTotal": swap_total, "swapUsed": swap_used, "commitPercent": round2(commit_percent),
            },
            "baseline": { "systemCpu": baseline_cpu, "systemMem": baseline_mem, "appCpu": app_cpu, "appMem": app_mem },
            "disk": {
                "active": busy.map(round1),
                "readBps": total_read.round(), "writeBps": total_written.round(),
                "volumes": volumes, "hasSsd": has_ssd, "ssdWrites": ssd_writes,
            },
            "net": {
                "rxBps": total_rx.round(), "txBps": total_tx.round(),
                "rxPps": round2(total_rx_pps), "txPps": round2(total_tx_pps),
                "adapters": adapters,
            },
            "gpus": gpus,
            "temps": {
                "components": components,
                "available": !components.is_empty(),
                "gpuTemp": Value::Null,
                "note": "CPU and board temperatures come from Windows thermal zones (ACPI). Windows does not expose GPU or SSD temperatures without vendor drivers, so VOID shows them as unavailable instead of guessing."
            },
            "processes": processes,
            "flagged": flagged,
            "alerts": self.alerts.active,
            "uptime": now_secs_v.saturating_sub(self.sampler.boot_time),
            "host": self.sampler.host,
            "os": self.sampler.os,
            "foregroundPid": fg_pid,
        });
    }
}

fn p_is_system_name(name: &str) -> bool {
    let k = name.to_lowercase();
    matches!(k.as_str(), "system" | "registry" | "memory compression" | "secure system" | "svchost.exe" | "explorer.exe" | "dwm.exe")
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}
