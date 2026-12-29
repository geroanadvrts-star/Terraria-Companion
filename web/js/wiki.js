window.WikiModule = (() => {
  const QUICK_TOPICS = [
    { label: "Зенит", title: "Зенит", sprite: "Zenith.png" },
    { label: "Терра-ботинки", title: "Терра-ботинки", sprite: "Terraspark_Boots.png" },
    { label: "Мерцание", title: "Мерцание", sprite: "Bottomless_Shimmer_Bucket.png" },
    { label: "Хлысты 1.4.5", title: "Хлысты", sprite: "Kaleidoscope.png" },
    { label: "Пилоны", title: "Пилоны", sprite: "Forest_Pylon.png" },
    { label: "Рыбалка", title: "Рыбалка", sprite: "Golden_Fishing_Rod.png" },
    { label: "Зелья", title: "Зелья", sprite: "Ironskin_Potion.png" },
    { label: "Щит анха", title: "Щит анха", sprite: "Ankh_Shield.png" },
    { label: "Ракушкофон", title: "Ракушкофон", sprite: "Shellphone.png" },
    { label: "Крылья", title: "Крылья" },
    { label: "Перековка", title: "Перековка" }
  ];

  const WIKI_CATEGORIES = [
    {
      group: "Оружие ближнего боя",
      items: [
        { label: "Мечи", title: "Мечи", icon: "Терра-клинок" },
        { label: "Кистени (Булавы)", title: "Кистени", icon: "Булава" },
        { label: "Йо-йо", title: "Йо-йо", icon: "Террарианец" },
        { label: "Копья", title: "Копья", icon: "Копьё" },
        { label: "Бумеранги", title: "Бумеранги", icon: "Зачарованный бумеранг" }
      ]
    },
    {
      group: "Дальний бой, магия и призыв",
      items: [
        { label: "Луки", title: "Луки", icon: "Лук бури Дедала" },
        { label: "Самострелы", title: "Самострелы", icon: "Освящённый самострел" },
        { label: "Огнестрельное", title: "Огнестрельное оружие", icon: "Мегаакула" },
        { label: "Ракетное", title: "Ракетное оружие", icon: "Снегомётная пушка" },
        { label: "Магия", title: "Магическое оружие", icon: "Последняя призма" },
        { label: "Призыв", title: "Оружие для призыва", icon: "Террапризма" },
        { label: "Хлысты", title: "Хлысты", icon: "Калейдоскоп" }
      ]
    },
    {
      group: "Снаряжение и мир",
      items: [
        { label: "Броня", title: "Броня", icon: "Броня солнечной вспышки" },
        { label: "Аксессуары", title: "Аксессуары", icon: "Щит анха" },
        { label: "Крылья", title: "Крылья", icon: "Крылья гарпии" },
        { label: "Крюки-кошки", title: "Крюки-кошки", icon: "Крюк-кошка" },
        { label: "Маунты", title: "Средства передвижения", icon: "Космические ключи от машины" },
        { label: "Кирки", title: "Кирки", icon: "Литая кирка" },
        { label: "Рабочие места", title: "Рабочие места", icon: "Мастерская инженера" },
        { label: "Зелья", title: "Зелья", icon: "Зелье железной кожи" },
        { label: "Биомы", title: "Биомы", icon: "Лесной пилон" }
      ]
    }
  ];

  let openTabs = [];
  let activeTabId = null;
  let tabSeq = 1;
  let showCategoriesDrawer = false;
  let lastResults = [];
  let showResultsStrip = true;
  let currentArticle = null;
  let searchTimer = null;
  let searchAbort = null;
  let suggestAbort = null;
  const memArticleCache = new Map();
  const prefetched = new Set();

  function getActiveTab() {
    return openTabs.find(t => t.id === activeTabId) || null;
  }

  function createEmptyTab() {
    const id = `wtab-${tabSeq++}`;
    const tab = { id, title: "Новая вкладка", lang: window.App.getLang(), article: null, historyStack: [], historyIdx: -1 };
    openTabs.push(tab);
    if (openTabs.length > 10) {
      const idx = openTabs.findIndex(t => t.id !== id);
      if (idx >= 0) openTabs.splice(idx, 1);
    }
    activeTabId = id;
    currentArticle = null;
    renderTabsBar();
    const mount = document.getElementById("wikiReaderMount");
    if (mount) mount.innerHTML = renderEmptyReader();
    const input = document.getElementById("wikiSearchInput");
    if (input) {
      input.value = "";
      input.focus();
    }
    return tab;
  }

  function switchWikiTab(tabId) {
    const tab = openTabs.find(t => t.id === tabId);
    if (!tab) return;
    activeTabId = tab.id;
    currentArticle = tab.article;
    renderTabsBar();
    const mount = document.getElementById("wikiReaderMount");
    if (tab.article) {
      renderArticle(tab.article);
    } else if (mount) {
      mount.innerHTML = renderEmptyReader();
    }
    if (lastResults.length) renderResults(lastResults);
  }

  function closeWikiTab(tabId) {
    const idx = openTabs.findIndex(t => t.id === tabId);
    if (idx < 0) return;
    const wasActive = openTabs[idx].id === activeTabId;
    openTabs.splice(idx, 1);
    if (!openTabs.length) {
      activeTabId = null;
      currentArticle = null;
      renderTabsBar();
      const mount = document.getElementById("wikiReaderMount");
      if (mount) mount.innerHTML = renderEmptyReader();
      return;
    }
    if (wasActive) {
      const next = openTabs[Math.min(idx, openTabs.length - 1)];
      switchWikiTab(next.id);
    } else {
      renderTabsBar();
    }
  }

  function renderTabsBar() {
    const host = document.getElementById("wikiTabsMount");
    if (!host) return;
    if (!openTabs.length) {
      host.innerHTML = "";
      host.style.display = "none";
      return;
    }
    host.style.display = "flex";
    host.innerHTML = `
      <div class="wiki-tabs-scroll">
        ${openTabs.map(t => {
          const sprite = t.article && t.article.structured && t.article.structured.sprite;
          const active = t.id === activeTabId ? "active" : "";
          return `
            <div class="wiki-tab-pill ${active}" data-wiki-tab-id="${escapeHtml(t.id)}" title="${escapeHtml(t.title)} (СКМ — закрыть)">
              ${sprite ? `<img class="t-sprite wiki-tab-ico" src="${escapeHtml(sprite)}" alt="" />` : ""}
              <span class="wiki-tab-title">${escapeHtml(t.title)}</span>
              <button class="wiki-tab-close" type="button" data-wiki-tab-close="${escapeHtml(t.id)}" title="Закрыть вкладку">×</button>
            </div>
          `;
        }).join("")}
      </div>
      <button class="wiki-tab-add" type="button" data-wiki-tab-new title="Новая вкладка (Ctrl+клик или СКМ по ссылке тоже открывает новую вкладку)">+</button>
    `;
  }

  function parseDropRate(rateStr) {
    const s = String(rateStr || "").trim();
    if (!s) return null;
    const pct = s.match(/(\d+(?:[.,]\d+)?)\s*%/);
    if (pct) {
      const val = parseFloat(pct[1].replace(",", ".")) / 100;
      if (val > 0 && val < 1) return val;
      return null;
    }
    const frac = s.match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/);
    if (frac) {
      const a = parseFloat(frac[1].replace(",", "."));
      const b = parseFloat(frac[2].replace(",", "."));
      if (b > 0 && a > 0 && a < b) return a / b;
    }
    return null;
  }

  function formatPct(p) {
    const v = p * 100;
    if (v >= 99.95) return "99.9%";
    if (v >= 10) return `${v.toFixed(1)}%`;
    if (v >= 1) return `${v.toFixed(2)}%`;
    return `${v.toFixed(2)}%`;
  }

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
        <input id="wikiSearchInput" class="wiki-search-input" type="text" placeholder="Поиск статьи или раздела (например: Булавы, Мечи, Крылья, Мерцание)..." autocomplete="off" />
        <button id="wikiSearchSubmit" class="btn btn-primary">${window.Icons.svg("search")} Найти</button>
        <button id="btnToggleCategories" class="btn btn-sm ${showCategoriesDrawer ? "btn-primary" : ""}">${window.Icons.svg("list")} Разделы</button>
        <button id="btnToggleResults" class="btn btn-sm" style="display:none;">Результаты</button>
      </div>

      <div id="wikiCategoriesDrawer" class="glass-card wiki-cats-drawer" style="display:${showCategoriesDrawer ? "block" : "none"};">
        ${renderCategoriesGrid()}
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

      <div id="wikiTabsMount" class="wiki-tabs-bar" style="display:none;"></div>
      <div id="wikiReaderMount">${renderEmptyReader()}</div>
    `;

    bindEvents();
    renderTabsBar();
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

  function renderCategoriesGrid() {
    return `
      <div class="wiki-cats-groups">
        ${WIKI_CATEGORIES.map(gr => `
          <div class="wiki-cats-group">
            <div class="wiki-cats-group-title">${escapeHtml(gr.group)}</div>
            <div class="wiki-cats-chips">
              ${gr.items.map(it => `
                <button class="wiki-cat-btn" type="button" data-quick-wiki="${escapeHtml(it.title)}">
                  <span class="wiki-cat-ico">${window.Icons.titleSprite(it.icon, 20, true)}</span>
                  <span>${escapeHtml(it.label)}</span>
                </button>
              `).join("")}
            </div>
          </div>
        `).join("")}
      </div>
    `;
  }

  function renderEmptyReader() {
    return `
      <div class="wiki-reader-card">
        <div class="empty-state" style="padding:36px 24px 20px;">
          <div style="margin-bottom:12px;">${window.Icons.sprite("Zenith.png", 44, "Terraria Wiki")}</div>
          <h3 style="margin:0 0 8px;color:#fff;font-size:18px;">Чистая Terraria Wiki прямо в приложении</h3>
          <p style="max-width:520px;margin:0 auto 16px;">
            Ищите предметы или целые разделы («Булавы», «Копья», «Луки», «Крылья», «Маунты») — или выберите категорию ниже:
          </p>
        </div>
        <div style="padding:0 22px 24px;">
          ${renderCategoriesGrid()}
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

    // Middle-click support: open links in new Wiki tab, or close a tab on middle-click
    view.addEventListener("auxclick", (e) => {
      if (e.button !== 1) return;
      const tabEl = e.target.closest("[data-wiki-tab-id]");
      if (tabEl) {
        e.preventDefault();
        closeWikiTab(tabEl.dataset.wikiTabId);
        return;
      }
      const internalLink = e.target.closest("a.wiki-internal-link");
      if (internalLink) {
        e.preventDefault();
        openArticle(internalLink.dataset.wikiTitle, internalLink.dataset.wikiLang || "ru", { newTab: true });
        return;
      }
      const res = e.target.closest("[data-wiki-result]");
      if (res) {
        e.preventDefault();
        openArticle(res.dataset.wikiResult, res.dataset.wikiLang || "ru", { newTab: true });
        return;
      }
      const quick = e.target.closest("[data-quick-wiki]");
      if (quick) {
        e.preventDefault();
        openArticle(quick.dataset.quickWiki, window.App.getLang(), { newTab: true });
        return;
      }
      const openBtn = e.target.closest("[data-open-wiki]");
      if (openBtn) {
        e.preventDefault();
        openArticle(openBtn.dataset.openWiki, openBtn.dataset.wikiLang || "ru", { newTab: true });
        return;
      }
      const bm = e.target.closest("[data-open-bookmark]");
      if (bm) {
        e.preventDefault();
        openArticle(bm.dataset.openBookmark, bm.dataset.bookmarkLang || "ru", { newTab: true });
      }
    });

    view.addEventListener("click", (e) => {
      const wantNewTab = Boolean(e.ctrlKey || e.metaKey);

      const closeTabBtn = e.target.closest("[data-wiki-tab-close]");
      if (closeTabBtn) {
        e.stopPropagation();
        closeWikiTab(closeTabBtn.dataset.wikiTabClose);
        return;
      }
      const switchTabEl = e.target.closest("[data-wiki-tab-id]");
      if (switchTabEl) {
        switchWikiTab(switchTabEl.dataset.wikiTabId);
        return;
      }
      if (e.target.closest("[data-wiki-tab-new]")) {
        createEmptyTab();
        return;
      }
      if (e.target.closest("#btnToggleCategories")) {
        showCategoriesDrawer = !showCategoriesDrawer;
        const dr = document.getElementById("wikiCategoriesDrawer");
        const b = document.getElementById("btnToggleCategories");
        if (dr) dr.style.display = showCategoriesDrawer ? "block" : "none";
        if (b) b.classList.toggle("btn-primary", showCategoriesDrawer);
        return;
      }
      const quick = e.target.closest("[data-quick-wiki]");
      if (quick) {
        if (showCategoriesDrawer) {
          showCategoriesDrawer = false;
          const dr = document.getElementById("wikiCategoriesDrawer");
          const b = document.getElementById("btnToggleCategories");
          if (dr) dr.style.display = "none";
          if (b) b.classList.remove("btn-primary");
        }
        openArticle(quick.dataset.quickWiki, window.App.getLang(), { newTab: wantNewTab });
        return;
      }
      const openBtn = e.target.closest("[data-open-wiki]");
      if (openBtn) {
        e.preventDefault();
        openArticle(openBtn.dataset.openWiki, openBtn.dataset.wikiLang || "ru", { newTab: true });
        return;
      }
      const bm = e.target.closest("[data-open-bookmark]");
      if (bm) {
        openArticle(bm.dataset.openBookmark, bm.dataset.bookmarkLang || "ru", { newTab: wantNewTab });
        return;
      }
      const res = e.target.closest("[data-wiki-result]");
      if (res) {
        showResultsStrip = false;
        openArticle(res.dataset.wikiResult, res.dataset.wikiLang || "ru", { newTab: wantNewTab });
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
        openArticle(internalLink.dataset.wikiTitle, internalLink.dataset.wikiLang || "ru", { newTab: wantNewTab });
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
      const activeTab = getActiveTab();
      if (e.target.closest("#btnWikiBack") && activeTab && activeTab.historyIdx > 0) {
        activeTab.historyIdx--;
        const h = activeTab.historyStack[activeTab.historyIdx];
        openArticle(h.title, h.lang, { pushHistory: false });
        return;
      }
      if (e.target.closest("#btnWikiFwd") && activeTab && activeTab.historyIdx < activeTab.historyStack.length - 1) {
        activeTab.historyIdx++;
        const h = activeTab.historyStack[activeTab.historyIdx];
        openArticle(h.title, h.lang, { pushHistory: false });
        return;
      }
      if (e.target.closest("#btnWikiGoal") && currentArticle) {
        if (window.App.toggleFarmGoal) {
          window.App.toggleFarmGoal(currentArticle.title, currentArticle.title, 1);
        }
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
        return;
      }
      const mobModeBtn = e.target.closest("[data-mob-drop-mode]");
      if (mobModeBtn && currentArticle) {
        const mode = mobModeBtn.dataset.mobDropMode || "all";
        const tab = getActiveTab();
        if (tab) tab.mobDropMode = mode;
        const wrap = document.getElementById("wikiMobDropsMount");
        if (wrap) {
          const st = currentArticle.structured || {};
          wrap.innerHTML = renderMobDropsInnerHtml(currentArticle, st.mobDrops || [], st.mobCoins || "", mode);
          updateDropCalcDisplay(wrap);
        }
        return;
      }
      const presetBtn = e.target.closest("[data-drop-preset]");
      if (presetBtn) {
        const bar = presetBtn.closest(".drop-calc-bar");
        const inp = bar ? bar.querySelector("[data-drop-calc-kills]") : document.getElementById("wikiDropCalcKills");
        if (inp) {
          inp.value = presetBtn.dataset.dropPreset;
          updateDropCalcDisplay(bar || undefined);
        }
        return;
      }
    });

    view.addEventListener("input", (e) => {
      if (e.target && (e.target.matches("[data-drop-calc-kills]") || e.target.matches("[data-drop-calc-source]"))) {
        updateDropCalcDisplay(e.target.closest(".drop-calc-bar"));
      }
    });
    view.addEventListener("change", (e) => {
      if (e.target && (e.target.matches("[data-drop-calc-kills]") || e.target.matches("[data-drop-calc-source]"))) {
        updateDropCalcDisplay(e.target.closest(".drop-calc-bar"));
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
    const { pushHistory = true, refresh = false, newTab = false } = opts;
    const useLang = lang || window.App.getLang();
    const memKey = `${useLang}:${title.toLowerCase()}`;

    window.App.switchTab("wiki");

    // Resolve target tab (new tab, existing duplicate tab, or current tab)
    let tab = getActiveTab();
    if (newTab || !tab) {
      const existing = openTabs.find(t =>
        t.title && t.title.toLowerCase() === title.toLowerCase() && (t.lang || "ru") === useLang
      );
      if (existing && existing.article && !refresh) {
        switchWikiTab(existing.id);
        document.getElementById("mainContent").scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      if (existing && !existing.article) {
        tab = existing;
        activeTabId = tab.id;
      } else {
        const id = `wtab-${tabSeq++}`;
        tab = { id, title, lang: useLang, article: null, historyStack: [], historyIdx: -1, reqSeq: 0 };
        openTabs.push(tab);
        if (openTabs.length > 10) {
          const dropIdx = openTabs.findIndex(t => t.id !== id);
          if (dropIdx >= 0) openTabs.splice(dropIdx, 1);
        }
        activeTabId = id;
      }
    } else {
      tab.title = title;
      tab.lang = useLang;
      tab.mobDropMode = "all";
    }
    tab.reqSeq = (tab.reqSeq || 0) + 1;
    const mySeq = tab.reqSeq;
    renderTabsBar();

    const applyLoaded = (article) => {
      if (tab.reqSeq !== mySeq) return;
      tab.article = article;
      tab.title = article.title;
      tab.lang = article.lang;
      if (pushHistory) {
        tab.historyStack = tab.historyStack.slice(0, tab.historyIdx + 1);
        tab.historyStack.push({ title: article.title, lang: article.lang });
        tab.historyIdx = tab.historyStack.length - 1;
      }
      if (activeTabId === tab.id) {
        currentArticle = article;
        renderTabsBar();
        renderArticle(article);
        if (lastResults.length) renderResults(lastResults);
        document.getElementById("mainContent").scrollTo({ top: 0, behavior: "smooth" });
      } else {
        renderTabsBar();
      }
    };

    if (!refresh && memArticleCache.has(memKey)) {
      applyLoaded(memArticleCache.get(memKey));
      return;
    }

    const mount = document.getElementById("wikiReaderMount");
    if (mount && activeTabId === tab.id) {
      mount.innerHTML = `
        <div class="wiki-skeleton-stack" aria-busy="true" aria-label="Загрузка статьи ${escapeHtml(title)}">
          <div class="glass-card wiki-skel-hero">
            <div class="skel-block skel-slot"></div>
            <div class="wiki-skel-meta">
              <div class="skel-block skel-title"></div>
              <div class="wiki-skel-chips">
                <div class="skel-block skel-chip"></div>
                <div class="skel-block skel-chip sm"></div>
                <div class="skel-block skel-chip"></div>
              </div>
              <div class="skel-block skel-line"></div>
              <div class="skel-block skel-line short"></div>
            </div>
          </div>
          <div class="glass-card wiki-skel-card">
            <div class="skel-block skel-subhead"></div>
            <div class="skel-block skel-line"></div>
            <div class="skel-block skel-line med"></div>
            <div class="wiki-skel-label">Загружаем «${escapeHtml(title)}» с Terraria Wiki...</div>
          </div>
        </div>
      `;
    }

    try {
      const url = `/api/wiki/article?title=${encodeURIComponent(title)}&lang=${useLang}&refresh=${refresh ? 1 : 0}`;
      let resp;
      let article;
      for (let attempt = 0; attempt < 2; attempt++) {
        const ctrl = new AbortController();
        const tId = setTimeout(() => ctrl.abort(), 45000);
        try {
          resp = await fetch(url, { signal: ctrl.signal });
          article = await resp.json();
          if (resp.ok || resp.status === 404 || attempt === 1) break;
        } catch (netErr) {
          if (attempt === 1) throw netErr;
        } finally {
          clearTimeout(tId);
        }
        await new Promise(r => setTimeout(r, 450));
      }
      if (!resp || !resp.ok) throw new Error((article && article.error) || "Статья не найдена");

      memArticleCache.set(memKey, article);
      memArticleCache.set(`${article.lang}:${article.title.toLowerCase()}`, article);
      applyLoaded(article);
    } catch (err) {
      if (tab.reqSeq !== mySeq) return;
      const msg = err && err.name === "AbortError"
        ? "Сервер Terraria Wiki слишком долго отвечал. Попробуйте ещё раз."
        : (err && err.message) || "Ошибка сети";
      const safeTitleJs = escapeHtml(title).replace(/'/g, "\\'");
      if (mount && activeTabId === tab.id) {
        mount.innerHTML = `
          <div class="wiki-reader-card">
            <div class="empty-state">
              <h3 style="margin:0 0 8px;color:var(--red);">Не удалось открыть «${escapeHtml(title)}»</h3>
              <p>${escapeHtml(msg)}</p>
              <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
                <button class="btn btn-primary" onclick="window.WikiModule.openArticle('${safeTitleJs}', '${escapeHtml(useLang)}', { refresh: true, pushHistory: false })">Повторить</button>
                <button class="btn" onclick="window.WikiModule.runSearch('${safeTitleJs}', false)">Искать по слову</button>
              </div>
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

  function updateDropCalcDisplay(scopeEl) {
    const root = scopeEl || document.getElementById("wikiReaderMount");
    if (!root) return;
    const bars = root.classList && root.classList.contains("drop-calc-bar")
      ? [root]
      : Array.from(root.querySelectorAll(".drop-calc-bar"));
    bars.forEach(bar => {
      const sel = bar.querySelector("[data-drop-calc-source]");
      const killsInput = bar.querySelector("[data-drop-calc-kills]");
      const outEl = bar.querySelector("[data-drop-calc-out]");
      const metaEl = bar.querySelector("[data-drop-calc-meta]");
      if (!killsInput || !outEl) return;
      const rate = parseFloat(sel ? sel.value : (killsInput.dataset.defaultRate || "0"));
      const n = Math.max(1, Math.min(100000, parseInt(killsInput.value, 10) || 1));
      if (!rate || rate <= 0 || rate >= 1) {
        outEl.textContent = "—";
        if (metaEl) metaEl.textContent = "";
        return;
      }
      const prob = 1 - Math.pow(1 - rate, n);
      outEl.textContent = formatPct(prob);
      outEl.style.color = prob >= 0.8 ? "var(--accent)" : (prob >= 0.45 ? "var(--gold)" : "#fff");
      if (metaEl) {
        const k50 = Math.max(1, Math.ceil(Math.log(0.5) / Math.log(1 - rate)));
        const k90 = Math.max(1, Math.ceil(Math.log(0.1) / Math.log(1 - rate)));
        metaEl.textContent = `50% за ${k50} • 90% за ${k90}`;
      }
    });
  }

  function buildDropCalcHtml(calcDrops, titleText = "Калькулятор шанса", killsLabel = "Попыток:") {
    if (!calcDrops || !calcDrops.length) return "";
    return `
      <div class="drop-calc-bar">
        <div class="drop-calc-left">
          <span class="drop-calc-lbl">${escapeHtml(titleText)}</span>
          ${calcDrops.length > 1 ? `
            <select class="drop-calc-select" data-drop-calc-source>
              ${calcDrops.map((cd, i) => `<option value="${cd.rate}" ${i === 0 ? "selected" : ""}>${escapeHtml(cd.label)}</option>`).join("")}
            </select>
          ` : `<span class="drop-calc-single">${escapeHtml(calcDrops[0].label)}</span>`}
        </div>
        <div class="drop-calc-controls">
          <label class="drop-calc-field">
            <span>${escapeHtml(killsLabel)}</span>
            <input class="drop-calc-kills" data-drop-calc-kills type="number" min="1" max="100000" value="50" data-default-rate="${calcDrops[0].rate}" />
          </label>
          <div class="drop-calc-presets">
            <button type="button" class="chip drop-preset-btn" data-drop-preset="10">10</button>
            <button type="button" class="chip drop-preset-btn" data-drop-preset="50">50</button>
            <button type="button" class="chip drop-preset-btn" data-drop-preset="100">100</button>
            <button type="button" class="chip drop-preset-btn" data-drop-preset="250">250</button>
          </div>
          <div class="drop-calc-result">
            <strong class="num" data-drop-calc-out>—</strong>
            <span class="drop-calc-meta num" data-drop-calc-meta></span>
          </div>
        </div>
      </div>
    `;
  }

  function prepareMobDropsForMode(mobDrops, modeFilter) {
    if (!mobDrops || !mobDrops.length) return [];
    if (modeFilter === "classic") {
      return mobDrops.filter(d => !d.mode || d.mode === "classic");
    }
    if (modeFilter === "expert") {
      return mobDrops.filter(d => !d.mode || d.mode === "expert");
    }
    if (modeFilter === "master") {
      return mobDrops.filter(d => !d.mode || d.mode === "expert" || d.mode === "master");
    }

    // "all": merge identical items that appear in both Classic and Expert (Treasure Bag)
    const out = [];
    const byKey = new Map();
    for (const raw of mobDrops) {
      const d = { ...raw };
      const key = `${(d.title || d.name || "").toLowerCase()}||${(d.group || "").toLowerCase()}`;
      const existing = byKey.get(key);
      if (existing && (
        (existing.mode === "classic" && d.mode === "expert") ||
        (existing.mode === "expert" && d.mode === "classic")
      )) {
        existing.mode = "";
        existing.inBag = false;
        if (d.rate && existing.rate && d.rate !== existing.rate && !existing.rate.includes(d.rate)) {
          existing.rate = `${existing.rate} / ${d.rate}`;
        } else if (!existing.rate && d.rate) {
          existing.rate = d.rate;
        }
        if (d.qty && !existing.qty) existing.qty = d.qty;
        if (d.note && !existing.note) existing.note = d.note;
        if (d.img && !existing.img) existing.img = d.img;
        continue;
      }
      byKey.set(key, d);
      out.push(d);
    }
    return out;
  }

  function renderMobDropCard(d, idx, articleLang, modeFilter) {
    const owned = window.App && window.App.getOwnedInfo ? window.App.getOwnedInfo(d.name, d.title) : null;
    const isOwned = Boolean(owned && owned.count > 0);
    const modeLabel = d.mode === "master"
      ? `<span class="tag tag-master" style="padding:1px 6px;font-size:10px;">Мастер</span>`
      : d.mode === "expert"
        ? `<span class="tag tag-purple" style="padding:1px 6px;font-size:10px;">Эксперт+</span>`
        : d.mode === "classic"
          ? `<span class="tag" style="padding:1px 6px;font-size:10px;">Классика</span>`
          : "";
    const bagBadge = d.inBag && modeFilter !== "classic"
      ? `<span class="tag tag-gold" style="padding:1px 6px;font-size:10px;" title="Выпадает из мешка с сокровищами">Мешок</span>`
      : "";
    const cardTone = d.mode === "master"
      ? "mob-drop-master"
      : d.mode === "expert"
        ? "mob-drop-expert"
        : "";
    const tipParts = [d.name];
    if (d.rate) tipParts.push(`Шанс: ${d.rate}`);
    if (d.qty) tipParts.push(`Кол-во: ${d.qty}`);
    if (d.note) tipParts.push(d.note);
    if (isOwned) tipParts.push(`У тебя: x${owned.count}`);

    return `
      <button class="drop-card mob-drop-card ${cardTone} ${isOwned ? "is-owned" : ""}" type="button"
        data-open-wiki="${escapeHtml(d.title || d.name)}" data-wiki-lang="${escapeHtml(d.lang || articleLang)}"
        title="${escapeHtml(tipParts.join(" • "))}">
        <span class="item-mini-slot drop-slot">
          ${d.img ? `<img class="t-sprite" src="${escapeHtml(d.img)}" alt="" ${idx >= 18 ? 'loading="lazy"' : ""} />` : ""}
        </span>
        <span class="drop-info">
          <span class="drop-name-row">
            <span class="drop-name">${escapeHtml(d.name)}</span>
            ${isOwned ? `<span class="mob-drop-own-pill num">✓ x${owned.count}</span>` : ""}
          </span>
          <span class="drop-meta">
            ${d.rate ? `<strong class="drop-rate num">${escapeHtml(d.rate)}</strong>` : ""}
            ${d.qty ? `<span class="drop-qty num">x${escapeHtml(d.qty)}</span>` : ""}
            ${modeLabel}
            ${bagBadge}
          </span>
          ${d.note ? `<span class="drop-note">${escapeHtml(d.note)}</span>` : ""}
        </span>
      </button>
    `;
  }

  function renderMobDropsInnerHtml(article, mobDrops, mobCoins, modeFilter) {
    const hasModes = mobDrops.some(d => d.mode === "classic" || d.mode === "expert" || d.mode === "master");
    const visible = prepareMobDropsForMode(mobDrops, modeFilter);

    // Group consecutive drops by d.group while preserving Wiki order
    const segments = [];
    for (const d of visible) {
      const grp = d.group || "";
      const last = segments[segments.length - 1];
      if (last && last.group === grp) {
        last.items.push(d);
      } else {
        segments.push({ group: grp, items: [d] });
      }
    }

    let cardIdx = 0;
    const bodyHtml = segments.map(seg => `
      ${seg.group ? `<div class="mob-drop-group-hdr">${escapeHtml(seg.group)}</div>` : ""}
      <div class="drop-grid">
        ${seg.items.map(d => renderMobDropCard(d, cardIdx++, article.lang, modeFilter)).join("")}
      </div>
    `).join("");

    const calcDrops = [];
    const seenCalc = new Set();
    visible.forEach(d => {
      const p = parseDropRate(d.rate);
      if (p) {
        const key = `${d.name}|${d.rate}`;
        if (!seenCalc.has(key)) {
          seenCalc.add(key);
          calcDrops.push({ label: `${d.name} — ${d.rate}`, rate: p });
        }
      }
    });
    const calcHtml = buildDropCalcHtml(calcDrops, "Шанс выбить с моба", "Убийств:");

    const modeTabs = [
      { id: "all", label: "Все" },
      { id: "classic", label: "Классика" },
      { id: "expert", label: "Эксперт" },
      { id: "master", label: "Мастер" }
    ];

    return `
      <div class="wiki-obtain-head">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="wiki-obtain-title">Возможный дроп</span>
          <span class="tag tag-accent num">${visible.length}</span>
          ${mobCoins ? `
            <span class="tag tag-gold mob-coins-pill" title="Выпадающие монеты">
              <img class="t-sprite mob-coin-ico" src="/api/wiki/sprite?title=%D0%97%D0%BE%D0%BB%D0%BE%D1%82%D0%B0%D1%8F%20%D0%BC%D0%BE%D0%BD%D0%B5%D1%82%D0%B0" alt="" />
              <span class="num">${escapeHtml(mobCoins)}</span>
            </span>
          ` : ""}
        </div>
        ${hasModes ? `
          <div class="mob-drop-modes" role="tablist">
            ${modeTabs.map(m => `
              <button type="button" class="chip mob-mode-chip ${modeFilter === m.id ? "active" : ""}" data-mob-drop-mode="${m.id}">
                ${m.label}
              </button>
            `).join("")}
          </div>
        ` : ""}
      </div>
      ${visible.length
        ? bodyHtml
        : `<div class="wiki-obtain-note" style="margin-top:0;border-top:none;padding-top:0;">Для выбранного режима сложности отдельных предметов нет.</div>`}
      ${calcHtml}
    `;
  }

  function annotateOwnedRecipeSlots(mount) {
    if (!mount || !window.App || !window.App.getOwnedInfo) return;
    mount.querySelectorAll(".recipe-slot").forEach(slot => {
      const lookup = slot.dataset.openWiki || slot.dataset.itemName || "";
      const info = window.App.getOwnedInfo(lookup);
      if (!info || info.count <= 0) return;
      const req = parseInt(slot.dataset.itemCount, 10) || 1;
      const full = info.count >= req;
      slot.classList.add(full ? "is-owned-full" : "is-owned-part");
      const locNote = info.locations && info.locations.length ? ` (${info.locations.slice(0, 2).join(", ")})` : "";
      const baseLoc = slot.dataset.itemLoc || "";
      slot.dataset.itemLoc = `${baseLoc ? baseLoc + " • " : ""}У тебя: x${info.count}${locNote}`;
      if (!slot.querySelector(".recipe-own-dot")) {
        const dot = document.createElement("span");
        dot.className = `recipe-own-dot ${full ? "full" : "partial"}`;
        dot.textContent = full ? "✓" : String(info.count);
        slot.appendChild(dot);
      }
    });
  }

  function renderArticle(article) {
    const mount = document.getElementById("wikiReaderMount");
    if (!mount) return;
    const activeTab = getActiveTab();
    const hIdx = activeTab ? activeTab.historyIdx : -1;
    const hLen = activeTab ? activeTab.historyStack.length : 0;
    const bookmarked = isBookmarked(article.title, article.lang);
    const inGoals = window.App.hasFarmGoal ? window.App.hasFarmGoal(article.title) : false;
    const ownedInfo = window.App.getOwnedInfo ? window.App.getOwnedInfo(article.title, article.otherLangTitle) : null;
    const st = article.structured || {};
    const blocks = st.blocks || [];
    const stats = st.stats || [];
    const drops = st.drops || [];
    const mobDrops = st.mobDrops || [];
    const mobCoins = st.mobCoins || "";
    const shop = st.shop || null;
    const craftObtain = st.craftObtain || null;
    const shimmerObtain = st.shimmerObtain || [];
    const obtainNoteHtml = st.obtainNoteHtml || "";
    const obtainTags = st.obtainTags || [];

    const ownedLocTip = ownedInfo && ownedInfo.locations && ownedInfo.locations.length
      ? `Есть в наличии: ${ownedInfo.locations.join(", ")}`
      : "Есть в инвентаре / сундуках";

    const navBarHtml = `
      <div class="wiki-custom-topbar">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <button class="icon-btn" id="btnWikiBack" ${hIdx <= 0 ? "disabled style='opacity:.35'" : ""} title="Назад">${window.Icons.svg("arrowLeft")}</button>
          <button class="icon-btn" id="btnWikiFwd" ${hIdx >= hLen - 1 ? "disabled style='opacity:.35'" : ""} title="Вперёд">${window.Icons.svg("arrowRight")}</button>
          <span class="tag">${article.lang.toUpperCase()}${article.cached ? " • кэш" : ""}</span>
          ${st.itemType ? `<span class="tag tag-accent">${escapeHtml(st.itemType)}</span>` : ""}
          ${ownedInfo && ownedInfo.count > 0 ? `<span class="tag tag-owned" title="${escapeHtml(ownedLocTip)}">✓ У тебя: x${ownedInfo.count}</span>` : ""}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <button class="btn btn-sm ${inGoals ? "btn-primary" : ""}" id="btnWikiGoal" title="Добавить в список целей фарма на Главной">
            ${inGoals ? "✓ В целях" : "+ В цели"}
          </button>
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

    // Interactive Drop Chance Calculator when any drop has probability 0 < p < 1
    const calcDrops = [];
    drops.forEach((d) => {
      const p = parseDropRate(d.rate);
      if (p) {
        const label = `${d.name}${d.mode ? ` (${d.mode})` : ""} — ${d.rate}`;
        calcDrops.push({ label, rate: p });
      }
    });
    const dropCalcHtml = buildDropCalcHtml(calcDrops, "Калькулятор шанса", "Попыток:");

    const mobModeFilter = (activeTab && activeTab.mobDropMode) || "all";
    const mobDropsHtml = (mobDrops.length || mobCoins) ? `
      <div class="glass-card wiki-obtain-card wiki-mobdrops-card" id="wikiMobDropsMount">
        ${renderMobDropsInnerHtml(article, mobDrops, mobCoins, mobModeFilter)}
      </div>
    ` : "";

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
        ${dropCalcHtml}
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

    mount.innerHTML = `<div class="wiki-custom-stack">${heroHtml}${mobDropsHtml}${obtainHtml}${sectionsHtml}</div>`;
    updateDropCalcDisplay(mount);
    annotateOwnedRecipeSlots(mount);
  }

  function refreshCurrentArticle() {
    if (currentArticle) renderArticle(currentArticle);
  }

  function goBack() {
    const activeTab = getActiveTab();
    if (!activeTab || activeTab.historyIdx <= 0) return false;
    activeTab.historyIdx--;
    const h = activeTab.historyStack[activeTab.historyIdx];
    openArticle(h.title, h.lang, { pushHistory: false });
    return true;
  }

  function goForward() {
    const activeTab = getActiveTab();
    if (!activeTab || activeTab.historyIdx >= activeTab.historyStack.length - 1) return false;
    activeTab.historyIdx++;
    const h = activeTab.historyStack[activeTab.historyIdx];
    openArticle(h.title, h.lang, { pushHistory: false });
    return true;
  }

  return { renderShell, runSearch, openArticle, refreshBookmarksUI, refreshCurrentArticle, goBack, goForward };
})();
