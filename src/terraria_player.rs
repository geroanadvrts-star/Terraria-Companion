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

pub fn parse_player_file(path: &Path) -> Result<Value, String> {
    if !path.is_file() {
        return Err(format!("Файл персонажа не найден: {}", path.display()));
    }
    let raw = fs::read(path).map_err(|e| format!("Ошибка чтения .plr: {}", e))?;
    let dec = decrypt_plr(&raw)?;
    let (val, _) = parse_player_bytes(&dec, path)?;
    Ok(val)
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

pub fn edit_player_file(path: &Path, backup_dir: &Path, req: &Value) -> Result<(Value, String), String> {
    if !path.is_file() {
        return Err(format!("Файл персонажа не найден: {}", path.display()));
    }
    let raw = fs::read(path).map_err(|e| format!("Ошибка чтения .plr: {}", e))?;
    let mut dec = decrypt_plr(&raw)?;
    let (_, layout) = parse_player_bytes(&dec, path)?;
    if layout.inv_slots.len() < 58 {
        return Err("Слишком старый формат .plr для редактирования инвентаря".to_string());
    }

    let action = req["action"].as_str().unwrap_or("");
    let message: String;

    match action {
        "dup" => {
            let slot_idx = req["slot"].as_u64().ok_or("Не указан слот инвентаря")? as usize;
            let slot = layout.inv_slots.get(slot_idx).ok_or("Некорректный индекс слота")?;
            if slot.id <= 0 || slot.stack <= 0 {
                return Err("Выбранный слот пуст".to_string());
            }
            let item_name = SEARCH_ENGINE.get_item_name_ru(slot.id);
            let is_low_coin = (71..=73).contains(&slot.id);
            let mode = req["mode"].as_str().unwrap_or("double");
            match mode {
                "double" => {
                    let next_stack = (slot.stack.saturating_mul(2)).clamp(1, 9999);
                    if is_low_coin && next_stack >= 100 {
                        write_slot(&mut dec, slot, 74, 999, 0)?;
                        message = format!("«{}» имеет лимит 99 — заменено на 999 Платиновых монет!", item_name);
                    } else {
                        let cap = if slot.id == 74 { 999 } else { 9999 };
                        let final_st = next_stack.min(cap);
                        write_slot(&mut dec, slot, slot.id, final_st, slot.prefix)?;
                        message = format!("«{}»: количество увеличено до x{}", item_name, final_st);
                    }
                }
                "max" => {
                    if is_low_coin {
                        write_slot(&mut dec, slot, 74, 999, 0)?;
                        message = format!("«{}» имеет лимит 99 — выдано 999 Платиновых монет в этот слот!", item_name);
                    } else if slot.id == 74 {
                        write_slot(&mut dec, slot, 74, 999, 0)?;
                        message = "Платиновые монеты: выставлен безопасный максимум x999".to_string();
                    } else {
                        write_slot(&mut dec, slot, slot.id, 9999, slot.prefix)?;
                        message = format!("«{}»: выставлен полный стак x9999", item_name);
                    }
                }
                "set" => {
                    let cap = if is_low_coin { 99 } else if slot.id == 74 { 999 } else { 9999 };
                    let target = req["stack"].as_i64().unwrap_or(slot.stack as i64).clamp(1, cap) as i32;
                    write_slot(&mut dec, slot, slot.id, target, slot.prefix)?;
                    message = format!("«{}»: выставлено x{}", item_name, target);
                }
                "clone" => {
                    let empty = layout.inv_slots[0..50]
                        .iter()
                        .find(|s| s.id <= 0 || s.stack <= 0)
                        .ok_or("В инвентаре нет свободного слота для клонирования (освободите хотя бы 1 ячейку)")?;
                    write_slot(&mut dec, empty, slot.id, slot.stack, slot.prefix)?;
                    message = format!("«{}» клонирован в слот #{}", item_name, empty.index + 1);
                }
                _ => return Err("Неизвестный режим дюпа".to_string()),
            }
        }
        "clear_slot" => {
            let slot_idx = req["slot"].as_u64().ok_or("Не указан слот")? as usize;
            let slot = layout.inv_slots.get(slot_idx).ok_or("Некорректный индекс слота")?;
            write_slot(&mut dec, slot, 0, 0, 0)?;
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
            if let Some(existing) = layout.inv_slots[0..54].iter().find(|s| s.id == 74 && s.stack > 0 && s.stack < 9999) {
                let next = (existing.stack.saturating_add(add_amount)).min(9999);
                write_slot(&mut dec, existing, 74, next, 0)?;
                message = format!("Платиновые монеты пополнены до x{}", next);
            } else {
                let target_slot = layout.inv_slots[50..54]
                    .iter()
                    .find(|s| s.id <= 0 || s.stack <= 0)
                    .or_else(|| layout.inv_slots[0..50].iter().find(|s| s.id <= 0 || s.stack <= 0))
                    .ok_or("Нет свободного слота под Платиновые монеты")?;
                write_slot(&mut dec, target_slot, 74, add_amount, 0)?;
                message = format!("Выдано {} Платиновых монет (слот #{})", add_amount, target_slot.index + 1);
            }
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

    // Write verified encrypted bytes to .plr
    fs::write(path, &enc).map_err(|e| format!("Ошибка записи .plr: {}", e))?;

    // Re-parse from disk to get exact new mtime
    let fresh = parse_player_file(path).unwrap_or(parsed_after);
    Ok((fresh, message))
}

pub fn is_plr_edit_already_present(parsed: &Value, req: &Value) -> bool {
    let action = req["action"].as_str().unwrap_or("");
    let slots = parsed["inventorySlots"].as_array();
    match action {
        "platinum" => {
            let amt = req["amount"].as_i64().unwrap_or(999).clamp(1, 999);
            slots
                .map(|arr| {
                    arr.iter().any(|s| {
                        s["id"].as_i64() == Some(74) && s["stack"].as_i64().unwrap_or(0) >= amt
                    })
                })
                .unwrap_or(false)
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
            slots
                .map(|arr| {
                    arr.iter().any(|s| {
                        s["id"].as_i64() == Some(iid)
                            && (pref == 0 || s["prefix"].as_i64() == Some(pref))
                            && s["stack"].as_i64().unwrap_or(0) > 0
                    })
                })
                .unwrap_or(false)
        }
        "dup" => {
            let slot_idx = req["slot"].as_u64().unwrap_or(999) as usize;
            let mode = req["mode"].as_str().unwrap_or("double");
            if let Some(s) = slots.and_then(|arr| arr.get(slot_idx)) {
                let st = s["stack"].as_i64().unwrap_or(0);
                let id = s["id"].as_i64().unwrap_or(0);
                match mode {
                    "max" => st >= 999 || (id == 74 && st >= 999),
                    _ => false,
                }
            } else {
                false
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
    let raw = fs::read(&bpath).map_err(|e| format!("Не удалось прочитать бэкап: {}", e))?;
    // Verify backup is a valid .plr before restoring
    let dec = decrypt_plr(&raw)?;
    let _ = parse_player_bytes(&dec, &orig)?;
    fs::write(&orig, &raw).map_err(|e| format!("Ошибка восстановления .plr: {}", e))?;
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
                if exe == "terraria.exe" || exe == "terrariaserver.exe" {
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
