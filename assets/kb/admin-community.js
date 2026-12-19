/* Админка → «✨ Клуб и группа»: управление ссылками и описаниями закрытого клуба и закрытой группы.
   Сохраняется в koleso-notify KV и сразу обновляется на сайте без публикации на GitHub. */
(function () {
  "use strict";
  const root = document.getElementById("p-community"); if (!root) return;
  const $ = (s) => root.querySelector(s), esc = window.KB.esc;
  const API = ((window.KB_CONFIG && window.KB_CONFIG.notifyEndpoint) || "https://koleso-notify.avtomaster24bot.workers.dev/").replace(/\/$/, "");
  const key = () => sessionStorage.getItem("ksj_m") || "";
  let loaded = false;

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
    const el = $("#cmMsg");
    if (el) el.innerHTML = html ? '<div class="kb-note' + (ok ? " ok" : "") + '">' + html + "</div>" : "";
  }

  function fill(data) {
    const c = (data && data.club) || {}, g = (data && data.group) || {};
    $("#cmClubUrl").value = c.url || "";
    $("#cmClubTitle").value = c.title || "";
    $("#cmClubSub").value = c.subtitle || "";
    $("#cmClubBtn").value = c.btnText || "";
    $("#cmClubDesc").value = c.description || "";
    $("#cmClubBullets").value = Array.isArray(c.bullets) ? c.bullets.join("\n") : "";
    $("#cmClubNote").value = c.note || "";

    $("#cmGrpUrl").value = g.url || "";
    $("#cmGrpTitle").value = g.title || "";
    $("#cmGrpSub").value = g.subtitle || "";
    $("#cmGrpBtn").value = g.btnText || "";
    $("#cmGrpDesc").value = g.description || "";
    $("#cmGrpBullets").value = Array.isArray(g.bullets) ? g.bullets.join("\n") : "";
    $("#cmGrpPrompt").value = g.marinaPrompt || "";
    $("#cmClubState").textContent = c.url ? "✅ Ссылка активна" : "⏳ Ссылка пока не задана (кнопка ведёт к Марине @MarinaNew)";
    $("#cmGrpState").textContent = g.url ? "✅ Ссылка активна" : "⏳ Ссылка не задана";
  }

  async function load() {
    msg("Загружаю настройки клуба и группы…");
    try {
      const j = await api("/admin/community");
      fill(j.community);
      loaded = true;
      msg("");
    } catch (e) {
      msg("Не удалось загрузить: " + esc(e.message));
    }
  }

  async function save() {
    const lines = (v) => String(v || "").split("\n").map((x) => x.trim()).filter(Boolean);
    const payload = {
      club: {
        url: $("#cmClubUrl").value.trim(),
        title: $("#cmClubTitle").value.trim(),
        subtitle: $("#cmClubSub").value.trim(),
        btnText: $("#cmClubBtn").value.trim(),
        description: $("#cmClubDesc").value.trim(),
        bullets: lines($("#cmClubBullets").value),
        note: $("#cmClubNote").value.trim(),
      },
      group: {
        url: $("#cmGrpUrl").value.trim(),
        title: $("#cmGrpTitle").value.trim(),
        subtitle: $("#cmGrpSub").value.trim(),
        btnText: $("#cmGrpBtn").value.trim(),
        description: $("#cmGrpDesc").value.trim(),
        bullets: lines($("#cmGrpBullets").value),
        marinaPrompt: $("#cmGrpPrompt").value.trim(),
      },
    };
    const btn = $("#cmSave");
    btn.disabled = true; btn.textContent = "Сохраняю…";
    try {
      const j = await api("/admin/community", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      fill(j.community);
      msg("Сохранено — изменения уже работают на сайте.", true);
    } catch (e) {
      msg("Ошибка сохранения: " + esc(e.message));
    } finally {
      btn.disabled = false; btn.textContent = "💾 Сохранить изменения";
    }
  }

  async function resetDefaults() {
    if (!confirm("Сбросить тексты и ссылки клуба и группы к стандартным?")) return;
    try {
      const j = await api("/admin/community", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reset: true }),
      });
      fill(j.community);
      msg("Сброшено к стандартным настройкам.", true);
    } catch (e) {
      msg("Ошибка: " + esc(e.message));
    }
  }

  function init() {
    root.innerHTML =
      '<details class="hint-card"><summary>💡 Подсказка: как управлять закрытым клубом и группой</summary><div class="hint-body">' +
      "<ul>" +
      "<li><b>Мгновенное обновление:</b> все изменения здесь сохраняются сразу на сервер сайта — нажимать «Опубликовать на GitHub» не нужно.</li>" +
      "<li><b>Закрытый клуб:</b> вставьте пригласительную ссылку (например, <code>https://t.me/+...</code>) и нажмите «Сохранить» — кнопка в закрытый клуб на сайте сразу начнёт вести по ней. Пока ссылка пустая, кнопка аккуратно открывает связь с Мариной (@MarinaNew).</li>" +
      "<li><b>Закрытая группа:</b> при нажатии на кнопку на сайте открывается описание, кнопка «Вступить в группу» и блок «Написать сообщение Марине». И ссылку, и описание, и готовый текст сообщения можно менять здесь в любой момент.</li>" +
      "</ul></div></details>" +
      '<div class="kb-g2" style="align-items:start;margin-top:16px">' +
      '<div class="kb-box"><h3 style="margin-top:0">✨ Закрытый клуб</h3>' +
      '<p id="cmClubState" class="kb-small" style="margin:0 0 10px;color:var(--green);font-weight:600"></p>' +
      '<label>Ссылка на закрытый клуб (Telegram / сайт)</label><input id="cmClubUrl" placeholder="https://t.me/+... (оставьте пустым, если пока без ссылки)">' +
      '<label>Заголовок</label><input id="cmClubTitle">' +
      '<label>Короткое описание на главной странице</label><textarea id="cmClubSub" rows="2"></textarea>' +
      '<label>Текст кнопки вступления</label><input id="cmClubBtn">' +
      '<label>Подробное описание в окне клуба</label><textarea id="cmClubDesc" rows="4"></textarea>' +
      '<label>Пункты «Что ждёт вас в клубе» (каждый с новой строки)</label><textarea id="cmClubBullets" rows="4"></textarea>' +
      '<label>Короткая подсказка под кнопкой</label><input id="cmClubNote">' +
      "</div>" +
      '<div class="kb-box"><h3 style="margin-top:0">💬 Закрытая группа</h3>' +
      '<p id="cmGrpState" class="kb-small" style="margin:0 0 10px;color:var(--green);font-weight:600"></p>' +
      '<label>Ссылка на закрытую группу</label><input id="cmGrpUrl" placeholder="https://t.me/+...">' +
      '<label>Заголовок</label><input id="cmGrpTitle">' +
      '<label>Короткое описание на главной странице</label><textarea id="cmGrpSub" rows="2"></textarea>' +
      '<label>Текст кнопки вступления</label><input id="cmGrpBtn">' +
      '<label>Подробное описание в окне группы</label><textarea id="cmGrpDesc" rows="4"></textarea>' +
      '<label>Пункты «Что внутри группы» (каждый с новой строки)</label><textarea id="cmGrpBullets" rows="4"></textarea>' +
      '<label>Готовый текст сообщения Марине (после нажатия «Написать Марине»)</label><textarea id="cmGrpPrompt" rows="2"></textarea>' +
      "</div></div>" +
      '<div class="kb-box" style="margin-top:16px"><div class="kb-row" style="gap:10px;flex-wrap:wrap">' +
      '<button type="button" class="btn" id="cmSave">💾 Сохранить изменения</button>' +
      '<button type="button" class="btn ghost sm" id="cmReload">🔄 Загрузить с сервера</button>' +
      '<button type="button" class="btn ghost sm" id="cmReset">↩️ Стандартные тексты</button>' +
      '</div><div id="cmMsg" style="margin-top:12px"></div></div>';

    $("#cmSave").onclick = save;
    $("#cmReload").onclick = load;
    $("#cmReset").onclick = resetDefaults;

    const tab = document.querySelector('#tabs button[data-p="community"]');
    if (tab) tab.addEventListener("click", () => { if (!loaded && key()) load(); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
