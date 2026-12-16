//! Programs the agents open (a game prototype, a tool with a window) show
//! inside the app instead of on the owner's desktop.
//!
//! A watcher notices new top-level windows whose process descends from this
//! app (the app starts the Office, the Office its agents, the agents their
//! programs) and tells the page (`agent-window`); the page draws a panel for
//! it and places the window into that panel (`agent_window_place`), as a child
//! of the app's own window. Closing the panel closes the program's window.
//!
//! Windows only; elsewhere the commands do nothing.

use serde::Serialize;
use tauri::{AppHandle, Runtime};

#[derive(Clone, Serialize)]
pub struct AgentWindow {
    pub hwnd: i64,
    pub pid: u32,
    pub title: String,
}

#[cfg(target_os = "windows")]
mod imp {
    use super::AgentWindow;
    use std::collections::{HashMap, HashSet};
    use std::sync::Mutex;
    use std::time::Duration;
    use tauri::{AppHandle, Emitter, Manager, Runtime};
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, WPARAM};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindow, GetWindowLongPtrW, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, IsWindow, IsWindowVisible, PostMessageW, SetParent, SetWindowLongPtrW,
        SetWindowPos, ShowWindow, GWL_STYLE, GW_OWNER, HWND_TOP, SWP_FRAMECHANGED, SWP_SHOWWINDOW, SW_HIDE,
        WM_CLOSE, WS_CAPTION, WS_CHILD, WS_POPUP, WS_THICKFRAME,
    };

    /// Windows already announced, and the styles of those moved into the app.
    static SEEN: Mutex<Option<HashSet<i64>>> = Mutex::new(None);
    static EMBEDDED: Mutex<Option<HashMap<i64, isize>>> = Mutex::new(None);

    /// Never captured: the app's own pieces, consoles, and Windows' own tools
    /// (an agent checking memory may start Task Manager; it runs elevated, so
    /// it can't be moved in anyway and left a black panel).
    const SKIP: &[&str] = &[
        "msedgewebview2.exe",
        "conhost.exe",
        "openconsole.exe",
        "windowsterminal.exe",
        "buzz-desktop.exe",
        "taskmgr.exe",
        "explorer.exe",
        "mmc.exe",
        "regedit.exe",
        "control.exe",
        "systemsettings.exe",
        "applicationframehost.exe",
        "resmon.exe",
        "perfmon.exe",
        "consent.exe",
        "rundll32.exe",
        "dllhost.exe",
        "werfault.exe",
        // Windows' own viewers, which the app opens for the owner.
        "photos.exe",
        "3dviewer.exe",
        "microsoft.photos.exe",
        "paint.exe",
        "mspaint.exe",
        "notepad.exe",
    ];

    /// When a process started (100 ns ticks), or None if it can't be read.
    fn started(pid: u32) -> Option<u64> {
        use windows_sys::Win32::Foundation::FILETIME;
        use windows_sys::Win32::System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return None;
            }
            let (mut c, mut e, mut k, mut u): (FILETIME, FILETIME, FILETIME, FILETIME) = std::mem::zeroed();
            let ok = GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u) != 0;
            CloseHandle(h);
            ok.then(|| ((c.dwHighDateTime as u64) << 32) | c.dwLowDateTime as u64)
        }
    }

    /// `descends_from`, but checked against process start times: Windows
    /// reuses ids, so a recorded parent id can now belong to a newer process
    /// (one of ours) that isn't the real parent. A parent starts before its
    /// child; any link that doesn't is broken.
    ///
    /// The chain must also pass through the Office (it runs as electron.exe or
    /// node.exe and starts every agent): a program the app itself opens for
    /// the owner (an artifact's "Open" handing a model to Windows Photos) is a
    /// direct child of the app, not an agent's, and stays on the desktop. That
    /// one was taken in as "opened by an agent", drew black, and covered the
    /// page.
    fn truly_descends_from(pid: u32, root: u32, procs: &HashMap<u32, (u32, String)>) -> bool {
        if !descends_from(pid, root, procs) {
            return false;
        }
        let mut cur = pid;
        let Some(mut cur_start) = started(cur) else { return false };
        for _ in 0..64 {
            let Some((parent, _)) = procs.get(&cur) else { return false };
            let Some(parent_start) = started(*parent) else { return false };
            if parent_start > cur_start {
                return false;
            }
            if *parent == root {
                // `cur` is the app's direct child: only the Office's runtime
                // leads to agents.
                let name = procs.get(&cur).map(|(_, n)| n.as_str()).unwrap_or("");
                return cur != pid && matches!(name, "electron.exe" | "node.exe");
            }
            cur = *parent;
            cur_start = parent_start;
        }
        false
    }

    fn processes() -> HashMap<u32, (u32, String)> {
        let mut out = HashMap::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap.is_null() || snap as isize == -1 {
                return out;
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            if Process32FirstW(snap, &mut entry) != 0 {
                loop {
                    let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                    let name = String::from_utf16_lossy(&entry.szExeFile[..len]).to_ascii_lowercase();
                    out.insert(entry.th32ProcessID, (entry.th32ParentProcessID, name));
                    if Process32NextW(snap, &mut entry) == 0 {
                        break;
                    }
                }
            }
            CloseHandle(snap);
        }
        out
    }

    fn descends_from(pid: u32, root: u32, procs: &HashMap<u32, (u32, String)>) -> bool {
        let mut cur = pid;
        for _ in 0..64 {
            let Some((parent, _)) = procs.get(&cur) else { return false };
            if *parent == root {
                return true;
            }
            if *parent == 0 || *parent == cur {
                return false;
            }
            cur = *parent;
        }
        false
    }

    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> i32 {
        let list = &mut *(lparam as *mut Vec<HWND>);
        list.push(hwnd);
        1
    }

    fn top_windows() -> Vec<HWND> {
        let mut list: Vec<HWND> = Vec::new();
        unsafe {
            EnumWindows(Some(collect), &mut list as *mut Vec<HWND> as LPARAM);
        }
        list
    }

    fn title_of(hwnd: HWND) -> String {
        unsafe {
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return String::new();
            }
            let mut buf = vec![0u16; len as usize + 1];
            let got = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            String::from_utf16_lossy(&buf[..got.max(0) as usize])
        }
    }

    pub fn watch<R: Runtime>(app: AppHandle<R>) {
        std::thread::spawn(move || {
            let me = std::process::id();
            loop {
                std::thread::sleep(Duration::from_millis(700));
                let procs = processes();
                let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
                let seen = seen.get_or_insert_with(HashSet::new);
                // Forget closed ones (and tell the page).
                let gone: Vec<i64> = seen.iter().copied().filter(|&h| unsafe { IsWindow(h as HWND) } == 0).collect();
                for h in gone {
                    seen.remove(&h);
                    EMBEDDED.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).remove(&h);
                    let _ = app.emit("agent-window-closed", h);
                }
                for hwnd in top_windows() {
                    let key = hwnd as i64;
                    if seen.contains(&key) {
                        continue;
                    }
                    unsafe {
                        if IsWindowVisible(hwnd) == 0 || !GetWindow(hwnd, GW_OWNER).is_null() {
                            continue;
                        }
                        let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
                        if style & WS_CAPTION != WS_CAPTION {
                            continue;
                        }
                    }
                    let mut pid = 0u32;
                    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
                    if pid == 0 || pid == me {
                        continue;
                    }
                    let Some((_, name)) = procs.get(&pid) else { continue };
                    if SKIP.contains(&name.as_str()) || !truly_descends_from(pid, me, &procs) {
                        continue;
                    }
                    let title = title_of(hwnd);
                    if title.trim().is_empty() {
                        continue;
                    }
                    seen.insert(key);
                    let _ = app.emit("agent-window", AgentWindow { hwnd: key, pid, title });
                }
            }
        });
    }

    fn main_hwnd<R: Runtime>(app: &AppHandle<R>) -> Option<HWND> {
        app.get_webview_window("main")?.hwnd().ok().map(|h| h.0 as HWND)
    }

    /// Only windows the watcher announced as an agent's: the commands take a
    /// handle from the page, and must not move or close any other window on
    /// the owner's desktop.
    fn announced(hwnd: i64) -> bool {
        SEEN.lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .is_some_and(|seen| seen.contains(&hwnd))
    }

    pub fn place<R: Runtime>(app: &AppHandle<R>, hwnd: i64, x: f64, y: f64, w: f64, h: f64, visible: bool) -> Result<(), String> {
        if !announced(hwnd) {
            return Err("not an agent's window".into());
        }
        let target = hwnd as HWND;
        unsafe {
            if IsWindow(target) == 0 {
                return Err("that window is closed".into());
            }
        }
        if !visible {
            unsafe { ShowWindow(target, SW_HIDE) };
            return Ok(());
        }
        let parent = main_hwnd(app).ok_or("no main window")?;
        let scale = app.get_webview_window("main").and_then(|w| w.scale_factor().ok()).unwrap_or(1.0);
        let mut embedded = EMBEDDED.lock().unwrap_or_else(|e| e.into_inner());
        let embedded = embedded.get_or_insert_with(HashMap::new);
        unsafe {
            if !embedded.contains_key(&hwnd) {
                let style = GetWindowLongPtrW(target, GWL_STYLE);
                let child = (style as u32 & !(WS_CAPTION | WS_THICKFRAME | WS_POPUP)) | WS_CHILD;
                SetWindowLongPtrW(target, GWL_STYLE, child as isize);
                // Windows refuses for a program running with more rights than
                // the app (it would draw a black panel): put the style back
                // and leave the window where it is.
                windows_sys::Win32::Foundation::SetLastError(0);
                if SetParent(target, parent).is_null() && windows_sys::Win32::Foundation::GetLastError() != 0 {
                    SetWindowLongPtrW(target, GWL_STYLE, style);
                    return Err("can't take this window in".into());
                }
                embedded.insert(hwnd, style);
            }
            SetWindowPos(
                target,
                HWND_TOP,
                (x * scale).round() as i32,
                (y * scale).round() as i32,
                (w * scale).round().max(1.0) as i32,
                (h * scale).round().max(1.0) as i32,
                SWP_SHOWWINDOW | SWP_FRAMECHANGED,
            );
        }
        Ok(())
    }

    /// Memory and what the agents are running, for the dashboard.
    pub fn stats() -> super::HarnessStats {
        use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
        let mut mem: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
        mem.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        unsafe { GlobalMemoryStatusEx(&mut mem) };
        let me = std::process::id();
        let procs = processes();
        let mut agents = 0;
        let mut programs = 0;
        for (pid, (_, name)) in &procs {
            if *pid == me || !descends_from(*pid, me, &procs) {
                continue;
            }
            match name.as_str() {
                "claude.exe" | "codex.exe" | "gemini.exe" | "kimi.exe" | "opencode.exe" => agents += 1,
                "node.exe" | "cmd.exe" | "conhost.exe" | "powershell.exe" | "pwsh.exe" | "bash.exe" | "msedgewebview2.exe"
                | "git.exe" | "openconsole.exe" => {}
                _ => programs += 1,
            }
        }
        super::HarnessStats {
            mem_total: mem.ullTotalPhys,
            mem_free: mem.ullAvailPhys,
            agents,
            programs,
        }
    }

    pub fn close(hwnd: i64) {
        if !announced(hwnd) {
            return;
        }
        unsafe {
            PostMessageW(hwnd as HWND, WM_CLOSE, 0 as WPARAM, 0 as LPARAM);
        }
    }
}

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HarnessStats {
    pub mem_total: u64,
    pub mem_free: u64,
    /// Agent processes (Claude Code and the like) running under the app.
    pub agents: u32,
    /// Other programs they started (builds, tests, games, tools).
    pub programs: u32,
}

/// Memory and what the agents are running, for the dashboard.
#[tauri::command]
pub fn harness_stats() -> HarnessStats {
    #[cfg(target_os = "windows")]
    return imp::stats();
    #[cfg(not(target_os = "windows"))]
    HarnessStats::default()
}

/// Start watching for windows the agents' programs open.
pub fn watch<R: Runtime>(app: AppHandle<R>) {
    #[cfg(target_os = "windows")]
    imp::watch(app);
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

/// Put an agent program's window into the app at this spot (logical pixels,
/// relative to the main window's page), or hide it.
#[tauri::command]
pub fn agent_window_place(
    app: AppHandle,
    hwnd: i64,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    return imp::place(&app, hwnd, x, y, width, height, visible);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, hwnd, x, y, width, height, visible);
        Ok(())
    }
}

/// Close an agent program's window (asks it to close, as its X would).
#[tauri::command]
pub fn agent_window_close(hwnd: i64) {
    #[cfg(target_os = "windows")]
    imp::close(hwnd);
    #[cfg(not(target_os = "windows"))]
    let _ = hwnd;
}
