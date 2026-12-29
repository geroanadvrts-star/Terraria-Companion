use flate2::write::ZlibEncoder;
use flate2::Compression;
use once_cell::sync::Lazy;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

static WORLD_PARSE_CACHE: Lazy<Mutex<HashMap<String, (i64, u64, Value)>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

use crate::search_engine::SEARCH_ENGINE;

pub struct BinReader<'a> {
    data: &'a [u8],
    pub pos: usize,
}

impl<'a> BinReader<'a> {
    pub fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    pub fn len(&self) -> usize {
        self.data.len()
    }

    pub fn seek(&mut self, offset: usize) {
        self.pos = offset.min(self.data.len());
    }

    pub fn read_bytes(&mut self, n: usize) -> Result<&'a [u8], String> {
        if self.pos + n > self.data.len() {
            return Err("Неожиданный конец бинарного файла".to_string());
        }
        let slice = &self.data[self.pos..self.pos + n];
        self.pos += n;
        Ok(slice)
    }

    pub fn read_bool(&mut self) -> Result<bool, String> {
        Ok(self.read_byte()? != 0)
    }

    pub fn read_byte(&mut self) -> Result<u8, String> {
        Ok(self.read_bytes(1)?[0])
    }

    pub fn read_i16(&mut self) -> Result<i16, String> {
        let b = self.read_bytes(2)?;
        Ok(i16::from_le_bytes([b[0], b[1]]))
    }

    pub fn read_u16(&mut self) -> Result<u16, String> {
        let b = self.read_bytes(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    pub fn read_i32(&mut self) -> Result<i32, String> {
        let b = self.read_bytes(4)?;
        Ok(i32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn read_u32(&mut self) -> Result<u32, String> {
        let b = self.read_bytes(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn read_i64(&mut self) -> Result<i64, String> {
        let b = self.read_bytes(8)?;
        Ok(i64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]))
    }

    pub fn read_u64(&mut self) -> Result<u64, String> {
        let b = self.read_bytes(8)?;
        Ok(u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]))
    }

    pub fn read_f32(&mut self) -> Result<f32, String> {
        let b = self.read_bytes(4)?;
        Ok(f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn read_f64(&mut self) -> Result<f64, String> {
        let b = self.read_bytes(8)?;
        Ok(f64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]))
    }

    pub fn read_string(&mut self) -> Result<String, String> {
        let mut length: usize = 0;
        let mut shift: u32 = 0;
        loop {
            let b = self.read_byte()?;
            length |= ((b & 0x7F) as usize) << shift;
            if (b & 0x80) == 0 {
                break;
            }
            shift += 7;
            if shift > 35 {
                return Err("Повреждённая длина строки в файле Terraria".to_string());
            }
        }
        let raw = self.read_bytes(length)?;
        Ok(String::from_utf8_lossy(raw).into_owned())
    }
}

pub fn file_mtime_sec(path: &Path) -> i64 {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn canonical_string(path: &Path) -> String {
    let p = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let s = p.to_string_lossy().into_owned();
    // Strip Windows extended-length \\?\ prefix for clean display & JSON parity
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

pub fn get_documents_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::UI::Shell::SHGetFolderPathW;
        let mut buf = [0u16; 260];
        let res = unsafe { SHGetFolderPathW(std::ptr::null_mut(), 5, std::ptr::null_mut(), 0, buf.as_mut_ptr()) };
        if res == 0 {
            let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            if len > 0 {
                let p = PathBuf::from(String::from_utf16_lossy(&buf[..len]));
                if p.is_dir() {
                    return Some(p);
                }
            }
        }
    }
    if let Ok(home) = std::env::var("USERPROFILE") {
        let hp = PathBuf::from(home);
        for cand in [hp.join("Documents"), hp.join("OneDrive").join("Documents"), hp.join("OneDrive").join("Документы")] {
            if cand.is_dir() {
                return Some(cand);
            }
        }
    }
    None
}

pub fn get_steam_dir() -> Option<PathBuf> {
    if let Ok(hkcu) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam") {
        if let Ok(val) = hkcu.get_value::<String, _>("SteamPath") {
            let p = PathBuf::from(val);
            if p.is_dir() {
                return Some(p);
            }
        }
    }
    for cand in [PathBuf::from(r"C:\Program Files (x86)\Steam"), PathBuf::from(r"C:\Program Files\Steam")] {
        if cand.is_dir() {
            return Some(cand);
        }
    }
    None
}

fn ore_name(id: i32) -> Option<&'static str> {
    match id {
        7 => Some("Медь"),
        166 => Some("Олово"),
        6 => Some("Железо"),
        167 => Some("Свинец"),
        9 => Some("Серебро"),
        168 => Some("Вольфрам"),
        8 => Some("Золото"),
        169 => Some("Платина"),
        107 => Some("Кобальт"),
        221 => Some("Палладий"),
        108 => Some("Мифрил"),
        222 => Some("Орихалк"),
        111 => Some("Адамантит"),
        223 => Some("Титан"),
        _ => None,
    }
}

fn game_mode_str(gm: i32) -> &'static str {
    match gm {
        1 => "expert",
        2 => "master",
        _ => "classic",
    }
}

fn game_mode_label(gm: i32) -> &'static str {
    match gm {
        0 => "Классика",
        1 => "Эксперт",
        2 => "Мастер",
        3 => "Путешествие (Journey)",
        _ => "Классика",
    }
}

pub fn discover_world_files() -> Vec<Value> {
    let mut candidates: Vec<(PathBuf, &'static str)> = Vec::new();

    if let Some(docs) = get_documents_dir() {
        let dir = docs.join("My Games").join("Terraria").join("Worlds");
        if let Ok(rd) = fs::read_dir(&dir) {
            for e in rd.flatten() {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("wld")).unwrap_or(false) {
                    candidates.push((p, "Локальный"));
                }
            }
        }
    }

    if let Some(steam) = get_steam_dir() {
        let ud = steam.join("userdata");
        if let Ok(rd) = fs::read_dir(&ud) {
            for e in rd.flatten() {
                let wdir = e.path().join("105600").join("remote").join("worlds");
                if let Ok(wrd) = fs::read_dir(&wdir) {
                    for we in wrd.flatten() {
                        let p = we.path();
                        if p.extension().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("wld")).unwrap_or(false) {
                            candidates.push((p, "Steam Cloud"));
                        }
                    }
                }
            }
        }
    }

    let mut results: Vec<Value> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for (path, source) in candidates {
        let cstr = canonical_string(&path);
        let key = cstr.to_lowercase();
        if !seen.insert(key) {
            continue;
        }
        let mtime = file_mtime_sec(&path);
        let size_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let file_name = path.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        match parse_world_file(&path) {
            Ok(parsed) => {
                let bosses = parsed["defeatedBosses"].as_array().cloned().unwrap_or_default();
                results.push(json!({
                    "path": cstr,
                    "fileName": file_name,
                    "source": source,
                    "mtime": mtime,
                    "sizeBytes": size_bytes,
                    "title": parsed["title"],
                    "worldId": parsed["worldId"],
                    "version": parsed["version"],
                    "difficulty": parsed["difficulty"],
                    "gameModeLabel": parsed["gameModeLabel"],
                    "evil": parsed["evil"],
                    "hardMode": parsed["hardMode"],
                    "sizeLabel": parsed["sizeLabel"],
                    "defeatedBosses": bosses,
                    "bossCount": bosses.len(),
                }));
            }
            Err(err) => {
                results.push(json!({
                    "path": cstr,
                    "fileName": file_name,
                    "source": source,
                    "mtime": mtime,
                    "title": path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
                    "error": err,
                }));
            }
        }
    }

    results.sort_by(|a, b| {
        let ma = a["mtime"].as_i64().unwrap_or(0);
        let mb = b["mtime"].as_i64().unwrap_or(0);
        mb.cmp(&ma)
    });
    results
}

pub fn parse_world_file(path: &Path) -> Result<Value, String> {
    if !path.is_file() {
        return Err(format!("Файл мира не найден: {}", path.display()));
    }
    let mtime = file_mtime_sec(path);
    let size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let cache_key = canonical_string(path).to_lowercase();
    if let Ok(guard) = WORLD_PARSE_CACHE.lock() {
        if let Some((cm, cs, val)) = guard.get(&cache_key) {
            if *cm == mtime && *cs == size {
                return Ok(val.clone());
            }
        }
    }
    let res = parse_world_file_uncached(path)?;
    if let Ok(mut guard) = WORLD_PARSE_CACHE.lock() {
        if guard.len() > 64 {
            guard.clear();
        }
        guard.insert(cache_key, (mtime, size, res.clone()));
    }
    Ok(res)
}

fn parse_world_file_uncached(path: &Path) -> Result<Value, String> {
    let mut f = File::open(path).map_err(|e| format!("Ошибка чтения .wld: {}", e))?;
    let mut head_bytes = vec![0u8; 262_144];
    let nread = f.read(&mut head_bytes).map_err(|e| format!("Ошибка чтения .wld: {}", e))?;
    head_bytes.truncate(nread);

    let (version, revision, header_start, header_end) = {
        let mut r = BinReader::new(&head_bytes);
        let version = r.read_u32()?;
        if version < 135 {
            return Err(format!("Слишком старая версия мира ({}), поддерживается 1.3+", version));
        }
        let magic = r.read_bytes(7)?;
        if magic != b"relogic" {
            return Err("Неверная сигнатура файла (ожидается 'relogic')".to_string());
        }
        let file_type = r.read_byte()?;
        if file_type != 2 {
            return Err(format!("Неверный тип файла ({}, ожидается мир = 2)", file_type));
        }
        let revision = r.read_u32()?;
        let _flags = r.read_u64()?;
        let num_sections = r.read_u16()? as usize;
        let mut ptrs = Vec::with_capacity(num_sections);
        for _ in 0..num_sections {
            ptrs.push(r.read_i32()? as usize);
        }
        if ptrs.len() < 2 {
            return Err("Недостаточно секций в заголовке .wld".to_string());
        }
        (version, revision, ptrs[0], ptrs[1])
    };

    if header_end > head_bytes.len() {
        f.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
        head_bytes = vec![0u8; header_end + 64];
        let n2 = f.read(&mut head_bytes).map_err(|e| e.to_string())?;
        head_bytes.truncate(n2);
    }

    let mut r = BinReader::new(&head_bytes);
    r.seek(header_start);

    let title = r.read_string()?;
    let seed = if version >= 179 {
        let s = if version == 179 {
            r.read_i32()?.to_string()
        } else {
            r.read_string()?
        };
        let _world_gen_ver = r.read_u64()?;
        s
    } else {
        String::new()
    };

    if version >= 181 {
        let _guid = r.read_bytes(16)?;
    }

    let world_id = r.read_i32()?;
    let _bounds = r.read_bytes(16)?;
    let tiles_high = r.read_i32()?;
    let tiles_wide = r.read_i32()?;

    let size_label = if tiles_wide <= 4500 {
        "Маленький"
    } else if tiles_wide <= 6600 {
        "Средний"
    } else {
        "Большой"
    };

    let mut special_seeds: Vec<&'static str> = Vec::new();
    let game_mode = if version >= 209 {
        let gm = r.read_i32()?;
        for (min_v, lbl) in [
            (222u32, "Drunk World"),
            (227, "For the Worthy"),
            (238, "Celebrationmk10"),
            (239, "The Constant"),
            (241, "Not the Bees"),
            (249, "Remix"),
            (266, "No Traps"),
            (267, "Zenith (Get Fixed Boi)"),
            (302, "Skyblock"),
        ] {
            if version >= min_v && r.read_bool()? {
                special_seeds.push(lbl);
            }
        }
        gm
    } else if version == 208 {
        if r.read_bool()? { 2 } else { 0 }
    } else if version >= 112 {
        if r.read_bool()? { 1 } else { 0 }
    } else {
        0
    };

    if version >= 141 {
        let _ct = r.read_i64()?;
    }
    if version >= 284 {
        let _lp = r.read_i64()?;
    }

    let _moon_type = r.read_byte()?;
    r.read_bytes(19 * 4)?;
    let ground_level = r.read_f64()?;
    let rock_level = r.read_f64()?;
    let _time = r.read_f64()?;
    let day_time = r.read_bool()?;
    let moon_phase = r.read_i32()?;
    let blood_moon = r.read_bool()?;
    let is_eclipse = r.read_bool()?;
    let _dungeon_x = r.read_i32()?;
    let _dungeon_y = r.read_i32()?;

    let is_crimson = r.read_bool()?;

    let downed_eye = r.read_bool()?;
    let downed_evil_boss = r.read_bool()?;
    let downed_skeletron = r.read_bool()?;
    let downed_queen_bee = r.read_bool()?;
    let downed_destroyer = r.read_bool()?;
    let downed_twins = r.read_bool()?;
    let downed_prime = r.read_bool()?;
    let _downed_mech_any = r.read_bool()?;
    let downed_plantera = r.read_bool()?;
    let downed_golem = r.read_bool()?;

    let downed_king_slime = if version >= 118 { r.read_bool()? } else { false };

    let saved_goblin = r.read_bool()?;
    let saved_wizard = r.read_bool()?;
    let saved_mech = r.read_bool()?;
    let downed_goblins = r.read_bool()?;
    let _downed_clown = r.read_bool()?;
    let downed_frost_legion = r.read_bool()?;
    let downed_pirates = r.read_bool()?;

    let _shadow_orb_smashed = r.read_bool()?;
    let _spawn_meteor = r.read_bool()?;
    let _shadow_orb_count = r.read_byte()?;
    let altar_count = r.read_i32()?;
    let hard_mode = r.read_bool()?;
    if version >= 257 {
        let _party_of_doom = r.read_bool()?;
    }

    let _inv_delay = r.read_i32()?;
    let _inv_size = r.read_i32()?;
    let _inv_type = r.read_i32()?;
    let _inv_x = r.read_f64()?;
    if version >= 118 {
        let _slime_rain = r.read_f64()?;
    }
    if version >= 113 {
        let _sundial = r.read_byte()?;
    }

    let _is_raining = r.read_bool()?;
    let _temp_rain_time = r.read_i32()?;
    let _temp_max_rain = r.read_f32()?;

    let ore_cobalt = r.read_i32()?;
    let ore_mythril = r.read_i32()?;
    let ore_adamantite = r.read_i32()?;

    r.read_bytes(8)?;
    let _cloud_bg = r.read_i32()?;
    let _num_clouds = r.read_i16()?;
    let _wind_speed = r.read_f32()?;

    let angler_count = r.read_i32()?.max(0) as usize;
    let mut angler_finished_today: Vec<String> = Vec::with_capacity(angler_count.min(64));
    for _ in 0..angler_count {
        let who = r.read_string()?;
        if !who.trim().is_empty() && angler_finished_today.len() < 64 {
            angler_finished_today.push(who);
        }
    }

    let saved_angler = r.read_bool()?;
    let angler_quest = r.read_i32()?;
    let saved_stylist = r.read_bool()?;
    let saved_tax_collector = if version >= 140 { r.read_bool()? } else { false };
    let saved_golfer = if version >= 201 { r.read_bool()? } else { false };

    let _inv_size_start = r.read_i32()?;
    let _cultist_delay = r.read_i32()?;

    let num_mobs = r.read_i16()?.max(0) as usize;
    r.read_bytes(num_mobs * 4)?;
    if version >= 289 {
        let num_claimable = r.read_i16()?.max(0) as usize;
        r.read_bytes(num_claimable * 2)?;
    }

    if version >= 140 {
        let _fast_forward = r.read_bool()?;
    }

    let downed_fishron = r.read_bool()?;
    let downed_martians = if version >= 140 { r.read_bool()? } else { false };
    let downed_cultist = if version >= 140 { r.read_bool()? } else { false };
    let downed_moonlord = if version >= 140 { r.read_bool()? } else { false };

    let downed_pumpkin_king = r.read_bool()?;
    let _downed_mourning_wood = r.read_bool()?;
    let downed_ice_queen = r.read_bool()?;
    let _downed_santank = r.read_bool()?;
    let _downed_everscream = r.read_bool()?;

    let mut downed_pillars: Vec<&'static str> = Vec::new();
    if version >= 140 {
        if r.read_bool()? { downed_pillars.push("Солнечный"); }
        if r.read_bool()? { downed_pillars.push("Вихревой"); }
        if r.read_bool()? { downed_pillars.push("Туманности"); }
        if r.read_bool()? { downed_pillars.push("Звёздной пыли"); }
        r.read_bytes(5)?;
    }

    if version >= 170 {
        r.read_bytes(2)?;
        let _party_cd = r.read_i32()?;
        let num_party = r.read_i32()?.max(0) as usize;
        r.read_bytes(num_party * 4)?;
    }

    if version >= 174 {
        let _ = r.read_bool()?;
        let _ = r.read_i32()?;
        let _ = r.read_f32()?;
        let _ = r.read_f32()?;
    }

    let mut saved_bartender = false;
    let (mut dd2_t1, mut dd2_t2, mut dd2_t3) = (false, false, false);
    if version >= 178 {
        saved_bartender = r.read_bool()?;
        dd2_t1 = r.read_bool()?;
        dd2_t2 = r.read_bool()?;
        dd2_t3 = r.read_bool()?;
    }

    if version > 194 { r.read_byte()?; }
    if version >= 215 { r.read_byte()?; }
    if version >= 195 { r.read_bytes(3)?; }

    let combat_book_1 = if version >= 204 { r.read_bool()? } else { false };

    if version >= 207 {
        let _ = r.read_i32()?;
        r.read_bytes(3)?;
    }

    if version >= 211 {
        let num_trees = r.read_i32()?.max(0) as usize;
        r.read_bytes(num_trees * 4)?;
    }

    if version >= 212 {
        r.read_bytes(2)?;
    }

    let (mut ore_copper, mut ore_iron, mut ore_silver, mut ore_gold) = (-1, -1, -1, -1);
    if version >= 216 {
        ore_copper = r.read_i32()?;
        ore_iron = r.read_i32()?;
        ore_silver = r.read_i32()?;
        ore_gold = r.read_i32()?;
    }

    if version >= 217 {
        r.read_bytes(3)?;
    }

    let (mut downed_empress, mut downed_queen_slime) = (false, false);
    if version >= 223 {
        downed_empress = r.read_bool()?;
        downed_queen_slime = r.read_bool()?;
    }

    let downed_deerclops = if version >= 240 { r.read_bool()? } else { false };

    if version >= 250 { let _ = r.read_bool()?; }
    if version >= 251 { r.read_bytes(8)?; }

    let combat_book_2 = if version >= 259 { r.read_bool()? } else { false };
    let peddlers_satchel = if version >= 260 { r.read_bool()? } else { false };

    let mut defeated_bosses: Vec<&'static str> = Vec::new();
    if downed_king_slime { defeated_bosses.push("king_slime"); }
    if downed_eye { defeated_bosses.push("eye_of_cthulhu"); }
    if downed_evil_boss {
        defeated_bosses.push(if is_crimson { "brain_of_cthulhu" } else { "eater_of_worlds" });
    }
    if downed_queen_bee { defeated_bosses.push("queen_bee"); }
    if downed_skeletron { defeated_bosses.push("skeletron"); }
    if downed_deerclops { defeated_bosses.push("deerclops"); }
    if hard_mode { defeated_bosses.push("wall_of_flesh"); }
    if downed_queen_slime { defeated_bosses.push("queen_slime"); }
    if downed_twins { defeated_bosses.push("the_twins"); }
    if downed_destroyer { defeated_bosses.push("the_destroyer"); }
    if downed_prime { defeated_bosses.push("skeletron_prime"); }
    if downed_plantera { defeated_bosses.push("plantera"); }
    if downed_golem { defeated_bosses.push("golem"); }
    if downed_fishron { defeated_bosses.push("duke_fishron"); }
    if downed_empress { defeated_bosses.push("empress_of_light"); }
    if downed_cultist { defeated_bosses.push("lunatic_cultist"); }
    if downed_moonlord { defeated_bosses.push("moon_lord"); }

    let ores: Vec<&'static str> = [ore_copper, ore_iron, ore_silver, ore_gold, ore_cobalt, ore_mythril, ore_adamantite]
        .into_iter()
        .filter_map(ore_name)
        .collect();

    let mut saved_npcs: Vec<&'static str> = Vec::new();
    for (flag, lbl) in [
        (saved_goblin, "Гоблин-инженер"),
        (saved_mech, "Механик"),
        (saved_angler, "Рыбак"),
        (saved_stylist, "Стилист"),
        (saved_golfer, "Гольфист"),
        (saved_bartender, "Трактирщик"),
        (saved_wizard, "Волшебник"),
        (saved_tax_collector, "Сборщик налогов"),
    ] {
        if flag {
            saved_npcs.push(lbl);
        }
    }

    let mut defeated_events: Vec<&'static str> = Vec::new();
    let mut defeated_event_ids: Vec<&'static str> = Vec::new();
    for (flag, eid, lbl) in [
        (downed_goblins, "goblin_army", "Нашествие гоблинов"),
        (downed_pirates, "pirate_invasion", "Нашествие пиратов"),
        (downed_frost_legion, "frost_legion", "Морозный легион"),
        (downed_pumpkin_king, "pumpkin_moon", "Тыквенная луна"),
        (downed_ice_queen, "frost_moon", "Морозная луна"),
        (downed_martians, "martian_madness", "Марсианское безумие"),
        (dd2_t1 || dd2_t2 || dd2_t3, "old_ones_army", "Армия Древних"),
    ] {
        if flag {
            defeated_events.push(lbl);
            defeated_event_ids.push(eid);
        }
    }
    if downed_pillars.len() >= 4 {
        defeated_event_ids.push("lunar_events");
    }
    let dd2_tiers: Vec<i32> = [(1, dd2_t1), (2, dd2_t2), (3, dd2_t3)]
        .into_iter()
        .filter_map(|(t, f)| if f { Some(t) } else { None })
        .collect();

    Ok(json!({
        "path": canonical_string(path),
        "fileName": path.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
        "mtime": file_mtime_sec(path),
        "version": version,
        "revision": revision,
        "title": title,
        "seed": seed,
        "worldId": world_id,
        "sizeLabel": size_label,
        "tilesWide": tiles_wide,
        "tilesHigh": tiles_high,
        "difficulty": game_mode_str(game_mode),
        "gameMode": game_mode,
        "gameModeLabel": game_mode_label(game_mode),
        "evil": if is_crimson { "crimson" } else { "corruption" },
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
        "moonPhase": moon_phase.rem_euclid(8),
        "dayTime": day_time,
        "isBloodMoon": blood_moon,
        "isEclipse": is_eclipse,
        "anglerQuest": angler_quest,
        "anglerFinishedToday": angler_finished_today,
        "groundLevel": ground_level,
        "rockLevel": rock_level,
        "worldUpgrades": {
            "combatBook1": combat_book_1,
            "combatBook2": combat_book_2,
            "peddlersSatchel": peddlers_satchel,
        },
        "headerPosCheck": {"parsedUpTo": r.pos, "headerEnd": header_end},
    }))
}

fn format_world_coords(x: i32, y: i32, tiles_wide: i32, ground_level: f64) -> String {
    let center_x = tiles_wide / 2;
    let dx = (x - center_x) * 2;
    let horiz = if dx != 0 {
        format!("{} {}", dx.abs(), if dx >= 0 { "Вост." } else { "Зап." })
    } else {
        "Центр".to_string()
    };
    let dy = ((y as f64 - ground_level) * 2.0) as i32;
    let vert = format!("{} {}", dy.abs(), if dy > 0 { "Подз." } else { "Пов." });
    format!("{}, {}", horiz, vert)
}

#[derive(Debug, Clone, Serialize)]
pub struct ChestSlotItem {
    pub id: i32,
    pub name: String,
    pub en: String,
    pub count: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct ParsedChest {
    pub index: usize,
    pub name: String,
    pub label: String,
    pub x: i32,
    pub y: i32,
    pub coords: String,
    pub items: Vec<ChestSlotItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedWorldChests {
    pub world_title: String,
    pub total_chests: i32,
    pub non_empty_chests: usize,
    pub chests: Vec<ParsedChest>,
    pub item_totals: HashMap<String, i32>,
    pub item_locations: HashMap<String, Vec<String>>,
}

pub fn parse_world_chests(path: &Path) -> Result<ParsedWorldChests, String> {
    if !path.is_file() {
        return Err(format!("Файл мира не найден: {}", path.display()));
    }
    let mut f = File::open(path).map_err(|e| format!("Ошибка открытия .wld: {}", e))?;
    let mut head = [0u8; 256];
    let n = f.read(&mut head).map_err(|e| e.to_string())?;
    let mut r = BinReader::new(&head[..n]);
    let version = r.read_u32()?;
    if r.read_bytes(7)? != b"relogic" {
        return Err("Неверная сигнатура .wld".to_string());
    }
    let _ftype = r.read_byte()?;
    let _rev = r.read_u32()?;
    let _flags = r.read_u64()?;
    let num_sections = r.read_u16()? as usize;
    let mut ptrs = Vec::with_capacity(num_sections);
    for _ in 0..num_sections {
        ptrs.push(r.read_i32()? as usize);
    }
    if ptrs.len() < 4 {
        return Err("Недостаточно секций в .wld".to_string());
    }

    let hdr_len = (ptrs[1].saturating_sub(ptrs[0])).min(4096);
    f.seek(SeekFrom::Start(ptrs[0] as u64)).map_err(|e| e.to_string())?;
    let mut hdr_bytes = vec![0u8; hdr_len];
    f.read_exact(&mut hdr_bytes).map_err(|e| e.to_string())?;
    let mut rh = BinReader::new(&hdr_bytes);
    let world_title = rh.read_string()?;
    if version >= 179 {
        if version == 179 {
            let _ = rh.read_i32()?;
        } else {
            let _ = rh.read_string()?;
        }
        let _ = rh.read_u64()?;
    }
    if version >= 181 {
        rh.read_bytes(16)?;
    }
    let _wid = rh.read_i32()?;
    rh.read_bytes(16)?;
    let _tiles_high = rh.read_i32()?;
    let tiles_wide = rh.read_i32()?;
    if version >= 209 {
        let _ = rh.read_i32()?;
        for min_v in [222u32, 227, 238, 239, 241, 249, 266, 267, 302] {
            if version >= min_v {
                let _ = rh.read_bool()?;
            }
        }
    } else if version >= 112 {
        let _ = rh.read_bool()?;
    }
    if version >= 141 { let _ = rh.read_i64()?; }
    if version >= 284 { let _ = rh.read_i64()?; }
    let _ = rh.read_byte()?;
    rh.read_bytes(19 * 4)?;
    let ground_level = rh.read_f64()?;

    let chest_len = ptrs[3].saturating_sub(ptrs[2]);
    f.seek(SeekFrom::Start(ptrs[2] as u64)).map_err(|e| e.to_string())?;
    let mut chest_bytes = vec![0u8; chest_len];
    f.read_exact(&mut chest_bytes).map_err(|e| e.to_string())?;

    let mut rc = BinReader::new(&chest_bytes);
    let total_chests = rc.read_i16()? as i32;
    let default_max = if version < 294 { rc.read_i16()? as i32 } else { 40 };

    let mut chests = Vec::new();
    let mut item_totals: HashMap<i32, i32> = HashMap::new();
    let mut item_chest_map: HashMap<i32, Vec<String>> = HashMap::new();

    for idx in 0..(total_chests.max(0) as usize) {
        let cx = rc.read_i32()?;
        let cy = rc.read_i32()?;
        let cname = rc.read_string()?.trim().to_string();
        let max_items = if version >= 294 { rc.read_i32()? } else { default_max };
        let coords = format_world_coords(cx, cy, tiles_wide, ground_level);
        let label = if !cname.is_empty() { cname.clone() } else { format!("Сундук ({})", coords) };
        let mut slot_items = Vec::new();

        for _ in 0..max_items.max(0) {
            let stack = rc.read_i16()? as i32;
            if stack > 0 {
                let net_id = rc.read_i32()?;
                let _prefix = rc.read_byte()?;
                if net_id > 0 {
                    let en = SEARCH_ENGINE
                        .get_by_id(net_id)
                        .map(|e| e.en.clone())
                        .unwrap_or_default();
                    slot_items.push(ChestSlotItem {
                        id: net_id,
                        name: SEARCH_ENGINE.get_item_name_ru(net_id),
                        en,
                        count: stack,
                    });
                    *item_totals.entry(net_id).or_insert(0) += stack;
                    let locs = item_chest_map.entry(net_id).or_default();
                    if !locs.contains(&label) && locs.len() < 5 {
                        locs.push(label.clone());
                    }
                }
            }
        }

        if !slot_items.is_empty() {
            chests.push(ParsedChest {
                index: idx,
                name: cname,
                label,
                x: cx,
                y: cy,
                coords,
                items: slot_items,
            });
        }
    }

    Ok(ParsedWorldChests {
        world_title,
        total_chests,
        non_empty_chests: chests.len(),
        chests,
        item_totals: item_totals.into_iter().map(|(k, v)| (k.to_string(), v)).collect(),
        item_locations: item_chest_map.into_iter().map(|(k, v)| (k.to_string(), v)).collect(),
    })
}

pub const CRAFT_NODE_ITEM_IDS: &[(&str, &[i32])] = &[
    // Zenith
    ("zenith_root", &[4956]),
    ("z_terra_blade", &[757]),
    ("z_true_nights_edge", &[675]),
    ("z_nights_edge", &[273]),
    ("z_evil_sword", &[46, 795]),
    ("z_muramasa", &[155]),
    ("z_blade_of_grass", &[190]),
    ("z_volcano", &[121]),
    ("z_mech_souls", &[547, 548, 549]),
    ("z_true_excalibur", &[674]),
    ("z_excalibur", &[368]),
    ("z_chloro", &[1006]),
    ("z_broken_hero", &[1570]),
    ("z_meowmere", &[3063]),
    ("z_star_wrath", &[3065]),
    ("z_influx_waver", &[2880]),
    ("z_horsemans_blade", &[1826]),
    ("z_seedler", &[3018]),
    ("z_starfury", &[65]),
    ("z_bee_keeper", &[1123]),
    ("z_enchanted_sword", &[989]),
    ("z_copper_shortsword", &[3507]),
    // Terraspark Boots
    ("ts_root", &[5000]),
    ("ts_frostspark", &[1862]),
    ("ts_lightning", &[898]),
    ("ts_spectre", &[405]),
    ("ts_hermes", &[54, 1579, 4055, 3200]),
    ("ts_rocket", &[128]),
    ("ts_aglet", &[285]),
    ("ts_anklet", &[212]),
    ("ts_ice_skates", &[950]),
    ("ts_lava_waders", &[908]),
    ("ts_obs_water", &[907]),
    ("ts_water_walk", &[863]),
    ("ts_obs_skull", &[193, 4004]),
    ("ts_lava_charm", &[906]),
    ("ts_obs_rose", &[1323, 4004]),
    // Ankh Shield
    ("ankh_root", &[1613]),
    ("ankh_obs_shield", &[397]),
    ("ankh_cobalt", &[156]),
    ("ankh_skull", &[193]),
    ("ankh_charm", &[1612]),
    ("ankh_armor_bracing", &[901]),
    ("ankh_polish", &[886]),
    ("ankh_vitamins", &[892]),
    ("ankh_medicated", &[902]),
    ("ankh_bandage", &[885]),
    ("ankh_bezoar", &[887]),
    ("ankh_plan", &[903]),
    ("ankh_clock", &[889]),
    ("ankh_map", &[893]),
    ("ankh_mantra", &[904]),
    ("ankh_megaphone", &[890]),
    ("ankh_nazar", &[891]),
    ("ankh_reflective", &[5354]),
    ("ankh_blindfold", &[888]),
    ("ankh_mirror", &[3781]),
    // Shellphone
    ("sp_root", &[5358, 5359, 5360, 5361]),
    ("sp_cell_phone", &[3124]),
    ("sp_mirror", &[50, 3199]),
    ("sp_pda", &[3123]),
    ("sp_gps", &[395]),
    ("sp_watch", &[17, 709]),
    ("sp_depth", &[18]),
    ("sp_compass", &[393]),
    ("sp_rek", &[3122]),
    ("sp_tally", &[3095]),
    ("sp_lifeform", &[3118]),
    ("sp_radar", &[3084]),
    ("sp_goblin", &[3121]),
    ("sp_metal", &[3102]),
    ("sp_stopwatch", &[3099]),
    ("sp_dps", &[3119]),
    ("sp_fishfinder", &[3036]),
    ("sp_guide", &[3120]),
    ("sp_radio", &[3037]),
    ("sp_sextant", &[3096]),
    ("sp_magic_conch", &[4263]),
    ("sp_demon_conch", &[4819]),
    // Celestial Shell
    ("cs_root", &[3110]),
    ("cs_celestial_stone", &[1865]),
    ("cs_sun", &[899]),
    ("cs_moon", &[900]),
    ("cs_moon_shell", &[861]),
    ("cs_neptune", &[497]),
    ("cs_charm", &[485]),
    // Fire Gauntlet
    ("fg_root", &[1343]),
    ("fg_mech_glove", &[936]),
    ("fg_power_glove", &[897]),
    ("fg_titan", &[536]),
    ("fg_feral", &[211]),
    ("fg_avenger", &[935]),
    ("fg_emblem", &[489, 490, 491, 2998]),
    ("fg_souls", &[547, 548, 549]),
    ("fg_magma", &[1322]),
    // Recon Scope
    ("rs_root", &[4005]),
    ("rs_sniper", &[1858]),
    ("rs_rifle", &[1300]),
    ("rs_destroyer", &[1301]),
    ("rs_avenger", &[935]),
    ("rs_golem_eye", &[1248]),
    ("rs_putrid", &[3015]),
    // Drill Containment Unit
    ("dcu_root", &[2768]),
    ("dcu_luminite", &[3467]),
    ("dcu_chloro", &[1006]),
    ("dcu_shroom", &[1552]),
    ("dcu_spectre", &[3261]),
    ("dcu_hellstone", &[175]),
    ("dcu_meteor", &[117]),
];

pub fn compute_auto_craft_matches(
    player_locations: &HashMap<String, Vec<String>>,
    chest_locations: &HashMap<String, Vec<String>>,
) -> HashMap<String, Value> {
    let mut matches = HashMap::new();
    for &(node_id, item_ids) in CRAFT_NODE_ITEM_IDS {
        if node_id == "z_mech_souls" || node_id == "fg_souls" {
            let has_all_p = item_ids.iter().all(|i| player_locations.contains_key(&i.to_string()));
            let has_all_both = item_ids
                .iter()
                .all(|i| player_locations.contains_key(&i.to_string()) || chest_locations.contains_key(&i.to_string()));
            if has_all_p {
                matches.insert(node_id.to_string(), json!({"source": "player", "where": "У персонажа"}));
            } else if has_all_both {
                matches.insert(node_id.to_string(), json!({"source": "chest", "where": "Персонаж / Сундуки"}));
            }
            continue;
        }

        let mut found: Option<(&str, String)> = None;
        for &iid in item_ids {
            let k = iid.to_string();
            if let Some(locs) = player_locations.get(&k) {
                let w = locs.iter().take(2).cloned().collect::<Vec<_>>().join(", ");
                found = Some(("player", w));
                break;
            }
        }
        if found.is_none() {
            for &iid in item_ids {
                let k = iid.to_string();
                if let Some(locs) = chest_locations.get(&k) {
                    if let Some(first) = locs.first() {
                        found = Some(("chest", first.clone()));
                        break;
                    }
                }
            }
        }
        if let Some((src, wh)) = found {
            matches.insert(node_id.to_string(), json!({"source": src, "where": wh}));
        }
    }
    matches
}

fn is_corruption_tile(id: u16) -> bool {
    matches!(id, 23 | 25 | 32 | 112 | 163 | 398 | 400 | 661)
}

fn is_crimson_tile(id: u16) -> bool {
    matches!(id, 199 | 200 | 203 | 234 | 352 | 399 | 401 | 662)
}

fn is_hallow_tile(id: u16) -> bool {
    matches!(id, 109 | 116 | 117 | 164 | 402 | 403)
}

fn crc32_ieee(tag: &[u8; 4], data: &[u8]) -> u32 {
    static TABLE: Lazy<[u32; 256]> = Lazy::new(|| {
        let mut t = [0u32; 256];
        for i in 0..256u32 {
            let mut c = i;
            for _ in 0..8 {
                if (c & 1) != 0 {
                    c = 0xEDB8_8320 ^ (c >> 1);
                } else {
                    c >>= 1;
                }
            }
            t[i as usize] = c;
        }
        t
    });
    let mut crc = 0xFFFF_FFFFu32;
    for &b in tag.iter().chain(data.iter()) {
        crc = TABLE[((crc ^ b as u32) & 0xFF) as usize] ^ (crc >> 8);
    }
    !crc
}

fn encode_rgb_png(w: usize, h: usize, rgb: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(w * h / 4 + 1024);
    out.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);

    let write_chunk = |dst: &mut Vec<u8>, tag: &[u8; 4], payload: &[u8]| {
        dst.extend_from_slice(&(payload.len() as u32).to_be_bytes());
        dst.extend_from_slice(tag);
        dst.extend_from_slice(payload);
        let crc = crc32_ieee(tag, payload);
        dst.extend_from_slice(&crc.to_be_bytes());
    };

    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&(w as u32).to_be_bytes());
    ihdr[4..8].copy_from_slice(&(h as u32).to_be_bytes());
    ihdr[8] = 8; // 8-bit depth
    ihdr[9] = 2; // Truecolor RGB
    write_chunk(&mut out, b"IHDR", &ihdr);

    let row_bytes = w * 3;
    let mut enc = ZlibEncoder::new(Vec::with_capacity(w * h / 5), Compression::fast());
    for y in 0..h {
        enc.write_all(&[0u8]).map_err(|e| e.to_string())?;
        let start = y * row_bytes;
        enc.write_all(&rgb[start..start + row_bytes])
            .map_err(|e| e.to_string())?;
    }
    let idat = enc.finish().map_err(|e| e.to_string())?;
    write_chunk(&mut out, b"IDAT", &idat);
    write_chunk(&mut out, b"IEND", &[]);
    Ok(out)
}

#[inline]
fn hd_background_rgb(y: i32, ground_y: i32, rock_y: i32, underworld_y: i32) -> [u8; 3] {
    if y < ground_y {
        let t = (y.max(0) as f32 / ground_y.max(1) as f32).clamp(0.0, 1.0);
        if t < 0.35 {
            // Space -> upper sky
            let k = t / 0.35;
            [
                (16.0 + k * 46.0) as u8,
                (24.0 + k * 88.0) as u8,
                (58.0 + k * 138.0) as u8,
            ]
        } else {
            // Sky gradient down to surface
            let k = (t - 0.35) / 0.65;
            [
                (62.0 + k * 56.0) as u8,
                (112.0 + k * 66.0) as u8,
                (196.0 + k * 40.0) as u8,
            ]
        }
    } else if y < rock_y {
        [62, 46, 36] // Underground air backdrop
    } else if y < underworld_y {
        [34, 38, 48] // Cavern air backdrop
    } else {
        [38, 18, 22] // Underworld backdrop
    }
}

#[inline]
fn hd_wall_rgb(wall_id: u16) -> [u8; 3] {
    match wall_id {
        // Specific biome walls FIRST (before broad dirt/stone/desert ranges!)
        // Jungle / mud walls
        15 | 54 | 64 | 204..=207 => [46, 76, 44],
        // Glowing Mushroom wall
        80 => [34, 48, 120],
        // Snow / Ice walls
        40 | 71 => [86, 114, 136],
        // Granite / Marble walls
        178 | 179 => [124, 126, 134], // Marble
        180 | 181 => [30, 34, 64],    // Granite
        // Dungeon walls (Blue / Green / Pink)
        7 | 94 | 95 => [40, 52, 82],
        8 | 96 | 97 => [38, 66, 54],
        9 | 98 | 99 => [78, 44, 68],
        // Lihzahrd Temple wall
        87 => [72, 40, 18],
        // Bee Hive wall
        86 => [96, 66, 22],
        // Spider cave wall
        62 => [40, 32, 46],
        // Corruption walls
        3 | 69 | 77 | 83 | 188 | 217 | 220 => [66, 46, 98],
        // Crimson walls
        81 | 84 | 189 | 218 | 221 => [96, 36, 44],
        // Hallow walls
        28 | 70 | 82 | 190 | 219 | 222 => [64, 94, 124],
        // Underworld / Obsidian / Hellstone brick walls
        13 | 14 | 20 => [52, 30, 46],
        // Wood / Planked / Cabin / Cloud walls
        4 | 27 | 78 | 79 | 150..=156 => [102, 74, 48],
        73 => [156, 174, 198], // Cloud wall
        // Sandstone / Hardened Sand / Desert / Pyramid walls
        187 | 216 | 223 | 17 | 34 => [118, 86, 56],
        // Dirt / grass / cave dirt walls
        2 | 16 | 59 | 63 | 65..=68 | 170..=172 | 212..=215 => [84, 60, 44],
        // Stone / cave rock walls
        1 | 48..=53 | 55..=58 | 60..=61 | 185 | 196..=203 | 208..=211 => [50, 54, 64],
        _ => [66, 62, 72],
    }
}

#[inline]
fn hd_tile_rgb(tile_id: Option<u16>, wall_id: u16, liq_type: u8, y: i32, ground_y: i32, rock_y: i32, underworld_y: i32) -> ([u8; 3], u8) {
    // Returns (RGB, priority). Higher priority wins inside a 2x2 HD cell ONLY for rare POIs / infection!
    // Regular terrain/walls/air use prio = 0 so point sampling keeps caves & tunnels 100% razor-sharp.
    if liq_type == 4 {
        return ([214, 114, 255], 10); // Shimmer!
    }
    if let Some(id) = tile_id {
        // Rare high-value POI highlights (never get lost in 2x2 downsampling)
        match id {
            238 => return ([255, 68, 224], 9), // Plantera's Bulb!
            12 => return ([255, 62, 146], 8),  // Life Crystal!
            236 => return ([196, 255, 58], 8), // Life Fruit!
            21 | 467 => return ([255, 214, 58], 7), // Chest!
            31 => return ([206, 84, 240], 7),  // Shadow Orb / Crimson Heart
            237 => return ([255, 196, 46], 9), // Lihzahrd Altar
            _ => {}
        }
        if is_corruption_tile(id) {
            return ([142, 86, 208], 6);
        }
        if is_crimson_tile(id) {
            return ([212, 58, 76], 6);
        }
        if is_hallow_tile(id) {
            return ([94, 210, 248], 6);
        }
        let rgb = match id {
            // Grasses & plants
            2 | 23 | 199 => [74, 172, 66],
            60 | 61 | 62 | 74 => [92, 188, 56], // Jungle grass / vines
            70 | 71 | 72 => [62, 114, 246],     // Glowing Mushroom
            633 => [212, 92, 52],               // Ash grass
            // Core earth & stone
            0 => [151, 107, 75],                // Dirt
            59 => [94, 68, 74],                 // Mud
            40 => [146, 82, 68],                // Clay
            1 | 123 | 224 => [128, 128, 134],   // Stone / Silt / Slush
            // Snow & Ice
            147 => [212, 236, 242],             // Snow
            148 | 161 | 162 | 206 => [142, 196, 234], // Ice
            // Desert & Pyramid
            53 => [216, 194, 102],              // Sand
            397 => [190, 140, 82],              // Hardened Sand
            396 => [166, 104, 60],              // Sandstone
            151 => [204, 178, 92],              // Sandstone Brick (Pyramid)
            // Granite & Marble
            368 | 369 => [50, 60, 112],         // Granite
            367 | 357 => [218, 220, 228],       // Marble
            // Underworld
            57 => [72, 70, 78],                 // Ash
            58 => [236, 90, 44],                // Hellstone
            56 | 75 | 76 => [64, 52, 94],       // Obsidian / Hellstone Brick
            // Structures: Dungeon, Temple, Hive, Sky Islands, Living Wood
            41 => [66, 88, 136],                // Blue Dungeon Brick
            43 => [62, 110, 88],                // Green Dungeon Brick
            44 => [136, 74, 114],               // Pink Dungeon Brick
            226 => [146, 62, 14],               // Lihzahrd Brick (Temple)
            225 | 229 => [188, 130, 38],        // Hive / Honey Block
            189 | 196 => [236, 244, 255],       // Cloud / Rain Cloud
            202 => [218, 180, 72],              // Sunplate Block
            191 | 30 | 124 | 157 | 38 => [128, 88, 54], // Wood / Living Wood
            192 | 5 => [52, 142, 58],           // Living Leaf / Trees
            // Pre-HM & Hardmode Ores
            7 | 166 => [198, 126, 74],          // Copper / Tin
            6 | 167 => [172, 156, 144],         // Iron / Lead
            9 | 168 => [200, 214, 220],         // Silver / Tungsten
            8 | 169 => [240, 208, 62],          // Gold / Platinum
            22 => [132, 98, 222],               // Demonite Ore
            204 => [222, 66, 86],               // Crimtane Ore
            37 => [182, 88, 62],                // Meteorite
            107 => [58, 138, 228],              // Cobalt
            221 => [238, 134, 62],              // Palladium
            108 => [64, 204, 162],              // Mythril
            222 => [234, 92, 208],              // Orichalcum
            111 => [222, 56, 94],               // Adamantite
            223 => [192, 208, 218],             // Titanium
            211 => [118, 240, 62],              // Chlorophyte!
            26 => [168, 92, 196],               // Altar
            19 => [156, 116, 74],               // Platforms
            _ => if y >= underworld_y { [78, 56, 62] } else { [136, 132, 138] },
        };
        return (rgb, 0);
    }

    // Liquids in open air / over walls
    match liq_type {
        1 => return ([28, 116, 218], 2), // Water
        2 => return ([252, 86, 24], 3),  // Lava
        3 => return ([242, 184, 34], 3), // Honey
        _ => {}
    }

    if wall_id > 0 {
        return (hd_wall_rgb(wall_id), 0);
    }
    (hd_background_rgb(y, ground_y, rock_y, underworld_y), 0)
}

pub fn scan_world_file(path: &Path) -> Result<(Value, Vec<u8>), String> {
    if !path.is_file() {
        return Err(format!("Файл мира не найден: {}", path.display()));
    }
    let started = std::time::Instant::now();
    let all_bytes = fs::read(path).map_err(|e| format!("Ошибка чтения .wld: {}", e))?;
    let mut r = BinReader::new(&all_bytes);

    let version = r.read_u32()?;
    if version < 135 {
        return Err(format!("Версия мира {} слишком старая для сканера тайлов (нужна 1.3+)", version));
    }
    if r.read_bytes(7)? != b"relogic" {
        return Err("Неверная сигнатура .wld".to_string());
    }
    if r.read_byte()? != 2 {
        return Err("Файл не является миром Terraria".to_string());
    }
    let _rev = r.read_u32()?;
    let _flags = r.read_u64()?;
    let num_sections = r.read_u16()? as usize;
    let mut ptrs = Vec::with_capacity(num_sections);
    for _ in 0..num_sections {
        ptrs.push(r.read_i32()? as usize);
    }
    if ptrs.len() < 3 {
        return Err("Недостаточно секций в .wld".to_string());
    }

    // Tile frameImportant bitset right after section pointers
    let num_tile_types = r.read_u16()? as usize;
    let mut frame_important = vec![false; num_tile_types.max(1024)];
    let mut mask: u8 = 0x80;
    let mut cur_byte: u8 = 0;
    for i in 0..num_tile_types {
        if mask == 0x80 {
            cur_byte = r.read_byte()?;
            mask = 1;
        } else {
            mask <<= 1;
        }
        if (cur_byte & mask) != 0 {
            frame_important[i] = true;
        }
    }

    // Read core metadata from header section ptrs[0]
    r.seek(ptrs[0]);
    let title = r.read_string()?;
    if version >= 179 {
        if version == 179 {
            let _ = r.read_i32()?;
        } else {
            let _ = r.read_string()?;
        }
        let _ = r.read_u64()?;
    }
    if version >= 181 { r.read_bytes(16)?; }
    let world_id = r.read_i32()?;
    r.read_bytes(16)?;
    let tiles_high = r.read_i32()?;
    let tiles_wide = r.read_i32()?;
    if tiles_wide <= 0 || tiles_high <= 0 || tiles_wide > 20000 || tiles_high > 10000 {
        return Err("Некорректные размеры мира в заголовке".to_string());
    }
    if version >= 209 {
        let _ = r.read_i32()?;
        for min_v in [222u32, 227, 238, 239, 241, 249, 266, 267, 302] {
            if version >= min_v { let _ = r.read_bool()?; }
        }
    } else if version >= 112 {
        let _ = r.read_bool()?;
    }
    if version >= 141 { let _ = r.read_i64()?; }
    if version >= 284 { let _ = r.read_i64()?; }
    let _moon = r.read_byte()?;
    r.read_bytes(17 * 4)?;
    let spawn_x = r.read_i32()?;
    let spawn_y = r.read_i32()?;
    let ground_level = r.read_f64()?;
    let rock_level = r.read_f64()?;
    let _time = r.read_f64()?;
    let _day = r.read_bool()?;
    let _mphase = r.read_i32()?;
    let _bm = r.read_bool()?;
    let _ecl = r.read_bool()?;
    let dungeon_x = r.read_i32()?;
    let dungeon_y = r.read_i32()?;
    let is_crimson = r.read_bool()?;

    let ground_y = ground_level as i32;
    let rock_y = rock_level as i32;
    let underworld_y = (tiles_high - 200).max(rock_y + 50);

    // HD map grid at 1:2 scale (2100x600 Small, 3200x900 Medium, 4200x1200 Large!)
    // Anti-smudge point sampling preserves every cave, tunnel, cabin & hellevator!
    let scale: i32 = 2;
    let map_w: usize = ((tiles_wide + scale - 1) / scale) as usize;
    let map_h: usize = ((tiles_high + scale - 1) / scale) as usize;
    let mut map_rgb = vec![0u8; map_w * map_h * 3];
    let mut map_prio = vec![0u8; map_w * map_h];

    // Structure & POI accumulators
    let mut shimmer_sum_x: i64 = 0;
    let mut shimmer_sum_y: i64 = 0;
    let mut shimmer_cnt: i64 = 0;

    let mut temple_sum_x: i64 = 0;
    let mut temple_sum_y: i64 = 0;
    let mut temple_cnt: i64 = 0;
    let mut temple_altar: Option<(i32, i32)> = None;

    let mut sword_shrines: Vec<(i32, i32)> = Vec::new();
    let mut plantera_bulbs: Vec<(i32, i32)> = Vec::new();
    let mut life_crystals: Vec<(i32, i32)> = Vec::new();
    let mut life_fruits: Vec<(i32, i32)> = Vec::new();
    let mut chest_pts: Vec<(i32, i32)> = Vec::new();
    let mut orb_pts: Vec<(i32, i32)> = Vec::new();
    let mut hive_buckets: HashMap<(i32, i32), (i64, i64, i64)> = HashMap::new();
    let mut island_buckets: HashMap<i32, (i64, i64, i64)> = HashMap::new(); // x/180 -> (sumX, sumY, cnt)
    let mut pyramid_buckets: HashMap<i32, (i64, i64, i64)> = HashMap::new(); // x/220 -> (sumX, sumY, cnt)
    let mut altar_tiles: i64 = 0;

    // Infection counters & 64x64 hotspot grid
    let mut solid_total: i64 = 0;
    let mut corrupt_total: i64 = 0;
    let mut crimson_total: i64 = 0;
    let mut hallow_total: i64 = 0;
    let mut corrupt_cells: HashMap<(i32, i32), i32> = HashMap::new();
    let mut crimson_cells: HashMap<(i32, i32), i32> = HashMap::new();
    let mut hallow_cells: HashMap<(i32, i32), i32> = HashMap::new();

    // Scan tile section ptrs[1]..ptrs[2]
    r.seek(ptrs[1]);
    let tile_end = ptrs[2].min(all_bytes.len());

    for x in 0..tiles_wide {
        let mx = ((x / scale) as usize).min(map_w - 1);
        let is_sample_x = (x % scale) == 0;
        let mut y = 0i32;
        while y < tiles_high && r.pos < tile_end {
            let b1 = r.read_byte()?;
            let mut b3 = 0u8;
            if (b1 & 0x01) != 0 {
                let b2 = r.read_byte()?;
                if (b2 & 0x01) != 0 {
                    b3 = r.read_byte()?;
                    if (b3 & 0x01) != 0 {
                        let _b4 = r.read_byte()?;
                    }
                }
            }

            let mut tile_id: Option<u16> = None;
            let mut frame_x: i16 = 0;
            let mut frame_y: i16 = 0;
            if (b1 & 0x02) != 0 {
                let tid = if (b1 & 0x20) != 0 {
                    r.read_u16()?
                } else {
                    r.read_byte()? as u16
                };
                if (tid as usize) < frame_important.len() && frame_important[tid as usize] {
                    frame_x = r.read_i16()?;
                    frame_y = r.read_i16()?;
                }
                if (b3 & 0x08) != 0 {
                    let _tile_color = r.read_byte()?;
                }
                tile_id = Some(tid);
            }

            let mut wall_id: u16 = 0;
            if (b1 & 0x04) != 0 {
                wall_id = r.read_byte()? as u16;
                if (b3 & 0x10) != 0 {
                    let _wall_color = r.read_byte()?;
                }
            }

            let liq_bits = (b1 & 0x18) >> 3;
            let mut liq_type: u8 = 0;
            if liq_bits != 0 {
                let _liq_amt = r.read_byte()?;
                if (b3 & 0x80) != 0 {
                    liq_type = 4; // Shimmer (1.4.4+)
                } else {
                    liq_type = liq_bits; // 1=water, 2=lava, 3=honey
                }
            }

            if (b3 & 0x40) != 0 {
                wall_id |= (r.read_byte()? as u16) << 8;
            }

            let rle_mode = (b1 & 0xC0) >> 6;
            let repeat: i32 = match rle_mode {
                1 => r.read_byte()? as i32,
                2 => r.read_u16()? as i32,
                _ => 0,
            };
            let count = (repeat + 1).min(tiles_high - y);

            // Tally counters & POIs
            if let Some(tid) = tile_id {
                solid_total += count as i64;
                if is_corruption_tile(tid) {
                    corrupt_total += count as i64;
                    let cy = (y + count / 2) / 64;
                    *corrupt_cells.entry((x / 64, cy)).or_insert(0) += count;
                } else if is_crimson_tile(tid) {
                    crimson_total += count as i64;
                    let cy = (y + count / 2) / 64;
                    *crimson_cells.entry((x / 64, cy)).or_insert(0) += count;
                } else if is_hallow_tile(tid) {
                    hallow_total += count as i64;
                    let cy = (y + count / 2) / 64;
                    *hallow_cells.entry((x / 64, cy)).or_insert(0) += count;
                } else {
                    match tid {
                        226 => {
                            temple_sum_x += (x as i64) * (count as i64);
                            temple_sum_y += ((y + count / 2) as i64) * (count as i64);
                            temple_cnt += count as i64;
                        }
                        237 => {
                            if temple_altar.is_none() {
                                temple_altar = Some((x, y));
                            }
                        }
                        225 => {
                            // Bee Hive block
                            let e = hive_buckets.entry((x / 160, (y + count / 2) / 160)).or_insert((0, 0, 0));
                            e.0 += (x as i64) * (count as i64);
                            e.1 += ((y + count / 2) as i64) * (count as i64);
                            e.2 += count as i64;
                        }
                        202 | 189 if y < ground_y - 35 => {
                            let e = island_buckets.entry(x / 180).or_insert((0, 0, 0));
                            e.0 += (x as i64) * (count as i64);
                            e.1 += ((y + count / 2) as i64) * (count as i64);
                            e.2 += count as i64;
                        }
                        151 if y < rock_y + 120 => {
                            let e = pyramid_buckets.entry(x / 220).or_insert((0, 0, 0));
                            e.0 += (x as i64) * (count as i64);
                            e.1 += ((y + count / 2) as i64) * (count as i64);
                            e.2 += count as i64;
                        }
                        187 if (918..=972).contains(&frame_x) => {
                            if !sword_shrines.iter().any(|&(sx, sy)| (sx - x).abs() < 12 && (sy - y).abs() < 12) {
                                sword_shrines.push((x, y));
                            }
                        }
                        238 if frame_x == 0 && frame_y == 0 => {
                            // Plantera's Bulb (top-left of 2x2)
                            if plantera_bulbs.len() < 40 {
                                plantera_bulbs.push((x, y));
                            }
                        }
                        12 if frame_x == 0 && frame_y == 0 => {
                            // Life Crystal (top-left of 2x2)
                            if life_crystals.len() < 450 {
                                life_crystals.push((x, y));
                            }
                        }
                        236 if frame_x == 0 && frame_y == 0 => {
                            // Life Fruit (top-left of 2x2)
                            if life_fruits.len() < 300 {
                                life_fruits.push((x, y));
                            }
                        }
                        21 | 467 if (frame_x % 36 == 0) && frame_y == 0 => {
                            // Chest (top-left of 2x2)
                            if chest_pts.len() < 900 {
                                chest_pts.push((x, y));
                            }
                        }
                        31 if (frame_x == 0 || frame_x == 36) && frame_y == 0 => {
                            // Shadow Orb / Crimson Heart (top-left of 2x2)
                            if orb_pts.len() < 150 {
                                orb_pts.push((x, y));
                            }
                        }
                        26 => {
                            altar_tiles += count as i64;
                        }
                        _ => {}
                    }
                }
            }

            if liq_type == 4 {
                shimmer_sum_x += (x as i64) * (count as i64);
                shimmer_sum_y += ((y + count / 2) as i64) * (count as i64);
                shimmer_cnt += count as i64;
            }

            // Paint HD map pixels:
            // - For regular terrain/walls/air (prio == 0): only paint on sample column `is_sample_x`
            //   and for each HD row whose sample y falls inside [y, y + count), keeping caves 100% crisp!
            // - For rare POIs / Shimmer / Liquids / Infection (prio > 0): promote if prio >= map_prio!
            let my0 = ((y / scale) as usize).min(map_h - 1);
            let my1 = (((y + count - 1) / scale) as usize).min(map_h - 1);

            if tile_id.is_none() && wall_id == 0 && liq_type == 0 {
                // Fast sky/cavern air fill on sample column (with true per-row sky gradient!)
                if is_sample_x {
                    for my in my0..=my1 {
                        let sy = (my as i32) * scale;
                        if sy >= y && sy < y + count {
                            let idx = my * map_w + mx;
                            if map_prio[idx] == 0 {
                                let rgb = hd_background_rgb(sy, ground_y, rock_y, underworld_y);
                                let o = idx * 3;
                                map_rgb[o] = rgb[0];
                                map_rgb[o + 1] = rgb[1];
                                map_rgb[o + 2] = rgb[2];
                            }
                        }
                    }
                }
            } else {
                let (rgb, pr) = hd_tile_rgb(tile_id, wall_id, liq_type, y + count / 2, ground_y, rock_y, underworld_y);
                if pr > 0 {
                    for my in my0..=my1 {
                        let idx = my * map_w + mx;
                        if pr >= map_prio[idx] {
                            map_prio[idx] = pr;
                            let o = idx * 3;
                            map_rgb[o] = rgb[0];
                            map_rgb[o + 1] = rgb[1];
                            map_rgb[o + 2] = rgb[2];
                        }
                    }
                } else if is_sample_x {
                    for my in my0..=my1 {
                        let sy = (my as i32) * scale;
                        if sy >= y && sy < y + count {
                            let idx = my * map_w + mx;
                            if map_prio[idx] == 0 {
                                let o = idx * 3;
                                map_rgb[o] = rgb[0];
                                map_rgb[o + 1] = rgb[1];
                                map_rgb[o + 2] = rgb[2];
                            }
                        }
                    }
                }
            }

            y += count;
        }
    }

    let make_hint = |tx: i32, ty: i32| -> String {
        let side = if tx < tiles_wide / 2 { "Западная сторона (слева)" } else { "Восточная сторона (справа)" };
        let depth = if ty < ground_y - 40 {
            "В небе (Космос / Облака)"
        } else if ty <= ground_y + 15 {
            "Поверхность"
        } else if ty < rock_y {
            "Подземелье (верхние пещеры)"
        } else if ty < underworld_y {
            "Глубокие пещеры"
        } else {
            "Преисподняя"
        };
        format!("{} • {}", side, depth)
    };

    let mut structures: Vec<Value> = Vec::new();
    if shimmer_cnt > 10 {
        let sx = (shimmer_sum_x / shimmer_cnt) as i32;
        let sy = (shimmer_sum_y / shimmer_cnt) as i32;
        structures.push(json!({
            "id": "aether",
            "kind": "aether",
            "name": "Эфир / Мерцание (Shimmer)",
            "x": sx, "y": sy,
            "coords": format_world_coords(sx, sy, tiles_wide, ground_level),
            "hint": make_hint(sx, sy),
            "detail": format!("Озеро Мерцания (~{} тайлов)", shimmer_cnt),
        }));
    }
    if temple_cnt > 40 || temple_altar.is_some() {
        let (tx, ty) = temple_altar.unwrap_or_else(|| ((temple_sum_x / temple_cnt) as i32, (temple_sum_y / temple_cnt) as i32));
        structures.push(json!({
            "id": "temple",
            "kind": "temple",
            "name": "Храм Джунглей (Алтарь Голема)",
            "x": tx, "y": ty,
            "coords": format_world_coords(tx, ty, tiles_wide, ground_level),
            "hint": make_hint(tx, ty),
            "detail": if temple_altar.is_some() { "Точные координаты Алтаря ящщеров" } else { "Центр Храма джунглей" },
        }));
    }
    if dungeon_x > 0 && dungeon_y > 0 {
        structures.push(json!({
            "id": "dungeon",
            "kind": "dungeon",
            "name": "Вход в Темницу (Скелетрон)",
            "x": dungeon_x, "y": dungeon_y,
            "coords": format_world_coords(dungeon_x, dungeon_y, tiles_wide, ground_level),
            "hint": make_hint(dungeon_x, dungeon_y),
            "detail": "Вход к Старику и Культисту",
        }));
    }
    for (idx, &(sx, sy)) in sword_shrines.iter().enumerate() {
        structures.push(json!({
            "id": format!("shrine_{}", idx),
            "kind": "shrine",
            "name": format!("Святилище Зачарованного меча #{}", idx + 1),
            "x": sx, "y": sy,
            "coords": format_world_coords(sx, sy, tiles_wide, ground_level),
            "hint": make_hint(sx, sy),
            "detail": "Камень с Зачарованным мечом (для Зенита!)",
        }));
    }
    let mut islands: Vec<(i32, i32, i64)> = island_buckets
        .into_values()
        .filter(|&(_, _, c)| c >= 60)
        .map(|(sx, sy, c)| ((sx / c) as i32, (sy / c) as i32, c))
        .collect();
    islands.sort_by_key(|a| a.0);
    for (idx, (ix, iy, cnt)) in islands.into_iter().take(12).enumerate() {
        structures.push(json!({
            "id": format!("island_{}", idx),
            "kind": "island",
            "name": format!("Парящий остров #{}", idx + 1),
            "x": ix, "y": iy,
            "coords": format_world_coords(ix, iy, tiles_wide, ground_level),
            "hint": make_hint(ix, iy),
            "detail": format!("Облачный остров (~{} блоков)", cnt),
        }));
    }
    let mut pyramids: Vec<(i32, i32, i64)> = pyramid_buckets
        .into_values()
        .filter(|&(_, _, c)| c >= 120)
        .map(|(sx, sy, c)| ((sx / c) as i32, (sy / c) as i32, c))
        .collect();
    pyramids.sort_by_key(|a| a.0);
    for (idx, (px, py, _)) in pyramids.into_iter().take(4).enumerate() {
        structures.push(json!({
            "id": format!("pyramid_{}", idx),
            "kind": "pyramid",
            "name": format!("Пустынная пирамида #{}", idx + 1),
            "x": px, "y": py,
            "coords": format_world_coords(px, py, tiles_wide, ground_level),
            "hint": make_hint(px, py),
            "detail": "Песчаная буря в банке / Ковёр-самолёт",
        }));
    }
    let mut hives: Vec<(i32, i32, i64)> = hive_buckets
        .into_values()
        .filter(|&(_, _, c)| c >= 140)
        .map(|(sx, sy, c)| ((sx / c) as i32, (sy / c) as i32, c))
        .collect();
    hives.sort_by_key(|a| a.0);
    for (idx, (hx, hy, cnt)) in hives.into_iter().take(10).enumerate() {
        structures.push(json!({
            "id": format!("hive_{}", idx),
            "kind": "hive",
            "name": format!("Пчелиный улей #{}", idx + 1),
            "x": hx, "y": hy,
            "coords": format_world_coords(hx, hy, tiles_wide, ground_level),
            "hint": make_hint(hx, hy),
            "detail": format!("Королева пчёл и мёд (~{} блоков)", cnt),
        }));
    }
    for (idx, &(bx, by)) in plantera_bulbs.iter().take(12).enumerate() {
        structures.push(json!({
            "id": format!("plantera_{}", idx),
            "kind": "plantera",
            "name": format!("Бутон Плантеры #{}", idx + 1),
            "x": bx, "y": by,
            "coords": format_world_coords(bx, by, tiles_wide, ground_level),
            "hint": make_hint(bx, by),
            "detail": "Призыв Плантеры в Подземных джунглях",
        }));
    }

    let build_hotspots = |cells: HashMap<(i32, i32), i32>, kind: &str| -> Vec<Value> {
        let mut vec: Vec<((i32, i32), i32)> = cells.into_iter().collect();
        vec.sort_by(|a, b| b.1.cmp(&a.1));
        vec.into_iter()
            .take(16)
            .map(|((cx, cy), cnt)| {
                let wx = (cx * 64 + 32).min(tiles_wide - 1);
                let wy = (cy * 64 + 32).min(tiles_high - 1);
                json!({
                    "kind": kind,
                    "x": wx,
                    "y": wy,
                    "blocks": cnt,
                    "coords": format_world_coords(wx, wy, tiles_wide, ground_level),
                    "hint": make_hint(wx, wy),
                })
            })
            .collect()
    };

    let denom = solid_total.max(1) as f64;
    let corrupt_pct = ((corrupt_total as f64 / denom) * 10000.0).round() / 100.0;
    let crimson_pct = ((crimson_total as f64 / denom) * 10000.0).round() / 100.0;
    let hallow_pct = ((hallow_total as f64 / denom) * 10000.0).round() / 100.0;

    let total_evil_blocks = corrupt_total + crimson_total + hallow_total;
    // Realistic estimate: ~45 infected blocks cleared per Green Solution spray + 20% safety buffer
    let est_solutions = if total_evil_blocks == 0 {
        0
    } else {
        ((total_evil_blocks as f64 / 45.0) * 1.2).ceil() as i64
    };
    let est_cost_gold = (est_solutions as f64 * 0.25).ceil() as i64; // 25 silver = 0.25 gold each

    let png_bytes = encode_rgb_png(map_w, map_h, &map_rgb)?;

    let meta = json!({
        "title": title,
        "worldId": world_id,
        "width": tiles_wide,
        "height": tiles_high,
        "groundLevel": ground_y,
        "rockLevel": rock_y,
        "underworldLevel": underworld_y,
        "spawn": {
            "x": spawn_x,
            "y": spawn_y,
            "coords": format_world_coords(spawn_x, spawn_y, tiles_wide, ground_level),
        },
        "evil": if is_crimson { "crimson" } else { "corruption" },
        "altarCount": (altar_tiles / 6).max(0),
        "scanMs": started.elapsed().as_millis() as u64,
        "structures": structures,
        "pois": {
            "lifeCrystals": life_crystals.iter().map(|&(x, y)| [x, y]).collect::<Vec<_>>(),
            "lifeFruits": life_fruits.iter().map(|&(x, y)| [x, y]).collect::<Vec<_>>(),
            "chests": chest_pts.iter().map(|&(x, y)| [x, y]).collect::<Vec<_>>(),
            "shadowOrbs": orb_pts.iter().map(|&(x, y)| [x, y]).collect::<Vec<_>>(),
            "planteraBulbs": plantera_bulbs.iter().map(|&(x, y)| [x, y]).collect::<Vec<_>>(),
        },
        "infection": {
            "solidTotal": solid_total,
            "corruptBlocks": corrupt_total,
            "crimsonBlocks": crimson_total,
            "hallowBlocks": hallow_total,
            "corruptPct": corrupt_pct,
            "crimsonPct": crimson_pct,
            "hallowPct": hallow_pct,
            "estSolutions": est_solutions,
            "estCostGold": est_cost_gold,
            "corruptHotspots": build_hotspots(corrupt_cells, "corruption"),
            "crimsonHotspots": build_hotspots(crimson_cells, "crimson"),
            "hallowHotspots": build_hotspots(hallow_cells, "hallow"),
        },
        "minimap": {
            "w": map_w,
            "h": map_h,
            "scale": scale,
            "pngBytes": png_bytes.len(),
        }
    });
    Ok((meta, png_bytes))
}

fn town_npc_meta(npc_id: i32) -> Option<(&'static str, &'static str, bool)> {
    // (app_slug, ru_name, is_town_npc)
    match npc_id {
        22 => Some(("guide", "Гид", true)),
        17 => Some(("merchant", "Торговец", true)),
        18 => Some(("nurse", "Медсестра", true)),
        38 => Some(("demolitionist", "Подрывник", true)),
        207 => Some(("dye_trader", "Красильщик", true)),
        369 => Some(("angler", "Рыбак", true)),
        633 => Some(("zoologist", "Зоолог", true)),
        20 => Some(("dryad", "Дриада", true)),
        227 => Some(("painter", "Маляр", true)),
        588 => Some(("golfer", "Гольфист", true)),
        19 => Some(("arms_dealer", "Оружейник", true)),
        550 => Some(("tavernkeep", "Трактирщик", true)),
        353 => Some(("stylist", "Стилист", true)),
        107 => Some(("goblin_tinkerer", "Гоблин-инженер", true)),
        228 => Some(("witch_doctor", "Знахарь", true)),
        54 => Some(("clothier", "Портной", true)),
        124 => Some(("mechanic", "Механик", true)),
        208 => Some(("party_girl", "Тусовщица", true)),
        108 => Some(("wizard", "Волшебник", true)),
        441 => Some(("tax_collector", "Сборщик налогов", true)),
        160 => Some(("truffle", "Трюфель", true)),
        229 => Some(("pirate", "Пират", true)),
        178 => Some(("steampunker", "Стимпанкер", true)),
        209 => Some(("cyborg", "Киборг", true)),
        142 => Some(("santa", "Санта-Клаус", true)),
        663 => Some(("princess", "Принцесса", true)),
        // Town Pets & Slimes (count as friendly pets, don't cause crowding)
        637 => Some(("town_cat", "Городской кот", false)),
        638 => Some(("town_dog", "Городской пёс", false)),
        656 => Some(("town_bunny", "Городской кролик", false)),
        670..=687 => Some(("town_slime", "Городской слизень", false)),
        _ => None,
    }
}

pub fn parse_world_npcs(path: &Path) -> Result<Value, String> {
    if !path.is_file() {
        return Err(format!("Файл мира не найден: {}", path.display()));
    }
    let parsed_head = parse_world_file(path)?;
    let tiles_wide = parsed_head["tilesWide"].as_i64().unwrap_or(8400) as i32;
    let tiles_high = parsed_head["tilesHigh"].as_i64().unwrap_or(2400) as i32;
    let ground_level = parsed_head["groundLevel"].as_f64().unwrap_or((tiles_high as f64) * 0.25);
    let rock_level = parsed_head["rockLevel"].as_f64().unwrap_or((tiles_high as f64) * 0.38);

    let mut f = File::open(path).map_err(|e| format!("Ошибка чтения .wld: {}", e))?;
    let mut head = [0u8; 256];
    let n = f.read(&mut head).map_err(|e| e.to_string())?;
    let mut r = BinReader::new(&head[..n]);
    let version = r.read_u32()?;
    if r.read_bytes(7)? != b"relogic" {
        return Err("Неверная сигнатура .wld".to_string());
    }
    let _ftype = r.read_byte()?;
    let _rev = r.read_u32()?;
    let _flags = r.read_u64()?;
    let num_sections = r.read_u16()? as usize;
    let mut ptrs = Vec::with_capacity(num_sections);
    for _ in 0..num_sections {
        ptrs.push(r.read_i32()? as usize);
    }
    if ptrs.len() < 6 {
        return Err("Недостаточно секций в .wld для чтения НИПов".to_string());
    }

    let npc_start = ptrs[4];
    let npc_len = ptrs[5].saturating_sub(npc_start);
    f.seek(SeekFrom::Start(npc_start as u64)).map_err(|e| e.to_string())?;
    let mut npc_bytes = vec![0u8; npc_len];
    f.read_exact(&mut npc_bytes).map_err(|e| e.to_string())?;

    let mut rn = BinReader::new(&npc_bytes);
    let mut shimmered_ids: HashSet<i32> = HashSet::new();
    if version >= 268 {
        let sc = rn.read_i32()?.max(0) as usize;
        for _ in 0..sc.min(256) {
            shimmered_ids.insert(rn.read_i32()?);
        }
    }

    #[derive(Clone)]
    struct RawNpc {
        npc_id: i32,
        slug: String,
        ru_name: String,
        display_name: String,
        is_town: bool,
        homeless: bool,
        x: i32,
        y: i32,
        layer: &'static str,
        coords: String,
        shimmered: bool,
    }

    let mut found: Vec<RawNpc> = Vec::new();
    let mut present_slugs: HashSet<String> = HashSet::new();

    while rn.pos < rn.len() {
        let has_next = rn.read_bool()?;
        if !has_next {
            break;
        }
        let npc_id = if version >= 190 {
            rn.read_i32()?
        } else {
            let _old_name = rn.read_string()?;
            0
        };
        let display_name = rn.read_string()?;
        let pos_x = rn.read_f32()?;
        let pos_y = rn.read_f32()?;
        let homeless = rn.read_bool()?;
        let home_x = rn.read_i32()?;
        let home_y = rn.read_i32()?;
        if version >= 213 {
            let bits = rn.read_byte()?;
            if (bits & 1) != 0 {
                let _var_idx = rn.read_i32()?;
            }
        }
        if version >= 315 {
            let _homeless_despawn = rn.read_bool()?;
        }

        if let Some((slug, ru_name, is_town)) = town_npc_meta(npc_id) {
            let tx = if !homeless && home_x > 0 { home_x } else { (pos_x / 16.0) as i32 };
            let ty = if !homeless && home_y > 0 { home_y } else { (pos_y / 16.0) as i32 };
            let layer = if (ty as f64) < ground_level * 0.38 {
                "Космос / Небо"
            } else if (ty as f64) <= ground_level + 15.0 {
                if tx < 380 || tx > tiles_wide - 380 { "Океан" } else { "Поверхность" }
            } else if (ty as f64) <= rock_level {
                "Подземелье"
            } else {
                "Пещеры"
            };
            if is_town {
                present_slugs.insert(slug.to_string());
            }
            found.push(RawNpc {
                npc_id,
                slug: slug.to_string(),
                ru_name: ru_name.to_string(),
                display_name,
                is_town,
                homeless,
                x: tx,
                y: ty,
                layer,
                coords: format_world_coords(tx, ty, tiles_wide, ground_level),
                shimmered: shimmered_ids.contains(&npc_id),
            });
        }
    }

    // Cluster town NPCs into villages (housing within 120 tiles)
    let town_only: Vec<&RawNpc> = found.iter().filter(|n| n.is_town).collect();
    let mut visited = vec![false; town_only.len()];
    let mut villages: Vec<Value> = Vec::new();

    for i in 0..town_only.len() {
        if visited[i] {
            continue;
        }
        let mut queue = vec![i];
        visited[i] = true;
        let mut group = Vec::new();
        while let Some(cur) = queue.pop() {
            group.push(town_only[cur]);
            for j in 0..town_only.len() {
                if visited[j] {
                    continue;
                }
                let dx = (town_only[cur].x - town_only[j].x) as f64;
                let dy = (town_only[cur].y - town_only[j].y) as f64;
                if (dx * dx + dy * dy).sqrt() <= 120.0 {
                    visited[j] = true;
                    queue.push(j);
                }
            }
        }
        let avg_x = (group.iter().map(|n| n.x as i64).sum::<i64>() / group.len().max(1) as i64) as i32;
        let avg_y = (group.iter().map(|n| n.y as i64).sum::<i64>() / group.len().max(1) as i64) as i32;
        let layer = group[0].layer;
        let crowded = group.len() >= 4;
        let has_goblin = group.iter().any(|n| n.slug == "goblin_tinkerer");
        let has_mech = group.iter().any(|n| n.slug == "mechanic");
        let mut warnings: Vec<String> = Vec::new();
        if crowded {
            warnings.push(format!(
                "Теснота ({} НИПов в 120 блоках): цены повышены, пилоны могут не продаваться! Оставь 2–3 НИПа.",
                group.len()
            ));
        }
        if has_goblin && (!has_mech || (layer != "Подземелье" && layer != "Пещеры")) {
            warnings.push(
                "Гоблин-инженер не в Подземелье/Пещерах с Механиком — ты переплачиваешь за перековки до +25–35%!".to_string()
            );
        }
        villages.push(json!({
            "index": villages.len() + 1,
            "layer": layer,
            "coords": format_world_coords(avg_x, avg_y, tiles_wide, ground_level),
            "count": group.len(),
            "crowded": crowded,
            "warnings": warnings,
            "members": group.iter().map(|n| json!({
                "slug": n.slug,
                "name": n.ru_name,
                "displayName": n.display_name,
                "homeless": n.homeless,
                "shimmered": n.shimmered,
            })).collect::<Vec<_>>(),
        }));
    }
    villages.sort_by(|a, b| b["count"].as_u64().cmp(&a["count"].as_u64()));

    let npcs_json: Vec<Value> = found
        .iter()
        .map(|n| {
            json!({
                "npcId": n.npc_id,
                "slug": n.slug,
                "name": n.ru_name,
                "displayName": n.display_name,
                "isTown": n.is_town,
                "homeless": n.homeless,
                "x": n.x,
                "y": n.y,
                "layer": n.layer,
                "coords": n.coords,
                "shimmered": n.shimmered,
            })
        })
        .collect();

    Ok(json!({
        "worldTitle": parsed_head["title"],
        "hardMode": parsed_head["hardMode"],
        "savedNpcs": parsed_head["savedNpcs"],
        "townCount": present_slugs.len(),
        "presentSlugs": present_slugs.into_iter().collect::<Vec<_>>(),
        "npcs": npcs_json,
        "villages": villages,
    }))
}
