use once_cell::sync::Lazy;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

const ITEM_NAMES_RU_JSON: &str = include_str!("../assets/item_names_ru.json");
const ITEM_NAMES_EN_JSON: &str = include_str!("../assets/item_names_en.json");

const STOP_WORDS: &[&str] = &[
    "из", "в", "на", "для", "с", "со", "к", "по", "от", "и", "или", "до",
    "of", "the", "in", "a", "an", "to", "for", "and", "or",
];

fn word_equiv(stem: &str) -> &str {
    match stem {
        "ботин" => "сапог",
        "перча" => "рукав",
        "мехов" => "мех",
        "эмбле" => "знак",
        "инсиг" => "знак",
        "парящ" => "парит",
        "бумст" => "обрез",
        "кинжа" => "нож",
        "меча" | "меч" => "клино",
        _ => stem,
    }
}

const EXTRA_ENTITIES: &[(&str, &str, &str, &[&str])] = &[
    // Armor sets
    ("Золотая броня", "Gold armor", "Броня", &["золотая"]),
    ("Платиновая броня", "Platinum armor", "Броня", &["платиновая"]),
    ("Броня ниндзя", "Ninja armor", "Броня", &["костюм ниндзя"]),
    ("Гладиаторская броня", "Gladiator armor", "Броня", &["броня гладиатора"]),
    ("Ископаемая броня", "Fossil armor", "Броня", &["броня из окаменелостей"]),
    ("Древняя теневая броня", "Ancient Shadow armor", "Броня", &[]),
    ("Теневая броня", "Shadow armor", "Броня", &[]),
    ("Багровая броня", "Crimson armor", "Броня", &[]),
    ("Броня джунглей", "Jungle armor", "Броня", &[]),
    ("Метеоритная броня", "Meteor armor", "Броня", &[]),
    ("Броня пчелы", "Bee armor", "Броня", &["пчелиная броня"]),
    ("Литая броня", "Molten armor", "Броня", &["адская броня"]),
    ("Некроброня", "Necro armor", "Броня", &["броня некроманта"]),
    ("Обсидиановая броня", "Obsidian armor", "Броня", &[]),
    ("Паучья броня", "Spider armor", "Броня", &[]),
    ("Кристальная броня убийцы", "Crystal Assassin armor", "Броня", &["кристальная броня"]),
    ("Титановая броня", "Titanium armor", "Броня", &[]),
    ("Адамантитовая броня", "Adamantite armor", "Броня", &[]),
    ("Морозная броня", "Frost armor", "Броня", &[]),
    ("Запретная броня", "Forbidden armor", "Броня", &[]),
    ("Освящённая броня", "Hallowed armor", "Броня", &[]),
    ("Броня оруженосца", "Squire armor", "Броня", &[]),
    ("Броня монаха", "Monk armor", "Броня", &[]),
    ("Броня охотницы", "Huntress armor", "Броня", &[]),
    ("Броня подмастерья", "Apprentice armor", "Броня", &[]),
    ("Хлорофитовая броня", "Chlorophyte armor", "Броня", &[]),
    ("Черепашья броня", "Turtle armor", "Броня", &[]),
    ("Грибнитовая броня", "Shroomite armor", "Броня", &[]),
    ("Спектральная броня", "Spectre armor", "Броня", &["призрачная броня"]),
    ("Жуткая броня", "Spooky armor", "Броня", &[]),
    ("Броня Тики", "Tiki armor", "Броня", &[]),
    ("Броня жука", "Beetle armor", "Броня", &["жучиная броня"]),
    ("Броня рыцаря Вальхаллы", "Valhalla Knight armor", "Броня", &["вальхалла"]),
    ("Броня синоби-лазутчика", "Shinobi Infiltrator armor", "Броня", &["синоби"]),
    ("Броня Красной Шапочки", "Red Riding armor", "Броня", &["красная шапочка"]),
    ("Броня тёмного мастера", "Dark Artist armor", "Броня", &["темный мастер"]),
    ("Броня солнечной вспышки", "Solar Flare armor", "Броня", &["солнечная броня"]),
    ("Броня вихря", "Vortex armor", "Броня", &["вихревая броня"]),
    ("Броня туманности", "Nebula armor", "Броня", &[]),
    ("Броня звёздной пыли", "Stardust armor", "Броня", &[]),
    // Bosses
    ("Король слизней", "King Slime", "Босс", &[]),
    ("Глаз Ктулху", "Eye of Cthulhu", "Босс", &["eoc"]),
    ("Пожиратель миров", "Eater of Worlds", "Босс", &["eow"]),
    ("Мозг Ктулху", "Brain of Cthulhu", "Босс", &["boc"]),
    ("Королева пчёл", "Queen Bee", "Босс", &[]),
    ("Скелетрон", "Skeletron", "Босс", &[]),
    ("Циклоп-олень", "Deerclops", "Босс", &[]),
    ("Стена Плоти", "Wall of Flesh", "Босс", &["wof"]),
    ("Королева слизней", "Queen Slime", "Босс", &[]),
    ("Близнецы", "The Twins", "Босс", &["twins"]),
    ("Уничтожитель", "The Destroyer", "Босс", &["destroyer"]),
    ("Скелетрон Прайм", "Skeletron Prime", "Босс", &[]),
    ("Плантера", "Plantera", "Босс", &[]),
    ("Голем", "Golem", "Босс", &[]),
    ("Герцог Рыброн", "Duke Fishron", "Босс", &["рыброн"]),
    ("Императрица света", "Empress of Light", "Босс", &["eol"]),
    ("Культист-лунатик", "Lunatic Cultist", "Босс", &["культист"]),
    ("Лунный Лорд", "Moon Lord", "Босс", &["мунлорд"]),
    // Town NPCs
    ("Гид", "Guide", "НИП", &[]),
    ("Торговец", "Merchant", "НИП", &[]),
    ("Медсестра", "Nurse", "НИП", &[]),
    ("Подрывник", "Demolitionist", "НИП", &[]),
    ("Красильщик", "Dye Trader", "НИП", &[]),
    ("Рыбак", "Angler", "НИП", &[]),
    ("Зоолог", "Zoologist", "НИП", &[]),
    ("Гольфист", "Golfer", "НИП", &[]),
    ("Маляр", "Painter", "НИП", &[]),
    ("Оружейник", "Arms Dealer", "НИП", &[]),
    ("Трактирщик", "Tavernkeep", "НИП", &[]),
    ("Дриада", "Dryad", "НИП", &[]),
    ("Портной", "Clothier", "НИП", &[]),
    ("Гоблин-инженер", "Goblin Tinkerer", "НИП", &["гоблин"]),
    ("Знахарь", "Witch Doctor", "НИП", &[]),
    ("Механик", "Mechanic", "НИП", &[]),
    ("Тусовщица", "Party Girl", "НИП", &[]),
    ("Стилист", "Stylist", "НИП", &[]),
    ("Волшебник", "Wizard", "НИП", &[]),
    ("Сборщик налогов", "Tax Collector", "НИП", &[]),
    ("Пират", "Pirate", "НИП", &[]),
    ("Паромеханик", "Steampunker", "НИП", &["стимпанкер"]),
    ("Киборг", "Cyborg", "НИП", &[]),
    ("Трюфель", "Truffle", "НИП", &[]),
    ("Принцесса", "Princess", "НИП", &[]),
    // Mechanics / Sections / Colloquial aliases
    ("Мерцание", "Shimmer", "Механика", &["эфир", "шиммер"]),
    ("Пилоны", "Pylons", "Раздел", &["пилон"]),
    ("Рыбалка", "Fishing", "Раздел", &[]),
    ("Перековка", "Modifiers", "Раздел", &["модификаторы"]),
    ("Оружие", "Weapons", "Раздел", &["все оружие", "пушки"]),
    ("Оружие ближнего боя", "Melee weapons", "Раздел", &["ближний бой", "воин оружие", "мили"]),
    ("Мечи", "Swords", "Раздел", &["меч", "клинки", "широкие мечи"]),
    ("Кистени", "Flails", "Раздел", &["булавы", "булава на цепи", "цепы", "цепное оружие", "кистень"]),
    ("Йо-йо", "Yoyos", "Раздел", &["йойо", "йо-йо список"]),
    ("Копья", "Spears", "Раздел", &["копье", "пики"]),
    ("Бумеранги", "Boomerangs", "Раздел", &["бумеранг"]),
    ("Оружие дальнего боя", "Ranged weapons", "Раздел", &["дальний бой", "стрелок оружие", "рендж"]),
    ("Луки", "Bows", "Раздел", &["лук"]),
    ("Самострелы", "Repeaters", "Раздел", &["арбалеты", "арбалет", "повторители"]),
    ("Огнестрельное оружие", "Guns", "Раздел", &["огнестрел", "пистолеты", "винтовки", "автоматы", "дробовики", "пулеметы", "ружья"]),
    ("Ракетное оружие", "Launchers", "Раздел", &["ракетницы", "гранатометы", "пусковые установки"]),
    ("Стрелы", "Arrows", "Раздел", &["стрела", "боеприпасы лука"]),
    ("Пули", "Bullets", "Раздел", &["пуля", "патроны"]),
    ("Магическое оружие", "Magic weapons", "Раздел", &["магия", "посохи", "жезлы", "книги заклинаний", "магические книги", "маг оружие"]),
    ("Оружие для призыва", "Summon weapons", "Раздел", &["призыватель", "миньоны", "посохи призыва", "турели", "стражи", "саммон"]),
    ("Хлысты", "Whips", "Раздел", &["кнуты", "плети", "хлыст"]),
    ("Броня", "Armor", "Раздел", &["доспехи", "сеты брони", "комплекты брони"]),
    ("Аксессуары", "Accessories", "Раздел", &["аксы", "аксессуар"]),
    ("Крылья", "Wings", "Раздел", &["крыло"]),
    ("Крюки-кошки", "Hooks", "Раздел", &["крюки", "кошки", "крюк-кошка"]),
    ("Средства передвижения", "Mounts", "Раздел", &["маунты", "маунт", "ездовые", "транспорт"]),
    ("Питомцы", "Pets", "Раздел", &["петы", "светящиеся питомцы", "питомец"]),
    ("Инструменты", "Tools", "Раздел", &["инструмент"]),
    ("Кирки", "Pickaxes", "Раздел", &["кирка", "буры", "дрели"]),
    ("Топоры", "Axes", "Раздел", &["топор", "бензопилы"]),
    ("Молоты", "Hammers", "Раздел", &["молот", "молотопоры"]),
    ("Удочки", "Fishing poles", "Раздел", &["удочка"]),
    ("Зелья", "Potions", "Раздел", &["банки", "зелье"]),
    ("Бафы", "Buffs", "Раздел", &["баффы", "дебаффы", "эффекты"]),
    ("Рабочие места", "Crafting stations", "Раздел", &["станции крафта", "станции создания", "верстаки", "наковальни", "печи"]),
    ("Руды", "Ores", "Раздел", &["руда"]),
    ("Слитки", "Bars", "Раздел", &["слиток"]),
    ("Биомы", "Biomes", "Раздел", &["биом"]),
    ("Боссы", "Bosses", "Раздел", &["все боссы"]),
    ("События", "Events", "Раздел", &["нашествия", "ивенты"]),
    ("Неигровые персонажи", "NPCs", "Раздел", &["нипы", "жители", "торговцы"]),
    ("Сапоги терра-искры", "Terraspark Boots", "Предмет", &["терра-ботинки", "терработинки"]),
    ("Терра-клинок", "Terra Blade", "Предмет", &["терра-меч", "террамеч"]),
    ("Щит анха", "Ankh Shield", "Предмет", &["щит анкха"]),
    ("Ракушкофон (домой)", "Shellphone", "Предмет", &["ракушкофон"]),
    ("Обрез", "Boomstick", "Предмет", &["бумстик"]),
    ("Шуба из меха флинкса", "Flinx Fur Coat", "Предмет", &["меховая шуба флинкса"]),
    ("Нагрудный знак парителей", "Soaring Insignia", "Предмет", &["парящая эмблема", "парящая инсигния"]),
    ("Потоковый резонатор", "Influx Waver", "Предмет", &["вливание потока"]),
];

#[derive(Debug, Clone)]
pub struct SearchEntry {
    pub id: Option<i32>,
    pub ru: String,
    pub en: String,
    pub kind: String,
    pub ru_norm: String,
    pub en_norm: String,
    pub aliases_norm: Vec<String>,
    pub tokens: HashSet<String>,
    pub priority: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchHit {
    pub id: Option<i32>,
    pub ru: String,
    pub en: String,
    pub kind: String,
    pub exact: bool,
    pub score: f64,
}

pub fn normalize_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last_space = true;
    for ch in text.chars() {
        let low = ch.to_lowercase().next().unwrap_or(ch);
        let mapped = if low == 'ё' { 'е' } else { low };
        if mapped == '«' || mapped == '»' || mapped == '\'' || mapped == '’' {
            continue;
        }
        if mapped.is_alphanumeric() {
            out.push(mapped);
            last_space = false;
        } else if !last_space {
            out.push(' ');
            last_space = true;
        }
    }
    out.trim().to_string()
}

fn stem_token(tok: &str) -> String {
    if tok.starts_with("багротан") {
        return "кримт".to_string();
    }
    let chars: Vec<char> = tok.chars().collect();
    let stem: String = if chars.len() >= 5 {
        chars[..5].iter().collect()
    } else if chars.len() == 4 {
        chars[..4].iter().collect()
    } else {
        tok.to_string()
    };
    word_equiv(&stem).to_string()
}

fn tokenize(text: &str) -> HashSet<String> {
    let norm = normalize_text(text);
    let mut out = HashSet::new();
    for w in norm.split_whitespace() {
        if w.chars().count() <= 1 || STOP_WORDS.contains(&w) {
            continue;
        }
        out.insert(stem_token(w));
    }
    out
}

pub struct TerrariaSearchEngine {
    entries: Vec<SearchEntry>,
    by_id: HashMap<i32, usize>,
    exact_map: HashMap<String, usize>,
    ru_names_by_id: HashMap<i32, String>,
}

impl TerrariaSearchEngine {
    fn build() -> Self {
        let ru_map: HashMap<String, String> = serde_json::from_str(ITEM_NAMES_RU_JSON).unwrap_or_default();
        let en_map: HashMap<String, String> = serde_json::from_str(ITEM_NAMES_EN_JSON).unwrap_or_default();

        let mut ru_names_by_id = HashMap::with_capacity(ru_map.len());
        for (k, v) in &ru_map {
            if let Ok(id) = k.parse::<i32>() {
                ru_names_by_id.insert(id, v.clone());
            }
        }

        let mut entries = Vec::with_capacity(EXTRA_ENTITIES.len() + ru_map.len() + 64);
        let mut by_id = HashMap::new();
        let mut exact_map = HashMap::new();

        for &(ru, en, kind, aliases) in EXTRA_ENTITIES {
            let ru_clean = ru.replace(['«', '»'], "").trim().to_string();
            let en_clean = en.trim().to_string();
            let ru_norm = normalize_text(&ru_clean);
            let en_norm = normalize_text(&en_clean);
            let aliases_norm: Vec<String> = aliases.iter().map(|a| normalize_text(a)).collect();
            let mut tokens = tokenize(&ru_clean);
            tokens.extend(tokenize(&en_clean));
            for a in aliases {
                tokens.extend(tokenize(a));
            }
            let idx = entries.len();
            exact_map.insert(ru_norm.clone(), idx);
            exact_map.insert(en_norm.clone(), idx);
            for an in &aliases_norm {
                if !an.is_empty() {
                    exact_map.insert(an.clone(), idx);
                }
            }
            entries.push(SearchEntry {
                id: None,
                ru: ru_clean,
                en: en_clean,
                kind: kind.to_string(),
                ru_norm,
                en_norm,
                aliases_norm,
                tokens,
                priority: 2,
            });
        }

        let mut all_ids: Vec<i32> = ru_map
            .keys()
            .chain(en_map.keys())
            .filter_map(|k| k.parse::<i32>().ok())
            .collect();
        all_ids.sort_unstable();
        all_ids.dedup();

        for iid in all_ids {
            let sid = iid.to_string();
            let ru_raw = ru_map
                .get(&sid)
                .map(|s| s.replace(['«', '»'], "").trim().to_string())
                .unwrap_or_default();
            let en_raw = en_map.get(&sid).map(|s| s.trim().to_string()).unwrap_or_default();
            if ru_raw.is_empty() && en_raw.is_empty() {
                continue;
            }
            let ru_norm = normalize_text(&ru_raw);
            let en_norm = normalize_text(&en_raw);
            let mut tokens = tokenize(&ru_raw);
            tokens.extend(tokenize(&en_raw));
            let idx = entries.len();
            by_id.insert(iid, idx);
            if !ru_norm.is_empty() {
                exact_map.entry(ru_norm.clone()).or_insert(idx);
            }
            if !en_norm.is_empty() {
                exact_map.entry(en_norm.clone()).or_insert(idx);
            }
            entries.push(SearchEntry {
                id: Some(iid),
                ru: if ru_raw.is_empty() { en_raw.clone() } else { ru_raw },
                en: if en_raw.is_empty() {
                    ru_names_by_id.get(&iid).cloned().unwrap_or_default()
                } else {
                    en_raw
                },
                kind: "Предмет".to_string(),
                ru_norm,
                en_norm,
                aliases_norm: Vec::new(),
                tokens,
                priority: 1,
            });
        }

        Self {
            entries,
            by_id,
            exact_map,
            ru_names_by_id,
        }
    }

    pub fn get_by_id(&self, item_id: i32) -> Option<&SearchEntry> {
        self.by_id.get(&item_id).map(|&idx| &self.entries[idx])
    }

    pub fn get_item_name_ru(&self, item_id: i32) -> String {
        self.ru_names_by_id
            .get(&item_id)
            .cloned()
            .unwrap_or_else(|| format!("Предмет #{}", item_id))
    }

    pub fn matches_item_query(&self, item_id: i32, ru_name: &str, query: &str) -> bool {
        let q_norm = normalize_text(query);
        if q_norm.is_empty() {
            return true;
        }
        if normalize_text(ru_name).contains(&q_norm) {
            return true;
        }
        if let Some(e) = self.get_by_id(item_id) {
            if e.en_norm.contains(&q_norm) || e.ru_norm.contains(&q_norm) {
                return true;
            }
            let q_toks = tokenize(query);
            if !q_toks.is_empty() && q_toks.is_subset(&e.tokens) {
                return true;
            }
        }
        false
    }

    pub fn search(&self, query: &str, limit: usize) -> Vec<SearchHit> {
        let q_norm = normalize_text(query);
        if q_norm.is_empty() {
            return Vec::new();
        }
        let q_toks = tokenize(query);

        let mut scored: Vec<(f64, SearchHit)> = Vec::new();
        let mut seen: HashSet<(String, String)> = HashSet::new();

        for e in &self.entries {
            let mut score = 0.0f64;
            let mut exact = false;
            if q_norm == e.ru_norm
                || q_norm == e.en_norm
                || e.aliases_norm.iter().any(|a| a == &q_norm)
            {
                score = 100.0 + (e.priority as f64) * 5.0;
                exact = true;
            } else if e.ru_norm.starts_with(&q_norm)
                || e.en_norm.starts_with(&q_norm)
                || e.aliases_norm.iter().any(|a| a.starts_with(&q_norm))
            {
                let len_pen = (e.ru.chars().count().min(40) as f64) * 0.1;
                score = 80.0 + (e.priority as f64) * 3.0 - len_pen;
            } else if e.ru_norm.contains(&q_norm)
                || e.en_norm.contains(&q_norm)
                || e.aliases_norm.iter().any(|a| a.contains(&q_norm))
            {
                let len_pen = (e.ru.chars().count().min(40) as f64) * 0.1;
                score = 60.0 + (e.priority as f64) * 2.0 - len_pen;
            } else if !q_toks.is_empty() {
                let overlap = q_toks.intersection(&e.tokens).count();
                if overlap > 0 {
                    let ratio_q = overlap as f64 / q_toks.len() as f64;
                    let ratio_e = overlap as f64 / e.tokens.len().max(1) as f64;
                    if ratio_q >= 0.65 {
                        score = 35.0 + ratio_q * 25.0 + ratio_e * 12.0 + (e.priority as f64);
                    }
                }
            }

            if score > 0.0 {
                let key = (e.ru_norm.clone(), e.en_norm.clone());
                if seen.insert(key) {
                    scored.push((
                        score,
                        SearchHit {
                            id: e.id,
                            ru: e.ru.clone(),
                            en: e.en.clone(),
                            kind: e.kind.clone(),
                            exact,
                            score: (score * 100.0).round() / 100.0,
                        },
                    ));
                }
            }
        }

        scored.sort_by(|a, b| {
            b.0.partial_cmp(&a.0)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.1.ru.chars().count().cmp(&b.1.ru.chars().count()))
        });
        scored.into_iter().take(limit).map(|(_, h)| h).collect()
    }

    pub fn resolve(&self, query: &str) -> Option<SearchHit> {
        let q_norm = normalize_text(query);
        if q_norm.is_empty() {
            return None;
        }
        if let Some(&idx) = self.exact_map.get(&q_norm) {
            let e = &self.entries[idx];
            return Some(SearchHit {
                id: e.id,
                ru: e.ru.clone(),
                en: e.en.clone(),
                kind: e.kind.clone(),
                exact: true,
                score: 100.0,
            });
        }
        let hits = self.search(query, 3);
        if let Some(first) = hits.into_iter().next() {
            if first.score >= 50.0 {
                return Some(first);
            }
        }
        None
    }
}

pub static SEARCH_ENGINE: Lazy<TerrariaSearchEngine> = Lazy::new(TerrariaSearchEngine::build);
