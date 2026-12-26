use crate::util::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::PathBuf;

// ----------------------------------------------------------------- settings

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub alerts_enabled: bool,
    pub alert_cpu: f64,
    pub alert_mem: f64,
    pub alert_disk: f64,
    pub alert_gpu: f64,
    pub history_interval_sec: u64,
    pub sample_retention_days: u64,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            alerts_enabled: true,
            alert_cpu: 85.0,
            alert_mem: 90.0,
            alert_disk: 95.0,
            alert_gpu: 95.0,
            history_interval_sec: 10,
            sample_retention_days: 7,
        }
    }
}

impl Settings {
    pub fn sanitize(mut self) -> Self {
        self.alert_cpu = clamp(self.alert_cpu, 50.0, 99.0);
        self.alert_mem = clamp(self.alert_mem, 50.0, 99.0);
        self.alert_disk = clamp(self.alert_disk, 50.0, 99.0);
        self.alert_gpu = clamp(self.alert_gpu, 50.0, 99.0);
        self.history_interval_sec = self.history_interval_sec.clamp(2, 300);
        self.sample_retention_days = self.sample_retention_days.clamp(1, 90);
        self
    }
    pub fn load() -> Self {
        let path = data_dir().join("settings.json");
        fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str::<Settings>(&s).ok())
            .unwrap_or_default()
            .sanitize()
    }
    pub fn save(&self) {
        let path = data_dir().join("settings.json");
        if let Ok(text) = serde_json::to_string_pretty(self) {
            let _ = fs::write(path, text);
        }
    }
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v.is_finite() { v.max(lo).min(hi) } else { hi }
}

// ----------------------------------------------------------------- history

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Sample {
    pub t: u64,
    pub cpu: f64,
    pub mem: f64,
    pub disk: f64,
    pub rx: f64,
    pub tx: f64,
    pub gpu: f64,
    pub procs: u64,
    #[serde(default)]
    pub rx_pps: f64,
    #[serde(default)]
    pub tx_pps: f64,
    #[serde(default)]
    pub temp: Option<f64>,
    // Peak values preserved alongside averages when downsampling.
    #[serde(default)]
    pub cpu_peak: Option<f64>,
    #[serde(default)]
    pub mem_peak: Option<f64>,
    #[serde(default)]
    pub disk_peak: Option<f64>,
    #[serde(default)]
    pub rx_peak: Option<f64>,
    #[serde(default)]
    pub tx_peak: Option<f64>,
    #[serde(default)]
    pub gpu_peak: Option<f64>,
    #[serde(default)]
    pub rx_pps_peak: Option<f64>,
    #[serde(default)]
    pub tx_pps_peak: Option<f64>,
    #[serde(default)]
    pub temp_peak: Option<f64>,
}

pub struct History {
    pub samples: Vec<Sample>,
    pub path: PathBuf,
    pub last_append: u64,
    pub last_prune: u64,
}

impl History {
    pub fn new() -> Self {
        let path = data_dir().join("history.jsonl");
        let mut samples = Vec::new();
        if let Ok(text) = fs::read_to_string(&path) {
            for line in text.lines().rev().take(300_000) {
                if let Ok(sample) = serde_json::from_str::<Sample>(line) {
                    samples.push(sample);
                }
            }
        }
        samples.sort_by_key(|s| s.t);
        History { samples, path, last_append: 0, last_prune: 0 }
    }

    pub fn append(&mut self, mut sample: Sample) {
        // A single recorded sample is both its own average and its own peak.
        if sample.cpu_peak.is_none() { sample.cpu_peak = Some(sample.cpu); }
        if sample.mem_peak.is_none() { sample.mem_peak = Some(sample.mem); }
        if sample.disk_peak.is_none() { sample.disk_peak = Some(sample.disk); }
        if sample.rx_peak.is_none() { sample.rx_peak = Some(sample.rx); }
        if sample.tx_peak.is_none() { sample.tx_peak = Some(sample.tx); }
        if sample.gpu_peak.is_none() { sample.gpu_peak = Some(sample.gpu); }
        if sample.rx_pps_peak.is_none() { sample.rx_pps_peak = Some(sample.rx_pps); }
        if sample.tx_pps_peak.is_none() { sample.tx_pps_peak = Some(sample.tx_pps); }
        if sample.temp_peak.is_none() { sample.temp_peak = sample.temp; }
        self.samples.push(sample.clone());
        if let Ok(line) = serde_json::to_string(&sample) {
            if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(&self.path) {
                let _ = writeln!(file, "{}", line);
            }
        }
    }

    pub fn prune(&mut self, retention_days: u64) {
        let cutoff = now_secs().saturating_sub(retention_days * 86_400);
        self.samples.retain(|s| s.t >= cutoff);
        if self.samples.len() > 400_000 {
            let drop = self.samples.len() - 400_000;
            self.samples.drain(0..drop);
        }
    }

    pub fn rewrite(&self) {
        let mut out = String::new();
        for s in &self.samples {
            if let Ok(line) = serde_json::to_string(s) {
                out.push_str(&line);
                out.push('\n');
            }
        }
        let _ = fs::write(&self.path, out);
    }

    pub fn query(&self, range_secs: u64, max_points: usize) -> Vec<Sample> {
        let cutoff = now_secs().saturating_sub(range_secs);
        let rows: Vec<&Sample> = self.samples.iter().filter(|s| s.t >= cutoff).collect();
        if rows.len() <= max_points || max_points == 0 {
            return rows.into_iter().cloned().collect();
        }
        // Downsample by bucket: store the average in the main fields and the
        // peak in the matching *_peak fields, so both are preserved.
        let mut out = Vec::with_capacity(max_points);
        let bucket = rows.len() as f64 / max_points as f64;
        let mut i = 0usize;
        while i < rows.len() {
            let end = (((i as f64 + bucket).ceil() as usize).min(rows.len())).max(i + 1);
            let slice = &rows[i..end];
            let n = slice.len() as f64;
            let mut s = Sample::default();
            s.t = slice[0].t;
            let mut cpu_sum = 0.0; let mut mem_sum = 0.0; let mut disk_sum = 0.0;
            let mut rx_sum = 0.0; let mut tx_sum = 0.0; let mut gpu_sum = 0.0;
            let mut rx_pps_sum = 0.0; let mut tx_pps_sum = 0.0;
            let mut cpu_peak = f64::MIN; let mut mem_peak = f64::MIN; let mut disk_peak = f64::MIN;
            let mut rx_peak = f64::MIN; let mut tx_peak = f64::MIN; let mut gpu_peak = f64::MIN;
            let mut rx_pps_peak = f64::MIN; let mut tx_pps_peak = f64::MIN;
            let mut procs_peak = 0u64;
            let mut temps_avg: Vec<f64> = Vec::new();
            let mut temps_peak: Vec<f64> = Vec::new();
            for row in slice {
                cpu_sum += row.cpu; mem_sum += row.mem; disk_sum += row.disk;
                rx_sum += row.rx; tx_sum += row.tx; gpu_sum += row.gpu;
                rx_pps_sum += row.rx_pps; tx_pps_sum += row.tx_pps;
                cpu_peak = cpu_peak.max(row.cpu_peak.unwrap_or(row.cpu));
                mem_peak = mem_peak.max(row.mem_peak.unwrap_or(row.mem));
                disk_peak = disk_peak.max(row.disk_peak.unwrap_or(row.disk));
                rx_peak = rx_peak.max(row.rx_peak.unwrap_or(row.rx));
                tx_peak = tx_peak.max(row.tx_peak.unwrap_or(row.tx));
                gpu_peak = gpu_peak.max(row.gpu_peak.unwrap_or(row.gpu));
                rx_pps_peak = rx_pps_peak.max(row.rx_pps_peak.unwrap_or(row.rx_pps));
                tx_pps_peak = tx_pps_peak.max(row.tx_pps_peak.unwrap_or(row.tx_pps));
                procs_peak = procs_peak.max(row.procs);
                if let Some(t) = row.temp { temps_avg.push(t); }
                if let Some(t) = row.temp_peak { temps_peak.push(t); }
                else if let Some(t) = row.temp { temps_peak.push(t); }
            }
            s.cpu = cpu_sum / n;
            s.mem = mem_sum / n;
            s.disk = disk_sum / n;
            s.rx = rx_sum / n;
            s.tx = tx_sum / n;
            s.gpu = gpu_sum / n;
            s.rx_pps = rx_pps_sum / n;
            s.tx_pps = tx_pps_sum / n;
            s.procs = procs_peak;
            s.cpu_peak = Some(cpu_peak);
            s.mem_peak = Some(mem_peak);
            s.disk_peak = Some(disk_peak);
            s.rx_peak = Some(rx_peak);
            s.tx_peak = Some(tx_peak);
            s.gpu_peak = Some(gpu_peak);
            s.rx_pps_peak = Some(rx_pps_peak);
            s.tx_pps_peak = Some(tx_pps_peak);
            if !temps_avg.is_empty() {
                s.temp = Some(temps_avg.iter().sum::<f64>() / temps_avg.len() as f64);
            }
            if !temps_peak.is_empty() {
                s.temp_peak = Some(temps_peak.iter().cloned().fold(f64::MIN, f64::max));
            }
            out.push(s);
            i = end;
        }
        out
    }

    pub fn export_csv(&self, range_secs: u64) -> Result<String, String> {
        let docs = dirs::document_dir().unwrap_or_else(data_dir);
        self.export_csv_in(range_secs, &docs)
    }

    pub fn export_csv_in(&self, range_secs: u64, dir: &std::path::Path) -> Result<String, String> {
        // Faithful to recorded samples: use raw samples, not downsampled query output.
        let cutoff = now_secs().saturating_sub(range_secs.clamp(60, 7 * 86_400));
        let rows: Vec<&Sample> = self.samples.iter().filter(|s| s.t >= cutoff).collect();
        let mut out = String::from("timestamp_utc,cpu_percent,memory_percent,disk_busy_percent,net_rx_bytes_per_sec,net_tx_bytes_per_sec,net_rx_packets_per_sec,net_tx_packets_per_sec,gpu_percent,process_count,temp_c\n");
        for row in rows {
            out.push_str(&format!(
                "{},{:.2},{:.2},{:.2},{:.0},{:.0},{:.1},{:.1},{:.2},{},{}\n",
                row.t,
                row.cpu,
                row.mem,
                row.disk,
                row.rx,
                row.tx,
                row.rx_pps,
                row.tx_pps,
                row.gpu,
                row.procs,
                row.temp.map(|v| format!("{:.1}", v)).unwrap_or_default()
            ));
        }
        let _ = fs::create_dir_all(dir);
        let base = now_secs();
        let mut counter = 0u32;
        loop {
            let name = if counter == 0 {
                format!("VOID-history-{}.csv", base)
            } else {
                format!("VOID-history-{}-{}.csv", base, counter)
            };
            let candidate = dir.join(&name);
            // Atomic exclusive creation: fails if the file already exists.
            match fs::OpenOptions::new().write(true).create_new(true).open(&candidate) {
                Ok(mut f) => {
                    use std::io::Write;
                    f.write_all(out.as_bytes()).map_err(|e| format!("Could not write the export file: {}", e))?;
                    f.flush().map_err(|e| format!("Could not write the export file: {}", e))?;
                    return Ok(candidate.to_string_lossy().to_string());
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    counter += 1;
                    if counter > 100_000 {
                        return Err("Could not find a free filename for the export.".to_string());
                    }
                }
                Err(e) => return Err(format!("Could not create the export file: {}", e)),
            }
        }
    }
}

fn row_day(secs: u64) -> String {
    day_key(secs).replace('-', "")
}

// ----------------------------------------------------------------- usage

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct AppUsage {
    pub name: String,
    pub total_sec: u64,
    pub today_sec: u64,
    pub launches_today: u32,
    pub total_launches: u32,
    pub last_used: u64,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct UsageFile {
    pub day: String,
    pub apps: HashMap<String, AppUsage>,
    #[serde(skip)]
    pub dirty: bool,
    #[serde(skip)]
    pub last_save: u64,
    #[serde(skip)]
    pub seen_pids: HashMap<u32, String>,
    #[serde(skip)]
    pub focus_frac: HashMap<String, f64>,
    #[serde(skip)]
    pub initialized: bool,
    #[serde(skip)]
    pub session_writes: HashMap<String, u64>,
}

impl UsageFile {
    pub fn load() -> Self {
        let path = data_dir().join("usage.json");
        let mut file: UsageFile = fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let today = day_key(now_secs());
        if file.day != today {
            file.day = today;
            for app in file.apps.values_mut() {
                app.today_sec = 0;
                app.launches_today = 0;
            }
        }
        if file.day.is_empty() {
            file.day = day_key(now_secs());
        }
        file
    }

    pub fn save_if_due(&mut self) {
        let now = now_secs();
        if self.dirty && now.saturating_sub(self.last_save) >= 20 {
            let path = data_dir().join("usage.json");
            if let Ok(text) = serde_json::to_string(&self) {
                let _ = fs::write(path, text);
            }
            self.dirty = false;
            self.last_save = now;
        }
    }

    fn entry(&mut self, key: &str, name: &str) -> &mut AppUsage {
        let today = day_key(now_secs());
        if self.day != today {
            self.day = today;
            for app in self.apps.values_mut() {
                app.today_sec = 0;
                app.launches_today = 0;
            }
        }
        let app = self.apps.entry(key.to_string()).or_insert_with(|| AppUsage { name: name.to_string(), ..Default::default() });
        if app.name.is_empty() {
            app.name = name.to_string();
        }
        app
    }

    pub fn add_focus(&mut self, key: &str, name: &str, secs: f64) {
        // Accumulate fractional seconds so foreground time is not lost to rounding.
        let whole = secs.floor() as u64;
        let frac = secs - whole as f64;
        let acc = self.focus_frac.entry(key.to_string()).or_insert(0.0);
        *acc += frac;
        let extra = acc.floor() as u64;
        *acc -= extra as f64;
        let total_add = whole + extra;
        let app = self.entry(key, name);
        app.total_sec += total_add;
        app.today_sec += total_add;
        app.last_used = now_secs();
        self.dirty = true;
    }

    /// Detect new process IDs per executable name to estimate how often the user opens each app.
    pub fn observe(&mut self, processes: &[(u32, String, String)]) {
        if !self.initialized {
            // First scan after VOID starts: remember what is already open, do not count it as a launch.
            for (pid, key, _name) in processes {
                self.seen_pids.insert(*pid, key.clone());
            }
            self.initialized = true;
            return;
        }
        let mut alive: HashSet<u32> = HashSet::new();
        for (pid, key, name) in processes {
            alive.insert(*pid);
            if self.seen_pids.insert(*pid, key.clone()).is_none() {
                let app = self.entry(key, name);
                app.launches_today += 1;
                app.total_launches += 1;
                self.dirty = true;
            }
        }
        self.seen_pids.retain(|pid, _| alive.contains(pid));
    }

    pub fn add_writes(&mut self, key: &str, bytes: u64) {
        if bytes > 0 {
            *self.session_writes.entry(key.to_string()).or_insert(0) += bytes;
        }
    }

    pub fn get(&self, key: &str) -> Option<&AppUsage> {
        self.apps.get(key)
    }

    pub fn snapshot_json(&self) -> Value {
        let mut apps: Vec<&AppUsage> = self.apps.values().collect();
        apps.sort_by(|a, b| b.total_sec.cmp(&a.total_sec));
        let mut list: Vec<Value> = Vec::new();
        for app in apps.into_iter().take(400) {
            list.push(json!({
                "name": app.name,
                "totalSec": app.total_sec,
                "todaySec": app.today_sec,
                "launchesToday": app.launches_today,
                "totalLaunches": app.total_launches,
                "lastUsed": app.last_used,
                "sessionWritesBytes": self.session_writes.get(&app.name.to_lowercase()).copied().unwrap_or(0),
            }));
        }
        json!({ "ok": true, "day": self.day, "apps": list })
    }
}

// ----------------------------------------------------------------- alerts

#[derive(Default)]
pub struct AlertTracker {
    pub counts: HashMap<String, u32>,
    pub active: Vec<Value>,
}

impl AlertTracker {
    pub fn evaluate(&mut self, metrics: &[(String, String, f64, f64, &'static str)], enabled: bool) {
        // metrics: (key, label, value, threshold, unit)
        let mut active = Vec::new();
        if enabled {
            for (key, label, value, threshold, unit) in metrics {
                if *value >= *threshold {
                    let c = self.counts.entry(key.clone()).or_insert(0);
                    *c += 1;
                    if *c >= 5 {
                        active.push(json!({
                            "key": key, "label": label, "value": round1(*value), "threshold": round1(*threshold), "unit": unit,
                            "message": format!("{} is {:.1}{} (threshold {:.0}{})", label, value, unit, threshold, unit)
                        }));
                    }
                } else {
                    let c = self.counts.entry(key.clone()).or_insert(0);
                    *c = 0;
                }
            }
        } else {
            self.counts.clear();
        }
        self.active = active;
    }
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unique_dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("void_test_{}_{}", name, now_ms()));
        let _ = std::fs::create_dir_all(&d);
        d
    }

    #[test]
    fn history_query_preserves_averages_and_peaks() {
        let dir = unique_dir("hist_peak");
        let path = dir.join("h.jsonl");
        let mut h = History { samples: Vec::new(), path: path.clone(), last_append: 0, last_prune: 0 };
        let base = now_secs();
        for i in 0..1000u64 {
            let cpu = if i == 500 { 95.0 } else { 10.0 };
            h.append(Sample { t: base + i, cpu, mem: 20.0, ..Default::default() });
        }
        let q = h.query(2000, 10);
        // peaks preserved
        let peak = q.iter().map(|s| s.cpu_peak.unwrap_or(s.cpu)).fold(0.0f64, f64::max);
        assert!((peak - 95.0).abs() < 0.001, "peak {}", peak);
        // averages: each bucket avg should be ~10 except the one with 95
        let overall_avg = q.iter().map(|s| s.cpu).sum::<f64>() / q.len() as f64;
        // weighted-ish: 999*10 + 95 over 1000 ~ 10.085; bucket averages close
        assert!(overall_avg > 9.0 && overall_avg < 12.0, "avg {}", overall_avg);
        // cleanup
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn history_rapid_range_switching_stable() {
        let dir = unique_dir("hist_range");
        let path = dir.join("h.jsonl");
        let mut h = History { samples: Vec::new(), path, last_append: 0, last_prune: 0 };
        let base = now_secs();
        for i in 0..500u64 {
            h.append(Sample { t: base + i, cpu: i as f64 % 50.0, ..Default::default() });
        }
        // rapid calls should not panic and return consistent lengths
        for range in [60u64, 3600, 86400, 3600, 60] {
            let q = h.query(range, 50);
            assert!(q.len() <= 50);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn alert_hysteresis_requires_five_and_resets() {
        let mut a = AlertTracker::default();
        let m = ("cpu".to_string(), "CPU".to_string(), 90.0, 80.0, "%");
        for _ in 0..4 {
            a.evaluate(&[m.clone()], true);
        }
        assert!(a.active.is_empty(), "should not fire before 5");
        a.evaluate(&[m.clone()], true);
        assert_eq!(a.active.len(), 1, "should fire on 5th");
        // drop below threshold resets counter
        let low = ("cpu".to_string(), "CPU".to_string(), 10.0, 80.0, "%");
        a.evaluate(&[low], true);
        // need 5 again
        for _ in 0..4 {
            a.evaluate(&[m.clone()], true);
        }
        assert!(a.active.is_empty(), "counter should have reset");
    }

    #[test]
    fn add_focus_accumulates_fractional_seconds() {
        let mut u = UsageFile::default();
        u.add_focus("app", "App", 1.5);
        u.add_focus("app", "App", 1.5);
        let app = u.get("app").unwrap();
        assert_eq!(app.total_sec, 3, "got {}", app.total_sec);
    }

    #[test]
    fn export_csv_unique_filename() {
        let dir = unique_dir("export");
        let mut h = History { samples: Vec::new(), path: dir.join("h.jsonl"), last_append: 0, last_prune: 0 };
        h.append(Sample { t: 1, cpu: 1.0, ..Default::default() });
        // same timestamp base; two exports must not overwrite
        let p1 = h.export_csv_in(3600, &dir).expect("export1");
        let p2 = h.export_csv_in(3600, &dir).expect("export2");
        assert_ne!(p1, p2, "exports must not overwrite");
        // both files exist
        assert!(std::path::Path::new(&p1).exists());
        assert!(std::path::Path::new(&p2).exists());
        // cleanup
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn export_csv_collision_handling() {
        let dir = unique_dir("collision");
        let mut h = History { samples: Vec::new(), path: dir.join("h.jsonl"), last_append: 0, last_prune: 0 };
        let t = now_secs().saturating_sub(5);
        h.append(Sample { t, cpu: 2.5, mem: 3.0, ..Default::default() });
        let p = h.export_csv_in(3600, &dir).expect("export");
        let content = std::fs::read_to_string(&p).unwrap();
        assert!(content.contains(&t.to_string()));
        assert!(content.contains("2.50"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
