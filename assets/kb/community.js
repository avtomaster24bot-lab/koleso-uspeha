/* Закрытый клуб и закрытая группа «Код счастливой жизни».
   Загружает тексты и ссылки из koleso-notify (GET /public/community) с мгновенным fallback по умолчанию. */
window.KBCommunity = (function () {
  "use strict";
  const KB = window.KB || {};
  const C = window.KB_CONFIG || {};
  const API = (C.notifyEndpoint || "https://koleso-notify.avtomaster24bot.workers.dev/").replace(/\/$/, "");
  const esc = KB.esc || ((s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
  const tgLink = KB.tgLink || ((t) => "https://t.me/MarinaNew" + (t ? "?text=" + encodeURIComponent(t) : ""));
  const notify = KB.notify || (async (_type, text) => { window.open(tgLink(text), "_blank"); return { via: "telegram" }; });

  const DEFAULTS = {
    club: {
      title: "Закрытый клуб «Код счастливой жизни»",
      subtitle: "Пространство регулярной внутренней работы вместе с Мариной Степановой: потоковые медитации каждый понедельник и групповые «Разборы», которые проходят только в клубе.",
      description: "Закрытый клуб — это живой ритм поддержки и ясности. Каждую неделю вы возвращаетесь в контакт с собой, разбираете реальные запросы с Мариной и замечаете, как внутренние сдвиги отражаются в деньгах, решениях и отношениях.",
      bullets: [
        "Потоковые медитации каждый понедельник — мягкая настройка состояния и ума на неделю",
        "Групповые «Разборы» — живая диагностика запросов, доступная только участникам клуба",
        "Тёплая закрытая среда без осуждения, где можно задать свой вопрос и быть услышанным",
        "Регулярная опора вместо разовых рывков — перемены закрепляются спокойно и естественно"
      ],
      url: "",
      btnText: "Вступить в закрытый клуб",
      note: "Если нужна помощь со вступлением или есть вопросы по формату — напишите Марине в Telegram."
    },
    group: {
      title: "Закрытая группа «Код счастливой жизни»",
      subtitle: "Живое камерное пространство поддержки, практик и общения рядом с Мариной Степановой.",
      description: "Это закрытая Telegram-группа для тех, кому важно не оставаться наедине со своими мыслями и вопросами. Здесь бережно делятся состояниями, получают короткие практики и тёплую обратную связь от Марины и единомышленников. Всё, что происходит внутри, остаётся в кругу группы.",
      bullets: [
        "Живое общение и поддержка в безопасном кругу без оценки и «советов свысока»",
        "Короткие практики, вопросы на осознание и наблюдения от Марины",
        "Возможность задать свой вопрос и получить бережный взгляд со стороны",
        "Анонсы ближайших встреч, разборов и новых материалов раньше всех"
      ],
      url: "https://t.me/+NuSzbJ2MtC8yYjky",
      btnText: "Вступить в группу",
      marinaPrompt: "Здравствуйте, Марина! Я вступаю в закрытую группу «Код счастливой жизни» — буду рад(а) познакомиться и узнать, с чего лучше начать."
    }
  };

  let state = JSON.parse(JSON.stringify(DEFAULTS));
  let loaded = false;

  function injectStyles() {
    if (document.getElementById("kbCommCss")) return;
    const st = document.createElement("style");
    st.id = "kbCommCss";
    st.textContent =
      ".comm-grid{display:grid;grid-template-columns:1.15fr 1fr;gap:20px;align-items:stretch}" +
      "@media(max-width:860px){.comm-grid{grid-template-columns:1fr}}" +
      ".comm-club{background:linear-gradient(145deg,#3a261f 0%,#261813 100%);color:#fff;border-radius:22px;padding:30px 28px;display:flex;flex-direction:column;justify-content:space-between;gap:16px;box-shadow:0 18px 44px -20px rgba(43,36,32,.48);position:relative;overflow:hidden}" +
      ".comm-club:before{content:'';position:absolute;right:-40px;top:-40px;width:190px;height:190px;border-radius:50%;background:radial-gradient(circle,rgba(247,215,154,.22),transparent 70%);pointer-events:none}" +
      ".comm-club .comm-eyebrow{display:inline-block;align-self:flex-start;padding:5px 12px;border-radius:999px;background:rgba(247,215,154,.16);color:#f7d79a;font-size:13px;font-weight:700;letter-spacing:.04em}" +
      ".comm-club h2{color:#fff;margin:0;font-size:clamp(24px,3.2vw,34px)}" +
      ".comm-club p{color:#e9dcd2;margin:0;font-size:16px;line-height:1.58}" +
      ".comm-group{background:#fff;border:1px solid var(--line);border-radius:22px;padding:30px 28px;display:flex;flex-direction:column;justify-content:space-between;gap:16px;box-shadow:var(--sh)}" +
      ".comm-group .comm-eyebrow{display:inline-block;align-self:flex-start;padding:5px 12px;border-radius:999px;background:#f7e8dc;color:var(--accent-d);font-size:13px;font-weight:700;letter-spacing:.04em}" +
      ".comm-group h2{margin:0;font-size:clamp(23px,3vw,31px)}" +
      ".comm-group p{color:#4a3f38;margin:0;font-size:16px;line-height:1.58}" +
      ".btn-sun{background:linear-gradient(135deg,#f7d79a,#e5b567);color:#2b2420!important;border:0;font-weight:800}" +
      ".btn-sun:hover{filter:brightness(1.04);transform:translateY(-1px)}" +
      ".comm-modal .kb-box{max-width:640px;padding:28px 26px}" +
      ".comm-bullets{list-style:none;padding:0;margin:12px 0 18px;display:grid;gap:9px}" +
      ".comm-bullets li{position:relative;padding-left:24px;font-size:15px;line-height:1.5;color:#3d332d}" +
      ".comm-bullets li:before{content:'✦';position:absolute;left:0;top:0;color:var(--accent);font-weight:700}" +
      ".comm-step-box{background:#fffaf3;border:1px solid #ead9c4;border-radius:16px;padding:16px 18px;margin-top:16px;transition:box-shadow .25s,border-color .25s}" +
      ".comm-step-box.pulse{border-color:var(--accent);box-shadow:0 0 0 3px rgba(200,85,61,.18)}" +
      ".comm-desc{white-space:pre-line;font-size:15.5px;line-height:1.62;color:#3d332d;margin:10px 0 14px}";
    document.head.appendChild(st);
  }

  function applyToDom() {
    const c = state.club, g = state.group;
    const set = (id, text) => { const el = document.getElementById(id); if (el && text != null) el.textContent = text; };
    set("commClubTitle", c.title);
    set("commClubSub", c.subtitle);
    set("commGroupTitle", g.title);
    set("commGroupSub", g.subtitle);
    document.querySelectorAll("[data-club-direct]").forEach((a) => {
      if (c.url) { a.href = c.url; a.textContent = c.btnText || "Вступить в закрытый клуб"; }
    });
  }

  async function load() {
    try {
      const r = await fetch(API + "/public/community", { cache: "no-store" });
      if (!r.ok) return;
      const j = await r.json();
      if (j && j.ok && j.community) {
        state = {
          club: Object.assign({}, DEFAULTS.club, j.community.club || {}),
          group: Object.assign({}, DEFAULTS.group, j.community.group || {}),
        };
        loaded = true;
        applyToDom();
      }
    } catch (_) {}
  }

  function ensureModal(id) {
    let m = document.getElementById(id);
    if (m) return m;
    m = document.createElement("div");
    m.className = "kb-modal comm-modal";
    m.id = id;
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.innerHTML = '<div class="kb-box"><button type="button" class="kb-x" aria-label="Закрыть">×</button><div class="comm-body"></div></div>';
    m.querySelector(".kb-x").onclick = () => m.classList.remove("open");
    m.addEventListener("click", (e) => { if (e.target === m) m.classList.remove("open"); });
    document.body.appendChild(m);
    return m;
  }

  function bulletsHtml(arr) {
    if (!Array.isArray(arr) || !arr.length) return "";
    return '<ul class="comm-bullets">' + arr.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>";
  }

  function openClub() {
    injectStyles();
    const m = ensureModal("kbClubModal");
    const body = m.querySelector(".comm-body");
    const c = state.club;
    const hasLink = !!String(c.url || "").trim();
    const tgText = "Здравствуйте, Марина! Хочу вступить в закрытый клуб «Код счастливой жизни». Подскажите, пожалуйста, как присоединиться.";

    body.innerHTML =
      '<span class="kicker" style="margin-bottom:6px">✨ Закрытый клуб</span>' +
      '<h2 style="font-size:clamp(24px,4vw,34px);margin-bottom:8px">' + esc(c.title) + "</h2>" +
      (c.description ? '<p class="comm-desc">' + esc(c.description) + "</p>" : "") +
      (c.bullets && c.bullets.length ? '<h3 style="font-size:19px;margin:14px 0 6px">Что ждёт вас в клубе</h3>' + bulletsHtml(c.bullets) : "") +
      '<div class="comm-step-box">' +
      (hasLink
        ? '<a class="btn" style="width:100%;text-align:center;margin-bottom:10px" target="_blank" rel="noopener" href="' + esc(c.url) + '">✨ ' + esc(c.btnText || "Вступить в закрытый клуб") + "</a>" +
          '<a class="btn ghost" style="width:100%;text-align:center;margin-bottom:12px" target="_blank" rel="noopener" href="' + esc(tgLink(tgText)) + '">💬 Написать Марине (@MarinaNew)</a>'
        : '<a class="btn" style="width:100%;text-align:center;margin-bottom:12px" target="_blank" rel="noopener" href="' + esc(tgLink(tgText)) + '">💬 ' + esc(c.btnText || "Вступить через Telegram") + "</a>") +
      (c.note ? '<p class="small muted" style="margin:0 0 12px">' + esc(c.note) + "</p>" : "") +
      '<details style="margin-top:4px"><summary style="cursor:pointer;font-weight:700;font-size:14.5px;color:#5c3d28">✉️ Оставить заявку Марине прямо здесь</summary>' +
      '<form id="kbClubForm" class="kb-form" style="margin-top:10px">' +
      '<div class="kb-g2" style="gap:10px"><input name="name" required placeholder="Ваше имя" style="margin:0"><input name="contact" required placeholder="Telegram (@ник) или телефон" style="margin:0"></div>' +
      '<button type="submit" class="btn" style="width:100%;margin-top:10px" id="kbClubSub">✨ Отправить заявку Марине</button></form>' +
      '<div id="kbClubRes" style="margin-top:10px;font-size:14px"></div></details></div>';

    const form = body.querySelector("#kbClubForm");
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const name = form.name.value.trim(), contact = form.contact.value.trim();
      if (!name || !contact) return;
      const btn = body.querySelector("#kbClubSub"), res = body.querySelector("#kbClubRes");
      btn.disabled = true; btn.textContent = "Отправляю…";
      const text = "✨ Заявка в закрытый клуб «Код счастливой жизни»\nИмя: " + name + "\nКонтакт: " + contact;
      const r = await notify("club", text, { name, contact });
      res.innerHTML = '<div class="kb-note ok">' + (r.via === "bot" ? "Заявка отправлена Марине! Она свяжется с вами в Telegram." : "Текст заявки скопирован и открыт в Telegram — отправьте сообщение Марине.") + "</div>";
      form.reset(); btn.disabled = false; btn.textContent = "✨ Отправить заявку Марине";
    };
    m.classList.add("open");
    if (!loaded) load().then(() => { if (m.classList.contains("open")) openClub(); });
  }

  function openGroup() {
    injectStyles();
    const m = ensureModal("kbGroupModal");
    const body = m.querySelector(".comm-body");
    const g = state.group;
    const hasLink = !!String(g.url || "").trim();
    const prompt = g.marinaPrompt || DEFAULTS.group.marinaPrompt;

    body.innerHTML =
      '<span class="kicker" style="margin-bottom:6px">💬 Закрытая группа</span>' +
      '<h2 style="font-size:clamp(24px,4vw,34px);margin-bottom:8px">' + esc(g.title) + "</h2>" +
      (g.description ? '<p class="comm-desc">' + esc(g.description) + "</p>" : "") +
      (g.bullets && g.bullets.length ? '<h3 style="font-size:19px;margin:14px 0 6px">Что внутри группы</h3>' + bulletsHtml(g.bullets) : "") +
      '<div class="comm-step-box" style="margin-top:14px">' +
      '<div style="font-size:13px;font-weight:700;color:var(--accent-d);text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px">Шаг 1 · Перейти в Telegram</div>' +
      (hasLink
        ? '<a id="kbGrpJoin" class="btn" style="width:100%;text-align:center" target="_blank" rel="noopener" href="' + esc(g.url) + '">💬 ' + esc(g.btnText || "Вступить в группу") + "</a>"
        : '<p class="small muted" style="margin:0">Ссылка на группу обновляется — напишите Марине ниже, и она пришлёт приглашение.</p>') +
      '<div id="kbGrpJoinedNote" style="display:none;margin-top:10px" class="kb-note ok">Группа открылась в новой вкладке! Теперь напишите Марине пару слов ниже — она встретит вас и подскажет, с чего начать.</div>' +
      "</div>" +
      '<div class="comm-step-box" id="kbGrpMarinaBox">' +
      '<div style="font-size:13px;font-weight:700;color:var(--green);text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px">Шаг 2 · Сообщение Марине</div>' +
      '<p class="small muted" style="margin:0 0 10px">После вступления напишите Марине — можно в один клик через Telegram или прямо с сайта.</p>' +
      '<a class="btn ghost" style="width:100%;text-align:center;margin-bottom:12px" target="_blank" rel="noopener" href="' + esc(tgLink(prompt)) + '">✉️ Написать Марине в Telegram (@MarinaNew)</a>' +
      '<form id="kbGrpForm" class="kb-form">' +
      '<div class="kb-g2" style="gap:10px"><input name="name" required placeholder="Ваше имя" style="margin:0"><input name="contact" required placeholder="Ваш Telegram (@ник) или телефон" style="margin:0"></div>' +
      '<textarea name="note" rows="2" placeholder="Короткое сообщение Марине (необязательно)" style="margin:10px 0 0"></textarea>' +
      '<button type="submit" class="btn" style="width:100%;margin-top:10px" id="kbGrpSub">✉️ Отправить сообщение Марине</button></form>' +
      '<div id="kbGrpRes" style="margin-top:10px;font-size:14px"></div></div>';

    const joinBtn = body.querySelector("#kbGrpJoin");
    if (joinBtn) {
      joinBtn.addEventListener("click", () => {
        const note = body.querySelector("#kbGrpJoinedNote");
        const box = body.querySelector("#kbGrpMarinaBox");
        if (note) note.style.display = "";
        if (box) { box.classList.add("pulse"); setTimeout(() => box.scrollIntoView({ behavior: "smooth", block: "nearest" }), 120); }
      });
    }

    const form = body.querySelector("#kbGrpForm");
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const name = form.name.value.trim(), contact = form.contact.value.trim(), note = form.note.value.trim();
      if (!name || !contact) return;
      const btn = body.querySelector("#kbGrpSub"), res = body.querySelector("#kbGrpRes");
      btn.disabled = true; btn.textContent = "Отправляю…";
      const text = "💬 Вступление в закрытую группу «Код счастливой жизни»\nИмя: " + name + "\nКонтакт: " + contact + (note ? "\nСообщение: " + note : "");
      const r = await notify("group", text, { name, contact, note });
      res.innerHTML = '<div class="kb-note ok">' + (r.via === "bot" ? "Сообщение отправлено Марине! Она скоро ответит вам в Telegram." : "Текст скопирован и открыт в Telegram — отправьте сообщение Марине.") + "</div>";
      form.reset(); btn.disabled = false; btn.textContent = "✉️ Отправить сообщение Марине";
    };
    m.classList.add("open");
    if (!loaded) load().then(() => { if (m.classList.contains("open")) openGroup(); });
  }

  function closeClub() { const m = document.getElementById("kbClubModal"); if (m) m.classList.remove("open"); }
  function closeGroup() { const m = document.getElementById("kbGroupModal"); if (m) m.classList.remove("open"); }

  function init() {
    injectStyles();
    applyToDom();
    load();
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeClub(); closeGroup(); } });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
  return { openClub, closeClub, openGroup, closeGroup, reload: load };
})();
