#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod advice;
mod netinfo;
mod store;
mod telemetry;
mod util;
mod win;

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use telemetry::Inner;
use tauri::State;
use win::is_elevated;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};

type Shared = Arc<Mutex<Inner>>;

fn kill_pid(pid: u32) -> Result<(), String> {
    unsafe {
        let handle = OpenProcess(PROCESS_TERMINATE, false, pid)
            .map_err(|e| format!("Windows denied access to PID {}: {}", pid, e))?;
        let result = TerminateProcess(handle, 1).map_err(|e| format!("Could not end PID {}: {}", pid, e));
        let _ = CloseHandle(handle);
        result
    }
}

// ----------------------------------------------------------------- commands

#[tauri::command]
fn get_snapshot(state: State<'_, Shared>) -> Value {
    let mut inner = state.lock().unwrap();
    if inner.snapshot.is_null() || inner.snapshot["ts"].as_u64().unwrap_or(0) == 0 {
        inner.tick();
    }
    json!({
        "ok": true,
        "snapshot": inner.snapshot,
        "settings": inner.settings,
        "usage": inner.usage.snapshot_json(),
        "historyCount": inner.history.samples.len(),
    })
}

#[tauri::command]
fn get_history(state: State<'_, Shared>, range: u64) -> Value {
    let inner = state.lock().unwrap();
    let range = range.clamp(60, 7 * 86_400);
    let total = inner.history.samples.iter().filter(|s| s.t >= util::now_secs().saturating_sub(range)).count();
    let samples = inner.history.query(range, 360);
    let aggregated = samples.len() < total;
    json!({ "ok": true, "range": range, "samples": samples, "retentionDays": inner.settings.sample_retention_days, "aggregated": aggregated, "total": total })
}

#[tauri::command]
fn export_history(state: State<'_, Shared>, range: u64) -> Value {
    let inner = state.lock().unwrap();
    match inner.history.export_csv(range.clamp(60, 7 * 86_400)) {
        Ok(path) => json!({ "ok": true, "path": path, "message": format!("History exported to {}", path) }),
        Err(e) => json!({ "ok": false, "message": e }),
    }
}

#[tauri::command]
fn clear_history(state: State<'_, Shared>) -> Value {
    let mut inner = state.lock().unwrap();
    inner.history.samples.clear();
    inner.history.rewrite();
    json!({ "ok": true, "message": "History cleared. Settings are kept." })
}

#[tauri::command]
fn save_settings(state: State<'_, Shared>, settings: Value) -> Value {
    let mut inner = state.lock().unwrap();
    let parsed = serde_json::from_value::<store::Settings>(settings).unwrap_or_default().sanitize();
    parsed.save();
    inner.settings = parsed.clone();
    json!({ "ok": true, "settings": parsed })
}

#[tauri::command]
fn list_startup(state: State<'_, Shared>, force: Option<bool>) -> Value {
    let mut inner = state.lock().unwrap();
    let now = util::now_ms();
    if force.unwrap_or(false) || inner.startup_cache.is_none() || now.saturating_sub(inner.startup_cache.as_ref().unwrap().0) > 30_000 {
        let data = win::list_startup();
        inner.startup_cache = Some((now, data));
    }
    inner.startup_cache.as_ref().unwrap().1.clone()
}

#[tauri::command]
fn startup_action(state: State<'_, Shared>, action: String, location_id: String, name: String) -> Value {
    if action != "disable" && action != "restore" {
        return json!({ "ok": false, "code": "bad-action", "message": "Unknown startup action." });
    }
    // Validate against the live list before any change.
    let listing = win::list_startup();
    let entries = listing["entries"].as_array().cloned().unwrap_or_default();
    let Some(entry) = entries.iter().find(|e| {
        e["locationId"].as_str() == Some(location_id.as_str()) && e["name"].as_str() == Some(name.as_str())
    }) else {
        return json!({ "ok": false, "code": "stale", "message": "That startup entry changed or no longer exists. Refresh and try again.", "inventory": listing });
    };
    let enabled = entry["enabled"].as_bool().unwrap_or(true);
    if action == "disable" && !enabled {
        return json!({ "ok": false, "code": "stale", "message": "That entry is already disabled.", "inventory": listing });
    }
    if action == "restore" && enabled {
        return json!({ "ok": false, "code": "stale", "message": "That entry is already enabled.", "inventory": listing });
    }
    if entry["protected"].as_bool().unwrap_or(false) {
        return json!({ "ok": false, "code": "protected", "message": "VOID protects Windows security startup entries and will not change this one.", "inventory": listing });
    }
    let machine = entry["requiresAdmin"].as_bool().unwrap_or(false);
    let result: Result<String, String> = if machine && !is_elevated() {
        // Machine entries need administrator rights: run the same fixed action in an elevated copy of VOID.
        let args = vec![
            "--startup-cli".to_string(),
            action.clone(),
            location_id.clone(),
            name.clone(),
        ];
        match win::run_elevated(&args) {
            Ok(true) => Ok(if action == "disable" { format!("Disabled \"{}\". VOID keeps a backup you can restore.", name) } else { format!("Restored \"{}\" to startup.", name) }),
            Ok(false) => Err("Windows did not complete the elevated startup change.".to_string()),
            Err(e) => Err(e),
        }
    } else {
        win::startup_action(&action, &location_id, &name)
    };
    let after = win::list_startup();
    let changed = after["entries"].as_array().map(|list| {
        list.iter().any(|e| {
            e["locationId"].as_str() == Some(location_id.as_str())
                && e["name"].as_str() == Some(name.as_str())
                && e["enabled"].as_bool() == Some(action == "restore")
        })
    }).unwrap_or(false);
    {
        let mut inner = state.lock().unwrap();
        inner.startup_cache = Some((util::now_ms(), after.clone()));
    }
    match result {
        Ok(message) if changed => json!({ "ok": true, "message": message, "inventory": after }),
        Ok(_) => json!({ "ok": false, "code": "unverified", "message": "Windows reported success, but VOID could not confirm the new startup state. Refresh and check the list.", "inventory": after }),
        Err(e) => json!({ "ok": false, "code": "error", "message": e, "inventory": after }),
    }
}

#[tauri::command]
fn list_services(state: State<'_, Shared>, force: Option<bool>) -> Value {
    let mut inner = state.lock().unwrap();
    let now = util::now_ms();
    if force.unwrap_or(false) || inner.services_cache.is_none() || now.saturating_sub(inner.services_cache.as_ref().unwrap().0) > 45_000 {
        let data = win::list_services();
        inner.services_cache = Some((now, data));
    }
    inner.services_cache.as_ref().unwrap().1.clone()
}

#[tauri::command]
fn stop_service(state: State<'_, Shared>, name: String) -> Value {
    if advice::is_protected_service(&name) {
        return json!({ "ok": false, "message": "VOID protects core Windows and security services and will not stop this one." });
    }
    let mut first = win::stop_service(&name);
    if let Err(e) = &first {
        let lower = e.to_lowercase();
        if !is_elevated() && (lower.contains("access") || lower.contains("denied") || lower.contains("0x80070005")) {
            let args = vec!["--service-cli".to_string(), "stop".to_string(), name.clone()];
            match win::run_elevated(&args) {
                Ok(true) => first = Ok(format!("Stop requested for service \"{}\" with administrator rights.", name)),
                Ok(false) => first = Err(format!("Windows refused the stop request for \"{}\".", name)),
                Err(err) => first = Err(err),
            }
        }
    }
    {
        let mut inner = state.lock().unwrap();
        inner.services_cache = None;
    }
    match first {
        Ok(message) => json!({ "ok": true, "message": message }),
        Err(message) => json!({ "ok": false, "message": message }),
    }
}

#[tauri::command]
fn list_apps(state: State<'_, Shared>, force: Option<bool>) -> Value {
    let mut inner = state.lock().unwrap();
    let now = util::now_ms();
    if force.unwrap_or(false) || inner.apps_cache.is_none() || now.saturating_sub(inner.apps_cache.as_ref().unwrap().0) > 60_000 {
        let data = win::list_apps();
        inner.apps_cache = Some((now, data));
    }
    inner.apps_cache.as_ref().unwrap().1.clone()
}

#[tauri::command]
fn uninstall_app(state: State<'_, Shared>, id: String) -> Value {
    let result = win::uninstall_app(&id);
    {
        let mut inner = state.lock().unwrap();
        inner.apps_cache = None;
    }
    match result {
        Ok(message) => json!({ "ok": true, "message": message }),
        Err(message) => json!({ "ok": false, "message": message }),
    }
}

#[tauri::command]
fn end_process(state: State<'_, Shared>, pid: u32, name: Option<String>, start_time: Option<u64>, tree: Option<bool>) -> Value {
    let inner = state.lock().unwrap();
    end_process_core(&inner, pid, name, start_time, tree)
}

fn end_process_core(inner: &Inner, pid: u32, name: Option<String>, start_time: Option<u64>, tree: Option<bool>) -> Value {
    let snapshot = inner.snapshot.clone();
    let Some(rows) = snapshot["processes"].as_array() else {
        return json!({ "ok": false, "message": "The process list is not ready yet." });
    };
    let Some(target) = rows.iter().find(|p| p["pid"].as_u64() == Some(pid as u64)) else {
        return json!({ "ok": false, "message": format!("PID {} is no longer running.", pid) });
    };
    if target["protected"].as_bool().unwrap_or(false) || pid <= 4 || pid == std::process::id() {
        return json!({ "ok": false, "message": format!("\"{}\" is a protected process. VOID will not end it.", target["name"].as_str().unwrap_or("This process")) });
    }
    if let Some(expected) = name {
        if expected != target["name"].as_str().unwrap_or("") {
            return json!({ "ok": false, "message": "That PID now belongs to a different process. VOID did not end it." });
        }
    }
    if let Some(expected) = start_time {
        if target["startTime"].as_u64() != Some(expected) {
            return json!({ "ok": false, "message": "The process restarted since you inspected it. VOID did not end it." });
        }
    }
    let target_name = target["name"].as_str().unwrap_or("").to_string();

    // Build descendants from the current parent map for end-process-tree.
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for p in rows {
        if let (Some(pp), Some(cp)) = (p["ppid"].as_u64(), p["pid"].as_u64()) {
            children.entry(pp as u32).or_default().push(cp as u32);
        }
    }
    let protected_set: HashSet<u32> = rows
        .iter()
        .filter(|p| p["protected"].as_bool().unwrap_or(false))
        .filter_map(|p| p["pid"].as_u64().map(|v| v as u32))
        .collect();

    let want_tree = tree.unwrap_or(false);
    let mut order: Vec<u32> = Vec::new();
    if want_tree {
        let mut stack = vec![pid];
        let mut seen = HashSet::new();
        while let Some(cur) = stack.pop() {
            if !seen.insert(cur) {
                continue;
            }
            order.push(cur);
            if let Some(kids) = children.get(&cur) {
                for kid in kids {
                    stack.push(*kid);
                }
            }
        }
        order.retain(|p| *p == pid || !protected_set.contains(p));
    } else {
        order.push(pid);
    }

    let mut ended = 0u32;
    let mut failures: Vec<String> = Vec::new();
    // Children first, target last.
    for &p in order.iter().rev() {
        match kill_pid(p) {
            Ok(_) => ended += 1,
            Err(e) => failures.push(e),
        }
    }
    let extra = if want_tree && ended > 1 { format!(" ({} processes in the tree)", ended) } else { String::new() };
    if ended > 0 && order.contains(&pid) && failures.iter().any(|f| f.contains(&format!("PID {}", pid))) {
        json!({ "ok": false, "message": format!("Windows denied access to \"{}\". Try running VOID as administrator.", target_name) })
    } else if ended > 0 {
        json!({ "ok": true, "message": format!("Ended \"{}\"{}", target_name, extra), "ended": ended })
    } else {
        json!({ "ok": false, "message": failures.first().cloned().unwrap_or_else(|| "Windows did not end the process.".to_string()) })
    }
}

#[tauri::command]
fn get_connections() -> Value {
    netinfo::connections()
}

#[tauri::command]
fn list_vpns() -> Value {
    win::list_vpns()
}

#[tauri::command]
fn vpn_action(action: String, name: String) -> Value {
    match win::vpn_action(&action, &name) {
        Ok(message) => json!({ "ok": true, "message": message }),
        Err(message) => json!({ "ok": false, "message": message }),
    }
}

fn startup_enabled_map(listing: &Value) -> HashSet<String> {
    let mut set = HashSet::new();
    if let Some(rows) = listing["entries"].as_array() {
        for row in rows {
            if row["enabled"].as_bool().unwrap_or(false) {
                let hay = format!("{} {}", row["name"].as_str().unwrap_or(""), row["command"].as_str().unwrap_or("")).to_lowercase();
                set.insert(hay);
            }
        }
    }
    set
}

#[tauri::command]
fn get_flags(state: State<'_, Shared>) -> Value {
    // Make sure the cached lists exist, then compute bloat and security flags without syscalls.
    let (apps, startup) = {
        let mut inner = state.lock().unwrap();
        let now = util::now_ms();
        if inner.apps_cache.is_none() || now.saturating_sub(inner.apps_cache.as_ref().unwrap().0) > 60_000 {
            inner.apps_cache = Some((now, win::list_apps()));
        }
        if inner.startup_cache.is_none() || now.saturating_sub(inner.startup_cache.as_ref().unwrap().0) > 30_000 {
            inner.startup_cache = Some((now, win::list_startup()));
        }
        (inner.apps_cache.as_ref().unwrap().1.clone(), inner.startup_cache.as_ref().unwrap().1.clone())
    };
    let inner = state.lock().unwrap();
    let usage = &inner.usage;
    let snapshot = &inner.snapshot;
    let startup_hay = startup_enabled_map(&startup);

    // Memory and CPU totals per executable name from the latest snapshot.
    let mut mem_by_name: HashMap<String, u64> = HashMap::new();
    let mut cpu_by_name: HashMap<String, f64> = HashMap::new();
    let mut running: HashSet<String> = HashSet::new();
    let mut mem_by_pid: HashMap<u32, u64> = HashMap::new();
    if let Some(rows) = snapshot["processes"].as_array() {
        for row in rows {
            let nm = row["name"].as_str().unwrap_or("").to_lowercase();
            if nm.is_empty() {
                continue;
            }
            running.insert(nm.clone());
            *mem_by_name.entry(nm.clone()).or_insert(0) += row["mem"].as_u64().unwrap_or(0);
            *cpu_by_name.entry(nm).or_insert(0.0) += row["cpu"].as_f64().unwrap_or(0.0);
            mem_by_pid.insert(row["pid"].as_u64().unwrap_or(0) as u32, row["mem"].as_u64().unwrap_or(0));
        }
    }

    let mut bloat: Vec<Value> = Vec::new();
    let mut seen_names: HashSet<String> = HashSet::new();
    let mut consider = |kind: &str, name: &str, key_name: &str, verdict: &Value, mem: u64, startup_on: bool, running_now: bool, extra_reasons: Vec<String>| {
        let verdict_str = verdict["verdict"].as_str().unwrap_or("unknown");
        let label = verdict["label"].as_str().unwrap_or("Unknown");
        let is_optional = verdict_str == "optional";
        let is_third_party_unknown = verdict_str == "unknown" && !advice::is_windows_path(key_name);
        if !is_optional && !(is_third_party_unknown && startup_on) {
            return;
        }
        let today = usage.get(key_name).map(|u| u.today_sec).unwrap_or(0);
        let total = usage.get(key_name).map(|u| u.total_sec).unwrap_or(0);
        let launches = usage.get(key_name).map(|u| u.total_launches).unwrap_or(0);
        let mut score = 0i32;
        let mut reasons: Vec<String> = Vec::new();
        if startup_on {
            score += 2;
            reasons.push("Starts automatically with Windows".to_string());
        }
        if today < 60 {
            score += 2;
            reasons.push(if total == 0 { "VOID has not seen you use it".to_string() } else { "Not used today".to_string() });
        } else if today < 300 {
            score += 1;
            reasons.push(format!("Used only about {} min today", today / 60));
        }
        if launches <= 1 && total < 600 && today < 60 {
            score += 1;
        }
        if mem >= 100 * 1_048_576 {
            score += 2;
            reasons.push(format!("Holds {:.0} MB of memory", mem as f64 / 1_048_576.0));
        } else if mem >= 40 * 1_048_576 {
            score += 1;
            reasons.push(format!("Holds {:.0} MB of memory", mem as f64 / 1_048_576.0));
        }
        if running_now {
            reasons.push("Running now".to_string());
        } else {
            reasons.push("Not running now".to_string());
        }
        reasons.extend(extra_reasons);
        let threshold = if is_optional { 3 } else { 4 };
        if score < threshold {
            return;
        }
        let dedupe = format!("{}|{}", kind, name.to_lowercase());
        if !seen_names.insert(dedupe) {
            return;
        }
        bloat.push(json!({
            "kind": kind, "name": name, "key": key_name, "score": score,
            "verdict": verdict_str, "label": label, "mem": mem, "todaySec": today, "totalSec": total,
            "launches": launches, "startup": startup_on, "running": running_now,
            "reasons": reasons, "reason": verdict["reason"], "advice": verdict["advice"],
        }));
    };

    if let Some(rows) = apps["apps"].as_array() {
        for app in rows {
            let name = app["name"].as_str().unwrap_or("");
            let key = name.to_lowercase();
            let hay = format!("{} {}", key, app["publisher"].as_str().unwrap_or("").to_lowercase());
            let exe_key = format!("{}.exe", key.replace(' ', ""));
            let startup_on = startup_hay.iter().any(|s| s.contains(&key) || s.contains(&exe_key));
            let mem = mem_by_name.get(&exe_key).copied().unwrap_or(0);
            let size = app["sizeBytes"].as_u64().unwrap_or(0);
            let mut extra = Vec::new();
            if size >= 500 * 1_048_576 {
                extra.push(format!("Installed size about {:.1} GB", size as f64 / 1_073_741_824.0));
            }
            let verdict = &app["verdict"];
            if !app["systemComponent"].as_bool().unwrap_or(false) || verdict["verdict"].as_str() == Some("optional") {
                consider("app", name, &key, verdict, mem.max(0), startup_on, running.contains(&exe_key), extra);
            }
            let _ = hay;
        }
    }
    if let Some(rows) = snapshot["processes"].as_array() {
        for row in rows {
            let name = row["name"].as_str().unwrap_or("");
            let key = name.to_lowercase();
            if row["isSystem"].as_bool().unwrap_or(false) {
                continue;
            }
            let verdict = &row["verdict"];
            let startup_on = startup_hay.iter().any(|s| s.contains(&key));
            let mem = row["mem"].as_u64().unwrap_or(0);
            if verdict["verdict"].as_str() == Some("optional") || startup_on {
                consider("process", name, &key, verdict, mem, startup_on, true, Vec::new());
            }
        }
    }
    bloat.sort_by(|a, b| b["score"].as_i64().unwrap_or(0).cmp(&a["score"].as_i64().unwrap_or(0)));

    let malware: Vec<Value> = snapshot["flagged"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|p| {
            json!({
                "pid": p["pid"], "name": p["name"], "exe": p["exe"], "user": p["user"], "cpu": p["cpu"], "mem": p["mem"],
                "severity": p["severity"], "indicators": p["flags"], "sig": p["sig"], "protected": p["protected"],
                "verdict": p["verdict"], "startTime": p["startTime"],
            })
        })
        .collect();

    let _ = mem_by_pid;
    json!({
        "ok": true,
        "bloat": bloat, "malware": malware,
        "usage": usage.snapshot_json(),
        "note": "Bloat flags are suggestions from your own usage history, memory use, and startup state. Security flags are heuristic signs, not an antivirus scan. VOID never deletes or ends anything on its own.",
    })
}

// ----------------------------------------------------------------- entry

fn run_cli(args: &[String]) -> Option<i32> {
    if args.len() >= 5 && args[1] == "--startup-cli" {
        let result = win::startup_action(&args[2], &args[3], &args[4]);
        return Some(if result.is_ok() { 0 } else { 1 });
    }
    if args.len() >= 4 && args[1] == "--service-cli" && args[2] == "stop" {
        let result = win::stop_service(&args[3]);
        return Some(if result.is_ok() { 0 } else { 1 });
    }
    if args.iter().any(|a| a == "--selftest") {
        return Some(self_test());
    }
    None
}

fn self_test() -> i32 {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    let mut inner = Inner::new();
    for _ in 0..3 {
        inner.tick();
        thread::sleep(Duration::from_millis(700));
    }
    let s = inner.snapshot.clone();
    let procs = s["processes"].as_array().cloned().unwrap_or_default();
    let p0 = procs.first().cloned().unwrap_or(Value::Null);
    println!("[selftest] cpu={} mem={} procs={} adapters={} gpus={} temps={} diskActive={} flagged={}",
        s["cpu"]["usage"], s["memory"]["percent"], procs.len(),
        s["net"]["adapters"].as_array().map(|a| a.len()).unwrap_or(0), s["gpus"].as_array().map(|a| a.len()).unwrap_or(0),
        s["temps"]["components"].as_array().map(|a| a.len()).unwrap_or(0), s["disk"]["active"], s["flagged"].as_array().map(|a| a.len()).unwrap_or(0));
    println!("[selftest] sample process: name={} cpu={} mem={} user={} sig={} verdict={} exe={}",
        p0["name"], p0["cpu"], p0["mem"], p0["user"], p0["sig"], p0["verdict"]["label"], p0["exe"]);
    println!("[selftest] baseline systemCpu={} systemMem={} appMem={}", s["baseline"]["systemCpu"], s["baseline"]["systemMem"], s["baseline"]["appMem"]);
    let adapter_names: Vec<String> = s["net"]["adapters"].as_array().map(|a| a.iter().map(|x| format!("{} [{}]", x["name"].as_str().unwrap_or(""), x["mac"].as_str().unwrap_or(""))).collect()).unwrap_or_default();
    println!("[selftest] adapters: {:?}", adapter_names);
    if let Some(rows) = s["flagged"].as_array() {
        for f in rows {
            println!("[selftest] flagged: {} sev={} ind={}", f["name"], f["severity"], f["flags"]);
        }
    }

    // Guard: VOID must refuse to end itself.
    let guard = end_process_core(&inner, std::process::id(), None, None, Some(false));
    println!("[selftest] guard self: ok={} message={}", guard["ok"], guard["message"]);

    // Real end-task test on a short-lived ping process.
    let child = Command::new("ping.exe").args(["-n", "40", "127.0.0.1"]).creation_flags(0x0800_0000).spawn();
    match child {
        Ok(mut c) => {
            let target_pid = c.id();
            thread::sleep(Duration::from_millis(900));
            inner.tick();
            let res = end_process_core(&inner, target_pid, Some("PING.EXE".to_string()), None, Some(false));
            let status = c.try_wait();
            thread::sleep(Duration::from_millis(300));
            inner.tick();
            let still = inner.snapshot["processes"].as_array().map(|a| a.iter().any(|p| p["pid"].as_u64() == Some(target_pid as u64))).unwrap_or(false);
            println!("[selftest] end task pid={}: ok={} message={} exited={} stillListed={}", target_pid, res["ok"], res["message"], status.map(|r| r.is_some()).unwrap_or(false), still);
            if still { let _ = c.kill(); }
        }
        Err(e) => println!("[selftest] end task: could not spawn test process: {}", e),
    }

    let startup = win::list_startup();
    let apps = win::list_apps();
    let services = win::list_services();
    let conns = netinfo::connections();
    let vpns = win::list_vpns();
    let usage = inner.usage.snapshot_json();
    println!("[selftest] startup entries={} enabled={}", startup["entries"].as_array().map(|a| a.len()).unwrap_or(0), startup["entries"].as_array().map(|a| a.iter().filter(|e| e["enabled"] == true).count()).unwrap_or(0));
    println!("[selftest] apps={} services={} connections={} vpns={} trackedApps={}",
        apps["apps"].as_array().map(|a| a.len()).unwrap_or(0), services["services"].as_array().map(|a| a.len()).unwrap_or(0),
        conns["connections"].as_array().map(|a| a.len()).unwrap_or(0), vpns["entries"].as_array().map(|a| a.len()).unwrap_or(0),
        usage["apps"].as_array().map(|a| a.len()).unwrap_or(0));
    let conn0 = conns["connections"].as_array().and_then(|a| a.first()).cloned().unwrap_or(Value::Null);
    println!("[selftest] sample connection: proto={} remote={} mac={} proc={} state={}", conn0["protocol"], conn0["remoteAddress"], conn0["remoteMac"], conn0["processName"], conn0["state"]);
    let first_app = apps["apps"].as_array().and_then(|a| a.iter().find(|x| x["verdict"]["verdict"] == "optional")).cloned().unwrap_or(Value::Null);
    println!("[selftest] sample app: name={} verdict={} uninstall={}", first_app["name"], first_app["verdict"]["label"], first_app["uninstall"].as_str().map(|u| !u.is_empty()).unwrap_or(false));
    0
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(code) = run_cli(&args) {
        std::process::exit(code);
    }

    // sysinfo's component reader initializes COM on this thread. Pin the main thread to a
    // single-threaded apartment first so Tao's window creation later succeeds.
    unsafe {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    }

    let shared: Shared = Arc::new(Mutex::new(Inner::new()));
    {
        let sampler_state = shared.clone();
        thread::spawn(move || loop {
            {
                let mut guard = match sampler_state.lock() {
                    Ok(g) => g,
                    Err(poisoned) => poisoned.into_inner(),
                };
                guard.tick();
            }
            thread::sleep(Duration::from_millis(1000));
        });
    }

    tauri::Builder::default()
        .manage(shared)
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            get_history,
            export_history,
            clear_history,
            save_settings,
            list_startup,
            startup_action,
            list_services,
            stop_service,
            list_apps,
            uninstall_app,
            end_process,
            get_connections,
            list_vpns,
            vpn_action,
            get_flags,
        ])
        .run(tauri::generate_context!())
        .expect("VOID failed to start");
}
