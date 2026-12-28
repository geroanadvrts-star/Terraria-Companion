/* ==========================================================
   TERRARIA COMPANION — CLASS ACADEMY, QUIZ & REFERENCE UI (v2.4.0)
   Interactive Class Tutorials (5 classes, 14 subclasses, cheat sheets,
   5-question quiz) + Mobility Tables (Wings/Hooks/Mounts) +
   Secret Seeds 1.4.5 + 4 Main AFK Farms
   ========================================================== */
window.ClassAcademy = (() => {
  const esc = (str) => String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  // Academy state
  let activeSection = "melee"; // "melee" | "ranger" | "mage" | "summoner" | "hybrid" | "sheets" | "quiz"
  let ammoFilter = "all"; // "all" | "bullet" | "arrow"

  // Quiz state
  let quizStep = 0; // 0..4 or 5 (result)
  let quizAnswers = [];

  // Mobility state
  let mobSubTab = "wings"; // "wings" | "hooks" | "mounts"
  let mobSortKey = "height";
  let mobSortDir = -1; // -1 desc, 1 asc
  let mobSearch = "";
  let mobOnlyOwned = false;

  // Secret Seeds state
  let seedSearch = "";

  // AFK Farms state
  let activeFarmId = "farm_cavern_168";

  function copyText(text, okMsg) {
    const val = String(text || "");
    const done = () => {
      if (window.App && window.App.toast) window.App.toast(okMsg || `Скопировано: ${val}`);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(val).then(done).catch(() => {
        fallbackCopy(val);
        done();
      });
    } else {
      fallbackCopy(val);
      done();
    }
  }

  function fallbackCopy(val) {
    try {
      const ta = document.createElement("textarea");
      ta.value = val;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    } catch (_) {}
  }

  function getOwned(name, alt = "") {
    if (!window.App || !window.App.getOwnedInfo) return null;
    const info = window.App.getOwnedInfo(name, alt);
    return info && info.count > 0 ? info : null;
  }

  function setAcademySection(sec) {
    activeSection = sec || "melee";
  }

  /* =========================================================
     1. CLASS ACADEMY (BUILDS -> TUTORIALS & SUBCLASSES)
     ========================================================= */
  function renderAcademy(mount) {
    if (!mount) return;
    const data = window.TERRARIA_CLASS_ACADEMY;
    if (!data) return;

    const navHtml = `
      <div class="acad-nav-bar">
        <div class="acad-class-pills">
          ${data.classes.map(c => `
            <button type="button" class="acad-pill ${activeSection === c.id ? "active" : ""}" style="--cls-color:${c.color}" data-acad-sec="${c.id}">
              <span class="acad-pill-ico">${window.Icons.titleSprite(c.spriteWiki, 22, true)}</span>
              <span>${esc(c.name)}</span>
            </button>
          `).join("")}
        </div>
        <div class="acad-special-pills">
          <button type="button" class="acad-pill special ${activeSection === "sheets" ? "active" : ""}" data-acad-sec="sheets">
            <span>📊 Профи-шпаргалки</span>
          </button>
          <button type="button" class="acad-pill special quiz-pill ${activeSection === "quiz" ? "active" : ""}" data-acad-sec="quiz">
            <span>🎯 Тест: какой класс мой?</span>
          </button>
        </div>
      </div>
    `;

    let bodyHtml = "";
    if (activeSection === "sheets") {
      bodyHtml = renderProSheetsHtml(data);
    } else if (activeSection === "quiz") {
      bodyHtml = renderQuizHtml(data);
    } else {
      const cls = data.classes.find(c => c.id === activeSection) || data.classes[0];
      bodyHtml = renderClassDetailHtml(cls, data.statLabels);
    }

    mount.innerHTML = `<div class="acad-root">${navHtml}${bodyHtml}</div>`;

    // Wire top nav
    mount.querySelectorAll("[data-acad-sec]").forEach(btn => {
      btn.addEventListener("click", () => {
        activeSection = btn.dataset.acadSec;
        renderAcademy(mount);
      });
    });

    // Wire class CTA -> jump to Builds
    const jumpBuildBtn = mount.querySelector("[data-jump-build-class]");
    if (jumpBuildBtn) {
      jumpBuildBtn.addEventListener("click", () => {
        const bc = jumpBuildBtn.dataset.jumpBuildClass;
        if (window.ViewsModule && window.ViewsModule.openBuildForClass) {
          window.ViewsModule.openBuildForClass(bc);
        }
      });
    }

    // Wire jump to Quiz from class hero
    const toQuizBtn = mount.querySelector("#btnAcadStartQuiz");
    if (toQuizBtn) {
      toQuizBtn.addEventListener("click", () => {
        activeSection = "quiz";
        quizStep = 0;
        quizAnswers = [];
        renderAcademy(mount);
      });
    }

    // Wire Ammo filter
    mount.querySelectorAll("[data-ammo-filter]").forEach(btn => {
      btn.addEventListener("click", () => {
        ammoFilter = btn.dataset.ammoFilter;
        renderAcademy(mount);
      });
    });

    // Wire Quiz actions
    mount.querySelectorAll("[data-quiz-opt]").forEach(btn => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.dataset.quizOpt, 10);
        quizAnswers[quizStep] = idx;
        quizStep = Math.min(data.quiz.questions.length, quizStep + 1);
        renderAcademy(mount);
      });
    });
    const qBack = mount.querySelector("#btnQuizBack");
    if (qBack) {
      qBack.addEventListener("click", () => {
        quizStep = Math.max(0, quizStep - 1);
        renderAcademy(mount);
      });
    }
    const qRestart = mount.querySelector("#btnQuizRestart");
    if (qRestart) {
      qRestart.addEventListener("click", () => {
        quizStep = 0;
        quizAnswers = [];
        renderAcademy(mount);
      });
    }
    const qReadGuide = mount.querySelector("[data-quiz-open-class]");
    if (qReadGuide) {
      qReadGuide.addEventListener("click", () => {
        activeSection = qReadGuide.dataset.quizOpenClass;
        renderAcademy(mount);
      });
    }
  }

  function renderClassDetailHtml(cls, statLabels) {
    return `
      <!-- Hero Banner -->
      <section class="glass-card acad-hero" style="--cls-color:${cls.color}">
        <div class="acad-hero-left">
          <div class="acad-hero-sprite">${window.Icons.titleSprite(cls.spriteWiki, 46, false)}</div>
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <h3 class="acad-hero-title">${esc(cls.name)}</h3>
              <span class="tag" style="border-color:${cls.color}66;color:#fff;background:${cls.color}22;">${esc(cls.difficultyBadge)}</span>
            </div>
            <p class="acad-hero-sub">${esc(cls.tagline)}</p>
            <div class="acad-reforge-row">
              <span class="tag tag-gold">Оружие: ${esc(cls.reforgeMain)}</span>
              <span class="tag">Аксессуары: ${esc(cls.reforgeAcc)}</span>
            </div>
          </div>
        </div>
        <div class="acad-hero-actions">
          <button type="button" class="btn btn-primary" data-jump-build-class="${esc(cls.buildClassId)}">
            ${window.Icons.svg("shieldSword")} Сборка под мой этап
          </button>
          <button type="button" class="btn btn-sm" id="btnAcadStartQuiz">🎯 Подобрать квизом</button>
        </div>
      </section>

      <!-- Profile Stats + Who For / Rotation -->
      <div class="acad-overview-grid">
        <div class="card acad-stats-card" style="--cls-color:${cls.color}">
          <div class="acad-sec-title">Профиль класса (1.4.5+)</div>
          <div class="acad-stat-list">
            ${statLabels.map(st => {
              const val = cls.stats[st.key] || 5;
              const pct = val * 10;
              return `
                <div class="acad-stat-row">
                  <div class="acad-stat-head">
                    <span>${esc(st.label)}</span>
                    <strong class="num" style="color:${val >= 9 ? cls.color : "#fff"};">${val} / 10</strong>
                  </div>
                  <div class="acad-stat-track">
                    <div class="acad-stat-fill" style="width:${pct}%;background:linear-gradient(90deg, ${cls.color}88, ${cls.color});"></div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </div>

        <div class="card acad-who-card">
          <div class="acad-sec-title">Кому подойдёт «${esc(cls.name)}»</div>
          <ul class="acad-bullet-list">
            ${cls.whoFor.map(line => `<li>${esc(line)}</li>`).join("")}
          </ul>
          <div class="acad-sec-title" style="margin-top:14px;">Боевой цикл и главные привычки</div>
          <ol class="acad-step-list">
            ${cls.rotation.map(step => `<li>${esc(step)}</li>`).join("")}
          </ol>
        </div>
      </div>

      <!-- Diverse Subclasses -->
      <div class="acad-block-head">
        <h4>Разнообразные подклассы и стили игры (${cls.subclasses.length})</h4>
        <span>Клик по любому предмету открывает Terraria Wiki • зелёная галочка = уже есть в твоём .plr</span>
      </div>
      <div class="acad-subclasses-grid">
        ${cls.subclasses.map(sub => `
          <article class="glass-card acad-sub-card" style="--cls-color:${cls.color}">
            <div class="acad-sub-head">
              <div class="sprite-slot">${window.Icons.titleSprite(sub.iconWiki, 32, false)}</div>
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                  <strong class="acad-sub-name">${esc(sub.name)}</strong>
                  <span class="tag" style="font-size:10.5px;border-color:${cls.color}55;background:${cls.color}1c;color:#fff;">${esc(sub.badge)}</span>
                </div>
                <div class="acad-sub-reforge">Перековка: ${esc(sub.reforge)}</div>
              </div>
            </div>

            <p class="acad-sub-desc">${esc(sub.style)}</p>

            <div class="acad-prog-label">Путь ключевого оружия по этапам:</div>
            <div class="acad-prog-chain">
              ${sub.progression.map((step, i) => {
                const own = getOwned(step.wiki, step.item);
                return `
                  ${i > 0 ? `<span class="acad-prog-arrow">→</span>` : ""}
                  <button type="button" class="acad-item-chip ${own ? "is-owned" : ""}" data-open-wiki="${esc(step.wiki)}" title="${esc(step.stage + ": " + step.item)}${own ? " (Есть у тебя!)" : ""}">
                    <span class="acad-chip-ico">${window.Icons.titleSprite(step.wiki, 20, true)}</span>
                    <span class="acad-chip-txt">
                      <small>${esc(step.stage)}</small>
                      <strong>${esc(step.item)}</strong>
                    </span>
                    ${own ? `<span class="acad-own-dot">✓</span>` : ""}
                  </button>
                `;
              }).join("")}
            </div>

            <div class="acad-prog-label" style="margin-top:10px;">Ключевые аксессуары / связки:</div>
            <div class="acad-acc-row">
              ${sub.keyAccs.map(acc => {
                const own = getOwned(acc);
                return `
                  <button type="button" class="acad-mini-chip ${own ? "is-owned" : ""}" data-open-wiki="${esc(acc)}">
                    ${window.Icons.titleSprite(acc, 16, true)}
                    <span>${esc(acc)}</span>
                    ${own ? `<span class="acad-own-dot">✓</span>` : ""}
                  </button>
                `;
              }).join("")}
            </div>

            <div class="acad-sub-why">
              <div><strong>Почему это сильно:</strong> ${esc(sub.whyStrong)}</div>
              <div class="acad-sub-tip"><strong>Профи-фишка:</strong> ${esc(sub.proTip)}</div>
            </div>
          </article>
        `).join("")}
      </div>

      <!-- Top-5 Beginner Mistakes -->
      <div class="acad-block-head" style="margin-top:18px;">
        <h4>Топ-5 ошибок новичков на классе «${esc(cls.name)}»</h4>
        <span>Избегай этих ловушек — сэкономишь часы фарма и десятки смертей на боссах</span>
      </div>
      <div class="acad-mistakes-grid">
        ${cls.mistakes.map((m, idx) => `
          <div class="card acad-mistake-card">
            <div class="acad-mistake-head">
              <span class="acad-mistake-num num">${idx + 1}</span>
              <strong class="acad-mistake-title">${esc(m.title)}</strong>
            </div>
            <div class="acad-mistake-fix">${esc(m.fix)}</div>
          </div>
        `).join("")}
      </div>
    `;
  }

  function renderProSheetsHtml(data) {
    const sh = data.proSheets;
    const ammoRows = sh.ammoMatrix.filter(r => ammoFilter === "all" || r.type === ammoFilter);

    return `
      <!-- 1. Ammo Matrix -->
      <section class="card" style="margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
          <div>
            <h4 style="margin:0;color:#fff;font-size:17px;">🎯 Матрица боеприпасов (Пули и Стрелы)</h4>
            <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">Половина урона Стрелка зависит от выбора патронов под конкретного босса</div>
          </div>
          <div class="chip-row" style="margin:0;">
            <button type="button" class="chip ${ammoFilter === "all" ? "active" : ""}" data-ammo-filter="all">Все (${sh.ammoMatrix.length})</button>
            <button type="button" class="chip ${ammoFilter === "bullet" ? "active" : ""}" data-ammo-filter="bullet">Пули</button>
            <button type="button" class="chip ${ammoFilter === "arrow" ? "active" : ""}" data-ammo-filter="arrow">Стрелы</button>
          </div>
        </div>
        <div class="acad-table-wrap">
          <table class="acad-table">
            <thead>
              <tr>
                <th>Боеприпас</th>
                <th>Урон</th>
                <th>Этап</th>
                <th>Главная механика</th>
                <th>Против кого заряжать</th>
              </tr>
            </thead>
            <tbody>
              ${ammoRows.map(r => {
                const own = getOwned(r.wiki, r.name);
                return `
                  <tr class="${own ? "is-owned-row" : ""}">
                    <td>
                      <button type="button" class="acad-tbl-item" data-open-wiki="${esc(r.wiki)}">
                        <span class="item-mini-slot" style="width:28px;height:28px;">${window.Icons.titleSprite(r.wiki, 22, true)}</span>
                        <span>
                          <strong>${esc(r.name)}</strong>
                          ${own ? `<span class="tag tag-accent num" style="margin-left:5px;font-size:10px;padding:1px 6px;">x${own.count}</span>` : ""}
                        </span>
                      </button>
                    </td>
                    <td class="num" style="font-weight:700;color:var(--gold);">${r.dmg}</td>
                    <td><span class="tag">${esc(r.stage)}</span></td>
                    <td style="color:#fff;">${esc(r.feature)}</td>
                    <td style="color:var(--text-dim);">${esc(r.bestVs)}</td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      </section>

      <!-- 2. Whip Stacking Chains -->
      <section class="card" style="margin-bottom:16px;">
        <div style="margin-bottom:12px;">
          <h4 style="margin:0;color:#fff;font-size:17px;">⚡ Комбо-цепочки хлыстов (Whip-Stacking по этапам)</h4>
          <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">Как чередовать 2–3 хлыста, чтобы складывать баффы скорости атаки (+60%) и метки крита миньонов</div>
        </div>
        <div class="acad-whip-grid">
          ${sh.whipChains.map(ch => `
            <div class="glass-card acad-whip-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
                <strong style="color:#fff;font-size:14.5px;">${esc(ch.stage)}</strong>
                <span class="tag tag-blue">${esc(ch.badge)}</span>
              </div>
              <div class="acad-whip-pills">
                ${ch.whips.map((w, i) => `
                  ${i > 0 ? `<span class="acad-prog-arrow">+</span>` : ""}
                  <button type="button" class="acad-item-chip ${getOwned(w.wiki) ? "is-owned" : ""}" data-open-wiki="${esc(w.wiki)}">
                    <span class="acad-chip-ico">${window.Icons.titleSprite(w.wiki, 20, true)}</span>
                    <span class="acad-chip-txt">
                      <strong>${esc(w.name)}</strong>
                      <small>${esc(w.bonus)}</small>
                    </span>
                  </button>
                `).join("")}
              </div>
              <div style="font-size:12px;color:var(--text-dim);margin-top:8px;">
                <strong style="color:#fff;">Миньоны:</strong> ${esc(ch.minions)}
              </div>
              <div style="font-size:12px;color:var(--text);margin-top:5px;line-height:1.45;">
                <strong style="color:var(--accent);">Ротация:</strong> ${esc(ch.howToCycle)}
              </div>
              <div class="acad-whip-res">${esc(ch.result)}</div>
            </div>
          `).join("")}
        </div>
      </section>

      <!-- 3. Mana Sickness & I-frames -->
      <div class="acad-mechanics-grid">
        ${sh.manaAndIframes.map(card => `
          <div class="card acad-mech-card" style="border-top:2px solid ${card.color}88;">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
              <div class="sprite-slot sm">${window.Icons.titleSprite(card.iconWiki, 24, true)}</div>
              <strong style="color:#fff;font-size:14.5px;">${esc(card.title)}</strong>
            </div>
            <ul class="acad-bullet-list">
              ${card.points.map(p => `<li>${esc(p)}</li>`).join("")}
            </ul>
          </div>
        `).join("")}
      </div>
    `;
  }

  function computeQuizResult(data) {
    const classScores = { melee: 0, ranger: 0, mage: 0, summoner: 0, hybrid: 0 };
    const subScores = {};
    data.quiz.questions.forEach((q, qi) => {
      const pickIdx = quizAnswers[qi];
      const opt = q.options[pickIdx];
      if (!opt) return;
      for (const [k, v] of Object.entries(opt.classes || {})) {
        classScores[k] = (classScores[k] || 0) + v;
      }
      for (const [k, v] of Object.entries(opt.subs || {})) {
        subScores[k] = (subScores[k] || 0) + v;
      }
    });

    const rankedClasses = data.classes
      .map(c => ({ cls: c, score: classScores[c.id] || 0 }))
      .sort((a, b) => b.score - a.score);

    const bestCls = rankedClasses[0].cls;
    let bestSub = bestCls.subclasses[0];
    let bestSubScore = -1;
    // Prefer best subclass inside winning class, or top overall if hybrid won
    for (const s of bestCls.subclasses) {
      const sc = subScores[s.id] || 0;
      if (sc > bestSubScore) { bestSubScore = sc; bestSub = s; }
    }
    const maxScore = Math.max(1, rankedClasses[0].score);
    return { bestCls, bestSub, rankedClasses, maxScore };
  }

  function renderQuizHtml(data) {
    const qs = data.quiz.questions;
    if (quizStep >= qs.length) {
      const res = computeQuizResult(data);
      const { bestCls, bestSub, rankedClasses, maxScore } = res;
      return `
        <section class="glass-card acad-quiz-result" style="--cls-color:${bestCls.color}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
            <span class="tag tag-accent">Результат теста готов!</span>
            <button type="button" class="btn btn-sm" id="btnQuizRestart">🔄 Пройти ещё раз</button>
          </div>

          <div class="acad-quiz-winner">
            <div class="acad-hero-sprite lg">${window.Icons.titleSprite(bestSub.iconWiki || bestCls.spriteWiki, 52, false)}</div>
            <div style="min-width:0;flex:1;">
              <div style="font-size:12px;color:var(--text-dim);text-transform:uppercase;letter-spacing:.7px;">Идеальный выбор для тебя</div>
              <h3 style="margin:3px 0 4px;font-size:24px;color:#fff;">${esc(bestCls.name)} — <span style="color:${bestCls.color};">${esc(bestSub.name)}</span></h3>
              <p style="margin:0;font-size:13.5px;color:var(--text);line-height:1.45;">${esc(bestSub.style)}</p>
              <div style="margin-top:8px;font-size:12.5px;color:var(--accent);"><strong>Почему зайдёт:</strong> ${esc(bestSub.whyStrong)}</div>
            </div>
          </div>

          <div style="margin:16px 0;">
            <div class="acad-prog-label">Твой маршрут оружия:</div>
            <div class="acad-prog-chain">
              ${bestSub.progression.map((step, i) => `
                ${i > 0 ? `<span class="acad-prog-arrow">→</span>` : ""}
                <button type="button" class="acad-item-chip" data-open-wiki="${esc(step.wiki)}">
                  <span class="acad-chip-ico">${window.Icons.titleSprite(step.wiki, 20, true)}</span>
                  <span class="acad-chip-txt"><small>${esc(step.stage)}</small><strong>${esc(step.item)}</strong></span>
                </button>
              `).join("")}
            </div>
          </div>

          <div style="display:flex;gap:10px;flex-wrap:wrap;margin:16px 0;">
            <button type="button" class="btn btn-primary" data-jump-build-class="${esc(bestCls.buildClassId)}">
              ${window.Icons.svg("shieldSword")} Открыть сборку «${esc(bestCls.name)}» под мой этап мира
            </button>
            <button type="button" class="btn" data-quiz-open-class="${esc(bestCls.id)}">
              📖 Изучить полный гайд «${esc(bestCls.name)}»
            </button>
          </div>

          <div class="acad-quiz-bars">
            <div style="font-size:12px;color:var(--text-dim);margin-bottom:8px;">Совместимость со всеми классами:</div>
            ${rankedClasses.map(rc => {
              const pct = Math.max(12, Math.round((rc.score / maxScore) * 100));
              return `
                <div class="acad-stat-row" style="margin-bottom:6px;">
                  <div class="acad-stat-head">
                    <span>${esc(rc.cls.name)}</span>
                    <strong class="num">${pct}%</strong>
                  </div>
                  <div class="acad-stat-track">
                    <div class="acad-stat-fill" style="width:${pct}%;background:${rc.cls.color};"></div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </section>
      `;
    }

    const q = qs[quizStep];
    const pct = Math.round(((quizStep) / qs.length) * 100);
    return `
      <section class="glass-card acad-quiz-card">
        <div class="acad-quiz-top">
          <div>
            <span class="tag tag-blue num">Вопрос ${quizStep + 1} из ${qs.length}</span>
            <h3 style="margin:8px 0 3px;font-size:20px;color:#fff;">${esc(q.title)}</h3>
            <div style="font-size:13px;color:var(--text-dim);">${esc(q.subtitle)}</div>
          </div>
          ${quizStep > 0 ? `<button type="button" class="btn btn-sm" id="btnQuizBack">← Назад</button>` : ""}
        </div>

        <div class="progress-bar" style="height:6px;margin:12px 0 16px;">
          <div class="progress-fill" style="width:${pct}%"></div>
        </div>

        <div class="acad-quiz-opts">
          ${q.options.map((opt, idx) => `
            <button type="button" class="acad-quiz-opt ${quizAnswers[quizStep] === idx ? "selected" : ""}" data-quiz-opt="${idx}">
              <span class="acad-quiz-ico">${opt.icon}</span>
              <span class="acad-quiz-txt">${esc(opt.label)}</span>
              <span class="acad-quiz-arr">→</span>
            </button>
          `).join("")}
        </div>
      </section>
    `;
  }

  /* =========================================================
     2. WINGS, HOOKS & MOUNTS SORTABLE REFERENCE (GUIDES)
     ========================================================= */
  function renderMobility(mount) {
    if (!mount) return;
    const mob = window.TERRARIA_CLASS_ACADEMY && window.TERRARIA_CLASS_ACADEMY.mobility;
    if (!mob) return;
    const q = mobSearch.trim().toLowerCase();

    const toggleSort = (key) => {
      if (mobSortKey === key) mobSortDir = -mobSortDir;
      else { mobSortKey = key; mobSortDir = -1; }
      renderMobility(mount);
    };

    const sortArrow = (key) => mobSortKey === key ? (mobSortDir < 0 ? " ↓" : " ↑") : "";

    let tableHtml = "";
    if (mobSubTab === "wings") {
      const validKeys = ["stageOrder", "flightTime", "height", "horizSpeed"];
      if (!validKeys.includes(mobSortKey)) { mobSortKey = "height"; mobSortDir = -1; }
      const rows = mob.wings
        .map(w => ({ ...w, own: getOwned(w.wiki, w.en) }))
        .filter(w => (!mobOnlyOwned || !!w.own) && (!q || w.name.toLowerCase().includes(q) || w.stage.toLowerCase().includes(q) || w.obtain.toLowerCase().includes(q)))
        .sort((a, b) => (a[mobSortKey] - b[mobSortKey]) * mobSortDir);

      tableHtml = `
        <div class="acad-table-wrap">
          <table class="acad-table">
            <thead>
              <tr>
                <th>Крылья</th>
                <th><button type="button" class="acad-sort-btn" data-mob-sort="stageOrder">Этап${sortArrow("stageOrder")}</button></th>
                <th><button type="button" class="acad-sort-btn" data-mob-sort="flightTime">Полёт (сек)${sortArrow("flightTime")}</button></th>
                <th><button type="button" class="acad-sort-btn" data-mob-sort="height">Высота (блоки)${sortArrow("height")}</button></th>
                <th><button type="button" class="acad-sort-btn" data-mob-sort="horizSpeed">Скорость (миль/ч)${sortArrow("horizSpeed")}</button></th>
                <th>Парение</th>
                <th>Особенность и получение</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length ? rows.map(w => `
                <tr class="${w.own ? "is-owned-row" : ""}">
                  <td>
                    <button type="button" class="acad-tbl-item" data-open-wiki="${esc(w.wiki)}">
                      <span class="item-mini-slot" style="width:30px;height:30px;">${window.Icons.titleSprite(w.wiki, 24, true)}</span>
                      <span>
                        <strong>${esc(w.name)}</strong>
                        ${w.own ? `<span class="tag tag-accent" style="margin-left:5px;font-size:10px;padding:1px 6px;">У тебя ✓</span>` : ""}
                      </span>
                    </button>
                  </td>
                  <td><span class="tag">${esc(w.stage)}</span></td>
                  <td class="num" style="font-weight:700;">${w.flightTime.toFixed(2)}с</td>
                  <td>
                    <div class="mob-bar-cell">
                      <strong class="num" style="color:var(--accent);min-width:34px;">${w.height}</strong>
                      <div class="mob-mini-track"><div class="mob-mini-fill" style="width:${Math.min(100, Math.round((w.height / 167) * 100))}%"></div></div>
                    </div>
                  </td>
                  <td>
                    <div class="mob-bar-cell">
                      <strong class="num" style="color:#60a5fa;min-width:26px;">${w.horizSpeed}</strong>
                      <div class="mob-mini-track"><div class="mob-mini-fill blue" style="width:${Math.min(100, Math.round((w.horizSpeed / 66) * 100))}%"></div></div>
                    </div>
                  </td>
                  <td>${w.hover !== "Нет" ? `<span class="tag tag-gold">${esc(w.hover)}</span>` : `<span style="color:var(--text-muted);">—</span>`}</td>
                  <td style="font-size:12px;">
                    <div style="color:#fff;">${esc(w.special)}</div>
                    <div style="color:var(--text-dim);margin-top:2px;">${esc(w.obtain)}</div>
                  </td>
                </tr>
              `).join("") : `<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--text-dim);">Ничего не найдено</td></tr>`}
            </tbody>
          </table>
        </div>
      `;
    } else if (mobSubTab === "hooks") {
      const validKeys = ["reach", "chains", "simultaneous"];
      if (!validKeys.includes(mobSortKey)) { mobSortKey = "reach"; mobSortDir = -1; }
      const rows = mob.hooks
        .map(h => ({ ...h, own: getOwned(h.wiki, h.name) }))
        .filter(h => (!mobOnlyOwned || !!h.own) && (!q || h.name.toLowerCase().includes(q) || h.stage.toLowerCase().includes(q) || h.special.toLowerCase().includes(q)))
        .sort((a, b) => (a[mobSortKey] - b[mobSortKey]) * mobSortDir);

      tableHtml = `
        <div class="acad-table-wrap">
          <table class="acad-table">
            <thead>
              <tr>
                <th>Крюк-кошка</th>
                <th>Этап</th>
                <th><button type="button" class="acad-sort-btn" data-mob-sort="reach">Дальность (бл.)${sortArrow("reach")}</button></th>
                <th><button type="button" class="acad-sort-btn" data-mob-sort="chains">Цепей${sortArrow("chains")}</button></th>
                <th><button type="button" class="acad-sort-btn" data-mob-sort="simultaneous">Одновременно${sortArrow("simultaneous")}</button></th>
                <th>Особенность и получение</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length ? rows.map(h => `
                <tr class="${h.own ? "is-owned-row" : ""}">
                  <td>
                    <button type="button" class="acad-tbl-item" data-open-wiki="${esc(h.wiki)}">
                      <span class="item-mini-slot" style="width:30px;height:30px;">${window.Icons.titleSprite(h.wiki, 24, true)}</span>
                      <span>
                        <strong>${esc(h.name)}</strong>
                        ${h.own ? `<span class="tag tag-accent" style="margin-left:5px;font-size:10px;padding:1px 6px;">У тебя ✓</span>` : ""}
                      </span>
                    </button>
                  </td>
                  <td><span class="tag">${esc(h.stage)}</span></td>
                  <td>
                    <div class="mob-bar-cell">
                      <strong class="num" style="color:var(--accent);min-width:34px;">${h.reach}</strong>
                      <div class="mob-mini-track"><div class="mob-mini-fill" style="width:${Math.min(100, Math.round((h.reach / 35) * 100))}%"></div></div>
                    </div>
                  </td>
                  <td class="num" style="font-weight:700;">${h.chains}</td>
                  <td class="num" style="font-weight:700;">${h.simultaneous}</td>
                  <td style="font-size:12px;">
                    <div style="color:#fff;">${esc(h.special)}</div>
                    <div style="color:var(--text-dim);margin-top:2px;">${esc(h.obtain)}</div>
                  </td>
                </tr>
              `).join("") : `<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--text-dim);">Ничего не найдено</td></tr>`}
            </tbody>
          </table>
        </div>
      `;
    } else {
      const rows = mob.mounts
        .map(m => ({ ...m, own: getOwned(m.wiki, m.name) }))
        .filter(m => (!mobOnlyOwned || !!m.own) && (!q || m.name.toLowerCase().includes(q) || m.stage.toLowerCase().includes(q) || m.special.toLowerCase().includes(q)))
        .sort((a, b) => (a.maxSpeed - b.maxSpeed) * mobSortDir);

      tableHtml = `
        <div class="acad-table-wrap">
          <table class="acad-table">
            <thead>
              <tr>
                <th>Маунт / Транспорт</th>
                <th>Этап</th>
                <th><button type="button" class="acad-sort-btn" data-mob-sort="maxSpeed">Макс. скорость (миль/ч)${sortArrow("maxSpeed")}</button></th>
                <th>Полёт / Прыжок</th>
                <th>Фишка и получение</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length ? rows.map(m => `
                <tr class="${m.own ? "is-owned-row" : ""}">
                  <td>
                    <button type="button" class="acad-tbl-item" data-open-wiki="${esc(m.wiki)}">
                      <span class="item-mini-slot" style="width:30px;height:30px;">${window.Icons.titleSprite(m.wiki, 24, true)}</span>
                      <span>
                        <strong>${esc(m.name)}</strong>
                        ${m.own ? `<span class="tag tag-accent" style="margin-left:5px;font-size:10px;padding:1px 6px;">У тебя ✓</span>` : ""}
                      </span>
                    </button>
                  </td>
                  <td><span class="tag">${esc(m.stage)}</span></td>
                  <td>
                    <div class="mob-bar-cell">
                      <strong class="num" style="color:var(--gold);min-width:28px;">${m.maxSpeed}</strong>
                      <div class="mob-mini-track"><div class="mob-mini-fill gold" style="width:${Math.min(100, Math.round((m.maxSpeed / 82) * 100))}%"></div></div>
                    </div>
                  </td>
                  <td><span class="tag tag-blue">${esc(m.flight)}</span></td>
                  <td style="font-size:12px;">
                    <div style="color:#fff;">${esc(m.special)}</div>
                    <div style="color:var(--text-dim);margin-top:2px;">${esc(m.obtain)}</div>
                  </td>
                </tr>
              `).join("") : `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--text-dim);">Ничего не найдено</td></tr>`}
            </tbody>
          </table>
        </div>
      `;
    }

    mount.innerHTML = `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
          <div>
            <h4 style="margin:0;color:#fff;font-size:17px;">🪽 Сравнение Крыльев, Крюков и Маунтов (1.4.5+)</h4>
            <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">Кликай по заголовкам столбцов для сортировки • предметы из твоего <code>.plr</code> подсвечены зелёным</div>
          </div>
          <div class="chip-row" style="margin:0;">
            <button type="button" class="chip ${mobSubTab === "wings" ? "active" : ""}" data-mob-tab="wings">🪽 Крылья (${mob.wings.length})</button>
            <button type="button" class="chip ${mobSubTab === "hooks" ? "active" : ""}" data-mob-tab="hooks">🪝 Крюки (${mob.hooks.length})</button>
            <button type="button" class="chip ${mobSubTab === "mounts" ? "active" : ""}" data-mob-tab="mounts">🦄 Маунты (${mob.mounts.length})</button>
          </div>
        </div>

        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px;">
          <input id="mobSearchInp" class="form-input" style="max-width:340px;" placeholder="Поиск по названию, этапу или дропу..." value="${esc(mobSearch)}" />
          <button type="button" class="chip ${mobOnlyOwned ? "active" : ""}" id="btnMobOnlyOwned" style="margin:0;">✓ Только мои (.plr)</button>
        </div>

        ${tableHtml}

        <div class="tip-box" style="margin-top:12px;">
          <strong>Совет 1.4.5 по полёту:</strong> Парящие знаки отличия (Soaring Insignia с Императрицы Света на Эксперте+) дают <strong>бесконечный полёт</strong> ЛЮБЫМ крыльям — тогда важнее всего становится не время полёта, а <strong>горизонтальная скорость / ховер</strong> (Крылья Бетси, Вихревой ускоритель, Небесная доска)!
        </div>
      </div>
    `;

    mount.querySelectorAll("[data-mob-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        mobSubTab = btn.dataset.mobTab;
        mobSortKey = mobSubTab === "wings" ? "height" : (mobSubTab === "hooks" ? "reach" : "maxSpeed");
        mobSortDir = -1;
        renderMobility(mount);
      });
    });
    mount.querySelectorAll("[data-mob-sort]").forEach(btn => {
      btn.addEventListener("click", () => toggleSort(btn.dataset.mobSort));
    });
    const ownedBtn = mount.querySelector("#btnMobOnlyOwned");
    if (ownedBtn) {
      ownedBtn.addEventListener("click", () => { mobOnlyOwned = !mobOnlyOwned; renderMobility(mount); });
    }
    const sInp = mount.querySelector("#mobSearchInp");
    if (sInp) {
      sInp.addEventListener("input", () => {
        mobSearch = sInp.value;
        const pos = sInp.selectionStart;
        renderMobility(mount);
        const nxt = document.getElementById("mobSearchInp");
        if (nxt) { nxt.focus(); nxt.setSelectionRange(pos, pos); }
      });
    }
  }

  /* =========================================================
     3. SECRET SEEDS 1.4.5 DIRECTORY (GUIDES)
     ========================================================= */
  function renderSecretSeeds(mount) {
    if (!mount) return;
    const seeds = (window.TERRARIA_CLASS_ACADEMY && window.TERRARIA_CLASS_ACADEMY.secretSeeds) || [];
    const q = seedSearch.trim().toLowerCase();
    const list = seeds.filter(s =>
      !q ||
      s.name.toLowerCase().includes(q) ||
      s.code.toLowerCase().includes(q) ||
      s.summary.toLowerCase().includes(q) ||
      s.badge.toLowerCase().includes(q)
    );

    mount.innerHTML = `
      <div class="card" style="margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div>
            <h4 style="margin:0;color:#fff;font-size:17px;">🌱 Секретные сиды Terraria 1.4.5 (Secret World Seeds)</h4>
            <div style="font-size:12px;color:var(--text-dim);margin-top:2px;">Введи код в поле «Зерно мира» при создании нового мира (в 1.4.5 сиды также можно комбинировать в меню!)</div>
          </div>
          <input id="seedSearchInp" class="form-input" style="max-width:290px;" placeholder="Поиск сида (например: Zenith, Skyblock)..." value="${esc(seedSearch)}" />
        </div>
      </div>

      <div class="acad-seeds-grid">
        ${list.map(s => `
          <article class="glass-card acad-seed-card" style="--seed-color:${s.color}">
            <div class="acad-seed-head">
              <div style="display:flex;align-items:center;gap:11px;min-width:0;">
                <div class="sprite-slot">${window.Icons.titleSprite(s.iconWiki, 30, true)}</div>
                <div style="min-width:0;">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <strong style="color:#fff;font-size:15.5px;">${esc(s.name)}</strong>
                    <span class="tag" style="font-size:10.5px;border-color:${s.color}66;background:${s.color}22;color:#fff;">${esc(s.badge)}</span>
                  </div>
                  <div style="font-size:11.5px;color:var(--text-dim);margin-top:2px;">Сложность: ${esc(s.difficulty)}</div>
                </div>
              </div>
            </div>

            <div class="acad-seed-code-bar">
              <div>
                <span style="font-size:10.5px;color:var(--text-muted);text-transform:uppercase;">Код сида</span>
                <div class="acad-seed-code">${esc(s.code)}</div>
              </div>
              <button type="button" class="btn btn-sm btn-primary" data-copy-seed="${esc(s.code)}" data-seed-name="${esc(s.name)}">
                📋 Скопировать сид
              </button>
            </div>

            <p style="margin:0;font-size:13px;color:var(--text);line-height:1.45;">${esc(s.summary)}</p>

            <div>
              <div class="acad-prog-label">Главные изменения мира:</div>
              <ul class="acad-bullet-list compact">
                ${s.changes.map(ch => `<li>${esc(ch)}</li>`).join("")}
              </ul>
            </div>

            <div>
              <div class="acad-prog-label">Эксклюзивы и фишки:</div>
              <div class="acad-seed-excls">
                ${s.exclusives.map(ex => `<span class="tag tag-gold" style="font-size:11px;white-space:normal;line-height:1.3;">${esc(ex)}</span>`).join("")}
              </div>
            </div>

            <div class="acad-sub-tip" style="margin-top:auto;">
              <strong>Совет:</strong> ${esc(s.tips)}
            </div>
          </article>
        `).join("")}
      </div>
    `;

    mount.querySelectorAll("[data-copy-seed]").forEach(btn => {
      btn.addEventListener("click", () => {
        copyText(btn.dataset.copySeed, `Сид «${btn.dataset.seedName}» (${btn.dataset.copySeed}) скопирован!`);
      });
    });
    const sInp = mount.querySelector("#seedSearchInp");
    if (sInp) {
      sInp.addEventListener("input", () => {
        seedSearch = sInp.value;
        const pos = sInp.selectionStart;
        renderSecretSeeds(mount);
        const nxt = document.getElementById("seedSearchInp");
        if (nxt) { nxt.focus(); nxt.setSelectionRange(pos, pos); }
      });
    }
  }

  /* =========================================================
     4. 4 MAIN AFK FARMS GUIDE (GUIDES)
     ========================================================= */
  function renderAfkFarms(mount) {
    if (!mount) return;
    const farms = (window.TERRARIA_CLASS_ACADEMY && window.TERRARIA_CLASS_ACADEMY.afkFarms) || [];
    const cur = farms.find(f => f.id === activeFarmId) || farms[0];
    if (!cur) return;

    mount.innerHTML = `
      <div class="acad-farm-tabs">
        ${farms.map(f => `
          <button type="button" class="acad-pill ${f.id === cur.id ? "active" : ""}" style="--cls-color:${f.color}" data-farm-pick="${f.id}">
            <span class="acad-pill-ico">${window.Icons.titleSprite(f.iconWiki, 22, true)}</span>
            <span>${esc(f.name.split("(")[0].trim())}</span>
          </button>
        `).join("")}
      </div>

      <article class="glass-card acad-farm-card" style="--cls-color:${cur.color}">
        <div class="acad-farm-head">
          <div style="display:flex;align-items:center;gap:12px;min-width:0;">
            <div class="sprite-slot lg">${window.Icons.titleSprite(cur.iconWiki, 36, false)}</div>
            <div style="min-width:0;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <h3 style="margin:0;color:#fff;font-size:20px;">${esc(cur.name)}</h3>
                <span class="tag" style="border-color:${cur.color}66;background:${cur.color}22;color:#fff;">${esc(cur.badge)}</span>
              </div>
              <div style="font-size:12.5px;color:var(--text-dim);margin-top:3px;">Этап постройки: <strong style="color:#fff;">${esc(cur.stage)}</strong></div>
            </div>
          </div>
        </div>

        <div class="acad-farm-specs">
          <div class="acad-farm-spec-box">
            <span class="acad-spec-lbl">Точные размеры</span>
            <strong>${esc(cur.dims)}</strong>
          </div>
          <div class="acad-farm-spec-box">
            <span class="acad-spec-lbl">Доход / Результат</span>
            <strong style="color:var(--accent);">${esc(cur.yield)}</strong>
          </div>
        </div>

        <div class="pro-arena-svg-box" style="margin:12px 0;">
          ${cur.svgBlueprint}
        </div>

        <div class="tip-box" style="margin-bottom:14px;">
          <strong>Почему именно такая конструкция:</strong> ${esc(cur.whyDims)}
        </div>

        <div class="acad-overview-grid">
          <div class="card" style="margin:0;">
            <div class="acad-sec-title">Пошаговая постройка</div>
            <ol class="acad-step-list">
              ${cur.steps.map(st => `<li>${esc(st)}</li>`).join("")}
            </ol>
          </div>

          <div class="card" style="margin:0;">
            <div class="acad-sec-title">Что понадобится (клик → Вики)</div>
            <div class="acad-acc-row" style="margin-bottom:14px;">
              ${cur.materials.map(m => {
                const own = getOwned(m.wiki, m.name);
                return `
                  <button type="button" class="acad-mini-chip ${own ? "is-owned" : ""}" data-open-wiki="${esc(m.wiki)}">
                    ${window.Icons.titleSprite(m.wiki, 18, true)}
                    <span>${esc(m.name)}</span>
                    ${own ? `<span class="acad-own-dot">✓${own.count > 1 ? ` x${own.count}` : ""}</span>` : ""}
                  </button>
                `;
              }).join("")}
            </div>
            <div class="acad-sec-title">Важные нюансы 1.4.5</div>
            <ul class="acad-bullet-list">
              ${cur.pitfalls.map(p => `<li>${esc(p)}</li>`).join("")}
            </ul>
          </div>
        </div>
      </article>
    `;

    mount.querySelectorAll("[data-farm-pick]").forEach(btn => {
      btn.addEventListener("click", () => {
        activeFarmId = btn.dataset.farmPick;
        renderAfkFarms(mount);
      });
    });
  }

  return {
    setAcademySection,
    renderAcademy,
    renderMobility,
    renderSecretSeeds,
    renderAfkFarms
  };
})();
