from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any


STOP_WORDS = {
    "из", "в", "на", "для", "с", "со", "к", "по", "от", "и", "или", "до",
    "of", "the", "in", "a", "an", "to", "for", "and", "or",
}

# Common RU word equivalents so colloquial terms match official RU translation
WORD_EQUIV = {
    "ботин": "сапог",
    "перча": "рукав",
    "мехов": "мех",
    "эмбле": "знак",
    "инсиг": "знак",
    "парящ": "парит",
    "бумст": "обрез",
    "кинжа": "нож",
    "меча": "клино",
    "меч": "клино",
}

# Extra entries not in Item_IDs (armor sets, bosses, NPCs, events, mechanics) + popular aliases
EXTRA_ENTITIES: list[tuple[str, str, str, list[str]]] = [
    # (ru, en, kind, aliases)
    ("Золотая броня", "Gold armor", "Броня", ["золотая"]),
    ("Платиновая броня", "Platinum armor", "Броня", ["платиновая"]),
    ("Броня ниндзя", "Ninja armor", "Броня", ["костюм ниндзя"]),
    ("Гладиаторская броня", "Gladiator armor", "Броня", ["броня гладиатора"]),
    ("Ископаемая броня", "Fossil armor", "Броня", ["броня из окаменелостей"]),
    ("Древняя теневая броня", "Ancient Shadow armor", "Броня", []),
    ("Теневая броня", "Shadow armor", "Броня", []),
    ("Багровая броня", "Crimson armor", "Броня", []),
    ("Броня джунглей", "Jungle armor", "Броня", []),
    ("Метеоритная броня", "Meteor armor", "Броня", []),
    ("Броня пчелы", "Bee armor", "Броня", ["пчелиная броня"]),
    ("Литая броня", "Molten armor", "Броня", ["адская броня"]),
    ("Некроброня", "Necro armor", "Броня", ["броня некроманта"]),
    ("Обсидиановая броня", "Obsidian armor", "Броня", []),
    ("Паучья броня", "Spider armor", "Броня", []),
    ("Кристальная броня убийцы", "Crystal Assassin armor", "Броня", ["кристальная броня"]),
    ("Титановая броня", "Titanium armor", "Броня", []),
    ("Адамантитовая броня", "Adamantite armor", "Броня", []),
    ("Морозная броня", "Frost armor", "Броня", []),
    ("Запретная броня", "Forbidden armor", "Броня", []),
    ("Освящённая броня", "Hallowed armor", "Броня", []),
    ("Броня оруженосца", "Squire armor", "Броня", []),
    ("Броня монаха", "Monk armor", "Броня", []),
    ("Броня охотницы", "Huntress armor", "Броня", []),
    ("Броня подмастерья", "Apprentice armor", "Броня", []),
    ("Хлорофитовая броня", "Chlorophyte armor", "Броня", []),
    ("Черепашья броня", "Turtle armor", "Броня", []),
    ("Грибнитовая броня", "Shroomite armor", "Броня", []),
    ("Спектральная броня", "Spectre armor", "Броня", ["призрачная броня"]),
    ("Жуткая броня", "Spooky armor", "Броня", []),
    ("Броня Тики", "Tiki armor", "Броня", []),
    ("Броня жука", "Beetle armor", "Броня", ["жучиная броня"]),
    ("Броня рыцаря Вальхаллы", "Valhalla Knight armor", "Броня", ["вальхалла"]),
    ("Броня синоби-лазутчика", "Shinobi Infiltrator armor", "Броня", ["синоби"]),
    ("Броня Красной Шапочки", "Red Riding armor", "Броня", ["красная шапочка"]),
    ("Броня тёмного мастера", "Dark Artist armor", "Броня", ["темный мастер"]),
    ("Броня солнечной вспышки", "Solar Flare armor", "Броня", ["солнечная броня"]),
    ("Броня вихря", "Vortex armor", "Броня", ["вихревая броня"]),
    ("Броня туманности", "Nebula armor", "Броня", []),
    ("Броня звёздной пыли", "Stardust armor", "Броня", []),
    # Bosses
    ("Король слизней", "King Slime", "Босс", []),
    ("Глаз Ктулху", "Eye of Cthulhu", "Босс", ["eoc"]),
    ("Пожиратель миров", "Eater of Worlds", "Босс", ["eow"]),
    ("Мозг Ктулху", "Brain of Cthulhu", "Босс", ["boc"]),
    ("Королева пчёл", "Queen Bee", "Босс", []),
    ("Скелетрон", "Skeletron", "Босс", []),
    ("Циклоп-олень", "Deerclops", "Босс", []),
    ("Стена Плоти", "Wall of Flesh", "Босс", ["wof"]),
    ("Королева слизней", "Queen Slime", "Босс", []),
    ("Близнецы", "The Twins", "Босс", ["twins"]),
    ("Уничтожитель", "The Destroyer", "Босс", ["destroyer"]),
    ("Скелетрон Прайм", "Skeletron Prime", "Босс", []),
    ("Плантера", "Plantera", "Босс", []),
    ("Голем", "Golem", "Босс", []),
    ("Герцог Рыброн", "Duke Fishron", "Босс", ["рыброн"]),
    ("Императрица света", "Empress of Light", "Босс", ["eol"]),
    ("Культист-лунатик", "Lunatic Cultist", "Босс", ["культист"]),
    ("Лунный Лорд", "Moon Lord", "Босс", ["мунлорд"]),
    # Town NPCs
    ("Гид", "Guide", "НИП", []),
    ("Торговец", "Merchant", "НИП", []),
    ("Медсестра", "Nurse", "НИП", []),
    ("Подрывник", "Demolitionist", "НИП", []),
    ("Красильщик", "Dye Trader", "НИП", []),
    ("Рыбак", "Angler", "НИП", []),
    ("Зоолог", "Zoologist", "НИП", []),
    ("Гольфист", "Golfer", "НИП", []),
    ("Маляр", "Painter", "НИП", []),
    ("Оружейник", "Arms Dealer", "НИП", []),
    ("Трактирщик", "Tavernkeep", "НИП", []),
    ("Дриада", "Dryad", "НИП", []),
    ("Портной", "Clothier", "НИП", []),
    ("Гоблин-инженер", "Goblin Tinkerer", "НИП", ["гоблин"]),
    ("Знахарь", "Witch Doctor", "НИП", []),
    ("Механик", "Mechanic", "НИП", []),
    ("Тусовщица", "Party Girl", "НИП", []),
    ("Стилист", "Stylist", "НИП", []),
    ("Волшебник", "Wizard", "НИП", []),
    ("Сборщик налогов", "Tax Collector", "НИП", []),
    ("Пират", "Pirate", "НИП", []),
    ("Паромеханик", "Steampunker", "НИП", ["стимпанкер"]),
    ("Киборг", "Cyborg", "НИП", []),
    ("Трюфель", "Truffle", "НИП", []),
    ("Принцесса", "Princess", "НИП", []),
    # Mechanics / Categories / Popular colloquial aliases
    ("Мерцание", "Shimmer", "Механика", ["эфир", "шиммер"]),
    ("Пилоны", "Pylons", "Раздел", ["пилон"]),
    ("Рыбалка", "Fishing", "Раздел", []),
    ("Перековка", "Modifiers", "Раздел", ["модификаторы"]),
    # Weapons & Equipment Categories (exact RU terraria.wiki.gg section pages!)
    ("Оружие", "Weapons", "Раздел", ["все оружие", "пушки"]),
    ("Оружие ближнего боя", "Melee weapons", "Раздел", ["ближний бой", "воин оружие", "мили"]),
    ("Мечи", "Swords", "Раздел", ["меч", "клинки", "широкие мечи"]),
    ("Кистени", "Flails", "Раздел", ["булавы", "булава на цепи", "цепы", "цепное оружие", "кистень"]),
    ("Йо-йо", "Yoyos", "Раздел", ["йойо", "йо-йо список"]),
    ("Копья", "Spears", "Раздел", ["копье", "пики"]),
    ("Бумеранги", "Boomerangs", "Раздел", ["бумеранг"]),
    ("Оружие дальнего боя", "Ranged weapons", "Раздел", ["дальний бой", "стрелок оружие", "рендж"]),
    ("Луки", "Bows", "Раздел", ["лук"]),
    ("Самострелы", "Repeaters", "Раздел", ["арбалеты", "арбалет", "повторители"]),
    ("Огнестрельное оружие", "Guns", "Раздел", ["огнестрел", "пистолеты", "винтовки", "автоматы", "дробовики", "пулеметы", "ружья"]),
    ("Ракетное оружие", "Launchers", "Раздел", ["ракетницы", "гранатометы", "пусковые установки"]),
    ("Стрелы", "Arrows", "Раздел", ["стрела", "боеприпасы лука"]),
    ("Пули", "Bullets", "Раздел", ["пуля", "патроны"]),
    ("Магическое оружие", "Magic weapons", "Раздел", ["магия", "посохи", "жезлы", "книги заклинаний", "магические книги", "маг оружие"]),
    ("Оружие для призыва", "Summon weapons", "Раздел", ["призыватель", "миньоны", "посохи призыва", "турели", "стражи", "саммон"]),
    ("Хлысты", "Whips", "Раздел", ["кнуты", "плети", "хлыст"]),
    ("Броня", "Armor", "Раздел", ["доспехи", "сеты брони", "комплекты брони"]),
    ("Аксессуары", "Accessories", "Раздел", ["аксы", "аксессуар"]),
    ("Крылья", "Wings", "Раздел", ["крыло"]),
    ("Крюки-кошки", "Hooks", "Раздел", ["крюки", "кошки", "крюк-кошка"]),
    ("Средства передвижения", "Mounts", "Раздел", ["маунты", "маунт", "ездовые", "транспорт"]),
    ("Питомцы", "Pets", "Раздел", ["петы", "светящиеся питомцы", "питомец"]),
    ("Инструменты", "Tools", "Раздел", ["инструмент"]),
    ("Кирки", "Pickaxes", "Раздел", ["кирка", "буры", "дрели"]),
    ("Топоры", "Axes", "Раздел", ["топор", "бензопилы"]),
    ("Молоты", "Hammers", "Раздел", ["молот", "молотопоры"]),
    ("Удочки", "Fishing poles", "Раздел", ["удочка"]),
    ("Зелья", "Potions", "Раздел", ["банки", "зелье"]),
    ("Бафы", "Buffs", "Раздел", ["баффы", "дебаффы", "эффекты"]),
    ("Рабочие места", "Crafting stations", "Раздел", ["станции крафта", "станции создания", "верстаки", "наковальни", "печи"]),
    ("Руды", "Ores", "Раздел", ["руда"]),
    ("Слитки", "Bars", "Раздел", ["слиток"]),
    ("Биомы", "Biomes", "Раздел", ["биом"]),
    ("Боссы", "Bosses", "Раздел", ["все боссы"]),
    ("События", "Events", "Раздел", ["нашествия", "ивенты"]),
    ("Неигровые персонажи", "NPCs", "Раздел", ["нипы", "жители", "торговцы"]),
    ("Сапоги терра-искры", "Terraspark Boots", "Предмет", ["терра-ботинки", "терработинки"]),
    ("Терра-клинок", "Terra Blade", "Предмет", ["терра-меч", "террамеч"]),
    ("Щит анха", "Ankh Shield", "Предмет", ["щит анкха"]),
    ("Ракушкофон (домой)", "Shellphone", "Предмет", ["ракушкофон"]),
    ("Обрез", "Boomstick", "Предмет", ["бумстик"]),
    ("Шуба из меха флинкса", "Flinx Fur Coat", "Предмет", ["меховая шуба флинкса"]),
    ("Нагрудный знак парителей", "Soaring Insignia", "Предмет", ["парящая эмблема", "парящая инсигния"]),
    ("Потоковый резонатор", "Influx Waver", "Предмет", ["вливание потока"]),
]


def _normalize(text: str) -> str:
    s = (text or "").lower().replace("ё", "е")
    s = s.replace("«", "").replace("»", "").replace("'", "").replace("’", "")
    s = re.sub(r"[^a-zа-я0-9]+", " ", s).strip()
    return s


def _stem_token(tok: str) -> str:
    if tok.startswith("багротан"):
        return "кримт"
    if len(tok) >= 5:
        stem = tok[:5]
    elif len(tok) == 4:
        stem = tok[:4]
    else:
        stem = tok
    return WORD_EQUIV.get(stem, stem)


def _tokenize(text: str) -> set[str]:
    norm = _normalize(text)
    out: set[str] = set()
    for w in norm.split():
        if w in STOP_WORDS or len(w) <= 1:
            continue
        out.add(_stem_token(w))
    return out


def _load_json_dict(filename: str) -> dict[str, str]:
    candidates = [
        Path(__file__).resolve().parent / filename,
        Path(getattr(sys, "_MEIPASS", ".")) / "server" / filename,
    ]
    for p in candidates:
        if p.is_file():
            try:
                return json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                pass
    return {}


class TerrariaSearchEngine:
    """Unified bilingual (RU + EN) search & title resolver over all 6,195+ Terraria 1.4.5 items, bosses, armor & NPCs."""

    def __init__(self) -> None:
        self._entries: list[dict[str, Any]] = []
        self._by_id: dict[int, dict[str, Any]] = {}
        self._exact_map: dict[str, dict[str, Any]] = {}
        self._built = False

    def _ensure_built(self) -> None:
        if self._built:
            return
        self._built = True

        ru_map = _load_json_dict("item_names_ru.json")
        en_map = _load_json_dict("item_names_en.json")

        # 1. Add extra curated entities first (armor sets, bosses, NPCs, popular aliases)
        for ru, en, kind, aliases in EXTRA_ENTITIES:
            ru_clean = ru.replace("«", "").replace("»", "").strip()
            entry = {
                "id": None,
                "ru": ru_clean,
                "en": en.strip(),
                "kind": kind,
                "ru_norm": _normalize(ru_clean),
                "en_norm": _normalize(en),
                "aliases_norm": [_normalize(a) for a in aliases],
                "tokens": _tokenize(ru_clean) | _tokenize(en) | set().union(*(_tokenize(a) for a in aliases)) if aliases else (_tokenize(ru_clean) | _tokenize(en)),
                "priority": 2,
            }
            self._entries.append(entry)
            self._exact_map[entry["ru_norm"]] = entry
            self._exact_map[entry["en_norm"]] = entry
            for an in entry["aliases_norm"]:
                if an:
                    self._exact_map[an] = entry

        # 2. Add all 6,195 official RU + EN paired Terraria items
        all_ids = set(ru_map.keys()) | set(en_map.keys())
        for sid in sorted(all_ids, key=lambda x: int(x) if x.isdigit() else 999999):
            ru_raw = (ru_map.get(sid) or "").replace("«", "").replace("»", "").strip()
            en_raw = (en_map.get(sid) or "").strip()
            if not ru_raw and not en_raw:
                continue
            iid = int(sid) if sid.isdigit() else None
            ru_norm = _normalize(ru_raw)
            en_norm = _normalize(en_raw)
            entry = {
                "id": iid,
                "ru": ru_raw or en_raw,
                "en": en_raw or ru_raw,
                "kind": "Предмет",
                "ru_norm": ru_norm,
                "en_norm": en_norm,
                "aliases_norm": [],
                "tokens": _tokenize(ru_raw) | _tokenize(en_raw),
                "priority": 1,
            }
            self._entries.append(entry)
            if iid is not None:
                self._by_id[iid] = entry
            if ru_norm and ru_norm not in self._exact_map:
                self._exact_map[ru_norm] = entry
            if en_norm and en_norm not in self._exact_map:
                self._exact_map[en_norm] = entry

    def get_by_id(self, item_id: int) -> dict[str, Any] | None:
        self._ensure_built()
        return self._by_id.get(item_id)

    def matches_item_query(self, item_id: int, ru_name: str, query: str) -> bool:
        """Check if an inventory/chest item matches either a Russian or English query."""
        q_norm = _normalize(query)
        if not q_norm:
            return True
        if q_norm in _normalize(ru_name):
            return True
        self._ensure_built()
        entry = self._by_id.get(item_id)
        if entry:
            if q_norm in entry["en_norm"] or q_norm in entry["ru_norm"]:
                return True
            q_toks = _tokenize(query)
            if q_toks and q_toks.issubset(entry["tokens"]):
                return True
        return False

    def search(self, query: str, limit: int = 12) -> list[dict[str, Any]]:
        """Unified bilingual instant search across RU + EN titles, aliases, and word-order permutations."""
        self._ensure_built()
        q_norm = _normalize(query)
        if not q_norm:
            return []
        q_toks = _tokenize(query)

        scored: list[tuple[float, dict[str, Any]]] = []
        seen_keys: set[tuple[str, str]] = set()

        for e in self._entries:
            score = 0.0
            exact = False
            if q_norm == e["ru_norm"] or q_norm == e["en_norm"] or q_norm in e["aliases_norm"]:
                score = 100.0 + e["priority"] * 5
                exact = True
            elif e["ru_norm"].startswith(q_norm) or e["en_norm"].startswith(q_norm) or any(a.startswith(q_norm) for a in e["aliases_norm"]):
                score = 80.0 + e["priority"] * 3 - min(len(e["ru"]), 40) * 0.1
            elif q_norm in e["ru_norm"] or q_norm in e["en_norm"] or any(q_norm in a for a in e["aliases_norm"]):
                score = 60.0 + e["priority"] * 2 - min(len(e["ru"]), 40) * 0.1
            elif q_toks:
                overlap = len(q_toks & e["tokens"])
                if overlap > 0:
                    ratio_q = overlap / len(q_toks)
                    ratio_e = overlap / max(len(e["tokens"]), 1)
                    if ratio_q >= 0.65:
                        score = 35.0 + ratio_q * 25.0 + ratio_e * 12.0 + e["priority"]
            if score > 0:
                key = (e["ru_norm"], e["en_norm"])
                if key not in seen_keys:
                    seen_keys.add(key)
                    scored.append((score, {
                        "id": e["id"],
                        "ru": e["ru"],
                        "en": e["en"],
                        "kind": e["kind"],
                        "exact": exact,
                        "score": round(score, 2),
                    }))

        scored.sort(key=lambda pair: (-pair[0], len(pair[1]["ru"])))
        return [item for _, item in scored[:limit]]

    def resolve(self, query: str) -> dict[str, Any] | None:
        """Resolve any colloquial/permuted RU or EN name to official {ru, en, id}."""
        self._ensure_built()
        q_norm = _normalize(query)
        if not q_norm:
            return None
        if q_norm in self._exact_map:
            e = self._exact_map[q_norm]
            return {"id": e["id"], "ru": e["ru"], "en": e["en"], "kind": e["kind"], "score": 100.0}

        hits = self.search(query, limit=3)
        if hits and hits[0]["score"] >= 50.0:
            return hits[0]
        return None


_ENGINE_SINGLETON: TerrariaSearchEngine | None = None


def get_search_engine() -> TerrariaSearchEngine:
    global _ENGINE_SINGLETON
    if _ENGINE_SINGLETON is None:
        _ENGINE_SINGLETON = TerrariaSearchEngine()
    return _ENGINE_SINGLETON
