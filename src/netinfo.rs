use crate::util::pad_port;
use crate::win::CREATE_NO_WINDOW;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::os::windows::process::CommandExt;
use std::process::Command;
use windows::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, GetExtendedUdpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID,
    MIB_UDP6ROW_OWNER_PID, MIB_UDPROW_OWNER_PID, TCP_TABLE_OWNER_PID_CONNECTIONS, UDP_TABLE_OWNER_PID,
};
use windows::Win32::Networking::WinSock::{AF_INET, AF_INET6};

fn tcp_state(code: u32) -> &'static str {
    match code {
        1 => "CLOSED",
        2 => "LISTEN",
        3 => "SYN_SENT",
        4 => "SYN_RCVD",
        5 => "ESTABLISHED",
        6 => "FIN_WAIT1",
        7 => "FIN_WAIT2",
        8 => "CLOSE_WAIT",
        9 => "CLOSING",
        10 => "LAST_ACK",
        11 => "TIME_WAIT",
        12 => "DELETE_TCB",
        _ => "UNKNOWN",
    }
}

fn ipv4(addr: u32) -> String {
    Ipv4Addr::from(addr.to_ne_bytes()).to_string()
}

fn arp_table() -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(out) = Command::new("arp.exe").arg("-a").creation_flags(CREATE_NO_WINDOW).output() else {
        return map;
    };
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.len() >= 2 {
            let ip = tokens[0];
            let mac = tokens[1];
            let looks_ip = ip.split('.').count() == 4 && ip.chars().all(|c| c.is_ascii_digit() || c == '.');
            let looks_mac = mac.len() == 17 && mac.matches('-').count() == 5;
            if looks_ip && looks_mac {
                map.insert(ip.to_string(), mac.replace('-', ":").to_lowercase());
            }
        }
    }
    map
}

struct RawRow {
    proto: &'static str,
    local: String,
    local_port: u16,
    remote: String,
    remote_port: u16,
    state: &'static str,
    pid: u32,
}

fn collect_tcp_v4(rows: &mut Vec<RawRow>) {
    unsafe {
        let mut size = 0u32;
        let st = GetExtendedTcpTable(None, &mut size, false, AF_INET.0 as u32, TCP_TABLE_OWNER_PID_CONNECTIONS, 0);
        if st != 122 || size == 0 {
            return;
        }
        let mut buf = vec![0u8; size as usize];
        if GetExtendedTcpTable(Some(buf.as_mut_ptr() as *mut core::ffi::c_void), &mut size, false, AF_INET.0 as u32, TCP_TABLE_OWNER_PID_CONNECTIONS, 0) != 0 {
            return;
        }
        let count = u32::from_ne_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
        let base = buf.as_ptr().add(4);
        let stride = std::mem::size_of::<MIB_TCPROW_OWNER_PID>();
        for i in 0..count {
            let row = &*(base.add(i * stride) as *const MIB_TCPROW_OWNER_PID);
            rows.push(RawRow {
                proto: "TCP",
                local: ipv4(row.dwLocalAddr),
                local_port: pad_port(row.dwLocalPort),
                remote: ipv4(row.dwRemoteAddr),
                remote_port: pad_port(row.dwRemotePort),
                state: tcp_state(row.dwState),
                pid: row.dwOwningPid,
            });
        }
    }
}

fn collect_tcp_v6(rows: &mut Vec<RawRow>) {
    unsafe {
        let mut size = 0u32;
        let st = GetExtendedTcpTable(None, &mut size, false, AF_INET6.0 as u32, TCP_TABLE_OWNER_PID_CONNECTIONS, 0);
        if st != 122 || size == 0 {
            return;
        }
        let mut buf = vec![0u8; size as usize];
        if GetExtendedTcpTable(Some(buf.as_mut_ptr() as *mut core::ffi::c_void), &mut size, false, AF_INET6.0 as u32, TCP_TABLE_OWNER_PID_CONNECTIONS, 0) != 0 {
            return;
        }
        let count = u32::from_ne_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
        let base = buf.as_ptr().add(4);
        let stride = std::mem::size_of::<MIB_TCP6ROW_OWNER_PID>();
        for i in 0..count {
            let row = &*(base.add(i * stride) as *const MIB_TCP6ROW_OWNER_PID);
            rows.push(RawRow {
                proto: "TCP6",
                local: Ipv6Addr::from(row.ucLocalAddr).to_string(),
                local_port: pad_port(row.dwLocalPort),
                remote: Ipv6Addr::from(row.ucRemoteAddr).to_string(),
                remote_port: pad_port(row.dwRemotePort),
                state: tcp_state(row.dwState),
                pid: row.dwOwningPid,
            });
        }
    }
}

fn collect_udp_v4(rows: &mut Vec<RawRow>) {
    unsafe {
        let mut size = 0u32;
        let st = GetExtendedUdpTable(None, &mut size, false, AF_INET.0 as u32, UDP_TABLE_OWNER_PID, 0);
        if st != 122 || size == 0 {
            return;
        }
        let mut buf = vec![0u8; size as usize];
        if GetExtendedUdpTable(Some(buf.as_mut_ptr() as *mut core::ffi::c_void), &mut size, false, AF_INET.0 as u32, UDP_TABLE_OWNER_PID, 0) != 0 {
            return;
        }
        let count = u32::from_ne_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
        let base = buf.as_ptr().add(4);
        let stride = std::mem::size_of::<MIB_UDPROW_OWNER_PID>();
        for i in 0..count {
            let row = &*(base.add(i * stride) as *const MIB_UDPROW_OWNER_PID);
            rows.push(RawRow {
                proto: "UDP",
                local: ipv4(row.dwLocalAddr),
                local_port: pad_port(row.dwLocalPort),
                remote: "*".to_string(),
                remote_port: 0,
                state: "OPEN",
                pid: row.dwOwningPid,
            });
        }
    }
}

fn collect_udp_v6(rows: &mut Vec<RawRow>) {
    unsafe {
        let mut size = 0u32;
        let st = GetExtendedUdpTable(None, &mut size, false, AF_INET6.0 as u32, UDP_TABLE_OWNER_PID, 0);
        if st != 122 || size == 0 {
            return;
        }
        let mut buf = vec![0u8; size as usize];
        if GetExtendedUdpTable(Some(buf.as_mut_ptr() as *mut core::ffi::c_void), &mut size, false, AF_INET6.0 as u32, UDP_TABLE_OWNER_PID, 0) != 0 {
            return;
        }
        let count = u32::from_ne_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
        let base = buf.as_ptr().add(4);
        let stride = std::mem::size_of::<MIB_UDP6ROW_OWNER_PID>();
        for i in 0..count {
            let row = &*(base.add(i * stride) as *const MIB_UDP6ROW_OWNER_PID);
            rows.push(RawRow {
                proto: "UDP6",
                local: Ipv6Addr::from(row.ucLocalAddr).to_string(),
                local_port: pad_port(row.dwLocalPort),
                remote: "*".to_string(),
                remote_port: 0,
                state: "OPEN",
                pid: row.dwOwningPid,
            });
        }
    }
}

/// Active TCP and UDP endpoints with the owning process and the next-hop MAC
/// address from the Windows ARP cache. Packet counts per process are not
/// exposed by Windows, so VOID does not invent them.
pub fn connections() -> Value {
    let mut rows = Vec::new();
    collect_tcp_v4(&mut rows);
    collect_tcp_v6(&mut rows);
    collect_udp_v4(&mut rows);
    collect_udp_v6(&mut rows);
    let arp = arp_table();

    // Map PID to process name from the OS process list via sysinfo (cheap here).
    use sysinfo::{ProcessesToUpdate, System};
    let mut sys = System::new().expect("sysinfo");
    sys.refresh_processes(ProcessesToUpdate::All, true);
    let mut names: HashMap<u32, String> = HashMap::new();
    for (pid, proc_) in sys.processes() {
        names.insert(pid.as_u32(), proc_.name().to_string_lossy().to_string());
    }

    let mut out: Vec<Value> = Vec::with_capacity(rows.len());
    for r in rows {
        let mac = arp.get(&r.remote).cloned().unwrap_or_default();
        out.push(json!({
            "protocol": r.proto,
            "localAddress": r.local,
            "localPort": r.local_port,
            "remoteAddress": r.remote,
            "remotePort": r.remote_port,
            "state": r.state,
            "pid": r.pid,
            "processName": names.get(&r.pid).cloned().unwrap_or_else(|| if r.pid == 0 { "System / Idle".to_string() } else { "Unknown".to_string() }),
            "remoteMac": mac,
        }));
    }
    out.sort_by(|a, b| {
        let al = a["state"].as_str() == Some("LISTEN");
        let bl = b["state"].as_str() == Some("LISTEN");
        al.cmp(&bl)
            .then_with(|| a["processName"].as_str().unwrap_or("").to_lowercase().cmp(&b["processName"].as_str().unwrap_or("").to_lowercase()))
    });
    // Keep the payload bounded; the UI filters locally.
    out.truncate(1500);
    json!({ "ok": true, "connections": out })
}

pub fn listening_pids() -> std::collections::HashSet<u32> {
    let mut rows: Vec<RawRow> = Vec::new();
    collect_tcp_v4(&mut rows);
    collect_tcp_v6(&mut rows);
    let mut set = std::collections::HashSet::new();
    for r in rows {
        if r.state == "LISTEN" {
            set.insert(r.pid);
        }
    }
    set
}
