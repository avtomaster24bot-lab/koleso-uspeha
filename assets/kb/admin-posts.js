/* Вкладка «📝 Посты»: управление постами канала @koleso_uspeha и переключатель режима
   «⚡ Одобрять автоматически / 🛡️ Публиковать с одобрения». Доступ — мастер-ключ админки
   (проверяется воркером koleso-notify, в коде сайта секретов нет).
   v24: сбор поста дня в 09:00, автопубликация в 10:00; v23: живой предпросмотр нового поста, медиа и аудио прямо в карточках, очередь «Ближайшие к публикации». */
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const API = ((window.KB_CONFIG && window.KB_CONFIG.notifyEndpoint) || "https://koleso-notify.avtomaster24bot.workers.dev/").replace(/\/$/, "");
  const ST = {
    pending: ["⏳ Ждёт решения", "#fff3cd"],
    scheduled: ["⏰ Запланирован", "#e0ecff"],
    waiting_reviewer: ["📨 Ждёт проверяющего", "#fff3cd"],
    redo_requested: ["🔄 Готовится новый вариант", "#eee"],
    published: ["✅ Опубликован", "#d9f2e3"],
    cancelled: ["❌ Отменён", "#f3dede"],
    superseded: ["🔁 Заменён новым вариантом", "#ece7f0"],
    created: ["… Создаётся", "#eee"],
    publishing: ["… Публикуется", "#eee"],
  };
  const QUEUE = ["pending", "scheduled", "waiting_reviewer", "redo_requested", "created", "publishing"];
  const APPROVAL = ["pending", "waiting_reviewer"];
  let drafts = [], filter = "queue", timer = null, mediaUrls = {}, audioUrls = {}, autoApprove = false, botReady = false, ghReady = false, loaded = false;
  let lastSig = "";
  let lastGenTopic = null, aiReady = false, ghText = "", undoStack = [], genBusy = false;
  const TOPICS_UI = [{"g":"strahi","title":"Синдром самозванца","kind":"Статья"},{"g":"samoocenka","title":"Внутренний критик и самосострадание","kind":"Статья"},{"g":"samoocenka","title":"Самоценность и самооценка: в чём разница","kind":"Статья"},{"g":"samoocenka","title":"Перфекционизм: друг или надзиратель","kind":"Статья"},{"g":"samoocenka","title":"Прокрастинация: не лень, а эмоции","kind":"Статья"},{"g":"samoocenka","title":"Проявленность: страх быть замеченным","kind":"Статья"},{"g":"strahi","title":"Мини-тренинг «Самозванец. Кто у руля?»","kind":"Мини-тренинг"},{"g":"strahi","title":"Тренинг «Самозванец! Страх разоблачения»","kind":"Тренинг"},{"g":"samoocenka","title":"Тренинг «Самооценка. Зачем тебе ценник?»","kind":"Тренинг"},{"g":"samoocenka","title":"Тренинг «Самоценность. Нужный, полезный, хороший, ценный сам для себя!»","kind":"Тренинг"},{"g":"samoocenka","title":"Тренинг «Перфекционизм — дружить, нельзя избавляться»","kind":"Тренинг"},{"g":"samoocenka","title":"Тренинг «Короли прокрастинации!»","kind":"Тренинг"},{"g":"proyavlennost","title":"Тренинг «Проявляйся легко»","kind":"Тренинг"},{"g":"proyavlennost","title":"Тренинг «Мой продукт крутой!»","kind":"Тренинг"},{"g":"proyavlennost","title":"Тренинг «Определение стоимости своей услуги»","kind":"Тренинг"},{"g":"proyavlennost","title":"Тренинг «Как озвучивать цену и брать деньги за свои услуги»","kind":"Тренинг"},{"g":"proyavlennost","title":"Модуль 4 «Мой продукт — моя гордость»","kind":"Модуль"},{"g":"samoocenka","title":"Модуль 5 «В ритме успеха: мастерство успевать важное без стресса»","kind":"Модуль"},{"g":"celi","title":"Программа «Колесо успеха»","kind":"Программа"},{"g":"dengi","title":"Денежные сценарии и финансовые установки","kind":"Статья"},{"g":"dengi","title":"Финансовый потолок","kind":"Статья"},{"g":"mozg","title":"Выученная беспомощность и её обратная сторона","kind":"Статья"},{"g":"dengi","title":"Как называть цену и не оправдываться","kind":"Статья"},{"g":"strahi","title":"Мини-тренинг «Финансовый страх. Денежная броня»","kind":"Мини-тренинг"},{"g":"dengi","title":"Тренинг «Я вижу деньги»","kind":"Тренинг"},{"g":"dengi","title":"Тренинг «Деньги из детства»","kind":"Тренинг"},{"g":"dengi","title":"Тренинг «Финансовый потолок: как прорваться к новым доходам»","kind":"Тренинг"},{"g":"dengi","title":"Тренинг «Моя богатая жизнь»","kind":"Тренинг"},{"g":"strahi","title":"Тренинг «Финансовый страх. Освобождение»","kind":"Тренинг"},{"g":"dengi","title":"Модуль 1 «Танго с деньгами!»","kind":"Модуль"},{"g":"strahi","title":"Страх успеха","kind":"Статья"},{"g":"strahi","title":"Базовый страх и базовое доверие","kind":"Статья"},{"g":"celi","title":"Зона комфорта и зона роста","kind":"Статья"},{"g":"strahi","title":"Мини-тренинг «Страх успеха. Кто жмёт на тормоза?»","kind":"Мини-тренинг"},{"g":"strahi","title":"Мини-тренинг «Базовый страх — скелет в шкафу успеха»","kind":"Мини-тренинг"},{"g":"strahi","title":"Тренинг «Страх успеха: побег от достижений»","kind":"Тренинг"},{"g":"strahi","title":"Тренинг «Базовый страх: из неизвестности в радость жизни»","kind":"Тренинг"},{"g":"strahi","title":"Модуль 2 «Сквозь страхи и сомнения!»","kind":"Модуль"},{"g":"kontrol","title":"Гиперконтроль","kind":"Статья"},{"g":"kontrol","title":"Гиперответственность: «тащу всё на себе»","kind":"Статья"},{"g":"kontrol","title":"Делегирование и лидерство: лидер, а не нянька","kind":"Статья"},{"g":"konflikty","title":"Треугольник Карпмана: Жертва, Спасатель, Преследователь","kind":"Статья"},{"g":"konflikty","title":"Конфликт как точка роста","kind":"Статья"},{"g":"konflikty","title":"Теория привязанности","kind":"Статья"},{"g":"konflikty","title":"Психологические защиты","kind":"Статья"},{"g":"konflikty","title":"Эмоциональный интеллект","kind":"Статья"},{"g":"kontrol","title":"Мини-тренинг «Зачем мне всё контролировать?»","kind":"Мини-тренинг"},{"g":"kontrol","title":"Мини-тренинг «Без меня никто не справится!»","kind":"Мини-тренинг"},{"g":"konflikty","title":"Мини-тренинг «Истоки конфликтов в команде (бизнес, партнёрство, семья)»","kind":"Мини-тренинг"},{"g":"konflikty","title":"Мини-тренинг «Как не терять связь в конфликтах (бизнес, партнёрство, семья)»","kind":"Мини-тренинг"},{"g":"strahi","title":"Личная диагностика 30 минут","kind":"Диагностика"},{"g":"kontrol","title":"Тренинг «Всё под контролем!»","kind":"Тренинг"},{"g":"kontrol","title":"Тренинг «Лидер, а не нянька!»","kind":"Тренинг"},{"g":"konflikty","title":"Тренинг «Не дай собой манипулировать! Вальс в треугольнике Карпмана»","kind":"Тренинг"},{"g":"konflikty","title":"Тренинг «Как конфликты превращаются в рост»","kind":"Тренинг"},{"g":"samoocenka","title":"Тренинг «Действуй как… Баланс мужского и женского»","kind":"Тренинг"},{"g":"kontrol","title":"Модуль 3 «Выход из замкнутого круга внутренних ограничений»","kind":"Модуль"},{"g":"samoocenka","title":"Индивидуальная сессия с Мариной","kind":"Индивидуально"},{"g":"celi","title":"От мечты к цели: как не бросить на полпути","kind":"Статья"},{"g":"mozg","title":"Детские сценарии: жизнь по чужой инструкции","kind":"Статья"},{"g":"mozg","title":"Когнитивные искажения","kind":"Статья"},{"g":"mozg","title":"Нейропластичность и привычки","kind":"Статья"},{"g":"samoocenka","title":"Выгорание","kind":"Статья"},{"g":"mozg","title":"Медитация и внимание","kind":"Статья"},{"g":"samoocenka","title":"Марафон «Самопринятие»","kind":"Марафон"},{"g":"celi","title":"Марафон «Движение к цели»","kind":"Марафон"},{"g":"celi","title":"Тренинг «Всё начинается с мечты!»","kind":"Тренинг"},{"g":"celi","title":"Тренинг «Проверка истинности цели»","kind":"Тренинг"},{"g":"celi","title":"Тренинг «Твой фундамент успешного старта к цели»","kind":"Тренинг"},{"g":"celi","title":"Тренинг «Конкретные шаги к цели»","kind":"Тренинг"},{"g":"celi","title":"Модуль 6 «Квантовый скачок от мечты к цели»","kind":"Модуль"},{"g":"samoocenka","title":"Закрытый клуб Марины Степановой","kind":"Клуб"},{"g":"igry","title":"Игра «Лила»: история и правила","kind":"Статья"},{"g":"igry","title":"72 клетки Лилы: планы, змеи и стрелы","kind":"Статья"},{"g":"igry","title":"Бизнес-Лила: зачем предпринимателю игра","kind":"Статья"},{"g":"igry","title":"Трансформационные игры","kind":"Статья"},{"g":"igry","title":"Метафорические ассоциативные карты (МАК)","kind":"Статья"},{"g":"igry","title":"Трансперсональная психология: коротко и честно","kind":"Статья"},{"g":"igry","title":"Игра «Лила» с Мариной","kind":"Игра"},{"g":"igry","title":"Психологам и коучам","kind":"Для специалистов"}];
  const GROUPS = [["samoocenka", "💛 Самооценка и самоценность"], ["strahi", "🌫 Страхи и тревога"], ["dengi", "💰 Деньги"], ["konflikty", "🤝 Отношения и конфликты"], ["kontrol", "🎛 Контроль и ответственность"], ["celi", "🎯 Цели и мечты"], ["mozg", "🧠 Мышление, привычки, медитация"], ["proyavlennost", "🌟 Проявленность и своё дело"], ["igry", "🎲 Игры «Лила», МАК, практики"]];
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const key = () => sessionStorage.getItem("ksj_m") || "";
  const msg = (t, bad) => { const m = $("#poMsg"); if (m) { m.textContent = t; m.style.color = bad ? "#a33" : "#2a7a4b"; } };

  async function api(path, body, raw) {
    const opt = { method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + key() } };
    if (body) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
    const r = await fetch(API + path, opt);
    if (r.status === 401) throw new Error("Мастер-ключ не подошёл для управления постами. Попробуйте войти мастер-ключом.");
    if (raw) { if (!r.ok) throw new Error("нет файла"); return r.blob(); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(j.error || ("Ошибка " + r.status));
    return j;
  }

  /* ---- 🔘 Кнопки под постом (inline URL-кнопки в @koleso_uspeha) ---- */
  const KB_SITE = "https://avtomaster24bot-lab.github.io/koleso-uspeha/";
  const KB_VK = "https://avtomaster24bot-lab.github.io/vnutrikod/";
  function kbPresets(brand) {
    const k = brand !== "vnutrikod";
    const site = k ? KB_SITE : KB_VK;
    return [
      { text: "💬 Записаться на консультацию", url: "https://t.me/MarinaNew" },
      { text: "🎓 Записаться на тренинг", url: site + "katalog/?format=trening" },
      { text: "🧭 Пройти тест / диагностику", url: site + "diagnostika/" },
      k ? { text: "📥 Полезные материалы / База знаний", url: KB_SITE + "baza.html" } : { text: "📥 Полезные материалы", url: KB_VK + "podarki/" },
    ];
  }
  function kbUrl(u) {
    let s = String(u || "").trim();
    if (!s) return "";
    if (/^@[A-Za-z0-9_]{4,32}$/.test(s)) return "https://t.me/" + s.slice(1);
    if (/^(t\.me|telegram\.me)\//i.test(s)) s = "https://" + s;
    if (!/^https?:\/\//i.test(s)) { if (/^[\w.-]+\.[a-z]{2,}([/:?#]|$)/i.test(s)) s = "https://" + s; else return ""; }
    try { const x = new URL(s); if (!/^https?:$/.test(x.protocol) || !x.hostname.includes(".")) return ""; return x.toString(); } catch { return ""; }
  }
  function kbNorm(raw) {
    const out = [];
    const push = (b, pair) => {
      if (Array.isArray(b)) { b.forEach((x) => push(x, b.length > 1)); return; }
      if (!b || typeof b !== "object") return;
      const fw = b.full_width;
      out.push({ text: String(b.text || "").slice(0, 64), url: String(b.url || ""), full_width: fw === undefined || fw === null ? !pair : !(fw === false || fw === "false") });
    };
    if (Array.isArray(raw)) raw.forEach((b) => push(b, false));
    return out.slice(0, 8);
  }
  function kbRows(list) {
    const rows = []; let pending = null;
    for (const b of list) {
      if (!String(b.text || "").trim()) continue;
      const cell = { text: b.text, url: b.url };
      if (b.full_width !== false) { if (pending) { rows.push([pending]); pending = null; } rows.push([cell]); }
      else if (pending) { rows.push([pending, cell]); pending = null; }
      else pending = cell;
    }
    if (pending) rows.push([pending]);
    return rows;
  }
  function kbPreviewHtml(list) {
    const rows = kbRows(list || []);
    if (!rows.length) return "";
    return '<div class="po-kb-prev" style="max-width:420px;margin-top:4px;display:flex;flex-direction:column;gap:4px">' + rows.map((r) =>
      '<div style="display:flex;gap:4px">' + r.map((c) =>
        '<div title="' + esc(c.url) + '" style="flex:1;background:rgba(60,90,60,.45);color:#fff;text-align:center;padding:9px 8px;border-radius:8px;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(c.text) + ' <span style="opacity:.8;font-size:11px">↗</span></div>'
      ).join("") + "</div>").join("") + "</div>";
  }
  function kbPillsHtml(list) {
    const bs = kbNorm(list);
    if (!bs.length) return '<div class="po-btnpills" style="margin-top:8px;font-size:13px;color:var(--muted)">🔘 Кнопок под постом нет</div>';
    return '<div class="po-btnpills" style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center"><span style="font-size:13px;font-weight:700">🔘 Кнопки под постом:</span>' +
      bs.map((b) => '<a href="' + esc(kbUrl(b.url) || "#") + '" target="_blank" rel="noopener" title="' + esc(b.url) + '" style="background:#e7f0fb;color:#1b4f9c;border:1px solid #bcd3f0;border-radius:999px;padding:3px 10px;font-size:13px;text-decoration:none">' + esc(b.text) + (b.full_width === false ? ' <small>(2 в ряд)</small>' : "") + "</a>").join("") + "</div>";
  }
  function kbBuilderHtml(list, brand, withSuggest) {
    const bs = kbNorm(list);
    return '<div class="po-btnbuilder" data-brand="' + esc(brand || "koleso") + '" style="margin-top:12px;padding:12px;border:1px solid #d8cdbf;border-radius:12px;background:#fffdfa">' +
      '<div style="font-weight:700;margin-bottom:4px">🔘 Кнопки под постом</div>' +
      '<div class="kb-small" style="margin-bottom:8px">Кнопки-ссылки под постом в @koleso_uspeha. «Большая» — во всю ширину, «2 в ряд» — две кнопки рядом. Бот подбирает кнопки сам, вы можете их изменить.</div>' +
      '<div class="po-bb-presets" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">' +
      kbPresets(brand).map((p, i) => '<button type="button" class="btn ghost sm po-bb-preset" data-i="' + i + '">＋ ' + esc(p.text) + "</button>").join("") +
      (withSuggest ? '<button type="button" class="btn ghost sm po-bb-suggest">✨ Подобрать кнопки через ИИ</button>' : "") +
      "</div>" +
      '<div class="po-bb-list"></div>' +
      '<div class="kb-row" style="gap:8px;flex-wrap:wrap;margin-top:6px"><button type="button" class="btn ghost sm po-bb-add">➕ Добавить свою кнопку</button><button type="button" class="btn ghost sm po-bb-clear">🗑 Убрать все кнопки</button></div>' +
      '<div class="po-bb-msg kb-small" style="margin-top:6px"></div>' +
      '<textarea class="po-bb-data" style="display:none">' + esc(JSON.stringify(bs)) + "</textarea></div>";
  }
  function kbGet(builder) {
    try { return kbNorm(JSON.parse(builder.querySelector(".po-bb-data").value || "[]")); } catch { return []; }
  }
  function kbSet(builder, list) { builder.querySelector(".po-bb-data").value = JSON.stringify(kbNorm(list)); kbRenderList(builder); }
  function kbRenderList(builder) {
    const bs = kbGet(builder);
    const box = builder.querySelector(".po-bb-list");
    box.innerHTML = bs.length ? bs.map((b, i) =>
      '<div class="po-bb-item" data-i="' + i + '" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:6px;padding:6px;border-radius:8px;background:#f6f1ea">' +
      '<span style="font-weight:700;min-width:18px">' + (i + 1) + '.</span>' +
      '<input class="po-bb-text" maxlength="64" placeholder="Текст кнопки" value="' + esc(b.text) + '" style="flex:1 1 180px;min-width:140px">' +
      '<input class="po-bb-url" placeholder="Ссылка: https://… или @MarinaNew" value="' + esc(b.url) + '" style="flex:2 1 240px;min-width:160px">' +
      '<select class="po-bb-w" title="Размер кнопки"><option value="1"' + (b.full_width !== false ? " selected" : "") + '>Большая во всю ширину</option><option value="0"' + (b.full_width === false ? " selected" : "") + ">2 в ряд</option></select>" +
      '<button type="button" class="btn ghost sm po-bb-up" title="Выше">↑</button><button type="button" class="btn ghost sm po-bb-down" title="Ниже">↓</button>' +
      '<button type="button" class="btn ghost sm po-bb-del" title="Удалить">✕</button></div>').join("")
      : '<div class="kb-small" style="margin:4px 0">Кнопок пока нет — добавьте готовую или свою.</div>';
    builder.querySelectorAll(".po-bb-item").forEach((it) => {
      const i = Number(it.dataset.i);
      const upd = () => {
        const cur = kbGet(builder);
        cur[i] = { text: it.querySelector(".po-bb-text").value, url: it.querySelector(".po-bb-url").value, full_width: it.querySelector(".po-bb-w").value === "1" };
        builder.querySelector(".po-bb-data").value = JSON.stringify(cur);
        kbChanged(builder);
      };
      it.querySelector(".po-bb-text").oninput = upd;
      it.querySelector(".po-bb-url").oninput = upd;
      it.querySelector(".po-bb-w").onchange = upd;
      it.querySelector(".po-bb-del").onclick = () => { const cur = kbGet(builder); cur.splice(i, 1); kbSet(builder, cur); kbChanged(builder); };
      it.querySelector(".po-bb-up").onclick = () => { const cur = kbGet(builder); if (i > 0) { [cur[i - 1], cur[i]] = [cur[i], cur[i - 1]]; kbSet(builder, cur); kbChanged(builder); } };
      it.querySelector(".po-bb-down").onclick = () => { const cur = kbGet(builder); if (i < cur.length - 1) { [cur[i + 1], cur[i]] = [cur[i], cur[i + 1]]; kbSet(builder, cur); kbChanged(builder); } };
    });
  }
  function kbChanged(builder) {
    if (builder.dataset.new === "1") { newButtons = kbGet(builder); updatePreview(); }
    const cb = builder._onChange; if (cb) cb(kbGet(builder));
  }
  function kbBind(builder) {
    const brand = builder.dataset.brand;
    builder.querySelectorAll(".po-bb-preset").forEach((b) => b.onclick = () => {
      const p = kbPresets(brand)[Number(b.dataset.i)];
      const cur = kbGet(builder);
      const m = builder.querySelector(".po-bb-msg");
      if (cur.some((x) => kbUrl(x.url) === p.url && x.text === p.text)) { m.textContent = "Такая кнопка уже есть."; return; }
      if (cur.length >= 8) { m.textContent = "Можно не больше 8 кнопок."; return; }
      cur.push({ text: p.text, url: p.url, full_width: true });
      kbSet(builder, cur); kbChanged(builder); m.textContent = "";
    });
    builder.querySelector(".po-bb-add").onclick = () => {
      const cur = kbGet(builder);
      if (cur.length >= 8) { builder.querySelector(".po-bb-msg").textContent = "Можно не больше 8 кнопок."; return; }
      cur.push({ text: "", url: "", full_width: true });
      kbSet(builder, cur); kbChanged(builder);
      const ins = builder.querySelectorAll(".po-bb-text"); if (ins.length) ins[ins.length - 1].focus();
    };
    builder.querySelector(".po-bb-clear").onclick = () => { kbSet(builder, []); kbChanged(builder); };
    const sg = builder.querySelector(".po-bb-suggest");
    if (sg) sg.onclick = async () => {
      const m = builder.querySelector(".po-bb-msg");
      try {
        sg.disabled = true; m.textContent = "⏳ Подбираю кнопки под тему…";
        const isNew = builder.dataset.new === "1";
        const r = await api("/admin/suggest-buttons", { brand, topic: isNew ? $("#poTopic").value.trim() : (builder.dataset.topic || ""), text: isNew ? $("#poText").value.trim() : (builder.dataset.text || "") });
        kbSet(builder, r.buttons || []); kbChanged(builder);
        m.textContent = "✅ Кнопки подобраны — можно поправить, удалить или добавить свои.";
      } catch (e) { m.textContent = "⚠️ " + e.message; } finally { sg.disabled = false; }
    };
    kbRenderList(builder);
  }
  // Проверка перед сохранением: пустые/неверные ссылки
  function kbValidate(list) {
    const out = [];
    for (const b of list) {
      const t = String(b.text || "").trim(), u = String(b.url || "").trim();
      if (!t && !u) continue;
      if (!t) return { error: "У кнопки со ссылкой «" + u + "» не указан текст." };
      const n = kbUrl(u);
      if (!n) return { error: "У кнопки «" + t + "» неверная ссылка. Нужна ссылка вида https://… или @MarinaNew." };
      out.push({ text: t.slice(0, 64), url: n, full_width: b.full_width !== false });
    }
    return { buttons: out };
  }
  let newButtons = [];

  function fmt(iso) {
    try { return new Date(iso).toLocaleString("ru-RU", { timeZone: "Asia/Almaty", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
    catch { return iso; }
  }

  /* Текст поста: у постов дня разметка Telegram HTML (<b>, <i>, <a>…). Показываем её как в Telegram, всё остальное экранируем. */
  function tgHtml(text) {
    let h = esc(text);
    h = h.replace(/&lt;(\/?)(b|strong|i|em|u|s|code|pre)&gt;/gi, "<$1$2>");
    h = h.replace(/&lt;br\s*\/?&gt;/gi, "<br>");
    h = h.replace(/&lt;a href=&quot;(https?:\/\/[^&]*?)&quot;&gt;([\s\S]*?)&lt;\/a&gt;/gi, (m, u, t) => '<a href="' + u + '" target="_blank" rel="noopener">' + t + "</a>");
    return h;
  }
  function plainLen(text) {
    return String(text || "").replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, "x").length;
  }

  function statusBadge(d) {
    if (APPROVAL.includes(d.status)) return ["⏳ Готов к публикации — ждёт одобрения", "#fff3cd", "#7c5200"];
    if (d.status === "scheduled") {
      const when = d.publish_at ? " — выйдет автоматически " + fmt(d.publish_at) + " (Алматы)" : "";
      return ["⏰ Сформирован и ждёт своего часа" + when, "#e0ecff", "#1b4f9c"];
    }
    if (d.status === "created") return ["… Создаётся — бот готовит пост", "#eee", "#333"];
    if (d.status === "redo_requested") return ["🔄 Готовится новый вариант (1–3 минуты)", "#eee", "#333"];
    const [l, bg] = ST[d.status] || [d.status, "#eee"];
    return [l, bg, "#333"];
  }

  function renderMode() {
    const badge = $("#poModeBadge"), desc = $("#poModeDesc"), btn = $("#poModeBtn"), warn = $("#poBotWarn"), q = $("#poModeQueue");
    if (!badge || !btn) return;
    if (autoApprove) {
      badge.textContent = "⚡ Одобрять автоматически — включено";
      badge.style.background = "#d9f2e3";
      badge.style.color = "#1b5e20";
      badge.style.boxShadow = "0 0 0 3px rgba(46,160,67,.25), 0 0 14px rgba(46,160,67,.55)";
      desc.textContent = "Ежедневные посты сразу публикуются в канал @koleso_uspeha без ожидания подтверждения. Вы всё равно можете создавать, править и планировать отдельные посты вручную.";
      btn.textContent = "🛡️ Переключить на «Публиковать с одобрения»";
    } else {
      badge.textContent = "🛡️ Публиковать с одобрения — включено";
      badge.style.background = "#fff3cd";
      badge.style.color = "#7c5200";
      badge.style.boxShadow = "none";
      desc.textContent = "Ежедневные посты сначала приходят в Telegram Марине (@MarinaNew) и администратору черновиком с кнопками «Опубликовать», «Править», «Переделать», «Отменить» — и появляются здесь. В канал ничего не уходит без одобрения.";
      btn.textContent = "⚡ Переключить на «Одобрять автоматически»";
    }
    if (q && loaded) {
      const nA = drafts.filter((d) => APPROVAL.includes(d.status)).length;
      const nS = drafts.filter((d) => d.status === "scheduled").length;
      const next = drafts.filter((d) => d.status === "scheduled" && d.publish_at).sort((a, b) => String(a.publish_at).localeCompare(String(b.publish_at)))[0];
      const parts = [];
      if (autoApprove) parts.push("⚡ Автопубликация включена.");
      parts.push("⏰ Сформировано и ждёт своего часа: " + nS + (next ? " (ближайший — " + fmt(next.publish_at) + " Алматы)" : "") + ".");
      parts.push("⏳ Ждут одобрения: " + nA + ".");
      parts.push("Ежедневные автопосты чередуются через день между «🌿 Код счастливой жизни» и «🌀 Внутрикод»: сбор в 05:00 МСК (07:00 Алматы), автовыход в 06:00 МСК (08:00 Алматы) (до автовыхода пост можно поправить, отменить или выпустить сразу); в режиме с одобрения — ждёт нажатия «Опубликовать» здесь или в Telegram.");
      q.textContent = parts.join(" ");
    }
    if (warn) {
      const notes = [];
      if (!botReady) notes.push("Telegram-бот (@Kod_uspex_bot) ещё не привязан к серверу уведомлений — пока бот не привязан, ежедневные посты продолжают выходить в обычном режиме, а отправка в Telegram заработает сразу после добавления токена бота.");
      if (!ghReady) notes.push("Текст поста ИИ пишет прямо здесь за несколько секунд (кнопка «✨ Создать пост»). Сборка полного поста дня с видео и аудио-разбором на GitHub и кнопка «🔄 Переделать» для таких постов заработают после добавления GH_DISPATCH_TOKEN.");
      warn.style.display = notes.length ? "" : "none";
      warn.innerHTML = notes.length ? "ℹ️ " + notes.map(esc).join("<br>ℹ️ ") : "";
    }
  }

  async function loadMedia(d, box) {
    if (!d.has_media) return;
    try {
      if (!mediaUrls[d.id]) {
        const b = await api("/admin/media?id=" + encodeURIComponent(d.id), null, true);
        mediaUrls[d.id] = { url: URL.createObjectURL(b), type: b.type || "" };
      }
      const m = mediaUrls[d.id];
      const isVideo = d.media === "video" || /^video\//.test(m.type);
      if (isVideo) {
        const v = document.createElement("video");
        v.src = m.url; v.controls = true; v.playsInline = true; v.setAttribute("playsinline", ""); v.preload = "metadata";
        v.style.cssText = "width:100%;max-height:460px;border-radius:12px;background:#000;display:block";
        box.innerHTML = ""; box.appendChild(v);
      } else {
        const img = document.createElement("img");
        img.src = m.url; img.alt = "Фото поста";
        img.style.cssText = "width:100%;max-height:460px;object-fit:contain;border-radius:12px;background:#f3eee7;display:block";
        box.innerHTML = ""; box.appendChild(img);
      }
    } catch { box.innerHTML = '<div class="kb-small" style="color:var(--muted)">Файл поста недоступен для предпросмотра.</div>'; }
  }

  async function loadAudio(d, box) {
    if (!d.has_audio) return;
    try {
      if (!audioUrls[d.id]) {
        const b = await api("/admin/audio?id=" + encodeURIComponent(d.id), null, true);
        audioUrls[d.id] = URL.createObjectURL(b);
      }
      const a = document.createElement("audio");
      a.src = audioUrls[d.id]; a.controls = true; a.preload = "metadata"; a.style.cssText = "width:100%;margin-top:6px";
      box.innerHTML = '<div class="kb-small" style="margin-top:8px">🎧 Аудио-разбор (выйдет ответом под видео после публикации)</div>';
      box.appendChild(a);
    } catch { box.innerHTML = '<div class="kb-small" style="margin-top:8px;color:var(--muted)">🎧 Аудио-разбор прикреплён, но сейчас недоступен для прослушивания.</div>'; }
  }

  function brandBadge(d) {
    const isKoleso = d.brand === "koleso" || (!d.brand && d.manual);
    return isKoleso
      ? '<span style="background:#f6e6dc;color:#a8412c;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700">🌿 Код счастливой жизни</span>'
      : '<span style="background:#e8e6fb;color:#4a3f9e;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700">🌀 Внутрикод</span>';
  }

  function card(d, compact) {
    const [label, bg, fg] = statusBadge(d);
    const open = ["pending", "scheduled", "waiting_reviewer", "created"].includes(d.status);
    const canDel = ["cancelled", "superseded"].includes(d.status);
    const mediaHtml = d.has_media
      ? '<div class="po-media" style="flex:0 0 ' + (compact ? "180px" : "300px") + ';max-width:100%"><div style="width:100%;aspect-ratio:4/5;border-radius:12px;background:#eee"></div></div>'
      : "";
    const btns = open ? '<div class="kb-row" style="margin-top:10px">' +
        '<button type="button" class="btn sm" data-a="pub">✅ Опубликовать сейчас</button>' +
        '<button type="button" class="btn ghost sm" data-a="edit">✏️ Править</button>' +
        (d.status === "scheduled" ? "" : '<button type="button" class="btn ghost sm" data-a="redo">🔄 Переделать</button>') +
        '<button type="button" class="btn ghost sm" data-a="cancel">❌ Отменить</button></div>' : "";
    return '<div class="kb-box po-card" data-id="' + esc(d.id) + '" style="display:flex;gap:16px;flex-wrap:wrap;margin-bottom:14px' + (compact ? ";background:#fbf8f3" : "") + '">' +
      mediaHtml +
      '<div style="flex:1 1 320px;min-width:240px">' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px">' +
      '<span class="po-status" style="background:' + bg + ';color:' + fg + ';padding:4px 12px;border-radius:999px;font-size:13px;font-weight:700">' + esc(label) + '</span>' + brandBadge(d) +
      '<span style="font-size:13px;color:var(--muted)">' + esc(d.day) + (d.topic ? " · " + esc(d.topic) : "") + (d.media === "video" ? " · видео" : d.media === "text" ? " · текст" : d.has_media ? " · фото" : "") + '</span>' +
      (d.has_audio ? '<span style="background:#efe6fb;color:#5b3a8c;padding:3px 10px;border-radius:999px;font-size:13px" title="После публикации под видео ответом выйдет аудио-разбор">🎧 + аудио-разбор</span>' : "") +
      (d.link ? ' <a href="' + esc(d.link) + '" target="_blank" style="font-size:13px">Открыть в канале ↗</a>' : "") +
      (d.audio_error ? '<span style="font-size:13px;color:#a33">⚠️ аудио-разбор не отправился</span>' : "") +
      '</div>' +
      '<div style="background:#eef4ea;border-radius:12px;padding:8px"><div style="font-size:12px;font-weight:700;color:#2b5278;margin-bottom:4px">Код счастливой жизни · @koleso_uspeha</div>' +
      '<div class="po-text" style="white-space:pre-wrap;word-wrap:break-word;font-size:14px;line-height:1.45;background:#fff;border-radius:10px;padding:8px 10px">' + tgHtml(d.text) + '</div></div>' +
      kbPreviewHtml(d.buttons) +
      kbPillsHtml(d.buttons) +
      '<div class="po-audio"></div>' +
      '<div class="po-edit" style="display:none;margin:8px 0"><textarea rows="7" maxlength="' + (d.media === "text" ? 4096 : 1024) + '" style="width:100%">' + esc(d.text) + '</textarea>' +
      '<div class="po-btnedit"></div>' +
      '<div class="kb-row" style="margin-top:6px"><button type="button" class="btn sm po-save">💾 Сохранить</button><button type="button" class="btn ghost sm po-ecancel">Отмена</button></div></div>' +
      btns +
      (canDel ? '<div class="kb-row" style="margin-top:10px"><button type="button" class="btn ghost sm" data-a="del">🗑️ Удалить</button></div>' : "") +
      '</div></div>';
  }

  function fillCards(box, list, compact) {
    list.forEach((d) => {
      const el = box.querySelector('.po-card[data-id="' + CSS.escape(d.id) + '"]');
      if (!el) return;
      const mb = el.querySelector(".po-media");
      if (mb) loadMedia(d, mb);
      const ab = el.querySelector(".po-audio");
      if (ab) loadAudio(d, ab);
      el.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => act(d, b.dataset.a, el));
    });
  }

  function sortQueue(a, b) {
    const ta = a.status === "scheduled" && a.publish_at ? a.publish_at : a.created_at || "";
    const tb = b.status === "scheduled" && b.publish_at ? b.publish_at : b.created_at || "";
    return String(tb).localeCompare(String(ta));
  }

  function renderUpcoming() {
    const box = $("#poUpcoming");
    if (!box) return;
    const list = drafts.filter((d) => QUEUE.includes(d.status)).sort(sortQueue);
    if (!list.length) { box.innerHTML = '<p style="color:var(--muted);margin:6px 0">Сейчас нет постов, ожидающих публикации.</p>'; return; }
    box.innerHTML = list.map((d) => card(d, true)).join("");
    fillCards(box, list, true);
  }

  function render() {
    const list = drafts.filter((d) =>
      filter === "all" ? true :
      filter === "queue" || filter === "open" ? QUEUE.includes(d.status) :
      filter === "pending" ? APPROVAL.includes(d.status) :
      d.status === filter
    );
    const box = $("#poList");
    if (!box) return;
    if (!list.length) {
      box.innerHTML = '<p style="color:var(--muted)">Здесь пока пусто.</p>';
    } else {
      box.innerHTML = list.map((d) => card(d, false)).join("");
      fillCards(box, list, false);
    }
    renderUpcoming();
  }

  function editing() {
    const ae = document.activeElement;
    if (ae && ae.closest && (ae.closest(".po-btnbuilder") || ae.closest(".po-edit"))) return true;
    if (document.querySelector(".po-card .po-edit:not([style*='none'])")) return true;
    return !!document.querySelector(".po-edit:not([style*='none']) textarea:focus") || !!document.querySelector(".po-card .po-edit textarea:focus");
  }

  async function act(d, a, el) {
    if (a === "edit") {
      el.querySelector(".po-text").style.display = "none";
      el.querySelector(".po-edit").style.display = "";
      el.querySelector(".po-edit textarea").focus();
      const be = el.querySelector(".po-btnedit");
      if (be) {
        be.innerHTML = kbBuilderHtml(d.buttons, d.brand === "vnutrikod" ? "vnutrikod" : "koleso", true);
        const bb = be.querySelector(".po-btnbuilder");
        bb.dataset.topic = d.topic || ""; bb.dataset.text = d.text || "";
        kbBind(bb);
      }
      el.querySelector(".po-ecancel").onclick = () => {
        el.querySelector(".po-edit").style.display = "none";
        el.querySelector(".po-text").style.display = "";
      };
      el.querySelector(".po-save").onclick = async () => {
        const text = el.querySelector(".po-edit textarea").value.trim();
        if (text.length < 5) return msg("Текст слишком короткий.", true);
        const bbEl = el.querySelector(".po-btnedit .po-btnbuilder");
        const payload = { id: d.id, text };
        if (bbEl) {
          const v = kbValidate(kbGet(bbEl));
          if (v.error) return msg(v.error, true);
          payload.buttons = v.buttons;
        }
        try {
          msg("Сохраняю…");
          const er = await api("/admin/edit", payload);
          if (er.draft) { const i = drafts.findIndex((x) => x.id === d.id); if (i >= 0) drafts[i] = er.draft; }
          render();
          msg("✏️ Текст и кнопки обновлены и синхронизированы с Telegram.");
        } catch (e) { msg(e.message, true); }
      };
      return;
    }
    if (a === "redo" && !ghReady && d.media !== "video" && !d.has_audio) {
      if (!confirm("Написать новый вариант текста этого поста через ИИ? Текущий текст будет заменён.")) return;
      try {
        msg("⏳ ИИ пишет новый вариант…");
        const g = await api("/admin/generate-text", { action: "regenerate", topic: d.topic || "", text: d.text || "" });
        let nt = g.text || "";
        if (d.media !== "text" && plainLen(nt) > 1024) nt = nt.slice(0, 1024);
        const er = await api("/admin/edit", { id: d.id, text: nt });
        if (er.draft) { const i = drafts.findIndex((x) => x.id === d.id); if (i >= 0) drafts[i] = er.draft; }
        render();
        msg("🔄 Новый вариант текста готов и сохранён в черновике.");
      } catch (e) { msg(e.message, true); }
      return;
    }
    if (a === "redo" && !ghReady) return msg("ℹ️ «Переделать» для поста с видео и аудио запускает сборку на GitHub, а для этого на сервере пока не задан GH_DISPATCH_TOKEN. Текст можно поправить кнопкой «✏️ Править».", true);
    if (a === "pub" && !confirm("Опубликовать этот пост в канал @koleso_uspeha прямо сейчас?")) return;
    if (a === "cancel" && !confirm("Отменить этот черновик?")) return;
    if (a === "del" && !confirm("Удалить этот черновик из списка?")) return;
    try {
      msg("Выполняю…");
      const endpoint = a === "pub" ? "/admin/publish" : a === "cancel" ? "/admin/cancel" : a === "del" ? "/admin/delete" : "/admin/redo";
      const r = await api(endpoint, { id: d.id });
      if (a === "del") { drafts = drafts.filter((x) => x.id !== d.id); }
      else if (a === "cancel") { d.status = "cancelled"; }
      else if (a === "pub") { d.status = "published"; d.link = r.link || d.link; }
      else if (a === "redo") { d.status = "redo_requested"; }
      render(); renderMode();
      msg(a === "pub" ? "✅ Опубликовано: " + (r.link || "") : a === "cancel" ? "❌ Черновик отменён." : a === "del" ? "🗑️ Удалено." : "🔄 Запущена подготовка нового варианта (1–3 минуты).");
    } catch (e) { msg(e.message, true); }
  }

  async function refresh(quiet) {
    if (!key()) return;
    try {
      if (!quiet) msg("Загружаю…");
      const j = await api("/admin/drafts");
      const nd = j.drafts || [];
      const sig = JSON.stringify([nd.map((d) => [d.id, d.status, d.text, d.has_media, d.has_audio, d.publish_at, d.link, d.audio_error, d.buttons]), !!j.auto_approve]);
      autoApprove = !!j.auto_approve;
      botReady = !!j.bot_configured;
      ghReady = !!j.gh_configured;
      aiReady = !!j.ai_configured;
      ghNote();
      loaded = true;
      drafts = nd;
      renderMode();
      const revs = (j.reviewers || []).map((r) => r.username ? "@" + r.username : r.chat_id).join(", ");
      const revEl = $("#poReviewers");
      if (revEl) revEl.textContent = revs ? "Получатели в Telegram: " + revs : "Получатели в Telegram пока не подключились — Марине нужно один раз нажать /start в боте.";
      if (!(quiet && (sig === lastSig || editing()))) render();
      lastSig = sig;
      if (!quiet) msg("");
    } catch (e) { msg(e.message, true); }
  }

  function fileToB64(file) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onerror = () => rej(new Error("Не удалось прочитать файл"));
      fr.onload = () => res(String(fr.result).split(",")[1] || "");
      fr.readAsDataURL(file);
    });
  }

  /* ---- Живой предпросмотр «➕ Новый пост» ---- */
  let pvUrl = "";
  function updatePreview() {
    const wrap = $("#poPreview");
    if (!wrap) return;
    const format = $("#poFormat").value;
    const f = $("#poImage").files[0];
    const delivery = (document.querySelector('input[name="poDelivery"]:checked') || { value: "review" }).value;
    const topic = $("#poTopic").value.trim();
    const text = $("#poText").value;
    const mb = $("#poPvMedia");
    if (pvUrl) { URL.revokeObjectURL(pvUrl); pvUrl = ""; }
    if (f) {
      pvUrl = URL.createObjectURL(f);
      mb.innerHTML = /^video\//.test(f.type)
        ? '<video src="' + pvUrl + '" controls playsinline preload="metadata" style="width:100%;max-height:420px;background:#000;display:block"></video>'
        : '<img src="' + pvUrl + '" alt="" style="width:100%;max-height:420px;object-fit:contain;background:#f3eee7;display:block">';
    } else mb.innerHTML = "";
    const hasMedia = !!f;
    const tb = $("#poPvText");
    tb.innerHTML = text.trim() ? tgHtml(text) : '<span style="color:#9aa">Здесь появится текст поста — нажмите «✨ Создать пост» или напишите свой…</span>';
    const pb = $("#poPvButtons");
    if (pb) pb.innerHTML = kbPreviewHtml(newButtons);
    const c = $("#poPvCount");
    const n = plainLen(text), lim = hasMedia ? 1024 : 4096;
    c.innerHTML = text ? "Символов: " + n + " из " + lim + (hasMedia ? " (подпись к фото/видео)" : "") +
      (n > lim ? ' <b style="color:#a33">⚠️ Слишком длинно — Telegram обрежет текст до ' + lim + " символов. Попросите ИИ сделать короче.</b>" : "") : "";
    const b = $("#poPvBadge");
    let t = "", bg = "#fff3cd", fg = "#7c5200";
    if (delivery === "now") { t = "🚀 После «Отправить пост»: опубликуется сразу в @koleso_uspeha"; bg = "#d9f2e3"; fg = "#1b5e20"; }
    else if (delivery === "schedule") {
      const v = $("#poWhen").value;
      if (v) {
        const iso = new Date(v + ":00+05:00").toISOString();
        t = "⏰ После «Отправить пост»: встанет в очередь и выйдет автоматически " + fmt(iso) + " Алматы";
      } else t = "⏰ После «Отправить пост»: встанет в очередь — укажите дату и время (Алматы)";
      bg = "#e0ecff"; fg = "#1b4f9c";
    } else t = "⏳ После «Отправить пост»: черновик уйдёт Марине на одобрение" + (autoApprove ? " (выбрано вручную, хотя включена автопубликация)" : "");
    b.textContent = t; b.style.background = bg; b.style.color = fg;
    const ch = $("#poTopicChosen");
    if (ch) ch.innerHTML = topic ? "🌿 Код счастливой жизни · тема: <b>«" + esc(topic) + "»</b>" : "🌿 Код счастливой жизни · тема не выбрана — «✨ Создать пост» напишет пост с историей и практикой Марины на случайную тему (со ссылкой на этот сайт).";
    const fb = $("#poFixBox");
    if (fb) fb.style.display = text.trim() ? "" : "none";
    const rg = $("#poRegen");
    if (rg) rg.style.display = text.trim() ? "" : "none";
    const un = $("#poUndo");
    if (un) un.style.display = undoStack.length ? "" : "none";
    const tl = $("#poTopicList");
    if (tl) tl.value = TOPICS_UI.some((x) => x.title === topic) ? topic : "";
    document.querySelectorAll("#poTopicChips .po-chip").forEach((c) => c.classList.toggle("on", c.dataset.t === topic));
  }

  /* ---- Темы и генерация текста ИИ ---- */
  const gmsg = (t, bad) => { const m = $("#poGenMsg"); if (m) { m.textContent = t; m.style.color = bad ? "#a33" : "#2a7a4b"; } };
  function buildTopics() {
    const sel = $("#poTopicList");
    if (!sel) return;
    GROUPS.forEach(([g, label]) => {
      const items = TOPICS_UI.filter((t) => t.g === g);
      if (!items.length) return;
      const og = document.createElement("optgroup");
      og.label = label;
      items.forEach((t) => { const o = document.createElement("option"); o.value = t.title; o.textContent = t.title + (t.kind && t.kind !== "Статья" ? " · " + t.kind.toLowerCase() : ""); og.appendChild(o); });
      sel.appendChild(og);
    });
    const chips = $("#poChips");
    if (chips) {
      chips.innerHTML = GROUPS.map(([g, label]) => '<button type="button" class="po-chip" data-g="' + g + '">' + label + "</button>").join("");
      chips.querySelectorAll(".po-chip").forEach((c) => c.onclick = () => {
        const on = c.classList.contains("on");
        chips.querySelectorAll(".po-chip").forEach((x) => x.classList.remove("on"));
        const tc = $("#poTopicChips");
        if (tc) tc.remove();
        if (on) return;
        c.classList.add("on");
        const box = document.createElement("div");
        box.id = "poTopicChips";
        box.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;margin-top:6px";
        box.innerHTML = TOPICS_UI.filter((t) => t.g === c.dataset.g).map((t) => '<button type="button" class="po-chip" data-t="' + esc(t.title) + '" style="background:#fbf6ef">' + esc(t.title) + "</button>").join("");
        chips.after(box);
        box.querySelectorAll(".po-chip").forEach((b) => b.onclick = () => pickTopic(b.dataset.t));
      });
    }
    const fc = $("#poFixChips");
    if (fc) {
      fc.innerHTML = ["Сделай короче", "Добавь вопрос в конце", "Мягче тон", "Больше тепла", "Добавь мини-практику", "Добавь эмодзи", "Проще слова"].map((x) => '<button type="button" class="po-chip" data-i="' + x + '">' + x + "</button>").join("");
      fc.querySelectorAll(".po-chip").forEach((b) => b.onclick = () => { $("#poFix").value = b.dataset.i; revise(); });
    }
  }
  function pickTopic(t) {
    $("#poTopic").value = t;
    $("#poTopicList").value = t;
    updatePreview();
  }
  function setGenBusy(on, label) {
    genBusy = on;
    ["#poGen", "#poRegen", "#poRegen2", "#poRevise", "#poCreate"].forEach((s) => { const e = $(s); if (e) e.disabled = on; });
    if (on && label) gmsg(label);
  }
  async function generate(action) {
    if (genBusy) return;
    const topic = $("#poTopic").value.trim();
    const cur = $("#poText").value.trim();
    if (action === "regenerate" && !cur && !topic) return gmsg("Сначала создайте пост или выберите тему.", true);
    const t0 = Date.now();
    setGenBusy(true, action === "regenerate" ? "⏳ Пишу новый вариант… обычно 3–8 секунд." : "⏳ ИИ пишет пост" + (topic ? " на тему «" + topic + "»" : " на случайную тему") + "… обычно 3–8 секунд.");
    let tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); if (genBusy) gmsg("⏳ ИИ пишет" + (action === "regenerate" ? " новый вариант" : " пост") + "… " + s + " с"); }, 1000);
    try {
      const r = await api("/admin/generate-text", { action, brand: "koleso", topic, text: action === "regenerate" ? cur : "" });
      if (cur) undoStack.push(cur);
      $("#poText").value = r.text || "";
      if (r.topic && (!topic || r.random)) { $("#poTopic").value = r.topic; }
      if (Array.isArray(r.buttons)) { newButtons = kbNorm(r.buttons); const nb = $("#poButtons .po-btnbuilder"); if (nb) kbSet(nb, newButtons); }
      lastGenTopic = $("#poTopic").value.trim();
      updatePreview();
      const sec = ((Date.now() - t0) / 1000).toFixed(1);
      gmsg("✅ " + (action === "regenerate" ? "Новый вариант готов" : "Пост готов") + " за " + sec + " с" + (r.random ? " (случайная тема: «" + r.topic + "»)" : "") + ". Проверьте текст: можно поправить руками, попросить ИИ исправить или сгенерировать заново. Потом выберите, что сделать с постом, и нажмите «📤 Отправить пост».");
      if (window.innerWidth <= 860) $("#poText").scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (e) { gmsg("⚠️ " + e.message, true); }
    finally { clearInterval(tick); setGenBusy(false); }
  }
  async function revise() {
    if (genBusy) return;
    const cur = $("#poText").value.trim();
    const ins = $("#poFix").value.trim();
    if (!cur) return gmsg("Сначала создайте или напишите текст поста.", true);
    if (!ins) { gmsg("Напишите, что исправить — например: «сделай короче».", true); $("#poFix").focus(); return; }
    const t0 = Date.now();
    setGenBusy(true, "⏳ ИИ исправляет текст…");
    try {
      const r = await api("/admin/generate-text", { action: "revise", brand: "koleso", topic: $("#poTopic").value.trim(), text: cur, instruction: ins });
      undoStack.push(cur);
      $("#poText").value = r.text || "";
      $("#poFix").value = "";
      updatePreview();
      gmsg("✅ Исправлено за " + ((Date.now() - t0) / 1000).toFixed(1) + " с. Если всё ещё не то — напишите ещё пожелание или верните прошлый вариант.");
    } catch (e) { gmsg("⚠️ " + e.message, true); }
    finally { setGenBusy(false); }
  }
  function ghNote() {
    const n = $("#poGhNote"), vn = $("#poVideoNote");
    const txt = ghReady
      ? "GitHub соберёт пост дня с видео и аудио-разбором по выбранной теме за 1–3 минуты. Готовый черновик появится в ленте ниже и придёт в Telegram."
      : "Сборка полного поста дня с видео и аудио-разбором запускается на GitHub, а для этого на сервере пока не задан GH_DISPATCH_TOKEN. Текст поста при этом пишется прямо здесь сразу — кнопкой «✨ Создать пост», к нему можно приложить свою картинку.";
    if (n) n.textContent = txt;
    if (vn) { vn.style.display = $("#poFormat").value === "video" ? "" : "none"; vn.textContent = "Видео к своему тексту из админки приложить нельзя — пост уйдёт текстом" + ($("#poImage").files[0] ? " с картинкой" : "") + ". Видео с аудио-разбором собирает «Собрать пост дня» ниже."; }
  }

  function init() {
    if (!$("#p-posts")) return;
    $("#poRefresh").onclick = () => refresh();
    $("#poModeBtn").onclick = async () => {
      const next = !autoApprove;
      const q = next
        ? "Включить автоматическое одобрение? Ежедневные посты будут выходить в @koleso_uspeha сразу без подтверждения."
        : "Включить публикацию с одобрения? Ежедневные посты будут приходить Марине в Telegram с кнопками перед публикацией.";
      if (!confirm(q)) return;
      try {
        $("#poModeBtn").disabled = true;
        msg("Сохраняю режим…");
        await api("/admin/settings", { auto_approve: next });
        autoApprove = next;
        renderMode(); updatePreview();
        msg(next ? "⚡ Включено: одобрять автоматически." : "🛡️ Включено: публиковать с одобрения.");
      } catch (e) { msg(e.message, true); } finally { $("#poModeBtn").disabled = false; }
    };
    $("#poFilters").querySelectorAll("button").forEach((b) => b.onclick = () => {
      filter = b.dataset.f;
      $("#poFilters").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
      render();
    });
    const ua = $("#poUpcomingAll");
    if (ua) ua.onclick = () => { const b = $('#poFilters [data-f="queue"]'); if (b) b.click(); $("#poList").scrollIntoView({ behavior: "smooth" }); };
    document.querySelectorAll('input[name="poDelivery"]').forEach((r) => r.onchange = () => {
      $("#poWhen").style.display = r.value === "schedule" && r.checked ? "" : "none";
      updatePreview();
    });
    buildTopics();
    $("#poTopicList").onchange = () => { if ($("#poTopicList").value) pickTopic($("#poTopicList").value); };
    $("#poRandom").onclick = () => { const t = TOPICS_UI[Math.floor(Math.random() * TOPICS_UI.length)]; pickTopic(t.title); gmsg("🎲 Случайная тема: «" + t.title + "». Нажмите «✨ Создать пост»."); };
    $("#poGen").onclick = () => generate($("#poText").value.trim() && $("#poTopic").value.trim() === lastGenTopic ? "regenerate" : "create");
    $("#poRegen").onclick = () => generate("regenerate");
    $("#poRegen2").onclick = () => generate("regenerate");
    $("#poRevise").onclick = () => revise();
    $("#poFix").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); revise(); } });
    $("#poUndo").onclick = () => { if (!undoStack.length) return; $("#poText").value = undoStack.pop(); updatePreview(); gmsg("↩️ Вернул прошлый вариант."); };
    $("#poFormat").onchange = ghNote;
    $("#poGhBuild").onclick = async () => {
      const topic = $("#poTopic").value.trim();
      if (!ghReady) { ghNote(); $("#poGhBox").open = true; return gmsg("ℹ️ Сборка видео и аудио на GitHub пока недоступна: не задан GH_DISPATCH_TOKEN. Текст поста можно сделать прямо здесь — «✨ Создать пост».", true); }
      if (!topic) return gmsg("Выберите или напишите тему для поста дня.", true);
      try {
        $("#poGhBuild").disabled = true;
        const res = await api("/admin/create", { brand: "koleso", topic, text: "", format: "video", delivery: "review" });
        gmsg(res.instant ? "✅ Черновик создан." : "⏳ GitHub собирает пост дня с видео — через 1–3 минуты он появится в ленте ниже и придёт в Telegram.");
        setTimeout(() => refresh(true), 90000);
      } catch (e) { gmsg("⚠️ " + e.message, true); } finally { $("#poGhBuild").disabled = false; }
    };
    ["#poText", "#poTopic", "#poWhen"].forEach((s) => { const e = $(s); if (e) e.addEventListener("input", updatePreview); });
    ["#poImage", "#poFormat", "#poWhen"].forEach((s) => { const e = $(s); if (e) e.addEventListener("change", updatePreview); });
    const pbWrap = $("#poButtons");
    if (pbWrap) {
      pbWrap.innerHTML = kbBuilderHtml([], "koleso", true);
      const nb = pbWrap.querySelector(".po-btnbuilder");
      nb.dataset.new = "1";
      kbBind(nb);
    }
    updatePreview();
    $("#poCreate").onclick = async () => {
      const delivery = (document.querySelector('input[name="poDelivery"]:checked') || { value: "review" }).value;
      const body = {
        brand: "koleso",
        topic: $("#poTopic").value.trim(),
        text: $("#poText").value.trim(),
        format: "photo",
        delivery,
      };
      {
        const nb = $("#poButtons .po-btnbuilder");
        const v = kbValidate(nb ? kbGet(nb) : newButtons);
        if (v.error) { msg(v.error, true); return; }
        body.buttons = v.buttons;
      }
      if (!body.text) { msg("Сначала нажмите «✨ Создать пост» (или напишите свой текст).", true); gmsg("Сначала нажмите «✨ Создать пост» — ИИ напишет текст, и его можно будет проверить перед отправкой.", true); $("#poGen").scrollIntoView({ behavior: "smooth", block: "center" }); return; }
      if (delivery === "schedule") {
        const v = $("#poWhen").value;
        if (!v) return msg("Укажите дату и время.", true);
        body.publish_at = new Date(v + ":00+05:00").toISOString();
        if (Date.parse(body.publish_at) < Date.now()) return msg("Время уже прошло.", true);
      }
      if (delivery === "now" && !confirm("Опубликовать пост в канал @koleso_uspeha сразу, без одобрения?")) return;
      const f = $("#poImage").files[0];
      try {
        $("#poCreate").disabled = true;
        msg("Отправляю…");
        if (f) body.image_b64 = await fileToB64(f);
        const res = await api("/admin/create", body);
        if (res.instant) {
          if (res.draft) { drafts.unshift(res.draft); render(); renderMode(); }
          msg(delivery === "now" ? "✅ Пост опубликован: " + (res.link || "") : delivery === "schedule" ? "⏰ Пост запланирован — он в блоке «📬 Ближайшие к публикации»." : "✅ Черновик создан и отправлен проверяющим — он в блоке «📬 Ближайшие к публикации».");
        } else {
          msg(delivery === "review" ? "⏳ Готовлю черновик — через 1–3 минуты он появится здесь и придёт в Telegram." : delivery === "now" ? "⏳ Готовлю пост и опубликую его в канал через 1–3 минуты." : "⏳ Готовлю пост — он будет запланирован и придёт в Telegram с пометкой времени.");
          setTimeout(() => refresh(true), 90000);
        }
        $("#poText").value = ""; $("#poTopic").value = ""; $("#poImage").value = ""; undoStack = []; lastGenTopic = null; gmsg("");
        newButtons = []; const nbx = $("#poButtons .po-btnbuilder"); if (nbx) kbSet(nbx, []);
        updatePreview();
        refresh(true);
      } catch (err) { msg(err.message, true); } finally { $("#poCreate").disabled = false; }
    };
    const tab = $('#tabs [data-p="posts"]');
    if (tab) tab.addEventListener("click", () => {
      refresh();
      clearInterval(timer);
      timer = setInterval(() => {
        if ($("#p-posts").classList.contains("on") && !editing()) refresh(true);
      }, 30000);
    });
    // если вкладка открыта по ссылке/после перезагрузки
    if ($("#p-posts").classList.contains("on")) refresh(true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
