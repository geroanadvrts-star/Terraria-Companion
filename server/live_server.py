from __future__ import annotations

import os
import re
import subprocess
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any, Callable

from .terraria_save import get_steam_dir


BOSS_DEFEAT_PATTERNS: list[tuple[str, str, tuple[str, ...]]] = [
    ("king_slime", "Король слизней", ("king slime has been defeated", "король слизней был повержен", "король слизней повержен")),
    ("eye_of_cthulhu", "Глаз Ктулху", ("eye of cthulhu has been defeated", "глаз ктулху был повержен", "глаз ктулху повержен")),
    ("eater_of_worlds", "Пожиратель миров", ("eater of worlds has been defeated", "пожиратель миров был повержен", "пожиратель миров повержен")),
    ("brain_of_cthulhu", "Мозг Ктулху", ("brain of cthulhu has been defeated", "мозг ктулху был повержен", "мозг ктулху повержен")),
    ("queen_bee", "Королева пчёл", ("queen bee has been defeated", "королева пчёл была повержена", "королева пчел была повержена", "королева пчёл повержена", "королева пчел повержена")),
    ("skeletron", "Скелетрон", ("skeletron has been defeated", "скелетрон был повержен", "скелетрон повержен")),
    ("deerclops", "Циклоп-олень", ("deerclops has been defeated", "циклоп-олень был повержен", "циклоп-олень повержен")),
    (
        "wall_of_flesh",
        "Стена плоти",
        (
            "wall of flesh has been defeated",
            "стена плоти была повержена",
            "стена плоти повержена",
            "ancient spirits of light and dark have been released",
            "древние духи света и тьмы были выпущены",
        ),
    ),
    ("queen_slime", "Королева слизней", ("queen slime has been defeated", "королева слизней была повержена", "королева слизней повержена")),
    ("the_twins", "Близнецы", ("the twins have been defeated", "близнецы были повержены", "близнецы повержены")),
    ("the_destroyer", "Уничтожитель", ("the destroyer has been defeated", "уничтожитель был повержен", "уничтожитель повержен")),
    ("skeletron_prime", "Скелетрон Прайм", ("skeletron prime has been defeated", "скелетрон прайм был повержен", "скелетрон прайм повержен")),
    ("plantera", "Плантера", ("plantera has been defeated", "плантера была повержена", "плантера повержена")),
    ("golem", "Голем", ("golem has been defeated", "голем был повержен", "голем повержен")),
    ("duke_fishron", "Герцог Рыброн", ("duke fishron has been defeated", "герцог рыброн был повержен", "герцог рыброн повержен")),
    ("empress_of_light", "Императрица света", ("empress of light has been defeated", "императрица света была повержена", "императрица света повержена")),
    ("lunatic_cultist", "Лунатик-культист", ("lunatic cultist has been defeated", "лунатик-культист был повержен", "культист-лунатик был повержен")),
    ("moon_lord", "Лунный повелитель", ("moon lord has been defeated", "лунный повелитель был повержен", "лунный лорд был повержен")),
]

EVENT_DEFEAT_PATTERNS: list[tuple[str, str, tuple[str, ...]]] = [
    ("goblin_army", "Армия гоблинов", ("a goblin army has been defeated", "армия гоблинов была повержена", "армия гоблинов повержена")),
    ("frost_legion", "Морозный легион", ("the frost legion has been defeated", "морозный легион был повержен")),
    ("pirate_invasion", "Нашествие пиратов", ("the pirates have been defeated", "пираты были повержены", "нашествие пиратов отражено")),
    ("martian_madness", "Марсианское безумие", ("the martians have been defeated", "марсиане были повержены")),
    ("old_ones_army", "Армия Древних", ("the old one's army has been defeated", "армия древних была повержена")),
    ("pumpkin_moon", "Тыквенная луна", ("pumpking has been defeated", "тыквенный король был повержен")),
    ("frost_moon", "Морозная луна", ("ice queen has been defeated", "ледяная королева была повержена")),
    ("slime_rain", "Слизнепад", ("slime has stopped falling from the sky", "слизни перестали падать с неба")),
    ("lunar_events", "Лунные события", ("impending doom approaches", "надвигается неминуемая гибель")),
]

ALERT_PATTERNS: list[tuple[str, str, tuple[str, ...]]] = [
    ("spawn", "Босс пробудился", ("has awoken", "пробудился", "пробудилась", "пробудились")),
    ("event", "Кровавая луна", ("blood moon is rising", "кровавая луна восходит")),
    ("event", "Солнечное затмение", ("a solar eclipse is happening", "происходит солнечное затмение")),
    ("event", "Слизнепад", ("slime is falling from the sky", "слизни падают с неба")),
    ("event", "Армия гоблинов", ("a goblin army is approaching", "приближается армия гоблинов")),
    ("event", "Нашествие пиратов", ("pirates are approaching", "пираты приближаются")),
    ("event", "Марсианское безумие", ("martians are invading", "марсиане вторгаются")),
    ("event", "Лунные события", ("celestial creatures are invading", "небесные существа вторгаются")),
]


def find_terraria_server_exe() -> Path | None:
    """Locate official Steam TerrariaServer.exe across all Steam library folders."""
    candidates: list[Path] = []
    steam = get_steam_dir()
    if steam:
        candidates.append(steam)
        vdf = steam / "steamapps" / "libraryfolders.vdf"
        if vdf.is_file():
            try:
                text = vdf.read_text(encoding="utf-8", errors="ignore")
                for m in re.finditer(r'"path"\s+"([^"]+)"', text):
                    p = Path(m.group(1).replace("\\\\", "\\"))
                    if p not in candidates:
                        candidates.append(p)
            except Exception:
                pass

    for fallback in (
        Path(r"C:\Program Files (x86)\Steam"),
        Path(r"C:\Program Files\Steam"),
        Path(r"D:\Steam"),
        Path(r"D:\SteamLibrary"),
        Path(r"E:\SteamLibrary"),
    ):
        if fallback not in candidates:
            candidates.append(fallback)

    for lib in candidates:
        exe = lib / "steamapps" / "common" / "Terraria" / "TerrariaServer.exe"
        if exe.is_file():
            return exe.resolve()
    return None


def parse_live_line(raw_line: str) -> dict[str, Any] | None:
    """Classify a TerrariaServer.exe stdout line into a structured live event."""
    line = (raw_line or "").strip()
    if not line:
        return None
    # Strip leading TerrariaServer prompt prefixes like ": "
    clean = re.sub(r"^[:>\s]+", "", line).strip()
    if not clean:
        return None
    low = clean.lower()

    # Skip noisy progress percentage lines
    if re.fullmatch(r"(loading world data|settling liquids|saving world data|resetting game objects|validating world save)[:\s\d%\.]*", low):
        return None

    for boss_id, label, needles in BOSS_DEFEAT_PATTERNS:
        if any(n in low for n in needles):
            return {"kind": "boss_kill", "bossId": boss_id, "label": label, "text": clean}

    for event_id, label, needles in EVENT_DEFEAT_PATTERNS:
        if any(n in low for n in needles):
            return {"kind": "event_kill", "eventId": event_id, "label": label, "text": clean}

    if "has joined" in low or "присоединился" in low or "присоединилась" in low:
        m = re.match(r"^(.+?)\s+(?:has joined|присоединил)", clean, flags=re.IGNORECASE)
        player = m.group(1).strip() if m else ""
        return {"kind": "player_join", "player": player, "label": player or "Игрок", "text": clean}

    if "has left" in low or "покинул" in low or "покинула" in low:
        m = re.match(r"^(.+?)\s+(?:has left|покинул)", clean, flags=re.IGNORECASE)
        player = m.group(1).strip() if m else ""
        return {"kind": "player_leave", "player": player, "label": player or "Игрок", "text": clean}

    if "listening on port" in low or "server started" in low or "сервер запущен" in low:
        return {"kind": "ready", "label": "Сервер готов", "text": clean}

    if "world saved" in low or "мир сохранён" in low or "мир сохранен" in low:
        return {"kind": "saved", "label": "Мир сохранён", "text": clean}

    for kind, label, needles in ALERT_PATTERNS:
        if any(n in low for n in needles):
            return {"kind": kind, "label": label, "text": clean}

    return None


class LiveServerManager:
    """Manages an optional official TerrariaServer.exe process for instant (<0.1s) live kill tracking."""

    def __init__(
        self,
        on_boss_kill: Callable[[str, str, str | None], None],
        on_event_kill: Callable[[str, str, str | None], None],
        on_world_saved: Callable[[str | None], None] | None = None,
    ) -> None:
        self._on_boss_kill = on_boss_kill
        self._on_event_kill = on_event_kill
        self._on_world_saved = on_world_saved
        self._lock = threading.RLock()
        self._proc: subprocess.Popen[bytes] | None = None
        self._reader_thread: threading.Thread | None = None
        self._world_path: str | None = None
        self._world_id: str | None = None
        self._world_name: str | None = None
        self._port: int = 7777
        self._steam: bool = True
        self._ready: bool = False
        self._started_at: int = 0
        self._last_auto_save: float = 0.0
        self._players: set[str] = set()
        self._events: deque[dict[str, Any]] = deque(maxlen=80)
        self._last_error: str | None = None

    def _push_event(self, kind: str, title: str, text: str, extra: dict[str, Any] | None = None) -> None:
        ev: dict[str, Any] = {
            "id": f"ev-{int(time.time() * 1000)}-{len(self._events)}",
            "ts": int(time.time()),
            "kind": kind,
            "title": title,
            "text": text,
        }
        if extra:
            ev.update(extra)
        with self._lock:
            self._events.appendleft(ev)

    def is_running(self) -> bool:
        with self._lock:
            return self._proc is not None and self._proc.poll() is None

    def status(self) -> dict[str, Any]:
        exe = find_terraria_server_exe()
        with self._lock:
            running = self._proc is not None and self._proc.poll() is None
            return {
                "available": exe is not None,
                "serverExe": str(exe) if exe else None,
                "running": running,
                "ready": running and self._ready,
                "worldPath": self._world_path if running else None,
                "worldId": self._world_id if running else None,
                "worldName": self._world_name if running else None,
                "port": self._port,
                "steam": self._steam,
                "startedAt": self._started_at if running else 0,
                "players": sorted(self._players) if running else [],
                "events": list(self._events)[:40],
                "lastError": self._last_error,
            }

    def start(
        self,
        world_path: str,
        world_id: str | None = None,
        world_name: str | None = None,
        port: int = 7777,
        password: str = "",
        max_players: int = 8,
        steam: bool = True,
    ) -> dict[str, Any]:
        exe = find_terraria_server_exe()
        if exe is None:
            raise FileNotFoundError("TerrariaServer.exe не найден в библиотеках Steam.")
        wp = Path(world_path)
        if not wp.is_file():
            raise FileNotFoundError(f"Файл мира .wld не найден: {wp}")

        with self._lock:
            if self._proc is not None and self._proc.poll() is None:
                raise RuntimeError("Живой сервер уже запущен — сначала остановите текущий.")

            cmd = [
                str(exe),
                "-world",
                str(wp.resolve()),
                "-port",
                str(max(1024, min(65535, int(port or 7777)))),
                "-maxplayers",
                str(max(1, min(16, int(max_players or 8)))),
            ]
            if steam:
                cmd.extend(["-steam", "-lobby", "friends"])
            if password.strip():
                cmd.extend(["-pass", password.strip()])

            creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            self._proc = subprocess.Popen(
                cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                cwd=str(exe.parent),
                creationflags=creation_flags,
            )
            self._world_path = str(wp.resolve())
            self._world_id = world_id
            self._world_name = world_name or wp.stem
            self._port = int(port or 7777)
            self._steam = bool(steam)
            self._ready = False
            self._started_at = int(time.time())
            self._players.clear()
            self._events.clear()
            self._last_error = None
            self._push_event("info", "Запуск сервера", f"Загружаем мир «{self._world_name}» ({'Steam Friends' if steam else 'LAN'})...")

            self._reader_thread = threading.Thread(target=self._read_loop, args=(self._proc,), daemon=True)
            self._reader_thread.start()

        return self.status()

    def _decode_line(self, raw: bytes) -> str:
        for enc in ("utf-8", "cp866", "cp1251"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", errors="replace")

    def _send_unlocked(self, text: str) -> bool:
        if self._proc is None or self._proc.poll() is not None or self._proc.stdin is None:
            return False
        try:
            self._proc.stdin.write((text.rstrip("\r\n") + "\r\n").encode("utf-8"))
            self._proc.stdin.flush()
            return True
        except Exception:
            return False

    def send_command(self, cmd: str) -> bool:
        with self._lock:
            return self._send_unlocked(cmd)

    def save_now(self) -> bool:
        with self._lock:
            ok = self._send_unlocked("save")
            if ok:
                self._last_auto_save = time.time()
                self._push_event("info", "Сохранение", "Отправлена команда сохранения мира на диск...")
            return ok

    def stop(self) -> dict[str, Any]:
        proc_to_wait: subprocess.Popen[bytes] | None = None
        with self._lock:
            if self._proc is not None and self._proc.poll() is None:
                self._push_event("info", "Остановка", "Сохраняем мир и останавливаем сервер...")
                self._send_unlocked("exit")
                proc_to_wait = self._proc

        if proc_to_wait is not None:
            try:
                proc_to_wait.wait(timeout=5.0)
            except subprocess.TimeoutExpired:
                try:
                    proc_to_wait.terminate()
                    proc_to_wait.wait(timeout=2.0)
                except Exception:
                    try:
                        proc_to_wait.kill()
                    except Exception:
                        pass

        with self._lock:
            self._proc = None
            self._ready = False
            self._players.clear()
        return self.status()

    def _read_loop(self, proc: subprocess.Popen[bytes]) -> None:
        assert proc.stdout is not None
        try:
            for raw in iter(proc.stdout.readline, b""):
                if not raw:
                    break
                line = self._decode_line(raw).strip()
                if not line:
                    continue
                parsed = parse_live_line(line)
                if not parsed:
                    continue
                kind = parsed["kind"]

                if kind == "ready":
                    with self._lock:
                        self._ready = True
                    self._push_event("ready", "Сервер онлайн", f"Можно заходить через Steam или 127.0.0.1:{self._port}")
                elif kind == "boss_kill":
                    boss_id = parsed["bossId"]
                    label = parsed["label"]
                    self._push_event("boss_kill", f"Босс повержен: {label}", parsed["text"], {"bossId": boss_id})
                    try:
                        self._on_boss_kill(boss_id, label, self._world_id)
                    except Exception:
                        pass
                    # Auto-save .wld immediately after boss defeat so .wld on disk stays fresh!
                    now = time.time()
                    with self._lock:
                        if now - self._last_auto_save > 3.0:
                            self._last_auto_save = now
                            self._send_unlocked("save")
                elif kind == "event_kill":
                    event_id = parsed["eventId"]
                    label = parsed["label"]
                    self._push_event("event_kill", f"Событие пройдено: {label}", parsed["text"], {"eventId": event_id})
                    try:
                        self._on_event_kill(event_id, label, self._world_id)
                    except Exception:
                        pass
                    now = time.time()
                    with self._lock:
                        if now - self._last_auto_save > 3.0:
                            self._last_auto_save = now
                            self._send_unlocked("save")
                elif kind == "player_join":
                    p = parsed.get("player") or ""
                    if p:
                        with self._lock:
                            self._players.add(p)
                    self._push_event("player_join", f"Зашёл игрок: {p or 'Игрок'}", parsed["text"])
                elif kind == "player_leave":
                    p = parsed.get("player") or ""
                    if p:
                        with self._lock:
                            self._players.discard(p)
                    self._push_event("player_leave", f"Вышел игрок: {p or 'Игрок'}", parsed["text"])
                elif kind == "saved":
                    self._push_event("saved", "Мир сохранён", parsed["text"])
                    if self._on_world_saved:
                        try:
                            self._on_world_saved(self._world_id)
                        except Exception:
                            pass
                elif kind in ("spawn", "event"):
                    self._push_event(kind, parsed["label"], parsed["text"])
        except Exception as exc:
            with self._lock:
                self._last_error = str(exc)
        finally:
            code = proc.poll()
            with self._lock:
                if self._proc is proc:
                    self._ready = False
                    self._players.clear()
            self._push_event("info", "Сервер остановлен", f"Процесс TerrariaServer.exe завершён (код {code}).")
