/* Закрытая база «Код счастливой жизни»: вход по ключу → расшифровка data/access.json → каталог.
   Ключ «по галочкам» открывает только выбранные материалы; остальные видны с замком и кнопкой «Запросить доступ». */
(function () {
  const { C, esc, tgLink, plural } = window.KB, V = window.KBVault, $ = (s) => document.querySelector(s);
  $("#yr").textContent = new Date().getFullYear();
  let access = null, data = null, prog = "all", q = "", scoped = false;
  const SK = "ksj_access_key";
  async function loadAccess() { if (!access) { const r = await fetch(C.accessFile + "?v=" + Date.now()); access = await r.json(); } return access; }
  async function tryKey(key) {
    $("#kbtn").disabled = true; $("#kbtn").textContent = "Проверяем…";
    try {
      const acc = await loadAccess(); const r = await V.open(acc, key, "viewer");
      if (r.data) { data = r.data; data.locked = data.locked || []; scoped = r.scoped; if ($("#remember").checked) localStorage.setItem(SK, key); if (location.search.includes("key=")) history.replaceState(null, "", location.pathname + location.hash); show(r.entry); return; }
      localStorage.removeItem(SK);
      $("#kerr").innerHTML = '<div class="kb-note">' + (r.error === "expired" ? "Срок действия ключа истёк. Напишите Марине для продления — она пришлёт новый ключ." : r.error === "revoked" ? "Этот ключ отозван. Напишите Марине, если это ошибка." : "Ключ не подошёл. Проверьте написание или запросите новый ключ у Марины.") + "</div>";
    } catch (e) { $("#kerr").innerHTML = '<div class="kb-note">Не удалось загрузить базу. Обновите страницу.</div>'; }
    finally { $("#kbtn").disabled = false; $("#kbtn").textContent = "Открыть базу"; }
  }
  const P = () => Object.fromEntries(data.programs.map((p) => [p.id, p]));
  function show(entry) {
    $("#lock").style.display = "none"; $("#app").style.display = ""; $("#logout").style.display = "";
    const n = data.items.length, tot = n + data.locked.length;
    $("#access").innerHTML = scoped ? "Ваш ключ открывает <b>" + n + " " + plural(n, "материал", "материала", "материалов") + "</b> из " + tot + '. Материалы с 🔒 можно добавить — <a href="#" id="askAll">запросить доступ</a>.' : "Полный доступ ко всем материалам базы (" + n + ").";
    if ($("#askAll")) $("#askAll").onclick = (e) => { e.preventDefault(); window.open(tgLink("Здравствуйте, Марина! Хочу расширить доступ к закрытой базе «Код счастливой жизни» (" + (entry.label || "мой ключ") + ")."), "_blank"); };
    $("#who").textContent = "🔑 " + (entry.label || "Доступ") + (entry.expires ? " · до " + new Date(entry.expires).toLocaleDateString("ru-RU") : " · бессрочно");
    const all = data.items.concat(data.locked);
    const progs = data.programs.filter((p) => all.some((e) => e.program === p.id));
    $("#chips").innerHTML = '<button data-p="all" class="on">Все (' + all.length + ")</button>" + progs.map((p) => { const o = data.items.filter((e) => e.program === p.id).length, t = all.filter((e) => e.program === p.id).length; return '<button data-p="' + p.id + '">' + p.icon + " " + esc(p.title) + " (" + (scoped ? o + "/" + t : t) + ")</button>"; }).join("");
    $("#chips").querySelectorAll("button").forEach((b) => b.onclick = () => { prog = b.dataset.p; $("#chips").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); list(); });
    list();
    if (window.KBMeditations && $("#bazaMeds")) window.KBMeditations.mount($("#bazaMeds"), "baza");
    const h = location.hash.slice(1); if (h && data.items.find((e) => e.id === h)) open(h);
  }
  const match = (e) => (prog === "all" || e.program === prog) && (!q || (e.title + " " + (e.summary || "") + " " + (e.points || []).join(" ")).toLowerCase().includes(q));
  function list() {
    const PP = P(), order = data.programs.map((p) => p.id);
    const sorter = (a, b) => order.indexOf(a.program) - order.indexOf(b.program);
    const open_ = data.items.filter(match).sort(sorter), locked = data.locked.filter(match).sort(sorter);
    const tag = (e) => '<span class="kb-tag">' + (PP[e.program] ? PP[e.program].icon + " " + esc(PP[e.program].title) : "") + "</span>";
    $("#list").innerHTML = open_.map((e) => '<div class="kb-item" data-id="' + e.id + '">' + tag(e) + '<span class="kb-tag ok">' + (e.video && e.video.src ? "▶ видео" : e.audio ? "🎧 аудио" : "⏳ скоро") + (e.duration ? " · " + esc(e.duration) : "") + "</span><h3>" + esc(e.title) + "</h3><p>" + esc(String(e.summary || "").slice(0, 160)) + "</p></div>").join("") +
      locked.map((e) => '<div class="kb-item locked">' + tag(e) + '<span class="kb-tag lk">🔒 не входит в ваш ключ</span><h3>' + esc(e.title) + "</h3><p>" + esc(e.summary || "") + '</p><button class="btn ghost sm" style="margin-top:12px" data-ask="' + e.id + '">Запросить доступ</button></div>').join("") || "<p>Ничего не найдено.</p>";
    $("#list").querySelectorAll(".kb-item[data-id]").forEach((c) => c.onclick = () => open(c.dataset.id));
    $("#list").querySelectorAll("[data-ask]").forEach((b) => b.onclick = () => { const e = data.locked.find((x) => x.id === b.dataset.ask); window.open(tgLink("Здравствуйте, Марина! Хочу добавить к своему ключу доступ к материалу «" + e.title + "» (" + ((P()[e.program] || {}).title || "") + ")."), "_blank"); });
  }
  function open(id) {
    const e = data.items.find((x) => x.id === id); if (!e) return; history.replaceState(null, "", "#" + id);
    $("#viewer").innerHTML = '<div class="kb-box kb-viewer"><div class="kb-two"><div id="pl"></div><div><h2 style="font-size:28px">' + esc(e.title) + "</h2>" + (e.duration ? '<p class="small muted">⏱ ' + esc(e.duration) + "</p>" : "") + "<p>" + esc(e.summary || "") + "</p>" +
      ((e.points || []).length ? "<b>Что вы получите</b><ul>" + e.points.map((p) => "<li>" + esc(p) + "</li>").join("") + "</ul>" : "") +
      ((e.timecodes || []).length ? '<b>Таймкоды</b><div id="tcs">' + e.timecodes.map((t) => '<div class="kb-tc" data-t="' + esc(t.t) + '"><b>' + esc(t.t) + "</b>" + esc(t.label) + "</div>").join("") + "</div>" : "") +
      ((e.materials || []).length ? "<b>Материалы</b><ul>" + e.materials.map((m) => '<li><a target="_blank" rel="noopener" href="' + esc(m.url) + '">' + esc(m.title) + "</a></li>").join("") + "</ul>" : "") +
      '<button class="btn ghost sm" id="vClose" style="margin-top:10px">Закрыть</button></div></div></div>';
    const p = window.KBPlayer.render($("#pl"), e);
    document.querySelectorAll("#tcs .kb-tc").forEach((t) => t.onclick = () => p.seek(t.dataset.t));
    $("#vClose").onclick = () => { $("#viewer").innerHTML = ""; history.replaceState(null, "", location.pathname); };
    $("#viewer").scrollIntoView({ behavior: "smooth" });
  }
  $("#kf").onsubmit = (e) => { e.preventDefault(); tryKey($("#key").value.trim()); };
  $("#q").oninput = (e) => { q = e.target.value.toLowerCase().trim(); list(); };
  $("#logout").onclick = (e) => { e.preventDefault(); localStorage.removeItem(SK); location.href = location.pathname; };
  $("#askKey").href = tgLink("Здравствуйте, Марина! Хочу получить ключ доступа к закрытой базе «Код счастливой жизни».");
  const urlKey = new URLSearchParams(location.search).get("key"), saved = urlKey || localStorage.getItem(SK);
  if (saved) { $("#key").value = saved; tryKey(saved); }
})();
