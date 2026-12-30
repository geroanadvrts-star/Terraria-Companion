use base64::{engine::general_purpose::URL_SAFE, Engine as _};
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

fn now_sec() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn boss_label(id: &str) -> &str {
    match id {
        "king_slime" => "Король слизней",
        "eye_of_cthulhu" => "Глаз Ктулху",
        "eater_of_worlds" => "Пожиратель миров",
        "brain_of_cthulhu" => "Мозг Ктулху",
        "queen_bee" => "Королева пчёл",
        "skeletron" => "Скелетрон",
        "deerclops" => "Циклоп-олень",
        "wall_of_flesh" => "Стена Плоти",
        "queen_slime" => "Королева слизней",
        "the_twins" => "Близнецы",
        "the_destroyer" => "Уничтожитель",
        "skeletron_prime" => "Скелетрон Прайм",
        "plantera" => "Плантера",
        "golem" => "Голем",
        "duke_fishron" => "Герцог Рыброн",
        "empress_of_light" => "Императрица света",
        "lunatic_cultist" => "Культист-лунатик",
        "moon_lord" => "Лунный Лорд",
        _ => id,
    }
}

fn default_world(world_id: &str, name: &str) -> Value {
    json!({
        "id": world_id,
        "name": name,
        "difficulty": "expert",
        "evil": "corruption",
        "defeatedBosses": [],
        "bossDefeatTimes": {},
        "defeatedEvents": [],
        "collectedCraftItems": {},
        "farmGoals": [],
        "teamTasks": [],
        "hardmodeChecklist": {},
        "arenaChecklist": {},
        "dropHuntKills": {},
        "npcChecklist": [],
        "notes": "",
        "linkedSavePath": Value::Null,
        "detectedWorldId": Value::Null,
        "isRemoteCoop": false,
        "autoSync": true,
        "gameMeta": Value::Null,
        "lastSyncNotice": Value::Null,
        "updatedAt": now_sec(),
    })
}

fn default_state() -> Value {
    json!({
        "activeWorldId": "default-world",
        "lang": "ru",
        "overlayHotkey": "alt_t",
        "autoDetectWorld": true,
        "windowOpacity": 1.0,
        "ambientTheme": "auto",
        "uiStyle": "frost-glass",
        "uiFont": "hubballi",
        "uiFontScale": "normal",
        "bgEffect": "snow",
        "cursorTrail": false,
        "clickBurst": true,
        "bookmarks": [
            {"title": "Зенит", "lang": "ru"},
            {"title": "Терра-ботинки", "lang": "ru"},
            {"title": "Мерцание", "lang": "ru"},
            {"title": "Крылья", "lang": "ru"},
            {"title": "Пилоны", "lang": "ru"}
        ],
        "recentSearches": [],
        "linkedPlayerPath": Value::Null,
        "playerMeta": Value::Null,
        "worlds": {
            "default-world": default_world("default-world", "Наш мир")
        },
        "version": 2,
    })
}

#[derive(Clone, Debug)]
pub struct WatchTargets {
    pub worlds: Vec<(String, String, i64)>,
    pub linked_player: Option<(String, i64)>,
    pub auto_detect_world: bool,
    pub has_any_linked_world: bool,
}

pub struct StateStore {
    state_file: PathBuf,
    inner: Mutex<Value>,
    revision: AtomicU64,
}

impl StateStore {
    pub fn new(data_dir: &Path) -> Self {
        let _ = fs::create_dir_all(data_dir);
        let state_file = data_dir.join("world_state.json");
        let loaded = Self::load_or_init(&state_file);
        Self {
            state_file,
            inner: Mutex::new(loaded),
            revision: AtomicU64::new(1),
        }
    }

    fn load_or_init(state_file: &Path) -> Value {
        if state_file.is_file() {
            if let Ok(txt) = fs::read_to_string(state_file) {
                if let Ok(mut data) = serde_json::from_str::<Value>(&txt) {
                    let has_worlds = data
                        .get("worlds")
                        .and_then(|w| w.as_object())
                        .map(|m| !m.is_empty())
                        .unwrap_or(false);
                    if has_worlds {
                        let def = default_state();
                        if let (Some(obj), Some(dobj)) = (data.as_object_mut(), def.as_object()) {
                            for (k, v) in dobj {
                                obj.entry(k.clone()).or_insert_with(|| v.clone());
                            }
                            let active_ok = obj
                                .get("activeWorldId")
                                .and_then(|v| v.as_str())
                                .map(|id| {
                                    obj.get("worlds")
                                        .and_then(|w| w.as_object())
                                        .map(|m| m.contains_key(id))
                                        .unwrap_or(false)
                                })
                                .unwrap_or(false);
                            if !active_ok {
                                if let Some(first_key) = obj
                                    .get("worlds")
                                    .and_then(|w| w.as_object())
                                    .and_then(|m| m.keys().next().cloned())
                                {
                                    obj.insert("activeWorldId".into(), Value::String(first_key));
                                }
                            }
                            if let Some(worlds) = obj.get_mut("worlds").and_then(|w| w.as_object_mut()) {
                                for (wid, wval) in worlds.iter_mut() {
                                    let dw = default_world(wid, "Мир");
                                    if let (Some(wo), Some(dwo)) = (wval.as_object_mut(), dw.as_object()) {
                                        for (wk, wv) in dwo {
                                            wo.entry(wk.clone()).or_insert_with(|| wv.clone());
                                        }
                                    }
                                }
                            }
                        }
                        return data;
                    }
                }
            }
        }
        let def = default_state();
        Self::save_to_disk(state_file, &def);
        def
    }

    fn save_to_disk(state_file: &Path, state: &Value) {
        let tmp = state_file.with_extension("json.tmp");
        if let Ok(pretty) = serde_json::to_string_pretty(state) {
            if fs::write(&tmp, pretty).is_ok() {
                let _ = fs::rename(&tmp, state_file);
            }
        }
    }

    fn persist_and_bump(&self, state: &Value) {
        self.revision.fetch_add(1, Ordering::AcqRel);
        Self::save_to_disk(&self.state_file, state);
    }

    pub fn get_state(&self) -> Value {
        self.inner.lock().unwrap().clone()
    }

    pub fn get_state_if_changed(&self, client_rev: u64) -> (u64, Option<Value>) {
        let cur = self.revision.load(Ordering::Acquire);
        if client_rev != 0 && cur == client_rev {
            return (cur, None);
        }
        let st = self.inner.lock().unwrap();
        let rev = self.revision.load(Ordering::Acquire);
        (rev, Some(st.clone()))
    }

    pub fn get_watch_targets(&self) -> WatchTargets {
        let st = self.inner.lock().unwrap();
        let mut worlds = Vec::new();
        let mut has_any_linked_world = false;
        if let Some(wm) = st["worlds"].as_object() {
            for (wid, w) in wm {
                if let Some(sp) = w["linkedSavePath"].as_str() {
                    has_any_linked_world = true;
                    if w["autoSync"].as_bool().unwrap_or(true) {
                        let prev_mtime = w["gameMeta"]["fileMtime"].as_i64().unwrap_or(0);
                        worlds.push((wid.clone(), sp.to_string(), prev_mtime));
                    }
                }
            }
        }
        let linked_player = st["linkedPlayerPath"].as_str().map(|p| {
            let prev_pm = st["playerMeta"]["fileMtime"].as_i64().unwrap_or(0);
            (p.to_string(), prev_pm)
        });
        let auto_detect_world = st["autoDetectWorld"].as_bool().unwrap_or(true);
        WatchTargets {
            worlds,
            linked_player,
            auto_detect_world,
            has_any_linked_world,
        }
    }

    pub fn update_state(&self, patch: &Value) -> Value {
        let mut st = self.inner.lock().unwrap();
        if let Some(p) = patch.as_object() {
            if let Some(lang) = p.get("lang").and_then(|v| v.as_str()) {
                if lang == "ru" || lang == "en" {
                    st["lang"] = json!(lang);
                }
            }
            if let Some(hk) = p.get("overlayHotkey").and_then(|v| v.as_str()) {
                if matches!(hk, "alt_t" | "alt_q" | "f8" | "f9" | "f10" | "off") {
                    st["overlayHotkey"] = json!(hk);
                }
            }
            if let Some(ad) = p.get("autoDetectWorld").and_then(|v| v.as_bool()) {
                st["autoDetectWorld"] = json!(ad);
            }
            if let Some(op) = p.get("windowOpacity").and_then(|v| v.as_f64()) {
                st["windowOpacity"] = json!((op.clamp(0.60, 1.0) * 100.0).round() / 100.0);
            }
            if let Some(amb) = p.get("ambientTheme").and_then(|v| v.as_str()) {
                if matches!(amb, "auto" | "neutral") {
                    st["ambientTheme"] = json!(amb);
                }
            }
            if let Some(us) = p.get("uiStyle").and_then(|v| v.as_str()) {
                let normalized = match us {
                    "parchment-forge" => "retro-crt",
                    "cyber-cut" => "aether-prism",
                    "blueprint-cad" => "crimson-origami",
                    other => other,
                };
                if matches!(normalized, "frost-glass" | "pixel-terraria" | "aether-prism" | "retro-crt" | "minimal-soft" | "neo-brutal" | "crimson-origami" | "abyss-sonar" | "solar-eclipse" | "hallow-stained") {
                    st["uiStyle"] = json!(normalized);
                }
            }
            if let Some(bge) = p.get("bgEffect").and_then(|v| v.as_str()) {
                if matches!(bge, "snow" | "fireflies" | "embers" | "stars" | "sakura" | "maple" | "shimmer" | "abyss" | "off") {
                    st["bgEffect"] = json!(bge);
                }
            }
            if let Some(ct) = p.get("cursorTrail").and_then(|v| v.as_bool()) {
                st["cursorTrail"] = json!(ct);
            }
            if let Some(cb) = p.get("clickBurst").and_then(|v| v.as_bool()) {
                st["clickBurst"] = json!(cb);
            }
            if let Some(uf) = p.get("uiFont").and_then(|v| v.as_str()) {
                if matches!(uf, "hubballi" | "inter" | "rubik" | "montserrat" | "jetbrains" | "pixel") {
                    st["uiFont"] = json!(uf);
                }
            }
            if let Some(sc) = p.get("uiFontScale").and_then(|v| v.as_str()) {
                if matches!(sc, "compact" | "normal" | "large") {
                    st["uiFontScale"] = json!(sc);
                }
            }
            if let Some(se) = p.get("soundEnabled").and_then(|v| v.as_bool()) {
                st["soundEnabled"] = json!(se);
            }
            if let Some(sv) = p.get("soundVolume").and_then(|v| v.as_f64()) {
                st["soundVolume"] = json!((sv.clamp(0.0, 1.0) * 100.0).round() / 100.0);
            }
            if let Some(arr) = p.get("customLoadouts").and_then(|v| v.as_array()) {
                st["customLoadouts"] = Value::Array(arr.iter().take(24).cloned().collect());
            }
            if let Some(eco) = p.get("ecoMode").and_then(|v| v.as_bool()) {
                st["ecoMode"] = json!(eco);
            }
            if let Some(arr) = p.get("completedAchievements").and_then(|v| v.as_array()) {
                let cleaned: Vec<String> = arr
                    .iter()
                    .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                    .filter(|s| !s.is_empty())
                    .take(200)
                    .collect();
                st["completedAchievements"] = json!(cleaned);
            }
            if let Some(tsp) = p.get("tshockPath") {
                if tsp.is_null() {
                    st["tshockPath"] = Value::Null;
                } else if let Some(s) = tsp.as_str() {
                    let t = s.trim();
                    st["tshockPath"] = if t.is_empty() { Value::Null } else { json!(t) };
                }
            }
            if let Some(awid) = p.get("activeWorldId").and_then(|v| v.as_str()) {
                if st["worlds"].get(awid).is_some() {
                    st["activeWorldId"] = json!(awid);
                }
            }
            if let Some(bms) = p.get("bookmarks").and_then(|v| v.as_array()) {
                st["bookmarks"] = Value::Array(bms.iter().take(40).cloned().collect());
            }
            if let Some(rs) = p.get("recentSearches").and_then(|v| v.as_array()) {
                st["recentSearches"] = Value::Array(rs.iter().take(20).cloned().collect());
            }
            if let Some(wp) = p.get("world").and_then(|v| v.as_object()) {
                let wid = wp
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| st["activeWorldId"].as_str().unwrap_or("default-world").to_string());
                if st["worlds"].get(&wid).is_none() {
                    let wname = wp.get("name").and_then(|v| v.as_str()).unwrap_or("Новый мир");
                    st["worlds"][&wid] = default_world(&wid, wname);
                }
                let world = &mut st["worlds"][&wid];
                for key in ["name", "difficulty", "evil", "notes"] {
                    if let Some(s) = wp.get(key).and_then(|v| v.as_str()) {
                        world[key] = json!(s);
                    }
                }
                if let Some(arr) = wp.get("defeatedBosses").and_then(|v| v.as_array()) {
                    let next_list: Vec<String> = arr.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect();
                    let next_set: HashSet<&str> = next_list.iter().map(|s| s.as_str()).collect();
                    let mut times = world["bossDefeatTimes"].as_object().cloned().unwrap_or_default();
                    let now_ts = now_sec();
                    for bid in &next_list {
                        times.entry(bid.clone()).or_insert_with(|| json!(now_ts));
                    }
                    times.retain(|k, _| next_set.contains(k.as_str()));
                    world["bossDefeatTimes"] = Value::Object(times);
                    world["defeatedBosses"] = json!(next_list);
                }
                if let Some(arr) = wp.get("defeatedEvents").and_then(|v| v.as_array()) {
                    world["defeatedEvents"] = json!(arr.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>());
                }
                if let Some(obj) = wp.get("collectedCraftItems").and_then(|v| v.as_object()) {
                    let mut m = Map::new();
                    for (k, v) in obj {
                        m.insert(k.clone(), json!(v.as_bool().unwrap_or(false)));
                    }
                    world["collectedCraftItems"] = Value::Object(m);
                }
                if let Some(arr) = wp.get("farmGoals").and_then(|v| v.as_array()) {
                    let mut cleaned = Vec::new();
                    let mut seen = HashSet::new();
                    for g in arr.iter().take(40) {
                        let gname = g.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
                        if gname.is_empty() {
                            continue;
                        }
                        let gwiki = g.get("wiki").and_then(|v| v.as_str()).unwrap_or(gname).trim();
                        let gid = g
                            .get("id")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .unwrap_or_else(|| gwiki.to_lowercase());
                        if !seen.insert(gid.clone()) {
                            continue;
                        }
                        let target = g.get("target").and_then(|v| v.as_i64()).unwrap_or(1).clamp(1, 9999);
                        cleaned.push(json!({"id": gid, "name": gname, "wiki": gwiki, "target": target}));
                    }
                    world["farmGoals"] = Value::Array(cleaned);
                }
                if let Some(arr) = wp.get("teamTasks").and_then(|v| v.as_array()) {
                    let mut cleaned = Vec::new();
                    let mut seen = HashSet::new();
                    for t in arr.iter().take(60) {
                        let title: String = t
                            .get("title")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .chars()
                            .take(140)
                            .collect();
                        if title.is_empty() {
                            continue;
                        }
                        let tid = t
                            .get("id")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .unwrap_or_else(|| format!("task-{}", &Uuid::new_v4().simple().to_string()[..8]));
                        if !seen.insert(tid.clone()) {
                            continue;
                        }
                        let assignee: String = t
                            .get("assignee")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .chars()
                            .take(32)
                            .collect();
                        let priority = if t.get("priority").and_then(|v| v.as_str()) == Some("high") {
                            "high"
                        } else {
                            "normal"
                        };
                        let done = t.get("done").and_then(|v| v.as_bool()).unwrap_or(false);
                        let created_at = t.get("createdAt").and_then(|v| v.as_i64()).unwrap_or_else(now_sec);
                        cleaned.push(json!({
                            "id": tid,
                            "title": title,
                            "assignee": assignee,
                            "done": done,
                            "priority": priority,
                            "createdAt": created_at,
                        }));
                    }
                    world["teamTasks"] = Value::Array(cleaned);
                }
                if let Some(obj) = wp.get("hardmodeChecklist").and_then(|v| v.as_object()) {
                    let mut m = Map::new();
                    for (k, v) in obj {
                        m.insert(k.clone(), json!(v.as_bool().unwrap_or(false)));
                    }
                    world["hardmodeChecklist"] = Value::Object(m);
                }
                if let Some(obj) = wp.get("arenaChecklist").and_then(|v| v.as_object()) {
                    let mut m = Map::new();
                    for (k, v) in obj {
                        m.insert(k.clone(), json!(v.as_bool().unwrap_or(false)));
                    }
                    world["arenaChecklist"] = Value::Object(m);
                }
                if let Some(obj) = wp.get("dropHuntKills").and_then(|v| v.as_object()) {
                    let mut m = Map::new();
                    for (k, v) in obj {
                        let cnt = v.as_i64().unwrap_or(0).clamp(0, 9_999_999);
                        m.insert(k.clone(), json!(cnt));
                    }
                    world["dropHuntKills"] = Value::Object(m);
                }
                if let Some(arr) = wp.get("npcChecklist").and_then(|v| v.as_array()) {
                    world["npcChecklist"] = json!(arr.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>());
                }
                world["updatedAt"] = json!(now_sec());
            }
        }
        self.persist_and_bump(&st);
        st.clone()
    }

    pub fn create_world(&self, name: &str, difficulty: &str, evil: &str) -> Value {
        let mut st = self.inner.lock().unwrap();
        let wid = format!("world-{}", &Uuid::new_v4().simple().to_string()[..8]);
        let clean_name = if name.trim().is_empty() { "Новый мир" } else { name.trim() };
        let mut w = default_world(&wid, clean_name);
        if matches!(difficulty, "classic" | "expert" | "master") {
            w["difficulty"] = json!(difficulty);
        }
        if matches!(evil, "corruption" | "crimson") {
            w["evil"] = json!(evil);
        }
        st["worlds"][&wid] = w;
        st["activeWorldId"] = json!(wid);
        self.persist_and_bump(&st);
        st.clone()
    }

    pub fn delete_world(&self, world_id: &str) -> Value {
        let mut st = self.inner.lock().unwrap();
        let can_del = st["worlds"]
            .as_object()
            .map(|m| m.contains_key(world_id) && m.len() > 1)
            .unwrap_or(false);
        if can_del {
            st["worlds"].as_object_mut().unwrap().remove(world_id);
            if st["activeWorldId"].as_str() == Some(world_id) {
                if let Some(first) = st["worlds"].as_object().and_then(|m| m.keys().next().cloned()) {
                    st["activeWorldId"] = json!(first);
                }
            }
            self.persist_and_bump(&st);
        }
        st.clone()
    }

    fn apply_world_sync_unlocked(
        st: &mut Value,
        parsed: &Value,
        world_id: Option<&str>,
        sync_name: bool,
        is_auto: bool,
    ) {
        let wid = world_id
            .map(|s| s.to_string())
            .unwrap_or_else(|| st["activeWorldId"].as_str().unwrap_or("default-world").to_string());
        if st["worlds"].get(&wid).is_none() {
            let fallback = st["activeWorldId"].as_str().unwrap_or("default-world").to_string();
            return Self::apply_world_sync_unlocked(st, parsed, Some(&fallback), sync_name, is_auto);
        }
        let world = &mut st["worlds"][&wid];

        let prev_bosses: HashSet<String> = world["defeatedBosses"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default();
        let new_bosses: Vec<String> = parsed["defeatedBosses"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default();
        let newly_defeated: Vec<&str> = new_bosses
            .iter()
            .filter(|b| !prev_bosses.contains(*b))
            .map(|s| s.as_str())
            .collect();

        world["linkedSavePath"] = parsed["path"].clone();
        world["isRemoteCoop"] = json!(false);
        if let Some(pwid) = parsed.get("worldId") {
            if !pwid.is_null() {
                world["detectedWorldId"] = pwid.clone();
            }
        }
        world["difficulty"] = parsed["difficulty"].clone();
        world["evil"] = parsed["evil"].clone();
        world["defeatedBosses"] = json!(new_bosses);
        {
            let mut times = world["bossDefeatTimes"].as_object().cloned().unwrap_or_default();
            let now_ts = now_sec();
            for bid in &new_bosses {
                times.entry(bid.clone()).or_insert_with(|| json!(now_ts));
            }
            world["bossDefeatTimes"] = Value::Object(times);
        }
        if let Some(ev_ids) = parsed.get("defeatedEventIds").and_then(|v| v.as_array()) {
            let mut merged: Vec<String> = ev_ids.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect();
            if let Some(existing) = world.get("defeatedEvents").and_then(|v| v.as_array()) {
                for ev in existing.iter().filter_map(|x| x.as_str()) {
                    if matches!(ev, "blood_moon" | "slime_rain" | "solar_eclipse") && !merged.iter().any(|x| x == ev) {
                        merged.push(ev.to_string());
                    }
                }
            }
            world["defeatedEvents"] = json!(merged);
        }
        if sync_name || world["name"].as_str() == Some("Наш мир") {
            if let Some(t) = parsed["title"].as_str() {
                if !t.is_empty() {
                    world["name"] = json!(t);
                }
            }
        }

        let now = now_sec();
        world["gameMeta"] = json!({
            "path": parsed["path"],
            "fileName": parsed["fileName"],
            "title": parsed["title"],
            "worldId": parsed["worldId"],
            "seed": parsed["seed"],
            "version": parsed["version"],
            "sizeLabel": parsed["sizeLabel"],
            "gameModeLabel": parsed["gameModeLabel"],
            "hardMode": parsed["hardMode"],
            "altarCount": parsed["altarCount"],
            "specialSeeds": parsed["specialSeeds"],
            "savedNpcs": parsed["savedNpcs"],
            "defeatedEvents": parsed["defeatedEvents"],
            "dd2Tiers": parsed["dd2Tiers"],
            "downedPillars": parsed["downedPillars"],
            "ores": parsed["ores"],
            "moonPhase": parsed["moonPhase"],
            "dayTime": parsed["dayTime"],
            "isBloodMoon": parsed["isBloodMoon"],
            "isEclipse": parsed["isEclipse"],
            "anglerQuest": parsed["anglerQuest"],
            "anglerFinishedToday": parsed["anglerFinishedToday"],
            "worldUpgrades": parsed["worldUpgrades"],
            "fileMtime": parsed["mtime"],
            "lastSyncedAt": now,
        });

        if !newly_defeated.is_empty() {
            let names = newly_defeated
                .iter()
                .map(|id| boss_label(id))
                .collect::<Vec<_>>()
                .join(", ");
            let prefix = if is_auto { "Автосинк Terraria: побеждён " } else { "Синхронизация: отмечено " };
            world["lastSyncNotice"] = json!({
                "id": format!("sync-{}-{}", now, newly_defeated.join(",")),
                "message": format!("{}{}!", prefix, names),
                "bossIds": newly_defeated,
                "timestamp": now,
            });
        } else if !is_auto {
            world["lastSyncNotice"] = json!({
                "id": format!("sync-{}-manual", now),
                "message": format!("Мир «{}» синхронизирован (боссов: {})", parsed["title"].as_str().unwrap_or(""), new_bosses.len()),
                "bossIds": [],
                "timestamp": now,
            });
        }

        world["updatedAt"] = json!(now);
    }

    pub fn apply_world_sync(
        &self,
        parsed: &Value,
        world_id: Option<&str>,
        sync_name: bool,
        is_auto: bool,
    ) -> Value {
        let mut st = self.inner.lock().unwrap();
        Self::apply_world_sync_unlocked(&mut st, parsed, world_id, sync_name, is_auto);
        self.persist_and_bump(&st);
        st.clone()
    }

    pub fn unlink_world_save(&self, world_id: Option<&str>) -> Value {
        let mut st = self.inner.lock().unwrap();
        let wid = world_id
            .map(|s| s.to_string())
            .unwrap_or_else(|| st["activeWorldId"].as_str().unwrap_or("default-world").to_string());
        if st["worlds"].get(&wid).is_some() {
            st["worlds"][&wid]["linkedSavePath"] = Value::Null;
            st["worlds"][&wid]["gameMeta"] = Value::Null;
            st["worlds"][&wid]["updatedAt"] = json!(now_sec());
            self.persist_and_bump(&st);
        }
        st.clone()
    }

    pub fn switch_or_create_detected_world(
        &self,
        world_name: &str,
        world_id: Option<i64>,
        local_world_parsed: Option<&Value>,
        is_auto: bool,
    ) -> Value {
        let mut st = self.inner.lock().unwrap();
        let clean_name = if world_name.trim().is_empty() {
            local_world_parsed
                .and_then(|p| p["title"].as_str())
                .unwrap_or("Новый мир")
        } else {
            world_name.trim()
        };
        let local_path_low = local_world_parsed
            .and_then(|p| p["path"].as_str())
            .map(|s| s.to_lowercase());

        let mut matched_id: Option<String> = None;
        if let Some(worlds) = st["worlds"].as_object() {
            for (wid, w) in worlds {
                let w_det = w.get("detectedWorldId").and_then(|v| v.as_i64());
                let gm_wid = w.get("gameMeta").and_then(|g| g.get("worldId")).and_then(|v| v.as_i64());
                if let Some(target_wid) = world_id {
                    if target_wid != 0 && (w_det == Some(target_wid) || gm_wid == Some(target_wid)) {
                        matched_id = Some(wid.clone());
                        break;
                    }
                }
                if let Some(ref lp) = local_path_low {
                    if w["linkedSavePath"].as_str().map(|s| s.to_lowercase()).as_deref() == Some(lp.as_str()) {
                        matched_id = Some(wid.clone());
                        break;
                    }
                }
            }
            if matched_id.is_none() {
                let low = clean_name.to_lowercase();
                for (wid, w) in worlds {
                    if w["name"].as_str().map(|s| s.trim().to_lowercase()).as_deref() == Some(low.as_str()) {
                        matched_id = Some(wid.clone());
                        break;
                    }
                }
            }
        }

        let now = now_sec();
        let wid = match matched_id {
            Some(id) => {
                let w = &mut st["worlds"][&id];
                if let Some(tw) = world_id {
                    if tw != 0 {
                        w["detectedWorldId"] = json!(tw);
                    }
                }
                let has_local = local_world_parsed.is_some() || w["linkedSavePath"].as_str().is_some();
                w["isRemoteCoop"] = json!(!has_local);
                id
            }
            None => {
                let id = format!("world-{}", &Uuid::new_v4().simple().to_string()[..8]);
                let mut new_w = default_world(&id, clean_name);
                if let Some(tw) = world_id {
                    if tw != 0 {
                        new_w["detectedWorldId"] = json!(tw);
                    }
                }
                new_w["isRemoteCoop"] = json!(local_world_parsed.is_none());
                st["worlds"][&id] = new_w;
                id
            }
        };

        let switched = st["activeWorldId"].as_str() != Some(wid.as_str());
        st["activeWorldId"] = json!(wid);

        if let Some(parsed) = local_world_parsed {
            Self::apply_world_sync_unlocked(&mut st, parsed, Some(&wid), true, is_auto);
            if switched {
                let wname = st["worlds"][&wid]["name"].as_str().unwrap_or(clean_name).to_string();
                st["worlds"][&wid]["lastSyncNotice"] = json!({
                    "id": format!("detect-{}-{}", now, wid),
                    "message": format!("🌍 Автопереключение на мир «{}»", wname),
                    "timestamp": now,
                });
                st["worlds"][&wid]["updatedAt"] = json!(now);
            }
            self.persist_and_bump(&st);
            return st.clone();
        }

        let w = &mut st["worlds"][&wid];
        if switched || !is_auto {
            let mode_tag = if w["isRemoteCoop"].as_bool().unwrap_or(false) {
                "Steam / кооп"
            } else {
                "мир"
            };
            let wname = w["name"].as_str().unwrap_or(clean_name).to_string();
            w["lastSyncNotice"] = json!({
                "id": format!("detect-{}-{}", now, wid),
                "message": format!("🌍 Мир «{}» ({})", wname, mode_tag),
                "timestamp": now,
            });
        }
        w["updatedAt"] = json!(now);
        self.persist_and_bump(&st);
        st.clone()
    }

    pub fn apply_player_sync(&self, parsed: &Value) -> Value {
        let mut st = self.inner.lock().unwrap();
        let now = now_sec();
        st["linkedPlayerPath"] = parsed["path"].clone();
        st["playerMeta"] = json!({
            "path": parsed["path"],
            "fileName": parsed["fileName"],
            "name": parsed["name"],
            "difficultyLabel": parsed["difficultyLabel"],
            "statLifeMax": parsed["statLifeMax"],
            "statManaMax": parsed["statManaMax"],
            "anglerQuests": parsed["anglerQuests"],
            "playTimeMinutes": parsed["playTimeMinutes"],
            "upgrades": parsed["upgrades"],
            "equipped": parsed["equipped"],
            "itemTotals": parsed["itemTotals"],
            "itemLocations": parsed["itemLocations"],
            "totalUniqueItems": parsed["totalUniqueItems"],
            "fileMtime": parsed["mtime"],
            "lastSyncedAt": now,
        });
        let wid = st["activeWorldId"].as_str().unwrap_or("default-world").to_string();
        if st["worlds"].get(&wid).is_some() {
            st["worlds"][&wid]["updatedAt"] = json!(now);
        }
        self.persist_and_bump(&st);
        st.clone()
    }

    pub fn push_sync_notice(&self, message: &str) {
        let mut st = self.inner.lock().unwrap();
        let now = now_sec();
        let wid = st["activeWorldId"].as_str().unwrap_or("default-world").to_string();
        if let Some(w) = st["worlds"].get_mut(&wid) {
            w["lastSyncNotice"] = json!({
                "id": format!("notice-{}-{}", now, &Uuid::new_v4().simple().to_string()[..6]),
                "message": message,
                "at": now,
            });
            w["updatedAt"] = json!(now);
            self.persist_and_bump(&st);
        }
    }

    pub fn unlink_player(&self) -> Value {
        let mut st = self.inner.lock().unwrap();
        st["linkedPlayerPath"] = Value::Null;
        st["playerMeta"] = Value::Null;
        self.persist_and_bump(&st);
        st.clone()
    }

    pub fn mark_live_defeat(
        &self,
        boss_id: Option<&str>,
        event_id: Option<&str>,
        label: &str,
        world_id: Option<&str>,
    ) -> Value {
        let mut st = self.inner.lock().unwrap();
        let wid = world_id
            .map(|s| s.to_string())
            .filter(|id| st["worlds"].get(id).is_some())
            .unwrap_or_else(|| st["activeWorldId"].as_str().unwrap_or("default-world").to_string());
        if st["worlds"].get(&wid).is_none() {
            return st.clone();
        }
        let w = &mut st["worlds"][&wid];
        let now = now_sec();
        let mut changed = false;

        if let Some(bid) = boss_id {
            let mut bosses: Vec<String> = w["defeatedBosses"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                .unwrap_or_default();
            if !bosses.iter().any(|x| x == bid) {
                bosses.push(bid.to_string());
                w["defeatedBosses"] = json!(bosses);
            }
            let mut times = w["bossDefeatTimes"].as_object().cloned().unwrap_or_default();
            times.entry(bid.to_string()).or_insert_with(|| json!(now));
            w["bossDefeatTimes"] = Value::Object(times);
            if bid == "wall_of_flesh" {
                let mut gm = w["gameMeta"].as_object().cloned().unwrap_or_default();
                gm.insert("hardMode".into(), json!(true));
                w["gameMeta"] = Value::Object(gm);
            }
            w["lastSyncNotice"] = json!({
                "id": format!("live-boss-{}-{}", now, bid),
                "message": format!("🏆 В прямом эфире повержен: {}!", if label.is_empty() { bid } else { label }),
                "timestamp": now,
            });
            changed = true;
        }

        if let Some(eid) = event_id {
            let mut events: Vec<String> = w["defeatedEvents"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                .unwrap_or_default();
            if !events.iter().any(|x| x == eid) {
                events.push(eid.to_string());
                w["defeatedEvents"] = json!(events);
            }
            w["lastSyncNotice"] = json!({
                "id": format!("live-ev-{}-{}", now, eid),
                "message": format!("⚔️ В прямом эфире пройдено: {}!", if label.is_empty() { eid } else { label }),
                "timestamp": now,
            });
            changed = true;
        }

        if changed {
            w["updatedAt"] = json!(now);
            self.persist_and_bump(&st);
        }
        st.clone()
    }

    pub fn export_share_bundle(&self, world_id: Option<&str>) -> Value {
        let st = self.inner.lock().unwrap();
        let wid = world_id
            .map(|s| s.to_string())
            .filter(|id| st["worlds"].get(id).is_some())
            .unwrap_or_else(|| st["activeWorldId"].as_str().unwrap_or("default-world").to_string());
        let w = &st["worlds"][&wid];
        let bosses = w["defeatedBosses"].as_array().cloned().unwrap_or_default();
        let events = w["defeatedEvents"].as_array().cloned().unwrap_or_default();
        let has_wof = bosses.iter().any(|x| x.as_str() == Some("wall_of_flesh"));
        let hard_mode = w["gameMeta"]["hardMode"].as_bool().unwrap_or(false) || has_wof;
        let ores = w["gameMeta"]["ores"].as_array().cloned().unwrap_or_default();
        let tasks: Vec<Value> = w["teamTasks"].as_array().map(|a| a.iter().take(30).cloned().collect()).unwrap_or_default();
        let name = w["name"].as_str().unwrap_or("Мир");

        let payload = json!({
            "v": 1,
            "name": name,
            "difficulty": w["difficulty"].as_str().unwrap_or("expert"),
            "evil": w["evil"].as_str().unwrap_or("corruption"),
            "hardMode": hard_mode,
            "defeatedBosses": bosses,
            "defeatedEvents": events,
            "collectedCraftItems": w["collectedCraftItems"],
            "teamTasks": tasks,
            "notes": w["notes"].as_str().unwrap_or(""),
            "ores": ores,
        });

        let raw = serde_json::to_vec(&payload).unwrap_or_default();
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::best());
        let _ = enc.write_all(&raw);
        let compressed = enc.finish().unwrap_or_default();
        let code = format!("TC1:{}", URL_SAFE.encode(&compressed));

        json!({
            "code": code,
            "worldName": name,
            "bossCount": payload["defeatedBosses"].as_array().map(|a| a.len()).unwrap_or(0),
            "eventCount": payload["defeatedEvents"].as_array().map(|a| a.len()).unwrap_or(0),
            "linkedWorld": w["linkedSavePath"].as_str().is_some(),
            "hardMode": hard_mode,
        })
    }

    pub fn import_share_code(&self, code: &str, world_id: Option<&str>) -> Result<Value, String> {
        let clean = code.trim();
        let b64 = clean
            .strip_prefix("TC1:")
            .ok_or_else(|| "Неверный формат кода мира (должен начинаться с TC1:)".to_string())?;
        let compressed = URL_SAFE
            .decode(b64.as_bytes())
            .map_err(|e| format!("Не удалось декодировать код мира: {}", e))?;
        let mut dec = ZlibDecoder::new(&compressed[..]);
        let mut json_bytes = Vec::new();
        dec.read_to_end(&mut json_bytes)
            .map_err(|e| format!("Не удалось распаковать код мира: {}", e))?;
        let payload: Value =
            serde_json::from_slice(&json_bytes).map_err(|e| format!("Повреждённый JSON кода мира: {}", e))?;

        let mut st = self.inner.lock().unwrap();
        let wid = world_id
            .map(|s| s.to_string())
            .filter(|id| st["worlds"].get(id).is_some())
            .unwrap_or_else(|| st["activeWorldId"].as_str().unwrap_or("default-world").to_string());
        let w = &mut st["worlds"][&wid];

        if let Some(n) = payload["name"].as_str() {
            if !n.is_empty() {
                w["name"] = json!(n);
            }
        }
        if let Some(d) = payload["difficulty"].as_str() {
            if matches!(d, "classic" | "expert" | "master") {
                w["difficulty"] = json!(d);
            }
        }
        if let Some(ev) = payload["evil"].as_str() {
            if matches!(ev, "corruption" | "crimson") {
                w["evil"] = json!(ev);
            }
        }
        if let Some(arr) = payload["defeatedBosses"].as_array() {
            let bosses: Vec<String> = arr.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect();
            let mut times = w["bossDefeatTimes"].as_object().cloned().unwrap_or_default();
            let now_ts = now_sec();
            for bid in &bosses {
                if !times.contains_key(bid) {
                    times.insert(bid.clone(), json!(now_ts));
                }
            }
            w["bossDefeatTimes"] = Value::Object(times);
            w["defeatedBosses"] = json!(bosses);
        }
        if let Some(arr) = payload["defeatedEvents"].as_array() {
            w["defeatedEvents"] = json!(arr.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>());
        }
        if w["linkedSavePath"].is_null() {
            let mut gm = w["gameMeta"].as_object().cloned().unwrap_or_default();
            if let Some(hm) = payload.get("hardMode").and_then(|v| v.as_bool()) {
                gm.insert("hardMode".into(), json!(hm));
            } else if w["defeatedBosses"].as_array().map(|a| a.iter().any(|x| x.as_str() == Some("wall_of_flesh"))).unwrap_or(false) {
                gm.insert("hardMode".into(), json!(true));
            }
            if let Some(ores) = payload.get("ores").and_then(|v| v.as_array()) {
                if !ores.is_empty() {
                    gm.insert("ores".into(), Value::Array(ores.clone()));
                }
            }
            if !gm.is_empty() {
                gm.insert("fromCoop".into(), json!(true));
                w["gameMeta"] = Value::Object(gm);
            }
        }
        if let Some(tasks) = payload["teamTasks"].as_array() {
            let mut by_id: HashMap<String, Value> = HashMap::new();
            if let Some(cur) = w["teamTasks"].as_array() {
                for t in cur {
                    if let Some(tid) = t.get("id").and_then(|v| v.as_str()) {
                        by_id.insert(tid.to_string(), t.clone());
                    }
                }
            }
            for t in tasks.iter().take(30) {
                if let Some(title) = t.get("title").and_then(|v| v.as_str()) {
                    if title.trim().is_empty() {
                        continue;
                    }
                    let tid = t
                        .get("id")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| format!("task-{}", &Uuid::new_v4().simple().to_string()[..8]));
                    by_id.insert(
                        tid.clone(),
                        json!({
                            "id": tid,
                            "title": title.chars().take(140).collect::<String>(),
                            "assignee": t.get("assignee").and_then(|v| v.as_str()).unwrap_or("").chars().take(32).collect::<String>(),
                            "done": t.get("done").and_then(|v| v.as_bool()).unwrap_or(false),
                            "priority": if t.get("priority").and_then(|v| v.as_str()) == Some("high") { "high" } else { "normal" },
                            "createdAt": t.get("createdAt").and_then(|v| v.as_i64()).unwrap_or_else(now_sec),
                        }),
                    );
                }
            }
            let merged: Vec<Value> = by_id.into_values().take(60).collect();
            w["teamTasks"] = Value::Array(merged);
        }
        if let Some(obj) = payload["collectedCraftItems"].as_object() {
            let mut merged = w["collectedCraftItems"].as_object().cloned().unwrap_or_default();
            for (k, v) in obj {
                if v.as_bool().unwrap_or(false) {
                    merged.insert(k.clone(), json!(true));
                }
            }
            w["collectedCraftItems"] = Value::Object(merged);
        }
        if let Some(notes) = payload["notes"].as_str() {
            w["notes"] = json!(notes);
        }
        w["updatedAt"] = json!(now_sec());

        let summary = json!({
            "worldName": w["name"].as_str().unwrap_or("Мир"),
            "bossCount": w["defeatedBosses"].as_array().map(|a| a.len()).unwrap_or(0),
            "eventCount": w["defeatedEvents"].as_array().map(|a| a.len()).unwrap_or(0),
        });

        self.persist_and_bump(&st);
        let mut out = st.clone();
        out["_importSummary"] = summary;
        Ok(out)
    }
}
