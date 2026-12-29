window.ViewsModule = (() => {
  let bossFilter = "all";
  let selectedBossId = null;
  let activeCraftId = "zenith";
  let craftSubTab = "trees";
  let craftOnlyMissing = false;
  let craftSearchQuery = "";
  let craftSearchResults = [];
  let craftSearchTimer = null;
  let craftSearchAbort = null;
  let craftRecipeLoading = false;
  let craftRecipeError = "";
  let craftRecipeData = null;
  let activeBuildMode = "builds";
  let activeBuildClass = "melee";
  let userPickedBuildClass = false;
  let activeBuildStage = "pre_boss";
  let buildStageSource = "auto"; // "auto" | "world" | "player"
  let lastBuildTrackPct = 0;
  let activeNpcSubTab = "pylons";
  let npcSearchQuery = "";
  let calcBiome = "underground";
  let calcNpcs = ["goblin_tinkerer", "mechanic", ""];
  let activeGuideSubTab = "potions";
  let potionFilter = "all";
  let potionSearch = "";
  let invSearchQuery = "";
  let invIncludeAllChests = false;
  let invSearchTimer = null;
  let teamTaskFilter = "active";
  let teamTaskPriority = "normal";
  let defCalc = {
    defense: 48,
    maxHp: null,
    diff: null,
    incoming: 140,
    presetId: "destroyer_head",
    buffs: {
      ironskin: true,
      bast: false,
      food: true,
      wormScarf: false,
      endurance: false,
      frozenShell: false,
      lifeforce: false
    }
  };
  let reforgeCat = "melee";
  let reforgeBaseGold = 10;
  let reforgeHappy = true;
  let reforgeDiscountCard = false;
  let activeMiscSubTab = null;
  let miscPlrData = null;
  let miscPlrLoading = false;
  let miscSlotFilter = "all";
  let miscSearchQuery = "";
  let miscSearchItems = [];
  let miscSearchTimer = 0;
  let miscGiveStack = 1;
  let miscGivePrefix = 0;
  let miscBusy = false;
  let miscRouletteResult = null;
  let miscLotteryNames = "Игрок 1, Игрок 2, Игрок 3";
  let miscLotteryWinner = null;

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  const BOSS_PREP_MAP = {
    king_slime: { hp: 200, summon: "Корона слизня" },
    eye_of_cthulhu: { hp: 240, summon: "Подозрительно выглядящий глаз" },
    eater_of_worlds: { hp: 300, summon: "Корм для червей" },
    brain_of_cthulhu: { hp: 300, summon: "Кровавый позвоночник" },
    queen_bee: { hp: 340, summon: "Мерзкая масса" },
    skeletron: { hp: 360, summon: null },
    deerclops: { hp: 360, summon: "Оленья вещь" },
    wall_of_flesh: { hp: 400, summon: "Кукла вуду гида" },
    queen_slime: { hp: 400, summon: "Желатиновый кристалл" },
    the_twins: { hp: 400, summon: "Механический глаз" },
    the_destroyer: { hp: 400, summon: "Механический червь" },
    skeletron_prime: { hp: 400, summon: "Механический череп" },
    plantera: { hp: 500, summon: null },
    golem: { hp: 500, summon: "Батарейка ящщеров" },
    duke_fishron: { hp: 500, summon: "Трюфельный червь" },
    empress_of_light: { hp: 500, summon: "Призматическая златоглазка" },
    lunatic_cultist: { hp: 500, summon: null },
    moon_lord: { hp: 500, summon: "Небесная печать" }
  };

  const CORE_BOSS_POTIONS = [
    { name: "Железная кожа", wiki: "Зелье железной кожи" },
    { name: "Регенерация", wiki: "Зелье регенерации" },
    { name: "Стремительность", wiki: "Зелье стремительности" },
    { name: "Выносливость", wiki: "Зелье выносливости" },
    { name: "Ярость / Гнев", wiki: "Зелье ярости", alt: "Зелье гнева" },
    { name: "Жизненная сила", wiki: "Зелье жизненной силы" }
  ];

  const BUFF_TIMER_PRESETS = [
    { id: "buff_4m", label: "Боевые баффы (4 мин)", shortLabel: "Баффы 4м", seconds: 240, hint: "Ярость, Гнев, Выносливость, Маг. сила", wiki: "Зелье ярости" },
    { id: "buff_8m", label: "Основные зелья (8 мин)", shortLabel: "Зелья 8м", seconds: 480, hint: "Железная кожа, Регенерация, Стремительность", wiki: "Зелье железной кожи" },
    { id: "cycle_night", label: "Ночь до рассвета (9 мин)", shortLabel: "Ночь", seconds: 540, hint: "Бой с ночными боссами (19:30 → 04:30)", wiki: "Механический глаз" },
    { id: "cycle_day", label: "Игровой день (15 мин)", shortLabel: "День", seconds: 900, hint: "От рассвета до заката (04:30 → 19:30)", wiki: "Солнечные часы" }
  ];

  function cleanWikiName(label) {
    return label
      .replace(/\s*\([^)]*\)/g, "")
      .split("→")[0]
      .split("+")[0]
      .split("/")[0]
      .trim();
  }

  function getMergedCraftMap() {
    const world = window.App.getActiveWorld();
    const autoMatches = window.App.getAutoCraftMatches() || {};
    const merged = { ...(world.collectedCraftItems || {}) };
    for (const nid of Object.keys(autoMatches)) merged[nid] = true;
    return { merged, autoMatches };
  }

  function detectStageFromWorld(sourceOverride = null) {
    if (window.App && window.App.getProgressionInfo) {
      return window.App.getProgressionInfo({ source: sourceOverride || buildStageSource }).stageId;
    }
    const world = window.App.getActiveWorld();
    const d = new Set(world.defeatedBosses || []);
    if (d.has("moon_lord")) return "endgame";
    if (d.has("lunatic_cultist")) return "pre_moonlord";
    if (d.has("golem")) return "pre_cultist";
    if (d.has("plantera")) return "pre_golem";
    if (d.has("the_twins") && d.has("the_destroyer") && d.has("skeletron_prime")) return "pre_plantera";
    if (d.has("wall_of_flesh")) return "early_hm";
    if (d.has("skeletron")) return "pre_wof";
    if (d.has("eater_of_worlds") || d.has("brain_of_cthulhu")) return "pre_skeletron";
    return "pre_boss";
  }

  /* =========================================================
     0. HOME DASHBOARD VIEW (EXACT FIGMA LIQUID GLASS LAYOUT)
     ========================================================= */
  function renderHome() {
    const el = document.getElementById("view-home");
    if (!el) return;
    const s = window.App.getState();
    const world = window.App.getActiveWorld();
    const defeated = new Set(world.defeatedBosses || []);
    const diff = world.difficulty || "expert";
    const evil = world.evil || "corruption";
    const diffLabels = { classic: "Классика", expert: "Эксперт", master: "Мастер" };
    const evilLabels = { corruption: "Искажение", crimson: "Багрянец" };
    const bosses = window.TERRARIA_BOSSES;
    const doneCount = bosses.filter(b => defeated.has(b.id)).length;
    const pct = Math.round((doneCount / bosses.length) * 100);
    const nextBoss = bosses.find(b => !defeated.has(b.id) && (b.evil === "both" || b.evil === evil));
    const meta = world.gameMeta;
    const pMeta = s.playerMeta;
    const { merged, autoMatches } = getMergedCraftMap();

    // Picked crafts (show top 2 active/incomplete crafts cleanly inside Figma card)
    const pickedCrafts = window.TERRARIA_CRAFTS.slice(0, 2).map(c => ({
      craft: c,
      stats: computeCraftProgress(c, merged)
    }));

    const pUp = (pMeta && pMeta.upgrades) || {};
    const shimmerKeys = ["usedAegisCrystal", "usedArcaneCrystal", "usedAegisFruit", "usedAmbrosia", "usedGummyWorm", "usedGalaxyPearl"];
    const shimmerDone = shimmerKeys.filter(k => pUp[k]).length;
    const sess = window.App.getActiveSession ? window.App.getActiveSession() : { terrariaRunning: false, active: null };
    const detAct = sess && sess.active;
    const curWid = (meta && meta.worldId) || world.detectedWorldId || null;
    const detDiffers = !!(detAct && detAct.worldName && (
      (curWid && detAct.worldId && curWid !== detAct.worldId) ||
      (!curWid && (world.name || "").toLowerCase() !== detAct.worldName.toLowerCase())
    ));
    const isRemoteWorld = !world.linkedSavePath && !!(world.isRemoteCoop || (detAct && detAct.isRemoteCoop && !detDiffers));
    const syncBtnLabel = world.linkedSavePath
      ? "Синхронизирован"
      : (isRemoteWorld
          ? (s.linkedPlayerPath && pMeta && pMeta.name ? `Персонаж: ${pMeta.name}` : "Подключить .plr")
          : "Подключить");

    el.innerHTML = `
      <div class="home-stack">
        <!-- 1. Top Full-Width World Banner -->
        <section class="glass-card world-banner-card">
          <div class="world-banner-top">
            <div class="world-title-group">
              <h1 class="world-title-text">${esc(world.name)}</h1>
              <button class="world-badge-pill diff-${diff}" id="homePillDiff" title="Нажмите, чтобы сменить сложность">${diffLabels[diff]}</button>
              <button class="world-badge-pill evil-${evil}" id="homePillEvil" title="Нажмите, чтобы сменить Зло мира">${evilLabels[evil]}</button>
              ${meta ? `<span class="tag">${meta.hardMode ? "Хардмод" : "Дохардмод"}</span>` : ""}
              ${isRemoteWorld ? `<span class="tag tag-purple" title="Файл .wld лежит на ПК у хоста — боссы синхронизируются через «Кооператив», а инвентарь из .plr">Мир друга (Steam)</span>` : ""}
            </div>
            <div class="world-banner-actions">
              <button class="btn btn-connect" id="dashBtnSync">${esc(syncBtnLabel)}</button>
              <button class="btn" id="dashBtnBackup" title="Сделать бэкап .wld и .plr">${window.Icons.svg("save")} Бэкап</button>
              <button class="btn ${isRemoteWorld ? "btn-primary" : ""}" id="dashBtnCoop" title="${isRemoteWorld ? "Получить боссов и прогресс мира друга (код TC1 или LAN)" : "Кооператив (Steam / LAN)"}">Кооператив</button>
            </div>
          </div>

          <div class="world-banner-meta">
            <span>Прогресс боссов: <strong class="num" style="color:#fff;">${doneCount} / ${bosses.length} (${pct}%)</strong>${meta && meta.ores && meta.ores.length ? ` • Руды: ${esc(meta.ores.join(", "))}` : ""}</span>
            <span style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;">
              ${isRemoteWorld
                ? (sess.terrariaRunning
                    ? `<span style="color:var(--accent-bright);">● В игре (мир друга): «${esc(detAct ? detAct.worldName : world.name)}» • боссы через «Кооператив»</span>`
                    : `<span>Мир друга (Steam) • инвентарь из .plr, боссы через «Кооператив»</span>`)
                : (sess.terrariaRunning
                    ? `<span style="color:var(--accent-bright);">● Terraria запущена${detAct ? ` • «${esc(detAct.worldName)}»` : ""}</span>`
                    : (world.linkedSavePath
                        ? `<span style="color:var(--accent-bright);">● Автосинк .wld активен</span>`
                        : (detAct ? `<span>Последний мир: «${esc(detAct.worldName)}»</span>` : `<span>Нажмите «Подключить», чтобы привязать .wld файл</span>`)))}
              ${detDiffers ? `<button type="button" class="btn btn-sm btn-primary" id="dashSwitchDetectedBtn" style="padding:2px 9px;font-size:11.5px;">Перейти в «${esc(detAct.worldName)}»</button>` : ""}
            </span>
          </div>
          <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
        </section>

        ${window.SmartSuite && window.SmartSuite.renderHomeDayStripHtml ? window.SmartSuite.renderHomeDayStripHtml(world) : ""}

        <!-- 2. Middle 2-Column Row: Current Target & My Character -->
        <div class="home-two-col">
          <!-- Current Target -->
          <section class="glass-card home-panel">
            <div class="home-panel-head">
              <h2 class="home-panel-title">Текущая цель</h2>
              ${nextBoss ? `<button class="btn btn-sm btn-wiki" data-open-wiki="${esc(nextBoss.wiki)}">${window.Icons.svg("book")} Вики</button>` : ""}
            </div>

            <div class="home-panel-body">
              ${nextBoss ? `
                <div style="display:flex;align-items:center;gap:14px;">
                  <div class="sprite-slot lg">${window.Icons.bossSprite(nextBoss.id, 38, nextBoss.name)}</div>
                  <div style="min-width:0;flex:1;">
                    <div style="font-size:20px;color:#fff;line-height:1.15;">${esc(nextBoss.name)}</div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:5px;">
                      <span class="tag tag-hp num">${esc(nextBoss.hp[diff])} HP</span>
                      <span class="tag">${esc(nextBoss.stageLabel)}</span>
                    </div>
                  </div>
                </div>
                <div style="font-size:13px;color:var(--text-dim);">
                  <strong style="color:#fff;">Призыв:</strong> ${esc(nextBoss.summon)}
                </div>
              ` : `
                <div style="display:flex;align-items:center;gap:14px;">
                  <div class="sprite-slot lg">${window.Icons.sprite("Zenith.png", 36, "Победа")}</div>
                  <div>
                    <div style="font-size:18px;color:var(--gold);">Все боссы побеждены!</div>
                    <div style="font-size:13px;color:var(--text-dim);">Можно дособрать Зенит и финальные сборки.</div>
                  </div>
                </div>
              `}
            </div>

            <div class="home-panel-foot end">
              <button class="btn" id="dashBuildForStage">${window.Icons.svg("shield")} Сборка</button>
              <button class="glass-circle-btn sm ${!nextBoss ? "done" : ""}" id="dashBeatNextBoss" title="${nextBoss ? "Отметить босса побеждённым" : "Все боссы побеждены"}">
                ${window.Icons.svg("check")}
              </button>
            </div>
          </section>

          <!-- My Character -->
          <section class="glass-card home-panel">
            <div class="home-panel-head">
              <h2 class="home-panel-title">Мой персонаж:</h2>
              <button class="btn btn-sm" id="dashPlrConfig">${window.Icons.svg("link")} ${pMeta ? "Сменить" : "Привязать"}</button>
            </div>

            <div class="home-panel-body">
              ${pMeta ? (() => {
                const hp = pMeta.statLifeMax || 100;
                const redPct = Math.min(80, Math.round((Math.min(hp, 400) / 500) * 100));
                const goldPct = hp > 400 ? Math.min(20, Math.round(((hp - 400) / 500) * 100)) : 0;
                const lifeCrystals = Math.max(0, Math.min(15, Math.floor((Math.min(hp, 400) - 100) / 20)));
                const lifeFruits = hp > 400 ? Math.max(0, Math.min(20, Math.floor((hp - 400) / 5))) : 0;
                const anglerQ = pMeta.anglerQuests || 0;
                const anglerPct = Math.min(100, Math.round((anglerQ / 30) * 100));
                const pUp = pMeta.upgrades || {};
                const shimmerList = [
                  { k: "usedAegisCrystal", label: "Живой кристалл", wiki: "Живой кристалл", bonus: "+20% реген HP" },
                  { k: "usedArcaneCrystal", label: "Тайный кристалл", wiki: "Тайный кристалл", bonus: "+20% реген маны" },
                  { k: "usedAegisFruit", label: "Эгида", wiki: "Эгида", bonus: "+4 защиты" },
                  { k: "usedAmbrosia", label: "Амброзия", wiki: "Амброзия", bonus: "+5% копка/стройка" },
                  { k: "usedGummyWorm", label: "Липкий червь", wiki: "Липкий червь", bonus: "+3 рыбалка" },
                  { k: "usedGalaxyPearl", label: "Жемчужина галактики", wiki: "Жемчужина галактики", bonus: "+0.03 удача" }
                ];
                return `
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                    <div>
                      <div style="font-size:20px;color:#fff;">${esc(pMeta.name)}</div>
                      <div style="font-size:12.5px;color:var(--text-dim);">${esc(pMeta.difficultyLabel)} • вещей: ${pMeta.totalUniqueItems} • для крафтов: ${Object.keys(autoMatches).length}</div>
                    </div>
                    <div style="display:flex;gap:6px;">
                      <span class="tag tag-hp num">${hp} HP</span>
                      <span class="tag tag-blue num">${pMeta.statManaMax} MP</span>
                    </div>
                  </div>

                  <div class="char-bars-wrap">
                    <div class="char-meter">
                      <div class="char-meter-head">
                        <span>Здоровье (${hp >= 400 ? `Фрукты жизни: ${lifeFruits}/20` : `Кристаллы жизни: ${lifeCrystals}/15`})</span>
                        <strong class="num">${hp} / 500</strong>
                      </div>
                      <div class="char-hp-track" title="Максимум 500 HP (400 Кристаллы + 100 Фрукты жизни)">
                        <div class="char-hp-red" style="width:${redPct}%"></div>
                        ${goldPct > 0 ? `<div class="char-hp-gold" style="width:${goldPct}%"></div>` : ""}
                      </div>
                    </div>

                    <div class="char-meter">
                      <div class="char-meter-head">
                        <span>Рыбак ${anglerQ >= 30 ? "(Золотая удочка ✓)" : "до Золотой удочки"}</span>
                        <strong class="num">${anglerQ} / 30</strong>
                      </div>
                      <div class="char-angler-track">
                        <div class="char-angler-fill" style="width:${anglerPct}%"></div>
                      </div>
                    </div>
                  </div>

                  <div class="char-shimmer-row">
                    <div class="char-shimmer-head">
                      <span>Перманентные бонусы Мерцания</span>
                      <span class="tag tag-purple num" style="font-size:10.5px;padding:1px 7px;">${shimmerDone}/6</span>
                    </div>
                    <div class="char-shimmer-grid">
                      ${shimmerList.map(sh => {
                        const got = !!pUp[sh.k];
                        return `
                          <button type="button" class="char-shimmer-chip ${got ? "is-got" : ""}" data-open-wiki="${esc(sh.wiki)}" title="${esc(sh.label)} — ${esc(sh.bonus)} (${got ? "получено" : "не получено"})">
                            <span class="char-shimmer-ico">${window.Icons.titleSprite(sh.wiki, 20, true)}</span>
                            <span class="char-shimmer-dot">${got ? "✓" : "·"}</span>
                          </button>
                        `;
                      }).join("")}
                    </div>
                  </div>
                `;
              })() : `
                <div style="font-size:13.5px;color:var(--text-dim);">
                  Привяжите файл персонажа <code>.plr</code> — работает даже в Steam на чужом сервере! Предметы из инвентаря, копилки и сумки пустоты отметятся в крафтах сами.
                </div>
              `}
            </div>

            <div class="home-panel-foot">
              <button class="btn" id="dashPlrPick">${window.Icons.svg("plus")} ${pMeta ? "Инвентарь" : "Выбрать"}</button>
              <button class="glass-circle-btn sm ${pMeta ? "done" : ""}" id="dashPlrRefresh" title="${pMeta ? "Обновить .plr сейчас" : "Привязать персонажа"}">
                ${window.Icons.svg("check")}
              </button>
            </div>
          </section>
        </div>

        <!-- 3. Bottom 2-Column Row: Picked Crafts & World Notes -->
        <div class="home-two-col">
          <!-- Picked Crafts -->
          <section class="glass-card home-panel compact">
            <div class="home-panel-head">
              <h2 class="home-panel-title">Выбранные крафты:</h2>
              <button class="btn btn-sm" data-nav-go="crafts">${window.Icons.svg("list")} Все крафты</button>
            </div>

            <div class="home-panel-body" style="justify-content:flex-start;">
              ${pickedCrafts.map(({ craft, stats }) => `
                <div class="picked-craft-row" data-dash-craft="${craft.id}">
                  <div class="sprite-slot">${window.Icons.craftSprite(craft.id, 28, craft.name)}</div>
                  <div style="flex:1;min-width:0;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                      <span style="font-size:16px;color:#fff;">${esc(craft.name)}</span>
                      <span class="num" style="font-size:12.5px;color:var(--text-dim);">${stats.done}/${stats.total} (${stats.pct}%)</span>
                    </div>
                    <div class="craft-glass-bar"><div class="craft-glass-fill" style="width:${stats.pct}%"></div></div>
                  </div>
                </div>
              `).join("")}
            </div>
          </section>

          <!-- World Notes -->
          <section class="glass-card home-panel compact">
            <div class="home-panel-head">
              <h2 class="home-panel-title">Заметки мира:</h2>
              <button class="btn btn-sm" id="dashSaveNotes">${window.Icons.svg("save")} Сохранить</button>
            </div>

            <textarea id="dashNotesArea" class="notes-glass-area" placeholder="Координаты Эфира, Храма джунглей, бутонов Плантеры или заметки для друзей...">${esc(world.notes || "")}</textarea>
          </section>
        </div>

        <!-- 4. Team Tasks Board ("Доска задач команды") -->
        ${(() => {
          const allTasks = Array.isArray(world.teamTasks) ? world.teamTasks : [];
          const activeCnt = allTasks.filter(t => !t.done).length;
          const doneCnt = allTasks.length - activeCnt;
          const shownTasks = allTasks.filter(t => {
            if (teamTaskFilter === "active") return !t.done;
            if (teamTaskFilter === "done") return t.done;
            return true;
          });
          const defaultWho = (pMeta && pMeta.name) ? pMeta.name : "";
          return `
            <section class="glass-card home-panel team-tasks-panel">
              <div class="home-panel-head" style="flex-wrap:wrap;gap:10px;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <h2 class="home-panel-title">Задачи команды</h2>
                  <div class="team-filter-pills">
                    <button type="button" class="chip ${teamTaskFilter === "active" ? "active" : ""}" data-task-filter="active">Активные (${activeCnt})</button>
                    <button type="button" class="chip ${teamTaskFilter === "all" ? "active" : ""}" data-task-filter="all">Все (${allTasks.length})</button>
                    <button type="button" class="chip ${teamTaskFilter === "done" ? "active" : ""}" data-task-filter="done">Готово (${doneCnt})</button>
                  </div>
                </div>
                <div class="team-task-add-row">
                  <input id="dashTaskTitle" class="form-input team-task-inp" placeholder="Задача (например: Достроить арену на Плантеру)" />
                  <input id="dashTaskWho" class="form-input team-task-who" placeholder="${esc(defaultWho || "Кто делает")}" value="${esc(defaultWho)}" title="Кто берёт задачу" />
                  <button type="button" class="btn btn-sm ${teamTaskPriority === "high" ? "btn-priority-on" : ""}" id="dashTaskPrio" title="Отметить как важную задачу">!</button>
                  <button type="button" class="btn btn-sm btn-primary" id="dashAddTaskBtn">${window.Icons.svg("plus")} Добавить</button>
                </div>
              </div>

              ${shownTasks.length ? `
                <div class="team-tasks-list">
                  ${shownTasks.map(t => `
                    <div class="team-task-row ${t.done ? "is-done" : ""} ${t.priority === "high" ? "is-high" : ""}">
                      <button type="button" class="team-task-check ${t.done ? "checked" : ""}" data-toggle-task="${esc(t.id)}" title="${t.done ? "Вернуть в активные" : "Отметить выполненной"}">
                        ${t.done ? window.Icons.svg("check") : ""}
                      </button>
                      <span class="team-task-title">${esc(t.title)}</span>
                      ${t.priority === "high" ? `<span class="tag tag-hp" style="font-size:10.5px;padding:1px 7px;">Важно</span>` : ""}
                      <button type="button" class="team-task-who-pill ${t.assignee ? "assigned" : ""}" data-claim-task="${esc(t.id)}" title="Клик — назначить на себя / снять">
                        ${t.assignee ? esc(t.assignee) : "Свободно"}
                      </button>
                      <button type="button" class="goal-step-btn del" data-del-task="${esc(t.id)}" title="Удалить задачу">×</button>
                    </div>
                  `).join("")}
                </div>
              ` : `
                <div class="farm-goals-empty">
                  ${allTasks.length
                    ? "В этом фильтре задач нет."
                    : "Общая доска для кооператива — добавляйте задачи команде (арены, фарм, постройки), они синхронизируются по LAN и в кооп-коде Steam!"}
                </div>
              `}
            </section>
          `;
        })()}

        <!-- 5. Farm Goals ("Список покупок / Цели фарма") -->
        <section class="glass-card home-panel farm-goals-panel">
          <div class="home-panel-head" style="flex-wrap:wrap;gap:10px;">
            <div style="display:flex;align-items:center;gap:10px;">
              <h2 class="home-panel-title">Цели фарма</h2>
              <span class="tag num">${(world.farmGoals || []).length}</span>
            </div>
            <div class="farm-goal-add-row">
              <input id="dashGoalName" class="form-input farm-goal-inp" placeholder="Предмет (например: Эссенция полёта)" />
              <input id="dashGoalQty" class="form-input farm-goal-qty" type="number" min="1" max="9999" value="20" title="Сколько нужно" />
              <button class="btn btn-sm btn-primary" id="dashAddGoalBtn">${window.Icons.svg("plus")} Добавить</button>
            </div>
          </div>

          ${(world.farmGoals || []).length ? `
            <div class="farm-goals-grid">
              ${(world.farmGoals || []).map(g => {
                const info = window.App.getOwnedInfo ? window.App.getOwnedInfo(g.wiki, g.name) : null;
                const have = info ? info.count : 0;
                const target = Math.max(1, parseInt(g.target, 10) || 1);
                const gPct = Math.min(100, Math.round((have / target) * 100));
                const done = have >= target;
                const locTip = info && info.locations && info.locations.length ? info.locations.join(", ") : "Автоподсчёт из .plr и сундуков";
                return `
                  <div class="farm-goal-card ${done ? "is-done" : ""}" title="${esc(locTip)}">
                    <button class="farm-goal-main" type="button" data-open-wiki="${esc(g.wiki || g.name)}">
                      <span class="item-mini-slot">${window.Icons.titleSprite(g.wiki || g.name, 30, true)}</span>
                      <span class="farm-goal-info">
                        <span class="farm-goal-name">${esc(g.name)}</span>
                        <span class="farm-goal-progress-row">
                          <span class="num ${done ? "goal-done-txt" : ""}">${done ? "✓ " : ""}${have} / ${target}</span>
                          <span class="num" style="opacity:.65;">${gPct}%</span>
                        </span>
                        <span class="craft-glass-bar" style="margin-top:4px;"><span class="craft-glass-fill" style="width:${gPct}%"></span></span>
                      </span>
                    </button>
                    <div class="farm-goal-actions">
                      <button class="goal-step-btn" type="button" data-goal-step="${esc(g.id)}" data-delta="-1" title="Уменьшить цель">−</button>
                      <button class="goal-step-btn" type="button" data-goal-step="${esc(g.id)}" data-delta="1" title="Увеличить цель">+</button>
                      <button class="goal-step-btn del" type="button" data-goal-del="${esc(g.id)}" title="Удалить цель">×</button>
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
          ` : `
            <div class="farm-goals-empty">
              Добавляйте нужные предметы кнопкой <strong>«+ В цели»</strong> на странице Вики, в <strong>Сборках</strong> или через поле выше — прогресс обновится сам из <code>.plr</code> и подписанных сундуков.
            </div>
          `}
        </section>
      </div>
    `;

    el.querySelectorAll("[data-nav-go]").forEach(btn => {
      btn.addEventListener("click", () => window.App.switchTab(btn.dataset.navGo));
    });
    el.querySelectorAll("[data-dash-craft]").forEach(row => {
      row.addEventListener("click", () => {
        activeCraftId = row.dataset.dashCraft;
        window.App.switchTab("crafts");
        renderCrafts();
      });
    });
    el.querySelector("#homePillDiff").addEventListener("click", () => window.App.cycleDifficulty());
    el.querySelector("#homePillEvil").addEventListener("click", () => window.App.toggleEvil());
    el.querySelector("#dashBtnSync").addEventListener("click", () => window.App.showSyncHubModal(isRemoteWorld ? "player" : "world"));
    el.querySelector("#dashBtnBackup").addEventListener("click", () => window.App.showSyncHubModal("backup"));
    el.querySelector("#dashBtnCoop").addEventListener("click", () => window.App.showCoopModal());
    const swDetBtn = el.querySelector("#dashSwitchDetectedBtn");
    if (swDetBtn && detAct) {
      swDetBtn.addEventListener("click", () => window.App.switchToDetectedWorld(detAct));
    }
    const addGoalNow = () => {
      const nameInp = el.querySelector("#dashGoalName");
      const qtyInp = el.querySelector("#dashGoalQty");
      const name = (nameInp.value || "").trim();
      const qty = Math.max(1, parseInt(qtyInp.value, 10) || 1);
      if (!name) return;
      window.App.toggleFarmGoal(name, name, qty);
    };
    el.querySelector("#dashAddGoalBtn").addEventListener("click", addGoalNow);
    el.querySelector("#dashGoalName").addEventListener("keydown", (e) => {
      if (e.key === "Enter") addGoalNow();
    });
    el.querySelectorAll("[data-goal-step]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        window.App.updateFarmGoalTarget(btn.dataset.goalStep, parseInt(btn.dataset.delta, 10) || 1);
      });
    });
    el.querySelectorAll("[data-goal-del]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        window.App.removeFarmGoal(btn.dataset.goalDel);
      });
    });
    // Team Tasks bindings
    el.querySelectorAll("[data-task-filter]").forEach(btn => {
      btn.addEventListener("click", () => {
        teamTaskFilter = btn.dataset.taskFilter;
        renderHome();
      });
    });
    const prioBtn = el.querySelector("#dashTaskPrio");
    if (prioBtn) {
      prioBtn.addEventListener("click", () => {
        teamTaskPriority = teamTaskPriority === "high" ? "normal" : "high";
        renderHome();
      });
    }
    const addTaskNow = () => {
      const tInp = el.querySelector("#dashTaskTitle");
      const wInp = el.querySelector("#dashTaskWho");
      const title = (tInp.value || "").trim();
      if (!title) return;
      const who = (wInp.value || "").trim();
      const prio = teamTaskPriority;
      teamTaskPriority = "normal";
      window.App.addTeamTask(title, who, prio);
    };
    const addTaskBtn = el.querySelector("#dashAddTaskBtn");
    if (addTaskBtn) addTaskBtn.addEventListener("click", addTaskNow);
    const taskTitleInp = el.querySelector("#dashTaskTitle");
    if (taskTitleInp) {
      taskTitleInp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") addTaskNow();
      });
    }
    el.querySelectorAll("[data-toggle-task]").forEach(btn => {
      btn.addEventListener("click", () => window.App.toggleTeamTask(btn.dataset.toggleTask));
    });
    el.querySelectorAll("[data-claim-task]").forEach(btn => {
      btn.addEventListener("click", () => window.App.claimTeamTask(btn.dataset.claimTask));
    });
    el.querySelectorAll("[data-del-task]").forEach(btn => {
      btn.addEventListener("click", () => window.App.removeTeamTask(btn.dataset.delTask));
    });
    el.querySelector("#dashPlrConfig").addEventListener("click", () => window.App.showSyncHubModal("player"));
    el.querySelector("#dashPlrPick").addEventListener("click", () => {
      if (pMeta) window.App.switchTab("inventory");
      else window.App.showSyncHubModal("player");
    });
    el.querySelector("#dashPlrRefresh").addEventListener("click", () => {
      if (pMeta) window.App.syncLinkedPlayerNow();
      else window.App.showSyncHubModal("player");
    });
    const beatBtn = el.querySelector("#dashBeatNextBoss");
    if (beatBtn && nextBoss) {
      beatBtn.addEventListener("click", () => window.App.toggleBoss(nextBoss.id));
    }
    el.querySelector("#dashBuildForStage").addEventListener("click", () => {
      syncBuildStageToWorld();
      activeBuildMode = "builds";
      window.App.switchTab("builds");
      renderBuilds();
    });
    el.querySelector("#dashSaveNotes").addEventListener("click", async () => {
      const notes = el.querySelector("#dashNotesArea").value;
      await window.App.saveStatePatch({ world: { id: world.id, notes } });
      window.App.toast("Заметки мира сохранены");
    });
  }

  /* =========================================================
     1. BOSSES & WORLD EVENTS — MASTER-DETAIL VIEW
     ========================================================= */
  function getDefeatedEventSet(world) {
    const set = new Set(world.defeatedEvents || []);
    const meta = world.gameMeta || {};
    for (const eid of (meta.defeatedEventIds || [])) set.add(eid);
    // Backward compatibility with legacy Russian labels already saved in gameMeta
    const legacyLabels = new Set(meta.defeatedEvents || []);
    for (const ev of (window.TERRARIA_EVENTS || [])) {
      if (ev.legacyLabel && legacyLabels.has(ev.legacyLabel)) set.add(ev.id);
    }
    if ((meta.downedPillars || []).length >= 4) set.add("lunar_events");
    return set;
  }

  function renderBosses() {
    const el = document.getElementById("view-bosses");
    const world = window.App.getActiveWorld();
    const defeated = new Set(world.defeatedBosses || []);
    const defeatedEv = getDefeatedEventSet(world);
    const diff = world.difficulty || "expert";
    const evil = world.evil || "corruption";
    const diffLabels = { classic: "Классика", expert: "Эксперт", master: "Мастер" };
    const evilLabels = { corruption: "Искажение", crimson: "Багрянец" };
    const bosses = window.TERRARIA_BOSSES;
    const events = window.TERRARIA_EVENTS || [];
    const doneBossCount = bosses.filter(b => defeated.has(b.id)).length;
    const doneEvCount = events.filter(ev => defeatedEv.has(ev.id)).length;
    const pct = Math.round((doneBossCount / bosses.length) * 100);

    const unified = [
      ...bosses.map(b => ({ ...b, kind: "boss", key: `boss:${b.id}` })),
      ...events.map(ev => ({ ...ev, kind: "event", key: `event:${ev.id}`, evil: "both" }))
    ].sort((a, b) => a.order - b.order);

    const isItemDone = (it) => (it.kind === "event" ? defeatedEv.has(it.id) : defeated.has(it.id));

    const filtered = unified.filter(it => {
      if (bossFilter === "bosses") return it.kind === "boss";
      if (bossFilter === "events") return it.kind === "event";
      if (bossFilter === "prehardmode") return it.stage === "prehardmode";
      if (bossFilter === "hardmode") return it.stage === "hardmode";
      if (bossFilter === "remaining") return !isItemDone(it);
      return true;
    });

    if (!selectedBossId || !unified.some(it => it.key === selectedBossId || it.id === selectedBossId)) {
      const next = bosses.find(b => !defeated.has(b.id) && (b.evil === "both" || b.evil === evil)) || bosses[0];
      selectedBossId = `boss:${next.id}`;
    }
    const current = unified.find(it => it.key === selectedBossId || it.id === selectedBossId) || unified[0];
    const isCurrentEvent = current.kind === "event";
    const currentDone = isItemDone(current);
    const meta = world.gameMeta;
    const remainingTotal = unified.filter(it => !isItemDone(it)).length;

    const liveBannerHtml = world.linkedSavePath && meta ? `
      <div class="live-meta-banner">
        <div style="display:flex;flex-direction:column;gap:5px;flex:1;min-width:240px;">
          <div class="live-meta-group">
            <span class="sync-hub-dot" style="background:var(--accent);box-shadow:0 0 8px var(--accent);"></span>
            <strong style="color:#fff;">Автосинк: ${esc(meta.fileName || world.name)}</strong>
            <span class="tag tag-blue">${meta.hardMode ? "Хардмод" : "Дохардмод"}</span>
            ${meta.ores && meta.ores.length ? `<span class="tag">Руды: ${esc(meta.ores.join(", "))}</span>` : ""}
          </div>
          ${meta.defeatedEvents && meta.defeatedEvents.length ? `
            <div class="live-meta-group">
              <span style="color:var(--text-dim);">Пройдено в мире:</span>
              ${meta.defeatedEvents.map(ev => `<span class="tag tag-gold">${esc(ev)}</span>`).join("")}
            </div>
          ` : ""}
        </div>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-sm btn-primary" id="btnBossSyncNow">${window.Icons.svg("refresh")} Обновить</button>
          <button class="btn btn-sm" id="btnBossLinkSettings">Файл .wld</button>
        </div>
      </div>
    ` : "";

    const renderEntrySprite = (it, size) => {
      if (it.kind === "event") {
        return window.Icons.titleSprite(it.spriteTitle || it.wiki, size, false);
      }
      return window.Icons.bossSprite(it.id, size, it.name);
    };

    el.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-title">Боссы и нашествия</h2>
          <p class="page-subtitle">
            ${esc(world.name)} • ${diffLabels[diff]} • ${evilLabels[evil]} • Боссов <strong class="num">${doneBossCount}/${bosses.length} (${pct}%)</strong> • Нашествий <strong class="num">${doneEvCount}/${events.length}</strong>
          </p>
        </div>
        <div style="display:flex;gap:8px;">
          ${!world.linkedSavePath ? `<button class="btn btn-sm btn-primary" id="btnBossLinkSettings">${window.Icons.svg("gamepad")} Привязать .wld</button>` : ""}
        </div>
      </div>

      ${liveBannerHtml}

      <div class="chip-row">
        <button class="chip ${bossFilter === "all" ? "active" : ""}" data-boss-filter="all">Все (${unified.length})</button>
        <button class="chip ${bossFilter === "bosses" ? "active" : ""}" data-boss-filter="bosses">Боссы (${bosses.length})</button>
        <button class="chip ${bossFilter === "events" ? "active" : ""}" data-boss-filter="events">Нашествия (${events.length})</button>
        <button class="chip ${bossFilter === "prehardmode" ? "active" : ""}" data-boss-filter="prehardmode">Дохардмод</button>
        <button class="chip ${bossFilter === "hardmode" ? "active" : ""}" data-boss-filter="hardmode">Хардмод</button>
        <button class="chip ${bossFilter === "remaining" ? "active" : ""}" data-boss-filter="remaining">Осталось (${remainingTotal})</button>
      </div>

      <div class="boss-split">
        <div class="boss-list-panel">
          ${filtered.map(it => {
            const isDone = isItemDone(it);
            const isEv = it.kind === "event";
            const wrongEvil = !isEv && it.evil !== "both" && it.evil !== evil;
            const toggleAttr = isEv ? `data-toggle-event="${it.id}"` : `data-toggle-boss="${it.id}"`;
            return `
              <div class="boss-row ${isEv ? "is-event" : ""} ${isDone ? "defeated" : ""} ${it.key === current.key ? "selected" : ""} ${wrongEvil ? "dim-evil" : ""}" data-select-entry="${it.key}">
                <div class="boss-row-check" ${toggleAttr} title="${isEv ? "Отметить событие пройденным" : "Отметить побеждённым"}">
                  ${isDone ? window.Icons.svg("check") : ""}
                </div>
                <div class="sprite-slot sm">${renderEntrySprite(it, 24)}</div>
                <div style="flex:1;min-width:0;">
                  <div class="boss-row-name">${isEv ? esc(it.name) : `${it.order}. ${esc(it.name)}`}</div>
                  <div style="font-size:11.5px;color:var(--text-dim);display:flex;gap:8px;align-items:center;margin-top:2px;">
                    ${isEv
                      ? `<span class="event-mini-badge">Нашествие</span><span>${esc(it.stageLabel)}</span>`
                      : `<span class="num" style="color:#fda4af;">${esc(it.hp[diff])} HP</span><span>${esc(it.stageLabel)}</span>`}
                  </div>
                </div>
              </div>
            `;
          }).join("")}
        </div>

        <div class="card boss-detail-panel">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:14px;">
              <div class="sprite-slot lg">${renderEntrySprite(current, 40)}</div>
              <div>
                <h3 style="margin:0;font-size:21px;font-weight:800;color:#fff;">${esc(current.name)}</h3>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:5px;">
                  <span class="tag tag-blue">${esc(current.stageLabel)}</span>
                  ${isCurrentEvent ? `
                    <span class="tag tag-purple">Нашествие / Событие</span>
                    <span class="tag ${current.autoSync ? "tag-accent" : ""}">${current.autoSync ? "Автосинк .wld" : "Ручная отметка"}</span>
                    ${current.id === "old_ones_army" && meta && meta.dd2Tiers && meta.dd2Tiers.length ? `<span class="tag tag-gold num">Тиры: ${meta.dd2Tiers.join(", ")}</span>` : ""}
                    ${current.id === "lunar_events" && meta && meta.downedPillars && meta.downedPillars.length ? `<span class="tag tag-gold num">Столпы: ${meta.downedPillars.length}/4</span>` : ""}
                  ` : `
                    <span class="tag tag-hp num">${esc(current.hp[diff])} HP (${diffLabels[diff]})</span>
                    ${current.optional ? `<span class="tag tag-gold">Опциональный</span>` : `<span class="tag tag-accent">Сюжетный</span>`}
                  `}
                </div>
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-sm ${currentDone ? "" : "btn-primary"}" ${isCurrentEvent ? `data-toggle-event="${current.id}"` : `data-toggle-boss="${current.id}"`}>
                ${window.Icons.svg("check")} ${currentDone ? (isCurrentEvent ? "Пройдено" : "Побеждён") : (isCurrentEvent ? "Отметить пройденным" : "Отметить победу")}
              </button>
              ${!isCurrentEvent ? `<button class="btn btn-sm" data-open-boss-arena="${current.id}" title="Открыть схему арены под этого босса">📐 Арена</button>` : ""}
              <button class="btn btn-sm btn-wiki" data-open-wiki="${esc(current.wiki)}">${window.Icons.svg("book")} Вики</button>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <div style="background:var(--bg-2);border:1px solid var(--border);border-radius:10px;padding:11px 13px;">
              <div style="font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--text-muted);font-weight:700;margin-bottom:4px;">${isCurrentEvent ? "Как запустить" : "Как призвать"}</div>
              <div style="font-size:13px;color:var(--text);">${esc(current.summon)}</div>
            </div>
            <div style="background:var(--bg-2);border:1px solid var(--border);border-radius:10px;padding:11px 13px;">
              <div style="font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--text-muted);font-weight:700;margin-bottom:4px;">${isCurrentEvent ? "Условия и длительность" : "Условия боя"}</div>
              <div style="font-size:13px;color:var(--text);">${esc(current.condition)}</div>
            </div>
          </div>

          <div>
            <div style="font-size:12px;text-transform:uppercase;letter-spacing:.6px;color:var(--text-muted);font-weight:700;">Ключевой лут</div>
            <ul class="boss-detail-loot">
              ${current.loot.map(item => `<li>${esc(item)}</li>`).join("")}
            </ul>
          </div>

          <div class="tip-box">
            <strong>Тактика и арена:</strong> ${esc(current.tips)}
          </div>

          ${(!isCurrentEvent && window.TERRARIA_BOSS_UNLOCKS && window.TERRARIA_BOSS_UNLOCKS[current.id]) ? `
            <div class="boss-unlocks-card ${currentDone ? "is-unlocked" : ""}">
              <div class="boss-unlocks-head">
                <span>Что открывается после победы</span>
                <span class="tag ${currentDone ? "tag-accent" : ""}" style="font-size:10.5px;padding:1px 7px;">${currentDone ? "Открыто ✓" : "После победы"}</span>
              </div>
              <ul class="boss-unlocks-list">
                ${window.TERRARIA_BOSS_UNLOCKS[current.id].map(line => `<li>${esc(line)}</li>`).join("")}
              </ul>
            </div>
          ` : ""}

          ${(() => {
            const prep = isCurrentEvent
              ? { hp: current.recommendedHp || 300, summon: current.summonItem || null }
              : (BOSS_PREP_MAP[current.id] || { hp: 300, summon: null });
            const ownSum = window.App.getOwnedSummary ? window.App.getOwnedSummary() : null;
            const plrLinked = !!(ownSum && ownSum.player && ownSum.player.linked);
            const curHp = plrLinked ? (ownSum.player.statLifeMax || 0) : 0;
            const hpOk = plrLinked && curHp >= prep.hp;
            const summonInfo = prep.summon && window.App.getOwnedInfo ? window.App.getOwnedInfo(prep.summon) : null;
            const summonHave = summonInfo ? summonInfo.count : 0;
            const potStatuses = CORE_BOSS_POTIONS.map(p => {
              const info = window.App.getOwnedInfo ? window.App.getOwnedInfo(p.wiki, p.alt || "") : null;
              return { ...p, count: info ? info.count : 0 };
            });
            const potsReady = potStatuses.filter(p => p.count > 0).length;
            return `
              <div class="boss-prep-box">
                <div class="boss-prep-head">
                  <span>${isCurrentEvent ? "Готовность к событию" : "Готовность к боссу"}</span>
                  ${plrLinked
                    ? `<span class="tag tag-accent num">Зелья: ${potsReady}/${potStatuses.length}</span>`
                    : `<button class="btn btn-sm" id="btnPrepLinkPlr" style="padding:3px 9px;font-size:11.5px;">Привязать .plr для автопроверки</button>`}
                </div>
                <div class="boss-prep-checks">
                  <div class="prep-pill ${plrLinked ? (hpOk ? "ok" : "warn") : ""}">
                    <span>${plrLinked ? (hpOk ? "✓" : "!") : "•"} Здоровье:</span>
                    <strong class="num">${plrLinked ? `${curHp} / ${prep.hp} HP` : `реком. ${prep.hp} HP`}</strong>
                  </div>
                  ${prep.summon ? `
                    <button class="prep-pill clickable ${summonHave > 0 ? "ok" : (plrLinked ? "warn" : "")}" type="button" data-open-wiki="${esc(prep.summon)}">
                      <span>${summonHave > 0 ? "✓" : "•"} Предмет: ${esc(prep.summon)}</span>
                      ${summonHave > 0 ? `<strong class="num">x${summonHave}</strong>` : `<span style="opacity:.65;">нет</span>`}
                    </button>
                  ` : ""}
                </div>
                <div class="boss-prep-potions">
                  ${potStatuses.map(p => `
                    <button class="prep-potion-chip ${p.count > 0 ? "ok" : ""}" type="button" data-open-wiki="${esc(p.wiki)}" title="${esc(p.wiki)}">
                      <span class="prep-pot-ico">${window.Icons.titleSprite(p.wiki, 20, true)}</span>
                      <span>${esc(p.name)}</span>
                      <strong class="num">${p.count > 0 ? `x${p.count}` : "0"}</strong>
                    </button>
                  `).join("")}
                </div>
              </div>
            `;
          })()}
        </div>
      </div>

      ${(() => {
        const defeatTimes = world.bossDefeatTimes || {};
        const killedIds = Array.from(defeated);
        const chrono = killedIds
          .map(bid => {
            const b = window.TERRARIA_BOSSES.find(x => x.id === bid);
            if (!b) return null;
            const ts = Number(defeatTimes[bid]) || 0;
            return { boss: b, ts };
          })
          .filter(Boolean)
          .sort((a, b) => {
            if (a.ts && b.ts) return a.ts - b.ts;
            if (a.ts) return 1;
            if (b.ts) return -1;
            return window.TERRARIA_BOSSES.indexOf(a.boss) - window.TERRARIA_BOSSES.indexOf(b.boss);
          });
        const fmtTs = (ts) => {
          if (!ts) return "ранее";
          const d = new Date(ts * 1000);
          const dd = String(d.getDate()).padStart(2, "0");
          const mm = String(d.getMonth() + 1).padStart(2, "0");
          const hh = String(d.getHours()).padStart(2, "0");
          const mi = String(d.getMinutes()).padStart(2, "0");
          return `${dd}.${mm} ${hh}:${mi}`;
        };
        return `
          <div class="card boss-chronicle-card">
            <div class="boss-chronicle-head">
              <div>
                <strong>Хроника прохождения мира «${esc(world.name)}»</strong>
                <div style="font-size:12px;color:var(--text-dim);">Автоматическая лента побеждённых боссов с датой и временем</div>
              </div>
              <span class="tag tag-accent num">${chrono.length} / ${window.TERRARIA_BOSSES.length}</span>
            </div>
            ${chrono.length ? `
              <div class="boss-timeline">
                ${chrono.map((entry, idx) => `
                  <button type="button" class="boss-tl-node ${selectedBossId === `boss:${entry.boss.id}` ? "active" : ""}" data-select-entry="boss:${entry.boss.id}">
                    <span class="boss-tl-step num">#${idx + 1}</span>
                    <span class="sprite-slot sm">${window.Icons.bossSprite(entry.boss.id, 22, entry.boss.name)}</span>
                    <span class="boss-tl-info">
                      <span class="boss-tl-name">${esc(entry.boss.name)}</span>
                      <span class="boss-tl-time num">${fmtTs(entry.ts)}</span>
                    </span>
                  </button>
                `).join("")}
              </div>
            ` : `
              <div style="font-size:12.5px;color:var(--text-dim);padding:6px 2px;">
                Пока нет побеждённых боссов — отметьте победу вручную или синхронизируйте мир, и хроника начнёт заполняться.
              </div>
            `}
          </div>
        `;
      })()}
    `;

    el.querySelectorAll("[data-boss-filter]").forEach(btn => {
      btn.addEventListener("click", () => {
        bossFilter = btn.dataset.bossFilter;
        renderBosses();
      });
    });
    el.querySelectorAll("[data-select-entry]").forEach(row => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("[data-toggle-boss]") || e.target.closest("[data-toggle-event]")) return;
        selectedBossId = row.dataset.selectEntry;
        renderBosses();
      });
    });
    el.querySelectorAll("[data-toggle-boss]").forEach(node => {
      node.addEventListener("click", (e) => {
        e.stopPropagation();
        window.App.toggleBoss(node.dataset.toggleBoss);
      });
    });
    el.querySelectorAll("[data-toggle-event]").forEach(node => {
      node.addEventListener("click", (e) => {
        e.stopPropagation();
        window.App.toggleEvent(node.dataset.toggleEvent);
      });
    });
    const syncBtn = el.querySelector("#btnBossSyncNow");
    if (syncBtn) syncBtn.addEventListener("click", () => window.App.syncLinkedWorldNow());
    const linkBtn = el.querySelector("#btnBossLinkSettings");
    if (linkBtn) linkBtn.addEventListener("click", () => window.App.showSyncHubModal("world"));
    const prepPlrBtn = el.querySelector("#btnPrepLinkPlr");
    if (prepPlrBtn) prepPlrBtn.addEventListener("click", () => window.App.showSyncHubModal("player"));
    el.querySelectorAll("[data-open-boss-arena]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (window.ProTools && window.ProTools.openArenaForBoss) window.ProTools.openArenaForBoss(btn.dataset.openBossArena);
        activeGuideSubTab = "arenas";
        renderGuides();
        window.App.switchTab("guides");
      });
    });
  }

  /* =========================================================
     2. INTERACTIVE CRAFTING TREES VIEW
     ========================================================= */
  function collectSubtreeIds(node) {
    let ids = [node.id];
    if (node.children) for (const ch of node.children) ids = ids.concat(collectSubtreeIds(ch));
    return ids;
  }

  function getLeafNodes(node) {
    if (!node.children || !node.children.length) return [node];
    let leaves = [];
    for (const ch of node.children) leaves = leaves.concat(getLeafNodes(ch));
    return leaves;
  }

  function isNodeEffectivelyCollected(node, collectedMap) {
    if (collectedMap[node.id]) return true;
    if (node.children && node.children.length) {
      return node.children.every(ch => isNodeEffectivelyCollected(ch, collectedMap));
    }
    return false;
  }

  function computeCraftProgress(craft, collectedMap) {
    const leaves = getLeafNodes(craft.root);
    let done = 0;
    const missing = [];
    const walk = (node, parentDone) => {
      const nodeDone = parentDone || !!collectedMap[node.id];
      if (!node.children || !node.children.length) {
        if (nodeDone) done++;
        else missing.push(node);
        return;
      }
      for (const ch of node.children) walk(ch, nodeDone);
    };
    walk(craft.root, false);
    const total = leaves.length;
    return { done, total, pct: total ? Math.round((done / total) * 100) : 0, missing };
  }

  function renderTreeNode(node, collectedMap, autoMatches, isRoot = false, parentCollected = false) {
    const autoHit = autoMatches[node.id];
    const directCollected = !!collectedMap[node.id] || !!autoHit;
    const effective = parentCollected || directCollected;
    if (craftOnlyMissing && effective && !isRoot) return "";

    const hasChildren = !!(node.children && node.children.length);
    const allChildrenDone = hasChildren && node.children.every(ch => isNodeEffectivelyCollected(ch, collectedMap));
    const readyToCraft = hasChildren && !effective && allChildrenDone;

    return `
      <div class="tree-node ${isRoot ? "is-root" : ""}">
        <div class="tree-item ${effective ? "collected" : ""} ${readyToCraft ? "ready-to-craft" : ""}">
          <div class="tree-item-left" data-toggle-craft-node="${node.id}">
            <div class="tree-check">${effective ? window.Icons.svg("check") : ""}</div>
            <div class="item-mini-slot">${window.Icons.titleSprite(node.wiki || cleanWikiName(node.name), 32, !isRoot)}</div>
            <div style="min-width:0;">
              <div class="tree-name">
                ${esc(node.name)}
                ${autoHit ? `<span class="tag tag-accent" style="margin-left:6px;">${esc(autoHit.where)}</span>` : ""}
              </div>
              <div class="tree-source">
                ${node.station ? `<span style="color:var(--purple);">${esc(node.station)}</span> • ` : ""}
                ${esc(node.source || "")}
              </div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            ${readyToCraft ? `<span class="tag tag-gold">Готово к крафту</span>` : ""}
            <button class="btn btn-sm btn-wiki" data-open-wiki="${esc(node.wiki || node.name)}">Вики</button>
          </div>
        </div>
        ${hasChildren ? node.children.map(ch => renderTreeNode(ch, collectedMap, autoMatches, false, effective)).join("") : ""}
      </div>
    `;
  }

  function annotateCraftOwnedSlots(container) {
    if (!container || !window.App || !window.App.getOwnedInfo) return;
    container.querySelectorAll(".recipe-slot").forEach(slot => {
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

  async function lookupCraftRecipe(title, lang = null) {
    const clean = String(title || "").trim();
    if (!clean) return;
    craftSearchQuery = clean;
    craftSearchResults = [];
    craftRecipeLoading = true;
    craftRecipeError = "";
    craftRecipeData = null;
    renderCrafts();

    try {
      const useLang = lang || window.App.getLang();
      const resp = await fetch(`/api/wiki/recipes?title=${encodeURIComponent(clean)}&lang=${useLang}`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Предмет не найден");
      craftRecipeData = data;
    } catch (err) {
      craftRecipeError = err.message || "Не удалось загрузить рецепт";
    } finally {
      craftRecipeLoading = false;
      renderCrafts();
    }
  }

  async function fetchCraftSuggest(query) {
    const q = String(query || "").trim();
    if (!q) {
      craftSearchResults = [];
      paintCraftSuggestDropdown();
      return;
    }
    if (craftSearchAbort) craftSearchAbort.abort();
    craftSearchAbort = new AbortController();
    try {
      const resp = await fetch(`/api/wiki/suggest?q=${encodeURIComponent(q)}&limit=10`, { signal: craftSearchAbort.signal });
      const data = await resp.json();
      // Filter out broad non-item guide categories where possible, keeping items & armor
      craftSearchResults = (data.results || []).filter(r => !String(r.snippet || "").includes("Раздел")).slice(0, 8);
      paintCraftSuggestDropdown();
    } catch (_) {}
  }

  function paintCraftSuggestDropdown() {
    const box = document.getElementById("craftSearchSuggest");
    if (!box) return;
    if (!craftSearchResults.length) {
      box.style.display = "none";
      box.innerHTML = "";
      return;
    }
    box.style.display = "flex";
    box.innerHTML = craftSearchResults.map(r => `
      <button type="button" class="craft-sug-item" data-craft-pick="${esc(r.title)}" data-craft-lang="${esc(r.lang || "ru")}">
        <span class="craft-sug-ico">${window.Icons.titleSprite(r.en || r.title, 22, true)}</span>
        <span class="craft-sug-name">${esc(r.title)}</span>
        ${r.en && r.en.toLowerCase() !== r.title.toLowerCase() ? `<span class="craft-sug-en">${esc(r.en)}</span>` : ""}
      </button>
    `).join("");
    box.querySelectorAll("[data-craft-pick]").forEach(btn => {
      btn.addEventListener("click", () => lookupCraftRecipe(btn.dataset.craftPick, btn.dataset.craftLang));
    });
  }

  function renderCrafts() {
    ensureInventoryTooltip();
    const el = document.getElementById("view-crafts");
    const { merged: collected, autoMatches } = getMergedCraftMap();
    const crafts = window.TERRARIA_CRAFTS;
    const current = crafts.find(c => c.id === activeCraftId) || crafts[0];
    const stats = computeCraftProgress(current, collected);
    const pMeta = window.App.getState().playerMeta;

    const searchedRecipeHtml = (craftRecipeLoading || craftRecipeError || craftRecipeData) ? (() => {
      if (craftRecipeLoading) {
        return `
          <div class="card craft-recipe-result-card" style="margin-bottom:14px;">
            <div class="empty-state" style="padding:28px 16px;">
              <div class="spinner" style="width:24px;height:24px;margin-bottom:10px;"></div>
              <div>Ищем рецепты для «${esc(craftSearchQuery)}»...</div>
            </div>
          </div>
        `;
      }
      if (craftRecipeError) {
        return `
          <div class="card craft-recipe-result-card" style="margin-bottom:14px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div style="color:var(--red);">Ошибка: ${esc(craftRecipeError)}</div>
              <button class="btn btn-sm" id="btnCloseCraftRecipe">Закрыть</button>
            </div>
          </div>
        `;
      }
      const d = craftRecipeData;
      const own = window.App.getOwnedInfo ? window.App.getOwnedInfo(d.title, d.otherLangTitle || "") : null;
      const inGoals = window.App.hasFarmGoal ? window.App.hasFarmGoal(d.title) : false;
      return `
        <div class="card craft-recipe-result-card" id="craftRecipeMount" style="margin-bottom:14px;">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;">
            <div style="display:flex;align-items:center;gap:12px;min-width:0;">
              <div class="sprite-slot">
                ${d.sprite ? `<img class="t-sprite" src="${esc(d.sprite)}" width="30" height="30" alt="${esc(d.title)}" />` : window.Icons.titleSprite(d.title, 30, false)}
              </div>
              <div style="min-width:0;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <h3 style="margin:0;font-size:18px;color:#fff;">${esc(d.title)}</h3>
                  ${d.otherLangTitle ? `<span style="font-size:12.5px;color:var(--text-dim);">${esc(d.otherLangTitle)}</span>` : ""}
                  ${own && own.count > 0 ? `<span class="tag tag-owned">✓ У тебя: x${own.count}</span>` : ""}
                </div>
                <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">
                  ${d.hasRecipes ? "Наведите на слот ингредиента, чтобы увидеть название и наличие • клик открывает Вики" : "У этого предмета нет рецепта создания (добывается дропом, покупкой или в сундуках)"}
                </div>
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button class="btn btn-sm ${inGoals ? "btn-primary" : ""}" id="btnCraftSearchGoal">${inGoals ? "✓ В целях" : "+ В цели"}</button>
              <button class="btn btn-sm btn-wiki" data-open-wiki="${esc(d.title)}" data-wiki-lang="${esc(d.lang || "ru")}">${window.Icons.svg("book")} Вики</button>
              <button class="btn btn-sm" id="btnCloseCraftRecipe">Скрыть</button>
            </div>
          </div>

          ${d.hasRecipes ? `
            <div class="craft-recipe-sec">
              <div class="craft-recipe-sec-title">Рецепт создания</div>
              <div class="wiki-article-body">${d.recipesHtml}</div>
            </div>
          ` : `
            <div class="tip-box" style="margin-bottom:10px;">
              «${esc(d.title)}» нельзя скрафтить напрямую. Нажмите <strong>«Вики»</strong> справа, чтобы увидеть все способы его получения и шансы дропа.
            </div>
          `}

          ${d.hasTree ? `
            <details class="craft-recipe-details" open>
              <summary>Дерево рецептов ▾</summary>
              <div class="wiki-article-body" style="margin-top:8px;">${d.treeHtml}</div>
            </details>
          ` : ""}

          ${d.hasShimmer ? `
            <details class="craft-recipe-details">
              <summary>Мерцание (Shimmer) ▾</summary>
              <div class="wiki-article-body" style="margin-top:8px;">${d.shimmerHtml}</div>
            </details>
          ` : ""}

          ${d.hasUsedIn ? `
            <details class="craft-recipe-details" ${!d.hasRecipes ? "open" : ""}>
              <summary>Используется для создания ▾</summary>
              <div class="wiki-article-body" style="margin-top:8px;">${d.usedInHtml}</div>
            </details>
          ` : ""}
        </div>
      `;
    })() : "";

    const readyNowCnt = (window.ProTools && window.ProTools.evalCraftNowList)
      ? window.ProTools.evalCraftNowList().filter(r => r.ready).length
      : 0;

    if (craftSubTab === "now") {
      el.innerHTML = `
        <div class="page-header">
          <div>
            <h2 class="page-title">Что я могу скрафтить прямо сейчас?</h2>
            <p class="page-subtitle">Умный сканер проверяет 28 топовых апгрейдов по твоему .plr и подписанным сундукам мира</p>
          </div>
          <div class="chip-row" style="margin:0;">
            <button type="button" class="chip" data-craft-sub="trees">Деревья крафтов</button>
            <button type="button" class="chip active" data-craft-sub="now">✨ Что скрафтить сейчас? ${readyNowCnt > 0 ? `(${readyNowCnt})` : ""}</button>
          </div>
        </div>
        <div id="proCraftNowMount"></div>
      `;
      el.querySelectorAll("[data-craft-sub]").forEach(btn => {
        btn.addEventListener("click", () => { craftSubTab = btn.dataset.craftSub; renderCrafts(); });
      });
      if (window.ProTools && window.ProTools.renderCraftNow) {
        window.ProTools.renderCraftNow(el.querySelector("#proCraftNowMount"));
      }
      return;
    }

    el.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-title">Крафты и рецепты</h2>
          <p class="page-subtitle">
            ${pMeta ? `Автосинхронизация по персонажу «${esc(pMeta.name)}» активна` : "Ищите рецепт любого из 6 195+ предметов или собирайте главные деревья крафтов"}
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="chip active" data-craft-sub="trees" style="margin:0;">Деревья</button>
          <button type="button" class="chip" data-craft-sub="now" style="margin:0;">✨ Что скрафтить сейчас? ${readyNowCnt > 0 ? `(${readyNowCnt})` : ""}</button>
          <button class="chip ${craftOnlyMissing ? "active" : ""}" id="btnCraftOnlyMissing" style="margin:0;">Только недостающие</button>
          ${!pMeta ? `<button class="btn btn-sm btn-primary" id="btnCraftLinkPlayer">Привязать .plr</button>` : ""}
          <button class="btn btn-sm btn-danger" id="btnResetCraft">Сбросить</button>
        </div>
      </div>

      <!-- Universal Recipe Search Bar -->
      <div class="craft-search-wrap">
        <div class="craft-search-bar">
          <input id="craftGlobalSearch" class="wiki-search-input" type="text" placeholder="Найти рецепт любого предмета (например: Грань ночи, Мегаакула, Крылья ангела, Зелье железной кожи)..." value="${esc(craftSearchQuery)}" autocomplete="off" />
          <button id="btnCraftSearchGo" class="btn btn-primary">${window.Icons.svg("search")} Рецепт</button>
        </div>
        <div id="craftSearchSuggest" class="craft-suggest-dropdown" style="display:none;"></div>
      </div>

      ${searchedRecipeHtml}

      <div class="craft-layout">
        <div class="craft-list">
          ${crafts.map(c => {
            const st = computeCraftProgress(c, collected);
            return `
              <div class="craft-selector-card ${c.id === current.id ? "active" : ""}" data-select-craft="${c.id}">
                <div class="sprite-slot sm">${window.Icons.craftSprite(c.id, 22, c.name)}</div>
                <div style="flex:1;min-width:0;">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                    <strong style="color:#fff;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(c.name)}</strong>
                    <span class="num" style="font-size:11.5px;font-weight:700;color:${st.pct === 100 ? "var(--accent)" : "var(--gold)"};">${st.pct}%</span>
                  </div>
                  <div class="progress-bar" style="margin-top:5px;"><div class="progress-fill" style="width:${st.pct}%"></div></div>
                </div>
              </div>
            `;
          }).join("")}
        </div>

        <div class="card">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px;">
            <div style="display:flex;align-items:center;gap:12px;">
              <div class="sprite-slot">${window.Icons.craftSprite(current.id, 28, current.name)}</div>
              <div>
                <h3 style="margin:0;font-size:19px;color:#fff;">${esc(current.name)} <span style="color:var(--text-dim);font-size:13px;font-weight:500;">(${esc(current.en)})</span></h3>
                <div style="color:var(--text-dim);font-size:12.5px;margin-top:2px;">${esc(current.summary)}</div>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="tag tag-accent num">${stats.done} / ${stats.total} (${stats.pct}%)</span>
              <button class="btn btn-sm btn-wiki" data-open-wiki="${esc(current.wiki)}">${window.Icons.svg("book")} Вики</button>
            </div>
          </div>

          <div class="progress-bar" style="height:7px;margin-bottom:14px;">
            <div class="progress-fill" style="width:${stats.pct}%"></div>
          </div>

          ${stats.missing.length ? `
            <div class="craft-missing-box">
              <div style="font-size:12px;font-weight:700;color:var(--gold);margin-bottom:8px;">Осталось добыть (${stats.missing.length}) — наведите на иконку:</div>
              <div class="inv-slot-grid craft-missing-grid">
                ${stats.missing.map(m => {
                  const wk = m.wiki || cleanWikiName(m.name);
                  const abbr = cleanWikiName(m.name).replace(/[^а-яА-Яa-zA-Z0-9]/g, "").slice(0, 2) || "?";
                  return `
                    <button class="inv-slot missing-craft-slot"
                            type="button"
                            data-open-wiki="${esc(wk)}"
                            data-item-name="${esc(m.name)}"
                            data-item-count="1"
                            data-item-loc="${esc(m.source || "Нужен для крафта")}">
                      ${window.Icons.titleSprite(wk, 34, false)}
                      <span class="inv-slot-fallback">${esc(abbr)}</span>
                    </button>
                  `;
                }).join("")}
              </div>
            </div>
          ` : `
            <div class="tip-box" style="margin-bottom:14px;font-weight:600;">
              Все базовые ингредиенты для «${esc(current.name)}» собраны!
            </div>
          `}

          <div>${renderTreeNode(current.root, collected, autoMatches, true, false)}</div>
        </div>
      </div>
    `;

    const rMount = el.querySelector("#craftRecipeMount");
    if (rMount) annotateCraftOwnedSlots(rMount);

    const searchInp = el.querySelector("#craftGlobalSearch");
    const searchGo = el.querySelector("#btnCraftSearchGo");
    if (searchInp) {
      searchInp.addEventListener("input", () => {
        craftSearchQuery = searchInp.value;
        clearTimeout(craftSearchTimer);
        craftSearchTimer = setTimeout(() => fetchCraftSuggest(craftSearchQuery), 140);
      });
      searchInp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const first = craftSearchResults[0];
          lookupCraftRecipe(first ? first.title : searchInp.value, first ? first.lang : null);
        } else if (e.key === "Escape") {
          craftSearchResults = [];
          paintCraftSuggestDropdown();
        }
      });
    }
    if (searchGo) {
      searchGo.addEventListener("click", () => {
        const first = craftSearchResults[0];
        lookupCraftRecipe(first ? first.title : (searchInp ? searchInp.value : ""), first ? first.lang : null);
      });
    }
    const closeRecBtn = el.querySelector("#btnCloseCraftRecipe");
    if (closeRecBtn) {
      closeRecBtn.addEventListener("click", () => {
        craftRecipeData = null;
        craftRecipeError = "";
        craftRecipeLoading = false;
        renderCrafts();
      });
    }
    const recGoalBtn = el.querySelector("#btnCraftSearchGoal");
    if (recGoalBtn && craftRecipeData) {
      recGoalBtn.addEventListener("click", () => {
        window.App.toggleFarmGoal(craftRecipeData.title, craftRecipeData.title, 1);
        renderCrafts();
      });
    }

    el.querySelectorAll("[data-craft-sub]").forEach(btn => {
      btn.addEventListener("click", () => { craftSubTab = btn.dataset.craftSub; renderCrafts(); });
    });
    el.querySelectorAll("[data-select-craft]").forEach(card => {
      card.addEventListener("click", () => {
        activeCraftId = card.dataset.selectCraft;
        renderCrafts();
      });
    });
    el.querySelectorAll("[data-toggle-craft-node]").forEach(nodeEl => {
      nodeEl.addEventListener("click", () => {
        const nodeId = nodeEl.dataset.toggleCraftNode;
        const targetNode = findTreeNode(current.root, nodeId);
        const ids = targetNode ? collectSubtreeIds(targetNode) : [nodeId];
        window.App.toggleCraftNodes(nodeId, ids);
      });
    });
    el.querySelector("#btnCraftOnlyMissing").addEventListener("click", () => {
      craftOnlyMissing = !craftOnlyMissing;
      renderCrafts();
    });
    el.querySelector("#btnResetCraft").addEventListener("click", () => {
      window.App.clearCraftNodes(collectSubtreeIds(current.root));
    });
    const linkPlrBtn = el.querySelector("#btnCraftLinkPlayer");
    if (linkPlrBtn) linkPlrBtn.addEventListener("click", () => window.App.showSyncHubModal("player"));
  }

  function findTreeNode(node, id) {
    if (node.id === id) return node;
    if (node.children) {
      for (const ch of node.children) {
        const found = findTreeNode(ch, id);
        if (found) return found;
      }
    }
    return null;
  }

  /* =========================================================
     2B. INVENTORY & WORLD CHESTS SEARCH VIEW
     ========================================================= */
  async function renderInventory() {
    const el = document.getElementById("view-inventory");
    if (!el) return;
    const pMeta = window.App.getState().playerMeta;
    const world = window.App.getActiveWorld();

    el.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-title">Сундуки и инвентарь</h2>
          <p class="page-subtitle">Поиск предметов по вашему персонажу (.plr — работает даже в Steam) и сундукам мира (.wld)</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm ${pMeta ? "" : "btn-primary"}" id="btnInvLinkPlayer">${pMeta ? "Персонаж: " + esc(pMeta.name) : "Привязать .plr"}</button>
          <button class="btn btn-sm" id="btnInvLinkWorld">${world.linkedSavePath ? "Мир привязан" : "Привязать .wld"}</button>
        </div>
      </div>

      <div class="card" style="margin-bottom:14px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;">
        <input id="invSearchInput" class="form-input" style="flex:1;min-width:240px;" placeholder="Поиск предмета (например: Безоар, Эглет, Зеркало, Слиток)..." value="${esc(invSearchQuery)}" />
        <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--text-dim);cursor:pointer;user-select:none;">
          <input type="checkbox" id="chkAllChests" ${invIncludeAllChests ? "checked" : ""} />
          <span>Показать все сундуки мира (включая неразлутанные)</span>
        </label>
      </div>

      <div id="invResultsArea"><div class="empty-state"><div class="spinner"></div></div></div>
    `;

    el.querySelector("#btnInvLinkPlayer").addEventListener("click", () => window.App.showSyncHubModal("player"));
    el.querySelector("#btnInvLinkWorld").addEventListener("click", () => window.App.showSyncHubModal("world"));
    const searchInp = el.querySelector("#invSearchInput");
    searchInp.addEventListener("input", () => {
      invSearchQuery = searchInp.value;
      clearTimeout(invSearchTimer);
      invSearchTimer = setTimeout(loadInventoryResults, 180);
    });
    el.querySelector("#chkAllChests").addEventListener("change", (e) => {
      invIncludeAllChests = e.target.checked;
      loadInventoryResults();
    });
    loadInventoryResults();
  }

  let tooltipBound = false;
  let ttRaf = 0;
  let ttX = 0;
  let ttY = 0;

  function ensureInventoryTooltip() {
    if (tooltipBound) return;
    tooltipBound = true;
    const tip = document.getElementById("invTooltip");
    if (!tip) return;

    const place = () => {
      ttRaf = 0;
      const pad = 16;
      const w = tip.offsetWidth || 220;
      const h = tip.offsetHeight || 72;
      let x = ttX + 16;
      let y = ttY + 16;
      if (x + w + pad > window.innerWidth) x = ttX - w - 14;
      if (y + h + pad > window.innerHeight) y = ttY - h - 14;
      tip.style.transform = `translate3d(${Math.max(8, x)}px, ${Math.max(8, y)}px, 0)`;
    };

    document.addEventListener("pointermove", (e) => {
      if (!tip.classList.contains("visible")) return;
      ttX = e.clientX;
      ttY = e.clientY;
      if (!ttRaf) ttRaf = requestAnimationFrame(place);
    }, { passive: true });

    const root = document.getElementById("mainContent");
    if (!root) return;

    root.addEventListener("pointerover", (e) => {
      const slot = e.target.closest(".inv-slot");
      if (!slot) return;
      const name = slot.dataset.itemName || "";
      if (!name) return;
      const en = slot.dataset.itemEn || "";
      const qty = Number(slot.dataset.itemCount || "1");
      const loc = slot.dataset.itemLoc || "";
      tip.innerHTML = `
        <div class="inv-tt-name">${esc(name)}</div>
        ${en && en.toLowerCase() !== name.toLowerCase() ? `<div class="inv-tt-en">${esc(en)}</div>` : ""}
        <div class="inv-tt-meta">
          ${qty > 1 ? `<strong class="num" style="color:#fff;">x${qty}</strong>` : ""}
          ${loc ? `<span>${esc(loc)}</span>` : ""}
        </div>
        <div class="inv-tt-hint">Клик — открыть в Вики</div>
      `;
      ttX = e.clientX;
      ttY = e.clientY;
      tip.classList.add("visible");
      if (!ttRaf) ttRaf = requestAnimationFrame(place);
    });

    root.addEventListener("pointerout", (e) => {
      const slot = e.target.closest(".inv-slot");
      if (!slot) return;
      const next = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest(".inv-slot");
      if (!next) tip.classList.remove("visible");
    });

    root.addEventListener("click", () => tip.classList.remove("visible"));
  }

  function renderItemSlotHtml(it, locLabel, lazy = false) {
    const cleanName = cleanWikiName(it.name);
    const abbr = cleanName.replace(/[^а-яА-Яa-zA-Z0-9]/g, "").slice(0, 2) || "?";
    return `
      <button class="inv-slot"
              data-open-wiki="${esc(cleanName)}"
              data-item-name="${esc(it.name)}"
              data-item-en="${esc(it.en || "")}"
              data-item-count="${it.count || 1}"
              data-item-loc="${esc(locLabel || it.location || "")}">
        ${window.Icons.itemSprite(it.id, it.en || cleanName, 36, lazy)}
        <span class="inv-slot-fallback">${esc(abbr)}</span>
        ${it.count > 1 ? `<span class="inv-slot-qty">x${it.count}</span>` : ""}
      </button>
    `;
  }

  async function loadInventoryResults() {
    ensureInventoryTooltip();
    const area = document.getElementById("invResultsArea");
    if (!area) return;
    try {
      const resp = await fetch(`/api/game/inventory?q=${encodeURIComponent(invSearchQuery)}&includeAll=${invIncludeAllChests ? 1 : 0}`);
      const data = await resp.json();

      if (!data.playerLinked && !data.worldLinked) {
        area.innerHTML = `
          <div class="card empty-state">
            <h3 style="margin:0 0 8px;color:#fff;">Привяжите персонажа (.plr) или мир (.wld)</h3>
            <p style="max-width:460px;margin:0 auto 14px;">Ваш персонаж <code>.plr</code> всегда хранится на вашем ПК — даже при игре через Steam у друга. Привяжите его, чтобы видеть инвентарь, копилку, сейф и сумку пустоты в виде иконок.</p>
            <button class="btn btn-primary" onclick="window.App.showSyncHubModal('player')">Подключить персонажа</button>
          </div>
        `;
        return;
      }

      let html = "";
      if (data.playerLinked) {
        // Group player items neatly by storage (Equipment, Inventory, Piggy Bank, Safe, Forge, Void Bag)
        const groupOrder = ["Экипировка", "Инвентарь", "Свинья-копилка", "Сейф", "Кузница защитника", "Сумка пустоты"];
        const grouped = new Map();
        for (const it of data.playerItems) {
          const g = it.location || "Инвентарь";
          if (!grouped.has(g)) grouped.set(g, []);
          grouped.get(g).push(it);
        }
        const orderedGroups = [
          ...groupOrder.filter(g => grouped.has(g)),
          ...Array.from(grouped.keys()).filter(g => !groupOrder.includes(g))
        ];

        html += `
          <div class="card" style="margin-bottom:14px;">
            <div class="card-title">
              <span>Персонаж «${esc(data.playerName)}»</span>
              <span class="tag num">${data.playerItems.length}</span>
            </div>
            ${orderedGroups.length ? orderedGroups.map(gName => {
              const items = grouped.get(gName);
              return `
                <div class="inv-section-group">
                  <div class="inv-section-label">
                    <span>${esc(gName)}</span>
                    <span class="tag num" style="padding:1px 7px;font-size:10.5px;">${items.length}</span>
                  </div>
                  <div class="inv-slot-grid">
                    ${items.map((it, idx) => renderItemSlotHtml(it, gName, idx >= 30)).join("")}
                  </div>
                </div>
              `;
            }).join("") : `<div style="color:var(--text-dim);font-size:13px;">По этому запросу у персонажа ничего не найдено.</div>`}
          </div>
        `;
      }

      if (data.worldLinked) {
        html += `
          <div class="card">
            <div class="card-title">
              <span>Сундуки мира «${esc(data.worldTitle)}»</span>
              <span class="tag num">${invIncludeAllChests ? `${data.worldChests.length} из ${data.totalChests}` : `Подписанных: ${data.namedChestsCount} (всего ${data.totalChests})`}</span>
            </div>
            ${!invIncludeAllChests && data.namedChestsCount === 0 ? `
              <div class="tip-box" style="margin-bottom:12px;">
                Чтобы сундуки на базе отображались без спойлеров пещерных сундуков, переименуйте их в игре (например «Мечи», «Руды») — или включите галочку «Показать все сундуки мира» выше.
              </div>
            ` : ""}
            ${data.worldChests.length ? `
              <div class="guide-grid">
                ${data.worldChests.map(ch => `
                  <div style="background:rgba(255,255,255,0.03);border:1px solid var(--glass-border);border-radius:13px;padding:12px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:10px;">
                      <strong style="color:#fff;">${ch.name ? esc(ch.name) : "Сундук"}</strong>
                      <span class="tag num" style="font-size:10.5px;">${esc(ch.coords)}</span>
                    </div>
                    <div class="inv-slot-grid chest-grid">
                      ${ch.items.slice(0, 40).map(it => renderItemSlotHtml(it, ch.name || ch.coords, true)).join("")}
                    </div>
                  </div>
                `).join("")}
              </div>
            ` : `<div style="color:var(--text-dim);font-size:13px;">В сундуках ничего не найдено.</div>`}
          </div>
        `;
      }
      area.innerHTML = html;
    } catch (err) {
      area.innerHTML = `<div class="card" style="color:var(--red);">Ошибка: ${esc(err.message)}</div>`;
    }
  }

  /* =========================================================
     3. CLASS BUILDS VIEW
     ========================================================= */
  function renderBuilds() {
    const el = document.getElementById("view-builds");
    const data = window.TERRARIA_BUILDS;
    const prog = window.App.getProgressionInfo
      ? window.App.getProgressionInfo({ source: buildStageSource })
      : { stageId: detectStageFromWorld(), usedSource: "world", hasPlayer: false, hasWorldProgress: true, worldStageShort: "Старт", playerStageShort: "Старт", playerEvidence: [], playerClassId: null, playerClassLabel: null, playerClassEvidence: [], isRemoteWorld: false, worldIdx: 0, playerIdx: 0 };
    if (!userPickedBuildClass && prog.playerClassId && data.classes.some(c => c.id === prog.playerClassId)) {
      activeBuildClass = prog.playerClassId;
    }
    const cls = data.classes.find(c => c.id === activeBuildClass) || data.classes[0];
    const stage = data.stages.find(s => s.id === activeBuildStage) || data.stages[0];
    const build = stage.builds[cls.id];
    const recommendedStageId = prog.stageId;

    if (activeBuildMode === "academy" || activeBuildMode === "doctor" || activeBuildMode === "planner") {
      const modeHeaders = {
        academy: {
          title: "Школа классов и подклассов (1.4.5+)",
          sub: "Подробные туториалы по 4 классам, 14 стилям игры, шпаргалкам и тест-подборщик",
          mountId: "classAcademyMount"
        },
        doctor: {
          title: "Доктор моей сборки (.plr аудит)",
          sub: "Автоматическая проверка брони, крыльев, перековок, апгрейдов Мерцания и готовности к боссам",
          mountId: "smartDoctorMount"
        },
        planner: {
          title: "Кукла персонажа (Loadout Planner)",
          sub: "Конструктор сборок с импортом из .plr, расчётом DPS/защиты и кодом TL1 для друзей",
          mountId: "smartPlannerMount"
        }
      };
      const mh = modeHeaders[activeBuildMode];
      el.innerHTML = `
        <div class="page-header">
          <div>
            <h2 class="page-title">${mh.title}</h2>
            <p class="page-subtitle">${mh.sub}</p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <div class="chip-row" style="margin:0;">
              <button type="button" class="chip" data-build-mode="builds">Сборки по этапам</button>
              <button type="button" class="chip ${activeBuildMode === "academy" ? "active" : ""}" data-build-mode="academy">🎓 Туториалы</button>
              <button type="button" class="chip ${activeBuildMode === "doctor" ? "active" : ""}" data-build-mode="doctor">🩺 Доктор сборки</button>
              <button type="button" class="chip ${activeBuildMode === "planner" ? "active" : ""}" data-build-mode="planner">🧩 Кукла</button>
            </div>
          </div>
        </div>
        <div id="${mh.mountId}"></div>
      `;
      el.querySelectorAll("[data-build-mode]").forEach(btn => {
        btn.addEventListener("click", () => {
          activeBuildMode = btn.dataset.buildMode;
          renderBuilds();
        });
      });
      if (activeBuildMode === "academy" && window.ClassAcademy && window.ClassAcademy.renderAcademy) {
        window.ClassAcademy.renderAcademy(el.querySelector("#classAcademyMount"));
      } else if (activeBuildMode === "doctor" && window.SmartSuite && window.SmartSuite.renderBuildDoctor) {
        window.SmartSuite.renderBuildDoctor(el.querySelector("#smartDoctorMount"));
      } else if (activeBuildMode === "planner" && window.SmartSuite && window.SmartSuite.renderLoadoutPlanner) {
        window.SmartSuite.renderLoadoutPlanner(el.querySelector("#smartPlannerMount"));
      }
      return;
    }

    const shortStageLabels = {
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
    const activeIdx = Math.max(0, data.stages.findIndex(s => s.id === stage.id));
    const recIdx = Math.max(0, data.stages.findIndex(s => s.id === recommendedStageId));
    const trackFillPct = data.stages.length > 1 ? (activeIdx / (data.stages.length - 1)) * 100 : 0;
    const prevTrackPct = lastBuildTrackPct;
    lastBuildTrackPct = trackFillPct;

    el.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-title">Сборки по классам (1.4.5+)</h2>
          <p class="page-subtitle">${esc(stage.name)} • клик по предмету открывает Terraria Wiki</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <div class="chip-row" style="margin:0;">
            <button type="button" class="chip active" data-build-mode="builds">Сборки по этапам</button>
            <button type="button" class="chip" data-build-mode="academy">🎓 Туториалы</button>
            <button type="button" class="chip" data-build-mode="doctor">🩺 Доктор сборки</button>
            <button type="button" class="chip" data-build-mode="planner">🧩 Кукла</button>
          </div>
          <button class="btn btn-sm btn-primary" id="btnAutoStage">${window.Icons.svg("sparkle")} Под мой этап</button>
          <button class="btn btn-sm" id="btnHowToPlayClass" title="Открыть подробный туториал и подклассы для «${esc(cls.name)}»">🎓 Как играть?</button>
          <span class="tag tag-gold">Перековка: ${esc(cls.reforge)}</span>
        </div>
      </div>

      <div class="class-tabs">
        ${data.classes.map(c => `
          <button class="class-tab ${c.id === cls.id ? "active" : ""}" style="--cls-color:${c.color}" data-build-class="${c.id}">
            <div class="sprite-slot sm">${window.Icons.classSprite(c.id, 22, c.name)}</div>
            <div style="text-align:left;">
              <div style="font-weight:700;color:#fff;">${esc(c.name)}</div>
              <div style="font-size:11px;color:var(--text-dim);">${esc(c.reforge.split(" ")[0])}</div>
            </div>
          </button>
        `).join("")}
      </div>

      <!-- Smart World + Character Stage Context Bar -->
      <div class="glass-card build-context-bar">
        <div class="build-context-left">
          <div class="build-ctx-chip ${prog.usedSource === "world" || prog.usedSource === "both" ? "is-primary" : ""}">
            <span class="build-ctx-lbl">Мир:</span>
            <strong>${prog.hasWorldProgress
              ? esc(prog.worldStageShort)
              : (prog.isRemoteWorld ? "Мир друга (нет .wld)" : "Не привязан")}</strong>
          </div>
          ${prog.hasPlayer ? `
            <div class="build-ctx-chip ${prog.usedSource === "player" || prog.usedSource === "both" ? "is-primary" : ""}"
                 title="${prog.playerEvidence.length ? esc("Определено по: " + prog.playerEvidence.join(", ")) : "Синхронизированный персонаж .plr"}">
              <span class="build-ctx-lbl">Персонаж ${esc(prog.playerName || "")}:</span>
              <strong>${esc(prog.playerStageShort)}</strong>
              ${prog.playerEvidence.length ? `<span class="build-ctx-ev">(${esc(prog.playerEvidence.slice(0, 2).join(", "))})</span>` : ""}
            </div>
            ${prog.playerClassId ? `
              <div class="build-ctx-chip" title="${prog.playerClassEvidence.length ? esc("Класс по экипировке: " + prog.playerClassEvidence.join(", ")) : ""}">
                <span class="build-ctx-lbl">Класс:</span>
                <strong>${esc(prog.playerClassLabel)}</strong>
                ${prog.playerClassId !== cls.id ? `
                  <button type="button" class="btn btn-sm build-ctx-switch" id="btnSwitchPlayerClass">Выбрать</button>
                ` : `<span class="tag tag-accent" style="padding:0 6px;font-size:10px;">активен</span>`}
              </div>
            ` : ""}
          ` : `
            <div class="build-ctx-chip is-warn">
              <span class="build-ctx-lbl">Персонаж (.plr):</span>
              <span>не привязан</span>
              <button type="button" class="btn btn-sm btn-primary build-ctx-switch" id="btnBuildLinkPlr">Подключить .plr</button>
            </div>
          `}
        </div>
        <div class="build-source-pills" title="По чему подбирать рекомендуемый этап сборки">
          <button type="button" class="chip build-src-chip ${buildStageSource === "auto" ? "active" : ""}" data-stage-source="auto">Авто</button>
          <button type="button" class="chip build-src-chip ${buildStageSource === "world" ? "active" : ""}" data-stage-source="world">Мир</button>
          <button type="button" class="chip build-src-chip ${buildStageSource === "player" ? "active" : ""}" data-stage-source="player" ${!prog.hasPlayer ? "disabled style='opacity:.45'" : ""}>Персонаж</button>
        </div>
      </div>

      <!-- Progression Path Stepper -->
      <div class="glass-card stage-path-card">
        <div class="stage-path">
          <div class="stage-path-track">
            <div class="stage-path-fill" id="stagePathFill" style="width:${prevTrackPct}%"></div>
          </div>
          ${data.stages.map((s, idx) => {
            const isActive = s.id === stage.id;
            const isRec = s.id === recommendedStageId;
            const isPassed = idx < recIdx;
            return `
              <button class="stage-node ${isActive ? "active" : ""} ${isRec ? "recommended" : ""} ${isPassed ? "passed" : ""}"
                      data-build-stage="${s.id}" title="${esc(s.name)}">
                <span class="stage-dot num">${idx + 1}</span>
                <span class="stage-label">${esc(shortStageLabels[s.id] || s.name)}</span>
              </button>
            `;
          }).join("")}
        </div>
      </div>

      ${(() => {
        const allBuildItems = [...build.armor, ...build.weapons, ...build.accessories];
        const seenWks = new Set();
        let ownedBuildCnt = 0;
        let equippedBuildCnt = 0;
        let totalBuildCnt = 0;
        const missingBuildItems = [];
        allBuildItems.forEach(raw => {
          const wk = cleanWikiName(raw);
          const normKey = wk.toLowerCase();
          if (!wk || seenWks.has(normKey)) return;
          seenWks.add(normKey);
          totalBuildCnt++;
          const eqNow = window.App.isItemEquipped ? window.App.isItemEquipped(raw, wk) : false;
          const own = window.App.getOwnedInfo ? window.App.getOwnedInfo(raw, wk) : null;
          if (eqNow) {
            equippedBuildCnt++;
            ownedBuildCnt++;
          } else if (own && own.count > 0) {
            ownedBuildCnt++;
          } else {
            missingBuildItems.push({ name: wk, wiki: wk, target: 1 });
          }
        });
        const readyPct = totalBuildCnt ? Math.round((ownedBuildCnt / totalBuildCnt) * 100) : 0;

        const renderBuildBtn = (item) => {
          const wk = cleanWikiName(item);
          const eqNow = window.App.isItemEquipped ? window.App.isItemEquipped(item, wk) : false;
          const own = window.App.getOwnedInfo ? window.App.getOwnedInfo(item, wk) : null;
          const hasAny = eqNow || Boolean(own && own.count > 0);
          const pinned = window.App.hasFarmGoal ? window.App.hasFarmGoal(wk) : false;
          const locTip = eqNow
            ? "Надето / в хотбаре прямо сейчас (.plr)"
            : (own && own.locations && own.locations.length ? `У тебя: x${own.count} (${own.locations.join(", ")})` : "");
          return `
            <div class="build-item-wrap ${hasAny ? "is-owned" : ""} ${eqNow ? "is-equipped" : ""}">
              <button class="build-item-btn ${hasAny ? "is-owned" : ""} ${eqNow ? "is-equipped" : ""}" data-open-wiki="${esc(wk)}" ${locTip ? `title="${esc(locTip)}"` : ""}>
                <span class="item-mini-slot">${window.Icons.titleSprite(wk, 34, false)}</span>
                <span class="build-item-text">${esc(item)}</span>
                ${eqNow
                  ? `<span class="build-equipped-badge" title="${esc(locTip)}">Надето</span>`
                  : (own ? `<span class="build-own-badge num" title="${esc(locTip)}">✓${own.count > 1 ? ` x${own.count}` : ""}</span>` : "")}
              </button>
              <button class="build-pin-btn ${pinned ? "pinned" : ""}" type="button" data-pin-goal="${esc(wk)}" title="${pinned ? "Убрать из целей фарма" : "Добавить в цели фарма"}">${pinned ? "★" : "+"}</button>
            </div>
          `;
        };
        return `
          <div class="glass-card build-readiness-card">
            <div class="build-readiness-top">
              <div>
                <div class="build-readiness-title">
                  Готовность сборки: <strong class="num" style="color:${readyPct >= 75 ? "var(--accent)" : (readyPct >= 35 ? "var(--gold)" : "#fff")};">${ownedBuildCnt} / ${totalBuildCnt}</strong>
                  <span class="tag ${readyPct === 100 ? "tag-accent" : ""}" style="margin-left:6px;font-size:11px;">${readyPct}%</span>
                  ${equippedBuildCnt > 0 ? `<span class="tag tag-blue num" style="margin-left:4px;font-size:11px;">Надето: ${equippedBuildCnt}</span>` : ""}
                </div>
                <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">
                  Проверяются экипировка и инвентарь персонажа (.plr), а также подписанные сундуки мира
                </div>
              </div>
              ${missingBuildItems.length > 0 ? `
                <button type="button" class="btn btn-sm btn-primary" id="btnBuildAddMissing">
                  ${window.Icons.svg("plus")} Недостающее в цели фарма (${missingBuildItems.length})
                </button>
              ` : `
                <span class="tag tag-accent">Вся сборка собрана ✓</span>
              `}
            </div>
            <div class="progress-bar" style="height:7px;margin-top:9px;">
              <div class="progress-fill" style="width:${readyPct}%"></div>
            </div>
          </div>

          <div class="build-grid">
            <div class="card build-box">
              <h4>Броня</h4>
              <div class="build-items">${build.armor.map(renderBuildBtn).join("")}</div>
            </div>
            <div class="card build-box">
              <h4>Оружие</h4>
              <div class="build-items">${build.weapons.map(renderBuildBtn).join("")}</div>
            </div>
            <div class="card build-box">
              <h4>Аксессуары</h4>
              <div class="build-items">${build.accessories.map(renderBuildBtn).join("")}</div>
            </div>
          </div>
        `;
      })()}

      ${(build.styles && build.styles.length) ? `
        <div class="build-styles-section">
          <div class="build-styles-head">Варианты стилей и почему это сильно</div>
          <div class="build-styles-grid">
            ${build.styles.map(st => `
              <div class="glass-card build-style-card">
                <div class="build-style-name">${esc(st.name)}</div>
                <div class="build-style-pick">${esc(st.pick)}</div>
                <div class="build-style-why">${esc(st.why)}</div>
              </div>
            `).join("")}
          </div>
        </div>
      ` : ""}

      <div class="tip-box" style="margin-top:14px;">
        <strong>Совет для этапа «${esc(stage.name)}»:</strong> ${esc(build.notes)}
      </div>
    `;

    const fillEl = el.querySelector("#stagePathFill");
    if (fillEl && prevTrackPct !== trackFillPct) {
      requestAnimationFrame(() => { fillEl.style.width = `${trackFillPct}%`; });
    }

    el.querySelectorAll("[data-build-mode]").forEach(btn => {
      btn.addEventListener("click", () => {
        activeBuildMode = btn.dataset.buildMode;
        if (activeBuildMode === "academy" && window.ClassAcademy && window.ClassAcademy.setAcademySection) {
          window.ClassAcademy.setAcademySection(activeBuildClass);
        }
        renderBuilds();
      });
    });
    const howPlayBtn = el.querySelector("#btnHowToPlayClass");
    if (howPlayBtn) {
      howPlayBtn.addEventListener("click", () => {
        activeBuildMode = "academy";
        if (window.ClassAcademy && window.ClassAcademy.setAcademySection) {
          window.ClassAcademy.setAcademySection(activeBuildClass);
        }
        renderBuilds();
      });
    }
    el.querySelectorAll("[data-build-class]").forEach(btn => {
      btn.addEventListener("click", () => {
        userPickedBuildClass = true;
        activeBuildClass = btn.dataset.buildClass;
        renderBuilds();
      });
    });
    el.querySelectorAll("[data-build-stage]").forEach(btn => {
      btn.addEventListener("click", () => { activeBuildStage = btn.dataset.buildStage; renderBuilds(); });
    });
    el.querySelectorAll("[data-stage-source]").forEach(btn => {
      btn.addEventListener("click", () => {
        const src = btn.dataset.stageSource;
        if (src === "player" && !prog.hasPlayer) return;
        buildStageSource = src;
        activeBuildStage = detectStageFromWorld(src);
        renderBuilds();
      });
    });
    const swClsBtn = el.querySelector("#btnSwitchPlayerClass");
    if (swClsBtn && prog.playerClassId) {
      swClsBtn.addEventListener("click", () => {
        userPickedBuildClass = true;
        activeBuildClass = prog.playerClassId;
        renderBuilds();
        window.App.toast(`Выбран класс персонажа: ${prog.playerClassLabel}`);
      });
    }
    const linkPlrBtn = el.querySelector("#btnBuildLinkPlr");
    if (linkPlrBtn) {
      linkPlrBtn.addEventListener("click", () => window.App.showSyncHubModal("player"));
    }
    el.querySelector("#btnAutoStage").addEventListener("click", () => {
      const freshProg = window.App.getProgressionInfo
        ? window.App.getProgressionInfo({ source: buildStageSource })
        : prog;
      activeBuildStage = freshProg.stageId;
      if (freshProg.playerClassId && !userPickedBuildClass) {
        activeBuildClass = freshProg.playerClassId;
      }
      renderBuilds();
      if (!freshProg.hasWorldProgress && !freshProg.hasPlayer) {
        window.App.toast("Привяжите .plr персонажа или .wld мир, чтобы определить этап");
      } else if (freshProg.usedSource === "player") {
        window.App.toast(`Этап «${freshProg.stageShort}» подобран по персонажу «${freshProg.playerName || ".plr"}»`);
      } else if (freshProg.usedSource === "both") {
        window.App.toast(`Этап «${freshProg.stageShort}» подтверждён миром и персонажем`);
      } else {
        window.App.toast(`Этап «${freshProg.stageShort}» подобран по прогрессу мира`);
      }
    });
    el.querySelectorAll("[data-pin-goal]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const wk = btn.dataset.pinGoal;
        window.App.toggleFarmGoal(wk, wk, 1);
      });
    });
    const addMissingBtn = el.querySelector("#btnBuildAddMissing");
    if (addMissingBtn) {
      addMissingBtn.addEventListener("click", () => {
        const allItems = [...build.armor, ...build.weapons, ...build.accessories];
        const seen = new Set();
        const missing = [];
        allItems.forEach(raw => {
          const wk = cleanWikiName(raw);
          const k = wk.toLowerCase();
          if (!wk || seen.has(k)) return;
          seen.add(k);
          const own = window.App.getOwnedInfo ? window.App.getOwnedInfo(raw, wk) : null;
          if (!own || own.count <= 0) missing.push({ name: wk, wiki: wk, target: 1 });
        });
        if (window.App.addFarmGoalsBulk) window.App.addFarmGoalsBulk(missing);
      });
    }
  }

  /* =========================================================
     4. NPCS & PYLONS VIEW
     ========================================================= */
  function calculateHappiness(biomeId, npcIds) {
    const all = window.TERRARIA_NPCS.list;
    const unique = [];
    const seen = new Set();
    for (const id of npcIds) {
      const n = all.find(x => x.id === id);
      if (n && !seen.has(n.id)) { seen.add(n.id); unique.push(n); }
    }

    return unique.map(npc => {
      let mult = 1.0;
      const reasons = [];
      const others = unique.filter(o => o.id !== npc.id);
      if (others.length <= 2) {
        mult *= 0.95;
        reasons.push("Уединение (≤3 НИПа): -5% цены");
      } else {
        const extra = others.length - 2;
        mult *= Math.pow(1.05, extra);
        reasons.push(`Теснота (+${extra}): +${Math.round((Math.pow(1.05, extra) - 1) * 100)}%`);
      }
      if (npc.loveBiome === biomeId) { mult *= 0.88; reasons.push("Любимый биом: -12%"); }
      else if (npc.likeBiome === biomeId) { mult *= 0.94; reasons.push("Нравится биом: -6%"); }
      else if (npc.dislikeBiome === biomeId) { mult *= 1.06; reasons.push("Не нравится биом: +6%"); }
      else if (npc.hateBiome === biomeId) { mult *= 1.12; reasons.push("Ненавидит биом: +12%"); }

      for (const other of others) {
        if (npc.id === "princess") { mult *= 0.88; reasons.push(`Любит ${other.name}: -12%`); }
        else if (other.id === "princess") { mult *= 0.94; reasons.push("Нравится Принцесса: -6%"); }
        else if (npc.loveNpc.includes(other.name)) { mult *= 0.88; reasons.push(`Любит ${other.name}: -12%`); }
        else if (npc.likeNpc.includes(other.name)) { mult *= 0.94; reasons.push(`Нравится ${other.name}: -6%`); }
        else if (npc.dislikeNpc.includes(other.name)) { mult *= 1.06; reasons.push(`Не нравится ${other.name}: +6%`); }
        else if (npc.hateNpc.includes(other.name)) { mult *= 1.12; reasons.push(`Ненавидит ${other.name}: +12%`); }
      }
      mult = Math.max(0.75, Math.min(1.5, mult));
      return { npc, pricePct: Math.round(mult * 100), canSellPylon: npc.sellsPylon && mult <= 0.90, reasons };
    });
  }

  function renderNpcs() {
    const el = document.getElementById("view-npcs");
    const data = window.TERRARIA_NPCS;
    const biomeMap = Object.fromEntries(data.biomes.map(b => [b.id, b.name]));

    let bodyHtml = "";
    if (activeNpcSubTab === "pylons") {
      bodyHtml = `
        <div class="tip-box" style="margin-bottom:14px;">
          <strong>Правило пилонов:</strong> торговец продаёт пилон при цене <strong>≤ 90%</strong>. Дома в деревне — в пределах 25 блоков, между деревнями — минимум 120 блоков. В <strong>1.4.5</strong> НИПы могут приходить временно даже без свободного дома.
        </div>
        <div class="pylon-grid">
          ${data.optimalPylons.map(p => `
            <div class="card">
              <div style="font-size:15.5px;font-weight:700;color:#fff;margin-bottom:9px;">${esc(p.biomeName)}</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:9px;">
                ${p.npcs.map(name => `<button class="wiki-link-chip" data-open-wiki="${esc(name)}">${window.Icons.titleSprite(name, 18, true)} ${esc(name)}</button>`).join("")}
              </div>
              <div style="font-size:12.5px;color:var(--accent);margin-bottom:5px;">${esc(p.benefit)}</div>
              <div style="font-size:12px;color:var(--text-dim);">${esc(p.alt)}</div>
            </div>
          `).join("")}
        </div>
      `;
    } else if (activeNpcSubTab === "calc") {
      const results = calculateHappiness(calcBiome, calcNpcs);
      const npcOptions = `<option value="">— Пусто —</option>` +
        data.list.map(n => `<option value="${n.id}">${esc(n.name)}</option>`).join("");
      bodyHtml = `
        <div class="card">
          <div style="font-weight:700;margin-bottom:10px;color:#fff;">Выберите биом и соседей (в пределах 25 блоков):</div>
          <div class="calc-controls">
            <select id="calcBiomeSelect" class="calc-select">
              ${data.biomes.map(b => `<option value="${b.id}" ${b.id === calcBiome ? "selected" : ""}>${esc(b.name)}</option>`).join("")}
            </select>
            ${[0, 1, 2, 3].map(idx => `<select class="calc-select calc-npc-slot" data-slot="${idx}">${npcOptions}</select>`).join("")}
          </div>
          <div class="calc-results">
            ${results.length ? results.map(r => {
              const cls = r.pricePct <= 90 ? "happy-good" : r.pricePct <= 100 ? "happy-mid" : "happy-bad";
              return `
                <div class="happy-card ${r.canSellPylon ? "pylon-yes" : ""}">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                    <strong style="font-size:15px;color:#fff;">${esc(r.npc.name)}</strong>
                    <span class="happy-price num ${cls}">${r.pricePct}%</span>
                  </div>
                  <div style="margin-bottom:8px;">
                    ${r.canSellPylon
                      ? `<span class="tag tag-accent">Продаст пилон</span>`
                      : !r.npc.sellsPylon
                        ? `<span class="tag">Нет магазина</span>`
                        : `<span class="tag tag-hp">Нужно ≤ 90%</span>`}
                  </div>
                  <ul style="margin:0;padding-left:16px;font-size:12px;color:var(--text-dim);">
                    ${r.reasons.map(rs => `<li>${esc(rs)}</li>`).join("")}
                  </ul>
                </div>
              `;
            }).join("") : `<div style="color:var(--text-dim);">Выберите хотя бы одного НИПа.</div>`}
          </div>
        </div>
      `;
    } else if (activeNpcSubTab === "villages") {
      bodyHtml = `<div id="smartVillagesMount"></div>`;
    } else {
      const q = npcSearchQuery.trim().toLowerCase();
      const filtered = data.list.filter(n =>
        !q || n.name.toLowerCase().includes(q) || n.role.toLowerCase().includes(q) || n.condition.toLowerCase().includes(q)
      );
      bodyHtml = `
        <div style="margin-bottom:12px;">
          <input id="npcSearchInput" class="form-input" style="max-width:420px;" type="text" placeholder="Фильтр НИПов (например: перековка, провода, очиститель)..." value="${esc(npcSearchQuery)}" />
        </div>
        <div class="npc-table-grid">
          ${filtered.map(n => `
            <div class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:10px;">
                <div style="display:flex;align-items:center;gap:10px;">
                  <span class="item-mini-slot">${window.Icons.titleSprite(n.wiki, 34, true)}</span>
                  <strong style="font-size:15px;color:#fff;">${esc(n.name)}</strong>
                </div>
                <button class="btn btn-sm btn-wiki" data-open-wiki="${esc(n.wiki)}">Вики</button>
              </div>
              <div style="font-size:12.5px;color:var(--text-dim);margin-bottom:5px;"><strong>Условие:</strong> ${esc(n.condition)}</div>
              <div style="font-size:12.5px;color:var(--text);margin-bottom:9px;"><strong>Польза:</strong> ${esc(n.role)}</div>
              <div style="display:flex;flex-wrap:wrap;gap:5px;">
                ${n.likeBiome ? `<span class="tag tag-accent">Биом: ${biomeMap[n.likeBiome] || n.likeBiome}</span>` : ""}
                ${n.dislikeBiome ? `<span class="tag tag-hp">Не любит: ${biomeMap[n.dislikeBiome] || n.dislikeBiome}</span>` : ""}
                ${n.loveNpc.length ? `<span class="tag tag-purple">Любит: ${esc(n.loveNpc.join(", "))}</span>` : ""}
              </div>
            </div>
          `).join("")}
        </div>
      `;
    }

    el.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-title">НИПы и пилоны</h2>
          <p class="page-subtitle">Оптимальные деревни для скидок, интерактивный калькулятор счастья и условия заселения</p>
        </div>
      </div>
      <div class="chip-row">
        <button class="chip ${activeNpcSubTab === "pylons" ? "active" : ""}" data-npc-tab="pylons">Схема пилонов</button>
        <button class="chip ${activeNpcSubTab === "villages" ? "active" : ""}" data-npc-tab="villages">🏠 Мои деревни (.wld)</button>
        <button class="chip ${activeNpcSubTab === "calc" ? "active" : ""}" data-npc-tab="calc">Калькулятор счастья</button>
        <button class="chip ${activeNpcSubTab === "list" ? "active" : ""}" data-npc-tab="list">Все НИПы (${data.list.length})</button>
      </div>
      ${bodyHtml}
    `;

    if (activeNpcSubTab === "villages" && window.SmartSuite && window.SmartSuite.renderWorldVillages) {
      window.SmartSuite.renderWorldVillages(el.querySelector("#smartVillagesMount"));
    }

    el.querySelectorAll("[data-npc-tab]").forEach(btn => {
      btn.addEventListener("click", () => { activeNpcSubTab = btn.dataset.npcTab; renderNpcs(); });
    });
    if (activeNpcSubTab === "calc") {
      const bSel = el.querySelector("#calcBiomeSelect");
      if (bSel) bSel.addEventListener("change", () => { calcBiome = bSel.value; renderNpcs(); });
      el.querySelectorAll(".calc-npc-slot").forEach(sel => {
        const idx = Number(sel.dataset.slot);
        sel.value = calcNpcs[idx] || "";
        sel.addEventListener("change", () => { calcNpcs[idx] = sel.value; renderNpcs(); });
      });
    }
    const searchInp = el.querySelector("#npcSearchInput");
    if (searchInp) {
      searchInp.addEventListener("input", () => {
        npcSearchQuery = searchInp.value;
        const pos = searchInp.selectionStart;
        renderNpcs();
        const nextInp = document.getElementById("npcSearchInput");
        if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
      });
    }
  }

  /* =========================================================
     5. GUIDES VIEW (POTIONS / SHIMMER / FISHING / EVENTS)
     ========================================================= */
  function renderGuides() {
    const el = document.getElementById("view-guides");
    const g = window.TERRARIA_GUIDES;
    let bodyHtml = "";

    if (activeGuideSubTab === "potions") {
      const q = potionSearch.trim().toLowerCase();
      const filtered = g.potions.filter(p => {
        if (potionFilter !== "all" && p.cat !== potionFilter) return false;
        if (q && !p.name.toLowerCase().includes(q) && !p.effect.toLowerCase().includes(q) && !p.recipe.toLowerCase().includes(q)) return false;
        return true;
      });
      const runningTimers = window.App.getActiveTimers ? window.App.getActiveTimers() : {};
      const fmtMin = (sec) => `${Math.floor(sec / 60)}:${String(Math.ceil(sec) % 60).padStart(2, "0")}`;
      bodyHtml = `
        <div class="card timer-bar-card" style="margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
            <strong style="color:#fff;">Таймеры баффов и времени суток</strong>
            <span style="font-size:12px;color:var(--text-dim);">Активный таймер всегда виден в верхней панели и подаст сигнал по завершении</span>
          </div>
          <div class="timer-presets-grid">
            ${BUFF_TIMER_PRESETS.map(tp => {
              const act = runningTimers[tp.id];
              const defTxt = fmtMin(tp.seconds);
              const curTxt = act ? fmtMin(act.leftSec) : defTxt;
              return `
                <button class="timer-preset-card ${act ? "active" : ""}" type="button" data-start-timer="${esc(tp.id)}">
                  <span class="item-mini-slot" style="width:36px;height:36px;">${window.Icons.titleSprite(tp.wiki, 26, true)}</span>
                  <span class="timer-preset-info">
                    <span class="timer-preset-name">${esc(tp.label)}</span>
                    <span class="timer-preset-hint">${esc(tp.hint)}</span>
                  </span>
                  <strong class="timer-preset-time num" data-timer-live="${esc(tp.id)}" data-timer-default="${esc(defTxt)}">${curTxt}</strong>
                </button>
              `;
            }).join("")}
          </div>
        </div>

        <div class="card" style="margin-bottom:14px;border-color:rgba(245,185,66,0.35);">
          <div style="font-weight:700;color:var(--gold);margin-bottom:8px;">Золотой набор зелий на сложного босса</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:6px;font-size:12.5px;color:var(--text);">
            ${g.bossPotionKit.map(x => `<div>• ${esc(x)}</div>`).join("")}
          </div>
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px;">
          <input id="potionSearchInp" class="form-input" style="max-width:300px;" placeholder="Поиск зелья или травы..." value="${esc(potionSearch)}" />
          <div class="chip-row" style="margin:0;">
            <button class="chip ${potionFilter === "all" ? "active" : ""}" data-pot-cat="all">Все</button>
            <button class="chip ${potionFilter === "combat" ? "active" : ""}" data-pot-cat="combat">Боевые</button>
            <button class="chip ${potionFilter === "survival" ? "active" : ""}" data-pot-cat="survival">Выживание</button>
            <button class="chip ${potionFilter === "mobility" ? "active" : ""}" data-pot-cat="mobility">Мобильность</button>
            <button class="chip ${potionFilter === "utility" ? "active" : ""}" data-pot-cat="utility">Фарм / Кооп</button>
            <button class="chip ${potionFilter === "fishing" ? "active" : ""}" data-pot-cat="fishing">Рыбалка</button>
          </div>
        </div>

        <div class="guide-grid">
          ${filtered.map(p => `
            <div class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
                <div style="display:flex;align-items:center;gap:9px;min-width:0;">
                  <span class="item-mini-slot">${window.Icons.titleSprite(p.wiki, 32, true)}</span>
                  <strong style="color:#fff;">${esc(p.name)}</strong>
                </div>
                <div style="display:flex;gap:6px;align-items:center;flex-shrink:0;">
                  <span class="tag num">${esc(p.duration)}</span>
                  <button class="btn btn-sm btn-wiki" data-open-wiki="${esc(p.wiki)}">Вики</button>
                </div>
              </div>
              <div style="color:var(--accent);font-size:13px;margin-bottom:6px;">${esc(p.effect)}</div>
              <div style="font-size:12px;color:var(--text-dim);"><strong>Рецепт:</strong> ${esc(p.recipe)}</div>
            </div>
          `).join("")}
        </div>
      `;
    } else if (activeGuideSubTab === "fishing") {
      const pMeta = window.App.getState().playerMeta;
      bodyHtml = `
        ${pMeta ? `
          <div class="live-meta-banner">
            <div><strong>${esc(pMeta.name)}</strong> • Выполнено квестов Рыбака: <strong class="num" style="color:var(--gold);font-size:15px;">${pMeta.anglerQuests || 0}</strong></div>
            <span class="tag tag-gold">${(pMeta.anglerQuests || 0) >= 30 ? "Золотая удочка открыта!" : `До Золотой удочки: ${30 - (pMeta.anglerQuests || 0)} кв.`}</span>
          </div>
        ` : ""}
        <div class="card" style="margin-bottom:14px;">
          <h4 style="margin:0 0 8px;color:var(--blue);">Главные правила рыбалки</h4>
          <ul style="margin:0;padding-left:18px;color:var(--text);font-size:13px;">
            ${g.fishing.rules.map(r => `<li style="margin-bottom:5px;">${esc(r)}</li>`).join("")}
          </ul>
        </div>
        <div class="card" style="margin-bottom:14px;">
          <h4 style="margin:0 0 8px;color:var(--gold);">Награды за квесты Рыбака</h4>
          <div style="overflow-x:auto;">
            <table class="data-table">
              <thead><tr><th>Этап</th><th>Награда</th></tr></thead>
              <tbody>${g.fishing.quests.map(q => `<tr><td><strong>${esc(q.count)}</strong></td><td>${esc(q.reward)}</td></tr>`).join("")}</tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <h4 style="margin:0 0 8px;color:var(--accent);">Биомные ящики и ценный лут</h4>
          <div style="overflow-x:auto;">
            <table class="data-table">
              <thead><tr><th>Ящик</th><th>Дохардмод</th><th>Хардмод</th></tr></thead>
              <tbody>${g.fishing.crates.map(c => `<tr><td><strong>${esc(c.biome)}</strong></td><td>${esc(c.pre)}</td><td>${esc(c.hm)}</td></tr>`).join("")}</tbody>
            </table>
          </div>
        </div>
      `;
    } else if (activeGuideSubTab === "shimmer") {
      const pMeta = window.App.getState().playerMeta;
      const wMeta = window.App.getActiveWorld().gameMeta;
      const pUp = (pMeta && pMeta.upgrades) || {};
      const wUp = (wMeta && wMeta.worldUpgrades) || {};
      const statusMap = {
        "Живой кристалл": pMeta ? pUp.usedAegisCrystal : null,
        "Тайный кристалл": pMeta ? pUp.usedArcaneCrystal : null,
        "Эгида": pMeta ? pUp.usedAegisFruit : null,
        "Амброзия": pMeta ? pUp.usedAmbrosia : null,
        "Липкий червь": pMeta ? pUp.usedGummyWorm : null,
        "Жемчужина галактики": pMeta ? pUp.usedGalaxyPearl : null,
        "Передовая боевая техника: том II": wMeta ? wUp.combatBook2 : null,
        "Ранцевый мешок торговца": wMeta ? wUp.peddlersSatchel : null
      };
      bodyHtml = `
        <div class="tip-box" style="margin-bottom:14px;border-left-color:var(--purple);background:var(--purple-dim);">
          <strong>Где найти Мерцание (Эфир):</strong> ${esc(g.shimmer.location)}
          <button class="btn btn-sm btn-wiki" style="margin-left:8px;" data-open-wiki="Мерцание">Статья Вики</button>
        </div>
        <div class="card" style="margin-bottom:14px;">
          <h4 style="margin:0 0 10px;color:var(--purple);">Все 8 перманентных улучшений</h4>
          <div style="overflow-x:auto;">
            <table class="data-table">
              <thead><tr><th>Статус</th><th>Что бросить</th><th>Результат</th><th>Постоянный бонус</th></tr></thead>
              <tbody>
                ${g.shimmer.permanentUpgrades.map(u => {
                  const st = statusMap[u.output];
                  const badge = st === true ? `<span class="tag tag-accent">Есть</span>` : st === false ? `<span class="tag">Нет</span>` : `<span class="tag" style="opacity:.5;">—</span>`;
                  const inWiki = cleanWikiName(u.input);
                  return `<tr><td>${badge}</td><td><button class="wiki-link-chip" data-open-wiki="${esc(inWiki)}">${window.Icons.titleSprite(inWiki, 18, true)} ${esc(u.input)}</button></td><td><strong style="color:var(--purple);">${esc(u.output)}</strong></td><td>${esc(u.effect)}</td></tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <h4 style="margin:0 0 10px;color:var(--accent);">Полезные трансмутации</h4>
          <div class="guide-grid">
            ${g.shimmer.usefulTransmutations.map(t => `
              <div style="background:var(--bg-2);border:1px solid var(--border);border-radius:10px;padding:11px 13px;">
                <div style="font-weight:700;color:#fff;margin-bottom:4px;">${esc(t.from)}</div>
                <div style="color:var(--accent);font-size:13px;">→ ${esc(t.to)}</div>
              </div>
            `).join("")}
          </div>
        </div>
      `;
    } else if (activeGuideSubTab === "hardmode") {
      const world = window.App.getActiveWorld();
      const hmMap = world.hardmodeChecklist || {};
      const ownSum = window.App.getOwnedSummary ? window.App.getOwnedSummary() : null;
      const plrHp = (ownSum && ownSum.player && ownSum.player.linked) ? (ownSum.player.statLifeMax || 0) : 0;
      const groups = g.hardmodePrep || [];

      const evalItem = (it) => {
        let autoDone = false;
        let autoNote = "";
        if (it.autoHp && plrHp >= it.autoHp) {
          autoDone = true;
          autoNote = `Авто (${plrHp} HP)`;
        } else if (it.autoItem && window.App.getOwnedInfo) {
          const info = window.App.getOwnedInfo(it.autoItem, it.autoAlt || "");
          if (info && info.count > 0) {
            autoDone = true;
            autoNote = `Авто (${info.name})`;
          }
        }
        const manual = !!hmMap[it.id];
        return { done: autoDone || manual, autoDone, autoNote, manual };
      };

      let totalItems = 0;
      let doneItems = 0;
      groups.forEach(gr => gr.items.forEach(it => {
        totalItems++;
        if (evalItem(it).done) doneItems++;
      }));
      const hmPct = totalItems ? Math.round((doneItems / totalItems) * 100) : 0;
      const isAlreadyHm = !!(world.gameMeta && world.gameMeta.hardMode) || (world.defeatedBosses || []).includes("wall_of_flesh");

      bodyHtml = `
        <div class="card hm-prep-banner" style="margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
            <div>
              <strong style="font-size:16px;color:#fff;">Готовность к Хардмоду (перед Стеной Плоти)</strong>
              <div style="font-size:12.5px;color:var(--text-dim);margin-top:2px;">
                ${isAlreadyHm ? "Мир уже в Хардмоде — можно использовать как чеклист, что ещё доделать." : "Сделайте ключевые дела до убийства Стены Плоти, пока мобы и заражение не усилились."}
              </div>
            </div>
            <span class="tag tag-accent num" style="font-size:13px;">${doneItems} / ${totalItems} (${hmPct}%)</span>
          </div>
          <div class="progress-bar" style="height:8px;"><div class="progress-fill" style="width:${hmPct}%"></div></div>
        </div>

        <div class="hm-prep-groups">
          ${groups.map(gr => `
            <div class="card hm-prep-group">
              <h4 style="margin:0 0 10px;color:#fff;">${esc(gr.group)}</h4>
              <div class="hm-prep-list">
                ${gr.items.map(it => {
                  const st = evalItem(it);
                  return `
                    <div class="hm-prep-row ${st.done ? "is-done" : ""}">
                      <button type="button" class="team-task-check ${st.done ? "checked" : ""}" data-hm-toggle="${esc(it.id)}" title="${st.autoDone ? "Автоматически найдено в .plr" : "Отметить выполненным"}">
                        ${st.done ? window.Icons.svg("check") : ""}
                      </button>
                      <div class="hm-prep-body" data-hm-toggle="${esc(it.id)}">
                        <div class="hm-prep-title">
                          <span>${esc(it.title)}</span>
                          ${st.autoDone ? `<span class="tag tag-owned" style="font-size:10px;padding:1px 6px;">✓ ${esc(st.autoNote)}</span>` : ""}
                        </div>
                        <div class="hm-prep-hint">${esc(it.hint)}</div>
                      </div>
                      ${it.wiki ? `<button type="button" class="btn btn-sm btn-wiki" data-open-wiki="${esc(it.wiki)}">Вики</button>` : ""}
                    </div>
                  `;
                }).join("")}
              </div>
            </div>
          `).join("")}
        </div>
      `;
    } else if (activeGuideSubTab === "defense") {
      const world = window.App.getActiveWorld();
      const ownSum = window.App.getOwnedSummary ? window.App.getOwnedSummary() : null;
      const plrHp = (ownSum && ownSum.player && ownSum.player.linked && ownSum.player.statLifeMax > 0) ? ownSum.player.statLifeMax : 400;
      const useDiff = defCalc.diff || world.difficulty || "expert";
      const baseHp = defCalc.maxHp !== null ? defCalc.maxHp : plrHp;
      const presets = g.defenseCalcPresets || [];

      const diffMult = useDiff === "master" ? 1.0 : (useDiff === "expert" ? 0.75 : 0.5);
      const diffLabels = { classic: "Классика (50%)", expert: "Эксперт (75%)", master: "Мастер (100%)" };
      const bonusDef = (defCalc.buffs.ironskin ? 8 : 0) + (defCalc.buffs.bast ? 5 : 0) + (defCalc.buffs.food ? 4 : 0);
      const totalDef = Math.max(0, defCalc.defense + bonusDef);
      const drPct = (defCalc.buffs.wormScarf ? 17 : 0) + (defCalc.buffs.endurance ? 10 : 0) + (defCalc.buffs.frozenShell ? 25 : 0);
      const effectiveHp = Math.round(baseHp * (defCalc.buffs.lifeforce ? 1.2 : 1.0));
      const blockedByDef = Math.ceil(totalDef * diffMult);
      const afterDef = Math.max(1, defCalc.incoming - blockedByDef);
      const finalDmg = Math.max(1, Math.round(afterDef * (1 - drPct / 100)));
      const mitigated = Math.max(0, defCalc.incoming - finalDmg);
      const mitigatedPct = defCalc.incoming > 0 ? Math.round((mitigated / defCalc.incoming) * 100) : 0;
      const hitsToDie = Math.max(1, Math.ceil(effectiveHp / finalDmg));
      const oneHitPct = Math.min(100, Math.round((finalDmg / Math.max(1, effectiveHp)) * 100));

      bodyHtml = `
        <div class="def-calc-grid">
          <div class="card def-calc-controls">
            <h4 style="margin:0 0 12px;color:#fff;">Параметры персонажа и атаки</h4>

            <div class="def-calc-field-row">
              <div class="form-field" style="margin:0;flex:1;">
                <label>Сложность мира</label>
                <div class="chip-row" style="margin:0;">
                  ${["classic", "expert", "master"].map(d => `
                    <button type="button" class="chip ${useDiff === d ? "active" : ""}" data-def-diff="${d}">${diffLabels[d]}</button>
                  `).join("")}
                </div>
              </div>
            </div>

            <div class="def-calc-sliders">
              <label class="def-slider-box">
                <div class="def-slider-head"><span>Базовая защита (броня + аксы)</span><strong class="num">${defCalc.defense}</strong></div>
                <input id="defCalcDefense" type="range" min="0" max="150" value="${defCalc.defense}" />
              </label>

              <label class="def-slider-box">
                <div class="def-slider-head"><span>Базовое здоровье (HP)</span><strong class="num">${baseHp} HP</strong></div>
                <input id="defCalcHp" type="range" min="100" max="500" step="20" value="${baseHp}" />
              </label>

              <label class="def-slider-box">
                <div class="def-slider-head"><span>Урон атаки врага</span><strong class="num">${defCalc.incoming}</strong></div>
                <input id="defCalcIncoming" type="range" min="10" max="500" step="2" value="${defCalc.incoming}" />
              </label>
            </div>

            <div style="margin-top:12px;">
              <div style="font-size:12px;color:var(--text-dim);margin-bottom:7px;">Баффы защиты и снижения урона (DR):</div>
              <div class="chip-row" style="margin:0;">
                ${[
                  { k: "ironskin", lbl: "+8 Железная кожа" },
                  { k: "bast", lbl: "+5 Статуя Бастет" },
                  { k: "food", lbl: "+4 Изысканная еда" },
                  { k: "wormScarf", lbl: "−17% Шарф-червь" },
                  { k: "endurance", lbl: "−10% Выносливость" },
                  { k: "frozenShell", lbl: "−25% Замор. щит (<50% HP)" },
                  { k: "lifeforce", lbl: "+20% Жизненная сила" }
                ].map(b => `
                  <button type="button" class="chip ${defCalc.buffs[b.k] ? "active" : ""}" data-def-buff="${b.k}">${b.lbl}</button>
                `).join("")}
              </div>
            </div>

            <div style="margin-top:14px;">
              <div style="font-size:12px;color:var(--text-dim);margin-bottom:7px;">Пресеты атак боссов (авто-масштаб под сложность):</div>
              <div class="def-presets-grid">
                ${presets.map(pr => `
                  <button type="button" class="def-preset-btn ${defCalc.presetId === pr.id ? "active" : ""}" data-def-preset="${esc(pr.id)}">
                    <span>${esc(pr.name)}</span>
                    <strong class="num">${pr.dmg[useDiff]}</strong>
                  </button>
                `).join("")}
              </div>
            </div>
          </div>

          <div class="card def-calc-summary">
            <h4 style="margin:0 0 12px;color:#fff;">Итог выживаемости</h4>
            <div class="def-result-hero">
              <div class="def-result-block">
                <span class="def-res-lbl">Урон за 1 удар</span>
                <div class="def-res-big num" style="color:${oneHitPct >= 40 ? "#fca5a5" : (oneHitPct >= 22 ? "var(--gold)" : "var(--accent)")};">
                  ${finalDmg}
                  <span class="def-res-orig">из ${defCalc.incoming}</span>
                </div>
              </div>
              <div class="def-result-block">
                <span class="def-res-lbl">Выдержишь ударов</span>
                <div class="def-res-big num" style="color:${hitsToDie <= 3 ? "#fca5a5" : (hitsToDie <= 5 ? "var(--gold)" : "var(--accent)")};">
                  ${hitsToDie}
                  <span class="def-res-orig">при ${effectiveHp} HP</span>
                </div>
              </div>
            </div>

            <div class="def-hp-visual">
              <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-dim);margin-bottom:5px;">
                <span>Потеря HP за 1 попадание</span>
                <strong class="num" style="color:#fff;">−${oneHitPct}% HP</strong>
              </div>
              <div class="def-hp-bar">
                <div class="def-hp-remain" style="width:${Math.max(0, 100 - oneHitPct)}%"></div>
                <div class="def-hp-hit" style="width:${oneHitPct}%"></div>
              </div>
            </div>

            <div class="def-breakdown">
              <div class="def-bd-row"><span>Итоговая защита</span><strong class="num">${totalDef} (${defCalc.defense} + ${bonusDef})</strong></div>
              <div class="def-bd-row"><span>Поглощено защитой (×${diffMult})</span><strong class="num" style="color:var(--accent);">−${blockedByDef} урона</strong></div>
              <div class="def-bd-row"><span>Снижение урона (DR)</span><strong class="num" style="color:var(--purple);">−${drPct}%</strong></div>
              <div class="def-bd-row"><span>Суммарно заблокировано</span><strong class="num" style="color:var(--gold);">−${mitigated} (${mitigatedPct}%)</strong></div>
            </div>

            <div class="tip-box" style="margin-top:12px;">
              <strong>Формула Terraria 1.4.5:</strong> сначала защита вычитает <code>ceil(Защита × ${diffMult})</code>, и только потом применяется процентное снижение урона (Шарф-червь, Выносливость, Замороженный щит).
            </div>
          </div>
        </div>
      `;
    } else if (activeGuideSubTab === "reforge") {
      const rf = window.TERRARIA_REFORGES || { categories: [], samplePricesGold: [] };
      const cats = rf.categories || [];
      const curCat = cats.find(c => c.id === reforgeCat) || cats[0];
      const mult = (reforgeHappy ? 0.75 : 1.0) * (reforgeDiscountCard ? 0.8 : 1.0);
      const discPct = Math.round((1 - mult) * 100);
      const perRollGold = Math.max(0.05, reforgeBaseGold * mult);
      const est15Gold = perRollGold * 15;
      const est30Gold = perRollGold * 30;

      const fmtCoins = (goldVal) => {
        const totalCopper = Math.max(0, Math.round(goldVal * 10000));
        const p = Math.floor(totalCopper / 1000000);
        const g = Math.floor((totalCopper % 1000000) / 10000);
        const s = Math.floor((totalCopper % 10000) / 100);
        const parts = [];
        if (p > 0) parts.push(`<span class="coin-p">${p} пл.</span>`);
        if (g > 0 || p > 0) parts.push(`<span class="coin-g">${g} зол.</span>`);
        if (s > 0 && p === 0) parts.push(`<span class="coin-s">${s} сер.</span>`);
        return parts.length ? parts.join(" ") : `<span class="coin-s">0 зол.</span>`;
      };

      const pMeta = window.App.getState().playerMeta;
      const totals = (pMeta && pMeta.itemTotals) || {};
      const cCopper = Number(totals["71"] || totals[71] || 0);
      const cSilver = Number(totals["72"] || totals[72] || 0);
      const cGold = Number(totals["73"] || totals[73] || 0);
      const cPlat = Number(totals["74"] || totals[74] || 0);
      const walletGold = cPlat * 100 + cGold + cSilver / 100 + cCopper / 10000;
      const affordRolls = perRollGold > 0 ? Math.floor(walletGold / perRollGold) : 0;

      bodyHtml = `
        <div class="reforge-layout">
          <div class="card reforge-guide-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
              <h4 style="margin:0;color:#fff;">Лучшие модификаторы Гоблина-инженера</h4>
              <button class="btn btn-sm btn-wiki" data-open-wiki="Модификаторы">${window.Icons.svg("book")} Таблица на Вики</button>
            </div>
            <div class="chip-row" style="margin:0 0 12px;">
              ${cats.map(c => `
                <button type="button" class="chip ${curCat && c.id === curCat.id ? "active" : ""}" data-reforge-cat="${esc(c.id)}">
                  ${esc(c.name)}
                </button>
              `).join("")}
            </div>
            ${curCat ? `
              <div class="reforge-hero">
                <div class="reforge-hero-head">
                  <span class="item-mini-slot">${window.Icons.titleSprite(curCat.icon, 32, true)}</span>
                  <div>
                    <div style="font-size:17px;font-weight:700;color:#fff;">${esc(curCat.name)}</div>
                    <div style="font-size:12px;color:var(--text-dim);">Кликните по любой категории выше, чтобы сравнить топ-1 и топ-2</div>
                  </div>
                </div>
                <div class="reforge-picks">
                  <div class="reforge-pick best">
                    <span class="tag tag-accent" style="font-size:10.5px;">ТОП-1 • ЛУЧШИЙ</span>
                    <div class="reforge-pick-name">${esc(curCat.best.ru)} <span class="reforge-pick-en">(${esc(curCat.best.en)})</span></div>
                    <div class="reforge-pick-stats">${esc(curCat.best.stats)}</div>
                  </div>
                  <div class="reforge-pick alt">
                    <span class="tag tag-gold" style="font-size:10.5px;">ТОП-2 • АЛЬТЕРНАТИВА</span>
                    <div class="reforge-pick-name">${esc(curCat.alt.ru)} <span class="reforge-pick-en">(${esc(curCat.alt.en)})</span></div>
                    <div class="reforge-pick-stats">${esc(curCat.alt.stats)}</div>
                  </div>
                </div>
                <div class="tip-box" style="margin-top:10px;">
                  <strong>Почему именно так:</strong> ${esc(curCat.why)}
                </div>
              </div>
            ` : ""}

            <div class="reforge-all-grid">
              ${cats.map(c => `
                <button type="button" class="reforge-mini-card ${curCat && c.id === curCat.id ? "active" : ""}" data-reforge-cat="${esc(c.id)}">
                  <span class="item-mini-slot" style="width:32px;height:32px;">${window.Icons.titleSprite(c.icon, 24, true)}</span>
                  <div style="min-width:0;text-align:left;">
                    <div style="font-size:12.5px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(c.name)}</div>
                    <div style="font-size:11.5px;color:var(--accent);">${esc(c.best.ru)} / ${esc(c.alt.ru)}</div>
                  </div>
                </button>
              `).join("")}
            </div>
          </div>

          <div class="card reforge-calc-card">
            <h4 style="margin:0 0 10px;color:#fff;">Калькулятор перековки и кошелёк</h4>

            <div style="font-size:12px;color:var(--text-dim);margin-bottom:6px;">Пресеты стоимости 1 перековки (без скидок):</div>
            <div class="chip-row" style="margin:0 0 12px;">
              ${(rf.samplePricesGold || []).map(sp => `
                <button type="button" class="chip ${Math.abs(reforgeBaseGold - sp.gold) < 0.01 ? "active" : ""}" data-reforge-price="${sp.gold}">
                  ${esc(sp.label)} (${sp.gold}з)
                </button>
              `).join("")}
            </div>

            <label class="def-slider-box" style="display:block;margin-bottom:12px;">
              <div class="def-slider-head">
                <span>Базовая цена 1 перековки</span>
                <strong class="num">${reforgeBaseGold} зол.</strong>
              </div>
              <input id="reforgePriceSlider" type="range" min="1" max="50" step="0.5" value="${reforgeBaseGold}" />
            </label>

            <div class="chip-row" style="margin:0 0 14px;">
              <button type="button" class="chip ${reforgeHappy ? "active" : ""}" id="btnReforgeHappy">Счастье Гоблина (Пещеры + Механик: −25%)</button>
              <button type="button" class="chip ${reforgeDiscountCard ? "active" : ""}" id="btnReforgeCard">Скидочная карта (−20%)</button>
            </div>

            <div class="def-breakdown">
              <div class="def-bd-row"><span>Суммарная скидка</span><strong class="num" style="color:var(--accent);">−${discPct}% (×${mult.toFixed(2)})</strong></div>
              <div class="def-bd-row"><span>Цена 1 перековки</span><strong class="num">${fmtCoins(perRollGold)}</strong></div>
              <div class="def-bd-row"><span>Ожидаемо до ТОП-1 (~15 кликов)</span><strong class="num">${fmtCoins(est15Gold)}</strong></div>
              <div class="def-bd-row"><span>С надёжным запасом (30 кликов)</span><strong class="num">${fmtCoins(est30Gold)}</strong></div>
            </div>

            <div class="reforge-wallet-box">
              ${pMeta ? `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <div>
                    <div style="font-size:12px;color:var(--text-dim);">Монеты в .plr (${esc(pMeta.name)}):</div>
                    <div class="num" style="font-size:16px;font-weight:700;margin-top:2px;">${fmtCoins(walletGold)}</div>
                  </div>
                  <div style="text-align:right;">
                    <div style="font-size:11.5px;color:var(--text-dim);">Хватит прямо сейчас на</div>
                    <strong class="num" style="font-size:20px;color:${affordRolls >= 15 ? "var(--accent)" : (affordRolls >= 5 ? "var(--gold)" : "#fca5a5")};">${affordRolls} перековок</strong>
                  </div>
                </div>
              ` : `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <span style="font-size:12.5px;color:var(--text-dim);">Привяжите .plr, чтобы видеть баланс монет и сколько перековок вы можете себе позволить</span>
                  <button type="button" class="btn btn-sm" id="btnReforgeLinkPlr">Привязать .plr</button>
                </div>
              `}
            </div>

            <div class="tip-box" style="margin-top:10px;">
              <strong>Лайфхак 1.4.5:</strong> поселите <strong>Гоблина-инженера + Механика</strong> (и при желании Красильщика) в <strong>Подземелье / Пещерах</strong> — это даёт максимальную скидку 25% без Скидочной карты (и 40% вместе с ней).
            </div>
          </div>
        </div>
      `;
    } else if (activeGuideSubTab === "dps") {
      bodyHtml = `<div id="proDpsMount"></div>`;
    } else if (activeGuideSubTab === "arenas") {
      bodyHtml = `<div id="proArenasMount"></div>`;
    } else if (activeGuideSubTab === "drops") {
      bodyHtml = `<div id="proDropsMount"></div>`;
    } else if (activeGuideSubTab === "mobility") {
      bodyHtml = `<div id="acadMobilityMount"></div>`;
    } else if (activeGuideSubTab === "seeds") {
      bodyHtml = `<div id="acadSeedsMount"></div>`;
    } else if (activeGuideSubTab === "farms") {
      bodyHtml = `<div id="acadFarmsMount"></div>`;
    } else {
      bodyHtml = `
        <div class="guide-grid">
          ${g.events.map(ev => `
            <div class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
                <strong style="font-size:15px;color:#fff;">${esc(ev.name)}</strong>
                <button class="btn btn-sm btn-wiki" data-open-wiki="${esc(ev.wiki)}">Вики</button>
              </div>
              <div style="margin-bottom:7px;"><span class="tag tag-blue">${esc(ev.stage)}</span></div>
              <div style="font-size:12.5px;color:var(--text-dim);margin-bottom:5px;"><strong>Запуск:</strong> ${esc(ev.trigger)}</div>
              <div style="font-size:12.5px;color:var(--text);"><strong>Лут:</strong> ${esc(ev.loot)}</div>
            </div>
          `).join("")}
        </div>
      `;
    }

    el.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-title">Зелья, Мерцание, Хардмод и калькулятор</h2>
          <p class="page-subtitle">Шпаргалка по баффам, таймерам, подготовке к Хардмоду, защите и перманентным улучшениям Эфира</p>
        </div>
      </div>
      <div class="chip-row">
        <button class="chip ${activeGuideSubTab === "potions" ? "active" : ""}" data-guide-tab="potions">Зелья и таймеры</button>
        <button class="chip ${activeGuideSubTab === "reforge" ? "active" : ""}" data-guide-tab="reforge">Перековка</button>
        <button class="chip ${activeGuideSubTab === "dps" ? "active" : ""}" data-guide-tab="dps">Калькулятор DPS</button>
        <button class="chip ${activeGuideSubTab === "arenas" ? "active" : ""}" data-guide-tab="arenas">Арены</button>
        <button class="chip ${activeGuideSubTab === "drops" ? "active" : ""}" data-guide-tab="drops">Охота за дропом</button>
        <button class="chip ${activeGuideSubTab === "mobility" ? "active" : ""}" data-guide-tab="mobility">Крылья и маунты</button>
        <button class="chip ${activeGuideSubTab === "seeds" ? "active" : ""}" data-guide-tab="seeds">Секретные сиды</button>
        <button class="chip ${activeGuideSubTab === "farms" ? "active" : ""}" data-guide-tab="farms">АФК-фермы</button>
        <button class="chip ${activeGuideSubTab === "hardmode" ? "active" : ""}" data-guide-tab="hardmode">К Хардмоду</button>
        <button class="chip ${activeGuideSubTab === "defense" ? "active" : ""}" data-guide-tab="defense">Калькулятор защиты</button>
        <button class="chip ${activeGuideSubTab === "shimmer" ? "active" : ""}" data-guide-tab="shimmer">Мерцание</button>
        <button class="chip ${activeGuideSubTab === "fishing" ? "active" : ""}" data-guide-tab="fishing">Рыбалка</button>
        <button class="chip ${activeGuideSubTab === "events" ? "active" : ""}" data-guide-tab="events">События</button>
      </div>
      ${bodyHtml}
    `;

    if (activeGuideSubTab === "dps" && window.ProTools) window.ProTools.renderDpsCalc(el.querySelector("#proDpsMount"));
    if (activeGuideSubTab === "arenas" && window.ProTools) window.ProTools.renderArenaBuilder(el.querySelector("#proArenasMount"));
    if (activeGuideSubTab === "drops" && window.ProTools) window.ProTools.renderDropHunter(el.querySelector("#proDropsMount"));
    if (activeGuideSubTab === "mobility" && window.ClassAcademy) window.ClassAcademy.renderMobility(el.querySelector("#acadMobilityMount"));
    if (activeGuideSubTab === "seeds" && window.ClassAcademy) window.ClassAcademy.renderSecretSeeds(el.querySelector("#acadSeedsMount"));
    if (activeGuideSubTab === "farms" && window.ClassAcademy) window.ClassAcademy.renderAfkFarms(el.querySelector("#acadFarmsMount"));

    el.querySelectorAll("[data-guide-tab]").forEach(btn => {
      btn.addEventListener("click", () => { activeGuideSubTab = btn.dataset.guideTab; renderGuides(); });
    });
    el.querySelectorAll("[data-pot-cat]").forEach(btn => {
      btn.addEventListener("click", () => { potionFilter = btn.dataset.potCat; renderGuides(); });
    });
    el.querySelectorAll("[data-start-timer]").forEach(btn => {
      btn.addEventListener("click", () => {
        const tp = BUFF_TIMER_PRESETS.find(x => x.id === btn.dataset.startTimer);
        if (!tp) return;
        window.App.startTimer(tp.id, tp.label, tp.seconds, tp.shortLabel);
        renderGuides();
      });
    });
    const potInp = el.querySelector("#potionSearchInp");
    if (potInp) {
      potInp.addEventListener("input", () => {
        potionSearch = potInp.value;
        const pos = potInp.selectionStart;
        renderGuides();
        const nextInp = document.getElementById("potionSearchInp");
        if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
      });
    }
    el.querySelectorAll("[data-hm-toggle]").forEach(node => {
      node.addEventListener("click", () => window.App.toggleHardmodeCheck(node.dataset.hmToggle));
    });
    el.querySelectorAll("[data-def-diff]").forEach(btn => {
      btn.addEventListener("click", () => {
        defCalc.diff = btn.dataset.defDiff;
        const pr = (g.defenseCalcPresets || []).find(x => x.id === defCalc.presetId);
        if (pr && pr.dmg[defCalc.diff]) defCalc.incoming = pr.dmg[defCalc.diff];
        renderGuides();
      });
    });
    el.querySelectorAll("[data-def-buff]").forEach(btn => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.defBuff;
        defCalc.buffs[k] = !defCalc.buffs[k];
        renderGuides();
      });
    });
    el.querySelectorAll("[data-def-preset]").forEach(btn => {
      btn.addEventListener("click", () => {
        const pr = (g.defenseCalcPresets || []).find(x => x.id === btn.dataset.defPreset);
        if (!pr) return;
        const d = defCalc.diff || window.App.getActiveWorld().difficulty || "expert";
        defCalc.presetId = pr.id;
        defCalc.incoming = pr.dmg[d] || pr.dmg.expert;
        renderGuides();
      });
    });
    const defSlider = el.querySelector("#defCalcDefense");
    if (defSlider) defSlider.addEventListener("input", () => { defCalc.defense = parseInt(defSlider.value, 10) || 0; renderGuides(); });
    const hpSlider = el.querySelector("#defCalcHp");
    if (hpSlider) hpSlider.addEventListener("input", () => { defCalc.maxHp = parseInt(hpSlider.value, 10) || 400; renderGuides(); });
    const incSlider = el.querySelector("#defCalcIncoming");
    if (incSlider) incSlider.addEventListener("input", () => { defCalc.incoming = parseInt(incSlider.value, 10) || 10; defCalc.presetId = null; renderGuides(); });

    el.querySelectorAll("[data-reforge-cat]").forEach(btn => {
      btn.addEventListener("click", () => { reforgeCat = btn.dataset.reforgeCat; renderGuides(); });
    });
    el.querySelectorAll("[data-reforge-price]").forEach(btn => {
      btn.addEventListener("click", () => { reforgeBaseGold = parseFloat(btn.dataset.reforgePrice) || 10; renderGuides(); });
    });
    const rfSlider = el.querySelector("#reforgePriceSlider");
    if (rfSlider) rfSlider.addEventListener("input", () => { reforgeBaseGold = parseFloat(rfSlider.value) || 1; renderGuides(); });
    const rfHappyBtn = el.querySelector("#btnReforgeHappy");
    if (rfHappyBtn) rfHappyBtn.addEventListener("click", () => { reforgeHappy = !reforgeHappy; renderGuides(); });
    const rfCardBtn = el.querySelector("#btnReforgeCard");
    if (rfCardBtn) rfCardBtn.addEventListener("click", () => { reforgeDiscountCard = !reforgeDiscountCard; renderGuides(); });
    const rfPlrBtn = el.querySelector("#btnReforgeLinkPlr");
    if (rfPlrBtn) rfPlrBtn.addEventListener("click", () => window.App.showSyncHubModal("player"));
  }

  /* =========================================================
     6. COMPACT TACTICAL MINI-OVERLAY HUD (SYNCED & MULTI-STYLE)
     ========================================================= */
  let hudActiveTab = "combat";
  let hudOpacityOpen = false;
  let hudWorldMenuOpen = false;

  function renderHudOverlay() {
    const root = document.getElementById("hudOverlayRoot");
    if (!root) return;
    const s = window.App.getState();
    const world = window.App.getActiveWorld();
    const worldsList = Object.values((s && s.worlds) || {});
    const diff = world.difficulty || "expert";
    const evil = world.evil || "corruption";
    const diffLabels = { classic: "Классика", expert: "Эксперт", master: "Мастер" };
    const defeated = new Set(world.defeatedBosses || []);
    const bosses = window.TERRARIA_BOSSES || [];
    const doneCount = bosses.filter(b => defeated.has(b.id)).length;
    const pct = bosses.length ? Math.round((doneCount / bosses.length) * 100) : 0;
    const isHardmode = defeated.has("wall_of_flesh") || !!(world.gameMeta && world.gameMeta.hardMode);
    const nextBoss = bosses.find(b => !defeated.has(b.id) && (b.evil === "both" || b.evil === evil))
      || bosses.find(b => !defeated.has(b.id));

    const timersObj = window.App.getActiveTimers ? window.App.getActiveTimers() : {};
    const timerList = Object.values(timersObj);
    const goals = window.App.getFarmGoals ? window.App.getFarmGoals() : [];
    const tasks = window.App.getTeamTasks ? window.App.getTeamTasks() : [];
    const openTasks = tasks.filter(t => !t.done);
    const live = window.App.getLiveServerStatus ? window.App.getLiveServerStatus() : null;
    const sess = window.App.getActiveSession ? window.App.getActiveSession() : { terrariaRunning: false, active: null };
    const detAct = sess && sess.active;
    const meta = world.gameMeta;
    const pMeta = s && s.playerMeta;
    const curWid = (meta && meta.worldId) || world.detectedWorldId || null;
    const detDiffers = !!(detAct && detAct.worldName && (
      (curWid && detAct.worldId && curWid !== detAct.worldId) ||
      (!curWid && (world.name || "").toLowerCase() !== detAct.worldName.toLowerCase())
    ));

    const onTop = window.App.getWindowOnTop ? window.App.getWindowOnTop() : false;
    const opPct = Math.round(((window.App.getWindowOpacity ? window.App.getWindowOpacity() : 1) || 1) * 100);
    const fmtMin = (sec) => {
      const sv = Math.max(0, Math.ceil(sec));
      return `${Math.floor(sv / 60)}:${String(sv % 60).padStart(2, "0")}`;
    };

    const syncStatusCls = (live && live.running)
      ? "is-live"
      : (detDiffers ? "is-mismatch" : (world.linkedSavePath ? "is-synced" : ""));
    const syncStatusTitle = (live && live.running)
      ? "LIVE-сервер активен"
      : (detDiffers
          ? `В игре сейчас другой мир: ${detAct.worldName}`
          : (world.linkedSavePath ? "Автосинхронизация с .wld активна" : "Локальный профиль (клик по имени мира для выбора)"));

    const { merged } = getMergedCraftMap();
    const trackedCrafts = (window.TERRARIA_CRAFTS || []).slice(0, 3).map(c => ({
      craft: c,
      stats: computeCraftProgress(c, merged)
    }));

    const dayInfo = (window.SmartSuite && window.SmartSuite.getWorldDayInfo)
      ? window.SmartSuite.getWorldDayInfo(world)
      : null;

    // Character vitals bar calculations
    const hpMax = (pMeta && pMeta.statLifeMax) || 0;
    const mpMax = (pMeta && pMeta.statManaMax) || 0;
    const hpBasePct = Math.min(100, (Math.min(hpMax, 400) / 500) * 100);
    const hpFruitPct = hpMax > 400 ? Math.min(20, ((hpMax - 400) / 500) * 100) : 0;

    let tabBodyHtml = "";
    if (hudActiveTab === "combat") {
      tabBodyHtml = `
        <!-- Hero Next Boss Card -->
        <div class="glass-card hud-card hud-boss-hero">
          <div class="hud-card-head">
            <span class="hud-card-label">Следующая цель</span>
            <span class="hud-prog-stat num">${doneCount}/${bosses.length} • ${pct}%</span>
          </div>
          <div class="hud-prog-track"><div class="hud-prog-fill" style="width:${pct}%"></div></div>
          ${nextBoss ? `
            <div class="hud-boss-row">
              <div class="hud-boss-avatar">${window.Icons.bossSprite(nextBoss.id, 34, nextBoss.name)}</div>
              <div class="hud-boss-info">
                <div class="hud-boss-name">${esc(nextBoss.name)}</div>
                <div class="hud-boss-meta">
                  <span class="hud-hp-chip num">${esc(nextBoss.hp[diff])} HP</span>
                  <span class="hud-stage-chip">${esc(nextBoss.stageLabel)}</span>
                </div>
              </div>
              <button type="button" class="btn btn-primary hud-beat-btn" id="hudBeatBoss" title="Отметить побеждённым">
                ${window.Icons.svg("check")}
                <span>Убит</span>
              </button>
            </div>
            <div class="hud-summon-line">${esc(nextBoss.summon)}</div>
          ` : `
            <div class="hud-all-done">🏆 Все сюжетные боссы побеждены!</div>
          `}
        </div>

        <!-- Character Vitals (.plr sync) -->
        <div class="glass-card hud-card hud-char-card">
          ${pMeta && pMeta.name ? `
            <div class="hud-card-head">
              <span class="hud-card-label">Персонаж • ${esc(pMeta.name)}</span>
              <span class="hud-char-nums num">❤ ${hpMax} &nbsp;✦ ${mpMax}</span>
            </div>
            <div class="hud-hp-bar">
              <div class="hud-hp-base" style="width:${hpBasePct.toFixed(1)}%"></div>
              ${hpFruitPct > 0 ? `<div class="hud-hp-fruit" style="width:${hpFruitPct.toFixed(1)}%"></div>` : ""}
            </div>
          ` : `
            <div class="hud-char-empty">
              <span>Персонаж .plr не привязан</span>
              <button type="button" class="chip" id="hudLinkPlrBtn">Привязать</button>
            </div>
          `}
        </div>

        <!-- Active Timers & Quick Presets -->
        <div class="glass-card hud-card">
          <div class="hud-card-head">
            <span class="hud-card-label">Таймеры баффов и ночи</span>
            ${timerList.length ? `<span class="hud-card-count num">${timerList.length} акт.</span>` : ""}
          </div>
          ${timerList.length ? `
            <div class="hud-timers-active">
              ${timerList.map(t => {
                const total = t.totalSeconds || 240;
                const fillPct = Math.max(0, Math.min(100, (t.leftSec / total) * 100));
                return `
                  <button type="button" class="hud-timer-row ${t.leftSec <= 30 ? "urgent" : ""}" data-hud-stop-timer="${esc(t.id)}" title="Клик — остановить">
                    <span class="hud-timer-fill" data-hud-timer-bar="${esc(t.id)}" style="width:${fillPct.toFixed(1)}%"></span>
                    <span class="hud-timer-lbl">${esc(t.shortLabel || t.label)}</span>
                    <strong class="hud-timer-val num" data-hud-timer-live="${esc(t.id)}">${fmtMin(t.leftSec)}</strong>
                  </button>
                `;
              }).join("")}
            </div>
          ` : ""}
          <div class="hud-quick-timers">
            <button type="button" class="chip" data-hud-start-timer="buff_4m">Баффы 4м</button>
            <button type="button" class="chip" data-hud-start-timer="buff_8m">Зелья 8м</button>
            <button type="button" class="chip" data-hud-start-timer="cycle_night">Ночь 9м</button>
            <button type="button" class="chip" data-hud-start-timer="cycle_day">День 15м</button>
          </div>
        </div>
      `;
    } else if (hudActiveTab === "farm") {
      tabBodyHtml = `
        <!-- Farm Goals with live progress bars -->
        <div class="glass-card hud-card">
          <div class="hud-card-head">
            <span class="hud-card-label">Цели фарма</span>
            <span class="hud-card-count num">${goals.length}</span>
          </div>
          ${goals.length ? `
            <div class="hud-goals-list">
              ${goals.slice(0, 10).map(g => {
                const own = window.App.getOwnedInfo ? window.App.getOwnedInfo(g.name, g.wiki) : null;
                const have = own ? own.count : 0;
                const tgt = g.target || 1;
                const done = have >= tgt;
                const gp = Math.min(100, Math.round((have / tgt) * 100));
                return `
                  <div class="hud-goal-row ${done ? "done" : ""}">
                    <span class="hud-goal-fill" style="width:${gp}%"></span>
                    <span class="item-mini-slot hud-goal-ico">${window.Icons.titleSprite(g.wiki, 18, true)}</span>
                    <span class="hud-goal-name">${esc(g.name)}</span>
                    <strong class="hud-goal-qty num ${done ? "is-done" : ""}">${have}/${tgt}</strong>
                    <button type="button" class="hud-goal-del" data-hud-del-goal="${esc(g.id)}" title="Убрать цель">×</button>
                  </div>
                `;
              }).join("")}
            </div>
          ` : `
            <div class="hud-empty-hint">Добавляйте предметы в «Цели фарма» на Главной, в Сборках или Вики — счётчики обновляются из .plr и сундуков.</div>
          `}
        </div>

        <!-- Tracked Big Crafts -->
        <div class="glass-card hud-card">
          <div class="hud-card-head">
            <span class="hud-card-label">Ключевые крафты</span>
            <span class="hud-card-count">авто из .plr / .wld</span>
          </div>
          <div class="hud-crafts-list">
            ${trackedCrafts.map(({ craft, stats }) => `
              <div class="hud-craft-row">
                <div class="hud-craft-top">
                  <span class="hud-craft-name">
                    ${window.Icons.craftSprite(craft.id, 18, craft.name)}
                    <span>${esc(craft.name)}</span>
                  </span>
                  <strong class="num hud-craft-pct">${stats.done}/${stats.total} (${stats.pct}%)</strong>
                </div>
                <div class="hud-prog-track sm"><div class="hud-prog-fill" style="width:${stats.pct}%"></div></div>
              </div>
            `).join("")}
          </div>
        </div>
      `;
    } else {
      tabBodyHtml = `
        <!-- World Time, Moon & Angler -->
        <div class="glass-card hud-card">
          <div class="hud-card-head">
            <span class="hud-card-label">Мир, Луна и Рыбак</span>
            ${dayInfo ? `<span class="hud-card-count">${dayInfo.dayTime ? "☀ День" : "🌙 Ночь"}</span>` : ""}
          </div>
          ${dayInfo ? `
            <div class="hud-world-day-grid">
              <div class="hud-day-box">
                <div class="hud-day-sub">Квест Рыбака</div>
                <div class="hud-day-val">${dayInfo.fish ? esc(dayInfo.fish.name) : "—"}</div>
                ${dayInfo.fish ? `<div class="hud-day-hint">${esc(dayInfo.fish.where)}</div>` : ""}
              </div>
              <div class="hud-day-box">
                <div class="hud-day-sub">Фаза Луны</div>
                <div class="hud-day-val">${dayInfo.moon.icon} ${esc(dayInfo.moon.name)}</div>
                <div class="hud-day-hint">Рыбалка ${esc(dayInfo.moon.fishMod)}</div>
              </div>
            </div>
          ` : `
            <div class="hud-empty-hint">Привяжите файл мира (.wld), чтобы видеть квест Рыбака, фазу Луны и время суток.</div>
          `}
        </div>

        <!-- Co-op Team Tasks -->
        <div class="glass-card hud-card">
          <div class="hud-card-head">
            <span class="hud-card-label">Задачи команды</span>
            <span class="hud-card-count num">${openTasks.length} акт.</span>
          </div>
          ${openTasks.length ? `
            <div class="hud-tasks-list">
              ${openTasks.slice(0, 6).map(t => `
                <button type="button" class="hud-task-row" data-hud-toggle-task="${esc(t.id)}" title="Отметить выполненной">
                  <span class="hud-task-check"></span>
                  <span class="hud-task-txt">${esc(t.text)}</span>
                  ${t.owner ? `<span class="hud-task-owner">${esc(t.owner)}</span>` : ""}
                </button>
              `).join("")}
            </div>
          ` : `
            <div class="hud-empty-hint">Нет активных задач команды</div>
          `}
        </div>

        <!-- Live Server Feed -->
        ${(live && live.running) ? `
          <div class="glass-card hud-card hud-live-card">
            <div class="hud-card-head">
              <span class="hud-card-label" style="color:#fca5a5;">● LIVE • ${esc(live.worldName || "Terraria")}</span>
              <span class="hud-card-count num">${(live.players || []).length} игр.</span>
            </div>
            ${(live.events && live.events.length) ? `
              <div class="hud-live-list">
                ${live.events.slice(-5).reverse().map(ev => `
                  <div class="hud-live-row">${esc(ev.title || ev.raw || "")}</div>
                `).join("")}
              </div>
            ` : `<div class="hud-empty-hint">Ожидание событий мира...</div>`}
          </div>
        ` : ""}
      `;
    }

    root.innerHTML = `
      <header class="hud-bar pywebview-drag-region">
        <div class="hud-bar-title pywebview-drag-region">
          <span class="hud-sync-dot ${syncStatusCls}" title="${esc(syncStatusTitle)}"></span>
          <button type="button" class="hud-world-trigger" id="hudWorldTrigger" title="Сменить мир или открыть синхронизацию">
            <span class="hud-world-name">${esc(world.name)}</span>
            <span class="hud-world-caret">▾</span>
          </button>
          <span class="hud-mini-badge diff-${esc(diff)}">${esc(diffLabels[diff] || diff)}</span>
          ${isHardmode ? `<span class="hud-mini-badge is-hm">ХМ</span>` : ""}
        </div>
        <div class="hud-bar-actions">
          <button type="button" class="hud-icon-btn" id="hudBtnSync" title="Обновить .wld и .plr">${window.Icons.svg("refresh")}</button>
          <button type="button" class="hud-icon-btn ${hudOpacityOpen ? "is-active" : ""}" id="hudBtnOpacity" title="Прозрачность окна (${opPct}%)">${window.Icons.svg("sliders")}</button>
          <button type="button" class="hud-icon-btn ${onTop ? "is-active" : ""}" id="hudBtnOnTop" title="${onTop ? "Открепить от игр" : "Закрепить поверх игры"}">${window.Icons.svg("pin")}</button>
          <button type="button" class="hud-icon-btn" id="hudBtnExpand" title="Развернуть в обычное окно">${window.Icons.svg("winMax")}</button>
          <button type="button" class="hud-icon-btn close" id="hudBtnClose" title="Закрыть">${window.Icons.svg("close")}</button>
        </div>
      </header>

      ${hudWorldMenuOpen ? `
        <div class="glass-card hud-world-drawer">
          <div class="hud-drawer-list">
            ${worldsList.map(w => {
              const wDone = (w.defeatedBosses || []).length;
              const isCur = w.id === world.id;
              return `
                <button type="button" class="hud-drawer-item ${isCur ? "active" : ""}" data-hud-select-world="${esc(w.id)}">
                  <span class="hud-drawer-name">${esc(w.name)}</span>
                  <span class="hud-drawer-meta num">${wDone}/${bosses.length}${w.linkedSavePath ? " • .wld" : ""}</span>
                </button>
              `;
            }).join("")}
          </div>
          <div class="hud-drawer-foot">
            <button type="button" class="chip" id="hudOpenSyncHub">Настроить .wld / .plr</button>
          </div>
        </div>
      ` : ""}

      ${hudOpacityOpen ? `
        <div class="hud-opacity-strip">
          <span class="hud-op-lbl">Прозрачность</span>
          <input id="hudOpacityRange" type="range" min="60" max="100" step="2" value="${opPct}" />
          <strong class="num hud-op-val" id="hudOpacityVal">${opPct}%</strong>
        </div>
      ` : ""}

      ${detDiffers ? `
        <div class="hud-mismatch-banner">
          <span class="hud-mismatch-txt">В игре: <strong>${esc(detAct.worldName)}</strong></span>
          <button type="button" class="btn btn-primary hud-mismatch-btn" id="hudSwitchDetected">Перейти</button>
        </div>
      ` : ""}

      <nav class="hud-tabs" role="tablist" aria-label="Разделы HUD">
        <button type="button" class="hud-tab-btn ${hudActiveTab === "combat" ? "active" : ""}" data-hud-tab="combat">
          ${window.Icons.svg("swords")}
          <span>Бой</span>
          <span class="hud-tab-pill num">${doneCount}/${bosses.length}</span>
        </button>
        <button type="button" class="hud-tab-btn ${hudActiveTab === "farm" ? "active" : ""}" data-hud-tab="farm">
          ${window.Icons.svg("tree")}
          <span>Фарм</span>
          ${goals.length ? `<span class="hud-tab-pill num">${goals.length}</span>` : ""}
        </button>
        <button type="button" class="hud-tab-btn ${hudActiveTab === "world" ? "active" : ""}" data-hud-tab="world">
          ${window.Icons.svg("globe")}
          <span>Мир</span>
          ${(live && live.running) ? `<span class="hud-tab-live"></span>` : (openTasks.length ? `<span class="hud-tab-pill num">${openTasks.length}</span>` : "")}
        </button>
      </nav>

      <div class="hud-scroll">
        ${tabBodyHtml}
      </div>
    `;

    // Bind Header & Drawer Controls
    const btnWorldTrigger = root.querySelector("#hudWorldTrigger");
    if (btnWorldTrigger) {
      btnWorldTrigger.addEventListener("click", (e) => {
        e.stopPropagation();
        hudWorldMenuOpen = !hudWorldMenuOpen;
        if (hudWorldMenuOpen) hudOpacityOpen = false;
        renderHudOverlay();
      });
    }
    root.querySelectorAll("[data-hud-select-world]").forEach(btn => {
      btn.addEventListener("click", async () => {
        hudWorldMenuOpen = false;
        if (window.App.selectWorld) await window.App.selectWorld(btn.dataset.hudSelectWorld);
      });
    });
    const btnSyncHub = root.querySelector("#hudOpenSyncHub");
    if (btnSyncHub) {
      btnSyncHub.addEventListener("click", async () => {
        hudWorldMenuOpen = false;
        await window.App.toggleHudMode();
        if (window.App.showSyncHubModal) window.App.showSyncHubModal("world");
      });
    }
    const btnLinkPlr = root.querySelector("#hudLinkPlrBtn");
    if (btnLinkPlr) {
      btnLinkPlr.addEventListener("click", async () => {
        await window.App.toggleHudMode();
        if (window.App.showSyncHubModal) window.App.showSyncHubModal("player");
      });
    }
    const btnSync = root.querySelector("#hudBtnSync");
    if (btnSync) {
      btnSync.addEventListener("click", async () => {
        btnSync.classList.add("is-spinning");
        if (window.App.forceSyncWorldAndPlayer) await window.App.forceSyncWorldAndPlayer();
        setTimeout(() => btnSync.classList.remove("is-spinning"), 420);
      });
    }
    const btnOpacity = root.querySelector("#hudBtnOpacity");
    if (btnOpacity) {
      btnOpacity.addEventListener("click", () => {
        hudOpacityOpen = !hudOpacityOpen;
        if (hudOpacityOpen) hudWorldMenuOpen = false;
        renderHudOverlay();
      });
    }
    const btnExpand = root.querySelector("#hudBtnExpand");
    if (btnExpand) btnExpand.addEventListener("click", () => window.App.toggleHudMode());
    const btnClose = root.querySelector("#hudBtnClose");
    if (btnClose) btnClose.addEventListener("click", () => {
      if (window.pywebview && window.pywebview.api && window.pywebview.api.close_window) {
        window.pywebview.api.close_window();
      } else {
        window.App.toggleHudMode();
      }
    });
    const btnPin = root.querySelector("#hudBtnOnTop");
    if (btnPin) btnPin.addEventListener("click", async () => {
      if (window.pywebview && window.pywebview.api && window.pywebview.api.toggle_on_top) {
        const ws = await window.pywebview.api.toggle_on_top();
        if (window.App.setWindowOnTopState) window.App.setWindowOnTopState(!!ws.onTop);
        window.App.toast(ws.onTop ? "HUD закреплён поверх игры" : "HUD откреплён");
        renderHudOverlay();
      }
    });
    const opRange = root.querySelector("#hudOpacityRange");
    const opVal = root.querySelector("#hudOpacityVal");
    if (opRange) {
      opRange.addEventListener("input", () => {
        const pctVal = parseInt(opRange.value, 10) || 100;
        if (opVal) opVal.textContent = `${pctVal}%`;
        window.App.setWindowOpacity(pctVal / 100, false);
      });
      opRange.addEventListener("change", () => {
        const pctVal = parseInt(opRange.value, 10) || 100;
        window.App.setWindowOpacity(pctVal / 100, true);
      });
    }
    const btnSwitchDet = root.querySelector("#hudSwitchDetected");
    if (btnSwitchDet && detAct) {
      btnSwitchDet.addEventListener("click", () => window.App.switchToDetectedWorld(detAct));
    }
    root.querySelectorAll("[data-hud-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        hudActiveTab = btn.dataset.hudTab;
        renderHudOverlay();
      });
    });
    const beatBtn = root.querySelector("#hudBeatBoss");
    if (beatBtn && nextBoss) {
      beatBtn.addEventListener("click", () => window.App.toggleBoss(nextBoss.id));
    }
    root.querySelectorAll("[data-hud-start-timer]").forEach(btn => {
      btn.addEventListener("click", () => {
        const tp = BUFF_TIMER_PRESETS.find(x => x.id === btn.dataset.hudStartTimer);
        if (tp) window.App.startTimer(tp.id, tp.label, tp.seconds, tp.shortLabel);
      });
    });
    root.querySelectorAll("[data-hud-stop-timer]").forEach(btn => {
      btn.addEventListener("click", () => window.App.stopTimer(btn.dataset.hudStopTimer));
    });
    root.querySelectorAll("[data-hud-del-goal]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (window.App.removeFarmGoal) window.App.removeFarmGoal(btn.dataset.hudDelGoal);
      });
    });
    root.querySelectorAll("[data-hud-toggle-task]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (window.App.toggleTeamTask) window.App.toggleTeamTask(btn.dataset.hudToggleTask);
      });
    });
  }

  /* =========================================================
     7. MISC / FUN TOOLS TAB (DUP, ITEM SPAWNER, SANDBOX, ROULETTE)
     ========================================================= */
  const MISC_PREFIXES = [
    { id: 0, label: "Без префикса" },
    { id: 81, label: "Легендарный (Ближний / Хлыст)" },
    { id: 82, label: "Нереальный (Дальний)" },
    { id: 83, label: "Мифический (Магия)" },
    { id: 59, label: "Божественный (Йо-йо / Универс.)" },
    { id: 57, label: "Безжалостный (Призыватель)" },
    { id: 65, label: "Охранный (+4 защиты, акс.)" },
    { id: 72, label: "Грозный (+4% урона, акс.)" },
    { id: 68, label: "Удачливый (+4% крит, акс.)" },
    { id: 76, label: "Стремительный (+4% скорость, акс.)" },
    { id: 15, label: "Лёгкий (Инструменты)" }
  ];

  const FUN_CHALLENGES = [
    "Без зелий лечения весь бой (только реген и сердечки)",
    "Только ОДНО выбранное оружие на весь бой — свайп запрещён!",
    "Без крыльев и полёта (только ботинки, прыжки и крюк)",
    "Арена в 1 уровень без платформ — чистый земляной пол",
    "Без зелий-баффов (разрешена только еда и костёр)",
    "Снять шлем и нагрудник — оставить только поножи и аксессуары",
    "Никаких уклонений щитом Ктулху / ниндзя — только бег",
    "Бой с перевёрнутой гравитацией (Зелье гравитации!)",
    "Каждый друг в команде обязан взять разный класс оружия",
    "После каждой смерти — поменять основное оружие на случайное из сундука",
    "Победить босса на вагонетке по рельсам туда-сюда",
    "Запрещён любой хотбарный предмет кроме 1 оружия и крюка",
    "Убить босса без единого NPC-помощника и Медсестры",
    "Только метательное / йо-йо / бумеранги на этот бой",
    "Кто первым умрёт — фармит травы на следующую партию зелий!",
    "Победить без света (без факелов на арене и без пета-фонарика)"
  ];

  async function refreshMiscPlrData() {
    miscPlrLoading = true;
    try {
      const resp = await fetch("/api/misc/plr-slots");
      if (resp.ok) miscPlrData = await resp.json();
    } catch (_) {}
    miscPlrLoading = false;
    renderMisc(false);
  }

  async function refreshMiscItems() {
    try {
      const resp = await fetch(`/api/misc/items?q=${encodeURIComponent(miscSearchQuery)}&limit=24`);
      if (resp.ok) {
        const d = await resp.json();
        miscSearchItems = d.items || [];
      }
    } catch (_) {}
    renderMisc(false);
  }

  async function runMiscPlrAction(payload) {
    if (miscBusy) return;
    miscBusy = true;
    try {
      const resp = await fetch("/api/misc/plr-edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка редактирования .plr");
      if (data.state && window.App.applyExternalState) {
        await window.App.applyExternalState(data.state);
      }
      await refreshMiscPlrData();
      window.App.toast(data.message || "Готово!");
    } catch (err) {
      window.App.toast("Ошибка: " + err.message);
    } finally {
      miscBusy = false;
    }
  }

  async function restoreMiscPlrBackup() {
    if (miscBusy) return;
    miscBusy = true;
    try {
      const resp = await fetch("/api/misc/plr-restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Ошибка отката");
      if (data.state && window.App.applyExternalState) {
        await window.App.applyExternalState(data.state);
      }
      await refreshMiscPlrData();
      window.App.toast(data.message || "Бэкап восстановлен!");
    } catch (err) {
      window.App.toast("Ошибка: " + err.message);
    } finally {
      miscBusy = false;
    }
  }

  function renderMisc(autoFetch = true) {
    const el = document.getElementById("view-misc");
    if (!el) return;
    if (autoFetch && !miscPlrData && !miscPlrLoading) {
      refreshMiscPlrData();
    }
    if (autoFetch && activeMiscSubTab === "spawner" && !miscSearchItems.length) {
      refreshMiscItems();
    }

    const d = miscPlrData || { linked: false, terrariaRunning: false, lastBackup: null, pendingEdits: [], slots: [] };
    const linked = !!d.linked;
    const plr = d.player || {};
    const slots = Array.isArray(d.slots) ? d.slots : [];
    const pendingEdits = Array.isArray(d.pendingEdits) ? d.pendingEdits : [];
    const filledSlots = slots.filter(s => s.id > 0 && s.stack > 0);
    const freeBagCount = slots.slice(0, 50).filter(s => s.id <= 0 || s.stack <= 0).length;

    const kindLabels = { hotbar: "Хотбар", bag: "Рюкзак", coins: "Монеты", ammo: "Патроны" };

    const anyReapplied = pendingEdits.some(e => (e.reappliedCount || 0) > 0);
    const safetyBanner = `
      <div class="misc-warn-banner ${pendingEdits.length ? "is-armed" : (d.terrariaRunning ? "is-running" : "is-ready")}">
        <div class="misc-warn-main">
          <strong style="color:${pendingEdits.length ? "#86efac" : (d.terrariaRunning ? "#fde68a" : "#86efac")};">
            ${pendingEdits.length
              ? (anyReapplied
                  ? `✅ Применено поверх сохранения Terraria (${pendingEdits.length}) — выходи в Главное меню и заходи в мир!`
                  : `⏳ Авто-применение готово (в очереди: ${pendingEdits.length}) — жми «Сохранить и выйти» в Terraria!`)
              : (d.terrariaRunning
                ? "⚡ Terraria запущена — работает мгновенный авто-перенакат поверх сейва (защита от OneDrive)"
                : "✓ Terraria закрыта — изменения записываются в .plr мгновенно!")}
          </strong>
          ${pendingEdits.length ? `
            <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px;">
              ${pendingEdits.slice(0, 4).map(e => `
                <span class="tag ${(e.reappliedCount || 0) > 0 ? "tag-accent" : "tag-gold"}" style="font-size:11px;padding:1px 7px;">
                  ${(e.reappliedCount || 0) > 0 ? "✅ " : "⏳ "}${esc(e.label)}
                </span>
              `).join("")}
            </div>
          ` : ""}
          ${d.terrariaRunning ? `
            <div class="misc-steps-hint">
              <span><strong>1.</strong> Выйди из мира (<em>Сохранить и выйти</em>) — Компаньон сам переприменит дюп поверх сохранения Terraria.</span>
              <span><strong>2.</strong> Нажми <strong>«Назад»</strong> в самое <strong>Главное меню</strong> Terraria (иначе игра держит старого персонажа в памяти!).</span>
              <span><strong>3.</strong> Снова выбери <em>Одиночная игра / Мультиплеер</em> → персонажа → мир.</span>
            </div>
          ` : `
            <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">
              Перед каждым изменением сохраняется точная копия .plr. Запускай Terraria и заходи в мир — предметы уже в рюкзаке.
            </div>
          `}
        </div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;align-items:center;">
          ${pendingEdits.length ? `<button type="button" class="btn btn-sm" id="btnMiscClearQueue">Сбросить очередь</button>` : ""}
          ${d.lastBackup ? `<button type="button" class="btn btn-sm" id="btnMiscRestore">⏪ Откатить .plr</button>` : ""}
          <button type="button" class="btn btn-sm" id="btnMiscRefresh">${window.Icons.svg("refresh")} Обновить</button>
          <button type="button" class="btn btn-sm" id="btnMiscPickPlr">${window.Icons.svg("link")} ${linked ? esc(plr.name || "Персонаж") : "Привязать .plr"}</button>
        </div>
      </div>
    `;

    let bodyHtml = "";

    if (activeMiscSubTab === "dup") {
      if (!linked) {
        bodyHtml = `
          <div class="card empty-state">
            <h3 style="margin:0 0 8px;color:#fff;">Привяжите персонажа (.plr)</h3>
            <p style="max-width:460px;margin:0 auto 14px;">Чтобы дюпать предметы, удваивать стаки или клонировать оружие/аксессуары, выберите свой файл <code>.plr</code>.</p>
            <button type="button" class="btn btn-primary" id="btnMiscLinkEmpty">Выбрать файл персонажа</button>
          </div>
        `;
      } else {
        const shownSlots = filledSlots.filter(s => miscSlotFilter === "all" || s.kind === miscSlotFilter);
        bodyHtml = `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
            <div class="chip-row" style="margin:0;">
              <button type="button" class="chip ${miscSlotFilter === "all" ? "active" : ""}" data-misc-filter="all">Все (${filledSlots.length})</button>
              <button type="button" class="chip ${miscSlotFilter === "hotbar" ? "active" : ""}" data-misc-filter="hotbar">Хотбар</button>
              <button type="button" class="chip ${miscSlotFilter === "bag" ? "active" : ""}" data-misc-filter="bag">Рюкзак</button>
              <button type="button" class="chip ${miscSlotFilter === "coins" ? "active" : ""}" data-misc-filter="coins">Монеты</button>
              <button type="button" class="chip ${miscSlotFilter === "ammo" ? "active" : ""}" data-misc-filter="ammo">Патроны</button>
            </div>
            <span class="tag num">Свободных ячеек: ${freeBagCount} / 50</span>
          </div>

          ${shownSlots.length ? `
            <div class="misc-slot-grid">
              ${shownSlots.map(s => `
                <div class="glass-card misc-slot-card">
                  <div class="misc-slot-top">
                    <span class="item-mini-slot">${window.Icons.itemSprite(s.id, s.en || s.name, 34, true)}</span>
                    <div style="flex:1;min-width:0;">
                      <div class="misc-slot-name" title="${esc(s.name)}">${esc(s.name)}</div>
                      <div class="misc-slot-meta">
                        <span class="num" style="color:var(--accent);font-weight:700;">x${s.stack}</span>
                        <span>• ${esc(kindLabels[s.kind] || s.kind)} #${s.slot + 1}</span>
                        ${s.prefixName ? `<span class="tag tag-gold" style="font-size:10px;padding:0 5px;">${esc(s.prefixName)}</span>` : ""}
                      </div>
                    </div>
                  </div>
                  <div class="misc-slot-actions">
                    <button type="button" class="btn btn-sm ${s.prefix > 0 ? "" : "btn-primary"}" data-dup-slot="${s.slot}" data-dup-mode="double" title="${s.prefix > 0 ? "Оружие/акс. не стакается — автоматически клонирует в свободный слот" : "Удвоить количество в этом слоте"}">×2</button>
                    <button type="button" class="btn btn-sm" data-dup-slot="${s.slot}" data-dup-mode="max" title="Сделать полный стак 9999">9999</button>
                    <button type="button" class="btn btn-sm ${s.prefix > 0 ? "btn-primary" : ""}" data-dup-slot="${s.slot}" data-dup-mode="clone" title="Скопировать предмет (с префиксом!) в свободный слот">Клон</button>
                    <button type="button" class="btn btn-sm misc-clear-btn" data-clear-slot="${s.slot}" title="Удалить предмет из этого слота">×</button>
                  </div>
                </div>
              `).join("")}
            </div>
          ` : `
            <div class="card empty-state" style="padding:36px;">В выбранной категории нет предметов.</div>
          `}
        `;
      }
    } else if (activeMiscSubTab === "spawner") {
      const liveSrvSp = window.App.getLiveServerStatus ? window.App.getLiveServerStatus() : null;
      const isTshockLive = !!(liveSrvSp && liveSrvSp.running && liveSrvSp.engine === "tshock");
      const onlinePlayers = (liveSrvSp && liveSrvSp.players) || [];
      const defaultPlrNick = onlinePlayers[0] || (plr && plr.name) || "";
      bodyHtml = `
        <div class="card misc-spawner-controls">
          <div class="misc-spawner-row">
            <input id="miscItemSearch" class="form-input" style="flex:1;min-width:220px;" placeholder="Название предмета (RU/EN) или ID — например: Зенит, Жезл раздора, 4956..." value="${esc(miscSearchQuery)}" />
            <div style="display:flex;align-items:center;gap:6px;">
              <label style="font-size:12px;color:var(--text-dim);">Кол-во:</label>
              <input id="miscGiveStackInp" class="form-input num" type="number" min="1" max="9999" value="${miscGiveStack}" style="width:84px;" />
            </div>
            <select id="miscGivePrefixSel" class="form-input" style="max-width:250px;">
              ${MISC_PREFIXES.map(pr => `<option value="${pr.id}" ${miscGivePrefix === pr.id ? "selected" : ""}>${esc(pr.label)}</option>`).join("")}
            </select>
          </div>
          ${isTshockLive ? `
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px;padding:8px 10px;border-radius:10px;background:rgba(16,185,129,0.12);border:1px solid rgba(52,211,153,0.38);">
              <span class="tag tag-accent">⚡ TShock LIVE активен</span>
              <span style="font-size:12px;color:var(--text);">Ник игрока для мгновенной выдачи /give без перезахода:</span>
              <input id="miscTshockPlayerInp" class="form-input" style="max-width:190px;padding:4px 9px;" value="${esc(defaultPlrNick)}" placeholder="Ник в игре..." />
            </div>
          ` : ""}
          <div class="chip-row" style="margin:8px 0 0;">
            ${[1, 10, 99, 999, 9999].map(n => `
              <button type="button" class="chip ${miscGiveStack === n ? "active" : ""}" data-misc-stack="${n}">x${n}</button>
            `).join("")}
            <span style="margin-left:auto;font-size:12px;color:var(--text-dim);">
              ${linked ? `Свободно ячеек в .plr: <strong class="num" style="color:#fff;">${freeBagCount}</strong>` : "Привяжите .plr, чтобы выдавать предметы"}
            </span>
          </div>
        </div>

        <div class="misc-spawner-grid">
          ${miscSearchItems.map(it => `
            <div class="glass-card misc-item-card">
              <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
                <span class="item-mini-slot">${window.Icons.itemSprite(it.id, it.en || it.ru, 34, true)}</span>
                <div style="min-width:0;">
                  <div class="misc-slot-name" title="${esc(it.ru)}">${esc(it.ru)}</div>
                  <div class="misc-slot-meta">${esc(it.en)} <span class="num" style="opacity:.65;">#${it.id}</span></div>
                </div>
              </div>
              <div style="display:flex;gap:5px;flex-shrink:0;">
                ${isTshockLive ? `<button type="button" class="btn btn-sm btn-primary" data-tshock-give="${it.id}" title="Мгновенно выдать в игре через TShock /give">⚡ Live</button>` : ""}
                <button type="button" class="btn btn-sm ${isTshockLive ? "" : "btn-primary"}" data-give-item="${it.id}" ${!linked ? "disabled" : ""}>В .plr</button>
              </div>
            </div>
          `).join("")}
        </div>
      `;
    } else if (activeMiscSubTab === "sandbox") {
      const up = plr.upgrades || {};
      const shCount = ["usedAegisCrystal", "usedArcaneCrystal", "usedAegisFruit", "usedAmbrosia", "usedGummyWorm", "usedGalaxyPearl"].filter(k => up[k]).length;
      const liveSrv = window.App.getLiveServerStatus ? window.App.getLiveServerStatus() : null;
      const liveOn = !!(liveSrv && liveSrv.running);
      const isTshock = !!(liveOn && liveSrv.engine === "tshock");
      const tshockAvail = !!(liveSrv && liveSrv.tshockAvailable);
      const tshockPathVal = (liveSrv && liveSrv.tshockPath) || (window.App.getState().tshockPath || "");
      const defNick = (liveSrv && liveSrv.players && liveSrv.players[0]) || (plr && plr.name) || "";
      bodyHtml = `
        <div class="card misc-live-panel" style="margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
            <div>
              <strong style="font-size:15px;color:#fff;">⚡ Управление миром в прямом эфире (без перезахода!)</strong>
              <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">
                ${liveOn
                  ? `Подключено к ${isTshock ? "TShock LIVE" : "Ванильному Живому серверу"} «${esc(liveSrv.worldName || "Terraria")}» — команды срабатывают в игре мгновенно`
                  : "Запустите мир через «Кооператив → Живой эфир», чтобы менять время суток, успокаивать воду и писать в чат прямо во время игры"}
              </div>
            </div>
            ${liveOn
              ? `<span class="tag tag-accent">● ${isTshock ? "TShock LIVE" : "LIVE активен"}</span>`
              : `<button type="button" class="btn btn-sm btn-primary" id="btnMiscOpenLive">Запустить Живой эфир</button>`}
          </div>
          <div class="chip-row" style="margin:0 0 10px;">
            <button type="button" class="btn btn-sm" data-live-cmd="dawn" ${!liveOn ? "disabled" : ""}>🌅 Рассвет (4:30)</button>
            <button type="button" class="btn btn-sm" data-live-cmd="noon" ${!liveOn ? "disabled" : ""}>☀️ Полдень (12:00)</button>
            <button type="button" class="btn btn-sm" data-live-cmd="dusk" ${!liveOn ? "disabled" : ""}>🌇 Начало ночи (19:30)</button>
            <button type="button" class="btn btn-sm" data-live-cmd="midnight" ${!liveOn ? "disabled" : ""}>🌙 Полночь (0:00)</button>
            <button type="button" class="btn btn-sm" data-live-cmd="settle" ${!liveOn ? "disabled" : ""}>💧 Успокоить жидкости</button>
            <button type="button" class="btn btn-sm" data-live-cmd="save" ${!liveOn ? "disabled" : ""}>💾 Сохранить мир</button>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <input id="miscLiveSayInp" class="form-input" placeholder="Отправить объявление всем в чат сервера..." ${!liveOn ? "disabled" : ""} />
            <button type="button" class="btn btn-sm btn-primary" id="btnMiscLiveSay" ${!liveOn ? "disabled" : ""}>Отправить</button>
          </div>

          <div class="pro-tshock-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
              <div>
                <strong style="color:#c084fc;font-size:13.5px;">🚀 TShock-режим (настоящий /give, /buff, /heal, /spawnmob в прямом эфире!)</strong>
                <div style="font-size:11.5px;color:var(--text-dim);">Друзья заходят с обычной Terraria без модов — укажите папку с TShock.Server.exe</div>
              </div>
              <button type="button" class="btn btn-sm" id="btnTshockDl">Скачать TShock (GitHub)</button>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px;">
              <input id="miscTshockPathInp" class="form-input" style="flex:1;min-width:220px;" value="${esc(tshockPathVal)}" placeholder="Путь к папке TShock или TShock.Server.exe..." />
              <button type="button" class="btn btn-sm" id="btnSaveTshockPath">Сохранить путь</button>
              <span class="tag ${tshockAvail ? "tag-accent" : ""}">${tshockAvail ? "TShock найден ✓" : "Не найден"}</span>
            </div>
            ${isTshock ? `
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                <input id="miscTsTargetNick" class="form-input" style="max-width:170px;" value="${esc(defNick)}" placeholder="Ник игрока..." />
                <button type="button" class="btn btn-sm btn-primary" data-ts-quick="heal">❤️ Полный отхил</button>
                <button type="button" class="btn btn-sm" data-ts-quick="buff_iron">🛡️ Железная кожа 10м</button>
                <button type="button" class="btn btn-sm" data-ts-quick="buff_swift">⚡ Стремительность 10м</button>
                <button type="button" class="btn btn-sm" data-ts-quick="godmode">✨ Режим бога</button>
                <button type="button" class="btn btn-sm" data-ts-quick="spawn_slime">👑 Призвать Короля слизней</button>
              </div>
            ` : ""}
          </div>
        </div>

        <div class="misc-sandbox-grid">
          <div class="glass-card misc-sandbox-card">
            <div class="misc-sb-ico">${window.Icons.titleSprite("Платиновая монета", 36, true)}</div>
            <div class="misc-sb-body">
              <strong>+999 Платиновых монет</strong>
              <p>Кладёт 999 Платины прямо в слот монет или рюкзака персонажа — хватит на миллион перековок у Гоблина.</p>
            </div>
            <button type="button" class="btn btn-primary" id="btnSbPlat" ${!linked ? "disabled" : ""}>Подкинуть 999 пл.</button>
          </div>

          <div class="glass-card misc-sandbox-card">
            <div class="misc-sb-ico">${window.Icons.titleSprite("Фрукт жизни", 36, true)}</div>
            <div class="misc-sb-body">
              <strong>Максимум HP и MP (500 / 200)</strong>
              <p>Текущие статы: <span class="num">${linked ? `${plr.statLifeMax || 0} HP / ${plr.statManaMax || 0} MP` : "—"}</span>. Мгновенно поднимает лимит здоровья и маны до капа.</p>
            </div>
            <button type="button" class="btn btn-primary" id="btnSbMaxStats" ${!linked ? "disabled" : ""}>Выставить 500/200</button>
          </div>

          <div class="glass-card misc-sandbox-card">
            <div class="misc-sb-ico">${window.Icons.titleSprite("Эгида", 36, true)}</div>
            <div class="misc-sb-body">
              <strong>Все 6 перманентных бонусов Мерцания</strong>
              <p>Сейчас открыто: <span class="num">${linked ? `${shCount}/6` : "—"}</span>. Активирует Живой/Тайный кристаллы, Эгиду, Амброзию, Червя и Жемчужину.</p>
            </div>
            <button type="button" class="btn btn-primary" id="btnSbShimmer" ${!linked ? "disabled" : ""}>Открыть все 6/6</button>
          </div>

          <div class="glass-card misc-sandbox-card">
            <div class="misc-sb-ico">${window.Icons.titleSprite("Золотая удочка", 36, true)}</div>
            <div class="misc-sb-body">
              <strong>30 квестов Рыбака</strong>
              <p>Сейчас выполнено: <span class="num">${linked ? (plr.anglerQuests || 0) : "—"}</span>. Ставит ровно 30 квестов для мгновенной разблокировки наград Рыбака.</p>
            </div>
            <button type="button" class="btn btn-primary" id="btnSbAngler" ${!linked ? "disabled" : ""}>Поставить 30 кв.</button>
          </div>
        </div>
      `;
    } else if (activeMiscSubTab === "scanner") {
      bodyHtml = `<div id="proScannerMount"></div>`;
    } else if (activeMiscSubTab === "recap") {
      bodyHtml = `<div id="proRecapMount"></div>`;
    } else {
      const classes = (window.TERRARIA_BUILDS && window.TERRARIA_BUILDS.classes) || [];
      bodyHtml = `
        <div class="misc-fun-grid">
          <div class="card">
            <h4 style="margin:0 0 6px;color:#fff;">🎲 Рулетка челленджей на босса</h4>
            <p style="margin:0 0 12px;font-size:12.5px;color:var(--text-dim);">Скучно убивать босса стандартно? Крутите рулетку — она выдаст случайный класс, босса и безумное условие боя!</p>
            <button type="button" class="btn btn-primary" id="btnRollChallenge">Крутить рулетку челленджа!</button>

            ${miscRouletteResult ? `
              <div class="roulette-stage">
                <div class="roulette-row">
                  <div class="sprite-slot">${window.Icons.bossSprite(miscRouletteResult.boss.id, 30, miscRouletteResult.boss.name)}</div>
                  <div>
                    <div style="font-size:11px;color:var(--text-dim);text-transform:uppercase;">Цель</div>
                    <strong style="font-size:16px;color:#fff;">${esc(miscRouletteResult.boss.name)}</strong>
                  </div>
                </div>
                <div class="roulette-row">
                  <div class="sprite-slot">${window.Icons.classSprite(miscRouletteResult.cls.id, 28, miscRouletteResult.cls.name)}</div>
                  <div>
                    <div style="font-size:11px;color:var(--text-dim);text-transform:uppercase;">Обязательный класс</div>
                    <strong style="font-size:16px;color:${miscRouletteResult.cls.color || "#fff"};">${esc(miscRouletteResult.cls.name)}</strong>
                  </div>
                </div>
                <div class="tip-box" style="margin:0;border-left-color:var(--gold);background:rgba(245,185,66,0.09);">
                  <strong>Условие челленджа:</strong> ${esc(miscRouletteResult.challenge)}
                </div>
              </div>
            ` : `
              <div class="roulette-stage empty">Нажмите кнопку выше, чтобы вытянуть случайный челлендж</div>
            `}
          </div>

          <div class="card">
            <h4 style="margin:0 0 6px;color:#fff;">🪙 Кооперативный жребий</h4>
            <p style="margin:0 0 10px;font-size:12.5px;color:var(--text-dim);">Выпал один Жезл раздора на троих или нужно решить, кто строит арену? Введите ники друзей через запятую:</p>
            <input id="miscLotteryInp" class="form-input" style="margin-bottom:10px;" value="${esc(miscLotteryNames)}" placeholder="Ники через запятую..." />
            <button type="button" class="btn btn-primary" id="btnRollLottery">Бросить жребий!</button>

            ${miscLotteryWinner ? `
              <div class="roulette-stage winner">
                <div style="font-size:11.5px;color:var(--text-dim);text-transform:uppercase;">Выбран жребием</div>
                <div style="font-size:24px;font-weight:800;color:var(--accent-bright);margin-top:4px;">🏆 ${esc(miscLotteryWinner)}</div>
              </div>
            ` : `
              <div class="roulette-stage empty">Победитель жребия появится здесь</div>
            `}
          </div>
        </div>
      `;
    }

    const MISC_TILES = [
      {
        id: "dup",
        title: "Дюп предметов",
        desc: "Удваивай стаки ×2, делай 9999 или клонируй оружие и аксессуары вместе с префиксом",
        badge: linked ? `Предметов: ${filledSlots.length}` : "Нужен .plr",
        accent: "emerald",
        spriteHtml: window.Icons.itemSprite(4131, "Void Bag", 68, false),
        miniSpriteHtml: window.Icons.itemSprite(4131, "Void Bag", 20, true)
      },
      {
        id: "spawner",
        title: "Выдача любого предмета",
        desc: "Поиск по всей базе 6 195+ предметов Terraria 1.4.5, выбор количества и лучшего модификатора",
        badge: "6 195+ предметов",
        accent: "cyan",
        spriteHtml: window.Icons.itemSprite(4956, "Zenith", 68, false),
        miniSpriteHtml: window.Icons.itemSprite(4956, "Zenith", 20, true)
      },
      {
        id: "sandbox",
        title: "Песочница и TShock",
        desc: "+999 Платины, 500 HP, 6/6 Мерцания + управление временем и TShock /give в прямом эфире",
        badge: linked ? `${plr.statLifeMax || 0} HP • Live` : "Чит и Live",
        accent: "gold",
        spriteHtml: window.Icons.itemSprite(1291, "Life Fruit", 64, false),
        miniSpriteHtml: window.Icons.itemSprite(1291, "Life Fruit", 20, true)
      },
      {
        id: "scanner",
        title: "Сканер мира и 100% очистка",
        desc: "Эфир (Мерцание), Храм, Святилища меча, карта мира .wld и поиск последних 1% заражения",
        badge: "Карта + X-Ray",
        accent: "teal",
        spriteHtml: window.Icons.itemSprite(779, "Clentaminator", 64, false),
        miniSpriteHtml: window.Icons.itemSprite(779, "Clentaminator", 20, true)
      },
      {
        id: "recap",
        title: "Итоги мира (Discord)",
        desc: "Красивая Liquid Glass PNG-карточка 1200×675 с прогрессом боссов, часами и хронологией",
        badge: "PNG для Discord",
        accent: "rose",
        spriteHtml: window.Icons.itemSprite(262, "Gold Crown", 64, false),
        miniSpriteHtml: window.Icons.itemSprite(262, "Gold Crown", 20, true)
      },
      {
        id: "fun",
        title: "Рулетка и жребий",
        desc: "Генератор безумных челленджей на боссов со случайным классом и жребий для коопа",
        badge: "16 челленджей",
        accent: "purple",
        spriteHtml: window.Icons.itemSprite(1326, "Rod of Discord", 64, false),
        miniSpriteHtml: window.Icons.itemSprite(1326, "Rod of Discord", 20, true)
      }
    ];

    if (!activeMiscSubTab) {
      el.innerHTML = `
        <div class="misc-hub-wrap">
          <div class="page-header" style="margin-bottom:14px;">
            <div>
              <h2 class="page-title">Прочее</h2>
              <p class="page-subtitle">Выберите инструмент — безопасный редактор .plr с автобэкапом и фановые фишки для коопа</p>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              ${d.lastBackup ? `<button type="button" class="btn btn-sm" id="btnMiscRestore">⏪ Откатить .plr</button>` : ""}
              <button type="button" class="btn btn-sm" id="btnMiscPickPlr">${window.Icons.svg("link")} ${linked ? esc(plr.name || "Персонаж") : "Привязать .plr"}</button>
            </div>
          </div>

          <div class="misc-hub-grid">
            ${MISC_TILES.map(t => `
              <button type="button" class="glass-card misc-hub-tile accent-${t.accent}" data-misc-tab="${t.id}">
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

      el.querySelectorAll("[data-misc-tab]").forEach(btn => {
        btn.addEventListener("click", () => {
          activeMiscSubTab = btn.dataset.miscTab;
          renderMisc(true);
        });
      });
      const btnPickHub = el.querySelector("#btnMiscPickPlr");
      if (btnPickHub) btnPickHub.addEventListener("click", () => window.App.showSyncHubModal("player"));
      const btnRestHub = el.querySelector("#btnMiscRestore");
      if (btnRestHub) btnRestHub.addEventListener("click", () => restoreMiscPlrBackup());
      return;
    }

    const activeTile = MISC_TILES.find(t => t.id === activeMiscSubTab) || MISC_TILES[0];

    el.innerHTML = `
      <div class="misc-sub-header">
        <button type="button" class="btn btn-sm misc-back-btn" id="btnMiscBack">
          ${window.Icons.svg("arrowLeft")} Прочее
        </button>
        <div class="misc-mini-switcher">
          ${MISC_TILES.map(t => `
            <button type="button" class="misc-mini-pill accent-${t.accent} ${activeMiscSubTab === t.id ? "active" : ""}" data-misc-tab="${t.id}">
              <span class="misc-mini-pill-ico">${t.miniSpriteHtml}</span>
              <span>${esc(t.title)}</span>
            </button>
          `).join("")}
        </div>
      </div>

      ${(activeMiscSubTab !== "fun" && activeMiscSubTab !== "scanner" && activeMiscSubTab !== "recap") ? safetyBanner : ""}

      ${bodyHtml}
    `;

    if (activeMiscSubTab === "scanner" && window.ProTools) {
      window.ProTools.renderWorldScanner(el.querySelector("#proScannerMount"), true);
    }
    if (activeMiscSubTab === "recap" && window.ProTools) {
      window.ProTools.renderRecapCard(el.querySelector("#proRecapMount"));
    }

    const btnBack = el.querySelector("#btnMiscBack");
    if (btnBack) {
      btnBack.addEventListener("click", () => {
        activeMiscSubTab = null;
        renderMisc(false);
      });
    }
    el.querySelectorAll("[data-misc-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        activeMiscSubTab = btn.dataset.miscTab;
        renderMisc(true);
      });
    });
    const btnRefresh = el.querySelector("#btnMiscRefresh");
    if (btnRefresh) btnRefresh.addEventListener("click", () => refreshMiscPlrData());
    const btnPick = el.querySelector("#btnMiscPickPlr");
    if (btnPick) btnPick.addEventListener("click", () => window.App.showSyncHubModal("player"));
    const btnLinkEmpty = el.querySelector("#btnMiscLinkEmpty");
    if (btnLinkEmpty) btnLinkEmpty.addEventListener("click", () => window.App.showSyncHubModal("player"));
    const btnRestore = el.querySelector("#btnMiscRestore");
    if (btnRestore) btnRestore.addEventListener("click", () => restoreMiscPlrBackup());
    const btnClearQ = el.querySelector("#btnMiscClearQueue");
    if (btnClearQ) {
      btnClearQ.addEventListener("click", async () => {
        try { await fetch("/api/misc/plr-clear-queue", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); } catch (_) {}
        await refreshMiscPlrData();
        window.App.toast("Очередь авто-применения очищена");
      });
    }

    el.querySelectorAll("[data-misc-filter]").forEach(btn => {
      btn.addEventListener("click", () => { miscSlotFilter = btn.dataset.miscFilter; renderMisc(false); });
    });
    el.querySelectorAll("[data-dup-slot]").forEach(btn => {
      btn.addEventListener("click", () => {
        runMiscPlrAction({
          action: "dup",
          slot: parseInt(btn.dataset.dupSlot, 10),
          mode: btn.dataset.dupMode
        });
      });
    });
    el.querySelectorAll("[data-clear-slot]").forEach(btn => {
      btn.addEventListener("click", () => {
        runMiscPlrAction({ action: "clear_slot", slot: parseInt(btn.dataset.clearSlot, 10) });
      });
    });

    const spSearch = el.querySelector("#miscItemSearch");
    if (spSearch) {
      spSearch.addEventListener("input", () => {
        miscSearchQuery = spSearch.value;
        const pos = spSearch.selectionStart;
        clearTimeout(miscSearchTimer);
        miscSearchTimer = setTimeout(async () => {
          await refreshMiscItems();
          const nextInp = document.getElementById("miscItemSearch");
          if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
        }, 120);
      });
    }
    const stackInp = el.querySelector("#miscGiveStackInp");
    if (stackInp) {
      stackInp.addEventListener("input", () => {
        miscGiveStack = Math.max(1, Math.min(9999, parseInt(stackInp.value, 10) || 1));
      });
    }
    const prefSel = el.querySelector("#miscGivePrefixSel");
    if (prefSel) {
      prefSel.addEventListener("change", () => { miscGivePrefix = parseInt(prefSel.value, 10) || 0; });
    }
    el.querySelectorAll("[data-misc-stack]").forEach(btn => {
      btn.addEventListener("click", () => {
        miscGiveStack = parseInt(btn.dataset.miscStack, 10) || 1;
        renderMisc(false);
      });
    });
    el.querySelectorAll("[data-give-item]").forEach(btn => {
      btn.addEventListener("click", () => {
        runMiscPlrAction({
          action: "give",
          itemId: parseInt(btn.dataset.giveItem, 10),
          stack: miscGiveStack,
          prefix: miscGivePrefix
        });
      });
    });
    el.querySelectorAll("[data-tshock-give]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const nickInp = el.querySelector("#miscTshockPlayerInp");
        const player = nickInp ? nickInp.value.trim() : "";
        try {
          const resp = await fetch("/api/live-server/command", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              cmd: "give",
              player,
              itemId: parseInt(btn.dataset.tshockGive, 10),
              stack: miscGiveStack,
              prefix: miscGivePrefix
            })
          });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.error || "Ошибка TShock");
          window.App.toast(`⚡ Выдано игроку ${player} в прямом эфире!`);
        } catch (err) { window.App.toast("Ошибка: " + err.message); }
      });
    });

    const btnTsDl = el.querySelector("#btnTshockDl");
    if (btnTsDl) btnTsDl.addEventListener("click", () => window.App.openExternal("https://github.com/Pryaxis/TShock/releases"));
    const btnSaveTs = el.querySelector("#btnSaveTshockPath");
    if (btnSaveTs) {
      btnSaveTs.addEventListener("click", async () => {
        const inp = el.querySelector("#miscTshockPathInp");
        try {
          const resp = await fetch("/api/live-server/tshock-path", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: inp ? inp.value.trim() : "" })
          });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.error || "Ошибка");
          window.App.toast(data.live && data.live.tshockAvailable ? "TShock найден и готов к запуску!" : "Путь сохранён (TShock.Server.exe пока не найден по этому пути)");
          renderMisc(true);
        } catch (err) { window.App.toast("Ошибка: " + err.message); }
      });
    }
    el.querySelectorAll("[data-ts-quick]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const nick = (el.querySelector("#miscTsTargetNick")?.value || "").trim();
        const k = btn.dataset.tsQuick;
        const payload = k === "heal" ? { cmd: "heal", player: nick }
          : k === "buff_iron" ? { cmd: "buff", player: nick, buffId: 5, seconds: 600 }
          : k === "buff_swift" ? { cmd: "buff", player: nick, buffId: 3, seconds: 600 }
          : k === "godmode" ? { cmd: "godmode", player: nick }
          : { cmd: "spawnmob", mobId: 50, count: 1 };
        try {
          const resp = await fetch("/api/live-server/command", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.error || "Ошибка");
          window.App.toast(`⚡ ${data.message}`);
        } catch (err) { window.App.toast("Ошибка: " + err.message); }
      });
    });

    const btnPlat = el.querySelector("#btnSbPlat");
    if (btnPlat) btnPlat.addEventListener("click", () => runMiscPlrAction({ action: "platinum", amount: 999 }));
    const btnMax = el.querySelector("#btnSbMaxStats");
    if (btnMax) btnMax.addEventListener("click", () => runMiscPlrAction({ action: "max_stats" }));
    const btnSh = el.querySelector("#btnSbShimmer");
    if (btnSh) btnSh.addEventListener("click", () => runMiscPlrAction({ action: "unlock_shimmer" }));
    const btnAng = el.querySelector("#btnSbAngler");
    if (btnAng) btnAng.addEventListener("click", () => runMiscPlrAction({ action: "set_angler", count: 30 }));

    const btnOpenLive = el.querySelector("#btnMiscOpenLive");
    if (btnOpenLive) btnOpenLive.addEventListener("click", () => window.App.showCoopModal("live"));
    el.querySelectorAll("[data-live-cmd]").forEach(btn => {
      btn.addEventListener("click", async () => {
        try {
          const resp = await fetch("/api/live-server/command", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cmd: btn.dataset.liveCmd })
          });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.error || "Ошибка");
          window.App.toast(`⚡ ${data.message}`);
        } catch (err) { window.App.toast("Ошибка: " + err.message); }
      });
    });
    const btnLiveSay = el.querySelector("#btnMiscLiveSay");
    if (btnLiveSay) {
      btnLiveSay.addEventListener("click", async () => {
        const inp = el.querySelector("#miscLiveSayInp");
        const txt = inp ? inp.value.trim() : "";
        if (!txt) return;
        try {
          const resp = await fetch("/api/live-server/command", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cmd: "say", text: txt })
          });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.error || "Ошибка");
          if (inp) inp.value = "";
          window.App.toast("Сообщение отправлено в чат Terraria");
        } catch (err) { window.App.toast("Ошибка: " + err.message); }
      });
    }

    const btnRoll = el.querySelector("#btnRollChallenge");
    if (btnRoll) {
      btnRoll.addEventListener("click", () => {
        const bosses = window.TERRARIA_BOSSES || [];
        const classes = (window.TERRARIA_BUILDS && window.TERRARIA_BUILDS.classes) || [];
        if (!bosses.length || !classes.length) return;
        const boss = bosses[Math.floor(Math.random() * bosses.length)];
        const cls = classes[Math.floor(Math.random() * classes.length)];
        const challenge = FUN_CHALLENGES[Math.floor(Math.random() * FUN_CHALLENGES.length)];
        miscRouletteResult = { boss, cls, challenge };
        renderMisc(false);
      });
    }
    const lotInp = el.querySelector("#miscLotteryInp");
    if (lotInp) lotInp.addEventListener("input", () => { miscLotteryNames = lotInp.value; });
    const btnLot = el.querySelector("#btnRollLottery");
    if (btnLot) {
      btnLot.addEventListener("click", () => {
        const parts = miscLotteryNames.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
        if (!parts.length) {
          window.App.toast("Введите хотя бы одно имя!");
          return;
        }
        miscLotteryWinner = parts[Math.floor(Math.random() * parts.length)];
        renderMisc(false);
      });
    }
  }

  function invalidatePlayerCache() {
    miscPlrData = null;
    if (window.SmartSuite && window.SmartSuite.invalidateCaches) window.SmartSuite.invalidateCaches();
    const miscView = document.getElementById("view-misc");
    if (miscView && miscView.classList.contains("active")) {
      refreshMiscPlrData();
    }
  }

  function syncBuildStageToWorld() {
    const prog = window.App && window.App.getProgressionInfo
      ? window.App.getProgressionInfo({ source: buildStageSource })
      : null;
    activeBuildStage = prog ? prog.stageId : detectStageFromWorld();
    if (prog && prog.playerClassId && !userPickedBuildClass) {
      activeBuildClass = prog.playerClassId;
    }
  }

  function renderAchievements() {
    const el = document.getElementById("view-achievements");
    if (el && window.SmartSuite && window.SmartSuite.renderAchievements) {
      window.SmartSuite.renderAchievements(el);
    }
  }

  function renderAll() {
    ensureInventoryTooltip();
    renderHome();
    renderBosses();
    renderCrafts();
    renderInventory();
    renderBuilds();
    renderNpcs();
    renderGuides();
    renderAchievements();
    renderMisc(false);
    if (window.App.isHudMode && window.App.isHudMode()) renderHudOverlay();
  }

  return {
    renderAll,
    renderHome,
    renderBosses,
    renderCrafts,
    renderInventory,
    renderBuilds,
    renderNpcs,
    renderGuides,
    renderAchievements,
    renderMisc,
    renderHudOverlay,
    invalidatePlayerCache,
    syncBuildStageToWorld,
    selectCraft(id) { activeCraftId = id; renderCrafts(); },
    selectBoss(id) { selectedBossId = `boss:${id}`; renderBosses(); },
    selectEvent(id) { selectedBossId = `event:${id}`; renderBosses(); },
    openGuideSubTab(sub) { activeGuideSubTab = sub; renderGuides(); },
    openCraftSubTab(sub) { craftSubTab = sub; renderCrafts(); },
    openMiscSubTab(sub) { activeMiscSubTab = sub; renderMisc(true); },
    openRecommendedBuild() { activeBuildMode = "builds"; syncBuildStageToWorld(); renderBuilds(); },
    openBuildForClass(clsId) {
      activeBuildMode = "builds";
      if (clsId) {
        userPickedBuildClass = true;
        activeBuildClass = clsId;
      }
      activeBuildStage = detectStageFromWorld();
      renderBuilds();
    },
    openClassAcademy(section) {
      activeBuildMode = "academy";
      if (section && window.ClassAcademy && window.ClassAcademy.setAcademySection) {
        window.ClassAcademy.setAcademySection(section);
      }
      renderBuilds();
    },
    openBuildMode(mode) {
      activeBuildMode = mode || "builds";
      renderBuilds();
    },
    openNpcSubTab(sub) {
      activeNpcSubTab = sub || "pylons";
      renderNpcs();
    },
    isMiscSubOpen() { return !!activeMiscSubTab; },
    resetMiscHub() { activeMiscSubTab = null; renderMisc(false); },
    refreshMiscLive() { refreshMiscPlrData(); }
  };
})();
