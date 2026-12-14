from __future__ import annotations

import json
import mimetypes
import socket
import threading
import time
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from .search_engine import get_search_engine
from .state_store import StateStore
from .terraria_player import discover_player_files, parse_player_file
from .terraria_save import (
    compute_auto_craft_matches,
    discover_world_files,
    parse_world_chests,
    parse_world_file,
)
from .wiki_client import WikiClient


def get_lan_ips() -> list[str]:
    ips: list[str] = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.5)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith("127."):
            ips.append(ip)
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except Exception:
        pass
    return ips


class CompanionServer:
    def __init__(self, root_dir: Path, port: int = 8765, data_dir: Path | None = None) -> None:
        self.root_dir = root_dir
        self.web_dir = root_dir / "web"
        self.data_dir = data_dir if data_dir is not None else (root_dir / "data")
        self.state_store = StateStore(self.data_dir)
        self.wiki_client = WikiClient(self.data_dir)
        self.port = port
        self.httpd: ThreadingHTTPServer | None = None
        self.thread: threading.Thread | None = None
        self._stop_event = threading.Event()
        self._watcher_thread: threading.Thread | None = None

    def _watch_linked_saves(self) -> None:
        """Background watcher: polls linked .wld & .plr mtimes every 2.5s and auto-syncs."""
        last_seen_worlds: dict[str, tuple[float, int]] = {}
        last_seen_player: tuple[str, float, int] | None = None

        while not self._stop_event.wait(2.5):
            try:
                state = self.state_store.get_state()
                # 1. Watch linked .wld files
                for wid, world in (state.get("worlds") or {}).items():
                    save_path = world.get("linkedSavePath")
                    if not save_path or not world.get("autoSync", True):
                        continue
                    p = Path(save_path)
                    if not p.is_file():
                        continue
                    st = p.stat()
                    sig = (st.st_mtime, st.st_size)
                    prev_mtime = (world.get("gameMeta") or {}).get("fileMtime", 0)
                    if wid not in last_seen_worlds:
                        last_seen_worlds[wid] = sig
                        if int(st.st_mtime) > int(prev_mtime):
                            parsed = parse_world_file(p)
                            self.state_store.apply_world_sync(parsed, world_id=wid, is_auto=True)
                        continue
                    if sig != last_seen_worlds[wid]:
                        time.sleep(0.5)
                        st2 = p.stat()
                        last_seen_worlds[wid] = (st2.st_mtime, st2.st_size)
                        parsed = parse_world_file(p)
                        self.state_store.apply_world_sync(parsed, world_id=wid, is_auto=True)

                # 2. Watch linked .plr character file
                plr_path = state.get("linkedPlayerPath")
                if plr_path:
                    pp = Path(plr_path)
                    if pp.is_file():
                        pst = pp.stat()
                        psig = (str(pp), pst.st_mtime, pst.st_size)
                        prev_pmtime = (state.get("playerMeta") or {}).get("fileMtime", 0)
                        if last_seen_player is None:
                            last_seen_player = psig
                            if int(pst.st_mtime) > int(prev_pmtime):
                                self.state_store.apply_player_sync(parse_player_file(pp))
                        elif psig != last_seen_player:
                            time.sleep(0.4)
                            pst2 = pp.stat()
                            last_seen_player = (str(pp), pst2.st_mtime, pst2.st_size)
                            self.state_store.apply_player_sync(parse_player_file(pp))
            except Exception:
                pass

    def start(self) -> int:
        server_ref = self

        class RequestHandler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:
                pass

            def _send_json(self, data: Any, status: int = 200) -> None:
                body = json.dumps(data, ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)

            def _read_json_body(self) -> dict[str, Any]:
                length = int(self.headers.get("Content-Length", "0") or "0")
                if length <= 0:
                    return {}
                raw = self.rfile.read(length).decode("utf-8", errors="replace")
                return json.loads(raw) if raw.strip() else {}

            def _serve_static(self, rel_path: str) -> None:
                rel = rel_path.lstrip("/") or "index.html"
                target = (server_ref.web_dir / rel).resolve()
                web_root = server_ref.web_dir.resolve()
                if not str(target).startswith(str(web_root)) or not target.is_file():
                    self.send_error(HTTPStatus.NOT_FOUND, "File not found")
                    return

                mime, _ = mimetypes.guess_type(str(target))
                if target.suffix == ".js":
                    mime = "application/javascript; charset=utf-8"
                elif target.suffix == ".css":
                    mime = "text/css; charset=utf-8"
                elif target.suffix == ".html":
                    mime = "text/html; charset=utf-8"
                elif not mime:
                    mime = "application/octet-stream"

                content = target.read_bytes()
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(content)))
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                self.wfile.write(content)

            def do_GET(self) -> None:
                parsed = urllib.parse.urlparse(self.path)
                path = parsed.path
                qs = urllib.parse.parse_qs(parsed.query)

                try:
                    if path == "/api/health":
                        self._send_json({"ok": True, "version": "1.4.5+"})
                        return

                    if path == "/api/network":
                        ips = get_lan_ips()
                        self._send_json(
                            {
                                "port": server_ref.port,
                                "localUrl": f"http://127.0.0.1:{server_ref.port}",
                                "lanUrls": [f"http://{ip}:{server_ref.port}" for ip in ips],
                            }
                        )
                        return

                    if path == "/api/state":
                        self._send_json(server_ref.state_store.get_state())
                        return

                    if path == "/api/game/worlds":
                        worlds = discover_world_files()
                        self._send_json({"worlds": worlds})
                        return

                    if path == "/api/game/players":
                        players = discover_player_files()
                        self._send_json({"players": players})
                        return

                    if path == "/api/game/craft-matches":
                        st = server_ref.state_store.get_state()
                        p_locs = (st.get("playerMeta") or {}).get("itemLocations") or {}
                        c_locs: dict[str, list[str]] = {}
                        active_w = (st.get("worlds") or {}).get(st.get("activeWorldId")) or {}
                        save_path = active_w.get("linkedSavePath")
                        # Only auto-match NAMED chests from world (avoids spoiling unlooted natural cave chests!)
                        if save_path and Path(save_path).is_file():
                            try:
                                ch_data = parse_world_chests(save_path)
                                for ch in ch_data["chests"]:
                                    if ch["name"]:
                                        for it in ch["items"]:
                                            k = str(it["id"])
                                            c_locs.setdefault(k, [])
                                            lbl = f"Сундук «{ch['name']}»"
                                            if lbl not in c_locs[k]:
                                                c_locs[k].append(lbl)
                            except Exception:
                                pass
                        matches = compute_auto_craft_matches(p_locs, c_locs)
                        self._send_json({"matches": matches})
                        return

                    if path == "/api/game/inventory":
                        q = (qs.get("q") or [""])[0].strip().lower()
                        include_all_chests = (qs.get("includeAll") or ["0"])[0] in ("1", "true", "yes")
                        st = server_ref.state_store.get_state()

                        player_items: list[dict[str, Any]] = []
                        plr_name = None
                        plr_path = st.get("linkedPlayerPath")
                        search_engine = get_search_engine()
                        if plr_path and Path(plr_path).is_file():
                            try:
                                pl = parse_player_file(plr_path)
                                plr_name = pl["name"]
                                for it in pl["items"]:
                                    if not q or search_engine.matches_item_query(it["id"], it["name"], q) or q in it["location"].lower():
                                        player_items.append(it)
                            except Exception:
                                pass

                        world_chests: list[dict[str, Any]] = []
                        world_title = None
                        total_chests = 0
                        named_chests_count = 0
                        active_w = (st.get("worlds") or {}).get(st.get("activeWorldId")) or {}
                        save_path = active_w.get("linkedSavePath")
                        if save_path and Path(save_path).is_file():
                            try:
                                ch_data = parse_world_chests(save_path)
                                world_title = ch_data["worldTitle"]
                                total_chests = ch_data["nonEmptyChests"]
                                for ch in ch_data["chests"]:
                                    if ch["name"]:
                                        named_chests_count += 1
                                    if not include_all_chests and not ch["name"]:
                                        continue
                                    matched_items = [
                                        it for it in ch["items"]
                                        if not q or search_engine.matches_item_query(it["id"], it["name"], q) or q in ch["label"].lower()
                                    ]
                                    if matched_items:
                                        world_chests.append(
                                            {
                                                "name": ch["name"],
                                                "label": ch["label"],
                                                "coords": ch["coords"],
                                                "items": matched_items,
                                            }
                                        )
                            except Exception:
                                pass

                        self._send_json(
                            {
                                "playerLinked": bool(plr_name),
                                "playerName": plr_name,
                                "playerItems": player_items[:250],
                                "worldLinked": bool(world_title),
                                "worldTitle": world_title,
                                "totalChests": total_chests,
                                "namedChestsCount": named_chests_count,
                                "worldChests": world_chests[:120],
                            }
                        )
                        return

                    if path == "/api/wiki/sprite":
                        title = (qs.get("title") or [""])[0]
                        item_id_raw = (qs.get("id") or [""])[0]
                        if item_id_raw.isdigit():
                            ent = get_search_engine().get_by_id(int(item_id_raw))
                            if ent and ent.get("en"):
                                title = ent["en"]
                        if not title:
                            self.send_error(HTTPStatus.BAD_REQUEST, "Missing title")
                            return
                        try:
                            data, ct = server_ref.wiki_client.fetch_sprite_by_title(title)
                            self.send_response(HTTPStatus.OK)
                            self.send_header("Content-Type", ct)
                            self.send_header("Content-Length", str(len(data)))
                            self.send_header("Cache-Control", "public, max-age=2592000")
                            self.end_headers()
                            self.wfile.write(data)
                        except FileNotFoundError:
                            self.send_response(HTTPStatus.NO_CONTENT)
                            self.end_headers()
                        return

                    if path == "/api/wiki/img":
                        img_url = (qs.get("url") or [""])[0]
                        if not img_url:
                            self.send_error(HTTPStatus.BAD_REQUEST, "Missing url")
                            return
                        data, ct = server_ref.wiki_client.fetch_image(img_url)
                        self.send_response(HTTPStatus.OK)
                        self.send_header("Content-Type", ct)
                        self.send_header("Content-Length", str(len(data)))
                        self.send_header("Cache-Control", "public, max-age=604800")
                        self.end_headers()
                        self.wfile.write(data)
                        return

                    if path == "/api/wiki/suggest":
                        q = (qs.get("q") or [""])[0]
                        limit = int((qs.get("limit") or ["12"])[0])
                        results = server_ref.wiki_client.local_suggest(q, limit=min(max(limit, 1), 25))
                        self._send_json({"query": q, "results": results})
                        return

                    if path == "/api/wiki/search":
                        q = (qs.get("q") or [""])[0]
                        lang = (qs.get("lang") or ["ru"])[0]
                        limit = int((qs.get("limit") or ["12"])[0])
                        data = server_ref.wiki_client.search(q, lang=lang, limit=min(max(limit, 1), 25))
                        self._send_json(data)
                        return

                    if path == "/api/wiki/article":
                        title = (qs.get("title") or [""])[0]
                        lang = (qs.get("lang") or ["ru"])[0]
                        refresh = (qs.get("refresh") or ["0"])[0] in ("1", "true", "yes")
                        article = server_ref.wiki_client.get_article(title, lang=lang, refresh=refresh)
                        self._send_json(article)
                        return

                    if path.startswith("/api/"):
                        self._send_json({"error": "Неизвестный API-маршрут"}, status=404)
                        return

                    self._serve_static(path)
                except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
                    return
                except FileNotFoundError as exc:
                    self._send_json({"error": str(exc)}, status=404)
                except ValueError as exc:
                    self._send_json({"error": str(exc)}, status=400)
                except Exception as exc:
                    self._send_json({"error": f"Ошибка сервера: {exc}"}, status=500)

            def do_POST(self) -> None:
                parsed = urllib.parse.urlparse(self.path)
                path = parsed.path
                try:
                    body = self._read_json_body()
                    if path == "/api/state":
                        updated = server_ref.state_store.update_state(body)
                        self._send_json(updated)
                        return

                    if path == "/api/worlds":
                        name = str(body.get("name") or "Новый мир")
                        difficulty = str(body.get("difficulty") or "expert")
                        evil = str(body.get("evil") or "corruption")
                        updated = server_ref.state_store.create_world(name, difficulty, evil)
                        self._send_json(updated)
                        return

                    if path == "/api/game/link":
                        save_path = str(body.get("path") or "").strip()
                        if not save_path:
                            self._send_json({"error": "Не указан путь к файлу .wld"}, status=400)
                            return
                        wid = body.get("worldId")
                        sync_name = bool(body.get("syncName", True))
                        parsed_world = parse_world_file(save_path)
                        updated = server_ref.state_store.apply_world_sync(
                            parsed_world, world_id=wid, sync_name=sync_name, is_auto=False
                        )
                        self._send_json(updated)
                        return

                    if path == "/api/game/sync":
                        wid = body.get("worldId")
                        st = server_ref.state_store.get_state()
                        target_wid = wid or st["activeWorldId"]
                        w = st["worlds"].get(target_wid) or {}
                        save_path = w.get("linkedSavePath")
                        if not save_path:
                            self._send_json({"error": "К этому профилю не привязан файл мира .wld"}, status=400)
                            return
                        parsed_world = parse_world_file(save_path)
                        updated = server_ref.state_store.apply_world_sync(
                            parsed_world, world_id=target_wid, sync_name=False, is_auto=False
                        )
                        self._send_json(updated)
                        return

                    if path == "/api/game/unlink":
                        wid = body.get("worldId")
                        updated = server_ref.state_store.unlink_world_save(world_id=wid)
                        self._send_json(updated)
                        return

                    if path == "/api/game/player/link":
                        plr_path = str(body.get("path") or "").strip()
                        if not plr_path:
                            self._send_json({"error": "Не указан путь к файлу .plr"}, status=400)
                            return
                        parsed_plr = parse_player_file(plr_path)
                        updated = server_ref.state_store.apply_player_sync(parsed_plr)
                        self._send_json(updated)
                        return

                    if path == "/api/game/player/sync":
                        st = server_ref.state_store.get_state()
                        plr_path = st.get("linkedPlayerPath")
                        if not plr_path:
                            self._send_json({"error": "Персонаж .plr не привязан"}, status=400)
                            return
                        parsed_plr = parse_player_file(plr_path)
                        updated = server_ref.state_store.apply_player_sync(parsed_plr)
                        self._send_json(updated)
                        return

                    if path == "/api/game/player/unlink":
                        updated = server_ref.state_store.unlink_player()
                        self._send_json(updated)
                        return

                    if path == "/api/coop/export":
                        wid = body.get("worldId")
                        code = server_ref.state_store.export_share_code(world_id=wid)
                        self._send_json({"code": code})
                        return

                    if path == "/api/coop/import":
                        code = str(body.get("code") or "")
                        wid = body.get("worldId")
                        updated = server_ref.state_store.import_share_code(code, world_id=wid)
                        self._send_json(updated)
                        return

                    self._send_json({"error": "Неизвестный API-маршрут"}, status=404)
                except FileNotFoundError as exc:
                    self._send_json({"error": str(exc)}, status=404)
                except Exception as exc:
                    self._send_json({"error": f"Ошибка: {exc}"}, status=500)

            def do_DELETE(self) -> None:
                parsed = urllib.parse.urlparse(self.path)
                path = parsed.path
                try:
                    if path.startswith("/api/worlds/"):
                        wid = urllib.parse.unquote(path.split("/api/worlds/", 1)[1])
                        updated = server_ref.state_store.delete_world(wid)
                        self._send_json(updated)
                        return
                    self._send_json({"error": "Неизвестный API-маршрут"}, status=404)
                except Exception as exc:
                    self._send_json({"error": f"Ошибка удаления: {exc}"}, status=500)

        bound_port = self.port
        for candidate in [self.port, self.port + 1, self.port + 2, 0]:
            try:
                self.httpd = ThreadingHTTPServer(("0.0.0.0", candidate), RequestHandler)
                bound_port = self.httpd.server_address[1]
                break
            except OSError:
                continue

        if self.httpd is None:
            raise RuntimeError("Не удалось запустить локальный HTTP-сервер")

        self.port = bound_port
        self._stop_event.clear()
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self._watcher_thread = threading.Thread(target=self._watch_linked_saves, daemon=True)
        self._watcher_thread.start()
        return self.port

    def stop(self) -> None:
        self._stop_event.set()
        if self.httpd:
            self.httpd.shutdown()
            self.httpd.server_close()
            self.httpd = None
