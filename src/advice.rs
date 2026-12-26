use crate::util::has_any;
use serde_json::{json, Value};

pub const LABELS: [(&str, &str); 4] = [
    ("essential", "Essential"),
    ("system", "System"),
    ("optional", "Optional"),
    ("unknown", "Unknown"),
];

fn label(verdict: &str) -> &'static str {
    match verdict {
        "essential" => "Essential",
        "system" => "System",
        "optional" => "Optional",
        _ => "Unknown",
    }
}

pub fn advice_text(kind: &str, verdict: &str) -> &'static str {
    match (verdict, kind) {
        ("essential", "startup") => "Keep it enabled. Windows or security depends on it.",
        ("essential", "service") => "Do not stop or disable it.",
        ("essential", "process") => "Do not end it.",
        ("essential", _) => "Keep it installed.",
        ("system", "startup") => "Keep it enabled unless you are troubleshooting a specific problem.",
        ("system", "service") => "Keep it as it is unless you are troubleshooting a specific problem.",
        ("system", "process") => "Keep it running unless you are troubleshooting a specific problem.",
        ("system", _) => "Keep it installed unless you are troubleshooting a specific problem.",
        ("optional", "startup") => "You can disable it if you do not need it to start with Windows. VOID keeps a backup so you can restore it.",
        ("optional", "service") => "This service is usually optional. Stopping it is supported here with confirmation.",
        ("optional", "process") => "You can close it when you are not using it.",
        ("optional", _) => "You can uninstall it if you do not use it.",
        _ => "Keep it unless you know why it is installed or running.",
    }
}

fn result(kind: &str, title: &str, verdict: &str, confidence: &str, reason: String) -> Value {
    json!({
        "kind": kind, "title": title, "verdict": verdict, "label": label(verdict),
        "confidence": confidence, "reason": reason, "advice": advice_text(kind, verdict)
    })
}

pub const PROTECTED_PROCESS_NAMES: &[&str] = &[
    "system", "registry", "memory compression", "secure system",
    "smss.exe", "csrss.exe", "wininit.exe", "services.exe", "lsass.exe",
    "winlogon.exe", "svchost.exe", "fontdrvhost.exe", "dwm.exe",
    "msmpeng.exe", "nissrv.exe", "securityhealthservice.exe", "securityhealthsystray.exe",
];

pub const PROTECTED_SERVICE_NAMES: &[&str] = &[
    "rpcss", "rpceptmapper", "dcomlaunch", "power", "plugplay", "samss", "lsm", "eventlog",
    "mpssvc", "bfe", "windefend", "wdnissvc", "securityhealthservice", "wscsvc", "sense",
    "gpsvc", "brokerinfrastructure", "systemeventsbroker", "coremessagingregistrar",
    "profsvc", "usermanager", "staterepository", "cryptsvc", "dhcp", "dnscache", "nlasvc",
    "netprofm", "lanmanworkstation", "audiosrv", "audioendpointbuilder", "winmgmt", "schedule",
];

pub fn is_protected_process_name(name: &str) -> bool {
    PROTECTED_PROCESS_NAMES.contains(&name.to_lowercase().as_str())
}

pub fn is_protected_service(name: &str) -> bool {
    PROTECTED_SERVICE_NAMES.contains(&name.to_lowercase().as_str())
}

pub fn is_windows_path(path: &str) -> bool {
    let p = path.trim().trim_matches('"').to_lowercase();
    p.starts_with("c:\\windows\\")
}

fn essential_process(name: &str) -> Option<&'static str> {
    match name {
        "system" => Some("The System process hosts Windows kernel-mode threads."),
        "registry" => Some("The Registry process holds the Windows registry in memory."),
        "memory compression" => Some("Windows keeps compressed memory pages in this process."),
        "secure system" => Some("Windows uses it for virtual secure mode and system integrity."),
        "smss.exe" => Some("Session Manager creates and manages Windows sessions."),
        "csrss.exe" => Some("Client Server Runtime handles core Windows subsystems."),
        "wininit.exe" => Some("Windows Start-up Application initializes essential services."),
        "services.exe" => Some("Service Control Manager runs Windows services."),
        "lsass.exe" => Some("Local Security Authority enforces sign-in and security policy."),
        "winlogon.exe" => Some("Windows Logon manages interactive sign-in and desktop security."),
        "svchost.exe" => Some("Service Host runs shared Windows services."),
        "fontdrvhost.exe" => Some("Windows hosts fonts for the session."),
        "dwm.exe" => Some("Desktop Window Manager draws the desktop and manages display composition."),
        "explorer.exe" => Some("Windows shell provides the desktop, taskbar, and File Explorer."),
        "msmpeng.exe" => Some("Microsoft Defender Antivirus service process."),
        "nissrv.exe" => Some("Microsoft Defender Network Inspection Service."),
        "securityhealthservice.exe" => Some("Windows Security Health Service."),
        "securityhealthsystray.exe" => Some("Windows Security notification icon."),
        _ => None,
    }
}

fn system_process(name: &str) -> Option<&'static str> {
    match name {
        "sihost.exe" => Some("Shell Infrastructure Host supports the Windows shell."),
        "ctfmon.exe" => Some("CTF Loader provides text input and the language bar."),
        "taskhostw.exe" => Some("Task Host runs background Windows tasks."),
        "runtimebroker.exe" => Some("Runtime Broker manages permissions for packaged apps."),
        "startmenuexperiencehost.exe" => Some("Start Menu host for Windows."),
        "shellexperiencehost.exe" => Some("Shell experience host for Windows flyouts."),
        "textinputhost.exe" => Some("Windows text input host."),
        "searchhost.exe" => Some("Windows Search host for Start menu search."),
        "searchindexer.exe" => Some("Windows Search indexes files and content."),
        "audiodg.exe" => Some("Windows Audio Device Graph isolates audio processing."),
        "spoolsv.exe" => Some("Print Spooler manages print jobs."),
        "conhost.exe" => Some("Console Window Host supports console programs."),
        _ => None,
    }
}

fn optional_reason(hay: &str) -> Option<&'static str> {
    let pairs: &[(&[&str], &str)] = &[
        (&["steam"], "Steam is a game launcher and store. Windows does not need it to run."),
        (&["docker"], "Docker Desktop is a developer tool. Start it when you need containers."),
        (&["onedrive"], "OneDrive is a file sync client. You can open it yourself when you need it."),
        (&["epicgames", "epic games", "easervice", "easyanticheat", "ea desktop", "eadesktop"], "Game launchers and their helpers are optional at startup."),
        (&["roblox"], "Roblox is a game client. Windows does not need it to run."),
        (&["spotify", "discord", "slack", "telegram"], "Chat and music apps are optional at startup."),
        (&["jusched", "java update"], "Java Update checks for updates on a schedule. You can check manually instead."),
        (&["microsoftedgeautolaunch", "msedge.exe"], "Edge can be opened manually; it does not need to launch with Windows."),
        (&["parakeet"], "Parakeet AI is a third-party app. Start it only when you need it."),
        (&["hpseu", "hp system event"], "HP hotkey and event helper. Optional unless you rely on its special keys."),
        (&["adobe", "lightroom", "photoshop"], "Adobe apps are optional at startup; open them when you need them."),
        (&["antigravity", "freebuff", "code.exe", "brave.exe", "chrome.exe", "firefox.exe"], "This desktop app does not need to start with Windows."),
        (&["ms teams", "msteams", "teams.exe"], "Microsoft Teams does not need to start with Windows."),
        (&["xbox", "gamebar"], "Xbox and Game Bar helpers are optional unless you use them."),
        (&["copilot"], "Copilot is a web-backed assistant and does not need to start with Windows."),
    ];
    pairs.iter().find(|(keys, _)| has_any(hay, keys)).map(|(_, r)| *r)
}

pub fn advise_process(name: &str, exe: Option<&str>, user: &str) -> Value {
    let key = name.to_lowercase();
    if let Some(reason) = essential_process(&key) {
        return result("process", name, "essential", "high", reason.to_string());
    }
    if let Some(reason) = system_process(&key) {
        return result("process", name, "system", "medium", reason.to_string());
    }
    let hay = format!("{} {} {}", name, exe.unwrap_or(""), user);
    if let Some(reason) = optional_reason(&hay) {
        return result("process", name, "optional", "medium", reason.to_string());
    }
    if let Some(path) = exe {
        if is_windows_path(path) {
            return result("process", name, "system", "low", "Built-in Windows process. VOID has no specific recommendation for it.".to_string());
        }
    }
    result("process", name, "unknown", "low", "VOID does not recognize this process. Keep it unless you know why it is running.".to_string())
}

pub fn advise_startup(name: &str, command: &str, exe: Option<&str>, protected: bool) -> Value {
    if protected {
        return result("startup", name, "essential", "high", "This entry looks related to Windows security. VOID protects it and will not disable it.".to_string());
    }
    let hay = format!("{} {} {}", name, command, exe.unwrap_or(""));
    if has_any(&hay, &["rtkaud", "realtek"]) {
        return result("startup", name, "system", "medium", "This Realtek startup item supports the audio driver. Keep it so audio features keep working.".to_string());
    }
    if has_any(&hay, &["nvidia", "nvcontainer", "nvdisplay"]) {
        return result("startup", name, "system", "medium", "This NVIDIA startup item belongs to the graphics driver. Keep it unless NVIDIA support asks you to remove it.".to_string());
    }
    if has_any(&hay, &["intel", "igfx"]) && has_any(&hay, &["graphics", "igfx", "driver"]) {
        return result("startup", name, "system", "medium", "This Intel startup item belongs to the graphics driver. Keep it.".to_string());
    }
    if let Some(reason) = optional_reason(&hay) {
        return result("startup", name, "optional", "high", reason.to_string());
    }
    if exe.map(is_windows_path).unwrap_or(false) {
        return result("startup", name, "system", "low", "Built-in Windows file. VOID keeps this at System unless it recognizes the specific component.".to_string());
    }
    result("startup", name, "unknown", "low", "VOID does not recognize this startup entry. Keep it enabled unless you know why it is installed.".to_string())
}

pub fn advise_service(name: &str, display: &str, binary: &str, running: bool) -> Value {
    let key = name.to_lowercase();
    if is_protected_service(&key) {
        return result("service", display, "essential", "high", "Core Windows, audio, network, or security service. Windows needs it to run correctly.".to_string());
    }
    let hay = format!("{} {} {}", name, display, binary);
    if let Some(reason) = optional_reason(&hay) {
        return result("service", display, "optional", "medium", reason.to_string());
    }
    let known = match key.as_str() {
        "wsearch" => Some("Windows Search indexes files and powers Start menu search."),
        "spooler" => Some("Print Spooler is needed for printing."),
        "wuauserv" => Some("Windows Update installs security and system updates. Keep it as it is."),
        "bits" => Some("Background Intelligent Transfer Service supports Windows Update and app downloads."),
        "dosvc" => Some("Delivery Optimization shares and downloads Windows updates."),
        "trustedinstaller" => Some("Windows Modules Installer applies Windows updates and optional features."),
        "msiserver" => Some("Windows Installer installs and repairs MSI packages."),
        _ => None,
    };
    if let Some(reason) = known {
        return result("service", display, "system", "medium", reason.to_string());
    }
    if key.starts_with("wdn") || has_any(&hay, &["defender", "antivirus", "security"]) {
        let verdict = if running { "essential" } else { "system" };
        return result("service", display, verdict, "medium", "This service appears related to Windows security. Keep it running.".to_string());
    }
    if is_windows_path(binary) {
        return result("service", display, "system", "low", "Built-in Windows service. VOID does not have a specific recommendation for it.".to_string());
    }
    result("service", display, "unknown", "low", "VOID does not recognize this service. It may belong to an app or a driver. Keep it unless you know why it is installed.".to_string())
}

pub fn advise_app(name: &str, publisher: &str, key: &str) -> Value {
    let hay = format!("{} {} {}", name, publisher, key);
    let system_pairs: &[(&[&str], &str)] = &[
        (&["visual c++", "vcredist", "redistributable"], "Many apps need the Microsoft Visual C++ runtime. Removing it can break other programs."),
        (&[".net runtime", ".net desktop", ".net core", "dotnet"], "Many apps need the .NET runtime. Removing it can break other programs."),
        (&["webview2"], "Many Windows apps use WebView2 to show embedded web content."),
        (&["directx"], "DirectX supports graphics in games and media apps."),
        (&["windows software development kit", "windows sdk"], "Developer component. Remove it only if you do not build Windows software."),
        (&["realtek"], "Supports Realtek audio or network hardware. Keep it."),
        (&["nvidia"], "Supports NVIDIA graphics hardware. Keep it."),
        (&["intel(r)"], "Supports Intel hardware. Keep it unless you are troubleshooting that device."),
        (&["update health tools"], "Supports Windows Update. Keep it."),
        (&["windows driver package", "driver package"], "Driver packages support hardware. Remove one only if you know which device uses it."),
    ];
    if let Some((_, reason)) = system_pairs.iter().find(|(keys, _)| has_any(&hay, keys)) {
        return result("app", name, "system", "high", reason.to_string());
    }
    if let Some(reason) = optional_reason(&hay) {
        return result("app", name, "optional", "medium", reason.to_string());
    }
    let extra = if publisher.is_empty() { String::new() } else { format!(" Publisher: {}.", publisher) };
    result("app", name, "unknown", "low", format!("VOID does not recognize this app.{} Keep it unless you know what it does.", extra))
}

pub fn is_protected_startup(name: &str, command: &str) -> bool {
    let hay = format!("{} {}", name, command).to_lowercase();
    ["securityhealth", "windowsdefender", "msmpeng", "windefend", "senseir", "sensecnc", "sentinel"]
        .iter()
        .any(|k| hay.contains(k))
}
