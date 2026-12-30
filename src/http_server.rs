use axum::{
    extract::{Path as AxumPath, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use chrono::Local;
use rust_embed::RustEmbed;
use serde_json::{json, Value};
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::fs;
use std::hash::{Hash, Hasher};
use std::net::{SocketAddr, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::net::TcpListener;

use crate::live_server::LiveServerManager;
use crate::search_engine::{normalize_text, SEARCH_ENGINE};
use crate::state_store::StateStore;
use crate::terraria_player::{
    analyze_player_progression, detect_active_session, discover_player_files, edit_player_file,
    get_last_plr_backup_info, is_plr_edit_already_present, is_terraria_running, parse_player_file,
    restore_last_plr_backup,
};
use crate::terraria_save::{
    canonical_string, compute_auto_craft_matches, discover_world_files, file_mtime_sec, parse_world_chests,
    parse_world_file, parse_world_npcs, scan_world_file,
};
use crate::wiki_client::WikiClient;

#[derive(RustEmbed)]
#[folder = "web/"]
struct WebAssets;

fn now_sec() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn get_lan_ips() -> Vec<String> {
    let mut ips = Vec::new();
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(local) = sock.local_addr() {
                let ip = local.ip().to_string();
                if !ip.starts_with("127.") {
                    ips.push(ip);
                }
            }
        }
    }
    ips
}

#[derive(Clone)]
struct PendingPlrEdit {
    path: String,
    payload: Value,
    label: String,
    created_at: i64,
    reapplied_count: u32,
}

fn hash_file_bytes(path: &Path) -> Option<u64> {
    for i in 0..3 {
        if let Ok(bytes) = fs::read(path) {
            if !bytes.is_empty() {
                let mut h = DefaultHasher::new();
                bytes.hash(&mut h);
                return Some(h.finish());
            }
        }
        if i < 2 {
            std::thread::sleep(Duration::from_millis(45));
        }
    }
    None
}

pub struct AppServerState {
    pub data_dir: PathBuf,
    pub port: u16,
    pub state_store: Arc<StateStore>,
    pub wiki_client: Arc<WikiClient>,
    pub live_server: Arc<LiveServerManager>,
    session_cache: Mutex<Option<(Instant, Value)>>,
    owned_cache: Mutex<Option<(String, Value)>>,
    pending_plr_edits: Mutex<Vec<PendingPlrEdit>>,
    pending_plr_hash: Mutex<Option<(String, u64)>>,
    pending_plr_wake: (Mutex<bool>, Condvar),
    world_scan_cache: Mutex<Option<(String, Value, Vec<u8>)>>,
    update_check_cache: Mutex<Option<(Instant, Value)>>,
}

impl AppServerState {
    pub fn new(data_dir: PathBuf, port: u16) -> Arc<Self> {
        let _ = fs::create_dir_all(&data_dir);
        let state_store = Arc::new(StateStore::new(&data_dir));
        let wiki_client = Arc::new(WikiClient::new(&data_dir));

        let ss_boss = Arc::clone(&state_store);
        let ss_ev = Arc::clone(&state_store);
        let ss_save = Arc::clone(&state_store);

        let live_server = Arc::new(LiveServerManager::new(
            Arc::new(move |bid, lbl, wid| {
                ss_boss.mark_live_defeat(Some(bid), None, lbl, wid);
            }),
            Arc::new(move |eid, lbl, wid| {
                ss_ev.mark_live_defeat(None, Some(eid), lbl, wid);
            }),
            Arc::new(move |wid| {
                let st = ss_save.get_state();
                let target_wid = wid
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| st["activeWorldId"].as_str().unwrap_or("default-world").to_string());
                if let Some(sp) = st["worlds"][&target_wid]["linkedSavePath"].as_str() {
                    if let Ok(parsed) = parse_world_file(Path::new(sp)) {
                        ss_save.apply_world_sync(&parsed, Some(&target_wid), false, true);
                    }
                }
            }),
        ));

        if let Some(tsp) = state_store.get_state()["tshockPath"].as_str() {
            live_server.set_tshock_path(Some(tsp.to_string()));
        }

        Arc::new(Self {
            data_dir,
            port,
            state_store,
            wiki_client,
            live_server,
            session_cache: Mutex::new(None),
            owned_cache: Mutex::new(None),
            pending_plr_edits: Mutex::new(Vec::new()),
            pending_plr_hash: Mutex::new(None),
            pending_plr_wake: (Mutex::new(false), Condvar::new()),
            world_scan_cache: Mutex::new(None),
            update_check_cache: Mutex::new(None),
        })
    }

    pub fn invalidate_save_caches(&self) {
        *self.owned_cache.lock().unwrap() = None;
        *self.world_scan_cache.lock().unwrap() = None;
        *self.session_cache.lock().unwrap() = None;
    }

    pub fn get_active_session(&self, force: bool) -> Value {
        if !force {
            if let Some((ts, ref val)) = *self.session_cache.lock().unwrap() {
                if ts.elapsed() < Duration::from_secs(6) {
                    return val.clone();
                }
            }
        }
        let st = self.state_store.get_state();
        let linked_plr = st["linkedPlayerPath"].as_str();
        let mut sess = detect_active_session(linked_plr);
        sess["autoDetectWorld"] = json!(st["autoDetectWorld"].as_bool().unwrap_or(true));
        *self.session_cache.lock().unwrap() = Some((Instant::now(), sess.clone()));
        sess
    }

    pub fn get_owned_summary(&self) -> Value {
        let st = self.state_store.get_state();
        let p_meta = &st["playerMeta"];
        let active_wid = st["activeWorldId"].as_str().unwrap_or("default-world");
        let active_w = &st["worlds"][active_wid];
        let save_path = active_w["linkedSavePath"].as_str();

        let p_key = format!(
            "{}:{}",
            p_meta["path"].as_str().unwrap_or(""),
            p_meta["fileMtime"].as_i64().unwrap_or(0)
        );
        let w_mtime = save_path.map(|sp| file_mtime_sec(Path::new(sp))).unwrap_or(0);
        let cache_key = format!("{}|{}:{}", p_key, save_path.unwrap_or(""), w_mtime);

        if let Some((ref ck, ref cached)) = *self.owned_cache.lock().unwrap() {
            if ck == &cache_key {
                return cached.clone();
            }
        }

        let mut totals_by_id: HashMap<i32, i32> = HashMap::new();
        let mut locs_by_id: HashMap<i32, Vec<String>> = HashMap::new();

        let mut player_info = json!({
            "linked": false,
            "name": Value::Null,
            "statLifeMax": 0,
            "statManaMax": 0,
            "anglerQuests": 0,
        });

        if !p_meta.is_null() {
            let progression = analyze_player_progression(p_meta);
            let eq_ids = progression["equippedIds"].clone();
            player_info = json!({
                "linked": true,
                "name": p_meta["name"],
                "statLifeMax": p_meta["statLifeMax"].as_i64().unwrap_or(0),
                "statManaMax": p_meta["statManaMax"].as_i64().unwrap_or(0),
                "anglerQuests": p_meta["anglerQuests"].as_i64().unwrap_or(0),
                "progression": progression,
                "equippedIds": eq_ids,
            });
            if let Some(obj) = p_meta["itemTotals"].as_object() {
                for (k, v) in obj {
                    if let Ok(iid) = k.parse::<i32>() {
                        let cnt = v.as_i64().unwrap_or(0) as i32;
                        if cnt > 0 {
                            *totals_by_id.entry(iid).or_insert(0) += cnt;
                        }
                    }
                }
            }
            if let Some(obj) = p_meta["itemLocations"].as_object() {
                for (k, v) in obj {
                    if let Ok(iid) = k.parse::<i32>() {
                        let entry = locs_by_id.entry(iid).or_default();
                        if let Some(arr) = v.as_array() {
                            for loc in arr.iter().filter_map(|x| x.as_str()) {
                                if !entry.iter().any(|x| x == loc) && entry.len() < 4 {
                                    entry.push(loc.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }

        let mut world_info = json!({"linked": false, "title": Value::Null, "namedChestsCount": 0});
        if let Some(sp) = save_path {
            if let Ok(ch_data) = parse_world_chests(Path::new(sp)) {
                let mut named_count = 0usize;
                for ch in &ch_data.chests {
                    if ch.name.is_empty() {
                        continue;
                    }
                    named_count += 1;
                    let lbl = format!("Сундук «{}»", ch.name);
                    for it in &ch.items {
                        if it.id <= 0 || it.count <= 0 {
                            continue;
                        }
                        *totals_by_id.entry(it.id).or_insert(0) += it.count;
                        let entry = locs_by_id.entry(it.id).or_default();
                        if !entry.contains(&lbl) && entry.len() < 4 {
                            entry.push(lbl.clone());
                        }
                    }
                }
                world_info = json!({
                    "linked": true,
                    "title": ch_data.world_title,
                    "namedChestsCount": named_count,
                });
            }
        }

        let mut by_id = serde_json::Map::new();
        let mut by_name: HashMap<String, Value> = HashMap::new();

        for (iid, cnt) in &totals_by_id {
            if *cnt <= 0 {
                continue;
            }
            by_id.insert(iid.to_string(), json!(cnt));
            let ent = SEARCH_ENGINE.get_by_id(*iid);
            let ru_name = ent.map(|e| e.ru.as_str()).unwrap_or("");
            let en_name = ent.map(|e| e.en.as_str()).unwrap_or("");
            let locs = locs_by_id.get(iid).cloned().unwrap_or_default();
            let entry = json!({
                "count": cnt,
                "id": iid,
                "name": if !ru_name.is_empty() { ru_name } else { en_name },
                "locations": locs,
            });
            if !ru_name.is_empty() {
                let nk = normalize_text(ru_name);
                let replace = by_name
                    .get(&nk)
                    .and_then(|v| v["count"].as_i64())
                    .map(|c| (*cnt as i64) > c)
                    .unwrap_or(true);
                if replace {
                    by_name.insert(nk.clone(), entry.clone());
                }
                if nk.contains("кримтан") {
                    by_name.entry(nk.replace("кримтан", "багротан")).or_insert_with(|| entry.clone());
                }
            }
            if !en_name.is_empty() {
                let ek = normalize_text(en_name);
                by_name.entry(ek).or_insert(entry);
            }
        }

        let res = json!({
            "player": player_info,
            "world": world_info,
            "byId": by_id,
            "byName": by_name,
            "uniqueCount": totals_by_id.len(),
            "updatedAt": now_sec(),
        });
        *self.owned_cache.lock().unwrap() = Some((cache_key, res.clone()));
        res
    }

    fn backups_dir(&self) -> PathBuf {
        let bdir = self.data_dir.join("backups");
        let _ = fs::create_dir_all(&bdir);
        bdir
    }

    pub fn list_backups(&self) -> Value {
        let bdir = self.backups_dir();
        let mut entries: Vec<PathBuf> = fs::read_dir(&bdir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        entries.sort_by(|a, b| b.file_name().cmp(&a.file_name()));

        let mut items = Vec::new();
        for sub in entries {
            let meta_file = sub.join("meta.json");
            let meta: Value = fs::read_to_string(&meta_file)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_else(|| json!({}));

            let mut files = Vec::new();
            let mut total_size = 0u64;
            if let Ok(rd) = fs::read_dir(&sub) {
                let mut fpaths: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.is_file()).collect();
                fpaths.sort();
                for fp in fpaths {
                    let fname = fp.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                    if fname == "meta.json" {
                        continue;
                    }
                    let sz = fs::metadata(&fp).map(|m| m.len()).unwrap_or(0);
                    total_size += sz;
                    let ext = fp.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
                    let kind = if ext == "wld" {
                        "world"
                    } else if ext == "plr" {
                        "player"
                    } else {
                        "file"
                    };
                    files.push(json!({"name": fname, "kind": kind, "size": sz}));
                }
            }
            if files.is_empty() {
                continue;
            }
            items.push(json!({
                "id": sub.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
                "createdAt": meta["createdAt"].as_i64().unwrap_or_else(|| file_mtime_sec(&sub)),
                "label": meta["label"].as_str().unwrap_or(""),
                "worldName": meta["worldName"],
                "playerName": meta["playerName"],
                "files": files,
                "totalSize": total_size,
            }));
            if items.len() >= 30 {
                break;
            }
        }
        json!({
            "backupsDir": canonical_string(&bdir),
            "backups": items,
        })
    }

    pub fn create_backup(&self, label: &str) -> Result<Value, String> {
        let st = self.state_store.get_state();
        let active_wid = st["activeWorldId"].as_str().unwrap_or("default-world");
        let active_w = &st["worlds"][active_wid];

        let mut to_copy: Vec<(PathBuf, &'static str)> = Vec::new();
        if let Some(wp) = active_w["linkedSavePath"].as_str() {
            let p = PathBuf::from(wp);
            if p.is_file() {
                to_copy.push((p, "world"));
            }
        }
        if let Some(pp) = st["linkedPlayerPath"].as_str() {
            let p = PathBuf::from(pp);
            if p.is_file() {
                to_copy.push((p, "player"));
            }
        }
        if to_copy.is_empty() {
            return Err("Нет привязанных файлов мира (.wld) или персонажа (.plr) для бэкапа".to_string());
        }

        let bdir = self.backups_dir();
        let stamp = Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
        let mut dest = bdir.join(&stamp);
        let mut suffix = 1u32;
        while dest.exists() {
            dest = bdir.join(format!("{}_{}", stamp, suffix));
            suffix += 1;
        }
        fs::create_dir_all(&dest).map_err(|e| format!("Не удалось создать папку бэкапа: {}", e))?;

        let mut copied_files = Vec::new();
        let mut total_size = 0u64;
        for (src, kind) in to_copy {
            let fname = src.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            let target = dest.join(&fname);
            fs::copy(&src, &target).map_err(|e| format!("Ошибка копирования {}: {}", fname, e))?;
            let sz = fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
            total_size += sz;
            copied_files.push(json!({"name": fname, "kind": kind, "size": sz}));
        }

        let clean_label: String = label.trim().chars().take(80).collect();
        let meta = json!({
            "id": dest.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
            "createdAt": now_sec(),
            "label": clean_label,
            "worldName": active_w["gameMeta"]["title"].as_str().or_else(|| active_w["name"].as_str()),
            "playerName": st["playerMeta"]["name"],
            "files": copied_files,
            "totalSize": total_size,
        });
        let _ = fs::write(
            dest.join("meta.json"),
            serde_json::to_string_pretty(&meta).unwrap_or_default(),
        );
        let mut listing = self.list_backups();
        listing["ok"] = json!(true);
        listing["backup"] = meta;
        Ok(listing)
    }

    pub fn open_backups_folder(&self) -> Value {
        let bdir = self.backups_dir();
        let cstr = canonical_string(&bdir);
        #[cfg(target_os = "windows")]
        {
            let _ = std::process::Command::new("explorer").arg(&cstr).spawn();
        }
        json!({"ok": true, "backupsDir": cstr})
    }

    pub fn spawn_background_watcher(self: &Arc<Self>) {
        // Zero-CPU idle watcher (Condvar) + 100ms instant-response active watcher when edits are queued!
        let app_reapply = Arc::clone(self);
        std::thread::spawn(move || {
            loop {
                let now = now_sec();
                let maybe_target: Option<(String, u64)> = {
                    let mut q = app_reapply.pending_plr_edits.lock().unwrap();
                    q.retain(|e| now - e.created_at <= 300);
                    if q.is_empty() {
                        *app_reapply.pending_plr_hash.lock().unwrap() = None;
                        None
                    } else {
                        app_reapply.pending_plr_hash.lock().unwrap().clone()
                    }
                };
                let Some((plr_path, expected_hash)) = maybe_target else {
                    let (ref lock, ref cvar) = app_reapply.pending_plr_wake;
                    let mut woken = lock.lock().unwrap();
                    while !*woken {
                        woken = cvar.wait(woken).unwrap();
                    }
                    *woken = false;
                    continue;
                };
                std::thread::sleep(Duration::from_millis(100));
                let pp = Path::new(&plr_path);
                let Some(cur_hash) = hash_file_bytes(pp) else {
                    continue;
                };
                if cur_hash == expected_hash {
                    continue;
                }
                // Terraria just overwrote .plr (Save & Exit / autosave)!
                // Short settle pause (150ms) — edit_player_file has built-in retry through OneDrive/Terraria locks.
                std::thread::sleep(Duration::from_millis(150));
                let edits: Vec<PendingPlrEdit> = {
                    let q = app_reapply.pending_plr_edits.lock().unwrap();
                    q.clone()
                };
                if edits.is_empty() {
                    continue;
                }
                let backup_dir = app_reapply.backups_dir().join("plr_misc_auto");
                let Ok(cur_parsed) = parse_player_file(pp) else {
                    // File is still mid-write / locked; leave expected_hash untouched so next 100ms tick retries!
                    continue;
                };

                let mut still_needed: Vec<PendingPlrEdit> = Vec::new();
                let mut applied = 0usize;
                let mut transient_fail = false;
                let mut last_parsed: Option<Value> = None;

                for mut ed in edits {
                    let check_doc = last_parsed.as_ref().unwrap_or(&cur_parsed);
                    if is_plr_edit_already_present(check_doc, &ed.payload) {
                        // Player already loaded & saved with this edit in-game — safely retire it!
                        continue;
                    }
                    match edit_player_file(Path::new(&ed.path), &backup_dir, &ed.payload) {
                        Ok((parsed, _, norm_payload)) => {
                            applied += 1;
                            ed.payload = norm_payload;
                            ed.reapplied_count = ed.reapplied_count.saturating_add(1);
                            last_parsed = Some(parsed);
                            still_needed.push(ed);
                        }
                        Err(_) => {
                            // Never silently drop an edit on a transient OneDrive/Terraria sharing violation!
                            transient_fail = true;
                            still_needed.push(ed);
                        }
                    }
                }

                {
                    let mut q = app_reapply.pending_plr_edits.lock().unwrap();
                    // Preserve any brand-new edits the user clicked while we were applying
                    let existing_len = q.len();
                    let extra: Vec<PendingPlrEdit> = if existing_len > 0 {
                        q.iter()
                            .filter(|e| e.created_at > now)
                            .cloned()
                            .collect()
                    } else {
                        Vec::new()
                    };
                    still_needed.extend(extra);
                    *q = still_needed;
                    if q.is_empty() {
                        *app_reapply.pending_plr_hash.lock().unwrap() = None;
                    } else if !transient_fail {
                        if let Some(nh) = hash_file_bytes(pp) {
                            *app_reapply.pending_plr_hash.lock().unwrap() = Some((plr_path.clone(), nh));
                        }
                    }
                }

                if let Some(parsed) = last_parsed {
                    app_reapply.state_store.apply_player_sync(&parsed);
                    *app_reapply.owned_cache.lock().unwrap() = None;
                    app_reapply.state_store.push_sync_notice(&format!(
                        "✓ Дюп/правки ({}) мгновенно применены поверх сохранения Terraria! Нажми «Назад» в Главное меню и заходи в мир.",
                        applied
                    ));
                }
            }
        });

        let app_clone = Arc::clone(self);
        std::thread::spawn(move || {
            let mut last_seen_worlds: HashMap<String, (i64, u64)> = HashMap::new();
            let mut last_seen_player: Option<(String, i64, u64)> = None;
            let mut last_seen_map: Option<(String, i64)> = None;
            let mut tick_count: u64 = 0;

            loop {
                std::thread::sleep(Duration::from_millis(2500));
                tick_count = tick_count.wrapping_add(1);
                // Zero-clone lightweight watch snapshot (no full JSON tree copy every 2.5s)
                let wt = app_clone.state_store.get_watch_targets();

                // 1. Watch linked .wld files
                for (wid, sp, prev_mtime) in &wt.worlds {
                    let p = Path::new(sp);
                    if !p.is_file() {
                        continue;
                    }
                    let mtime = file_mtime_sec(p);
                    let sz = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
                    let sig = (mtime, sz);
                    if let Some(&prev_sig) = last_seen_worlds.get(wid) {
                        if sig != prev_sig {
                            std::thread::sleep(Duration::from_millis(450));
                            let m2 = file_mtime_sec(p);
                            let s2 = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
                            last_seen_worlds.insert(wid.clone(), (m2, s2));
                            if let Ok(parsed) = parse_world_file(p) {
                                app_clone.state_store.apply_world_sync(&parsed, Some(wid), false, true);
                                app_clone.invalidate_save_caches();
                            }
                        }
                    } else {
                        last_seen_worlds.insert(wid.clone(), sig);
                        if mtime > *prev_mtime {
                            if let Ok(parsed) = parse_world_file(p) {
                                app_clone.state_store.apply_world_sync(&parsed, Some(wid), false, true);
                                app_clone.invalidate_save_caches();
                            }
                        }
                    }
                }

                // 2. Watch linked .plr file
                if let Some((ref plr_path, prev_pm)) = wt.linked_player {
                    let pp = Path::new(plr_path);
                    if pp.is_file() {
                        let mtime = file_mtime_sec(pp);
                        let sz = fs::metadata(pp).map(|m| m.len()).unwrap_or(0);
                        let psig = (plr_path.clone(), mtime, sz);
                        match last_seen_player {
                            None => {
                                last_seen_player = Some(psig);
                                if mtime > prev_pm {
                                    if let Ok(parsed) = parse_player_file(pp) {
                                        app_clone.state_store.apply_player_sync(&parsed);
                                        app_clone.invalidate_save_caches();
                                    }
                                }
                            }
                            Some(ref prev) if prev != &psig => {
                                std::thread::sleep(Duration::from_millis(350));
                                let m2 = file_mtime_sec(pp);
                                let s2 = fs::metadata(pp).map(|m| m.len()).unwrap_or(0);
                                last_seen_player = Some((plr_path.clone(), m2, s2));
                                if let Ok(parsed) = parse_player_file(pp) {
                                    app_clone.state_store.apply_player_sync(&parsed);
                                    app_clone.invalidate_save_caches();
                                }
                            }
                            _ => {}
                        }
                    }
                }

                // 3. Watch active Terraria world via .map files (every ~7.5s when game runs, ~25s when idle)
                let game_running = is_terraria_running();
                let map_stride: u64 = if game_running { 3 } else { 10 };
                if tick_count % map_stride != 1 {
                    continue;
                }
                let sess = app_clone.get_active_session(true);
                if let Some(act) = sess.get("active").filter(|v| v.is_object()) {
                    if let Some(mpath) = act["path"].as_str() {
                        let msig = (mpath.to_string(), act["mtime"].as_i64().unwrap_or(0));
                        let auto_on = wt.auto_detect_world;
                        let act_plr = act["playerPath"].as_str();

                        if last_seen_map.is_none() {
                            last_seen_map = Some(msig);
                            if auto_on {
                                if !wt.has_any_linked_world {
                                    if let Some(lwp) = act["localWorldPath"].as_str() {
                                        if let Ok(parsed_w) = parse_world_file(Path::new(lwp)) {
                                            app_clone.state_store.switch_or_create_detected_world(
                                                act["worldName"].as_str().unwrap_or(""),
                                                act["worldId"].as_i64(),
                                                Some(&parsed_w),
                                                true,
                                            );
                                            app_clone.invalidate_save_caches();
                                        }
                                    }
                                }
                                if wt.linked_player.is_none() {
                                    if let Some(ap) = act_plr {
                                        let p = Path::new(ap);
                                        if let Ok(parsed_plr) = parse_player_file(p) {
                                            app_clone.state_store.apply_player_sync(&parsed_plr);
                                            app_clone.invalidate_save_caches();
                                            last_seen_player = Some((
                                                ap.to_string(),
                                                file_mtime_sec(p),
                                                fs::metadata(p).map(|m| m.len()).unwrap_or(0),
                                            ));
                                        }
                                    }
                                }
                            }
                        } else if last_seen_map.as_ref() != Some(&msig) {
                            last_seen_map = Some(msig);
                            if auto_on {
                                let local_parsed = act["localWorldPath"]
                                    .as_str()
                                    .and_then(|lwp| parse_world_file(Path::new(lwp)).ok());
                                app_clone.state_store.switch_or_create_detected_world(
                                    act["worldName"].as_str().unwrap_or(""),
                                    act["worldId"].as_i64(),
                                    local_parsed.as_ref(),
                                    true,
                                );
                                app_clone.invalidate_save_caches();
                                if let Some(ap) = act_plr {
                                    let cur_plr = wt
                                        .linked_player
                                        .as_ref()
                                        .map(|(p, _)| p.to_lowercase())
                                        .unwrap_or_default();
                                    if cur_plr != ap.to_lowercase() {
                                        let p = Path::new(ap);
                                        if let Ok(parsed_plr) = parse_player_file(p) {
                                            app_clone.state_store.apply_player_sync(&parsed_plr);
                                            app_clone.invalidate_save_caches();
                                            last_seen_player = Some((
                                                ap.to_string(),
                                                file_mtime_sec(p),
                                                fs::metadata(p).map(|m| m.len()).unwrap_or(0),
                                            ));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        });
    }
}

fn json_err(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(json!({"error": msg.into()}))).into_response()
}

/* ==================== ROUTE HANDLERS ==================== */

async fn api_health() -> impl IntoResponse {
    Json(json!({"ok": true, "version": format!("{}-rust", APP_VERSION)}))
}

async fn api_sync_pulse(
    State(app): State<Arc<AppServerState>>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let client_rev = params
        .get("rev")
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    let force_sess = params.get("force").map(|v| v == "1" || v == "true").unwrap_or(false);
    let (rev, maybe_state) = app.state_store.get_state_if_changed(client_rev);
    let a_clone = Arc::clone(&app);
    let session = tokio::task::spawn_blocking(move || a_clone.get_active_session(force_sess))
        .await
        .unwrap_or_else(|_| json!({}));
    let live = app.live_server.status();
    if let Some(st) = maybe_state {
        Json(json!({
            "rev": rev,
            "changed": true,
            "state": st,
            "session": session,
            "live": live,
        }))
    } else {
        Json(json!({
            "rev": rev,
            "changed": false,
            "session": session,
            "live": live,
        }))
    }
}

async fn api_network(State(app): State<Arc<AppServerState>>) -> impl IntoResponse {
    let lan_urls: Vec<String> = get_lan_ips()
        .into_iter()
        .map(|ip| format!("http://{}:{}", ip, app.port))
        .collect();
    Json(json!({
        "port": app.port,
        "localUrl": format!("http://127.0.0.1:{}", app.port),
        "lanUrls": lan_urls,
    }))
}

async fn api_get_state(State(app): State<Arc<AppServerState>>) -> impl IntoResponse {
    Json(app.state_store.get_state())
}

async fn api_post_state(State(app): State<Arc<AppServerState>>, Json(body): Json<Value>) -> impl IntoResponse {
    Json(app.state_store.update_state(&body))
}

async fn api_create_world(State(app): State<Arc<AppServerState>>, Json(body): Json<Value>) -> impl IntoResponse {
    let name = body["name"].as_str().unwrap_or("Новый мир");
    let diff = body["difficulty"].as_str().unwrap_or("expert");
    let evil = body["evil"].as_str().unwrap_or("corruption");
    Json(app.state_store.create_world(name, diff, evil))
}

async fn api_delete_world(State(app): State<Arc<AppServerState>>, AxumPath(wid): AxumPath<String>) -> impl IntoResponse {
    let dec = urlencoding::decode(&wid).map(|s| s.into_owned()).unwrap_or(wid);
    Json(app.state_store.delete_world(&dec))
}

async fn api_game_worlds() -> impl IntoResponse {
    let worlds = tokio::task::spawn_blocking(discover_world_files).await.unwrap_or_default();
    Json(json!({"worlds": worlds}))
}

async fn api_game_players() -> impl IntoResponse {
    let players = tokio::task::spawn_blocking(discover_player_files).await.unwrap_or_default();
    Json(json!({"players": players}))
}

async fn api_owned_summary(State(app): State<Arc<AppServerState>>) -> impl IntoResponse {
    let a = Arc::clone(&app);
    let data = tokio::task::spawn_blocking(move || a.get_owned_summary())
        .await
        .unwrap_or_else(|_| json!({}));
    Json(data)
}

async fn api_backups_list(State(app): State<Arc<AppServerState>>) -> impl IntoResponse {
    Json(app.list_backups())
}

async fn api_backups_create(State(app): State<Arc<AppServerState>>, Json(body): Json<Value>) -> Response {
    let label = body["label"].as_str().unwrap_or("");
    match app.create_backup(label) {
        Ok(v) => Json(v).into_response(),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

async fn api_backups_open(State(app): State<Arc<AppServerState>>) -> impl IntoResponse {
    Json(app.open_backups_folder())
}

async fn api_active_session(State(app): State<Arc<AppServerState>>) -> impl IntoResponse {
    let a = Arc::clone(&app);
    let data = tokio::task::spawn_blocking(move || a.get_active_session(false))
        .await
        .unwrap_or_else(|_| json!({}));
    Json(data)
}

async fn api_craft_matches(State(app): State<Arc<AppServerState>>) -> impl IntoResponse {
    let a = Arc::clone(&app);
    let res = tokio::task::spawn_blocking(move || {
        let st = a.state_store.get_state();
        let mut p_locs: HashMap<String, Vec<String>> = HashMap::new();
        if let Some(obj) = st["playerMeta"]["itemLocations"].as_object() {
            for (k, v) in obj {
                if let Some(arr) = v.as_array() {
                    p_locs.insert(
                        k.clone(),
                        arr.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect(),
                    );
                }
            }
        }
        let mut c_locs: HashMap<String, Vec<String>> = HashMap::new();
        let active_wid = st["activeWorldId"].as_str().unwrap_or("default-world");
        if let Some(sp) = st["worlds"][active_wid]["linkedSavePath"].as_str() {
            if let Ok(ch_data) = parse_world_chests(Path::new(sp)) {
                for ch in ch_data.chests {
                    if !ch.name.is_empty() {
                        let lbl = format!("Сундук «{}»", ch.name);
                        for it in ch.items {
                            let entry = c_locs.entry(it.id.to_string()).or_default();
                            if !entry.contains(&lbl) {
                                entry.push(lbl.clone());
                            }
                        }
                    }
                }
            }
        }
        let matches = compute_auto_craft_matches(&p_locs, &c_locs);
        json!({
            "matches": matches,
            "playerLinked": st["linkedPlayerPath"].as_str().is_some(),
            "worldLinked": st["worlds"][active_wid]["linkedSavePath"].as_str().is_some(),
        })
    })
    .await
    .unwrap_or_else(|_| json!({"matches": {}}));
    Json(res)
}

async fn api_inventory_search(
    State(app): State<Arc<AppServerState>>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let q = params.get("q").cloned().unwrap_or_default();
    let include_all = params.get("all").map(|v| matches!(v.as_str(), "1" | "true")).unwrap_or(false);
    let a = Arc::clone(&app);

    let res = tokio::task::spawn_blocking(move || {
        let st = a.state_store.get_state();
        let mut player_items: Vec<Value> = Vec::new();
        let mut plr_name: Option<String> = None;

        if let Some(pp) = st["linkedPlayerPath"].as_str() {
            if let Ok(parsed_plr) = parse_player_file(Path::new(pp)) {
                plr_name = parsed_plr["name"].as_str().map(|s| s.to_string());
                if let Some(items) = parsed_plr["items"].as_array() {
                    for it in items {
                        let iid = it["id"].as_i64().unwrap_or(0) as i32;
                        let name = it["name"].as_str().unwrap_or("");
                        if q.trim().is_empty() || SEARCH_ENGINE.matches_item_query(iid, name, &q) {
                            player_items.push(it.clone());
                        }
                    }
                }
            }
        }

        let mut world_chests: Vec<Value> = Vec::new();
        let mut world_title: Option<String> = None;
        let mut total_chests = 0i32;
        let mut named_chests_count = 0usize;

        let active_wid = st["activeWorldId"].as_str().unwrap_or("default-world");
        if let Some(sp) = st["worlds"][active_wid]["linkedSavePath"].as_str() {
            if let Ok(ch_data) = parse_world_chests(Path::new(sp)) {
                world_title = Some(ch_data.world_title);
                total_chests = ch_data.total_chests;
                for ch in ch_data.chests {
                    let is_named = !ch.name.is_empty();
                    if is_named {
                        named_chests_count += 1;
                    }
                    if !include_all && !is_named {
                        continue;
                    }
                    let matched_items: Vec<_> = ch
                        .items
                        .into_iter()
                        .filter(|it| q.trim().is_empty() || SEARCH_ENGINE.matches_item_query(it.id, &it.name, &q))
                        .collect();
                    let name_hit = !q.trim().is_empty()
                        && ch.name.to_lowercase().contains(&q.trim().to_lowercase());
                    if !matched_items.is_empty() || name_hit {
                        world_chests.push(json!({
                            "name": ch.name,
                            "label": ch.label,
                            "coords": ch.coords,
                            "items": matched_items,
                        }));
                    }
                }
            }
        }

        player_items.truncate(250);
        world_chests.truncate(120);

        json!({
            "playerLinked": plr_name.is_some(),
            "playerName": plr_name,
            "playerItems": player_items,
            "worldLinked": world_title.is_some(),
            "worldTitle": world_title,
            "totalChests": total_chests,
            "namedChestsCount": named_chests_count,
            "worldChests": world_chests,
        })
    })
    .await
    .unwrap_or_else(|_| json!({}));

    Json(res)
}

async fn api_game_link(State(app): State<Arc<AppServerState>>, Json(body): Json<Value>) -> Response {
    let save_path = body["path"].as_str().unwrap_or("").trim().to_string();
    if save_path.is_empty() {
        return json_err(StatusCode::BAD_REQUEST, "Не указан путь к файлу .wld");
    }
    let wid = body["worldId"].as_str().map(|s| s.to_string());
    let sync_name = body["syncName"].as_bool().unwrap_or(true);
    match parse_world_file(Path::new(&save_path)) {
        Ok(parsed) => {
            let st = app.state_store.apply_world_sync(&parsed, wid.as_deref(), sync_name, false);
            app.invalidate_save_caches();
            Json(st).into_response()
        }
        Err(e) => json_err(StatusCode::NOT_FOUND, e),
    }
}

async fn api_game_sync(State(app): State<Arc<AppServerState>>, Json(body): Json<Value>) -> Response {
    let st = app.state_store.get_state();
    let wid = body["worldId"]
        .as_str()
        .map(|s| s.to_string())
        .unwrap_or_else(|| st["activeWorldId"].as_str().unwrap_or("default-world").to_string());
    let Some(sp) = st["worlds"][&wid]["linkedSavePath"].as_str() else {
        return json_err(StatusCode::BAD_REQUEST, "К этому профилю не привязан файл мира .wld");
    };
    match parse_world_file(Path::new(sp)) {
        Ok(parsed) => {
            let st = app.state_store.apply_world_sync(&parsed, Some(&wid), false, false);
            app.invalidate_save_caches();
            Json(st).into_response()
        }
        Err(e) => json_err(StatusCode::NOT_FOUND, e),
    }
}

async fn api_game_unlink(State(app): State<Arc<AppServerState>>, Json(body): Json<Value>) -> impl IntoResponse {
    let st = app.state_store.unlink_world_save(body["worldId"].as_str());
    app.invalidate_save_caches();
    Json(st)
}

async fn api_player_link(State(app): State<Arc<AppServerState>>, Json(body): Json<Value>) -> Response {
    let plr_path = body["path"].as_str().unwrap_or("").trim();
    if plr_path.is_empty() {
        return json_err(StatusCode::BAD_REQUEST, "Не указан путь к файлу .plr");
    }
    match parse_player_file(Path::new(plr_path)) {
        Ok(parsed) => {
            let st = app.state_store.apply_player_sync(&parsed);
            app.invalidate_save_caches();
            Json(st).into_response()
        }
        Err(e) => json_err(StatusCode::NOT_FOUND, e),
    }
}

async fn api_player_sync(State(app): State<Arc<AppServerState>>) -> Response {
    let st = app.state_store.get_state();
    let Some(pp) = st["linkedPlayerPath"].as_str() else {
        return json_err(StatusCode::BAD_REQUEST, "Персонаж .plr не привязан");
    };
    match parse_player_file(Path::new(pp)) {
        Ok(parsed) => {
            let st = app.state_store.apply_player_sync(&parsed);
            app.invalidate_save_caches();
            Json(st).into_response()
        }
        Err(e) => json_err(StatusCode::NOT_FOUND, e),
    }
}

async fn api_player_unlink(State(app): State<Arc<AppServerState>>) -> impl IntoResponse {
    app.pending_plr_edits.lock().unwrap().clear();
    *app.pending_plr_hash.lock().unwrap() = None;
    let st = app.state_store.unlink_player();
    app.invalidate_save_caches();
    Json(st)
}

async fn api_switch_detected(State(app): State<Arc<AppServerState>>, Json(body): Json<Value>) -> Response {
    let wname = body["worldName"].as_str().unwrap_or("").trim();
    let wid = body["worldId"].as_i64();
    let local_parsed = body["localWorldPath"]
        .as_str()
        .and_then(|p| parse_world_file(Path::new(p)).ok());
    let mut updated = app
        .state_store
        .switch_or_create_detected_world(wname, wid, local_parsed.as_ref(), false);
    if let Some(pp) = body["playerPath"].as_str() {
        if let Ok(parsed_plr) = parse_player_file(Path::new(pp)) {
            updated = app.state_store.apply_player_sync(&parsed_plr);
        }
    }
    app.invalidate_save_caches();
    Json(updated).into_response()
}

async fn api_live_status(State(app): State<Arc<AppServerState>>) -> impl IntoResponse {
    Json(app.live_server.status())
}

async fn api_live_start(State(app): State<Arc<AppServerState>>, Json(body): Json<Value>) -> Response {
    let wp = body["worldPath"].as_str().unwrap_or("").trim();
    if wp.is_empty() {
        return json_err(StatusCode::BAD_REQUEST, "Выберите мир (.wld) для запуска");
    }
    let parsed_w = match parse_world_file(Path::new(wp)) {
        Ok(p) => p,
        Err(e) => return json_err(StatusCode::NOT_FOUND, e),
    };
    let title = parsed_w["title"]
        .as_str()
        .map(|s| s.to_string())
        .unwrap_or_else(|| Path::new(wp).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default());
    let updated = app
        .state_store
        .switch_or_create_detected_world(&title, parsed_w["worldId"].as_i64(), Some(&parsed_w), false);
    app.invalidate_save_caches();
    let wid = updated["activeWorldId"].as_str().map(|s| s.to_string());
    let port = body["port"].as_u64().unwrap_or(7777) as u16;
    let pass = body["password"].as_str().unwrap_or("");
    let max_p = body["maxPlayers"].as_u64().unwrap_or(8) as u16;
    let steam = body["steam"].as_bool().unwrap_or(true);
    let use_tshock = body["useTshock"].as_bool().unwrap_or(false);

    match app.live_server.start(wp, wid, title, port, pass, max_p, steam, use_tshock) {
        Ok(live) => Json(json!({"live": live, "state": updated})).into_response(),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

async fn api_live_tshock_path(
    State(app): State<Arc<AppServerState>>,
    Json(body): Json<Value>,
) -> Response {
    let raw = body["path"].as_str().unwrap_or("").trim().to_string();
    let opt = if raw.is_empty() { None } else { Some(raw.clone()) };
    app.live_server.set_tshock_path(opt.clone());
    let st = app.state_store.update_state(&json!({ "tshockPath": opt }));
    Json(json!({
        "ok": true,
        "live": app.live_server.status(),
        "state": st,
    }))
    .into_response()
}

async fn api_game_world_scan(
    State(app): State<Arc<AppServerState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let st = app.state_store.get_state();
    let active_wid = st["activeWorldId"].as_str().unwrap_or("default-world");
    let linked_path = st["worlds"][active_wid]["linkedSavePath"].as_str().map(|s| s.to_string());
    let Some(sp) = params.get("path").cloned().filter(|s| !s.trim().is_empty()).or(linked_path) else {
        return json_err(StatusCode::BAD_REQUEST, "Сначала привяжите локальный файл мира (.wld) в настройках синхронизации");
    };
    let force = params.get("refresh").map(|s| s == "1").unwrap_or(false);
    let p = PathBuf::from(&sp);
    if !p.is_file() {
        return json_err(StatusCode::NOT_FOUND, &format!("Файл мира не найден: {}", sp));
    }
    let mtime = file_mtime_sec(&p);
    let cache_key = format!("{}:{}", sp, mtime);
    if !force {
        if let Some((ref ck, ref val, _)) = *app.world_scan_cache.lock().unwrap() {
            if ck == &cache_key {
                return Json(val.clone()).into_response();
            }
        }
    }
    let p_clone = p.clone();
    let res = tokio::task::spawn_blocking(move || scan_world_file(&p_clone))
        .await
        .map_err(|e| format!("Ошибка потока сканера: {}", e))
        .and_then(|r| r);
    match res {
        Ok((mut val, png)) => {
            val["minimap"]["imageUrl"] = json!(format!("/api/game/world-scan-img?v={}", mtime));
            *app.world_scan_cache.lock().unwrap() = Some((cache_key, val.clone(), png));
            Json(val).into_response()
        }
        Err(err) => json_err(StatusCode::BAD_REQUEST, &err),
    }
}

async fn api_game_world_scan_img(
    State(app): State<Arc<AppServerState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let st = app.state_store.get_state();
    let active_wid = st["activeWorldId"].as_str().unwrap_or("default-world");
    let linked_path = st["worlds"][active_wid]["linkedSavePath"].as_str().map(|s| s.to_string());
    let Some(sp) = params.get("path").cloned().filter(|s| !s.trim().is_empty()).or(linked_path) else {
        return json_err(StatusCode::BAD_REQUEST, "Мир не привязан");
    };
    let p = PathBuf::from(&sp);
    if !p.is_file() {
        return json_err(StatusCode::NOT_FOUND, "Файл мира не найден");
    }
    let mtime = file_mtime_sec(&p);
    let cache_key = format!("{}:{}", sp, mtime);
    if let Some((ref ck, _, ref png)) = *app.world_scan_cache.lock().unwrap() {
        if ck == &cache_key {
            return (
                [(header::CONTENT_TYPE, "image/png"), (header::CACHE_CONTROL, "no-store")],
                png.clone(),
            )
                .into_response();
        }
    }
    let p_clone = p.clone();
    let res = tokio::task::spawn_blocking(move || scan_world_file(&p_clone))
        .await
        .map_err(|e| format!("Ошибка сканера: {}", e))
        .and_then(|r| r);
    match res {
        Ok((mut val, png)) => {
            val["minimap"]["imageUrl"] = json!(format!("/api/game/world-scan-img?v={}", mtime));
            *app.world_scan_cache.lock().unwrap() = Some((cache_key, val, png.clone()));
            (
                [(header::CONTENT_TYPE, "image/png"), (header::CACHE_CONTROL, "no-store")],
                png,
            )
                .into_response()
        }
        Err(err) => json_err(StatusCode::BAD_REQUEST, &err),
    }
}

async fn api_live_save(State(app): State<Arc<AppServerState>>) -> impl IntoResponse {
    let ok = app.live_server.save_now();
    Json(json!({"ok": ok, "live": app.live_server.status()}))
}

async fn api_live_stop(State(app): State<Arc<AppServerState>>) -> impl IntoResponse {
    let a = Arc::clone(&app);
    let live = tokio::task::spawn_blocking(move || a.live_server.stop())
        .await
        .unwrap_or_else(|_| json!({}));
    Json(json!({"ok": true, "live": live}))
}

async fn api_live_command(
    State(app): State<Arc<AppServerState>>,
    Json(payload): Json<Value>,
) -> Response {
    let cmd = payload["cmd"].as_str().unwrap_or("").trim();
    let (raw_cmd, label) = match cmd {
        "dawn" => ("dawn".to_string(), "Время: Рассвет (04:30)"),
        "noon" => ("noon".to_string(), "Время: Полдень (12:00)"),
        "dusk" => ("dusk".to_string(), "Время: Начало ночи (19:30)"),
        "midnight" => ("midnight".to_string(), "Время: Полночь (00:00)"),
        "settle" => ("settle".to_string(), "Успокоение жидкостей"),
        "save" => ("save".to_string(), "Сохранение мира"),
        "say" => {
            let txt: String = payload["text"]
                .as_str()
                .unwrap_or("")
                .replace(['\r', '\n'], " ")
                .trim()
                .chars()
                .take(140)
                .collect();
            if txt.is_empty() {
                return json_err(StatusCode::BAD_REQUEST, "Введите текст сообщения для чата");
            }
            (format!("say {}", txt), "Сообщение в чат")
        }
        "give" | "buff" | "heal" | "spawnmob" | "godmode" => {
            let st_live = app.live_server.status();
            if st_live["engine"].as_str() != Some("tshock") {
                return json_err(
                    StatusCode::BAD_REQUEST,
                    "Эта команда работает только в режиме Живого сервера TShock (укажите путь к TShock.Server.exe и запустите через TShock).",
                );
            }
            let player = payload["player"]
                .as_str()
                .unwrap_or("")
                .replace(['"', '\r', '\n'], "")
                .trim()
                .to_string();
            match cmd {
                "give" => {
                    let iid = payload["itemId"].as_i64().unwrap_or(0).clamp(1, 10000);
                    let stack = payload["stack"].as_i64().unwrap_or(1).clamp(1, 9999);
                    let pref = payload["prefix"].as_i64().unwrap_or(0).clamp(0, 255);
                    if player.is_empty() {
                        return json_err(StatusCode::BAD_REQUEST, "Укажите ник игрока онлайн для выдачи в прямом эфире");
                    }
                    let line = if pref > 0 {
                        format!("give {} \"{}\" {} {}", iid, player, stack, pref)
                    } else {
                        format!("give {} \"{}\" {}", iid, player, stack)
                    };
                    (line, "TShock: выдача предмета в прямом эфире")
                }
                "buff" => {
                    let bid = payload["buffId"].as_i64().unwrap_or(5).clamp(1, 400);
                    let sec = payload["seconds"].as_i64().unwrap_or(600).clamp(30, 3600);
                    if player.is_empty() {
                        return json_err(StatusCode::BAD_REQUEST, "Укажите ник игрока для баффа");
                    }
                    (format!("gbuff \"{}\" {} {}", player, bid, sec), "TShock: выдан бафф в прямом эфире")
                }
                "heal" => {
                    let target = if player.is_empty() { "*".to_string() } else { format!("\"{}\"", player) };
                    (format!("heal {}", target), "TShock: мгновенное лечение")
                }
                "godmode" => {
                    if player.is_empty() {
                        return json_err(StatusCode::BAD_REQUEST, "Укажите ник игрока для режима бога");
                    }
                    (format!("godmode \"{}\"", player), "TShock: переключён режим бога")
                }
                "spawnmob" => {
                    let mob_id = payload["mobId"].as_i64().unwrap_or(50).clamp(1, 1000);
                    let cnt = payload["count"].as_i64().unwrap_or(1).clamp(1, 20);
                    (format!("spawnmob {} {}", mob_id, cnt), "TShock: призван моб/босс")
                }
                _ => unreachable!(),
            }
        }
        _ => return json_err(StatusCode::BAD_REQUEST, "Неподдерживаемая команда сервера"),
    };
    match app.live_server.send_command(&raw_cmd, label) {
        Ok(live) => Json(json!({ "ok": true, "message": label, "live": live })).into_response(),
        Err(err) => json_err(StatusCode::BAD_REQUEST, &err),
    }
}

async fn api_coop_export(State(app): State<Arc<AppServerState>>, Json(body): Json<Value>) -> impl IntoResponse {
    let st_now = app.state_store.get_state();
    let target_wid = body["worldId"]
        .as_str()
        .map(|s| s.to_string())
        .unwrap_or_else(|| st_now["activeWorldId"].as_str().unwrap_or("default-world").to_string());
    if let Some(sp) = st_now["worlds"][&target_wid]["linkedSavePath"].as_str() {
        if let Ok(parsed) = parse_world_file(Path::new(sp)) {
            app.state_store.apply_world_sync(&parsed, Some(&target_wid), false, true);
        }
    }
    Json(app.state_store.export_share_bundle(Some(&target_wid)))
}

async fn api_coop_import(State(app): State<Arc<AppServerState>>, Json(body): Json<Value>) -> Response {
    let code = body["code"].as_str().unwrap_or("");
    let wid = body["worldId"].as_str();
    match app.state_store.import_share_code(code, wid) {
        Ok(v) => Json(v).into_response(),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

async fn api_wiki_suggest(
    State(app): State<Arc<AppServerState>>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let q = params.get("q").map(|s| s.as_str()).unwrap_or("");
    let limit = params
        .get("limit")
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(12)
        .clamp(1, 25);
    let results = app.wiki_client.local_suggest(q, limit);
    Json(json!({"query": q, "results": results}))
}

async fn api_wiki_search(
    State(app): State<Arc<AppServerState>>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let q = params.get("q").map(|s| s.as_str()).unwrap_or("");
    let lang = params.get("lang").map(|s| s.as_str()).unwrap_or("ru");
    let limit = params
        .get("limit")
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(12)
        .clamp(1, 25);
    Json(app.wiki_client.search(q, lang, limit).await)
}

async fn api_wiki_article(
    State(app): State<Arc<AppServerState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let title = params.get("title").map(|s| s.as_str()).unwrap_or("");
    let lang = params.get("lang").map(|s| s.as_str()).unwrap_or("ru");
    let refresh = params
        .get("refresh")
        .map(|v| matches!(v.as_str(), "1" | "true" | "yes"))
        .unwrap_or(false);
    match app.wiki_client.get_article(title, lang, refresh).await {
        Ok(art) => Json(art).into_response(),
        Err(e) => json_err(StatusCode::NOT_FOUND, e),
    }
}

async fn api_wiki_recipes(
    State(app): State<Arc<AppServerState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let title = params.get("title").map(|s| s.as_str()).unwrap_or("");
    let lang = params.get("lang").map(|s| s.as_str()).unwrap_or("ru");
    match app.wiki_client.get_item_recipes(title, lang).await {
        Ok(data) => Json(data).into_response(),
        Err(e) => json_err(StatusCode::NOT_FOUND, e),
    }
}

async fn api_wiki_img(
    State(app): State<Arc<AppServerState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let Some(img_url) = params.get("url") else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    match app.wiki_client.fetch_image(img_url).await {
        Ok((bytes, ct)) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, ct),
                (header::CACHE_CONTROL, "public, max-age=604800".to_string()),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn api_misc_plr_slots(State(app): State<Arc<AppServerState>>) -> Response {
    let st = app.state_store.get_state();
    let backup_dir = app.backups_dir().join("plr_misc_auto");
    let last_backup = get_last_plr_backup_info(&backup_dir);
    let running = is_terraria_running();
    let now = now_sec();
    let pending_list: Vec<Value> = {
        let mut q = app.pending_plr_edits.lock().unwrap();
        q.retain(|e| now - e.created_at <= 300);
        q.iter()
            .map(|e| json!({"label": e.label, "createdAt": e.created_at, "reappliedCount": e.reapplied_count}))
            .collect()
    };
    let Some(pp) = st["linkedPlayerPath"].as_str() else {
        return Json(json!({
            "linked": false,
            "terrariaRunning": running,
            "lastBackup": last_backup,
            "pendingEdits": pending_list,
        }))
        .into_response();
    };
    match parse_player_file(Path::new(pp)) {
        Ok(parsed) => Json(json!({
            "linked": true,
            "terrariaRunning": running,
            "lastBackup": last_backup,
            "pendingEdits": pending_list,
            "player": {
                "name": parsed["name"],
                "path": parsed["path"],
                "fileName": parsed["fileName"],
                "statLifeMax": parsed["statLifeMax"],
                "statManaMax": parsed["statManaMax"],
                "anglerQuests": parsed["anglerQuests"],
                "upgrades": parsed["upgrades"],
                "version": parsed["version"],
            },
            "slots": parsed["inventorySlots"],
        }))
        .into_response(),
        Err(err) => json_err(StatusCode::BAD_REQUEST, &err),
    }
}

async fn api_misc_plr_edit(
    State(app): State<Arc<AppServerState>>,
    Json(payload): Json<Value>,
) -> Response {
    let st = app.state_store.get_state();
    let Some(pp) = st["linkedPlayerPath"].as_str() else {
        return json_err(StatusCode::BAD_REQUEST, "Сначала привяжите файл персонажа (.plr)");
    };
    let backup_dir = app.backups_dir().join("plr_misc_auto");
    let running = is_terraria_running();
    match edit_player_file(Path::new(pp), &backup_dir, &payload) {
        Ok((parsed, message, replay_payload)) => {
            let new_state = app.state_store.apply_player_sync(&parsed);
            *app.owned_cache.lock().unwrap() = None;

            let mut queued_count = 0usize;
            if running {
                let mut q = app.pending_plr_edits.lock().unwrap();
                let now = now_sec();
                q.retain(|e| e.path == pp && now - e.created_at <= 300);

                // Coalesce repeated stack edits on the same slot (e.g. clicking x2 multiple times)
                let new_act = replay_payload["action"].as_str().unwrap_or("");
                let new_mode = replay_payload["mode"].as_str().unwrap_or("");
                let new_slot = replay_payload["slot"].as_u64();
                if new_act == "dup" && matches!(new_mode, "set" | "max" | "double") {
                    q.retain(|e| {
                        !(e.payload["action"].as_str() == Some("dup")
                            && matches!(e.payload["mode"].as_str().unwrap_or(""), "set" | "max" | "double")
                            && e.payload["slot"].as_u64() == new_slot)
                    });
                } else if new_act == "platinum" {
                    q.retain(|e| e.payload["action"].as_str() != Some("platinum"));
                }

                q.push(PendingPlrEdit {
                    path: pp.to_string(),
                    payload: replay_payload,
                    label: message.clone(),
                    created_at: now,
                    reapplied_count: 0,
                });
                queued_count = q.len();
                if let Some(h) = hash_file_bytes(Path::new(pp)) {
                    *app.pending_plr_hash.lock().unwrap() = Some((pp.to_string(), h));
                }
                // Wake up watcher thread in 0ms!
                let (ref lock, ref cvar) = app.pending_plr_wake;
                let mut woken = lock.lock().unwrap();
                *woken = true;
                cvar.notify_all();
            }

            Json(json!({
                "ok": true,
                "message": message,
                "terrariaRunning": running,
                "queuedForSaveExit": queued_count,
                "state": new_state,
                "slots": parsed["inventorySlots"],
                "lastBackup": get_last_plr_backup_info(&backup_dir),
            }))
            .into_response()
        }
        Err(err) => json_err(StatusCode::BAD_REQUEST, &err),
    }
}

async fn api_misc_plr_clear_queue(State(app): State<Arc<AppServerState>>) -> Response {
    app.pending_plr_edits.lock().unwrap().clear();
    *app.pending_plr_hash.lock().unwrap() = None;
    Json(json!({"ok": true})).into_response()
}

async fn api_misc_plr_restore(State(app): State<Arc<AppServerState>>) -> Response {
    app.pending_plr_edits.lock().unwrap().clear();
    *app.pending_plr_hash.lock().unwrap() = None;
    let backup_dir = app.backups_dir().join("plr_misc_auto");
    match restore_last_plr_backup(&backup_dir) {
        Ok((parsed, message)) => {
            let new_state = app.state_store.apply_player_sync(&parsed);
            *app.owned_cache.lock().unwrap() = None;
            Json(json!({
                "ok": true,
                "message": message,
                "state": new_state,
                "slots": parsed["inventorySlots"],
                "lastBackup": get_last_plr_backup_info(&backup_dir),
            }))
            .into_response()
        }
        Err(err) => json_err(StatusCode::BAD_REQUEST, &err),
    }
}

async fn api_misc_items(Query(params): Query<HashMap<String, String>>) -> Response {
    let q = params.get("q").map(|s| s.trim()).unwrap_or("");
    let limit = params
        .get("limit")
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(24)
        .clamp(1, 50);

    let mut out = Vec::new();
    if let Ok(iid) = q.parse::<i32>() {
        if let Some(ent) = SEARCH_ENGINE.get_by_id(iid) {
            out.push(json!({
                "id": iid,
                "ru": ent.ru,
                "en": ent.en,
            }));
        }
    }
    if !q.is_empty() {
        for hit in SEARCH_ENGINE.search(q, limit * 2) {
            if let Some(iid) = hit.id {
                if !out.iter().any(|x| x["id"].as_i64() == Some(iid as i64)) {
                    out.push(json!({
                        "id": iid,
                        "ru": hit.ru,
                        "en": hit.en,
                    }));
                    if out.len() >= limit {
                        break;
                    }
                }
            }
        }
    } else {
        // Popular fun/iconic items when search box is empty
        let popular_ids = [
            4956, // Zenith
            757,  // Terra Blade
            4923, // Terraprisma
            3541, // Last Prism
            5005, // Terraspark Boots
            1613, // Ankh Shield
            5358, // Shellphone
            1326, // Rod of Discord
            5335, // Rod of Harmony
            74,   // Platinum Coin
            4989, // Soaring Insignia
            3467, // Luminite Bar
        ];
        for iid in popular_ids {
            if let Some(ent) = SEARCH_ENGINE.get_by_id(iid) {
                out.push(json!({
                    "id": iid,
                    "ru": ent.ru,
                    "en": ent.en,
                }));
            }
        }
    }
    Json(json!({ "items": out })).into_response()
}

const APP_VERSION: &str = "2.10.0";

fn parse_semver_tuple(raw: &str) -> (u32, u32, u32) {
    let cleaned = raw
        .trim()
        .trim_start_matches(|c: char| !c.is_ascii_digit())
        .split(|c: char| c == '-' || c == ' ')
        .next()
        .unwrap_or("0.0.0");
    let mut parts = cleaned.split('.').map(|p| p.parse::<u32>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

async fn api_game_world_npcs(State(app): State<Arc<AppServerState>>) -> Response {
    let st = app.state_store.get_state();
    let wid = st["activeWorldId"].as_str().unwrap_or("default-world");
    let save_path = st["worlds"][wid]["linkedSavePath"].as_str().map(|s| s.to_string());
    let Some(sp) = save_path else {
        return json_err(StatusCode::BAD_REQUEST, "Сначала привяжите локальный файл мира (.wld)");
    };
    let res = tokio::task::spawn_blocking(move || parse_world_npcs(Path::new(&sp)))
        .await
        .map_err(|e| format!("NPC parse task error: {}", e))
        .and_then(|r| r);
    match res {
        Ok(data) => Json(data).into_response(),
        Err(e) => json_err(StatusCode::BAD_REQUEST, &e),
    }
}

async fn api_game_player_loadout(State(app): State<Arc<AppServerState>>) -> Response {
    let st = app.state_store.get_state();
    let Some(plr_path) = st["linkedPlayerPath"].as_str().map(|s| s.to_string()) else {
        return json_err(StatusCode::BAD_REQUEST, "Сначала привяжите файл персонажа (.plr)");
    };
    let res = tokio::task::spawn_blocking(move || parse_player_file(Path::new(&plr_path)))
        .await
        .map_err(|e| format!("PLR parse task error: {}", e))
        .and_then(|r| r);
    match res {
        Ok(parsed) => {
            let progression = analyze_player_progression(&parsed);
            Json(json!({
                "name": parsed["name"],
                "difficultyLabel": parsed["difficultyLabel"],
                "statLifeMax": parsed["statLifeMax"],
                "statManaMax": parsed["statManaMax"],
                "anglerQuests": parsed["anglerQuests"],
                "upgrades": parsed["upgrades"],
                "equipped": parsed["equipped"],
                "totalUniqueItems": parsed["totalUniqueItems"],
                "progression": progression,
            }))
            .into_response()
        }
        Err(e) => json_err(StatusCode::BAD_REQUEST, &e),
    }
}

async fn api_check_update(
    State(app): State<Arc<AppServerState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let force = params.get("force").map(|v| v == "1" || v == "true").unwrap_or(false);
    if !force {
        if let Some((ts, ref cached)) = *app.update_check_cache.lock().unwrap() {
            if ts.elapsed() < Duration::from_secs(3600) {
                return Json(cached.clone()).into_response();
            }
        }
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .user_agent("TerrariaCompanion/2.5.0")
        .build();
    let Ok(client) = client else {
        return Json(json!({
            "currentVersion": APP_VERSION,
            "hasUpdate": false,
            "error": "HTTP client init failed"
        }))
        .into_response();
    };

    let url = "https://api.github.com/repos/geroanadvrts-star/Terraria-Companion/releases/latest";
    let resp = client
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await;

    let out = match resp {
        Ok(r) if r.status().is_success() => match r.json::<Value>().await {
            Ok(rel) => {
                let tag = rel["tag_name"].as_str().unwrap_or("").to_string();
                let cur_t = parse_semver_tuple(APP_VERSION);
                let lat_t = parse_semver_tuple(&tag);
                let has_update = lat_t > cur_t;
                let html_url = rel["html_url"]
                    .as_str()
                    .unwrap_or("https://github.com/geroanadvrts-star/Terraria-Companion/releases")
                    .to_string();
                let download_url = rel["assets"]
                    .as_array()
                    .and_then(|arr| {
                        arr.iter()
                            .find(|a| {
                                a["name"]
                                    .as_str()
                                    .map(|n| n.to_lowercase().ends_with(".exe") || n.to_lowercase().ends_with(".zip"))
                                    .unwrap_or(false)
                            })
                            .and_then(|a| a["browser_download_url"].as_str())
                    })
                    .unwrap_or(&html_url)
                    .to_string();
                let notes: String = rel["body"].as_str().unwrap_or("").chars().take(1200).collect();
                json!({
                    "currentVersion": APP_VERSION,
                    "latestTag": tag,
                    "latestVersion": format!("{}.{}.{}", lat_t.0, lat_t.1, lat_t.2),
                    "hasUpdate": has_update,
                    "releaseName": rel["name"].as_str().unwrap_or(&tag),
                    "publishedAt": rel["published_at"].as_str().unwrap_or(""),
                    "notes": notes,
                    "htmlUrl": html_url,
                    "downloadUrl": download_url,
                })
            }
            Err(_) => json!({ "currentVersion": APP_VERSION, "hasUpdate": false, "offline": true }),
        },
        _ => json!({ "currentVersion": APP_VERSION, "hasUpdate": false, "offline": true }),
    };

    *app.update_check_cache.lock().unwrap() = Some((Instant::now(), out.clone()));
    Json(out).into_response()
}

async fn api_wiki_sprite(
    State(app): State<Arc<AppServerState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let mut title = params.get("title").cloned().unwrap_or_default();
    if let Some(id_raw) = params.get("id") {
        if let Ok(iid) = id_raw.parse::<i32>() {
            if let Some(ent) = SEARCH_ENGINE.get_by_id(iid) {
                if !ent.en.is_empty() {
                    title = ent.en.clone();
                }
            }
        }
    }
    if title.is_empty() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    match app.wiki_client.fetch_sprite_by_title(&title).await {
        Ok((bytes, ct)) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, ct),
                (header::CACHE_CONTROL, "public, max-age=2592000".to_string()),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => StatusCode::NO_CONTENT.into_response(),
    }
}

async fn serve_static(uri: axum::http::Uri, req_headers: HeaderMap) -> Response {
    let rel = uri.path().trim_start_matches('/');
    let rel = if rel.is_empty() { "index.html" } else { rel };
    if rel.starts_with("api/") {
        return json_err(StatusCode::NOT_FOUND, "Неизвестный API-маршрут");
    }
    match WebAssets::get(rel) {
        Some(file) => {
            let etag = format!("\"{}-{}\"", APP_VERSION, hex::encode(&file.metadata.sha256_hash()[..8]));
            if let Some(inm) = req_headers.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) {
                if inm == etag {
                    return (
                        StatusCode::NOT_MODIFIED,
                        [
                            (header::ETAG, etag),
                            (header::CACHE_CONTROL, "public, max-age=300, must-revalidate".to_string()),
                        ],
                    )
                        .into_response();
                }
            }
            let mime = mime_guess::from_path(rel).first_or_octet_stream().essence_str().to_string();
            (
                StatusCode::OK,
                [
                    (header::CONTENT_TYPE, mime),
                    (header::ETAG, etag),
                    (header::CACHE_CONTROL, "public, max-age=300, must-revalidate".to_string()),
                ],
                file.data.into_owned(),
            )
                .into_response()
        }
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

pub async fn start_http_server(data_dir: PathBuf, preferred_port: u16) -> Result<(u16, Arc<AppServerState>), String> {
    let mut listener = None;
    for cand in [preferred_port, preferred_port.saturating_add(1), preferred_port.saturating_add(2), 0] {
        let addr = SocketAddr::from(([0, 0, 0, 0], cand));
        if let Ok(l) = TcpListener::bind(addr).await {
            listener = Some(l);
            break;
        }
    }
    let listener = listener.ok_or_else(|| "Не удалось запустить локальный HTTP-сервер".to_string())?;
    let bound_port = listener.local_addr().map_err(|e| e.to_string())?.port();

    let app_state = AppServerState::new(data_dir, bound_port);
    app_state.spawn_background_watcher();

    let router = Router::new()
        .route("/api/health", get(api_health))
        .route("/api/sync-pulse", get(api_sync_pulse))
        .route("/api/network", get(api_network))
        .route("/api/state", get(api_get_state).post(api_post_state))
        .route("/api/worlds", post(api_create_world))
        .route("/api/worlds/{id}", delete(api_delete_world))
        .route("/api/game/worlds", get(api_game_worlds))
        .route("/api/game/players", get(api_game_players))
        .route("/api/game/owned-summary", get(api_owned_summary))
        .route("/api/game/backups", get(api_backups_list))
        .route("/api/game/backup", post(api_backups_create))
        .route("/api/game/backups/open", post(api_backups_open))
        .route("/api/game/active-session", get(api_active_session))
        .route("/api/game/craft-matches", get(api_craft_matches))
        .route("/api/game/world-scan", get(api_game_world_scan))
        .route("/api/game/world-scan-img", get(api_game_world_scan_img))
        .route("/api/game/world-npcs", get(api_game_world_npcs))
        .route("/api/game/player-loadout", get(api_game_player_loadout))
        .route("/api/app/check-update", get(api_check_update))
        .route("/api/game/inventory/search", get(api_inventory_search))
        .route("/api/game/link", post(api_game_link))
        .route("/api/game/sync", post(api_game_sync))
        .route("/api/game/unlink", post(api_game_unlink))
        .route("/api/game/player/link", post(api_player_link))
        .route("/api/game/player/sync", post(api_player_sync))
        .route("/api/game/player/unlink", post(api_player_unlink))
        .route("/api/game/switch-detected", post(api_switch_detected))
        .route("/api/live-server/status", get(api_live_status))
        .route("/api/live-server/start", post(api_live_start))
        .route("/api/live-server/tshock-path", post(api_live_tshock_path))
        .route("/api/live-server/save", post(api_live_save))
        .route("/api/live-server/command", post(api_live_command))
        .route("/api/live-server/stop", post(api_live_stop))
        .route("/api/coop/export", post(api_coop_export))
        .route("/api/coop/import", post(api_coop_import))
        .route("/api/misc/plr-slots", get(api_misc_plr_slots))
        .route("/api/misc/plr-edit", post(api_misc_plr_edit))
        .route("/api/misc/plr-clear-queue", post(api_misc_plr_clear_queue))
        .route("/api/misc/plr-restore", post(api_misc_plr_restore))
        .route("/api/misc/items", get(api_misc_items))
        .route("/api/wiki/suggest", get(api_wiki_suggest))
        .route("/api/wiki/search", get(api_wiki_search))
        .route("/api/wiki/article", get(api_wiki_article))
        .route("/api/wiki/recipes", get(api_wiki_recipes))
        .route("/api/wiki/img", get(api_wiki_img))
        .route("/api/wiki/sprite", get(api_wiki_sprite))
        .fallback(serve_static)
        .with_state(Arc::clone(&app_state));

    tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });

    Ok((bound_port, app_state))
}
