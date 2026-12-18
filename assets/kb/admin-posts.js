/* Вкладка «📝 Посты»: управление постами канала @koleso_uspeha и переключатель режима
   «⚡ Одобрять автоматически / 🛡️ Публиковать с одобрения». Доступ — мастер-ключ админки
   (проверяется воркером koleso-notify, в коде сайта секретов нет). */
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
  let drafts = [], filter = "open", timer = null, mediaUrls = {}, autoApprove = false, botReady = false, ghReady = false;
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

  function fmt(iso) {
    try { return new Date(iso).toLocaleString("ru-RU", { timeZone: "Asia/Almaty", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
    catch { return iso; }
  }

  function renderMode() {
    const badge = $("#poModeBadge"), desc = $("#poModeDesc"), btn = $("#poModeBtn"), warn = $("#poBotWarn");
    if (!badge || !btn) return;
    if (autoApprove) {
      badge.textContent = "⚡ Одобрять автоматически";
      badge.style.background = "#d9f2e3";
      badge.style.color = "#1b5e20";
      desc.textContent = "Ежедневные посты сразу публикуются в канал @koleso_uspeha без ожидания подтверждения. Вы всё равно можете создавать, править и планировать отдельные посты вручную.";
      btn.textContent = "🛡️ Переключить на «Публиковать с одобрения»";
    } else {
      badge.textContent = "🛡️ Публиковать с одобрения";
      badge.style.background = "#fff3cd";
      badge.style.color = "#7c5200";
      desc.textContent = "Ежедневные посты сначала приходят в Telegram Марине (@MarinaNew) и администратору черновиком с кнопками «Опубликовать», «Править», «Переделать», «Отменить» — и появляются здесь. В канал ничего не уходит без одобрения.";
      btn.textContent = "⚡ Переключить на «Одобрять автоматически»";
    }
    if (warn) {
      const notes = [];
      if (!botReady) notes.push("Telegram-бот (@Kod_uspex_bot) ещё не привязан к серверу уведомлений — пока бот не привязан, ежедневные посты продолжают выходить в обычном режиме, а отправка в Telegram заработает сразу после добавления токена бота.");
      if (!ghReady) notes.push("Кнопка «Переделать» и генерация нового поста ИИ по теме из админки заработают после добавления GH_DISPATCH_TOKEN; посты со своим текстом и фото создаются мгновенно уже сейчас.");
      warn.style.display = notes.length ? "" : "none";
      warn.innerHTML = notes.length ? "ℹ️ " + notes.map(esc).join("<br>ℹ️ ") : "";
    }
  }

  async function loadMedia(d, el) {
    if (!d.has_media) { el.style.display = "none"; return; }
    if (mediaUrls[d.id]) { el.src = mediaUrls[d.id]; return; }
    try {
      const b = await api("/admin/media?id=" + encodeURIComponent(d.id), null, true);
      mediaUrls[d.id] = URL.createObjectURL(b);
      if (d.media === "video") {
        const v = document.createElement("video");
        v.src = mediaUrls[d.id]; v.controls = true; v.muted = true; v.style.cssText = el.style.cssText;
        el.replaceWith(v);
      } else {
        el.src = mediaUrls[d.id];
      }
    } catch { el.style.display = "none"; }
  }

  function card(d) {
    const [label, bg] = ST[d.status] || [d.status, "#eee"];
    const open = ["pending", "scheduled", "waiting_reviewer", "created"].includes(d.status);
    const canDel = ["cancelled", "superseded"].includes(d.status);
    const mediaHtml = d.has_media
      ? '<div style="flex:0 0 210px"><img alt="" loading="lazy" style="width:100%;max-width:210px;aspect-ratio:4/5;object-fit:cover;border-radius:12px;background:#eee"></div>'
      : "";
    return '<div class="kb-box po-card" data-id="' + esc(d.id) + '" style="display:flex;gap:16px;flex-wrap:wrap;margin-bottom:14px">' +
      mediaHtml +
      '<div style="flex:1 1 320px;min-width:260px">' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px">' +
      '<span style="background:' + bg + ';padding:3px 10px;border-radius:999px;font-size:13px;font-weight:600">' + label + '</span>' +
      '<span style="font-size:13px;color:var(--muted)">' + esc(d.day) + (d.topic ? " · " + esc(d.topic) : "") + (d.media === "video" ? " · видео" : "") + '</span>' +
      (d.has_audio ? '<span style="background:#efe6fb;color:#5b3a8c;padding:3px 10px;border-radius:999px;font-size:13px" title="После публикации под видео ответом выйдет аудио-разбор">🎧 + аудио-разбор</span>' : "") +
      (d.publish_at && d.status === "scheduled" ? '<span style="font-size:13px;color:#1b4f9c">⏰ ' + esc(fmt(d.publish_at)) + ' (Алматы)</span>' : "") +
      (d.link ? ' <a href="' + esc(d.link) + '" target="_blank" style="font-size:13px">Открыть в канале ↗</a>' : "") +
      (d.audio_error ? '<span style="font-size:13px;color:#a33">⚠️ аудио-разбор не отправился</span>' : "") +
      '</div>' +
      '<div class="po-text" style="white-space:pre-wrap;font-size:14px;line-height:1.45;margin:8px 0">' + esc(d.text) + '</div>' +
      '<div class="po-edit" style="display:none;margin:8px 0"><textarea rows="7" maxlength="' + (d.media === "text" ? 4096 : 1024) + '" style="width:100%">' + esc(d.text) + '</textarea>' +
      '<div class="kb-row" style="margin-top:6px"><button type="button" class="btn sm po-save">💾 Сохранить</button><button type="button" class="btn ghost sm po-ecancel">Отмена</button></div></div>' +
      (open ? '<div class="kb-row" style="margin-top:10px">' +
        '<button type="button" class="btn sm" data-a="pub">✅ Опубликовать</button>' +
        '<button type="button" class="btn ghost sm" data-a="edit">✏️ Править</button>' +
        '<button type="button" class="btn ghost sm" data-a="redo">🔄 Переделать</button>' +
        '<button type="button" class="btn ghost sm" data-a="cancel">❌ Отменить</button></div>' : "") +
      (canDel ? '<div class="kb-row" style="margin-top:10px"><button type="button" class="btn ghost sm" data-a="del">🗑️ Удалить</button></div>' : "") +
      '</div></div>';
  }

  function render() {
    const list = drafts.filter((d) =>
      filter === "all" ? true :
      filter === "open" ? ["pending", "scheduled", "waiting_reviewer", "redo_requested", "created"].includes(d.status) :
      d.status === filter
    );
    const box = $("#poList");
    if (!box) return;
    if (!list.length) {
      box.innerHTML = '<p style="color:var(--muted)">Здесь пока пусто.</p>';
      return;
    }
    box.innerHTML = list.map(card).join("");
    list.forEach((d) => {
      const el = box.querySelector('.po-card[data-id="' + CSS.escape(d.id) + '"]');
      if (!el) return;
      const img = el.querySelector("img");
      if (img) loadMedia(d, img);
      el.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => act(d, b.dataset.a, el));
    });
  }

  async function act(d, a, el) {
    if (a === "edit") {
      el.querySelector(".po-text").style.display = "none";
      el.querySelector(".po-edit").style.display = "";
      el.querySelector(".po-ecancel").onclick = () => {
        el.querySelector(".po-edit").style.display = "none";
        el.querySelector(".po-text").style.display = "";
      };
      el.querySelector(".po-save").onclick = async () => {
        const text = el.querySelector(".po-edit textarea").value.trim();
        if (text.length < 5) return msg("Текст слишком короткий.", true);
        try {
          msg("Сохраняю…");
          const er = await api("/admin/edit", { id: d.id, text });
          if (er.draft) { const i = drafts.findIndex((x) => x.id === d.id); if (i >= 0) drafts[i] = er.draft; render(); }
          msg("✏️ Текст обновлён и синхронизирован с Telegram.");
        } catch (e) { msg(e.message, true); }
      };
      return;
    }
    if (a === "pub" && !confirm("Опубликовать этот пост в канал @koleso_uspeha прямо сейчас?")) return;
    if (a === "cancel" && !confirm("Отменить этот черновик?")) return;
    if (a === "del" && !confirm("Удалить этот черновик из списка?")) return;
    try {
      msg("Выполняю…");
      const endpoint = a === "pub" ? "/admin/publish" : a === "cancel" ? "/admin/cancel" : a === "del" ? "/admin/delete" : "/admin/redo";
      const r = await api(endpoint, { id: d.id });
      if (a === "del") { drafts = drafts.filter((x) => x.id !== d.id); render(); }
      else if (a === "cancel") { d.status = "cancelled"; render(); }
      else if (a === "pub") { d.status = "published"; d.link = r.link || d.link; render(); }
      else if (a === "redo") { d.status = "redo_requested"; render(); }
      msg(a === "pub" ? "✅ Опубликовано: " + (r.link || "") : a === "cancel" ? "❌ Черновик отменён." : a === "del" ? "🗑️ Удалено." : "🔄 Запущена подготовка нового варианта (1–3 минуты).");
    } catch (e) { msg(e.message, true); }
  }

  async function refresh(quiet) {
    if (!key()) return;
    try {
      if (!quiet) msg("Загружаю…");
      const j = await api("/admin/drafts");
      drafts = j.drafts || [];
      autoApprove = !!j.auto_approve;
      botReady = !!j.bot_configured;
      ghReady = !!j.gh_configured;
      renderMode();
      const revs = (j.reviewers || []).map((r) => r.username ? "@" + r.username : r.chat_id).join(", ");
      const revEl = $("#poReviewers");
      if (revEl) revEl.textContent = revs ? "Получатели в Telegram: " + revs : "Получатели в Telegram пока не подключились — Марине нужно один раз нажать /start в боте.";
      render();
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
        renderMode();
        msg(next ? "⚡ Включено: одобрять автоматически." : "🛡️ Включено: публиковать с одобрения.");
      } catch (e) { msg(e.message, true); } finally { $("#poModeBtn").disabled = false; }
    };
    $("#poFilters").querySelectorAll("button").forEach((b) => b.onclick = () => {
      filter = b.dataset.f;
      $("#poFilters").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
      render();
    });
    document.querySelectorAll('input[name="poDelivery"]').forEach((r) => r.onchange = () => {
      $("#poWhen").style.display = r.value === "schedule" && r.checked ? "" : "none";
    });
    $("#poMode").onchange = () => { $("#poTextWrap").style.display = $("#poMode").value === "text" ? "" : "none"; };
    $("#poCreate").onclick = async () => {
      const mode = $("#poMode").value;
      const delivery = (document.querySelector('input[name="poDelivery"]:checked') || { value: "review" }).value;
      const body = {
        topic: $("#poTopic").value.trim(),
        text: mode === "text" ? $("#poText").value.trim() : "",
        format: $("#poFormat").value,
        delivery,
      };
      if (mode === "topic" && !body.topic) return msg("Напишите тему поста.", true);
      if (mode === "text" && !body.text) return msg("Напишите текст поста.", true);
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
        msg("Создаю…");
        if (f) body.image_b64 = await fileToB64(f);
        const res = await api("/admin/create", body);
        if (res.instant) {
          if (res.draft) { drafts.unshift(res.draft); render(); }
          msg(delivery === "now" ? "✅ Пост опубликован: " + (res.link || "") : delivery === "schedule" ? "⏰ Пост запланирован и отправлен проверяющим." : "✅ Черновик создан и отправлен проверяющим.");
        } else {
          msg(delivery === "review" ? "⏳ Готовлю черновик — через 1–3 минуты он появится здесь и придёт в Telegram." : delivery === "now" ? "⏳ Готовлю пост и опубликую его в канал через 1–3 минуты." : "⏳ Готовлю пост — он будет запланирован и придёт в Telegram с пометкой времени.");
          setTimeout(() => refresh(true), 90000);
        }
        $("#poText").value = ""; $("#poTopic").value = ""; $("#poImage").value = "";
      } catch (err) { msg(err.message, true); } finally { $("#poCreate").disabled = false; }
    };
    const tab = $('#tabs [data-p="posts"]');
    if (tab) tab.addEventListener("click", () => {
      refresh();
      clearInterval(timer);
      timer = setInterval(() => {
        if ($("#p-posts").classList.contains("on") && !document.querySelector(".po-edit:not([style*='none']) textarea:focus")) refresh(true);
      }, 30000);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
