from __future__ import annotations

import base64
import json
import os
import threading
import time
import uuid
import zlib
from pathlib import Path
from typing import Any


DEFAULT_WORLD_ID = "default-world"


BOSS_NAMES_RU = {
    "king_slime": "Король слизней",
    "eye_of_cthulhu": "Глаз Ктулху",
    "eater_of_worlds": "Пожиратель миров",
    "brain_of_cthulhu": "Мозг Ктулху",
    "queen_bee": "Королева пчёл",
    "skeletron": "Скелетрон",
    "deerclops": "Циклоп-олень",
    "wall_of_flesh": "Стена Плоти",
    "queen_slime": "Королева слизней",
    "the_twins": "Близнецы",
    "the_destroyer": "Уничтожитель",
    "skeletron_prime": "Скелетрон Прайм",
    "plantera": "Плантера",
    "golem": "Голем",
    "duke_fishron": "Герцог Рыброн",
    "empress_of_light": "Императрица света",
    "lunatic_cultist": "Культист-лунатик",
    "moon_lord": "Лунный Лорд",
}


def _default_world(world_id: str = DEFAULT_WORLD_ID, name: str = "Наш мир") -> dict[str, Any]:
    return {
        "id": world_id,
        "name": name,
        "difficulty": "expert",  # classic | expert | master
        "evil": "corruption",    # corruption | crimson
        "defeatedBosses": [],
        "defeatedEvents": [],
        "collectedCraftItems": {},
        "farmGoals": [],
        "teamTasks": [],
        "hardmodeChecklist": {},
        "npcChecklist": [],
        "notes": "",
        "linkedSavePath": None,
        "detectedWorldId": None,
        "isRemoteCoop": False,
        "autoSync": True,
        "gameMeta": None,
        "lastSyncNotice": None,
        "updatedAt": int(time.time()),
    }


def _default_state() -> dict[str, Any]:
    return {
        "activeWorldId": DEFAULT_WORLD_ID,
        "lang": "ru",
        "overlayHotkey": "alt_t",
        "autoDetectWorld": True,
        "bookmarks": [
            {"title": "Зенит", "lang": "ru"},
            {"title": "Терра-ботинки", "lang": "ru"},
            {"title": "Мерцание", "lang": "ru"},
            {"title": "Крылья", "lang": "ru"},
            {"title": "Пилоны", "lang": "ru"},
        ],
        "recentSearches": [],
        "linkedPlayerPath": None,
        "playerMeta": None,
        "worlds": {
            DEFAULT_WORLD_ID: _default_world(),
        },
        "version": 2,
    }


class StateStore:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.path = self.data_dir / "world_state.json"
        self._lock = threading.RLock()
        self._state = self._load()

    def _load(self) -> dict[str, Any]:
        if not self.path.exists():
            state = _default_state()
            self._save_unlocked(state)
            return state
        try:
            with self.path.open("r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict) or "worlds" not in data or not data["worlds"]:
                return _default_state()
            if data.get("activeWorldId") not in data["worlds"]:
                data["activeWorldId"] = next(iter(data["worlds"].keys()))
            return data
        except Exception:
            return _default_state()

    def _save_unlocked(self, state: dict[str, Any]) -> None:
        tmp_path = self.path.with_suffix(".json.tmp")
        with tmp_path.open("w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False, indent=2)
        os.replace(tmp_path, self.path)

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            return json.loads(json.dumps(self._state))

    def update_state(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            if "lang" in patch and patch["lang"] in ("ru", "en"):
                self._state["lang"] = patch["lang"]

            if "overlayHotkey" in patch and patch["overlayHotkey"] in ("alt_t", "f9", "f10", "off"):
                self._state["overlayHotkey"] = patch["overlayHotkey"]

            if "autoDetectWorld" in patch:
                self._state["autoDetectWorld"] = bool(patch["autoDetectWorld"])

            if "activeWorldId" in patch and patch["activeWorldId"] in self._state["worlds"]:
                self._state["activeWorldId"] = patch["activeWorldId"]

            if "bookmarks" in patch and isinstance(patch["bookmarks"], list):
                cleaned = []
                seen = set()
                for item in patch["bookmarks"][:50]:
                    if isinstance(item, dict) and item.get("title"):
                        key = (str(item["title"]), str(item.get("lang", "ru")))
                        if key not in seen:
                            seen.add(key)
                            cleaned.append({"title": key[0], "lang": key[1]})
                self._state["bookmarks"] = cleaned

            if "recentSearches" in patch and isinstance(patch["recentSearches"], list):
                self._state["recentSearches"] = [str(s) for s in patch["recentSearches"][:20]]

            if "world" in patch and isinstance(patch["world"], dict):
                world_patch = patch["world"]
                wid = world_patch.get("id") or self._state["activeWorldId"]
                world = self._state["worlds"].get(wid)
                if world is None:
                    world = _default_world(wid, str(world_patch.get("name") or "Новый мир"))
                    self._state["worlds"][wid] = world

                for key in ("name", "difficulty", "evil", "notes"):
                    if key in world_patch and isinstance(world_patch[key], str):
                        world[key] = world_patch[key]
                if "defeatedBosses" in world_patch and isinstance(world_patch["defeatedBosses"], list):
                    world["defeatedBosses"] = [str(x) for x in world_patch["defeatedBosses"]]
                if "defeatedEvents" in world_patch and isinstance(world_patch["defeatedEvents"], list):
                    world["defeatedEvents"] = [str(x) for x in world_patch["defeatedEvents"]]
                if "collectedCraftItems" in world_patch and isinstance(world_patch["collectedCraftItems"], dict):
                    world["collectedCraftItems"] = {
                        str(k): bool(v) for k, v in world_patch["collectedCraftItems"].items()
                    }
                if "farmGoals" in world_patch and isinstance(world_patch["farmGoals"], list):
                    cleaned_goals = []
                    seen_goals = set()
                    for g in world_patch["farmGoals"][:40]:
                        if not isinstance(g, dict):
                            continue
                        gname = str(g.get("name") or "").strip()
                        gwiki = str(g.get("wiki") or gname).strip()
                        if not gname:
                            continue
                        gid = str(g.get("id") or gwiki.lower()).strip()
                        if gid in seen_goals:
                            continue
                        seen_goals.add(gid)
                        try:
                            target_qty = int(g.get("target") or 1)
                        except Exception:
                            target_qty = 1
                        target_qty = max(1, min(9999, target_qty))
                        cleaned_goals.append({
                            "id": gid,
                            "name": gname,
                            "wiki": gwiki,
                            "target": target_qty,
                        })
                    world["farmGoals"] = cleaned_goals
                if "teamTasks" in world_patch and isinstance(world_patch["teamTasks"], list):
                    cleaned_tasks = []
                    seen_tids = set()
                    for t in world_patch["teamTasks"][:60]:
                        if not isinstance(t, dict):
                            continue
                        title = str(t.get("title") or "").strip()[:140]
                        if not title:
                            continue
                        tid = str(t.get("id") or f"task-{uuid.uuid4().hex[:8]}").strip()
                        if tid in seen_tids:
                            continue
                        seen_tids.add(tid)
                        assignee = str(t.get("assignee") or "").strip()[:32]
                        priority = "high" if t.get("priority") == "high" else "normal"
                        cleaned_tasks.append({
                            "id": tid,
                            "title": title,
                            "assignee": assignee,
                            "done": bool(t.get("done")),
                            "priority": priority,
                            "createdAt": int(t.get("createdAt") or time.time()),
                        })
                    world["teamTasks"] = cleaned_tasks
                if "hardmodeChecklist" in world_patch and isinstance(world_patch["hardmodeChecklist"], dict):
                    world["hardmodeChecklist"] = {
                        str(k): bool(v) for k, v in world_patch["hardmodeChecklist"].items()
                    }
                if "npcChecklist" in world_patch and isinstance(world_patch["npcChecklist"], list):
                    world["npcChecklist"] = [str(x) for x in world_patch["npcChecklist"]]
                world["updatedAt"] = int(time.time())

            self._save_unlocked(self._state)
            return json.loads(json.dumps(self._state))

    def create_world(self, name: str, difficulty: str = "expert", evil: str = "corruption") -> dict[str, Any]:
        with self._lock:
            wid = f"world-{uuid.uuid4().hex[:8]}"
            world = _default_world(wid, name.strip() or "Новый мир")
            if difficulty in ("classic", "expert", "master"):
                world["difficulty"] = difficulty
            if evil in ("corruption", "crimson"):
                world["evil"] = evil
            self._state["worlds"][wid] = world
            self._state["activeWorldId"] = wid
            self._save_unlocked(self._state)
            return json.loads(json.dumps(self._state))

    def delete_world(self, world_id: str) -> dict[str, Any]:
        with self._lock:
            if world_id in self._state["worlds"] and len(self._state["worlds"]) > 1:
                del self._state["worlds"][world_id]
                if self._state["activeWorldId"] == world_id:
                    self._state["activeWorldId"] = next(iter(self._state["worlds"].keys()))
                self._save_unlocked(self._state)
            return json.loads(json.dumps(self._state))

    def apply_world_sync(
        self,
        parsed: dict[str, Any],
        world_id: str | None = None,
        sync_name: bool = False,
        is_auto: bool = False,
    ) -> dict[str, Any]:
        with self._lock:
            wid = world_id or self._state["activeWorldId"]
            world = self._state["worlds"].get(wid)
            if world is None:
                wid = self._state["activeWorldId"]
                world = self._state["worlds"][wid]

            prev_bosses = set(world.get("defeatedBosses") or [])
            new_bosses_list = list(parsed.get("defeatedBosses") or [])
            new_bosses_set = set(new_bosses_list)
            newly_defeated = [
                BOSS_NAMES_RU.get(b, b)
                for b in new_bosses_list
                if b not in prev_bosses
            ]

            if sync_name and parsed.get("title"):
                world["name"] = str(parsed["title"])
            elif world.get("name") == "Наш мир" and parsed.get("title"):
                world["name"] = str(parsed["title"])

            world["difficulty"] = parsed.get("difficulty", world.get("difficulty", "expert"))
            world["evil"] = parsed.get("evil", world.get("evil", "corruption"))
            world["defeatedBosses"] = new_bosses_list
            # Sync .wld-tracked events while preserving manual-only events (blood_moon, slime_rain, solar_eclipse)
            auto_event_ids = set(parsed.get("defeatedEventIds") or [])
            manual_only_events = {"blood_moon", "slime_rain", "solar_eclipse"}
            prev_events = [e for e in (world.get("defeatedEvents") or []) if e in manual_only_events]
            merged_events = list(dict.fromkeys(prev_events + sorted(auto_event_ids)))
            world["defeatedEvents"] = merged_events
            world["linkedSavePath"] = parsed.get("path")
            world["autoSync"] = True
            world["gameMeta"] = {
                "fileName": parsed.get("fileName"),
                "title": parsed.get("title"),
                "worldId": parsed.get("worldId"),
                "version": parsed.get("version"),
                "seed": parsed.get("seed"),
                "sizeLabel": parsed.get("sizeLabel"),
                "gameModeLabel": parsed.get("gameModeLabel"),
                "hardMode": parsed.get("hardMode", False),
                "ores": parsed.get("ores", []),
                "savedNpcs": parsed.get("savedNpcs", []),
                "defeatedEvents": parsed.get("defeatedEvents", []),
                "defeatedEventIds": list(auto_event_ids),
                "dd2Tiers": parsed.get("dd2Tiers", []),
                "downedPillars": parsed.get("downedPillars", []),
                "specialSeeds": parsed.get("specialSeeds", []),
                "worldUpgrades": parsed.get("worldUpgrades", {}),
                "fileMtime": parsed.get("mtime", 0),
                "lastSyncedAt": int(time.time()),
            }

            now = int(time.time())
            if newly_defeated:
                notice_text = "🎮 Побеждено в игре: " + ", ".join(newly_defeated)
                world["lastSyncNotice"] = {
                    "id": f"sync-{now}-{len(newly_defeated)}",
                    "message": notice_text,
                    "timestamp": now,
                }
            elif not is_auto:
                world["lastSyncNotice"] = {
                    "id": f"sync-{now}-ok",
                    "message": f"🎮 Мир «{parsed.get('title')}» синхронизирован (боссов: {len(new_bosses_list)})",
                    "timestamp": now,
                }

            world["updatedAt"] = now
            self._save_unlocked(self._state)
            return json.loads(json.dumps(self._state))

    def unlink_world_save(self, world_id: str | None = None) -> dict[str, Any]:
        with self._lock:
            wid = world_id or self._state["activeWorldId"]
            world = self._state["worlds"].get(wid)
            if world is not None:
                world["linkedSavePath"] = None
                world["autoSync"] = False
                world["gameMeta"] = None
                world["updatedAt"] = int(time.time())
                self._save_unlocked(self._state)
            return json.loads(json.dumps(self._state))

    def switch_or_create_detected_world(
        self,
        world_name: str,
        world_id: int | None = None,
        local_world_parsed: dict[str, Any] | None = None,
        is_auto: bool = True,
    ) -> dict[str, Any]:
        """Switch active profile to a detected world (local .wld or remote Steam co-op .map), creating one if needed."""
        clean_name = (world_name or "").strip() or "Обнаруженный мир"
        local_path = (local_world_parsed or {}).get("path")
        with self._lock:
            matched_id: str | None = None
            worlds = self._state["worlds"]
            # 1. Exact match by worldId
            if world_id:
                for wid, w in worlds.items():
                    meta_wid = (w.get("gameMeta") or {}).get("worldId")
                    if meta_wid == world_id or w.get("detectedWorldId") == world_id:
                        matched_id = wid
                        break
            # 2. Exact match by linkedSavePath
            if matched_id is None and local_path:
                lp_low = str(local_path).lower()
                for wid, w in worlds.items():
                    if w.get("linkedSavePath") and str(w["linkedSavePath"]).lower() == lp_low:
                        matched_id = wid
                        break
            # 3. Match by name
            if matched_id is None:
                cn_low = clean_name.lower()
                for wid, w in worlds.items():
                    meta_title = ((w.get("gameMeta") or {}).get("title") or "").strip().lower()
                    if (w.get("name") or "").strip().lower() == cn_low or meta_title == cn_low:
                        matched_id = wid
                        break

            now = int(time.time())
            if matched_id is None:
                matched_id = f"world-{uuid.uuid4().hex[:8]}"
                new_w = _default_world(matched_id, clean_name)
                new_w["detectedWorldId"] = world_id
                new_w["isRemoteCoop"] = not bool(local_world_parsed)
                worlds[matched_id] = new_w
            else:
                w = worlds[matched_id]
                if world_id:
                    w["detectedWorldId"] = world_id
                w["isRemoteCoop"] = not bool(local_world_parsed or w.get("linkedSavePath"))

            switched = self._state["activeWorldId"] != matched_id
            self._state["activeWorldId"] = matched_id

            if local_world_parsed is not None:
                res = self.apply_world_sync(local_world_parsed, world_id=matched_id, sync_name=True, is_auto=is_auto)
                if switched:
                    w = self._state["worlds"][matched_id]
                    w["lastSyncNotice"] = {
                        "id": f"detect-{now}-{matched_id}",
                        "message": f"🌍 Автопереключение на мир «{w.get('name', clean_name)}»",
                        "timestamp": now,
                    }
                    w["updatedAt"] = now
                    self._save_unlocked(self._state)
                    return json.loads(json.dumps(self._state))
                return res

            w = worlds[matched_id]
            if switched or not is_auto:
                mode_tag = "Steam / кооп" if w.get("isRemoteCoop") else "мир"
                w["lastSyncNotice"] = {
                    "id": f"detect-{now}-{matched_id}",
                    "message": f"🌍 Мир «{w.get('name', clean_name)}» ({mode_tag})",
                    "timestamp": now,
                }
            w["updatedAt"] = now
            self._save_unlocked(self._state)
            return json.loads(json.dumps(self._state))

    def apply_player_sync(self, parsed: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._state["linkedPlayerPath"] = parsed.get("path")
            self._state["playerMeta"] = {
                "path": parsed.get("path"),
                "fileName": parsed.get("fileName"),
                "name": parsed.get("name"),
                "difficultyLabel": parsed.get("difficultyLabel"),
                "statLifeMax": parsed.get("statLifeMax", 100),
                "statManaMax": parsed.get("statManaMax", 20),
                "anglerQuests": parsed.get("anglerQuests", 0),
                "playTimeMinutes": parsed.get("playTimeMinutes", 0),
                "upgrades": parsed.get("upgrades", {}),
                "itemTotals": parsed.get("itemTotals", {}),
                "itemLocations": parsed.get("itemLocations", {}),
                "totalUniqueItems": parsed.get("totalUniqueItems", 0),
                "fileMtime": parsed.get("mtime", 0),
                "lastSyncedAt": int(time.time()),
            }
            wid = self._state["activeWorldId"]
            if wid in self._state["worlds"]:
                self._state["worlds"][wid]["updatedAt"] = int(time.time())
            self._save_unlocked(self._state)
            return json.loads(json.dumps(self._state))

    def unlink_player(self) -> dict[str, Any]:
        with self._lock:
            self._state["linkedPlayerPath"] = None
            self._state["playerMeta"] = None
            self._save_unlocked(self._state)
            return json.loads(json.dumps(self._state))

    def mark_live_defeat(
        self,
        boss_id: str | None = None,
        event_id: str | None = None,
        label: str = "",
        world_id: str | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            wid = world_id or self._state["activeWorldId"]
            w = self._state["worlds"].get(wid) or next(iter(self._state["worlds"].values()))
            now = int(time.time())
            changed = False

            if boss_id:
                bosses = list(w.get("defeatedBosses") or [])
                if boss_id not in bosses:
                    bosses.append(boss_id)
                    w["defeatedBosses"] = bosses
                    changed = True
                if boss_id == "wall_of_flesh":
                    gm = dict(w.get("gameMeta") or {})
                    if not gm.get("hardMode"):
                        gm["hardMode"] = True
                        w["gameMeta"] = gm
                        changed = True
                w["lastSyncNotice"] = {
                    "id": f"live-boss-{now}-{boss_id}",
                    "message": f"🏆 В прямом эфире повержен: {label or boss_id}!",
                    "timestamp": now,
                }
                changed = True

            if event_id:
                events = list(w.get("defeatedEvents") or [])
                if event_id not in events:
                    events.append(event_id)
                    w["defeatedEvents"] = events
                    changed = True
                w["lastSyncNotice"] = {
                    "id": f"live-ev-{now}-{event_id}",
                    "message": f"⚔️ В прямом эфире пройдено: {label or event_id}!",
                    "timestamp": now,
                }
                changed = True

            if changed:
                w["updatedAt"] = now
                self._save_unlocked(self._state)
            return json.loads(json.dumps(self._state))

    def export_share_code(self, world_id: str | None = None) -> str:
        return self.export_share_bundle(world_id=world_id)["code"]

    def export_share_bundle(self, world_id: str | None = None) -> dict[str, Any]:
        with self._lock:
            wid = world_id or self._state["activeWorldId"]
            w = self._state["worlds"].get(wid) or next(iter(self._state["worlds"].values()))
            gm = w.get("gameMeta") or {}
            bosses = list(w.get("defeatedBosses") or [])
            events = list(w.get("defeatedEvents") or [])
            payload = {
                "v": 1,
                "name": w.get("name", "Мир"),
                "difficulty": w.get("difficulty", "expert"),
                "evil": w.get("evil", "corruption"),
                "hardMode": bool(gm.get("hardMode") or ("wall_of_flesh" in bosses)),
                "defeatedBosses": bosses,
                "defeatedEvents": events,
                "collectedCraftItems": w.get("collectedCraftItems", {}),
                "teamTasks": w.get("teamTasks", [])[:30],
                "notes": w.get("notes", ""),
                "ores": gm.get("ores", []),
            }
            raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            compressed = zlib.compress(raw, level=9)
            code = "TC1:" + base64.urlsafe_b64encode(compressed).decode("ascii")
            return {
                "code": code,
                "worldName": payload["name"],
                "bossCount": len(bosses),
                "eventCount": len(events),
                "linkedWorld": bool(w.get("linkedSavePath")),
                "hardMode": payload["hardMode"],
            }

    def import_share_code(self, code: str, world_id: str | None = None) -> dict[str, Any]:
        clean = (code or "").strip()
        if not clean.startswith("TC1:"):
            raise ValueError("Неверный формат кода мира (должен начинаться с TC1:)")
        try:
            compressed = base64.urlsafe_b64decode(clean[4:].encode("ascii"))
            payload = json.loads(zlib.decompress(compressed).decode("utf-8"))
        except Exception as exc:
            raise ValueError(f"Не удалось прочитать код мира: {exc}")

        with self._lock:
            wid = world_id or self._state["activeWorldId"]
            w = self._state["worlds"].get(wid)
            if w is None:
                wid = self._state["activeWorldId"]
                w = self._state["worlds"][wid]
            if payload.get("name"):
                w["name"] = str(payload["name"])
            if payload.get("difficulty") in ("classic", "expert", "master"):
                w["difficulty"] = payload["difficulty"]
            if payload.get("evil") in ("corruption", "crimson"):
                w["evil"] = payload["evil"]
            if isinstance(payload.get("defeatedBosses"), list):
                w["defeatedBosses"] = [str(x) for x in payload["defeatedBosses"]]
            if isinstance(payload.get("defeatedEvents"), list):
                w["defeatedEvents"] = [str(x) for x in payload["defeatedEvents"]]
            if not w.get("linkedSavePath"):
                gm = dict(w.get("gameMeta") or {})
                if "hardMode" in payload:
                    gm["hardMode"] = bool(payload["hardMode"])
                elif "wall_of_flesh" in (w.get("defeatedBosses") or []):
                    gm["hardMode"] = True
                if isinstance(payload.get("ores"), list) and payload["ores"]:
                    gm["ores"] = [str(x) for x in payload["ores"]]
                if gm:
                    gm["fromCoop"] = True
                    w["gameMeta"] = gm
            if isinstance(payload.get("teamTasks"), list):
                existing = {t.get("id"): t for t in (w.get("teamTasks") or []) if isinstance(t, dict)}
                for t in payload["teamTasks"][:30]:
                    if isinstance(t, dict) and t.get("title"):
                        tid = str(t.get("id") or f"task-{uuid.uuid4().hex[:8]}")
                        existing[tid] = {
                            "id": tid,
                            "title": str(t["title"])[:140],
                            "assignee": str(t.get("assignee") or "")[:32],
                            "done": bool(t.get("done")),
                            "priority": "high" if t.get("priority") == "high" else "normal",
                            "createdAt": int(t.get("createdAt") or time.time()),
                        }
                w["teamTasks"] = list(existing.values())[:60]
            if isinstance(payload.get("collectedCraftItems"), dict):
                merged = dict(w.get("collectedCraftItems") or {})
                for k, v in payload["collectedCraftItems"].items():
                    if v:
                        merged[str(k)] = True
                w["collectedCraftItems"] = merged
            if isinstance(payload.get("notes"), str):
                w["notes"] = payload["notes"]
            w["updatedAt"] = int(time.time())
            self._save_unlocked(self._state)
            out = json.loads(json.dumps(self._state))
            out["_importSummary"] = {
                "worldName": w.get("name", "Мир"),
                "bossCount": len(w.get("defeatedBosses") or []),
                "eventCount": len(w.get("defeatedEvents") or []),
            }
            return out
