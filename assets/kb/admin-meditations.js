/* Админка → «🧘 Медитации»: добавление, загрузка аудио, редактирование, скрытие и порядок медитаций.
   Сохраняется в koleso-notify KV и сразу обновляется на сайте и в закрытой базе. */
(function () {
  "use strict";
  const root = document.getElementById("p-meds"); if (!root) return;
  const $ = (s) => root.querySelector(s), esc = window.KB.esc;
  const API = ((window.KB_CONFIG && window.KB_CONFIG.notifyEndpoint) || "https://koleso-notify.avtomaster24bot.workers.dev/").replace(/\/$/, "");
  const key = () => sessionStorage.getItem("ksj_m") || "";
  const abs = (u) => /^\/public\/media\//.test(u || "") ? API + u : String(u || "");
  let items = [], loaded = false, editId = "";

  async function api(path, opt) {
    opt = opt || {};
    const r = await fetch(API + path, {
      method: opt.method || "GET",
      headers: Object.assign({ Authorization: "Bearer " + key() }, opt.headers || {}),
      body: opt.body,
      cache: "no-store",
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ("Ошибка " + r.status));
    return j;
  }

  function msg(html, ok) {
    const el = $("#mdMsg");
    if (el) el.innerHTML = html ? '<div class="kb-note' + (ok ? " ok" : "") + '">' + html + "</div>" : "";
  }

  function resetForm() {
    editId = "";
    $("#mdFormTitle").textContent = "➕ Добавить медитацию";
    $("#mdTitle").value = "";
    $("#mdFormat").value = "audio";
    $("#mdTag").value = "";
    $("#mdDur").value = "";
    $("#mdAccess").value = "free";
    $("#mdSrc").value = "";
    $("#mdDesc").value = "";
    $("#mdCancel").style.display = "none";
    $("#mdUpInfo").textContent = "";
    syncFormat();
  }

  function fillForm(m) {
    editId = m.id;
    $("#mdFormTitle").textContent = "✏️ Редактировать медитацию";
    $("#mdTitle").value = m.title || "";
    $("#mdFormat").value = m.format === "video" ? "video" : "audio";
    $("#mdTag").value = m.tag || "";
    $("#mdDur").value = m.duration || "";
    $("#mdAccess").value = m.access === "baza" ? "baza" : "free";
    $("#mdSrc").value = m.src || "";
    $("#mdDesc").value = m.desc || "";
    $("#mdCancel").style.display = "";
    $("#mdUpInfo").textContent = "";
    syncFormat();
    root.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function syncFormat() {
    const isVid = $("#mdFormat").value === "video";
    $("#mdUploadWrap").style.display = isVid ? "none" : "";
    $("#mdSrc").placeholder = isVid ? "https://youtu.be/... или ссылка на VK Видео / RuTube / MP4" : "https://...mp3 или загрузите аудио кнопкой ниже";
  }

  function render() {
    const el = $("#mdList");
    if (!items.length) {
      el.innerHTML = '<p class="muted" style="margin:0">Медитаций пока нет — добавьте первую слева.</p>';
      return;
    }
    el.innerHTML = items.map((m, i) =>
      '<div class="md-row" data-i="' + i + '" style="border:1px solid var(--line);border-radius:14px;padding:14px;margin-bottom:10px;background:' + (m.hidden ? "#f7f3ee;opacity:.68" : "#fff") + '">' +
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px">' +
      '<span class="kb-tag">' + (m.format === "video" ? "🎬 Видео" : "🎧 Аудио") + (m.duration ? " · " + esc(m.duration) : "") + "</span>" +
      '<span class="kb-tag ' + (m.access === "baza" ? "lk" : "ok") + '">' + (m.access === "baza" ? "🔑 Только в базе" : "🌍 На главной") + "</span>" +
      (m.tag ? '<span class="kb-tag">' + esc(m.tag) + "</span>" : "") +
      (m.hidden ? '<span class="kb-tag">👁️ Скрыта</span>' : "") +
      "</div>" +
      '<div style="font-weight:700;font-size:16px">' + esc(m.title) + "</div>" +
      (m.desc ? '<div class="kb-small" style="margin:4px 0 8px">' + esc(m.desc) + "</div>" : "") +
      '<div class="kb-row" style="gap:6px;flex-wrap:wrap;margin-top:8px">' +
      (m.src ? '<button type="button" class="btn ghost sm" data-a="preview">▶ Проверить</button>' : "") +
      '<button type="button" class="btn ghost sm" data-a="edit">✏️ Изменить</button>' +
      '<button type="button" class="btn ghost sm" data-a="hide">' + (m.hidden ? "👁️ Показать" : "🙈 Скрыть") + "</button>" +
      (i > 0 ? '<button type="button" class="btn ghost sm" data-a="up">↑</button>' : "") +
      (i < items.length - 1 ? '<button type="button" class="btn ghost sm" data-a="down">↓</button>' : "") +
      '<button type="button" class="btn ghost sm" data-a="del" style="color:var(--accent-d)">🗑</button>' +
      '</div><div class="md-prev" style="display:none;margin-top:10px"></div></div>'
    ).join("");
  }

  async function save(okText) {
    try {
      const j = await api("/admin/meditations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      items = j.items || items;
      render();
      msg(okText || "Сохранено — изменения уже на сайте.", true);
    } catch (e) {
      msg("Ошибка сохранения: " + esc(e.message));
    }
  }

  async function load() {
    msg("Загружаю список медитаций…");
    try {
      const j = await api("/admin/meditations");
      items = j.items || [];
      loaded = true;
      render();
      msg("");
    } catch (e) {
      msg("Не удалось загрузить: " + esc(e.message));
    }
  }

  function init() {
    root.innerHTML =
      '<details class="hint-card"><summary>💡 Подсказка: как добавлять и настраивать медитации</summary><div class="hint-body">' +
      "<ul>" +
      "<li><b>Аудио:</b> можно загрузить MP3/M4A/OGG/WAV прямо с компьютера или телефона (до 20 МБ) кнопкой «📤 Загрузить аудио», либо вставить готовую прямую ссылку.</li>" +
      "<li><b>Видео:</b> выберите формат «🎬 Видео» и вставьте ссылку на YouTube, VK Видео, RuTube, Vimeo или MP4.</li>" +
      "<li><b>Доступ:</b> «Всем на главной» видят все посетители сайта в разделе «🧘 Медитации»; «Только в закрытой базе» открываются ученикам после входа по ключу на <code>baza.html</code> (а на главной появляется приглашение в базу).</li>" +
      "<li><b>Мгновенное обновление:</b> всё сохраняется сразу на сервер — публиковать на GitHub не нужно.</li>" +
      "</ul></div></details>" +
      '<div class="kb-g2" style="align-items:start;margin-top:16px">' +
      '<div class="kb-box"><h3 id="mdFormTitle" style="margin-top:0">➕ Добавить медитацию</h3>' +
      '<form id="mdForm">' +
      '<label>Название</label><input id="mdTitle" required placeholder="Например: Утренняя потоковая настройка">' +
      '<div class="kb-g2" style="gap:10px">' +
      '<div><label>Формат</label><select id="mdFormat"><option value="audio">🎧 Аудио</option><option value="video">🎬 Видео</option></select></div>' +
      '<div><label>Кому доступна</label><select id="mdAccess"><option value="free">🌍 Всем на главной</option><option value="baza">🔑 Только в закрытой базе</option></select></div>' +
      "</div>" +
      '<div class="kb-g2" style="gap:10px">' +
      '<div><label>Категория / тег</label><input id="mdTag" placeholder="Потоковая · Утро · Ресурс"></div>' +
      '<div><label>Длительность</label><input id="mdDur" placeholder="12 мин"></div>' +
      "</div>" +
      '<label>Ссылка на аудио или видео</label><input id="mdSrc" placeholder="https://...mp3 или загрузите аудио ниже">' +
      '<div id="mdUploadWrap" style="margin:6px 0 12px">' +
      '<input type="file" id="mdFile" accept="audio/*,.mp3,.m4a,.ogg,.wav,.aac" style="display:none">' +
      '<button type="button" class="btn ghost sm" id="mdUpBtn">📤 Загрузить аудио с устройства (до 20 МБ)</button>' +
      '<div id="mdUpInfo" class="kb-small" style="margin-top:6px"></div></div>' +
      '<label>Короткое описание</label><textarea id="mdDesc" rows="3" placeholder="О чём эта практика и когда её лучше слушать"></textarea>' +
      '<div class="kb-row" style="gap:10px;margin-top:12px"><button type="submit" class="btn">💾 Сохранить медитацию</button><button type="button" class="btn ghost sm" id="mdCancel" style="display:none">Отмена</button></div>' +
      '</form><div id="mdMsg" style="margin-top:12px"></div></div>' +
      '<div class="kb-box"><div class="kb-row" style="justify-content:space-between;margin-bottom:12px"><h3 style="margin:0">🧘 Список медитаций</h3><button type="button" class="btn ghost sm" id="mdReload">🔄 Обновить</button></div>' +
      '<div id="mdList"><p class="muted">Откройте вкладку после входа, чтобы загрузить список.</p></div></div></div>';

    $("#mdFormat").onchange = syncFormat;
    $("#mdCancel").onclick = resetForm;
    $("#mdReload").onclick = load;

    $("#mdUpBtn").onclick = () => $("#mdFile").click();
    $("#mdFile").onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      if (file.size > 20 * 1024 * 1024) {
        $("#mdUpInfo").textContent = "Файл больше 20 МБ — сожмите аудио или вставьте прямую ссылку.";
        e.target.value = "";
        return;
      }
      $("#mdUpInfo").textContent = "Загружаю " + file.name + "…";
      $("#mdUpBtn").disabled = true;
      try {
        const ct = file.type || "audio/mpeg";
        const j = await api("/admin/meditations/upload", {
          method: "POST",
          headers: { "Content-Type": ct },
          body: file,
        });
        $("#mdSrc").value = j.url;
        $("#mdUpInfo").textContent = "✅ Загружено (" + Math.max(1, Math.round(file.size / 1024)) + " КБ). Нажмите «Сохранить медитацию».";
      } catch (err) {
        $("#mdUpInfo").textContent = "Ошибка загрузки: " + err.message;
      } finally {
        $("#mdUpBtn").disabled = false;
        e.target.value = "";
      }
    };

    $("#mdForm").onsubmit = async (ev) => {
      ev.preventDefault();
      const title = $("#mdTitle").value.trim();
      if (!title) return;
      const obj = {
        id: editId || ("med-" + Date.now().toString(36)),
        title,
        format: $("#mdFormat").value === "video" ? "video" : "audio",
        tag: $("#mdTag").value.trim(),
        duration: $("#mdDur").value.trim(),
        access: $("#mdAccess").value === "baza" ? "baza" : "free",
        src: $("#mdSrc").value.trim(),
        desc: $("#mdDesc").value.trim(),
        hidden: editId ? !!((items.find((x) => x.id === editId) || {}).hidden) : false,
      };
      const i = items.findIndex((x) => x.id === obj.id);
      if (i >= 0) items[i] = obj; else items.push(obj);
      render(); resetForm();
      await save("Медитация сохранена — изменения уже на сайте.");
    };

    $("#mdList").addEventListener("click", async (e) => {
      const b = e.target.closest("button[data-a]"); if (!b) return;
      const row = b.closest(".md-row"), i = +row.dataset.i, m = items[i], a = b.dataset.a;
      if (!m) return;
      if (a === "edit") { fillForm(m); return; }
      if (a === "preview") {
        const box = row.querySelector(".md-prev");
        if (box.style.display !== "none") { box.style.display = "none"; box.innerHTML = ""; return; }
        const src = abs(m.src);
        box.style.display = "";
        box.innerHTML = m.format === "video"
          ? '<a class="btn ghost sm" target="_blank" rel="noopener" href="' + esc(src) + '">Открыть видео ↗</a>'
          : '<audio controls preload="metadata" style="width:100%" src="' + esc(src) + '"></audio>';
        return;
      }
      if (a === "hide") { m.hidden = !m.hidden; render(); await save(m.hidden ? "Медитация скрыта." : "Медитация снова видна."); }
      else if (a === "up" && i > 0) { [items[i - 1], items[i]] = [items[i], items[i - 1]]; render(); await save("Порядок сохранён."); }
      else if (a === "down" && i < items.length - 1) { [items[i + 1], items[i]] = [items[i], items[i + 1]]; render(); await save("Порядок сохранён."); }
      else if (a === "del") { if (!confirm("Удалить медитацию «" + m.title + "»?")) return; items.splice(i, 1); render(); await save("Медитация удалена."); }
    });

    const tab = document.querySelector('#tabs button[data-p="meds"]');
    if (tab) tab.addEventListener("click", () => { if (!loaded && key()) load(); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
