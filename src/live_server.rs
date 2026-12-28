use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::{HashSet, VecDeque};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::terraria_save::{canonical_string, get_steam_dir};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

const BOSS_DEFEAT_PATTERNS: &[(&str, &str, &[&str])] = &[
    ("king_slime", "Король слизней", &["king slime has been defeated", "король слизней был повержен", "король слизней повержен"]),
    ("eye_of_cthulhu", "Глаз Ктулху", &["eye of cthulhu has been defeated", "глаз ктулху был повержен", "глаз ктулху повержен"]),
    ("eater_of_worlds", "Пожиратель миров", &["eater of worlds has been defeated", "пожиратель миров был повержен", "пожиратель миров повержен"]),
    ("brain_of_cthulhu", "Мозг Ктулху", &["brain of cthulhu has been defeated", "мозг ктулху был повержен", "мозг ктулху повержен"]),
    ("queen_bee", "Королева пчёл", &["queen bee has been defeated", "королева пчёл была повержена", "королева пчел была повержена", "королева пчёл повержена", "королева пчел повержена"]),
    ("skeletron", "Скелетрон", &["skeletron has been defeated", "скелетрон был повержен", "скелетрон повержен"]),
    ("deerclops", "Циклоп-олень", &["deerclops has been defeated", "циклоп-олень был повержен", "циклоп-олень повержен"]),
    ("wall_of_flesh", "Стена плоти", &["wall of flesh has been defeated", "стена плоти была повержена", "стена плоти повержена", "ancient spirits of light and dark have been released", "древние духи света и тьмы были выпущены"]),
    ("queen_slime", "Королева слизней", &["queen slime has been defeated", "королева слизней была повержена", "королева слизней повержена"]),
    ("the_twins", "Близнецы", &["the twins have been defeated", "близнецы были повержены", "близнецы повержены"]),
    ("the_destroyer", "Уничтожитель", &["the destroyer has been defeated", "уничтожитель был повержен", "уничтожитель повержен"]),
    ("skeletron_prime", "Скелетрон Прайм", &["skeletron prime has been defeated", "скелетрон прайм был повержен", "скелетрон прайм повержен"]),
    ("plantera", "Плантера", &["plantera has been defeated", "плантера была повержена", "плантера повержена"]),
    ("golem", "Голем", &["golem has been defeated", "голем был повержен", "голем повержен"]),
    ("duke_fishron", "Герцог Рыброн", &["duke fishron has been defeated", "герцог рыброн был повержен", "герцог рыброн повержен"]),
    ("empress_of_light", "Императрица света", &["empress of light has been defeated", "императрица света была повержена", "императрица света повержена"]),
    ("lunatic_cultist", "Лунатик-культист", &["lunatic cultist has been defeated", "лунатик-культист был повержен", "культист-лунатик был повержен"]),
    ("moon_lord", "Лунный повелитель", &["moon lord has been defeated", "лунный повелитель был повержен", "лунный лорд был повержен"]),
];

const EVENT_DEFEAT_PATTERNS: &[(&str, &str, &[&str])] = &[
    ("goblin_army", "Армия гоблинов", &["a goblin army has been defeated", "армия гоблинов была повержена", "армия гоблинов повержена"]),
    ("frost_legion", "Морозный легион", &["the frost legion has been defeated", "морозный легион был повержен"]),
    ("pirate_invasion", "Нашествие пиратов", &["the pirates have been defeated", "пираты были повержены", "нашествие пиратов отражено"]),
    ("martian_madness", "Марсианское безумие", &["the martians have been defeated", "марсиане были повержены"]),
    ("old_ones_army", "Армия Древних", &["the old one's army has been defeated", "армия древних была повержена"]),
    ("pumpkin_moon", "Тыквенная луна", &["pumpking has been defeated", "тыквенный король был повержен"]),
    ("frost_moon", "Морозная луна", &["ice queen has been defeated", "ледяная королева была повержена"]),
    ("slime_rain", "Слизнепад", &["slime has stopped falling from the sky", "слизни перестали падать с неба"]),
    ("lunar_events", "Лунные события", &["impending doom approaches", "надвигается неминуемая гибель"]),
];

const ALERT_PATTERNS: &[(&str, &str, &[&str])] = &[
    ("spawn", "Босс пробудился", &["has awoken", "пробудился", "пробудилась", "пробудились"]),
    ("event", "Кровавая луна", &["blood moon is rising", "кровавая луна восходит"]),
    ("event", "Солнечное затмение", &["a solar eclipse is happening", "происходит солнечное затмение"]),
    ("event", "Слизнепад", &["slime is falling from the sky", "слизни падают с неба"]),
    ("event", "Армия гоблинов", &["a goblin army is approaching", "приближается армия гоблинов"]),
    ("event", "Нашествие пиратов", &["pirates are approaching", "пираты приближаются"]),
    ("event", "Марсианское безумие", &["martians are invading", "марсиане вторгаются"]),
    ("event", "Лунные события", &["celestial creatures are invading", "небесные существа вторгаются"]),
];

static RE_VDF_PATH: Lazy<Regex> = Lazy::new(|| Regex::new(r#""path"\s+"([^"]+)""#).unwrap());
static RE_NOISE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^(?:loading world data|settling liquids|saving world data|resetting game objects|validating world save)[:\s\d%\.]*$").unwrap()
});
static RE_JOIN: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(.+?)\s+(?:has joined|присоединил)").unwrap());
static RE_LEAVE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(.+?)\s+(?:has left|покинул)").unwrap());

fn now_sec() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn find_terraria_server_exe() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(steam) = get_steam_dir() {
        candidates.push(steam.clone());
        let vdf = steam.join("steamapps").join("libraryfolders.vdf");
        if let Ok(txt) = fs::read_to_string(&vdf) {
            for cap in RE_VDF_PATH.captures_iter(&txt) {
                let p = PathBuf::from(cap[1].replace("\\\\", "\\"));
                if !candidates.contains(&p) {
                    candidates.push(p);
                }
            }
        }
    }
    for fb in [
        r"C:\Program Files (x86)\Steam",
        r"C:\Program Files\Steam",
        r"D:\Steam",
        r"D:\SteamLibrary",
        r"E:\SteamLibrary",
    ] {
        let p = PathBuf::from(fb);
        if !candidates.contains(&p) {
            candidates.push(p);
        }
    }
    for lib in candidates {
        let exe = lib.join("steamapps").join("common").join("Terraria").join("TerrariaServer.exe");
        if exe.is_file() {
            return Some(PathBuf::from(canonical_string(&exe)));
        }
    }
    None
}

#[derive(Debug, Clone)]
pub enum LiveLineEvent {
    BossKill { boss_id: &'static str, label: &'static str, text: String },
    EventKill { event_id: &'static str, label: &'static str, text: String },
    PlayerJoin { player: String, text: String },
    PlayerLeave { player: String, text: String },
    Ready,
    Saved { text: String },
    Alert { kind: &'static str, label: &'static str, text: String },
}

pub fn parse_live_line(raw: &str) -> Option<LiveLineEvent> {
    let clean = raw.trim().trim_start_matches([':', '>', ' ', '\t']).trim();
    if clean.is_empty() {
        return None;
    }
    let low = clean.to_lowercase();
    if RE_NOISE.is_match(&low) {
        return None;
    }

    for &(boss_id, label, needles) in BOSS_DEFEAT_PATTERNS {
        if needles.iter().any(|n| low.contains(n)) {
            return Some(LiveLineEvent::BossKill {
                boss_id,
                label,
                text: clean.to_string(),
            });
        }
    }
    for &(event_id, label, needles) in EVENT_DEFEAT_PATTERNS {
        if needles.iter().any(|n| low.contains(n)) {
            return Some(LiveLineEvent::EventKill {
                event_id,
                label,
                text: clean.to_string(),
            });
        }
    }
    if low.contains("has joined") || low.contains("присоединился") || low.contains("присоединилась") {
        let player = RE_JOIN
            .captures(clean)
            .map(|c| c[1].trim().to_string())
            .unwrap_or_default();
        return Some(LiveLineEvent::PlayerJoin {
            player,
            text: clean.to_string(),
        });
    }
    if low.contains("has left") || low.contains("покинул") || low.contains("покинула") {
        let player = RE_LEAVE
            .captures(clean)
            .map(|c| c[1].trim().to_string())
            .unwrap_or_default();
        return Some(LiveLineEvent::PlayerLeave {
            player,
            text: clean.to_string(),
        });
    }
    if low.contains("listening on port") || low.contains("server started") || low.contains("сервер запущен") {
        return Some(LiveLineEvent::Ready);
    }
    if low.contains("world saved") || low.contains("мир сохранён") || low.contains("мир сохранен") {
        return Some(LiveLineEvent::Saved { text: clean.to_string() });
    }
    for &(kind, label, needles) in ALERT_PATTERNS {
        if needles.iter().any(|n| low.contains(n)) {
            return Some(LiveLineEvent::Alert {
                kind,
                label,
                text: clean.to_string(),
            });
        }
    }
    None
}

fn find_tshock_server_exe(custom_path: Option<&str>) -> Option<PathBuf> {
    let mut cands: Vec<PathBuf> = Vec::new();
    if let Some(cp) = custom_path {
        let p = PathBuf::from(cp.trim());
        if p.is_file() {
            return Some(p);
        }
        if p.is_dir() {
            cands.push(p.join("TShock.Server.exe"));
            cands.push(p.join("TerrariaServer.exe"));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            cands.push(dir.join("tshock").join("TShock.Server.exe"));
            cands.push(dir.join("TShock").join("TShock.Server.exe"));
            cands.push(dir.join("TShock.Server.exe"));
        }
    }
    if let Some(docs) = crate::terraria_save::get_documents_dir() {
        cands.push(docs.join("My Games").join("Terraria").join("TShock").join("TShock.Server.exe"));
        cands.push(docs.join("TShock").join("TShock.Server.exe"));
    }
    cands.into_iter().find(|p| p.is_file())
}

struct LiveInner {
    child: Option<Child>,
    engine: String,
    custom_tshock_path: Option<String>,
    world_path: Option<String>,
    world_id: Option<String>,
    world_name: Option<String>,
    port: u16,
    steam: bool,
    ready: bool,
    started_at: i64,
    last_auto_save: Option<Instant>,
    players: HashSet<String>,
    events: VecDeque<Value>,
    last_error: Option<String>,
}

pub struct LiveServerManager {
    inner: Arc<Mutex<LiveInner>>,
    on_boss_kill: Arc<dyn Fn(&str, &str, Option<&str>) + Send + Sync>,
    on_event_kill: Arc<dyn Fn(&str, &str, Option<&str>) + Send + Sync>,
    on_world_saved: Arc<dyn Fn(Option<&str>) + Send + Sync>,
}

impl LiveServerManager {
    pub fn new(
        on_boss_kill: Arc<dyn Fn(&str, &str, Option<&str>) + Send + Sync>,
        on_event_kill: Arc<dyn Fn(&str, &str, Option<&str>) + Send + Sync>,
        on_world_saved: Arc<dyn Fn(Option<&str>) + Send + Sync>,
    ) -> Self {
        Self {
            inner: Arc::new(Mutex::new(LiveInner {
                child: None,
                engine: "vanilla".to_string(),
                custom_tshock_path: None,
                world_path: None,
                world_id: None,
                world_name: None,
                port: 7777,
                steam: true,
                ready: false,
                started_at: 0,
                last_auto_save: None,
                players: HashSet::new(),
                events: VecDeque::with_capacity(80),
                last_error: None,
            })),
            on_boss_kill,
            on_event_kill,
            on_world_saved,
        }
    }

    fn push_event(inner: &mut LiveInner, kind: &str, title: &str, text: &str) {
        let ev = json!({
            "id": format!("ev-{}-{}", now_sec(), inner.events.len()),
            "ts": now_sec(),
            "kind": kind,
            "title": title,
            "text": text,
        });
        inner.events.push_front(ev);
        while inner.events.len() > 80 {
            inner.events.pop_back();
        }
    }

    fn is_child_running(child: &mut Option<Child>) -> bool {
        if let Some(c) = child.as_mut() {
            matches!(c.try_wait(), Ok(None))
        } else {
            false
        }
    }

    pub fn is_running(&self) -> bool {
        let mut g = self.inner.lock().unwrap();
        Self::is_child_running(&mut g.child)
    }

    pub fn set_tshock_path(&self, path: Option<String>) {
        let mut g = self.inner.lock().unwrap();
        g.custom_tshock_path = path.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() { None } else { Some(t) }
        });
    }

    pub fn status(&self) -> Value {
        let exe = find_terraria_server_exe();
        let mut g = self.inner.lock().unwrap();
        let tshock_exe = find_tshock_server_exe(g.custom_tshock_path.as_deref());
        let running = Self::is_child_running(&mut g.child);
        let mut players: Vec<String> = if running {
            g.players.iter().cloned().collect()
        } else {
            Vec::new()
        };
        players.sort();
        let events: Vec<Value> = g.events.iter().take(40).cloned().collect();

        json!({
            "available": exe.is_some(),
            "serverExe": exe.map(|p| p.to_string_lossy().into_owned()),
            "tshockAvailable": tshock_exe.is_some(),
            "tshockExe": tshock_exe.map(|p| p.to_string_lossy().into_owned()),
            "tshockPath": g.custom_tshock_path.clone(),
            "engine": if running { g.engine.clone() } else { "vanilla".to_string() },
            "running": running,
            "ready": running && g.ready,
            "worldPath": if running { g.world_path.clone() } else { None },
            "worldId": if running { g.world_id.clone() } else { None },
            "worldName": if running { g.world_name.clone() } else { None },
            "port": g.port,
            "steam": g.steam,
            "startedAt": if running { g.started_at } else { 0 },
            "players": players,
            "events": events,
            "lastError": g.last_error.clone(),
        })
    }

    pub fn start(
        &self,
        world_path: &str,
        world_id: Option<String>,
        world_name: String,
        port: u16,
        password: &str,
        max_players: u16,
        steam: bool,
        use_tshock: bool,
    ) -> Result<Value, String> {
        let custom_ts = self.inner.lock().unwrap().custom_tshock_path.clone();
        let exe = if use_tshock {
            find_tshock_server_exe(custom_ts.as_deref())
                .ok_or_else(|| "TShock.Server.exe не найден — укажите папку с TShock в разделе «Прочее» или скачайте релиз TShock с GitHub.".to_string())?
        } else {
            find_terraria_server_exe()
                .ok_or_else(|| "TerrariaServer.exe не найден в библиотеках Steam.".to_string())?
        };
        let wp = Path::new(world_path);
        if !wp.is_file() {
            return Err(format!("Файл мира .wld не найден: {}", wp.display()));
        }
        let canon_wp = canonical_string(wp);
        let port = port.clamp(1024, 65535);
        let max_players = max_players.clamp(1, 16);

        let mut g = self.inner.lock().unwrap();
        if Self::is_child_running(&mut g.child) {
            return Err("Живой сервер уже запущен — сначала остановите текущий.".to_string());
        }

        let mut cmd = Command::new(&exe);
        cmd.arg("-world")
            .arg(&canon_wp)
            .arg("-port")
            .arg(port.to_string())
            .arg("-maxplayers")
            .arg(max_players.to_string());
        if steam {
            cmd.arg("-steam").arg("-lobby").arg("friends");
        }
        if !password.trim().is_empty() {
            cmd.arg("-pass").arg(password.trim());
        }
        if let Some(parent) = exe.parent() {
            cmd.current_dir(parent);
        }
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Не удалось запустить TerrariaServer.exe: {}", e))?;
        let stdout = child.stdout.take().ok_or_else(|| "Нет stdout канала сервера".to_string())?;

        g.child = Some(child);
        g.engine = if use_tshock { "tshock".to_string() } else { "vanilla".to_string() };
        g.world_path = Some(canon_wp);
        g.world_id = world_id;
        g.world_name = Some(world_name.clone());
        g.port = port;
        g.steam = steam;
        g.ready = false;
        g.started_at = now_sec();
        g.players.clear();
        g.events.clear();
        g.last_error = None;
        Self::push_event(
            &mut g,
            "info",
            "Запуск сервера",
            &format!("Загружаем мир «{}» ({})...", world_name, if steam { "Steam Friends" } else { "LAN" }),
        );
        drop(g);

        let inner_arc = Arc::clone(&self.inner);
        let on_boss = Arc::clone(&self.on_boss_kill);
        let on_event = Arc::clone(&self.on_event_kill);
        let on_saved = Arc::clone(&self.on_world_saved);

        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf) {
                    Ok(0) => break,
                    Ok(_) => {
                        let line = String::from_utf8_lossy(&buf).trim().to_string();
                        if let Some(ev) = parse_live_line(&line) {
                            match ev {
                                LiveLineEvent::Ready => {
                                    let mut g = inner_arc.lock().unwrap();
                                    g.ready = true;
                                    let p = g.port;
                                    Self::push_event(&mut g, "ready", "Сервер онлайн", &format!("Можно заходить через Steam или 127.0.0.1:{}", p));
                                }
                                LiveLineEvent::BossKill { boss_id, label, text } => {
                                    let wid = {
                                        let mut g = inner_arc.lock().unwrap();
                                        Self::push_event(&mut g, "boss_kill", &format!("Босс повержен: {}", label), &text);
                                        let should_save = g
                                            .last_auto_save
                                            .map(|t| t.elapsed() > Duration::from_secs(3))
                                            .unwrap_or(true);
                                        if should_save {
                                            g.last_auto_save = Some(Instant::now());
                                            if let Some(ref mut c) = g.child {
                                                if let Some(ref mut stdin) = c.stdin {
                                                    let _ = stdin.write_all(b"save\r\n");
                                                    let _ = stdin.flush();
                                                }
                                            }
                                        }
                                        g.world_id.clone()
                                    };
                                    on_boss(boss_id, label, wid.as_deref());
                                }
                                LiveLineEvent::EventKill { event_id, label, text } => {
                                    let wid = {
                                        let mut g = inner_arc.lock().unwrap();
                                        Self::push_event(&mut g, "event_kill", &format!("Событие пройдено: {}", label), &text);
                                        let should_save = g
                                            .last_auto_save
                                            .map(|t| t.elapsed() > Duration::from_secs(3))
                                            .unwrap_or(true);
                                        if should_save {
                                            g.last_auto_save = Some(Instant::now());
                                            if let Some(ref mut c) = g.child {
                                                if let Some(ref mut stdin) = c.stdin {
                                                    let _ = stdin.write_all(b"save\r\n");
                                                    let _ = stdin.flush();
                                                }
                                            }
                                        }
                                        g.world_id.clone()
                                    };
                                    on_event(event_id, label, wid.as_deref());
                                }
                                LiveLineEvent::PlayerJoin { player, text } => {
                                    let mut g = inner_arc.lock().unwrap();
                                    if !player.is_empty() {
                                        g.players.insert(player.clone());
                                    }
                                    Self::push_event(&mut g, "player_join", &format!("Зашёл игрок: {}", if player.is_empty() { "Игрок" } else { &player }), &text);
                                }
                                LiveLineEvent::PlayerLeave { player, text } => {
                                    let mut g = inner_arc.lock().unwrap();
                                    if !player.is_empty() {
                                        g.players.remove(&player);
                                    }
                                    Self::push_event(&mut g, "player_leave", &format!("Вышел игрок: {}", if player.is_empty() { "Игрок" } else { &player }), &text);
                                }
                                LiveLineEvent::Saved { text } => {
                                    let wid = {
                                        let mut g = inner_arc.lock().unwrap();
                                        Self::push_event(&mut g, "saved", "Мир сохранён", &text);
                                        g.world_id.clone()
                                    };
                                    on_saved(wid.as_deref());
                                }
                                LiveLineEvent::Alert { kind, label, text } => {
                                    let mut g = inner_arc.lock().unwrap();
                                    Self::push_event(&mut g, kind, label, &text);
                                }
                            }
                        }
                    }
                    Err(e) => {
                        let mut g = inner_arc.lock().unwrap();
                        g.last_error = Some(e.to_string());
                        break;
                    }
                }
            }
            let mut g = inner_arc.lock().unwrap();
            g.ready = false;
            g.players.clear();
            Self::push_event(&mut g, "info", "Сервер остановлен", "Процесс TerrariaServer.exe завершён.");
        });

        Ok(self.status())
    }

    pub fn save_now(&self) -> bool {
        let mut g = self.inner.lock().unwrap();
        if let Some(ref mut c) = g.child {
            if let Some(ref mut stdin) = c.stdin {
                if stdin.write_all(b"save\r\n").is_ok() && stdin.flush().is_ok() {
                    g.last_auto_save = Some(Instant::now());
                    Self::push_event(&mut g, "info", "Сохранение", "Отправлена команда сохранения мира на диск...");
                    return true;
                }
            }
        }
        false
    }

    pub fn send_command(&self, raw_cmd: &str, label: &str) -> Result<Value, String> {
        let mut g = self.inner.lock().unwrap();
        let Some(ref mut c) = g.child else {
            return Err("Живой сервер не запущен — сначала запустите мир в режиме «Живой эфир»".to_string());
        };
        let Some(ref mut stdin) = c.stdin else {
            return Err("Консоль сервера недоступна".to_string());
        };
        let line = format!("{}\r\n", raw_cmd.trim());
        stdin
            .write_all(line.as_bytes())
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("Ошибка отправки команды серверу: {}", e))?;
        Self::push_event(&mut g, "info", label, raw_cmd.trim());
        drop(g);
        Ok(self.status())
    }

    pub fn stop(&self) -> Value {
        let mut child_opt = {
            let mut g = self.inner.lock().unwrap();
            let was_running = g.child.is_some();
            if was_running {
                Self::push_event(&mut g, "info", "Остановка", "Сохраняем мир и останавливаем сервер...");
            }
            if let Some(ref mut c) = g.child {
                if let Some(ref mut stdin) = c.stdin {
                    let _ = stdin.write_all(b"exit\r\n");
                    let _ = stdin.flush();
                }
            }
            g.child.take()
        };

        if let Some(ref mut child) = child_opt {
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline {
                if let Ok(Some(_)) = child.try_wait() {
                    break;
                }
                thread::sleep(Duration::from_millis(120));
            }
            if let Ok(None) = child.try_wait() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }

        let mut g = self.inner.lock().unwrap();
        g.ready = false;
        g.players.clear();
        drop(g);
        self.status()
    }
}
