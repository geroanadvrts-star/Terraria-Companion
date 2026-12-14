from __future__ import annotations

import json
import struct
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

from .search_engine import get_search_engine
from .terraria_save import _BinReader, get_documents_dir, get_steam_dir


TERRARIA_PLR_KEY = "h3y_gUyZ".encode("utf-16le")

PLAYER_DIFFICULTY_LABELS = {
    0: "Классика",
    1: "Средняя",
    2: "Хардкор",
    3: "Путешествие",
}

_ITEM_NAMES_CACHE: dict[int, str] | None = None


def load_item_names_ru() -> dict[int, str]:
    global _ITEM_NAMES_CACHE
    if _ITEM_NAMES_CACHE is not None:
        return _ITEM_NAMES_CACHE
    import sys
    candidates = [
        Path(__file__).resolve().parent / "item_names_ru.json",
        Path(getattr(sys, "_MEIPASS", ".")) / "server" / "item_names_ru.json",
    ]
    for p in candidates:
        if p.is_file():
            raw = json.loads(p.read_text(encoding="utf-8"))
            _ITEM_NAMES_CACHE = {int(k): str(v) for k, v in raw.items()}
            return _ITEM_NAMES_CACHE
    _ITEM_NAMES_CACHE = {}
    return _ITEM_NAMES_CACHE


def get_item_name(item_id: int) -> str:
    names = load_item_names_ru()
    return names.get(item_id, f"Предмет #{item_id}")


def discover_player_files() -> list[dict[str, Any]]:
    candidates: list[tuple[Path, str]] = []

    docs = get_documents_dir()
    if docs:
        vanilla_players = docs / "My Games" / "Terraria" / "Players"
        if vanilla_players.is_dir():
            for p in vanilla_players.glob("*.plr"):
                candidates.append((p, "Локальный"))

    steam = get_steam_dir()
    if steam:
        userdata = steam / "userdata"
        if userdata.is_dir():
            for p in userdata.glob("*/105600/remote/players/*.plr"):
                candidates.append((p, "Steam Cloud"))

    results: list[dict[str, Any]] = []
    seen: set[str] = set()

    for path, source in candidates:
        key = str(path.resolve()).lower()
        if key in seen:
            continue
        seen.add(key)
        try:
            stat = path.stat()
            parsed = parse_player_file(path)
            results.append(
                {
                    "path": str(path.resolve()),
                    "fileName": path.name,
                    "source": source,
                    "mtime": int(stat.st_mtime),
                    "name": parsed["name"],
                    "difficultyLabel": parsed["difficultyLabel"],
                    "statLifeMax": parsed["statLifeMax"],
                    "statManaMax": parsed["statManaMax"],
                    "anglerQuests": parsed["anglerQuests"],
                    "playTimeMinutes": parsed["playTimeMinutes"],
                    "totalItems": parsed["totalUniqueItems"],
                }
            )
        except Exception as exc:
            results.append(
                {
                    "path": str(path.resolve()),
                    "fileName": path.name,
                    "source": source,
                    "mtime": int(path.stat().st_mtime) if path.exists() else 0,
                    "name": path.stem,
                    "error": str(exc),
                }
            )

    results.sort(key=lambda x: x.get("mtime", 0), reverse=True)
    return results


def _decrypt_plr(raw: bytes) -> bytes:
    cipher = Cipher(algorithms.AES(TERRARIA_PLR_KEY), modes.CBC(TERRARIA_PLR_KEY))
    dec = cipher.decryptor()
    return dec.update(raw) + dec.finalize()


def _read_bank_items(r: _BinReader, count: int, with_fav: bool = False) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for _ in range(count):
        net_id = r.read_int32()
        stack = r.read_int32()
        prefix = r.read_byte()
        if with_fav:
            r.read_bool()
        if net_id > 0 and stack > 0:
            items.append({"id": net_id, "stack": stack, "prefix": prefix})
    return items


def parse_player_file(path: Path | str) -> dict[str, Any]:
    """Read-only parser for Terraria .plr character file (1.3 through 1.4.5.x / v329+)."""
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"Файл персонажа не найден: {p}")

    raw = p.read_bytes()
    dec = _decrypt_plr(raw)
    r = _BinReader(dec)

    version = r.read_uint32()
    if version < 135:
        raise ValueError(f"Слишком старая версия персонажа ({version})")

    magic = r.read_bytes(7)
    if magic != b"relogic":
        raise ValueError("Неверная сигнатура .plr (ожидается 'relogic')")
    file_type = r.read_byte()
    if file_type != 3:
        raise ValueError(f"Неверный тип файла ({file_type}, ожидается персонаж = 3)")

    _revision = r.read_uint32()
    _flags = r.read_uint64()

    name = r.read_string()
    difficulty = r.read_byte() if version >= 17 else 0
    play_ticks = r.read_int64() if version >= 138 else 0
    play_minutes = max(0, int(play_ticks // 600_000_000))

    _hair = r.read_int32()
    if version >= 82:
        r.read_byte()  # hairDye
    if version >= 283:
        r.read_byte()  # team

    # HideVisibleAccessory
    if version >= 124:
        r.read_bytes(2)
    elif version >= 83:
        r.read_byte()

    if version >= 119:
        r.read_byte()  # hideMisc
    if version >= 107:
        r.read_byte()  # skinVariant
    elif version > 17:
        r.read_bool()

    stat_life = r.read_int32()
    stat_life_max = r.read_int32()
    stat_mana = r.read_int32()
    stat_mana_max = r.read_int32()
    extra_accessory = r.read_bool() if version >= 125 else False

    unlocked_biome_torches = False
    ate_artisan_bread = False
    used_aegis_crystal = False
    used_aegis_fruit = False
    used_arcane_crystal = False
    used_galaxy_pearl = False
    used_gummy_worm = False
    used_ambrosia = False

    if version >= 229:
        unlocked_biome_torches = r.read_bool()
        _using_biome_torches = r.read_bool()
        if version >= 256:
            ate_artisan_bread = r.read_bool()
        if version >= 324:
            r.read_bool()  # reserved flag in 1.4.5+
        if version >= 260:
            used_aegis_crystal = r.read_bool()
            used_aegis_fruit = r.read_bool()
            used_arcane_crystal = r.read_bool()
            used_galaxy_pearl = r.read_bool()
            used_gummy_worm = r.read_bool()
            used_ambrosia = r.read_bool()

    if version >= 182:
        _downed_dd2 = r.read_bool()
    if version >= 128:
        _tax_money = r.read_int32()
    if version >= 254:
        _deaths_pve = r.read_int32()
        _deaths_pvp = r.read_int32()

    # 7 RGB colors (21 bytes)
    r.read_bytes(21)

    storages: dict[str, list[dict[str, Any]]] = {
        "Экипировка": [],
        "Инвентарь": [],
        "Свинья-копилка": [],
        "Сейф": [],
        "Кузница защитника": [],
        "Сумка пустоты": [],
    }

    if version >= 38:
        # Armor (20 slots)
        if version >= 124:
            for _ in range(20):
                net_id = r.read_int32()
                prefix = r.read_byte()
                if version >= 322:
                    r.read_bool()
                if net_id > 0:
                    storages["Экипировка"].append({"id": net_id, "stack": 1, "prefix": prefix})

        # Dye (10 slots)
        if version >= 47:
            dye_count = 10 if version >= 124 else (8 if version >= 81 else 3)
            for _ in range(dye_count):
                r.read_int32()
                r.read_byte()
                if version >= 322:
                    r.read_bool()

        # Inventory (58 slots)
        if version >= 58:
            for _ in range(58):
                net_id = r.read_int32()
                stack = r.read_int32()
                prefix = r.read_byte()
                if version >= 114:
                    r.read_bool()
                if net_id > 0 and stack > 0:
                    storages["Инвентарь"].append({"id": net_id, "stack": stack, "prefix": prefix})

        # MiscEquips + MiscDyes (5 slots)
        if version >= 117:
            for i in range(5):
                if version < 136 and i == 1:
                    continue
                net_id = r.read_int32()
                prefix = r.read_byte()
                r.read_int32()  # miscDye
                r.read_byte()
                if net_id > 0:
                    storages["Экипировка"].append({"id": net_id, "stack": 1, "prefix": prefix})

        # Banks 1-4 (40 slots each)
        if version >= 58:
            storages["Свинья-копилка"] = _read_bank_items(r, 40, with_fav=False)
            storages["Сейф"] = _read_bank_items(r, 40, with_fav=False)
        if version >= 182:
            storages["Кузница защитника"] = _read_bank_items(r, 40, with_fav=False)
        if version >= 198:
            storages["Сумка пустоты"] = _read_bank_items(r, 40, with_fav=(version >= 255))
        if version >= 199:
            r.read_byte()  # voidVaultInfo

    # Buffs
    if version >= 11:
        buff_count = 44 if version >= 252 else (22 if version >= 74 else 10)
        r.read_bytes(buff_count * 8)

    # Spawn points (sentinel = -1)
    for _ in range(205):
        sx = r.read_int32()
        if sx == -1:
            break
        _sy = r.read_int32()
        _wid = r.read_int32()
        _wname = r.read_string()

    if version >= 16:
        r.read_bool()  # hbLocked
    if version >= 115:
        r.read_bytes(13)  # hideInfo (13 bools)

    angler_quests = r.read_int32() if version >= 98 else 0

    # Aggregate items across all storages
    item_locations: dict[int, list[str]] = {}
    item_totals: dict[int, int] = {}
    detailed_items: list[dict[str, Any]] = []

    for loc_name, slot_list in storages.items():
        loc_counts: dict[int, int] = {}
        for it in slot_list:
            iid = it["id"]
            st = it["stack"]
            loc_counts[iid] = loc_counts.get(iid, 0) + st
            item_totals[iid] = item_totals.get(iid, 0) + st
            if iid not in item_locations:
                item_locations[iid] = []
            if loc_name not in item_locations[iid]:
                item_locations[iid].append(loc_name)

        eng = get_search_engine()
        for iid, cnt in loc_counts.items():
            meta_it = eng.get_by_id(iid)
            detailed_items.append(
                {
                    "id": iid,
                    "name": get_item_name(iid),
                    "en": meta_it["en"] if meta_it else "",
                    "count": cnt,
                    "location": loc_name,
                }
            )

    return {
        "path": str(p.resolve()),
        "fileName": p.name,
        "mtime": int(p.stat().st_mtime),
        "version": version,
        "name": name,
        "difficulty": difficulty,
        "difficultyLabel": PLAYER_DIFFICULTY_LABELS.get(difficulty, "Классика"),
        "playTimeMinutes": play_minutes,
        "statLife": stat_life,
        "statLifeMax": stat_life_max,
        "statMana": stat_mana,
        "statManaMax": stat_mana_max,
        "anglerQuests": angler_quests,
        "upgrades": {
            "extraAccessory": extra_accessory,
            "unlockedBiomeTorches": unlocked_biome_torches,
            "ateArtisanBread": ate_artisan_bread,
            "usedAegisCrystal": used_aegis_crystal,
            "usedAegisFruit": used_aegis_fruit,
            "usedArcaneCrystal": used_arcane_crystal,
            "usedGalaxyPearl": used_galaxy_pearl,
            "usedGummyWorm": used_gummy_worm,
            "usedAmbrosia": used_ambrosia,
        },
        "itemTotals": {str(k): v for k, v in item_totals.items()},
        "itemLocations": {str(k): v for k, v in item_locations.items()},
        "items": detailed_items,
        "totalUniqueItems": len(item_totals),
    }
