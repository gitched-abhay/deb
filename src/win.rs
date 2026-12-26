use crate::util::*;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::ptr;
use winreg::enums::*;
use winreg::{RegKey, RegValue, HKEY};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND};
use windows::Win32::NetworkManagement::Rras::{RasEnumEntriesW, RASENTRYNAMEW};
use windows::Win32::Security::WinTrust::{
    WinVerifyTrust, WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA,
    WINTRUST_FILE_INFO, WTD_CACHE_ONLY_URL_RETRIEVAL, WTD_CHOICE_FILE, WTD_REVOKE_NONE,
    WTD_STATEACTION_CLOSE, WTD_STATEACTION_VERIFY, WTD_UI_NONE,
};
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
    PdhGetFormattedCounterValue, PdhOpenQueryW, PDH_FMT_COUNTERVALUE, PDH_FMT_COUNTERVALUE_ITEM_W,
    PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY,
};
use windows::Win32::System::Services::{
    CloseServiceHandle, ControlService, EnumServicesStatusExW, OpenSCManagerW, OpenServiceW,
    QueryServiceConfigW, ENUM_SERVICE_STATUS_PROCESSW, QUERY_SERVICE_CONFIGW, SC_ENUM_PROCESS_INFO,
    SC_MANAGER_CONNECT, SC_MANAGER_ENUMERATE_SERVICE, SERVICE_CONTROL_STOP, SERVICE_QUERY_CONFIG,
    SERVICE_STATE_ALL, SERVICE_STATUS, SERVICE_WIN32,
};
use windows::Win32::System::Threading::{
    GetCurrentProcess, GetExitCodeProcess, OpenProcessToken, WaitForSingleObject, INFINITE,
};
use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// ----------------------------------------------------------------- elevation

pub fn is_elevated() -> bool {
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION::default();
        let mut len = 0u32;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            Some(&mut elevation as *mut _ as *mut core::ffi::c_void),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut len,
        )
        .is_ok();
        let _ = CloseHandle(token);
        ok && elevation.TokenIsElevated != 0
    }
}

/// Start a copy of VOID with administrator rights and wait for it to exit.
pub fn run_elevated(args: &[String]) -> Result<bool, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_w = wide(&exe.to_string_lossy());
    let verb_w = wide("runas");
    let params_w = wide(&args.join(" "));
    unsafe {
        let mut info = SHELLEXECUTEINFOW::default();
        info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
        info.fMask = SEE_MASK_NOCLOSEPROCESS;
        info.lpVerb = PCWSTR(verb_w.as_ptr());
        info.lpFile = PCWSTR(exe_w.as_ptr());
        info.lpParameters = PCWSTR(params_w.as_ptr());
        info.nShow = SW_SHOWNORMAL.0;
        ShellExecuteExW(&mut info).map_err(|e| format!("Administrator prompt failed: {}", e))?;
        if info.hProcess.0.is_null() {
            return Err("Administrator process did not start.".to_string());
        }
        WaitForSingleObject(info.hProcess, INFINITE);
        let mut code = 0u32;
        let _ = GetExitCodeProcess(info.hProcess, &mut code);
        let _ = CloseHandle(info.hProcess);
        Ok(code == 0)
    }
}

// ----------------------------------------------------------------- signature

static SIG_CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, &'static str>>> = std::sync::OnceLock::new();

/// WinVerifyTrust is slow on cold files, so results are cached per executable path.
pub fn signature_status(path: &str) -> &'static str {
    if path.is_empty() {
        return "unknown";
    }
    let cache = SIG_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some(found) = guard.get(path) {
            return *found;
        }
    }
    let result = verify_signature(path);
    if let Ok(mut guard) = cache.lock() {
        if guard.len() < 4000 {
            guard.insert(path.to_string(), result);
        }
    }
    result
}

fn verify_signature(path: &str) -> &'static str {
    let wpath = wide(path);
    unsafe {
        let mut file_info = WINTRUST_FILE_INFO::default();
        file_info.cbStruct = std::mem::size_of::<WINTRUST_FILE_INFO>() as u32;
        file_info.pcwszFilePath = PCWSTR(wpath.as_ptr());
        let mut data = WINTRUST_DATA::default();
        data.cbStruct = std::mem::size_of::<WINTRUST_DATA>() as u32;
        data.dwUIChoice = WTD_UI_NONE;
        data.fdwRevocationChecks = WTD_REVOKE_NONE;
        data.dwUnionChoice = WTD_CHOICE_FILE;
        data.Anonymous.pFile = &mut file_info;
        data.dwStateAction = WTD_STATEACTION_VERIFY;
        data.dwProvFlags = WTD_CACHE_ONLY_URL_RETRIEVAL;
        let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
        let result = WinVerifyTrust(
            HWND(ptr::null_mut()),
            &mut action,
            &mut data as *mut _ as *mut core::ffi::c_void,
        );
        data.dwStateAction = WTD_STATEACTION_CLOSE;
        let _ = WinVerifyTrust(
            HWND(ptr::null_mut()),
            &mut action,
            &mut data as *mut _ as *mut core::ffi::c_void,
        );
        if result == 0 {
            "valid"
        } else {
            "unsigned"
        }
    }
}

// ----------------------------------------------------------------- PDH disk

pub struct DiskBusy {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
    ok: bool,
}

impl DiskBusy {
    pub fn new() -> Self {
        unsafe {
            let mut query = PDH_HQUERY::default();
            let mut counter = PDH_HCOUNTER::default();
            let mut ok = false;
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) == 0 {
                let path = wide("\\PhysicalDisk(_Total)\\% Disk Time");
                if PdhAddEnglishCounterW(query, PCWSTR(path.as_ptr()), 0, &mut counter) == 0 {
                    // Prime the rate counter so the very first sample has a baseline.
                    let _ = PdhCollectQueryData(query);
                    ok = true;
                }
            }
            DiskBusy { query, counter, ok }
        }
    }

    pub fn sample(&mut self) -> Option<f64> {
        if !self.ok {
            return None;
        }
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return None;
            }
            let mut val = PDH_FMT_COUNTERVALUE::default();
            // PDH_FMT_DOUBLE = 0x00000200
            if PdhGetFormattedCounterValue(self.counter, windows::Win32::System::Performance::PDH_FMT(512), None, &mut val) != 0 {
                return None;
            }
            if val.CStatus != 0 {
                return None;
            }
            let v = val.Anonymous.doubleValue;
            if v.is_finite() {
                Some((v / 100.0 * 100.0).clamp(0.0, 100.0))
            } else {
                None
            }
        }
    }
}

unsafe impl Send for DiskBusy {}

impl Drop for DiskBusy {
    fn drop(&mut self) {
        unsafe {
            if self.ok {
                let _ = PdhCloseQuery(self.query);
            }
        }
    }
}

// ----------------------------------------------------------------- GPU

struct GpuAdapter {
    high: i32,
    low: u32,
    name: String,
    vendor: String,
    mem_total: u64,
    shared_total: u64,
}

/// GPU load from Windows GPU Engine counters.
/// Windows exposes one counter per process and engine type (3d, copy, video decode...).
/// The load of an adapter is the busiest engine type after adding all processes for it
/// (the same rule Task Manager uses), never the sum of every engine.
/// VRAM in use comes from the GPU Adapter Memory counter (dedicated bytes).
pub struct GpuMonitor {
    query: PDH_HQUERY,
    engine: PDH_HCOUNTER,
    mem: PDH_HCOUNTER,
    mem_shared: PDH_HCOUNTER,
    have_engine: bool,
    have_mem: bool,
    have_mem_shared: bool,
    adapters: Vec<GpuAdapter>,
    adapters_at: u64,
}

unsafe impl Send for GpuMonitor {}

fn vendor_name(id: u32) -> &'static str {
    match id {
        0x8086 => "Intel",
        0x10DE => "NVIDIA",
        0x1002 | 0x1022 => "AMD",
        0x1414 => "Microsoft",
        _ => "",
    }
}

/// Pull the LUID out of a PDH instance name like
/// `pid_1234_luid_0x00000000_0x000117cc_phys_0_eng_0_engtype_3d`.
fn luid_from_name(name: &str) -> Option<(i32, u32)> {
    let pos = name.find("luid_0x")?;
    let rest = &name[pos + 7..];
    let mut parts = rest.split('_');
    let high = u32::from_str_radix(parts.next()?, 16).ok()?;
    let low = u32::from_str_radix(parts.next()?.strip_prefix("0x")?, 16).ok()?;
    Some((high as i32, low))
}

fn engine_type(name: &str) -> &str {
    match name.find("engtype_") {
        Some(p) => &name[p + 8..],
        None => "",
    }
}

fn pid_from_name(name: &str) -> Option<u32> {
    let pos = name.find("pid_")?;
    let rest = &name[pos + 4..];
    let num: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    num.parse().ok()
}

unsafe fn counter_array(counter: PDH_HCOUNTER) -> Vec<(String, f64)> {
    let mut out = Vec::new();
    let mut size = 0u32;
    let mut count = 0u32;
    // The first call only reports the buffer size (it returns PDH_MORE_DATA).
    let _ = PdhGetFormattedCounterArrayW(counter, PDH_FMT_DOUBLE, &mut size, &mut count, None);
    if size == 0 {
        return out;
    }
    let mut buf = vec![0u8; size as usize];
    if PdhGetFormattedCounterArrayW(
        counter,
        PDH_FMT_DOUBLE,
        &mut size,
        &mut count,
        Some(buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W),
    ) != 0
        || count == 0
    {
        return out;
    }
    let items = std::slice::from_raw_parts(
        buf.as_ptr() as *const PDH_FMT_COUNTERVALUE_ITEM_W,
        count as usize,
    );
    for item in items {
        let name = item.szName.to_string().unwrap_or_default();
        let value = item.FmtValue.Anonymous.doubleValue;
        if value.is_finite() {
            out.push((name, value));
        }
    }
    out
}

impl GpuMonitor {
    pub fn new() -> Self {
        let mut query = PDH_HQUERY::default();
        let mut engine = PDH_HCOUNTER::default();
        let mut mem = PDH_HCOUNTER::default();
        let mut mem_shared = PDH_HCOUNTER::default();
        let mut have_engine = false;
        let mut have_mem = false;
        let mut have_mem_shared = false;
        unsafe {
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) == 0 {
                let p1 = wide("\\GPU Engine(*)\\Utilization Percentage");
                have_engine = PdhAddEnglishCounterW(query, PCWSTR(p1.as_ptr()), 0, &mut engine) == 0;
                let p2 = wide("\\GPU Adapter Memory(*)\\Dedicated Usage");
                have_mem = PdhAddEnglishCounterW(query, PCWSTR(p2.as_ptr()), 0, &mut mem) == 0;
                let p3 = wide("\\GPU Adapter Memory(*)\\Shared Usage");
                have_mem_shared = PdhAddEnglishCounterW(query, PCWSTR(p3.as_ptr()), 0, &mut mem_shared) == 0;
                // Prime the rate counters so the first real sample has a baseline.
                let _ = PdhCollectQueryData(query);
            }
        }
        let mut monitor = GpuMonitor {
            query, engine, mem, mem_shared, have_engine, have_mem, have_mem_shared,
            adapters: Vec::new(), adapters_at: 0,
        };
        monitor.refresh_adapters();
        monitor
    }

    fn refresh_adapters(&mut self) {
        let mut list: Vec<GpuAdapter> = Vec::new();
        unsafe {
            if let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() {
                let mut index = 0u32;
                while let Ok(adapter) = factory.EnumAdapters1(index) {
                    index += 1;
                    let Ok(desc) = adapter.GetDesc1() else { continue };
                    if desc.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
                        continue;
                    }
                    let end = desc.Description.iter().position(|&c| c == 0).unwrap_or(desc.Description.len());
                    let name = String::from_utf16_lossy(&desc.Description[..end]).trim().to_string();
                    if name.is_empty() {
                        continue;
                    }
                    list.push(GpuAdapter {
                        high: desc.AdapterLuid.HighPart,
                        low: desc.AdapterLuid.LowPart,
                        name,
                        vendor: vendor_name(desc.VendorId).to_string(),
                        mem_total: desc.DedicatedVideoMemory as u64,
                        shared_total: desc.SharedSystemMemory as u64,
                    });
                }
            }
        }
        self.adapters = list;
        self.adapters_at = now_ms();
    }

    pub fn sample(&mut self) -> Vec<Value> {
        if now_ms().saturating_sub(self.adapters_at) > 15_000 {
            self.refresh_adapters();
        }
        // per adapter: engine type -> total utilization across processes
        let mut engines: HashMap<(i32, u32), HashMap<String, f64>> = HashMap::new();
        // per adapter, per pid: engine type -> utilization
        let mut proc_engines: HashMap<(i32, u32), HashMap<u32, HashMap<String, f64>>> = HashMap::new();
        let mut memory: HashMap<(i32, u32), f64> = HashMap::new();
        let mut memory_shared: HashMap<(i32, u32), f64> = HashMap::new();
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return Vec::new();
            }
            if self.have_engine {
                for (name, value) in counter_array(self.engine) {
                    if let Some(luid) = luid_from_name(&name) {
                        let et = engine_type(&name).to_string();
                        let v = value.max(0.0);
                        let slot = engines.entry(luid).or_default();
                        *slot.entry(et.clone()).or_insert(0.0) += v;
                        if let Some(pid) = pid_from_name(&name) {
                            let proc_slot = proc_engines.entry(luid).or_default();
                            let eng_slot = proc_slot.entry(pid).or_default();
                            *eng_slot.entry(et).or_insert(0.0) += v;
                        }
                    }
                }
            }
            if self.have_mem {
                for (name, value) in counter_array(self.mem) {
                    if let Some(luid) = luid_from_name(&name) {
                        *memory.entry(luid).or_insert(0.0) += value.max(0.0);
                    }
                }
            }
            if self.have_mem_shared {
                for (name, value) in counter_array(self.mem_shared) {
                    if let Some(luid) = luid_from_name(&name) {
                        *memory_shared.entry(luid).or_insert(0.0) += value.max(0.0);
                    }
                }
            }
        }
        let mut out: Vec<Value> = Vec::new();
        for adapter in &self.adapters {
            let key = (adapter.high, adapter.low);
            let eng_map = engines.get(&key);
            let usage = eng_map.map(|list| {
                let peak = list.values().cloned().fold(0.0f64, f64::max);
                (peak.clamp(0.0, 100.0) * 10.0).round() / 10.0
            });
            let have_engine = self.have_engine && eng_map.is_some();
            let engines_json = if have_engine {
                let mut obj = serde_json::Map::new();
                if let Some(m) = eng_map {
                    for (k, v) in m {
                        obj.insert(k.clone(), json!((v.clamp(0.0, 100.0) * 10.0).round() / 10.0));
                    }
                }
                // ensure all standard keys exist
                for k in ["3d", "compute", "copy", "video encode", "video decode"] {
                    if !obj.contains_key(k) { obj.insert(k.to_string(), json!(0.0)); }
                }
                Value::Object(obj)
            } else {
                Value::Null
            };
            let mem_used = memory.get(&key).map(|bytes| bytes.round() as u64);
            let shared_used = memory_shared.get(&key).map(|bytes| bytes.round() as u64);
            // per-process
            let mut proc_list: Vec<Value> = Vec::new();
            if let Some(pmap) = proc_engines.get(&key) {
                for (pid, emap) in pmap {
                    let total: f64 = emap.values().cloned().sum();
                    let dominant = emap.iter().max_by(|a, b| a.1.partial_cmp(b.1).unwrap_or(std::cmp::Ordering::Equal)).map(|(k, _)| k.clone()).unwrap_or_default();
                    proc_list.push(json!({
                        "pid": pid,
                        "usage": (total.clamp(0.0, 100.0) * 10.0).round() / 10.0,
                        "engine": dominant,
                        "engines": emap,
                    }));
                }
            }
            out.push(json!({
                "id": format!("{}:{}", adapter.high, adapter.low),
                "name": adapter.name, "vendor": adapter.vendor,
                "usage": if have_engine { json!(usage) } else { Value::Null },
                "haveEngine": have_engine,
                "memTotal": adapter.mem_total,
                "memUsed": if self.have_mem { json!(mem_used) } else { Value::Null },
                "haveMem": self.have_mem,
                "sharedTotal": adapter.shared_total,
                "sharedUsed": if self.have_mem_shared { json!(shared_used) } else { Value::Null },
                "haveShared": self.have_mem_shared,
                "engines": engines_json,
                "processes": proc_list,
                "temperature": Value::Null,
            }));
        }
        out
    }
}

impl Drop for GpuMonitor {
    fn drop(&mut self) {
        unsafe {
            let _ = PdhCloseQuery(self.query);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pid_from_name_parses() {
        assert_eq!(pid_from_name("pid_1234_luid_0x0_0x1_engtype_3d"), Some(1234));
        assert_eq!(pid_from_name("no pid here"), None);
    }
    #[test]
    fn luid_from_name_parses() {
        assert_eq!(luid_from_name("pid_1_luid_0x00000000_0x000117cc_phys_0_eng_0_engtype_3d"), Some((0, 0x000117cc)));
    }
    #[test]
    fn engine_type_missing_returns_empty() {
        assert_eq!(engine_type("no engtype here"), "");
    }
    #[test]
    fn engine_type_extracts() {
        assert_eq!(engine_type("pid_1_luid_0x0_0x1_phys_0_eng_0_engtype_3d"), "3d");
    }
}

// ----------------------------------------------------------------- startup

struct StartupLocation {
    id: &'static str,
    label: &'static str,
    hive: &'static str,
    path: &'static str,
    wow: u32,
    machine: bool,
}

const STARTUP_LOCATIONS: &[StartupLocation] = &[
    StartupLocation { id: "hkcu-run", label: "Current user (Run)", hive: "hkcu", path: "Software\\Microsoft\\Windows\\CurrentVersion\\Run", wow: 0, machine: false },
    StartupLocation { id: "hkcu-runonce", label: "Current user (RunOnce)", hive: "hkcu", path: "Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce", wow: 0, machine: false },
    StartupLocation { id: "hklm-run-64", label: "All users (Run, 64-bit)", hive: "hklm", path: "Software\\Microsoft\\Windows\\CurrentVersion\\Run", wow: KEY_WOW64_64KEY, machine: true },
    StartupLocation { id: "hklm-runonce-64", label: "All users (RunOnce, 64-bit)", hive: "hklm", path: "Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce", wow: KEY_WOW64_64KEY, machine: true },
    StartupLocation { id: "hklm-run-32", label: "All users (Run, 32-bit)", hive: "hklm", path: "Software\\Microsoft\\Windows\\CurrentVersion\\Run", wow: KEY_WOW64_32KEY, machine: true },
    StartupLocation { id: "hklm-runonce-32", label: "All users (RunOnce, 32-bit)", hive: "hklm", path: "Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce", wow: KEY_WOW64_32KEY, machine: true },
];

const BACKUP_ROOT: &str = "Software\\VOID\\StartupBackup";

fn find_location(id: &str) -> Option<&'static StartupLocation> {
    STARTUP_LOCATIONS.iter().find(|l| l.id == id)
}

fn open_location_key(loc: &StartupLocation, write: bool) -> Result<RegKey, String> {
    let root = if loc.hive == "hkcu" {
        RegKey::predef(HKEY_CURRENT_USER)
    } else {
        RegKey::predef(HKEY_LOCAL_MACHINE)
    };
    let flags = if write {
        KEY_READ | KEY_SET_VALUE | loc.wow
    } else {
        KEY_READ | loc.wow
    };
    root.open_subkey_with_flags(loc.path, flags)
        .map_err(|e| format!("{}: {}", loc.label, e))
}

fn decode_reg(bytes: &[u8]) -> String {
    let mut units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .take_while(|&u| u != 0)
        .collect();
    if units.is_empty() && bytes.len() >= 2 {
        units = bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .take_while(|&u| u != 0)
            .collect();
    }
    String::from_utf16_lossy(&units)
}

fn backup_key(loc_id: &str) -> Result<RegKey, String> {
    let root = RegKey::predef(HKEY_CURRENT_USER);
    root.create_subkey(format!("{}\\{}", BACKUP_ROOT, loc_id))
        .map(|(k, _)| k)
        .map_err(|e| format!("Could not open the VOID startup backup: {}", e))
}

fn entry_command(entry: &StartupEntryRaw, enabled: bool) -> String {
    if enabled {
        decode_reg(&entry.bytes)
    } else {
        decode_reg(&entry.bytes)
    }
}

struct StartupEntryRaw {
    bytes: Vec<u8>,
    vtype: u32,
}

fn pack_backup(vtype: u32, bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len() + 4);
    out.extend_from_slice(&vtype.to_le_bytes());
    out.extend_from_slice(bytes);
    out
}

fn unpack_backup(raw: &[u8]) -> Option<(u32, Vec<u8>)> {
    if raw.len() < 4 {
        return None;
    }
    let vtype = u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]);
    Some((vtype, raw[4..].to_vec()))
}

pub fn list_startup() -> Value {
    let mut entries: Vec<Value> = Vec::new();
    for loc in STARTUP_LOCATIONS {
        if let Ok(key) = open_location_key(loc, false) {
            for item in key.enum_values() {
                if let Ok((name, value)) = item {
                    let command = decode_reg(&value.bytes);
                    if command.trim().is_empty() {
                        continue;
                    }
                    let protected = crate::advice::is_protected_startup(&name, &command);
                    entries.push(json!({
                        "id": format!("on:{}:{}", loc.id, name),
                        "locationId": loc.id,
                        "locationLabel": loc.label,
                        "registryPath": format!("{}\\{}", hive_prefix(loc.hive), loc.path),
                        "name": name,
                        "command": command,
                        "enabled": true,
                        "requiresAdmin": loc.machine,
                        "protected": protected,
                        "source": "live"
                    }));
                }
            }
        }
        if let Ok(key) = backup_key(loc.id) {
            for item in key.enum_values() {
                if let Ok((name, value)) = item {
                    let Some((_, bytes)) = unpack_backup(&value.bytes) else { continue };
                    let command = decode_reg(&bytes);
                    let protected = crate::advice::is_protected_startup(&name, &command);
                    entries.push(json!({
                        "id": format!("off:{}:{}", loc.id, name),
                        "locationId": loc.id,
                        "locationLabel": loc.label,
                        "registryPath": format!("{}\\{}", hive_prefix(loc.hive), loc.path),
                        "name": name,
                        "command": command,
                        "enabled": false,
                        "requiresAdmin": loc.machine,
                        "protected": protected,
                        "source": "backup"
                    }));
                }
            }
        }
    }
    entries.sort_by(|a, b| {
        let al = a["locationLabel"].as_str().unwrap_or("");
        let bl = b["locationLabel"].as_str().unwrap_or("");
        let a_en = a["enabled"].as_bool().unwrap_or(true);
        let b_en = b["enabled"].as_bool().unwrap_or(true);
        bl.cmp(al)
            .then_with(|| b_en.cmp(&a_en))
            .then_with(|| a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase()))
    });
    for entry in entries.iter_mut() {
        let name = entry["name"].as_str().unwrap_or("").to_string();
        let command = entry["command"].as_str().unwrap_or("").to_string();
        let exe = extract_exe_from_command(&command);
        let protected = entry["protected"].as_bool().unwrap_or(false);
        let verdict = crate::advice::advise_startup(&name, &command, exe.as_deref(), protected);
        entry["verdict"] = verdict;
        if let Some(p) = exe.as_deref() {
            entry["signature"] = json!(signature_status(p));
        } else {
            entry["signature"] = json!("unknown");
        }
    }
    json!({ "ok": true, "elevated": is_elevated(), "entries": entries })
}

fn hive_prefix(hive: &str) -> &'static str {
    if hive == "hkcu" { "HKCU" } else { "HKLM" }
}

fn extract_exe_from_command(command: &str) -> Option<String> {
    let c = command.trim();
    if c.is_empty() {
        return None;
    }
    let candidate = if let Some(rest) = c.strip_prefix('"') {
        rest.split('"').next()?.to_string()
    } else {
        let mut end = c.len();
        for pat in [" -", " /"] {
            if let Some(i) = c.find(pat) {
                if i < end {
                    end = i;
                }
            }
        }
        c[..end].trim().to_string()
    };
    if candidate.to_lowercase().ends_with(".exe") {
        Some(candidate)
    } else {
        None
    }
}

/// Change one startup entry. Used by both the UI and the elevated helper mode.
pub fn startup_action(action: &str, location_id: &str, name: &str) -> Result<String, String> {
    let loc = find_location(location_id).ok_or_else(|| "Unknown startup location.".to_string())?;
    let name = name.trim();
    if name.is_empty() {
        return Err("The startup entry name is empty.".to_string());
    }
    if action != "disable" && action != "restore" {
        return Err("Unknown startup action.".to_string());
    }
    if loc.machine && !is_elevated() {
        return Err("Administrator rights are required for machine startup entries.".to_string());
    }
    let backup = backup_key(loc.id)?;
    if action == "disable" {
        let key = open_location_key(loc, true)?;
        let value = key
            .get_raw_value(name)
            .map_err(|e| format!("Could not read the startup value: {}", e))?;
        if crate::advice::is_protected_startup(name, &decode_reg(&value.bytes)) {
            return Err("VOID protects Windows security startup entries and will not disable this one.".to_string());
        }
        let vtype = value.vtype as u32;
        let packed = pack_backup(vtype, &value.bytes);
        backup
            .set_raw_value(name, &RegValue { bytes: packed.into(), vtype: REG_BINARY })
            .map_err(|e| format!("Could not write the VOID backup: {}", e))?;
        key.delete_value(name)
            .map_err(|e| format!("Could not remove the startup value: {}", e))?;
        if key.get_raw_value(name).is_ok() {
            return Err("Windows did not remove the startup value.".to_string());
        }
        if backup.get_raw_value(name).is_err() {
            return Err("VOID could not confirm its backup copy.".to_string());
        }
        Ok(format!("Disabled \"{}\". VOID keeps a backup you can restore.", name))
    } else {
        let raw = backup
            .get_raw_value(name)
            .map_err(|_| "No VOID backup exists for this entry.".to_string())?;
        let (vtype, bytes) = unpack_backup(&raw.bytes)
            .ok_or_else(|| "The VOID backup for this entry is damaged.".to_string())?;
        let key = open_location_key(loc, true)?;
        let reg_type = match vtype {
            1 => REG_SZ,
            2 => REG_EXPAND_SZ,
            7 => REG_MULTI_SZ,
            _ => REG_SZ,
        };
        key.set_raw_value(name, &RegValue { bytes: bytes.clone().into(), vtype: reg_type })
            .map_err(|e| format!("Could not restore the startup value: {}", e))?;
        let check = key.get_raw_value(name).map_err(|e| format!("Could not verify the restore: {}", e))?;
        if check.bytes != bytes {
            return Err("Windows did not store the restored value correctly.".to_string());
        }
        backup
            .delete_value(name)
            .map_err(|e| format!("Could not remove the VOID backup: {}", e))?;
        Ok(format!("Restored \"{}\" to startup.", name))
    }
}

// ----------------------------------------------------------------- services

pub fn list_services() -> Value {
    let mut services: Vec<Value> = Vec::new();
    unsafe {
        let scm = match OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_ENUMERATE_SERVICE | SC_MANAGER_CONNECT) {
            Ok(h) => h,
            Err(e) => return json!({ "ok": false, "error": format!("Could not open the service manager: {}", e), "services": [] }),
        };
        let mut needed = 0u32;
        let mut returned = 0u32;
        let _ = EnumServicesStatusExW(scm, SC_ENUM_PROCESS_INFO, SERVICE_WIN32, SERVICE_STATE_ALL, None, &mut needed, &mut returned, None, PCWSTR::null());
        if needed == 0 {
            let _ = CloseServiceHandle(scm);
            return json!({ "ok": true, "services": services });
        }
        let mut buf = vec![0u8; needed as usize];
        if EnumServicesStatusExW(scm, SC_ENUM_PROCESS_INFO, SERVICE_WIN32, SERVICE_STATE_ALL, Some(&mut buf), &mut needed, &mut returned, None, PCWSTR::null()).is_err() {
            let _ = CloseServiceHandle(scm);
            return json!({ "ok": false, "error": "Could not enumerate services.", "services": services });
        }
        let stride = std::mem::size_of::<ENUM_SERVICE_STATUS_PROCESSW>();
        let base = buf.as_ptr();
        for i in 0..returned as usize {
            let item = &*(base.add(i * stride) as *const ENUM_SERVICE_STATUS_PROCESSW);
            let name = item.lpServiceName.to_string().unwrap_or_default();
            let display = item.lpDisplayName.to_string().unwrap_or_default();
            let state_code = item.ServiceStatusProcess.dwCurrentState.0;
            let state = match state_code {
                1 => "Stopped",
                2 => "Start pending",
                3 => "Stop pending",
                4 => "Running",
                5 => "Continue pending",
                6 => "Pause pending",
                7 => "Paused",
                _ => "Unknown",
            };
            let pid = item.ServiceStatusProcess.dwProcessId;
            let mut binary = String::new();
            let mut start_type = "unknown";
            let mut account = String::new();
            if let Ok(handle) = OpenServiceW(scm, PCWSTR(wide(&name).as_ptr()), SERVICE_QUERY_CONFIG) {
                let mut cfg_needed = 0u32;
                let _ = QueryServiceConfigW(handle, None, 0, &mut cfg_needed);
                if cfg_needed > 0 {
                    let mut cfg_buf = vec![0u8; cfg_needed as usize];
                    if QueryServiceConfigW(handle, Some(cfg_buf.as_mut_ptr() as *mut QUERY_SERVICE_CONFIGW), cfg_needed, &mut cfg_needed).is_ok() {
                        let cfg = &*(cfg_buf.as_ptr() as *const QUERY_SERVICE_CONFIGW);
                        binary = cfg.lpBinaryPathName.to_string().unwrap_or_default();
                        account = cfg.lpServiceStartName.to_string().unwrap_or_default();
                        start_type = match cfg.dwStartType.0 {
                            0 => "Boot",
                            1 => "System",
                            2 => "Automatic",
                            3 => "Manual",
                            4 => "Disabled",
                            _ => "Unknown",
                        };
                    }
                }
                let _ = CloseServiceHandle(handle);
            }
            let protected = crate::advice::is_protected_service(&name);
            let verdict = crate::advice::advise_service(&name, &display, &binary, state_code == 4);
            services.push(json!({
                "name": name, "displayName": display, "state": state, "startType": start_type,
                "pid": pid, "binaryPath": binary, "account": account,
                "protected": protected, "verdict": verdict,
            }));
        }
        let _ = CloseServiceHandle(scm);
    }
    services.sort_by(|a, b| {
        let ar = a["state"].as_str() == Some("Running");
        let br = b["state"].as_str() == Some("Running");
        br.cmp(&ar).then_with(|| a["displayName"].as_str().unwrap_or("").to_lowercase().cmp(&b["displayName"].as_str().unwrap_or("").to_lowercase()))
    });
    json!({ "ok": true, "elevated": is_elevated(), "services": services })
}

pub fn stop_service(name: &str) -> Result<String, String> {
    let key = name.trim().to_lowercase();
    if crate::advice::is_protected_service(&key) {
        return Err("VOID protects core Windows and security services and will not stop this one.".to_string());
    }
    unsafe {
        let scm = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT)
            .map_err(|e| format!("Service manager access failed: {}", e))?;
        let wname = wide(name);
        let handle = match OpenServiceW(scm, PCWSTR(wname.as_ptr()), SERVICE_CONTROL_STOP) {
            Ok(h) => h,
            Err(e) => {
                let _ = CloseServiceHandle(scm);
                return Err(format!("Access denied or service not found: {}", e));
            }
        };
        let mut status = SERVICE_STATUS::default();
        let result = ControlService(handle, SERVICE_CONTROL_STOP, &mut status);
        let _ = CloseServiceHandle(handle);
        let _ = CloseServiceHandle(scm);
        result.map_err(|e| format!("Windows refused the stop request: {}", e))?;
    }
    Ok(format!("Stop requested for service \"{}\". Some services restart on their own.", name))
}

// ----------------------------------------------------------------- apps

fn collect_apps_from(root_key: HKEY, hive: &str, view: u32, out: &mut Vec<Value>) {
    let root = RegKey::predef(root_key);
    let path = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
    let Ok(base) = root.open_subkey_with_flags(path, KEY_READ | view) else { return };
    for sub in base.enum_keys().flatten() {
        let Ok(key) = base.open_subkey_with_flags(&sub, KEY_READ | view) else { continue };
        let name: String = key.get_value("DisplayName").unwrap_or_default();
        if name.trim().is_empty() {
            continue;
        }
        let publisher: String = key.get_value("Publisher").unwrap_or_default();
        let version: String = key.get_value("DisplayVersion").unwrap_or_default();
        let install_date: String = key.get_value("InstallDate").unwrap_or_default();
        let install_location: String = key.get_value("InstallLocation").unwrap_or_default();
        let uninstall: String = key.get_value("UninstallString").unwrap_or_default();
        let quiet_uninstall: String = key.get_value("QuietUninstallString").unwrap_or_default();
        let size_kb: u32 = key.get_value("EstimatedSize").unwrap_or(0);
        let system_component: u32 = key.get_value("SystemComponent").unwrap_or(0);
        let parent: String = key.get_value("ParentKeyName").unwrap_or_default();
        let is_system = system_component == 1 || !parent.is_empty();
        let verdict = crate::advice::advise_app(&name, &publisher, &sub);
        out.push(json!({
            "id": format!("{}:{}:{}", hive, view, sub),
            "name": name.trim().to_string(),
            "publisher": publisher.trim().to_string(),
            "version": version.trim().to_string(),
            "installDate": install_date.trim().to_string(),
            "installLocation": install_location.trim().to_string(),
            "uninstall": uninstall.trim().to_string(),
            "quietUninstall": quiet_uninstall.trim().to_string(),
            "sizeBytes": (size_kb as u64) * 1024,
            "systemComponent": is_system,
            "registryKey": sub,
            "verdict": verdict,
        }));
    }
}

pub fn list_apps() -> Value {
    let mut apps = Vec::new();
    collect_apps_from(HKEY_LOCAL_MACHINE, "hklm", KEY_WOW64_64KEY, &mut apps);
    collect_apps_from(HKEY_LOCAL_MACHINE, "hklm", KEY_WOW64_32KEY, &mut apps);
    collect_apps_from(HKEY_CURRENT_USER, "hkcu", KEY_WOW64_64KEY, &mut apps);
    // Remove duplicates by name + version, keeping the first.
    let mut seen = std::collections::HashSet::new();
    apps.retain(|a| {
        let key = format!("{}|{}", a["name"].as_str().unwrap_or("").to_lowercase(), a["version"].as_str().unwrap_or(""));
        seen.insert(key)
    });
    apps.sort_by(|a, b| a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase()));
    json!({ "ok": true, "apps": apps })
}

pub fn uninstall_app(id: &str) -> Result<String, String> {
    let listing = list_apps();
    let apps = listing["apps"].as_array().cloned().unwrap_or_default();
    let app = apps
        .iter()
        .find(|a| a["id"].as_str() == Some(id))
        .ok_or_else(|| "That app is no longer in the uninstall list. Refresh and try again.".to_string())?;
    let name = app["name"].as_str().unwrap_or("").to_string();
    let raw_command = {
        let q = app["quietUninstall"].as_str().unwrap_or("");
        let u = app["uninstall"].as_str().unwrap_or("");
        if !u.is_empty() { u.to_string() } else { q.to_string() }
    };
    if raw_command.is_empty() {
        return Err(format!("\"{}\" has no uninstall command registered. Remove it from Windows Settings > Apps.", name));
    }
    let (exe, args) = split_command(&raw_command)
        .ok_or_else(|| "The registered uninstall command could not be read.".to_string())?;
    let lower_exe = exe.to_lowercase();
    let resolved = if lower_exe.ends_with("msiexec.exe") {
        let sys = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
        format!("{}\\System32\\msiexec.exe", sys)
    } else if std::path::Path::new(&exe).exists() {
        exe.clone()
    } else {
        exe.clone()
    };
    Command::new(&resolved)
        .args(&args)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Could not start the uninstaller ({}): {}", resolved, e))?;
    Ok(format!("Started the uninstaller for \"{}\". Follow its own prompts to finish.", name))
}

// ----------------------------------------------------------------- VPN

pub fn list_vpns() -> Value {
    let mut names: Vec<String> = Vec::new();
    unsafe {
        let entry_size = std::mem::size_of::<RASENTRYNAMEW>() as u32;
        let mut count = 0u32;
        let mut bytes = entry_size * 16;
        let mut buf = vec![0u8; bytes as usize];
        {
            let first = &mut *(buf.as_mut_ptr() as *mut RASENTRYNAMEW);
            first.dwSize = entry_size;
        }
        let mut code = RasEnumEntriesW(PCWSTR::null(), PCWSTR::null(), Some(buf.as_mut_ptr() as *mut RASENTRYNAMEW), &mut bytes, &mut count);
        if code == 603 {
            buf = vec![0u8; bytes as usize];
            let first = &mut *(buf.as_mut_ptr() as *mut RASENTRYNAMEW);
            first.dwSize = entry_size;
            code = RasEnumEntriesW(PCWSTR::null(), PCWSTR::null(), Some(buf.as_mut_ptr() as *mut RASENTRYNAMEW), &mut bytes, &mut count);
        }
        if code == 0 {
            let mut offset = 0usize;
            for _ in 0..count {
                let entry = &*(buf.as_ptr().add(offset) as *const RASENTRYNAMEW);
                let name = from_wide(&entry.szEntryName);
                if !name.is_empty() {
                    names.push(name);
                }
                let step = if entry.dwSize >= entry_size { entry.dwSize as usize } else { entry_size as usize };
                offset += step;
            }
        }
    }
    names.sort();
    names.dedup();
    json!({ "ok": true, "entries": names })
}

pub fn vpn_action(action: &str, name: &str) -> Result<String, String> {
    let entry = name.trim();
    if entry.is_empty() {
        return Err("The VPN entry name is empty.".to_string());
    }
    let valid = list_vpns();
    let allowed = valid["entries"].as_array().map(|a| a.iter().any(|v| v.as_str() == Some(entry))).unwrap_or(false);
    let is_adapter = entry.starts_with("adapter:");
    if !allowed && !is_adapter {
        return Err("That VPN entry is not in the Windows VPN profile list.".to_string());
    }
    if is_adapter {
        return Err("This adapter is controlled by its own VPN app. Open that app to connect or disconnect.".to_string());
    }
    match action {
        "connect" => {
            let out = Command::new("rasdial.exe")
                .arg(entry)
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Could not start rasdial: {}", e))?;
            if out.status.success() {
                Ok(format!("Connected to VPN \"{}\".", entry))
            } else {
                let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let detail = if !stdout.is_empty() { stdout } else { stderr };
                Err(format!("Windows rasdial could not connect to \"{}\". {}", entry, detail))
            }
        }
        "disconnect" => {
            let out = Command::new("rasdial.exe")
                .arg(entry)
                .arg("/disconnect")
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Could not start rasdial: {}", e))?;
            if out.status.success() {
                Ok(format!("Disconnected VPN \"{}\".", entry))
            } else {
                Err(format!("Windows rasdial could not disconnect \"{}\".", entry))
            }
        }
        _ => Err("Unknown VPN action.".to_string()),
    }
}
