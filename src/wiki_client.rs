use once_cell::sync::Lazy;
use regex::Regex;
use reqwest::Client;
use rusqlite::{params, Connection};
use scraper::{ElementRef, Html, Node, Selector};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::{Notify, Semaphore};
use url::Url;

use crate::search_engine::SEARCH_ENGINE;

const USER_AGENT: &str = "TerrariaCompanionApp/2.0 (Rust Native Desktop Helper for Terraria 1.4.5)";
const ARTICLE_TTL_SECONDS: i64 = 14 * 24 * 3600;
const SEARCH_TTL_SECONDS: i64 = 24 * 3600;

static RE_SPACES: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
static RE_CRIT_TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());
static RE_CRIMTANE: Lazy<Regex> = Lazy::new(|| Regex::new(r"([Бб])а\u{0301}?грота(\u{0301}?)н").unwrap());
static RE_STACK_DIGIT: Lazy<Regex> = Lazy::new(|| Regex::new(r"^Stack digit (\d)\.png$").unwrap());
static RE_DIGIT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(\d+)").unwrap());
static RE_SIGNED_INT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(-?\d+)").unwrap());
static RE_WIKI_RU: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(?:https?://terraria\.wiki\.gg)?/ru/wiki/([^#?]+)").unwrap());
static RE_WIKI_EN: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(?:https?://terraria\.wiki\.gg)?/wiki/([^#?]+)").unwrap());
static RE_LL_PATH: Lazy<Regex> = Lazy::new(|| Regex::new(r"/(?:ru/)?wiki/([^#?]+)").unwrap());
static RE_BUY_PHRASE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:купить\s+у|прода[её]тся\s+у|приобрести\s+у|прода[её]т|bought\s+from|purchased\s+from|sold\s+by)\s*([^.;]{0,160})").unwrap()
});
static RE_NORM_CMP: Lazy<Regex> = Lazy::new(|| Regex::new(r#"[«»"'()\[\]]"#).unwrap());
static RE_BOILERPLATE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^[^—–-]+?[—–-]\s*(?:это\s+)?[^,.]+?,\s*котор(?:ый|ая|ое|ые)\s+").unwrap()
});
static RE_ALNUM: Lazy<Regex> = Lazy::new(|| Regex::new(r"[^а-яА-ЯёЁa-zA-Z0-9]").unwrap());

fn sel(s: &str) -> Selector {
    Selector::parse(s).unwrap()
}

fn now_sec() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn sha256_hex(s: &str) -> String {
    let mut h = Sha256::new();
    h.update(s.as_bytes());
    hex::encode(h.finalize())
}

fn wiki_base_url(lang: &str) -> &'static str {
    if lang == "en" {
        "https://terraria.wiki.gg/wiki/"
    } else {
        "https://terraria.wiki.gg/ru/wiki/"
    }
}

fn wiki_api_url(lang: &str) -> &'static str {
    if lang == "en" {
        "https://terraria.wiki.gg/api.php"
    } else {
        "https://terraria.wiki.gg/ru/api.php"
    }
}

pub fn rename_crimtane(text: &str) -> String {
    let low = text.to_lowercase();
    if !low.contains("багротан") && !low.contains("багрота\u{0301}н") && !low.contains("ба\u{0301}гротан") {
        return text.to_string();
    }
    RE_CRIMTANE
        .replace_all(text, |caps: &regex::Captures| {
            let lead = if &caps[1] == "Б" { "К" } else { "к" };
            format!("{}римта{}н", lead, &caps[2])
        })
        .into_owned()
}

fn collapse_ws(s: &str) -> String {
    RE_SPACES.replace_all(s.trim(), " ").into_owned()
}

fn elem_text(el: ElementRef<'_>) -> String {
    let raw: String = el.text().collect();
    collapse_ws(&raw)
}

fn has_class(el: ElementRef<'_>, cls: &str) -> bool {
    el.value().classes().any(|c| c == cls)
}

fn should_skip_element(el: ElementRef<'_>) -> bool {
    let name = el.value().name();
    if matches!(name, "script" | "style" | "noscript") {
        return true;
    }
    if el.value().id() == Some("toc") {
        return true;
    }
    for bad in [
        "mw-editsection",
        "navbox",
        "master-template",
        "mw-empty-elt",
        "toc",
        "noprint",
        "history",
        "navigation-not-searchable",
        "mw-references-wrap",
        "message-box",
        "msgbox-template-exclusive",
        "mbox",
        "dablink",
        "eico",
        "infobox",
    ] {
        if has_class(el, bad) {
            return true;
        }
    }
    if name == "span" && has_class(el, "id") {
        return true;
    }
    if name == "sup" && has_class(el, "reference") {
        return true;
    }
    false
}

fn norm_title_cmp(text: &str) -> String {
    let low = text.to_lowercase().replace('ё', "е");
    let stripped = RE_NORM_CMP.replace_all(&low, " ");
    collapse_ws(&stripped)
}

fn titles_match(res_name: &str, res_title: &str, page_title: &str) -> bool {
    let pt = norm_title_cmp(page_title);
    if pt.is_empty() {
        return false;
    }
    let pt_words: Vec<&str> = pt.split_whitespace().collect();
    for cand_raw in [res_name, res_title] {
        let cand = norm_title_cmp(cand_raw);
        if cand.is_empty() {
            continue;
        }
        if cand == pt {
            return true;
        }
        let c_words: Vec<&str> = cand.split_whitespace().collect();
        if c_words.len() == pt_words.len() && !pt_words.is_empty() {
            let ok = pt_words.iter().zip(c_words.iter()).all(|(pw, cw)| {
                if pw == cw {
                    return true;
                }
                let pc: Vec<char> = pw.chars().collect();
                let cc: Vec<char> = cw.chars().collect();
                if pc.len() >= 4 && cc.len() >= 4 {
                    let pref = pc.len().min(cc.len()).saturating_sub(2).max(4).min(pc.len()).min(cc.len());
                    pc[..pref] == cc[..pref]
                } else {
                    false
                }
            });
            if ok {
                return true;
            }
        }
    }
    false
}

#[derive(Debug, Clone)]
struct RecipeItem {
    name: String,
    title: String,
    lang: String,
    img: String,
    qty: i32,
}

#[derive(Default)]
struct RenderCtx {
    img_index: usize,
    craft_count: usize,
    craft_stations: Vec<Value>,
    seen_st_names: HashSet<String>,
    craft_station_text: String,
    shimmer_from: Vec<Value>,
    seen_shimmer: HashSet<String>,
    last_sub_heading: String,
}

struct InflightSlot {
    notify: Notify,
    result: Mutex<Option<Result<Value, String>>>,
}

pub struct WikiClient {
    img_cache_dir: PathBuf,
    db: Mutex<Connection>,
    http: Client,
    img_sem: Arc<Semaphore>,
    inflight: Mutex<HashMap<String, Arc<InflightSlot>>>,
    sprite_misses: Mutex<HashMap<String, i64>>,
}

impl WikiClient {
    pub fn new(data_dir: &Path) -> Self {
        let _ = fs::create_dir_all(data_dir);
        let img_cache_dir = data_dir.join("img_cache");
        let _ = fs::create_dir_all(&img_cache_dir);
        let db_path = data_dir.join("wiki_cache.db");
        let conn = Connection::open(&db_path).expect("open wiki_cache.db");
        let _ = conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS cache (
                 cache_key TEXT PRIMARY KEY,
                 payload TEXT NOT NULL,
                 created_at INTEGER NOT NULL
             );",
        );

        let http = Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(24))
            .pool_idle_timeout(Duration::from_secs(12))
            .pool_max_idle_per_host(8)
            .gzip(true)
            .brotli(true)
            .deflate(true)
            .build()
            .expect("reqwest client");

        Self {
            img_cache_dir,
            db: Mutex::new(conn),
            http,
            img_sem: Arc::new(Semaphore::new(8)),
            inflight: Mutex::new(HashMap::new()),
            sprite_misses: Mutex::new(HashMap::new()),
        }
    }

    fn cache_get(&self, key: &str, ttl: i64) -> Option<Value> {
        let conn = self.db.lock().unwrap();
        let row: Option<(String, i64)> = conn
            .query_row(
                "SELECT payload, created_at FROM cache WHERE cache_key = ?1",
                params![key],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .ok();
        if let Some((payload, created_at)) = row {
            if now_sec() - created_at <= ttl {
                return serde_json::from_str(&payload).ok();
            }
        }
        None
    }

    fn cache_set(&self, key: &str, val: &Value) {
        if let Ok(payload) = serde_json::to_string(val) {
            let conn = self.db.lock().unwrap();
            let _ = conn.execute(
                "REPLACE INTO cache (cache_key, payload, created_at) VALUES (?1, ?2, ?3)",
                params![key, payload, now_sec()],
            );
        }
    }

    async fn http_get_retry(&self, url: &str, accept: &str, referer: Option<&str>) -> Result<(u16, String, Vec<u8>), String> {
        let mut last_err = String::new();
        for attempt in 0..4u32 {
            let mut req = self.http.get(url).header("Accept", accept);
            if let Some(rf) = referer {
                req = req.header("Referer", rf);
            }
            match req.send().await {
                Ok(resp) => {
                    let status = resp.status().as_u16();
                    let ct = resp
                        .headers()
                        .get("content-type")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("")
                        .to_string();
                    let retry_after = resp
                        .headers()
                        .get("retry-after")
                        .and_then(|v| v.to_str().ok())
                        .and_then(|s| s.parse::<f64>().ok());

                    if matches!(status, 429 | 500 | 502 | 503 | 504 | 520 | 522 | 524) && attempt < 3 {
                        let delay = retry_after
                            .map(|d| d.clamp(0.35, 3.5))
                            .unwrap_or_else(|| 0.45 * (attempt + 1) as f64);
                        tokio::time::sleep(Duration::from_secs_f64(delay)).await;
                        continue;
                    }
                    match resp.bytes().await {
                        Ok(bytes) => return Ok((status, ct, bytes.to_vec())),
                        Err(e) => {
                            last_err = e.to_string();
                            if attempt < 3 {
                                tokio::time::sleep(Duration::from_millis(400 * (attempt as u64 + 1))).await;
                                continue;
                            }
                        }
                    }
                }
                Err(e) => {
                    last_err = e.to_string();
                    if attempt < 3 {
                        tokio::time::sleep(Duration::from_millis(400 * (attempt as u64 + 1))).await;
                        continue;
                    }
                }
            }
        }
        Err(if last_err.is_empty() {
            "Не удалось выполнить HTTPS-запрос".to_string()
        } else {
            last_err
        })
    }

    async fn request_json(&self, lang: &str, params: &[(&str, String)]) -> Result<Value, String> {
        let mut url = Url::parse(wiki_api_url(lang)).map_err(|e| e.to_string())?;
        {
            let mut pairs = url.query_pairs_mut();
            pairs.append_pair("format", "json");
            for (k, v) in params {
                pairs.append_pair(k, v);
            }
        }
        let (status, _, bytes) = self.http_get_retry(url.as_str(), "application/json", None).await?;
        if status >= 400 {
            return Err(format!("Wiki API HTTP {}", status));
        }
        serde_json::from_slice(&bytes).map_err(|e| format!("JSON parse error: {}", e))
    }

    pub fn local_suggest(&self, query: &str, limit: usize) -> Vec<Value> {
        let q = query.trim();
        if q.is_empty() {
            return Vec::new();
        }
        let q_low = q.to_lowercase();
        let mut results = Vec::new();
        let mut seen = HashSet::new();

        {
            let conn = self.db.lock().unwrap();
            let keys: Vec<String> = conn
                .prepare("SELECT cache_key FROM cache WHERE cache_key LIKE 'article:v12:%' LIMIT 400")
                .ok()
                .and_then(|mut stmt| {
                    stmt.query_map([], |r| r.get::<_, String>(0))
                        .ok()
                        .map(|rows| rows.flatten().collect())
                })
                .unwrap_or_default();
            for ckey in keys {
                let parts: Vec<&str> = ckey.splitn(4, ':').collect();
                if parts.len() == 4 {
                    let (alang, atitle) = (parts[2], parts[3]);
                    if atitle.contains(&q_low) && seen.insert(atitle.to_string()) {
                        let mut chars = atitle.chars();
                        let disp = match chars.next() {
                            Some(c) => format!("{}{}", c.to_uppercase(), chars.as_str()),
                            None => atitle.to_string(),
                        };
                        results.push(json!({
                            "title": disp,
                            "en": "",
                            "snippet": "В локальном кэше — откроется мгновенно",
                            "lang": alang,
                            "cached": true,
                            "local": true,
                            "exact": atitle == q_low,
                        }));
                    }
                }
            }
        }

        for hit in SEARCH_ENGINE.search(q, limit) {
            let key = hit.ru.to_lowercase();
            if !seen.insert(key) {
                continue;
            }
            let snippet = if !hit.en.is_empty() && hit.en.to_lowercase() != hit.ru.to_lowercase() {
                format!("{} • {}", hit.en, hit.kind)
            } else {
                hit.kind.clone()
            };
            results.push(json!({
                "title": hit.ru,
                "en": hit.en,
                "snippet": snippet,
                "lang": "ru",
                "cached": false,
                "local": true,
                "exact": hit.exact,
            }));
            if results.len() >= limit {
                break;
            }
        }
        results.truncate(limit);
        results
    }

    pub async fn fetch_image(&self, raw_url: &str) -> Result<(Vec<u8>, String), String> {
        let parsed = Url::parse(raw_url).map_err(|_| "Недопустимый URL изображения".to_string())?;
        let host = parsed.host_str().unwrap_or("").to_lowercase();
        if !matches!(parsed.scheme(), "http" | "https")
            || !(host == "terraria.wiki.gg"
                || host.ends_with(".terraria.wiki.gg")
                || host == "wiki.gg"
                || host.ends_with(".wiki.gg"))
        {
            return Err("Недопустимый источник изображения".to_string());
        }

        let digest = sha256_hex(raw_url);
        let data_file = self.img_cache_dir.join(format!("{}.bin", digest));
        let meta_file = self.img_cache_dir.join(format!("{}.ct", digest));
        if data_file.is_file() && meta_file.is_file() {
            if let (Ok(bytes), Ok(ct)) = (fs::read(&data_file), fs::read_to_string(&meta_file)) {
                let ct = ct.trim();
                return Ok((bytes, if ct.is_empty() { "image/png".to_string() } else { ct.to_string() }));
            }
        }

        let _permit = self.img_sem.acquire().await.map_err(|e| e.to_string())?;
        let (status, ct_hdr, content) = self
            .http_get_retry(
                raw_url,
                "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
                Some("https://terraria.wiki.gg/"),
            )
            .await?;
        if status >= 400 {
            return Err(format!("HTTP {}", status));
        }
        let mut ct = ct_hdr.split(';').next().unwrap_or("").trim().to_string();
        if ct.is_empty() || ct == "application/octet-stream" {
            ct = mime_guess::from_path(parsed.path())
                .first_or_octet_stream()
                .essence_str()
                .to_string();
            if ct == "application/octet-stream" {
                ct = "image/png".to_string();
            }
        }
        let _ = fs::write(&data_file, &content);
        let _ = fs::write(&meta_file, &ct);
        Ok((content, ct))
    }

    async fn resolve_en_title(&self, title: &str) -> Option<String> {
        if let Some(hit) = SEARCH_ENGINE.resolve(title) {
            if !hit.en.is_empty() {
                return Some(hit.en);
            }
        }
        if title.is_ascii() {
            return Some(title.to_string());
        }
        if let Ok(data) = self
            .request_json(
                "ru",
                &[
                    ("action", "query".into()),
                    ("titles", title.into()),
                    ("redirects", "1".into()),
                    ("prop", "langlinks".into()),
                    ("lllang", "en".into()),
                ],
            )
            .await
        {
            if let Some(pages) = data["query"]["pages"].as_object() {
                for page in pages.values() {
                    if let Some(ll) = page["langlinks"].as_array().and_then(|a| a.first()) {
                        if let Some(s) = ll["*"].as_str() {
                            return Some(s.to_string());
                        }
                    }
                }
            }
        }
        None
    }

    pub async fn fetch_sprite_by_title(&self, title: &str) -> Result<(Vec<u8>, String), String> {
        let clean = title.replace(['«', '»'], "").trim().to_string();
        if clean.is_empty() {
            return Err("NOT_FOUND".to_string());
        }
        let key_norm = clean.to_lowercase();
        let digest = sha256_hex(&format!("sprite:v1:{}", key_norm));
        let data_file = self.img_cache_dir.join(format!("spr_{}.bin", digest));
        let meta_file = self.img_cache_dir.join(format!("spr_{}.ct", digest));

        if data_file.is_file() && meta_file.is_file() {
            if let (Ok(bytes), Ok(ct)) = (fs::read(&data_file), fs::read_to_string(&meta_file)) {
                let ct = ct.trim();
                return Ok((bytes, if ct.is_empty() { "image/png".to_string() } else { ct.to_string() }));
            }
        }

        if let Some(&ts) = self.sprite_misses.lock().unwrap().get(&key_norm) {
            if now_sec() - ts < 1800 {
                return Err("NOT_FOUND".to_string());
            }
        }

        let en_title = match self.resolve_en_title(&clean).await {
            Some(t) => t,
            None => {
                self.sprite_misses.lock().unwrap().insert(key_norm, now_sec());
                return Err("NOT_FOUND".to_string());
            }
        };

        let mut variants = vec![
            format!("{}.png", en_title),
            format!("{} (item).png", en_title),
            format!("{} (equipped).png", en_title),
        ];
        let base_no_paren = Regex::new(r"\s*\([^)]*\)$")
            .unwrap()
            .replace(&en_title, "")
            .trim()
            .to_string();
        if !base_no_paren.is_empty() && base_no_paren != en_title {
            variants.push(format!("{}.png", base_no_paren));
        }

        let mut found: Option<(Vec<u8>, String)> = None;
        for fname in variants {
            let fname_u = fname.replace(' ', "_");
            let enc = urlencoding::encode(&fname_u);
            let url = format!("https://terraria.wiki.gg/images/{}", enc);
            let _permit = self.img_sem.acquire().await.map_err(|e| e.to_string())?;
            if let Ok((st, ct_hdr, raw)) = self
                .http_get_retry(&url, "image/*,*/*;q=0.8", Some("https://terraria.wiki.gg/"))
                .await
            {
                if st == 200 && raw.len() > 50 && ct_hdr.contains("image") {
                    let ct = ct_hdr.split(';').next().unwrap_or("image/png").trim().to_string();
                    found = Some((raw, ct));
                    break;
                }
            }
        }

        if found.is_none() {
            if let Ok(img_data) = self
                .request_json(
                    "en",
                    &[
                        ("action", "query".into()),
                        ("titles", en_title.clone()),
                        ("redirects", "1".into()),
                        ("prop", "images".into()),
                        ("imlimit", "30".into()),
                    ],
                )
                .await
            {
                let first_word = base_no_paren.to_lowercase().split_whitespace().next().unwrap_or("").to_string();
                if let Some(pages) = img_data["query"]["pages"].as_object() {
                    'outer: for page in pages.values() {
                        if let Some(imgs) = page["images"].as_array() {
                            for im in imgs {
                                let fn_raw = im["title"].as_str().unwrap_or("");
                                let fname = fn_raw.split_once(':').map(|x| x.1).unwrap_or(fn_raw);
                                let low = fname.to_lowercase();
                                if low.ends_with(".png")
                                    && !first_word.is_empty()
                                    && low.contains(&first_word)
                                    && !["demo", "only", "old", "map icon", "achievement", "banner", "trophy", "relic"]
                                        .iter()
                                        .any(|b| low.contains(b))
                                {
                                    let fname_u = fname.replace(' ', "_");
                                    let enc = urlencoding::encode(&fname_u);
                                    let url = format!("https://terraria.wiki.gg/images/{}", enc);
                                    let _permit = self.img_sem.acquire().await.map_err(|e| e.to_string())?;
                                    if let Ok((st, ct_hdr, raw)) = self
                                        .http_get_retry(&url, "image/*,*/*;q=0.8", Some("https://terraria.wiki.gg/"))
                                        .await
                                    {
                                        if st == 200 && raw.len() > 50 {
                                            let ct = ct_hdr.split(';').next().unwrap_or("image/png").trim().to_string();
                                            found = Some((raw, ct));
                                            break 'outer;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        match found {
            Some((raw, ct)) => {
                let _ = fs::write(&data_file, &raw);
                let _ = fs::write(&meta_file, &ct);
                Ok((raw, ct))
            }
            None => {
                self.sprite_misses.lock().unwrap().insert(key_norm, now_sec());
                Err("NOT_FOUND".to_string())
            }
        }
    }

    pub async fn search(&self, query: &str, lang: &str, limit: usize) -> Value {
        let q = query.trim();
        let lang = if lang == "en" { "en" } else { "ru" };
        if q.is_empty() {
            return json!({"query": q, "lang": lang, "results": [], "fallbackUsed": false});
        }
        let cache_key = format!("search:v4:{}:{}:{}", lang, limit, q.to_lowercase());
        if let Some(cached) = self.cache_get(&cache_key, SEARCH_TTL_SECONDS) {
            return cached;
        }

        let mut prefixed = Vec::new();
        let mut seen_titles = HashSet::new();
        for hit in SEARCH_ENGINE.search(q, 4) {
            if matches!(hit.kind.as_str(), "Раздел" | "Механика" | "Босс") && hit.score >= 85.0 {
                let t_val = if lang == "en" && !hit.en.is_empty() {
                    hit.en.clone()
                } else {
                    hit.ru.clone()
                };
                if !t_val.is_empty() && seen_titles.insert(t_val.to_lowercase()) {
                    let snip = if !hit.en.is_empty() && hit.en.to_lowercase() != t_val.to_lowercase() {
                        format!("{} • {}", hit.kind, hit.en)
                    } else {
                        hit.kind.clone()
                    };
                    prefixed.push(json!({
                        "title": t_val,
                        "snippet": snip,
                        "lang": lang,
                        "url": format!("{}{}", wiki_base_url(lang), urlencoding::encode(&t_val.replace(' ', "_"))),
                        "exact": hit.score >= 95.0,
                    }));
                }
            }
        }

        let mut results = self.search_single_lang(q, lang, limit).await;
        let mut fallback_used = false;
        if results.is_empty() && prefixed.is_empty() {
            let other = if lang == "ru" { "en" } else { "ru" };
            let alt = self.search_single_lang(q, other, limit).await;
            if !alt.is_empty() {
                results = alt;
                fallback_used = true;
            }
        }

        let mut merged = prefixed;
        for item in results {
            let low = item["title"].as_str().unwrap_or("").to_lowercase();
            if seen_titles.insert(low) {
                merged.push(item);
            }
            if merged.len() >= limit {
                break;
            }
        }

        let payload = json!({
            "query": q,
            "lang": lang,
            "results": merged,
            "fallbackUsed": fallback_used,
        });
        if !payload["results"].as_array().map(|a| a.is_empty()).unwrap_or(true) {
            self.cache_set(&cache_key, &payload);
        }
        payload
    }

    async fn search_single_lang(&self, q: &str, lang: &str, limit: usize) -> Vec<Value> {
        let mut results = Vec::new();
        let mut seen = HashSet::new();
        let data = match self
            .request_json(
                lang,
                &[
                    ("action", "query".into()),
                    ("list", "prefixsearch|search".into()),
                    ("pssearch", q.into()),
                    ("psnamespace", "0".into()),
                    ("pslimit", limit.min(6).to_string()),
                    ("srsearch", q.into()),
                    ("srnamespace", "0".into()),
                    ("srlimit", limit.to_string()),
                    ("srprop", "snippet".into()),
                ],
            )
            .await
        {
            Ok(d) => d,
            Err(_) => return results,
        };

        let sr_items = data["query"]["search"].as_array().cloned().unwrap_or_default();
        let ps_items = data["query"]["prefixsearch"].as_array().cloned().unwrap_or_default();
        let mut snippet_map: HashMap<String, String> = HashMap::new();
        for it in &sr_items {
            if let Some(t) = it["title"].as_str() {
                let raw = it["snippet"].as_str().unwrap_or("");
                let cleaned = collapse_ws(&RE_CRIT_TAG.replace_all(raw, ""));
                snippet_map.insert(t.to_string(), cleaned);
            }
        }

        let is_junk = |t: &str| {
            let low = t.to_lowercase();
            low.starts_with("устаревшее:")
                || low.starts_with("legacy:")
                || low.ends_with("/row")
                || low.ends_with("/ряд")
                || low.ends_with("/table")
                || low.ends_with("/doc")
                || low.contains("/row/")
        };

        for item in ps_items {
            if let Some(title) = item["title"].as_str() {
                if !is_junk(title) && seen.insert(title.to_string()) {
                    let disp_title = if lang == "ru" { rename_crimtane(title) } else { title.to_string() };
                    let raw_snip = snippet_map.get(title).cloned().unwrap_or_default();
                    let disp_snip = if lang == "ru" { rename_crimtane(&raw_snip) } else { raw_snip };
                    let exact = disp_title.eq_ignore_ascii_case(q)
                        || disp_title.to_lowercase() == q.to_lowercase()
                        || title.to_lowercase() == q.to_lowercase();
                    results.push(json!({
                        "title": disp_title,
                        "snippet": disp_snip,
                        "lang": lang,
                        "url": format!("{}{}", wiki_base_url(lang), urlencoding::encode(&title.replace(' ', "_"))),
                        "exact": exact,
                    }));
                }
            }
        }

        for item in sr_items {
            if results.len() >= limit {
                break;
            }
            if let Some(title) = item["title"].as_str() {
                if !is_junk(title) && seen.insert(title.to_string()) {
                    let disp_title = if lang == "ru" { rename_crimtane(title) } else { title.to_string() };
                    let raw_snip = snippet_map.get(title).cloned().unwrap_or_default();
                    let disp_snip = if lang == "ru" { rename_crimtane(&raw_snip) } else { raw_snip };
                    let exact = disp_title.to_lowercase() == q.to_lowercase() || title.to_lowercase() == q.to_lowercase();
                    results.push(json!({
                        "title": disp_title,
                        "snippet": disp_snip,
                        "lang": lang,
                        "url": format!("{}{}", wiki_base_url(lang), urlencoding::encode(&title.replace(' ', "_"))),
                        "exact": exact,
                    }));
                }
            }
        }
        results
    }

    async fn fetch_cdn_page(&self, title: &str, lang: &str) -> Option<Value> {
        let mut enc = String::new();
        for ch in title.replace(' ', "_").chars() {
            if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '.' | '/' | '(' | ')' | ':' | ',' | '\'' | '!') {
                enc.push(ch);
            } else {
                let mut buf = [0u8; 4];
                for &b in ch.encode_utf8(&mut buf).as_bytes() {
                    enc.push_str(&format!("%{:02X}", b));
                }
            }
        }
        let url = format!("{}{}", wiki_base_url(lang), enc);
        let (status, _, raw) = self
            .http_get_retry(&url, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8", None)
            .await
            .ok()?;

        if status == 404 {
            return Some(json!({"error": {"code": "missingtitle", "info": "Статья не найдена на Terraria Wiki"}}));
        }
        if status != 200 || raw.is_empty() {
            return None;
        }

        let html_doc = String::from_utf8_lossy(&raw).into_owned();
        let doc = Html::parse_document(&html_doc);
        if doc.select(&sel(".noarticletext")).next().is_some() {
            return Some(json!({"error": {"code": "missingtitle", "info": "Статья не найдена на Terraria Wiki"}}));
        }

        let content = doc
            .select(&sel("#mw-content-text > .mw-parser-output"))
            .next()
            .or_else(|| doc.select(&sel("#mw-content-text .mw-parser-output")).next())?;

        let resolved_title = doc
            .select(&sel("#firstHeading"))
            .next()
            .map(elem_text)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| title.to_string());

        let other = if lang == "ru" { "en" } else { "ru" };
        let mut langlinks = Vec::new();
        let ll_sel1 = sel(&format!("li.interlanguage-link.interwiki-{} a", other));
        let ll_sel2 = sel(&format!("a.interlanguage-link-target[lang=\"{}\"]", other));
        if let Some(ll_el) = doc.select(&ll_sel1).next().or_else(|| doc.select(&ll_sel2).next()) {
            if let Some(href) = ll_el.value().attr("href") {
                if let Some(cap) = RE_LL_PATH.captures(href) {
                    let dec = urlencoding::decode(&cap[1]).unwrap_or_else(|_| cap[1].into());
                    let other_title = dec.replace('_', " ").trim().to_string();
                    if !other_title.is_empty() {
                        langlinks.push(json!({"lang": other, "*": other_title}));
                    }
                }
            }
        }

        Some(json!({
            "parse": {
                "title": resolved_title,
                "text": {"*": content.html()},
                "langlinks": langlinks,
            }
        }))
    }

    async fn fetch_parse(&self, title: &str, lang: &str) -> Result<Value, String> {
        if let Some(cdn) = self.fetch_cdn_page(title, lang).await {
            return Ok(cdn);
        }
        self.request_json(
            lang,
            &[
                ("action", "parse".into()),
                ("page", title.into()),
                ("prop", "text|sections|langlinks|displaytitle".into()),
                ("redirects", "1".into()),
                ("disableeditsection", "1".into()),
            ],
        )
        .await
    }

    pub async fn get_article(&self, title: &str, lang: &str, refresh: bool) -> Result<Value, String> {
        let clean_title = title.trim();
        let lang = if lang == "en" { "en" } else { "ru" };
        if clean_title.is_empty() {
            return Err("Пустое название статьи".to_string());
        }
        let cache_key = format!("article:v12:{}:{}", lang, clean_title.to_lowercase());
        if !refresh {
            if let Some(mut cached) = self.cache_get(&cache_key, ARTICLE_TTL_SECONDS) {
                cached["cached"] = json!(true);
                return Ok(cached);
            }
        }

        // Deduplicate concurrent requests for the same article
        let (slot, is_owner) = if !refresh {
            let mut map = self.inflight.lock().unwrap();
            if let Some(existing) = map.get(&cache_key) {
                (Arc::clone(existing), false)
            } else {
                let s = Arc::new(InflightSlot {
                    notify: Notify::new(),
                    result: Mutex::new(None),
                });
                map.insert(cache_key.clone(), Arc::clone(&s));
                (s, true)
            }
        } else {
            (
                Arc::new(InflightSlot {
                    notify: Notify::new(),
                    result: Mutex::new(None),
                }),
                true,
            )
        };

        if !is_owner {
            let _ = tokio::time::timeout(Duration::from_secs(35), slot.notify.notified()).await;
            if let Some(res) = slot.result.lock().unwrap().clone() {
                return res.map(|mut v| {
                    v["cached"] = json!(true);
                    v
                });
            }
        }

        let res = self.load_article_uncached(clean_title, lang, &cache_key).await;
        if is_owner {
            *slot.result.lock().unwrap() = Some(res.clone());
            slot.notify.notify_waiters();
            if !refresh {
                let mut map = self.inflight.lock().unwrap();
                if map.get(&cache_key).map(|s| Arc::ptr_eq(s, &slot)).unwrap_or(false) {
                    map.remove(&cache_key);
                }
            }
        }
        res
    }

    async fn load_article_uncached(&self, clean_title: &str, init_lang: &str, cache_key: &str) -> Result<Value, String> {
        let mut lang = init_lang.to_string();
        let mut data = self.fetch_parse(clean_title, &lang).await?;

        if data.get("error").is_some() && lang == "ru" && clean_title.to_lowercase().contains("кримтан") {
            let alt_crim = Regex::new(r"([Кк])римтан")
                .unwrap()
                .replace_all(clean_title, |c: &regex::Captures| {
                    format!("{}агротан", if &c[1] == "К" { "Б" } else { "б" })
                })
                .into_owned();
            if alt_crim != clean_title {
                if let Ok(trial) = self.fetch_parse(&alt_crim, &lang).await {
                    if trial.get("parse").is_some() {
                        data = trial;
                    }
                }
            }
        }

        if data.get("error").is_some() {
            if let Some(resolved) = SEARCH_ENGINE.resolve(clean_title) {
                let cand_primary = if lang == "ru" { &resolved.ru } else { &resolved.en };
                let cand_secondary = if lang == "ru" { &resolved.en } else { &resolved.ru };
                if !cand_primary.is_empty() && cand_primary.to_lowercase() != clean_title.to_lowercase() {
                    if let Ok(trial) = self.fetch_parse(cand_primary, &lang).await {
                        if trial.get("parse").is_some() {
                            data = trial;
                        }
                    }
                }
                if data.get("error").is_some() && !cand_secondary.is_empty() {
                    let other = if lang == "ru" { "en" } else { "ru" };
                    if let Ok(trial2) = self.fetch_parse(cand_secondary, other).await {
                        if trial2.get("parse").is_some() {
                            let ll_target = trial2["parse"]["langlinks"]
                                .as_array()
                                .and_then(|arr| {
                                    arr.iter()
                                        .find(|l| l["lang"].as_str() == Some(lang.as_str()))
                                        .and_then(|l| l["*"].as_str())
                                        .map(|s| s.to_string())
                                });
                            if let Some(lt) = ll_target {
                                if let Ok(trial3) = self.fetch_parse(&lt, &lang).await {
                                    if trial3.get("parse").is_some() {
                                        data = trial3;
                                    }
                                }
                            }
                            if data.get("error").is_some() {
                                lang = other.to_string();
                                data = trial2;
                            }
                        }
                    }
                }
            }
        }

        if data.get("error").is_some() {
            let other = if lang == "ru" { "en" } else { "ru" };
            if let Ok(alt) = self.fetch_parse(clean_title, other).await {
                if alt.get("parse").is_some() {
                    lang = other.to_string();
                    data = alt;
                }
            }
            if data.get("error").is_some() {
                let mut sr = self.search_single_lang(clean_title, &lang, 3).await;
                if sr.is_empty() {
                    sr = self.search_single_lang(clean_title, other, 3).await;
                }
                if let Some(first) = sr.first() {
                    let flang = first["lang"].as_str().unwrap_or(&lang).to_string();
                    let ftitle = first["title"].as_str().unwrap_or("");
                    if let Ok(t) = self.fetch_parse(ftitle, &flang).await {
                        lang = flang;
                        data = t;
                    }
                }
            }
        }

        let parsed = data.get("parse").ok_or_else(|| {
            data["error"]["info"]
                .as_str()
                .unwrap_or("Статья не найдена на Terraria Wiki")
                .to_string()
        })?;

        let resolved_title = parsed["title"].as_str().unwrap_or(clean_title);
        let display_title = if lang == "ru" {
            rename_crimtane(resolved_title)
        } else {
            resolved_title.to_string()
        };
        let raw_html = parsed["text"]["*"].as_str().unwrap_or("");

        let (clean_html, sections, structured) = sanitize_wiki_html(raw_html, &lang, &display_title);

        let target_other = if lang == "ru" { "en" } else { "ru" };
        let other_lang_title = parsed["langlinks"]
            .as_array()
            .and_then(|arr| {
                arr.iter()
                    .find(|l| l["lang"].as_str() == Some(target_other))
                    .and_then(|l| l["*"].as_str())
                    .map(|s| s.to_string())
            });

        let result = json!({
            "title": display_title,
            "lang": lang,
            "url": format!("{}{}", wiki_base_url(&lang), urlencoding::encode(&resolved_title.replace(' ', "_"))),
            "otherLang": if other_lang_title.is_some() { json!(target_other) } else { Value::Null },
            "otherLangTitle": other_lang_title,
            "sections": sections,
            "structured": structured,
            "html": clean_html,
            "cached": false,
            "fetchedAt": now_sec(),
        });

        self.cache_set(cache_key, &result);
        let resolved_key = format!("article:v12:{}:{}", lang, display_title.to_lowercase());
        if resolved_key != cache_key {
            self.cache_set(&resolved_key, &result);
        }
        Ok(result)
    }

    pub async fn get_item_recipes(&self, title: &str, lang: &str) -> Result<Value, String> {
        let article = self.get_article(title, lang, false).await?;
        let st = &article["structured"];
        let blocks = st["blocks"].as_array().cloned().unwrap_or_default();

        let craft_block = blocks.iter().find(|b| {
            let bt = b["title"].as_str().unwrap_or("").to_lowercase();
            bt.contains("создан") || bt.contains("craft") || bt.contains("рецепт")
        });

        let mut recipes_parts = Vec::new();
        let mut tree_parts = Vec::new();
        let mut used_in_parts = Vec::new();
        let mut shimmer_parts = Vec::new();

        if let Some(cb) = craft_block {
            if let Some(html_str) = cb["html"].as_str() {
                let frag = Html::parse_fragment(html_str);
                let mut mode = "recipes";
                let sel_tree = sel(".crafting-tree");
                let sel_rlist = sel(".recipe-list");
                for child in frag.root_element().children() {
                    let Some(el) = ElementRef::wrap(child) else { continue };
                    let name = el.value().name();
                    if name == "h3" || name == "h4" {
                        let ht = elem_text(el).to_lowercase();
                        if ht.contains("использует") || ht.contains("используют") || ht.contains("used in") {
                            mode = "used_in";
                        } else if ht.contains("дерев") || ht.contains("tree") {
                            mode = "tree";
                        } else if ht.contains("мерцан") || ht.contains("shimmer") {
                            mode = "shimmer";
                        } else if ht.contains("рецепт") || ht.contains("recipe") {
                            mode = "recipes";
                        }
                        continue;
                    }
                    if has_class(el, "crafting-tree") || el.select(&sel_tree).next().is_some() {
                        tree_parts.push(el.html());
                        continue;
                    }
                    if has_class(el, "recipe-list") || el.select(&sel_rlist).next().is_some() {
                        match mode {
                            "used_in" => used_in_parts.push(el.html()),
                            "shimmer" => shimmer_parts.push(el.html()),
                            _ => recipes_parts.push(el.html()),
                        }
                    }
                }
            }
        }

        Ok(json!({
            "title": article["title"].as_str().unwrap_or(title),
            "otherLangTitle": article["otherLangTitle"],
            "lang": article["lang"].as_str().unwrap_or(lang),
            "sprite": st["sprite"].as_str().unwrap_or(""),
            "itemType": st["itemType"].as_str().unwrap_or(""),
            "hasRecipes": !recipes_parts.is_empty(),
            "hasTree": !tree_parts.is_empty(),
            "hasUsedIn": !used_in_parts.is_empty(),
            "hasShimmer": !shimmer_parts.is_empty(),
            "recipesHtml": recipes_parts.join(""),
            "treeHtml": tree_parts.join(""),
            "usedInHtml": used_in_parts.join(""),
            "shimmerHtml": shimmer_parts.join(""),
            "obtainTags": st["obtainTags"],
            "cached": article["cached"].as_bool().unwrap_or(false),
        }))
    }
}

/* ==================== FAST NATIVE HTML SANITIZER & EXTRACTOR ==================== */

fn rewrite_img_src(el: ElementRef<'_>) -> String {
    let raw = el.value().attr("data-src").or_else(|| el.value().attr("src")).unwrap_or("");
    let abs = if raw.starts_with("//") {
        format!("https:{}", raw)
    } else if raw.starts_with('/') {
        format!("https://terraria.wiki.gg{}", raw)
    } else {
        raw.to_string()
    };
    if abs.starts_with("http://") || abs.starts_with("https://") {
        format!("/api/wiki/img?url={}", urlencoding::encode(&abs))
    } else {
        abs
    }
}

fn resolve_internal_link(href: &str, default_lang: &str) -> Option<(String, String)> {
    let (il, raw_target) = if let Some(cap) = RE_WIKI_RU.captures(href) {
        ("ru", cap[1].to_string())
    } else if let Some(cap) = RE_WIKI_EN.captures(href) {
        ("en", cap[1].to_string())
    } else {
        return None;
    };
    let dec = urlencoding::decode(&raw_target).unwrap_or_else(|_| raw_target.as_str().into());
    let target_page = dec.replace('_', " ");
    let skip_prefixes = [
        "File:", "Файл:", "Category:", "Категория:", "Special:", "Служебная:",
        "Template:", "Шаблон:", "Help:", "Справка:", "Talk:", "Обсуждение:", "Terraria Wiki:",
    ];
    if skip_prefixes.iter().any(|p| target_page.starts_with(p)) {
        return None;
    }
    let clean = if il == "ru" { rename_crimtane(&target_page) } else { target_page };
    Some((clean, if il.is_empty() { default_lang.to_string() } else { il.to_string() }))
}

fn extract_mode_cell_text(td: ElementRef<'_>, lang: &str) -> String {
    let mut parts = Vec::new();
    let mode_sel = sel(".m-normal, .m-expert, .m-expert-master, .m-master");
    for sp in td.select(&mode_sel) {
        let mut t = elem_text(sp);
        if lang == "ru" {
            t = rename_crimtane(&t);
        }
        if !t.is_empty() && !parts.contains(&t) {
            parts.push(t);
        }
    }
    if parts.is_empty() {
        let mut raw = elem_text(td);
        if lang == "ru" {
            raw = rename_crimtane(&raw);
        }
        if !raw.is_empty() {
            parts.push(raw);
        }
    }
    parts.join(" / ")
}

fn extract_item_chips(cell: ElementRef<'_>, default_lang: &str) -> Vec<RecipeItem> {
    let mut items = Vec::new();
    let li_sel = sel("li");
    let span_i_sel = sel("span.i");
    let img_sel = sel("img");
    let a_sel = sel("a");
    let am_sel = sel("span.am");

    let lis: Vec<ElementRef<'_>> = cell.select(&li_sel).collect();
    let containers: Vec<ElementRef<'_>> = if !lis.is_empty() {
        lis
    } else {
        cell.select(&span_i_sel).collect()
    };
    let mut seen_nodes = HashSet::new();

    for box_el in containers {
        let sp = if box_el.value().name() == "span" && has_class(box_el, "i") {
            box_el
        } else if let Some(found) = box_el.select(&span_i_sel).next() {
            found
        } else {
            continue;
        };
        if !seen_nodes.insert(sp.id()) {
            continue;
        }
        let img_src = sp.select(&img_sel).next().map(rewrite_img_src).unwrap_or_default();
        let link = sp
            .select(&a_sel)
            .find(|a| !elem_text(*a).is_empty())
            .or_else(|| sp.select(&a_sel).next());

        let mut name = elem_text(sp).replace("« ", "«").replace(" »", "»");
        if default_lang == "ru" {
            name = rename_crimtane(&name);
        }
        let (wiki_title, wiki_lang) = link
            .and_then(|a| a.value().attr("href"))
            .and_then(|h| resolve_internal_link(h, default_lang))
            .unwrap_or_else(|| (name.clone(), default_lang.to_string()));

        let mut qty = 1i32;
        let am_el = if box_el.id() != sp.id() {
            box_el.select(&am_sel).next()
        } else {
            sp.next_siblings()
                .filter_map(ElementRef::wrap)
                .next()
                .filter(|sib| sib.value().name() == "span" && has_class(*sib, "am"))
        };
        if let Some(am) = am_el {
            let qt = elem_text(am);
            if let Some(cap) = RE_DIGIT.captures(&qt) {
                qty = cap[1].parse::<i32>().unwrap_or(1);
            }
        }

        if !name.is_empty() {
            items.push(RecipeItem {
                name,
                title: wiki_title,
                lang: wiki_lang,
                img: img_src,
                qty,
            });
        }
    }
    items
}

fn render_recipe_slot(item: &RecipeItem, loc_label: &str, extra_cls: &str, out: &mut String) {
    let cls = if extra_cls.is_empty() {
        "inv-slot recipe-slot".to_string()
    } else {
        format!("inv-slot recipe-slot {}", extra_cls)
    };
    out.push_str(&format!(
        r#"<button class="{}" type="button" data-open-wiki="{}" data-wiki-lang="{}" data-item-name="{}" data-item-count="{}" data-item-loc="{}">"#,
        html_escape::encode_double_quoted_attribute(&cls),
        html_escape::encode_double_quoted_attribute(&item.title),
        html_escape::encode_double_quoted_attribute(&item.lang),
        html_escape::encode_double_quoted_attribute(&item.name),
        item.qty,
        html_escape::encode_double_quoted_attribute(loc_label),
    ));
    if !item.img.is_empty() {
        out.push_str(&format!(
            r#"<img class="t-sprite slot-sprite" src="{}" alt="" loading="lazy" />"#,
            html_escape::encode_double_quoted_attribute(&item.img),
        ));
    } else {
        let cleaned = RE_ALNUM.replace_all(&item.name, "");
        let fb: String = cleaned.chars().take(2).collect();
        out.push_str(&format!(
            r#"<span class="inv-slot-fallback" style="display:inline-flex;">{}</span>"#,
            html_escape::encode_text(if fb.is_empty() { "?" } else { &fb })
        ));
    }
    if item.qty > 1 {
        out.push_str(&format!(r#"<span class="inv-slot-qty">x{}</span>"#, item.qty));
    }
    out.push_str("</button>");
}

fn render_recipe_table(table: ElementRef<'_>, default_lang: &str, page_title: &str, ctx: &mut RenderCtx, out: &mut String) -> bool {
    let tr_sel = sel("tr");
    let th_sel = sel("th");
    let td_sel = sel("td");
    let rows: Vec<ElementRef<'_>> = table.select(&tr_sel).collect();
    if rows.len() < 2 {
        return false;
    }

    let heading = ctx.last_sub_heading.to_lowercase();
    let is_used_in = heading.contains("использует") || heading.contains("используют") || heading.contains("used in");
    let is_shimmer_heading = heading.contains("мерцан") || heading.contains("shimmer");
    let is_recipe_heading = (heading.contains("рецепт") || heading.contains("recipe"))
        && !is_used_in
        && !heading.contains("дерев")
        && !heading.contains("tree");

    let mut cur_res: Vec<RecipeItem> = Vec::new();
    let mut res_left: i32 = 0;
    let mut cur_st: Vec<RecipeItem> = Vec::new();
    let mut cur_st_text = String::new();
    let mut st_left: i32 = 0;
    let mut buf = String::from(r#"<div class="recipe-list">"#);
    let mut built_any = false;

    for tr in rows {
        if tr.select(&th_sel).next().is_some() {
            continue;
        }
        let mut td_res = None;
        let mut td_ing = None;
        let mut td_st = None;
        for td in tr.select(&td_sel) {
            if has_class(td, "result") && td_res.is_none() {
                td_res = Some(td);
            } else if has_class(td, "ingredients") && td_ing.is_none() {
                td_ing = Some(td);
            } else if has_class(td, "station") && td_st.is_none() {
                td_st = Some(td);
            }
        }

        if let Some(tr_r) = td_res {
            cur_res = extract_item_chips(tr_r, default_lang);
            res_left = tr_r.value().attr("rowspan").and_then(|s| s.parse().ok()).unwrap_or(1);
        }
        if let Some(tr_s) = td_st {
            cur_st = extract_item_chips(tr_s, default_lang);
            let mut stt = elem_text(tr_s);
            if default_lang == "ru" {
                stt = rename_crimtane(&stt);
            }
            cur_st_text = stt;
            st_left = tr_s.value().attr("rowspan").and_then(|s| s.parse().ok()).unwrap_or(1);
        }
        let ings = td_ing.map(|td| extract_item_chips(td, default_lang)).unwrap_or_default();
        if cur_res.is_empty() && ings.is_empty() {
            continue;
        }

        if !cur_res.is_empty() && !is_used_in {
            let primary = &cur_res[0];
            let st_is_shimmer = is_shimmer_heading
                || cur_st.iter().any(|s| {
                    let l = s.name.to_lowercase();
                    l.contains("мерцан") || l.contains("shimmer")
                })
                || cur_st_text.to_lowercase().contains("мерцан")
                || cur_st_text.to_lowercase().contains("shimmer");
            let res_is_this = titles_match(&primary.name, &primary.title, page_title);

            if st_is_shimmer {
                if res_is_this && !ings.is_empty() {
                    let src = &ings[0];
                    if !titles_match(&src.name, &src.title, page_title) {
                        let sk = src.name.to_lowercase();
                        if ctx.seen_shimmer.insert(sk) {
                            ctx.shimmer_from.push(json!({
                                "name": src.name,
                                "title": src.title,
                                "lang": src.lang,
                                "img": src.img,
                                "qty": src.qty,
                            }));
                        }
                    }
                }
            } else if is_recipe_heading || res_is_this {
                ctx.craft_count += 1;
                for st_it in &cur_st {
                    let sn = st_it.name.to_lowercase();
                    if ctx.seen_st_names.insert(sn) {
                        ctx.craft_stations.push(json!({
                            "name": st_it.name,
                            "title": st_it.title,
                            "lang": st_it.lang,
                            "img": st_it.img,
                            "qty": st_it.qty,
                        }));
                    }
                }
                if cur_st.is_empty() && !cur_st_text.is_empty() && ctx.craft_station_text.is_empty() {
                    ctx.craft_station_text = cur_st_text.chars().take(40).collect();
                }
            }
        }

        buf.push_str(r#"<div class="recipe-row"><div class="recipe-res">"#);
        if let Some(primary) = cur_res.first() {
            render_recipe_slot(primary, "Результат крафта", "recipe-res-slot", &mut buf);
            let label = if primary.qty > 1 {
                format!("{} x{}", primary.name, primary.qty)
            } else {
                primary.name.clone()
            };
            buf.push_str(&format!(
                r#"<button class="recipe-res-name" type="button" data-open-wiki="{}" data-wiki-lang="{}">{}</button>"#,
                html_escape::encode_double_quoted_attribute(&primary.title),
                html_escape::encode_double_quoted_attribute(&primary.lang),
                html_escape::encode_text(&label),
            ));
        }
        buf.push_str(r#"</div><div class="recipe-ings">"#);
        for it in &ings {
            render_recipe_slot(it, "Ингредиент", "", &mut buf);
        }
        buf.push_str(r#"</div><div class="recipe-stations">"#);
        if !cur_st.is_empty() {
            for st_item in cur_st.iter().take(3) {
                render_recipe_slot(st_item, "Рабочее место", "recipe-st-slot", &mut buf);
            }
        } else if !cur_st_text.is_empty() {
            let short: String = cur_st_text.chars().take(28).collect();
            buf.push_str(&format!(r#"<span class="tag">{}</span>"#, html_escape::encode_text(&short)));
        }
        buf.push_str("</div></div>");
        built_any = true;

        res_left = (res_left - 1).max(0);
        st_left = (st_left - 1).max(0);
        if res_left == 0 {
            cur_res.clear();
        }
        if st_left == 0 {
            cur_st.clear();
            cur_st_text.clear();
        }
    }

    if built_any {
        buf.push_str("</div>");
        out.push_str(&buf);
        true
    } else {
        false
    }
}

fn is_void_tag(tag: &str) -> bool {
    matches!(tag, "area" | "base" | "br" | "col" | "embed" | "hr" | "img" | "input" | "link" | "meta" | "param" | "source" | "track" | "wbr")
}

fn render_clean_node(
    node: ego_tree::NodeRef<'_, Node>,
    lang: &str,
    page_title: &str,
    ctx: &mut RenderCtx,
    out: &mut String,
) {
    match node.value() {
        Node::Text(t) => {
            let s = if lang == "ru" { rename_crimtane(&t) } else { t.to_string() };
            out.push_str(&html_escape::encode_text(&s));
        }
        Node::Element(_) => {
            let Some(el) = ElementRef::wrap(node) else { return };
            if should_skip_element(el) {
                return;
            }
            let tag = el.value().name();

            if matches!(tag, "h2" | "h3" | "h4") {
                ctx.last_sub_heading = elem_text(el);
            }

            // Stack digit span collapse
            if tag == "span" && (has_class(el, "stack") || has_class(el, "s")) {
                let mut digits = String::new();
                for img in el.select(&sel("img")) {
                    let alt = img.value().attr("alt").unwrap_or("");
                    if let Some(cap) = RE_STACK_DIGIT.captures(alt) {
                        digits.push_str(&cap[1]);
                    }
                }
                if !digits.is_empty() {
                    out.push_str(&format!(r#"<span class="{}">{}</span>"#, el.value().attr("class").unwrap_or("s"), digits));
                    return;
                }
            }

            // Image rewrite
            if tag == "img" {
                let alt = el.value().attr("alt").unwrap_or("");
                if let Some(cap) = RE_STACK_DIGIT.captures(alt) {
                    out.push_str(&cap[1]);
                    return;
                }
                let src = rewrite_img_src(el);
                out.push_str("<img");
                for (k, v) in el.value().attrs() {
                    if matches!(k, "src" | "srcset" | "data-src" | "loading") {
                        continue;
                    }
                    out.push_str(&format!(r#" {}="{}""#, k, html_escape::encode_double_quoted_attribute(v)));
                }
                out.push_str(&format!(r#" src="{}""#, html_escape::encode_double_quoted_attribute(&src)));
                if ctx.img_index >= 160 {
                    out.push_str(r#" loading="lazy""#);
                }
                ctx.img_index += 1;
                out.push_str(" />");
                return;
            }

            // Recipe table transform
            if tag == "table" && has_class(el, "recipes") {
                if render_recipe_table(el, lang, page_title, ctx, out) {
                    return;
                }
            }

            // Wrap non-recipe tables in scrollable wrapper
            let wrap_table = tag == "table";
            if wrap_table {
                out.push_str(r#"<div class="wiki-table-wrap">"#);
            }

            // Anchor rewrite
            if tag == "a" {
                let href = el.value().attr("href").unwrap_or("");
                if !href.is_empty() && !href.starts_with('#') {
                    if let Some((target_page, ilang)) = resolve_internal_link(href, lang) {
                        let existing_cls = el.value().attr("class").unwrap_or("");
                        let cls = if existing_cls.is_empty() {
                            "wiki-internal-link".to_string()
                        } else {
                            format!("{} wiki-internal-link", existing_cls)
                        };
                        out.push_str(&format!(
                            r##"<a href="#" class="{}" data-wiki-title="{}" data-wiki-lang="{}""##,
                            html_escape::encode_double_quoted_attribute(&cls),
                            html_escape::encode_double_quoted_attribute(&target_page),
                            html_escape::encode_double_quoted_attribute(&ilang),
                        ));
                        for (k, v) in el.value().attrs() {
                            if matches!(k, "href" | "class" | "data-wiki-title" | "data-wiki-lang" | "target" | "rel") {
                                continue;
                            }
                            out.push_str(&format!(r#" {}="{}""#, k, html_escape::encode_double_quoted_attribute(v)));
                        }
                        out.push('>');
                        for child in node.children() {
                            render_clean_node(child, lang, page_title, ctx, out);
                        }
                        out.push_str("</a>");
                        return;
                    } else {
                        let abs_href = if href.starts_with('/') {
                            format!("https://terraria.wiki.gg{}", href)
                        } else {
                            href.to_string()
                        };
                        out.push_str(&format!(
                            r#"<a href="{}" target="_blank" rel="noopener noreferrer""#,
                            html_escape::encode_double_quoted_attribute(&abs_href),
                        ));
                        for (k, v) in el.value().attrs() {
                            if matches!(k, "href" | "target" | "rel") {
                                continue;
                            }
                            out.push_str(&format!(r#" {}="{}""#, k, html_escape::encode_double_quoted_attribute(v)));
                        }
                        out.push('>');
                        for child in node.children() {
                            render_clean_node(child, lang, page_title, ctx, out);
                        }
                        out.push_str("</a>");
                        return;
                    }
                }
            }

            out.push('<');
            out.push_str(tag);
            for (k, v) in el.value().attrs() {
                out.push_str(&format!(r#" {}="{}""#, k, html_escape::encode_double_quoted_attribute(v)));
            }
            if is_void_tag(tag) {
                out.push_str(" />");
                return;
            }
            out.push('>');
            for child in node.children() {
                render_clean_node(child, lang, page_title, ctx, out);
            }
            out.push_str("</");
            out.push_str(tag);
            out.push('>');

            if wrap_table {
                out.push_str("</div>");
            }
        }
        _ => {}
    }
}

fn sanitize_wiki_html(raw_html: &str, lang: &str, page_title: &str) -> (String, Vec<Value>, Value) {
    let frag = Html::parse_fragment(raw_html);
    let root_el = frag
        .select(&sel(".mw-parser-output"))
        .next()
        .unwrap_or_else(|| frag.root_element());

    // 1. Extract Infobox stats + drops BEFORE skipping infoboxes during clean render
    let mut hero_sprite: Option<String> = None;
    let mut preview_sprites: Vec<String> = Vec::new();
    let mut stats: Vec<Value> = Vec::new();
    let mut drops: Vec<Value> = Vec::new();
    let mut tooltip_text: Option<String> = None;
    let mut item_type: Option<String> = None;
    let mut buy_price: Option<String> = None;

    let skip_stat_labels: HashSet<&str> = [
        "при ударе", "при смерти", "при использование", "при использовании",
        "исследование", "внутренний id", "внутренний ид", "internal item id",
        "internal npc id", "research", "sounds", "звуки", "имеет иммунитет к", "immune to",
    ]
    .into_iter()
    .collect();
    let bad_img_hints = [
        "auto_icon", "rarity_color", "desktop_only", "console_only", "mobile_only",
        "classic_mode", "expert_mode", "master_mode", "stack_digit", "coin",
    ];

    let mut main_ib = None;
    let mut drop_ibs = Vec::new();
    let mut npc_ibs = Vec::new();
    for ib in root_el.select(&sel(".infobox")) {
        if has_class(ib, "drop") || has_class(ib, "drops") {
            drop_ibs.push(ib);
        } else {
            npc_ibs.push(ib);
            if main_ib.is_none() {
                main_ib = Some(ib);
            }
        }
    }

    if let Some(mib) = main_ib {
        let mut seen_srcs = HashSet::new();
        for im in mib.select(&sel("img")) {
            let s = rewrite_img_src(im);
            let dec_low = urlencoding::decode(&s).unwrap_or_else(|_| s.as_str().into()).to_lowercase();
            if s.is_empty() || bad_img_hints.iter().any(|b| dec_low.contains(b)) {
                continue;
            }
            if !seen_srcs.insert(s.clone()) {
                continue;
            }
            if hero_sprite.is_none() {
                hero_sprite = Some(s);
            } else if preview_sprites.len() < 2 {
                preview_sprites.push(s);
            }
        }

        let mut seen_labels = HashSet::new();
        let th_sel = sel("th");
        let td_sel = sel("td");
        for tr in mib.select(&sel("tr")) {
            let (Some(th), Some(td)) = (tr.select(&th_sel).next(), tr.select(&td_sel).next()) else { continue };
            let mut lbl = elem_text(th).trim_end_matches(':').trim().to_string();
            let mut val = elem_text(td);
            if lang == "ru" {
                lbl = rename_crimtane(&lbl);
                val = rename_crimtane(&val);
            }
            let lbl_low = lbl.to_lowercase();
            if lbl.is_empty() || val.is_empty() || skip_stat_labels.contains(lbl_low.as_str()) || seen_labels.contains(&lbl_low) {
                continue;
            }
            if lbl_low == "подсказка" || lbl_low == "tooltip" {
                tooltip_text = Some(val);
                continue;
            }
            if (lbl_low == "тип" || lbl_low == "type") && item_type.is_none() {
                item_type = Some(val);
                continue;
            }
            if matches!(lbl_low.as_str(), "покупка" | "buy" | "стоимость покупки") {
                buy_price = Some(val.clone());
            }
            if lbl_low == "редкость" || lbl_low == "rarity" {
                if let Some(cap) = RE_SIGNED_INT.captures(&val) {
                    if let Ok(n) = cap[1].parse::<i32>() {
                        val = format!("Уровень {}", n);
                    }
                }
            }
            seen_labels.insert(lbl_low);
            let val_short: String = val.chars().take(120).collect();
            stats.push(json!({"label": lbl, "value": val_short}));
            if stats.len() >= 10 {
                break;
            }
        }
    }

    let mut seen_drops = HashSet::new();
    let ent_sel = sel(".entity-name");
    let img_sel = sel("img");
    let a_sel = sel("a");
    for dib in drop_ibs {
        for tr in dib.select(&sel("tr")) {
            let tds: Vec<ElementRef<'_>> = tr
                .children()
                .filter_map(ElementRef::wrap)
                .filter(|e| e.value().name() == "td")
                .collect();
            if tds.len() < 2 {
                continue;
            }
            let mode_tag = if has_class(tr, "m-expert-master") || has_class(tr, "m-expert") {
                "Эксперт / Мастер"
            } else if has_class(tr, "m-master") {
                "Мастер"
            } else if has_class(tr, "m-normal") {
                "Классика"
            } else {
                ""
            };
            let ent_box = tds[0].select(&ent_sel).next().unwrap_or(tds[0]);
            let img_src = ent_box.select(&img_sel).next().map(rewrite_img_src).unwrap_or_default();
            let link = ent_box
                .select(&a_sel)
                .find(|a| !elem_text(*a).is_empty())
                .or_else(|| ent_box.select(&a_sel).next());

            // Collect text excluding hidden sort <s> elements
            let mut raw_name = String::new();
            for desc in ent_box.descendants() {
                if let Node::Text(t) = desc.value() {
                    let in_s = desc.ancestors().any(|a| {
                        ElementRef::wrap(a).map(|e| e.value().name() == "s").unwrap_or(false)
                    });
                    if !in_s {
                        raw_name.push_str(t);
                        raw_name.push(' ');
                    }
                }
            }
            let mut ent_name = collapse_ws(&raw_name).replace("« ", "«").replace(" »", "»");
            if lang == "ru" {
                ent_name = rename_crimtane(&ent_name);
            }
            let (wiki_title, wiki_lang) = link
                .and_then(|a| a.value().attr("href"))
                .and_then(|h| resolve_internal_link(h, lang))
                .unwrap_or_else(|| (ent_name.clone(), lang.to_string()));

            let qty_val = extract_mode_cell_text(tds[1], lang);
            let rate_val = if tds.len() >= 3 {
                extract_mode_cell_text(tds[2], lang)
            } else {
                String::new()
            };
            let key = (ent_name.to_lowercase(), mode_tag.to_string());
            if !ent_name.is_empty() && seen_drops.insert(key) {
                drops.push(json!({
                    "name": ent_name,
                    "title": wiki_title,
                    "lang": wiki_lang,
                    "img": img_src,
                    "qty": qty_val,
                    "rate": rate_val,
                    "mode": mode_tag,
                }));
            }
        }
    }

    let (mob_drops, mob_coins) = extract_mob_drops(&npc_ibs, lang);

    // 2. Single-pass clean render split by H2 sections
    let mut ctx = RenderCtx::default();
    let mut lead_parts: Vec<String> = Vec::new();
    let mut section_blocks: Vec<(String, String, Vec<String>, bool, bool)> = Vec::new();
    let mut sections_toc: Vec<Value> = Vec::new();
    let mut full_clean_html = String::with_capacity(raw_html.len() / 2);

    let collapse_keywords = [
        "интересные факты", "история", "достижен", "см. также", "галерея",
        "trivia", "history", "achievement", "see also", "gallery", "footnotes", "references",
    ];
    let skip_headings = ["история", "history", "ссылки", "сноски", "references", "footnotes", "примечания и ссылки"];

    let mut cur_sec_idx: Option<usize> = None;
    let mut sec_counter = 0usize;

    for child in root_el.children() {
        let Some(el) = ElementRef::wrap(child) else { continue };
        if should_skip_element(el) {
            continue;
        }
        let name = el.value().name();
        if name == "h2" {
            let mut sec_title = elem_text(el);
            if lang == "ru" {
                sec_title = rename_crimtane(&sec_title);
            }
            if sec_title.is_empty() {
                continue;
            }
            ctx.last_sub_heading = sec_title.clone();
            let low_t = sec_title.to_lowercase();
            let sec_id = format!("wiki-sec-{}", sec_counter);
            sec_counter += 1;
            if skip_headings.contains(&low_t.as_str()) {
                section_blocks.push((sec_id, sec_title, Vec::new(), true, true));
                cur_sec_idx = Some(section_blocks.len() - 1);
                continue;
            }
            let collapsed = collapse_keywords.iter().any(|k| low_t.contains(k));
            section_blocks.push((sec_id.clone(), sec_title.clone(), Vec::new(), collapsed, false));
            cur_sec_idx = Some(section_blocks.len() - 1);
            sections_toc.push(json!({"id": sec_id, "title": sec_title, "level": 2}));
            continue;
        }

        let mut chunk = String::new();
        render_clean_node(child, lang, page_title, &mut ctx, &mut chunk);
        if chunk.trim().is_empty() {
            continue;
        }
        full_clean_html.push_str(&chunk);

        match cur_sec_idx {
            None => {
                let txt_check = elem_text(el);
                if name == "p" && !txt_check.is_empty() && lead_parts.len() < 3 {
                    lead_parts.push(chunk);
                } else if (name == "ul" || name == "div")
                    && !txt_check.is_empty()
                    && lead_parts.len() < 2
                    && !has_class(el, "hatnote")
                {
                    lead_parts.push(chunk);
                }
            }
            Some(idx) => {
                if !section_blocks[idx].4 {
                    section_blocks[idx].2.push(chunk);
                }
            }
        }
    }

    let mut clean_sections: Vec<Value> = Vec::new();
    let mut craft_sec_id: Option<String> = None;
    let mut obtain_sec_id: Option<String> = None;

    for (sid, stitle, parts, collapsed, skip) in section_blocks {
        if skip {
            continue;
        }
        let joined = parts.join("");
        if joined.trim().is_empty() {
            continue;
        }
        let tl = stitle.to_lowercase();
        if craft_sec_id.is_none() && (tl.contains("создан") || tl.contains("craft") || tl.contains("рецепт")) {
            craft_sec_id = Some(sid.clone());
        }
        if obtain_sec_id.is_none()
            && (tl.contains("получен") || tl.contains("добыч") || tl.contains("obtain") || tl.contains("выпаден"))
        {
            obtain_sec_id = Some(sid.clone());
        }
        clean_sections.push(json!({
            "id": sid,
            "title": stitle,
            "html": joined,
            "collapsed": collapsed,
        }));
    }

    let lead_joined = lead_parts.join("");
    let lead_plain = collapse_ws(&RE_CRIT_TAG.replace_all(&lead_joined, " "));
    let lead_low = lead_plain.to_lowercase();

    let shop_info = extract_shop_info(&lead_joined, &lead_low, buy_price.as_deref(), lang);
    let obtain_note_html = extract_obtain_note(
        &lead_parts,
        &clean_sections,
        obtain_sec_id.as_deref(),
        !drops.is_empty(),
        shop_info.is_some(),
    );

    let craft_obtain = if ctx.craft_count > 0 && craft_sec_id.is_some() {
        json!({
            "count": ctx.craft_count,
            "stations": ctx.craft_stations.iter().take(3).cloned().collect::<Vec<_>>(),
            "stationText": ctx.craft_station_text,
            "target": craft_sec_id,
        })
    } else {
        Value::Null
    };

    let shimmer_obtain: Vec<Value> = ctx
        .shimmer_from
        .into_iter()
        .take(6)
        .map(|mut v| {
            if let Some(ref cid) = craft_sec_id {
                v["target"] = json!(cid);
            }
            v
        })
        .collect();

    let mut obtain_tags = Vec::new();
    if let Some(ref si) = shop_info {
        let npc = si["npc"].as_str().unwrap_or("");
        let price = si["price"].as_str().unwrap_or("");
        let mut lbl = if !npc.is_empty() {
            format!("Покупка у «{}»", npc)
        } else {
            "Покупка у НИПа".to_string()
        };
        if !price.is_empty() {
            lbl.push_str(&format!(": {}", price));
        }
        obtain_tags.push(json!({"kind": "shop", "label": lbl}));
    }
    if !craft_obtain.is_null() {
        obtain_tags.push(json!({"kind": "craft", "label": "Крафт", "target": craft_sec_id}));
    }
    if !shimmer_obtain.is_empty() {
        obtain_tags.push(json!({"kind": "shimmer", "label": "Мерцание (Shimmer)", "target": craft_sec_id.clone().unwrap_or_default()}));
    }
    if let Some(ref oid) = obtain_sec_id {
        obtain_tags.push(json!({"kind": "obtain", "label": "Раздел «Получение»", "target": oid}));
    }
    let has_chest_drop = drops.iter().any(|d| {
        let n = d["name"].as_str().unwrap_or("").to_lowercase();
        n.contains("сундук") || n.contains("chest")
    });
    let has_crate_drop = drops.iter().any(|d| {
        let n = d["name"].as_str().unwrap_or("").to_lowercase();
        n.contains("ящик") || n.contains("crate")
    });
    if !has_chest_drop && (lead_low.contains("сундук") || lead_low.contains("chest")) {
        obtain_tags.push(json!({"kind": "chest", "label": "Сундуки"}));
    }
    if !has_crate_drop && (lead_low.contains("ящик") || lead_low.contains("crate")) {
        obtain_tags.push(json!({"kind": "crate", "label": "Ящики (рыбалка)"}));
    }
    if ["рыбалк", "вылов", "удочк", "fishing", "задани", "квест", "рыбака", "angler"]
        .iter()
        .any(|w| lead_low.contains(w))
    {
        obtain_tags.push(json!({"kind": "fish", "label": "Рыбалка / Квесты"}));
    }

    let structured = json!({
        "sprite": hero_sprite,
        "previews": preview_sprites,
        "itemType": item_type,
        "tooltip": tooltip_text,
        "stats": stats,
        "drops": drops.into_iter().take(24).collect::<Vec<_>>(),
        "mobDrops": mob_drops.into_iter().take(72).collect::<Vec<_>>(),
        "mobCoins": mob_coins,
        "buyPrice": buy_price,
        "shop": shop_info,
        "craftObtain": craft_obtain,
        "shimmerObtain": shimmer_obtain,
        "obtainNoteHtml": obtain_note_html,
        "obtainTags": obtain_tags,
        "leadHtml": lead_joined,
        "blocks": clean_sections,
    });

    (full_clean_html, sections_toc, structured)
}

fn elem_text_filtered(el: ElementRef<'_>, skip_classes: &[&str], skip_tags: &[&str]) -> String {
    let root_id = el.id();
    let mut out = String::new();
    for desc in el.descendants() {
        if let Node::Text(t) = desc.value() {
            let mut blocked = false;
            for anc in desc.ancestors() {
                if anc.id() == root_id {
                    break;
                }
                if let Some(ae) = ElementRef::wrap(anc) {
                    let tag = ae.value().name();
                    if skip_tags.contains(&tag) || skip_classes.iter().any(|c| has_class(ae, c)) {
                        blocked = true;
                        break;
                    }
                }
            }
            if !blocked {
                out.push_str(t);
            }
        }
    }
    collapse_ws(&out)
}

fn extract_mode_text_clean(el: ElementRef<'_>, lang: &str) -> String {
    let mut parts = Vec::new();
    let mode_sel = sel(".m-normal, .m-expert, .m-expert-master, .m-master");
    for sp in el.select(&mode_sel) {
        let mut t = elem_text_filtered(sp, &["reference", "eico"], &["sup", "s"]);
        if lang == "ru" {
            t = rename_crimtane(&t);
        }
        if !t.is_empty() && !parts.contains(&t) {
            parts.push(t);
        }
    }
    if parts.is_empty() {
        let mut raw = elem_text_filtered(el, &["reference", "eico"], &["sup", "s"]);
        if lang == "ru" {
            raw = rename_crimtane(&raw);
        }
        if !raw.is_empty() {
            parts.push(raw);
        }
    }
    parts.join(" / ")
}

fn extract_mob_drops(npc_ibs: &[ElementRef<'_>], lang: &str) -> (Vec<Value>, Option<String>) {
    let mut mob_drops: Vec<Value> = Vec::new();
    let mut seen: HashSet<(String, String, bool, String)> = HashSet::new();
    let mut coins_parts: Vec<String> = Vec::new();
    let mut bag_coins: Option<String> = None;

    let sec_sel = sel(".section.drops");
    let money_td_sel = sel("table.drops.money td");
    let mode_sel = sel(".m-normal, .m-expert, .m-expert-master, .m-master");
    let ul_sel = sel("ul.drops.items");
    let span_i_sel = sel("span.i");
    let img_sel = sel("img");
    let a_sel = sel("a");
    let note_sel = sel(".note, .note-text");
    let dd_sel = sel("dl dd");
    let coin_sel = sel(".coin");

    for ib in npc_ibs {
        for sec in ib.select(&sec_sel) {
            // 1. Coins from table.drops.money
            if coins_parts.is_empty() {
                if let Some(mtd) = sec.select(&money_td_sel).next() {
                    let mut m_parts = Vec::new();
                    for sp in mtd.select(&mode_sel) {
                        let t = elem_text_filtered(sp, &["reference", "eico"], &["sup", "s"]);
                        if !t.is_empty() && !m_parts.contains(&t) {
                            m_parts.push(t);
                        }
                    }
                    if m_parts.is_empty() {
                        let raw = elem_text_filtered(mtd, &["reference", "eico"], &["sup", "s"]);
                        if !raw.is_empty() {
                            m_parts.push(raw);
                        }
                    }
                    coins_parts = m_parts;
                }
            }

            // 2. Dropped items from ul.drops.items
            for ul in sec.select(&ul_sel) {
                let mut cur_group = String::new();
                let mut in_bag = false;

                for child in ul.children() {
                    let Some(li) = ElementRef::wrap(child) else { continue };
                    if li.value().name() != "li" {
                        continue;
                    }
                    if has_class(li, "lootstart") {
                        in_bag = true;
                        continue;
                    }
                    if has_class(li, "lootend") {
                        in_bag = false;
                        cur_group.clear();
                        continue;
                    }
                    if has_class(li, "groupend") {
                        cur_group.clear();
                        continue;
                    }
                    if has_class(li, "groupstart") || has_class(li, "caption") {
                        let mut g = elem_text_filtered(li, &["reference", "eico"], &["sup", "s"]);
                        if lang == "ru" {
                            g = rename_crimtane(&g);
                        }
                        cur_group = g;
                        continue;
                    }

                    let divs: Vec<ElementRef<'_>> = li
                        .children()
                        .filter_map(ElementRef::wrap)
                        .filter(|e| e.value().name() == "div")
                        .collect();
                    if divs.is_empty() {
                        continue;
                    }

                    let mode_tag = if has_class(li, "m-master") {
                        "master"
                    } else if has_class(li, "m-expert-master") || has_class(li, "m-expert") {
                        "expert"
                    } else if has_class(li, "m-normal") {
                        "classic"
                    } else {
                        ""
                    };
                    let item_in_bag = in_bag || has_class(li, "loot");

                    let rate_val = divs
                        .get(1)
                        .map(|rd| extract_mode_text_clean(*rd, lang))
                        .unwrap_or_default();

                    let d0 = divs[0];
                    if let Some(sp) = d0.select(&span_i_sel).next() {
                        let img_src = sp.select(&img_sel).next().map(rewrite_img_src).unwrap_or_default();
                        let mut name = elem_text_filtered(
                            sp,
                            &["note", "note-text", "eico", "reference"],
                            &["sup", "s"],
                        )
                        .replace("« ", "«")
                        .replace(" »", "»");
                        if lang == "ru" {
                            name = rename_crimtane(&name);
                        }

                        let sp_id = sp.id();
                        let link = sp
                            .select(&a_sel)
                            .find(|a| {
                                let in_note = a.ancestors().any(|anc| {
                                    if anc.id() == sp_id {
                                        return false;
                                    }
                                    ElementRef::wrap(anc)
                                        .map(|e| has_class(e, "note") || has_class(e, "note-text") || has_class(e, "eico"))
                                        .unwrap_or(false)
                                });
                                !in_note && !elem_text(*a).is_empty()
                            })
                            .or_else(|| sp.select(&a_sel).next());

                        let (wiki_title, wiki_lang) = link
                            .and_then(|a| a.value().attr("href"))
                            .and_then(|h| resolve_internal_link(h, lang))
                            .unwrap_or_else(|| (name.clone(), lang.to_string()));

                        // Extract quantity from siblings after span.i inside d0 (e.g. <span class="nowrap">(20–50)</span> or <span class="am">5–10</span>)
                        let mut qty_raw = String::new();
                        let mut passed_sp = false;
                        for ch in d0.children() {
                            if ch.id() == sp_id {
                                passed_sp = true;
                                continue;
                            }
                            if !passed_sp {
                                continue;
                            }
                            match ch.value() {
                                Node::Text(t) => {
                                    qty_raw.push_str(t);
                                }
                                Node::Element(_) => {
                                    if let Some(ce) = ElementRef::wrap(ch) {
                                        let tag = ce.value().name();
                                        if matches!(tag, "dl" | "sup" | "br" | "div")
                                            || has_class(ce, "note")
                                            || has_class(ce, "note-text")
                                            || has_class(ce, "eico")
                                            || has_class(ce, "reference")
                                        {
                                            continue;
                                        }
                                        if has_class(ce, "nowrap") || has_class(ce, "am") || tag == "span" {
                                            qty_raw.push_str(&elem_text_filtered(ce, &["reference", "eico"], &["sup", "s"]));
                                        }
                                    }
                                }
                                _ => {}
                            }
                        }
                        let qty_clean = collapse_ws(&qty_raw);
                        let qty_trimmed = qty_clean
                            .trim_start_matches('(')
                            .trim_end_matches(')')
                            .trim()
                            .trim_start_matches(['x', '×', 'X'])
                            .trim()
                            .to_string();
                        let qty_val = if qty_trimmed.chars().any(|c| c.is_ascii_digit()) && qty_trimmed.len() <= 24 {
                            qty_trimmed
                        } else {
                            String::new()
                        };

                        // Extract bonus sub-drops (<dl><dd>) & short note (.note / .note-text)
                        let mut note_parts: Vec<String> = Vec::new();
                        for dd in d0.select(&dd_sel) {
                            let mut t = elem_text_filtered(dd, &["reference", "eico"], &["sup", "s"]);
                            if lang == "ru" {
                                t = rename_crimtane(&t);
                            }
                            if !t.is_empty() && !note_parts.contains(&t) {
                                note_parts.push(t);
                            }
                        }
                        for nt in d0.select(&note_sel) {
                            let mut t = elem_text_filtered(nt, &["reference", "eico"], &["sup", "s"]);
                            if lang == "ru" {
                                t = rename_crimtane(&t);
                            }
                            let t = t.trim_start_matches('(').trim_end_matches(')').trim().to_string();
                            if !t.is_empty() && !note_parts.contains(&t) {
                                note_parts.push(t);
                            }
                        }
                        let note_joined: String = note_parts.join(" • ").chars().take(120).collect();

                        if !name.is_empty() {
                            let key = (
                                wiki_title.to_lowercase(),
                                mode_tag.to_string(),
                                item_in_bag,
                                rate_val.clone(),
                            );
                            if seen.insert(key) {
                                mob_drops.push(json!({
                                    "name": name,
                                    "title": wiki_title,
                                    "lang": wiki_lang,
                                    "img": img_src,
                                    "qty": qty_val,
                                    "rate": rate_val,
                                    "mode": mode_tag,
                                    "inBag": item_in_bag,
                                    "group": cur_group,
                                    "note": note_joined,
                                }));
                            }
                        }
                    } else {
                        // Non-span.i row: usually Coins inside Treasure Bag (e.g. "Монеты (37 зол. 50 сереб.)")
                        let raw_txt = elem_text_filtered(d0, &["reference", "eico"], &["sup", "s"]);
                        let low = raw_txt.to_lowercase();
                        if low.contains("монет") || low.contains("coin") {
                            let coin_txt = d0
                                .select(&coin_sel)
                                .next()
                                .map(|c| elem_text_filtered(c, &["reference"], &["sup"]))
                                .unwrap_or_else(|| {
                                    raw_txt
                                        .split('(')
                                        .nth(1)
                                        .map(|s| s.trim_end_matches(')').trim().to_string())
                                        .unwrap_or_default()
                                });
                            if !coin_txt.is_empty() {
                                if item_in_bag {
                                    if bag_coins.is_none() {
                                        bag_coins = Some(coin_txt);
                                    }
                                } else if !coins_parts.contains(&coin_txt) {
                                    coins_parts.push(coin_txt);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Build clean mobCoins string
    if bag_coins.is_some() {
        coins_parts.retain(|p| {
            let l = p.to_lowercase();
            !l.contains("мешка с сокровищами") && !l.contains("treasure bag")
        });
    }
    let mob_coins = match (coins_parts.is_empty(), bag_coins) {
        (false, Some(bc)) => Some(format!("{} • Мешок: {}", coins_parts.join(" / "), bc)),
        (true, Some(bc)) => Some(format!("Мешок: {}", bc)),
        (false, None) => Some(coins_parts.join(" / ")),
        (true, None) => None,
    };

    (mob_drops, mob_coins)
}

fn extract_shop_info(lead_html: &str, lead_low: &str, buy_price: Option<&str>, lang: &str) -> Option<Value> {
    let has_buy = ["купить у", "продаёт", "продается у", "продаётся у", "приобрести у", "purchased from", "bought from", "sold by"]
        .iter()
        .any(|w| lead_low.contains(w));
    if buy_price.is_none() && !has_buy {
        return None;
    }
    let mut npc_title = String::new();
    let mut npc_lang = lang.to_string();
    if let Some(cap) = RE_BUY_PHRASE.captures(lead_html) {
        let frag = Html::parse_fragment(&cap[1]);
        for a in frag.select(&sel("a.wiki-internal-link")) {
            let t = a.value().attr("data-wiki-title").unwrap_or("").trim();
            let tl = t.to_lowercase();
            if !t.is_empty()
                && !["монет", "coin", "золот", "серебр", "платин", "режим", "mode"]
                    .iter()
                    .any(|b| tl.contains(b))
            {
                npc_title = t.to_string();
                npc_lang = a.value().attr("data-wiki-lang").unwrap_or(lang).to_string();
                break;
            }
        }
    }
    Some(json!({
        "price": buy_price.unwrap_or(""),
        "npc": npc_title,
        "npcLang": npc_lang,
    }))
}

fn extract_obtain_note(
    lead_parts: &[String],
    clean_sections: &[Value],
    obtain_sec_id: Option<&str>,
    has_drops: bool,
    has_shop: bool,
) -> String {
    if let Some(oid) = obtain_sec_id {
        for cs in clean_sections {
            if cs["id"].as_str() == Some(oid) {
                if let Some(h) = cs["html"].as_str() {
                    let frag = Html::parse_fragment(h);
                    if let Some(p) = frag.select(&sel("p")).next() {
                        if elem_text(p).chars().count() >= 20 {
                            return p.html();
                        }
                    }
                }
                break;
            }
        }
    }
    if has_drops || has_shop {
        return String::new();
    }
    let keywords = [
        "сундук", "ящик", "рыбал", "вылов", "задани", "квест", "наград", "рыбак",
        "добыв", "разби", "выраста", "встреча", "найти в", "находится в", "можно найти",
        "можно получить", "получает", "тенев", "багрян", "горшк",
        "chest", "crate", "fishing", "fished", "quest", "reward", "angler",
        "found in", "obtained from", "mined",
    ];
    for p_html in lead_parts {
        let txt = collapse_ws(&RE_CRIT_TAG.replace_all(p_html, " "));
        if txt.chars().count() < 25
            || txt.starts_with("Эта статья")
            || txt.starts_with("Использование ")
            || txt.chars().take(45).collect::<String>().contains("в действии.")
        {
            continue;
        }
        let mut matched = Vec::new();
        for sent in txt.split(". ") {
            let s_low = sent.to_lowercase();
            if keywords.iter().any(|k| s_low.contains(k)) {
                let clean = RE_BOILERPLATE.replace(sent, "").into_owned();
                let mut ch = clean.chars();
                let cap = match ch.next() {
                    Some(c) => format!("{}{}", c.to_uppercase(), ch.as_str()),
                    None => clean,
                };
                matched.push(cap);
                if matched.len() >= 2 {
                    break;
                }
            }
        }
        if !matched.is_empty() {
            return format!("<p>{}</p>", html_escape::encode_text(&matched.join(". ")));
        }
    }
    String::new()
}
