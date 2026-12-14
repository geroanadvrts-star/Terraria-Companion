from __future__ import annotations

import json
import mimetypes
import os
import re
import shutil
import socket
import threading
import time
import urllib.parse
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from .live_server import LiveServerManager
from .search_engine import get_search_engine
from .state_store import StateStore
from .terraria_player import detect_active_session, discover_player_files, parse_player_file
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


class _DaemonThreadingHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class CompanionServer:
    def __init__(self, root_dir: Path, port: int = 8765, data_dir: Path | None = None) -> None:
        self.root_dir = root_dir
        self.web_dir = root_dir / "web"
        self.data_dir = data_dir if data_dir is not None else (root_dir / "data")
        self.state_store = StateStore(self.data_dir)
        self.wiki_client = WikiClient(self.data_dir)
        self.port = port
        self.httpd: ThreadingHTTPServer | None = None
        self.live_server = LiveServerManager(
            on_boss_kill=lambda bid, lbl, wid: self.state_store.mark_live_defeat(boss_id=bid, label=lbl, world_id=wid),
            on_event_kill=lambda eid, lbl, wid: self.state_store.mark_live_defeat(event_id=eid, label=lbl, world_id=wid),
            on_world_saved=self._on_live_world_saved,
        )
        self.thread: threading.Thread | None = None
        self._stop_event = threading.Event()
        self._watcher_thread: threading.Thread | None = None
        self._owned_cache_key: tuple[Any, ...] | None = None
        self._owned_cache_data: dict[str, Any] | None = None
        self._session_cache_ts: float = 0.0
        self._session_cache_data: dict[str, Any] | None = None

    def get_active_session(self, force: bool = False) -> dict[str, Any]:
        now = time.time()
        if not force and self._session_cache_data is not None and (now - self._session_cache_ts) < 2.2:
            return self._session_cache_data
        st = self.state_store.get_state()
        data = detect_active_session(st.get("linkedPlayerPath"))
        data["autoDetectWorld"] = bool(st.get("autoDetectWorld", True))
        self._session_cache_data = data
        self._session_cache_ts = now
        return data

    @staticmethod
    def _norm_item_key(text: str) -> str:
        s = (text or "").strip().lower().replace("ё", "е")
        s = re.sub(r"\s+", " ", s)
        return s

    def get_owned_summary(self) -> dict[str, Any]:
        st = self.state_store.get_state()
        plr_path_str = st.get("linkedPlayerPath")
        active_w = (st.get("worlds") or {}).get(st.get("activeWorldId")) or {}
        wld_path_str = active_w.get("linkedSavePath")

        plr_sig: tuple[str, float, int] | None = None
        if plr_path_str:
            pp = Path(plr_path_str)
            if pp.is_file():
                pst = pp.stat()
                plr_sig = (str(pp), pst.st_mtime, pst.st_size)

        wld_sig: tuple[str, float, int] | None = None
        if wld_path_str:
            wp = Path(wld_path_str)
            if wp.is_file():
                wst = wp.stat()
                wld_sig = (str(wp), wst.st_mtime, wst.st_size)

        cache_key = (plr_sig, wld_sig)
        if self._owned_cache_key == cache_key and self._owned_cache_data is not None:
            return self._owned_cache_data

        totals_by_id: dict[int, int] = {}
        locs_by_id: dict[int, list[str]] = {}
        player_info: dict[str, Any] = {
            "linked": False,
            "name": None,
            "statLifeMax": 0,
            "statManaMax": 0,
            "anglerQuests": 0,
        }
        world_info: dict[str, Any] = {
            "linked": False,
            "title": None,
            "namedChestsCount": 0,
        }

        if plr_sig:
            try:
                pl = parse_player_file(plr_sig[0])
                player_info = {
                    "linked": True,
                    "name": pl.get("name"),
                    "statLifeMax": int(pl.get("statLifeMax") or 0),
                    "statManaMax": int(pl.get("statManaMax") or 0),
                    "anglerQuests": int(pl.get("anglerQuests") or 0),
                }
                for k_id, cnt in (pl.get("itemTotals") or {}).items():
                    iid = int(k_id)
                    totals_by_id[iid] = totals_by_id.get(iid, 0) + int(cnt)
                for k_id, llist in (pl.get("itemLocations") or {}).items():
                    iid = int(k_id)
                    locs_by_id.setdefault(iid, [])
                    for loc in llist:
                        if loc not in locs_by_id[iid]:
                            locs_by_id[iid].append(loc)
            except Exception:
                pass

        if wld_sig:
            try:
                ch_data = parse_world_chests(wld_sig[0])
                named_count = 0
                for ch in ch_data.get("chests") or []:
                    if not ch.get("name"):
                        continue
                    named_count += 1
                    lbl = f"Сундук «{ch['name']}»"
                    for it in ch.get("items") or []:
                        iid = int(it["id"])
                        cnt = int(it.get("count") or 0)
                        if cnt <= 0:
                            continue
                        totals_by_id[iid] = totals_by_id.get(iid, 0) + cnt
                        locs_by_id.setdefault(iid, [])
                        if lbl not in locs_by_id[iid] and len(locs_by_id[iid]) < 4:
                            locs_by_id[iid].append(lbl)
                world_info = {
                    "linked": True,
                    "title": ch_data.get("worldTitle"),
                    "namedChestsCount": named_count,
                }
            except Exception:
                pass

        eng = get_search_engine()
        by_id: dict[str, int] = {}
        by_name: dict[str, dict[str, Any]] = {}

        for iid, cnt in totals_by_id.items():
            if cnt <= 0:
                continue
            by_id[str(iid)] = cnt
            ent = eng.get_by_id(iid)
            ru_name = (ent.get("ru") if ent else "") or ""
            en_name = (ent.get("en") if ent else "") or ""
            locs = locs_by_id.get(iid) or []
            entry = {"count": cnt, "id": iid, "name": ru_name or en_name, "locations": locs}
            if ru_name:
                nk = self._norm_item_key(ru_name)
                prev = by_name.get(nk)
                if prev is None or cnt > prev["count"]:
                    by_name[nk] = entry
                if "кримтан" in nk:
                    by_name.setdefault(nk.replace("кримтан", "багротан"), entry)
            if en_name:
                ek = self._norm_item_key(en_name)
                if ek not in by_name:
                    by_name[ek] = entry

        result = {
            "player": player_info,
            "world": world_info,
            "byId": by_id,
            "byName": by_name,
            "uniqueCount": len(by_id),
            "updatedAt": int(time.time()),
        }
        self._owned_cache_key = cache_key
        self._owned_cache_data = result
        return result

    def _backups_dir(self) -> Path:
        bdir = self.data_dir / "backups"
        bdir.mkdir(parents=True, exist_ok=True)
        return bdir

    def list_backups(self) -> dict[str, Any]:
        bdir = self._backups_dir()
        items: list[dict[str, Any]] = []
        for sub in sorted(bdir.iterdir(), key=lambda p: p.name, reverse=True):
            if not sub.is_dir():
                continue
            meta_file = sub / "meta.json"
            meta: dict[str, Any] = {}
            if meta_file.is_file():
                try:
                    meta = json.loads(meta_file.read_text(encoding="utf-8"))
                except Exception:
                    meta = {}
            files = []
            total_size = 0
            for f in sorted(sub.iterdir(), key=lambda p: p.name):
                if not f.is_file() or f.name == "meta.json":
                    continue
                sz = f.stat().st_size
                total_size += sz
                kind = "world" if f.suffix.lower() == ".wld" else ("player" if f.suffix.lower() == ".plr" else "file")
                files.append({"name": f.name, "kind": kind, "size": sz})
            if not files:
                continue
            items.append(
                {
                    "id": sub.name,
                    "createdAt": int(meta.get("createdAt") or sub.stat().st_mtime),
                    "label": str(meta.get("label") or ""),
                    "worldName": meta.get("worldName"),
                    "playerName": meta.get("playerName"),
                    "files": files,
                    "totalSize": total_size,
                }
            )
        return {"backupsDir": str(bdir.resolve()), "backups": items[:30]}

    def create_backup(self, label: str = "") -> dict[str, Any]:
        st = self.state_store.get_state()
        active_w = (st.get("worlds") or {}).get(st.get("activeWorldId")) or {}
        wld_path_str = active_w.get("linkedSavePath")
        plr_path_str = st.get("linkedPlayerPath")

        to_copy: list[tuple[Path, str]] = []
        if wld_path_str and Path(wld_path_str).is_file():
            to_copy.append((Path(wld_path_str), "world"))
        if plr_path_str and Path(plr_path_str).is_file():
            to_copy.append((Path(plr_path_str), "player"))

        if not to_copy:
            raise ValueError("Нет привязанных файлов мира (.wld) или персонажа (.plr) для бэкапа")

        bdir = self._backups_dir()
        stamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
        dest = bdir / stamp
        suffix = 1
        while dest.exists():
            dest = bdir / f"{stamp}_{suffix}"
            suffix += 1
        dest.mkdir(parents=True, exist_ok=True)

        copied_files = []
        total_size = 0
        for src, kind in to_copy:
            target = dest / src.name
            shutil.copy2(src, target)
            sz = target.stat().st_size
            total_size += sz
            copied_files.append({"name": src.name, "kind": kind, "size": sz})

        now = int(time.time())
        meta = {
            "id": dest.name,
            "createdAt": now,
            "label": (label or "").strip()[:80],
            "worldName": (active_w.get("gameMeta") or {}).get("title") or active_w.get("name"),
            "playerName": (st.get("playerMeta") or {}).get("name"),
            "files": copied_files,
            "totalSize": total_size,
        }
        (dest / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        listing = self.list_backups()
        return {"ok": True, "backup": meta, **listing}

    def open_backups_folder(self) -> dict[str, Any]:
        bdir = self._backups_dir().resolve()
        if hasattr(os, "startfile"):
            os.startfile(str(bdir))  # type: ignore[attr-defined]
        return {"ok": True, "backupsDir": str(bdir)}

    def _on_live_world_saved(self, world_id: str | None) -> None:
        try:
            st = self.state_store.get_state()
            wid = world_id or st.get("activeWorldId")
            w = (st.get("worlds") or {}).get(wid) or {}
            sp = w.get("linkedSavePath")
            if sp and Path(sp).is_file():
                parsed = parse_world_file(sp)
                self.state_store.apply_world_sync(parsed, world_id=wid, is_auto=True)
        except Exception:
            pass

    def _watch_linked_saves(self) -> None:
        """Background watcher: polls linked .wld, .plr & player .map mtimes every 1.5s and auto-syncs."""
        last_seen_worlds: dict[str, tuple[float, int]] = {}
        last_seen_player: tuple[str, float, int] | None = None
        last_seen_map: tuple[str, int] | None = None

        while not self._stop_event.wait(1.5):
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

                # 3. Watch active Terraria world via .map files (works for BOTH local and Steam multiplayer worlds!)
                sess = self.get_active_session(force=True)
                act = sess.get("active")
                if act and act.get("path"):
                    msig = (str(act["path"]), int(act.get("mtime") or 0))
                    auto_on = bool(state.get("autoDetectWorld", True))
                    act_plr = act.get("playerPath")

                    if last_seen_map is None:
                        last_seen_map = msig
                        if auto_on:
                            # On first startup, if no world is linked yet and latest .map matches a local .wld, auto-link it!
                            has_any_linked = any(bool(w.get("linkedSavePath")) for w in (state.get("worlds") or {}).values())
                            lwp = act.get("localWorldPath")
                            if not has_any_linked and lwp and Path(lwp).is_file():
                                try:
                                    local_parsed = parse_world_file(lwp)
                                    self.state_store.switch_or_create_detected_world(
                                        world_name=str(act.get("worldName") or ""),
                                        world_id=act.get("worldId"),
                                        local_world_parsed=local_parsed,
                                        is_auto=True,
                                    )
                                except Exception:
                                    pass
                            # If Terraria is running and no player is linked yet, auto-link active .plr
                            if sess.get("terrariaRunning") and not state.get("linkedPlayerPath") and act_plr and Path(act_plr).is_file():
                                try:
                                    parsed_plr = parse_player_file(act_plr)
                                    self.state_store.apply_player_sync(parsed_plr)
                                    pst = Path(act_plr).stat()
                                    last_seen_player = (str(Path(act_plr)), pst.st_mtime, pst.st_size)
                                except Exception:
                                    pass
                    elif msig != last_seen_map:
                        last_seen_map = msig
                        if auto_on:
                            local_parsed = None
                            lwp = act.get("localWorldPath")
                            if lwp and Path(lwp).is_file():
                                try:
                                    local_parsed = parse_world_file(lwp)
                                except Exception:
                                    local_parsed = None
                            self.state_store.switch_or_create_detected_world(
                                world_name=str(act.get("worldName") or ""),
                                world_id=act.get("worldId"),
                                local_world_parsed=local_parsed,
                                is_auto=True,
                            )
                            # Also auto-link/switch active .plr character owning this .map
                            if act_plr and Path(act_plr).is_file():
                                cur_plr = str(state.get("linkedPlayerPath") or "").lower()
                                if cur_plr != str(act_plr).lower():
                                    try:
                                        parsed_plr = parse_player_file(act_plr)
                                        self.state_store.apply_player_sync(parsed_plr)
                                        pst = Path(act_plr).stat()
                                        last_seen_player = (str(Path(act_plr)), pst.st_mtime, pst.st_size)
                                    except Exception:
                                        pass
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

                    if path == "/api/game/owned-summary":
                        self._send_json(server_ref.get_owned_summary())
                        return

                    if path == "/api/game/backups":
                        self._send_json(server_ref.list_backups())
                        return

                    if path == "/api/game/active-session":
                        self._send_json(server_ref.get_active_session())
                        return

                    if path == "/api/live-server/status":
                        self._send_json(server_ref.live_server.status())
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

                    if path == "/api/wiki/recipes":
                        title = (qs.get("title") or [""])[0]
                        lang = (qs.get("lang") or ["ru"])[0]
                        data = server_ref.wiki_client.get_item_recipes(title, lang=lang)
                        self._send_json(data)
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

                    if path == "/api/game/backup":
                        label = str(body.get("label") or "")
                        res = server_ref.create_backup(label=label)
                        self._send_json(res)
                        return

                    if path == "/api/game/backups/open":
                        res = server_ref.open_backups_folder()
                        self._send_json(res)
                        return

                    if path == "/api/game/switch-detected":
                        wname = str(body.get("worldName") or "").strip()
                        wid = body.get("worldId")
                        lwp = body.get("localWorldPath")
                        plr_path = body.get("playerPath")
                        local_parsed = None
                        if lwp and Path(str(lwp)).is_file():
                            local_parsed = parse_world_file(str(lwp))
                        updated = server_ref.state_store.switch_or_create_detected_world(
                            world_name=wname,
                            world_id=int(wid) if wid is not None else None,
                            local_world_parsed=local_parsed,
                            is_auto=False,
                        )
                        if plr_path and Path(str(plr_path)).is_file():
                            try:
                                parsed_plr = parse_player_file(str(plr_path))
                                updated = server_ref.state_store.apply_player_sync(parsed_plr)
                            except Exception:
                                pass
                        self._send_json(updated)
                        return

                    if path == "/api/live-server/start":
                        wp = str(body.get("worldPath") or "").strip()
                        if not wp:
                            raise ValueError("Выберите мир (.wld) для запуска")
                        parsed_w = parse_world_file(wp)
                        updated = server_ref.state_store.switch_or_create_detected_world(
                            world_name=str(parsed_w.get("title") or Path(wp).stem),
                            world_id=parsed_w.get("worldId"),
                            local_world_parsed=parsed_w,
                            is_auto=False,
                        )
                        wid = updated.get("activeWorldId")
                        st_live = server_ref.live_server.start(
                            world_path=wp,
                            world_id=wid,
                            world_name=str(parsed_w.get("title") or Path(wp).stem),
                            port=int(body.get("port") or 7777),
                            password=str(body.get("password") or ""),
                            max_players=int(body.get("maxPlayers") or 8),
                            steam=bool(body.get("steam", True)),
                        )
                        self._send_json({"live": st_live, "state": updated})
                        return

                    if path == "/api/live-server/save":
                        ok = server_ref.live_server.save_now()
                        self._send_json({"ok": ok, "live": server_ref.live_server.status()})
                        return

                    if path == "/api/live-server/stop":
                        st_live = server_ref.live_server.stop()
                        self._send_json({"ok": True, "live": st_live})
                        return

                    if path == "/api/coop/export":
                        wid = body.get("worldId")
                        # Re-read linked .wld right before export so TC1 code always carries the latest save
                        st_now = server_ref.state_store.get_state()
                        target_wid = wid or st_now.get("activeWorldId")
                        target_w = (st_now.get("worlds") or {}).get(target_wid) or {}
                        sp = target_w.get("linkedSavePath")
                        if sp and Path(sp).is_file():
                            try:
                                server_ref.state_store.apply_world_sync(parse_world_file(sp), world_id=target_wid, is_auto=True)
                            except Exception:
                                pass
                        bundle = server_ref.state_store.export_share_bundle(world_id=target_wid)
                        self._send_json(bundle)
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
                self.httpd = _DaemonThreadingHTTPServer(("0.0.0.0", candidate), RequestHandler)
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
        try:
            if self.live_server.is_running():
                self.live_server.stop()
        except Exception:
            pass
        if self.httpd:
            httpd_ref = self.httpd
            self.httpd = None
            t = threading.Thread(target=httpd_ref.shutdown, daemon=True)
            t.start()
            t.join(timeout=0.8)
            try:
                httpd_ref.server_close()
            except Exception:
                pass
