window.Icons = (() => {
  const SVG = {
    home: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3 3 10.6h2.6V20h5v-5.5h2.8V20h5v-9.4H21L12 3Z"/></svg>`,
    chart: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 3.5v17h17"/><path d="M7 15.5 11 11l3.5 3L19.5 7.5"/><circle cx="7" cy="15.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="11" cy="11" r="1.4" fill="currentColor" stroke="none"/><circle cx="14.5" cy="14" r="1.4" fill="currentColor" stroke="none"/><circle cx="19.5" cy="7.5" r="1.5" fill="currentColor" stroke="none"/></svg>`,
    shieldSword: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8.5 3.6 2.9 5.9v5.1c0 4.3 2.4 7.8 5.6 9.3 3.2-1.5 5.6-5 5.6-9.3V5.9L8.5 3.6Z"/><path d="M18.9 2.5 20.1 5.4v9.1h1.6a.85.85 0 0 1 0 1.7h-1.9v2.6a1.35 1.35 0 1 1-1.8 0v-2.6h-1.9a.85.85 0 0 1 0-1.7h1.6V5.4l1.2-2.9Z"/></svg>`,
    briefcase: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 4a2 2 0 0 0-2 2v1H4a2 2 0 0 0-2 2v3h20V9a2 2 0 0 0-2-2h-3V6a2 2 0 0 0-2-2H9Zm0 3V6h6v1H9ZM2 14v5a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5h-8v1.5h-4V14H2Z"/></svg>`,
    user: `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4.2"/><path d="M4.5 20c0-3.9 3.4-6.5 7.5-6.5s7.5 2.6 7.5 6.5H4.5Z"/></svg>`,
    potion: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M15.2 3.2a1 1 0 0 1 1.4 0l2.2 2.2a1 1 0 0 1-1.4 1.4l-.4-.4-1.5 1.5a6.5 6.5 0 1 1-4.8-1.9c.7 0 1.3.1 1.9.3l1.5-1.5-.4-.4a1 1 0 0 1 0-1.4l1.5.2ZM7.5 13a4.5 4.5 0 1 0 8.8 1.3H7.7a4.5 4.5 0 0 1-.2-1.3Z"/><circle cx="19" cy="11" r="1.1"/><circle cx="17.5" cy="14.5" r="0.8"/></svg>`,
    settings: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`,
    link: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
    list: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1" fill="currentColor"/><circle cx="4" cy="12" r="1" fill="currentColor"/><circle cx="4" cy="18" r="1" fill="currentColor"/></svg>`,
    save: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>`,
    search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
    swords: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/><path d="m16 16 4 4"/><path d="m19 21 2-2"/><path d="m14.5 6.5 3-3h3v3l-3 3"/><path d="m5 14 4 4"/><path d="m7 17-3 3"/><path d="m3 19 2 2"/></svg>`,
    tree: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="12" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M12 7.5V10m0 0-4.2 1.2M12 10l4.2 1.2M6 14.5v2M18 14.5v2"/></svg>`,
    chest: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/><path d="M10 10v3h4v-3"/></svg>`,
    shield: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4 6v6c0 5 3.5 8.5 8 9.5 4.5-1 8-4.5 8-9.5V6l-8-3Z"/></svg>`,
    users: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
    flask: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"/><path d="M10 3v6l-5.5 9.5A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.5L14 9V3"/><path d="M7.5 15h9"/></svg>`,
    book: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/></svg>`,
    globe: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/><path d="M11.5 3a17 17 0 0 0 0 18M12.5 3a17 17 0 0 1 0 18"/></svg>`,
    gamepad: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="4"/><path d="M6 12h4M8 10v4"/><circle cx="15.5" cy="11" r="0.8" fill="currentColor"/><circle cx="17.5" cy="13" r="0.8" fill="currentColor"/></svg>`,
    pin: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m12 17 0 5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z"/></svg>`,
    minimize: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M13 4v16"/></svg>`,
    refresh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`,
    palette: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r="0.8" fill="currentColor"/><circle cx="17.5" cy="10.5" r="0.8" fill="currentColor"/><circle cx="8.5" cy="7.5" r="0.8" fill="currentColor"/><circle cx="6.5" cy="12.5" r="0.8" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.5-.75 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c3.31 0 6-2.69 6-6 0-4.96-4.49-9-10-9Z"/></svg>`,
    star: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
    starFilled: `<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
    external: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`,
    check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
    sparkle: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3Z"/></svg>`,
    plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
    close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
    arrowLeft: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`,
    arrowRight: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
    menu: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>`,
    sliders: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="2" y1="14" x2="6" y2="14"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="18" y1="16" x2="22" y2="16"/></svg>`,
    winMin: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><line x1="6" y1="12" x2="18" y2="12"/></svg>`,
    winMax: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2.4"/></svg>`,
    winRestore: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="8" width="10.5" height="10.5" rx="2"/><path d="M8.5 8V6.8A1.8 1.8 0 0 1 10.3 5h6.9A1.8 1.8 0 0 1 19 6.8v6.9a1.8 1.8 0 0 1-1.8 1.8H16"/></svg>`,
    dice: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="8.5" cy="8.5" r="1.25" fill="currentColor" stroke="none"/><circle cx="15.5" cy="8.5" r="1.25" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none"/><circle cx="8.5" cy="15.5" r="1.25" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15.5" r="1.25" fill="currentColor" stroke="none"/></svg>`,
    trophy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`
  };

  // Verified official Terraria Wiki sprite filenames (loaded through local caching proxy /api/wiki/img)
  const BOSS_SPRITES = {
    king_slime: "Map_Icon_King_Slime.png",
    eye_of_cthulhu: "Map_Icon_Eye_of_Cthulhu_%28first_form%29.png",
    eater_of_worlds: "Map_Icon_Eater_of_Worlds.png",
    brain_of_cthulhu: "Map_Icon_Brain_of_Cthulhu.png",
    queen_bee: "Map_Icon_Queen_Bee.png",
    skeletron: "Map_Icon_Skeletron.png",
    deerclops: "Map_Icon_Deerclops.png",
    wall_of_flesh: "Map_Icon_Wall_of_Flesh.png",
    queen_slime: "Map_Icon_Queen_Slime.png",
    the_twins: "Map_Icon_Retinazer_%28first_form%29.png",
    the_destroyer: "Map_Icon_The_Destroyer.png",
    skeletron_prime: "Map_Icon_Skeletron_Prime.png",
    plantera: "Map_Icon_Plantera_%28first_form%29.png",
    golem: "Map_Icon_Golem.png",
    duke_fishron: "Map_Icon_Duke_Fishron.png",
    empress_of_light: "Map_Icon_Empress_of_Light.png",
    lunatic_cultist: "Map_Icon_Lunatic_Cultist.png",
    moon_lord: "Map_Icon_Moon_Lord.png"
  };

  const CRAFT_SPRITES = {
    zenith: "Zenith.png",
    terraspark: "Terraspark_Boots.png",
    ankh_shield: "Ankh_Shield.png",
    shellphone: "Shellphone.png",
    celestial_shell: "Celestial_Shell.png",
    fire_gauntlet: "Fire_Gauntlet.png",
    recon_scope: "Recon_Scope.png",
    dcu: "Drill_Containment_Unit.png"
  };

  const CLASS_SPRITES = {
    melee: "Terra_Blade.png",
    ranger: "Vortex_Beater.png",
    mage: "Last_Prism.png",
    summoner: "Kaleidoscope.png"
  };

  function svg(name, cls = "") {
    return `<span class="ui-ico ${cls}">${SVG[name] || ""}</span>`;
  }

  function proxyUrl(fileName) {
    const raw = `https://terraria.wiki.gg/images/${fileName}`;
    return `/api/wiki/img?url=${encodeURIComponent(raw)}`;
  }

  function sprite(fileName, size = 28, alt = "") {
    if (!fileName) return "";
    return `<img class="t-sprite" src="${proxyUrl(fileName)}" width="${size}" height="${size}" alt="${alt}" loading="eager" onerror="this.style.opacity='0'" />`;
  }

  function bossSprite(bossId, size = 30, alt = "") {
    return sprite(BOSS_SPRITES[bossId] || "Map_Icon_Eye_of_Cthulhu_%28first_form%29.png", size, alt);
  }

  function craftSprite(craftId, size = 28, alt = "") {
    return sprite(CRAFT_SPRITES[craftId] || "Zenith.png", size, alt);
  }

  function classSprite(classId, size = 28, alt = "") {
    return sprite(CLASS_SPRITES[classId] || "Terra_Blade.png", size, alt);
  }

  function titleSprite(title, size = 24, lazy = false) {
    const clean = String(title || "").trim();
    if (!clean) return "";
    const url = `/api/wiki/sprite?title=${encodeURIComponent(clean)}`;
    const loadAttr = lazy ? 'loading="lazy"' : 'loading="eager"';
    return `<img class="t-sprite title-sprite" src="${url}" width="${size}" height="${size}" alt="" ${loadAttr} onerror="this.style.display='none'" />`;
  }

  function itemSprite(itemId, title, size = 36, lazy = true) {
    const qs = itemId ? `id=${encodeURIComponent(itemId)}&title=${encodeURIComponent(title || "")}` : `title=${encodeURIComponent(title || "")}`;
    const loadAttr = lazy ? 'loading="lazy"' : 'loading="eager"';
    return `<img class="t-sprite slot-sprite" src="/api/wiki/sprite?${qs}" width="${size}" height="${size}" alt="" ${loadAttr} decoding="async" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='inline-flex';" />`;
  }

  return { svg, sprite, bossSprite, craftSprite, classSprite, titleSprite, itemSprite, proxyUrl };
})();
