from __future__ import annotations

import ctypes
import io
import os
import struct
import winreg
from pathlib import Path
from typing import Any


ORE_NAMES = {
    7: "Медь",
    166: "Олово",
    6: "Железо",
    167: "Свинец",
    9: "Серебро",
    168: "Вольфрам",
    8: "Золото",
    169: "Платина",
    107: "Кобальт",
    221: "Палладий",
    108: "Мифрил",
    222: "Орихалк",
    111: "Адамантит",
    223: "Титан",
}

GAME_MODE_MAP = {
    0: "classic",
    1: "expert",
    2: "master",
    3: "classic",  # Journey mode -> treat HP scaling as classic unless overridden
}

GAME_MODE_LABEL = {
    0: "Классика",
    1: "Эксперт",
    2: "Мастер",
    3: "Путешествие (Journey)",
}


class _BinReader:
    def __init__(self, data: bytes) -> None:
        self.buf = io.BytesIO(data)

    @property
    def pos(self) -> int:
        return self.buf.tell()

    def seek(self, offset: int) -> None:
        self.buf.seek(offset)

    def read_bytes(self, n: int) -> bytes:
        b = self.buf.read(n)
        if len(b) < n:
            raise EOFError("Неожиданный конец файла .wld")
        return b

    def read_bool(self) -> bool:
        return self.read_bytes(1)[0] != 0

    def read_byte(self) -> int:
        return self.read_bytes(1)[0]

    def read_int16(self) -> int:
        return struct.unpack("<h", self.read_bytes(2))[0]

    def read_uint16(self) -> int:
        return struct.unpack("<H", self.read_bytes(2))[0]

    def read_int32(self) -> int:
        return struct.unpack("<i", self.read_bytes(4))[0]

    def read_uint32(self) -> int:
        return struct.unpack("<I", self.read_bytes(4))[0]

    def read_int64(self) -> int:
        return struct.unpack("<q", self.read_bytes(8))[0]

    def read_uint64(self) -> int:
        return struct.unpack("<Q", self.read_bytes(8))[0]

    def read_single(self) -> float:
        return struct.unpack("<f", self.read_bytes(4))[0]

    def read_double(self) -> float:
        return struct.unpack("<d", self.read_bytes(8))[0]

    def read_string(self) -> str:
        # C# BinaryReader 7-bit encoded length + UTF-8 bytes
        length = 0
        shift = 0
        while True:
            b = self.read_byte()
            length |= (b & 0x7F) << shift
            if (b & 0x80) == 0:
                break
            shift += 7
            if shift > 35:
                raise ValueError("Повреждённая длина строки в .wld")
        raw = self.read_bytes(length)
        return raw.decode("utf-8", errors="replace")


def get_documents_dir() -> Path | None:
    try:
        buf = ctypes.create_unicode_buffer(260)
        # CSIDL_PERSONAL = 5 (My Documents, handles OneDrive & Russian folder names)
        res = ctypes.windll.shell32.SHGetFolderPathW(0, 5, 0, 0, buf)
        if res == 0 and buf.value:
            return Path(buf.value)
    except Exception:
        pass
    home = Path.home()
    for cand in (home / "Documents", home / "OneDrive" / "Documents", home / "OneDrive" / "Документы"):
        if cand.is_dir():
            return cand
    return None


def get_steam_dir() -> Path | None:
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam") as key:
            val, _ = winreg.QueryValueEx(key, "SteamPath")
            if val:
                p = Path(val)
                if p.is_dir():
                    return p
    except Exception:
        pass
    for cand in (Path(r"C:\Program Files (x86)\Steam"), Path(r"C:\Program Files\Steam")):
        if cand.is_dir():
            return cand
    return None


def discover_world_files() -> list[dict[str, Any]]:
    """Find all vanilla (and Steam Cloud) Terraria .wld save files on this PC."""
    candidates: list[tuple[Path, str]] = []

    docs = get_documents_dir()
    if docs:
        vanilla_worlds = docs / "My Games" / "Terraria" / "Worlds"
        if vanilla_worlds.is_dir():
            for p in vanilla_worlds.glob("*.wld"):
                candidates.append((p, "Локальный"))

    steam = get_steam_dir()
    if steam:
        userdata = steam / "userdata"
        if userdata.is_dir():
            for p in userdata.glob("*/105600/remote/worlds/*.wld"):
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
            parsed = parse_world_file(path)
            results.append(
                {
                    "path": str(path.resolve()),
                    "fileName": path.name,
                    "source": source,
                    "mtime": int(stat.st_mtime),
                    "sizeBytes": stat.st_size,
                    "title": parsed["title"],
                    "worldId": parsed.get("worldId"),
                    "version": parsed["version"],
                    "difficulty": parsed["difficulty"],
                    "gameModeLabel": parsed["gameModeLabel"],
                    "evil": parsed["evil"],
                    "hardMode": parsed["hardMode"],
                    "sizeLabel": parsed["sizeLabel"],
                    "defeatedBosses": parsed["defeatedBosses"],
                    "bossCount": len(parsed["defeatedBosses"]),
                }
            )
        except Exception as exc:
            results.append(
                {
                    "path": str(path.resolve()),
                    "fileName": path.name,
                    "source": source,
                    "mtime": int(path.stat().st_mtime) if path.exists() else 0,
                    "title": path.stem,
                    "error": str(exc),
                }
            )

    results.sort(key=lambda x: x.get("mtime", 0), reverse=True)
    return results


def parse_world_file(path: Path | str) -> dict[str, Any]:
    """Read-only parser for Terraria V2 .wld header (1.3 through 1.4.5.x / v329+)."""
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"Файл мира не найден: {p}")

    # Only read the first 256 KB (header is typically ~10-20 KB, never needs full 12MB tile map!)
    with p.open("rb") as f:
        head_bytes = f.read(262144)

    r = _BinReader(head_bytes)
    version = r.read_uint32()
    if version < 135:
        raise ValueError(f"Слишком старая версия мира ({version}), поддерживается 1.3+")

    magic = r.read_bytes(7)
    if magic != b"relogic":
        raise ValueError("Неверная сигнатура файла (ожидается 'relogic')")

    file_type = r.read_byte()
    if file_type != 2:
        raise ValueError(f"Неверный тип файла ({file_type}, ожидается мир = 2)")

    revision = r.read_uint32()
    _flags = r.read_uint64()

    num_sections = r.read_uint16()
    section_pointers = [r.read_int32() for _ in range(num_sections)]
    if len(section_pointers) < 2:
        raise ValueError("Недостаточно секций в заголовке .wld")

    # Skip TileFrameImportant bit array directly to section 0 (World Header)
    header_start = section_pointers[0]
    header_end = section_pointers[1]
    if header_end > len(head_bytes):
        with p.open("rb") as f:
            head_bytes = f.read(header_end + 64)
        r = _BinReader(head_bytes)

    r.seek(header_start)

    title = r.read_string()
    if version >= 179:
        seed = str(r.read_int32()) if version == 179 else r.read_string()
        _world_gen_ver = r.read_uint64()
    else:
        seed = ""

    if version >= 181:
        _guid = r.read_bytes(16)

    world_id = r.read_int32()
    _left = r.read_int32()
    _right = r.read_int32()
    _top = r.read_int32()
    _bottom = r.read_int32()
    tiles_high = r.read_int32()
    tiles_wide = r.read_int32()

    if tiles_wide <= 4500:
        size_label = "Маленький"
    elif tiles_wide <= 6600:
        size_label = "Средний"
    else:
        size_label = "Большой"

    special_seeds: list[str] = []
    if version >= 209:
        game_mode = r.read_int32()
        if version >= 222 and r.read_bool():
            special_seeds.append("Drunk World")
        if version >= 227 and r.read_bool():
            special_seeds.append("For the Worthy")
        if version >= 238 and r.read_bool():
            special_seeds.append("Celebrationmk10")
        if version >= 239 and r.read_bool():
            special_seeds.append("The Constant")
        if version >= 241 and r.read_bool():
            special_seeds.append("Not the Bees")
        if version >= 249 and r.read_bool():
            special_seeds.append("Remix")
        if version >= 266 and r.read_bool():
            special_seeds.append("No Traps")
        if version >= 267 and r.read_bool():
            special_seeds.append("Zenith (Get Fixed Boi)")
        if version >= 302 and r.read_bool():
            special_seeds.append("Skyblock")
    elif version == 208:
        game_mode = 2 if r.read_bool() else 0
    elif version >= 112:
        game_mode = 1 if r.read_bool() else 0
    else:
        game_mode = 0

    if version >= 141:
        _creation_time = r.read_int64()
    if version >= 284:
        _last_played = r.read_int64()

    _moon_type = r.read_byte()
    # TreeX (3), TreeStyle (4), CaveBackX (3), CaveBackStyle (4), Ice/Jungle/Hell back (3), SpawnX/Y (2) = 19 int32s
    for _ in range(19):
        r.read_int32()

    _ground_level = r.read_double()
    _rock_level = r.read_double()
    _time = r.read_double()
    _day_time = r.read_bool()
    _moon_phase = r.read_int32()
    _blood_moon = r.read_bool()
    _is_eclipse = r.read_bool()
    _dungeon_x = r.read_int32()
    _dungeon_y = r.read_int32()

    is_crimson = r.read_bool()

    downed_eye = r.read_bool()
    downed_evil_boss = r.read_bool()
    downed_skeletron = r.read_bool()
    downed_queen_bee = r.read_bool()
    downed_destroyer = r.read_bool()
    downed_twins = r.read_bool()
    downed_prime = r.read_bool()
    _downed_mech_any = r.read_bool()
    downed_plantera = r.read_bool()
    downed_golem = r.read_bool()

    downed_king_slime = r.read_bool() if version >= 118 else False

    saved_goblin = r.read_bool()
    saved_wizard = r.read_bool()
    saved_mech = r.read_bool()
    downed_goblins = r.read_bool()
    _downed_clown = r.read_bool()
    downed_frost_legion = r.read_bool()
    downed_pirates = r.read_bool()

    _shadow_orb_smashed = r.read_bool()
    _spawn_meteor = r.read_bool()
    _shadow_orb_count = r.read_byte()
    altar_count = r.read_int32()
    hard_mode = r.read_bool()
    if version >= 257:
        _party_of_doom = r.read_bool()

    _inv_delay = r.read_int32()
    _inv_size = r.read_int32()
    _inv_type = r.read_int32()
    _inv_x = r.read_double()
    if version >= 118:
        _slime_rain_time = r.read_double()
    if version >= 113:
        _sundial_cooldown = r.read_byte()

    _is_raining = r.read_bool()
    _temp_rain_time = r.read_int32()
    _temp_max_rain = r.read_single()

    ore_cobalt = r.read_int32()
    ore_mythril = r.read_int32()
    ore_adamantite = r.read_int32()

    # 8 background bytes
    r.read_bytes(8)
    _cloud_bg = r.read_int32()
    _num_clouds = r.read_int16()
    _wind_speed = r.read_single()

    # Angler quest finishers
    angler_count = r.read_int32()
    for _ in range(angler_count):
        r.read_string()

    saved_angler = r.read_bool()
    _angler_quest = r.read_int32()
    saved_stylist = r.read_bool()
    saved_tax_collector = r.read_bool() if version >= 140 else False
    saved_golfer = r.read_bool() if version >= 201 else False

    _inv_size_start = r.read_int32()
    _cultist_delay = r.read_int32()

    # Banners (KilledMobs + ClaimableBanners in 289+)
    num_mobs = r.read_int16()
    r.read_bytes(num_mobs * 4)
    if version >= 289:
        num_claimable = r.read_int16()
        r.read_bytes(num_claimable * 2)

    if version >= 140:
        _fast_forward = r.read_bool()

    downed_fishron = r.read_bool()
    downed_martians = r.read_bool() if version >= 140 else False
    downed_cultist = r.read_bool() if version >= 140 else False
    downed_moonlord = r.read_bool() if version >= 140 else False

    downed_pumpkin_king = r.read_bool()
    _downed_mourning_wood = r.read_bool()
    downed_ice_queen = r.read_bool()
    _downed_santank = r.read_bool()
    _downed_everscream = r.read_bool()

    downed_pillars = []
    if version >= 140:
        if r.read_bool():
            downed_pillars.append("Солнечный")
        if r.read_bool():
            downed_pillars.append("Вихревой")
        if r.read_bool():
            downed_pillars.append("Туманности")
        if r.read_bool():
            downed_pillars.append("Звёздной пыли")
        # 4 active pillar bools + apocalypse
        r.read_bytes(5)

    if version >= 170:
        r.read_bytes(2)  # party manual/genuine
        r.read_int32()   # party cooldown
        num_party = r.read_int32()
        r.read_bytes(num_party * 4)

    if version >= 174:
        r.read_bool()
        r.read_int32()
        r.read_single()
        r.read_single()

    saved_bartender = False
    downed_dd2_t1 = downed_dd2_t2 = downed_dd2_t3 = False
    if version >= 178:
        saved_bartender = r.read_bool()
        downed_dd2_t1 = r.read_bool()
        downed_dd2_t2 = r.read_bool()
        downed_dd2_t3 = r.read_bool()

    if version > 194:
        r.read_byte()  # mushroom bg
    if version >= 215:
        r.read_byte()  # underworld bg
    if version >= 195:
        r.read_bytes(3)  # bg tree 2..4

    combat_book_1 = r.read_bool() if version >= 204 else False

    if version >= 207:
        r.read_int32()
        r.read_bytes(3)

    if version >= 211:
        num_trees = r.read_int32()
        r.read_bytes(num_trees * 4)

    if version >= 212:
        r.read_bytes(2)

    ore_copper = ore_iron = ore_silver = ore_gold = -1
    if version >= 216:
        ore_copper = r.read_int32()
        ore_iron = r.read_int32()
        ore_silver = r.read_int32()
        ore_gold = r.read_int32()

    if version >= 217:
        r.read_bytes(3)  # bought cat/dog/bunny

    downed_empress = False
    downed_queen_slime = False
    if version >= 223:
        downed_empress = r.read_bool()
        downed_queen_slime = r.read_bool()

    downed_deerclops = r.read_bool() if version >= 240 else False

    if version >= 250:
        r.read_bool()  # slime blue
    if version >= 251:
        r.read_bytes(8)  # unlocked merchant..princess

    combat_book_2 = r.read_bool() if version >= 259 else False
    peddlers_satchel = r.read_bool() if version >= 260 else False

    # Build defeated boss IDs matching web/js/data/bosses.js
    defeated_bosses: list[str] = []
    if downed_king_slime:
        defeated_bosses.append("king_slime")
    if downed_eye:
        defeated_bosses.append("eye_of_cthulhu")
    if downed_evil_boss:
        defeated_bosses.append("brain_of_cthulhu" if is_crimson else "eater_of_worlds")
    if downed_queen_bee:
        defeated_bosses.append("queen_bee")
    if downed_skeletron:
        defeated_bosses.append("skeletron")
    if downed_deerclops:
        defeated_bosses.append("deerclops")
    if hard_mode:
        defeated_bosses.append("wall_of_flesh")
    if downed_queen_slime:
        defeated_bosses.append("queen_slime")
    if downed_twins:
        defeated_bosses.append("the_twins")
    if downed_destroyer:
        defeated_bosses.append("the_destroyer")
    if downed_prime:
        defeated_bosses.append("skeletron_prime")
    if downed_plantera:
        defeated_bosses.append("plantera")
    if downed_golem:
        defeated_bosses.append("golem")
    if downed_fishron:
        defeated_bosses.append("duke_fishron")
    if downed_empress:
        defeated_bosses.append("empress_of_light")
    if downed_cultist:
        defeated_bosses.append("lunatic_cultist")
    if downed_moonlord:
        defeated_bosses.append("moon_lord")

    ores = [
        ORE_NAMES[o]
        for o in (ore_copper, ore_iron, ore_silver, ore_gold, ore_cobalt, ore_mythril, ore_adamantite)
        if o in ORE_NAMES
    ]

    saved_npcs = []
    for flag, label in (
        (saved_goblin, "Гоблин-инженер"),
        (saved_mech, "Механик"),
        (saved_angler, "Рыбак"),
        (saved_stylist, "Стилист"),
        (saved_golfer, "Гольфист"),
        (saved_bartender, "Трактирщик"),
        (saved_wizard, "Волшебник"),
        (saved_tax_collector, "Сборщик налогов"),
    ):
        if flag:
            saved_npcs.append(label)

    defeated_events = []
    defeated_event_ids = []
    for flag, eid, label in (
        (downed_goblins, "goblin_army", "Нашествие гоблинов"),
        (downed_pirates, "pirate_invasion", "Нашествие пиратов"),
        (downed_frost_legion, "frost_legion", "Морозный легион"),
        (downed_pumpkin_king, "pumpkin_moon", "Тыквенная луна"),
        (downed_ice_queen, "frost_moon", "Морозная луна"),
        (downed_martians, "martian_madness", "Марсианское безумие"),
        (downed_dd2_t1 or downed_dd2_t2 or downed_dd2_t3, "old_ones_army", "Армия Древних"),
    ):
        if flag:
            defeated_events.append(label)
            defeated_event_ids.append(eid)
    if len(downed_pillars) >= 4:
        defeated_event_ids.append("lunar_events")
    dd2_tiers = [t for t, f in ((1, downed_dd2_t1), (2, downed_dd2_t2), (3, downed_dd2_t3)) if f]

    return {
        "path": str(p.resolve()),
        "fileName": p.name,
        "mtime": int(p.stat().st_mtime),
        "version": version,
        "revision": revision,
        "title": title,
        "seed": seed,
        "worldId": world_id,
        "sizeLabel": size_label,
        "tilesWide": tiles_wide,
        "tilesHigh": tiles_high,
        "difficulty": GAME_MODE_MAP.get(game_mode, "classic"),
        "gameMode": game_mode,
        "gameModeLabel": GAME_MODE_LABEL.get(game_mode, "Классика"),
        "evil": "crimson" if is_crimson else "corruption",
        "hardMode": hard_mode,
        "altarCount": altar_count,
        "specialSeeds": special_seeds,
        "defeatedBosses": defeated_bosses,
        "savedNpcs": saved_npcs,
        "defeatedEvents": defeated_events,
        "defeatedEventIds": defeated_event_ids,
        "dd2Tiers": dd2_tiers,
        "downedPillars": downed_pillars,
        "ores": ores,
        "worldUpgrades": {
            "combatBook1": combat_book_1,
            "combatBook2": combat_book_2,
            "peddlersSatchel": peddlers_satchel,
        },
        "headerPosCheck": {"parsedUpTo": r.pos, "headerEnd": header_end},
    }


# Mapping from Crafting Tree node IDs (web/js/data/crafts.js) to Terraria Item NetIDs
CRAFT_NODE_ITEM_IDS: dict[str, list[int]] = {
    # Zenith
    "zenith_root": [4956],
    "z_terra_blade": [757],
    "z_true_nights_edge": [675],
    "z_nights_edge": [273],
    "z_evil_sword": [46, 795],
    "z_muramasa": [155],
    "z_blade_of_grass": [190],
    "z_volcano": [121],
    "z_mech_souls": [547, 548, 549],
    "z_true_excalibur": [674],
    "z_excalibur": [368],
    "z_chloro": [1006],
    "z_broken_hero": [1570],
    "z_meowmere": [3063],
    "z_star_wrath": [3065],
    "z_influx_waver": [2880],
    "z_horsemans_blade": [1826],
    "z_seedler": [3018],
    "z_starfury": [65],
    "z_bee_keeper": [1123],
    "z_enchanted_sword": [989],
    "z_copper_shortsword": [3507],
    # Terraspark Boots
    "ts_root": [5000],
    "ts_frostspark": [1862],
    "ts_lightning": [898],
    "ts_spectre": [405],
    "ts_hermes": [54, 1579, 4055, 3200],
    "ts_rocket": [128],
    "ts_aglet": [285],
    "ts_anklet": [212],
    "ts_ice_skates": [950],
    "ts_lava_waders": [908],
    "ts_obs_water": [907],
    "ts_water_walk": [863],
    "ts_obs_skull": [193, 4004],
    "ts_lava_charm": [906],
    "ts_obs_rose": [1323, 4004],
    # Ankh Shield
    "ankh_root": [1613],
    "ankh_obs_shield": [397],
    "ankh_cobalt": [156],
    "ankh_skull": [193],
    "ankh_charm": [1612],
    "ankh_armor_bracing": [901],
    "ankh_polish": [886],
    "ankh_vitamins": [892],
    "ankh_medicated": [902],
    "ankh_bandage": [885],
    "ankh_bezoar": [887],
    "ankh_plan": [903],
    "ankh_clock": [889],
    "ankh_map": [893],
    "ankh_mantra": [904],
    "ankh_megaphone": [890],
    "ankh_nazar": [891],
    "ankh_reflective": [5354],
    "ankh_blindfold": [888],
    "ankh_mirror": [3781],
    # Shellphone
    "sp_root": [5358, 5359, 5360, 5361],
    "sp_cell_phone": [3124],
    "sp_mirror": [50, 3199],
    "sp_pda": [3123],
    "sp_gps": [395],
    "sp_watch": [17, 709],
    "sp_depth": [18],
    "sp_compass": [393],
    "sp_rek": [3122],
    "sp_tally": [3095],
    "sp_lifeform": [3118],
    "sp_radar": [3084],
    "sp_goblin": [3121],
    "sp_metal": [3102],
    "sp_stopwatch": [3099],
    "sp_dps": [3119],
    "sp_fishfinder": [3036],
    "sp_guide": [3120],
    "sp_radio": [3037],
    "sp_sextant": [3096],
    "sp_magic_conch": [4263],
    "sp_demon_conch": [4819],
    # Celestial Shell
    "cs_root": [3110],
    "cs_celestial_stone": [1865],
    "cs_sun": [899],
    "cs_moon": [900],
    "cs_moon_shell": [861],
    "cs_neptune": [497],
    "cs_charm": [485],
    # Fire Gauntlet
    "fg_root": [1343],
    "fg_mech_glove": [936],
    "fg_power_glove": [897],
    "fg_titan": [536],
    "fg_feral": [211],
    "fg_avenger": [935],
    "fg_emblem": [489, 490, 491, 2998],
    "fg_souls": [547, 548, 549],
    "fg_magma": [1322],
    # Recon Scope
    "rs_root": [4005],
    "rs_sniper": [1858],
    "rs_rifle": [1300],
    "rs_destroyer": [1301],
    "rs_avenger": [935],
    "rs_golem_eye": [1248],
    "rs_putrid": [3015],
    # Drill Containment Unit
    "dcu_root": [2768],
    "dcu_luminite": [3467],
    "dcu_chloro": [1006],
    "dcu_shroom": [1552],
    "dcu_spectre": [3261],
    "dcu_hellstone": [175],
    "dcu_meteor": [117],
}


def _format_world_coords(x: int, y: int, tiles_wide: int, ground_level: float) -> str:
    center_x = tiles_wide // 2
    dx = (x - center_x) * 2
    horiz = f"{abs(dx)} {'Вост.' if dx >= 0 else 'Зап.'}" if dx != 0 else "Центр"
    dy = int((y - ground_level) * 2)
    vert = f"{abs(dy)} {'Подз.' if dy > 0 else 'Пов.'}"
    return f"{horiz}, {vert}"


def parse_world_chests(path: Path | str) -> dict[str, Any]:
    """Fast read-only parser for ALL chests in a Terraria .wld file (jumps directly to sectionPointers[2])."""
    from .search_engine import get_search_engine
    from .terraria_player import get_item_name

    eng = get_search_engine()

    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"Файл мира не найден: {p}")

    with p.open("rb") as f:
        # Read file header & section pointers
        head = f.read(256)
        r = _BinReader(head)
        version = r.read_uint32()
        magic = r.read_bytes(7)
        if magic != b"relogic":
            raise ValueError("Неверная сигнатура .wld")
        _ftype = r.read_byte()
        _rev = r.read_uint32()
        _flags = r.read_uint64()
        num_sections = r.read_uint16()
        section_pointers = [r.read_int32() for _ in range(num_sections)]
        if len(section_pointers) < 4:
            raise ValueError("Недостаточно секций в .wld")

        # Quickly grab tilesWide & groundLevel from world header
        header_start = section_pointers[0]
        f.seek(header_start)
        hdr_bytes = f.read(min(4096, section_pointers[1] - header_start))
        rh = _BinReader(hdr_bytes)
        world_title = rh.read_string()
        if version >= 179:
            if version == 179:
                rh.read_int32()
            else:
                rh.read_string()
            rh.read_uint64()
        if version >= 181:
            rh.read_bytes(16)
        rh.read_int32()  # worldId
        rh.read_bytes(16)  # L/R/T/B
        _tiles_high = rh.read_int32()
        tiles_wide = rh.read_int32()
        # Skip gameMode + special seeds + timestamps + moon + 19 ints to groundLevel
        if version >= 209:
            rh.read_int32()
            for min_v in (222, 227, 238, 239, 241, 249, 266, 267, 302):
                if version >= min_v:
                    rh.read_bool()
        elif version >= 112:
            rh.read_bool()
        if version >= 141:
            rh.read_int64()
        if version >= 284:
            rh.read_int64()
        rh.read_byte()
        rh.read_bytes(19 * 4)
        ground_level = rh.read_double()

        # Jump directly to Chests section (section_pointers[2] .. section_pointers[3])
        chest_start = section_pointers[2]
        chest_end = section_pointers[3]
        f.seek(chest_start)
        chest_bytes = f.read(chest_end - chest_start)

    rc = _BinReader(chest_bytes)
    total_chests = rc.read_int16()
    default_max = rc.read_int16() if version < 294 else 40

    chests: list[dict[str, Any]] = []
    item_totals: dict[int, int] = {}
    item_chest_map: dict[int, list[str]] = {}

    for idx in range(total_chests):
        cx = rc.read_int32()
        cy = rc.read_int32()
        cname = rc.read_string().strip()
        max_items = rc.read_int32() if version >= 294 else default_max

        slot_items: list[dict[str, Any]] = []
        coords = _format_world_coords(cx, cy, tiles_wide, ground_level)
        label = cname if cname else f"Сундук ({coords})"

        for _ in range(max_items):
            stack = rc.read_int16()
            if stack > 0:
                net_id = rc.read_int32()
                _prefix = rc.read_byte()
                if net_id > 0:
                    meta_it = eng.get_by_id(net_id)
                    slot_items.append(
                        {
                            "id": net_id,
                            "name": get_item_name(net_id),
                            "en": meta_it["en"] if meta_it else "",
                            "count": stack,
                        }
                    )
                    item_totals[net_id] = item_totals.get(net_id, 0) + stack
                    locs = item_chest_map.setdefault(net_id, [])
                    if label not in locs and len(locs) < 5:
                        locs.append(label)

        if slot_items:
            chests.append(
                {
                    "index": idx,
                    "name": cname,
                    "label": label,
                    "x": cx,
                    "y": cy,
                    "coords": coords,
                    "items": slot_items,
                }
            )

    return {
        "worldTitle": world_title,
        "totalChests": total_chests,
        "nonEmptyChests": len(chests),
        "chests": chests,
        "itemTotals": {str(k): v for k, v in item_totals.items()},
        "itemLocations": {str(k): v for k, v in item_chest_map.items()},
    }


def compute_auto_craft_matches(
    player_locations: dict[str, list[str]] | None,
    chest_locations: dict[str, list[str]] | None,
) -> dict[str, dict[str, Any]]:
    """Return dict[craftNodeId] = {source: 'player'|'chest', where: '...'} for automatically found items."""
    p_locs = player_locations or {}
    c_locs = chest_locations or {}
    matches: dict[str, dict[str, Any]] = {}

    for node_id, item_ids in CRAFT_NODE_ITEM_IDS.items():
        # For multi-soul nodes (z_mech_souls / fg_souls), require all 3 souls
        if node_id in ("z_mech_souls", "fg_souls"):
            has_all_p = all(str(i) in p_locs for i in item_ids)
            has_all_both = all((str(i) in p_locs or str(i) in c_locs) for i in item_ids)
            if has_all_p:
                matches[node_id] = {"source": "player", "where": "У персонажа"}
            elif has_all_both:
                matches[node_id] = {"source": "chest", "where": "Персонаж / Сундуки"}
            continue

        found_where = None
        found_src = None
        for iid in item_ids:
            key = str(iid)
            if key in p_locs:
                found_src = "player"
                found_where = ", ".join(p_locs[key][:2])
                break
        if not found_src:
            for iid in item_ids:
                key = str(iid)
                if key in c_locs:
                    found_src = "chest"
                    found_where = c_locs[key][0]
                    break
        if found_src:
            matches[node_id] = {"source": found_src, "where": found_where}

    return matches

