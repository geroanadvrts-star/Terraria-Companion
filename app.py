from __future__ import annotations

import argparse
import ctypes
import ctypes.wintypes as wintypes
import os
import sys
import threading
import time
import webbrowser
from pathlib import Path

from server.http_server import CompanionServer, get_lan_ips


HOTKEY_PRESETS: dict[str, tuple[int, int, str]] = {
    # preset_id: (modifiers, virtual_key, human_label)
    # MOD_ALT = 0x0001, MOD_NOREPEAT = 0x4000
    "alt_t": (0x0001 | 0x4000, 0x54, "Alt + T"),
    "f9": (0x4000, 0x78, "F9"),
    "f10": (0x4000, 0x79, "F10"),
}
WM_HOTKEY = 0x0312
WM_QUIT = 0x0012
WM_USER_REBIND = 0x0401
HOTKEY_ID = 0x5443  # 'TC'


class DesktopApi:
    def __init__(self, initial_hotkey: str = "alt_t") -> None:
        self._window = None
        self.on_top = False
        self.compact = False
        self.maximized = False
        self._normal_size = (1340, 860)
        self._restore_bounds: tuple[int, int, int, int] | None = None
        self._hotkey_preset = initial_hotkey if initial_hotkey in (*HOTKEY_PRESETS.keys(), "off") else "alt_t"
        self._hotkey_registered = False
        self._hk_thread: threading.Thread | None = None
        self._hk_thread_id: int | None = None
        self._hk_ready = threading.Event()
        self._hk_rebind_done = threading.Event()
        self._hk_stop = False

    def bind(self, window) -> None:
        self._window = window

    def _winforms_form(self):
        if self._window is None:
            return None
        try:
            from webview.platforms.winforms import BrowserView  # type: ignore

            return BrowserView.instances.get(self._window.uid)
        except Exception:
            return None

    def _ui_invoke(self, fn) -> bool:
        form = self._winforms_form()
        if form is None:
            return False
        try:
            from System import Func, Type  # type: ignore

            def _wrapped():
                fn(form)

            form.Invoke(Func[Type](_wrapped))
            return True
        except Exception:
            return False

    def _apply_on_top(self, on_top: bool) -> None:
        # Thread-safe TopMost update (pywebview's built-in setter touches WinForms cross-thread and crashes!)
        def _set(form):
            form.TopMost = bool(on_top)

        if not self._ui_invoke(_set):
            if self._window is not None:
                try:
                    self._window.on_top = bool(on_top)
                except Exception:
                    pass

    def get_window_state(self) -> dict:
        lbl = HOTKEY_PRESETS[self._hotkey_preset][2] if self._hotkey_preset in HOTKEY_PRESETS else "Выкл"
        return {
            "isDesktop": True,
            "onTop": self.on_top,
            "compact": self.compact,
            "maximized": self.maximized,
            "overlayHotkey": self._hotkey_preset,
            "overlayHotkeyLabel": lbl,
            "overlayHotkeyActive": self._hotkey_registered,
        }

    def start_hotkey_listener(self) -> None:
        if sys.platform != "win32" or self._hk_thread is not None:
            return
        self._hk_stop = False
        self._hk_ready.clear()
        self._hk_thread = threading.Thread(target=self._hotkey_loop, name="OverlayHotkey", daemon=True)
        self._hk_thread.start()
        self._hk_ready.wait(timeout=1.5)

    def stop_hotkey_listener(self) -> None:
        self._hk_stop = True
        if sys.platform == "win32" and self._hk_thread_id:
            try:
                ctypes.windll.user32.PostThreadMessageW(self._hk_thread_id, WM_QUIT, 0, 0)
            except Exception:
                pass
        self._hk_thread = None
        self._hk_thread_id = None
        self._hotkey_registered = False

    def _hotkey_loop(self) -> None:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        self._hk_thread_id = int(kernel32.GetCurrentThreadId())
        msg = wintypes.MSG()
        # Force creation of this thread's Win32 message queue before RegisterHotKey / PostThreadMessageW
        user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)

        def _apply_binding() -> None:
            try:
                user32.UnregisterHotKey(None, HOTKEY_ID)
            except Exception:
                pass
            self._hotkey_registered = False
            preset = HOTKEY_PRESETS.get(self._hotkey_preset)
            if preset:
                mods, vk, _ = preset
                try:
                    self._hotkey_registered = bool(user32.RegisterHotKey(None, HOTKEY_ID, mods, vk))
                except Exception:
                    self._hotkey_registered = False

        _apply_binding()
        self._hk_ready.set()

        while not self._hk_stop:
            ret = user32.GetMessageW(ctypes.byref(msg), None, 0, 0)
            if ret <= 0:
                break
            if msg.message == WM_USER_REBIND:
                _apply_binding()
                self._hk_rebind_done.set()
            elif msg.message == WM_HOTKEY and msg.wParam == HOTKEY_ID:
                self.toggle_overlay_visibility()

        try:
            user32.UnregisterHotKey(None, HOTKEY_ID)
        except Exception:
            pass
        self._hotkey_registered = False

    def set_overlay_hotkey(self, preset: str) -> dict:
        clean = str(preset or "off").strip().lower()
        if clean not in (*HOTKEY_PRESETS.keys(), "off"):
            clean = "off"
        self._hotkey_preset = clean
        if sys.platform == "win32":
            if self._hk_thread is None:
                self.start_hotkey_listener()
            elif self._hk_thread_id:
                self._hk_rebind_done.clear()
                try:
                    ctypes.windll.user32.PostThreadMessageW(self._hk_thread_id, WM_USER_REBIND, 0, 0)
                    self._hk_rebind_done.wait(timeout=1.0)
                except Exception:
                    pass
        return self.get_window_state()

    def toggle_overlay_visibility(self) -> bool:
        def _toggle(form):
            import System.Windows.Forms as WinForms  # type: ignore

            is_shown = bool(form.Visible) and form.WindowState != WinForms.FormWindowState.Minimized
            if is_shown:
                form.Hide()
            else:
                form.Show()
                if form.WindowState == WinForms.FormWindowState.Minimized:
                    form.WindowState = WinForms.FormWindowState.Normal
                prev_top = bool(form.TopMost)
                form.TopMost = True
                form.BringToFront()
                form.Activate()
                try:
                    ctypes.windll.user32.SetForegroundWindow(int(form.Handle.ToInt64()))
                except Exception:
                    pass
                form.TopMost = bool(self.on_top or prev_top)

        return self._ui_invoke(_toggle)

    def toggle_on_top(self) -> dict:
        self.on_top = not self.on_top
        self._apply_on_top(self.on_top)
        return self.get_window_state()

    def toggle_compact(self) -> dict:
        self.compact = not self.compact
        if self._window is not None:
            if self.compact:
                if self.maximized:
                    self.toggle_maximize()
                self._window.resize(500, 780)
                if not self.on_top:
                    self.on_top = True
                    self._apply_on_top(True)
            else:
                self._window.resize(*self._normal_size)
        return self.get_window_state()

    def minimize_window(self) -> bool:
        if self._window is not None:
            self._window.minimize()
            return True
        return False

    def toggle_maximize(self) -> dict:
        if self._window is None:
            return self.get_window_state()

        # Respect Windows Taskbar via Screen.WorkingArea (frameless FormWindowState.Maximized covers taskbar!)
        def _toggle(form):
            import System.Windows.Forms as WinForms  # type: ignore

            if self.maximized:
                if self._restore_bounds:
                    x, y, w, h = self._restore_bounds
                    form.SetBounds(x, y, w, h)
                else:
                    form.WindowState = WinForms.FormWindowState.Normal
                self.maximized = False
            else:
                if self.compact:
                    self.compact = False
                self._restore_bounds = (int(form.Left), int(form.Top), int(form.Width), int(form.Height))
                wa = WinForms.Screen.FromControl(form).WorkingArea
                form.WindowState = WinForms.FormWindowState.Normal
                form.SetBounds(int(wa.X), int(wa.Y), int(wa.Width), int(wa.Height))
                self.maximized = True

        if not self._ui_invoke(_toggle):
            if self.maximized:
                self._window.restore()
                self.maximized = False
            else:
                self._window.maximize()
                self.maximized = True

        return self.get_window_state()

    def resize_window(self, width: int, height: int) -> bool:
        if self._window is not None and not self.maximized:
            w = max(480, int(width))
            h = max(560, int(height))
            self._window.resize(w, h)
            if not self.compact:
                self._normal_size = (w, h)
            return True
        return False

    def close_window(self) -> bool:
        self.stop_hotkey_listener()
        if self._window is not None:
            if not self._ui_invoke(lambda form: form.Close()):
                try:
                    self._window.destroy()
                except Exception:
                    pass
            return True
        return False

    def open_external(self, url: str) -> bool:
        if url.startswith("http://") or url.startswith("https://"):
            webbrowser.open(url)
            return True
        return False


def main() -> None:
    parser = argparse.ArgumentParser(description="Terraria Companion — Помощник по Terraria 1.4.5+")
    parser.add_argument("--web", action="store_true", help="Открыть в браузере вместо отдельного окна")
    parser.add_argument("--port", type=int, default=8765, help="Порт локального сервера (по умолчанию 8765)")
    parser.add_argument("--no-browser", action="store_true", help="Не открывать браузер автоматически (с --web)")
    args = parser.parse_args()

    if getattr(sys, "frozen", False):
        resource_dir = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
        data_dir = Path(sys.executable).resolve().parent / "data"
    else:
        resource_dir = Path(__file__).resolve().parent
        data_dir = resource_dir / "data"

    server = CompanionServer(root_dir=resource_dir, port=args.port, data_dir=data_dir)
    port = server.start()
    local_url = f"http://127.0.0.1:{port}"

    if args.web:
        print(f"Terraria Companion запущен: {local_url}")
        for ip in get_lan_ips():
            print(f"Доступ по локальной сети (для кооператива / телефона): http://{ip}:{port}")
        if not args.no_browser:
            webbrowser.open(local_url)
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        finally:
            server.stop()
        return

    try:
        import webview  # type: ignore

        webview.settings["DRAG_REGION_DIRECT_TARGET_ONLY"] = True
        icon_file = resource_dir / "web" / "assets" / "app_icon.ico"
        saved_hk = str(server.state_store.get_state().get("overlayHotkey") or "alt_t")
        api = DesktopApi(initial_hotkey=saved_hk)
        window = webview.create_window(
            title="Terraria Companion — Помощник по Terraria 1.4.5+",
            url=local_url,
            width=1340,
            height=860,
            min_size=(480, 560),
            background_color="#0a0a0c",
            frameless=True,
            easy_drag=False,
            js_api=api,
            text_select=True,
        )
        api.bind(window)
        api.start_hotkey_listener()
        try:
            webview.start(debug=False, icon=str(icon_file) if icon_file.is_file() else None)
        finally:
            api.stop_hotkey_listener()
    except Exception as exc:
        print(f"Не удалось открыть десктопное окно ({exc}), открываю в браузере: {local_url}", file=sys.stderr)
        webbrowser.open(local_url)
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
    finally:
        server.stop()
    if not args.web:
        os._exit(0)


if __name__ == "__main__":
    main()
