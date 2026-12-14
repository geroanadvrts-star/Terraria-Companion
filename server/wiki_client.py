from __future__ import annotations

import gzip
import hashlib
import html
import http.client
import json
import mimetypes
import queue
import re
import sqlite3
import ssl
import threading
import time
import urllib.parse
from pathlib import Path
from typing import Any

from bs4 import BeautifulSoup, NavigableString

from .search_engine import get_search_engine


USER_AGENT = "TerrariaCompanionApp/1.0 (Desktop Helper for Terraria 1.4.5)"
ALLOWED_IMAGE_HOSTS = ("terraria.wiki.gg", "wiki.gg")
WIKI_API_PATHS = {
    "ru": "/ru/api.php",
    "en": "/api.php",
}
WIKI_BASE_URLS = {
    "ru": "https://terraria.wiki.gg/ru/wiki/",
    "en": "https://terraria.wiki.gg/wiki/",
}

ARTICLE_TTL_SECONDS = 14 * 24 * 3600
SEARCH_TTL_SECONDS = 24 * 3600


class _HTTPSPool:
    """Thread-safe Keep-Alive HTTPS connection pool for terraria.wiki.gg (with idle TTL, retries & backoff)."""

    RETRYABLE_STATUSES = (429, 500, 502, 503, 504, 520, 522, 524)
    MAX_IDLE_SECONDS = 12.0

    def __init__(self, host: str = "terraria.wiki.gg", max_size: int = 8, timeout: float = 24.0) -> None:
        self.host = host
        self.timeout = timeout
        self._pool: queue.LifoQueue[tuple[http.client.HTTPSConnection, float]] = queue.LifoQueue(maxsize=max_size)
        self._ssl_ctx = ssl.create_default_context()

    def _new_conn(self) -> http.client.HTTPSConnection:
        return http.client.HTTPSConnection(self.host, 443, timeout=self.timeout, context=self._ssl_ctx)

    def _acquire(self, allow_reuse: bool) -> tuple[http.client.HTTPSConnection, bool]:
        if allow_reuse:
            now = time.monotonic()
            while True:
                try:
                    conn, ts = self._pool.get_nowait()
                except queue.Empty:
                    break
                if now - ts <= self.MAX_IDLE_SECONDS:
                    return conn, True
                try:
                    conn.close()
                except Exception:
                    pass
        return self._new_conn(), False

    def get(self, path_and_query: str, headers: dict[str, str], _redirects: int = 0) -> tuple[int, dict[str, str], bytes]:
        last_exc: Exception | None = None
        for attempt in range(4):
            # Only reuse a pooled keep-alive socket on the very first attempt; retries ALWAYS use a fresh TCP/TLS socket!
            conn, reused = self._acquire(allow_reuse=(attempt == 0))

            try:
                req_headers = {
                    "User-Agent": USER_AGENT,
                    "Connection": "keep-alive",
                    **headers,
                }
                conn.request("GET", path_and_query, headers=req_headers)
                resp = conn.getresponse()
                raw = resp.read()
                status = resp.status
                resp_headers = {k.lower(): v for k, v in resp.getheaders()}

                # Follow up to 4 redirects on same host
                if status in (301, 302, 303, 307, 308) and "location" in resp_headers and _redirects < 4:
                    loc = resp_headers["location"]
                    parsed = urllib.parse.urlparse(loc)
                    if not parsed.hostname or parsed.hostname.lower() == self.host:
                        next_path = parsed.path + (f"?{parsed.query}" if parsed.query else "")
                        self._release(conn, resp_headers)
                        return self.get(next_path, headers, _redirects=_redirects + 1)

                self._release(conn, resp_headers)

                if status in self.RETRYABLE_STATUSES and attempt < 3:
                    retry_after = resp_headers.get("retry-after", "")
                    try:
                        delay = min(3.5, max(0.35, float(retry_after)))
                    except Exception:
                        delay = 0.5 * (attempt + 1)
                    time.sleep(delay)
                    continue

                if resp_headers.get("content-encoding", "").lower() == "gzip":
                    try:
                        raw = gzip.decompress(raw)
                    except Exception:
                        pass
                return status, resp_headers, raw
            except Exception as exc:
                last_exc = exc
                try:
                    conn.close()
                except Exception:
                    pass
                if reused and attempt == 0:
                    continue
                if attempt < 3:
                    time.sleep(0.45 * (attempt + 1))
                    continue
                raise
        if last_exc is not None:
            raise last_exc
        raise RuntimeError("Не удалось выполнить HTTPS-запрос")

    def _release(self, conn: http.client.HTTPSConnection, resp_headers: dict[str, str]) -> None:
        if resp_headers.get("connection", "").lower() == "close":
            try:
                conn.close()
            except Exception:
                pass
            return
        try:
            self._pool.put_nowait((conn, time.monotonic()))
        except queue.Full:
            try:
                conn.close()
            except Exception:
                pass


class WikiClient:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.img_cache_dir = self.data_dir / "img_cache"
        self.img_cache_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.data_dir / "wiki_cache.db"
        self._lock = threading.RLock()
        self._http = _HTTPSPool("terraria.wiki.gg", max_size=6, timeout=28.0)
        self._img_http = _HTTPSPool("terraria.wiki.gg", max_size=6, timeout=16.0)
        self._img_sem = threading.Semaphore(6)
        self._inflight_lock = threading.Lock()
        self._inflight_articles: dict[str, dict[str, Any]] = {}
        self._local_titles: list[tuple[str, str]] | None = None  # (clean_title, lower_title)
        self._sprite_miss_cache: dict[str, float] = {}
        self._init_db()

    def _init_db(self) -> None:
        with self._lock:
            conn = sqlite3.connect(self.db_path)
            try:
                conn.execute("PRAGMA journal_mode=WAL")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS cache (
                        cache_key TEXT PRIMARY KEY,
                        payload TEXT NOT NULL,
                        created_at INTEGER NOT NULL
                    )
                    """
                )
                conn.commit()
            finally:
                conn.close()

    def local_suggest(self, query: str, limit: int = 12) -> list[dict[str, Any]]:
        """Instant offline bilingual (RU + EN) autocomplete over all 6,195+ Terraria 1.4.5 entities + cached articles."""
        q = (query or "").strip()
        if len(q) < 1:
            return []

        q_low = q.lower()
        results: list[dict[str, Any]] = []
        seen: set[str] = set()

        # 1. Cached SQLite articles first (instant open)
        try:
            with self._lock:
                conn = sqlite3.connect(self.db_path)
                try:
                    rows = conn.execute(
                        "SELECT cache_key FROM cache WHERE cache_key LIKE 'article:v11:%' LIMIT 400"
                    ).fetchall()
                finally:
                    conn.close()
            for (ckey,) in rows:
                parts = ckey.split(":", 3)
                if len(parts) == 4:
                    alang, atitle = parts[2], parts[3]
                    if q_low in atitle and atitle not in seen:
                        seen.add(atitle)
                        results.append(
                            {
                                "title": atitle[:1].upper() + atitle[1:],
                                "en": "",
                                "snippet": "В локальном кэше — откроется мгновенно",
                                "lang": alang,
                                "cached": True,
                                "local": True,
                                "exact": atitle == q_low,
                            }
                        )
        except Exception:
            pass

        # 2. Unified bilingual RU + EN search engine (<3ms)
        engine_hits = get_search_engine().search(q, limit=limit)
        for hit in engine_hits:
            ru_title = hit["ru"]
            en_title = hit["en"]
            key = ru_title.lower()
            if key in seen:
                continue
            seen.add(key)
            snippet = f"{en_title} • {hit['kind']}" if en_title and en_title.lower() != ru_title.lower() else hit["kind"]
            results.append(
                {
                    "title": ru_title,
                    "en": en_title,
                    "snippet": snippet,
                    "lang": "ru",
                    "cached": False,
                    "local": True,
                    "exact": hit["exact"],
                }
            )
            if len(results) >= limit:
                break

        return results[:limit]

    def fetch_image(self, url: str) -> tuple[bytes, str]:
        parsed = urllib.parse.urlparse(url)
        host = (parsed.hostname or "").lower()
        if parsed.scheme not in ("http", "https") or not any(
            host == h or host.endswith("." + h) for h in ALLOWED_IMAGE_HOSTS
        ):
            raise ValueError("Недопустимый источник изображения")

        digest = hashlib.sha256(url.encode("utf-8")).hexdigest()
        data_file = self.img_cache_dir / f"{digest}.bin"
        meta_file = self.img_cache_dir / f"{digest}.ct"

        if data_file.is_file() and meta_file.is_file():
            try:
                ct = meta_file.read_text(encoding="utf-8").strip() or "image/png"
                return data_file.read_bytes(), ct
            except Exception:
                pass

        path_q = parsed.path + (f"?{parsed.query}" if parsed.query else "")
        with self._img_sem:
            status, resp_headers, content = self._img_http.get(
                path_q,
                headers={
                    "Referer": "https://terraria.wiki.gg/",
                    "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
                },
            )
        if status >= 400:
            raise FileNotFoundError(f"HTTP {status}")

        ct = resp_headers.get("content-type", "").split(";")[0].strip()
        if not ct or ct == "application/octet-stream":
            guessed, _ = mimetypes.guess_type(parsed.path)
            ct = guessed or "image/png"

        try:
            data_file.write_bytes(content)
            meta_file.write_text(ct, encoding="utf-8")
        except Exception:
            pass
        return content, ct

    def fetch_sprite_by_title(self, title: str) -> tuple[bytes, str]:
        """Resolve any Russian or English Terraria item/NPC/potion/armor title to its official PNG sprite (cached)."""
        clean = (title or "").strip().replace("«", "").replace("»", "")
        if not clean:
            raise FileNotFoundError("Empty title")

        key_norm = clean.lower()
        digest = hashlib.sha256(f"sprite:v1:{key_norm}".encode("utf-8")).hexdigest()
        data_file = self.img_cache_dir / f"spr_{digest}.bin"
        meta_file = self.img_cache_dir / f"spr_{digest}.ct"

        if data_file.is_file() and meta_file.is_file():
            try:
                ct = meta_file.read_text(encoding="utf-8").strip() or "image/png"
                return data_file.read_bytes(), ct
            except Exception:
                pass

        # Avoid repeated failed lookups for abstract labels
        miss_ts = self._sprite_miss_cache.get(key_norm)
        if miss_ts and (time.time() - miss_ts) < 1800:
            raise FileNotFoundError("Sprite not found (cached miss)")

        en_title = self._resolve_en_title(clean)
        if not en_title:
            self._sprite_miss_cache[key_norm] = time.time()
            raise FileNotFoundError(f"Sprite not resolved for {clean}")

        # Try direct official wiki.gg filename variants (works for 95%+ items, NPCs, armor, potions)
        variants = [
            f"{en_title}.png",
            f"{en_title} (item).png",
            f"{en_title} (equipped).png",
        ]
        # Strip disambiguators like " (weapon)" if any
        base_no_paren = re.sub(r"\s*\([^)]*\)$", "", en_title).strip()
        if base_no_paren and base_no_paren != en_title:
            variants.append(f"{base_no_paren}.png")

        content = None
        ct = "image/png"
        for fname in variants:
            enc = urllib.parse.quote(fname.replace(" ", "_"))
            try:
                with self._img_sem:
                    st, hdrs, raw = self._img_http.get(f"/images/{enc}", headers={"Referer": "https://terraria.wiki.gg/"})
                if st == 200 and len(raw) > 50 and "image" in hdrs.get("content-type", "image/png"):
                    content = raw
                    ct = hdrs.get("content-type", "image/png").split(";")[0].strip()
                    break
            except Exception:
                continue

        # Fallback: query EN page images to find best matching PNG sprite
        if content is None:
            try:
                img_data = self._request_json(
                    "en",
                    {"action": "query", "titles": en_title, "redirects": 1, "prop": "images", "imlimit": 30},
                )
                first_word = base_no_paren.lower().split(" ")[0]
                for page in img_data.get("query", {}).get("pages", {}).values():
                    for im in page.get("images") or []:
                        fn = im.get("title", "").split(":", 1)[-1]
                        low = fn.lower()
                        if (
                            low.endswith(".png")
                            and first_word in low
                            and not any(bad in low for bad in ("demo", "only", "old", "map icon", "achievement", "banner", "trophy", "relic"))
                        ):
                            enc = urllib.parse.quote(fn.replace(" ", "_"))
                            with self._img_sem:
                                st, hdrs, raw = self._img_http.get(f"/images/{enc}", headers={"Referer": "https://terraria.wiki.gg/"})
                            if st == 200 and len(raw) > 50:
                                content = raw
                                ct = hdrs.get("content-type", "image/png").split(";")[0].strip()
                                break
                    if content is not None:
                        break
            except Exception:
                pass

        if content is None:
            self._sprite_miss_cache[key_norm] = time.time()
            raise FileNotFoundError(f"Sprite image not found for {en_title}")

        try:
            data_file.write_bytes(content)
            meta_file.write_text(ct, encoding="utf-8")
        except Exception:
            pass
        return content, ct

    def _resolve_en_title(self, title: str) -> str | None:
        # 1. Instant 0.5ms local lookup via unified RU+EN search engine (saves a full network roundtrip!)
        resolved = get_search_engine().resolve(title)
        if resolved and resolved.get("en"):
            return resolved["en"]

        # 2. If purely ASCII, assume already English title
        if all(ord(ch) < 128 for ch in title):
            return title

        # 3. Online fallback via RU wiki langlinks
        try:
            data = self._request_json(
                "ru",
                {"action": "query", "titles": title, "redirects": 1, "prop": "langlinks", "lllang": "en"},
            )
            for page in data.get("query", {}).get("pages", {}).values():
                lls = page.get("langlinks") or []
                if lls:
                    return lls[0].get("*")
            sr = self._request_json(
                "ru",
                {"action": "query", "list": "search", "srsearch": title, "srnamespace": 0, "srlimit": 1},
            )
            hits = sr.get("query", {}).get("search", [])
            if hits:
                found_ru = hits[0]["title"]
                data2 = self._request_json(
                    "ru",
                    {"action": "query", "titles": found_ru, "redirects": 1, "prop": "langlinks", "lllang": "en"},
                )
                for page in data2.get("query", {}).get("pages", {}).values():
                    lls = page.get("langlinks") or []
                    if lls:
                        return lls[0].get("*")
        except Exception:
            pass
        return None

    def _cache_get(self, key: str, ttl: int) -> Any | None:
        with self._lock:
            conn = sqlite3.connect(self.db_path)
            try:
                row = conn.execute(
                    "SELECT payload, created_at FROM cache WHERE cache_key = ?",
                    (key,),
                ).fetchone()
                if not row:
                    return None
                payload, created_at = row
                if int(time.time()) - int(created_at) > ttl:
                    return None
                return json.loads(payload)
            except Exception:
                return None
            finally:
                conn.close()

    def _cache_set(self, key: str, value: Any) -> None:
        with self._lock:
            conn = sqlite3.connect(self.db_path)
            try:
                conn.execute(
                    "REPLACE INTO cache (cache_key, payload, created_at) VALUES (?, ?, ?)",
                    (key, json.dumps(value, ensure_ascii=False), int(time.time())),
                )
                conn.commit()
            finally:
                conn.close()

    def _request_json(self, lang: str, params: dict[str, Any]) -> dict[str, Any]:
        api_path = WIKI_API_PATHS.get(lang, WIKI_API_PATHS["ru"])
        full_params = {"format": "json", **params}
        query_str = urllib.parse.urlencode(full_params)
        status, _, raw = self._http.get(
            f"{api_path}?{query_str}",
            headers={
                "Accept": "application/json",
                "Accept-Encoding": "gzip",
            },
        )
        if status >= 400:
            raise RuntimeError(f"Wiki API HTTP {status}")
        return json.loads(raw.decode("utf-8", errors="replace"))

    def _clean_snippet(self, html_snippet: str) -> str:
        text = re.sub(r"<[^>]+>", "", html_snippet or "")
        text = re.sub(r"\s+", " ", text).strip()
        return text

    def search(self, query: str, lang: str = "ru", limit: int = 12) -> dict[str, Any]:
        q = (query or "").strip()
        lang = "en" if lang == "en" else "ru"
        if not q:
            return {"query": q, "lang": lang, "results": [], "fallbackUsed": False}

        cache_key = f"search:v4:{lang}:{limit}:{q.lower()}"
        cached = self._cache_get(cache_key, SEARCH_TTL_SECONDS)
        if cached is not None:
            return cached

        # Prepend high-confidence category/section matches (e.g. "Булавы"/"Цепы" -> "Кистени", "Крюки" -> "Крюки-кошки")
        prefixed: list[dict[str, Any]] = []
        seen_titles: set[str] = set()
        for hit in get_search_engine().search(q, limit=4):
            if hit.get("kind") in ("Раздел", "Механика", "Босс") and hit.get("score", 0) >= 85.0:
                t_val = hit["en"] if lang == "en" and hit.get("en") else hit["ru"]
                if t_val and t_val.lower() not in seen_titles:
                    seen_titles.add(t_val.lower())
                    sub_en = hit.get("en") or ""
                    prefixed.append(
                        {
                            "title": t_val,
                            "snippet": f"{hit['kind']}" + (f" • {sub_en}" if sub_en and sub_en.lower() != t_val.lower() else ""),
                            "lang": lang,
                            "url": WIKI_BASE_URLS[lang] + urllib.parse.quote(t_val.replace(" ", "_")),
                            "exact": hit.get("score", 0) >= 95.0,
                        }
                    )

        # Single combined MediaWiki API call (instead of 2 sequential roundtrips!)
        results = self._search_single_lang(q, lang, limit)
        fallback_used = False

        if not results and not prefixed:
            other_lang = "en" if lang == "ru" else "ru"
            alt_results = self._search_single_lang(q, other_lang, limit)
            if alt_results:
                results = alt_results
                fallback_used = True

        merged: list[dict[str, Any]] = list(prefixed)
        for item in results:
            if item["title"].lower() not in seen_titles:
                seen_titles.add(item["title"].lower())
                merged.append(item)
            if len(merged) >= limit:
                break

        payload = {
            "query": q,
            "lang": lang,
            "results": merged,
            "fallbackUsed": fallback_used,
        }
        if merged:
            self._cache_set(cache_key, payload)
        return payload

    def _search_single_lang(self, q: str, lang: str, limit: int) -> list[dict[str, Any]]:
        results: list[dict[str, Any]] = []
        seen: set[str] = set()

        # Single MediaWiki query combining prefixsearch + fulltext search in ONE roundtrip!
        try:
            data = self._request_json(
                lang,
                {
                    "action": "query",
                    "list": "prefixsearch|search",
                    "pssearch": q,
                    "psnamespace": 0,
                    "pslimit": min(limit, 6),
                    "srsearch": q,
                    "srnamespace": 0,
                    "srlimit": limit,
                    "srprop": "snippet",
                },
            )
            qobj = data.get("query", {})
            sr_items = qobj.get("search", [])
            ps_items = qobj.get("prefixsearch", [])
            snippet_map = {item["title"]: self._clean_snippet(item.get("snippet", "")) for item in sr_items}

            def _is_junk_page(t: str) -> bool:
                low = t.lower()
                return (
                    low.startswith("устаревшее:")
                    or low.startswith("legacy:")
                    or low.endswith("/row")
                    or low.endswith("/ряд")
                    or low.endswith("/table")
                    or low.endswith("/doc")
                    or "/row/" in low
                )

            for item in ps_items:
                title = item["title"]
                if title not in seen and not _is_junk_page(title):
                    seen.add(title)
                    disp_title = self._rename_crimtane(title) if lang == "ru" else title
                    disp_snip = self._rename_crimtane(snippet_map.get(title, "")) if lang == "ru" else snippet_map.get(title, "")
                    results.append(
                        {
                            "title": disp_title,
                            "snippet": disp_snip,
                            "lang": lang,
                            "url": WIKI_BASE_URLS[lang] + urllib.parse.quote(title.replace(" ", "_")),
                            "exact": disp_title.lower() == q.lower() or title.lower() == q.lower(),
                        }
                    )

            for item in sr_items:
                title = item["title"]
                if title not in seen and not _is_junk_page(title) and len(results) < limit:
                    seen.add(title)
                    disp_title = self._rename_crimtane(title) if lang == "ru" else title
                    raw_snip = self._clean_snippet(item.get("snippet", ""))
                    disp_snip = self._rename_crimtane(raw_snip) if lang == "ru" else raw_snip
                    results.append(
                        {
                            "title": disp_title,
                            "snippet": disp_snip,
                            "lang": lang,
                            "url": WIKI_BASE_URLS[lang] + urllib.parse.quote(title.replace(" ", "_")),
                            "exact": disp_title.lower() == q.lower() or title.lower() == q.lower(),
                        }
                    )
        except Exception:
            pass

        return results

    def get_article(self, title: str, lang: str = "ru", refresh: bool = False) -> dict[str, Any]:
        clean_title = (title or "").strip()
        lang = "en" if lang == "en" else "ru"
        if not clean_title:
            raise ValueError("Пустое название статьи")

        cache_key = f"article:v11:{lang}:{clean_title.lower()}"
        if not refresh:
            cached = self._cache_get(cache_key, ARTICLE_TTL_SECONDS)
            if cached is not None:
                return {**cached, "cached": True}

        # Deduplicate concurrent requests for the same article (e.g., hover-prefetch + immediate click)
        slot: dict[str, Any] | None = None
        is_owner = False
        if not refresh:
            with self._inflight_lock:
                existing = self._inflight_articles.get(cache_key)
                if existing is not None:
                    slot = existing
                else:
                    slot = {"event": threading.Event(), "result": None, "error": None}
                    self._inflight_articles[cache_key] = slot
                    is_owner = True

            if not is_owner and slot is not None:
                slot["event"].wait(timeout=35.0)
                if slot["error"] is not None:
                    raise slot["error"]
                if slot["result"] is not None:
                    return {**slot["result"], "cached": True}

        try:
            result = self._load_article_uncached(clean_title, lang, cache_key)
            if is_owner and slot is not None:
                slot["result"] = result
            return result
        except Exception as exc:
            if is_owner and slot is not None:
                slot["error"] = exc
            raise
        finally:
            if is_owner and slot is not None:
                slot["event"].set()
                with self._inflight_lock:
                    if self._inflight_articles.get(cache_key) is slot:
                        del self._inflight_articles[cache_key]

    def _load_article_uncached(self, clean_title: str, lang: str, cache_key: str) -> dict[str, Any]:
        data = self._fetch_parse(clean_title, lang)

        # Direct Кримтан -> Багротан fallback for Russian Wiki pages lacking a redirect
        if "error" in data and lang == "ru" and "кримтан" in clean_title.lower():
            alt_crim = re.sub(
                r"([Кк])римтан",
                lambda m: ("Б" if m.group(1) == "К" else "б") + "агротан",
                clean_title,
            )
            if alt_crim != clean_title:
                trial_c = self._fetch_parse(alt_crim, lang)
                if "parse" in trial_c:
                    data = trial_c

        # Smart bilingual resolution via unified search engine (handles colloquial/permuted RU & EN names!)
        if "error" in data:
            resolved = get_search_engine().resolve(clean_title)
            if resolved:
                # Try official name on requested lang first
                cand_primary = resolved["ru"] if lang == "ru" else resolved["en"]
                cand_secondary = resolved["en"] if lang == "ru" else resolved["ru"]
                if cand_primary and cand_primary.lower() != clean_title.lower():
                    trial = self._fetch_parse(cand_primary, lang)
                    if "parse" in trial:
                        data = trial
                if "error" in data and cand_secondary:
                    other_lang = "en" if lang == "ru" else "ru"
                    trial2 = self._fetch_parse(cand_secondary, other_lang)
                    if "parse" in trial2:
                        # Check if the EN/RU page links back to our preferred language!
                        ll_target = next(
                            (l.get("*") for l in trial2["parse"].get("langlinks", []) if l.get("lang") == lang),
                            None,
                        )
                        if ll_target:
                            trial3 = self._fetch_parse(ll_target, lang)
                            if "parse" in trial3:
                                data = trial3
                        if "error" in data:
                            lang = other_lang
                            data = trial2

        if "error" in data:
            other_lang = "en" if lang == "ru" else "ru"
            alt = self._fetch_parse(clean_title, other_lang)
            if "parse" in alt:
                lang = other_lang
                data = alt
            else:
                sr = self._search_single_lang(clean_title, lang, 3)
                if not sr:
                    sr = self._search_single_lang(clean_title, other_lang, 3)
                if sr:
                    lang = sr[0]["lang"]
                    data = self._fetch_parse(sr[0]["title"], lang)

        if "parse" not in data:
            err_msg = data.get("error", {}).get("info", "Статья не найдена на Terraria Wiki")
            raise FileNotFoundError(err_msg)

        parsed = data["parse"]
        resolved_title = parsed.get("title", clean_title)
        display_title = self._rename_crimtane(resolved_title) if lang == "ru" else resolved_title
        raw_html = parsed.get("text", {}).get("*", "")
        clean_html, sections, structured = self._sanitize_html(raw_html, lang, page_title=display_title)

        target_other = "en" if lang == "ru" else "ru"
        other_lang_title = None
        for ll in parsed.get("langlinks", []):
            if ll.get("lang") == target_other:
                other_lang_title = ll.get("*")
                break

        result = {
            "title": display_title,
            "lang": lang,
            "url": WIKI_BASE_URLS[lang] + urllib.parse.quote(resolved_title.replace(" ", "_")),
            "otherLang": target_other if other_lang_title else None,
            "otherLangTitle": other_lang_title,
            "sections": sections,
            "structured": structured,
            "html": clean_html,
            "cached": False,
            "fetchedAt": int(time.time()),
        }
        self._cache_set(cache_key, result)
        resolved_key = f"article:v11:{lang}:{display_title.lower()}"
        if resolved_key != cache_key:
            self._cache_set(resolved_key, result)
        return result

    @staticmethod
    def _rename_crimtane(text: str) -> str:
        if not text or ("багротан" not in text.lower() and "багрота\u0301н" not in text.lower() and "ба\u0301гротан" not in text.lower()):
            return text
        return re.sub(
            r"([Бб])а\u0301?грота(\u0301?)н",
            lambda m: ("К" if m.group(1) == "Б" else "к") + "римта" + m.group(2) + "н",
            text,
        )

    def _fetch_cdn_page(self, title: str, lang: str) -> dict[str, Any] | None:
        """Fetch Cloudflare-cached static wiki HTML (~0.13s instead of 10-27s MediaWiki action=parse)."""
        enc = urllib.parse.quote(title.replace(" ", "_"), safe="/():,'!")
        prefix = "/ru/wiki/" if lang == "ru" else "/wiki/"
        try:
            status, _, raw = self._http.get(
                prefix + enc,
                headers={
                    "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
                    "Accept-Encoding": "gzip",
                },
            )
        except Exception:
            return None

        if status == 404:
            return {"error": {"code": "missingtitle", "info": "Статья не найдена на Terraria Wiki"}}
        if status != 200 or not raw:
            return None

        html_doc = raw.decode("utf-8", errors="replace")
        soup = BeautifulSoup(html_doc, "html.parser")
        if soup.select_one(".noarticletext"):
            return {"error": {"code": "missingtitle", "info": "Статья не найдена на Terraria Wiki"}}

        content = soup.select_one("#mw-content-text > .mw-parser-output") or soup.select_one("#mw-content-text .mw-parser-output")
        if content is None:
            return None

        h1 = soup.select_one("#firstHeading")
        resolved_title = h1.get_text(" ", strip=True) if h1 else title
        resolved_title = re.sub(r"\s+", " ", resolved_title).strip() or title

        other = "en" if lang == "ru" else "ru"
        langlinks: list[dict[str, str]] = []
        ll_el = (
            soup.select_one(f"li.interlanguage-link.interwiki-{other} a")
            or soup.select_one(f'a.interlanguage-link-target[lang="{other}"]')
        )
        if ll_el and ll_el.get("href"):
            href = ll_el["href"]
            m_ll = re.search(r"/(?:ru/)?wiki/([^#?]+)", href)
            if m_ll:
                other_title = urllib.parse.unquote(m_ll.group(1)).replace("_", " ").strip()
                if other_title:
                    langlinks.append({"lang": other, "*": other_title})

        return {
            "parse": {
                "title": resolved_title,
                "text": {"*": str(content)},
                "langlinks": langlinks,
            }
        }

    def _fetch_parse(self, title: str, lang: str) -> dict[str, Any]:
        # 1. Try Cloudflare CDN direct HTML first (40x-90x faster and immune to MediaWiki Lua parse timeouts!)
        cdn_data = self._fetch_cdn_page(title, lang)
        if cdn_data is not None:
            return cdn_data

        # 2. Fallback to MediaWiki action=parse JSON API
        return self._request_json(
            lang,
            {
                "action": "parse",
                "page": title,
                "prop": "text|sections|langlinks|displaytitle",
                "redirects": 1,
                "disableeditsection": 1,
            },
        )

    def _sanitize_html(
        self, raw_html: str, lang: str, page_title: str = ""
    ) -> tuple[str, list[dict[str, Any]], dict[str, Any]]:
        soup = BeautifulSoup(raw_html, "html.parser")

        if lang == "ru":
            for node in soup.find_all(string=True):
                if isinstance(node, NavigableString):
                    renamed = self._rename_crimtane(str(node))
                    if renamed != str(node):
                        node.replace_with(renamed)

        remove_selectors = [
            "script",
            "style",
            "noscript",
            ".mw-editsection",
            ".navbox",
            ".master-template",
            ".mw-empty-elt",
            "#toc",
            ".toc",
            ".noprint",
            ".history",
            ".navigation-not-searchable",
            ".mw-references-wrap",
            ".message-box",
            ".msgbox-template-exclusive",
            ".mbox",
            ".dablink",
            ".eico",
            "span.id",
            "sup.reference",
        ]
        for selector in remove_selectors:
            for el in soup.select(selector):
                el.decompose()

        for span in soup.select(".stack, .s"):
            digit_imgs = span.find_all("img", alt=re.compile(r"Stack digit \d"))
            if digit_imgs:
                digits = "".join(
                    re.search(r"(\d)", img.get("alt", "")).group(1)
                    for img in digit_imgs
                    if re.search(r"(\d)", img.get("alt", ""))
                )
                if digits:
                    span.clear()
                    span.string = digits

        img_index = 0
        for img in soup.find_all("img"):
            alt_text = img.get("alt") or ""
            m_digit = re.match(r"^Stack digit (\d)\.png$", alt_text)
            if m_digit:
                img.replace_with(m_digit.group(1))
                continue

            src = img.get("data-src") or img.get("src") or ""
            if src.startswith("//"):
                src = "https:" + src
            elif src.startswith("/"):
                src = "https://terraria.wiki.gg" + src

            if src.startswith("http://") or src.startswith("https://"):
                img["src"] = "/api/wiki/img?url=" + urllib.parse.quote(src, safe="")
            else:
                img["src"] = src

            if img.get("srcset"):
                del img["srcset"]
            if img.get("data-src"):
                del img["data-src"]
            if img_index < 160:
                if img.get("loading"):
                    del img["loading"]
            else:
                img["loading"] = "lazy"
            img_index += 1

        for a in soup.find_all("a"):
            href = a.get("href") or ""
            if not href or href.startswith("#"):
                continue

            internal_lang = None
            target_page = None

            m_ru = re.match(r"^(?:https?://terraria\.wiki\.gg)?/ru/wiki/([^#?]+)", href)
            m_en = re.match(r"^(?:https?://terraria\.wiki\.gg)?/wiki/([^#?]+)", href)
            if m_ru:
                internal_lang = "ru"
                target_page = urllib.parse.unquote(m_ru.group(1)).replace("_", " ")
            elif m_en:
                internal_lang = "en"
                target_page = urllib.parse.unquote(m_en.group(1)).replace("_", " ")

            if target_page and not any(
                target_page.startswith(prefix)
                for prefix in (
                    "File:", "Файл:", "Category:", "Категория:", "Special:", "Служебная:",
                    "Template:", "Шаблон:", "Help:", "Справка:", "Talk:", "Обсуждение:", "Terraria Wiki:",
                )
            ):
                a["href"] = "#"
                a["data-wiki-title"] = target_page
                a["data-wiki-lang"] = internal_lang or lang
                existing_cls = a.get("class") or []
                if isinstance(existing_cls, str):
                    existing_cls = existing_cls.split()
                a["class"] = existing_cls + ["wiki-internal-link"]
            elif target_page:
                a["href"] = "https://terraria.wiki.gg" + href if href.startswith("/") else href
                a["target"] = "_blank"
                a["rel"] = "noopener noreferrer"
            elif href.startswith("http://") or href.startswith("https://"):
                a["target"] = "_blank"
                a["rel"] = "noopener noreferrer"

        # 1. Extract structured card data + DROPS / OBTAINMENT from .infoboxes before removing them!
        hero_sprite: str | None = None
        preview_sprites: list[str] = []
        stats: list[dict[str, str]] = []
        drops: list[dict[str, Any]] = []
        tooltip_text: str | None = None
        item_type: str | None = None
        buy_price: str | None = None

        skip_stat_labels = {
            "при ударе", "при смерти", "при использование", "при использовании",
            "исследование", "внутренний id", "внутренний ид", "internal item id",
            "internal npc id", "research", "sounds", "звуки", "имеет иммунитет к",
            "immune to",
        }
        bad_img_hints = ("auto_icon", "rarity_color", "desktop_only", "console_only", "mobile_only", "classic_mode", "expert_mode", "master_mode", "stack_digit", "coin")

        infoboxes = soup.select(".infobox")
        main_ib = None
        drop_ibs = []
        for ib in infoboxes:
            cls = ib.get("class") or []
            if "drop" in cls or "drops" in cls:
                drop_ibs.append(ib)
            elif main_ib is None:
                main_ib = ib

        if main_ib is not None:
            seen_srcs: set[str] = set()
            for im in main_ib.select("img"):
                s = im.get("src") or ""
                low = urllib.parse.unquote(s).lower()
                if not s or any(b in low for b in bad_img_hints):
                    continue
                if s in seen_srcs:
                    continue
                seen_srcs.add(s)
                if hero_sprite is None:
                    hero_sprite = s
                elif len(preview_sprites) < 2:
                    preview_sprites.append(s)

            seen_labels: set[str] = set()
            for tr in main_ib.select("tr"):
                th = tr.find("th")
                td = tr.find("td")
                if not th or not td:
                    continue
                lbl = re.sub(r"\s+", " ", th.get_text(" ", strip=True)).strip().rstrip(":")
                val = re.sub(r"\s+", " ", td.get_text(" ", strip=True)).strip()
                lbl_low = lbl.lower()
                if not lbl or not val or lbl_low in skip_stat_labels or lbl_low in seen_labels:
                    continue
                if lbl_low in ("подсказка", "tooltip"):
                    tooltip_text = val
                    continue
                if lbl_low in ("тип", "type") and item_type is None:
                    item_type = val
                    continue
                if lbl_low in ("покупка", "buy", "стоимость покупки"):
                    buy_price = val
                if lbl_low in ("редкость", "rarity"):
                    m_r = re.search(r"(-?\d+)", val)
                    val = f"Уровень {int(m_r.group(1))}" if m_r else val
                seen_labels.add(lbl_low)
                stats.append({"label": lbl, "value": val[:120]})
                if len(stats) >= 10:
                    break

        # Extract ALL drop sources (mobs, bosses, treasure bags, crates) from .infobox.drop!
        seen_drops: set[tuple[str, str]] = set()
        for dib in drop_ibs:
            for tr in dib.select("tr"):
                tds = tr.find_all("td", recursive=False)
                if len(tds) < 2:
                    continue
                tr_cls = set(tr.get("class") or [])
                mode_tag = ""
                if "m-expert-master" in tr_cls or "m-expert" in tr_cls:
                    mode_tag = "Эксперт / Мастер"
                elif "m-master" in tr_cls:
                    mode_tag = "Мастер"
                elif "m-normal" in tr_cls:
                    mode_tag = "Классика"

                ent_td = tds[0]
                ent_box = ent_td.select_one(".entity-name") or ent_td
                # Remove hidden sort <s> inside ent_td if fallback
                for s_tag in ent_box.find_all("s"):
                    s_tag.decompose()
                img = ent_box.find("img")
                img_src = img.get("src") if img else ""
                link = None
                for a in ent_box.find_all("a"):
                    if a.get_text(strip=True):
                        link = a
                        break
                if link is None:
                    link = ent_box.find("a")
                ent_name = re.sub(r"\s+", " ", ent_box.get_text(" ", strip=True)).strip()
                ent_name = ent_name.replace("« ", "«").replace(" »", "»")
                wiki_title = (link.get("data-wiki-title") if link else None) or ent_name
                wiki_lang = (link.get("data-wiki-lang") if link else None) or lang

                qty_val = self._extract_mode_cell_text(tds[1]) if len(tds) >= 2 else ""
                rate_val = self._extract_mode_cell_text(tds[2]) if len(tds) >= 3 else ""

                key = (ent_name.lower(), mode_tag)
                if ent_name and key not in seen_drops:
                    seen_drops.add(key)
                    drops.append(
                        {
                            "name": ent_name,
                            "title": wiki_title,
                            "lang": wiki_lang,
                            "img": img_src or "",
                            "qty": qty_val,
                            "rate": rate_val,
                            "mode": mode_tag,
                        }
                    )

        for extra_ib in infoboxes:
            extra_ib.decompose()

        # Transform bulky Terraria Wiki recipe tables into compact inventory-style icon-slot rows!
        recipe_meta = self._transform_recipe_tables(soup, lang, page_title=page_title)

        # Wrap remaining wide tables in scroll wrapper
        for table in soup.find_all("table"):
            parent = table.parent
            if parent and parent.name == "div" and "wiki-table-wrap" in (parent.get("class") or []):
                continue
            wrapper = soup.new_tag("div", **{"class": "wiki-table-wrap"})
            table.wrap(wrapper)

        root = soup.select_one(".mw-parser-output") or soup

        # 2. Split into compact lead summary + clean collapsible section cards
        lead_parts: list[str] = []
        section_blocks: list[dict[str, Any]] = []
        sections_toc: list[dict[str, Any]] = []

        collapse_keywords = (
            "интересные факты", "история", "достижен", "см. также", "галерея",
            "trivia", "history", "achievement", "see also", "gallery", "footnotes", "references",
        )

        current_sec: dict[str, Any] | None = None
        sec_idx = 0

        for child in list(root.children):
            name = getattr(child, "name", None)
            if name is None:
                continue
            if name == "h2":
                sec_title = re.sub(r"\s+", " ", child.get_text(" ", strip=True)).strip()
                if not sec_title:
                    continue
                sec_id = f"wiki-sec-{sec_idx}"
                sec_idx += 1
                low_t = sec_title.lower()
                # Completely skip "История" / "Сноски" / "References" bloat
                if low_t in ("история", "history", "ссылки", "сноски", "references", "footnotes", "примечания и ссылки"):
                    current_sec = {"skip": True}
                    continue
                collapsed = any(k in low_t for k in collapse_keywords)
                current_sec = {
                    "id": sec_id,
                    "title": sec_title,
                    "parts": [],
                    "collapsed": collapsed,
                    "skip": False,
                }
                section_blocks.append(current_sec)
                sections_toc.append({"id": sec_id, "title": sec_title, "level": 2})
                continue

            if current_sec is None:
                # Lead content before first H2
                txt_check = child.get_text(" ", strip=True) if hasattr(child, "get_text") else ""
                if name == "p" and txt_check and len(lead_parts) < 3:
                    lead_parts.append(str(child))
                elif name in ("ul", "div") and txt_check and len(lead_parts) < 2 and "hatnote" not in (child.get("class") or []):
                    lead_parts.append(str(child))
            elif not current_sec.get("skip"):
                current_sec["parts"].append(str(child))

        clean_sections = []
        for sb in section_blocks:
            joined = "".join(sb["parts"]).strip()
            if joined:
                clean_sections.append(
                    {
                        "id": sb["id"],
                        "title": sb["title"],
                        "html": joined,
                        "collapsed": sb["collapsed"],
                    }
                )

        # Detect exact obtainment methods: craft recipes, shimmer transmutation, NPC shop, chests/crates/fishing/quests
        craft_sec_id = None
        obtain_sec_id = None
        for cs in clean_sections:
            t_low = cs["title"].lower()
            if craft_sec_id is None and any(k in t_low for k in ("создан", "craft", "рецепт")):
                craft_sec_id = cs["id"]
            if obtain_sec_id is None and any(k in t_low for k in ("получен", "добыч", "obtain", "выпаден")):
                obtain_sec_id = cs["id"]

        lead_joined = "".join(lead_parts)
        lead_plain = re.sub(r"<[^>]+>", " ", lead_joined)
        lead_plain = re.sub(r"\s+", " ", lead_plain).strip()
        lead_low = lead_plain.lower()

        shop_info = self._extract_shop_info(lead_joined, buy_price, lang)
        obtain_note_html = self._extract_obtain_note(lead_parts, clean_sections, obtain_sec_id, drops, shop_info)

        craft_obtain = None
        if recipe_meta["craftCount"] > 0 and craft_sec_id:
            craft_obtain = {
                "count": recipe_meta["craftCount"],
                "stations": recipe_meta["craftStations"][:3],
                "stationText": recipe_meta["craftStationText"],
                "target": craft_sec_id,
            }

        shimmer_obtain = recipe_meta["shimmerFrom"][:6]
        if craft_sec_id:
            for sh in shimmer_obtain:
                sh["target"] = craft_sec_id

        obtain_tags: list[dict[str, str]] = []
        if shop_info:
            lbl = f"Покупка у «{shop_info['npc']}»" if shop_info.get("npc") else "Покупка у НИПа"
            if shop_info.get("price"):
                lbl += f": {shop_info['price']}"
            obtain_tags.append({"kind": "shop", "label": lbl})
        if craft_obtain:
            obtain_tags.append({"kind": "craft", "label": "Крафт", "target": craft_sec_id})
        if shimmer_obtain:
            obtain_tags.append({"kind": "shimmer", "label": "Мерцание (Shimmer)", "target": craft_sec_id or ""})
        if obtain_sec_id:
            obtain_tags.append({"kind": "obtain", "label": "Раздел «Получение»", "target": obtain_sec_id})

        has_chest_drop = any(any(w in d["name"].lower() for w in ("сундук", "chest")) for d in drops)
        has_crate_drop = any(any(w in d["name"].lower() for w in ("ящик", "crate")) for d in drops)
        if not has_chest_drop and any(w in lead_low for w in ("сундук", "chest")):
            obtain_tags.append({"kind": "chest", "label": "Сундуки"})
        if not has_crate_drop and any(w in lead_low for w in ("ящик", "crate")):
            obtain_tags.append({"kind": "crate", "label": "Ящики (рыбалка)"})
        if any(w in lead_low for w in ("рыбалк", "вылов", "удочк", "fishing", "задани", "квест", "рыбака", "angler")):
            obtain_tags.append({"kind": "fish", "label": "Рыбалка / Квесты"})

        structured = {
            "sprite": hero_sprite,
            "previews": preview_sprites,
            "itemType": item_type,
            "tooltip": tooltip_text,
            "stats": stats,
            "drops": drops[:24],
            "buyPrice": buy_price,
            "shop": shop_info,
            "craftObtain": craft_obtain,
            "shimmerObtain": shimmer_obtain,
            "obtainNoteHtml": obtain_note_html,
            "obtainTags": obtain_tags,
            "leadHtml": lead_joined,
            "blocks": clean_sections,
        }

        return str(root), sections_toc, structured

    def _extract_mode_cell_text(self, td: Any) -> str:
        """Cleanly extract Classic / Expert / Master numbers from a drop table cell."""
        parts: list[str] = []
        mode_spans = td.select(".m-normal, .m-expert, .m-expert-master, .m-master")
        if mode_spans:
            for sp in mode_spans:
                t = re.sub(r"\s+", " ", sp.get_text(" ", strip=True)).strip()
                if t and t not in parts:
                    parts.append(t)
        if not parts:
            raw = re.sub(r"\s+", " ", td.get_text(" ", strip=True)).strip()
            if raw:
                parts.append(raw)
        return " / ".join(parts)

    def _extract_item_chips(self, cell: Any, default_lang: str) -> list[dict[str, Any]]:
        """Extract structured items [{name, title, lang, img, qty}] from a recipe table cell."""
        items: list[dict[str, Any]] = []
        # Prefer <li> elements (ingredients), fallback to direct span.i (result / stations)
        lis = cell.find_all("li")
        containers = lis if lis else cell.select("span.i")
        seen_spans: set[int] = set()

        for box in containers:
            sp = box if (getattr(box, "name", None) == "span" and "i" in (box.get("class") or [])) else box.select_one("span.i")
            if not sp or id(sp) in seen_spans:
                continue
            seen_spans.add(id(sp))

            img = sp.find("img")
            img_src = img.get("src") if img else ""

            link = None
            for a in sp.find_all("a"):
                if a.get_text(strip=True):
                    link = a
                    break
            if link is None:
                link = sp.find("a")

            name = re.sub(r"\s+", " ", sp.get_text(" ", strip=True)).strip()
            name = name.replace("« ", "«").replace(" »", "»")
            wiki_title = (link.get("data-wiki-title") if link else None) or name
            wiki_lang = (link.get("data-wiki-lang") if link else None) or default_lang

            # Quantity (<span class="am">30</span>) in sibling or parent <li>
            am = box.select_one("span.am") if box is not sp else None
            if am is None and sp.next_sibling:
                sib = sp.next_sibling
                if getattr(sib, "name", None) == "span" and "am" in (sib.get("class") or []):
                    am = sib
            qty_text = am.get_text(strip=True) if am else ""
            m_qty = re.search(r"(\d+)", qty_text)
            qty = int(m_qty.group(1)) if m_qty else 1

            if name:
                items.append(
                    {
                        "name": name,
                        "title": wiki_title,
                        "lang": wiki_lang,
                        "img": img_src or "",
                        "qty": qty,
                    }
                )
        return items

    def _make_recipe_slot(self, soup: BeautifulSoup, item: dict[str, Any], loc_label: str, extra_cls: str = "") -> Any:
        btn = soup.new_tag(
            "button",
            **{
                "class": f"inv-slot recipe-slot {extra_cls}".strip(),
                "type": "button",
                "data-open-wiki": item["title"],
                "data-wiki-lang": item["lang"],
                "data-item-name": item["name"],
                "data-item-count": str(item["qty"]),
                "data-item-loc": loc_label,
            },
        )
        if item["img"]:
            img = soup.new_tag("img", **{"class": "t-sprite slot-sprite", "src": item["img"], "alt": "", "loading": "lazy"})
            btn.append(img)
        else:
            fb = soup.new_tag("span", **{"class": "inv-slot-fallback", "style": "display:inline-flex;"})
            fb.string = re.sub(r"[^а-яА-Яa-zA-Z0-9]", "", item["name"])[:2] or "?"
            btn.append(fb)
        if item["qty"] > 1:
            q = soup.new_tag("span", **{"class": "inv-slot-qty"})
            q.string = f"x{item['qty']}"
            btn.append(q)
        return btn

    @staticmethod
    def _norm_title_cmp(text: str) -> str:
        t = (text or "").lower().replace("ё", "е")
        t = re.sub(r"[«»\"'()\[\]]", " ", t)
        return re.sub(r"\s+", " ", t).strip()

    @classmethod
    def _titles_match(cls, res_name: str, res_title: str, page_title: str) -> bool:
        pt = cls._norm_title_cmp(page_title)
        if not pt:
            return False
        for cand in (cls._norm_title_cmp(res_name), cls._norm_title_cmp(res_title)):
            if not cand:
                continue
            if cand == pt:
                return True
            # Handle singular vs plural article titles (e.g. "магические зеркала" vs "магическое зеркало")
            pt_words = pt.split()
            c_words = cand.split()
            if len(pt_words) == len(c_words) and len(pt_words) >= 1:
                if all(
                    (pw == cw) or (len(pw) >= 4 and len(cw) >= 4 and pw[: max(4, min(len(pw), len(cw)) - 2)] == cw[: max(4, min(len(pw), len(cw)) - 2)])
                    for pw, cw in zip(pt_words, c_words)
                ):
                    return True
        return False

    @staticmethod
    def _find_preceding_heading(el: Any) -> str:
        node = el
        for _ in range(4):
            prev = node.previous_sibling if node else None
            while prev is not None:
                name = getattr(prev, "name", None)
                if name in ("h2", "h3", "h4"):
                    return re.sub(r"\s+", " ", prev.get_text(" ", strip=True)).strip().lower()
                if name in ("div", "section"):
                    h = prev.find(["h3", "h4", "h2"])
                    if h:
                        return re.sub(r"\s+", " ", h.get_text(" ", strip=True)).strip().lower()
                prev = prev.previous_sibling
            node = node.parent if node else None
            if node is None or getattr(node, "name", None) in ("body", "[document]"):
                break
        return ""

    @staticmethod
    def _extract_shop_info(lead_html: str, buy_price: str | None, lang: str) -> dict[str, Any] | None:
        lead_soup = BeautifulSoup(lead_html, "html.parser")
        lead_text = re.sub(r"\s+", " ", lead_soup.get_text(" ", strip=True))
        lead_low = lead_text.lower()
        has_buy_phrase = any(
            w in lead_low
            for w in ("купить у", "продаёт", "продается у", "продаётся у", "приобрести у", "purchased from", "bought from", "sold by")
        )
        if not buy_price and not has_buy_phrase:
            return None

        npc_title = None
        npc_lang = lang
        # Find the link right after "купить у" / "продаётся у" / "bought from" / "sold by"
        m = re.search(
            r"(?:купить\s+у|прода[её]тся\s+у|приобрести\s+у|прода[её]т|bought\s+from|purchased\s+from|sold\s+by)\s*([^.;]{0,120})",
            lead_html,
            flags=re.IGNORECASE,
        )
        if m:
            frag = BeautifulSoup(m.group(1), "html.parser")
            for a in frag.select("a.wiki-internal-link"):
                t = (a.get("data-wiki-title") or "").strip()
                if t and not any(bad in t.lower() for bad in ("монет", "coin", "золот", "серебр", "платин", "режим", "mode")):
                    npc_title = t
                    npc_lang = a.get("data-wiki-lang") or lang
                    break

        return {
            "price": buy_price or "",
            "npc": npc_title or "",
            "npcLang": npc_lang,
        }

    @staticmethod
    def _extract_obtain_note(
        lead_parts: list[str],
        clean_sections: list[dict[str, Any]],
        obtain_sec_id: str | None,
        drops: list[dict[str, Any]],
        shop_info: dict[str, Any] | None,
    ) -> str:
        """Extract a concise obtainment note without duplicating the Hero lead paragraph."""
        if obtain_sec_id:
            for cs in clean_sections:
                if cs["id"] == obtain_sec_id:
                    bs = BeautifulSoup(cs["html"], "html.parser")
                    p = bs.find("p")
                    if p and len(p.get_text(" ", strip=True)) >= 20:
                        return str(p)
                    break

        # If we already have structured drop cards or shop cards, no need to repeat the Hero lead
        if drops or shop_info:
            return ""

        keywords = (
            "сундук", "ящик", "рыбал", "вылов", "задани", "квест", "наград", "рыбак",
            "добыв", "разби", "выраста", "встреча", "найти в", "находится в", "можно найти",
            "можно получить", "получает", "тенев", "багрян", "горшк",
            "chest", "crate", "fishing", "fished", "quest", "reward", "angler",
            "found in", "obtained from", "mined",
        )
        for p_html in lead_parts:
            ps = BeautifulSoup(p_html, "html.parser")
            txt = re.sub(r"\s+", " ", ps.get_text(" ", strip=True)).strip()
            if len(txt) < 25 or txt.startswith("Эта статья") or txt.startswith("Использование ") or "в действии." in txt[:45]:
                continue
            # Split into sentences and pick only the sentence(s) that actually describe obtainment
            sentences = re.split(r"(?<=[.!?])\s+", txt)
            matched = []
            for sent in sentences:
                s_low = sent.lower()
                if any(k in s_low for k in keywords):
                    # Strip leading "Item (англ. ...) — это ..., который " definition boilerplate
                    clean_s = re.sub(r"^[^—–-]+?[—–-]\s*(?:это\s+)?[^,.]+?,\s*котор(?:ый|ая|ое|ые)\s+", "", sent, flags=re.IGNORECASE)
                    clean_s = clean_s[:1].upper() + clean_s[1:] if clean_s else sent
                    matched.append(clean_s)
            if matched:
                return "<p>" + html.escape(" ".join(matched[:2])) + "</p>"

        return ""

    def _transform_recipe_tables(self, soup: BeautifulSoup, default_lang: str, page_title: str = "") -> dict[str, Any]:
        craft_count = 0
        craft_stations: list[dict[str, Any]] = []
        seen_st_names: set[str] = set()
        craft_station_text = ""
        shimmer_from: list[dict[str, Any]] = []
        seen_shimmer: set[str] = set()

        for table in list(soup.select("table.recipes")):
            rows = table.find_all("tr")
            if len(rows) < 2:
                continue

            heading = self._find_preceding_heading(table)
            is_used_in = any(k in heading for k in ("использует", "используют", "used in"))
            is_shimmer_heading = any(k in heading for k in ("мерцан", "shimmer"))
            is_recipe_heading = any(k in heading for k in ("рецепт", "recipe")) and not is_used_in and not any(k in heading for k in ("дерев", "tree"))

            wrapper = soup.new_tag("div", **{"class": "recipe-list"})
            cur_res: list[dict[str, Any]] = []
            res_left = 0
            cur_st: list[dict[str, Any]] = []
            cur_st_text = ""
            st_left = 0
            built_any = False

            for tr in rows:
                if tr.find("th"):
                    continue
                td_res = tr.find("td", class_="result")
                td_ing = tr.find("td", class_="ingredients")
                td_st = tr.find("td", class_="station")

                if td_res is not None:
                    cur_res = self._extract_item_chips(td_res, default_lang)
                    res_left = int(td_res.get("rowspan") or 1)
                if td_st is not None:
                    cur_st = self._extract_item_chips(td_st, default_lang)
                    cur_st_text = re.sub(r"\s+", " ", td_st.get_text(" ", strip=True)).strip()
                    st_left = int(td_st.get("rowspan") or 1)

                ings = self._extract_item_chips(td_ing, default_lang) if td_ing is not None else []
                if not cur_res and not ings:
                    continue

                # Record exact obtainment metadata (craft recipes & shimmer transmutation into THIS item)
                if cur_res and not is_used_in:
                    primary_res = cur_res[0]
                    st_is_shimmer = is_shimmer_heading or any(
                        any(w in (s["name"].lower()) for w in ("мерцан", "shimmer"))
                        for s in cur_st
                    ) or any(w in cur_st_text.lower() for w in ("мерцан", "shimmer"))

                    res_is_this = self._titles_match(primary_res["name"], primary_res["title"], page_title)
                    if st_is_shimmer:
                        if res_is_this and ings:
                            src_ing = ings[0]
                            if not self._titles_match(src_ing["name"], src_ing["title"], page_title):
                                sk = src_ing["name"].lower()
                                if sk not in seen_shimmer:
                                    seen_shimmer.add(sk)
                                    shimmer_from.append(
                                        {
                                            "name": src_ing["name"],
                                            "title": src_ing["title"],
                                            "lang": src_ing["lang"],
                                            "img": src_ing["img"],
                                            "qty": src_ing["qty"],
                                        }
                                    )
                    elif is_recipe_heading or res_is_this:
                        craft_count += 1
                        for st_it in cur_st:
                            sn = st_it["name"].lower()
                            if sn not in seen_st_names:
                                seen_st_names.add(sn)
                                craft_stations.append(st_it)
                        if not cur_st and cur_st_text and not craft_station_text:
                            craft_station_text = cur_st_text[:40]

                row_el = soup.new_tag("div", **{"class": "recipe-row"})

                # 1. Result column (slot + clean short title)
                res_col = soup.new_tag("div", **{"class": "recipe-res"})
                if cur_res:
                    primary = cur_res[0]
                    res_col.append(self._make_recipe_slot(soup, primary, "Результат крафта", "recipe-res-slot"))
                    lbl = soup.new_tag(
                        "button",
                        **{
                            "class": "recipe-res-name",
                            "type": "button",
                            "data-open-wiki": primary["title"],
                            "data-wiki-lang": primary["lang"],
                        },
                    )
                    lbl.string = primary["name"] + (f" x{primary['qty']}" if primary["qty"] > 1 else "")
                    res_col.append(lbl)
                row_el.append(res_col)

                # 2. Ingredients icon-slot strip
                ing_col = soup.new_tag("div", **{"class": "recipe-ings"})
                for it in ings:
                    ing_col.append(self._make_recipe_slot(soup, it, "Ингредиент"))
                row_el.append(ing_col)

                # 3. Station mini-slots (or "Вручную")
                st_col = soup.new_tag("div", **{"class": "recipe-stations"})
                if cur_st:
                    for st_item in cur_st[:3]:
                        st_col.append(self._make_recipe_slot(soup, st_item, "Рабочее место", "recipe-st-slot"))
                elif cur_st_text:
                    pill = soup.new_tag("span", **{"class": "tag"})
                    pill.string = cur_st_text[:28]
                    st_col.append(pill)
                row_el.append(st_col)

                wrapper.append(row_el)
                built_any = True

                res_left = max(0, res_left - 1)
                st_left = max(0, st_left - 1)
                if res_left == 0:
                    cur_res = []
                if st_left == 0:
                    cur_st = []
                    cur_st_text = ""

            if built_any:
                table.replace_with(wrapper)

        return {
            "craftCount": craft_count,
            "craftStations": craft_stations,
            "craftStationText": craft_station_text,
            "shimmerFrom": shimmer_from,
        }

    def get_item_recipes(self, title: str, lang: str = "ru") -> dict[str, Any]:
        """Extract structured crafting recipes, crafting tree, and used-in recipes for ANY craftable item."""
        article = self.get_article(title, lang=lang)
        st = article.get("structured") or {}
        blocks = st.get("blocks") or []

        craft_block = None
        for b in blocks:
            bt = (b.get("title") or "").lower()
            if any(k in bt for k in ("создан", "craft", "рецепт")):
                craft_block = b
                break

        recipes_parts: list[str] = []
        tree_parts: list[str] = []
        used_in_parts: list[str] = []
        shimmer_parts: list[str] = []

        if craft_block and craft_block.get("html"):
            bs = BeautifulSoup(craft_block["html"], "html.parser")
            mode = "recipes"
            for child in list(bs.children):
                name = getattr(child, "name", None)
                if not name:
                    continue
                if name in ("h3", "h4"):
                    ht = re.sub(r"\s+", " ", child.get_text(" ", strip=True)).strip().lower()
                    if any(k in ht for k in ("использует", "используют", "used in")):
                        mode = "used_in"
                    elif any(k in ht for k in ("дерев", "tree")):
                        mode = "tree"
                    elif any(k in ht for k in ("мерцан", "shimmer")):
                        mode = "shimmer"
                    elif any(k in ht for k in ("рецепт", "recipe")):
                        mode = "recipes"
                    continue

                cls = set(child.get("class") or [])
                if "crafting-tree" in cls or (hasattr(child, "select_one") and child.select_one(".crafting-tree")):
                    tree_parts.append(str(child))
                    continue

                has_rlist = "recipe-list" in cls or (hasattr(child, "select_one") and child.select_one(".recipe-list"))
                if has_rlist:
                    if mode == "used_in":
                        used_in_parts.append(str(child))
                    elif mode == "shimmer":
                        shimmer_parts.append(str(child))
                    else:
                        recipes_parts.append(str(child))

        return {
            "title": article.get("title") or title,
            "otherLangTitle": article.get("otherLangTitle"),
            "lang": article.get("lang") or lang,
            "sprite": st.get("sprite") or "",
            "itemType": st.get("itemType") or "",
            "hasRecipes": bool(recipes_parts),
            "hasTree": bool(tree_parts),
            "hasUsedIn": bool(used_in_parts),
            "hasShimmer": bool(shimmer_parts),
            "recipesHtml": "".join(recipes_parts),
            "treeHtml": "".join(tree_parts),
            "usedInHtml": "".join(used_in_parts),
            "shimmerHtml": "".join(shimmer_parts),
            "obtainTags": st.get("obtainTags") or [],
            "cached": bool(article.get("cached")),
        }
