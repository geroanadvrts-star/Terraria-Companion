from __future__ import annotations

import argparse
import sys
import time
import webbrowser
from pathlib import Path

from server.http_server import CompanionServer, get_lan_ips


class DesktopApi:
    def __init__(self) -> None:
        self._window = None
        self.on_top = False
        self.compact = False
        self.maximized = False
        self._normal_size = (1340, 860)
        self._restore_bounds: tuple[int, int, int, int] | None = None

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
        return {
            "isDesktop": True,
            "onTop": self.on_top,
            "compact": self.compact,
            "maximized": self.maximized,
        }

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
        if self._window is not None:
            self._window.destroy()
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
        api = DesktopApi()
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
        webview.start(debug=False, icon=str(icon_file) if icon_file.is_file() else None)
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


if __name__ == "__main__":
    main()
