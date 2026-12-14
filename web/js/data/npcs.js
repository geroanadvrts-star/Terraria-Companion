window.TERRARIA_NPCS = {
  biomes: [
    { id: "forest", name: "Лес", icon: "🌲" },
    { id: "snow", name: "Снежный биом", icon: "❄️" },
    { id: "desert", name: "Пустыня", icon: "🏜️" },
    { id: "jungle", name: "Джунгли", icon: "🌴" },
    { id: "ocean", name: "Океан", icon: "🌊" },
    { id: "underground", name: "Пещеры / Подземелье", icon: "⛏️" },
    { id: "hallow", name: "Освящение", icon: "🦄" },
    { id: "mushroom", name: "Грибной биом", icon: "🍄" }
  ],
  optimalPylons: [
    {
      biome: "forest",
      biomeName: "🌲 Лес (База / Спавн)",
      npcs: ["Торговец", "Зоолог", "Гольфист"],
      alt: "Или: Гид + Зоолог + Гольфист (Гид не продаёт пилон, продадут Зоолог/Гольфист).",
      benefit: "Зоолог и Гольфист любят Лес и друг друга — дешёвые товары и быстрый Лесной пилон."
    },
    {
      biome: "underground",
      biomeName: "⛏️ Пещеры / Подземелье",
      npcs: ["Гоблин-инженер", "Механик"],
      alt: "Или: Подрывник + Трактирщик (+ Портной отдельно).",
      benefit: "ГЛАВНАЯ СХЕМА! Гоблин любит Механика и Пещеры → МАКСИМАЛЬНАЯ скидка (75%) на перековки оружия и аксессуаров!"
    },
    {
      biome: "snow",
      biomeName: "❄️ Снежный биом",
      npcs: ["Механик", "Гоблин-инженер", "Киборг"],
      alt: "Если Гоблин в Пещерах: Паромеханик + Киборг + Санта / Подрывник.",
      benefit: "Механик любит Снега и Гоблина — дешёвые провода и быстрый Снежный пилон."
    },
    {
      biome: "desert",
      biomeName: "🏜️ Пустыня",
      npcs: ["Оружейник", "Медсестра", "Паромеханик"],
      alt: "В Дохардмоде: Оружейник + Медсестра (или Красильщик).",
      benefit: "Оружейник любит Медсестру и Пустыню → дешёвые пули, дешёвое лечение, быстрый пилон (а Оружейник + Медсестра открывают пилон почти в ЛЮБОМ биоме!)."
    },
    {
      biome: "jungle",
      biomeName: "🌴 Джунгли",
      npcs: ["Дриада", "Знахарь", "Маляр"],
      alt: "В начале игры: Дриада + Маляр.",
      benefit: "Все трое любят Джунгли! Маляр любит Дриаду, Дриада любит Знахаря — идеальное трио."
    },
    {
      biome: "ocean",
      biomeName: "🌊 Океан",
      npcs: ["Рыбак", "Пират", "Стилист"],
      alt: "В Дохардмоде: Стилист + Красильщик + Рыбак.",
      benefit: "Идеально для квестов рыбалки и фарма Герцога Рыброна. Стилист и Пират любят Океан."
    },
    {
      biome: "hallow",
      biomeName: "🦄 Освящение (Хардмод)",
      npcs: ["Волшебник", "Тусовщица", "Трактирщик"],
      alt: "Или: Медсестра + Волшебник + Тусовщица.",
      benefit: "Волшебник и Тусовщица любят Освящение и друг друга — дешёвый колокольчик, мана и пилон Освящения."
    },
    {
      biome: "mushroom",
      biomeName: "🍄 Грибной биом (Хардмод)",
      npcs: ["Трюфель", "Гид"],
      alt: "Или: Трюфель + Дриада.",
      benefit: "Трюфель живёт ТОЛЬКО в наземном грибном биоме и любит Гида — мгновенно продаёт Грибной пилон и Автомолот."
    }
  ],
  list: [
    {
      id: "guide", name: "Гид", wiki: "Гид", sellsPylon: false,
      condition: "Появляется при создании мира.",
      role: "Показывает рецепты крафта любого материала. Нужен живым для призыва Стены Плоти.",
      loveBiome: null, likeBiome: "forest", dislikeBiome: "ocean", hateBiome: null,
      loveNpc: [], likeNpc: ["Портной", "Зоолог", "Трюфель"], dislikeNpc: ["Паромеханик"], hateNpc: ["Маляр"]
    },
    {
      id: "merchant", name: "Торговец", wiki: "Торговец", sellsPylon: true,
      condition: "50+ серебряных монет у любого игрока.",
      role: "Свинья-копилка, наковальня, сачок, зелья, факелы, сейф (после Скелетрона).",
      loveBiome: null, likeBiome: "forest", dislikeBiome: "desert", hateBiome: null,
      loveNpc: [], likeNpc: ["Гольфист", "Медсестра"], dislikeNpc: ["Сборщик налогов"], hateNpc: ["Рыбак"]
    },
    {
      id: "nurse", name: "Медсестра", wiki: "Медсестра", sellsPylon: false,
      condition: "120+ макс. HP (использован Кристалл жизни) + есть Торговец.",
      role: "Мгновенно лечит HP и снимает дебаффы за монеты (очень помогает на боссах).",
      loveBiome: null, likeBiome: "hallow", dislikeBiome: "snow", hateBiome: null,
      loveNpc: ["Оружейник"], likeNpc: ["Волшебник"], dislikeNpc: ["Дриада", "Тусовщица"], hateNpc: ["Зоолог"]
    },
    {
      id: "demolitionist", name: "Подрывник", wiki: "Подрывник", sellsPylon: true,
      condition: "Взрывчатка (бомба/динамит/граната) в инвентаре + есть Торговец.",
      role: "Бомбы, динамит (быстро рыть арены и туннели от Зла!), гранаты.",
      loveBiome: null, likeBiome: "underground", dislikeBiome: "ocean", hateBiome: null,
      loveNpc: ["Трактирщик"], likeNpc: ["Механик"], dislikeNpc: ["Оружейник", "Гоблин-инженер"], hateNpc: []
    },
    {
      id: "dye_trader", name: "Красильщик", wiki: "Красильщик", sellsPylon: true,
      condition: "Краситель или предмет для красителя в инвентаре + убит любой босс или 4+ НИПа.",
      role: "Чан красителей и редкие красители за Странные растения (в Хардмоде).",
      loveBiome: null, likeBiome: "desert", dislikeBiome: "forest", hateBiome: null,
      loveNpc: [], likeNpc: ["Оружейник", "Маляр"], dislikeNpc: ["Паромеханик"], hateNpc: ["Пират"]
    },
    {
      id: "angler", name: "Рыбак", wiki: "Рыбак", sellsPylon: false,
      condition: "Найти спящим на пляже у Океана и разбудить.",
      role: "Ежедневные квесты рыбалки (Эхолот для Ракушкофона, Золотая удочка, Снасти).",
      loveBiome: null, likeBiome: "ocean", dislikeBiome: "desert", hateBiome: null,
      loveNpc: [], likeNpc: ["Подрывник", "Тусовщица", "Сборщик налогов"], dislikeNpc: [], hateNpc: ["Трактирщик"]
    },
    {
      id: "zoologist", name: "Зоолог", wiki: "Зоолог", sellsPylon: true,
      condition: "Заполнено 10% Бестиария (~55 существ).",
      role: "Кожаный хлыст, питомцы (собака/кот/кролик), маунты, Универсальный пилон (при 100%).",
      loveBiome: null, likeBiome: "forest", dislikeBiome: "desert", hateBiome: null,
      loveNpc: ["Знахарь"], likeNpc: ["Гольфист"], dislikeNpc: ["Рыбак"], hateNpc: ["Оружейник"]
    },
    {
      id: "golfer", name: "Гольфист", wiki: "Гольфист", sellsPylon: true,
      condition: "Найти в подземной Пустыне и поговорить.",
      role: "Снаряжение для гольфа, Газонокосилка (снижает спавн мобов на траве!).",
      loveBiome: null, likeBiome: "forest", dislikeBiome: "underground", hateBiome: null,
      loveNpc: ["Рыбак"], likeNpc: ["Маляр", "Зоолог"], dislikeNpc: ["Пират"], hateNpc: ["Торговец"]
    },
    {
      id: "painter", name: "Маляр", wiki: "Маляр", sellsPylon: true,
      condition: "Заселено 8+ других НИПов.",
      role: "Краски, обои, кисти, Эхо-покрытие (на кладбище).",
      loveBiome: null, likeBiome: "jungle", dislikeBiome: "forest", hateBiome: null,
      loveNpc: ["Дриада"], likeNpc: ["Тусовщица"], dislikeNpc: ["Трюфель", "Киборг"], hateNpc: []
    },
    {
      id: "arms_dealer", name: "Оружейник", wiki: "Оружейник", sellsPylon: true,
      condition: "Есть огнестрельное оружие или пули (разбейте Сферу/Сердце!).",
      role: "Мини-акула, пули, Нелегальные части оружия, Дробовик (Хардмод).",
      loveBiome: null, likeBiome: "desert", dislikeBiome: "snow", hateBiome: null,
      loveNpc: ["Медсестра"], likeNpc: ["Паромеханик"], dislikeNpc: ["Гольфист"], hateNpc: ["Подрывник"]
    },
    {
      id: "tavernkeep", name: "Трактирщик", wiki: "Трактирщик", sellsPylon: true,
      condition: "Убить Пожирателя миров / Мозга Ктулху, затем найти без сознания в мире.",
      role: "Армия Древних (кристалл Этернии, турели и крутая гибридная броня за медали).",
      loveBiome: null, likeBiome: "hallow", dislikeBiome: "snow", hateBiome: null,
      loveNpc: ["Подрывник"], likeNpc: ["Гоблин-инженер"], dislikeNpc: ["Гид"], hateNpc: ["Красильщик"]
    },
    {
      id: "dryad", name: "Дриада", wiki: "Дриада", sellsPylon: true,
      condition: "Побеждён Глаз Ктулху, Пожиратель, Мозг или Скелетрон.",
      role: "Показывает % Зла и Освящения, продаёт Очищающий порошок, горшки для трав, тыквы.",
      loveBiome: null, likeBiome: "jungle", dislikeBiome: "desert", hateBiome: null,
      loveNpc: [], likeNpc: ["Знахарь", "Трюфель"], dislikeNpc: ["Рыбак"], hateNpc: ["Гольфист"]
    },
    {
      id: "clothier", name: "Портной", wiki: "Портной", sellsPylon: true,
      condition: "Побеждён Скелетрон.",
      role: "Костюмы, Чёрная нить, Кукла вуду Портного (для повторного призыва Скелетрона).",
      loveBiome: null, likeBiome: "underground", dislikeBiome: "hallow", hateBiome: null,
      loveNpc: ["Трюфель"], likeNpc: ["Сборщик налогов"], dislikeNpc: ["Медсестра"], hateNpc: ["Механик"]
    },
    {
      id: "goblin_tinkerer", name: "Гоблин-инженер", wiki: "Гоблин-инженер", sellsPylon: true,
      condition: "После победы над Нашествием гоблинов найти связанным под землёй.",
      role: "САМЫЙ ВАЖНЫЙ НИП: Мастерская инженера, Реактивные сапоги и ПЕРЕКОВКА вещей!",
      loveBiome: null, likeBiome: "underground", dislikeBiome: "jungle", hateBiome: null,
      loveNpc: ["Механик"], likeNpc: ["Красильщик"], dislikeNpc: ["Портной"], hateNpc: ["Стилист"]
    },
    {
      id: "witch_doctor", name: "Знахарь", wiki: "Знахарь", sellsPylon: true,
      condition: "Побеждена Королева пчёл.",
      role: "Ожерелье пигмея (ночью!), Наполнитель (флаконы ихора/огня!), Броня Тики и Лиственные крылья.",
      loveBiome: null, likeBiome: "jungle", dislikeBiome: "hallow", hateBiome: null,
      loveNpc: [], likeNpc: ["Дриада", "Гид"], dislikeNpc: ["Медсестра"], hateNpc: ["Трюфель"]
    },
    {
      id: "mechanic", name: "Механик", wiki: "Механик", sellsPylon: true,
      condition: "Найти связанной в Темнице после Скелетрона.",
      role: "Провода, ключи, кусачки, таймеры, телепорты (с Паромехаником).",
      loveBiome: null, likeBiome: "snow", dislikeBiome: "underground", hateBiome: null,
      loveNpc: ["Гоблин-инженер"], likeNpc: ["Киборг"], dislikeNpc: ["Оружейник"], hateNpc: ["Портной"]
    },
    {
      id: "party_girl", name: "Тусовщица", wiki: "Тусовщица", sellsPylon: true,
      condition: "14+ НИПов (2.5% шанс прийти каждое утро).",
      role: "Пузырьковые блоки (держат мёд в воздухе для арен!), конфетти, вечеринки.",
      loveBiome: null, likeBiome: "hallow", dislikeBiome: "underground", hateBiome: null,
      loveNpc: ["Волшебник", "Зоолог"], likeNpc: ["Стилист"], dislikeNpc: ["Торговец"], hateNpc: ["Сборщик налогов"]
    },
    {
      id: "stylist", name: "Стилист", wiki: "Стилист", sellsPylon: true,
      condition: "Найти связанной в Паучьем гнезде под землёй.",
      role: "Причёски и динамические краски для волос (HP, мана, биом).",
      loveBiome: null, likeBiome: "ocean", dislikeBiome: "snow", hateBiome: null,
      loveNpc: ["Красильщик"], likeNpc: ["Пират"], dislikeNpc: ["Трактирщик"], hateNpc: ["Гоблин-инженер"]
    },
    {
      id: "wizard", name: "Волшебник", wiki: "Волшебник", sellsPylon: true,
      condition: "В Хардмоде найти связанным в пещерах.",
      role: "Хрустальный шар (+бафф мага!), Книга заклинаний, Жезл льда, Колокольчик, Великая пыль.",
      loveBiome: null, likeBiome: "hallow", dislikeBiome: "ocean", hateBiome: null,
      loveNpc: ["Гольфист"], likeNpc: ["Торговец"], dislikeNpc: ["Знахарь"], hateNpc: ["Киборг"]
    },
    {
      id: "tax_collector", name: "Сборщик налогов", wiki: "Сборщик налогов", sellsPylon: false,
      condition: "В Хардмоде очистить Замученную душу в Преисподней Очищающим порошком.",
      role: "Пассивно собирает золотые монеты со всех остальных НИПов.",
      loveBiome: null, likeBiome: "snow", dislikeBiome: "hallow", hateBiome: null,
      loveNpc: ["Торговец"], likeNpc: ["Тусовщица"], dislikeNpc: ["Подрывник", "Механик"], hateNpc: ["Санта-Клаус"]
    },
    {
      id: "pirate", name: "Пират", wiki: "Пират", sellsPylon: true,
      condition: "Отразить Нашествие пиратов в Хардмоде.",
      role: "Пушка, Парус, Крюк-кошка, попугай.",
      loveBiome: null, likeBiome: "ocean", dislikeBiome: "underground", hateBiome: null,
      loveNpc: ["Рыбак"], likeNpc: ["Трактирщик"], dislikeNpc: ["Стилист"], hateNpc: ["Гид"]
    },
    {
      id: "steampunker", name: "Паромеханик", wiki: "Паромеханик", sellsPylon: true,
      condition: "Победить любого Механического босса.",
      role: "Очиститель (Clentaminator — зачищает Зло за минуты!), Телепорты, Смеситель (асфальт!), Джетпак.",
      loveBiome: null, likeBiome: "desert", dislikeBiome: "jungle", hateBiome: null,
      loveNpc: ["Киборг"], likeNpc: ["Маляр"], dislikeNpc: ["Дриада", "Волшебник", "Тусовщица"], hateNpc: []
    },
    {
      id: "cyborg", name: "Киборг", wiki: "Киборг", sellsPylon: true,
      condition: "Победить Плантеру.",
      role: "Ракеты I–IV, Наниты, Сенсор приближения, Дрон.",
      loveBiome: null, likeBiome: "snow", dislikeBiome: "jungle", hateBiome: null,
      loveNpc: [], likeNpc: ["Паромеханик", "Пират", "Стилист"], dislikeNpc: ["Зоолог"], hateNpc: ["Волшебник"]
    },
    {
      id: "truffle", name: "Трюфель", wiki: "Трюфель", sellsPylon: true,
      condition: "В Хардмоде построить дом в наземном Грибном биоме (100+ блоков грибной травы).",
      role: "Автомолот (для Грибнитовых слитков!), Грибное копьё, Грибной молот.",
      loveBiome: null, likeBiome: "mushroom", dislikeBiome: null, hateBiome: null,
      loveNpc: ["Гид"], likeNpc: ["Дриада"], dislikeNpc: ["Портной"], hateNpc: ["Знахарь"]
    },
    {
      id: "princess", name: "Принцесса", wiki: "Принцесса", sellsPylon: true,
      condition: "Заселены ВСЕ остальные городские НИПы (кроме Санты и питомцев).",
      role: "Любит всех (до 3 соседей), а ВСЕ НИПы любят её! Отличная «подсадка» к любому торговцу.",
      loveBiome: null, likeBiome: null, dislikeBiome: null, hateBiome: null,
      loveNpc: ["ALL"], likeNpc: [], dislikeNpc: [], hateNpc: []
    }
  ]
};
