window.WikiModule = (() => {
  const QUICK_TOPICS = [
    { label: "Зенит", title: "Зенит", sprite: "Zenith.png" },
    { label: "Терра-ботинки", title: "Терра-ботинки", sprite: "Terraspark_Boots.png" },
    { label: "Мерцание", title: "Мерцание", sprite: "Bottomless_Shimmer_Bucket.png" },
    { label: "Хлысты 1.4.5", title: "Хлысты", sprite: "Kaleidoscope.png" },
    { label: "Пилоны", title: "Пилоны", sprite: "Forest_Pylon.png" },
    { label: "Рыбалка", title: "Рыбалка", sprite: "Golden_Fishing_Rod.png" },
    { label: "Зелья", title: "Зелья", sprite: "Ironskin_Potion.png" },
    { label: "Щит Анкха", title: "Щит Анкха", sprite: "Ankh_Shield.png" },
    { label: "Ракушкофон", title: "Ракушкофон", sprite: "Shellphone.png" },
    { label: "Крылья", title: "Крылья" },
    { label: "Перековка", title: "Перековка" }
  ];

  let historyStack = [];
  let historyIdx = -1;
  let lastResults = [];
  let showResultsStrip = true;
  let currentArticle = null;
  let searchTimer = null;
  let searchAbort = null;
  let suggestAbort = null;
  const memArticleCache = new Map();
  const prefetched = new Set();

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderShell() {
    const container = document.getElementById("view-wiki");
    const lang = window.App.getLang();
    const bookmarks = window.App.getState().bookmarks || [];

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-title">Terraria Wiki</h2>
          <p class="page-subtitle">Официальная база terraria.wiki.gg (${lang.toUpperCase()}) без рекламы • кэш статей и спрайтов на диске</p>
        </div>
        <div id="wikiBookmarksWrap" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          ${renderBookmarkChips(bookmarks)}
        </div>
      </div>

      <div class="wiki-top-bar">
        <input id="wikiSearchInput" class="wiki-search-input" type="text" placeholder="Поиск статьи на русском или английском (например: Мерцание, Zenith, Крылья)..." autocomplete="off" />
        <button id="wikiSearchSubmit" class="btn btn-primary">${window.Icons.svg("search")} Найти</button>
        <button id="btnToggleResults" class="btn btn-sm" style="display:none;">Результаты</button>
      </div>

      <div class="chip-row" id="wikiQuickChips">
        ${QUICK_TOPICS.map(t => `
          <button class="chip" data-quick-wiki="${escapeHtml(t.title)}">
            ${t.sprite ? window.Icons.sprite(t.sprite, 16, t.label) : ""}
            <span>${t.label}</span>
          </button>
        `).join("")}
      </div>

      <div id="wikiSearchMeta" style="font-size:12px;color:var(--text-dim);margin-bottom:8px;"></div>
      <div class="wiki-results-strip" id="wikiResultsList" style="display:none;"></div>

      <div id="wikiReaderMount">${renderEmptyReader()}</div>
    `;

    bindEvents();
    if (lastResults.length) renderResults(lastResults);
    if (currentArticle) renderArticle(currentArticle);
  }

  function renderBookmarkChips(bookmarks) {
    if (!bookmarks.length) return "";
    return bookmarks.slice(0, 7).map(b => `
      <button class="wiki-link-chip" data-open-bookmark="${escapeHtml(b.title)}" data-bookmark-lang="${escapeHtml(b.lang || "ru")}">
        ${window.Icons.svg("starFilled", "")} ${escapeHtml(b.title)}
      </button>
    `).join("");
  }

  function renderEmptyReader() {
    return `
      <div class="wiki-reader-card">
        <div class="empty-state" style="padding:60px 24px;">
          <div style="margin-bottom:14px;">${window.Icons.sprite("Zenith.png", 48, "Terraria Wiki")}</div>
          <h3 style="margin:0 0 8px;color:#fff;font-size:18px;">Чистая Terraria Wiki прямо в приложении</h3>
          <p style="max-width:480px;margin:0 auto 18px;">
            Все ссылки внутри статей открываются мгновенно прямо здесь, картинки кэшируются на диск, а искать можно как по-русски, так и по-английски.
          </p>
          <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-primary" data-quick-wiki="История версий/1.4.5">Что нового в 1.4.5</button>
            <button class="btn" data-quick-wiki="Мерцание">Гайд по Мерцанию</button>
            <button class="btn" data-quick-wiki="Хлысты">Все хлысты 1.4.5</button>
          </div>
        </div>
      </div>
    `;
  }

  function bindEvents() {
    const view = document.getElementById("view-wiki");
    const input = document.getElementById("wikiSearchInput");
    const btn = document.getElementById("wikiSearchSubmit");

    const doSearch = () => {
      const q = input.value.trim();
      if (q) runSearch(q, false);
    };

    btn.addEventListener("click", doSearch);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") doSearch();
    });
    input.addEventListener("input", () => {
      clearTimeout(searchTimer);
      const q = input.value.trim();
      if (q.length >= 1) {
        // 1. Instant local 0ms suggestions from 6,195 items + SQLite cache
        runLocalSuggest(q);
      }
      if (q.length >= 2) {
        // 2. Online full-text Terraria Wiki search (debounced & abortable)
        searchTimer = setTimeout(() => runSearch(q, false), 260);
      }
    });

    // Subtle hover prefetch: start fetching article when user hovers a search result
    view.addEventListener("mouseover", (e) => {
      const card = e.target.closest("[data-wiki-result]");
      if (!card) return;
      const t = card.dataset.wikiResult;
      const l = card.dataset.wikiLang || "ru";
      const key = `${l}:${t.toLowerCase()}`;
      if (t && !memArticleCache.has(key) && !prefetched.has(key)) {
        prefetched.add(key);
        fetch(`/api/wiki/article?title=${encodeURIComponent(t)}&lang=${l}`)
          .then(r => r.ok ? r.json() : null)
          .then(a => { if (a && a.title) memArticleCache.set(key, a); })
          .catch(() => {});
      }
    });

    view.addEventListener("click", (e) => {
      const quick = e.target.closest("[data-quick-wiki]");
      if (quick) {
        openArticle(quick.dataset.quickWiki, window.App.getLang());
        return;
      }
      const bm = e.target.closest("[data-open-bookmark]");
      if (bm) {
        openArticle(bm.dataset.openBookmark, bm.dataset.bookmarkLang || "ru");
        return;
      }
      const res = e.target.closest("[data-wiki-result]");
      if (res) {
        showResultsStrip = false;
        openArticle(res.dataset.wikiResult, res.dataset.wikiLang || "ru");
        return;
      }
      if (e.target.closest("#btnToggleResults")) {
        showResultsStrip = !showResultsStrip;
        renderResults(lastResults);
        return;
      }
      const internalLink = e.target.closest("a.wiki-internal-link");
      if (internalLink) {
        e.preventDefault();
        openArticle(internalLink.dataset.wikiTitle, internalLink.dataset.wikiLang || "ru");
        return;
      }
      const tocLink = e.target.closest("[data-toc-target]");
      if (tocLink) {
        const target = document.getElementById(tocLink.dataset.tocTarget);
        if (target) {
          if (target.tagName === "DETAILS") target.open = true;
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
        return;
      }
      if (e.target.closest("#btnWikiBack") && historyIdx > 0) {
        historyIdx--;
        const h = historyStack[historyIdx];
        openArticle(h.title, h.lang, { pushHistory: false });
        return;
      }
      if (e.target.closest("#btnWikiFwd") && historyIdx < historyStack.length - 1) {
        historyIdx++;
        const h = historyStack[historyIdx];
        openArticle(h.title, h.lang, { pushHistory: false });
        return;
      }
      if (e.target.closest("#btnWikiBookmark") && currentArticle) {
        toggleBookmark(currentArticle.title, currentArticle.lang);
        return;
      }
      if (e.target.closest("#btnWikiSwitchLang") && currentArticle && currentArticle.otherLangTitle) {
        openArticle(currentArticle.otherLangTitle, currentArticle.otherLang);
        return;
      }
      if (e.target.closest("#btnWikiRefresh") && currentArticle) {
        openArticle(currentArticle.title, currentArticle.lang, { refresh: true, pushHistory: false });
        return;
      }
      if (e.target.closest("#btnWikiExternal") && currentArticle) {
        window.App.openExternal(currentArticle.url);
      }
    });
  }

  async function runLocalSuggest(query) {
    if (suggestAbort) suggestAbort.abort();
    suggestAbort = new AbortController();
    try {
      const resp = await fetch(`/api/wiki/suggest?q=${encodeURIComponent(query)}&limit=10`, { signal: suggestAbort.signal });
      const data = await resp.json();
      if (data.results && data.results.length) {
        showResultsStrip = true;
        lastResults = data.results;
        renderResults(lastResults, false, true);
      }
    } catch (_) {}
  }

  async function runSearch(query, autoOpenFirst = false) {
    const input = document.getElementById("wikiSearchInput");
    const meta = document.getElementById("wikiSearchMeta");
    if (input && input.value !== query) input.value = query;
    showResultsStrip = !autoOpenFirst;
    if (searchAbort) searchAbort.abort();
    searchAbort = new AbortController();

    if (meta && !lastResults.length) {
      meta.innerHTML = `<span class="spinner" style="width:12px;height:12px;vertical-align:middle;margin-right:6px;"></span> Ищем «${escapeHtml(query)}»...`;
    }

    try {
      const lang = window.App.getLang();
      const resp = await fetch(`/api/wiki/search?q=${encodeURIComponent(query)}&lang=${lang}&limit=12`, { signal: searchAbort.signal });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка поиска");

      lastResults = data.results || [];
      renderResults(lastResults, data.fallbackUsed, false);

      if (autoOpenFirst && lastResults.length > 0) {
        const exact = lastResults.find(r => r.exact) || lastResults[0];
        openArticle(exact.title, exact.lang);
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      if (meta) meta.textContent = `Ошибка: ${err.message}`;
    }
  }

  function renderResults(results, fallbackUsed = false, isLocal = false) {
    const meta = document.getElementById("wikiSearchMeta");
    const list = document.getElementById("wikiResultsList");
    const toggleBtn = document.getElementById("btnToggleResults");
    if (!list) return;

    if (!results.length) {
      if (meta) meta.textContent = "Ничего не найдено. Попробуйте другой запрос.";
      list.style.display = "none";
      if (toggleBtn) toggleBtn.style.display = "none";
      return;
    }

    if (toggleBtn) {
      toggleBtn.style.display = "inline-flex";
      toggleBtn.textContent = showResultsStrip ? `Скрыть результаты (${results.length})` : `Результаты (${results.length})`;
    }

    if (!showResultsStrip) {
      if (meta) meta.textContent = "";
      list.style.display = "none";
      return;
    }

    if (meta) {
      meta.textContent = isLocal
        ? `Мгновенные подсказки (${results.length}) • подтягиваем полные результаты Wiki...`
        : `Найдено статей: ${results.length}${fallbackUsed ? " (подхвачено на втором языке вики)" : ""}`;
    }
    list.style.display = "grid";
    list.innerHTML = results.map(r => `
      <div class="wiki-result-card ${currentArticle && currentArticle.title === r.title ? "active" : ""}"
           data-wiki-result="${escapeHtml(r.title)}" data-wiki-lang="${escapeHtml(r.lang)}">
        <div class="wiki-result-title">
          <span>${escapeHtml(r.title)}</span>
          <span class="tag ${r.cached ? "tag-accent" : ""}">${r.cached ? "Кэш" : escapeHtml((r.lang || "ru").toUpperCase())}</span>
        </div>
        ${r.snippet ? `<div class="wiki-result-snippet">${escapeHtml(r.snippet)}</div>` : ""}
      </div>
    `).join("");
  }

  async function openArticle(title, lang = null, opts = {}) {
    const { pushHistory = true, refresh = false } = opts;
    const useLang = lang || window.App.getLang();
    const memKey = `${useLang}:${title.toLowerCase()}`;

    window.App.switchTab("wiki");
    if (!refresh && memArticleCache.has(memKey)) {
      const article = memArticleCache.get(memKey);
      currentArticle = article;
      if (pushHistory) {
        historyStack = historyStack.slice(0, historyIdx + 1);
        historyStack.push({ title: article.title, lang: article.lang });
        historyIdx = historyStack.length - 1;
      }
      renderArticle(article);
      if (lastResults.length) renderResults(lastResults);
      document.getElementById("mainContent").scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const mount = document.getElementById("wikiReaderMount");
    if (mount) {
      mount.innerHTML = `
        <div class="wiki-reader-card">
          <div class="empty-state" style="padding:70px 20px;">
            <div class="spinner" style="width:28px;height:28px;margin-bottom:12px;"></div>
            <div>Загружаем статью «${escapeHtml(title)}»...</div>
          </div>
        </div>
      `;
    }

    try {
      const url = `/api/wiki/article?title=${encodeURIComponent(title)}&lang=${useLang}&refresh=${refresh ? 1 : 0}`;
      const resp = await fetch(url);
      const article = await resp.json();
      if (!resp.ok) throw new Error(article.error || "Статья не найдена");

      memArticleCache.set(memKey, article);
      memArticleCache.set(`${article.lang}:${article.title.toLowerCase()}`, article);
      currentArticle = article;
      if (pushHistory) {
        historyStack = historyStack.slice(0, historyIdx + 1);
        historyStack.push({ title: article.title, lang: article.lang });
        historyIdx = historyStack.length - 1;
      }

      renderArticle(article);
      if (lastResults.length) renderResults(lastResults);
      document.getElementById("mainContent").scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      if (mount) {
        mount.innerHTML = `
          <div class="wiki-reader-card">
            <div class="empty-state">
              <h3 style="margin:0 0 8px;color:var(--red);">Не удалось открыть «${escapeHtml(title)}»</h3>
              <p>${escapeHtml(err.message)}</p>
              <button class="btn btn-primary" onclick="window.WikiModule.runSearch('${escapeHtml(title).replace(/'/g, "\\'")}', false)">Искать по слову</button>
            </div>
          </div>
        `;
      }
    }
  }

  function isBookmarked(title, lang) {
    const bms = window.App.getState().bookmarks || [];
    return bms.some(b => b.title === title && (b.lang || "ru") === lang);
  }

  async function toggleBookmark(title, lang) {
    const state = window.App.getState();
    const bms = [...(state.bookmarks || [])];
    const exists = bms.findIndex(b => b.title === title && (b.lang || "ru") === lang);
    if (exists >= 0) {
      bms.splice(exists, 1);
      window.App.toast("Удалено из закладок");
    } else {
      bms.unshift({ title, lang });
      window.App.toast("Добавлено в закладки");
    }
    await window.App.saveStatePatch({ bookmarks: bms });
    refreshBookmarksUI();
    if (currentArticle) renderArticle(currentArticle);
  }

  function refreshBookmarksUI() {
    const el = document.getElementById("wikiBookmarksWrap");
    if (!el) return;
    el.innerHTML = renderBookmarkChips(window.App.getState().bookmarks || []);
  }

  function renderArticle(article) {
    const mount = document.getElementById("wikiReaderMount");
    if (!mount) return;
    const bookmarked = isBookmarked(article.title, article.lang);
    const st = article.structured || {};
    const blocks = st.blocks || [];
    const stats = st.stats || [];
    const drops = st.drops || [];
    const shop = st.shop || null;
    const craftObtain = st.craftObtain || null;
    const shimmerObtain = st.shimmerObtain || [];
    const obtainNoteHtml = st.obtainNoteHtml || "";
    const obtainTags = st.obtainTags || [];

    const navBarHtml = `
      <div class="wiki-custom-topbar">
        <div style="display:flex;align-items:center;gap:6px;">
          <button class="icon-btn" id="btnWikiBack" ${historyIdx <= 0 ? "disabled style='opacity:.35'" : ""} title="Назад">${window.Icons.svg("arrowLeft")}</button>
          <button class="icon-btn" id="btnWikiFwd" ${historyIdx >= historyStack.length - 1 ? "disabled style='opacity:.35'" : ""} title="Вперёд">${window.Icons.svg("arrowRight")}</button>
          <span class="tag">${article.lang.toUpperCase()}${article.cached ? " • кэш" : ""}</span>
          ${st.itemType ? `<span class="tag tag-accent">${escapeHtml(st.itemType)}</span>` : ""}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <button class="btn btn-sm ${bookmarked ? "btn-primary" : ""}" id="btnWikiBookmark">
            ${window.Icons.svg(bookmarked ? "starFilled" : "star")} ${bookmarked ? "В закладках" : "Закладка"}
          </button>
          ${article.otherLangTitle ? `
            <button class="btn btn-sm" id="btnWikiSwitchLang">${window.Icons.svg("globe")} ${article.otherLang.toUpperCase()}</button>
          ` : ""}
          <button class="icon-btn" id="btnWikiRefresh" title="Обновить">${window.Icons.svg("refresh")}</button>
          <button class="btn btn-sm btn-wiki" id="btnWikiExternal">${window.Icons.svg("external")} Сайт</button>
        </div>
      </div>
    `;

    // Custom Compact Hero Card (replaces ugly raw site infobox & banners!)
    const heroHtml = `
      <div class="glass-card wiki-hero-card">
        ${navBarHtml}
        <div class="wiki-hero-main">
          ${st.sprite ? `
            <div class="wiki-hero-visual">
              <div class="wiki-hero-slot">
                <img class="t-sprite" src="${escapeHtml(st.sprite)}" alt="${escapeHtml(article.title)}" />
              </div>
              ${st.previews && st.previews.length ? `
                <div class="wiki-preview-row">
                  ${st.previews.map(p => `<span class="wiki-preview-chip"><img class="t-sprite" src="${escapeHtml(p)}" alt="" /></span>`).join("")}
                </div>
              ` : ""}
            </div>
          ` : ""}
          <div class="wiki-hero-info">
            <div class="wiki-hero-title-row">
              <h2 class="wiki-hero-title">${escapeHtml(article.title)}</h2>
              ${article.otherLangTitle ? `<span class="wiki-hero-en">${escapeHtml(article.otherLangTitle)}</span>` : ""}
            </div>
            ${st.leadHtml ? `<div class="wiki-lead-text">${st.leadHtml}</div>` : ""}
            ${st.tooltip ? `<div class="wiki-tooltip-quote">«${escapeHtml(st.tooltip)}»</div>` : ""}
          </div>
        </div>

        ${stats.length ? `
          <div class="wiki-stats-grid">
            ${stats.map(s => `
              <div class="wiki-stat-pill">
                <span class="wiki-stat-lbl">${escapeHtml(s.label)}</span>
                <strong class="wiki-stat-val">${escapeHtml(s.value)}</strong>
              </div>
            `).join("")}
          </div>
        ` : ""}

        ${blocks.length > 1 ? `
          <div class="wiki-sec-pills">
            ${blocks.map(b => `<button class="chip" style="padding:4px 11px;font-size:12px;" data-toc-target="${escapeHtml(b.id)}">${escapeHtml(b.title)}</button>`).join("")}
          </div>
        ` : ""}
      </div>
    `;

    // Compact Obtainment Card ("Способы получения": shop + craft + shimmer + drops/chests/crates + concise note)
    const tagTone = {
      shop: "tag-gold",
      craft: "tag-accent",
      shimmer: "tag-purple",
      obtain: "tag-accent",
      chest: "tag-blue",
      crate: "tag-blue",
      fish: "tag-blue"
    };

    const methodCards = [];
    if (shop) {
      const npcName = shop.npc || "НИП-торговец";
      const shopImg = shop.npc ? `/api/wiki/sprite?title=${encodeURIComponent(shop.npc)}` : "";
      methodCards.push(shop.npc
        ? `
          <button class="drop-card drop-card-shop" type="button" data-open-wiki="${escapeHtml(shop.npc)}" data-wiki-lang="${escapeHtml(shop.npcLang || article.lang)}">
            <span class="item-mini-slot drop-slot">
              <img class="t-sprite" src="${escapeHtml(shopImg)}" alt="" />
            </span>
            <span class="drop-info">
              <span class="drop-name">${escapeHtml(npcName)}</span>
              <span class="drop-meta">
                <span class="tag tag-gold" style="padding:1px 6px;font-size:10px;">Покупка</span>
                ${shop.price ? `<strong class="drop-rate drop-price num">${escapeHtml(shop.price)}</strong>` : ""}
              </span>
            </span>
          </button>
        `
        : `
          <div class="drop-card drop-card-shop">
            <span class="drop-info">
              <span class="drop-name">Покупка у НИПа</span>
              <span class="drop-meta">
                ${shop.price ? `<strong class="drop-rate drop-price num">${escapeHtml(shop.price)}</strong>` : ""}
              </span>
            </span>
          </div>
        `
      );
    }

    if (craftObtain) {
      const st0 = (craftObtain.stations && craftObtain.stations[0]) || null;
      const stNames = (craftObtain.stations && craftObtain.stations.length)
        ? craftObtain.stations.map(s => s.name).join(" / ")
        : (craftObtain.stationText || "Вручную");
      const cnt = craftObtain.count || 1;
      const cntWord = cnt === 1 ? "рецепт" : (cnt < 5 ? "рецепта" : "рецептов");
      methodCards.push(`
        <button class="drop-card drop-card-craft" type="button" data-toc-target="${escapeHtml(craftObtain.target)}">
          ${st0 && st0.img ? `
            <span class="item-mini-slot drop-slot">
              <img class="t-sprite" src="${escapeHtml(st0.img)}" alt="" />
            </span>
          ` : ""}
          <span class="drop-info">
            <span class="drop-name">Создание (${cnt} ${cntWord}) ▾</span>
            <span class="drop-meta">
              <span class="tag tag-accent" style="padding:1px 6px;font-size:10px;">Крафт</span>
              <span class="drop-sub">${escapeHtml(stNames)}</span>
            </span>
          </span>
        </button>
      `);
    }

    for (const sh of shimmerObtain) {
      methodCards.push(`
        <button class="drop-card drop-card-shimmer" type="button" data-open-wiki="${escapeHtml(sh.title)}" data-wiki-lang="${escapeHtml(sh.lang || article.lang)}">
          <span class="item-mini-slot drop-slot">
            ${sh.img ? `<img class="t-sprite" src="${escapeHtml(sh.img)}" alt="" />` : ""}
          </span>
          <span class="drop-info">
            <span class="drop-name">${escapeHtml(sh.name)}</span>
            <span class="drop-meta">
              <span class="tag tag-purple" style="padding:1px 6px;font-size:10px;">Мерцание</span>
              ${sh.qty > 1 ? `<span class="drop-qty num">x${sh.qty}</span>` : ""}
            </span>
          </span>
        </button>
      `);
    }

    drops.forEach((d, idx) => {
      methodCards.push(`
        <button class="drop-card" type="button" data-open-wiki="${escapeHtml(d.title)}" data-wiki-lang="${escapeHtml(d.lang || article.lang)}">
          <span class="item-mini-slot drop-slot">
            ${d.img ? `<img class="t-sprite" src="${escapeHtml(d.img)}" alt="" ${idx >= 12 ? 'loading="lazy"' : ""} />` : ""}
          </span>
          <span class="drop-info">
            <span class="drop-name">${escapeHtml(d.name)}</span>
            <span class="drop-meta">
              ${d.rate ? `<strong class="drop-rate num">${escapeHtml(d.rate)}</strong>` : ""}
              ${d.qty ? `<span class="drop-qty num">x${escapeHtml(d.qty)}</span>` : ""}
              ${d.mode ? `<span class="tag" style="padding:1px 6px;font-size:10px;">${escapeHtml(d.mode)}</span>` : ""}
            </span>
          </span>
        </button>
      `);
    });

    const hasObtain = methodCards.length || obtainTags.length || obtainNoteHtml;
    const obtainHtml = hasObtain ? `
      <div class="glass-card wiki-obtain-card">
        <div class="wiki-obtain-head">
          <span class="wiki-obtain-title">Способы получения</span>
          ${obtainTags.length ? `
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${obtainTags.map(t => t.target
                ? `<button class="tag ${tagTone[t.kind] || ""}" style="cursor:pointer;" data-toc-target="${escapeHtml(t.target)}">${escapeHtml(t.label)} ▾</button>`
                : `<span class="tag ${tagTone[t.kind] || ""}">${escapeHtml(t.label)}</span>`
              ).join("")}
            </div>
          ` : ""}
        </div>
        ${methodCards.length ? `<div class="drop-grid">${methodCards.join("")}</div>` : ""}
        ${obtainNoteHtml ? `<div class="wiki-obtain-note">${obtainNoteHtml}</div>` : ""}
      </div>
    ` : "";

    // Compact Section Cards (important ones open, trivia/secondary collapsed!)
    const sectionsHtml = blocks.length
      ? blocks.map(b => `
          <details class="glass-card wiki-sec-card" id="${escapeHtml(b.id)}" ${b.collapsed ? "" : "open"}>
            <summary class="wiki-sec-summary">
              <span>${escapeHtml(b.title)}</span>
              <span class="wiki-sec-chevron">▾</span>
            </summary>
            <div class="wiki-sec-content wiki-article-body">${b.html}</div>
          </details>
        `).join("")
      : (!st.leadHtml && article.html ? `
          <div class="glass-card wiki-sec-card">
            <div class="wiki-sec-content wiki-article-body">${article.html}</div>
          </div>
        ` : "");

    mount.innerHTML = `<div class="wiki-custom-stack">${heroHtml}${obtainHtml}${sectionsHtml}</div>`;
  }

  return { renderShell, runSearch, openArticle, refreshBookmarksUI };
})();
