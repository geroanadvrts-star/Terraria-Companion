#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod http_server;
mod live_server;
mod search_engine;
mod state_store;
mod terraria_player;
mod terraria_save;
mod wiki_client;

use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use tao::{
    dpi::{LogicalSize, PhysicalPosition, PhysicalSize},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::WindowBuilder,
};
use wry::WebViewBuilder;

use crate::http_server::{get_lan_ips, start_http_server, AppServerState};

const HOTKEY_ID: i32 = 0x5443; // 'TC'
const WM_HOTKEY: u32 = 0x0312;
const WM_QUIT: u32 = 0x0012;
const WM_USER_REBIND: u32 = 0x0401;

fn hotkey_preset_info(preset: &str) -> Option<(u32, u32, &'static str)> {
    // MOD_ALT = 0x0001, MOD_NOREPEAT = 0x4000
    match preset {
        "alt_t" => Some((0x0001 | 0x4000, 0x54, "Alt + T")),
        "alt_q" => Some((0x0001 | 0x4000, 0x51, "Alt + Q")),
        "f8" => Some((0x4000, 0x77, "F8")),
        "f9" => Some((0x4000, 0x78, "F9")),
        "f10" => Some((0x4000, 0x79, "F10")),
        _ => None,
    }
}

#[derive(Debug)]
enum UserEvent {
    IpcCall { id: u64, cmd: String, args: Value },
    ToggleOverlay,
}

#[derive(Clone)]
struct WinState {
    on_top: bool,
    compact: bool,
    maximized: bool,
    opacity: f64,
    normal_size: (u32, u32),
    hud_size: (u32, u32),
    restore_bounds: Option<(i32, i32, u32, u32)>,
    hotkey_preset: String,
    hotkey_active: bool,
}

impl WinState {
    fn to_json(&self) -> Value {
        let lbl = hotkey_preset_info(&self.hotkey_preset)
            .map(|x| x.2)
            .unwrap_or("Выкл");
        json!({
            "isDesktop": true,
            "onTop": self.on_top,
            "compact": self.compact,
            "maximized": self.maximized,
            "opacity": (self.opacity * 100.0).round() / 100.0,
            "overlayHotkey": self.hotkey_preset,
            "overlayHotkeyLabel": lbl,
            "overlayHotkeyActive": self.hotkey_active,
        })
    }
}

struct HotkeyController {
    preset: Arc<Mutex<String>>,
    active: Arc<Mutex<bool>>,
    thread_id: Arc<Mutex<u32>>,
}

impl HotkeyController {
    fn start(initial_preset: String, proxy: EventLoopProxy<UserEvent>) -> Self {
        let preset = Arc::new(Mutex::new(initial_preset));
        let active = Arc::new(Mutex::new(false));
        let thread_id = Arc::new(Mutex::new(0u32));

        #[cfg(target_os = "windows")]
        {
            let p_arc = Arc::clone(&preset);
            let a_arc = Arc::clone(&active);
            let tid_arc = Arc::clone(&thread_id);
            thread::spawn(move || {
                use windows_sys::Win32::System::Threading::GetCurrentThreadId;
                use windows_sys::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey};
                use windows_sys::Win32::UI::WindowsAndMessaging::{GetMessageW, PeekMessageW, MSG, PM_NOREMOVE};

                unsafe {
                    let tid = GetCurrentThreadId();
                    *tid_arc.lock().unwrap() = tid;
                    let mut msg: MSG = std::mem::zeroed();
                    PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);

                    let apply = |p_name: &str| -> bool {
                        let _ = UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID);
                        if let Some((mods, vk, _)) = hotkey_preset_info(p_name) {
                            RegisterHotKey(std::ptr::null_mut(), HOTKEY_ID, mods, vk) != 0
                        } else {
                            false
                        }
                    };

                    let cur = p_arc.lock().unwrap().clone();
                    *a_arc.lock().unwrap() = apply(&cur);

                    loop {
                        let res = GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0);
                        if res <= 0 {
                            break;
                        }
                        if msg.message == WM_HOTKEY && msg.wParam as i32 == HOTKEY_ID {
                            let _ = proxy.send_event(UserEvent::ToggleOverlay);
                        } else if msg.message == WM_USER_REBIND {
                            let next = p_arc.lock().unwrap().clone();
                            *a_arc.lock().unwrap() = apply(&next);
                        }
                    }
                    let _ = UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID);
                    *a_arc.lock().unwrap() = false;
                }
            });
        }

        Self {
            preset,
            active,
            thread_id,
        }
    }

    fn rebind(&self, new_preset: &str) -> bool {
        let clean = if matches!(new_preset, "alt_t" | "alt_q" | "f8" | "f9" | "f10" | "off") {
            new_preset.to_string()
        } else {
            "alt_t".to_string()
        };
        *self.preset.lock().unwrap() = clean;
        #[cfg(target_os = "windows")]
        {
            use windows_sys::Win32::UI::WindowsAndMessaging::PostThreadMessageW;
            let tid = *self.thread_id.lock().unwrap();
            if tid != 0 {
                unsafe {
                    PostThreadMessageW(tid, WM_USER_REBIND, 0, 0);
                }
                thread::sleep(std::time::Duration::from_millis(60));
            }
        }
        *self.active.lock().unwrap()
    }

    fn is_active(&self) -> bool {
        *self.active.lock().unwrap()
    }

    fn stop(&self) {
        #[cfg(target_os = "windows")]
        {
            use windows_sys::Win32::UI::WindowsAndMessaging::PostThreadMessageW;
            let tid = *self.thread_id.lock().unwrap();
            if tid != 0 {
                unsafe {
                    PostThreadMessageW(tid, WM_QUIT, 0, 0);
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn get_working_area_for_window(window: &tao::window::Window) -> Option<(i32, i32, u32, u32)> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    let handle = window.window_handle().ok()?;
    let hwnd = match handle.as_raw() {
        RawWindowHandle::Win32(h) => h.hwnd.get() as *mut core::ffi::c_void,
        _ => return None,
    };
    unsafe {
        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if hmon.is_null() {
            return None;
        }
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(hmon, &mut mi) == 0 {
            return None;
        }
        let r = mi.rcWork;
        Some((r.left, r.top, (r.right - r.left).max(480) as u32, (r.bottom - r.top).max(480) as u32))
    }
}

#[cfg(not(target_os = "windows"))]
fn get_working_area_for_window(_window: &tao::window::Window) -> Option<(i32, i32, u32, u32)> {
    None
}

#[cfg(target_os = "windows")]
fn apply_window_opacity(window: &tao::window::Window, opacity: f64) {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, SetLayeredWindowAttributes, SetWindowLongW, GWL_EXSTYLE, LWA_ALPHA, WS_EX_LAYERED,
    };
    let Ok(handle) = window.window_handle() else { return };
    let hwnd = match handle.as_raw() {
        RawWindowHandle::Win32(h) => h.hwnd.get() as *mut core::ffi::c_void,
        _ => return,
    };
    let clamped = opacity.clamp(0.55, 1.0);
    let alpha = (clamped * 255.0).round() as u8;
    unsafe {
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
        if (ex as u32 & WS_EX_LAYERED) == 0 {
            SetWindowLongW(hwnd, GWL_EXSTYLE, (ex as u32 | WS_EX_LAYERED) as i32);
        }
        SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA);
    }
}

#[cfg(not(target_os = "windows"))]
fn apply_window_opacity(_window: &tao::window::Window, _opacity: f64) {}

#[cfg(target_os = "windows")]
fn trim_working_set() {
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, SetProcessWorkingSetSize};
    unsafe {
        let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);
    }
}

#[cfg(not(target_os = "windows"))]
fn trim_working_set() {}

// Exposes exact window.pywebview.api Promise interface + frameless drag region handling
const IPC_BRIDGE_JS: &str = r#"
(() => {
  let seq = 1;
  const pending = new Map();
  window.__tcResolve = (id, payload) => {
    const fn = pending.get(id);
    if (fn) {
      pending.delete(id);
      fn(payload);
    }
  };
  const call = (cmd, args = {}) => new Promise((resolve) => {
    const id = seq++;
    pending.set(id, resolve);
    window.ipc.postMessage(JSON.stringify({ id, cmd, args }));
  });
  window.pywebview = {
    api: {
      get_window_state: () => call("get_window_state"),
      toggle_on_top: () => call("toggle_on_top"),
      toggle_compact: () => call("toggle_compact"),
      toggle_maximize: () => call("toggle_maximize"),
      minimize_window: () => call("minimize_window"),
      resize_window: (width, height) => call("resize_window", { width, height }),
      set_window_opacity: (opacity) => call("set_window_opacity", { opacity }),
      close_window: () => call("close_window"),
      set_overlay_hotkey: (preset) => call("set_overlay_hotkey", { preset }),
      open_external: (url) => call("open_external", { url })
    }
  };
  document.addEventListener("mousedown", (e) => {
    if (e.button === 0 && e.target && e.target.classList && e.target.classList.contains("pywebview-drag-region")) {
      window.ipc.postMessage(JSON.stringify({ id: 0, cmd: "drag_window", args: {} }));
    }
  });
  window.dispatchEvent(new Event("pywebviewready"));
})();
"#;

fn resolve_data_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("data")))
        .unwrap_or_else(|| PathBuf::from("data"))
}

fn open_url_in_browser(url: &str) {
    if url.starts_with("http://") || url.starts_with("https://") {
        #[cfg(target_os = "windows")]
        {
            let _ = std::process::Command::new("cmd").args(["/C", "start", "", url]).spawn();
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let web_mode = args.iter().any(|a| a == "--web");
    let no_browser = args.iter().any(|a| a == "--no-browser");
    let port_arg: u16 = args
        .windows(2)
        .find(|w| w[0] == "--port")
        .and_then(|w| w[1].parse().ok())
        .unwrap_or(8765);

    let data_dir = resolve_data_dir();

    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .max_blocking_threads(4)
        .enable_all()
        .build()
        .expect("tokio runtime");

    let (bound_port, app_state): (u16, Arc<AppServerState>) = rt
        .block_on(start_http_server(data_dir, port_arg))
        .expect("failed to start HTTP server");

    let local_url = format!("http://127.0.0.1:{}", bound_port);

    if web_mode {
        println!("Terraria Companion (Rust) запущен: {}", local_url);
        for ip in get_lan_ips() {
            println!("Доступ по локальной сети: http://{}:{}", ip, bound_port);
        }
        if !no_browser {
            open_url_in_browser(&local_url);
        }
        loop {
            thread::sleep(std::time::Duration::from_secs(1));
        }
    }

    let init_st = app_state.state_store.get_state();
    let saved_hk = init_st
        .get("overlayHotkey")
        .and_then(|v| v.as_str())
        .unwrap_or("alt_t")
        .to_string();
    let saved_opacity = init_st
        .get("windowOpacity")
        .and_then(|v| v.as_f64())
        .unwrap_or(1.0)
        .clamp(0.60, 1.0);

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let window = WindowBuilder::new()
        .with_title("Terraria Companion — Помощник по Terraria 1.4.5+")
        .with_inner_size(LogicalSize::new(1340.0, 860.0))
        .with_min_inner_size(LogicalSize::new(380.0, 480.0))
        .with_decorations(false)
        .with_resizable(true)
        .build(&event_loop)
        .expect("create window");

    if saved_opacity < 0.995 {
        apply_window_opacity(&window, saved_opacity);
    }

    let ipc_proxy = proxy.clone();
    let webview = WebViewBuilder::new()
        .with_url(&local_url)
        .with_background_color((10, 10, 12, 255))
        .with_initialization_script(IPC_BRIDGE_JS)
        .with_ipc_handler(move |req| {
            if let Ok(v) = serde_json::from_str::<Value>(req.body()) {
                let id = v["id"].as_u64().unwrap_or(0);
                let cmd = v["cmd"].as_str().unwrap_or("").to_string();
                let args = v["args"].clone();
                let _ = ipc_proxy.send_event(UserEvent::IpcCall { id, cmd, args });
            }
        })
        .build(&window)
        .expect("create WebView2");

    let hk_ctrl = HotkeyController::start(saved_hk.clone(), proxy.clone());
    thread::sleep(std::time::Duration::from_millis(40));

    let mut win_state = WinState {
        on_top: false,
        compact: false,
        maximized: false,
        opacity: saved_opacity,
        normal_size: (1340, 860),
        hud_size: (396, 620),
        restore_bounds: None,
        hotkey_preset: saved_hk,
        hotkey_active: hk_ctrl.is_active(),
    };

    let mut is_hidden_by_hotkey = false;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;

        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                hk_ctrl.stop();
                if app_state.live_server.is_running() {
                    app_state.live_server.stop();
                }
                *control_flow = ControlFlow::Exit;
                std::process::exit(0);
            }
            Event::UserEvent(UserEvent::ToggleOverlay) => {
                if is_hidden_by_hotkey || !window.is_visible() {
                    window.set_visible(true);
                    window.set_minimized(false);
                    window.set_focus();
                    is_hidden_by_hotkey = false;
                } else {
                    window.set_visible(false);
                    is_hidden_by_hotkey = true;
                    trim_working_set();
                }
            }
            Event::UserEvent(UserEvent::IpcCall { id, cmd, args }) => {
                let reply: Value = match cmd.as_str() {
                    "drag_window" => {
                        let _ = window.drag_window();
                        Value::Null
                    }
                    "get_window_state" => {
                        win_state.hotkey_active = hk_ctrl.is_active();
                        win_state.to_json()
                    }
                    "toggle_on_top" => {
                        win_state.on_top = !win_state.on_top;
                        window.set_always_on_top(win_state.on_top);
                        win_state.to_json()
                    }
                    "toggle_compact" => {
                        if win_state.maximized {
                            win_state.maximized = false;
                        }
                        let scale = window.scale_factor();
                        let cur = window.inner_size().to_logical::<u32>(scale);
                        if win_state.compact {
                            win_state.hud_size = (cur.width.clamp(340, 560), cur.height.clamp(460, 920));
                            let (w, h) = win_state.normal_size;
                            window.set_inner_size(LogicalSize::new(w as f64, h as f64));
                            win_state.compact = false;
                        } else {
                            win_state.normal_size = (cur.width.max(480), cur.height.max(560));
                            let (hw, hh) = win_state.hud_size;
                            window.set_inner_size(LogicalSize::new(hw as f64, hh as f64));
                            win_state.compact = true;
                        }
                        win_state.to_json()
                    }
                    "set_window_opacity" => {
                        let op = args["opacity"].as_f64().unwrap_or(1.0).clamp(0.60, 1.0);
                        win_state.opacity = op;
                        apply_window_opacity(&window, op);
                        win_state.to_json()
                    }
                    "toggle_maximize" => {
                        if win_state.maximized {
                            if let Some((x, y, w, h)) = win_state.restore_bounds.take() {
                                window.set_outer_position(PhysicalPosition::new(x, y));
                                window.set_inner_size(PhysicalSize::new(w, h));
                            } else {
                                window.set_maximized(false);
                            }
                            win_state.maximized = false;
                        } else {
                            win_state.compact = false;
                            let pos = window.outer_position().unwrap_or(PhysicalPosition::new(100, 100));
                            let sz = window.inner_size();
                            win_state.restore_bounds = Some((pos.x, pos.y, sz.width, sz.height));
                            if let Some((wx, wy, ww, wh)) = get_working_area_for_window(&window) {
                                window.set_outer_position(PhysicalPosition::new(wx, wy));
                                window.set_inner_size(PhysicalSize::new(ww, wh));
                            } else {
                                window.set_maximized(true);
                            }
                            win_state.maximized = true;
                        }
                        win_state.to_json()
                    }
                    "minimize_window" => {
                        window.set_minimized(true);
                        trim_working_set();
                        json!(true)
                    }
                    "resize_window" => {
                        if !win_state.maximized {
                            let w = args["width"].as_u64().unwrap_or(1340).max(380) as u32;
                            let h = args["height"].as_u64().unwrap_or(860).max(480) as u32;
                            window.set_inner_size(LogicalSize::new(w as f64, h as f64));
                            if !win_state.compact {
                                win_state.normal_size = (w, h);
                            }
                        }
                        json!(true)
                    }
                    "set_overlay_hotkey" => {
                        let preset = args["preset"].as_str().unwrap_or("alt_t");
                        win_state.hotkey_preset = if matches!(preset, "alt_t" | "alt_q" | "f8" | "f9" | "f10" | "off") {
                            preset.to_string()
                        } else {
                            "alt_t".to_string()
                        };
                        win_state.hotkey_active = hk_ctrl.rebind(&win_state.hotkey_preset);
                        win_state.to_json()
                    }
                    "open_external" => {
                        if let Some(u) = args["url"].as_str() {
                            open_url_in_browser(u);
                        }
                        json!(true)
                    }
                    "close_window" => {
                        hk_ctrl.stop();
                        if app_state.live_server.is_running() {
                            app_state.live_server.stop();
                        }
                        *control_flow = ControlFlow::Exit;
                        std::process::exit(0);
                    }
                    _ => Value::Null,
                };

                if id > 0 {
                    let js = format!("window.__tcResolve && window.__tcResolve({}, {});", id, reply);
                    let _ = webview.evaluate_script(&js);
                }
            }
            _ => {}
        }
    });
}
