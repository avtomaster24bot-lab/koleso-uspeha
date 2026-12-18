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
      parts.push("Пост дня собирается в 09:00 по Алматы; в авторежиме с 09:00 он виден здесь как «ждёт своего часа» и сам выходит в 10:00 (до этого его можно поправить, отменить или выпустить сразу), а в режиме с одобрения — ждёт нажатия «Опубликовать» здесь или в Telegram.");
      q.textContent = parts.join(" ");
    }
    if (warn) {
      const notes = [];
      if (!botReady) notes.push("Telegram-бот (@Kod_uspex_bot) ещё не привязан к серверу уведомлений — пока бот не привязан, ежедневные посты продолжают выходить в обычном режиме, а отправка в Telegram заработает сразу после добавления токена бота.");
      if (!ghReady) notes.push("Кнопка «Переделать» и генерация нового поста ИИ по теме из админки заработают после добавления GH_DISPATCH_TOKEN; посты со своим текстом и фото создаются мгновенно уже сейчас.");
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
      '<span class="po-status" style="background:' + bg + ';color:' + fg + ';padding:4px 12px;border-radius:999px;font-size:13px;font-weight:700">' + esc(label) + '</span>' +
      '<span style="font-size:13px;color:var(--muted)">' + esc(d.day) + (d.topic ? " · " + esc(d.topic) : "") + (d.media === "video" ? " · видео" : d.media === "text" ? " · текст" : d.has_media ? " · фото" : "") + '</span>' +
      (d.has_audio ? '<span style="background:#efe6fb;color:#5b3a8c;padding:3px 10px;border-radius:999px;font-size:13px" title="После публикации под видео ответом выйдет аудио-разбор">🎧 + аудио-разбор</span>' : "") +
      (d.link ? ' <a href="' + esc(d.link) + '" target="_blank" style="font-size:13px">Открыть в канале ↗</a>' : "") +
      (d.audio_error ? '<span style="font-size:13px;color:#a33">⚠️ аудио-разбор не отправился</span>' : "") +
      '</div>' +
      '<div style="background:#eef4ea;border-radius:12px;padding:8px"><div style="font-size:12px;font-weight:700;color:#2b5278;margin-bottom:4px">Код счастливой жизни · @koleso_uspeha</div>' +
      '<div class="po-text" style="white-space:pre-wrap;word-wrap:break-word;font-size:14px;line-height:1.45;background:#fff;border-radius:10px;padding:8px 10px">' + tgHtml(d.text) + '</div></div>' +
      '<div class="po-audio"></div>' +
      '<div class="po-edit" style="display:none;margin:8px 0"><textarea rows="7" maxlength="' + (d.media === "text" ? 4096 : 1024) + '" style="width:100%">' + esc(d.text) + '</textarea>' +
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
    return !!document.querySelector(".po-edit:not([style*='none']) textarea:focus") || !!document.querySelector(".po-card .po-edit textarea:focus");
  }

  async function act(d, a, el) {
    if (a === "edit") {
      el.querySelector(".po-text").style.display = "none";
      el.querySelector(".po-edit").style.display = "";
      el.querySelector(".po-edit textarea").focus();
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
          if (er.draft) { const i = drafts.findIndex((x) => x.id === d.id); if (i >= 0) drafts[i] = er.draft; }
          render();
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
      const sig = JSON.stringify([nd.map((d) => [d.id, d.status, d.text, d.has_media, d.has_audio, d.publish_at, d.link, d.audio_error]), !!j.auto_approve]);
      autoApprove = !!j.auto_approve;
      botReady = !!j.bot_configured;
      ghReady = !!j.gh_configured;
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
    const mode = $("#poMode").value;
    const format = $("#poFormat").value;
    const f = $("#poImage").files[0];
    const delivery = (document.querySelector('input[name="poDelivery"]:checked') || { value: "review" }).value;
    const topic = $("#poTopic").value.trim();
    const text = $("#poText").value;
    const mb = $("#poPvMedia");
    if (pvUrl) { URL.revokeObjectURL(pvUrl); pvUrl = ""; }
    const isVidFile = f && /^video\//.test(f.type);
    if (f) {
      pvUrl = URL.createObjectURL(f);
      mb.innerHTML = isVidFile
        ? '<video src="' + pvUrl + '" controls playsinline preload="metadata" style="width:100%;max-height:420px;background:#000;display:block"></video>'
        : '<img src="' + pvUrl + '" alt="" style="width:100%;max-height:420px;object-fit:contain;background:#f3eee7;display:block">';
    } else if (mode === "topic" || format === "video") {
      mb.innerHTML = '<div style="aspect-ratio:4/5;max-height:360px;background:linear-gradient(135deg,#e8dccb,#f6efe6);display:flex;align-items:center;justify-content:center;text-align:center;color:#7a6a58;font-size:14px;padding:12px">' +
        (format === "video" || mode === "topic" ? "🎬 " : "🖼 ") + (mode === "topic" ? "Бот сделает " + (format === "video" ? "видео" : "картинку") + " по теме" + (topic ? " «" + esc(topic) + "»" : "") : "Видео") + "</div>";
    } else mb.innerHTML = "";
    const hasMedia = !!f || mode === "topic" || format === "video";
    const tb = $("#poPvText");
    if (mode === "text") {
      tb.innerHTML = text.trim() ? tgHtml(text) : '<span style="color:#9aa">Здесь появится текст поста — начните печатать…</span>';
    } else {
      tb.innerHTML = '<span style="color:#7a6a58">✍️ Текст напишет бот' + (topic ? " по теме «" + esc(topic) + "»" : " по указанной теме") + ". Готовый пост появится в ленте ниже" + (delivery === "review" ? " и придёт в Telegram на одобрение." : ".") + "</span>";
    }
    const c = $("#poPvCount");
    if (mode === "text") {
      const n = text.length, lim = hasMedia ? 1024 : 4096;
      c.innerHTML = "Символов: " + n + " из " + lim + (hasMedia ? " (подпись к фото/видео)" : "") +
        (n > lim ? ' <b style="color:#a33">⚠️ Слишком длинно — Telegram обрежет текст до ' + lim + " символов.</b>" : "");
    } else c.textContent = "";
    const b = $("#poPvBadge");
    let t = "", bg = "#fff3cd", fg = "#7c5200";
    if (delivery === "now") { t = "🚀 После «Создать»: опубликуется сразу в @koleso_uspeha"; bg = "#d9f2e3"; fg = "#1b5e20"; }
    else if (delivery === "schedule") {
      const v = $("#poWhen").value;
      if (v) {
        const iso = new Date(v + ":00+05:00").toISOString();
        t = "⏰ После «Создать»: встанет в очередь и выйдет автоматически " + fmt(iso) + " Алматы";
      } else t = "⏰ После «Создать»: встанет в очередь — укажите дату и время (Алматы)";
      bg = "#e0ecff"; fg = "#1b4f9c";
    } else t = "⏳ После «Создать»: уйдёт Марине на одобрение" + (autoApprove ? " (выбрано вручную, хотя включена автопубликация)" : "");
    if (mode === "topic" || format === "video") t += ". Подготовка займёт 1–3 минуты";
    b.textContent = t; b.style.background = bg; b.style.color = fg;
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
    $("#poMode").onchange = () => { $("#poTextWrap").style.display = $("#poMode").value === "text" ? "" : "none"; updatePreview(); };
    ["#poText", "#poTopic", "#poWhen"].forEach((s) => { const e = $(s); if (e) e.addEventListener("input", updatePreview); });
    ["#poImage", "#poFormat", "#poWhen"].forEach((s) => { const e = $(s); if (e) e.addEventListener("change", updatePreview); });
    updatePreview();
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
          if (res.draft) { drafts.unshift(res.draft); render(); renderMode(); }
          msg(delivery === "now" ? "✅ Пост опубликован: " + (res.link || "") : delivery === "schedule" ? "⏰ Пост запланирован — он в блоке «📬 Ближайшие к публикации»." : "✅ Черновик создан и отправлен проверяющим — он в блоке «📬 Ближайшие к публикации».");
        } else {
          msg(delivery === "review" ? "⏳ Готовлю черновик — через 1–3 минуты он появится здесь и придёт в Telegram." : delivery === "now" ? "⏳ Готовлю пост и опубликую его в канал через 1–3 минуты." : "⏳ Готовлю пост — он будет запланирован и придёт в Telegram с пометкой времени.");
          setTimeout(() => refresh(true), 90000);
        }
        $("#poText").value = ""; $("#poTopic").value = ""; $("#poImage").value = "";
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
