use aes::Aes128;
use cbc::cipher::{block_padding::NoPadding, BlockDecryptMut, KeyIvInit};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::search_engine::SEARCH_ENGINE;
use crate::terraria_save::{
    canonical_string, discover_world_files, file_mtime_sec, get_documents_dir, get_steam_dir, BinReader,
};

type Aes128CbcDec = cbc::Decryptor<Aes128>;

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
    let mut r = BinReader::new(&dec);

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

    if version >= 38 {
        if version >= 124 {
            for _ in 0..20 {
                let net_id = r.read_i32()?;
                let _prefix = r.read_byte()?;
                if version >= 322 { let _ = r.read_bool()?; }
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
            for _ in 0..58 {
                let net_id = r.read_i32()?;
                let stack = r.read_i32()?;
                let _prefix = r.read_byte()?;
                if version >= 114 { let _ = r.read_bool()?; }
                if net_id > 0 && stack > 0 {
                    storages[1].1.push((net_id, stack));
                }
            }
        }
        if version >= 117 {
            for i in 0..5 {
                if version < 136 && i == 1 {
                    continue;
                }
                let net_id = r.read_i32()?;
                let _prefix = r.read_byte()?;
                let _misc_dye = r.read_i32()?;
                let _ = r.read_byte()?;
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

    Ok(json!({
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
        "totalUniqueItems": item_totals.len(),
    }))
}

pub fn parse_map_header(path: &Path) -> Option<Value> {
    if !path.is_file() {
        return None;
    }
    let meta = fs::metadata(path).ok()?;
    let mtime = file_mtime_sec(path);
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

    Some(json!({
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
    }))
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
