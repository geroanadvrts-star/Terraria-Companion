/* ==========================================================
   TERRARIA COMPANION — SMART SUITE (v2.5.0-rust)
   1. Build Doctor (.plr real loadout audit)
   2. Interactive Loadout Planner ("Кукла персонажа" + .plr import + TL1 share)
   3. World Village & Missing NPC Scanner (.wld real NPC clustering)
   4. Angler Quest Fish + Moon Phase Live Widget (Home & HUD)
   5. Web Audio Sound Engine (timers & boss alerts)
   ========================================================== */
window.SoundFX = (() => {
  let ctx = null;

  function isEnabled() {
    const s = window.App && window.App.getState ? window.App.getState() : null;
    if (s && typeof s.soundEnabled === "boolean") return s.soundEnabled;
    try { return localStorage.getItem("tc_sound") !== "0"; } catch (_) { return true; }
  }

  function getVolume() {
    const s = window.App && window.App.getState ? window.App.getState() : null;
    if (s && typeof s.soundVolume === "number") return Math.max(0, Math.min(1, s.soundVolume));
    return 0.45;
  }

  function ensureCtx() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) ctx = new AC();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return ctx;
  }

  function tone(c, freq, start, dur, vol, type = "sine") {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(start);
    osc.stop(start + dur + 0.03);
  }

  function play(kind = "notify", force = false) {
    if (!force && !isEnabled()) return;
    const vol = getVolume();
    if (vol <= 0.01 && !force) return;
    const c = ensureCtx();
    if (!c) return;
    const t = c.currentTime;
    const v = Math.max(0.04, vol * 0.28);

    if (kind === "timer_warn") {
      tone(c, 740, t, 0.14, v, "triangle");
      tone(c, 880, t + 0.16, 0.16, v, "triangle");
    } else if (kind === "timer_done") {
      tone(c, 587.3, t, 0.16, v, "triangle");
      tone(c, 783.9, t + 0.13, 0.18, v, "triangle");
      tone(c, 1046.5, t + 0.27, 0.34, v * 1.1, "sine");
    } else if (kind === "boss_kill") {
      tone(c, 523.25, t, 0.16, v, "triangle");
      tone(c, 659.25, t + 0.11, 0.18, v, "triangle");
      tone(c, 783.99, t + 0.22, 0.20, v, "triangle");
      tone(c, 1046.5, t + 0.34, 0.42, v * 1.15, "sine");
    } else if (kind === "boss_spawn") {
      tone(c, 220, t, 0.25, v, "sawtooth");
      tone(c, 196, t + 0.22, 0.34, v * 0.9, "triangle");
    } else {
      tone(c, 880, t, 0.15, v * 0.85, "sine");
      tone(c, 1174.7, t + 0.08, 0.20, v * 0.75, "sine");
    }
  }

  return { play, isEnabled, getVolume };
})();

window.SmartSuite = (() => {
  const esc = (str) => String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  /* ==================== ANGLER QUEST FISH (41) & MOON PHASES (8) ==================== */
  const ANGLER_QUEST_FISH = [
    { name: "Летучая рыба", wiki: "Летучая рыба", where: "Подземелье / Пещеры", hm: false },
    { name: "Шмелиный тунец", wiki: "Шмелиный тунец", where: "Мёд (Улей)", hm: false },
    { name: "Сом", wiki: "Сом", where: "Поверхность джунглей", hm: false },
    { name: "Облачная рыба", wiki: "Облачная рыба", where: "Парящие острова / Небо", hm: false },
    { name: "Проклятая рыба", wiki: "Проклятая рыба", where: "Искажение (любая глубина)", hm: false },
    { name: "Грязевая рыба", wiki: "Грязевая рыба", where: "Подземелье / Поверхность", hm: false },
    { name: "Динамитная рыба", wiki: "Динамитная рыба", where: "Поверхность (Лес)", hm: false },
    { name: "Пожиратель планктона", wiki: "Пожиратель планктона", where: "Искажение", hm: false },
    { name: "Упавшая морская звезда", wiki: "Упавшая морская звезда", where: "Парящие острова / Небо", hm: false },
    { name: "Рыба Ктулху", wiki: "Рыба Ктулху", where: "Небо / Поверхность", hm: false },
    { name: "Рыботрон", wiki: "Рыботрон", where: "Пещеры", hm: false },
    { name: "Рыба-гарпия", wiki: "Рыба-гарпия", where: "Небо / Поверхность", hm: false },
    { name: "Голодная рыба", wiki: "Голодная рыба", where: "Пещеры (Хардмод)", hm: true },
    { name: "Ихоровая рыба", wiki: "Ихоровая рыба", where: "Багрянец (Хардмод)", hm: true },
    { name: "Драгоценная рыба", wiki: "Драгоценная рыба", where: "Подземелье / Пещеры", hm: false },
    { name: "Рыба-мираж", wiki: "Рыба-мираж", where: "Подземное Освящение (ХМ)", hm: true },
    { name: "Мутантный флинкс", wiki: "Мутантный флинкс", where: "Подземные снега", hm: false },
    { name: "Пингвирыба", wiki: "Пингвирыба", where: "Поверхность снегов", hm: false },
    { name: "Рыба-пикси", wiki: "Рыба-пикси", where: "Поверхность Освящения (ХМ)", hm: true },
    { name: "Рыба-паук", wiki: "Рыба-паук", where: "Подземелье / Пещеры", hm: false },
    { name: "Тундровая форель", wiki: "Тундровая форель", where: "Поверхность снегов", hm: false },
    { name: "Рыба-единорог", wiki: "Рыба-единорог", where: "Освящение (Хардмод)", hm: true },
    { name: "Рыба вуду Гида", wiki: "Рыба вуду Гида", where: "Пещеры", hm: false },
    { name: "Вивернохвост", wiki: "Вивернохвост", where: "Космос / Небо (Хардмод)", hm: true },
    { name: "Рыба-зомби", wiki: "Рыба-зомби", where: "Поверхность", hm: false },
    { name: "Мухоморная рыба", wiki: "Мухоморная рыба", where: "Грибной биом", hm: false },
    { name: "Рыба-ангел", wiki: "Рыба-ангел", where: "Космос / Небо", hm: false },
    { name: "Кровавый кораблик", wiki: "Кровавый португальский кораблик", where: "Багрянец", hm: false },
    { name: "Костяная рыба", wiki: "Костяная рыба", where: "Подземелье / Пещеры", hm: false },
    { name: "Рыба-кролик", wiki: "Рыба-кролик", where: "Поверхность", hm: false },
    { name: "Капитан Тунец", wiki: "Капитан Тунец", where: "Океан (Хардмод)", hm: true },
    { name: "Рыба-клоун", wiki: "Рыба-клоун", where: "Океан", hm: false },
    { name: "Демоническая адская рыба", wiki: "Демоническая адская рыба", where: "Пещеры", hm: false },
    { name: "Рыба-дерплинг", wiki: "Рыба-дерплинг", where: "Поверхность джунглей (ХМ)", hm: true },
    { name: "Рыброн (рыба)", wiki: "Рыброн", where: "Подземные снега (ХМ)", hm: true },
    { name: "Заражённая рыба-сабля", wiki: "Заражённая рыба-сабля", where: "Подземное Искажение (ХМ)", hm: true },
    { name: "Грязерыба", wiki: "Грязерыба", where: "Джунгли (любая глубина)", hm: false },
    { name: "Слизневая рыба", wiki: "Слизневая рыба", where: "Поверхность", hm: false },
    { name: "Тропическая барракуда", wiki: "Тропическая барракуда", where: "Поверхность джунглей", hm: false },
    { name: "Рыба-скарабей", wiki: "Рыба-скарабей", where: "Пустыня / Оазис", hm: false },
    { name: "Рыба-скорпион", wiki: "Рыба-скорпион", where: "Пустыня / Оазис", hm: false }
  ];

  const MOON_PHASES = [
    { icon: "🌕", name: "Полнолуние", fishMod: "+10%", note: "Цветёт Смертоцвет • Оборотни (ХМ) • Особые товары Зоолога" },
    { icon: "🌖", name: "Убывающая луна", fishMod: "+5%", note: "Стимпанкер продаёт Реактивный ранец (фазы 1–4)" },
    { icon: "🌗", name: "Последняя четверть", fishMod: "0%", note: "Реактивный ранец у Стимпанкера" },
    { icon: "🌘", name: "Убывающий серп", fishMod: "−5%", note: "Реактивный ранец у Стимпанкера" },
    { icon: "🌑", name: "Новолуние", fishMod: "−10%", note: "Крылья у Стимпанкера / Особые товары Дриады и Портного" },
    { icon: "🌒", name: "Растущий серп", fishMod: "−5%", note: "Спокойная фаза" },
    { icon: "🌓", name: "Первая четверть", fishMod: "0%", note: "Спокойная фаза" },
    { icon: "🌔", name: "Растущая луна", fishMod: "+5%", note: "Хороший бонус к Силе рыбалки" }
  ];

  /* ==================== LOADOUT PLANNER CATALOG ==================== */
  const ARMOR_SETS = [
    { id: "none", name: "Без брони (свои статы)", def: 0, dmg: 0, crit: 0, dr: 0, speed: 0, cls: "all", stage: 0, wiki: "Деревянный нагрудник", bonus: "Нет сетового бонуса" },
    { id: "platinum", name: "Платиновая броня", def: 20, dmg: 0, crit: 0, dr: 0, speed: 0, cls: "all", stage: 1, wiki: "Платиновый шлем", bonus: "+4 защиты (сет)" },
    { id: "shadow", name: "Теневая броня", def: 19, dmg: 0, crit: 21, dr: 0, speed: 15, cls: "melee", stage: 2, wiki: "Теневой шлем", bonus: "+15% скорости бега и разгона" },
    { id: "crimson", name: "Багряная броня", def: 19, dmg: 9, crit: 0, dr: 0, speed: 0, cls: "all", stage: 2, wiki: "Багряный шлем", bonus: "Сильно ускоренная регенерация HP" },
    { id: "jungle", name: "Броня джунглей", def: 17, dmg: 6, crit: 12, dr: 0, speed: 0, cls: "mage", stage: 1, wiki: "Шляпа джунглей", bonus: "+80 маны, −16% расхода маны" },
    { id: "molten", name: "Литая броня", def: 25, dmg: 17, crit: 7, dr: 0, speed: 0, cls: "melee", stage: 3, wiki: "Литой шлем", bonus: "+10% урона ближнего боя и иммун к огню" },
    { id: "necro", name: "Некроброня", def: 19, dmg: 15, crit: 15, dr: 0, speed: 0, cls: "ranger", stage: 3, wiki: "Некрошлем", bonus: "+15% крита и экономия 20% патронов" },
    { id: "obsidian", name: "Обсидиановая броня", def: 15, dmg: 31, crit: 0, dr: 0, speed: 0, cls: "summoner", stage: 3, wiki: "Обсидиановая шляпа разбойника", bonus: "+30% дальности и +15% скорости хлыстов, +1 миньон" },
    { id: "titanium_melee", name: "Титановая броня (Воин)", def: 49, dmg: 16, crit: 14, dr: 0, speed: 6, cls: "melee", stage: 4, wiki: "Титановая маска", bonus: "Осколки титана вокруг тебя" },
    { id: "frost", name: "Морозная броня", def: 43, dmg: 26, crit: 11, dr: 0, speed: 8, cls: "melee", stage: 4, wiki: "Морозный шлем", bonus: "Морозный ожог на всех атаках воина и стрелка" },
    { id: "forbidden", name: "Запретная броня", def: 26, dmg: 25, crit: 0, dr: 0, speed: 0, cls: "mage", stage: 4, wiki: "Запретная маска", bonus: "+80 маны, +2 миньона, Песчаная буря" },
    { id: "hallowed_melee", name: "Святая броня (Воин)", def: 50, dmg: 17, crit: 17, dr: 0, speed: 8, cls: "melee", stage: 5, wiki: "Святая маска", bonus: "Святая защита — уклонение от удара каждые 30с!" },
    { id: "hallowed_ranger", name: "Святая броня (Стрелок)", def: 35, dmg: 22, crit: 15, dr: 0, speed: 8, cls: "ranger", stage: 5, wiki: "Святой шлем", bonus: "Святая защита + 25% экономия патронов" },
    { id: "hallowed_mage", name: "Святая броня (Маг)", def: 31, dmg: 19, crit: 19, dr: 0, speed: 8, cls: "mage", stage: 5, wiki: "Святой головной убор", bonus: "Святая защита + 100 маны" },
    { id: "hallowed_sum", name: "Святая броня (Призыватель)", def: 27, dmg: 17, crit: 0, dr: 0, speed: 8, cls: "summoner", stage: 5, wiki: "Святой капюшон", bonus: "Святая защита + 3 миньона" },
    { id: "turtle", name: "Черепашья броня", def: 65, dmg: 14, crit: 12, dr: 0.15, speed: 0, cls: "melee", stage: 5, wiki: "Черепаший шлем", bonus: "−15% DR + возврат урона врагам + агро" },
    { id: "shroomite", name: "Грибнитовая броня", def: 51, dmg: 28, crit: 25, dr: 0, speed: 12, cls: "ranger", stage: 6, wiki: "Грибнитовая маска", bonus: "+15% профильного оружия + стелс-режим" },
    { id: "spectre_mask", name: "Спектральная броня (Маска)", def: 42, dmg: 22, crit: 17, dr: 0, speed: 8, cls: "mage", stage: 6, wiki: "Спектральная маска", bonus: "Доп. самонаводящиеся сферы урона + 60 маны" },
    { id: "spooky", name: "Жуткая броня", def: 30, dmg: 58, crit: 0, dr: 0, speed: 20, cls: "summoner", stage: 6, wiki: "Жуткий шлем", bonus: "+4 слота миньонов и +58% урона миньонов" },
    { id: "beetle_scale", name: "Броня жука (Кольчуга — DPS)", def: 61, dmg: 22, crit: 8, dr: 0, speed: 12, cls: "melee", stage: 7, wiki: "Шлем жука", bonus: "До +30% урона и +30% скорости ближнего боя" },
    { id: "beetle_shell", name: "Броня жука (Панцирь — Танк)", def: 73, dmg: 11, crit: 5, dr: 0.30, speed: 6, cls: "melee", stage: 7, wiki: "Панцирь жука", bonus: "Жуки-щиты дают −15% / −30% / −45% DR!" },
    { id: "valhalla", name: "Броня рыцаря Вальхаллы", def: 68, dmg: 30, crit: 20, dr: 0, speed: 20, cls: "summoner", stage: 7, wiki: "Нагрудник рыцаря Вальхаллы", bonus: "+8 HP/с реген + 2 стража + мощь баллист" },
    { id: "solar", name: "Броня солнечной вспышки", def: 78, dmg: 29, crit: 26, dr: 0.20, speed: 15, cls: "melee", stage: 9, wiki: "Шлем солнечной вспышки", bonus: "Солнечный щит (−20% DR) + рывок + взрыв" },
    { id: "vortex", name: "Вихревая броня", def: 62, dmg: 36, crit: 27, dr: 0, speed: 10, cls: "ranger", stage: 9, wiki: "Вихревой шлем", bonus: "Стелс (+80% урона, +20% крита) + 25% экономия" },
    { id: "nebula", name: "Броня туманности", def: 46, dmg: 26, crit: 16, dr: 0, speed: 10, cls: "mage", stage: 9, wiki: "Шлем туманности", bonus: "Усилители урона (+45%), регена HP и маны!" },
    { id: "stardust", name: "Броня звёздной пыли", def: 38, dmg: 66, crit: 0, dr: 0, speed: 0, cls: "summoner", stage: 9, wiki: "Шлем звёздной пыли", bonus: "+5 миньонов + Страж звёздной пыли" }
  ];

  const ACCESSORY_CATALOG = [
    { id: "none", itemIds: [], name: "— Пустой слот —", wiki: "", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "База" },
    // Wings
    { id: "wing_fledgling", itemIds: [4978], name: "Крылья птенца", wiki: "Крылья птенца", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 18, speed: 0, cat: "Крылья" },
    { id: "wing_angel", itemIds: [493, 492], name: "Крылья ангела / демона", wiki: "Крылья ангела", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 53, speed: 0, cat: "Крылья" },
    { id: "wing_harpy", itemIds: [785, 665], name: "Крылья гарпии / феи", wiki: "Крылья гарпии", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 67, speed: 0, cat: "Крылья" },
    { id: "wing_frozen", itemIds: [822], name: "Ледяные крылья", wiki: "Ледяные крылья", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 81, speed: 0, cat: "Крылья" },
    { id: "wing_hover", itemIds: [1866], name: "Ховерборд", wiki: "Ховерборд", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 94, speed: 15, cat: "Крылья" },
    { id: "wing_steampunk", itemIds: [1871], name: "Крылья стимпанкера", wiki: "Крылья стимпанкера", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 107, speed: 0, cat: "Крылья" },
    { id: "wing_betsy", itemIds: [3883], name: "Крылья Бетси", wiki: "Крылья Бетси", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 119, speed: 20, cat: "Крылья" },
    { id: "wing_empress", itemIds: [4823], name: "Крылья Императрицы", wiki: "Крылья Императрицы", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 128, speed: 12, cat: "Крылья" },
    { id: "wing_fishron", itemIds: [2609], name: "Крылья Рыброна", wiki: "Крылья Рыброна", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 143, speed: 12, cat: "Крылья" },
    { id: "wing_solar", itemIds: [3468, 3469, 3470, 3471], name: "Крылья Солнечной вспышки / Столпов", wiki: "Крылья солнечной вспышки", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 167, speed: 18, cat: "Крылья" },
    { id: "wing_starboard", itemIds: [4954], name: "Небесная доска", wiki: "Небесная доска", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 151, speed: 30, cat: "Крылья" },
    // Mobility & Boots
    { id: "boots_terraspark", itemIds: [5000, 405, 898, 1862], name: "Терра-ботинки (или Молнии/Искры)", wiki: "Терра-ботинки", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 10, speed: 34, cat: "Мобильность" },
    { id: "amphibian", itemIds: [3990], name: "Ботинки амфибии (+скорость взлёта!)", wiki: "Ботинки амфибии", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 22, speed: 28, cat: "Мобильность" },
    { id: "soaring", itemIds: [4989], name: "Парящие знаки отличия (∞ полёт)", wiki: "Парящие знаки отличия", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 999, speed: 15, cat: "Мобильность" },
    { id: "ninja_gear", itemIds: [984, 3097], name: "Снаряжение мастера-ниндзя / Щит Ктулху", wiki: "Снаряжение мастера-ниндзя", def: 0, dmg: 0, crit: 0, dr: 0.08, atkSpd: 0, height: 0, speed: 12, cat: "Мобильность" },
    // Defense & Survival
    { id: "worm_scarf", itemIds: [3224], name: "Шарф-червь (−17% DR)", wiki: "Шарф-червь", def: 0, dmg: 0, crit: 0, dr: 0.17, atkSpd: 0, height: 0, speed: 0, cat: "Выживаемость" },
    { id: "brain_conf", itemIds: [3223], name: "Мозг запутанности (17% уклонения)", wiki: "Мозг запутанности", def: 0, dmg: 0, crit: 5, dr: 0.14, atkSpd: 0, height: 0, speed: 0, cat: "Выживаемость" },
    { id: "frozen_shield", itemIds: [3997, 938, 3998], name: "Замороженный щит (+6 защ., −25% DR)", wiki: "Замороженный щит", def: 6, dmg: 0, crit: 0, dr: 0.15, atkSpd: 0, height: 0, speed: 0, cat: "Выживаемость" },
    { id: "ankh_shield", itemIds: [1613, 397, 156], name: "Щит Анкх (+4 защ., анти-дебафф)", wiki: "Щит Анкх", def: 4, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Выживаемость" },
    { id: "star_veil", itemIds: [1253, 554], name: "Звёздная завеса / Крест-ожерелье", wiki: "Звёздная завеса", def: 0, dmg: 0, crit: 0, dr: 0.10, atkSpd: 0, height: 0, speed: 0, cat: "Выживаемость" },
    { id: "charm_myths", itemIds: [860], name: "Амулет мифов (−15с КД зелья HP)", wiki: "Амулет мифов", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Выживаемость" },
    // Offense & Class
    { id: "celestial_shell", itemIds: [3110, 1865], name: "Небесная ракушка (+10% ур., +2% кр., +4 защ.)", wiki: "Небесная ракушка", def: 4, dmg: 10, crit: 2, dr: 0, atkSpd: 10, height: 0, speed: 0, cat: "Урон" },
    { id: "destroyer_emblem", itemIds: [1301], name: "Эмблема разрушителя (+10% ур., +8% крит)", wiki: "Эмблема разрушителя", def: 0, dmg: 10, crit: 8, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Урон" },
    { id: "avenger_emblem", itemIds: [935], name: "Эмблема мстителя (+12% урона)", wiki: "Эмблема мстителя", def: 0, dmg: 12, crit: 0, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Урон" },
    { id: "class_emblem", itemIds: [490, 491, 489, 2998], name: "Классовая эмблема (+15% урона)", wiki: "Эмблема воина", def: 0, dmg: 15, crit: 0, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Урон" },
    { id: "fire_gauntlet", itemIds: [1343, 936, 536], name: "Огненная рукавица (+12% ур., +12% скор.)", wiki: "Огненная рукавица", def: 0, dmg: 12, crit: 0, dr: 0, atkSpd: 12, height: 0, speed: 0, cat: "Воин" },
    { id: "berserker_glove", itemIds: [3999], name: "Перчатка берсерка (+8 защ., +12% скор.)", wiki: "Перчатка берсерка", def: 8, dmg: 0, crit: 0, dr: 0, atkSpd: 12, height: 0, speed: 0, cat: "Воин" },
    { id: "yoyo_bag", itemIds: [3366], name: "Сумка йо-йо (×2 йо-йо + противовесы)", wiki: "Сумка йо-йо", def: 0, dmg: 25, crit: 0, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Воин" },
    { id: "recon_scope", itemIds: [4006, 1858], name: "Прицел разведчика / Снайперский (+10% ур./кр.)", wiki: "Прицел разведчика", def: 0, dmg: 10, crit: 10, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Стрелок" },
    { id: "magic_quiver", itemIds: [1321, 4002, 4005], name: "Волшебный / Огненный колчан (+10% лукам)", wiki: "Волшебный колчан", def: 0, dmg: 10, crit: 0, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Стрелок" },
    { id: "celestial_emblem", itemIds: [2220], name: "Небесная эмблема (+15% маг. ур. + магнит)", wiki: "Небесная эмблема", def: 0, dmg: 15, crit: 0, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Маг" },
    { id: "mana_cloak", itemIds: [4000, 555], name: "Плащ маны / Цветок маны (−8% маны)", wiki: "Плащ маны", def: 0, dmg: 0, crit: 0, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Маг" },
    { id: "papyrus_scarab", itemIds: [1864, 1845], name: "Скарабей-папирус (+15% миньон. ур., +1 слот)", wiki: "Скарабей-папирус", def: 0, dmg: 15, crit: 0, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Призыватель" },
    { id: "pygmy_neck", itemIds: [1158], name: "Ожерелье пигмеев (+1 миньон)", wiki: "Ожерелье пигмеев", def: 0, dmg: 12, crit: 0, dr: 0, atkSpd: 0, height: 0, speed: 0, cat: "Призыватель" }
  ];

  const ACC_PREFIXES = [
    { id: 65, name: "Охранный (+4 защ.)", def: 4, dmg: 0, crit: 0, atkSpd: 0, speed: 0 },
    { id: 72, name: "Грозный (+4% ур.)", def: 0, dmg: 4, crit: 0, atkSpd: 0, speed: 0 },
    { id: 68, name: "Удачливый (+4% крит)", def: 0, dmg: 0, crit: 4, atkSpd: 0, speed: 0 },
    { id: 80, name: "Жестокий (+4% скор. ат.)", def: 0, dmg: 0, crit: 0, atkSpd: 4, speed: 0 },
    { id: 76, name: "Стремительный (+4% бег)", def: 0, dmg: 0, crit: 0, atkSpd: 0, speed: 4 },
    { id: 0, name: "Без префикса", def: 0, dmg: 0, crit: 0, atkSpd: 0, speed: 0 }
  ];

  const WEAPON_CATALOG = [
    { id: "starfury", itemIds: [65], name: "Звёздная ярость", wiki: "Звёздная ярость", dmg: 25, useTime: 20, crit: 4, pen: 0, cls: "melee" },
    { id: "nights_edge", itemIds: [273], name: "Грань ночи", wiki: "Грань ночи", dmg: 40, useTime: 21, crit: 4, pen: 0, cls: "melee" },
    { id: "terra_blade", itemIds: [757], name: "Терра-клинок", wiki: "Терра-клинок", dmg: 85, useTime: 18, crit: 4, pen: 0, cls: "melee" },
    { id: "daybreak", itemIds: [3543], name: "Дневное сияние", wiki: "Дневное сияние", dmg: 150, useTime: 15, crit: 4, pen: 0, cls: "melee" },
    { id: "zenith", itemIds: [4956], name: "Зенит", wiki: "Зенит", dmg: 190, useTime: 30, crit: 14, pen: 0, mult: 5.2, cls: "melee" },
    { id: "daedalus", itemIds: [3029], name: "Лук бурь Дедала (+Святые)", wiki: "Лук бурь Дедала", dmg: 38, useTime: 19, crit: 4, pen: 0, mult: 2.6, cls: "ranger" },
    { id: "megashark", itemIds: [533], name: "Мега-акула (+Ихор/Крист.)", wiki: "Мега-акула", dmg: 34, useTime: 7, crit: 4, pen: 0, cls: "ranger" },
    { id: "tsunami", itemIds: [2624], name: "Цунами (5 стрел)", wiki: "Цунами", dmg: 53, useTime: 24, crit: 4, pen: 0, mult: 4.5, cls: "ranger" },
    { id: "phantasm", itemIds: [3540], name: "Фантазм (4+ стрелы)", wiki: "Фантазм", dmg: 50, useTime: 12, crit: 4, pen: 0, mult: 3.8, cls: "ranger" },
    { id: "sdmg", itemIds: [1553], name: "К.П.Д.М.", wiki: "К.П.Д.М.", dmg: 85, useTime: 5, crit: 14, pen: 0, cls: "ranger" },
    { id: "sky_fracture", itemIds: [3787], name: "Небесный перелом", wiki: "Небесный перелом", dmg: 38, useTime: 24, crit: 24, pen: 0, mult: 2.8, cls: "mage" },
    { id: "razorblade", itemIds: [2622], name: "Бритвенный тайфун", wiki: "Бритвенный тайфун", dmg: 85, useTime: 40, crit: 4, pen: 0, mult: 3.4, cls: "mage" },
    { id: "nebula_blaze", itemIds: [3476], name: "Туманное пламя", wiki: "Туманное пламя", dmg: 130, useTime: 12, crit: 4, pen: 0, cls: "mage" },
    { id: "last_prism", itemIds: [3541], name: "Последняя призма", wiki: "Последняя призма", dmg: 100, useTime: 10, crit: 4, pen: 0, mult: 3.0, cls: "mage" },
    { id: "blade_staff", itemIds: [4758], name: "Посох кинжалов (+Дюрендаль)", wiki: "Посох кинжалов", dmg: 22, useTime: 12, crit: 0, pen: 25, mult: 4.2, cls: "summoner" },
    { id: "terraprisma", itemIds: [4923], name: "Террапризма (+Калейдоскоп)", wiki: "Террапризма", dmg: 90, useTime: 12, crit: 10, pen: 0, mult: 3.5, cls: "summoner" }
  ];

  // Build Doctor & Villages cache
  let doctorData = null;
  let doctorLoading = false;
  let doctorError = "";

  let villageData = null;
  let villageLoading = false;
  let villageError = "";

  // Loadout Planner state
  let planner = {
    name: "Моя сборка",
    armorId: "beetle_scale",
    weaponId: "terra_blade",
    bossId: "plantera",
    hp: 500,
    buffs: { ironskin: true, endurance: true, wrath: true, rage: true, ichor: true, food: true, lifeforce: false },
    slots: [
      { accId: "wing_betsy", prefixId: 72 },
      { accId: "boots_terraspark", prefixId: 72 },
      { accId: "fire_gauntlet", prefixId: 80 },
      { accId: "celestial_shell", prefixId: 72 },
      { accId: "destroyer_emblem", prefixId: 68 },
      { accId: "worm_scarf", prefixId: 65 },
      { accId: "frozen_shield", prefixId: 65 }
    ]
  };

  function invalidateCaches() {
    doctorData = null;
    doctorError = "";
    villageData = null;
    villageError = "";
  }

  /* =========================================================
     1. HOME & HUD LIVE WIDGET: ANGLER QUEST FISH + MOON PHASE
     ========================================================= */
  function getWorldDayInfo(world) {
    const meta = world && world.gameMeta;
    if (!meta || (meta.moonPhase === undefined && meta.anglerQuest === undefined)) return null;
    const mpIdx = Number(meta.moonPhase);
    const moon = MOON_PHASES[isNaN(mpIdx) ? 0 : ((mpIdx % 8) + 8) % 8] || MOON_PHASES[0];
    const aqIdx = Number(meta.anglerQuest);
    const fish = (!isNaN(aqIdx) && aqIdx >= 0 && aqIdx < ANGLER_QUEST_FISH.length)
      ? ANGLER_QUEST_FISH[aqIdx]
      : null;
    const finished = Array.isArray(meta.anglerFinishedToday) ? meta.anglerFinishedToday : [];
    const dayTime = meta.dayTime !== false;
    return {
      moon,
      fish,
      finished,
      dayTime,
      isBloodMoon: !!meta.isBloodMoon,
      isEclipse: !!meta.isEclipse
    };
  }

  function renderHomeDayStripHtml(world) {
    const info = getWorldDayInfo(world);
    if (!info) return "";
    return `
      <div class="smart-day-strip glass-card">
        <div class="smart-day-cell">
          <div class="smart-day-ico">${info.fish ? window.Icons.titleSprite(info.fish.wiki, 28, true) : "🎣"}</div>
          <div style="min-width:0;flex:1;">
            <div class="smart-day-lbl">Рыба дня (квест Рыбака)</div>
            ${info.fish ? `
              <div class="smart-day-val">
                <button type="button" class="smart-inline-wiki" data-open-wiki="${esc(info.fish.wiki)}">${esc(info.fish.name)}</button>
                <span class="tag" style="font-size:10.5px;padding:1px 7px;">${esc(info.fish.where)}</span>
                ${info.finished.length ? `<span class="tag tag-accent" style="font-size:10.5px;padding:1px 7px;">Сдали: ${esc(info.finished.join(", "))}</span>` : ""}
              </div>
            ` : `<div class="smart-day-val" style="color:var(--text-dim);">Сохрани мир в Terraria для обновления квеста</div>`}
          </div>
        </div>
        <div class="smart-day-sep"></div>
        <div class="smart-day-cell">
          <div class="smart-day-moon">${info.moon.icon}</div>
          <div style="min-width:0;flex:1;">
            <div class="smart-day-lbl">Фаза луны и время • ${info.dayTime ? "☀️ День" : "🌙 Ночь"}${info.isBloodMoon ? " • 🩸 Кровавая луна" : ""}${info.isEclipse ? " • 🌑 Затмение" : ""}</div>
            <div class="smart-day-val">
              <strong>${esc(info.moon.name)}</strong>
              <span class="tag tag-blue num" style="font-size:10.5px;padding:1px 7px;">Рыбалка ${info.moon.fishMod}</span>
              <span style="font-size:11.5px;color:var(--text-dim);">${esc(info.moon.note)}</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderHudDayCardHtml(world) {
    const info = getWorldDayInfo(world);
    if (!info) return "";
    return `
      <div class="glass-card hud-card">
        <div class="hud-card-label">Рыбак и Луна (.wld)</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px;">
          <span style="font-size:12.5px;color:#fff;font-weight:700;">${info.fish ? esc(info.fish.name) : "—"}</span>
          <span class="tag" style="font-size:10px;padding:1px 6px;">${info.fish ? esc(info.fish.where) : ""}</span>
        </div>
        <div style="font-size:11.5px;color:var(--text-dim);">
          ${info.moon.icon} ${esc(info.moon.name)} (рыб. ${info.moon.fishMod}) • ${info.dayTime ? "День" : "Ночь"}
        </div>
      </div>
    `;
  }

  /* =========================================================
     2. BUILD DOCTOR (.PLR REAL LOADOUT AUDIT)
     ========================================================= */
  const STAGE_ORDER = ["pre_boss", "pre_skeletron", "pre_wof", "early_hm", "pre_plantera", "pre_golem", "pre_cultist", "pre_moonlord", "endgame"];
  const GOOD_ACC_PREFIXES = new Set([65, 72, 68, 80, 76, 66]); // Warding, Menacing, Lucky, Violent, Quick, Arcane
  const TOP_WEP_PREFIXES = new Set([81, 82, 83, 84, 59, 60, 57, 15]);

  async function loadDoctorData(force = false) {
    doctorLoading = true;
    doctorError = "";
    const mount = document.getElementById("smartDoctorMount");
    if (mount) paintDoctor(mount);
    try {
      const resp = await fetch("/api/game/player-loadout");
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Не удалось прочитать .plr");
      doctorData = data;
    } catch (err) {
      doctorError = err.message || "Ошибка чтения .plr";
    } finally {
      doctorLoading = false;
      const m2 = document.getElementById("smartDoctorMount");
      if (m2) paintDoctor(m2);
    }
  }

  function analyzeLoadout(plr, world) {
    const findings = [];
    let score = 100;
    const eq = (plr && plr.equipped) || { armor: [], accessories: [], misc: [], hotbar: [] };
    const armor = (eq.armor || []).filter(s => s && s.id > 0);
    const accs = (eq.accessories || []).filter(s => s && s.id > 0);
    const hotbar = (eq.hotbar || []).filter(s => s && s.id > 0);
    const prog = window.App && window.App.getProgressionInfo
      ? window.App.getProgressionInfo({ player: plr, world })
      : null;
    const defeated = new Set((world && world.defeatedBosses) || []);
    const isHm = prog ? prog.isHardmode : Boolean((world && world.gameMeta && world.gameMeta.hardMode) || defeated.has("wall_of_flesh"));
    const postMech = prog ? prog.postMech : (defeated.has("the_twins") || defeated.has("the_destroyer") || defeated.has("skeletron_prime"));
    const postPlantera = prog ? prog.postPlantera : defeated.has("plantera");
    const postGolem = prog ? prog.postGolem : defeated.has("golem");
    const diff = (world && world.difficulty) || "expert";

    // 1. Armor set completeness
    if (armor.length < 3) {
      score -= 22;
      findings.push({
        sev: "crit",
        title: `Неполная броня (${armor.length} из 3 слотов)`,
        detail: "У тебя пустует слот брони — ты теряешь не только защиту, но и мощный сетовый бонус комплекта!",
        action: "Надень полный сет своего этапа (см. вкладку «Сборки по этапам»)."
      });
    } else {
      const words = armor.map(a => (a.en || a.name || "").split(/\s+/)[0].toLowerCase());
      const sameFamily = words[0] && words[0] === words[1] && words[1] === words[2];
      if (!sameFamily) {
        score -= 8;
        findings.push({
          sev: "warn",
          title: "Смешанные части брони — проверь сетовый бонус",
          detail: `Надето: ${armor.map(a => a.name).join(" + ")}. Если это не осознанный гибрид (например Вальхалла + Хлорофит), полный сет обычно даёт сильнейший бонус.`,
          action: "Сверься с оптимальным сетом в «Сборках»."
        });
      } else {
        findings.push({
          sev: "ok",
          title: `Полный комплект брони (${armor[0].name.split(" ")[0]}...)`,
          detail: "Все 3 слота заполнены в одном стиле — сетовый бонус активен!",
          action: null
        });
      }
    }

    // 2. Wings vs stage
    const wingMatch = accs.find(a => {
      const low = ((a.name || "") + " " + (a.en || "")).toLowerCase();
      return low.includes("крылья") || low.includes("wing") || low.includes("ховерборд") || low.includes("hoverboard") || low.includes("starboard") || low.includes("небесная доска") || low.includes("booster") || low.includes("ускоритель") || low.includes("mantle") || low.includes("мантия") || low.includes("jetpack") || low.includes("ранец");
    });
    if (isHm && !wingMatch) {
      score -= 18;
      findings.push({
        sev: "crit",
        title: "В Хардмоде не надеты крылья!",
        detail: "Без крыльев (или летающего маунта вроде Метлы ведьмы / НЛО) уворачиваться от Механиков и Плантеры крайне тяжело.",
        action: "Скрафти Крылья гарпии/ледяные (20 Эссенций полёта) — см. таблицу «Крылья и маунты»."
      });
    } else if (wingMatch) {
      const wid = wingMatch.id;
      if (isHm && wid === 4978) {
        score -= 16;
        findings.push({
          sev: "crit",
          title: "Всё ещё надеты «Крылья птенца» (высота 18) в Хардмоде!",
          detail: "В Хардмоде немедленно меняй их на Ледяные / Крылья гарпии (высота 67–81) — полёт вырастет в 4 раза!",
          action: "Посмотри сравнение в «Зелья и гайды → Крылья и маунты»."
        });
      } else if (postPlantera && (wid === 493 || wid === 492 || wid === 785 || wid === 665)) {
        score -= 10;
        findings.push({
          sev: "warn",
          title: `Крылья «${wingMatch.name}» устарели для пост-Плантеры`,
          detail: "Уже доступны Ховерборд (94 бл.), Крылья Стимпанкера (107 бл.), Крылья Бетси (119 бл.) или Императрицы/Рыброна (128–143 бл.)!",
          action: "Открой «Крылья и маунты» для сравнения."
        });
      } else {
        findings.push({
          sev: "ok",
          title: `Крылья актуальны: ${wingMatch.name}`,
          detail: "Отличный выбор для вертикальной и горизонтальной мобильности на этом этапе.",
          action: null
        });
      }
    }

    // 3. Accessory prefixes audit
    const badAccs = accs.filter(a => !GOOD_ACC_PREFIXES.has(a.prefix));
    if (badAccs.length >= 3) {
      score -= Math.min(20, badAccs.length * 4);
      findings.push({
        sev: "crit",
        title: `Слабые или пустые перековки на ${badAccs.length} из ${accs.length} аксессуарах`,
        detail: `Без топ-префикса: ${badAccs.map(a => `${a.name}${a.prefixName ? ` (${a.prefixName})` : " (нет)"}`).join(", ")}.`,
        action: "Перекуй у Гоблина-инженера (в Пещерах с Механиком — скидка −25%!) в «Охранный» (+4 защиты) или «Грозный» (+4% урона)."
      });
    } else if (badAccs.length > 0) {
      score -= badAccs.length * 3;
      findings.push({
        sev: "warn",
        title: `Можно улучшить перековку на ${badAccs.length} акс.`,
        detail: badAccs.map(a => `${a.name}${a.prefixName ? ` (${a.prefixName})` : " (нет)"}`).join(", "),
        action: "Добей оставшиеся слоты до «Охранный» / «Грозный» / «Удачливый»."
      });
    } else if (accs.length >= 4) {
      findings.push({
        sev: "ok",
        title: "Все аксессуары с топовыми перековками!",
        detail: `Отличная подготовка: ${accs.map(a => `${a.prefixName} ${a.name}`).slice(0, 4).join(", ")}${accs.length > 4 ? "..." : ""}.`,
        action: null
      });
    }

    // 4. HP & Demon Heart
    const hp = plr.statLifeMax || 100;
    const reqHp = postMech ? 500 : (isHm ? 400 : 300);
    if (hp < reqHp) {
      score -= 14;
      findings.push({
        sev: hp < reqHp - 80 ? "crit" : "warn",
        title: `Здоровье ниже нормы этапа: ${hp} / ${reqHp} HP`,
        detail: reqHp === 500 ? "После победы над Механиками в Подземных джунглях растут Фрукты жизни — собери 20 шт. до 500 HP!" : "Собери Кристаллы жизни в пещерах до 400 HP перед ключевыми боссами.",
        action: null
      });
    } else {
      findings.push({ sev: "ok", title: `Здоровье в норме: ${hp} HP`, detail: "Запас HP полностью соответствует текущему этапу мира.", action: null });
    }

    const up = plr.upgrades || {};
    if (isHm && (diff === "expert" || diff === "master") && !up.extraAccessory) {
      score -= 12;
      findings.push({
        sev: "crit",
        title: "Не использовано Демоническое сердце (+1 слот аксессуара!)",
        detail: "На Эксперте и Мастере из мешка Стены Плоти гарантированно падает Демоническое сердце — оно навсегда открывает 6-й (7-й на Мастере) слот!",
        action: "Добей Стену Плоти и съешь Демоническое сердце."
      });
    }

    // 5. Shimmer Permanent Upgrades
    const shimmerDefs = [
      { k: "usedAegisCrystal", name: "Живой кристалл (+20% реген HP)", wiki: "Живой кристалл" },
      { k: "usedArcaneCrystal", name: "Тайный кристалл (+20% реген маны)", wiki: "Тайный кристалл" },
      { k: "usedAegisFruit", name: "Эгида (+4 защиты навсегда!)", wiki: "Эгида" },
      { k: "usedAmbrosia", name: "Амброзия (+5% копки/стройки)", wiki: "Амброзия" },
      { k: "usedGummyWorm", name: "Липкий червь (+3 рыбалка)", wiki: "Липкий червь" },
      { k: "usedGalaxyPearl", name: "Жемчужина галактики (+0.03 удача)", wiki: "Жемчужина галактики" }
    ];
    const missShimmer = shimmerDefs.filter(s => !up[s.k]);
    if (missShimmer.length > 0) {
      score -= Math.min(10, missShimmer.length * 2);
      findings.push({
        sev: "warn",
        title: `Не собрано ${missShimmer.length} из 6 бесплатных баффов Мерцания`,
        detail: `Осталось: ${missShimmer.map(m => m.name).join(" • ")}.`,
        action: "Найди Мерцание в «Прочее → Сканер мира .wld» и брось туда базовые предметы!"
      });
    } else {
      findings.push({ sev: "ok", title: "Все 6 перманентных апгрейдов Мерцания съедены (6/6)!", detail: "Максимальные постоянные бонусы персонажа активны.", action: null });
    }

    // 6. Hotbar weapon prefixes
    const unreforgedHotbar = hotbar.slice(0, 5).filter(w => w.prefix === 0 && (w.stack || 1) === 1);
    if (unreforgedHotbar.length > 0) {
      score -= 6;
      findings.push({
        sev: "warn",
        title: `Предметы в хотбаре без перековки (${unreforgedHotbar.length})`,
        detail: unreforgedHotbar.map(w => w.name).join(", "),
        action: "Перекуй основное оружие в Легендарный / Нереальный / Мифический / Божественный / Безжалостный."
      });
    }

    // 7. Ready craftable upgrades check
    if (window.TERRARIA_TOOLS && window.TERRARIA_TOOLS.craftNowUpgrades && window.App && window.App.getOwnedInfo) {
      const readyNow = window.TERRARIA_TOOLS.craftNowUpgrades.filter(u => {
        const already = window.App.getOwnedInfo(u.wiki, u.name);
        if (already && already.count > 0) return false;
        return u.ingredients.every(ing => {
          const own = window.App.getOwnedInfo(ing.wiki, ing.name);
          return own && own.count >= (ing.qty || 1);
        });
      });
      if (readyNow.length > 0) {
        findings.push({
          sev: "warn",
          title: `Прямо сейчас можешь скрафтить ${readyNow.length} мощных апгрейдов!`,
          detail: readyNow.slice(0, 5).map(u => u.name).join(", "),
          action: "Открой «Крафты → Можно скрафтить сейчас», чтобы увидеть рецепты."
        });
      }
    }

    return {
      score: Math.max(15, Math.min(100, score)),
      findings,
      armor,
      accs,
      hotbar,
      postGolem,
      stageShort: prog ? prog.stageShort : (isHm ? "Хардмод" : "Дохардмод"),
      usedSource: prog ? prog.usedSource : "world",
      playerClassLabel: prog ? prog.playerClassLabel : null
    };
  }

  function paintDoctor(mount) {
    if (!mount) return;
    const pMeta = window.App.getState().playerMeta;
    const world = window.App.getActiveWorld();

    if (!pMeta && !doctorData) {
      mount.innerHTML = `
        <div class="card empty-state" style="padding:36px 20px;">
          <h3 style="margin:0 0 8px;color:#fff;">🩺 Доктор сборки — привяжите персонажа (.plr)</h3>
          <p style="max-width:500px;margin:0 auto 16px;">Я прочитаю твою текущую броню, 7 аксессуаров, все перековки и апгрейды Мерцания прямо из <code>.plr</code> и подскажу, где ты теряешь DPS и защиту на текущем этапе мира.</p>
          <button type="button" class="btn btn-primary" id="btnDocLinkPlr">Привязать персонажа (.plr)</button>
        </div>
      `;
      const b = mount.querySelector("#btnDocLinkPlr");
      if (b) b.addEventListener("click", () => window.App.showSyncHubModal("player"));
      return;
    }

    if (doctorLoading) {
      mount.innerHTML = `<div class="card empty-state" style="padding:36px;"><div class="spinner" style="margin-bottom:10px;"></div><div>Сканируем экипировку персонажа .plr...</div></div>`;
      return;
    }

    const src = doctorData || pMeta;
    const report = analyzeLoadout(src, world);
    const eq = (src && src.equipped) || { armor: [], accessories: [], misc: [], hotbar: [] };
    const scoreColor = report.score >= 82 ? "#34d399" : (report.score >= 58 ? "#f59e0b" : "#f87171");
    const verdict = report.score >= 85 ? "Отличная боевая готовность!" : (report.score >= 60 ? "Хорошо, но есть что усилить" : "Есть критические слабые места!");

    const slotChip = (s, emptyLbl) => {
      if (!s || !s.id) {
        return `<div class="doc-slot empty"><span class="doc-slot-empty">${esc(emptyLbl)}</span></div>`;
      }
      const isGoodP = GOOD_ACC_PREFIXES.has(s.prefix) || TOP_WEP_PREFIXES.has(s.prefix);
      return `
        <button type="button" class="doc-slot" data-open-wiki="${esc(s.name)}">
          <span class="item-mini-slot" style="width:32px;height:32px;">${window.Icons.itemSprite(s.id, s.en || s.name, 26, false)}</span>
          <div style="min-width:0;text-align:left;">
            <div class="doc-slot-name">${esc(s.name)}</div>
            <div class="doc-slot-pref ${isGoodP ? "good" : (s.prefix ? "mid" : "miss")}">
              ${s.prefixName ? esc(s.prefixName) : "Без перековки"}
            </div>
          </div>
        </button>
      `;
    };

    mount.innerHTML = `
      <div class="doc-hero glass-card">
        <div class="doc-score-ring" style="--score-col:${scoreColor}">
          <strong class="num">${report.score}</strong>
          <span>из 100</span>
        </div>
        <div style="flex:1;min-width:240px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <h3 style="margin:0;font-size:21px;color:#fff;">Диагноз для «${esc(src.name)}»</h3>
            <span class="tag" style="border-color:${scoreColor}66;background:${scoreColor}22;color:#fff;">${esc(verdict)}</span>
          </div>
          <div style="font-size:13px;color:var(--text-dim);margin-top:4px;">
            Мир: <strong style="color:#fff;">${esc(world.name)}</strong> • Этап: <strong style="color:var(--accent-bright);">${esc(report.stageShort)}</strong>${report.usedSource === "player" ? " (по персонажу)" : ""}${report.playerClassLabel ? ` • Класс: <strong style="color:#fff;">${esc(report.playerClassLabel)}</strong>` : ""} • ${src.statLifeMax || 100} HP / ${src.statManaMax || 20} MP
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary btn-sm" id="btnDocToPlanner">🧩 Открыть в Кукле персонажа</button>
          <button type="button" class="btn btn-sm" id="btnDocRefresh">🔄 Обновить .plr</button>
        </div>
      </div>

      ${doctorError ? `<div class="card" style="color:var(--red);margin-top:12px;">${esc(doctorError)}</div>` : ""}

      <div class="doc-equip-grid">
        <div class="card">
          <div class="acad-sec-title">Надетая броня (3)</div>
          <div class="doc-slots-col">
            ${[0, 1, 2].map(i => slotChip((eq.armor || [])[i], ["Шлем пуст", "Нагрудник пуст", "Ботинки пусты"][i])).join("")}
          </div>
        </div>
        <div class="card" style="grid-column:span 2;">
          <div class="acad-sec-title">Надетые аксессуары и перековки (до 7 слотов)</div>
          <div class="doc-slots-wrap">
            ${[0, 1, 2, 3, 4, 5, 6].map(i => slotChip((eq.accessories || [])[i], `Слот ${i + 1}`)).join("")}
          </div>
        </div>
      </div>

      <div class="acad-block-head" style="margin-top:14px;">
        <h4>Рекомендации по усилению (${report.findings.length})</h4>
        <span>Сортировка от критических проблем к подтверждённым сильным сторонам</span>
      </div>

      <div class="doc-findings-list">
        ${report.findings
          .sort((a, b) => ({ crit: 0, warn: 1, ok: 2 }[a.sev] - { crit: 0, warn: 1, ok: 2 }[b.sev]))
          .map(f => `
            <div class="card doc-finding sev-${f.sev}">
              <div class="doc-finding-head">
                <span class="doc-sev-badge">${f.sev === "crit" ? "❗ Критично" : (f.sev === "warn" ? "⚡ Улучшить" : "✓ Отлично")}</span>
                <strong style="color:#fff;font-size:14.5px;">${esc(f.title)}</strong>
              </div>
              <div style="font-size:13px;color:var(--text);line-height:1.45;">${esc(f.detail)}</div>
              ${f.action ? `<div style="font-size:12px;color:var(--accent);margin-top:5px;"><strong>Что сделать:</strong> ${esc(f.action)}</div>` : ""}
            </div>
          `).join("")}
      </div>
    `;

    const refBtn = mount.querySelector("#btnDocRefresh");
    if (refBtn) refBtn.addEventListener("click", () => loadDoctorData(true));
    const toPlan = mount.querySelector("#btnDocToPlanner");
    if (toPlan) {
      toPlan.addEventListener("click", () => {
        importPlrIntoPlanner(src);
        if (window.ViewsModule && window.ViewsModule.openBuildMode) {
          window.ViewsModule.openBuildMode("planner");
        }
      });
    }
  }

  function renderBuildDoctor(mount) {
    if (!mount) return;
    const pMeta = window.App.getState().playerMeta;
    if (pMeta && !doctorData && !doctorLoading && (!pMeta.equipped || !(pMeta.equipped.accessories || []).length)) {
      loadDoctorData(false);
    } else {
      paintDoctor(mount);
    }
  }

  /* =========================================================
     3. INTERACTIVE LOADOUT PLANNER ("КУКЛА ПЕРСОНАЖА")
     ========================================================= */
  function importPlrIntoPlanner(plr) {
    if (!plr) return;
    const eq = plr.equipped || {};
    planner.name = `${plr.name || "Персонаж"} (из .plr)`;
    planner.hp = plr.statLifeMax || 400;

    // Match armor set by first word of helmet/chest
    const armorItems = (eq.armor || []).filter(a => a && a.id > 0);
    if (armorItems.length) {
      const joined = armorItems.map(a => `${a.name} ${a.en}`.toLowerCase()).join(" ");
      const hit = ARMOR_SETS.find(s => s.id !== "none" && (joined.includes(s.name.split(" ")[0].toLowerCase()) || joined.includes(s.id.split("_")[0])));
      if (hit) planner.armorId = hit.id;
    }

    // Match accessories by exact Terraria item ID or name
    const eqAccs = eq.accessories || [];
    for (let i = 0; i < 7; i++) {
      const s = eqAccs[i];
      if (!s || !s.id) {
        planner.slots[i] = { accId: "none", prefixId: 0 };
        continue;
      }
      const match = ACCESSORY_CATALOG.find(a => a.itemIds.includes(s.id))
        || ACCESSORY_CATALOG.find(a => a.id !== "none" && s.name && a.name.toLowerCase().includes(s.name.toLowerCase().slice(0, 8)));
      const pMatch = ACC_PREFIXES.find(p => p.id === s.prefix);
      planner.slots[i] = {
        accId: match ? match.id : "none",
        prefixId: pMatch ? pMatch.id : 0
      };
    }

    // Match main weapon from hotbar
    const hb = (eq.hotbar || []).filter(h => h && h.id > 0);
    for (const h of hb) {
      const wm = WEAPON_CATALOG.find(w => w.itemIds.includes(h.id));
      if (wm) { planner.weaponId = wm.id; break; }
    }
  }

  function computePlannerStats() {
    const armor = ARMOR_SETS.find(a => a.id === planner.armorId) || ARMOR_SETS[0];
    const wep = WEAPON_CATALOG.find(w => w.id === planner.weaponId) || WEAPON_CATALOG[0];
    const boss = (window.TERRARIA_TOOLS && window.TERRARIA_TOOLS.bossDefenses || []).find(b => b.id === planner.bossId)
      || { id: "plantera", name: "Плантера", def: 36 };
    const world = window.App.getActiveWorld();
    const diff = (world && world.difficulty) || "expert";
    const defMult = diff === "master" ? 1.0 : (diff === "expert" ? 0.75 : 0.5);

    let totalDef = armor.def;
    let totalDmg = armor.dmg;
    let totalCrit = wep.crit + armor.crit;
    let totalAtkSpd = 0;
    let totalSpeed = armor.speed;
    let maxHeight = 0;
    let infFlight = false;
    let drMult = 1 - (armor.dr || 0);

    for (const sl of planner.slots) {
      const acc = ACCESSORY_CATALOG.find(a => a.id === sl.accId) || ACCESSORY_CATALOG[0];
      const pref = ACC_PREFIXES.find(p => p.id === sl.prefixId) || ACC_PREFIXES[ACC_PREFIXES.length - 1];
      if (acc.id !== "none") {
        totalDef += acc.def + pref.def;
        totalDmg += acc.dmg + pref.dmg;
        totalCrit += acc.crit + pref.crit;
        totalAtkSpd += acc.atkSpd + pref.atkSpd;
        totalSpeed += acc.speed + pref.speed;
        if (acc.height >= 999) infFlight = true;
        else if (acc.height > maxHeight) maxHeight = acc.height;
        if (acc.dr > 0) drMult *= (1 - acc.dr);
      }
    }

    // Buffs
    const b = planner.buffs;
    if (b.ironskin) totalDef += 8;
    if (b.food) { totalDef += 4; totalDmg += 10; totalCrit += 4; totalAtkSpd += 10; totalSpeed += 20; }
    if (b.endurance) drMult *= 0.90;
    if (b.wrath) totalDmg += 10;
    if (b.rage) totalCrit += 10;
    const totalDr = Math.round((1 - drMult) * 100);
    const effHp = Math.round((b.lifeforce ? planner.hp * 1.2 : planner.hp) / Math.max(0.25, drMult));

    // Real DPS vs Boss
    const effBossDef = Math.max(0, boss.def - (wep.pen || 0) - (b.ichor ? 15 : 0));
    const dmgAfterPct = wep.dmg * (1 + totalDmg / 100);
    const dmgPerHit = Math.max(1, dmgAfterPct - effBossDef * 0.5);
    const critChance = Math.min(1, Math.max(0, totalCrit / 100));
    const avgHit = dmgPerHit * (1 + critChance);
    const effUseTime = Math.max(4, wep.useTime / (1 + (wep.cls === "melee" ? totalAtkSpd : totalAtkSpd * 0.2) / 100));
    const hitsPerSec = (60 / effUseTime) * (wep.mult || 1);
    const dps = Math.round(avgHit * hitsPerSec);

    // Survivability vs standard 150 dmg hit
    const rawBossHit = diff === "master" ? 180 : (diff === "expert" ? 130 : 80);
    const hitAfterDef = Math.max(1, rawBossHit - Math.ceil(totalDef * defMult));
    const finalBossHit = Math.max(1, Math.round(hitAfterDef * drMult));
    const maxHpReal = Math.round(b.lifeforce ? planner.hp * 1.2 : planner.hp);
    const hitsToDie = Math.max(1, Math.ceil(maxHpReal / finalBossHit));

    return { armor, wep, boss, totalDef, totalDr, totalDmg, totalCrit: Math.min(100, totalCrit), totalAtkSpd, totalSpeed, maxHeight, infFlight, effHp, dps, finalBossHit, hitsToDie, maxHpReal };
  }

  function encodeLoadoutCode() {
    try {
      const json = JSON.stringify({ n: planner.name, a: planner.armorId, w: planner.weaponId, b: planner.bossId, s: planner.slots.map(x => [x.accId, x.prefixId]) });
      return "TL1:" + btoa(unescape(encodeURIComponent(json)));
    } catch (_) {
      return "";
    }
  }

  function decodeLoadoutCode(code) {
    const clean = String(code || "").trim();
    if (!clean.startsWith("TL1:")) throw new Error("Код должен начинаться с TL1:");
    const obj = JSON.parse(decodeURIComponent(escape(atob(clean.slice(4)))));
    if (!obj || !Array.isArray(obj.s)) throw new Error("Повреждённый код сборки");
    planner.name = obj.n || "Сборка друга";
    planner.armorId = obj.a || "none";
    planner.weaponId = obj.w || "terra_blade";
    planner.bossId = obj.b || "plantera";
    planner.slots = Array.from({ length: 7 }, (_, i) => ({
      accId: (obj.s[i] && obj.s[i][0]) || "none",
      prefixId: (obj.s[i] && Number(obj.s[i][1])) || 0
    }));
  }

  function renderLoadoutPlanner(mount) {
    if (!mount) return;
    const st = computePlannerStats();
    const bosses = (window.TERRARIA_TOOLS && window.TERRARIA_TOOLS.bossDefenses) || [{ id: "plantera", name: "Плантера", def: 36 }];
    const savedPresets = (window.App.getState().customLoadouts) || [];

    const accGroups = {};
    for (const a of ACCESSORY_CATALOG) {
      if (!accGroups[a.cat]) accGroups[a.cat] = [];
      accGroups[a.cat].push(a);
    }
    const buildAccOpts = (selectedId) => Object.entries(accGroups).map(([cat, list]) =>
      `<optgroup label="${esc(cat)}">${list.map(a => `<option value="${esc(a.id)}" ${a.id === selectedId ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</optgroup>`
    ).join("");

    mount.innerHTML = `
      <div class="plan-top-bar glass-card">
        <div style="display:flex;align-items:center;gap:10px;flex:1;min-width:220px;">
          <input id="planNameInp" class="form-input" style="max-width:240px;" value="${esc(planner.name)}" placeholder="Название сборки..." />
          <button type="button" class="btn btn-sm btn-primary" id="btnPlanImportPlr">📥 Загрузить из моего .plr</button>
        </div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" id="btnPlanSavePreset">💾 Сохранить пресет</button>
          <button type="button" class="btn btn-sm" id="btnPlanCopyCode">📋 Код для друга (TL1)</button>
          <button type="button" class="btn btn-sm" id="btnPlanImportCode">📥 Вставить код TL1</button>
        </div>
      </div>

      ${savedPresets.length ? `
        <div class="chip-row" style="margin:10px 0 0;">
          <span style="font-size:12px;color:var(--text-dim);align-self:center;">Сохранённые:</span>
          ${savedPresets.map((pr, idx) => `
            <span class="plan-preset-pill">
              <button type="button" class="chip" data-plan-load="${idx}" style="margin:0;">${esc(pr.name || "Пресет")}</button>
              <button type="button" class="plan-preset-del" data-plan-del="${idx}" title="Удалить">×</button>
            </span>
          `).join("")}
        </div>
      ` : ""}

      <div class="plan-grid">
        <!-- Left: Paper Doll -->
        <div class="card">
          <div class="acad-sec-title">Экипировка (Кукла персонажа)</div>

          <div class="plan-row-2">
            <div class="form-field" style="margin:0;">
              <label>Комплект брони</label>
              <select id="planArmorSel" class="form-input">
                ${ARMOR_SETS.map(a => `<option value="${esc(a.id)}" ${a.id === planner.armorId ? "selected" : ""}>${esc(a.name)} (${a.def} защ.)</option>`).join("")}
              </select>
            </div>
            <div class="form-field" style="margin:0;">
              <label>Основное оружие</label>
              <select id="planWepSel" class="form-input">
                ${WEAPON_CATALOG.map(w => `<option value="${esc(w.id)}" ${w.id === planner.weaponId ? "selected" : ""}>${esc(w.name)} (${w.dmg} ур.)</option>`).join("")}
              </select>
            </div>
          </div>

          <div class="tip-box" style="margin:10px 0 12px;padding:8px 11px;font-size:12px;">
            <strong>Бонус сета:</strong> ${esc(st.armor.bonus)}
          </div>

          <div class="acad-sec-title">7 слотов аксессуаров и перековки</div>
          <div class="plan-slots-list">
            ${planner.slots.map((sl, idx) => {
              const acc = ACCESSORY_CATALOG.find(a => a.id === sl.accId) || ACCESSORY_CATALOG[0];
              return `
                <div class="plan-slot-row">
                  <span class="item-mini-slot" style="width:32px;height:32px;">
                    ${acc.wiki ? window.Icons.titleSprite(acc.wiki, 24, true) : `<span style="opacity:.35;font-size:12px;">${idx + 1}</span>`}
                  </span>
                  <select class="form-input plan-acc-sel" data-plan-acc="${idx}">${buildAccOpts(sl.accId)}</select>
                  <select class="form-input plan-pref-sel" data-plan-pref="${idx}">
                    ${ACC_PREFIXES.map(p => `<option value="${p.id}" ${p.id === sl.prefixId ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
                  </select>
                </div>
              `;
            }).join("")}
          </div>

          <div style="margin-top:12px;">
            <div class="acad-sec-title">Боевые зелья и дебаффы</div>
            <div class="chip-row" style="margin:0;">
              ${[
                { k: "ironskin", l: "+8 Железная кожа" },
                { k: "endurance", l: "−10% Выносливость" },
                { k: "wrath", l: "+10% Гнев" },
                { k: "rage", l: "+10% Ярость" },
                { k: "ichor", l: "−15 броня Ихор" },
                { k: "food", l: "Изысканная еда" },
                { k: "lifeforce", l: "+20% Жизненная сила" }
              ].map(bf => `<button type="button" class="chip ${planner.buffs[bf.k] ? "active" : ""}" data-plan-buff="${bf.k}">${bf.l}</button>`).join("")}
            </div>
          </div>
        </div>

        <!-- Right: Real-Time Telemetry & DPS -->
        <div class="card plan-stats-panel">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
            <div class="acad-sec-title" style="margin:0;">Итоговые характеристики</div>
            <select id="planBossSel" class="form-input" style="max-width:210px;padding:5px 9px;font-size:12px;">
              ${bosses.map(b => `<option value="${esc(b.id)}" ${b.id === planner.bossId ? "selected" : ""}>Босс: ${esc(b.name)} (${b.def} защ.)</option>`).join("")}
            </select>
          </div>

          <div class="plan-hero-metrics">
            <div class="plan-metric-box accent">
              <span>Ожидаемый DPS (${esc(st.boss.name)})</span>
              <strong class="num">${st.dps.toLocaleString("ru-RU")}</strong>
              <small>${esc(st.wep.name)}</small>
            </div>
            <div class="plan-metric-box blue">
              <span>Итоговая защита / DR</span>
              <strong class="num">${st.totalDef} <small style="font-size:14px;color:var(--purple);">−${st.totalDr}%</small></strong>
              <small>Выдержишь ~${st.hitsToDie} уд. (EHP: ${st.effHp})</small>
            </div>
          </div>

          <div class="def-breakdown" style="margin-top:12px;">
            <div class="def-bd-row"><span>Бонус к урону</span><strong class="num" style="color:var(--accent);">+${st.totalDmg}%</strong></div>
            <div class="def-bd-row"><span>Шанс крита</span><strong class="num" style="color:var(--gold);">${st.totalCrit}%</strong></div>
            <div class="def-bd-row"><span>Бонус скорости атаки</span><strong class="num">+${st.totalAtkSpd}%</strong></div>
            <div class="def-bd-row"><span>Бонус скорости бега</span><strong class="num">+${st.totalSpeed}%</strong></div>
            <div class="def-bd-row"><span>Полёт (крылья)</span><strong class="num" style="color:#60a5fa;">${st.infFlight ? "∞ Бесконечный!" : (st.maxHeight ? `${st.maxHeight} блоков` : "Нет крыльев")}</strong></div>
            <div class="def-bd-row"><span>Макс. здоровье (с баффами)</span><strong class="num" style="color:#fca5a5;">${st.maxHpReal} HP</strong></div>
          </div>

          <div class="tip-box" style="margin-top:12px;">
            <strong>Экспериментируй:</strong> меняй «Грозный» на «Удачливый» или «Охранный» в слотах слева и смотри, как мгновенно меняется DPS и EHP против выбранного босса!
          </div>
        </div>
      </div>
    `;

    mount.querySelector("#planNameInp").addEventListener("input", (e) => { planner.name = e.target.value; });
    mount.querySelector("#planArmorSel").addEventListener("change", (e) => { planner.armorId = e.target.value; renderLoadoutPlanner(mount); });
    mount.querySelector("#planWepSel").addEventListener("change", (e) => { planner.weaponId = e.target.value; renderLoadoutPlanner(mount); });
    mount.querySelector("#planBossSel").addEventListener("change", (e) => { planner.bossId = e.target.value; renderLoadoutPlanner(mount); });

    mount.querySelectorAll("[data-plan-acc]").forEach(sel => {
      sel.addEventListener("change", () => {
        planner.slots[Number(sel.dataset.planAcc)].accId = sel.value;
        renderLoadoutPlanner(mount);
      });
    });
    mount.querySelectorAll("[data-plan-pref]").forEach(sel => {
      sel.addEventListener("change", () => {
        planner.slots[Number(sel.dataset.planPref)].prefixId = Number(sel.value) || 0;
        renderLoadoutPlanner(mount);
      });
    });
    mount.querySelectorAll("[data-plan-buff]").forEach(btn => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.planBuff;
        planner.buffs[k] = !planner.buffs[k];
        renderLoadoutPlanner(mount);
      });
    });

    mount.querySelector("#btnPlanImportPlr").addEventListener("click", async () => {
      try {
        const r = await fetch("/api/game/player-loadout");
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "Привяжите .plr");
        doctorData = d;
        importPlrIntoPlanner(d);
        renderLoadoutPlanner(mount);
        window.App.toast(`Загружен персонаж «${d.name}» из .plr!`);
      } catch (err) {
        window.App.toast(err.message);
      }
    });

    mount.querySelector("#btnPlanSavePreset").addEventListener("click", async () => {
      const list = [...((window.App.getState().customLoadouts) || [])];
      const copy = JSON.parse(JSON.stringify(planner));
      const idx = list.findIndex(x => x.name === copy.name);
      if (idx >= 0) list[idx] = copy;
      else list.unshift(copy);
      await window.App.saveStatePatch({ customLoadouts: list.slice(0, 16) });
      renderLoadoutPlanner(mount);
      window.App.toast(`Сборка «${copy.name}» сохранена!`);
    });

    mount.querySelector("#btnPlanCopyCode").addEventListener("click", () => {
      const code = encodeLoadoutCode();
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).catch(() => {});
      window.App.toast("Код сборки TL1 скопирован — отправь другу в Discord!");
    });

    mount.querySelector("#btnPlanImportCode").addEventListener("click", () => {
      const raw = prompt("Вставьте код сборки (TL1:...):");
      if (!raw) return;
      try {
        decodeLoadoutCode(raw);
        renderLoadoutPlanner(mount);
        window.App.toast(`Импортирована сборка «${planner.name}»!`);
      } catch (err) {
        window.App.toast("Ошибка: " + err.message);
      }
    });

    mount.querySelectorAll("[data-plan-load]").forEach(btn => {
      btn.addEventListener("click", () => {
        const pr = savedPresets[Number(btn.dataset.planLoad)];
        if (!pr) return;
        planner = JSON.parse(JSON.stringify(pr));
        renderLoadoutPlanner(mount);
      });
    });
    mount.querySelectorAll("[data-plan-del]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const list = [...savedPresets];
        list.splice(Number(btn.dataset.planDel), 1);
        await window.App.saveStatePatch({ customLoadouts: list });
        renderLoadoutPlanner(mount);
      });
    });
  }

  /* =========================================================
     4. REAL WORLD VILLAGES & MISSING NPCS SCANNER (.WLD)
     ========================================================= */
  async function loadWorldVillages(force = false) {
    villageLoading = true;
    villageError = "";
    const mount = document.getElementById("smartVillagesMount");
    if (mount) paintVillages(mount);
    try {
      const resp = await fetch("/api/game/world-npcs");
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Не удалось прочитать НИПов из .wld");
      villageData = data;
    } catch (err) {
      villageError = err.message || "Ошибка чтения .wld";
    } finally {
      villageLoading = false;
      const m2 = document.getElementById("smartVillagesMount");
      if (m2) paintVillages(m2);
    }
  }

  function paintVillages(mount) {
    if (!mount) return;
    const world = window.App.getActiveWorld();
    if (!world.linkedSavePath) {
      mount.innerHTML = `
        <div class="card empty-state" style="padding:36px 20px;">
          <h3 style="margin:0 0 8px;color:#fff;">🏠 Сканер реальных деревень и НИПов (.wld)</h3>
          <p style="max-width:480px;margin:0 auto 16px;">Привяжите локальный файл мира <code>.wld</code>, чтобы увидеть всех заселённых НИПов, проверить деревни на тесноту и узнать, кого вы ещё не спасли!</p>
          <button type="button" class="btn btn-primary" id="btnVilLinkWld">Привязать мир (.wld)</button>
        </div>
      `;
      const b = mount.querySelector("#btnVilLinkWld");
      if (b) b.addEventListener("click", () => window.App.showSyncHubModal("world"));
      return;
    }

    if (villageLoading) {
      mount.innerHTML = `<div class="card empty-state" style="padding:36px;"><div class="spinner" style="margin-bottom:10px;"></div><div>Читаем дома и НИПов из .wld...</div></div>`;
      return;
    }

    if (villageError || !villageData) {
      mount.innerHTML = `
        <div class="card">
          <div style="color:var(--red);margin-bottom:10px;">${esc(villageError || "Нет данных")}</div>
          <button type="button" class="btn btn-sm btn-primary" id="btnVilRetry">Повторить сканирование</button>
        </div>
      `;
      const r = mount.querySelector("#btnVilRetry");
      if (r) r.addEventListener("click", () => loadWorldVillages(true));
      return;
    }

    const d = villageData;
    const present = new Set(d.presentSlugs || []);
    const savedNames = new Set(d.savedNpcs || []);
    const allNpcs = (window.TERRARIA_NPCS && window.TERRARIA_NPCS.list) || [];
    const missing = allNpcs.filter(n => !present.has(n.id));
    const totalTown = allNpcs.length || 26;
    const pct = Math.round((present.size / totalTown) * 100);
    const totalWarnings = (d.villages || []).reduce((acc, v) => acc + (v.warnings || []).length, 0);

    mount.innerHTML = `
      <div class="glass-card" style="padding:16px 18px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px;">
          <div>
            <h3 style="margin:0;font-size:19px;color:#fff;">Деревни мира «${esc(d.worldTitle || world.name)}»</h3>
            <div style="font-size:12.5px;color:var(--text-dim);margin-top:2px;">
              Заселено НИПов: <strong class="num" style="color:var(--accent);">${present.size} / ${totalTown} (${pct}%)</strong> • Найдено деревень: <strong class="num">${(d.villages || []).length}</strong>
              ${totalWarnings > 0 ? ` • <span style="color:#fca5a5;">Замечаний по ценам: ${totalWarnings}</span>` : ` • <span style="color:var(--accent);">Все деревни без тесноты ✓</span>`}
            </div>
          </div>
          <button type="button" class="btn btn-sm" id="btnVilRefresh">🔄 Обновить из .wld</button>
        </div>
        <div class="progress-bar" style="height:7px;"><div class="progress-fill" style="width:${pct}%"></div></div>
      </div>

      <div class="acad-block-head" style="margin-bottom:10px;">
        <h4>Найденные деревни и дома (${(d.villages || []).length})</h4>
        <span>Автоматическая кластеризация по расстоянию ≤ 120 блоков между домами</span>
      </div>

      <div class="vil-grid">
        ${(d.villages || []).length ? d.villages.map(v => `
          <div class="card vil-card ${v.crowded ? "is-crowded" : ""}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
              <div>
                <strong style="color:#fff;font-size:15px;">Деревня #${v.index} • ${esc(v.layer)}</strong>
                <div style="font-size:11.5px;color:var(--text-dim);" class="num">${esc(v.coords)}</div>
              </div>
              <span class="tag ${v.crowded ? "tag-hp" : "tag-accent"} num">${v.count} НИП${v.count === 1 ? "" : (v.count < 5 ? "а" : "ов")}</span>
            </div>
            <div class="acad-acc-row" style="margin-bottom:8px;">
              ${(v.members || []).map(m => `
                <button type="button" class="acad-mini-chip ${m.homeless ? "" : "is-owned"}" data-open-wiki="${esc(m.name)}" title="${esc(m.displayName || m.name)}${m.homeless ? " (Без дома!)" : ""}">
                  ${window.Icons.titleSprite(m.name, 18, true)}
                  <span>${esc(m.name)}${m.shimmered ? " ✨" : ""}${m.homeless ? " (без дома)" : ""}</span>
                </button>
              `).join("")}
            </div>
            ${(v.warnings || []).length ? v.warnings.map(w => `
              <div class="vil-warn">${esc(w)}</div>
            `).join("") : `<div style="font-size:12px;color:var(--accent);">✓ Отличная плотность — нет штрафа за тесноту!</div>`}
          </div>
        `).join("") : `<div class="card" style="color:var(--text-dim);">В мире пока нет заселённых городских НИПов.</div>`}
      </div>

      <div class="acad-block-head" style="margin:18px 0 10px;">
        <h4>Кого ещё нет в мире (${missing.length})</h4>
        <span>Сразу с условием появления или спасения</span>
      </div>

      ${missing.length ? `
        <div class="npc-table-grid">
          ${missing.map(n => {
            const wasSaved = savedNames.has(n.name);
            return `
              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
                  <div style="display:flex;align-items:center;gap:9px;">
                    <span class="item-mini-slot" style="width:32px;height:32px;">${window.Icons.titleSprite(n.wiki, 26, true)}</span>
                    <strong style="color:#fff;">${esc(n.name)}</strong>
                  </div>
                  <span class="tag ${wasSaved ? "tag-gold" : ""}" style="font-size:10.5px;">${wasSaved ? "Спасён — нужен дом!" : "Не заселён"}</span>
                </div>
                <div style="font-size:12.5px;color:var(--text);margin-bottom:5px;"><strong>Условие:</strong> ${esc(n.condition)}</div>
                <div style="font-size:12px;color:var(--text-dim);">${esc(n.role)}</div>
              </div>
            `;
          }).join("")}
        </div>
      ` : `<div class="tip-box">Поздравляем! Все городские НИПы Terraria уже живут в твоём мире!</div>`}
    `;

    const rf = mount.querySelector("#btnVilRefresh");
    if (rf) rf.addEventListener("click", () => loadWorldVillages(true));
  }

  function renderWorldVillages(mount) {
    if (!mount) return;
    const world = window.App.getActiveWorld();
    if (world.linkedSavePath && !villageData && !villageLoading) {
      loadWorldVillages(false);
    } else {
      paintVillages(mount);
    }
  }

  /* =========================================================
     5. DEDICATED ACHIEVEMENTS SECTION + STEP-BY-STEP GUIDES
     ========================================================= */
  let achFilter = "all"; // "all" | "1.4.5" | "slayer" | "collector" | "explorer" | "challenger"
  let achDiffFilter = "all"; // "all" | "easy" | "medium" | "hard"
  let achSearch = "";
  let achOnlyMissing = false;
  let selectedAchId = "book_worm";

  function evalAutoAchievement(ach, ctx) {
    const a = ach.auto;
    if (!a) return false;
    const { defeated, events, meta, pMeta, ownedById, eq } = ctx;
    switch (a.type) {
      case "boss":
        return defeated.has(a.boss);
      case "boss_in_seed":
        return defeated.has(a.boss) && Array.isArray(meta.specialSeeds) && meta.specialSeeds.some(s => String(s).toLowerCase().includes(a.seed.toLowerCase()));
      case "event":
        return events.has(a.event);
      case "hardmode":
        return !!(meta.hardMode || defeated.has("wall_of_flesh"));
      case "allMechs":
        return defeated.has("the_twins") && defeated.has("the_destroyer") && defeated.has("skeletron_prime");
      case "allBosses":
        return ["eye_of_cthulhu", "skeletron", "wall_of_flesh", "the_twins", "the_destroyer", "skeletron_prime", "plantera", "golem", "lunatic_cultist", "moon_lord"].every(b => defeated.has(b));
      case "dd2Tier3":
        return Array.isArray(meta.dd2Tiers) && meta.dd2Tiers.includes(3);
      case "altar":
        return Number(meta.altarCount || 0) > 0;
      case "combatBooks":
        return !!(meta.worldUpgrades && meta.worldUpgrades.combatBook1 && meta.worldUpgrades.combatBook2);
      case "anySecretSeed":
        return Array.isArray(meta.specialSeeds) && meta.specialSeeds.length > 0;
      case "hp":
        return Number(pMeta.statLifeMax || 0) >= a.min;
      case "mp":
        return Number(pMeta.statManaMax || 0) >= a.min;
      case "hpMp":
        return Number(pMeta.statLifeMax || 0) >= a.hp && Number(pMeta.statManaMax || 0) >= a.mp;
      case "angler":
        return Number(pMeta.anglerQuests || 0) >= a.min;
      case "torchGod":
        return !!(pMeta.upgrades && pMeta.upgrades.unlockedBiomeTorches);
      case "shimmerAny": {
        const u = pMeta.upgrades || {};
        return !!(u.usedAegisCrystal || u.usedAegisFruit || u.usedArcaneCrystal || u.usedGalaxyPearl || u.usedGummyWorm || u.usedAmbrosia);
      }
      case "shimmerAll": {
        const u = pMeta.upgrades || {};
        return !!(u.usedAegisCrystal && u.usedAegisFruit && u.usedArcaneCrystal && u.usedGalaxyPearl && u.usedGummyWorm && u.usedAmbrosia);
      }
      case "fullArmor":
        return ((eq.armor || []).filter(s => s && s.id > 0).length) >= 3;
      case "hasWings":
        return (eq.accessories || []).some(s => s && s.id > 0 && /крылья|wing|ховерборд|hoverboard|starboard|небесная доска|booster|ускоритель|mantle|мантия|jetpack|ранец/i.test(`${s.name || ""} ${s.en || ""}`));
      case "hasHook":
        return !!(eq.misc && eq.misc[4] && eq.misc[4].id > 0);
      case "hasMount":
        return !!(eq.misc && eq.misc[3] && eq.misc[3].id > 0);
      case "itemAny":
        return (a.ids || []).some(id => Number(ownedById[String(id)] || 0) > 0);
      default:
        return false;
    }
  }

  function buildAchContext() {
    const s = window.App.getState();
    const world = window.App.getActiveWorld();
    const ownSum = window.App.getOwnedSummary ? window.App.getOwnedSummary() : null;
    return {
      world,
      manualSet: new Set(s.completedAchievements || []),
      defeated: new Set(world.defeatedBosses || []),
      events: new Set(world.defeatedEvents || []),
      meta: world.gameMeta || {},
      pMeta: s.playerMeta || {},
      eq: (s.playerMeta && s.playerMeta.equipped) || { armor: [], accessories: [], misc: [] },
      ownedById: (ownSum && ownSum.byId) || (s.playerMeta && s.playerMeta.itemTotals) || {}
    };
  }

  function getAchievementsSummary() {
    const list = window.TERRARIA_ACHIEVEMENTS || [];
    const ctx = buildAchContext();
    let done = 0;
    let autoCount = 0;
    let new145Done = 0;
    let new145Total = 0;
    const byCat = { slayer: [0, 0], collector: [0, 0], explorer: [0, 0], challenger: [0, 0] };
    for (const a of list) {
      const isAuto = evalAutoAchievement(a, ctx);
      const isDone = isAuto || ctx.manualSet.has(a.id);
      if (isAuto) autoCount++;
      if (isDone) done++;
      if (byCat[a.cat]) {
        byCat[a.cat][1]++;
        if (isDone) byCat[a.cat][0]++;
      }
      if (a.ver === "1.4.5") {
        new145Total++;
        if (isDone) new145Done++;
      }
    }
    return {
      done,
      total: list.length,
      pct: list.length ? Math.round((done / list.length) * 100) : 0,
      autoCount,
      new145Done,
      new145Total,
      byCat
    };
  }

  function resolveAchGuide(ach, world) {
    const diff = (world && world.difficulty) || "expert";
    const diffLabels = { classic: "Классика", expert: "Эксперт", master: "Мастер" };
    let steps = Array.isArray(ach.steps) && ach.steps.length ? [...ach.steps] : [];
    let bossObj = null;

    if (ach.bossId && window.TERRARIA_BOSSES) {
      bossObj = window.TERRARIA_BOSSES.find(b => b.id === ach.bossId) || null;
    }
    if (!steps.length && bossObj) {
      steps = [
        `Подготовка: собери актуальную сборку этапа «${bossObj.stageLabel}» (HP босса на «${diffLabels[diff]}»: ${bossObj.hp[diff]}).`,
        `Как призвать: ${bossObj.summon}`,
        `Условия боя: ${bossObj.condition}`,
        `Тактика и арена: ${bossObj.tips}`
      ];
    } else if (!steps.length && ach.how) {
      steps = [ach.how];
    }

    const items = Array.isArray(ach.items) ? ach.items : [];
    const tip = ach.tip || (bossObj ? `Ключевой лут с босса: ${(bossObj.loot || []).slice(0, 3).join(", ")}.` : ach.how || "");
    const tool = ach.tool || (bossObj ? { label: "📐 Схема арены под босса", tab: "guides", sub: "arenas", bossId: bossObj.id } : null);
    return { steps, items, tip, tool, bossObj };
  }

  function renderAchievements(mount) {
    if (!mount) return;
    const list = window.TERRARIA_ACHIEVEMENTS || [];
    const ctx = buildAchContext();
    const sum = getAchievementsSummary();
    const q = achSearch.trim().toLowerCase();

    const catLabels = {
      slayer: "Убийца",
      collector: "Коллекционер",
      explorer: "Исследователь",
      challenger: "Испытания"
    };
    const diffMeta = {
      easy: { label: "Лёгкая", cls: "tag-accent" },
      medium: { label: "Средняя", cls: "tag-blue" },
      hard: { label: "Сложная", cls: "tag-gold" },
      grind: { label: "Долгая / Хардкор", cls: "tag-hp" }
    };

    const enriched = list.map(a => {
      const isAuto = evalAutoAchievement(a, ctx);
      const isManual = ctx.manualSet.has(a.id);
      return { ...a, isAuto, isManual, isDone: isAuto || isManual };
    });

    const filtered = enriched.filter(a => {
      if (achFilter === "1.4.5" && a.ver !== "1.4.5") return false;
      if (achFilter !== "all" && achFilter !== "1.4.5" && a.cat !== achFilter) return false;
      if (achDiffFilter === "easy" && a.diff !== "easy") return false;
      if (achDiffFilter === "medium" && a.diff !== "medium") return false;
      if (achDiffFilter === "hard" && a.diff !== "hard" && a.diff !== "grind") return false;
      if (achOnlyMissing && a.isDone) return false;
      if (q) {
        const hay = `${a.ru} ${a.en} ${a.desc} ${a.how || ""} ${a.tip || ""} ${(a.steps || []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    let current = filtered.find(a => a.id === selectedAchId) || filtered[0] || enriched[0];
    if (current) selectedAchId = current.id;
    const guide = current ? resolveAchGuide(current, ctx.world) : null;
    const curDm = current ? (diffMeta[current.diff] || diffMeta.easy) : diffMeta.easy;

    mount.innerHTML = `
      <div class="page-header">
        <div>
          <h2 class="page-title">Достижения Terraria 1.4.5+</h2>
          <p class="page-subtitle">Все ${sum.total} ачивок (включая 22 новых 1.4.5) • авто-отметка из .wld/.plr и подробный пошаговый гайд на каждую</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <span class="tag tag-accent num" style="font-size:13px;padding:4px 11px;">${sum.done} / ${sum.total} (${sum.pct}%)</span>
          <span class="tag tag-purple num" style="font-size:12.5px;padding:4px 10px;">✨ 1.4.5: ${sum.new145Done}/${sum.new145Total}</span>
        </div>
      </div>

      <div class="glass-card ach-hero" style="margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px;">
          <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12.5px;color:var(--text-dim);">
            <span>Авто из .wld/.plr: <strong class="num" style="color:var(--accent);">${sum.autoCount}</strong></span>
            <span>Убийца: <strong class="num" style="color:#fff;">${sum.byCat.slayer[0]}/${sum.byCat.slayer[1]}</strong></span>
            <span>Коллекционер: <strong class="num" style="color:#fff;">${sum.byCat.collector[0]}/${sum.byCat.collector[1]}</strong></span>
            <span>Исследователь: <strong class="num" style="color:#fff;">${sum.byCat.explorer[0]}/${sum.byCat.explorer[1]}</strong></span>
            <span>Испытания: <strong class="num" style="color:#fff;">${sum.byCat.challenger[0]}/${sum.byCat.challenger[1]}</strong></span>
          </div>
          <div style="display:flex;gap:7px;flex-wrap:wrap;">
            <button type="button" class="chip ${achOnlyMissing ? "active" : ""}" id="btnAchOnlyMissing" style="margin:0;">Только невыполненные</button>
          </div>
        </div>
        <div class="progress-bar" style="height:8px;"><div class="progress-fill" style="width:${sum.pct}%"></div></div>
      </div>

      <div class="ach-toolbar">
        <div class="chip-row" style="margin:0;">
          <button type="button" class="chip ${achFilter === "all" ? "active" : ""}" data-ach-f="all">Все (${sum.total})</button>
          <button type="button" class="chip ${achFilter === "1.4.5" ? "active" : ""}" data-ach-f="1.4.5" style="border-color:rgba(192,132,252,0.55);">✨ Новые 1.4.5 (${sum.new145Total})</button>
          <button type="button" class="chip ${achFilter === "slayer" ? "active" : ""}" data-ach-f="slayer">⚔️ Убийца</button>
          <button type="button" class="chip ${achFilter === "collector" ? "active" : ""}" data-ach-f="collector">🏆 Коллекционер</button>
          <button type="button" class="chip ${achFilter === "explorer" ? "active" : ""}" data-ach-f="explorer">🧭 Исследователь</button>
          <button type="button" class="chip ${achFilter === "challenger" ? "active" : ""}" data-ach-f="challenger">⚡ Испытания</button>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <select id="achDiffSel" class="form-input" style="width:170px;padding:6px 10px;font-size:12.5px;">
            <option value="all" ${achDiffFilter === "all" ? "selected" : ""}>Любая сложность</option>
            <option value="easy" ${achDiffFilter === "easy" ? "selected" : ""}>Лёгкие (быстрые)</option>
            <option value="medium" ${achDiffFilter === "medium" ? "selected" : ""}>Средние</option>
            <option value="hard" ${achDiffFilter === "hard" ? "selected" : ""}>Сложные и долгие</option>
          </select>
          <input id="achSearchInp" class="form-input" style="width:260px;padding:6px 11px;font-size:13px;" placeholder="Поиск ачивки или гайда..." value="${esc(achSearch)}" />
        </div>
      </div>

      <div class="ach-master-detail">
        <!-- Left: Scrollable Achievements List -->
        <div class="ach-list-col" id="achListCol">
          ${filtered.length ? filtered.map(a => {
            const dm = diffMeta[a.diff] || diffMeta.easy;
            const isSel = current && a.id === current.id;
            return `
              <div class="ach-row ${isSel ? "selected" : ""} ${a.isDone ? "is-done" : ""} ${a.ver === "1.4.5" ? "is-145" : ""}" data-ach-select="${esc(a.id)}">
                <button type="button" class="ach-check ${a.isDone ? "checked" : ""}" data-ach-toggle="${esc(a.id)}" title="${a.isAuto ? "Авто из .wld/.plr (клик — вручную)" : "Отметить выполненным"}">
                  ${a.isDone ? window.Icons.svg("check") : ""}
                </button>
                <div class="item-mini-slot" style="width:34px;height:34px;">${window.Icons.titleSprite(a.wiki, 26, true)}</div>
                <div style="min-width:0;flex:1;">
                  <div class="ach-row-title">
                    <span>${esc(a.ru)}</span>
                    ${a.ver === "1.4.5" ? `<span class="tag tag-purple" style="font-size:9.5px;padding:1px 5px;">1.4.5</span>` : ""}
                    ${a.isAuto ? `<span class="tag tag-accent" style="font-size:9.5px;padding:1px 5px;">Авто</span>` : ""}
                  </div>
                  <div class="ach-row-sub">${esc(a.en)} • ${esc(a.stage || catLabels[a.cat])}</div>
                </div>
                <span class="tag ${dm.cls}" style="font-size:10px;padding:1px 6px;flex-shrink:0;">${esc(dm.label)}</span>
              </div>
            `;
          }).join("") : `<div class="card" style="text-align:center;color:var(--text-dim);padding:26px;">По этому фильтру ачивок не найдено</div>`}
        </div>

        <!-- Right: Detailed Step-by-Step Guide Panel -->
        <div class="card ach-guide-panel">
          ${current && guide ? `
            <div class="ach-guide-head">
              <div style="display:flex;align-items:center;gap:14px;min-width:0;flex:1;">
                <div class="sprite-slot lg">${window.Icons.titleSprite(current.wiki, 42, false)}</div>
                <div style="min-width:0;">
                  <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                    <h3 style="margin:0;font-size:21px;color:#fff;">${esc(current.ru)}</h3>
                    ${current.ver === "1.4.5" ? `<span class="tag tag-purple">✨ Новое в 1.4.5</span>` : ""}
                  </div>
                  <div style="font-size:12.5px;color:var(--text-dim);margin-top:2px;">${esc(current.en)}</div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:7px;">
                    <span class="tag ${curDm.cls}">${esc(curDm.label)}</span>
                    <span class="tag">${esc(catLabels[current.cat] || current.cat)}</span>
                    ${current.stage ? `<span class="tag tag-blue">Этап: ${esc(current.stage)}</span>` : ""}
                    ${current.time ? `<span class="tag num">⏱ ${esc(current.time)}</span>` : ""}
                  </div>
                </div>
              </div>
            </div>

            <div class="ach-guide-actions">
              <button type="button" class="btn btn-sm ${current.isDone ? "" : "btn-primary"}" data-ach-toggle="${esc(current.id)}">
                ${window.Icons.svg("check")} ${current.isDone ? (current.isAuto ? "Выполнено (Авто .wld/.plr)" : "Выполнено (снять)") : "Отметить выполненным"}
              </button>
              <button type="button" class="btn btn-sm btn-wiki" data-open-wiki="${esc(current.wiki)}">${window.Icons.svg("book")} Открыть Вики</button>
              ${current.seed ? `<button type="button" class="btn btn-sm" id="btnAchCopySeed" data-seed="${esc(current.seed)}">📋 Сид: <code>${esc(current.seed)}</code></button>` : ""}
              ${guide.tool ? `<button type="button" class="btn btn-sm" id="btnAchOpenTool">${esc(guide.tool.label)}</button>` : ""}
              ${guide.bossObj ? `<button type="button" class="btn btn-sm" id="btnAchOpenBoss">📈 Карточка босса</button>` : ""}
            </div>

            <div class="ach-guide-desc-box">
              <div class="acad-prog-label" style="margin-bottom:4px;">Условие получения</div>
              <div style="font-size:14px;color:#fff;line-height:1.45;">${esc(current.desc)}</div>
            </div>

            <div class="ach-guide-steps-box">
              <div class="acad-prog-label" style="margin-bottom:8px;">📖 Пошаговый гайд — как получить</div>
              <ol class="ach-steps-ol">
                ${guide.steps.map(st => `<li>${esc(st)}</li>`).join("")}
              </ol>
            </div>

            ${guide.items.length ? `
              <div>
                <div class="acad-prog-label" style="margin-bottom:7px;">Что понадобится (клик → Вики • ✓ = уже есть в .plr)</div>
                <div class="acad-acc-row">
                  ${guide.items.map(it => {
                    const own = window.App && window.App.getOwnedInfo ? window.App.getOwnedInfo(it) : null;
                    const has = !!(own && own.count > 0);
                    return `
                      <button type="button" class="acad-mini-chip ${has ? "is-owned" : ""}" data-open-wiki="${esc(it)}">
                        ${window.Icons.titleSprite(it, 18, true)}
                        <span>${esc(it)}</span>
                        ${has ? `<span class="acad-own-dot">✓${own.count > 1 ? ` x${own.count}` : ""}</span>` : ""}
                      </button>
                    `;
                  }).join("")}
                </div>
              </div>
            ` : ""}

            ${guide.tip ? `
              <div class="acad-sub-tip" style="margin-top:4px;">
                <strong>💡 Лайфхак / Как получить быстрее:</strong> ${esc(guide.tip)}
              </div>
            ` : ""}
          ` : `<div style="color:var(--text-dim);">Выберите достижение слева, чтобы открыть подробный гайд.</div>`}
        </div>
      </div>
    `;

    // Wire filters & selection
    mount.querySelectorAll("[data-ach-f]").forEach(btn => {
      btn.addEventListener("click", () => { achFilter = btn.dataset.achF; renderAchievements(mount); });
    });
    const diffSel = mount.querySelector("#achDiffSel");
    if (diffSel) {
      diffSel.addEventListener("change", () => { achDiffFilter = diffSel.value; renderAchievements(mount); });
    }
    const missBtn = mount.querySelector("#btnAchOnlyMissing");
    if (missBtn) {
      missBtn.addEventListener("click", () => { achOnlyMissing = !achOnlyMissing; renderAchievements(mount); });
    }
    const sInp = mount.querySelector("#achSearchInp");
    if (sInp) {
      sInp.addEventListener("input", () => {
        achSearch = sInp.value;
        const pos = sInp.selectionStart;
        renderAchievements(mount);
        const nxt = document.getElementById("achSearchInp");
        if (nxt) { nxt.focus(); nxt.setSelectionRange(pos, pos); }
      });
    }
    mount.querySelectorAll("[data-ach-select]").forEach(row => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("[data-ach-toggle]")) return;
        selectedAchId = row.dataset.achSelect;
        renderAchievements(mount);
      });
    });
    mount.querySelectorAll("[data-ach-toggle]").forEach(btn => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const aid = btn.dataset.achToggle;
        const set = new Set((window.App.getState().completedAchievements) || []);
        if (set.has(aid)) set.delete(aid);
        else set.add(aid);
        await window.App.saveStatePatch({ completedAchievements: Array.from(set) });
        renderAchievements(mount);
      });
    });
    const seedBtn = mount.querySelector("#btnAchCopySeed");
    if (seedBtn) {
      seedBtn.addEventListener("click", () => {
        const sc = seedBtn.dataset.seed;
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(sc).catch(() => {});
        window.App.toast(`Сид «${sc}» скопирован в буфер обмена!`);
      });
    }
    const toolBtn = mount.querySelector("#btnAchOpenTool");
    if (toolBtn && guide && guide.tool) {
      toolBtn.addEventListener("click", () => {
        const t = guide.tool;
        if (t.tab === "guides" && t.sub) {
          if (t.bossId && window.ProTools && window.ProTools.openArenaForBoss) window.ProTools.openArenaForBoss(t.bossId);
          window.ViewsModule.openGuideSubTab(t.sub);
        } else if (t.tab === "crafts" && t.sub) {
          window.ViewsModule.selectCraft(t.sub);
        } else if (t.tab === "npcs" && t.sub) {
          window.ViewsModule.openNpcSubTab(t.sub);
        } else if (t.tab === "misc" && t.sub) {
          window.ViewsModule.openMiscSubTab(t.sub);
        }
        window.App.switchTab(t.tab);
      });
    }
    const bossBtn = mount.querySelector("#btnAchOpenBoss");
    if (bossBtn && guide && guide.bossObj) {
      bossBtn.addEventListener("click", () => {
        window.ViewsModule.selectBoss(guide.bossObj.id);
        window.App.switchTab("bosses");
      });
    }
  }

  return {
    invalidateCaches,
    renderHomeDayStripHtml,
    renderHudDayCardHtml,
    renderBuildDoctor,
    renderLoadoutPlanner,
    renderWorldVillages,
    getWorldDayInfo,
    renderAchievements,
    getAchievementsSummary
  };
})();
