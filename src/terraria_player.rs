use aes::Aes128;
use cbc::cipher::{block_padding::NoPadding, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

static MAP_HEADER_CACHE: Lazy<Mutex<HashMap<String, (i64, Value)>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

use crate::search_engine::SEARCH_ENGINE;
use crate::terraria_save::{
    canonical_string, discover_world_files, file_mtime_sec, get_documents_dir, get_steam_dir, BinReader,
};

type Aes128CbcDec = cbc::Decryptor<Aes128>;
type Aes128CbcEnc = cbc::Encryptor<Aes128>;

// "h3y_gUyZ" encoded as UTF-16LE (16 bytes)
const TERRARIA_PLR_KEY: [u8; 16] = [
    b'h', 0, b'3', 0, b'y', 0, b'_', 0, b'g', 0, b'U', 0, b'y', 0, b'Z', 0,
];

fn player_difficulty_label(d: u8) -> &'static str {
    match d {
        0 => "Классика",
        1 => "Средняя",
        2 => "Хардкор",
        3 => "Путешествие",
        _ => "Классика",
    }
}

fn decrypt_plr(raw: &[u8]) -> Result<Vec<u8>, String> {
    if raw.len() < 16 || raw.len() % 16 != 0 {
        return Err("Некорректный размер зашифрованного .plr файла".to_string());
    }
    let mut buf = raw.to_vec();
    let dec = Aes128CbcDec::new_from_slices(&TERRARIA_PLR_KEY, &TERRARIA_PLR_KEY)
        .map_err(|e| format!("AES init error: {}", e))?;
    dec.decrypt_padded_mut::<NoPadding>(&mut buf)
        .map_err(|_| "Не удалось расшифровать .plr файл".to_string())?;
    Ok(buf)
}

fn encrypt_plr(plain: &[u8]) -> Result<Vec<u8>, String> {
    if plain.len() < 16 || plain.len() % 16 != 0 {
        return Err("Некорректный размер буфера для шифрования .plr".to_string());
    }
    let mut buf = plain.to_vec();
    let enc = Aes128CbcEnc::new_from_slices(&TERRARIA_PLR_KEY, &TERRARIA_PLR_KEY)
        .map_err(|e| format!("AES enc init error: {}", e))?;
    enc.encrypt_padded_mut::<NoPadding>(&mut buf, plain.len())
        .map_err(|_| "Не удалось зашифровать .plr файл".to_string())?;
    Ok(buf)
}

pub fn prefix_name_ru(prefix: u8) -> &'static str {
    match prefix {
        0 => "",
        15 => "Лёгкий",
        17 => "Убийственный",
        37 => "Массивный",
        42 => "Быстрый",
        53 => "Жестокий",
        57 => "Безжалостный",
        59 => "Божественный",
        60 => "Демонический",
        61 => "Ревностный",
        62 => "Твёрдый",
        63 => "Защитный",
        64 => "Бронированный",
        65 => "Охранный",
        66 => "Тайный",
        67 => "Точный",
        68 => "Удачливый",
        69 => "Зазубренный",
        70 => "Шипастый",
        71 => "Злой",
        72 => "Грозный",
        73 => "Бодрый",
        74 => "Мимолётный",
        75 => "Торопливый",
        76 => "Стремительный",
        77 => "Дикий",
        78 => "Опрометчивый",
        79 => "Неустрашимый",
        80 => "Жестокий (скор.)",
        81 => "Легендарный",
        82 => "Нереальный",
        83 => "Мифический",
        84 => "Легендарный (Террариан)",
        _ => "С префиксом",
    }
}

#[derive(Clone, Debug)]
struct PlrSlotOffset {
    index: usize,
    offset: usize,
    id: i32,
    stack: i32,
    prefix: u8,
}

#[derive(Clone, Debug)]
struct PlrEditLayout {
    stat_life_off: usize,
    shimmer_off: Option<usize>,
    angler_quests_off: Option<usize>,
    inv_slots: Vec<PlrSlotOffset>,
}

fn write_i32_le(buf: &mut [u8], offset: usize, val: i32) -> Result<(), String> {
    if offset + 4 > buf.len() {
        return Err("Выход за границы буфера .plr при записи i32".to_string());
    }
    buf[offset..offset + 4].copy_from_slice(&val.to_le_bytes());
    Ok(())
}

fn write_slot(buf: &mut [u8], slot: &PlrSlotOffset, item_id: i32, stack: i32, prefix: u8) -> Result<(), String> {
    if slot.offset + 9 > buf.len() {
        return Err("Выход за границы буфера .plr при записи слота".to_string());
    }
    buf[slot.offset..slot.offset + 4].copy_from_slice(&item_id.to_le_bytes());
    buf[slot.offset + 4..slot.offset + 8].copy_from_slice(&stack.to_le_bytes());
    buf[slot.offset + 8] = prefix;
    Ok(())
}

fn read_bank_items(r: &mut BinReader<'_>, count: usize, with_fav: bool) -> Result<Vec<(i32, i32)>, String> {
    let mut items = Vec::new();
    for _ in 0..count {
        let net_id = r.read_i32()?;
        let stack = r.read_i32()?;
        let _prefix = r.read_byte()?;
        if with_fav {
            let _ = r.read_bool()?;
        }
        if net_id > 0 && stack > 0 {
            items.push((net_id, stack));
        }
    }
    Ok(items)
}

pub fn discover_player_files() -> Vec<Value> {
    let mut candidates: Vec<(PathBuf, &'static str)> = Vec::new();

    if let Some(docs) = get_documents_dir() {
        let dir = docs.join("My Games").join("Terraria").join("Players");
        if let Ok(rd) = fs::read_dir(&dir) {
            for e in rd.flatten() {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("plr")).unwrap_or(false) {
                    candidates.push((p, "Локальный"));
                }
            }
        }
    }

    if let Some(steam) = get_steam_dir() {
        let ud = steam.join("userdata");
        if let Ok(rd) = fs::read_dir(&ud) {
            for e in rd.flatten() {
                let pdir = e.path().join("105600").join("remote").join("players");
                if let Ok(prd) = fs::read_dir(&pdir) {
                    for pe in prd.flatten() {
                        let p = pe.path();
                        if p.extension().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("plr")).unwrap_or(false) {
                            candidates.push((p, "Steam Cloud"));
                        }
                    }
                }
            }
        }
    }

    let mut results = Vec::new();
    let mut seen = HashSet::new();

    for (path, source) in candidates {
        let cstr = canonical_string(&path);
        if !seen.insert(cstr.to_lowercase()) {
            continue;
        }
        let mtime = file_mtime_sec(&path);
        let file_name = path.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        match parse_player_file(&path) {
            Ok(parsed) => {
                results.push(json!({
                    "path": cstr,
                    "fileName": file_name,
                    "source": source,
                    "mtime": mtime,
                    "name": parsed["name"],
                    "difficultyLabel": parsed["difficultyLabel"],
                    "statLifeMax": parsed["statLifeMax"],
                    "statManaMax": parsed["statManaMax"],
                    "anglerQuests": parsed["anglerQuests"],
                    "playTimeMinutes": parsed["playTimeMinutes"],
                    "totalItems": parsed["totalUniqueItems"],
                }));
            }
            Err(err) => {
                results.push(json!({
                    "path": cstr,
                    "fileName": file_name,
                    "source": source,
                    "mtime": mtime,
                    "name": path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
                    "error": err,
                }));
            }
        }
    }

    results.sort_by(|a, b| b["mtime"].as_i64().unwrap_or(0).cmp(&a["mtime"].as_i64().unwrap_or(0)));
    results
}

fn read_file_retry(path: &Path, attempts: usize, delay_ms: u64) -> Result<Vec<u8>, String> {
    let mut last_err = String::new();
    for i in 0..attempts.max(1) {
        match fs::read(path) {
            Ok(bytes) if !bytes.is_empty() => return Ok(bytes),
            Ok(_) => last_err = "Файл .plr временно пуст (идёт запись)".to_string(),
            Err(e) => last_err = e.to_string(),
        }
        if i + 1 < attempts {
            std::thread::sleep(std::time::Duration::from_millis(delay_ms));
        }
    }
    Err(format!("Ошибка чтения .plr: {}", last_err))
}

fn write_file_retry(path: &Path, bytes: &[u8], attempts: usize, delay_ms: u64) -> Result<(), String> {
    let mut last_err = String::new();
    for i in 0..attempts.max(1) {
        match fs::write(path, bytes) {
            Ok(()) => return Ok(()),
            Err(e) => last_err = e.to_string(),
        }
        if i + 1 < attempts {
            std::thread::sleep(std::time::Duration::from_millis(delay_ms));
        }
    }
    Err(format!("Ошибка записи .plr: {}", last_err))
}

pub fn parse_player_file(path: &Path) -> Result<Value, String> {
    if !path.is_file() {
        return Err(format!("Файл персонажа не найден: {}", path.display()));
    }
    let mut last_err = String::new();
    for attempt in 0..4 {
        let raw = read_file_retry(path, 4, 70)?;
        match decrypt_plr(&raw).and_then(|dec| parse_player_bytes(&dec, path)) {
            Ok((val, _)) => return Ok(val),
            Err(e) => {
                last_err = e;
                if attempt + 1 < 4 {
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
            }
        }
    }
    Err(last_err)
}

fn parse_player_bytes(dec: &[u8], path: &Path) -> Result<(Value, PlrEditLayout), String> {
    let mut r = BinReader::new(dec);

    let version = r.read_u32()?;
    if version < 135 {
        return Err(format!("Слишком старая версия персонажа ({})", version));
    }
    if r.read_bytes(7)? != b"relogic" {
        return Err("Неверная сигнатура .plr (ожидается 'relogic')".to_string());
    }
    let file_type = r.read_byte()?;
    if file_type != 3 {
        return Err(format!("Неверный тип файла ({}, ожидается персонаж = 3)", file_type));
    }
    let _revision = r.read_u32()?;
    let _flags = r.read_u64()?;

    let name = r.read_string()?;
    let difficulty = if version >= 17 { r.read_byte()? } else { 0 };
    let play_ticks = if version >= 138 { r.read_i64()? } else { 0 };
    let play_minutes = (play_ticks / 600_000_000).max(0);

    let _hair = r.read_i32()?;
    if version >= 82 { let _ = r.read_byte()?; }
    if version >= 283 { let _ = r.read_byte()?; }

    if version >= 124 {
        r.read_bytes(2)?;
    } else if version >= 83 {
        let _ = r.read_byte()?;
    }

    if version >= 119 { let _ = r.read_byte()?; }
    if version >= 107 {
        let _ = r.read_byte()?;
    } else if version > 17 {
        let _ = r.read_bool()?;
    }

    let stat_life_off = r.pos;
    let stat_life = r.read_i32()?;
    let stat_life_max = r.read_i32()?;
    let stat_mana = r.read_i32()?;
    let stat_mana_max = r.read_i32()?;
    let extra_accessory = if version >= 125 { r.read_bool()? } else { false };

    let mut unlocked_biome_torches = false;
    let mut ate_artisan_bread = false;
    let mut used_aegis_crystal = false;
    let mut used_aegis_fruit = false;
    let mut used_arcane_crystal = false;
    let mut used_galaxy_pearl = false;
    let mut used_gummy_worm = false;
    let mut used_ambrosia = false;
    let mut shimmer_off: Option<usize> = None;

    if version >= 229 {
        unlocked_biome_torches = r.read_bool()?;
        let _using_biome = r.read_bool()?;
        if version >= 256 {
            ate_artisan_bread = r.read_bool()?;
        }
        if version >= 324 {
            let _reserved = r.read_bool()?;
        }
        if version >= 260 {
            shimmer_off = Some(r.pos);
            used_aegis_crystal = r.read_bool()?;
            used_aegis_fruit = r.read_bool()?;
            used_arcane_crystal = r.read_bool()?;
            used_galaxy_pearl = r.read_bool()?;
            used_gummy_worm = r.read_bool()?;
            used_ambrosia = r.read_bool()?;
        }
    }

    if version >= 182 { let _ = r.read_bool()?; }
    if version >= 128 { let _ = r.read_i32()?; }
    if version >= 254 {
        let _ = r.read_i32()?;
        let _ = r.read_i32()?;
    }

    // 7 RGB colors (21 bytes)
    r.read_bytes(21)?;

    let mut storages: Vec<(&'static str, Vec<(i32, i32)>)> = vec![
        ("Экипировка", Vec::new()),
        ("Инвентарь", Vec::new()),
        ("Свинья-копилка", Vec::new()),
        ("Сейф", Vec::new()),
        ("Кузница защитника", Vec::new()),
        ("Сумка пустоты", Vec::new()),
    ];

    let mut inv_slots: Vec<PlrSlotOffset> = Vec::with_capacity(58);
    let mut inv_slots_json: Vec<Value> = Vec::with_capacity(58);
    let mut equipped_armor: Vec<Value> = Vec::with_capacity(3);
    let mut equipped_accs: Vec<Value> = Vec::with_capacity(7);
    let mut equipped_misc: Vec<Value> = Vec::with_capacity(5);

    let make_equip_slot = |slot_idx: usize, net_id: i32, prefix: u8| -> Value {
        if net_id > 0 {
            let en = SEARCH_ENGINE.get_by_id(net_id).map(|e| e.en.clone()).unwrap_or_default();
            json!({
                "slot": slot_idx,
                "id": net_id,
                "name": SEARCH_ENGINE.get_item_name_ru(net_id),
                "en": en,
                "prefix": prefix,
                "prefixName": prefix_name_ru(prefix),
            })
        } else {
            json!({
                "slot": slot_idx,
                "id": 0,
                "name": "",
                "en": "",
                "prefix": 0,
                "prefixName": "",
            })
        }
    };

    if version >= 38 {
        if version >= 124 {
            for idx in 0..20usize {
                let net_id = r.read_i32()?;
                let prefix = r.read_byte()?;
                if version >= 322 { let _ = r.read_bool()?; }
                if idx < 3 {
                    equipped_armor.push(make_equip_slot(idx, net_id, prefix));
                } else if idx < 10 {
                    equipped_accs.push(make_equip_slot(idx - 3, net_id, prefix));
                }
                if net_id > 0 {
                    storages[0].1.push((net_id, 1));
                }
            }
        }
        if version >= 47 {
            let dye_count = if version >= 124 { 10 } else if version >= 81 { 8 } else { 3 };
            for _ in 0..dye_count {
                let _ = r.read_i32()?;
                let _ = r.read_byte()?;
                if version >= 322 { let _ = r.read_bool()?; }
            }
        }
        if version >= 58 {
            for idx in 0..58usize {
                let slot_off = r.pos;
                let net_id = r.read_i32()?;
                let stack = r.read_i32()?;
                let prefix = r.read_byte()?;
                let fav = if version >= 114 { r.read_bool()? } else { false };
                inv_slots.push(PlrSlotOffset {
                    index: idx,
                    offset: slot_off,
                    id: net_id,
                    stack,
                    prefix,
                });
                let kind = if idx < 10 {
                    "hotbar"
                } else if idx < 50 {
                    "bag"
                } else if idx < 54 {
                    "coins"
                } else {
                    "ammo"
                };
                if net_id > 0 && stack > 0 {
                    storages[1].1.push((net_id, stack));
                    let en = SEARCH_ENGINE.get_by_id(net_id).map(|e| e.en.clone()).unwrap_or_default();
                    inv_slots_json.push(json!({
                        "slot": idx,
                        "id": net_id,
                        "name": SEARCH_ENGINE.get_item_name_ru(net_id),
                        "en": en,
                        "stack": stack,
                        "prefix": prefix,
                        "prefixName": prefix_name_ru(prefix),
                        "favorited": fav,
                        "kind": kind,
                    }));
                } else {
                    inv_slots_json.push(json!({
                        "slot": idx,
                        "id": 0,
                        "name": "",
                        "en": "",
                        "stack": 0,
                        "prefix": 0,
                        "prefixName": "",
                        "favorited": false,
                        "kind": kind,
                    }));
                }
            }
        }
        if version >= 117 {
            for i in 0..5usize {
                if version < 136 && i == 1 {
                    continue;
                }
                let net_id = r.read_i32()?;
                let prefix = r.read_byte()?;
                let _misc_dye = r.read_i32()?;
                let _ = r.read_byte()?;
                equipped_misc.push(make_equip_slot(i, net_id, prefix));
                if net_id > 0 {
                    storages[0].1.push((net_id, 1));
                }
            }
        }
        if version >= 58 {
            storages[2].1 = read_bank_items(&mut r, 40, false)?;
            storages[3].1 = read_bank_items(&mut r, 40, false)?;
        }
        if version >= 182 {
            storages[4].1 = read_bank_items(&mut r, 40, false)?;
        }
        if version >= 198 {
            storages[5].1 = read_bank_items(&mut r, 40, version >= 255)?;
        }
        if version >= 199 {
            let _ = r.read_byte()?;
        }
    }

    if version >= 11 {
        let buff_count = if version >= 252 { 44 } else if version >= 74 { 22 } else { 10 };
        r.read_bytes(buff_count * 8)?;
    }

    for _ in 0..205 {
        let sx = r.read_i32()?;
        if sx == -1 {
            break;
        }
        let _sy = r.read_i32()?;
        let _wid = r.read_i32()?;
        let _wname = r.read_string()?;
    }

    if version >= 16 { let _ = r.read_bool()?; }
    if version >= 115 { r.read_bytes(13)?; }
    let angler_quests_off = if version >= 98 { Some(r.pos) } else { None };
    let angler_quests = if version >= 98 { r.read_i32()? } else { 0 };

    let mut item_totals: HashMap<i32, i32> = HashMap::new();
    let mut item_locations: HashMap<i32, Vec<String>> = HashMap::new();
    let mut detailed_items: Vec<Value> = Vec::new();

    for (loc_name, slot_list) in storages {
        let mut loc_counts: HashMap<i32, i32> = HashMap::new();
        for (iid, st) in slot_list {
            *loc_counts.entry(iid).or_insert(0) += st;
            *item_totals.entry(iid).or_insert(0) += st;
            let locs = item_locations.entry(iid).or_default();
            if !locs.iter().any(|x| x == loc_name) {
                locs.push(loc_name.to_string());
            }
        }
        for (iid, cnt) in loc_counts {
            let en = SEARCH_ENGINE.get_by_id(iid).map(|e| e.en.clone()).unwrap_or_default();
            detailed_items.push(json!({
                "id": iid,
                "name": SEARCH_ENGINE.get_item_name_ru(iid),
                "en": en,
                "count": cnt,
                "location": loc_name,
            }));
        }
    }

    let totals_str: HashMap<String, i32> = item_totals.iter().map(|(k, v)| (k.to_string(), *v)).collect();
    let locs_str: HashMap<String, Vec<String>> = item_locations.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();

    let layout = PlrEditLayout {
        stat_life_off,
        shimmer_off,
        angler_quests_off,
        inv_slots,
    };

    let val = json!({
        "path": canonical_string(path),
        "fileName": path.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
        "mtime": file_mtime_sec(path),
        "version": version,
        "name": name,
        "difficulty": difficulty,
        "difficultyLabel": player_difficulty_label(difficulty),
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
        "itemTotals": totals_str,
        "itemLocations": locs_str,
        "items": detailed_items,
        "inventorySlots": inv_slots_json,
        "equipped": {
            "armor": equipped_armor,
            "accessories": equipped_accs,
            "misc": equipped_misc,
            "hotbar": inv_slots_json.iter().take(10).cloned().collect::<Vec<_>>(),
        },
        "totalUniqueItems": item_totals.len(),
    });
    Ok((val, layout))
}

pub fn get_last_plr_backup_info(backup_dir: &Path) -> Option<Value> {
    let meta_path = backup_dir.join("last_plr_backup.json");
    let text = fs::read_to_string(&meta_path).ok()?;
    let val: Value = serde_json::from_str(&text).ok()?;
    let bp = val["backupPath"].as_str()?;
    if Path::new(bp).is_file() {
        Some(val)
    } else {
        None
    }
}

fn save_auto_plr_backup(src_path: &Path, raw_bytes: &[u8], backup_dir: &Path) -> Result<PathBuf, String> {
    let _ = fs::create_dir_all(backup_dir);
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let stem = src_path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "player".to_string());
    let bpath = backup_dir.join(format!("plr_auto_{}_{}.plr", ts, stem));
    fs::write(&bpath, raw_bytes).map_err(|e| format!("Не удалось сохранить автобэкап .plr: {}", e))?;

    let meta = json!({
        "originalPath": canonical_string(src_path),
        "backupPath": canonical_string(&bpath),
        "playerFile": src_path.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
        "createdAt": ts as i64,
    });
    let _ = fs::write(
        backup_dir.join("last_plr_backup.json"),
        serde_json::to_string_pretty(&meta).unwrap_or_default(),
    );

    // Keep at most 20 recent auto-backups to avoid disk bloat
    if let Ok(rd) = fs::read_dir(backup_dir) {
        let mut autos: Vec<PathBuf> = rd
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|s| s.starts_with("plr_auto_") && s.ends_with(".plr"))
                    .unwrap_or(false)
            })
            .collect();
        autos.sort();
        if autos.len() > 20 {
            for old in &autos[..autos.len() - 20] {
                let _ = fs::remove_file(old);
            }
        }
    }
    Ok(bpath)
}

pub fn edit_player_file(path: &Path, backup_dir: &Path, req: &Value) -> Result<(Value, String, Value), String> {
    if !path.is_file() {
        return Err(format!("Файл персонажа не найден: {}", path.display()));
    }
    // Retry read + decrypt in case Terraria / OneDrive is mid-write right now
    let (raw, mut dec, layout) = {
        let mut ok_res = None;
        let mut last_err = String::new();
        for attempt in 0..6 {
            match read_file_retry(path, 3, 70)
                .and_then(|r| decrypt_plr(&r).map(|d| (r, d)))
                .and_then(|(r, d)| parse_player_bytes(&d, path).map(|(_, l)| (r, d, l)))
            {
                Ok(triple) => {
                    ok_res = Some(triple);
                    break;
                }
                Err(e) => {
                    last_err = e;
                    if attempt + 1 < 6 {
                        std::thread::sleep(std::time::Duration::from_millis(110));
                    }
                }
            }
        }
        ok_res.ok_or(last_err)?
    };
    if layout.inv_slots.len() < 58 {
        return Err("Слишком старый формат .plr для редактирования инвентаря".to_string());
    }

    let action = req["action"].as_str().unwrap_or("");
    let message: String;
    let mut replay_payload = req.clone();

    match action {
        "dup" => {
            let slot_idx = req["slot"].as_u64().ok_or("Не указан слот инвентаря")? as usize;
            let req_mode = req["mode"].as_str().unwrap_or("double");
            let expected_iid = req["expectedItemId"].as_i64().map(|v| v as i32);

            // Handle direct clone replay even if the original slot was moved in-game
            if req_mode == "clone" && req["cloneItemId"].as_i64().unwrap_or(0) > 0 {
                let cid = req["cloneItemId"].as_i64().unwrap_or(0) as i32;
                let cstack = req["cloneStack"].as_i64().unwrap_or(1).clamp(1, 9999) as i32;
                let cpref = req["clonePrefix"].as_u64().unwrap_or(0).min(255) as u8;
                let empty = layout.inv_slots[0..50]
                    .iter()
                    .find(|s| s.id <= 0 || s.stack <= 0)
                    .ok_or("В инвентаре нет свободного слота для клонирования (освободите хотя бы 1 ячейку)")?;
                write_slot(&mut dec, empty, cid, cstack, cpref)?;
                let item_name = SEARCH_ENGINE.get_item_name_ru(cid);
                let copies_after = layout.inv_slots[0..58]
                    .iter()
                    .filter(|s| s.id == cid && s.stack > 0 && (cpref == 0 || s.prefix == cpref))
                    .count()
                    + 1;
                replay_payload = json!({
                    "action": "dup",
                    "slot": slot_idx,
                    "mode": "clone",
                    "cloneItemId": cid,
                    "cloneStack": cstack,
                    "clonePrefix": cpref,
                    "expectedItemId": cid,
                    "expectedCopies": req["expectedCopies"].as_u64().unwrap_or(copies_after as u64),
                });
                message = format!("«{}» клонирован в слот #{}", item_name, empty.index + 1);
            } else {
                // Find the target slot — if item moved in-game before Save & Exit, follow expectedItemId!
                let mut slot = layout.inv_slots.get(slot_idx).ok_or("Некорректный индекс слота")?;
                if let Some(eid) = expected_iid {
                    if slot.id != eid || slot.stack <= 0 {
                        if let Some(moved) = layout.inv_slots[0..58]
                            .iter()
                            .find(|s| s.id == eid && s.stack > 0)
                        {
                            slot = moved;
                        }
                    }
                }
                if slot.id <= 0 || slot.stack <= 0 {
                    return Err("Выбранный слот пуст".to_string());
                }
                let item_name = SEARCH_ENGINE.get_item_name_ru(slot.id);
                let is_low_coin = (71..=73).contains(&slot.id);
                // Items with a prefix (weapons/accessories) are ALWAYS maxStack=1 in Terraria:
                // doubling their stack would get clamped back to 1 by Terraria on load, so auto-clone!
                let effective_mode = if req_mode == "double" && slot.prefix > 0 {
                    "auto_clone"
                } else {
                    req_mode
                };

                match effective_mode {
                    "double" => {
                        let next_stack = (slot.stack.saturating_mul(2)).clamp(1, 9999);
                        if is_low_coin && next_stack >= 100 {
                            write_slot(&mut dec, slot, 74, 999, 0)?;
                            replay_payload = json!({
                                "action": "dup",
                                "slot": slot.index,
                                "mode": "max",
                                "expectedItemId": 74,
                                "expectedStack": 999,
                                "promoteCoin": true,
                            });
                            message = format!("«{}» имеет лимит 99 — заменено на 999 Платиновых монет!", item_name);
                        } else {
                            let cap = if slot.id == 74 { 999 } else { 9999 };
                            let final_st = next_stack.min(cap);
                            write_slot(&mut dec, slot, slot.id, final_st, slot.prefix)?;
                            replay_payload = json!({
                                "action": "dup",
                                "slot": slot.index,
                                "mode": "set",
                                "stack": final_st,
                                "expectedItemId": slot.id,
                                "expectedStack": final_st,
                            });
                            message = format!("«{}»: количество увеличено до x{}", item_name, final_st);
                        }
                    }
                    "max" => {
                        if is_low_coin || req["promoteCoin"].as_bool().unwrap_or(false) {
                            write_slot(&mut dec, slot, 74, 999, 0)?;
                            replay_payload = json!({
                                "action": "dup",
                                "slot": slot.index,
                                "mode": "max",
                                "expectedItemId": 74,
                                "expectedStack": 999,
                                "promoteCoin": true,
                            });
                            message = format!("«{}» имеет лимит 99 — выдано 999 Платиновых монет в этот слот!", item_name);
                        } else if slot.id == 74 {
                            write_slot(&mut dec, slot, 74, 999, 0)?;
                            replay_payload = json!({
                                "action": "dup",
                                "slot": slot.index,
                                "mode": "set",
                                "stack": 999,
                                "expectedItemId": 74,
                                "expectedStack": 999,
                            });
                            message = "Платиновые монеты: выставлен безопасный максимум x999".to_string();
                        } else {
                            write_slot(&mut dec, slot, slot.id, 9999, slot.prefix)?;
                            replay_payload = json!({
                                "action": "dup",
                                "slot": slot.index,
                                "mode": "set",
                                "stack": 9999,
                                "expectedItemId": slot.id,
                                "expectedStack": 9999,
                            });
                            message = format!("«{}»: выставлен полный стак x9999", item_name);
                        }
                    }
                    "set" => {
                        let cap = if is_low_coin { 99 } else if slot.id == 74 { 999 } else { 9999 };
                        let target = req["stack"].as_i64().unwrap_or(slot.stack as i64).clamp(1, cap) as i32;
                        write_slot(&mut dec, slot, slot.id, target, slot.prefix)?;
                        replay_payload = json!({
                            "action": "dup",
                            "slot": slot.index,
                            "mode": "set",
                            "stack": target,
                            "expectedItemId": slot.id,
                            "expectedStack": target,
                        });
                        message = format!("«{}»: выставлено x{}", item_name, target);
                    }
                    "clone" | "auto_clone" => {
                        let empty = layout.inv_slots[0..50]
                            .iter()
                            .find(|s| s.id <= 0 || s.stack <= 0)
                            .ok_or("В инвентаре нет свободного слота для клонирования (освободите хотя бы 1 ячейку)")?;
                        write_slot(&mut dec, empty, slot.id, slot.stack, slot.prefix)?;
                        let copies_after = layout.inv_slots[0..58]
                            .iter()
                            .filter(|s| s.id == slot.id && s.stack > 0 && (slot.prefix == 0 || s.prefix == slot.prefix))
                            .count()
                            + 1;
                        replay_payload = json!({
                            "action": "dup",
                            "slot": slot.index,
                            "mode": "clone",
                            "cloneItemId": slot.id,
                            "cloneStack": slot.stack,
                            "clonePrefix": slot.prefix,
                            "expectedItemId": slot.id,
                            "expectedCopies": copies_after,
                        });
                        message = if effective_mode == "auto_clone" {
                            format!("«{}» не стакается — автоматически клонирован в слот #{}", item_name, empty.index + 1)
                        } else {
                            format!("«{}» клонирован в слот #{}", item_name, empty.index + 1)
                        };
                    }
                    _ => return Err("Неизвестный режим дюпа".to_string()),
                }
            }
        }
        "clear_slot" => {
            let slot_idx = req["slot"].as_u64().ok_or("Не указан слот")? as usize;
            let slot = layout.inv_slots.get(slot_idx).ok_or("Некорректный индекс слота")?;
            let cleared_id = slot.id;
            write_slot(&mut dec, slot, 0, 0, 0)?;
            replay_payload = json!({
                "action": "clear_slot",
                "slot": slot_idx,
                "expectedClearedItemId": cleared_id,
            });
            message = format!("Слот #{} очищен", slot_idx + 1);
        }
        "give" => {
            let item_id = req["itemId"].as_i64().ok_or("Не указан ID предмета")? as i32;
            if item_id <= 0 || item_id > 10000 {
                return Err("Некорректный ID предмета".to_string());
            }
            let max_cap = if (71..=73).contains(&item_id) {
                99
            } else if item_id == 74 {
                999
            } else {
                9999
            };
            let stack = req["stack"].as_i64().unwrap_or(1).clamp(1, max_cap) as i32;
            let prefix = req["prefix"].as_u64().unwrap_or(0).min(255) as u8;
            let is_coin = (71..=74).contains(&item_id);
            let target_slot = if is_coin {
                layout.inv_slots[50..54]
                    .iter()
                    .find(|s| s.id <= 0 || s.stack <= 0)
                    .or_else(|| layout.inv_slots[0..50].iter().find(|s| s.id <= 0 || s.stack <= 0))
            } else {
                layout.inv_slots[0..50].iter().find(|s| s.id <= 0 || s.stack <= 0)
            }
            .ok_or("В инвентаре нет свободного слота — освободите 1 ячейку и попробуйте снова")?;
            write_slot(&mut dec, target_slot, item_id, stack, prefix)?;
            let copies_after = layout.inv_slots[0..58]
                .iter()
                .filter(|s| s.id == item_id && s.stack > 0 && (prefix == 0 || s.prefix == prefix))
                .count()
                + 1;
            replay_payload = json!({
                "action": "give",
                "itemId": item_id,
                "stack": stack,
                "prefix": prefix,
                "expectedCopies": req["expectedCopies"].as_u64().unwrap_or(copies_after as u64),
            });
            let item_name = SEARCH_ENGINE.get_item_name_ru(item_id);
            let pref_lbl = prefix_name_ru(prefix);
            message = if pref_lbl.is_empty() {
                format!("Выдан «{}» x{} (слот #{})", item_name, stack, target_slot.index + 1)
            } else {
                format!("Выдан «{} {}» x{} (слот #{})", pref_lbl, item_name, stack, target_slot.index + 1)
            };
        }
        "platinum" => {
            let add_amount = req["amount"].as_i64().unwrap_or(999).clamp(1, 9999) as i32;
            let plat_before: i64 = layout.inv_slots[0..54]
                .iter()
                .filter(|s| s.id == 74 && s.stack > 0)
                .map(|s| s.stack as i64)
                .sum();
            let added_real: i64;
            if let Some(existing) = layout.inv_slots[0..54].iter().find(|s| s.id == 74 && s.stack > 0 && s.stack < 9999) {
                let next = (existing.stack.saturating_add(add_amount)).min(9999);
                added_real = (next - existing.stack) as i64;
                write_slot(&mut dec, existing, 74, next, 0)?;
                message = format!("Платиновые монеты пополнены до x{}", next);
            } else {
                let target_slot = layout.inv_slots[50..54]
                    .iter()
                    .find(|s| s.id <= 0 || s.stack <= 0)
                    .or_else(|| layout.inv_slots[0..50].iter().find(|s| s.id <= 0 || s.stack <= 0))
                    .ok_or("Нет свободного слота под Платиновые монеты")?;
                added_real = add_amount as i64;
                write_slot(&mut dec, target_slot, 74, add_amount, 0)?;
                message = format!("Выдано {} Платиновых монет (слот #{})", add_amount, target_slot.index + 1);
            }
            replay_payload = json!({
                "action": "platinum",
                "amount": add_amount,
                "expectedTotalPlatinum": req["expectedTotalPlatinum"].as_i64().unwrap_or(plat_before + added_real),
            });
        }
        "max_stats" => {
            let off = layout.stat_life_off;
            write_i32_le(&mut dec, off, 500)?;
            write_i32_le(&mut dec, off + 4, 500)?;
            write_i32_le(&mut dec, off + 8, 200)?;
            write_i32_le(&mut dec, off + 12, 200)?;
            message = "Выставлены максимальные статы: 500 HP и 200 MP".to_string();
        }
        "unlock_shimmer" => {
            let off = layout
                .shimmer_off
                .ok_or("Версия .plr старше 1.4.4 — перманентные бонусы Мерцания не поддерживаются")?;
            if off + 6 > dec.len() {
                return Err("Некорректное смещение Мерцания".to_string());
            }
            for i in 0..6 {
                dec[off + i] = 1;
            }
            message = "Все 6 перманентных бонусов Мерцания активированы!".to_string();
        }
        "set_angler" => {
            let off = layout.angler_quests_off.ok_or("Версия .plr не содержит счётчик Рыбака")?;
            let count = req["count"].as_i64().unwrap_or(30).clamp(0, 999) as i32;
            write_i32_le(&mut dec, off, count)?;
            message = format!("Счётчик квестов Рыбака установлен на {}", count);
        }
        _ => return Err("Неизвестная команда редактирования .plr".to_string()),
    }

    // Round-trip encrypt + decrypt + re-parse verification BEFORE touching the user's file!
    let enc = encrypt_plr(&dec)?;
    let verify_dec = decrypt_plr(&enc)?;
    let (parsed_after, _) = parse_player_bytes(&verify_dec, path)
        .map_err(|e| format!("Проверка целостности .plr не прошла (файл не изменён): {}", e))?;

    // Save automatic backup of original raw bytes first
    save_auto_plr_backup(path, &raw, backup_dir)?;

    // Write verified encrypted bytes to .plr with retry (defeats Windows/OneDrive/Terraria locks)
    write_file_retry(path, &enc, 8, 85)?;

    // Also keep .plr.bak synchronized if present so Terraria never falls back to a stale backup
    let mut bak_os = path.as_os_str().to_os_string();
    bak_os.push(".bak");
    let bak_path = PathBuf::from(bak_os);
    if bak_path.is_file() {
        let _ = write_file_retry(&bak_path, &enc, 4, 60);
    }

    // Re-parse from disk to get exact new mtime
    let fresh = parse_player_file(path).unwrap_or(parsed_after);
    Ok((fresh, message, replay_payload))
}

pub fn is_plr_edit_already_present(parsed: &Value, req: &Value) -> bool {
    let action = req["action"].as_str().unwrap_or("");
    let slots = parsed["inventorySlots"].as_array();
    match action {
        "platinum" => {
            let expected_tot = req["expectedTotalPlatinum"]
                .as_i64()
                .unwrap_or_else(|| req["amount"].as_i64().unwrap_or(999).clamp(1, 999));
            let cur_tot: i64 = slots
                .map(|arr| {
                    arr.iter()
                        .filter(|s| s["id"].as_i64() == Some(74))
                        .map(|s| s["stack"].as_i64().unwrap_or(0))
                        .sum()
                })
                .unwrap_or(0);
            cur_tot >= expected_tot
        }
        "max_stats" => {
            parsed["statLifeMax"].as_i64().unwrap_or(0) >= 500
                && parsed["statManaMax"].as_i64().unwrap_or(0) >= 200
        }
        "unlock_shimmer" => {
            let up = &parsed["upgrades"];
            [
                "usedAegisCrystal",
                "usedAegisFruit",
                "usedArcaneCrystal",
                "usedGalaxyPearl",
                "usedGummyWorm",
                "usedAmbrosia",
            ]
            .iter()
            .all(|k| up[k].as_bool().unwrap_or(false))
        }
        "set_angler" => {
            let target = req["count"].as_i64().unwrap_or(30);
            parsed["anglerQuests"].as_i64().unwrap_or(0) >= target
        }
        "give" => {
            let iid = req["itemId"].as_i64().unwrap_or(0);
            let pref = req["prefix"].as_i64().unwrap_or(0);
            let expected_copies = req["expectedCopies"].as_u64().unwrap_or(1) as usize;
            let cur_copies = slots
                .map(|arr| {
                    arr.iter()
                        .filter(|s| {
                            s["id"].as_i64() == Some(iid)
                                && (pref == 0 || s["prefix"].as_i64() == Some(pref))
                                && s["stack"].as_i64().unwrap_or(0) > 0
                        })
                        .count()
                })
                .unwrap_or(0);
            cur_copies >= expected_copies
        }
        "clear_slot" => {
            let slot_idx = req["slot"].as_u64().unwrap_or(999) as usize;
            let cleared_id = req["expectedClearedItemId"].as_i64().unwrap_or(0);
            if let Some(s) = slots.and_then(|arr| arr.get(slot_idx)) {
                let id = s["id"].as_i64().unwrap_or(0);
                let st = s["stack"].as_i64().unwrap_or(0);
                id <= 0 || st <= 0 || (cleared_id > 0 && id != cleared_id)
            } else {
                true
            }
        }
        "dup" => {
            let slot_idx = req["slot"].as_u64().unwrap_or(999) as usize;
            let mode = req["mode"].as_str().unwrap_or("double");
            let Some(arr) = slots else { return false };
            match mode {
                "clone" => {
                    let cid = req["cloneItemId"]
                        .as_i64()
                        .or_else(|| req["expectedItemId"].as_i64())
                        .unwrap_or(0);
                    let cpref = req["clonePrefix"].as_i64().unwrap_or(0);
                    let expected_copies = req["expectedCopies"].as_u64().unwrap_or(2) as usize;
                    if cid <= 0 {
                        return false;
                    }
                    let cur_copies = arr
                        .iter()
                        .filter(|s| {
                            s["id"].as_i64() == Some(cid)
                                && (cpref == 0 || s["prefix"].as_i64() == Some(cpref))
                                && s["stack"].as_i64().unwrap_or(0) > 0
                        })
                        .count();
                    cur_copies >= expected_copies
                }
                "set" | "max" | "double" => {
                    let expected_iid = req["expectedItemId"].as_i64().unwrap_or(0);
                    let expected_st = req["expectedStack"]
                        .as_i64()
                        .or_else(|| req["stack"].as_i64())
                        .unwrap_or(if mode == "max" { 999 } else { 0 });
                    if expected_st <= 0 {
                        return false;
                    }
                    if let Some(s) = arr.get(slot_idx) {
                        let id = s["id"].as_i64().unwrap_or(0);
                        let st = s["stack"].as_i64().unwrap_or(0);
                        if (expected_iid == 0 || id == expected_iid) && st >= expected_st {
                            return true;
                        }
                    }
                    if expected_iid > 0 {
                        return arr.iter().any(|s| {
                            s["id"].as_i64() == Some(expected_iid)
                                && s["stack"].as_i64().unwrap_or(0) >= expected_st
                        });
                    }
                    false
                }
                _ => false,
            }
        }
        _ => false,
    }
}

pub fn restore_last_plr_backup(backup_dir: &Path) -> Result<(Value, String), String> {
    let info = get_last_plr_backup_info(backup_dir)
        .ok_or("Автобэкап .plr не найден — сначала измените персонажа")?;
    let orig = PathBuf::from(info["originalPath"].as_str().ok_or("Путь оригинала повреждён")?);
    let bpath = PathBuf::from(info["backupPath"].as_str().ok_or("Путь бэкапа повреждён")?);
    let raw = read_file_retry(&bpath, 4, 70)?;
    // Verify backup is a valid .plr before restoring
    let dec = decrypt_plr(&raw)?;
    let _ = parse_player_bytes(&dec, &orig)?;
    write_file_retry(&orig, &raw, 8, 85)?;
    let fresh = parse_player_file(&orig)?;
    Ok((fresh, "Персонаж .plr восстановлен из последнего автобэкапа".to_string()))
}

pub fn parse_map_header(path: &Path) -> Option<Value> {
    if !path.is_file() {
        return None;
    }
    let meta = fs::metadata(path).ok()?;
    let mtime = file_mtime_sec(path);
    let cache_key = canonical_string(path).to_lowercase();
    if let Ok(guard) = MAP_HEADER_CACHE.lock() {
        if let Some((cm, val)) = guard.get(&cache_key) {
            if *cm == mtime {
                return Some(val.clone());
            }
        }
    }
    let mut f = File::open(path).ok()?;
    let mut head = [0u8; 512];
    let n = f.read(&mut head).ok()?;
    if n < 32 {
        return None;
    }
    let mut r = BinReader::new(&head[..n]);
    let version = r.read_i32().ok()?;
    if version >= 135 {
        if r.read_bytes(7).ok()? != b"relogic" {
            return None;
        }
        let file_type = r.read_byte().ok()?;
        if file_type != 1 && file_type != 4 {
            return None;
        }
        let _rev = r.read_u32().ok()?;
        let _flags = r.read_u64().ok()?;
    }
    let world_name = r.read_string().ok()?.trim().to_string();
    if world_name.is_empty() {
        return None;
    }
    let world_id = r.read_i32().ok()?;
    let tiles_y = if r.pos + 4 <= r.len() { r.read_i32().unwrap_or(0) } else { 0 };
    let tiles_x = if r.pos + 4 <= r.len() { r.read_i32().unwrap_or(0) } else { 0 };

    let res = json!({
        "path": canonical_string(path),
        "fileName": path.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
        "worldGuid": path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
        "worldName": world_name,
        "worldId": world_id,
        "version": version,
        "tilesX": tiles_x,
        "tilesY": tiles_y,
        "mtime": mtime,
        "size": meta.len(),
    });
    if let Ok(mut guard) = MAP_HEADER_CACHE.lock() {
        if guard.len() > 128 {
            guard.clear();
        }
        guard.insert(cache_key, (mtime, res.clone()));
    }
    Some(res)
}

pub fn is_terraria_running() -> bool {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
        };
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE || snap.is_null() {
                return false;
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut ok = Process32FirstW(snap, &mut entry);
            let mut found = false;
            while ok != 0 {
                let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                let exe = String::from_utf16_lossy(&entry.szExeFile[..len]).to_lowercase();
                if exe == "terraria.exe" || exe == "terrariaserver.exe" || exe == "tmodloader.exe" {
                    found = true;
                    break;
                }
                ok = Process32NextW(snap, &mut entry);
            }
            CloseHandle(snap);
            found
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

fn collect_player_map_dirs(linked_player_path: Option<&str>) -> Vec<(PathBuf, String, String)> {
    let mut dirs = Vec::new();
    let mut seen = HashSet::new();

    let mut add_plr = |plr_path: PathBuf| {
        let mdir = plr_path.with_extension("");
        if !mdir.is_dir() {
            return;
        }
        let key = canonical_string(&mdir).to_lowercase();
        if !seen.insert(key) {
            return;
        }
        let pname = plr_path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        dirs.push((mdir, pname, canonical_string(&plr_path)));
    };

    if let Some(lp) = linked_player_path {
        let p = PathBuf::from(lp);
        if p.exists() {
            add_plr(p);
        }
    }
    if let Some(docs) = get_documents_dir() {
        let pdir = docs.join("My Games").join("Terraria").join("Players");
        if let Ok(rd) = fs::read_dir(&pdir) {
            for e in rd.flatten() {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("plr")).unwrap_or(false) {
                    add_plr(p);
                }
            }
        }
    }
    if let Some(steam) = get_steam_dir() {
        let ud = steam.join("userdata");
        if let Ok(rd) = fs::read_dir(&ud) {
            for e in rd.flatten() {
                let pdir = e.path().join("105600").join("remote").join("players");
                if let Ok(prd) = fs::read_dir(&pdir) {
                    for pe in prd.flatten() {
                        let p = pe.path();
                        if p.extension().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("plr")).unwrap_or(false) {
                            add_plr(p);
                        }
                    }
                }
            }
        }
    }
    dirs
}

pub fn detect_active_session(linked_player_path: Option<&str>) -> Value {
    let running = is_terraria_running();

    let mut local_by_id: HashMap<i64, Value> = HashMap::new();
    let mut local_by_name: HashMap<String, Value> = HashMap::new();
    for w in discover_world_files() {
        if w.get("error").is_some() {
            continue;
        }
        if let Some(wid) = w["worldId"].as_i64() {
            if wid > 0 {
                local_by_id.entry(wid).or_insert_with(|| w.clone());
            }
        }
        if let Some(t) = w["title"].as_str() {
            let tl = t.trim().to_lowercase();
            if !tl.is_empty() {
                local_by_name.entry(tl).or_insert_with(|| w.clone());
            }
        }
    }

    let linked_norm = linked_player_path.map(|s| canonical_string(Path::new(s)).to_lowercase());
    let mut map_entries: Vec<Value> = Vec::new();

    for (mdir, p_name, p_path) in collect_player_map_dirs(linked_player_path) {
        let is_linked_plr = linked_norm
            .as_deref()
            .map(|l| l == p_path.to_lowercase())
            .unwrap_or(false);
        if let Ok(rd) = fs::read_dir(&mdir) {
            for e in rd.flatten() {
                let mf = e.path();
                if !mf.extension().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("map")).unwrap_or(false) {
                    continue;
                }
                if let Some(mut parsed) = parse_map_header(&mf) {
                    let wid = parsed["worldId"].as_i64().unwrap_or(0);
                    let wname = parsed["worldName"].as_str().unwrap_or("").to_string();
                    let local_match = local_by_id
                        .get(&wid)
                        .or_else(|| local_by_name.get(&wname.to_lowercase()));
                    if let Some(obj) = parsed.as_object_mut() {
                        obj.insert("playerName".into(), json!(p_name));
                        obj.insert("playerPath".into(), json!(p_path));
                        obj.insert("isLinkedPlayer".into(), json!(is_linked_plr));
                        obj.insert("isLocalWorld".into(), json!(local_match.is_some()));
                        obj.insert("isRemoteCoop".into(), json!(local_match.is_none()));
                        obj.insert(
                            "localWorldPath".into(),
                            local_match.map(|m| m["path"].clone()).unwrap_or(Value::Null),
                        );
                        obj.insert(
                            "localDifficulty".into(),
                            local_match.map(|m| m["difficulty"].clone()).unwrap_or(Value::Null),
                        );
                        obj.insert(
                            "localEvil".into(),
                            local_match.map(|m| m["evil"].clone()).unwrap_or(Value::Null),
                        );
                    }
                    map_entries.push(parsed);
                }
            }
        }
    }

    map_entries.sort_by(|a, b| b["mtime"].as_i64().unwrap_or(0).cmp(&a["mtime"].as_i64().unwrap_or(0)));

    let mut recent_worlds = Vec::new();
    let mut seen_worlds = HashSet::new();
    for e in map_entries {
        let wid = e["worldId"].as_i64().unwrap_or(0);
        let key = if wid != 0 {
            format!("id:{}", wid)
        } else {
            format!("nm:{}", e["worldName"].as_str().unwrap_or("").to_lowercase())
        };
        if !seen_worlds.insert(key) {
            continue;
        }
        recent_worlds.push(e);
        if recent_worlds.len() >= 8 {
            break;
        }
    }

    let active = recent_worlds.first().cloned().unwrap_or(Value::Null);
    json!({
        "terrariaRunning": running,
        "active": active,
        "recentWorlds": recent_worlds,
    })
}

/* ==================== CHARACTER PROGRESSION & CLASS ANALYZER ==================== */

const STAGE_IDS: [&str; 9] = [
    "pre_boss",
    "pre_skeletron",
    "pre_wof",
    "early_hm",
    "pre_plantera",
    "pre_golem",
    "pre_cultist",
    "pre_moonlord",
    "endgame",
];

const STAGE_LABELS: [&str; 9] = [
    "1. Старт (До боссов)",
    "2. После Зла (До Скелетрона)",
    "3. До Стены Плоти",
    "4. Начало Хардмода (До Механиков)",
    "5. После Механиков (До Плантеры)",
    "6. Пост-Плантера (До Голема)",
    "7. Пост-Голем (До Культиста)",
    "8. Столпы (До Лунного Лорда)",
    "9. Эндгейм (После Лунного Лорда)",
];

fn classify_item_stage_en(en: &str) -> Option<usize> {
    match en {
        // 8: Endgame (Post-Moon Lord)
        "Solar Flare Helmet"
        | "Solar Flare Breastplate"
        | "Solar Flare Leggings"
        | "Vortex Helmet"
        | "Vortex Breastplate"
        | "Vortex Leggings"
        | "Nebula Helmet"
        | "Nebula Breastplate"
        | "Nebula Leggings"
        | "Stardust Helmet"
        | "Stardust Plate"
        | "Stardust Leggings"
        | "Zenith"
        | "Meowmere"
        | "Star Wrath"
        | "Terrarian"
        | "S.D.M.G."
        | "Celebration Mk2"
        | "Last Prism"
        | "Lunar Flare"
        | "Rainbow Crystal Staff"
        | "Lunar Portal Staff"
        | "Celestial Starboard"
        | "Solar Wings"
        | "Vortex Booster"
        | "Nebula Mantle"
        | "Stardust Wings"
        | "Luminite"
        | "Luminite Bar"
        | "Gravity Globe"
        | "Portal Gun"
        | "Suspicious Looking Tentacle"
        | "Possession"
        | "Moon Lord Trophy"
        | "Moon Lord Mask"
        | "Moon Lord Relic"
        | "Treasure Bag (Moon Lord)" => Some(8),

        // 7: Pre-Moon Lord (Post-Cultist / Pillars)
        "Ancient Manipulator"
        | "Daybreak"
        | "Solar Eruption"
        | "Vortex Beater"
        | "Phantasm"
        | "Nebula Blaze"
        | "Nebula Arcanum"
        | "Stardust Dragon Staff"
        | "Stardust Cell Staff"
        | "Constellation"
        | "Solar Fragment"
        | "Vortex Fragment"
        | "Nebula Fragment"
        | "Stardust Fragment"
        | "Lunatic Cultist Trophy"
        | "Lunatic Cultist Mask"
        | "Lunatic Cultist Relic" => Some(7),

        // 6: Pre-Cultist (Post-Golem / Martian / Betsy / EoL / Fishron)
        "Beetle Helmet"
        | "Beetle Scale Mail"
        | "Beetle Shell"
        | "Beetle Leggings"
        | "Valhalla Knight's Helm"
        | "Valhalla Knight's Breastplate"
        | "Valhalla Knight's Greaves"
        | "Red Riding Hood"
        | "Red Riding Dress"
        | "Red Riding Leggings"
        | "Dark Artist's Hat"
        | "Dark Artist's Robes"
        | "Dark Artist's Leggings"
        | "Shinobi Infiltrator's Helmet"
        | "Shinobi Infiltrator's Torso"
        | "Shinobi Infiltrator's Pants"
        | "Picksaw"
        | "Beetle Husk"
        | "Shiny Stone"
        | "Eye of the Golem"
        | "Sun Stone"
        | "Celestial Shell"
        | "Destroyer Emblem"
        | "Possessed Hatchet"
        | "Golem Fist"
        | "Stynger"
        | "Heat Ray"
        | "Staff of Earth"
        | "Influx Waver"
        | "Laser Machinegun"
        | "Xenopopper"
        | "Xeno Staff"
        | "Electrosphere Launcher"
        | "Charged Blaster Cannon"
        | "Cosmic Car Key"
        | "Flying Dragon"
        | "Aerial Bane"
        | "Betsy's Wrath"
        | "Betsy's Wings"
        | "Kaleidoscope"
        | "Terraprisma"
        | "Eventide"
        | "Nightglow"
        | "Starlight"
        | "Stellar Tune"
        | "Soaring Insignia"
        | "Empress Wings"
        | "Tsunami"
        | "Razorblade Typhoon"
        | "Flairon"
        | "Bubble Gun"
        | "Tempest Staff"
        | "Fishron Wings"
        | "Golem Trophy"
        | "Golem Mask"
        | "Golem Relic"
        | "Treasure Bag (Golem)"
        | "Empress of Light Trophy"
        | "Empress of Light Relic"
        | "Treasure Bag (Empress of Light)"
        | "Duke Fishron Trophy"
        | "Duke Fishron Relic"
        | "Treasure Bag (Duke Fishron)" => Some(6),

        // 5: Pre-Golem (Post-Plantera / Dungeon / Moons)
        "Shroomite Headgear"
        | "Shroomite Mask"
        | "Shroomite Helmet"
        | "Shroomite Breastplate"
        | "Shroomite Leggings"
        | "Spectre Hood"
        | "Spectre Mask"
        | "Spectre Robe"
        | "Spectre Pants"
        | "Spooky Helmet"
        | "Spooky Breastplate"
        | "Spooky Leggings"
        | "Tiki Mask"
        | "Tiki Shirt"
        | "Tiki Pants"
        | "Temple Key"
        | "Spore Sac"
        | "Ectoplasm"
        | "Shroomite Bar"
        | "Terra Blade"
        | "The Eye of Cthulhu"
        | "Seedler"
        | "Vampire Knives"
        | "Scourge of the Corruptor"
        | "Paladin's Hammer"
        | "Paladin's Shield"
        | "Frozen Shield"
        | "Hero Shield"
        | "Master Ninja Gear"
        | "Tabi"
        | "Black Belt"
        | "Hoverboard"
        | "Spooky Wings"
        | "Festive Wings"
        | "Mothron Wings"
        | "Spectre Wings"
        | "Steampunk Wings"
        | "Tactical Shotgun"
        | "Sniper Rifle"
        | "Rifle Scope"
        | "Sniper Scope"
        | "Recon Scope"
        | "Venus Magnum"
        | "Grenade Launcher"
        | "Rocket Launcher"
        | "Snowman Cannon"
        | "Chain Gun"
        | "Stake Launcher"
        | "Piranha Gun"
        | "Nail Gun"
        | "Razorpine"
        | "Blizzard Staff"
        | "Inferno Fork"
        | "Shadowbeam Staff"
        | "Magnet Sphere"
        | "Spectre Staff"
        | "Bat Scepter"
        | "Leaf Blower"
        | "Wasp Gun"
        | "Rainbow Gun"
        | "Dark Harvest"
        | "Morning Star"
        | "Desert Tiger Staff"
        | "Raven Staff"
        | "Pygmy Staff"
        | "Staff of the Frost Hydra"
        | "Deadly Sphere Staff"
        | "The Horseman's Blade"
        | "The Axe"
        | "Nettle Burst"
        | "Flower Pow"
        | "Vulgar Display of Flower"
        | "Papyrus Scarab"
        | "Necromantic Scroll"
        | "Hercules Beetle"
        | "Plantera Trophy"
        | "Plantera Mask"
        | "Plantera Relic"
        | "Treasure Bag (Plantera)" => Some(5),

        // 4: Pre-Plantera (Post-Mechs / Hallowed / Chlorophyte)
        "Hallowed Mask"
        | "Hallowed Helmet"
        | "Hallowed Headgear"
        | "Hallowed Hood"
        | "Hallowed Plate Mail"
        | "Hallowed Greaves"
        | "Ancient Hallowed Mask"
        | "Ancient Hallowed Helmet"
        | "Ancient Hallowed Headgear"
        | "Ancient Hallowed Hood"
        | "Ancient Hallowed Plate Mail"
        | "Ancient Hallowed Greaves"
        | "Chlorophyte Mask"
        | "Chlorophyte Helmet"
        | "Chlorophyte Headgear"
        | "Chlorophyte Plate Mail"
        | "Chlorophyte Greaves"
        | "Turtle Helmet"
        | "Turtle Scale Mail"
        | "Turtle Leggings"
        | "Squire's Great Helm"
        | "Squire's Plating"
        | "Squire's Greaves"
        | "Monk's Bushy Brow Bald Cap"
        | "Monk's Shirt"
        | "Monk's Pants"
        | "Huntress's Wig"
        | "Huntress's Jerkin"
        | "Huntress's Pants"
        | "Apprentice's Hat"
        | "Apprentice's Robe"
        | "Apprentice's Trousers"
        | "Pickaxe Axe"
        | "Drax"
        | "Hallowed Bar"
        | "Chlorophyte Bar"
        | "Chlorophyte Ore"
        | "Soul of Sight"
        | "Soul of Might"
        | "Soul of Fright"
        | "True Excalibur"
        | "True Night's Edge"
        | "Excalibur"
        | "Death Sickle"
        | "Light Disc"
        | "Yelets"
        | "Gungnir"
        | "Chlorophyte Partisan"
        | "Chlorophyte Claymore"
        | "Megashark"
        | "Chlorophyte Shotbow"
        | "Hallowed Repeater"
        | "Flamethrower"
        | "Super Star Shooter"
        | "Rainbow Rod"
        | "Magical Harp"
        | "Venom Staff"
        | "Tome of Infinite Wisdom"
        | "Toxic Flask"
        | "Durendal"
        | "Optic Staff"
        | "Avenger Emblem"
        | "Mechanical Glove"
        | "Fire Gauntlet"
        | "Ankh Shield"
        | "Butterfly Wings"
        | "Flame Wings"
        | "Bat Wings"
        | "Bee Wings"
        | "Life Fruit"
        | "Mechanical Wheel Piece"
        | "Mechanical Wagon Piece"
        | "Mechanical Battery Piece"
        | "Mechanical Cart"
        | "Destroyer Trophy"
        | "Spazmatism Trophy"
        | "Retinazer Trophy"
        | "Skeletron Prime Trophy"
        | "Treasure Bag (The Destroyer)"
        | "Treasure Bag (The Twins)"
        | "Treasure Bag (Skeletron Prime)" => Some(4),

        // 3: Early Hardmode (Post-WoF / Pre-Mechs)
        "Cobalt Helmet"
        | "Cobalt Hat"
        | "Cobalt Mask"
        | "Cobalt Breastplate"
        | "Cobalt Leggings"
        | "Palladium Mask"
        | "Palladium Helmet"
        | "Palladium Headgear"
        | "Palladium Breastplate"
        | "Palladium Leggings"
        | "Mythril Hood"
        | "Mythril Helmet"
        | "Mythril Hat"
        | "Mythril Chainmail"
        | "Mythril Greaves"
        | "Orichalcum Mask"
        | "Orichalcum Helmet"
        | "Orichalcum Headgear"
        | "Orichalcum Breastplate"
        | "Orichalcum Leggings"
        | "Adamantite Headgear"
        | "Adamantite Helmet"
        | "Adamantite Mask"
        | "Adamantite Breastplate"
        | "Adamantite Leggings"
        | "Titanium Mask"
        | "Titanium Helmet"
        | "Titanium Headgear"
        | "Titanium Breastplate"
        | "Titanium Leggings"
        | "Frost Helmet"
        | "Frost Breastplate"
        | "Frost Leggings"
        | "Forbidden Mask"
        | "Forbidden Robes"
        | "Forbidden Treads"
        | "Spider Mask"
        | "Spider Breastplate"
        | "Spider Greaves"
        | "Crystal Assassin Hood"
        | "Crystal Assassin Shirt"
        | "Crystal Assassin Pants"
        | "Pwnhammer"
        | "Warrior Emblem"
        | "Ranger Emblem"
        | "Sorcerer Emblem"
        | "Summoner Emblem"
        | "Soul of Light"
        | "Soul of Night"
        | "Soul of Flight"
        | "Pixie Dust"
        | "Crystal Shard"
        | "Cursed Flame"
        | "Ichor"
        | "Shadowflame Knife"
        | "Shadowflame Bow"
        | "Shadowflame Hex Doll"
        | "Daedalus Stormbow"
        | "Onyx Blaster"
        | "Clockwork Assault Rifle"
        | "Uzi"
        | "Dart Rifle"
        | "Dart Pistol"
        | "Amarok"
        | "Hel-Fire"
        | "Bananarang"
        | "Fetid Baghnakhs"
        | "Chain Guillotines"
        | "Drippler Crippler"
        | "Dao of Pow"
        | "Ice Sickle"
        | "Flying Knife"
        | "Bladetongue"
        | "Sky Fracture"
        | "Golden Shower"
        | "Crystal Serpent"
        | "Spirit Flame"
        | "Meteor Staff"
        | "Crystal Storm"
        | "Cursed Flames"
        | "Nimbus Rod"
        | "Firecracker"
        | "Cool Whip"
        | "Blade Staff"
        | "Sanguine Staff"
        | "Spider Staff"
        | "Queen Spider Staff"
        | "Pirate Staff"
        | "Berserker's Glove"
        | "Power Glove"
        | "Magic Quiver"
        | "Molten Quiver"
        | "Stalker's Quiver"
        | "Putrid Scent"
        | "Flesh Knuckles"
        | "Star Veil"
        | "Cross Necklace"
        | "Charm of Myths"
        | "Celestial Emblem"
        | "Mana Cloak"
        | "Magnet Flower"
        | "Arcane Flower"
        | "Yoyo Bag"
        | "Gelatinous Pillion"
        | "Volatile Gelatin"
        | "Angel Wings"
        | "Demon Wings"
        | "Fairy Wings"
        | "Harpy Wings"
        | "Frozen Wings"
        | "Fin Wings"
        | "Leaf Wings"
        | "Jetpack"
        | "Wall of Flesh Trophy"
        | "Wall of Flesh Mask"
        | "Wall of Flesh Relic"
        | "Treasure Bag (Wall of Flesh)"
        | "Queen Slime Trophy"
        | "Treasure Bag (Queen Slime)" => Some(3),

        // 2: Pre-WoF (Post-Skeletron / Dungeon)
        "Necro Helmet"
        | "Ancient Necro Helmet"
        | "Necro Breastplate"
        | "Necro Greaves"
        | "Night's Edge"
        | "Muramasa"
        | "Sunfury"
        | "Dark Lance"
        | "Cascade"
        | "Valor"
        | "Blue Moon"
        | "Phoenix Blaster"
        | "Hellwing Bow"
        | "Water Bolt"
        | "Flamelash"
        | "Flower of Fire"
        | "Book of Skulls"
        | "Aqua Scepter"
        | "Spinal Tap"
        | "Cobalt Shield"
        | "Obsidian Shield"
        | "Bone Glove"
        | "Terraspark Boots"
        | "Shadow Key"
        | "Skeletron Trophy"
        | "Skeletron Mask"
        | "Skeletron Relic"
        | "Treasure Bag (Skeletron)" => Some(2),

        // 1: Pre-Skeletron (Post-Evil Boss / Molten / Meteor / Queen Bee)
        "Molten Helmet"
        | "Molten Breastplate"
        | "Molten Greaves"
        | "Shadow Helmet"
        | "Shadow Scalemail"
        | "Shadow Greaves"
        | "Crimson Helmet"
        | "Crimson Scalemail"
        | "Crimson Greaves"
        | "Meteor Helmet"
        | "Meteor Suit"
        | "Meteor Leggings"
        | "Bee Headgear"
        | "Bee Hat"
        | "Bee Breastplate"
        | "Bee Shirt"
        | "Bee Greaves"
        | "Bee Pants"
        | "Obsidian Outlaw Hat"
        | "Obsidian Longcoat"
        | "Obsidian Pants"
        | "Volcano"
        | "Molten Pickaxe"
        | "Nightmare Pickaxe"
        | "Deathbringer Pickaxe"
        | "Hellstone Bar"
        | "Shadow Scale"
        | "Tissue Sample"
        | "Meteorite Bar"
        | "Space Gun"
        | "Star Cannon"
        | "Molten Fury"
        | "The Bee's Knees"
        | "Bee Keeper"
        | "Bee Gun"
        | "Beenade"
        | "Hive Pack"
        | "Hornet Staff"
        | "Imp Staff"
        | "Demon Scythe"
        | "Worm Scarf"
        | "Brain of Confusion"
        | "Eater of Worlds Trophy"
        | "Brain of Cthulhu Trophy"
        | "Queen Bee Trophy"
        | "Treasure Bag (Eater of Worlds)"
        | "Treasure Bag (Brain of Cthulhu)"
        | "Treasure Bag (Queen Bee)" => Some(1),

        _ => None,
    }
}

fn score_equipped_class(en: &str, slot_kind: &str) -> [f32; 4] {
    // [melee, ranger, mage, summoner]
    let mut s = [0.0f32; 4];
    if en.is_empty() {
        return s;
    }
    if slot_kind == "armor" {
        if en.starts_with("Solar Flare ")
            || en.starts_with("Beetle ")
            || en.starts_with("Turtle ")
            || en.starts_with("Molten ")
            || en.starts_with("Valhalla Knight")
            || en.starts_with("Squire")
            || en.starts_with("Monk")
            || en.starts_with("Shinobi Infiltrator")
            || matches!(
                en,
                "Chlorophyte Mask"
                    | "Hallowed Mask"
                    | "Ancient Hallowed Mask"
                    | "Titanium Mask"
                    | "Adamantite Mask"
                    | "Mythril Helmet"
                    | "Orichalcum Mask"
                    | "Cobalt Helmet"
                    | "Palladium Mask"
            )
        {
            s[0] += 4.0;
        } else if en.starts_with("Vortex ")
            || en.starts_with("Shroomite ")
            || en.starts_with("Necro ")
            || en == "Ancient Necro Helmet"
            || en.starts_with("Fossil ")
            || en.starts_with("Red Riding ")
            || en.starts_with("Huntress")
            || matches!(
                en,
                "Chlorophyte Helmet"
                    | "Hallowed Helmet"
                    | "Ancient Hallowed Helmet"
                    | "Titanium Helmet"
                    | "Adamantite Helmet"
                    | "Mythril Hat"
                    | "Orichalcum Helmet"
                    | "Cobalt Mask"
                    | "Palladium Helmet"
            )
        {
            s[1] += 4.0;
        } else if en.starts_with("Nebula ")
            || en.starts_with("Spectre ")
            || en.starts_with("Jungle ")
            || en.starts_with("Meteor ")
            || en.starts_with("Dark Artist")
            || en.starts_with("Apprentice")
            || matches!(
                en,
                "Wizard Hat"
                    | "Magic Hat"
                    | "Amethyst Robe"
                    | "Topaz Robe"
                    | "Sapphire Robe"
                    | "Emerald Robe"
                    | "Ruby Robe"
                    | "Diamond Robe"
                    | "Amber Robe"
                    | "Mystic Robe"
                    | "Chlorophyte Headgear"
                    | "Hallowed Headgear"
                    | "Ancient Hallowed Headgear"
                    | "Titanium Headgear"
                    | "Adamantite Headgear"
                    | "Mythril Hood"
                    | "Orichalcum Headgear"
                    | "Cobalt Hat"
                    | "Palladium Headgear"
            )
        {
            s[2] += 4.0;
        } else if en.starts_with("Stardust ")
            || en.starts_with("Spooky ")
            || matches!(
                en,
                "Tiki Mask"
                    | "Tiki Shirt"
                    | "Tiki Pants"
                    | "Spider Mask"
                    | "Spider Breastplate"
                    | "Spider Greaves"
                    | "Bee Headgear"
                    | "Bee Hat"
                    | "Bee Breastplate"
                    | "Bee Shirt"
                    | "Bee Greaves"
                    | "Bee Pants"
                    | "Obsidian Outlaw Hat"
                    | "Obsidian Longcoat"
                    | "Obsidian Pants"
                    | "Flinx Fur Coat"
                    | "Hallowed Hood"
                    | "Ancient Hallowed Hood"
            )
        {
            s[3] += 4.0;
        } else if en.starts_with("Frost ") {
            s[0] += 2.0;
            s[1] += 2.0;
        } else if en.starts_with("Forbidden ") {
            s[2] += 2.0;
            s[3] += 2.0;
        }
    } else if slot_kind == "acc" {
        match en {
            "Warrior Emblem" | "Feral Claws" | "Power Glove" | "Mechanical Glove" | "Fire Gauntlet"
            | "Yoyo Bag" | "Yoyo Glove" => s[0] += 3.0,
            "Berserker's Glove" => {
                s[0] += 1.5;
                s[3] += 1.5;
            }
            "Ranger Emblem" | "Magic Quiver" | "Molten Quiver" | "Stalker's Quiver" | "Rifle Scope"
            | "Sniper Scope" | "Recon Scope" => s[1] += 3.0,
            "Sorcerer Emblem" | "Mana Flower" | "Magnet Flower" | "Arcane Flower" | "Mana Cloak"
            | "Celestial Emblem" | "Celestial Cuffs" | "Magic Cuffs" | "Nature's Gift"
            | "Band of Starpower" => s[2] += 3.0,
            "Summoner Emblem" | "Pygmy Necklace" | "Papyrus Scarab" | "Necromantic Scroll"
            | "Hercules Beetle" | "Apprentice's Scarf" | "Squire's Shield" | "Huntress's Buckler"
            | "Monk's Belt" => s[3] += 3.0,
            _ => {}
        }
    } else if slot_kind == "hotbar" {
        let low = en.to_lowercase();
        // Exclude utility tools so pickaxes/axes/hammers don't skew class score
        if low.contains("pickaxe")
            || low.contains("hamaxe")
            || low.contains("chainsaw")
            || low.contains("drill")
            || low.contains("torch")
            || low.contains("potion")
            || low.contains("mirror")
            || low.contains("phone")
            || low.contains("rod of discord")
            || low.contains("rod of harmony")
        {
            return s;
        }
        // Summoner weapons (whips & minion/sentry staves)
        if matches!(
            en,
            "Kaleidoscope"
                | "Dark Harvest"
                | "Morning Star"
                | "Durendal"
                | "Firecracker"
                | "Cool Whip"
                | "Spinal Tap"
                | "Snapthorn"
                | "Leather Whip"
                | "Terraprisma"
                | "Xeno Staff"
                | "Stardust Dragon Staff"
                | "Stardust Cell Staff"
                | "Desert Tiger Staff"
                | "Raven Staff"
                | "Pygmy Staff"
                | "Deadly Sphere Staff"
                | "Tempest Staff"
                | "Optic Staff"
                | "Blade Staff"
                | "Sanguine Staff"
                | "Spider Staff"
                | "Queen Spider Staff"
                | "Pirate Staff"
                | "Imp Staff"
                | "Hornet Staff"
                | "Flinx Staff"
                | "Finch Staff"
                | "Slime Staff"
                | "Vampire Frog Staff"
                | "Abigail's Flower"
                | "Rainbow Crystal Staff"
                | "Lunar Portal Staff"
                | "Staff of the Frost Hydra"
                | "Houndius Shootius"
                | "Constellation"
                | "Possession"
                | "Vulgar Display of Flower"
        ) || low.contains("whip")
            || low.contains("ballista")
            || low.contains("lightning aura")
            || low.contains("explosive trap")
            || low.contains("flameburst")
        {
            s[3] += 1.6;
        } else if matches!(
            en,
            "Zenith"
                | "Meowmere"
                | "Star Wrath"
                | "Terrarian"
                | "Daybreak"
                | "Solar Eruption"
                | "Terra Blade"
                | "Influx Waver"
                | "Flairon"
                | "Flying Dragon"
                | "Starlight"
                | "True Excalibur"
                | "True Night's Edge"
                | "Night's Edge"
                | "Excalibur"
                | "Seedler"
                | "Vampire Knives"
                | "Scourge of the Corruptor"
                | "Paladin's Hammer"
                | "The Eye of Cthulhu"
                | "The Horseman's Blade"
                | "Death Sickle"
                | "Ice Sickle"
                | "Shadowflame Knife"
                | "Amarok"
                | "Hel-Fire"
                | "Yelets"
                | "Cascade"
                | "Bananarang"
                | "Fetid Baghnakhs"
                | "Chain Guillotines"
                | "Drippler Crippler"
                | "Dao of Pow"
                | "Sunfury"
                | "Volcano"
                | "Muramasa"
                | "Starfury"
                | "Enchanted Sword"
                | "Bee Keeper"
                | "Possessed Hatchet"
                | "Golem Fist"
                | "North Pole"
        ) || low.ends_with(" sword")
            || low.ends_with(" blade")
            || low.ends_with(" spear")
            || low.ends_with(" lance")
            || low.ends_with(" boomerang")
            || low.ends_with(" flail")
        {
            s[0] += 1.5;
        } else if matches!(
            en,
            "S.D.M.G."
                | "Celebration Mk2"
                | "Vortex Beater"
                | "Phantasm"
                | "Tsunami"
                | "Eventide"
                | "Aerial Bane"
                | "Chain Gun"
                | "Snowman Cannon"
                | "Tactical Shotgun"
                | "Sniper Rifle"
                | "Venus Magnum"
                | "Xenopopper"
                | "Electrosphere Launcher"
                | "Pulse Bow"
                | "Stake Launcher"
                | "Piranha Gun"
                | "Nail Gun"
                | "Megashark"
                | "Minishark"
                | "Chlorophyte Shotbow"
                | "Flamethrower"
                | "Super Star Shooter"
                | "Star Cannon"
                | "Daedalus Stormbow"
                | "Onyx Blaster"
                | "Clockwork Assault Rifle"
                | "Uzi"
                | "Dart Rifle"
                | "Dart Pistol"
                | "Phoenix Blaster"
                | "Hellwing Bow"
                | "Molten Fury"
                | "The Bee's Knees"
                | "Boomstick"
                | "Musket"
                | "The Undertaker"
                | "Quad-Barrel Shotgun"
                | "Toxikarp"
        ) || low.ends_with(" bow")
            || low.ends_with(" repeater")
            || low.ends_with(" rifle")
            || low.ends_with(" pistol")
            || low.ends_with(" shotgun")
            || low.ends_with(" launcher")
            || low.ends_with(" gun")
        {
            s[1] += 1.5;
        } else if matches!(
            en,
            "Last Prism"
                | "Lunar Flare"
                | "Nebula Blaze"
                | "Nebula Arcanum"
                | "Razorblade Typhoon"
                | "Nightglow"
                | "Betsy's Wrath"
                | "Laser Machinegun"
                | "Stellar Tune"
                | "Charged Blaster Cannon"
                | "Razorpine"
                | "Blizzard Staff"
                | "Inferno Fork"
                | "Shadowbeam Staff"
                | "Magnet Sphere"
                | "Spectre Staff"
                | "Bat Scepter"
                | "Leaf Blower"
                | "Wasp Gun"
                | "Rainbow Gun"
                | "Bubble Gun"
                | "Rainbow Rod"
                | "Magical Harp"
                | "Venom Staff"
                | "Tome of Infinite Wisdom"
                | "Toxic Flask"
                | "Sky Fracture"
                | "Golden Shower"
                | "Crystal Serpent"
                | "Spirit Flame"
                | "Meteor Staff"
                | "Crystal Storm"
                | "Cursed Flames"
                | "Nimbus Rod"
                | "Shadowflame Hex Doll"
                | "Demon Scythe"
                | "Water Bolt"
                | "Flamelash"
                | "Flower of Fire"
                | "Book of Skulls"
                | "Aqua Scepter"
                | "Space Gun"
                | "Bee Gun"
                | "Gray Zapinator"
                | "Orange Zapinator"
                | "Vilethorn"
                | "Crimson Rod"
        ) || low.ends_with(" staff")
            || low.ends_with(" wand")
            || low.ends_with(" scepter")
        {
            s[2] += 1.5;
        }
    }
    s
}

pub fn analyze_player_progression(p_meta: &Value) -> Value {
    if p_meta.is_null() {
        return json!({
            "stageIdx": 0,
            "stageId": STAGE_IDS[0],
            "stageLabel": STAGE_LABELS[0],
            "evidence": [],
            "classId": Value::Null,
            "classLabel": Value::Null,
            "classConfidence": 0,
            "classEvidence": [],
            "equippedIds": [],
        });
    }

    let mut max_stage = 0usize;
    let mut stage_hits: Vec<(usize, bool, String)> = Vec::new(); // (stage, is_equipped, ru_label)
    let mut seen_ev: HashSet<String> = HashSet::new();

    let life_max = p_meta["statLifeMax"].as_i64().unwrap_or(0) as i32;
    let extra_acc = p_meta["upgrades"]["extraAccessory"].as_bool().unwrap_or(false);

    if life_max >= 405 {
        max_stage = max_stage.max(4);
        stage_hits.push((4, true, format!("{} HP (Фрукты жизни)", life_max)));
    }
    if extra_acc {
        max_stage = max_stage.max(3);
        stage_hits.push((3, true, "Демоническое сердце".to_string()));
    }

    let mut equipped_ids: Vec<i32> = Vec::new();
    let mut eq_id_set: HashSet<i32> = HashSet::new();
    let mut class_scores = [0.0f32; 4];
    let mut class_ev: [Vec<String>; 4] = [Vec::new(), Vec::new(), Vec::new(), Vec::new()];

    let eq = &p_meta["equipped"];
    for (slot_key, slot_kind) in [
        ("armor", "armor"),
        ("accessories", "acc"),
        ("hotbar", "hotbar"),
        ("misc", "misc"),
    ] {
        if let Some(arr) = eq[slot_key].as_array() {
            for item in arr {
                let iid = item["id"].as_i64().unwrap_or(0) as i32;
                if iid <= 0 {
                    continue;
                }
                if eq_id_set.insert(iid) {
                    equipped_ids.push(iid);
                }
                let entry = SEARCH_ENGINE.get_by_id(iid);
                let en = item["en"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| entry.map(|e| e.en.as_str()))
                    .unwrap_or("");
                let ru = item["name"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| entry.map(|e| e.ru.as_str()))
                    .unwrap_or(en);

                if let Some(st) = classify_item_stage_en(en) {
                    if st > max_stage {
                        max_stage = st;
                    }
                    if seen_ev.insert(ru.to_string()) {
                        stage_hits.push((st, true, ru.to_string()));
                    }
                }

                if slot_kind != "misc" {
                    let delta = score_equipped_class(en, slot_kind);
                    for ci in 0..4 {
                        if delta[ci] > 0.0 {
                            class_scores[ci] += delta[ci];
                            if !ru.is_empty() && !class_ev[ci].iter().any(|x| x == ru) && class_ev[ci].len() < 4 {
                                class_ev[ci].push(ru.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    // Scan remaining player inventory & banks (itemTotals) for progression items
    if let Some(obj) = p_meta["itemTotals"].as_object() {
        for (k, v) in obj {
            let cnt = v.as_i64().unwrap_or(0);
            if cnt <= 0 {
                continue;
            }
            let Ok(iid) = k.parse::<i32>() else { continue };
            if eq_id_set.contains(&iid) {
                continue;
            }
            if let Some(ent) = SEARCH_ENGINE.get_by_id(iid) {
                if let Some(st) = classify_item_stage_en(&ent.en) {
                    if st > max_stage {
                        max_stage = st;
                    }
                    let ru = if !ent.ru.is_empty() { &ent.ru } else { &ent.en };
                    if seen_ev.insert(ru.to_string()) {
                        stage_hits.push((st, false, ru.to_string()));
                    }
                }
            }
        }
    }

    // Prioritize evidence from the detected max_stage (and equipped items first)
    stage_hits.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    let evidence: Vec<String> = stage_hits
        .into_iter()
        .filter(|(st, _, _)| *st == max_stage || *st + 1 == max_stage)
        .take(4)
        .map(|(_, _, lbl)| lbl)
        .collect();

    const CLASS_IDS: [&str; 4] = ["melee", "ranger", "mage", "summoner"];
    const CLASS_LABELS: [&str; 4] = ["Воин", "Стрелок", "Маг", "Призыватель"];
    let mut best_ci = 0usize;
    for ci in 1..4 {
        if class_scores[ci] > class_scores[best_ci] {
            best_ci = ci;
        }
    }
    let best_score = class_scores[best_ci];
    let (class_id, class_label, class_evidence) = if best_score >= 3.0 {
        (
            json!(CLASS_IDS[best_ci]),
            json!(CLASS_LABELS[best_ci]),
            json!(class_ev[best_ci]),
        )
    } else {
        (Value::Null, Value::Null, json!([]))
    };

    json!({
        "stageIdx": max_stage,
        "stageId": STAGE_IDS[max_stage],
        "stageLabel": STAGE_LABELS[max_stage],
        "evidence": evidence,
        "classId": class_id,
        "classLabel": class_label,
        "classConfidence": (best_score * 10.0).round() as i32,
        "classEvidence": class_evidence,
        "equippedIds": equipped_ids,
    })
}
