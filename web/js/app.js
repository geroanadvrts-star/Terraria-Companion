window.App = (() => {
  let state = null;
  let activeTab = "home";
  let lastSyncStamp = 0;
  let lastStateRev = 0;
  let lastNoticeId = null;
  let runSyncTickRef = null;
  let autoCraftMatches = {};
  let ownedSummary = {
    player: { linked: false, name: null, statLifeMax: 0, statManaMax: 0, anglerQuests: 0 },
    world: { linked: false, title: null, namedChestsCount: 0 },
    byId: {},
    byName: {},
    uniqueCount: 0,
    updatedAt: 0
  };
  let activeSession = { terrariaRunning: false, active: null, recentWorlds: [], autoDetectWorld: true };
  let liveServerStatus = { available: false, running: false, ready: false, events: [], players: [] };
  let liveModalTimer = 0;
  let lastSessionRenderSig = "";
  const activeTimers = new Map();
  let timerTickInterval = 0;

  const DIFF_CYCLE = ["classic", "expert", "master"];
  const DIFF_LABELS = { classic: "Классика", expert: "Эксперт", master: "Мастер" };
  const EVIL_LABELS = { corruption: "Искажение", crimson: "Багрянец" };

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toast(msg) {
    const c = document.getElementById("toastContainer");
    while (c.children.length >= 3) c.firstChild.remove();
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    c.appendChild(el);
    setTimeout(() => el.classList.add("leaving"), 2550);
    setTimeout(() => el.remove(), 2800);
  }

  function hydrateIcons() {
    document.querySelectorAll("[data-ico]").forEach(el => {
      el.innerHTML = window.Icons.svg(el.dataset.ico);
    });
    const setBtnIco = (id, name) => {
      const b = document.getElementById(id);
      if (b) b.innerHTML = window.Icons.svg(name);
    };
    setBtnIco("btnSettings", "settings");
    setBtnIco("btnHudMode", "minimize");
    setBtnIco("modalClose", "close");
    setBtnIco("btnWinMin", "winMin");
    setBtnIco("btnWinMax", "winMax");
    setBtnIco("btnWinClose", "close");
  }

  let snowEnabled = true;
  let bgEffect = "snow";
  let cursorTrail = false;
  let clickBurst = true;
  let ecoMode = false;
  let uiStyle = "frost-glass";
  let uiFont = "hubballi";
  let uiFontScale = "normal";
  let activeSettingsSubTab = null;
  let snowController = null;
  let hudMode = false;
  let windowOpacity = 1.0;
  let windowOnTop = false;

  const UI_STYLES = [
    {
      id: "frost-glass",
      name: "Замороженное стекло",
      desc: "Фирменный Liquid Glass: округлые капсулы, 4-точечный свет по краям и морозный иней",
      previewCls: "smp-frost-glass",
      tag: "По умолчанию"
    },
    {
      id: "pixel-terraria",
      name: "Классическая Terraria",
      desc: "16-бит RPG-инвентарь: золотые заклёпки в углах, объёмная пиксельная фаска, золотой хотбар-слот и тень текста",
      previewCls: "smp-pixel-terraria",
      tag: "16-бит RPG"
    },
    {
      id: "aether-prism",
      name: "Живой Эфир",
      desc: "Безобводочные асимметричные кристаллы со свечением туманности внутри, верхним гребнем и GPU-бликами 144 Гц",
      previewCls: "smp-aether-prism",
      tag: "144 Гц GPU"
    },
    {
      id: "retro-crt",
      name: "Ретро-Терминал CRT",
      desc: "Сканлайны ЭЛТ, угловые скобки-визиры ┌ ┐ └ ┘ вместо рамок, LED-шкалы и инверсия фосфора",
      previewCls: "smp-retro-crt",
      tag: "CRT-терминал"
    },
    {
      id: "minimal-soft",
      name: "Чистый Минимализм",
      desc: "Ни одной обводки — объём кнопок, карточек и полей строится исключительно мягкими тенями",
      previewCls: "smp-minimal-soft",
      tag: "Только тени"
    },
    {
      id: "neo-brutal",
      name: "Нео-Брутализм",
      desc: "Точковая сетка комикса, жёсткие смещённые цветные тени, наклонные стикеры и физический клик «в тень»",
      previewCls: "smp-neo-brutal",
      tag: "Постер-арт"
    },
    {
      id: "crimson-origami",
      name: "Алый Оригами",
      desc: "Японская тушь Суми-э, светлый загиб бумаги Васи, кандзи на кнопках, ветви Момидзи и алые печати Ханко",
      previewCls: "smp-crimson-origami",
      tag: "Суми-э"
    },
    {
      id: "abyss-sonar",
      name: "Сонар Бездны",
      desc: "Глубоководные обтекаемые капсулы, расходящееся кольцо сонара, луч радара при наведении и подводная плавучесть",
      previewCls: "smp-abyss-sonar",
      tag: "Радар 144 Гц"
    },
    {
      id: "solar-eclipse",
      name: "Солнечное Затмение",
      desc: "Обсидиановые пластины астролябии с двойным скосом, вращающееся орбитальное кольцо и вспышка солнечной короны",
      previewCls: "smp-solar-eclipse",
      tag: "Орбита 144 Гц"
    },
    {
      id: "hallow-stained",
      name: "Витраж Освящения",
      desc: "Готические арочные фреймы со свинцовой решёткой, радужный солнечный луч сквозь стекло и мерцание кристалла",
      previewCls: "smp-hallow-stained",
      tag: "Витраж 144 Гц"
    }
  ];

  const BG_EFFECTS = [
    { id: "snow", icon: "❄️", name: "Снег и сугробы", desc: "Мягкий снегопад на ветру и рельефные сугробы" },
    { id: "fireflies", icon: "✨", name: "Светлячки", desc: "Пульсирующие огоньки Леса и Джунглей" },
    { id: "embers", icon: "🔥", name: "Искры Преисподней", desc: "Взлетающие угольки и нижнее зарево горна" },
    { id: "stars", icon: "🌠", name: "Звездопад", desc: "Ночное небо и падающие звёзды Terraria" },
    { id: "sakura", icon: "🌸", name: "Лепестки Сакуры", desc: "Кружащие розовые лепестки на ветру" },
    { id: "maple", icon: "🍁", name: "Клён Момидзи", desc: "Багровые японские кленовые листья и сакура" },
    { id: "shimmer", icon: "🫧", name: "Пузырьки Эфира", desc: "Радужные пузырьки и искры Мерцания" },
    { id: "abyss", icon: "🌊", name: "Глубины Океана", desc: "Биолюминесцентные пузыри и планктон Бездны" },
    { id: "off", icon: "🚫", name: "Без частиц", desc: "Чистый статичный фон (0% GPU)" }
  ];

  const UI_FONTS = [
    { id: "hubballi", name: "Hubballi + Comfortaa", sample: "Террария 1.4.5", desc: "Мягкий округлый (фирменный)", css: '"Hubballi", "Comfortaa", sans-serif' },
    { id: "inter", name: "Inter", sample: "Террария 1.4.5", desc: "Ультрачёткий современный UI", css: '"Inter", "Segoe UI", sans-serif' },
    { id: "rubik", name: "Rubik", sample: "Террария 1.4.5", desc: "Плотный игровой геометричный", css: '"Rubik", "Segoe UI", sans-serif' },
    { id: "montserrat", name: "Montserrat", sample: "Террария 1.4.5", desc: "Выразительный широкий стиль", css: '"Montserrat", "Segoe UI", sans-serif' },
    { id: "jetbrains", name: "JetBrains Mono", sample: "Террария 1.4.5", desc: "Технический моноширинный", css: '"JetBrains Mono", Consolas, monospace' },
    { id: "pixel", name: "Pixelify Sans", sample: "Террария 1.4.5", desc: "Читаемый пиксельный с кириллицей", css: '"Pixelify Sans", monospace' }
  ];

  function applyUiStyle(styleId, persistLocal = true) {
    const alias = { "parchment-forge": "retro-crt", "cyber-cut": "aether-prism", "blueprint-cad": "crimson-origami" };
    const mapped = alias[styleId] || styleId;
    const valid = UI_STYLES.some(s => s.id === mapped) ? mapped : "frost-glass";
    uiStyle = valid;
    document.documentElement.setAttribute("data-ui-style", valid);
    if (persistLocal) {
      try { localStorage.setItem("tc_ui_style", valid); } catch (_) {}
    }
  }

  function applyUiFont(fontId, persistLocal = true) {
    const valid = UI_FONTS.some(f => f.id === fontId) ? fontId : "hubballi";
    uiFont = valid;
    document.documentElement.setAttribute("data-font", valid);
    if (persistLocal) {
      try { localStorage.setItem("tc_ui_font", valid); } catch (_) {}
    }
  }

  function applyUiFontScale(scaleId, persistLocal = true) {
    const valid = ["compact", "normal", "large"].includes(scaleId) ? scaleId : "normal";
    uiFontScale = valid;
    document.documentElement.setAttribute("data-font-scale", valid);
    if (persistLocal) {
      try { localStorage.setItem("tc_ui_font_scale", valid); } catch (_) {}
    }
  }

  function syncCanvasAndDrifts() {
    const snowActive = bgEffect === "snow" && !ecoMode;
    const anyCanvasActive = (bgEffect !== "off" || cursorTrail) && !ecoMode;
    snowEnabled = bgEffect === "snow";
    document.documentElement.setAttribute("data-bg-effect", bgEffect);
    document.body.classList.toggle("snow-off", !snowActive);
    document.body.classList.toggle("canvas-off", !anyCanvasActive);
    if (snowController) {
      snowController.setConfig({ mode: bgEffect, cursorTrail, enabled: anyCanvasActive });
    }
  }

  function setBgEffect(mode, persistLocal = true) {
    const valid = BG_EFFECTS.some(x => x.id === mode) ? mode : "snow";
    bgEffect = valid;
    if (persistLocal) {
      try {
        localStorage.setItem("tc_bg_effect", valid);
        localStorage.setItem("tc_snow", valid === "snow" ? "1" : "0");
      } catch (_) {}
    }
    syncCanvasAndDrifts();
  }

  function setCursorTrail(on, persistLocal = true) {
    cursorTrail = !!on;
    if (persistLocal) {
      try { localStorage.setItem("tc_cursor_trail", cursorTrail ? "1" : "0"); } catch (_) {}
    }
    syncCanvasAndDrifts();
  }

  function setClickBurst(on, persistLocal = true) {
    clickBurst = !!on;
    if (persistLocal) {
      try { localStorage.setItem("tc_click_burst", clickBurst ? "1" : "0"); } catch (_) {}
    }
  }

  function setSnowEnabled(on) {
    setBgEffect(on ? "snow" : "off", true);
  }

  function setEcoMode(on) {
    ecoMode = !!on;
    document.body.classList.toggle("eco-mode", ecoMode);
    try { localStorage.setItem("tc_eco", ecoMode ? "1" : "0"); } catch (_) {}
    syncCanvasAndDrifts();
  }

  function applyAmbientTheme() {
    const s = getState();
    const pref = s.ambientTheme || "auto";
    if (pref === "neutral") {
      document.documentElement.setAttribute("data-ambient", "neutral");
      return "neutral";
    }
    const w = getActiveWorld();
    const prog = getProgressionInfo({ world: w });
    let amb = "corruption";
    if (prog.stageIdx >= 8) amb = "lunar";
    else if (prog.isHardmode) amb = "hallow";
    else if (w.evil === "crimson") amb = "crimson";
    document.documentElement.setAttribute("data-ambient", amb);
    return amb;
  }

  function syncHudNow() {
    if (hudMode && window.ViewsModule && window.ViewsModule.renderHudOverlay) {
      window.ViewsModule.renderHudOverlay();
    }
  }

  function setHudMode(on) {
    hudMode = !!on;
    document.body.classList.toggle("is-hud-mode", hudMode);
    if (snowController && snowController.refresh) snowController.refresh();
    if (hudMode) {
      syncHudNow();
      if (typeof runSyncTickRef === "function") runSyncTickRef(true);
    }
  }

  async function toggleHudMode() {
    const isDesktop = !!(window.pywebview && window.pywebview.api && window.pywebview.api.toggle_compact);
    if (isDesktop) {
      try {
        const ws = await window.pywebview.api.toggle_compact();
        if (ws && typeof ws.onTop === "boolean") windowOnTop = ws.onTop;
        setHudMode(!!(ws && ws.compact));
        return hudMode;
      } catch (_) {}
    }
    setHudMode(!hudMode);
    return hudMode;
  }

  function getWindowOnTop() { return windowOnTop; }
  function setWindowOnTopState(v) { windowOnTop = !!v; }

  async function selectWorld(worldId) {
    if (!worldId || !state || !state.worlds || !state.worlds[worldId]) return;
    if (state.activeWorldId === worldId) return;
    await saveStatePatch({ activeWorldId: worldId });
    await refreshCraftMatches();
    if (window.ViewsModule) {
      if (window.ViewsModule.syncBuildStageToWorld) window.ViewsModule.syncBuildStageToWorld();
      if (activeTab === "home") window.ViewsModule.renderHome();
      else if (activeTab === "bosses") window.ViewsModule.renderBosses();
      else if (activeTab === "builds") window.ViewsModule.renderBuilds();
      else if (activeTab === "crafts") window.ViewsModule.renderCrafts();
      else if (activeTab === "npcs") window.ViewsModule.renderNpcs();
      else if (activeTab === "inventory") window.ViewsModule.renderInventory();
    }
    if (window.SmartSuite && window.SmartSuite.invalidateCaches) window.SmartSuite.invalidateCaches();
    if (window.ProTools && window.ProTools.invalidateWorldScan) window.ProTools.invalidateWorldScan();
    for (const tid of ["home", "bosses", "builds", "crafts", "npcs", "guides", "achievements"]) {
      if (tid !== activeTab) dirtyTabs.add(tid);
    }
    syncHudNow();
  }

  async function forceSyncWorldAndPlayer() {
    const w = getActiveWorld();
    const tasks = [];
    if (w && w.linkedSavePath) tasks.push(syncLinkedWorldNow(true));
    if (state && state.linkedPlayerPath) tasks.push(syncLinkedPlayerNow(true));
    if (tasks.length) {
      await Promise.allSettled(tasks);
    }
    if (typeof runSyncTickRef === "function") await runSyncTickRef(true);
    syncHudNow();
    if (!tasks.length) toast("Синхронизация обновлена");
  }

  async function setWindowOpacity(val, persist = true) {
    const clamped = Math.max(0.6, Math.min(1.0, Number(val) || 1.0));
    windowOpacity = Math.round(clamped * 100) / 100;
    if (window.pywebview && window.pywebview.api && window.pywebview.api.set_window_opacity) {
      try { await window.pywebview.api.set_window_opacity(windowOpacity); } catch (_) {}
    }
    if (persist) {
      await saveStatePatch({ windowOpacity });
    }
    return windowOpacity;
  }

  function getWindowOpacity() { return windowOpacity; }
  function isHudMode() { return hudMode; }
  function getLiveServerStatus() { return liveServerStatus; }

  function getState() {
    return state || { activeWorldId: "default-world", lang: "ru", bookmarks: [], worlds: {} };
  }

  function getLang() { return getState().lang || "ru"; }

  function getActiveWorld() {
    const s = getState();
    return s.worlds[s.activeWorldId] || Object.values(s.worlds)[0] || {
      id: "default-world",
      name: "Наш мир",
      difficulty: "expert",
      evil: "corruption",
      defeatedBosses: [],
      collectedCraftItems: {},
      notes: ""
    };
  }

  function getAutoCraftMatches() { return autoCraftMatches; }
  function getOwnedSummary() { return ownedSummary; }
  function getActiveSession() { return activeSession; }

  async function refreshActiveSession() {
    try {
      const [sessResp, liveResp] = await Promise.all([
        fetch("/api/game/active-session"),
        fetch("/api/live-server/status")
      ]);
      if (sessResp.ok) activeSession = await sessResp.json();
      if (liveResp.ok) liveServerStatus = await liveResp.json();
      renderLiveGamePill();
      syncHudNow();
    } catch (_) {}
  }

  function renderLiveGamePill() {
    const host = document.getElementById("liveGamePill");
    if (!host) return;
    const liveRun = !!(liveServerStatus && liveServerStatus.running);
    const running = !!activeSession.terrariaRunning;
    const act = activeSession.active;
    const sig = `${liveRun ? 1 : 0}|${liveServerStatus?.worldName || ""}|${running ? 1 : 0}|${act ? act.worldName : ""}|${act ? (act.isRemoteCoop ? 1 : 0) : 0}`;
    if (sig === lastSessionRenderSig) return;
    lastSessionRenderSig = sig;

    if (!liveRun && !running && !act) {
      host.innerHTML = "";
      return;
    }
    if (liveRun) {
      const lbl = liveServerStatus.worldName || "Live-сервер";
      host.innerHTML = `
        <button type="button" class="live-game-pill is-live-srv" id="btnLiveGamePill" title="Живой сервер запущен — мгновенное отслеживание убийств боссов. Клик, чтобы открыть ленту">
          <span class="live-game-dot"></span>
          <span class="live-game-txt">LIVE: ${esc(lbl)}</span>
        </button>
      `;
      const btn = host.querySelector("#btnLiveGamePill");
      if (btn) btn.addEventListener("click", () => showCoopModal("live"));
      return;
    }
    const label = act ? act.worldName : "Terraria";
    const tip = running
      ? `Terraria запущена • Мир «${label}» (${act && act.isRemoteCoop ? "Steam / мир друга" : "Локальный .wld"}) — клик, чтобы переключить мир`
      : `Последний мир в Terraria: «${label}» — клик, чтобы выбрать недавний мир`;
    host.innerHTML = `
      <button type="button" class="live-game-pill ${running ? "is-running" : ""}" id="btnLiveGamePill" title="${esc(tip)}">
        <span class="live-game-dot"></span>
        <span class="live-game-txt">${running ? "В игре: " : ""}${esc(label)}</span>
      </button>
    `;
    const btn = host.querySelector("#btnLiveGamePill");
    if (btn) btn.addEventListener("click", showDetectedWorldsModal);
  }

  async function refreshAfterSaveChange(opts = {}) {
    const { worldChanged = false, playerChanged = false } = opts;
    const w = getActiveWorld();
    lastSyncStamp = w.updatedAt || 0;
    if (w.lastSyncNotice && w.lastSyncNotice.id) lastNoticeId = w.lastSyncNotice.id;
    await refreshCraftMatches();
    if ((worldChanged || playerChanged) && window.ViewsModule && window.ViewsModule.syncBuildStageToWorld) {
      window.ViewsModule.syncBuildStageToWorld();
    }
    updateChrome();
    if (hudMode) {
      for (const tid of ["home", "bosses", "builds", "crafts", "npcs", "guides", "achievements", "inventory"]) {
        dirtyTabs.add(tid);
      }
      if (playerChanged && window.ViewsModule && window.ViewsModule.invalidatePlayerCache) {
        window.ViewsModule.invalidatePlayerCache();
      }
    } else if (window.ViewsModule) {
      window.ViewsModule.renderAll();
      if (playerChanged && window.ViewsModule.invalidatePlayerCache) {
        window.ViewsModule.invalidatePlayerCache();
      }
    }
    if (worldChanged && window.ProTools && window.ProTools.invalidateWorldScan) {
      window.ProTools.invalidateWorldScan();
    }
    if ((worldChanged || playerChanged) && window.SmartSuite && window.SmartSuite.invalidateCaches) {
      window.SmartSuite.invalidateCaches();
    }
    if (window.WikiModule) {
      if (window.WikiModule.refreshBookmarksUI) window.WikiModule.refreshBookmarksUI();
      if (window.WikiModule.refreshCurrentArticle) window.WikiModule.refreshCurrentArticle();
    }
  }

  async function switchToDetectedWorld(entry) {
    if (!entry || !entry.worldName) return;
    try {
      const resp = await fetch("/api/game/switch-detected", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          worldName: entry.worldName,
          worldId: entry.worldId,
          localWorldPath: entry.localWorldPath || null,
          playerPath: entry.playerPath || null
        })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка переключения");
      state = data;
      const w = getActiveWorld();
      const pName = state.playerMeta && state.playerMeta.name;
      await refreshAfterSaveChange({ worldChanged: true, playerChanged: !!entry.playerPath });
      toast(
        entry.isRemoteCoop
          ? `Мир друга «${w.name}»${pName ? ` • персонаж ${pName} привязан` : ""}`
          : `Активный мир: «${w.name}»${pName ? ` • ${pName}` : ""}`
      );
    } catch (err) {
      toast("Ошибка: " + err.message);
    }
  }

  async function showDetectedWorldsModal() {
    await refreshActiveSession();
    const s = getState();
    const autoOn = s.autoDetectWorld !== false;
    const running = !!activeSession.terrariaRunning;
    const recent = activeSession.recentWorlds || [];
    const curW = getActiveWorld();
    const curWid = (curW.gameMeta && curW.gameMeta.worldId) || curW.detectedWorldId || null;
    const fmtDate = (ts) => ts ? new Date(ts * 1000).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";

    openModal("Отслеживание мира Terraria", `
      <div class="save-world-item ${running ? "linked" : ""}" style="margin-bottom:12px;">
        <div>
          <strong style="color:#fff;">${running ? "● Terraria сейчас запущена" : "Terraria сейчас не запущена"}</strong>
          <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">
            Определяет мир по <code>.map</code> файлам персонажа — работает даже в коопе по Steam на сервере друга!
          </div>
        </div>
        <button class="chip ${autoOn ? "active" : ""}" id="btnModalAutoDetect" style="margin:0;flex-shrink:0;">Автопереключение: ${autoOn ? "Вкл" : "Выкл"}</button>
      </div>

      <div style="font-size:12px;color:var(--text-dim);margin-bottom:8px;">Недавние миры (из .map файлов):</div>
      ${recent.length ? recent.map((w, idx) => {
        const isCurrent = (curWid && w.worldId && curWid === w.worldId) || (curW.name || "").toLowerCase() === (w.worldName || "").toLowerCase();
        return `
          <div class="save-world-item ${isCurrent ? "linked" : ""}">
            <div style="min-width:0;">
              <div style="font-weight:700;color:#fff;">${esc(w.worldName)}</div>
              <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px;">
                <span class="tag ${w.isLocalWorld ? "tag-accent" : "tag-purple"}">${w.isLocalWorld ? "Локальный .wld" : "Steam / мир друга"}</span>
                <span class="tag">Персонаж: ${esc(w.playerName)}</span>
                <span class="tag num">${fmtDate(w.mtime)}</span>
              </div>
            </div>
            <button class="btn btn-sm ${isCurrent ? "" : "btn-primary"}" data-pick-detected="${idx}">
              ${isCurrent ? "Активен" : (w.isLocalWorld ? "Выбрать .wld" : "Выбрать + .plr")}
            </button>
          </div>
        `;
      }).join("") : `<div class="tag">Файлы .map пока не найдены. Зайдите в любой мир в Terraria и привяжите персонажа .plr.</div>`}

      <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--glass-border);display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
        <span style="font-size:11.5px;color:var(--text-dim);">Для мира друга боссы синхронизируются через «Кооператив».</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm" id="btnDetOpenPlr">Персонаж (.plr)</button>
          <button class="btn btn-sm btn-primary" id="btnDetOpenCoop">Кооператив</button>
        </div>
      </div>
    `);

    const toggleAuto = document.getElementById("btnModalAutoDetect");
    if (toggleAuto) {
      toggleAuto.addEventListener("click", async () => {
        await saveStatePatch({ autoDetectWorld: !autoOn });
        await refreshActiveSession();
        showDetectedWorldsModal();
        toast(!autoOn ? "Автопереключение миров включено" : "Автопереключение миров выключено");
      });
    }
    const openPlrBtn = document.getElementById("btnDetOpenPlr");
    if (openPlrBtn) openPlrBtn.addEventListener("click", () => showSyncHubModal("player"));
    const openCoopBtn = document.getElementById("btnDetOpenCoop");
    if (openCoopBtn) openCoopBtn.addEventListener("click", showCoopModal);
    document.querySelectorAll("[data-pick-detected]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const entry = recent[Number(btn.dataset.pickDetected)];
        if (entry) {
          await switchToDetectedWorld(entry);
          closeModal();
        }
      });
    });
  }

  function normItemName(s) {
    return String(s || "")
      .trim()
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/\s+/g, " ");
  }

  function getOwnedInfo(name, altName = "") {
    const map = (ownedSummary && ownedSummary.byName) || {};
    const candidates = [];
    const pushCandidates = (raw) => {
      if (!raw) return;
      const base = String(raw).trim();
      if (!base) return;
      candidates.push(base);
      const noParen = base.replace(/\s*\([^)]*\)/g, "").trim();
      if (noParen && noParen !== base) candidates.push(noParen);
      if (noParen.includes("/") || noParen.includes("+")) {
        noParen.split(/[/+]/).forEach(p => {
          const t = p.trim();
          if (t) candidates.push(t);
        });
      }
    };
    pushCandidates(name);
    pushCandidates(altName);

    let best = null;
    for (const c of candidates) {
      const hit = map[normItemName(c)];
      if (hit && hit.count > 0 && (!best || hit.count > best.count)) {
        best = hit;
      }
    }
    return best;
  }

  function getOwnedCount(name, altName = "") {
    const info = getOwnedInfo(name, altName);
    return info ? info.count : 0;
  }

  const PROG_STAGE_IDS = [
    "pre_boss", "pre_skeletron", "pre_wof", "early_hm",
    "pre_plantera", "pre_golem", "pre_cultist", "pre_moonlord", "endgame"
  ];
  const PROG_STAGE_SHORT = {
    pre_boss: "Старт",
    pre_skeletron: "До Скелетрона",
    pre_wof: "Стена Плоти",
    early_hm: "Хардмод",
    pre_plantera: "До Плантеры",
    pre_golem: "До Голема",
    pre_cultist: "До Культиста",
    pre_moonlord: "Столпы",
    endgame: "Эндгейм"
  };

  function getProgressionInfo(opts = {}) {
    const sourceMode = opts.source || "auto";
    const world = opts.world || getActiveWorld();
    const d = new Set((world && world.defeatedBosses) || []);
    const wMeta = (world && world.gameMeta) || null;
    let worldIdx = 0;
    if (d.has("moon_lord")) worldIdx = 8;
    else if (d.has("lunatic_cultist")) worldIdx = 7;
    else if (d.has("golem")) worldIdx = 6;
    else if (d.has("plantera")) worldIdx = 5;
    else if (d.has("the_twins") && d.has("the_destroyer") && d.has("skeletron_prime")) worldIdx = 4;
    else if (d.has("wall_of_flesh") || (wMeta && wMeta.hardMode)) worldIdx = 3;
    else if (d.has("skeletron")) worldIdx = 2;
    else if (d.has("eater_of_worlds") || d.has("brain_of_cthulhu")) worldIdx = 1;

    const actSess = activeSession && activeSession.active;
    const isRemoteWorld = !world.linkedSavePath && Boolean(
      world.isRemoteCoop || (actSess && actSess.isRemoteCoop && (actSess.worldName || "").toLowerCase() === (world.name || "").toLowerCase())
    );
    const hasWorldProgress = Boolean(
      world.linkedSavePath || d.size > 0 || (wMeta && wMeta.hardMode)
    );

    const pMeta = (state && state.playerMeta) || null;
    const sumPlr = (ownedSummary && ownedSummary.player) || null;
    const plrSrc = opts.player || null;
    const plrProg = (plrSrc && plrSrc.progression) || (sumPlr && sumPlr.progression) || null;
    const hasPlayer = Boolean(
      (plrSrc && plrSrc.name) || (sumPlr && sumPlr.linked) || (pMeta && pMeta.name)
    );
    const playerName = (plrSrc && plrSrc.name) || (sumPlr && sumPlr.name) || (pMeta && pMeta.name) || null;

    let playerIdx = 0;
    let playerEvidence = [];
    let playerClassId = null;
    let playerClassLabel = null;
    let playerClassEvidence = [];

    if (hasPlayer) {
      if (plrProg) {
        playerIdx = Math.max(0, Math.min(8, Number(plrProg.stageIdx) || 0));
        playerEvidence = Array.isArray(plrProg.evidence) ? plrProg.evidence : [];
        playerClassId = plrProg.classId || null;
        playerClassLabel = plrProg.classLabel || null;
        playerClassEvidence = Array.isArray(plrProg.classEvidence) ? plrProg.classEvidence : [];
      } else {
        const lifeMax = Number((plrSrc && plrSrc.statLifeMax) || (pMeta && pMeta.statLifeMax) || 0);
        const up = (plrSrc && plrSrc.upgrades) || (pMeta && pMeta.upgrades) || {};
        if (lifeMax >= 405) {
          playerIdx = 4;
          playerEvidence = [`${lifeMax} HP (Фрукты жизни)`];
        } else if (up.extraAccessory) {
          playerIdx = 3;
          playerEvidence = ["Демоническое сердце"];
        }
      }
    }

    let resolvedIdx = worldIdx;
    let usedSource = "world";
    if (sourceMode === "world") {
      resolvedIdx = worldIdx;
      usedSource = "world";
    } else if (sourceMode === "player" && hasPlayer) {
      resolvedIdx = playerIdx;
      usedSource = "player";
    } else {
      if (!hasWorldProgress && hasPlayer) {
        resolvedIdx = playerIdx;
        usedSource = "player";
      } else if (hasPlayer && playerIdx > worldIdx) {
        resolvedIdx = playerIdx;
        usedSource = "player";
      } else if (hasPlayer && hasWorldProgress && playerIdx === worldIdx) {
        resolvedIdx = worldIdx;
        usedSource = "both";
      } else {
        resolvedIdx = worldIdx;
        usedSource = "world";
      }
    }

    const stageId = PROG_STAGE_IDS[resolvedIdx] || "pre_boss";
    const worldStageId = PROG_STAGE_IDS[worldIdx] || "pre_boss";
    const playerStageId = PROG_STAGE_IDS[playerIdx] || "pre_boss";

    return {
      stageIdx: resolvedIdx,
      stageId,
      stageShort: PROG_STAGE_SHORT[stageId] || stageId,
      usedSource,
      sourceMode,
      isRemoteWorld,
      hasWorldProgress,
      worldIdx,
      worldStageId,
      worldStageShort: PROG_STAGE_SHORT[worldStageId] || worldStageId,
      hasPlayer,
      playerName,
      playerIdx,
      playerStageId,
      playerStageShort: PROG_STAGE_SHORT[playerStageId] || playerStageId,
      playerEvidence,
      playerClassId,
      playerClassLabel,
      playerClassEvidence,
      isHardmode: resolvedIdx >= 3,
      postMech: resolvedIdx >= 4,
      postPlantera: resolvedIdx >= 5,
      postGolem: resolvedIdx >= 6
    };
  }

  const ARMOR_SET_KEYWORDS = [
    ["солнечной вспышки", "солнечной вспышки"],
    ["броня вихря", "вихрев"],
    ["броня туманности", "туманности"],
    ["звездной пыли", "звездной пыли"],
    ["броня жука", "жуч"],
    ["вальхалл", "вальхалл"],
    ["красной шапочки", "красной шапочк"],
    ["темного мастера", "темного мастера"],
    ["синоби", "синоби"],
    ["грибнитов", "грибнитов"],
    ["спектральн", "призрачн"],
    ["жуткая броня", "жутк"],
    ["броня тики", "полинезийск"],
    ["освященн", "освященн"],
    ["хлорофитов", "хлорофитов"],
    ["черепаш", "черепаш"],
    ["оруженосц", "оруженосц"],
    ["монаха", "монах"],
    ["охотниц", "охотниц"],
    ["подмастер", "подмастер"],
    ["титанов", "титанов"],
    ["адамантит", "адамантит"],
    ["морозная броня", "морозн"],
    ["запретная броня", "запретн"],
    ["паучья броня", "пауч"],
    ["кристальная броня", "кристальн"],
    ["литая броня", "литой"],
    ["некроброня", "некро"],
    ["обсидианов", "обсидианов"],
    ["метеоритн", "метеорн"],
    ["броня пчелы", "пчелин"],
    ["броня джунглей", "джунглей"],
    ["багровая броня", "багров"],
    ["теневая броня", "тенев"],
    ["ископаем", "ископаем"],
    ["гладиаторск", "гладиатор"],
    ["броня ниндзя", "ниндзя"],
    ["платиновая броня", "платинов"],
    ["золотая броня", "золот"],
    ["шуба из меха флинкса", "флинкс"]
  ];

  function isItemEquipped(name, altName = "") {
    const sumPlr = ownedSummary && ownedSummary.player;
    const eqIds = new Set((sumPlr && sumPlr.equippedIds) || []);
    const pMeta = state && state.playerMeta;
    const eq = (pMeta && pMeta.equipped) || null;
    if (!eqIds.size && !eq) return false;

    const info = getOwnedInfo(name, altName);
    if (info && info.id && eqIds.has(info.id)) return true;

    if (!eq) return false;
    const normCand = normItemName(name || altName);
    if (!normCand) return false;

    const eqSlots = [
      ...(eq.armor || []),
      ...(eq.accessories || []),
      ...(eq.hotbar || []),
      ...(eq.misc || [])
    ].filter(s => s && s.id > 0);

    for (const s of eqSlots) {
      const sn = normItemName(s.name || "");
      const se = normItemName(s.en || "");
      if (sn && (normCand === sn || normCand.includes(sn))) return true;
      if (se && (normCand === se || normCand.includes(se))) return true;
    }

    // Match full armor set names (e.g. "Освящённая броня") against equipped armor slots
    const wornArmorNames = (eq.armor || []).filter(s => s && s.id > 0).map(s => normItemName(s.name || ""));
    if (wornArmorNames.length > 0) {
      for (const [buildKey, pieceStem] of ARMOR_SET_KEYWORDS) {
        if (normCand.includes(buildKey)) {
          if (wornArmorNames.some(wn => wn.includes(pieceStem))) return true;
        }
      }
    }
    return false;
  }

  async function refreshOwnedSummary() {
    try {
      const resp = await fetch("/api/game/owned-summary");
      if (resp.ok) ownedSummary = await resp.json();
    } catch (_) {}
  }

  async function refreshCraftMatches() {
    try {
      const [cmResp, owResp] = await Promise.all([
        fetch("/api/game/craft-matches"),
        fetch("/api/game/owned-summary")
      ]);
      if (cmResp.ok) {
        const data = await cmResp.json();
        autoCraftMatches = data.matches || {};
      }
      if (owResp.ok) {
        ownedSummary = await owResp.json();
      }
    } catch (_) {}
  }

  /* ==================== FARM GOALS (SHOPPING LIST) ==================== */
  function getFarmGoals() {
    const w = getActiveWorld();
    return Array.isArray(w.farmGoals) ? w.farmGoals : [];
  }

  function hasFarmGoal(nameOrWiki) {
    const key = normItemName(nameOrWiki);
    if (!key) return false;
    return getFarmGoals().some(g => normItemName(g.wiki) === key || normItemName(g.name) === key || normItemName(g.id) === key);
  }

  async function saveFarmGoals(nextGoals) {
    const w = getActiveWorld();
    await saveStatePatch({ world: { id: w.id, farmGoals: nextGoals } });
    if (window.ViewsModule) {
      window.ViewsModule.renderHome();
      window.ViewsModule.renderBuilds();
    }
    if (window.WikiModule && window.WikiModule.refreshCurrentArticle) {
      window.WikiModule.refreshCurrentArticle();
    }
  }

  async function toggleFarmGoal(name, wiki = null, target = 1) {
    const cleanName = String(name || "").trim();
    const cleanWiki = String(wiki || cleanName).trim();
    if (!cleanName) return;
    const key = normItemName(cleanWiki);
    const list = [...getFarmGoals()];
    const idx = list.findIndex(g => normItemName(g.wiki) === key || normItemName(g.name) === normItemName(cleanName));
    if (idx >= 0) {
      list.splice(idx, 1);
      await saveFarmGoals(list);
      toast(`Убрано из целей: ${cleanName}`);
    } else {
      list.unshift({
        id: key,
        name: cleanName,
        wiki: cleanWiki,
        target: Math.max(1, Math.min(9999, parseInt(target, 10) || 1))
      });
      await saveFarmGoals(list);
      toast(`Добавлено в цели фарма: ${cleanName}`);
    }
  }

  async function updateFarmGoalTarget(id, delta) {
    const list = getFarmGoals().map(g => {
      if (g.id !== id) return g;
      return { ...g, target: Math.max(1, Math.min(9999, (parseInt(g.target, 10) || 1) + delta)) };
    });
    await saveFarmGoals(list);
  }

  async function removeFarmGoal(id) {
    const list = getFarmGoals().filter(g => g.id !== id);
    await saveFarmGoals(list);
    toast("Цель удалена");
  }

  async function addFarmGoalsBulk(items) {
    const incoming = Array.isArray(items) ? items : [];
    const list = [...getFarmGoals()];
    const existingKeys = new Set();
    list.forEach(g => {
      existingKeys.add(normItemName(g.wiki));
      existingKeys.add(normItemName(g.name));
      existingKeys.add(normItemName(g.id));
    });
    let added = 0;
    for (const raw of incoming) {
      const cleanName = String((raw && raw.name) || raw || "").trim();
      const cleanWiki = String((raw && raw.wiki) || cleanName).trim();
      const key = normItemName(cleanWiki);
      if (!cleanName || !key || existingKeys.has(key) || existingKeys.has(normItemName(cleanName))) continue;
      existingKeys.add(key);
      list.unshift({
        id: key,
        name: cleanName,
        wiki: cleanWiki,
        target: Math.max(1, Math.min(9999, parseInt((raw && raw.target) || 1, 10) || 1))
      });
      added++;
    }
    if (added > 0) {
      await saveFarmGoals(list);
      toast(`Добавлено в цели фарма: ${added} предм.`);
    } else {
      toast("Все недостающие предметы уже в целях фарма");
    }
    return added;
  }

  /* ==================== TEAM TASKS BOARD (CO-OP) ==================== */
  function getTeamTasks() {
    const w = getActiveWorld();
    return Array.isArray(w.teamTasks) ? w.teamTasks : [];
  }

  async function saveTeamTasks(nextTasks) {
    const w = getActiveWorld();
    await saveStatePatch({ world: { id: w.id, teamTasks: nextTasks } });
    if (window.ViewsModule) window.ViewsModule.renderHome();
  }

  async function addTeamTask(title, assignee = "", priority = "normal") {
    const clean = String(title || "").trim();
    if (!clean) return;
    const list = [...getTeamTasks()];
    list.unshift({
      id: `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: clean.slice(0, 140),
      assignee: String(assignee || "").trim().slice(0, 32),
      done: false,
      priority: priority === "high" ? "high" : "normal",
      createdAt: Math.floor(Date.now() / 1000)
    });
    await saveTeamTasks(list);
    toast("Задача добавлена на доску команды");
  }

  async function toggleTeamTask(id) {
    const list = getTeamTasks().map(t => (t.id === id ? { ...t, done: !t.done } : t));
    await saveTeamTasks(list);
  }

  async function claimTeamTask(id) {
    const me = (getState().playerMeta && getState().playerMeta.name) || "Я";
    const list = getTeamTasks().map(t => {
      if (t.id !== id) return t;
      const nextWho = t.assignee === me ? "" : me;
      return { ...t, assignee: nextWho };
    });
    await saveTeamTasks(list);
  }

  async function removeTeamTask(id) {
    const list = getTeamTasks().filter(t => t.id !== id);
    await saveTeamTasks(list);
    toast("Задача удалена");
  }

  /* ==================== HARDMODE PREP CHECKLIST ==================== */
  async function toggleHardmodeCheck(itemId) {
    const w = getActiveWorld();
    const map = { ...(w.hardmodeChecklist || {}) };
    map[itemId] = !map[itemId];
    await saveStatePatch({ world: { id: w.id, hardmodeChecklist: map } });
    if (window.ViewsModule) window.ViewsModule.renderGuides();
  }

  /* ==================== BUFF & DAY/NIGHT TIMERS ==================== */
  function playTimerChime() {
    if (window.SoundFX && window.SoundFX.play) {
      window.SoundFX.play("timer_done");
    }
  }

  function formatCountdown(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  function renderHeaderTimers() {
    const wrap = document.getElementById("headerTimers");
    if (!wrap) return;
    if (!activeTimers.size) {
      wrap.innerHTML = "";
      return;
    }
    const now = Date.now();
    wrap.innerHTML = Array.from(activeTimers.values()).map(t => {
      const left = Math.max(0, (t.endsAt - now) / 1000);
      const urgent = left <= 30;
      return `
        <button class="header-timer-pill ${urgent ? "urgent" : ""}" type="button" data-stop-timer="${esc(t.id)}" title="${esc(t.label)} — клик, чтобы остановить">
          <span class="timer-dot"></span>
          <span>${esc(t.shortLabel || t.label)}</span>
          <strong class="num">${formatCountdown(left)}</strong>
          <span class="timer-x">×</span>
        </button>
      `;
    }).join("");
    wrap.querySelectorAll("[data-stop-timer]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        stopTimer(btn.dataset.stopTimer);
      });
    });
  }

  function ensureTimerTicker() {
    if (timerTickInterval) return;
    timerTickInterval = setInterval(() => {
      if (!activeTimers.size) {
        clearInterval(timerTickInterval);
        timerTickInterval = 0;
        renderHeaderTimers();
        return;
      }
      const now = Date.now();
      let expiredAny = false;
      for (const [id, t] of Array.from(activeTimers.entries())) {
        const leftSec = (t.endsAt - now) / 1000;
        if (leftSec > 0 && leftSec <= 15 && !t.warned15) {
          t.warned15 = true;
          if (window.SoundFX && window.SoundFX.play) window.SoundFX.play("timer_warn");
        }
        if (now >= t.endsAt) {
          activeTimers.delete(id);
          expiredAny = true;
          toast(`⏱ Таймер «${t.label}» закончился!`);
          playTimerChime();
        }
      }
      if (!hudMode) renderHeaderTimers();
      if (hudMode) {
        if (expiredAny && window.ViewsModule && window.ViewsModule.renderHudOverlay) {
          window.ViewsModule.renderHudOverlay();
        } else {
          document.querySelectorAll("[data-hud-timer-live]").forEach(el => {
            const t = activeTimers.get(el.dataset.hudTimerLive);
            const left = t ? Math.max(0, (t.endsAt - now) / 1000) : 0;
            el.textContent = formatCountdown(left);
            const row = el.closest(".hud-timer-row");
            if (row) row.classList.toggle("urgent", left <= 30);
          });
          document.querySelectorAll("[data-hud-timer-bar]").forEach(bar => {
            const t = activeTimers.get(bar.dataset.hudTimerBar);
            const left = t ? Math.max(0, (t.endsAt - now) / 1000) : 0;
            const total = (t && t.totalSeconds) || 240;
            bar.style.width = `${Math.max(0, Math.min(100, (left / total) * 100)).toFixed(1)}%`;
          });
        }
      }
      if (expiredAny && activeTab === "guides" && window.ViewsModule) {
        window.ViewsModule.renderGuides();
      } else if (!hudMode && activeTab === "guides") {
        // Update live countdown labels inside Guides timer cards without re-rendering whole tab
        document.querySelectorAll("[data-timer-live]").forEach(el => {
          const t = activeTimers.get(el.dataset.timerLive);
          el.textContent = t ? formatCountdown((t.endsAt - now) / 1000) : el.dataset.timerDefault;
        });
      }
    }, 1000);
  }

  function startTimer(id, label, seconds, shortLabel = "") {
    if (activeTimers.has(id)) {
      stopTimer(id);
      return false;
    }
    activeTimers.set(id, {
      id,
      label,
      shortLabel: shortLabel || label,
      duration: seconds,
      endsAt: Date.now() + seconds * 1000
    });
    renderHeaderTimers();
    ensureTimerTicker();
    if (hudMode && window.ViewsModule && window.ViewsModule.renderHudOverlay) {
      window.ViewsModule.renderHudOverlay();
    }
    toast(`⏱ Таймер запущен: ${label} (${formatCountdown(seconds)})`);
    return true;
  }

  function stopTimer(id) {
    if (!activeTimers.has(id)) return;
    const t = activeTimers.get(id);
    activeTimers.delete(id);
    renderHeaderTimers();
    if (hudMode && window.ViewsModule && window.ViewsModule.renderHudOverlay) {
      window.ViewsModule.renderHudOverlay();
    }
    if (activeTab === "guides" && window.ViewsModule) window.ViewsModule.renderGuides();
    toast(`Таймер «${t.label}» остановлен`);
  }

  function getActiveTimers() {
    const now = Date.now();
    const out = {};
    for (const [id, t] of activeTimers.entries()) {
      out[id] = { ...t, leftSec: Math.max(0, (t.endsAt - now) / 1000) };
    }
    return out;
  }

  /* ==================== SAVE BACKUPS ==================== */
  async function createSaveBackup(label = "") {
    try {
      const resp = await fetch("/api/game/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка создания бэкапа");
      const filesCount = (data.backup && data.backup.files && data.backup.files.length) || 0;
      toast(`Бэкап создан (${filesCount} файл.) в data/backups/${data.backup.id}`);
      return data;
    } catch (err) {
      toast("Ошибка бэкапа: " + err.message);
      return null;
    }
  }

  async function openBackupsFolder() {
    try {
      await fetch("/api/game/backups/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    } catch (_) {}
  }

  async function fetchState() {
    const resp = await fetch("/api/sync-pulse?rev=0&force=1");
    if (resp.ok) {
      const pulse = await resp.json();
      lastStateRev = pulse.rev || 0;
      if (pulse.state) state = pulse.state;
      if (pulse.session) activeSession = pulse.session;
      if (pulse.live) liveServerStatus = pulse.live;
      renderLiveGamePill();
    } else {
      const r2 = await fetch("/api/state");
      state = await r2.json();
      await refreshActiveSession();
    }
    const w = getActiveWorld();
    lastSyncStamp = w.updatedAt || 0;
    if (w.lastSyncNotice && w.lastSyncNotice.id) lastNoticeId = w.lastSyncNotice.id;
    await refreshCraftMatches();
  }

  async function saveStatePatch(patch) {
    const resp = await fetch("/api/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch)
    });
    state = await resp.json();
    lastSyncStamp = getActiveWorld().updatedAt || 0;
    updateChrome();
    return state;
  }

  function updateChrome() {
    const world = getActiveWorld();
    const total = window.TERRARIA_BOSSES.length;
    const done = (world.defeatedBosses || []).length;
    const badge = document.getElementById("badgeBosses");
    if (badge) badge.textContent = `${done}/${total}`;
    const achBadge = document.getElementById("badgeAchievements");
    if (achBadge && window.SmartSuite && window.SmartSuite.getAchievementsSummary) {
      const aSum = window.SmartSuite.getAchievementsSummary();
      achBadge.textContent = `${aSum.done}/${aSum.total}`;
    }
    applyAmbientTheme();
    if (hudMode && window.ViewsModule && window.ViewsModule.renderHudOverlay) {
      window.ViewsModule.renderHudOverlay();
    }
  }

  const TAB_ORDER = ["home", "bosses", "builds", "inventory", "wiki", "crafts", "npcs", "guides", "achievements", "misc"];
  const dirtyTabs = new Set();
  let tabLeaveTimer = 0;
  let navHistory = ["home"];
  let navIdx = 0;

  function switchTab(tabId, opts = {}) {
    const { pushHistory = true } = opts;
    const prevTab = activeTab;
    const prevEl = document.getElementById(`view-${prevTab}`);
    const nextEl = document.getElementById(`view-${tabId}`);
    const scroller = document.getElementById("mainContent");

    if (pushHistory && tabId !== navHistory[navIdx]) {
      navHistory = navHistory.slice(0, navIdx + 1);
      navHistory.push(tabId);
      if (navHistory.length > 40) navHistory.shift();
      navIdx = navHistory.length - 1;
    }

    activeTab = tabId;
    document.querySelectorAll(".gnav-item").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.tab === tabId);
    });
    const setBtn = document.getElementById("btnSettings");
    if (setBtn) setBtn.classList.toggle("active", tabId === "settings");

    if (tabId === "home") window.ViewsModule.renderHome();
    else if (tabId === "inventory") window.ViewsModule.renderInventory();
    else if (tabId === "achievements" && window.ViewsModule.renderAchievements) window.ViewsModule.renderAchievements();
    else if (tabId === "misc" && window.ViewsModule.renderMisc) window.ViewsModule.renderMisc();
    else if (tabId === "settings") renderSettingsView();
    else if (dirtyTabs.has(tabId)) {
      dirtyTabs.delete(tabId);
      if (tabId === "bosses") window.ViewsModule.renderBosses();
      else if (tabId === "builds") window.ViewsModule.renderBuilds();
      else if (tabId === "crafts") window.ViewsModule.renderCrafts();
      else if (tabId === "npcs") window.ViewsModule.renderNpcs();
      else if (tabId === "guides") window.ViewsModule.renderGuides();
    }

    if (!nextEl) return;
    if (prevTab === tabId && nextEl.classList.contains("active")) return;

    // Cancel any in-flight exit animation cleanly if clicking rapidly
    if (tabLeaveTimer) {
      clearTimeout(tabLeaveTimer);
      tabLeaveTimer = 0;
    }
    document.querySelectorAll(".tab-view").forEach(sec => {
      if (sec !== prevEl && sec !== nextEl) {
        sec.classList.remove("active", "tab-from-top", "tab-leaving", "tab-exit-up", "tab-exit-down");
        sec.style.top = "";
      }
    });

    const prevIdx = TAB_ORDER.indexOf(prevTab);
    const nextIdx = TAB_ORDER.indexOf(tabId);
    const movingUp = nextIdx < prevIdx;
    const scrollOffset = scroller ? scroller.scrollTop : 0;

    if (prevEl && prevEl !== nextEl) {
      prevEl.classList.remove("active", "tab-from-top", "tab-exit-up", "tab-exit-down");
      prevEl.style.top = scrollOffset ? `${-scrollOffset}px` : "0px";
      prevEl.classList.add("tab-leaving", movingUp ? "tab-exit-down" : "tab-exit-up");
      const leavingRef = prevEl;
      const doneLeave = () => {
        leavingRef.classList.remove("tab-leaving", "tab-exit-up", "tab-exit-down");
        leavingRef.style.top = "";
        if (tabLeaveTimer) { clearTimeout(tabLeaveTimer); tabLeaveTimer = 0; }
      };
      leavingRef.addEventListener("animationend", doneLeave, { once: true });
      tabLeaveTimer = setTimeout(doneLeave, 320);
    }

    if (scroller) scroller.scrollTop = 0;

    nextEl.classList.remove("tab-leaving", "tab-exit-up", "tab-exit-down", "tab-from-top", "active");
    nextEl.style.top = "";
    // Restart animation cleanly for directional entrance
    void nextEl.offsetWidth;
    if (movingUp) nextEl.classList.add("tab-from-top");
    nextEl.classList.add("active");
  }

  async function cycleDifficulty() {
    const w = getActiveWorld();
    const next = DIFF_CYCLE[(DIFF_CYCLE.indexOf(w.difficulty || "expert") + 1) % DIFF_CYCLE.length];
    await saveStatePatch({ world: { id: w.id, difficulty: next } });
    window.ViewsModule.renderHome();
    window.ViewsModule.renderBosses();
    toast(`Сложность: ${DIFF_LABELS[next]}`);
  }

  async function toggleEvil() {
    const w = getActiveWorld();
    const next = w.evil === "crimson" ? "corruption" : "crimson";
    await saveStatePatch({ world: { id: w.id, evil: next } });
    window.ViewsModule.renderHome();
    window.ViewsModule.renderBosses();
    toast(`Зло мира: ${EVIL_LABELS[next]}`);
  }

  async function syncLinkedPlayerNow() {
    try {
      const resp = await fetch("/api/game/player/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка");
      state = data;
      await refreshAfterSaveChange({ playerChanged: true });
      toast("Персонаж обновлён из .plr");
    } catch (err) { toast("Ошибка: " + err.message); }
  }

  async function showSettingsModal(subTab = null) {
    if (typeof subTab === "string" && subTab) {
      activeSettingsSubTab = subTab;
    } else if (activeTab === "settings") {
      if (activeSettingsSubTab) {
        activeSettingsSubTab = null;
        renderSettingsView();
      } else {
        const prev = navIdx > 0 ? navHistory[navIdx - 1] : "home";
        switchTab(prev === "settings" ? "home" : prev);
      }
      return;
    } else {
      activeSettingsSubTab = null;
    }
    const modal = document.getElementById("modalBackdrop");
    if (modal && modal.classList.contains("open")) closeModal();
    switchTab("settings");
  }

  async function renderSettingsView() {
    const el = document.getElementById("view-settings");
    if (!el) return;
    const s = getState();
    const world = getActiveWorld();
    const worlds = Object.values(s.worlds || {});
    const isDesktop = !!(window.pywebview && window.pywebview.api);
    let winState = { onTop: false, compact: false, opacity: windowOpacity, overlayHotkey: s.overlayHotkey || "alt_t", overlayHotkeyActive: false, overlayHotkeyLabel: "Alt + T" };
    if (isDesktop) {
      try { winState = await window.pywebview.api.get_window_state(); } catch (_) {}
    }

    const curStyleObj = UI_STYLES.find(x => x.id === uiStyle) || UI_STYLES[0];
    const curFontObj = UI_FONTS.find(x => x.id === uiFont) || UI_FONTS[0];
    const curHk = winState.overlayHotkey || s.overlayHotkey || "alt_t";
    const hkLabels = { alt_t: "Alt + T", alt_q: "Alt + Q", f8: "F8", f9: "F9", f10: "F10", off: "Выкл" };
    const sndVolPct = Math.round((typeof s.soundVolume === "number" ? s.soundVolume : 0.45) * 100);
    const opPct = Math.round((winState.opacity || s.windowOpacity || windowOpacity || 1) * 100);

    const SETTINGS_TILES = [
      {
        id: "appearance",
        title: "Стили и шрифты",
        desc: "5 уникальных стилей фреймов и кнопок, выбор из 6 шрифтов, размер текста, снег и атмосфера",
        badge: `${curStyleObj.name} • ${curFontObj.name.split(" ")[0]}`,
        accent: "purple",
        spriteHtml: window.Icons.itemSprite(3570, "Rainbow Dye", 64, false),
        miniSpriteHtml: window.Icons.itemSprite(3570, "Rainbow Dye", 18, true)
      },
      {
        id: "hotkeys",
        title: "Горячие клавиши",
        desc: "Глобальный хоткей оверлея, все шорткаты приложения и проверка работы на любой раскладке (RU / EN)",
        badge: `${hkLabels[curHk] || "Alt + T"} • RU/EN ✓`,
        accent: "cyan",
        spriteHtml: window.Icons.itemSprite(3099, "Stopwatch", 64, false),
        miniSpriteHtml: window.Icons.itemSprite(3099, "Stopwatch", 18, true)
      },
      {
        id: "window",
        title: "Окно и графика",
        desc: "Поверх игры, компактный HUD-оверлей, прозрачность окна и режим производительности 144 Гц / Эконом",
        badge: `${ecoMode ? "Эконом GPU" : "144 Гц"} • ${opPct}%`,
        accent: "emerald",
        spriteHtml: window.Icons.itemSprite(487, "Crystal Ball", 64, false),
        miniSpriteHtml: window.Icons.itemSprite(487, "Crystal Ball", 18, true)
      },
      {
        id: "world",
        title: "Мир, Вики и сейвы",
        desc: "Активный профиль мира, язык Terraria Wiki (RU/EN), автоопределение .map/.wld, бэкапы и кооператив",
        badge: `${getLang().toUpperCase()} • ${world.name}`,
        accent: "teal",
        spriteHtml: window.Icons.itemSprite(4767, "World Globe", 64, false),
        miniSpriteHtml: window.Icons.itemSprite(4767, "World Globe", 18, true)
      },
      {
        id: "sound",
        title: "Звук и уведомления",
        desc: "Звуковые сигналы для таймеров зелий, побед над боссами и живых событий + регулировка громкости",
        badge: s.soundEnabled !== false ? `Вкл • ${sndVolPct}%` : "Выключен",
        accent: "gold",
        spriteHtml: window.Icons.itemSprite(509, "Bell", 64, false),
        miniSpriteHtml: window.Icons.itemSprite(509, "Bell", 18, true)
      },
      {
        id: "about",
        title: "Обновления и система",
        desc: "Проверка свежих релизов на GitHub, информация о сборке на Rust и быстрый сброс оформления",
        badge: "v2.10.0-rust",
        accent: "rose",
        spriteHtml: window.Icons.itemSprite(4956, "Zenith", 64, false),
        miniSpriteHtml: window.Icons.itemSprite(4956, "Zenith", 18, true)
      }
    ];

    if (!activeSettingsSubTab) {
      el.innerHTML = `
        <div class="settings-hub-wrap">
          <div class="page-header" style="margin-bottom:4px;">
            <div>
              <h2 class="page-title">Настройки</h2>
              <p class="page-subtitle">Стили интерфейса, шрифты, горячие клавиши на любой раскладке, окно и синхронизация</p>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <span class="tag tag-accent num">v2.10.0-rust</span>
              <button type="button" class="btn btn-sm" id="btnSettingsBackHome">${window.Icons.svg("arrowLeft")} Закрыть</button>
            </div>
          </div>

          <div class="settings-hub-grid">
            ${SETTINGS_TILES.map(t => `
              <button type="button" class="glass-card misc-hub-tile settings-hub-tile accent-${t.accent}" data-settings-tab="${t.id}">
                <span class="misc-hub-glow" aria-hidden="true"></span>
                <div class="misc-hub-top">
                  <span class="misc-hub-badge num">${esc(t.badge)}</span>
                  <span class="misc-hub-arrow">${window.Icons.svg("arrowRight")}</span>
                </div>
                <div class="misc-hub-center">
                  <span class="misc-hub-sprite-box">${t.spriteHtml}</span>
                </div>
                <div class="misc-hub-bottom">
                  <div class="misc-hub-title">${esc(t.title)}</div>
                  <div class="misc-hub-desc">${esc(t.desc)}</div>
                </div>
              </button>
            `).join("")}
          </div>
        </div>
      `;

      el.querySelector("#btnSettingsBackHome").addEventListener("click", () => {
        const prev = navIdx > 0 ? navHistory[navIdx - 1] : "home";
        switchTab(prev === "settings" ? "home" : prev);
      });
      el.querySelectorAll("[data-settings-tab]").forEach(btn => {
        btn.addEventListener("click", () => {
          activeSettingsSubTab = btn.dataset.settingsTab;
          renderSettingsView();
        });
      });
      return;
    }

    const activeMeta = SETTINGS_TILES.find(t => t.id === activeSettingsSubTab) || SETTINGS_TILES[0];
    let bodyHtml = "";

    if (activeSettingsSubTab === "appearance") {
      bodyHtml = `
        <div class="settings-section-stack">
          <div class="glass-card settings-panel">
            <div class="settings-panel-head">
              <div>
                <h3 class="settings-panel-title">Стиль интерфейса (формы фреймов и кнопок)</h3>
                <p class="settings-panel-sub">Мгновенно меняет геометрию карточек, кнопок, обводок и цветовую атмосферу</p>
              </div>
              <span class="tag tag-accent">${esc(curStyleObj.name)}</span>
            </div>
            <div class="settings-style-grid">
              ${UI_STYLES.map(st => `
                <button type="button" class="settings-style-card ${uiStyle === st.id ? "active" : ""}" data-set-ui-style="${st.id}">
                  <div class="style-mini-preview ${st.previewCls}">
                    <div class="smp-top">
                      <span class="smp-bar"></span>
                      <span class="smp-dot"></span>
                    </div>
                    <div class="smp-btns">
                      <span class="smp-btn pri"></span>
                      <span class="smp-btn"></span>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                    <strong style="font-size:14.5px;color:#fff;">${esc(st.name)}</strong>
                    <span class="tag" style="font-size:10px;padding:1px 6px;">${uiStyle === st.id ? "✓ Активен" : esc(st.tag)}</span>
                  </div>
                  <div style="font-size:12px;color:var(--text-dim);line-height:1.38;">${esc(st.desc)}</div>
                </button>
              `).join("")}
            </div>
          </div>

          <div class="glass-card settings-panel">
            <div class="settings-panel-head">
              <div>
                <h3 class="settings-panel-title">Шрифт и масштаб текста</h3>
                <p class="settings-panel-sub">Все шрифты поддерживают кириллицу и применяются ко всему интерфейсу и Вики</p>
              </div>
              <div class="chip-row" style="margin:0;">
                ${[
                  { id: "compact", label: "Компактный (94%)" },
                  { id: "normal", label: "Обычный (100%)" },
                  { id: "large", label: "Крупный (110%)" }
                ].map(sc => `
                  <button type="button" class="chip ${uiFontScale === sc.id ? "active" : ""}" data-set-font-scale="${sc.id}">${sc.label}</button>
                `).join("")}
              </div>
            </div>
            <div class="settings-font-grid">
              ${UI_FONTS.map(f => `
                <button type="button" class="settings-font-card ${uiFont === f.id ? "active" : ""}" data-set-ui-font="${f.id}">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                    <span class="settings-font-sample" style="font-family:${f.css};">${esc(f.sample)}</span>
                    ${uiFont === f.id ? `<span class="tag tag-accent" style="font-size:10px;padding:1px 6px;">✓</span>` : ""}
                  </div>
                  <strong style="font-size:13.5px;color:var(--text);">${esc(f.name)}</strong>
                  <span class="settings-font-meta">${esc(f.desc)}</span>
                </button>
              `).join("")}
            </div>
          </div>

          <div class="glass-card settings-panel">
            <div class="settings-panel-head">
              <div>
                <h3 class="settings-panel-title">Эффекты и атмосфера фона</h3>
                <p class="settings-panel-sub">Единый лёгкий 144 Гц движок частиц с авто-паузой в фоне — сочетается с любым стилем</p>
              </div>
              <span class="tag tag-accent">${esc((BG_EFFECTS.find(x => x.id === bgEffect) || BG_EFFECTS[0]).name)}</span>
            </div>
            <div class="settings-fx-grid">
              ${BG_EFFECTS.map(fx => `
                <button type="button" class="settings-big-btn settings-fx-btn ${bgEffect === fx.id ? "active" : ""}" data-set-bg-effect="${fx.id}">
                  <div class="settings-big-btn-top">
                    <span class="settings-big-btn-title">${fx.icon} ${esc(fx.name)}</span>
                    ${bgEffect === fx.id ? `<span class="tag tag-accent" style="font-size:10px;padding:1px 6px;">✓</span>` : ""}
                  </div>
                  <span class="settings-big-btn-desc">${esc(fx.desc)}</span>
                </button>
              `).join("")}
            </div>
            <div class="settings-big-grid" style="margin-top:4px;">
              <button type="button" class="settings-big-btn ${(s.ambientTheme || "auto") !== "neutral" ? "active" : ""}" id="btnSettingsAmbientToggle">
                <div class="settings-big-btn-top">
                  <span class="settings-big-btn-title">🌌 Подсветка фона по этапу мира</span>
                  <span class="tag ${(s.ambientTheme || "auto") !== "neutral" ? "tag-accent" : ""}">${(s.ambientTheme || "auto") !== "neutral" ? "АВТО" : "НЕЙТРАЛЬНАЯ"}</span>
                </div>
                <span class="settings-big-btn-desc">Меняет оттенок свечения под Искажение, Багрянец, Хардмод или Лунный финал</span>
              </button>

              <button type="button" class="settings-big-btn ${cursorTrail ? "active" : ""}" id="btnSettingsCursorTrail">
                <div class="settings-big-btn-top">
                  <span class="settings-big-btn-title">🪄 Звёздный след за курсором</span>
                  <span class="tag ${cursorTrail ? "tag-accent" : ""}">${cursorTrail ? "ВКЛ" : "ВЫКЛ"}</span>
                </div>
                <span class="settings-big-btn-desc">Мягкие тающие искры за мышью на canvas (цвет подстраивается под выбранный стиль)</span>
              </button>

              <button type="button" class="settings-big-btn ${clickBurst ? "active" : ""}" id="btnSettingsClickBurst">
                <div class="settings-big-btn-top">
                  <span class="settings-big-btn-title">💥 Искры и рябь при кликах</span>
                  <span class="tag ${clickBurst ? "tag-accent" : ""}">${clickBurst ? "ВКЛ" : "ВЫКЛ"}</span>
                </div>
                <span class="settings-big-btn-desc">Праздничный взрыв искр при отметке боссов/крафтов и волна ряби на кнопках</span>
              </button>
            </div>
          </div>
        </div>
      `;
    } else if (activeSettingsSubTab === "hotkeys") {
      bodyHtml = `
        <div class="settings-section-stack">
          ${isDesktop ? `
            <div class="glass-card settings-panel">
              <div class="settings-panel-head">
                <div>
                  <h3 class="settings-panel-title">Глобальный хоткей оверлея (показать / скрыть поверх игры)</h3>
                  <p class="settings-panel-sub">Использует физические коды клавиш Windows — срабатывает на русской и английской раскладках</p>
                </div>
                ${curHk !== "off"
                  ? `<span class="tag ${winState.overlayHotkeyActive ? "tag-accent" : "tag-gold"}">${winState.overlayHotkeyActive ? "● Активен: " + esc(hkLabels[curHk] || curHk) : "Занят др. программой"}</span>`
                  : `<span class="tag">Выключен</span>`}
              </div>
              <div class="settings-big-grid" style="grid-template-columns:repeat(auto-fill, minmax(170px, 1fr));">
                ${[
                  { id: "alt_t", label: "Alt + T", sub: "Рекомендуется (RU: Alt+Е)" },
                  { id: "alt_q", label: "Alt + Q", sub: "Под левую руку (RU: Alt+Й)" },
                  { id: "f8", label: "F8", sub: "Одна клавиша" },
                  { id: "f9", label: "F9", sub: "Одна клавиша" },
                  { id: "f10", label: "F10", sub: "Одна клавиша" },
                  { id: "off", label: "Выкл", sub: "Отключить глобальный хоткей" }
                ].map(hk => `
                  <button type="button" class="settings-big-btn ${curHk === hk.id ? "active" : ""}" style="min-height:76px;" data-set-hotkey="${hk.id}">
                    <div class="settings-big-btn-top">
                      <span class="settings-big-btn-title num">${hk.label}</span>
                      ${curHk === hk.id ? `<span class="tag tag-accent" style="font-size:10px;padding:1px 6px;">✓</span>` : ""}
                    </div>
                    <span class="settings-big-btn-desc">${hk.sub}</span>
                  </button>
                `).join("")}
              </div>
            </div>
          ` : ""}

          <div class="glass-card settings-panel">
            <div class="settings-panel-head">
              <div>
                <h3 class="settings-panel-title">Горячие клавиши приложения (работают на любой раскладке!)</h3>
                <p class="settings-panel-sub">Привязаны к физическим клавишам (<code>e.code</code>) — Ctrl+K / Ctrl+F / Ctrl+, срабатывают и на RU, и на EN</p>
              </div>
              <span class="tag tag-accent">RU / EN / любая раскладка ✓</span>
            </div>
            <div class="settings-kbd-grid">
              ${[
                { kbd: "Ctrl + K", desc: "Быстрый поиск по всей программе (RU: Ctrl + Л)" },
                { kbd: "Ctrl + ,", desc: "Открыть / закрыть Настройки (RU: Ctrl + Б)" },
                { kbd: "Ctrl + F", desc: "Фокус в поиск текущей вкладки (RU: Ctrl + А)" },
                { kbd: "Alt + 1..9", desc: "Мгновенное переключение разделов 1–9" },
                { kbd: "Alt + 0", desc: "Перейти в раздел «Прочее» (вкладка 10)" },
                { kbd: "Alt + ← / →", desc: "Навигация Назад / Вперёд по истории" },
                { kbd: "MOUSE4 / 5", desc: "Боковые кнопки мыши: Назад / Вперёд" },
                { kbd: "Home", desc: "Вернуться на Главную страницу" },
                { kbd: "Esc", desc: "Закрыть окно / поиск / выйти из подраздела" }
              ].map(row => `
                <div class="settings-kbd-row">
                  <span style="font-size:13px;color:var(--text);">${esc(row.desc)}</span>
                  <kbd class="settings-kbd-pill">${esc(row.kbd)}</kbd>
                </div>
              `).join("")}
            </div>

            <div class="settings-key-tester" id="settingsKeyTester" tabindex="0">
              <div>
                <strong style="color:#fff;font-size:14px;">🧪 Проверка раскладки и клавиш</strong>
                <div id="settingsKeyTesterOut" style="font-size:12.5px;color:var(--text-dim);margin-top:2px;">
                  Кликни сюда и нажми любую клавишу на русской или английской раскладке...
                </div>
              </div>
              <span class="tag num" id="settingsKeyTesterCode">Ожидание нажатия</span>
            </div>
          </div>
        </div>
      `;
    } else if (activeSettingsSubTab === "window") {
      bodyHtml = `
        <div class="settings-section-stack">
          <div class="glass-card settings-panel">
            <div class="settings-panel-head">
              <div>
                <h3 class="settings-panel-title">Окно приложения и оверлей</h3>
                <p class="settings-panel-sub">Удобная работа поверх Terraria в оконном или безрамочном режиме</p>
              </div>
            </div>
            <div class="settings-big-grid">
              ${isDesktop ? `
                <button type="button" class="settings-big-btn ${winState.onTop ? "active" : ""}" id="btnSettingsOnTop">
                  <div class="settings-big-btn-top">
                    <span class="settings-big-btn-title">${window.Icons.svg("pin")} Поверх всех окон</span>
                    <span class="tag ${winState.onTop ? "tag-accent" : ""}">${winState.onTop ? "ВКЛ" : "ВЫКЛ"}</span>
                  </div>
                  <span class="settings-big-btn-desc">Закрепляет Компаньон поверх игры (работает в безрамочном окне Terraria)</span>
                </button>
                <button type="button" class="settings-big-btn ${winState.compact ? "active" : ""}" id="btnSettingsCompact">
                  <div class="settings-big-btn-top">
                    <span class="settings-big-btn-title">${window.Icons.svg("minimize")} Компактный HUD-оверлей</span>
                    <span class="tag ${winState.compact ? "tag-accent" : ""}">${winState.compact ? "АКТИВЕН" : "ОБЫЧНЫЙ"}</span>
                  </div>
                  <span class="settings-big-btn-desc">Узкая панель с текущим боссом, таймерами зелий, рыбаком и целями фарма</span>
                </button>
              ` : ""}
              <button type="button" class="settings-big-btn ${!ecoMode ? "active" : ""}" id="btnSettingsEcoOff">
                <div class="settings-big-btn-top">
                  <span class="settings-big-btn-title">🚀 Плавный режим 144 Гц</span>
                  <span class="tag ${!ecoMode ? "tag-accent" : ""}">${!ecoMode ? "АКТИВЕН" : "Выбрать"}</span>
                </div>
                <span class="settings-big-btn-desc">Полная плавность анимаций с автоматической паузой снега при сворачивании (0% GPU в фоне)</span>
              </button>
              <button type="button" class="settings-big-btn ${ecoMode ? "active" : ""}" id="btnSettingsEcoOn">
                <div class="settings-big-btn-top">
                  <span class="settings-big-btn-title">⚡ Экономный режим (CPU / GPU)</span>
                  <span class="tag ${ecoMode ? "tag-accent" : ""}">${ecoMode ? "АКТИВЕН" : "Выбрать"}</span>
                </div>
                <span class="settings-big-btn-desc">Отключает снегопад и тяжёлые фоновые эффекты ради максимального FPS в игре</span>
              </button>
            </div>
          </div>

          ${isDesktop ? `
            <div class="glass-card settings-panel">
              <div class="settings-panel-head">
                <div>
                  <h3 class="settings-panel-title">Прозрачность окна</h3>
                  <p class="settings-panel-sub">Удобно сделать полупрозрачным, когда Компаньон закреплён поверх игры</p>
                </div>
                <strong class="num" id="settingsOpacityVal" style="font-size:20px;color:var(--accent-bright);">${opPct}%</strong>
              </div>
              <input id="settingsOpacityRange" type="range" min="60" max="100" step="2" value="${opPct}" style="width:100%;" />
              <div class="chip-row" style="margin:0;">
                ${[70, 80, 90, 100].map(p => `<button type="button" class="chip" data-set-opacity="${p}">${p}%</button>`).join("")}
              </div>
            </div>
          ` : ""}
        </div>
      `;
    } else if (activeSettingsSubTab === "world") {
      bodyHtml = `
        <div class="settings-section-stack">
          <div class="glass-card settings-panel">
            <div class="settings-panel-head">
              <div>
                <h3 class="settings-panel-title">Активный профиль мира</h3>
                <p class="settings-panel-sub">Быстрое переключение между мирами соло и кооператива</p>
              </div>
              <button type="button" class="btn btn-primary" id="btnSettingsWorlds">Управление мирами</button>
            </div>
            <select id="settingsWorldSelect" class="form-input" style="font-size:15px;padding:11px 14px;">
              ${worlds.map(w => `<option value="${esc(w.id)}" ${w.id === world.id ? "selected" : ""}>${esc(w.name)}</option>`).join("")}
            </select>
          </div>

          <div class="glass-card settings-panel">
            <div class="settings-panel-head">
              <div>
                <h3 class="settings-panel-title">Язык Terraria Wiki и автоопределение мира</h3>
                <p class="settings-panel-sub">Выбор языка статей Вики и автоматическая подстройка при смене мира в игре</p>
              </div>
            </div>
            <div class="settings-big-grid">
              <button type="button" class="settings-big-btn ${getLang() === "ru" ? "active" : ""}" data-set-lang="ru">
                <div class="settings-big-btn-top">
                  <span class="settings-big-btn-title">🇷🇺 Русская Wiki (RU)</span>
                  <span class="tag ${getLang() === "ru" ? "tag-accent" : ""}">${getLang() === "ru" ? "АКТИВНА" : "Выбрать"}</span>
                </div>
                <span class="settings-big-btn-desc">Официальная русская база terraria.wiki.gg/ru с кэшем на диске</span>
              </button>
              <button type="button" class="settings-big-btn ${getLang() === "en" ? "active" : ""}" data-set-lang="en">
                <div class="settings-big-btn-top">
                  <span class="settings-big-btn-title">🇬🇧 English Wiki (EN)</span>
                  <span class="tag ${getLang() === "en" ? "tag-accent" : ""}">${getLang() === "en" ? "ACTIVE" : "Выбрать"}</span>
                </div>
                <span class="settings-big-btn-desc">Английская база terraria.wiki.gg (часто быстрее обновляется под свежие патчи)</span>
              </button>
              <button type="button" class="settings-big-btn ${s.autoDetectWorld !== false ? "active" : ""}" id="btnSettingsAutoDetectToggle">
                <div class="settings-big-btn-top">
                  <span class="settings-big-btn-title">🧭 Автоопределение мира (.map / .wld)</span>
                  <span class="tag ${s.autoDetectWorld !== false ? "tag-accent" : ""}">${s.autoDetectWorld !== false ? "ВКЛ" : "ВЫКЛ"}</span>
                </div>
                <span class="settings-big-btn-desc">Автоматически определяет, в какой мир и за какого персонажа ты зашёл в Terraria</span>
              </button>
            </div>
          </div>

          <div class="glass-card settings-panel">
            <div class="settings-panel-head">
              <div>
                <h3 class="settings-panel-title">Быстрые инструменты синхронизации</h3>
              </div>
            </div>
            <div class="settings-big-grid">
              <button type="button" class="settings-big-btn" id="btnSettingsSync">
                <div class="settings-big-btn-top"><span class="settings-big-btn-title">${window.Icons.svg("gamepad")} Файлы .wld / .plr</span></div>
                <span class="settings-big-btn-desc">Привязать или пересинхронизировать сейвы мира и персонажа</span>
              </button>
              <button type="button" class="settings-big-btn" id="btnSettingsBackup">
                <div class="settings-big-btn-top"><span class="settings-big-btn-title">${window.Icons.svg("save")} Бэкап сейвов</span></div>
                <span class="settings-big-btn-desc">Создать резервную копию мира и персонажа перед экспериментами</span>
              </button>
              <button type="button" class="settings-big-btn" id="btnSettingsCoop">
                <div class="settings-big-btn-top"><span class="settings-big-btn-title">${window.Icons.svg("globe")} Кооператив (Steam / LAN)</span></div>
                <span class="settings-big-btn-desc">Синхронизация прогресса боссов с друзьями и Живой сервер</span>
              </button>
            </div>
          </div>
        </div>
      `;
    } else if (activeSettingsSubTab === "sound") {
      bodyHtml = `
        <div class="settings-section-stack">
          <div class="glass-card settings-panel">
            <div class="settings-panel-head">
              <div>
                <h3 class="settings-panel-title">Звуковые оповещения</h3>
                <p class="settings-panel-sub">Срабатывают при завершении таймеров зелий, убийстве босса и уведомлениях</p>
              </div>
              <strong class="num" id="settingsSoundVolVal" style="font-size:20px;color:var(--accent-bright);">${sndVolPct}%</strong>
            </div>
            <div class="settings-big-grid">
              <button type="button" class="settings-big-btn ${s.soundEnabled !== false ? "active" : ""}" id="btnSettingsSoundOn">
                <div class="settings-big-btn-top">
                  <span class="settings-big-btn-title">🔊 Звук включён</span>
                  <span class="tag ${s.soundEnabled !== false ? "tag-accent" : ""}">${s.soundEnabled !== false ? "ВКЛ" : "Включить"}</span>
                </div>
                <span class="settings-big-btn-desc">Мягкие Web Audio эффекты без сторонних файлов</span>
              </button>
              <button type="button" class="settings-big-btn ${s.soundEnabled === false ? "active" : ""}" id="btnSettingsSoundOff">
                <div class="settings-big-btn-top">
                  <span class="settings-big-btn-title">🔇 Без звука</span>
                  <span class="tag ${s.soundEnabled === false ? "tag-accent" : ""}">${s.soundEnabled === false ? "ТИХО" : "Выключить"}</span>
                </div>
                <span class="settings-big-btn-desc">Только визуальные тосты и бейджи</span>
              </button>
            </div>
            <div style="margin-top:4px;">
              <label style="display:block;font-size:12.5px;color:var(--text-dim);margin-bottom:6px;">Громкость эффектов</label>
              <input id="settingsSoundRange" type="range" min="10" max="100" step="5" value="${sndVolPct}" style="width:100%;" />
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn" data-test-sfx="boss_kill">⚔️ Тест: Победа над боссом</button>
              <button type="button" class="btn" data-test-sfx="timer">⏱️ Тест: Таймер зелья</button>
              <button type="button" class="btn" data-test-sfx="notify">🔔 Тест: Уведомление</button>
            </div>
          </div>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="settings-section-stack">
          <div class="glass-card settings-panel">
            <div class="settings-panel-head">
              <div>
                <h3 class="settings-panel-title">Terraria Companion — нативное приложение на Rust</h3>
                <p class="settings-panel-sub">Быстрый WebView2-интерфейс, локальный кэш Вики, HD-сканер мира, парсер .wld/.plr 1.4.5+</p>
              </div>
              <span class="tag tag-accent num" style="font-size:13px;padding:4px 12px;">v2.10.0-rust</span>
            </div>
            <div class="settings-big-grid">
              <button type="button" class="settings-big-btn" id="btnSettingsCheckUpdate">
                <div class="settings-big-btn-top"><span class="settings-big-btn-title">🚀 Проверить обновления</span></div>
                <span class="settings-big-btn-desc">Проверить свежий релиз на GitHub прямо сейчас</span>
              </button>
              <button type="button" class="settings-big-btn" id="btnSettingsOpenReleases">
                <div class="settings-big-btn-top"><span class="settings-big-btn-title">📦 Открыть GitHub Releases</span></div>
                <span class="settings-big-btn-desc">Перейти на страницу релизов и истории изменений</span>
              </button>
              <button type="button" class="settings-big-btn" id="btnSettingsResetLook">
                <div class="settings-big-btn-top"><span class="settings-big-btn-title">♻️ Сбросить стиль и шрифт</span></div>
                <span class="settings-big-btn-desc">Вернуть «Замороженное стекло», Hubballi 100% и снег по умолчанию</span>
              </button>
            </div>
          </div>
        </div>
      `;
    }

    el.innerHTML = `
      <div class="settings-hub-wrap">
        <div class="settings-sub-bar">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btnSettingsBackHub">${window.Icons.svg("arrowLeft")} Все настройки</button>
            <h2 class="page-title" style="margin:0;font-size:22px;">${esc(activeMeta.title)}</h2>
          </div>
          <div class="chip-row" style="margin:0;">
            ${SETTINGS_TILES.map(t => `
              <button type="button" class="chip ${t.id === activeSettingsSubTab ? "active" : ""}" data-settings-tab="${t.id}" style="display:inline-flex;align-items:center;gap:6px;">
                ${t.miniSpriteHtml}
                <span>${esc(t.title)}</span>
              </button>
            `).join("")}
          </div>
        </div>
        ${bodyHtml}
      </div>
    `;

    // Bind navigation
    const backBtn = el.querySelector("#btnSettingsBackHub");
    if (backBtn) backBtn.addEventListener("click", () => { activeSettingsSubTab = null; renderSettingsView(); });
    el.querySelectorAll("[data-settings-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        activeSettingsSubTab = btn.dataset.settingsTab;
        renderSettingsView();
      });
    });

    // Bind Appearance
    el.querySelectorAll("[data-set-ui-style]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const next = btn.dataset.setUiStyle;
        applyUiStyle(next);
        await saveStatePatch({ uiStyle: next });
        renderSettingsView();
        const found = UI_STYLES.find(x => x.id === next);
        toast(`Стиль интерфейса: ${found ? found.name : next}`);
      });
    });
    el.querySelectorAll("[data-set-ui-font]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const next = btn.dataset.setUiFont;
        applyUiFont(next);
        await saveStatePatch({ uiFont: next });
        renderSettingsView();
        const found = UI_FONTS.find(x => x.id === next);
        toast(`Шрифт: ${found ? found.name : next}`);
      });
    });
    el.querySelectorAll("[data-set-font-scale]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const next = btn.dataset.setFontScale;
        applyUiFontScale(next);
        await saveStatePatch({ uiFontScale: next });
        renderSettingsView();
      });
    });
    el.querySelectorAll("[data-set-bg-effect]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const next = btn.dataset.setBgEffect;
        setBgEffect(next);
        await saveStatePatch({ bgEffect: next });
        renderSettingsView();
        const found = BG_EFFECTS.find(x => x.id === next);
        toast(`Атмосфера фона: ${found ? found.name : next}`);
      });
    });
    const ambTog = el.querySelector("#btnSettingsAmbientToggle");
    if (ambTog) {
      ambTog.addEventListener("click", async () => {
        const next = (getState().ambientTheme || "auto") === "neutral" ? "auto" : "neutral";
        await saveStatePatch({ ambientTheme: next });
        applyAmbientTheme();
        renderSettingsView();
        toast(next === "auto" ? "Подсветка фона подстраивается под этап мира" : "Включена нейтральная атмосфера фона");
      });
    }
    const trailTog = el.querySelector("#btnSettingsCursorTrail");
    if (trailTog) {
      trailTog.addEventListener("click", async () => {
        const next = !cursorTrail;
        setCursorTrail(next);
        await saveStatePatch({ cursorTrail: next });
        renderSettingsView();
        toast(next ? "Звёздный след за курсором включён" : "След за курсором выключен");
      });
    }
    const burstTog = el.querySelector("#btnSettingsClickBurst");
    if (burstTog) {
      burstTog.addEventListener("click", async () => {
        const next = !clickBurst;
        setClickBurst(next);
        await saveStatePatch({ clickBurst: next });
        renderSettingsView();
        toast(next ? "Искры и рябь при кликах включены" : "Искры при кликах выключены");
      });
    }

    // Bind Hotkeys & live layout-independent key tester
    el.querySelectorAll("[data-set-hotkey]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const hk = btn.dataset.setHotkey;
        await saveStatePatch({ overlayHotkey: hk });
        if (isDesktop && window.pywebview.api.set_overlay_hotkey) {
          const ws = await window.pywebview.api.set_overlay_hotkey(hk);
          if (hk === "off") toast("Хоткей оверлея отключён");
          else if (ws && ws.overlayHotkeyActive) toast(`Хоткей оверлея: ${ws.overlayHotkeyLabel}`);
          else toast(`Не удалось занять ${ws ? ws.overlayHotkeyLabel : hk} — выберите другую клавишу`);
        }
        renderSettingsView();
      });
    });
    const tester = el.querySelector("#settingsKeyTester");
    if (tester) {
      tester.addEventListener("keydown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const mods = [];
        if (e.ctrlKey) mods.push("Ctrl");
        if (e.altKey) mods.push("Alt");
        if (e.shiftKey) mods.push("Shift");
        const combo = [...mods, e.code || e.key].join(" + ");
        const outEl = el.querySelector("#settingsKeyTesterOut");
        const codeEl = el.querySelector("#settingsKeyTesterCode");
        if (outEl) outEl.textContent = `Символ раскладки: «${e.key}» → Физический код: ${combo} (распознано независимо от раскладки ✓)`;
        if (codeEl) codeEl.textContent = combo;
      });
    }

    // Bind Window & Performance
    const onTopBtn = el.querySelector("#btnSettingsOnTop");
    if (onTopBtn && isDesktop) {
      onTopBtn.addEventListener("click", async () => {
        const ws = await window.pywebview.api.toggle_on_top();
        toast(ws.onTop ? "Окно закреплено поверх игры" : "Окно откреплено");
        renderSettingsView();
      });
    }
    const compactBtn = el.querySelector("#btnSettingsCompact");
    if (compactBtn && isDesktop) {
      compactBtn.addEventListener("click", async () => {
        const nextHud = await toggleHudMode();
        if (!nextHud) renderSettingsView();
      });
    }
    const ecoOnBtn = el.querySelector("#btnSettingsEcoOn");
    if (ecoOnBtn) {
      ecoOnBtn.addEventListener("click", async () => {
        setEcoMode(true);
        await saveStatePatch({ ecoMode: true });
        renderSettingsView();
        toast("Экономный режим включён (минимальная нагрузка на GPU)");
      });
    }
    const ecoOffBtn = el.querySelector("#btnSettingsEcoOff");
    if (ecoOffBtn) {
      ecoOffBtn.addEventListener("click", async () => {
        setEcoMode(false);
        await saveStatePatch({ ecoMode: false });
        renderSettingsView();
        toast("Плавный режим 144 Гц (с авто-паузой снега в фоне)");
      });
    }
    const opRange = el.querySelector("#settingsOpacityRange");
    const opValEl = el.querySelector("#settingsOpacityVal");
    if (opRange) {
      opRange.addEventListener("input", () => {
        const pct = parseInt(opRange.value, 10) || 100;
        if (opValEl) opValEl.textContent = `${pct}%`;
        setWindowOpacity(pct / 100, false);
      });
      opRange.addEventListener("change", () => {
        const pct = parseInt(opRange.value, 10) || 100;
        setWindowOpacity(pct / 100, true);
      });
    }
    el.querySelectorAll("[data-set-opacity]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const pct = parseInt(btn.dataset.setOpacity, 10) || 100;
        await setWindowOpacity(pct / 100, true);
        renderSettingsView();
      });
    });

    // Bind World & Wiki
    const wSel = el.querySelector("#settingsWorldSelect");
    if (wSel) {
      wSel.addEventListener("change", async (e) => {
        await saveStatePatch({ activeWorldId: e.target.value });
        await refreshAfterSaveChange({ worldChanged: true });
        renderSettingsView();
        toast(`Выбран мир «${getActiveWorld().name}»`);
      });
    }
    const wMgrBtn = el.querySelector("#btnSettingsWorlds");
    if (wMgrBtn) wMgrBtn.addEventListener("click", showWorldsModal);
    el.querySelectorAll("[data-set-lang]").forEach(btn => {
      btn.addEventListener("click", async () => {
        await saveStatePatch({ lang: btn.dataset.setLang });
        window.WikiModule.renderShell();
        renderSettingsView();
        toast(`Язык Wiki: ${btn.dataset.setLang.toUpperCase()}`);
      });
    });
    const adTog = el.querySelector("#btnSettingsAutoDetectToggle");
    if (adTog) {
      adTog.addEventListener("click", async () => {
        const next = getState().autoDetectWorld === false;
        await saveStatePatch({ autoDetectWorld: next });
        renderSettingsView();
        toast(next ? "Автоопределение мира включено" : "Автоопределение мира выключено");
      });
    }
    const syncBtn = el.querySelector("#btnSettingsSync");
    if (syncBtn) syncBtn.addEventListener("click", () => showSyncHubModal("world"));
    const bakBtn = el.querySelector("#btnSettingsBackup");
    if (bakBtn) bakBtn.addEventListener("click", () => showSyncHubModal("backup"));
    const coopBtn = el.querySelector("#btnSettingsCoop");
    if (coopBtn) coopBtn.addEventListener("click", showCoopModal);

    // Bind Sound
    const sOnBtn = el.querySelector("#btnSettingsSoundOn");
    if (sOnBtn) {
      sOnBtn.addEventListener("click", async () => {
        try { localStorage.setItem("tc_sound", "1"); } catch (_) {}
        await saveStatePatch({ soundEnabled: true });
        if (window.SoundFX) window.SoundFX.play("notify", true);
        renderSettingsView();
      });
    }
    const sOffBtn = el.querySelector("#btnSettingsSoundOff");
    if (sOffBtn) {
      sOffBtn.addEventListener("click", async () => {
        try { localStorage.setItem("tc_sound", "0"); } catch (_) {}
        await saveStatePatch({ soundEnabled: false });
        renderSettingsView();
      });
    }
    el.querySelectorAll("[data-test-sfx]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (window.SoundFX) window.SoundFX.play(btn.dataset.testSfx, true);
      });
    });
    const sndRange = el.querySelector("#settingsSoundRange");
    const sndVal = el.querySelector("#settingsSoundVolVal");
    if (sndRange) {
      sndRange.addEventListener("input", () => {
        if (sndVal) sndVal.textContent = `${sndRange.value}%`;
      });
      sndRange.addEventListener("change", async () => {
        await saveStatePatch({ soundVolume: (parseInt(sndRange.value, 10) || 45) / 100 });
        if (window.SoundFX) window.SoundFX.play("notify", true);
      });
    }

    // Bind About & Updates
    const chkUpdBtn = el.querySelector("#btnSettingsCheckUpdate");
    if (chkUpdBtn) chkUpdBtn.addEventListener("click", () => checkAppUpdate(true));
    const relBtn = el.querySelector("#btnSettingsOpenReleases");
    if (relBtn) relBtn.addEventListener("click", () => openExternal("https://github.com/geroanadvrts-star/Terraria-Companion/releases"));
    const resetLookBtn = el.querySelector("#btnSettingsResetLook");
    if (resetLookBtn) {
      resetLookBtn.addEventListener("click", async () => {
        applyUiStyle("frost-glass");
        applyUiFont("hubballi");
        applyUiFontScale("normal");
        setBgEffect("snow");
        setCursorTrail(false);
        setClickBurst(true);
        await saveStatePatch({
          uiStyle: "frost-glass",
          uiFont: "hubballi",
          uiFontScale: "normal",
          ambientTheme: "auto",
          bgEffect: "snow",
          cursorTrail: false,
          clickBurst: true
        });
        applyAmbientTheme();
        renderSettingsView();
        toast("Оформление сброшено к стандартному «Замороженному стеклу»");
      });
    }
  }

  async function toggleBoss(bossId) {
    const world = getActiveWorld();
    const set = new Set(world.defeatedBosses || []);
    if (set.has(bossId)) set.delete(bossId);
    else set.add(bossId);
    await saveStatePatch({ world: { id: world.id, defeatedBosses: Array.from(set) } });
    window.ViewsModule.renderBosses();
    window.ViewsModule.renderHome();
  }

  async function toggleEvent(eventId) {
    const world = getActiveWorld();
    const set = new Set(world.defeatedEvents || []);
    if (set.has(eventId)) set.delete(eventId);
    else set.add(eventId);
    await saveStatePatch({ world: { id: world.id, defeatedEvents: Array.from(set) } });
    window.ViewsModule.renderBosses();
    window.ViewsModule.renderHome();
  }

  async function toggleCraftNodes(clickedId, subtreeIds) {
    const world = getActiveWorld();
    const map = { ...(world.collectedCraftItems || {}) };
    const nextVal = !map[clickedId];
    for (const id of subtreeIds) {
      if (nextVal) map[id] = true;
      else delete map[id];
    }
    await saveStatePatch({ world: { id: world.id, collectedCraftItems: map } });
    window.ViewsModule.renderCrafts();
    window.ViewsModule.renderHome();
  }

  async function clearCraftNodes(ids) {
    const world = getActiveWorld();
    const map = { ...(world.collectedCraftItems || {}) };
    for (const id of ids) delete map[id];
    await saveStatePatch({ world: { id: world.id, collectedCraftItems: map } });
    window.ViewsModule.renderCrafts();
    window.ViewsModule.renderHome();
    toast("Ручные отметки рецепта сброшены");
  }

  function openExternal(url) {
    if (window.pywebview && window.pywebview.api && window.pywebview.api.open_external) {
      window.pywebview.api.open_external(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  /* ==================== MODALS ==================== */
  function openModal(title, bodyHtml) {
    document.getElementById("modalTitle").textContent = title;
    document.getElementById("modalBody").innerHTML = bodyHtml;
    document.getElementById("modalBackdrop").classList.add("open");
  }
  function closeModal() {
    if (liveModalTimer) {
      clearInterval(liveModalTimer);
      liveModalTimer = 0;
    }
    document.getElementById("modalBackdrop").classList.remove("open");
  }

  function showWorldsModal() {
    const worlds = Object.values(getState().worlds || {});
    openModal("Профили миров", `
      <div class="form-field">
        <label>Создать новый профиль прохождения</label>
        <input id="newWorldName" class="form-input" placeholder="Например: Кооп Мастер 1.4.5" />
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px;">
        <div class="form-field" style="margin:0;">
          <label>Сложность</label>
          <select id="newWorldDiff" class="form-input">
            <option value="classic">Классика</option>
            <option value="expert" selected>Эксперт</option>
            <option value="master">Мастер</option>
          </select>
        </div>
        <div class="form-field" style="margin:0;">
          <label>Зло мира</label>
          <select id="newWorldEvil" class="form-input">
            <option value="corruption">Искажение</option>
            <option value="crimson">Багрянец</option>
          </select>
        </div>
      </div>
      <button class="btn btn-primary" id="btnCreateWorld" style="width:100%;margin-bottom:16px;">Создать и переключиться</button>

      <div style="font-size:12px;color:var(--text-dim);margin-bottom:8px;">Сохранённые профили:</div>
      ${worlds.map(w => `
        <div class="save-world-item">
          <div>
            <strong style="color:#fff;">${esc(w.name)}</strong>
            <div style="font-size:11.5px;color:var(--text-dim);">Боссов: ${(w.defeatedBosses || []).length}/${window.TERRARIA_BOSSES.length}</div>
          </div>
          ${worlds.length > 1 ? `<button class="btn btn-sm btn-danger" data-del-world="${esc(w.id)}">Удалить</button>` : `<span class="tag tag-accent">Активный</span>`}
        </div>
      `).join("")}
    `);

    document.getElementById("btnCreateWorld").addEventListener("click", async () => {
      const name = document.getElementById("newWorldName").value.trim() || "Новый мир";
      const difficulty = document.getElementById("newWorldDiff").value;
      const evil = document.getElementById("newWorldEvil").value;
      const resp = await fetch("/api/worlds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, difficulty, evil })
      });
      state = await resp.json();
      await refreshAfterSaveChange({ worldChanged: true });
      closeModal();
      toast(`Профиль «${name}» создан`);
    });

    document.querySelectorAll("[data-del-world]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const resp = await fetch(`/api/worlds/${encodeURIComponent(btn.dataset.delWorld)}`, { method: "DELETE" });
        state = await resp.json();
        await refreshAfterSaveChange({ worldChanged: true });
        showWorldsModal();
      });
    });
  }

  /* ==================== UNIFIED GAME SYNC HUB (.WLD + .PLR) ==================== */
  async function syncLinkedWorldNow() {
    try {
      const resp = await fetch("/api/game/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ worldId: getActiveWorld().id })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка");
      state = data;
      const w = getActiveWorld();
      const noticeMsg = (w.lastSyncNotice && w.lastSyncNotice.message) || "Мир синхронизирован с Terraria";
      await refreshAfterSaveChange({ worldChanged: true });
      toast(noticeMsg);
    } catch (err) { toast("Ошибка: " + err.message); }
  }

  async function showSyncHubModal(tab = "world") {
    openModal("Синхронизация с Terraria", `
      <div class="chip-row">
        <button class="chip ${tab === "world" ? "active" : ""}" id="syncTabWorld">Мир (.wld)</button>
        <button class="chip ${tab === "player" ? "active" : ""}" id="syncTabPlayer">Персонаж (.plr)</button>
        <button class="chip ${tab === "backup" ? "active" : ""}" id="syncTabBackup">Бэкапы сейвов</button>
      </div>
      <div id="syncHubBody"><div class="empty-state" style="padding:26px;"><div class="spinner"></div></div></div>
    `);

    document.getElementById("syncTabWorld").addEventListener("click", () => showSyncHubModal("world"));
    document.getElementById("syncTabPlayer").addEventListener("click", () => showSyncHubModal("player"));
    document.getElementById("syncTabBackup").addEventListener("click", () => showSyncHubModal("backup"));

    const body = document.getElementById("syncHubBody");
    const fmtDate = (ts) => ts ? new Date(ts * 1000).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";

    if (tab === "world") {
      const currentWorld = getActiveWorld();
      let found = [];
      try { found = (await (await fetch("/api/game/worlds")).json()).worlds || []; } catch (_) {}

      body.innerHTML = `
        <p style="margin-top:0;font-size:12.5px;color:var(--text-dim);">
          Чтение файла мира <code>.wld</code> (безопасно, только чтение). Автоматически обновляет всех боссов, сложность, зло, руды и сундуки мира каждые 2–3 секунды.
        </p>
        ${currentWorld.isRemoteCoop && !currentWorld.linkedSavePath ? `
          <div class="save-world-item" style="flex-direction:column;align-items:stretch;gap:8px;border-color:rgba(167,139,250,0.45);background:rgba(167,139,250,0.08);margin-bottom:10px;">
            <div style="font-size:12.5px;color:#fff;">
              <strong>«${esc(currentWorld.name)}» — это мир друга по Steam</strong>
            </div>
            <div style="font-size:12px;color:var(--text-dim);">
              Его файла <code>.wld</code> нет на вашем ПК (он лежит у хоста). Вы можете привязать своего персонажа <code>.plr</code> для инвентаря и рецептов, а боссов мира получить от друга через «Кооператив».
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-sm btn-primary" id="btnHubJumpPlayer">Перейти к персонажу (.plr)</button>
              <button class="btn btn-sm" id="btnHubJumpCoop">Открыть «Кооператив»</button>
            </div>
          </div>
        ` : ""}
        ${currentWorld.linkedSavePath ? `
          <div class="save-world-item linked">
            <div style="font-size:12px;overflow:hidden;text-overflow:ellipsis;"><strong>Привязан:</strong> ${esc(currentWorld.linkedSavePath)}</div>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-sm btn-primary" id="btnHubSyncWorld">Обновить</button>
              <button class="btn btn-sm btn-danger" id="btnHubUnlinkWorld">Отвязать</button>
            </div>
          </div>
        ` : ""}
        ${found.map((w, idx) => {
          const isLinked = currentWorld.linkedSavePath && currentWorld.linkedSavePath.toLowerCase() === (w.path || "").toLowerCase();
          return `
            <div class="save-world-item ${isLinked ? "linked" : ""}">
              <div style="min-width:0;">
                <div style="font-weight:700;color:#fff;">${esc(w.title || w.fileName)}</div>
                ${w.error ? `<div style="font-size:11.5px;color:var(--red);">${esc(w.error)}</div>` : `
                  <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px;">
                    <span class="tag">${esc(w.gameModeLabel)}</span>
                    <span class="tag">${w.evil === "crimson" ? "Багрянец" : "Искажение"}</span>
                    <span class="tag tag-accent num">Боссов: ${w.bossCount}</span>
                    <span class="tag">${esc(w.source)} • ${fmtDate(w.mtime)}</span>
                  </div>
                `}
              </div>
              ${!w.error ? `<button class="btn btn-sm ${isLinked ? "" : "btn-primary"}" data-link-world="${idx}">${isLinked ? "Обновить" : "Выбрать"}</button>` : ""}
            </div>
          `;
        }).join("") || `<div class="tag">Миры .wld не найдены в Documents / Steam Cloud.</div>`}
        <div class="form-field" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);">
          <label>Или укажите путь к .wld файлу вручную:</label>
          <div style="display:flex;gap:8px;">
            <input id="customWldPath" class="form-input" placeholder="C:\\...\\World.wld" />
            <button class="btn btn-sm btn-primary" id="btnLinkCustomWld">Привязать</button>
          </div>
        </div>
      `;

      const doLinkWorld = async (savePath, btnEl = null) => {
        if (btnEl) { btnEl.disabled = true; btnEl.textContent = "Привязка..."; }
        try {
          const resp = await fetch("/api/game/link", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: savePath, worldId: currentWorld.id, syncName: true })
          });
          const data = await resp.json();
          if (!resp.ok) { toast("Ошибка: " + (data.error || "")); if (btnEl) { btnEl.disabled = false; btnEl.textContent = "Выбрать"; } return; }
          state = data;
          const w = getActiveWorld();
          const msg = (w.lastSyncNotice && w.lastSyncNotice.message) || `Мир «${w.name}» привязан`;
          closeModal();
          await refreshAfterSaveChange({ worldChanged: true });
          toast(msg);
        } catch (err) {
          toast("Ошибка: " + err.message);
          if (btnEl) { btnEl.disabled = false; btnEl.textContent = "Выбрать"; }
        }
      };
      body.querySelectorAll("[data-link-world]").forEach(btn => {
        btn.addEventListener("click", () => { const it = found[Number(btn.dataset.linkWorld)]; if (it) doLinkWorld(it.path, btn); });
      });
      body.querySelector("#btnLinkCustomWld").addEventListener("click", (e) => {
        const p = body.querySelector("#customWldPath").value.trim().replace(/^"|"$/g, "");
        if (p) doLinkWorld(p, e.currentTarget);
      });
      const jp = body.querySelector("#btnHubJumpPlayer");
      if (jp) jp.addEventListener("click", () => showSyncHubModal("player"));
      const jc = body.querySelector("#btnHubJumpCoop");
      if (jc) jc.addEventListener("click", showCoopModal);
      const sb = body.querySelector("#btnHubSyncWorld");
      if (sb) sb.addEventListener("click", async () => { closeModal(); await syncLinkedWorldNow(); });
      const ub = body.querySelector("#btnHubUnlinkWorld");
      if (ub) ub.addEventListener("click", async () => {
        state = await (await fetch("/api/game/unlink", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ worldId: currentWorld.id }) })).json();
        closeModal();
        await refreshAfterSaveChange({ worldChanged: true });
        toast("Мир отвязан");
      });
    } else if (tab === "player") {
      const s = getState();
      let found = [];
      try { found = (await (await fetch("/api/game/players")).json()).players || []; } catch (_) {}

      body.innerHTML = `
        <p style="margin-top:0;font-size:12.5px;color:var(--text-dim);">
          Работает <strong>всегда — даже если вы играете через Steam на мире друга!</strong> Автоматически читает инвентарь, экипировку, копилку, сейф, сумку пустоты, квесты Рыбака и баффы Мерцания.
        </p>
        ${s.linkedPlayerPath ? `
          <div class="save-world-item linked">
            <div style="font-size:12px;overflow:hidden;text-overflow:ellipsis;"><strong>Привязан:</strong> ${esc(s.linkedPlayerPath)}</div>
            <button class="btn btn-sm btn-danger" id="btnHubUnlinkPlr">Отвязать</button>
          </div>
        ` : ""}
        ${found.map((p, idx) => {
          const isLinked = s.linkedPlayerPath && s.linkedPlayerPath.toLowerCase() === (p.path || "").toLowerCase();
          return `
            <div class="save-world-item ${isLinked ? "linked" : ""}">
              <div style="min-width:0;">
                <div style="font-weight:700;color:#fff;">${esc(p.name || p.fileName)}</div>
                ${p.error ? `<div style="font-size:11.5px;color:var(--red);">${esc(p.error)}</div>` : `
                  <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px;">
                    <span class="tag">${esc(p.difficultyLabel)}</span>
                    <span class="tag tag-hp num">${p.statLifeMax} HP</span>
                    <span class="tag tag-blue num">${p.statManaMax} MP</span>
                    <span class="tag num">Вещей: ${p.totalItems}</span>
                    <span class="tag">${esc(p.source)} • ${fmtDate(p.mtime)}</span>
                  </div>
                `}
              </div>
              ${!p.error ? `<button class="btn btn-sm ${isLinked ? "" : "btn-primary"}" data-link-plr="${idx}">${isLinked ? "Обновить" : "Выбрать"}</button>` : ""}
            </div>
          `;
        }).join("") || `<div class="tag">Персонажи .plr не найдены.</div>`}
        <div class="form-field" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);">
          <label>Или укажите путь к .plr файлу вручную:</label>
          <div style="display:flex;gap:8px;">
            <input id="customPlrPath" class="form-input" placeholder="C:\\...\\Player.plr" />
            <button class="btn btn-sm btn-primary" id="btnLinkCustomPlr">Привязать</button>
          </div>
        </div>
      `;

      const doLinkPlayer = async (plrPath, labelName = "", btnEl = null) => {
        if (btnEl) { btnEl.disabled = true; btnEl.textContent = "Привязка..."; }
        try {
          const resp = await fetch("/api/game/player/link", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: plrPath })
          });
          const data = await resp.json();
          if (!resp.ok) { toast("Ошибка: " + (data.error || "")); if (btnEl) { btnEl.disabled = false; btnEl.textContent = "Выбрать"; } return; }
          state = data;
          const pName = (state.playerMeta && state.playerMeta.name) || labelName || "Персонаж";
          closeModal();
          await refreshAfterSaveChange({ playerChanged: true });
          toast(`Персонаж «${pName}» подключён`);
        } catch (err) {
          toast("Ошибка: " + err.message);
          if (btnEl) { btnEl.disabled = false; btnEl.textContent = "Выбрать"; }
        }
      };

      body.querySelectorAll("[data-link-plr]").forEach(btn => {
        btn.addEventListener("click", () => {
          const item = found[Number(btn.dataset.linkPlr)];
          if (item) doLinkPlayer(item.path, item.name, btn);
        });
      });
      const btnCustomPlr = body.querySelector("#btnLinkCustomPlr");
      if (btnCustomPlr) {
        btnCustomPlr.addEventListener("click", () => {
          const p = body.querySelector("#customPlrPath").value.trim().replace(/^"|"$/g, "");
          if (p) doLinkPlayer(p, "", btnCustomPlr);
        });
      }
      const ub = body.querySelector("#btnHubUnlinkPlr");
      if (ub) ub.addEventListener("click", async () => {
        state = await (await fetch("/api/game/player/unlink", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json();
        closeModal();
        await refreshAfterSaveChange({ playerChanged: true });
        toast("Персонаж отвязан");
      });
    } else if (tab === "backup") {
      const currentWorld = getActiveWorld();
      const s = getState();
      let bkData = { backupsDir: "", backups: [] };
      try { bkData = await (await fetch("/api/game/backups")).json(); } catch (_) {}
      const fmtSize = (sz) => sz >= 1048576 ? `${(sz / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(sz / 1024))} КБ`;
      const canBackup = !!(currentWorld.linkedSavePath || s.linkedPlayerPath);

      body.innerHTML = `
        <p style="margin-top:0;font-size:12.5px;color:var(--text-dim);">
          Делает безопасную копию привязанных <code>.wld</code> и <code>.plr</code> в папку <code>data/backups/</code> с датой и временем. Исходные сейвы игры никогда не изменяются.
        </p>
        <div class="save-world-item ${canBackup ? "linked" : ""}" style="flex-direction:column;align-items:stretch;gap:8px;">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input id="backupNoteInput" class="form-input" style="flex:1;min-width:180px;" placeholder="Подпись (например: Перед Стеной Плоти)" />
            <button class="btn btn-sm btn-primary" id="btnCreateBackupNow" ${canBackup ? "" : "disabled style='opacity:.45'"}>${window.Icons.svg("save")} Сделать бэкап сейчас</button>
            <button class="btn btn-sm" id="btnOpenBackupsDir">Открыть папку</button>
          </div>
          ${!canBackup ? `<div style="font-size:12px;color:var(--gold);">Сначала привяжите мир (.wld) или персонажа (.plr) на соседних вкладках.</div>` : `
            <div style="font-size:11.5px;color:var(--text-dim);">
              В копию войдут: ${[currentWorld.linkedSavePath ? "Мир .wld" : null, s.linkedPlayerPath ? "Персонаж .plr" : null].filter(Boolean).join(" + ")}
            </div>
          `}
        </div>
        <div style="font-size:12px;color:var(--text-dim);margin:12px 0 8px;">Сохранённые копии (${(bkData.backups || []).length}):</div>
        ${(bkData.backups || []).length ? bkData.backups.map(b => `
          <div class="save-world-item">
            <div style="min-width:0;">
              <div style="font-weight:700;color:#fff;font-size:13px;">${esc(b.label || b.id)}</div>
              <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px;">
                <span class="tag num">${fmtDate(b.createdAt)}</span>
                <span class="tag num">${fmtSize(b.totalSize || 0)}</span>
                ${(b.files || []).map(f => `<span class="tag ${f.kind === "world" ? "tag-accent" : "tag-blue"}">${esc(f.name)}</span>`).join("")}
              </div>
            </div>
          </div>
        `).join("") : `<div class="tag">Бэкапов пока нет. Нажмите «Сделать бэкап сейчас» перед важным боссом или Хардмодом!</div>`}
      `;

      const createBtn = body.querySelector("#btnCreateBackupNow");
      if (createBtn) {
        createBtn.addEventListener("click", async () => {
          const lbl = body.querySelector("#backupNoteInput").value.trim();
          const res = await createSaveBackup(lbl);
          if (res) showSyncHubModal("backup");
        });
      }
      const openBtn = body.querySelector("#btnOpenBackupsDir");
      if (openBtn) openBtn.addEventListener("click", openBackupsFolder);
    }
  }

  /* ==================== CO-OP & LIVE SERVER MODAL ==================== */
  async function showCoopModal(tab = "sync") {
    if (liveModalTimer) {
      clearInterval(liveModalTimer);
      liveModalTimer = 0;
    }
    let net = { localUrl: location.origin, lanUrls: [] };
    try { net = await (await fetch("/api/network")).json(); } catch (_) {}
    try { liveServerStatus = await (await fetch("/api/live-server/status")).json(); } catch (_) {}

    const activeWorld = getActiveWorld();
    const bossCount = (activeWorld.defeatedBosses || []).length;
    const totalBosses = window.TERRARIA_BOSSES.length;

    openModal("Кооператив и Живой эфир", `
      <div class="chip-row" style="margin-bottom:12px;">
        <button class="chip ${tab === "sync" ? "active" : ""}" id="coopTabSync">Синхронизация (Steam / LAN)</button>
        <button class="chip ${tab === "live" ? "active" : ""}" id="coopTabLive">
          ${liveServerStatus.running ? "● " : ""}Живой эфир (Live-сервер)
        </button>
      </div>
      <div id="coopModalBody"></div>
    `);

    document.getElementById("coopTabSync").addEventListener("click", () => showCoopModal("sync"));
    document.getElementById("coopTabLive").addEventListener("click", () => showCoopModal("live"));

    const body = document.getElementById("coopModalBody");

    if (tab === "sync") {
      body.innerHTML = `
        <div class="card" style="background:var(--bg-2);margin-bottom:14px;">
          <div style="font-weight:700;color:var(--accent);margin-bottom:6px;">Играете через Steam (без локалки / VPN)</div>
          <p style="margin:0 0 10px;font-size:12.5px;color:var(--text-dim);">
            У каждого друга локально работает его персонаж <code>.plr</code>, а прогресс мира передаётся коротким кодом через чат Steam или Discord:
          </p>
          <div class="save-world-item ${activeWorld.linkedSavePath ? "linked" : ""}" style="margin-bottom:10px;padding:8px 10px;">
            <div style="min-width:0;">
              <div style="font-size:12.5px;color:#fff;font-weight:600;">В код попадёт: «${esc(activeWorld.name)}»</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
                <span class="tag ${bossCount > 0 ? "tag-accent" : "tag-gold"} num">Боссов: ${bossCount}/${totalBosses}</span>
                <span class="tag">${activeWorld.linkedSavePath ? "● .wld привязан" : (activeWorld.isRemoteCoop ? "Мир друга (Steam)" : "⚠ .wld не привязан")}</span>
              </div>
            </div>
            <button class="btn btn-primary btn-sm" id="btnExportShareCode">Скопировать код</button>
          </div>
          ${bossCount === 0 ? `
            <div style="font-size:11.5px;color:var(--text-dim);margin-bottom:10px;line-height:1.4;">
              Подсказка: в обычном режиме Terraria записывает убитых боссов в <code>.wld</code> только при <strong>Автосохранении</strong> (раз в 10 мин) или после <strong>«Сохранить и выйти»</strong>. Для отслеживания <strong>в реальном времени</strong> откройте вкладку <a href="#" id="coopJumpLiveLink" style="color:var(--accent-bright);">«Живой эфир»</a>.
            </div>
          ` : ""}
          <div style="display:flex;gap:8px;">
            <input id="importShareCodeInp" class="form-input" placeholder="Вставьте код TC1:... от друга" />
            <button class="btn btn-sm" id="btnImportShareCode">Применить</button>
          </div>
        </div>

        <div class="card" style="background:var(--bg-2);margin-bottom:12px;">
          <div style="font-weight:700;color:var(--blue);margin-bottom:6px;">Локальная сеть / Radmin VPN (живая синхронизация)</div>
          <p style="margin:0 0 8px;font-size:12.5px;color:var(--text-dim);">
            Друзья в одной сети открывают эту ссылку в браузере — боссы, задачи и сундуки хоста обновляются у всех в реальном времени:
          </p>
          ${net.lanUrls.length ? net.lanUrls.map(u => `
            <div style="display:flex;gap:8px;margin-bottom:6px;">
              <input class="form-input" readonly value="${esc(u)}" />
              <button class="btn btn-primary btn-sm" data-copy-url="${esc(u)}">Копировать</button>
            </div>
          `).join("") : `<div class="tag">${esc(net.localUrl)}</div>`}
        </div>

        <div style="display:flex;gap:8px;">
          <input class="form-input" readonly value="${esc(net.localUrl)}" />
          <button class="btn btn-sm" id="btnOpenLocalBrowser">В браузере</button>
        </div>
      `;

      const jumpLive = body.querySelector("#coopJumpLiveLink");
      if (jumpLive) jumpLive.addEventListener("click", (e) => { e.preventDefault(); showCoopModal("live"); });

      body.querySelectorAll("[data-copy-url]").forEach(btn => {
        btn.addEventListener("click", () => {
          navigator.clipboard?.writeText(btn.dataset.copyUrl);
          toast("Адрес скопирован");
        });
      });
      body.querySelector("#btnOpenLocalBrowser").addEventListener("click", () => openExternal(net.localUrl));
      body.querySelector("#btnExportShareCode").addEventListener("click", async () => {
        const data = await (await fetch("/api/coop/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ worldId: getActiveWorld().id })
        })).json();
        if (data.code) {
          navigator.clipboard?.writeText(data.code);
          await fetchState();
          updateChrome();
          window.ViewsModule.renderAll();
          if (data.bossCount > 0) {
            toast(`Код скопирован: «${data.worldName}» • Боссов: ${data.bossCount}/${totalBosses}`);
          } else {
            toast(`Код скопирован (0/${totalBosses} боссов) — сохрани мир в Terraria перед отправкой!`);
          }
        }
      });
      body.querySelector("#btnImportShareCode").addEventListener("click", async () => {
        const code = body.querySelector("#importShareCodeInp").value.trim();
        if (!code) return;
        const resp = await fetch("/api/coop/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, worldId: getActiveWorld().id })
        });
        const data = await resp.json();
        if (!resp.ok) { toast("Ошибка: " + (data.error || "неверный код")); return; }
        const sum = data._importSummary || { worldName: getActiveWorld().name, bossCount: 0 };
        delete data._importSummary;
        state = data;
        lastSyncStamp = getActiveWorld().updatedAt || 0;
        updateChrome();
        window.ViewsModule.renderAll();
        closeModal();
        if (sum.bossCount > 0) {
          toast(`Применено: «${sum.worldName}» • Боссов: ${sum.bossCount}/${totalBosses}`);
        } else {
          toast(`Код применён, но в нём 0 боссов — пусть друг сохранит мир в Terraria и скопирует код снова`);
        }
      });
      return;
    }

    // LIVE SERVER TAB (Real-time official TerrariaServer.exe runner + Live Event Feed)
    let localWorlds = [];
    try { localWorlds = ((await (await fetch("/api/game/worlds")).json()).worlds || []).filter(w => !w.error); } catch (_) {}

    const fmtTime = (ts) => ts ? new Date(ts * 1000).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
    const kindIcon = (k) => ({
      boss_kill: "🏆",
      event_kill: "⚔️",
      spawn: "⚡",
      event: "🌙",
      player_join: "🟢",
      player_leave: "⚪",
      saved: "💾",
      ready: "✅"
    }[k] || "•");

    const renderLiveEvents = (ls) => {
      const evs = (ls && ls.events) || [];
      if (!evs.length) {
        return `<div class="live-feed-empty">Событий пока нет — как только босс пробудится или падёт, запись появится здесь мгновенно.</div>`;
      }
      return evs.map(e => `
        <div class="live-feed-row kind-${esc(e.kind || "info")}">
          <span class="live-feed-ico">${kindIcon(e.kind)}</span>
          <div class="live-feed-main">
            <div class="live-feed-title">${esc(e.title)}</div>
            <div class="live-feed-sub">${esc(e.text)}</div>
          </div>
          <span class="live-feed-ts num">${fmtTime(e.ts)}</span>
        </div>
      `).join("");
    };

    if (!liveServerStatus.available) {
      body.innerHTML = `
        <div class="card" style="background:var(--bg-2);">
          <div style="font-weight:700;color:var(--gold);margin-bottom:6px;">TerrariaServer.exe не найден</div>
          <p style="margin:0;font-size:12.5px;color:var(--text-dim);">
            Этот режим использует официальный <code>TerrariaServer.exe</code> из папки Steam. Убедитесь, что Terraria установлена через Steam.
          </p>
        </div>
      `;
      return;
    }

    if (liveServerStatus.running) {
      body.innerHTML = `
        <div class="save-world-item linked" style="margin-bottom:12px;flex-direction:column;align-items:stretch;gap:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div>
              <strong style="color:#34d399;">${liveServerStatus.ready ? "● Живой сервер онлайн" : "⏳ Загрузка мира..."} — «${esc(liveServerStatus.worldName || "Мир")}»</strong>
              <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">
                Каждое убийство босса и нашествия отмечается <strong>за 0.1 секунды</strong> и сразу сохраняется в <code>.wld</code>!
              </div>
            </div>
            <span class="tag tag-accent num" id="livePlayersTag">Игроков: ${(liveServerStatus.players || []).length}</span>
          </div>
          <div style="font-size:12px;color:var(--text-dim);background:rgba(0,0,0,0.28);padding:8px 10px;border-radius:10px;line-height:1.45;">
            <div><strong style="color:#fff;">Ты (хост):</strong> Terraria → Сетевая игра → Присоединиться по IP → <code>127.0.0.1</code> (порт <code>${liveServerStatus.port}</code>)</div>
            <div><strong style="color:#fff;">Друзья:</strong> просто через <strong>Steam → Присоединиться к игре</strong> (или по LAN/Radmin)</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm btn-primary" id="btnLiveSaveNow">💾 Сохранить мир сейчас</button>
            <button class="btn btn-sm" id="btnLiveCopyCode">Скопировать код TC1</button>
            <button class="btn btn-sm btn-danger" id="btnLiveStopSrv">Остановить и сохранить</button>
          </div>
        </div>

        <div style="font-size:12px;color:var(--text-dim);margin-bottom:6px;">Живая лента событий:</div>
        <div class="live-feed-box" id="liveFeedBox">${renderLiveEvents(liveServerStatus)}</div>
      `;

      body.querySelector("#btnLiveSaveNow").addEventListener("click", async () => {
        await fetch("/api/live-server/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        toast("Команда сохранения отправлена серверу!");
      });
      body.querySelector("#btnLiveCopyCode").addEventListener("click", async () => {
        const data = await (await fetch("/api/coop/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ worldId: getActiveWorld().id })
        })).json();
        if (data.code) {
          navigator.clipboard?.writeText(data.code);
          toast(`Код скопирован: «${data.worldName}» • Боссов: ${data.bossCount}/${totalBosses}`);
        }
      });
      body.querySelector("#btnLiveStopSrv").addEventListener("click", async () => {
        toast("Сохраняем мир и останавливаем сервер...");
        const data = await (await fetch("/api/live-server/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json();
        liveServerStatus = data.live || { available: true, running: false, events: [] };
        renderLiveGamePill();
        showCoopModal("live");
        toast("Живой сервер остановлен и сохранён");
      });

      liveModalTimer = setInterval(async () => {
        try {
          const r = await fetch("/api/live-server/status");
          if (!r.ok) return;
          liveServerStatus = await r.json();
          renderLiveGamePill();
          const box = document.getElementById("liveFeedBox");
          const ptag = document.getElementById("livePlayersTag");
          if (box) box.innerHTML = renderLiveEvents(liveServerStatus);
          if (ptag) ptag.textContent = `Игроков: ${(liveServerStatus.players || []).length}${(liveServerStatus.players || []).length ? ` (${liveServerStatus.players.join(", ")})` : ""}`;
          if (!liveServerStatus.running) {
            clearInterval(liveModalTimer);
            liveModalTimer = 0;
            showCoopModal("live");
          }
        } catch (_) {}
      }, 1400);
    } else {
      const linkedPath = (activeWorld.linkedSavePath || "").toLowerCase();
      body.innerHTML = `
        <div class="card" style="background:var(--bg-2);margin-bottom:12px;">
          <div style="font-weight:700;color:var(--accent-bright);margin-bottom:6px;">⚡ Отслеживание убийств боссов в прямом эфире (для хоста)</div>
          <p style="margin:0 0 12px;font-size:12.5px;color:var(--text-dim);line-height:1.45;">
            Запускает твой мир через официальный <code>TerrariaServer.exe</code> (Steam Friends) — без модов и вмешательства в память игры.
            Боссы и нашествия отмечаются <strong>мгновенно в секунду убийства</strong>, а мир сразу сохраняется на диск!
          </p>
          ${localWorlds.length ? `
            <div class="form-field">
              <label>Выберите мир (.wld) для запуска</label>
              <select id="liveWorldSelect" class="form-input">
                ${localWorlds.map(w => `
                  <option value="${esc(w.path)}" ${w.path.toLowerCase() === linkedPath ? "selected" : ""}>
                    ${esc(w.title || w.fileName)} (${esc(w.gameModeLabel)} • Боссов: ${w.bossCount})
                  </option>
                `).join("")}
              </select>
            </div>
            <div style="display:grid;grid-template-columns:1fr 120px;gap:10px;margin-bottom:12px;">
              <div class="form-field" style="margin:0;">
                <label>Пароль сервера (необязательно)</label>
                <input id="livePassInp" class="form-input" placeholder="Без пароля" />
              </div>
              <div class="form-field" style="margin:0;">
                <label>Порт</label>
                <input id="livePortInp" class="form-input" type="number" value="7777" />
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-primary" id="btnStartLiveServer" data-use-tshock="0" style="flex:1;">▶ Запустить мир в Живом эфире (Steam Friends)</button>
              ${liveServerStatus && liveServerStatus.tshockAvailable ? `<button class="btn" id="btnStartLiveTshock" data-use-tshock="1" style="border-color:rgba(192,132,252,0.55);color:#e9d5ff;">🚀 Запустить через TShock</button>` : ""}
            </div>
          ` : `
            <div class="tag">На этом ПК не найдено локальных миров .wld — запускать Живой эфир должен хост (у кого лежит мир).</div>
          `}
        </div>
        ${(liveServerStatus.events || []).length ? `
          <div style="font-size:12px;color:var(--text-dim);margin-bottom:6px;">Последние события прошлого запуска:</div>
          <div class="live-feed-box">${renderLiveEvents(liveServerStatus)}</div>
        ` : ""}
      `;

      const startBtns = [body.querySelector("#btnStartLiveServer"), body.querySelector("#btnStartLiveTshock")].filter(Boolean);
      for (const startBtn of startBtns) {
        startBtn.addEventListener("click", async () => {
          const wp = body.querySelector("#liveWorldSelect").value;
          const pass = body.querySelector("#livePassInp").value || "";
          const port = parseInt(body.querySelector("#livePortInp").value, 10) || 7777;
          const useTshock = startBtn.dataset.useTshock === "1";
          startBtns.forEach(b => { b.disabled = true; });
          startBtn.textContent = useTshock ? "Запускаем TShock..." : "Запускаем TerrariaServer...";
          try {
            const resp = await fetch("/api/live-server/start", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ worldPath: wp, password: pass, port, steam: true, useTshock })
            });
            const data = await resp.json();
            if (!resp.ok) throw new Error(data.error || "Не удалось запустить сервер");
            if (data.state) {
              state = data.state;
              lastSyncStamp = getActiveWorld().updatedAt || 0;
              await refreshCraftMatches();
              updateChrome();
              window.ViewsModule.renderAll();
            }
            liveServerStatus = data.live || liveServerStatus;
            renderLiveGamePill();
            showCoopModal("live");
            toast(useTshock ? "TShock LIVE запускается! Доступны /give и /buff в прямом эфире!" : "Живой сервер запускается! Заходи в Terraria → 127.0.0.1");
          } catch (err) {
            toast("Ошибка: " + err.message);
            startBtns.forEach(b => { b.disabled = false; });
            startBtn.textContent = useTshock ? "🚀 Запустить через TShock" : "▶ Запустить мир в Живом эфире (Steam Friends)";
          }
        });
      }
    }
  }

  /* ==================== COMMAND PALETTE (CTRL+K) ==================== */
  function setupCommandPalette() {
    const backdrop = document.getElementById("cmdBackdrop");
    const input = document.getElementById("cmdInput");
    const listEl = document.getElementById("cmdResults");
    let selectedIdx = 0;
    let currentItems = [];

    const quickActions = [
      {
        title: "Таймер: Боевые баффы (4 мин)",
        sub: "Запустить таймер Ярости, Гнева и Выносливости в шапке",
        tag: "Действие",
        icoHtml: window.Icons.titleSprite("Зелье ярости", 22, true),
        run: () => startTimer("buff_4m", "Боевые баффы (4 мин)", 240, "Баффы 4м")
      },
      {
        title: "Таймер: Основные зелья (8 мин)",
        sub: "Запустить таймер Железной кожи, Регенерации и Стремительности",
        tag: "Действие",
        icoHtml: window.Icons.titleSprite("Зелье железной кожи", 22, true),
        run: () => startTimer("buff_8m", "Основные зелья (8 мин)", 480, "Зелья 8м")
      },
      {
        title: "Таймер: Ночь до рассвета (9 мин)",
        sub: "Отсчёт ночи для ночных боссов (19:30 → 04:30)",
        tag: "Действие",
        icoHtml: window.Icons.titleSprite("Механический глаз", 22, true),
        run: () => startTimer("cycle_night", "Ночь до рассвета (9 мин)", 540, "Ночь")
      },
      {
        title: "Сборка под текущий этап мира",
        sub: "Автоподбор брони, оружия и аксессуаров по побеждённым боссам",
        tag: "Действие",
        icoHtml: window.Icons.svg("shieldSword"),
        run: () => { if (window.ViewsModule.openRecommendedBuild) window.ViewsModule.openRecommendedBuild(); switchTab("builds"); }
      },
      {
        title: "Перековка Гоблина и калькулятор монет",
        sub: "Лучшие модификаторы для всех классов + расчёт золота из .plr",
        tag: "Калькулятор",
        icoHtml: window.Icons.titleSprite("Гоблин-инженер", 22, true),
        run: () => { window.ViewsModule.openGuideSubTab("reforge"); switchTab("guides"); }
      },
      {
        title: "Скопировать код синхронизации мира (TC1)",
        sub: "Быстро отправить друзьям прогресс боссов, крафтов и заметок",
        tag: "Кооп",
        icoHtml: window.Icons.svg("globe"),
        run: async () => {
          try {
            const r = await fetch(`/api/coop/export?world_id=${encodeURIComponent(getActiveWorld().id)}`);
            const d = await r.json();
            if (d.code && navigator.clipboard) {
              await navigator.clipboard.writeText(d.code);
              toast("Код мира TC1 скопирован в буфер!");
            } else {
              showCoopModal();
            }
          } catch (_) { showCoopModal(); }
        }
      },
      {
        title: "Сделать бэкап сейвов (.wld / .plr)",
        sub: "Мгновенная резервная копия мира и персонажа",
        tag: "Действие",
        icoHtml: window.Icons.svg("save"),
        run: () => createSaveBackup()
      },
      {
        title: "Переключить компактный HUD-оверлей",
        sub: "Прозрачная мини-панель поверх игры (420×660)",
        tag: "Оверлей",
        icoHtml: window.Icons.svg("minimize"),
        run: () => toggleHudMode()
      },
      {
        title: "Прочее: дюп предметов, выдача и рулетка",
        sub: "Дюп слотов .plr, выдача любых предметов, 999 платины и кооп-жребий",
        tag: "Фан",
        icoHtml: window.Icons.svg("dice"),
        run: () => switchTab("misc")
      },
      {
        title: "Сканер мира .wld (Эфир, Храм, 100% очистка)",
        sub: "Карта мира без спойлеров / X-Ray, координаты Мерцания и очаги заражения",
        tag: "Сканер",
        icoHtml: window.Icons.itemSprite(779, "Clentaminator", 22, true),
        run: () => { if (window.ViewsModule.openMiscSubTab) window.ViewsModule.openMiscSubTab("scanner"); switchTab("misc"); }
      },
      {
        title: "Что я могу скрафтить прямо сейчас?",
        sub: "Умный сканер готовых апгрейдов по .plr и сундукам мира",
        tag: "Крафты",
        icoHtml: window.Icons.svg("tree"),
        run: () => { if (window.ViewsModule.openCraftSubTab) window.ViewsModule.openCraftSubTab("now"); switchTab("crafts"); }
      },
      {
        title: "Калькулятор DPS (Грозный vs Удачливый)",
        sub: "Сравнение перековок аксессуаров против реальной защиты боссов",
        tag: "Калькулятор",
        icoHtml: window.Icons.svg("swords"),
        run: () => { window.ViewsModule.openGuideSubTab("dps"); switchTab("guides"); }
      },
      {
        title: "Конструктор арен под боссов",
        sub: "Схемы платформ, радиусы Костра, Лампы-сердца, Бастет и чеклист",
        tag: "Гайд",
        icoHtml: window.Icons.svg("shield"),
        run: () => { window.ViewsModule.openGuideSubTab("arenas"); switchTab("guides"); }
      },
      {
        title: "Охота за редким дропом и калькулятор Удачи",
        sub: "Жезл раздора, Ключи биомов, Слизневый посох и счётчик убитых мобов",
        tag: "Фарм",
        icoHtml: window.Icons.itemSprite(1326, "Rod of Discord", 22, true),
        run: () => { window.ViewsModule.openGuideSubTab("drops"); switchTab("guides"); }
      },
      {
        title: "Итоги прохождения мира (Карточка PNG для Discord)",
        sub: "Генерация красивой карточки статистики мира 1200×675",
        tag: "Отчёт",
        icoHtml: window.Icons.itemSprite(262, "Gold Crown", 22, true),
        run: () => { if (window.ViewsModule.openMiscSubTab) window.ViewsModule.openMiscSubTab("recap"); switchTab("misc"); }
      },
      {
        title: "Школа классов и 14 подклассов (1.4.5+)",
        sub: "Подробные туториалы: Воин, Стрелок, Маг, Призыватель, Гибриды, топ-5 ошибок",
        tag: "Туториал",
        icoHtml: window.Icons.svg("shieldSword"),
        run: () => { if (window.ViewsModule.openClassAcademy) window.ViewsModule.openClassAcademy("melee"); switchTab("builds"); }
      },
      {
        title: "Тест: какой класс и подкласс Terraria мне подойдёт?",
        sub: "5 вопросов (15 секунд) → точная рекомендация стиля игры и переход в сборку",
        tag: "Квиз",
        icoHtml: window.Icons.svg("sparkle"),
        run: () => { if (window.ViewsModule.openClassAcademy) window.ViewsModule.openClassAcademy("quiz"); switchTab("builds"); }
      },
      {
        title: "Профи-шпаргалки: Пули/Стрелы, Whip-Stacking и Болезнь маны",
        sub: "Матрица боеприпасов по боссам, цепочки хлыстов и механика I-frames",
        tag: "Шпаргалка",
        icoHtml: window.Icons.titleSprite("Калейдоскоп", 22, true),
        run: () => { if (window.ViewsModule.openClassAcademy) window.ViewsModule.openClassAcademy("sheets"); switchTab("builds"); }
      },
      {
        title: "Сравнительная таблица Крыльев, Крюков и Маунтов (1.4.5+)",
        sub: "Сортировка по высоте, скорости, парению + подсветка уже найденных в .plr",
        tag: "Справочник",
        icoHtml: window.Icons.titleSprite("Небесная доска", 22, true),
        run: () => { window.ViewsModule.openGuideSubTab("mobility"); switchTab("guides"); }
      },
      {
        title: "Секретные сиды Terraria 1.4.5 (Zenith, Skyblock, Drunk...)",
        sub: "Все 9 официальных сидов, копирование в 1 клик, Мехдуза и эксклюзивный лут",
        tag: "Сиды",
        icoHtml: window.Icons.svg("globe"),
        run: () => { window.ViewsModule.openGuideSubTab("seeds"); switchTab("guides"); }
      },
      {
        title: "Гайд по 4 главным АФК-фермам (168×94, Травы, Хлорофит, Платина)",
        sub: "Точные размеры в блоках, SVG-схемы и автопроверка материалов по .plr",
        tag: "Фермы",
        icoHtml: window.Icons.titleSprite("Хлорофитовая руда", 22, true),
        run: () => { window.ViewsModule.openGuideSubTab("farms"); switchTab("guides"); }
      },
      {
        title: "Доктор моей сборки (.plr аудит экипировки)",
        sub: "Проверка брони, крыльев, перековок, Мерцания и слабых мест персонажа",
        tag: "Аудит",
        icoHtml: window.Icons.svg("shield"),
        run: () => { if (window.ViewsModule.openBuildMode) window.ViewsModule.openBuildMode("doctor"); switchTab("builds"); }
      },
      {
        title: "Кукла персонажа (Loadout Planner + импорт .plr)",
        sub: "Собери кастомный билд, сравни DPS/защиту и скинь другу код TL1",
        tag: "Конструктор",
        icoHtml: window.Icons.svg("shieldSword"),
        run: () => { if (window.ViewsModule.openBuildMode) window.ViewsModule.openBuildMode("planner"); switchTab("builds"); }
      },
      {
        title: "Мои деревни и недостающие НИПы (.wld сканер)",
        sub: "Реальные деревни мира, проверка тесноты и кого ещё нужно спасти",
        tag: "НИПы",
        icoHtml: window.Icons.svg("user"),
        run: () => { if (window.ViewsModule.openNpcSubTab) window.ViewsModule.openNpcSubTab("villages"); switchTab("npcs"); }
      },
      {
        title: "Трекер всех ачивок Terraria (включая 22 новых 1.4.5!)",
        sub: "Отдельный раздел: авто-отметка из .wld/.plr + пошаговый гайд на каждую ачивку",
        tag: "Ачивки",
        icoHtml: window.Icons.svg("trophy"),
        run: () => switchTab("achievements")
      }
    ];

    const localIdx = [];
    for (const qa of quickActions) localIdx.push(qa);
    for (const b of window.TERRARIA_BOSSES) {
      localIdx.push({
        title: b.name,
        sub: `${b.stageLabel} • ${b.en}`,
        tag: "Босс",
        icoHtml: window.Icons.bossSprite(b.id, 22, b.name),
        run: () => { window.ViewsModule.selectBoss(b.id); switchTab("bosses"); }
      });
    }
    for (const ev of (window.TERRARIA_EVENTS || [])) {
      localIdx.push({
        title: ev.name,
        sub: `${ev.stageLabel} • ${ev.en}`,
        tag: "Нашествие",
        icoHtml: window.Icons.titleSprite(ev.spriteTitle || ev.wiki, 22, true),
        run: () => { window.ViewsModule.selectEvent(ev.id); switchTab("bosses"); }
      });
    }
    localIdx.push({ title: "Подготовка к Хардмоду", sub: "Чеклист перед Стеной Плоти с автопроверкой", tag: "Гайд", icoHtml: window.Icons.svg("check"), run: () => { window.ViewsModule.openGuideSubTab("hardmode"); switchTab("guides"); } });
    localIdx.push({ title: "Калькулятор защиты и выживаемости", sub: "Сколько урона пройдёт от босса и сколько ударов выдержишь", tag: "Калькулятор", icoHtml: window.Icons.svg("shield"), run: () => { window.ViewsModule.openGuideSubTab("defense"); switchTab("guides"); } });
    for (const c of window.TERRARIA_CRAFTS) {
      localIdx.push({
        title: c.name,
        sub: `${c.category} • ${c.en}`,
        tag: "Крафт",
        icoHtml: window.Icons.craftSprite(c.id, 22, c.name),
        run: () => { window.ViewsModule.selectCraft(c.id); switchTab("crafts"); }
      });
    }
    for (const n of window.TERRARIA_NPCS.list) {
      localIdx.push({
        title: n.name,
        sub: n.role,
        tag: "НИП",
        icoHtml: window.Icons.titleSprite(n.wiki, 22, true),
        run: () => window.WikiModule.openArticle(n.wiki)
      });
    }
    for (const p of window.TERRARIA_GUIDES.potions) {
      localIdx.push({
        title: p.name,
        sub: p.effect,
        tag: "Зелье",
        icoHtml: window.Icons.titleSprite(p.wiki, 22, true),
        run: () => window.WikiModule.openArticle(p.wiki)
      });
    }
    for (const ev of window.TERRARIA_GUIDES.events) {
      localIdx.push({
        title: ev.name,
        sub: ev.stage,
        tag: "Событие",
        icoHtml: window.Icons.titleSprite(ev.wiki, 22, true),
        run: () => window.WikiModule.openArticle(ev.wiki)
      });
    }

    const openPalette = () => {
      backdrop.classList.add("open");
      input.value = "";
      renderList("");
      setTimeout(() => input.focus(), 10);
    };
    const closePalette = () => backdrop.classList.remove("open");

    let cmdSuggestAbort = null;

    const renderList = (rawQ) => {
      const q = rawQ.trim().toLowerCase();
      currentItems = [];
      if (q) {
        currentItems.push({
          title: `Искать «${rawQ.trim()}» на Terraria Wiki`,
          sub: "Живой поиск по официальной базе 1.4.5+",
          tag: "Wiki • Enter",
          icoHtml: window.Icons.svg("search"),
          run: () => { switchTab("wiki"); window.WikiModule.runSearch(rawQ.trim(), true); }
        });
      }
      const hits = q
        ? localIdx.filter(it => it.title.toLowerCase().includes(q) || (it.sub || "").toLowerCase().includes(q) || (it.tag || "").toLowerCase().includes(q)).slice(0, 7)
        : localIdx.slice(0, 9);
      currentItems = currentItems.concat(hits);
      selectedIdx = 0;
      paint();

      // Also pull instant 0ms suggestions from all 6,195 Terraria items + SQLite cached articles!
      if (q.length >= 2) {
        if (cmdSuggestAbort) cmdSuggestAbort.abort();
        cmdSuggestAbort = new AbortController();
        fetch(`/api/wiki/suggest?q=${encodeURIComponent(rawQ.trim())}&limit=8`, { signal: cmdSuggestAbort.signal })
          .then(r => r.json())
          .then(data => {
            if (!data.results || !data.results.length) return;
            const existing = new Set(currentItems.map(x => x.title.toLowerCase()));
            for (const s of data.results) {
              if (!existing.has(s.title.toLowerCase())) {
                existing.add(s.title.toLowerCase());
                currentItems.push({
                  title: s.title,
                  sub: s.snippet,
                  tag: s.cached ? "Кэш" : "Предмет 1.4.5",
                  icoHtml: window.Icons.titleSprite(s.title, 22, true),
                  run: () => window.WikiModule.openArticle(s.title, s.lang || "ru")
                });
              }
            }
            paint();
          })
          .catch(() => {});
      }
    };

    const paint = () => {
      listEl.innerHTML = currentItems.map((it, idx) => `
        <div class="cmd-item ${idx === selectedIdx ? "selected" : ""}" data-cmd-idx="${idx}">
          <div class="cmd-item-left">
            <span class="cmd-item-ico">${it.icoHtml || window.Icons.svg("sparkle")}</span>
            <div style="min-width:0;">
              <div class="cmd-item-title">${esc(it.title)}</div>
              <div class="cmd-item-sub">${esc((it.sub || "").slice(0, 80))}</div>
            </div>
          </div>
          <span class="tag">${esc(it.tag)}</span>
        </div>
      `).join("");
      listEl.querySelectorAll("[data-cmd-idx]").forEach(row => {
        row.addEventListener("click", () => {
          const item = currentItems[Number(row.dataset.cmdIdx)];
          closePalette();
          if (item) item.run();
        });
      });
    };

    document.getElementById("btnOpenCmdPalette").addEventListener("click", openPalette);
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closePalette(); });
    input.addEventListener("input", () => renderList(input.value));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { closePalette(); return; }
      if (e.key === "ArrowDown") { e.preventDefault(); selectedIdx = Math.min(selectedIdx + 1, currentItems.length - 1); paint(); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); selectedIdx = Math.max(selectedIdx - 1, 0); paint(); return; }
      if (e.key === "Enter" && currentItems[selectedIdx]) {
        e.preventDefault();
        const item = currentItems[selectedIdx];
        closePalette();
        item.run();
      }
    });

    document.addEventListener("keydown", (e) => {
      // Layout-independent Ctrl+K (works on Russian 'Л', English 'K', and any other layout via e.code!)
      const isK = e.code === "KeyK" || e.key.toLowerCase() === "k" || e.key.toLowerCase() === "л";
      if ((e.ctrlKey || e.metaKey) && !e.altKey && isK) {
        e.preventDefault();
        if (backdrop.classList.contains("open")) closePalette();
        else openPalette();
      }
    });
  }

  /* ==================== LIVE SYNC POLLING (DELTA /api/sync-pulse) ==================== */
  function startCoopSync() {
    let lastLiveSig = "";
    let pollTimer = 0;
    let inFlight = false;

    const scheduleNext = () => {
      if (pollTimer) clearTimeout(pollTimer);
      const liveActive = !!(liveServerStatus && liveServerStatus.running);
      const delay = (document.hasFocus() || liveActive || hudMode) ? 2500 : 8000;
      pollTimer = setTimeout(() => runSyncTick(false), delay);
    };

    const runSyncTick = async (force = false) => {
      if (inFlight) return;
      const liveActive = !!(liveServerStatus && liveServerStatus.running);
      if (document.hidden && !force) {
        scheduleNext();
        return;
      }
      if (!force && !document.hasFocus() && !liveActive && !hudMode) {
        scheduleNext();
        return;
      }
      inFlight = true;
      try {
        const revParam = force ? 0 : lastStateRev;
        const resp = await fetch(`/api/sync-pulse?rev=${revParam}${force ? "&force=1" : ""}`);
        if (!resp.ok) return;
        const pulse = await resp.json();

        // 1. Live Server status delta
        if (pulse.live) {
          liveServerStatus = pulse.live;
          const sig = `${liveServerStatus.running ? 1 : 0}|${(liveServerStatus.events || []).length}|${(liveServerStatus.players || []).length}`;
          if (sig !== lastLiveSig) {
            lastLiveSig = sig;
            syncHudNow();
          }
        }

        // 2. Active Terraria session delta (works in BOTH Home and Compact HUD!)
        if (pulse.session) {
          const prevRun = activeSession.terrariaRunning;
          const prevName = activeSession.active && activeSession.active.worldName;
          const prevWid = activeSession.active && activeSession.active.worldId;
          activeSession = pulse.session;
          renderLiveGamePill();
          const nextName = activeSession.active && activeSession.active.worldName;
          const nextWid = activeSession.active && activeSession.active.worldId;
          if (prevRun !== activeSession.terrariaRunning || prevName !== nextName || prevWid !== nextWid) {
            if (activeTab === "home") window.ViewsModule.renderHome();
            syncHudNow();
          }
        }

        // 3. State delta — only transferred when backend revision actually bumped!
        if (typeof pulse.rev === "number") lastStateRev = pulse.rev;
        if (pulse.changed && pulse.state) {
          const fresh = pulse.state;
          const freshWorld = fresh.worlds && fresh.worlds[fresh.activeWorldId];
          const prevPlrPath = state && state.linkedPlayerPath;
          const prevPlrMtime = state && state.playerMeta && state.playerMeta.fileMtime;
          const prevSavePath = state && state.worlds && state.worlds[state.activeWorldId]?.linkedSavePath;
          const worldSwitched = state && fresh.activeWorldId !== state.activeWorldId;
          const stampChanged = !!(freshWorld && freshWorld.updatedAt && freshWorld.updatedAt !== lastSyncStamp);
          const playerChanged = prevPlrPath !== fresh.linkedPlayerPath || prevPlrMtime !== (fresh.playerMeta && fresh.playerMeta.fileMtime);

          state = fresh;
          if (freshWorld && freshWorld.updatedAt) lastSyncStamp = freshWorld.updatedAt;

          if (freshWorld && freshWorld.lastSyncNotice && freshWorld.lastSyncNotice.id !== lastNoticeId) {
            lastNoticeId = freshWorld.lastSyncNotice.id;
            toast(freshWorld.lastSyncNotice.message);
            if (freshWorld.lastSyncNotice.bossIds && freshWorld.lastSyncNotice.bossIds.length && window.SoundFX) {
              window.SoundFX.play("boss_kill");
            }
          }

          const worldChanged = !!(worldSwitched || (freshWorld && prevSavePath !== freshWorld.linkedSavePath));
          if (worldChanged || playerChanged || stampChanged || force) {
            await refreshCraftMatches();
            updateChrome();
            if ((worldChanged || playerChanged) && window.ViewsModule.syncBuildStageToWorld) window.ViewsModule.syncBuildStageToWorld();
            if ((worldChanged || playerChanged) && window.SmartSuite && window.SmartSuite.invalidateCaches) window.SmartSuite.invalidateCaches();
            if (worldChanged && window.ProTools && window.ProTools.invalidateWorldScan) window.ProTools.invalidateWorldScan();
            if (playerChanged && window.ViewsModule.invalidatePlayerCache) window.ViewsModule.invalidatePlayerCache();

            for (const tid of ["bosses", "builds", "crafts", "npcs", "guides", "achievements"]) {
              if (tid !== activeTab) dirtyTabs.add(tid);
            }
            if (!hudMode) {
              if (activeTab === "home") window.ViewsModule.renderHome();
              else if (activeTab === "bosses") window.ViewsModule.renderBosses();
              else if (activeTab === "builds") window.ViewsModule.renderBuilds();
              else if (activeTab === "crafts") window.ViewsModule.renderCrafts();
              else if (activeTab === "guides") window.ViewsModule.renderGuides();
              else if (activeTab === "achievements" && window.ViewsModule.renderAchievements) window.ViewsModule.renderAchievements();
              else if (activeTab === "npcs") window.ViewsModule.renderNpcs();
              else if (activeTab === "inventory") window.ViewsModule.renderInventory();
              else if (activeTab === "misc" && window.ViewsModule.refreshMiscLive) window.ViewsModule.refreshMiscLive();
              else if (activeTab === "wiki") {
                window.WikiModule.refreshBookmarksUI();
                if (window.WikiModule.refreshCurrentArticle) window.WikiModule.refreshCurrentArticle();
              }
            }
            syncHudNow();
          }
        }
      } catch (_) {
      } finally {
        inFlight = false;
        scheduleNext();
      }
    };

    runSyncTickRef = runSyncTick;
    scheduleNext();
    window.addEventListener("focus", () => runSyncTick(true), { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) runSyncTick(true);
    });
  }

  /* ==================== 144HZ LIQUID GLASS MOTION ==================== */
  function setupLiquidMotion() {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const GLARE_SEL = ".world-banner-card, .home-panel, .wiki-hero-card, .wiki-obtain-card, .build-box, .picked-craft-row, .drop-card, .build-item-btn, .boss-row, .craft-selector-card, .class-tab, .wiki-result-card, .misc-hub-tile, .acad-sub-card, .acad-seed-card, .acad-quiz-opt";
    const TILT_SEL = ".world-banner-card, .home-panel, .wiki-hero-card, .wiki-obtain-card, .build-box, .class-tab, .drop-card, .picked-craft-row, .misc-hub-tile";
    const RIPPLE_SEL = ".btn, .glass-circle-btn, .icon-btn, .gnav-circle, .chip";
    const SPARKLE_SEL = ".boss-row-check, .tree-item-left, #btnHomeBossDone, #btnToggleBossDefeat, .btn-connect, .stage-node";

    let hotCard = null;
    let hotRect = null;
    let hotCanTilt = false;
    let pendingX = 0;
    let pendingY = 0;
    let rafId = 0;

    const spawnSparkles = (x, y, colors) => {
      const palette = colors || ["#34d399", "#ffffff", "#bae6fd", "#fde68a"];
      const count = 10;
      for (let i = 0; i < count; i++) {
        const dot = document.createElement("span");
        dot.className = "sparkle-dot";
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
        const dist = 24 + Math.random() * 34;
        dot.style.left = `${x}px`;
        dot.style.top = `${y}px`;
        dot.style.background = palette[i % palette.length];
        dot.style.boxShadow = `0 0 8px ${palette[i % palette.length]}`;
        dot.style.setProperty("--sx", `${Math.round(Math.cos(ang) * dist)}px`);
        dot.style.setProperty("--sy", `${Math.round(Math.sin(ang) * dist)}px`);
        document.body.appendChild(dot);
        const rm = () => dot.remove();
        dot.addEventListener("animationend", rm, { once: true });
        setTimeout(rm, 680);
      }
    };

    let curGx = 0, curGy = 0, curRx = 0, curRy = 0, curTy = 0, curSc = 1;
    let tgtGx = 0, tgtGy = 0, tgtRx = 0, tgtRy = 0, tgtTy = 0, tgtSc = 1;
    let lastGlareTs = 0;

    const refreshHotRect = () => {
      if (!hotCard || !hotCard.isConnected) {
        hotRect = null;
        return false;
      }
      hotRect = hotCard.getBoundingClientRect();
      return true;
    };

    const computeTargets = () => {
      if (!hotCard || !hotCard.isConnected) return false;
      if (!hotRect && !refreshHotRect()) return false;
      const rect = hotRect;
      const relX = pendingX - rect.left;
      const relY = pendingY - rect.top;
      tgtGx = relX - 170;
      tgtGy = relY - 170;
      if (hotCanTilt && rect.width > 0 && rect.height > 0) {
        const nx = Math.max(-1, Math.min(1, (relX / rect.width) * 2 - 1));
        const ny = Math.max(-1, Math.min(1, (relY / rect.height) * 2 - 1));
        const isLarge = rect.width > 340;
        const maxDeg = rect.width > 700 ? 1.2 : (isLarge ? 2.4 : 4.2);
        tgtRx = -ny * maxDeg;
        tgtRy = nx * maxDeg;
        tgtTy = isLarge ? -3.5 : -3;
        tgtSc = rect.width > 700 ? 1.004 : (isLarge ? 1.01 : 1.02);
        hotCard.classList.add("is-tilting");
      } else {
        tgtRx = 0;
        tgtRy = 0;
        tgtTy = 0;
        tgtSc = 1;
      }
      return true;
    };

    const applyGlareValues = () => {
      if (!hotCard || !hotCard.isConnected) return;
      hotCard.style.setProperty("--gx", `${curGx.toFixed(1)}px`);
      hotCard.style.setProperty("--gy", `${curGy.toFixed(1)}px`);
      if (hotCard.classList.contains("is-tilting")) {
        hotCard.style.setProperty("--rx", `${curRx.toFixed(3)}deg`);
        hotCard.style.setProperty("--ry", `${curRy.toFixed(3)}deg`);
        hotCard.style.setProperty("--ty", `${curTy.toFixed(2)}px`);
        hotCard.style.setProperty("--sc", `${curSc.toFixed(4)}`);
      }
    };

    // Ultra-velvet 144Hz exponential damping loop (glare + tilt + lift + scale all interpolate smoothly!)
    const stepGlare = (ts) => {
      rafId = 0;
      if (!computeTargets()) return;
      const dt = lastGlareTs ? Math.min((ts - lastGlareTs) * 0.001, 0.05) : 0.007;
      lastGlareTs = ts;
      const alphaGlare = 1 - Math.exp(-dt * 12);
      const alphaTilt = 1 - Math.exp(-dt * 9.5);

      curGx += (tgtGx - curGx) * alphaGlare;
      curGy += (tgtGy - curGy) * alphaGlare;
      curRx += (tgtRx - curRx) * alphaTilt;
      curRy += (tgtRy - curRy) * alphaTilt;
      curTy += (tgtTy - curTy) * alphaTilt;
      curSc += (tgtSc - curSc) * alphaTilt;
      applyGlareValues();

      const stillMoving =
        Math.abs(tgtGx - curGx) > 0.25 ||
        Math.abs(tgtGy - curGy) > 0.25 ||
        Math.abs(tgtRx - curRx) > 0.015 ||
        Math.abs(tgtRy - curRy) > 0.015 ||
        Math.abs(tgtTy - curTy) > 0.02 ||
        Math.abs(tgtSc - curSc) > 0.0003;
      if (stillMoving) {
        rafId = requestAnimationFrame(stepGlare);
      } else {
        lastGlareTs = 0;
      }
    };

    const scheduleGlare = () => {
      if (hotCard && !rafId) rafId = requestAnimationFrame(stepGlare);
    };

    const releaseCard = (card) => {
      if (!card) return;
      card.classList.remove("is-glare-hot", "is-tilting");
      card.style.setProperty("--rx", "0deg");
      card.style.setProperty("--ry", "0deg");
      card.style.setProperty("--ty", "0px");
      card.style.setProperty("--sc", "1");
    };

    const clearHot = () => {
      releaseCard(hotCard);
      hotCard = null;
      hotRect = null;
      hotCanTilt = false;
      lastGlareTs = 0;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const invalidateHotRect = () => {
      hotRect = null;
      if (hotCard) scheduleGlare();
    };

    document.addEventListener("pointermove", (e) => {
      if (ecoMode) return;
      const card = e.target && e.target.closest ? e.target.closest(GLARE_SEL) : null;
      pendingX = e.clientX;
      pendingY = e.clientY;
      if (card !== hotCard) {
        releaseCard(hotCard);
        hotCard = card;
        hotRect = null;
        hotCanTilt = !!(hotCard && hotCard.matches && hotCard.matches(TILT_SEL));
        lastGlareTs = 0;
        if (hotCard && computeTargets()) {
          curGx = tgtGx;
          curGy = tgtGy;
          curRx = 0;
          curRy = 0;
          curTy = 0;
          curSc = 1;
          applyGlareValues();
          hotCard.classList.add("is-glare-hot");
          scheduleGlare();
        }
        return;
      }
      scheduleGlare();
    }, { passive: true });

    document.addEventListener("pointerleave", clearHot, { passive: true });
    window.addEventListener("scroll", invalidateHotRect, { passive: true, capture: true });
    window.addEventListener("resize", invalidateHotRect, { passive: true });

    // Re-sync glare coordinates smoothly whenever the left sidebar expands/collapses
    const mainEl = document.getElementById("mainContent");
    if (mainEl && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(invalidateHotRect).observe(mainEl);
    }
    const sidebarEl = document.getElementById("sidebar");
    if (sidebarEl) {
      sidebarEl.addEventListener("transitionend", invalidateHotRect, { passive: true });
    }

    // Bold GPU click ripple wave + celebration sparkles on key actions
    document.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !clickBurst || ecoMode) return;
      const target = e.target;
      if (target && target.closest && target.closest(SPARKLE_SEL)) {
        spawnSparkles(e.clientX, e.clientY);
      }
      const btn = target && target.closest ? target.closest(RIPPLE_SEL) : null;
      if (!btn || btn.disabled) return;
      const rect = btn.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height, 48);
      const rip = document.createElement("span");
      rip.className = "glass-ripple";
      rip.style.width = `${size}px`;
      rip.style.height = `${size}px`;
      rip.style.left = `${e.clientX - rect.left}px`;
      rip.style.top = `${e.clientY - rect.top}px`;
      btn.appendChild(rip);
      const cleanup = () => rip.remove();
      rip.addEventListener("animationend", cleanup, { once: true });
      setTimeout(cleanup, 600);
    }, { passive: true });
  }

  /* ==================== 144HZ UNIFIED AMBIENT PARTICLE & CURSOR TRAIL ENGINE ==================== */
  function setupSnowfall() {
    const canvas = document.getElementById("snowCanvas");
    if (!canvas) return null;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return null;

    // Pre-rendered offscreen stamps (created once -> ultra-fast DPR=1 drawImage at 144Hz!)
    const makeGlowStamp = (size, c0, c1, crystal = false) => {
      const c = document.createElement("canvas");
      c.width = size;
      c.height = size;
      const g = c.getContext("2d");
      const r = size * 0.5;
      const grad = g.createRadialGradient(r, r, 0, r, r, r);
      grad.addColorStop(0, c0);
      grad.addColorStop(0.45, c1);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, size, size);
      if (crystal) {
        g.strokeStyle = c0;
        g.lineWidth = 1.1;
        g.lineCap = "round";
        for (let k = 0; k < 3; k++) {
          const ang = (k * Math.PI) / 3;
          const dx = Math.cos(ang) * (r * 0.72);
          const dy = Math.sin(ang) * (r * 0.72);
          g.beginPath();
          g.moveTo(r - dx, r - dy);
          g.lineTo(r + dx, r + dy);
          g.stroke();
        }
      }
      return c;
    };

    const makePetalStamp = (size, c0, c1) => {
      const c = document.createElement("canvas");
      c.width = size;
      c.height = size;
      const g = c.getContext("2d");
      const r = size * 0.5;
      g.translate(r, r);
      g.rotate(0.45);
      const grad = g.createLinearGradient(-r * 0.7, -r * 0.4, r * 0.7, r * 0.5);
      grad.addColorStop(0, c0);
      grad.addColorStop(1, c1);
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(0, -r * 0.42);
      g.bezierCurveTo(r * 0.68, -r * 0.5, r * 0.85, r * 0.35, 0, r * 0.48);
      g.bezierCurveTo(-r * 0.85, r * 0.35, -r * 0.68, -r * 0.5, 0, -r * 0.42);
      g.fill();
      return c;
    };

    const makeMapleStamp = (size, c0, c1) => {
      const c = document.createElement("canvas");
      c.width = size;
      c.height = size;
      const g = c.getContext("2d");
      const r = size * 0.5;
      const s = r / 15;
      g.translate(r, r);
      const grad = g.createLinearGradient(-r, -r, r, r);
      grad.addColorStop(0, c0);
      grad.addColorStop(1, c1);
      g.fillStyle = grad;
      const pts = [
        [0, -14], [3, -5], [13, -8], [7, 0], [14, 6], [5, 6], [6, 13],
        [0, 8], [-6, 13], [-5, 6], [-14, 6], [-7, 0], [-13, -8], [-3, -5]
      ];
      g.beginPath();
      g.moveTo(pts[0][0] * s, pts[0][1] * s);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0] * s, pts[i][1] * s);
      g.closePath();
      g.fill();
      return c;
    };

    const makeBubbleStamp = (size, strokeCol, glowCol) => {
      const c = document.createElement("canvas");
      c.width = size;
      c.height = size;
      const g = c.getContext("2d");
      const r = size * 0.5;
      const grad = g.createRadialGradient(r * 0.75, r * 0.75, 1, r, r, r * 0.9);
      grad.addColorStop(0, "rgba(255,255,255,0.65)");
      grad.addColorStop(0.35, glowCol);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = grad;
      g.beginPath();
      g.arc(r, r, r * 0.82, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = strokeCol;
      g.lineWidth = 1.25;
      g.beginPath();
      g.arc(r, r, r * 0.74, 0, Math.PI * 2);
      g.stroke();
      return c;
    };

    const STAMPS = {
      snow: [
        makeGlowStamp(10, "rgba(255,255,255,0.38)", "rgba(232,242,255,0.2)", false),
        makeGlowStamp(14, "rgba(255,255,255,0.54)", "rgba(232,242,255,0.28)", false),
        makeGlowStamp(20, "rgba(255,255,255,0.7)", "rgba(232,242,255,0.36)", false),
        makeGlowStamp(22, "rgba(255,255,255,0.8)", "rgba(232,242,255,0.42)", true)
      ],
      fireflies: [
        makeGlowStamp(18, "rgba(254,240,138,0.92)", "rgba(234,179,8,0.36)", false),
        makeGlowStamp(22, "rgba(167,243,208,0.9)", "rgba(52,211,153,0.35)", false),
        makeGlowStamp(16, "rgba(217,249,157,0.88)", "rgba(132,204,22,0.32)", false)
      ],
      embers: [
        makeGlowStamp(14, "rgba(254,240,138,0.95)", "rgba(249,115,22,0.48)", false),
        makeGlowStamp(18, "rgba(251,146,60,0.92)", "rgba(234,88,12,0.4)", false),
        makeGlowStamp(12, "rgba(252,165,165,0.88)", "rgba(220,38,38,0.38)", false)
      ],
      stars: [
        makeGlowStamp(14, "rgba(255,255,255,0.86)", "rgba(186,230,253,0.32)", true),
        makeGlowStamp(12, "rgba(254,249,195,0.82)", "rgba(250,204,21,0.28)", false),
        makeGlowStamp(16, "rgba(224,242,254,0.88)", "rgba(56,189,248,0.3)", true)
      ],
      sakura: [
        makePetalStamp(16, "rgba(255,228,236,0.94)", "rgba(244,114,182,0.72)"),
        makePetalStamp(20, "rgba(255,241,242,0.92)", "rgba(251,113,133,0.68)"),
        makePetalStamp(14, "rgba(253,164,175,0.88)", "rgba(225,29,72,0.62)")
      ],
      maple: [
        makeMapleStamp(24, "rgba(244,63,94,0.92)", "rgba(159,18,57,0.84)"),
        makeMapleStamp(20, "rgba(220,38,38,0.9)", "rgba(136,19,55,0.82)"),
        makeMapleStamp(26, "rgba(251,113,133,0.88)", "rgba(190,18,60,0.8)"),
        makePetalStamp(14, "rgba(255,228,236,0.86)", "rgba(253,164,175,0.65)")
      ],
      shimmer: [
        makeBubbleStamp(22, "rgba(232,121,249,0.72)", "rgba(192,132,252,0.22)"),
        makeBubbleStamp(20, "rgba(56,189,248,0.72)", "rgba(56,189,248,0.2)"),
        makeBubbleStamp(18, "rgba(244,114,182,0.68)", "rgba(244,114,182,0.2)"),
        makeGlowStamp(14, "rgba(245,208,254,0.92)", "rgba(168,85,247,0.34)", true)
      ],
      abyss: [
        makeBubbleStamp(22, "rgba(34,211,238,0.78)", "rgba(6,182,212,0.22)"),
        makeBubbleStamp(18, "rgba(45,212,191,0.74)", "rgba(20,184,166,0.2)"),
        makeBubbleStamp(14, "rgba(207,250,254,0.76)", "rgba(34,211,238,0.18)"),
        makeGlowStamp(12, "rgba(103,232,249,0.92)", "rgba(6,182,212,0.42)", false)
      ],
      trail: {
        "frost-glass": makeGlowStamp(14, "rgba(240,249,255,0.92)", "rgba(147,197,253,0.38)", true),
        "pixel-terraria": makeGlowStamp(14, "rgba(254,240,138,0.95)", "rgba(234,179,8,0.42)", false),
        "aether-prism": makeGlowStamp(16, "rgba(245,208,254,0.95)", "rgba(168,85,247,0.44)", true),
        "retro-crt": makeGlowStamp(14, "rgba(134,255,176,0.95)", "rgba(34,197,94,0.42)", false),
        "minimal-soft": makeGlowStamp(14, "rgba(167,243,208,0.9)", "rgba(16,185,129,0.36)", false),
        "neo-brutal": makeGlowStamp(14, "rgba(254,240,138,0.95)", "rgba(255,77,141,0.45)", false),
        "crimson-origami": makeGlowStamp(15, "rgba(255,241,242,0.96)", "rgba(225,29,72,0.52)", true),
        "abyss-sonar": makeBubbleStamp(16, "rgba(34,211,238,0.92)", "rgba(6,182,212,0.38)"),
        "solar-eclipse": makeGlowStamp(16, "rgba(255,237,213,0.96)", "rgba(249,115,22,0.52)", true),
        "hallow-stained": makeGlowStamp(16, "rgba(254,243,199,0.96)", "rgba(236,72,153,0.48)", true)
      }
    };

    let w = 0, h = 0;
    const COUNT = 56;
    const particles = [];
    const TRAIL_MAX = 44;
    const trail = Array.from({ length: TRAIL_MAX }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 0.45, size: 10 }));
    let trailHead = 0;
    let lastTrailTs = 0;
    const shootingStars = [];
    let nextMeteorAt = 1.8;

    let mode = "snow";
    let trailOn = false;
    let enabledFlag = true;
    let running = false;
    let rafId = 0;
    let lastTs = 0;
    let clock = 0;
    let windTarget = 0;
    let windCurrent = 0;
    let mouseX = -9999;
    let mouseY = -9999;
    let lastMouseX = null;

    document.addEventListener("pointermove", (e) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
      if (!running) return;
      if (lastMouseX !== null) {
        const dx = e.clientX - lastMouseX;
        windTarget = Math.max(-75, Math.min(75, windTarget + dx * 0.45));
      }
      lastMouseX = e.clientX;
      if (trailOn) {
        const now = performance.now();
        if (now - lastTrailTs >= 18) {
          lastTrailTs = now;
          const tp = trail[trailHead];
          trailHead = (trailHead + 1) % TRAIL_MAX;
          tp.x = e.clientX + (Math.random() - 0.5) * 6;
          tp.y = e.clientY + (Math.random() - 0.5) * 6;
          tp.vx = (Math.random() - 0.5) * 28;
          tp.vy = -12 - Math.random() * 24;
          tp.maxLife = 0.36 + Math.random() * 0.24;
          tp.life = tp.maxLife;
          tp.size = 7 + Math.random() * 7;
        }
      }
    }, { passive: true });

    const resetParticle = (p, randomPos) => {
      const layer = p.layer;
      p.phase = Math.random() * Math.PI * 2;
      p.freq = 0.5 + Math.random() * 1.1;
      p.rot = Math.random() * Math.PI * 2;
      p.vrot = (Math.random() - 0.5) * 1.8;

      if (mode === "fireflies") {
        p.x = Math.random() * w;
        p.y = Math.random() * h;
        p.vx = (Math.random() - 0.5) * 22;
        p.vy = (Math.random() - 0.5) * 18;
        p.amp = 14 + Math.random() * 18;
        p.size = 8 + Math.random() * 10;
        p.stamp = STAMPS.fireflies[layer % STAMPS.fireflies.length];
      } else if (mode === "embers") {
        p.x = Math.random() * (w + 30) - 15;
        p.y = randomPos ? Math.random() * h : h + 12 + Math.random() * 50;
        p.vx = (Math.random() - 0.5) * 16;
        p.vy = -(28 + layer * 18 + Math.random() * 26);
        p.amp = 14 + Math.random() * 18;
        p.size = 5 + Math.random() * 9;
        p.stamp = STAMPS.embers[layer % STAMPS.embers.length];
      } else if (mode === "stars") {
        p.x = Math.random() * w;
        p.y = Math.random() * h * 0.85;
        p.vx = 0;
        p.vy = 0;
        p.amp = 0;
        p.size = 5 + Math.random() * 9;
        p.stamp = STAMPS.stars[layer % STAMPS.stars.length];
      } else if (mode === "sakura" || mode === "maple") {
        p.x = Math.random() * (w + 60) - 30;
        p.y = randomPos ? Math.random() * h : -22 - Math.random() * 44;
        p.vx = (mode === "maple" ? 12 : 10) + Math.random() * 14;
        p.vy = (mode === "maple" ? 20 : 18) + layer * 12 + Math.random() * 14;
        p.amp = 18 + Math.random() * 24;
        p.size = mode === "maple" ? (13 + Math.random() * 11) : (10 + Math.random() * 8);
        p.windFactor = 0.55 + layer * 0.4;
        const pool = mode === "maple" ? STAMPS.maple : STAMPS.sakura;
        p.stamp = pool[Math.floor(Math.random() * pool.length)];
      } else if (mode === "shimmer" || mode === "abyss") {
        p.x = Math.random() * w;
        p.y = randomPos ? Math.random() * h : h + 16 + Math.random() * 45;
        p.vx = (Math.random() - 0.5) * 10;
        p.vy = -(16 + layer * 10 + Math.random() * 16);
        p.amp = 12 + Math.random() * 16;
        p.size = layer === 2 && Math.random() > 0.5 ? 10 + Math.random() * 5 : 10 + Math.random() * 12;
        const pool = mode === "abyss" ? STAMPS.abyss : STAMPS.shimmer;
        p.stamp = pool[Math.floor(Math.random() * pool.length)];
      } else {
        // snow
        p.x = Math.random() * (w + 40) - 20;
        p.y = randomPos ? Math.random() * h : -14 - Math.random() * 40;
        const isCrystal = layer === 2 && Math.random() > 0.55;
        p.size = layer === 0 ? 4.5 + Math.random() * 2.5 : (layer === 1 ? 7.5 + Math.random() * 3.5 : (isCrystal ? 12 + Math.random() * 4 : 10 + Math.random() * 4.5));
        p.vy = layer === 0 ? 20 + Math.random() * 14 : (layer === 1 ? 32 + Math.random() * 20 : 46 + Math.random() * 24);
        p.vx = (layer === 0 ? 5 : (layer === 1 ? 9 : 14)) + Math.random() * 7;
        p.amp = layer === 0 ? 9 + Math.random() * 8 : (layer === 1 ? 16 + Math.random() * 12 : 24 + Math.random() * 16);
        p.windFactor = layer === 0 ? 0.35 : (layer === 1 ? 0.75 : 1.25);
        p.stamp = isCrystal ? STAMPS.snow[3] : STAMPS.snow[layer];
      }
    };

    const reseedAll = () => {
      if (!particles.length) {
        for (let i = 0; i < COUNT; i++) {
          const layer = i < 24 ? 0 : (i < 42 ? 1 : 2);
          particles.push({ layer });
        }
      }
      for (let i = 0; i < particles.length; i++) resetParticle(particles[i], true);
      shootingStars.length = 0;
      nextMeteorAt = clock + 1.2;
    };

    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w);
      canvas.height = Math.round(h);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (!particles.length) reseedAll();
    };

    const pauseRaf = () => {
      running = false;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    };

    const resumeRafIfNeeded = () => {
      // Zero GPU overhead while Terraria is focused (even if Compact HUD is pinned on top!)
      if (!enabledFlag || document.hidden || !document.hasFocus()) {
        pauseRaf();
        if (hudMode && !document.hasFocus()) ctx.clearRect(0, 0, w, h);
        return;
      }
      if (running) return;
      running = true;
      lastTs = 0;
      if (!rafId) rafId = requestAnimationFrame(tick);
    };

    const tick = (ts) => {
      if (!running || document.hidden) {
        pauseRaf();
        return;
      }
      const dt = lastTs ? Math.min((ts - lastTs) * 0.001, 0.05) : 0.007;
      lastTs = ts;
      clock += dt;

      windCurrent += (windTarget - windCurrent) * Math.min(1, dt * 6);
      windTarget *= Math.pow(0.18, dt);

      ctx.clearRect(0, 0, w, h);

      if (mode !== "off") {
        const activeCount = mode === "fireflies" ? 36 : (mode === "stars" ? 42 : COUNT);
        for (let i = 0; i < activeCount; i++) {
          const p = particles[i];
          if (mode === "fireflies") {
            p.x += (p.vx + Math.sin(clock * p.freq + p.phase) * p.amp) * dt;
            p.y += (p.vy + Math.cos(clock * p.freq * 0.8 + p.phase) * (p.amp * 0.7)) * dt;
            const dx = p.x - mouseX;
            const dy = p.y - mouseY;
            const distSq = dx * dx + dy * dy;
            if (distSq < 9000 && distSq > 4) {
              const push = (1 - Math.sqrt(distSq) / 95) * 90 * dt;
              p.x += (dx / Math.sqrt(distSq)) * push;
              p.y += (dy / Math.sqrt(distSq)) * push;
            }
            if (p.x < -20) p.x = w + 18;
            else if (p.x > w + 20) p.x = -18;
            if (p.y < -20) p.y = h + 18;
            else if (p.y > h + 20) p.y = -18;
            ctx.globalAlpha = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(clock * (1.8 + p.freq) + p.phase));
            const half = p.size * 0.5;
            ctx.drawImage(p.stamp, p.x - half, p.y - half, p.size, p.size);
          } else if (mode === "embers" || mode === "shimmer" || mode === "abyss") {
            p.y += p.vy * dt;
            p.x += (p.vx + windCurrent * 0.35 + Math.sin(clock * p.freq + p.phase) * p.amp) * dt;
            if (p.y < -24) resetParticle(p, false);
            else if (p.x > w + 24) p.x = -20;
            else if (p.x < -24) p.x = w + 20;
            const fadeTop = Math.min(1, p.y / (h * 0.32));
            ctx.globalAlpha = mode === "embers"
              ? fadeTop * (0.55 + 0.45 * Math.sin(clock * 6 + p.phase))
              : fadeTop * 0.82;
            const half = p.size * 0.5;
            ctx.drawImage(p.stamp, p.x - half, p.y - half, p.size, p.size);
          } else if (mode === "stars") {
            ctx.globalAlpha = 0.22 + 0.78 * (0.5 + 0.5 * Math.sin(clock * (1.4 + p.freq) + p.phase));
            const half = p.size * 0.5;
            ctx.drawImage(p.stamp, p.x - half, p.y - half, p.size, p.size);
          } else if (mode === "sakura" || mode === "maple") {
            p.y += p.vy * dt;
            p.x += (p.vx + windCurrent * (p.windFactor || 0.7) + Math.sin(clock * p.freq + p.phase) * p.amp) * dt;
            p.rot += p.vrot * dt;
            if (p.y > h + 24) resetParticle(p, false);
            else if (p.x > w + 34) p.x = -26;
            else if (p.x < -34) p.x = w + 26;
            const c = Math.cos(p.rot);
            const s = Math.sin(p.rot);
            ctx.globalAlpha = mode === "maple" ? 0.84 : 0.78;
            ctx.setTransform(c, s, -s, c, p.x, p.y);
            const half = p.size * 0.5;
            ctx.drawImage(p.stamp, -half, -half, p.size, p.size);
          } else {
            // snow
            p.y += p.vy * dt;
            p.x += (p.vx + windCurrent * (p.windFactor || 0.7) + Math.sin(clock * p.freq + p.phase) * p.amp) * dt;
            if (p.y > h - 8) resetParticle(p, false);
            else if (p.x > w + 24) p.x = -20;
            else if (p.x < -24) p.x = w + 20;
            ctx.globalAlpha = 1;
            const half = p.size * 0.5;
            ctx.drawImage(p.stamp, p.x - half, p.y - half, p.size, p.size);
          }
        }
        if (mode === "sakura" || mode === "maple") ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;

        // Periodic Terraria Falling Stars in "stars" mode!
        if (mode === "stars") {
          if (clock >= nextMeteorAt && shootingStars.length < 2) {
            nextMeteorAt = clock + 2.4 + Math.random() * 3.8;
            shootingStars.push({
              x: w * (0.25 + Math.random() * 0.7),
              y: -20,
              vx: -(360 + Math.random() * 220),
              vy: 240 + Math.random() * 140,
              life: 0,
              maxLife: 1.15 + Math.random() * 0.45
            });
          }
          for (let i = shootingStars.length - 1; i >= 0; i--) {
            const s = shootingStars[i];
            s.life += dt;
            s.x += s.vx * dt;
            s.y += s.vy * dt;
            if (s.life >= s.maxLife || s.y > h + 60 || s.x < -120) {
              shootingStars.splice(i, 1);
              continue;
            }
            const al = Math.sin((s.life / s.maxLife) * Math.PI);
            const tx = s.x - s.vx * 0.16;
            const ty = s.y - s.vy * 0.16;
            const grad = ctx.createLinearGradient(s.x, s.y, tx, ty);
            grad.addColorStop(0, `rgba(254,249,195,${al})`);
            grad.addColorStop(0.4, `rgba(125,211,252,${al * 0.65})`);
            grad.addColorStop(1, "rgba(125,211,252,0)");
            ctx.strokeStyle = grad;
            ctx.lineWidth = 2.4;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(s.x, s.y);
            ctx.lineTo(tx, ty);
            ctx.stroke();
            ctx.globalAlpha = al;
            ctx.drawImage(STAMPS.stars[0], s.x - 9, s.y - 9, 18, 18);
            ctx.globalAlpha = 1;
          }
        }
      }

      // Zero-allocation interactive cursor trail drawn on the same canvas
      if (trailOn) {
        const tStamp = STAMPS.trail[uiStyle] || STAMPS.trail["frost-glass"];
        for (let i = 0; i < TRAIL_MAX; i++) {
          const tp = trail[i];
          if (tp.life <= 0) continue;
          tp.life -= dt;
          if (tp.life <= 0) continue;
          tp.x += tp.vx * dt;
          tp.y += tp.vy * dt;
          const k = tp.life / tp.maxLife;
          const sz = tp.size * (0.4 + 0.6 * k);
          ctx.globalAlpha = k * 0.9;
          ctx.drawImage(tStamp, tp.x - sz * 0.5, tp.y - sz * 0.5, sz, sz);
        }
        if (mode === "sakura" || mode === "maple") ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
      }

      rafId = requestAnimationFrame(tick);
    };

    const start = () => {
      enabledFlag = true;
      resumeRafIfNeeded();
    };

    const stop = () => {
      enabledFlag = false;
      pauseRaf();
      ctx.clearRect(0, 0, w, h);
    };

    document.addEventListener("visibilitychange", resumeRafIfNeeded);
    window.addEventListener("focus", resumeRafIfNeeded, { passive: true });
    window.addEventListener("blur", () => {
      pauseRaf();
      if (hudMode) ctx.clearRect(0, 0, w, h);
    }, { passive: true });

    const makeFrostCorner = (w, h, side, seed) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d");
      if (!g) return "";

      // Seeded deterministic PRNG (mulberry32)
      let a = seed >>> 0;
      const rnd = () => {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };

      const isRight = side === "right";
      const ox = isRight ? w : 0;
      const oy = isRight ? 0 : h;

      // 1. Soft frosty corner haze
      const haze = g.createRadialGradient(ox, oy, 2, ox, oy, Math.max(w, h) * 0.88);
      haze.addColorStop(0, isRight ? "rgba(224, 240, 255, 0.28)" : "rgba(215, 234, 255, 0.2)");
      haze.addColorStop(0.32, isRight ? "rgba(205, 228, 255, 0.11)" : "rgba(200, 224, 255, 0.08)");
      haze.addColorStop(0.68, "rgba(190, 220, 255, 0.025)");
      haze.addColorStop(1, "rgba(190, 220, 255, 0)");
      g.fillStyle = haze;
      g.fillRect(0, 0, w, h);

      // Helper: draw crystalline dendritic ice needle with tiny frost branches
      const drawCrystal = (x0, y0, ang, len, alpha, lw, depth) => {
        const x1 = x0 + Math.cos(ang) * len;
        const y1 = y0 + Math.sin(ang) * len;
        const grad = g.createLinearGradient(x0, y0, x1, y1);
        grad.addColorStop(0, `rgba(242, 250, 255, ${alpha})`);
        grad.addColorStop(0.65, `rgba(216, 236, 255, ${alpha * 0.52})`);
        grad.addColorStop(1, "rgba(210, 232, 255, 0)");
        g.strokeStyle = grad;
        g.lineWidth = lw;
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();

        if (depth > 0 && len > 11) {
          const branches = 2 + (rnd() > 0.45 ? 1 : 0);
          for (let b = 0; b < branches; b++) {
            const frac = 0.22 + rnd() * 0.56;
            const bx = x0 + (x1 - x0) * frac;
            const by = y0 + (y1 - y0) * frac;
            const sign = (b % 2 === 0 ? 1 : -1) * (rnd() > 0.25 ? 1 : -1);
            const bang = ang + sign * (0.48 + rnd() * 0.42);
            drawCrystal(bx, by, bang, len * (0.34 + rnd() * 0.28), alpha * 0.72, lw * 0.72, depth - 1);
          }
        }
      };

      // 2. Branching frost needles along the corner & adjacent edges
      const needleCount = isRight ? 46 : 34;
      for (let i = 0; i < needleCount; i++) {
        let sx, sy, ang;
        const mode = rnd();
        if (mode < 0.52) {
          // Radiate from outer corner
          sx = ox + (isRight ? -rnd() * 26 : rnd() * 22);
          sy = oy + (isRight ? rnd() * 28 : -rnd() * 24);
          ang = isRight
            ? Math.PI * (0.58 + rnd() * 0.44)
            : -Math.PI * (0.04 + rnd() * 0.44);
        } else if (mode < 0.8) {
          // Along vertical side edge
          sx = isRight ? w - rnd() * 4 : rnd() * 4;
          sy = isRight ? rnd() * h * 0.92 : h - rnd() * h * 0.88;
          ang = isRight
            ? Math.PI * (0.72 + rnd() * 0.56)
            : (rnd() - 0.5) * Math.PI * 0.75;
        } else {
          // Along top (right corner) or bottom (left corner) edge
          sx = isRight ? w - rnd() * w * 0.78 : rnd() * w * 0.72;
          sy = isRight ? rnd() * 4 : h - rnd() * 4;
          ang = isRight
            ? Math.PI * (0.25 + rnd() * 0.55)
            : -Math.PI * (0.2 + rnd() * 0.55);
        }
        const len = (isRight ? 26 : 20) + rnd() * (isRight ? 76 : 56);
        const alpha = (isRight ? 0.18 : 0.14) + rnd() * (isRight ? 0.34 : 0.26);
        const lw = 0.45 + rnd() * 0.75;
        drawCrystal(sx, sy, ang, len, alpha, lw, rnd() > 0.35 ? 1 : 0);
      }

      // 3. Fine sparkling hoarfrost powder / rime dust
      const dustCount = isRight ? 520 : 340;
      for (let i = 0; i < dustCount; i++) {
        const u = Math.pow(rnd(), 1.9);
        const v = Math.pow(rnd(), 1.7);
        const px = isRight ? w - u * w * 0.96 : u * w * 0.94;
        const py = isRight ? v * h * 0.96 : h - v * h * 0.94;
        const dist = Math.hypot((px - ox) / w, (py - oy) / h);
        const fade = Math.max(0, 1 - dist * 1.12);
        if (fade <= 0.02) continue;
        const r = 0.45 + rnd() * 1.25;
        const al = fade * (0.14 + rnd() * 0.52);
        g.fillStyle = rnd() > 0.25 ? `rgba(244, 250, 255, ${al})` : `rgba(195, 225, 255, ${al})`;
        g.fillRect(px, py, r, r);
      }

      return `url("${c.toDataURL("image/png")}")`;
    };

    const makeFrostTopCrust = () => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 12" preserveAspectRatio="none"><defs><linearGradient id="ft" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.88"/><stop offset="48%" stop-color="#dcedff" stop-opacity="0.58"/><stop offset="82%" stop-color="#bfd9f8" stop-opacity="0.18"/><stop offset="100%" stop-color="#bfd9f8" stop-opacity="0"/></linearGradient></defs><path d="M10,0 L590,0 C584,4 570,6 552,4 C532,2 512,8 486,5 C460,2 436,9 406,5 C378,2 354,8 326,5 C296,2 272,9 242,5 C214,2 190,8 160,5 C132,2 106,9 78,5 C52,2 30,6 10,0 Z" fill="url(#ft)"/></svg>`;
      return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    };

    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--frost-right", makeFrostCorner(220, 150, "right", 14507));
    rootStyle.setProperty("--frost-left", makeFrostCorner(175, 125, "left", 98231));
    rootStyle.setProperty("--frost-top", makeFrostTopCrust());

    resize();
    window.addEventListener("resize", resize, { passive: true });
    return {
      setEnabled(on) { if (on) start(); else stop(); },
      setConfig(cfg) {
        const nextMode = (cfg && cfg.mode) || "snow";
        const modeChanged = nextMode !== mode;
        mode = nextMode;
        trailOn = !!(cfg && cfg.cursorTrail);
        if (modeChanged && w > 0) reseedAll();
        if (cfg && cfg.enabled) start(); else stop();
      },
      refresh: resumeRafIfNeeded,
      getCount: () => particles.length
    };
  }

  /* ==================== FRAMELESS DESKTOP WINDOW CONTROLS ==================== */
  let desktopControlsBound = false;
  function setupDesktopWindowControls() {
    if (desktopControlsBound) return;
    if (!(window.pywebview && window.pywebview.api && window.pywebview.api.close_window)) return;
    desktopControlsBound = true;
    document.body.classList.add("is-desktop");

    const btnMin = document.getElementById("btnWinMin");
    const btnMax = document.getElementById("btnWinMax");
    const btnClose = document.getElementById("btnWinClose");
    const header = document.getElementById("appHeader");
    const grip = document.getElementById("winResizeGrip");

    const syncMaxIcon = (maximized) => {
      if (!btnMax) return;
      btnMax.innerHTML = window.Icons.svg(maximized ? "winRestore" : "winMax");
      btnMax.title = maximized ? "Восстановить" : "Развернуть";
    };

    if (btnMin) btnMin.addEventListener("click", () => window.pywebview.api.minimize_window());
    if (btnMax) {
      btnMax.addEventListener("click", async () => {
        const ws = await window.pywebview.api.toggle_maximize();
        syncMaxIcon(!!(ws && ws.maximized));
      });
    }
    if (btnClose) btnClose.addEventListener("click", () => window.pywebview.api.close_window());

    const btnHud = document.getElementById("btnHudMode");
    if (btnHud) btnHud.addEventListener("click", () => toggleHudMode());

    if (window.pywebview.api.get_window_state) {
      window.pywebview.api.get_window_state().then(ws => {
        if (!ws) return;
        syncMaxIcon(!!ws.maximized);
        if (typeof ws.opacity === "number") windowOpacity = ws.opacity;
        if (typeof ws.onTop === "boolean") windowOnTop = ws.onTop;
        if (ws.compact) setHudMode(true);
      }).catch(() => {});
    }

    // Double-click empty top header bar to maximize/restore (standard Windows UX)
    if (header) {
      header.addEventListener("dblclick", async (e) => {
        if (!e.target.classList.contains("pywebview-drag-region")) return;
        const ws = await window.pywebview.api.toggle_maximize();
        syncMaxIcon(!!(ws && ws.maximized));
      });
    }

    // Bottom-right corner resize handle for frameless window
    if (grip) {
      let resizing = false;
      let startX = 0, startY = 0, startW = 0, startH = 0, resizeRaf = 0, nextW = 0, nextH = 0;
      grip.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        resizing = true;
        startX = e.screenX;
        startY = e.screenY;
        startW = window.outerWidth || window.innerWidth;
        startH = window.outerHeight || window.innerHeight;
        grip.setPointerCapture(e.pointerId);
      });
      grip.addEventListener("pointermove", (e) => {
        if (!resizing) return;
        nextW = Math.max(480, Math.round(startW + (e.screenX - startX)));
        nextH = Math.max(560, Math.round(startH + (e.screenY - startY)));
        if (!resizeRaf) {
          resizeRaf = requestAnimationFrame(() => {
            resizeRaf = 0;
            window.pywebview.api.resize_window(nextW, nextH);
          });
        }
      });
      const endResize = () => { resizing = false; };
      grip.addEventListener("pointerup", endResize);
      grip.addEventListener("pointercancel", endResize);
    }
  }

  /* ==================== 144HZ GPU SIDEBAR CONTROLLER ==================== */
  function setupSidebar144Hz() {
    const sb = document.getElementById("sidebar");
    const body = document.getElementById("appBody");
    const content = document.getElementById("mainContent");
    if (!sb || !body || !content) return;
    let leaveTimer = 0;

    const expand = () => {
      if (leaveTimer) { clearTimeout(leaveTimer); leaveTimer = 0; }
      if (!sb.classList.contains("is-expanded")) {
        sb.classList.add("is-expanded");
        body.classList.add("sidebar-expanded");
      }
    };
    const collapse = () => {
      if (leaveTimer) clearTimeout(leaveTimer);
      leaveTimer = setTimeout(() => {
        leaveTimer = 0;
        sb.classList.remove("is-expanded");
        body.classList.remove("sidebar-expanded");
      }, 36);
    };

    sb.addEventListener("pointerenter", expand);
    sb.addEventListener("pointerover", expand);
    sb.addEventListener("pointerleave", collapse);
    window.addEventListener("blur", () => {
      if (leaveTimer) { clearTimeout(leaveTimer); leaveTimer = 0; }
      sb.classList.remove("is-expanded");
      body.classList.remove("sidebar-expanded");
    });
  }

  /* ==================== BOOT ==================== */
  async function init() {
    hydrateIcons();
    document.documentElement.setAttribute("data-theme", "glass");
    try {
      applyUiStyle(localStorage.getItem("tc_ui_style") || "frost-glass", false);
      applyUiFont(localStorage.getItem("tc_ui_font") || "hubballi", false);
      applyUiFontScale(localStorage.getItem("tc_ui_font_scale") || "normal", false);
    } catch (_) {
      applyUiStyle("frost-glass", false);
      applyUiFont("hubballi", false);
      applyUiFontScale("normal", false);
    }
    setupDesktopWindowControls();
    window.addEventListener("pywebviewready", setupDesktopWindowControls);

    await fetchState();
    const stInit = getState();
    if (stInit.uiStyle) applyUiStyle(stInit.uiStyle);
    if (stInit.uiFont) applyUiFont(stInit.uiFont);
    if (stInit.uiFontScale) applyUiFontScale(stInit.uiFontScale);
    if (typeof stInit.windowOpacity === "number") {
      windowOpacity = stInit.windowOpacity;
    }
    updateChrome();

    if (window.ViewsModule.syncBuildStageToWorld) window.ViewsModule.syncBuildStageToWorld();
    window.WikiModule.renderShell();
    window.ViewsModule.renderAll();
    setupCommandPalette();
    setupSidebar144Hz();
    setupLiquidMotion();
    snowController = setupSnowfall();
    let savedBg = stInit.bgEffect || "";
    let savedTrail = typeof stInit.cursorTrail === "boolean" ? stInit.cursorTrail : false;
    let savedBurst = typeof stInit.clickBurst === "boolean" ? stInit.clickBurst : true;
    let savedEco = !!stInit.ecoMode;
    try {
      if (!savedBg) {
        const lsFx = localStorage.getItem("tc_bg_effect");
        if (lsFx) savedBg = lsFx;
        else savedBg = localStorage.getItem("tc_snow") === "0" ? "off" : "snow";
      }
      if (localStorage.getItem("tc_cursor_trail") === "1") savedTrail = true;
      if (localStorage.getItem("tc_click_burst") === "0") savedBurst = false;
      if (localStorage.getItem("tc_eco") === "1") savedEco = true;
    } catch (_) {}
    setEcoMode(savedEco);
    setClickBurst(savedBurst, false);
    setCursorTrail(savedTrail, false);
    setBgEffect(savedBg || "snow", false);
    startCoopSync();

    document.getElementById("brandLogo").addEventListener("click", () => switchTab("home"));
    document.querySelectorAll(".gnav-item").forEach(btn => {
      btn.addEventListener("click", () => {
        if (btn.dataset.tab === "misc" && activeTab === "misc" && window.ViewsModule.isMiscSubOpen && window.ViewsModule.isMiscSubOpen()) {
          window.ViewsModule.resetMiscHub();
          return;
        }
        switchTab(btn.dataset.tab);
      });
    });

    document.getElementById("mainContent").addEventListener("click", (e) => {
      const wikiBtn = e.target.closest("[data-open-wiki]");
      if (wikiBtn) {
        e.stopPropagation();
        window.WikiModule.openArticle(wikiBtn.dataset.openWiki, wikiBtn.dataset.wikiLang || null, {
          newTab: Boolean(e.ctrlKey || e.metaKey)
        });
      }
    });
    document.getElementById("mainContent").addEventListener("auxclick", (e) => {
      if (e.button !== 1) return;
      const wikiBtn = e.target.closest("[data-open-wiki]");
      if (wikiBtn) {
        e.preventDefault();
        e.stopPropagation();
        window.WikiModule.openArticle(wikiBtn.dataset.openWiki, wikiBtn.dataset.wikiLang || null, { newTab: true });
      }
    });

    document.getElementById("btnSettings").addEventListener("click", () => showSettingsModal());
    document.getElementById("modalClose").addEventListener("click", closeModal);
    document.getElementById("modalBackdrop").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeModal(); });
    setTimeout(() => checkAppUpdate(false), 3200);

    // Layout-Independent Navigation & Global Shortcuts (uses physical e.code — works on RU / EN / any layout!)
    const navigateBack = () => {
      const modal = document.getElementById("modalBackdrop");
      if (modal && modal.classList.contains("open")) { closeModal(); return true; }
      const cmd = document.getElementById("cmdBackdrop");
      if (cmd && cmd.classList.contains("open")) { cmd.classList.remove("open"); return true; }
      if (activeTab === "settings" && activeSettingsSubTab) {
        activeSettingsSubTab = null;
        renderSettingsView();
        return true;
      }
      if (activeTab === "wiki" && window.WikiModule && window.WikiModule.goBack && window.WikiModule.goBack()) {
        return true;
      }
      if (activeTab === "misc" && window.ViewsModule && window.ViewsModule.isMiscSubOpen && window.ViewsModule.isMiscSubOpen()) {
        window.ViewsModule.resetMiscHub();
        return true;
      }
      if (navIdx > 0) {
        navIdx--;
        switchTab(navHistory[navIdx], { pushHistory: false });
        return true;
      }
      return false;
    };

    const navigateForward = () => {
      if (activeTab === "wiki" && window.WikiModule && window.WikiModule.goForward && window.WikiModule.goForward()) {
        return true;
      }
      if (navIdx < navHistory.length - 1) {
        navIdx++;
        switchTab(navHistory[navIdx], { pushHistory: false });
        return true;
      }
      return false;
    };

    // Prevent WebView2 default browser history jump on MOUSE4 / MOUSE5 and route to app navigation
    window.addEventListener("mousedown", (e) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
      }
    }, true);
    window.addEventListener("mouseup", (e) => {
      if (e.button === 3) {
        e.preventDefault();
        navigateBack();
      } else if (e.button === 4) {
        e.preventDefault();
        navigateForward();
      }
    }, true);

    document.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : "";
      const isEditing = tag === "input" || tag === "textarea" || tag === "select" || (e.target && e.target.isContentEditable);
      const code = e.code || "";
      const keyLow = (e.key || "").toLowerCase();

      // Layout-independent Ctrl + , (RU 'Б' / EN ',') -> Toggle Settings Hub
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (code === "Comma" || keyLow === "," || keyLow === "б")) {
        e.preventDefault();
        showSettingsModal();
        return;
      }

      // Layout-independent Ctrl + F (RU 'А' / EN 'F') -> Focus search input on active tab
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (code === "KeyF" || keyLow === "f" || keyLow === "а")) {
        const searchMap = {
          wiki: "#wikiSearchInput",
          inventory: "#invSearchInput",
          achievements: "#achSearchInp",
          crafts: "#craftSearchInput",
          npcs: "#npcSearchInput",
          guides: "#potionSearchInput",
          misc: "#miscItemSearch"
        };
        const sel = searchMap[activeTab];
        const inp = sel ? document.querySelector(sel) : null;
        if (inp) {
          e.preventDefault();
          inp.focus();
          inp.select();
          return;
        }
      }

      if (code === "Escape" || e.key === "Escape") {
        const modal = document.getElementById("modalBackdrop");
        if (modal && modal.classList.contains("open")) {
          e.preventDefault();
          closeModal();
          return;
        }
        const cmd = document.getElementById("cmdBackdrop");
        if (cmd && cmd.classList.contains("open")) {
          e.preventDefault();
          cmd.classList.remove("open");
          return;
        }
        if (activeTab === "settings") {
          e.preventDefault();
          if (activeSettingsSubTab) {
            activeSettingsSubTab = null;
            renderSettingsView();
          } else {
            navigateBack();
          }
          return;
        }
      }

      if (e.altKey && (code === "ArrowLeft" || e.key === "ArrowLeft")) {
        e.preventDefault();
        navigateBack();
        return;
      }
      if (e.altKey && (code === "ArrowRight" || e.key === "ArrowRight")) {
        e.preventDefault();
        navigateForward();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const digitMatch = /^(?:Digit|Numpad)([0-9])$/.exec(code) || /^([0-9])$/.exec(e.key || "");
        if (digitMatch) {
          const dNum = parseInt(digitMatch[1], 10);
          const idx = dNum === 0 ? 9 : dNum - 1;
          if (TAB_ORDER[idx]) {
            e.preventDefault();
            const modal = document.getElementById("modalBackdrop");
            if (modal && modal.classList.contains("open")) closeModal();
            const cmd = document.getElementById("cmdBackdrop");
            if (cmd && cmd.classList.contains("open")) cmd.classList.remove("open");
            if (hudMode) toggleHudMode();
            switchTab(TAB_ORDER[idx]);
            return;
          }
        }
      }
      if ((code === "Home" || e.key === "Home") && !isEditing && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        const modal = document.getElementById("modalBackdrop");
        if (modal && modal.classList.contains("open")) closeModal();
        const cmd = document.getElementById("cmdBackdrop");
        if (cmd && cmd.classList.contains("open")) cmd.classList.remove("open");
        switchTab("home");
      }
    });
  }

  document.addEventListener("DOMContentLoaded", init);

  let latestUpdateInfo = null;

  async function checkAppUpdate(manual = false) {
    try {
      const resp = await fetch(`/api/app/check-update?force=${manual ? 1 : 0}`);
      if (!resp.ok) return;
      const data = await resp.json();
      latestUpdateInfo = data;
      const mount = document.getElementById("updateBadgeMount");
      if (mount) {
        if (data.hasUpdate) {
          mount.innerHTML = `<button type="button" class="update-badge-btn" id="btnHeaderUpdate" title="Доступна новая версия Terraria Companion">🚀 ${esc(data.latestTag || data.latestVersion)}</button>`;
          const b = mount.querySelector("#btnHeaderUpdate");
          if (b) b.addEventListener("click", () => showUpdateModal(data));
        } else {
          mount.innerHTML = "";
        }
      }
      if (manual) {
        if (data.hasUpdate) {
          showUpdateModal(data);
        } else if (data.offline) {
          toast("Не удалось связаться с GitHub (проверь интернет)");
        } else {
          toast(`У тебя самая свежая версия (v${data.currentVersion}-rust)!`);
        }
      }
    } catch (_) {
      if (manual) toast("Ошибка проверки обновлений");
    }
  }

  function showUpdateModal(info) {
    if (!info) return;
    openModal(`Доступно обновление ${info.latestTag || info.latestVersion}`, `
      <div class="save-world-item linked" style="margin-bottom:12px;">
        <div>
          <strong style="color:#34d399;font-size:15px;">${esc(info.releaseName || info.latestTag)}</strong>
          <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">Текущая версия: v${esc(info.currentVersion)} → Новая: ${esc(info.latestTag || info.latestVersion)}</div>
        </div>
        <button class="btn btn-sm btn-primary" id="btnDownloadUpdateNow">⬇ Скачать</button>
      </div>
      ${info.notes ? `<div class="card" style="max-height:240px;overflow:auto;white-space:pre-wrap;font-size:12.5px;color:var(--text);line-height:1.45;">${esc(info.notes)}</div>` : ""}
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button class="btn btn-sm" id="btnOpenUpdateGitHub">Открыть страницу релиза</button>
      </div>
    `);
    const dl = document.getElementById("btnDownloadUpdateNow");
    if (dl) dl.addEventListener("click", () => openExternal(info.downloadUrl || info.htmlUrl));
    const gh = document.getElementById("btnOpenUpdateGitHub");
    if (gh) gh.addEventListener("click", () => openExternal(info.htmlUrl));
  }

  async function applyExternalState(nextState) {
    if (!nextState) return;
    state = nextState;
    await refreshAfterSaveChange({ playerChanged: true });
  }

  return {
    getState,
    applyExternalState,
    getLang,
    getActiveWorld,
    getAutoCraftMatches,
    getOwnedSummary,
    getOwnedInfo,
    getOwnedCount,
    getProgressionInfo,
    isItemEquipped,
    getActiveSession,
    getLiveServerStatus,
    switchToDetectedWorld,
    showDetectedWorldsModal,
    refreshOwnedSummary,
    getFarmGoals,
    hasFarmGoal,
    toggleFarmGoal,
    addFarmGoalsBulk,
    updateFarmGoalTarget,
    removeFarmGoal,
    applyAmbientTheme,
    setWindowOpacity,
    getWindowOpacity,
    isHudMode,
    setHudMode,
    toggleHudMode,
    syncHudNow,
    getWindowOnTop,
    setWindowOnTopState,
    selectWorld,
    forceSyncWorldAndPlayer,
    getTeamTasks,
    addTeamTask,
    toggleTeamTask,
    claimTeamTask,
    removeTeamTask,
    toggleHardmodeCheck,
    startTimer,
    stopTimer,
    getActiveTimers,
    createSaveBackup,
    openBackupsFolder,
    saveStatePatch,
    switchTab,
    cycleDifficulty,
    toggleEvil,
    toggleBoss,
    toggleEvent,
    toggleCraftNodes,
    clearCraftNodes,
    openExternal,
    showSyncHubModal,
    showCoopModal,
    showSettingsModal,
    syncLinkedWorldNow,
    syncLinkedPlayerNow,
    toast
  };
})();
