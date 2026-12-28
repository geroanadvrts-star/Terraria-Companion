/* ==========================================================
   TERRARIA COMPANION — PRO TOOLS VISUAL MODULE (v2.3.0)
   World Scanner + Infection 100% + Discord Recap Card +
   Craft-Now Scanner + DPS Calc + Arena Builder + Drop Hunter
   ========================================================== */
window.ProTools = (() => {
  const esc = (str) => String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  // World Scanner state
  let scanData = null;
  let scanLoading = false;
  let scanError = "";
  let scanSubTab = "structures"; // "structures" | "infection"
  let scanRevealXray = false;
  let scanSelectedPin = null;

  // Craft-Now filter
  let craftNowStage = "all";

  // DPS Calculator state
  let dpsState = {
    bossId: "the_destroyer",
    baseDmg: 65,
    useTime: 18,
    baseCrit: 14,
    accSlots: 6,
    armorPen: 0,
    ichor: false,
    wrath: true,
    rage: true,
    classEmblem: true,
    destroyerEmblem: false,
    golemEye: false
  };

  // Arena Builder state
  let activeArenaId = "early_surface";

  // Drop Hunter state
  let luckState = {
    biomeTorch: true,
    gnome: true,
    luckPotion: false,
    ladybug: false
  };
  let dropSearch = "";

  const MAP_PALETTE = [
    [13, 18, 32],     // 0 sky / empty
    [116, 84, 58],    // 1 dirt / grass
    [82, 88, 102],    // 2 stone / cave
    [76, 152, 62],    // 3 jungle
    [165, 218, 240],  // 4 snow / ice
    [214, 186, 118],  // 5 desert
    [78, 92, 138],    // 6 dungeon
    [146, 90, 44],    // 7 temple
    [94, 42, 46],     // 8 hell
    [36, 118, 214],   // 9 water
    [238, 92, 34],    // 10 lava
    [238, 182, 40],   // 11 honey
    [198, 102, 255],  // 12 SHIMMER!
    [136, 72, 214],   // 13 corruption
    [214, 54, 78],    // 14 crimson
    [92, 206, 250],   // 15 hallow
    [226, 238, 252]   // 16 cloud / island
  ];

  function invalidateWorldScan() {
    scanData = null;
    scanError = "";
    scanSelectedPin = null;
    const mount = document.getElementById("proScannerMount");
    if (mount && document.getElementById("view-misc")?.classList.contains("active")) {
      loadWorldScan(false);
    }
  }

  /* =========================================================
     1 & 2. WORLD SCANNER + 100% INFECTION TRACKER
     ========================================================= */
  async function loadWorldScan(force = false) {
    scanLoading = true;
    scanError = "";
    const mount = document.getElementById("proScannerMount");
    if (mount) renderWorldScanner(mount, false);
    try {
      const resp = await fetch(`/api/game/world-scan?refresh=${force ? 1 : 0}`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Не удалось просканировать .wld");
      scanData = data;
    } catch (err) {
      scanError = err.message || "Ошибка сканирования";
    } finally {
      scanLoading = false;
      const m2 = document.getElementById("proScannerMount");
      if (m2) renderWorldScanner(m2, false);
    }
  }

  function paintWorldCanvas(canvas, data, showInfection) {
    if (!canvas || !data || !data.minimap || !data.minimap.pixelsB64) return;
    const w = data.minimap.w;
    const h = data.minimap.h;
    canvas.width = w * 2;
    canvas.height = h * 2;
    const ctx = canvas.getContext("2d");
    const rawStr = atob(data.minimap.pixelsB64);

    // Offscreen 1:1 pixel buffer
    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const octx = off.getContext("2d");
    const img = octx.createImageData(w, h);
    for (let i = 0; i < w * h && i < rawStr.length; i++) {
      const code = rawStr.charCodeAt(i);
      const col = MAP_PALETTE[code] || MAP_PALETTE[0];
      const o = i * 4;
      img.data[o] = col[0];
      img.data[o + 1] = col[1];
      img.data[o + 2] = col[2];
      img.data[o + 3] = 255;
    }
    octx.putImageData(img, 0, 0);

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height);

    // Subtle ground & cavern depth lines
    const gy = Math.round((data.groundLevel / data.height) * canvas.height);
    const ry = Math.round((data.rockLevel / data.height) * canvas.height);
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, gy); ctx.lineTo(canvas.width, gy);
    ctx.moveTo(0, ry); ctx.lineTo(canvas.width, ry);
    ctx.stroke();
    ctx.setLineDash([]);

    const drawPin = (wx, wy, color, radius, selected) => {
      const px = (wx / data.width) * canvas.width;
      const py = (wy / data.height) * canvas.height;
      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, selected ? radius + 5 : radius + 2, 0, Math.PI * 2);
      ctx.fillStyle = selected ? "rgba(255,255,255,0.34)" : "rgba(0,0,0,0.55)";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(px, py, selected ? radius + 2 : radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = selected ? 2.2 : 1.3;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.restore();
    };

    if (!showInfection) {
      const kindColor = {
        aether: "#d946ef",
        temple: "#f59e0b",
        dungeon: "#60a5fa",
        shrine: "#34d399",
        island: "#e0f2fe",
        pyramid: "#fde047"
      };
      for (const st of (data.structures || [])) {
        const isSel = scanSelectedPin && scanSelectedPin.x === st.x && scanSelectedPin.y === st.y;
        drawPin(st.x, st.y, kindColor[st.kind] || "#fff", st.kind === "aether" || st.kind === "temple" ? 5 : 4, isSel);
      }
    } else {
      const inf = data.infection || {};
      const sets = [
        { arr: inf.corruptHotspots || [], col: "#a855f7" },
        { arr: inf.crimsonHotspots || [], col: "#f43f5e" },
        { arr: inf.hallowHotspots || [], col: "#38bdf8" }
      ];
      for (const s of sets) {
        for (const hs of s.arr) {
          const isSel = scanSelectedPin && scanSelectedPin.x === hs.x && scanSelectedPin.y === hs.y;
          drawPin(hs.x, hs.y, s.col, isSel ? 5.5 : 4, isSel);
        }
      }
    }
  }

  function renderWorldScanner(mountEl, autoLoad = true) {
    if (!mountEl) return;
    if (autoLoad && !scanData && !scanLoading && !scanError) {
      loadWorldScan(false);
    }

    if (scanLoading) {
      mountEl.innerHTML = `
        <div class="glass-card" style="padding:44px;text-align:center;">
          <div class="spinner" style="width:30px;height:30px;margin:0 auto 12px;"></div>
          <div style="font-size:15px;color:#fff;font-weight:600;">Сканируем все тайлы мира .wld в Rust...</div>
          <div style="font-size:12.5px;color:var(--text-dim);margin-top:4px;">Ищем Эфир, Храм джунглей, Святилища, Парящие острова и очаги заражения</div>
        </div>
      `;
      return;
    }

    if (scanError || !scanData) {
      mountEl.innerHTML = `
        <div class="card empty-state" style="padding:36px;">
          <h3 style="margin:0 0 8px;color:#fff;">Сканер мира (.wld)</h3>
          <p style="max-width:480px;margin:0 auto 14px;color:var(--text-dim);">${esc(scanError || "Привяжите локальный файл мира (.wld), чтобы просканировать структуры, Эфир и очаги заражения.")}</p>
          <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" id="btnScanPickWorld">${window.Icons.svg("link")} Привязать .wld</button>
            <button type="button" class="btn" id="btnScanRetry">${window.Icons.svg("refresh")} Повторить</button>
          </div>
        </div>
      `;
      const b1 = mountEl.querySelector("#btnScanPickWorld");
      if (b1) b1.addEventListener("click", () => window.App.showSyncHubModal("world"));
      const b2 = mountEl.querySelector("#btnScanRetry");
      if (b2) b2.addEventListener("click", () => loadWorldScan(true));
      return;
    }

    const d = scanData;
    const inf = d.infection || {};
    const structures = d.structures || [];
    const kindMeta = {
      aether: { ico: "✨", color: "#d946ef" },
      temple: { ico: "🏛️", color: "#f59e0b" },
      dungeon: { ico: "🏰", color: "#60a5fa" },
      shrine: { ico: "⚔️", color: "#34d399" },
      island: { ico: "☁️", color: "#bae6fd" },
      pyramid: { ico: "🏜️", color: "#fde047" }
    };

    const allHotspots = [
      ...(inf.corruptHotspots || []).map(h => ({ ...h, label: "Искажение", color: "#a855f7" })),
      ...(inf.crimsonHotspots || []).map(h => ({ ...h, label: "Багрянец", color: "#f43f5e" })),
      ...(inf.hallowHotspots || []).map(h => ({ ...h, label: "Освящение", color: "#38bdf8" }))
    ].sort((a, b) => b.blocks - a.blocks);

    mountEl.innerHTML = `
      <div class="pro-scan-top">
        <div>
          <strong style="font-size:17px;color:#fff;">Мир «${esc(d.title)}»</strong>
          <span class="tag num" style="margin-left:8px;">${d.width}×${d.height}</span>
          <span class="tag tag-accent num" style="margin-left:4px;">Скан: ${d.scanMs} мс</span>
          <span class="tag num" style="margin-left:4px;">Алтарей: ${d.altarCount}</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="btn btn-sm ${scanRevealXray ? "btn-primary" : ""}" id="btnToggleXray">
            ${scanRevealXray ? "👁️ Режим X-Ray: ОТКРЫТ" : "🔒 Без спойлеров (нажми для карты)"}
          </button>
          <button type="button" class="btn btn-sm" id="btnScanRefresh">${window.Icons.svg("refresh")} Пересканировать</button>
        </div>
      </div>

      <div class="chip-row" style="margin-bottom:12px;">
        <button type="button" class="chip ${scanSubTab === "structures" ? "active" : ""}" data-scan-tab="structures">🗺️ Структуры и Эфир (${structures.length})</button>
        <button type="button" class="chip ${scanSubTab === "infection" ? "active" : ""}" data-scan-tab="infection">🧪 Очистка мира 100% (${(inf.corruptPct + inf.crimsonPct + inf.hallowPct).toFixed(2)}%)</button>
      </div>

      <div class="glass-card pro-map-card">
        <div class="pro-map-stage ${scanRevealXray ? "revealed" : "blurred"}">
          <canvas id="worldScanCanvas" class="pro-map-canvas"></canvas>
          ${!scanRevealXray ? `
            <div class="pro-map-spoiler-veil">
              <div style="font-size:16px;font-weight:700;color:#fff;">Режим «Без спойлеров»</div>
              <div style="font-size:12.5px;color:var(--text-dim);max-width:420px;margin:4px auto 12px;">
                Ниже показаны только общие подсказки стороны и глубины. Нажмите кнопку, если хотите открыть полную карту мира и точные координаты.
              </div>
              <button type="button" class="btn btn-primary" id="btnRevealMapOverlay">👁️ Показать карту и координаты</button>
            </div>
          ` : ""}
        </div>
        <div class="pro-map-legend">
          <span><i style="background:#d946ef"></i> Эфир (Мерцание)</span>
          <span><i style="background:#f59e0b"></i> Храм</span>
          <span><i style="background:#60a5fa"></i> Данж</span>
          <span><i style="background:#34d399"></i> Святилище меча</span>
          <span><i style="background:#a855f7"></i> Искажение</span>
          <span><i style="background:#f43f5e"></i> Багрянец</span>
          <span><i style="background:#38bdf8"></i> Освящение</span>
        </div>
      </div>

      ${scanSubTab === "structures" ? `
        <div class="pro-struct-grid">
          ${structures.map(st => {
            const km = kindMeta[st.kind] || { ico: "📍", color: "#fff" };
            const isSel = scanSelectedPin && scanSelectedPin.x === st.x && scanSelectedPin.y === st.y;
            return `
              <button type="button" class="glass-card pro-struct-card ${isSel ? "active" : ""}" data-pin-x="${st.x}" data-pin-y="${st.y}">
                <div class="pro-struct-head">
                  <span class="pro-struct-ico" style="color:${km.color};">${km.ico}</span>
                  <div style="min-width:0;flex:1;text-align:left;">
                    <div style="font-size:14px;font-weight:700;color:#fff;">${esc(st.name)}</div>
                    <div style="font-size:11.5px;color:var(--text-dim);">${esc(st.detail)}</div>
                  </div>
                </div>
                <div class="pro-struct-coord">
                  ${scanRevealXray
                    ? `<strong class="num" style="color:${km.color};">${esc(st.coords)}</strong> <span style="opacity:.65;font-size:11px;">(${st.x}, ${st.y})</span>`
                    : `<span style="color:var(--text);">${esc(st.hint)}</span>`}
                </div>
              </button>
            `;
          }).join("")}
        </div>
      ` : `
        <div class="pro-inf-summary">
          <div class="glass-card pro-inf-meter">
            <div class="pro-inf-row"><span>Искажение</span><strong class="num" style="color:#c084fc;">${inf.corruptPct}% (${(inf.corruptBlocks || 0).toLocaleString("ru-RU")} бл.)</strong></div>
            <div class="progress-bar"><div class="progress-fill" style="width:${Math.min(100, inf.corruptPct * 2)}%;background:#a855f7;"></div></div>
          </div>
          <div class="glass-card pro-inf-meter">
            <div class="pro-inf-row"><span>Багрянец</span><strong class="num" style="color:#fb7185;">${inf.crimsonPct}% (${(inf.crimsonBlocks || 0).toLocaleString("ru-RU")} бл.)</strong></div>
            <div class="progress-bar"><div class="progress-fill" style="width:${Math.min(100, inf.crimsonPct * 2)}%;background:#f43f5e;"></div></div>
          </div>
          <div class="glass-card pro-inf-meter">
            <div class="pro-inf-row"><span>Освящение</span><strong class="num" style="color:#7dd3fc;">${inf.hallowPct}% (${(inf.hallowBlocks || 0).toLocaleString("ru-RU")} бл.)</strong></div>
            <div class="progress-bar"><div class="progress-fill" style="width:${Math.min(100, inf.hallowPct * 2)}%;background:#38bdf8;"></div></div>
          </div>
          <div class="glass-card pro-inf-meter">
            <div class="pro-inf-row"><span>Очиститель (Зелёный раствор)</span><strong class="num" style="color:var(--gold);">~${(inf.estSolutions || 0).toLocaleString("ru-RU")} шт.</strong></div>
            <div style="font-size:11.5px;color:var(--text-dim);">Ориентир по золоту у Паромеханика: <strong class="num" style="color:#fff;">~${inf.estCostGold || 0} зол.</strong></div>
          </div>
        </div>

        <div class="card" style="margin-top:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <strong style="color:#fff;">Крупнейшие и скрытые очаги заражения (клик подсветит на карте)</strong>
            <span class="tag num">Найдено зон: ${allHotspots.length}</span>
          </div>
          ${allHotspots.length ? `
            <div class="pro-hotspot-grid">
              ${allHotspots.slice(0, 24).map(h => {
                const isSel = scanSelectedPin && scanSelectedPin.x === h.x && scanSelectedPin.y === h.y;
                return `
                  <button type="button" class="pro-hotspot-btn ${isSel ? "active" : ""}" data-pin-x="${h.x}" data-pin-y="${h.y}">
                    <span class="pro-hs-dot" style="background:${h.color};"></span>
                    <div style="min-width:0;flex:1;text-align:left;">
                      <div style="font-size:12.5px;font-weight:700;color:#fff;">${esc(h.label)} • <span class="num">${h.blocks} бл.</span></div>
                      <div style="font-size:11.5px;color:var(--text-dim);">${esc(scanRevealXray ? h.coords : h.hint)}</div>
                    </div>
                  </button>
                `;
              }).join("")}
            </div>
          ` : `<div style="color:var(--accent);font-weight:700;padding:12px 0;">🎉 Мир абсолютно чист — 0% заражения!</div>`}
        </div>
      `}
    `;

    paintWorldCanvas(mountEl.querySelector("#worldScanCanvas"), d, scanSubTab === "infection");

    const toggleX = mountEl.querySelector("#btnToggleXray");
    if (toggleX) toggleX.addEventListener("click", () => { scanRevealXray = !scanRevealXray; renderWorldScanner(mountEl, false); });
    const revBtn = mountEl.querySelector("#btnRevealMapOverlay");
    if (revBtn) revBtn.addEventListener("click", () => { scanRevealXray = true; renderWorldScanner(mountEl, false); });
    const refBtn = mountEl.querySelector("#btnScanRefresh");
    if (refBtn) refBtn.addEventListener("click", () => loadWorldScan(true));
    mountEl.querySelectorAll("[data-scan-tab]").forEach(btn => {
      btn.addEventListener("click", () => { scanSubTab = btn.dataset.scanTab; scanSelectedPin = null; renderWorldScanner(mountEl, false); });
    });
    mountEl.querySelectorAll("[data-pin-x]").forEach(btn => {
      btn.addEventListener("click", () => {
        scanSelectedPin = { x: parseInt(btn.dataset.pinX, 10), y: parseInt(btn.dataset.pinY, 10) };
        if (!scanRevealXray) scanRevealXray = true;
        renderWorldScanner(mountEl, false);
      });
    });
  }

  /* =========================================================
     8. WORLD RECAP CARD (HiDPI PNG GENERATOR FOR DISCORD)
     ========================================================= */
  function drawRecapCanvas(canvas) {
    if (!canvas) return;
    const W = 1200, H = 675;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    const world = window.App.getActiveWorld();
    const state = window.App.getState();
    const pMeta = state.playerMeta;
    const live = window.App.getLiveServerStatus ? window.App.getLiveServerStatus() : null;
    const defeated = new Set(world.defeatedBosses || []);
    const totalBosses = (window.TERRARIA_BOSSES || []).length || 18;
    const bossPct = Math.round((defeated.size / totalBosses) * 100);
    const diffLabels = { classic: "Классика", expert: "Эксперт", master: "Мастер" };
    const evilLabels = { corruption: "Искажение", crimson: "Багрянец" };
    const isHm = Boolean((world.gameMeta && world.gameMeta.hardMode) || defeated.has("wall_of_flesh"));

    // Deep Liquid Glass background
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#090a0f");
    bg.addColorStop(0.5, "#11131d");
    bg.addColorStop(1, "#0b0d14");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Ambient themed nebula glows
    const glow1 = ctx.createRadialGradient(200, 140, 20, 200, 140, 460);
    glow1.addColorStop(0, world.evil === "crimson" ? "rgba(244,63,94,0.28)" : "rgba(139,92,246,0.28)");
    glow1.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow1;
    ctx.fillRect(0, 0, W, H);

    const glow2 = ctx.createRadialGradient(980, 520, 30, 980, 520, 480);
    glow2.addColorStop(0, isHm ? "rgba(56,189,248,0.24)" : "rgba(52,211,153,0.24)");
    glow2.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow2;
    ctx.fillRect(0, 0, W, H);

    // Subtle snow / star particles
    let seed = 4219;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    for (let i = 0; i < 65; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.08 + rnd() * 0.25})`;
      ctx.beginPath();
      ctx.arc(rnd() * W, rnd() * H, 1 + rnd() * 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    const roundRect = (x, y, rw, rh, rad) => {
      ctx.beginPath();
      ctx.roundRect(x, y, rw, rh, rad);
    };

    // Outer glass frame
    roundRect(34, 34, W - 68, H - 68, 28);
    ctx.fillStyle = "rgba(22, 24, 32, 0.72)";
    ctx.fill();
    const rim = ctx.createLinearGradient(34, 0, W - 34, 0);
    rim.addColorStop(0, "rgba(255,255,255,0.28)");
    rim.addColorStop(0.35, "rgba(255,255,255,0.06)");
    rim.addColorStop(0.65, "rgba(255,255,255,0.06)");
    rim.addColorStop(1, "rgba(255,255,255,0.48)");
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Top Header
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 16px Comfortaa, Segoe UI, sans-serif";
    ctx.fillText("TERRARIA COMPANION  •  ИТОГИ ПРОХОЖДЕНИЯ МИРА", 74, 86);

    ctx.fillStyle = "#ffffff";
    ctx.font = "700 46px Comfortaa, Segoe UI, sans-serif";
    ctx.fillText(String(world.name || "Наш мир").slice(0, 26), 74, 146);

    // Pills under world name
    const pills = [
      { txt: diffLabels[world.difficulty] || "Эксперт", bg: "rgba(245,185,66,0.18)", col: "#fde68a" },
      { txt: evilLabels[world.evil] || "Искажение", bg: world.evil === "crimson" ? "rgba(244,63,94,0.2)" : "rgba(168,85,247,0.2)", col: world.evil === "crimson" ? "#fda4af" : "#d8b4fe" },
      { txt: isHm ? "Хардмод" : "Дохардмод", bg: isHm ? "rgba(56,189,248,0.2)" : "rgba(52,211,153,0.18)", col: isHm ? "#bae6fd" : "#a7f3d0" }
    ];
    let px = 74;
    ctx.font = "600 17px Comfortaa, Segoe UI, sans-serif";
    for (const pl of pills) {
      const tw = ctx.measureText(pl.txt).width + 30;
      roundRect(px, 168, tw, 34, 17);
      ctx.fillStyle = pl.bg;
      ctx.fill();
      ctx.fillStyle = pl.col;
      ctx.fillText(pl.txt, px + 15, 191);
      px += tw + 10;
    }

    // Progress Ring (Top Right)
    const cx = W - 165, cy = 152, rad = 64;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.1)";
    ctx.lineWidth = 12;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, rad, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * bossPct) / 100);
    const ringG = ctx.createLinearGradient(cx - rad, cy, cx + rad, cy);
    ringG.addColorStop(0, "#34d399");
    ringG.addColorStop(1, "#38bdf8");
    ctx.strokeStyle = ringG;
    ctx.lineCap = "round";
    ctx.lineWidth = 12;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 30px Comfortaa, Segoe UI, sans-serif";
    ctx.fillText(`${bossPct}%`, cx, cy + 5);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 14px Comfortaa, Segoe UI, sans-serif";
    ctx.fillText(`${defeated.size}/${totalBosses} боссов`, cx, cy + 28);
    ctx.textAlign = "left";

    // 4 Stat Glass Boxes
    const pUp = (pMeta && pMeta.upgrades) || {};
    const shDone = ["usedAegisCrystal", "usedArcaneCrystal", "usedAegisFruit", "usedAmbrosia", "usedGummyWorm", "usedGalaxyPearl"].filter(k => pUp[k]).length;
    const playHrs = pMeta && pMeta.playTimeMinutes ? `${(pMeta.playTimeMinutes / 60).toFixed(1)} ч` : "—";
    const stats = [
      { lbl: "ПЕРСОНАЖ", val: pMeta ? pMeta.name : "Не привязан", sub: pMeta ? `${pMeta.statLifeMax} HP • ${pMeta.statManaMax} MP` : "Привяжите .plr", col: "#34d399" },
      { lbl: "ВРЕМЯ В ИГРЕ", val: playHrs, sub: pMeta ? `Вещей: ${pMeta.totalUniqueItems}` : "Статистика .plr", col: "#38bdf8" },
      { lbl: "МЕРЦАНИЕ И РЫБАК", val: `${shDone}/6 Эфир`, sub: `Рыбак: ${pMeta ? (pMeta.anglerQuests || 0) : 0} квестов`, col: "#c084fc" },
      { lbl: "НАШЕСТВИЯ", val: `${(world.defeatedEvents || []).length} / ${(window.TERRARIA_EVENTS || []).length}`, sub: live && live.players && live.players.length ? `Игроков: ${live.players.join(", ")}` : "Кооп и соло", col: "#fbbf24" }
    ];
    stats.forEach((st, idx) => {
      const bx = 74 + idx * 268;
      const by = 240;
      roundRect(bx, by, 250, 118, 18);
      ctx.fillStyle = "rgba(255,255,255,0.045)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = "#94a3b8";
      ctx.font = "700 12px Comfortaa, Segoe UI, sans-serif";
      ctx.fillText(st.lbl, bx + 18, by + 30);

      ctx.fillStyle = st.col;
      ctx.font = "700 25px Comfortaa, Segoe UI, sans-serif";
      ctx.fillText(String(st.val).slice(0, 16), bx + 18, by + 68);

      ctx.fillStyle = "#cbd5e1";
      ctx.font = "500 14px Comfortaa, Segoe UI, sans-serif";
      ctx.fillText(String(st.sub).slice(0, 26), bx + 18, by + 98);
    });

    // Boss Progress Strip
    roundRect(74, 384, W - 148, 210, 20);
    ctx.fillStyle = "rgba(255,255,255,0.035)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.1)";
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = "700 18px Comfortaa, Segoe UI, sans-serif";
    ctx.fillText("Хроника побед над боссами", 98, 420);

    const bosses = window.TERRARIA_BOSSES || [];
    const cols = 6;
    bosses.forEach((b, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = 98 + col * 170;
      const y = 442 + row * 46;
      const done = defeated.has(b.id);
      roundRect(x, y, 160, 36, 10);
      ctx.fillStyle = done ? "rgba(24,168,99,0.22)" : "rgba(255,255,255,0.035)";
      ctx.fill();
      ctx.strokeStyle = done ? "rgba(52,211,153,0.55)" : "rgba(255,255,255,0.08)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = done ? "#ecfdf5" : "#64748b";
      ctx.font = "600 12.5px Comfortaa, Segoe UI, sans-serif";
      const label = (done ? "✓ " : "· ") + b.name;
      ctx.fillText(label.length > 18 ? label.slice(0, 17) + "…" : label, x + 10, y + 23);
    });

    // Footer watermark
    ctx.fillStyle = "#64748b";
    ctx.font = "500 13px Comfortaa, Segoe UI, sans-serif";
    const today = new Date().toLocaleDateString("ru-RU");
    ctx.fillText(`Создано в Terraria Companion v2.3 • ${today}`, 74, H - 52);
  }

  function renderRecapCard(mountEl) {
    if (!mountEl) return;
    mountEl.innerHTML = `
      <div class="pro-recap-wrap">
        <div class="pro-scan-top" style="margin-bottom:12px;">
          <div>
            <strong style="font-size:17px;color:#fff;">🏆 Карточка итогов прохождения мира</strong>
            <div style="font-size:12.5px;color:var(--text-dim);">Высокое разрешение 1200×675 PNG в стиле Liquid Glass — идеально для Discord</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" id="btnRecapCopy">📋 Копировать для Discord</button>
            <button type="button" class="btn" id="btnRecapDownload">📸 Скачать PNG</button>
          </div>
        </div>
        <div class="glass-card pro-recap-stage">
          <canvas id="recapCanvas" class="pro-recap-canvas"></canvas>
        </div>
      </div>
    `;

    const canvas = mountEl.querySelector("#recapCanvas");
    drawRecapCanvas(canvas);

    const dlBtn = mountEl.querySelector("#btnRecapDownload");
    if (dlBtn) {
      dlBtn.addEventListener("click", () => {
        const w = window.App.getActiveWorld();
        const a = document.createElement("a");
        a.download = `terraria-recap-${(w.name || "world").replace(/[^a-zA-Zа-яА-Я0-9_-]/g, "_")}.png`;
        a.href = canvas.toDataURL("image/png");
        a.click();
        window.App.toast("Карточка итогов сохранена в PNG!");
      });
    }
    const copyBtn = mountEl.querySelector("#btnRecapCopy");
    if (copyBtn) {
      copyBtn.addEventListener("click", () => {
        canvas.toBlob(async (blob) => {
          try {
            if (blob && navigator.clipboard && window.ClipboardItem) {
              await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
              window.App.toast("Картинка скопирована — просто нажми Ctrl+V в Discord!");
              return;
            }
          } catch (_) {}
          if (dlBtn) dlBtn.click();
        }, "image/png");
      });
    }
  }

  /* =========================================================
     3. SMART "WHAT CAN I CRAFT RIGHT NOW?" SCANNER
     ========================================================= */
  function evalCraftNowList() {
    const recipes = window.TERRARIA_CRAFT_NOW || [];
    return recipes.map(rec => {
      const resultOwn = window.App.getOwnedInfo ? window.App.getOwnedInfo(rec.name, rec.wiki) : null;
      const alreadyOwned = !!(resultOwn && resultOwn.count > 0);
      const ings = rec.ingredients.map(ing => {
        const info = window.App.getOwnedInfo ? window.App.getOwnedInfo(ing.name, ing.alt || "") : null;
        const have = info ? info.count : 0;
        return { ...ing, have, ok: have >= (ing.qty || 1), locs: info ? info.locations : [] };
      });
      const okCnt = ings.filter(i => i.ok).length;
      const missingCnt = ings.length - okCnt;
      const ready = !alreadyOwned && missingCnt === 0;
      const almost = !alreadyOwned && missingCnt === 1;
      return { ...rec, ings, okCnt, missingCnt, alreadyOwned, ready, almost };
    });
  }

  function renderCraftNow(mountEl) {
    if (!mountEl) return;
    const all = evalCraftNowList();
    const filtered = all.filter(r => craftNowStage === "all" || r.stage === craftNowStage);
    const readyList = filtered.filter(r => r.ready);
    const almostList = filtered.filter(r => r.almost);
    const otherList = filtered.filter(r => !r.ready && !r.almost);
    const ownSum = window.App.getOwnedSummary ? window.App.getOwnedSummary() : null;
    const hasSources = !!(ownSum && ((ownSum.player && ownSum.player.linked) || (ownSum.world && ownSum.world.linked)));

    const renderCard = (rec, badgeCls, badgeTxt) => `
      <div class="glass-card pro-cn-card ${rec.ready ? "is-ready" : (rec.almost ? "is-almost" : "")}">
        <div class="pro-cn-head">
          <button type="button" class="pro-cn-title-btn" data-open-wiki="${esc(rec.wiki)}">
            <span class="item-mini-slot">${window.Icons.titleSprite(rec.wiki, 34, true)}</span>
            <div style="text-align:left;min-width:0;">
              <div style="font-size:15px;font-weight:700;color:#fff;">${esc(rec.name)}</div>
              <div style="font-size:11.5px;color:var(--text-dim);">${esc(rec.station)} • ${esc(rec.stage)}</div>
            </div>
          </button>
          <span class="tag ${badgeCls} num" style="font-size:11px;">${badgeTxt}</span>
        </div>
        <div style="font-size:12.5px;color:var(--text);margin-bottom:8px;">${esc(rec.why)}</div>
        <div class="pro-cn-ings">
          ${rec.ings.map(ing => `
            <button type="button" class="pro-cn-ing ${ing.ok ? "ok" : "miss"}" data-open-wiki="${esc(ing.name)}" title="${ing.ok ? `Есть: x${ing.have}` : `Нужно: x${ing.qty}`}">
              ${window.Icons.titleSprite(ing.name, 18, true)}
              <span>${esc(ing.name)}${ing.qty > 1 ? ` ×${ing.qty}` : ""}</span>
              <strong class="num">${ing.ok ? "✓" : `${ing.have}/${ing.qty}`}</strong>
            </button>
          `).join("")}
        </div>
        ${!rec.alreadyOwned && rec.missingCnt > 0 ? `
          <div style="margin-top:8px;display:flex;justify-content:flex-end;">
            <button type="button" class="btn btn-sm" data-cn-add-missing="${esc(rec.id)}">${window.Icons.svg("plus")} Недостающее в цели фарма</button>
          </div>
        ` : ""}
      </div>
    `;

    mountEl.innerHTML = `
      ${!hasSources ? `
        <div class="misc-warn-banner is-running" style="margin-bottom:12px;">
          <div class="misc-warn-main">
            <strong style="color:#fde68a;">Привяжите .plr или .wld для автосканирования крафтов</strong>
            <div style="font-size:12px;color:var(--text-dim);">Сканер мгновенно проверит рюкзак, копилку, сумку пустоты и подписанные сундуки мира.</div>
          </div>
          <button type="button" class="btn btn-sm btn-primary" id="btnCnLinkPlr">Привязать .plr</button>
        </div>
      ` : ""}

      <div class="chip-row" style="margin-bottom:14px;">
        ${["all", "Дохардмод", "Хардмод", "Пост-Плантера", "Пост-Голем", "Эндгейм"].map(st => `
          <button type="button" class="chip ${craftNowStage === st ? "active" : ""}" data-cn-stage="${esc(st)}">${st === "all" ? "Все этапы" : esc(st)}</button>
        `).join("")}
      </div>

      ${readyList.length ? `
        <div class="pro-section-lbl" style="color:var(--accent-bright);">✅ Готово к крафту прямо сейчас (${readyList.length})</div>
        <div class="pro-cn-grid">${readyList.map(r => renderCard(r, "tag-accent", "МОЖНО КРАФТИТЬ")).join("")}</div>
      ` : ""}

      ${almostList.length ? `
        <div class="pro-section-lbl" style="color:var(--gold);margin-top:16px;">🔥 Не хватает всего 1 предмета (${almostList.length})</div>
        <div class="pro-cn-grid">${almostList.map(r => renderCard(r, "tag-gold", `${r.okCnt}/${r.ings.length}`)).join("")}</div>
      ` : ""}

      <div class="pro-section-lbl" style="margin-top:16px;">📋 Остальные ключевые апгрейды (${otherList.length})</div>
      <div class="pro-cn-grid">
        ${otherList.map(r => renderCard(r, r.alreadyOwned ? "tag-owned" : "", r.alreadyOwned ? "УЖЕ ЕСТЬ ✓" : `${r.okCnt}/${r.ings.length}`)).join("")}
      </div>
    `;

    const linkBtn = mountEl.querySelector("#btnCnLinkPlr");
    if (linkBtn) linkBtn.addEventListener("click", () => window.App.showSyncHubModal("player"));
    mountEl.querySelectorAll("[data-cn-stage]").forEach(btn => {
      btn.addEventListener("click", () => { craftNowStage = btn.dataset.cnStage; renderCraftNow(mountEl); });
    });
    mountEl.querySelectorAll("[data-cn-add-missing]").forEach(btn => {
      btn.addEventListener("click", () => {
        const rec = all.find(x => x.id === btn.dataset.cnAddMissing);
        if (!rec) return;
        const missing = rec.ings.filter(i => !i.ok).map(i => ({ name: i.name, wiki: i.name, target: i.qty || 1 }));
        if (window.App.addFarmGoalsBulk) window.App.addFarmGoalsBulk(missing);
      });
    });
  }

  /* =========================================================
     4. DPS CALCULATOR (MENACING vs LUCKY vs VIOLENT)
     ========================================================= */
  function renderDpsCalc(mountEl) {
    if (!mountEl) return;
    const bosses = window.TERRARIA_BOSSES || [];
    const defMap = window.TERRARIA_BOSS_DEFENSE || {};
    const targetBoss = bosses.find(b => b.id === dpsState.bossId) || bosses[0];
    const bossDef = defMap[dpsState.bossId] ?? 20;
    const effDef = Math.max(0, bossDef - dpsState.armorPen - (dpsState.ichor ? 15 : 0));

    const bonusDmgPct = (dpsState.wrath ? 10 : 0) + (dpsState.classEmblem ? 15 : 0) + (dpsState.destroyerEmblem ? 10 : 0);
    const bonusCritPct = (dpsState.rage ? 10 : 0) + (dpsState.destroyerEmblem ? 8 : 0) + (dpsState.golemEye ? 10 : 0);
    const hitsPerSecBase = 60 / Math.max(4, dpsState.useTime);

    const calcSetup = (label, menacingCnt, luckyCnt, violentCnt, desc, color) => {
      const dmgMult = 1 + (bonusDmgPct + menacingCnt * 4) / 100;
      const rawHit = Math.max(1, Math.round(dpsState.baseDmg * dmgMult));
      const dmgAfterDef = Math.max(1, rawHit - Math.ceil(effDef * 0.5));
      const critChance = Math.min(100, Math.max(0, dpsState.baseCrit + bonusCritPct + luckyCnt * 4)) / 100;
      const avgHit = dmgAfterDef * (1 + critChance); // Terraria crit = 2x damage after defense
      const aps = hitsPerSecBase * (1 + (violentCnt * 4) / 100);
      const dps = Math.round(avgHit * aps);
      return { label, desc, color, dps, rawHit, critPct: Math.round(critChance * 100), aps: aps.toFixed(2) };
    };

    const n = dpsState.accSlots;
    const half = Math.floor(n / 2);
    const setups = [
      calcSetup(`Все ${n}× Грозный (Menacing)`, n, 0, 0, `+${n * 4}% к урону`, "#f97316"),
      calcSetup(`Все ${n}× Удачливый (Lucky)`, 0, n, 0, `+${n * 4}% к криту`, "#38bdf8"),
      calcSetup(`Микс ${half} Грозн. + ${n - half} Удачл.`, half, n - half, 0, `+${half * 4}% ур. / +${(n - half) * 4}% крит`, "#a855f7"),
      calcSetup(`Все ${n}× Насильственный (Melee)`, 0, 0, n, `+${n * 4}% скорости атак (только ближний/хлысты)`, "#34d399")
    ];
    const maxDps = Math.max(...setups.map(s => s.dps), 1);
    const bestNonMelee = [...setups.slice(0, 3)].sort((a, b) => b.dps - a.dps)[0];
    const secondNonMelee = [...setups.slice(0, 3)].sort((a, b) => b.dps - a.dps)[1];
    const diffPct = secondNonMelee.dps > 0 ? (((bestNonMelee.dps - secondNonMelee.dps) / secondNonMelee.dps) * 100).toFixed(1) : "0.0";

    mountEl.innerHTML = `
      <div class="def-calc-grid">
        <div class="card">
          <h4 style="margin:0 0 12px;color:#fff;">Параметры оружия и цели</h4>

          <div class="form-field">
            <label>Цель (босс — автоподстановка защиты)</label>
            <select id="dpsBossSel" class="form-input">
              ${bosses.map(b => `<option value="${b.id}" ${b.id === dpsState.bossId ? "selected" : ""}>${esc(b.name)} (${defMap[b.id] ?? 20} защиты)</option>`).join("")}
            </select>
          </div>

          <div class="def-calc-sliders">
            <label class="def-slider-box">
              <div class="def-slider-head"><span>Базовый урон оружия</span><strong class="num">${dpsState.baseDmg}</strong></div>
              <input id="dpsBaseDmg" type="range" min="10" max="300" value="${dpsState.baseDmg}" />
            </label>
            <label class="def-slider-box">
              <div class="def-slider-head"><span>Время использования (Use Time)</span><strong class="num">${dpsState.useTime} (${hitsPerSecBase.toFixed(1)} уд/с)</strong></div>
              <input id="dpsUseTime" type="range" min="5" max="45" value="${dpsState.useTime}" />
            </label>
            <label class="def-slider-box">
              <div class="def-slider-head"><span>Базовый шанс крита (с бронёй)</span><strong class="num">${dpsState.baseCrit}%</strong></div>
              <input id="dpsBaseCrit" type="range" min="4" max="60" value="${dpsState.baseCrit}" />
            </label>
          </div>

          <div class="form-field" style="margin-top:12px;">
            <label>Слотов аксессуаров под перековку</label>
            <div class="chip-row" style="margin:0;">
              ${[5, 6, 7].map(cnt => `<button type="button" class="chip ${dpsState.accSlots === cnt ? "active" : ""}" data-dps-slots="${cnt}">${cnt} слотов</button>`).join("")}
            </div>
          </div>

          <div style="margin-top:10px;">
            <div style="font-size:12px;color:var(--text-dim);margin-bottom:6px;">Эмблемы и боевые баффы:</div>
            <div class="chip-row" style="margin:0;">
              ${[
                { k: "wrath", lbl: "+10% Зелье гнева" },
                { k: "rage", lbl: "+10% Зелье ярости" },
                { k: "ichor", lbl: "Ихор (−15 защиты босса)" },
                { k: "classEmblem", lbl: "+15% Эмблема класса" },
                { k: "destroyerEmblem", lbl: "Эмблема разрушителя" },
                { k: "golemEye", lbl: "+10% Глаз Голема" }
              ].map(t => `<button type="button" class="chip ${dpsState[t.k] ? "active" : ""}" data-dps-toggle="${t.k}">${t.lbl}</button>`).join("")}
            </div>
          </div>
        </div>

        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px;">
            <h4 style="margin:0;color:#fff;">Сравнение перековок аксессуаров</h4>
            <span class="tag tag-accent num">Защита цели: ${effDef}</span>
          </div>

          <div class="pro-dps-bars">
            ${setups.map(s => {
              const pct = Math.round((s.dps / maxDps) * 100);
              const isWin = s.label === bestNonMelee.label;
              return `
                <div class="pro-dps-row ${isWin ? "winner" : ""}">
                  <div class="pro-dps-row-head">
                    <div>
                      <strong style="color:#fff;">${esc(s.label)}</strong>
                      <div style="font-size:11.5px;color:var(--text-dim);">${esc(s.desc)} • Крит ${s.critPct}%</div>
                    </div>
                    <div class="pro-dps-val num" style="color:${s.color};">${s.dps.toLocaleString("ru-RU")} <span>DPS</span></div>
                  </div>
                  <div class="pro-dps-track"><div class="pro-dps-fill" style="width:${pct}%;background:${s.color};"></div></div>
                </div>
              `;
            }).join("")}
          </div>

          <div class="tip-box" style="margin-top:14px;border-left-color:var(--accent);">
            <strong>Вердикт для «${esc(targetBoss ? targetBoss.name : "босса")}»:</strong>
            лучший универсальный вариант — <strong>${esc(bestNonMelee.label)}</strong> (+${diffPct}% сильнее второго места).
            При высоком базовом уроне против бронированных боссов <em>Грозный</em> выигрывает за счёт пробития защиты, а при низком крите сильнее <em>Удачливый</em>.
          </div>
        </div>
      </div>
    `;

    const sel = mountEl.querySelector("#dpsBossSel");
    if (sel) sel.addEventListener("change", () => { dpsState.bossId = sel.value; renderDpsCalc(mountEl); });
    const dIn = mountEl.querySelector("#dpsBaseDmg");
    if (dIn) dIn.addEventListener("input", () => { dpsState.baseDmg = parseInt(dIn.value, 10) || 10; renderDpsCalc(mountEl); });
    const uIn = mountEl.querySelector("#dpsUseTime");
    if (uIn) uIn.addEventListener("input", () => { dpsState.useTime = parseInt(uIn.value, 10) || 10; renderDpsCalc(mountEl); });
    const cIn = mountEl.querySelector("#dpsBaseCrit");
    if (cIn) cIn.addEventListener("input", () => { dpsState.baseCrit = parseInt(cIn.value, 10) || 4; renderDpsCalc(mountEl); });
    mountEl.querySelectorAll("[data-dps-slots]").forEach(btn => {
      btn.addEventListener("click", () => { dpsState.accSlots = parseInt(btn.dataset.dpsSlots, 10) || 6; renderDpsCalc(mountEl); });
    });
    mountEl.querySelectorAll("[data-dps-toggle]").forEach(btn => {
      btn.addEventListener("click", () => { const k = btn.dataset.dpsToggle; dpsState[k] = !dpsState[k]; renderDpsCalc(mountEl); });
    });
  }

  /* =========================================================
     6. VISUAL BOSS ARENA BUILDER
     ========================================================= */
  function openArenaForBoss(bossId) {
    const list = window.TERRARIA_ARENAS || [];
    const found = list.find(a => (a.bosses || []).includes(bossId));
    if (found) activeArenaId = found.id;
  }

  function renderArenaBuilder(mountEl) {
    if (!mountEl) return;
    const arenas = window.TERRARIA_ARENAS || [];
    const cur = arenas.find(a => a.id === activeArenaId) || arenas[0];
    if (!cur) return;
    const world = window.App.getActiveWorld();
    const checkedMap = world.arenaChecklist || {};

    // Build crisp interactive SVG blueprint of the arena
    const lvls = Math.max(1, cur.levels);
    const svgW = 640, svgH = 220;
    const topY = 46, botY = 186;
    const stepY = lvls > 1 ? (botY - topY) / (lvls - 1) : 0;
    const platLines = [];
    for (let i = 0; i < lvls; i++) {
      const y = lvls === 1 ? 150 : Math.round(topY + i * stepY);
      platLines.push(`
        <line x1="48" y1="${y}" x2="${svgW - 48}" y2="${y}" stroke="${cur.theme}" stroke-width="3" stroke-dasharray="10 4" opacity="0.85"/>
        <text x="14" y="${y + 4}" fill="#94a3b8" font-size="10" font-family="Comfortaa,sans-serif">L${lvls - i}</text>
      `);
      if (i > 0 && cur.gapBlocks > 0) {
        const midY = Math.round(y - stepY / 2);
        platLines.push(`<text x="${svgW - 42}" y="${midY + 3}" fill="#cbd5e1" font-size="10">${cur.gapBlocks} бл.</text>`);
      }
    }

    mountEl.innerHTML = `
      <div class="chip-row" style="margin-bottom:14px;">
        ${arenas.map(a => `
          <button type="button" class="chip ${a.id === cur.id ? "active" : ""}" data-arena-id="${esc(a.id)}">${esc(a.title.split("(")[0].trim())}</button>
        `).join("")}
      </div>

      <div class="def-calc-grid">
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
            <div>
              <h4 style="margin:0;color:#fff;">${esc(cur.title)}</h4>
              <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">Биом: ${esc(cur.biome)}</div>
            </div>
            <div style="display:flex;gap:6px;">
              <span class="tag num">Длина: ${cur.widthBlocks} бл.</span>
              <span class="tag tag-accent num">Уровней: ${cur.levels}</span>
            </div>
          </div>

          <div class="pro-arena-svg-box">
            <svg viewBox="0 0 ${svgW} ${svgH}" width="100%" height="220" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <radialGradient id="auraG" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stop-color="${cur.theme}" stop-opacity="0.26"/>
                  <stop offset="100%" stop-color="${cur.theme}" stop-opacity="0"/>
                </radialGradient>
              </defs>
              <!-- Aura coverage domes -->
              <ellipse cx="${svgW / 2}" cy="126" rx="235" ry="86" fill="url(#auraG)" stroke="${cur.theme}" stroke-opacity="0.35" stroke-dasharray="4 4"/>
              <text x="${svgW / 2}" y="24" text-anchor="middle" fill="${cur.theme}" font-size="11" font-weight="700">Зона аур Костра / Лампы-сердца / Бастет (~170×125 блоков)</text>
              ${platLines.join("")}
              <!-- Center buff cluster markers -->
              <circle cx="${svgW / 2 - 42}" cy="126" r="8" fill="#f97316" stroke="#fff" stroke-width="1.5"/>
              <text x="${svgW / 2 - 42}" y="146" text-anchor="middle" fill="#fed7aa" font-size="9.5">Костёр</text>
              <circle cx="${svgW / 2}" cy="110" r="8" fill="#fb7185" stroke="#fff" stroke-width="1.5"/>
              <text x="${svgW / 2}" y="97" text-anchor="middle" fill="#fecdd3" font-size="9.5">Лампа</text>
              <circle cx="${svgW / 2 + 42}" cy="126" r="8" fill="#facc15" stroke="#fff" stroke-width="1.5"/>
              <text x="${svgW / 2 + 42}" y="146" text-anchor="middle" fill="#fef08a" font-size="9.5">Бастет / Мёд</text>
              <!-- Bottom width dimension -->
              <line x1="48" y1="205" x2="${svgW - 48}" y2="205" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>
              <text x="${svgW / 2}" y="201" text-anchor="middle" fill="#94a3b8" font-size="10.5">Ширина арены: ~${cur.widthBlocks} блоков</text>
            </svg>
          </div>

          <div style="margin-top:12px;display:flex;flex-direction:column;gap:6px;">
            ${cur.tips.map(t => `<div class="tip-box" style="margin:0;">${esc(t)}</div>`).join("")}
          </div>
        </div>

        <div class="card">
          <h4 style="margin:0 0 10px;color:#fff;">Чеклист станций и баффов арены</h4>
          <div class="hm-prep-list">
            ${cur.stations.map(st => {
              const key = `${cur.id}:${st.id}`;
              const done = !!checkedMap[key];
              const own = window.App.getOwnedInfo ? window.App.getOwnedInfo(st.wiki) : null;
              return `
                <div class="hm-prep-row ${done ? "is-done" : ""}">
                  <button type="button" class="team-task-check ${done ? "checked" : ""}" data-arena-check="${esc(key)}">
                    ${done ? window.Icons.svg("check") : ""}
                  </button>
                  <span class="item-mini-slot" style="width:32px;height:32px;">${window.Icons.titleSprite(st.wiki, 24, true)}</span>
                  <div class="hm-prep-body" data-arena-check="${esc(key)}">
                    <div class="hm-prep-title">
                      <span>${esc(st.name)}</span>
                      ${own ? `<span class="tag tag-owned" style="font-size:10px;padding:1px 6px;">Есть x${own.count}</span>` : ""}
                    </div>
                    <div class="hm-prep-hint">${esc(st.bonus)} • Радиус: ${esc(st.radius)}</div>
                  </div>
                  <button type="button" class="btn btn-sm btn-wiki" data-open-wiki="${esc(st.wiki)}">Вики</button>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      </div>
    `;

    mountEl.querySelectorAll("[data-arena-id]").forEach(btn => {
      btn.addEventListener("click", () => { activeArenaId = btn.dataset.arenaId; renderArenaBuilder(mountEl); });
    });
    mountEl.querySelectorAll("[data-arena-check]").forEach(node => {
      node.addEventListener("click", async () => {
        const k = node.dataset.arenaCheck;
        const w = window.App.getActiveWorld();
        const next = { ...(w.arenaChecklist || {}), [k]: !(w.arenaChecklist && w.arenaChecklist[k]) };
        await window.App.saveStatePatch({ world: { id: w.id, arenaChecklist: next } });
        renderArenaBuilder(mountEl);
      });
    });
  }

  /* =========================================================
     7. RARE DROP CHANCE CALCULATOR & HUNT TRACKER
     ========================================================= */
  function renderDropHunter(mountEl) {
    if (!mountEl) return;
    const world = window.App.getActiveWorld();
    const pMeta = window.App.getState().playerMeta;
    const isExp = world.difficulty !== "classic";
    const hasPearl = !!(pMeta && pMeta.upgrades && pMeta.upgrades.usedGalaxyPearl);
    const luckVal = (luckState.biomeTorch ? 0.2 : 0)
      + (luckState.gnome ? 0.2 : 0)
      + (luckState.luckPotion ? 0.3 : 0)
      + (luckState.ladybug ? 0.2 : 0)
      + (hasPearl ? 0.03 : 0);
    // Terraria average drop multiplier from positive luck: ~1 + luck * 0.5 (upper bound ~1 + luck)
    const luckMult = 1 + luckVal * 0.55;

    const killsMap = world.dropHuntKills || {};
    const q = dropSearch.trim().toLowerCase();
    const list = (window.TERRARIA_RARE_DROPS || []).filter(d =>
      !q || d.name.toLowerCase().includes(q) || d.mob.toLowerCase().includes(q) || d.biome.toLowerCase().includes(q)
    );

    const killsForProb = (p, targetProb) => Math.max(1, Math.ceil(Math.log(1 - targetProb) / Math.log(1 - Math.min(0.999, p))));

    mountEl.innerHTML = `
      <div class="card" style="margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
          <div>
            <strong style="color:#fff;">🍀 Модификатор Удачи (Terraria Luck)</strong>
            <div style="font-size:12px;color:var(--text-dim);">Удача напрямую повышает шанс редкого дропа. Сложность мира: <strong style="color:#fff;">${isExp ? "Эксперт / Мастер" : "Классика"}</strong></div>
          </div>
          <span class="tag tag-accent num" style="font-size:13px;">Удача: +${luckVal.toFixed(2)} (×${luckMult.toFixed(2)} шанс)</span>
        </div>
        <div class="chip-row" style="margin:0 0 10px;">
          <button type="button" class="chip ${luckState.biomeTorch ? "active" : ""}" data-luck-k="biomeTorch">Факел биома (+0.20)</button>
          <button type="button" class="chip ${luckState.gnome ? "active" : ""}" data-luck-k="gnome">Садовый гном (+0.20)</button>
          <button type="button" class="chip ${luckState.luckPotion ? "active" : ""}" data-luck-k="luckPotion">Зелье удачи (+0.30)</button>
          <button type="button" class="chip ${luckState.ladybug ? "active" : ""}" data-luck-k="ladybug">Божья коровка (+0.20)</button>
          <span class="tag ${hasPearl ? "tag-purple" : ""}" style="padding:5px 10px;">Жемчужина галактики: ${hasPearl ? "+0.03 ✓ (.plr)" : "нет"}</span>
        </div>
        <input id="dropHuntSearchInp" class="form-input" style="max-width:340px;" placeholder="Поиск редкого предмета, моба или биома..." value="${esc(dropSearch)}" />
      </div>

      <div class="pro-drop-grid">
        ${list.map(it => {
          const baseP = isExp ? it.chanceExpert : it.chanceClassic;
          const effP = Math.min(0.99, baseP * luckMult);
          const denom = Math.max(1, Math.round(1 / effP));
          const pctStr = (effP * 100).toFixed(effP < 0.01 ? 3 : 2);
          const k50 = killsForProb(effP, 0.5);
          const k90 = killsForProb(effP, 0.9);
          const curKills = Number(killsMap[it.id] || 0);
          const cumProb = curKills > 0 ? ((1 - Math.pow(1 - effP, curKills)) * 100).toFixed(1) : "0.0";
          const own = window.App.getOwnedInfo ? window.App.getOwnedInfo(it.name, it.wiki) : null;
          return `
            <div class="glass-card pro-drop-card ${own ? "is-owned" : ""}">
              <div style="display:flex;align-items:center;gap:10px;justify-content:space-between;">
                <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                  <span class="item-mini-slot">${window.Icons.itemSprite(it.itemId, it.name, 34, true)}</span>
                  <div style="min-width:0;">
                    <div style="font-size:14.5px;font-weight:700;color:#fff;">${esc(it.name)}</div>
                    <div style="font-size:11.5px;color:var(--text-dim);">${esc(it.mob)} • ${esc(it.biome)}</div>
                  </div>
                </div>
                ${own ? `<span class="tag tag-owned">Выбито ✓</span>` : `<button type="button" class="btn btn-sm btn-wiki" data-open-wiki="${esc(it.wiki)}">Вики</button>`}
              </div>

              <div class="pro-drop-stats">
                <div><span>Шанс:</span> <strong class="num" style="color:var(--accent);">1/${denom} (${pctStr}%)</strong></div>
                <div><span>50% / 90%:</span> <strong class="num" style="color:var(--gold);">${k50} / ${k90} мобов</strong></div>
              </div>

              <div class="pro-drop-counter">
                <div>
                  <span style="font-size:11.5px;color:var(--text-dim);">Убито:</span>
                  <strong class="num" style="font-size:16px;color:#fff;margin:0 6px;">${curKills}</strong>
                  <span class="num" style="font-size:11.5px;color:${parseFloat(cumProb) >= 75 ? "var(--gold)" : "var(--text-dim)"};">(шанс уже выбить: ${cumProb}%)</span>
                </div>
                <div style="display:flex;gap:4px;">
                  <button type="button" class="btn btn-sm" data-hunt-add="${esc(it.id)}" data-hunt-delta="1">+1</button>
                  <button type="button" class="btn btn-sm" data-hunt-add="${esc(it.id)}" data-hunt-delta="10">+10</button>
                  <button type="button" class="btn btn-sm" data-hunt-add="${esc(it.id)}" data-hunt-delta="50">+50</button>
                  ${curKills > 0 ? `<button type="button" class="btn btn-sm" data-hunt-reset="${esc(it.id)}" title="Сбросить счётчик">↺</button>` : ""}
                </div>
              </div>

              <div style="font-size:11.5px;color:var(--text-dim);line-height:1.35;">${esc(it.note)}</div>
            </div>
          `;
        }).join("")}
      </div>
    `;

    mountEl.querySelectorAll("[data-luck-k]").forEach(btn => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.luckK;
        luckState[k] = !luckState[k];
        renderDropHunter(mountEl);
      });
    });
    const sInp = mountEl.querySelector("#dropHuntSearchInp");
    if (sInp) {
      sInp.addEventListener("input", () => {
        dropSearch = sInp.value;
        const pos = sInp.selectionStart;
        renderDropHunter(mountEl);
        const n2 = document.getElementById("dropHuntSearchInp");
        if (n2) { n2.focus(); n2.setSelectionRange(pos, pos); }
      });
    }
    const saveKills = async (id, nextVal) => {
      const w = window.App.getActiveWorld();
      const clamped = Math.max(0, nextVal);
      if (!w.dropHuntKills) w.dropHuntKills = {};
      w.dropHuntKills[id] = clamped;
      renderDropHunter(mountEl);
      await window.App.saveStatePatch({ world: { id: w.id, dropHuntKills: { ...w.dropHuntKills } } });
    };
    mountEl.querySelectorAll("[data-hunt-add]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.huntAdd;
        const delta = parseInt(btn.dataset.huntDelta, 10) || 1;
        saveKills(id, Number(killsMap[id] || 0) + delta);
      });
    });
    mountEl.querySelectorAll("[data-hunt-reset]").forEach(btn => {
      btn.addEventListener("click", () => saveKills(btn.dataset.huntReset, 0));
    });
  }

  return {
    renderWorldScanner,
    invalidateWorldScan,
    renderRecapCard,
    renderCraftNow,
    evalCraftNowList,
    renderDpsCalc,
    renderArenaBuilder,
    openArenaForBoss,
    renderDropHunter
  };
})();
