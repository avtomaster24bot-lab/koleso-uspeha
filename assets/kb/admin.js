/* Админка «Код счастливой жизни»: ключи по галочкам, видео и база знаний, контент-план, генератор постов, Stories, обработка видео, публикация */
(function () {
  const { C, esc, toast, copy, plural } = window.KB, V = window.KBVault, K = window.KBContent, S = window.KBStories;
  const $ = (s) => document.querySelector(s), $$ = (s) => document.querySelectorAll(s);
  const SITE = "https://" + C.github.owner + ".github.io/" + C.github.repo + "/";
  let access = null, cek = null, data = null, recoveryLogin = false, recUsedId = "";
  const LS = (k, v) => v === undefined ? localStorage.getItem("ksj_" + k) || "" : localStorage.setItem("ksj_" + k, v);
  const issued = () => JSON.parse(LS("issued") || "{}");
  const instLog = () => JSON.parse(LS("instant") || "[]");
  const saveInst = (l) => LS("instant", JSON.stringify(l));
  function dirty(on) { $("#dirty").style.display = on ? "" : "none"; if (on) LS("dirty", "1"); else localStorage.removeItem("ksj_dirty"); }
  function resetDraft() { if (!confirm("Отменить все неопубликованные изменения и вернуть версию с сайта?")) return; localStorage.removeItem("ksj_dirty"); localStorage.removeItem("ksj_draft"); dirty(false); location.reload(); }
  if ($("#dirtyReset")) $("#dirtyReset").onclick = resetDraft; if ($("#pReset")) $("#pReset").onclick = resetDraft;

  /* ---------- вход ---------- */
  $("#mkToggle").onclick = () => { const i = $("#mk"), s = i.type === "password"; i.type = s ? "text" : "password"; $("#mkToggle").textContent = s ? "🙈" : "👁️"; i.focus(); };
  let recMode = false;
  $("#recLink").onclick = (e) => { e.preventDefault(); recMode = !recMode; $("#lockTitle").textContent = recMode ? "Вход по коду восстановления" : "Вход для Марины"; $("#lockHint").textContent = recMode ? "Введите один из резервных кодов вида REC-XXXX-XXXX-XXXX, которые вы сохранили в админке." : "Введите мастер-ключ."; $("#mk").placeholder = recMode ? "REC-XXXX-XXXX-XXXX" : "Мастер-ключ"; $("#recLink").textContent = recMode ? "← Вернуться ко входу по мастер-ключу" : "Забыли мастер-ключ? Войти по коду восстановления"; $("#merr").innerHTML = ""; $("#mk").focus(); };
  $("#mf").onsubmit = async (e) => {
    e.preventDefault(); $("#mbtn").textContent = "Проверяем…";
    try {
      const remoteAccess = await (await fetch(C.accessFile + "?v=" + Date.now(), { cache: "no-store" })).json();
      access = remoteAccess;
      let usedDraft = false;
      const draft = LS("draft"); if (draft) { try { const d = JSON.parse(draft); if (d.updated >= (remoteAccess.updated || "")) { access = d; usedDraft = true; } } catch (_) {} }
      let r = await V.open(access, $("#mk").value, "admin");
      if (!r.cek && usedDraft) {
        const rr = await V.open(remoteAccess, $("#mk").value, "admin");
        if (rr.cek) { access = remoteAccess; r = rr; localStorage.removeItem("ksj_draft"); localStorage.removeItem("ksj_dirty"); dirty(false); }
      }
      if (!r.cek) { $("#merr").innerHTML = '<div class="kb-note">' + (recMode ? "Неверный код восстановления. Проверьте написание (регистр и дефисы не важны)." : "Неверный мастер-ключ") + "</div>"; sessionStorage.removeItem("ksj_m"); return; }
      cek = r.cek; data = r.data; data.programs = data.programs || []; data.items = data.items || []; recoveryLogin = !!(r.entry && r.entry.recovery); recUsedId = recoveryLogin ? r.entry.id : ""; sessionStorage.setItem("ksj_m", $("#mk").value); $("#mk").value = "";
      if (access.instant && access.instant.log) { try { const remote = await V.decryptJSON(cek, access.instant.log), l = instLog(), have = new Set(l.map((x) => x.jti)); remote.forEach((x) => { if (!have.has(x.jti)) l.push(x); }); saveInst(l); } catch (_) {} }
      $("#lock").style.display = "none"; $("#adm").style.display = ""; $("#out").style.display = ""; init(); if (window.KSJSync) window.KSJSync.flush();
    } catch (err) { $("#merr").innerHTML = '<div class="kb-note">Ошибка загрузки базы: ' + esc(err.message) + "</div>"; }
    finally { $("#mbtn").textContent = "Войти"; }
  };
  $("#out").onclick = (e) => { e.preventDefault(); sessionStorage.removeItem("ksj_m"); location.reload(); };
  if (sessionStorage.getItem("ksj_m")) { $("#mk").value = sessionStorage.getItem("ksj_m"); $("#mf").requestSubmit(); }

  async function persist() { access.payload = await V.encryptJSON(cek, data); await V.refreshScoped(access, cek, data); await V.buildInstant(access, cek, data); access.instant.log = await V.encryptJSON(cek, instLog()); access.updated = new Date().toISOString(); LS("draft", JSON.stringify(access)); dirty(true); }
  const PG = () => Object.fromEntries(data.programs.map((p) => [p.id, p]));


  /* ---------- свои ключи и резервные коды восстановления ---------- */
  const ALPH = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", RC_COUNT = 8;
  function genRecovery() { const r = crypto.getRandomValues(new Uint8Array(12)); let s = "REC"; for (let i = 0; i < 12; i++) { if (i % 4 === 0) s += "-"; s += ALPH[r[i] % 32]; } return s; }
  function strength(k) {
    const n = V.norm(k), L = n.length; if (!L) return { lvl: -1 };
    const pool = /^[0-9]+$/.test(n) ? 10 : /^[A-Z]+$/.test(n) ? 26 : 36, uniq = new Set(n).size; let bits = Math.round(Math.min(L, uniq * 3) * Math.log2(pool));
    const weak = /^(.)\1+$/.test(n) || "0123456789".includes(n) || "ABCDEFGHIJKLMNOPQRSTUVWXYZ".includes(n) || "QWERTYUIOPASDFGHJKLZXCVBNM".includes(n) || /(PASSWORD|PAROL|ADMIN|MARINA|KOLESO|QWERTY|12345)/.test(n);
    if (weak) bits = Math.min(bits, 25);
    const lvl = bits < 40 ? 0 : bits < 55 ? 1 : bits < 75 ? 2 : 3, names = ["слабый", "средний", "хороший", "отличный"], col = ["#c0392b", "#b9770e", "#2e7d32", "#1b5e20"];
    return { lvl, bits, html: 'Надёжность: <b style="color:' + col[lvl] + '">' + names[lvl] + "</b> (≈" + bits + " бит)" + (weak ? " — слишком предсказуемый ключ" : "") + (lvl < 2 ? ". Лучше 12+ знаков, без слов и последовательностей" : "") + "." };
  }
  /* as: "viewer" — общий ключ; "admin" — мастер-ключ. Возвращает текст ошибки или "" */
  async function ownProblem(cand, confirmVal, as) {
    if (cand !== confirmVal) return "Ключ и подтверждение не совпадают.";
    if (V.isInstant(cand) || /^KS1/.test(V.norm(cand))) return "Ключ не должен начинаться с KS1 — так начинаются мгновенные ключи клиентов.";
    const n = V.norm(cand);
    if (n.length < 8) return "Слишком короткий ключ: после нормализации (заглавные A–Z и цифры 0–9) получилось " + n.length + " знаков, нужно минимум 8. Пробелы, знаки препинания и кириллица не учитываются.";
    const hit = as === "viewer" ? await V.open(access, cand, "admin") : await V.open(access, cand);
    if (hit.cek) return as === "viewer" ? "Этот ключ совпадает с мастер-ключом или резервным кодом — выберите другой." : "Этот ключ уже используется (как общий ключ, мастер-ключ или резервный код) — выберите другой.";
    return "";
  }
  function bindOwn(p) {
    const inp = $("#" + p + "Key"), hint = $("#" + p + "Hint");
    $("#" + p + "Toggle").onclick = () => { const show = inp.type === "password"; inp.type = $("#" + p + "Key2").type = show ? "text" : "password"; $("#" + p + "Toggle").textContent = show ? "🙈" : "👁️"; inp.focus(); };
    inp.oninput = () => {
      const v = inp.value, n = V.norm(v); if (!v) { hint.innerHTML = ""; return; }
      const stripped = v.replace(/\s/g, "").length - n.length, s = strength(v);
      hint.innerHTML = (n.length < 8 ? '<b style="color:#c0392b">Нужно минимум 8 знаков (учтено ' + n.length + ").</b> " : "") + (stripped > 0 ? "Не учитывается символов: " + stripped + " (кириллица и знаки игнорируются). " : "") + (s.html || "");
    };
  }
  async function setMaster(key) {
    const prevAuth = sessionStorage.getItem("ksj_m") || "";
    access.keys = access.keys.filter((k) => (k.role !== "admin" || k.recovery) && !(recUsedId && k.id === recUsedId));
    access.keys.unshift(await V.wrap(cek, key, { label: "Мастер-ключ (админ)", role: "admin", expires: null }));
    const hadUsed = !!recUsedId; recUsedId = ""; recoveryLogin = false; $("#recBanner").style.display = "none";
    await persist(); sessionStorage.setItem("ksj_m", key);
    if (window.KSJSync) { window.KSJSync.master(key, prevAuth); if (hadUsed) window.KSJSync.recoveryKeep(access.keys.filter((k) => k.recovery).map((k) => k.kid), key); }
    renderKeys(); renderRecovery(); return hadUsed;
  }
  function renderRecovery() {
    const rc = access.keys.filter((k) => k.recovery);
    $("#rcTable").innerHTML = rc.length ? "<tr><th>Код</th><th>Создан</th><th></th></tr>" + rc.map((k) => "<tr><td>" + esc(k.label) + (k.id === recUsedId ? ' <span class="kb-tag lk">использован</span>' : "") + "</td><td>" + esc(k.created || "") + '</td><td><button class="btn ghost sm" data-rcr="' + k.id + '">Отозвать</button></td></tr>').join("") : '<tr><td class="kb-small">Резервных кодов пока нет.</td></tr>';
    $$("#rcTable [data-rcr]").forEach((b) => b.onclick = async () => { if (!confirm("Отозвать этот резервный код? Отзыв заработает после публикации.")) return; access.keys = access.keys.filter((k) => k.id !== b.dataset.rcr); await persist(); if (window.KSJSync) window.KSJSync.recoveryKeep(access.keys.filter((k) => k.recovery).map((k) => k.kid)); renderRecovery(); renderKeys(); toast("Код отозван — опубликуйте изменения"); });
  }
  function recoveryText(codes) {
    return "РЕЗЕРВНЫЕ КОДЫ ВОССТАНОВЛЕНИЯ — админка «Код счастливой жизни»\nСоздано: " + new Date().toLocaleString("ru-RU") + "\nАдминка: " + SITE + "admin.html\n\n" + codes.map((c, i) => "Код " + (i + 1) + ":  " + c).join("\n") +
      "\n\nКак пользоваться: на экране входа нажмите «Забыли мастер-ключ? Войти по коду восстановления» и введите любой код. Каждый код — полный вход администратора.\nХраните лист отдельно от компьютера. Не фотографируйте и не отправляйте в мессенджеры.\nПосле входа по коду сразу задайте новый мастер-ключ.\n";
  }
  function initSecurity() {
    bindOwn("cu"); bindOwn("mc");
    $("#mcApply").onclick = async () => {
      const cand = $("#mcKey").value.trim(), msg = $("#mcMsg"), prob = await ownProblem(cand, $("#mcKey2").value.trim(), "admin");
      if (prob) { msg.innerHTML = '<div class="kb-note">' + esc(prob) + "</div>"; return; }
      const s = strength(cand); if (s.lvl === 0 && !confirm("Ключ получился слабым (≈" + s.bits + " бит). Всё равно применить?")) return;
      if (!confirm("Установить этот мастер-ключ? Прежний мастер-ключ перестанет работать после публикации. Резервные коды сохранятся.")) return;
      const used = await setMaster(cand); $("#mcKey").value = ""; $("#mcKey2").value = ""; $("#mcHint").textContent = "";
      msg.innerHTML = '<div class="kb-note ok">Мастер-ключ применён в черновике' + (used ? ", использованный резервный код удалён" : "") + ". <b>Чтобы он заработал на сайте, нажмите «🚀 Опубликовать на GitHub»</b> (или скачайте access.json). Запомните ключ: регистр, пробелы и кириллица в нём не учитываются.</div>";
    };
    $("#recGo").onclick = () => { openTab("pub"); $("#mcKey").scrollIntoView({ behavior: "smooth", block: "center" }); $("#mcKey").focus(); };
    if (recoveryLogin) $("#recBanner").style.display = "";
    renderRecovery();
    $("#rcGen").onclick = async () => {
      if (access.keys.some((k) => k.recovery) && !confirm("Старые резервные коды будут заменены и перестанут работать после публикации. Продолжить?")) return;
      access.keys = access.keys.filter((k) => !k.recovery); recUsedId = ""; const codes = [];
      for (let i = 1; i <= RC_COUNT; i++) { const code = genRecovery(); codes.push(code); access.keys.push(await V.wrap(cek, code, { label: "Код восстановления " + i, role: "admin", recovery: true, expires: null })); }
      await persist(); if (window.KSJSync) window.KSJSync.recovery(codes); renderRecovery(); renderKeys();
      $("#rcOut").innerHTML = '<div class="kb-note"><b>Сохраните коды сейчас — повторно они не покажутся.</b></div><div id="rcCodes">' + codes.map((c) => '<div class="kb-keybox" style="margin-top:8px">' + esc(c) + "</div>").join("") + '</div><div class="kb-row" style="margin-top:12px"><button class="btn sm" id="rcCopy">📋 Скопировать</button><button class="btn ghost sm" id="rcDl">⬇️ Скачать .txt</button><button class="btn ghost sm" id="rcPrint">🖨 Распечатать</button></div><div class="kb-note">Коды заработают на сайте только после <b>«🚀 Опубликовать на GitHub»</b> (или скачайте access.json и загрузите в репозиторий).</div>';
      const txt = recoveryText(codes);
      $("#rcCopy").onclick = () => { copy(txt); toast("Коды скопированы"); };
      $("#rcDl").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([txt], { type: "text/plain;charset=utf-8" })); a.download = "koleso-recovery-codes-" + new Date().toISOString().slice(0, 10) + ".txt"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
      $("#rcPrint").onclick = () => { const w = window.open("", "_blank"); if (!w) { toast("Разрешите всплывающие окна для печати"); return; } w.document.write('<html><head><meta charset="utf-8"><title>Резервные коды</title></head><body style="font:16px/1.6 sans-serif;padding:30px"><pre style="font:18px/1.7 monospace;white-space:pre-wrap">' + esc(txt) + "</pre></body></html>"); w.document.close(); w.focus(); w.print(); };
    };
  }
  function init() {
    $$("#tabs button").forEach((b) => b.onclick = () => openTab(b.dataset.p));
    if (LS("dirty")) dirty(true);
    renderKeys(); renderItems(); renderPlan(); initGen(); initStories(); initVideo(); initPub(); renderQueue(); initBundles(); initSecurity();
  }
  function openTab(p) { $$("#tabs button").forEach((x) => x.classList.toggle("on", x.dataset.p === p)); $$(".kb-pane").forEach((x) => x.classList.toggle("on", x.id === "p-" + p)); if (p === "stories") drawStory(); }

  /* ---------- ключи ---------- */
  function scopeTitles(e) { const m = Object.fromEntries(data.items.map((x) => [x.id, x.title])); return (e.scope || []).map((id) => m[id]).filter(Boolean); }
  function scopeLines(e) {
    if (!Array.isArray(e.scope)) return "📚 Открыт полный доступ ко всей базе.\n";
    const P = PG(), set = new Set(e.scope), lines = [];
    data.programs.forEach((p) => { const all = data.items.filter((i) => i.program === p.id), got = all.filter((i) => set.has(i.id)); if (!got.length) return;
      lines.push(got.length === all.length ? "• " + p.title + " — целиком" : "• " + p.title + ": " + got.map((i) => i.title).join("; ")); });
    return "📚 Вам открыто " + e.scope.length + " " + plural(e.scope.length, "материал", "материала", "материалов") + ":\n" + lines.join("\n") + "\n";
  }
  function clientMsg(key, entry) {
    return "🌀 Здравствуйте! Ваш доступ к закрытой базе «Код счастливой жизни» (Марина Степанова) открыт.\n\n🔑 Ключ: " + key + "\n" + scopeLines(entry) + (entry.expires ? "⏳ Действует до: " + new Date(entry.expires).toLocaleDateString("ru-RU") + "\n" : "⏳ Бессрочно\n") + "\n👉 Войти: " + SITE + "baza.html?key=" + encodeURIComponent(key) + "\n\nПожалуйста, не передавайте ключ третьим лицам — записи являются авторским материалом. Хорошей работы!";
  }
  function keyCard(key, entry) {
    const msg = clientMsg(key, entry), link = SITE + "baza.html?key=" + encodeURIComponent(key);
    return '<div class="kb-keybox">' + esc(key) + '</div><div class="kb-row" style="margin-top:10px"><button class="btn ghost sm kl">🔗 Скопировать ссылку для входа</button><button class="btn ghost sm kk">📋 Скопировать ключ</button></div><label style="margin-top:12px">Сообщение клиенту</label><textarea class="cmsg" style="min-height:190px">' + esc(msg) + '</textarea><div class="kb-row"><button class="btn sm kc">📋 Скопировать сообщение</button><a class="btn ghost sm" target="_blank" rel="noopener" href="https://t.me/share/url?url=' + encodeURIComponent(SITE + "baza.html") + "&text=" + encodeURIComponent(msg) + '">Отправить в Telegram</a></div>' + (entry.instant ? '<div class="kb-note ok" style="margin-top:10px">⚡ Ключ и ссылка работают прямо сейчас — можно сразу отправлять клиенту (публиковать сайт не нужно).' + (LS("dirty") ? " Новые или изменённые материалы, которые ещё не опубликованы, клиент увидит после публикации." : "") + "</div>" : '<p class="kb-small">Не забудьте опубликовать изменения (вкладка «Публикация»), иначе ключ не заработает на сайте.</p>') + "<!--" + esc(link) + "-->";
  }
  function bindKC(root, key) {
    root.querySelector(".kc").onclick = () => { copy(root.querySelector(".cmsg").value); toast("Сообщение скопировано"); };
    root.querySelector(".kl").onclick = () => { copy(SITE + "baza.html?key=" + encodeURIComponent(key)); toast("Ссылка скопирована"); };
    root.querySelector(".kk").onclick = () => { copy(key); toast("Ключ скопирован"); };
  }
  function expiry() { if ($("#kDate").value) return $("#kDate").value; const d = +$("#kDays").value; if (!d) return null; const t = new Date(); t.setDate(t.getDate() + d); return t.toISOString().slice(0, 10); }
  let kType = "instant";
  function setType(t) { kType = t; $("#ktInst").className = "btn sm" + (t === "instant" ? "" : " ghost"); $("#ktStd").className = "btn sm" + (t === "std" ? "" : " ghost"); $("#ktHint").innerHTML = t === "instant" ? "⚡ Работает сразу после выдачи — публиковать не нужно." : "Короткий ключ вида KS-XXXX-XXXX-XXXX. Заработает после «🚀 Опубликовать изменения» (1–2 мин)."; }
  if ($("#ktInst")) { $("#ktInst").onclick = () => setType("instant"); $("#ktStd").onclick = () => setType("std"); setType("instant"); }
  $("#kGen").onclick = async () => {
    if (kType === "instant") {
      const ids = scMode === "all" ? null : selIds(); if (ids && !ids.length) { $("#scHint").style.display = ""; return; }
      const r = await V.makeInstant(cek, data, { all: !ids, ids: ids || [], label: $("#kLabel").value.trim() || "Клиент", expires: expiry() });
      const l = instLog(); l.push(Object.assign({}, r.entry, { key: r.key })); saveInst(l);
      $("#kOut").innerHTML = keyCard(r.key, r.entry); bindKC($("#kOut"), r.key); renderKeys(); $("#kLabel").value = ""; $("#scHint").style.display = "none"; toast("Ключ создан — работает сразу");
      return;
    }
    const key = V.genKey("KS"), meta = { label: $("#kLabel").value.trim() || "Клиент", role: "viewer", expires: expiry() };
    let entry;
    if (scMode === "all") entry = await V.wrap(cek, key, meta);
    else { const ids = selIds(); if (!ids.length) { $("#scHint").style.display = ""; return; } entry = await V.wrapScoped(cek, key, meta, ids, data); }
    access.keys.push(entry); const iss = issued(); iss[entry.id] = key; LS("issued", JSON.stringify(iss)); await persist();
    $("#kOut").innerHTML = keyCard(key, entry); bindKC($("#kOut"), key); renderKeys(); $("#kLabel").value = ""; $("#scHint").style.display = "none"; toast("Ключ создан");
  };
  $("#kRotate").onclick = async () => {
    const own = $("#cuKey").value.trim(); $("#cuMsg").innerHTML = "";
    if (own) { const prob = await ownProblem(own, $("#cuKey2").value.trim(), "viewer"); if (prob) { $("#cuMsg").innerHTML = '<div class="kb-note">' + esc(prob) + "</div>"; return; } }
    if (!confirm(own ? "Отозвать ВСЕ клиентские ключи и установить ваш общий ключ?" : "Отозвать ВСЕ клиентские ключи и создать новый общий?")) return;
    access.keys = access.keys.filter((k) => k.role === "admin");
    if (access.instant) { const rv = new Set(access.instant.revoked || []); instLog().forEach((x) => rv.add(x.jti)); access.instant.revoked = [...rv]; }
    const key = own || V.genKey("KS"), entry = await V.wrap(cek, key, { label: $("#rLabel").value || (own ? "Общий ключ (свой)" : "Общий ключ"), role: "viewer", expires: null });
    access.keys.push(entry); const iss = issued(); iss[entry.id] = key; LS("issued", JSON.stringify(iss)); await persist();
    if (own) { $("#cuKey").value = ""; $("#cuKey2").value = ""; $("#cuHint").textContent = ""; $("#cuMsg").innerHTML = '<div class="kb-note ok">Ваш общий ключ установлен в черновике. Чтобы он заработал на сайте, нажмите «🚀 Опубликовать на GitHub» (вкладка «Публикация»).</div>'; }
    $("#rOut").innerHTML = keyCard(key, entry); bindKC($("#rOut"), key); renderKeys();
  };
  function accessBadge(k) {
    if (k.role === "admin") return "—"; if (!Array.isArray(k.scope)) return '<span class="kb-tag ok">Вся база</span>';
    const t = scopeTitles(k); return '<span class="kb-tag" title="' + esc(t.join("\n")) + '">' + k.scope.length + " " + plural(k.scope.length, "материал", "материала", "материалов") + "</span><br><small>" + esc(t.slice(0, 2).join(", ") + (t.length > 2 ? " и др." : "")) + "</small>";
  }
  /* ---- выбор материалов галочками ---- */
  let scMode = "all"; const picked = new Set();
  const selIds = () => data.items.filter((e) => picked.has(e.id)).map((e) => e.id);
  function setMode(m) { scMode = m; $("#scBox").style.display = m === "sel" ? "" : "none"; $("#scAll").className = "btn sm" + (m === "all" ? "" : " ghost"); $("#scSel").className = "btn sm" + (m === "sel" ? "" : " ghost"); $("#scHint").style.display = "none"; }
  function initBundles() {
    $("#scBundles").innerHTML = (C.bundles || []).map((b, i) => '<button type="button" class="btn ghost sm" style="flex:0 0 auto;padding:8px 12px;font-size:13px" data-b="' + i + '">+ ' + esc(b.label) + "</button>").join("");
    $$("#scBundles [data-b]").forEach((x) => x.onclick = () => { const b = C.bundles[+x.dataset.b]; data.items.filter((i) => b.programs.includes(i.program)).forEach((i) => picked.add(i.id)); renderScope(); toast("Добавлено: " + b.label); });
  }
  function renderScope() {
    const have = new Set(data.items.map((e) => e.id)); [...picked].forEach((id) => { if (!have.has(id)) picked.delete(id); });
    $("#scList").innerHTML = data.programs.map((p) => {
      const es = data.items.filter((e) => e.program === p.id); if (!es.length) return "";
      return '<label class="pg"><input type="checkbox" data-sp="' + p.id + '"> ' + p.icon + " " + esc(p.title) + ' <small style="color:var(--muted);font-weight:500">(' + es.length + ")</small></label>" +
        es.map((e) => '<label><input type="checkbox" data-se="' + e.id + '"' + (picked.has(e.id) ? " checked" : "") + "> <span>" + esc(e.title) + (e.video && e.video.src ? " ▶" : e.audio ? " 🎧" : "") + "</span></label>").join("");
    }).join("") || "<p>В базе пока нет материалов.</p>";
    $$("#scList [data-se]").forEach((c) => c.onchange = () => { c.checked ? picked.add(c.dataset.se) : picked.delete(c.dataset.se); syncScope(); });
    $$("#scList [data-sp]").forEach((c) => c.onchange = () => { data.items.filter((e) => e.program === c.dataset.sp).forEach((e) => c.checked ? picked.add(e.id) : picked.delete(e.id)); $$("#scList [data-se]").forEach((x) => x.checked = picked.has(x.dataset.se)); syncScope(); });
    syncScope();
  }
  function syncScope() {
    $("#scCount").textContent = "Выбрано: " + picked.size + " из " + data.items.length; if (picked.size) $("#scHint").style.display = "none";
    $$("#scList [data-sp]").forEach((c) => { const es = data.items.filter((e) => e.program === c.dataset.sp), n = es.filter((e) => picked.has(e.id)).length; c.checked = n === es.length && n > 0; c.indeterminate = n > 0 && n < es.length; });
  }
  $("#scAll").onclick = () => setMode("all"); $("#scSel").onclick = () => setMode("sel");
  $("#scPickAll").onclick = () => { data.items.forEach((e) => picked.add(e.id)); renderScope(); };
  $("#scNone").onclick = () => { picked.clear(); renderScope(); };
  function renderKeys() {
    const iss = issued();
    $("#kTable").innerHTML = "<tr><th>Метка</th><th>Роль</th><th>Доступ</th><th>Выдан</th><th>До</th><th>Ключ</th><th></th></tr>" + access.keys.map((k) => {
      const st = V.isExpired(k) ? ' <span class="kb-tag lk">истёк</span>' : "";
      return "<tr><td>" + esc(k.label) + st + "</td><td>" + (k.recovery ? "🛟 резерв" : k.role === "admin" ? "👑 админ" : "клиент") + "</td><td>" + accessBadge(k) + "</td><td>" + esc(k.created || "") + "</td><td>" + (k.expires || "∞") + '</td><td class="kb-mono">' + (iss[k.id] && k.role !== "admin" ? '<a href="#" data-c="' + k.id + '">📋 сообщение</a>' : "—") + "</td><td>" + (k.role === "admin" && !k.recovery ? "" : '<button class="btn ghost sm" data-r="' + k.id + '">Отозвать</button>') + "</td></tr>";
    }).join("");
    const rv = new Set((access.instant && access.instant.revoked) || []);
    $("#kTable").innerHTML += instLog().map((k) => {
      const st = rv.has(k.jti) ? ' <span class="kb-tag lk">отозван</span>' : V.isExpired(k) ? ' <span class="kb-tag lk">истёк</span>' : "";
      return "<tr><td>" + esc(k.label) + st + '</td><td>клиент <span class="kb-tag ok">⚡ мгновенный</span></td><td>' + accessBadge(k) + "</td><td>" + esc(k.created || "") + "</td><td>" + (k.expires || "∞") + '</td><td class="kb-mono"><a href="#" data-ic="' + k.jti + '">📋 сообщение</a></td><td>' + (rv.has(k.jti) ? "" : '<button class="btn ghost sm" data-ir="' + k.jti + '">Отозвать</button>') + "</td></tr>";
    }).join("");
    $$("#kTable [data-ir]").forEach((b) => b.onclick = async () => { if (!confirm("Отозвать мгновенный ключ? Отзыв вступит в силу после публикации.")) return; access.instant.revoked = [...new Set((access.instant.revoked || []).concat(b.dataset.ir))]; await persist(); renderKeys(); toast("Ключ отозван — нажмите «🚀 Опубликовать изменения»"); });
    $$("#kTable [data-ic]").forEach((a) => a.onclick = (e) => { e.preventDefault(); const k = instLog().find((x) => x.jti === a.dataset.ic); copy(clientMsg(k.key, k)); toast("Сообщение клиенту скопировано"); });
    $$("#kTable [data-r]").forEach((b) => b.onclick = async () => { if (!confirm("Отозвать ключ?")) return; access.keys = access.keys.filter((k) => k.id !== b.dataset.r); await persist(); renderKeys(); toast("Ключ отозван — опубликуйте изменения"); });
    $$("#kTable [data-c]").forEach((a) => a.onclick = (e) => { e.preventDefault(); const k = access.keys.find((x) => x.id === a.dataset.c); copy(clientMsg(iss[k.id], k)); toast("Сообщение клиенту скопировано"); });
  }

  /* ---------- видео и база знаний ---------- */
  function renderItems() {
    const opts = data.programs.map((p) => '<option value="' + p.id + '">' + p.icon + " " + esc(p.title) + "</option>").join("");
    const keep = $("#eProg").value; $("#eProg").innerHTML = opts; if (keep) $("#eProg").value = keep;
    const fk = $("#eFilter").value; $("#eFilter").innerHTML = '<option value="">Все разделы</option>' + opts; $("#eFilter").value = fk;
    $("#topicList").innerHTML = data.programs.map((p) => '<span class="kb-tag">' + p.icon + " " + esc(p.title) + " (" + data.items.filter((e) => e.program === p.id).length + ")</span>").join("");
    const f = $("#eFilter").value, q = ($("#eSearch").value || "").toLowerCase(), P = PG();
    $("#eTable").innerHTML = "<tr><th>Материал</th><th>Видео</th><th></th></tr>" + data.items.filter((e) => (!f || e.program === f) && (!q || e.title.toLowerCase().includes(q))).map((e) =>
      "<tr><td><b>" + esc(e.title) + "</b><br><small>" + (P[e.program] ? P[e.program].icon + " " + esc(P[e.program].title) : "") + (e.duration ? " · " + esc(e.duration) : "") + "</small></td><td>" + (e.video && e.video.src ? "✅" : "⏳") + (e.audio ? " 🎧" : "") + '</td><td style="white-space:nowrap"><button class="btn ghost sm" data-ed="' + e.id + '" title="Редактировать">✏️</button> <button class="btn ghost sm" data-del="' + e.id + '" title="Удалить">🗑</button></td></tr>').join("");
    $$("#eTable [data-ed]").forEach((b) => b.onclick = () => editItem(b.dataset.ed));
    $$("#eTable [data-del]").forEach((b) => b.onclick = async () => { if (!confirm("Удалить материал из базы?")) return; data.items = data.items.filter((e) => e.id !== b.dataset.del); await persist(); renderItems(); });
    fillItemSelect(); renderScope(); renderKeys();
  }
  $("#eFilter").onchange = renderItems; $("#eSearch").oninput = renderItems;
  function editItem(id) {
    const e = data.items.find((x) => x.id === id), F = $("#eForm");
    F.id.value = e.id; F.title.value = e.title; F.program.value = e.program; F.date.value = e.date || ""; F.duration.value = e.duration || ""; F.src.value = (e.video && e.video.src) || ""; F.audio.value = e.audio || ""; F.summary.value = e.summary || "";
    F.points.value = (e.points || []).join("\n"); F.timecodes.value = (e.timecodes || []).map((t) => t.t + " " + t.label).join("\n"); F.materials.value = (e.materials || []).map((m) => m.title + " | " + m.url).join("\n");
    $("#eFormTitle").textContent = "✏️ Редактирование: " + e.title; $("#eSave").textContent = "💾 Сохранить видео в базу"; preview(); $("#videoForm").scrollIntoView({ behavior: "smooth" });
  }
  function srcInfo() { const s = $("#eSrc").value.trim(); const box = $("#eSrcInfo"); box.className = "kb-small"; if (!s) { box.textContent = ""; return null; } const e = window.KBPlayer.embed(s);
    if (e && e.yt) { box.className = "kb-small kb-srcinfo ok"; box.innerHTML = "✅ YouTube распознан (код видео <span class=\"kb-mono\">" + e.id + "</span>) — откроется на сайте в защищённом плеере" + (e.shorts ? ", вертикальный формат Shorts" : "") + "."; return e; }
    if (e && e.kind === "bad") { box.className = "kb-small kb-srcinfo bad"; box.textContent = "⚠️ Это ссылка YouTube, но код видео не найден. Скопируйте ссылку самого видео (например, youtu.be/… или youtube.com/watch?v=…). Ссылка на канал или плейлист не подойдёт."; return e; }
    const kind = /vk(video)?\.(com|ru)/.test(s) ? "VK Видео" : /rutube/.test(s) ? "Rutube" : /kinescope/.test(s) ? "Kinescope" : /drive\.google/.test(s) ? "Google Drive" : /teleboss/.test(s) ? "Телебосс" : e && e.kind === "video" ? "видеофайл" : e && e.kind === "audio" ? "аудиофайл" : "внешняя ссылка";
    box.textContent = "Распознано: " + kind; return e; }
  function preview() { srcInfo(); const F = $("#eForm"); const item = { video: { src: window.KBPlayer.normalize(F.src.value) }, audio: F.audio.value.trim() }; if (!item.video.src && !item.audio) { $("#ePlayer").innerHTML = ""; return; } window.KBPlayer.render($("#ePlayer"), item); }
  $("#ePrev").onclick = preview; $("#eSrc").addEventListener("change", preview); $("#eSrc").addEventListener("paste", () => setTimeout(preview, 50)); $("#eSrc").addEventListener("input", srcInfo);
  $("#eNew").onclick = () => { $("#eForm").reset(); $("#eForm").id.value = ""; $("#eFormTitle").textContent = "🎬 Добавить видео в базу"; $("#ePlayer").innerHTML = ""; $("#eSrcInfo").textContent = ""; };
  $("#eGoPub").onclick = () => openTab("pub");
  $("#eForm").onsubmit = async (ev) => {
    ev.preventDefault(); const F = ev.target, lines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean);
    const obj = { id: F.id.value || "v" + Date.now().toString(36), title: F.title.value.trim(), program: F.program.value, kind: F.src.value.trim() ? "video" : (F.audio.value.trim() ? "audio" : "video"), date: F.date.value, duration: F.duration.value.trim(),
      video: { src: window.KBPlayer.normalize(F.src.value) }, audio: F.audio.value.trim(), summary: F.summary.value.trim(), points: lines(F.points.value),
      timecodes: lines(F.timecodes.value).map((l) => { const m = l.match(/^(\d{1,2}:\d{2}(?::\d{2})?)\s*[-—–]?\s*(.*)$/); return m ? { t: m[1], label: m[2] } : null; }).filter(Boolean),
      materials: lines(F.materials.value).map((l) => { const [t, u] = l.split("|").map((x) => x.trim()); return u ? { title: t, url: u } : null; }).filter(Boolean) };
    const i = data.items.findIndex((e) => e.id === obj.id); if (i >= 0) data.items[i] = obj; else data.items.push(obj);
    await persist(); renderItems(); $("#eNew").click();
    $("#eMsg").innerHTML = '<div class="kb-note ok">✅ Видео «' + esc(obj.title) + '» сохранено в базу (в зашифрованном черновике). Чтобы оно появилось у клиентов — нажмите «🚀 Опубликовать изменения».</div>'; toast("Видео сохранено в базу");
  };
  $("#tAdd").onclick = async () => { const t = $("#tTitle").value.trim(); if (!t) return; data.programs.push({ id: "p" + Date.now().toString(36), icon: $("#tIcon").value || "🌀", title: t, text: "" }); $("#tTitle").value = ""; await persist(); renderItems(); };
  /* локальный видеофайл */
  let vfFile = null;
  $("#vfFile").onchange = () => { vfFile = $("#vfFile").files[0]; if (!vfFile) return; const mb = vfFile.size / 1048576; const v = $("#vfPrev"); v.src = URL.createObjectURL(vfFile); v.style.display = "";
    $("#vfInfo").innerHTML = "📄 " + esc(vfFile.name) + " — <b>" + mb.toFixed(1) + " МБ</b>" + (mb > 95 ? ' <span style="color:var(--accent-d)">— слишком большой для GitHub: загрузите на YouTube / Kinescope / Drive и вставьте ссылку.</span>' : ""); };
  $("#vfUp").onclick = async () => {
    if (!vfFile) return toast("Сначала выберите файл"); if (vfFile.size > 95 * 1048576) return alert("Файл больше 95 МБ — GitHub его не примет. Загрузите на YouTube (доступ «по ссылке»), Kinescope или Google Drive и вставьте ссылку.");
    if (!confirm("Репозиторий публичный: файл будет доступен любому, кто знает прямую ссылку. Загрузить?")) return;
    const name = "videos/" + Date.now().toString(36) + "-" + vfFile.name.replace(/[^\w.\-]+/g, "_");
    $("#vfMsg").innerHTML = '<div class="kb-note">Загружаем… не закрывайте страницу.</div>';
    try { const buf = new Uint8Array(await vfFile.arrayBuffer()); let s = ""; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode.apply(null, buf.subarray(i, i + 32768));
      await ghPutB64(name, btoa(s), "Видео для закрытой базы: " + vfFile.name); $("#eSrc").value = name; preview();
      $("#vfMsg").innerHTML = '<div class="kb-note ok">✅ Загружено: ' + esc(name) + '. Ссылка подставлена в форму — заполните название и нажмите «💾 Сохранить видео в базу».</div>'; }
    catch (e) { $("#vfMsg").innerHTML = '<div class="kb-note">' + esc(e.message) + "</div>"; }
  };

  /* ---------- контент-план ---------- */
  function renderPlan() {
    const P = K.plan(), D = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"]; let lastW = 0;
    $("#planTable").innerHTML = "<tr><th>Дата</th><th>Рубрика</th><th>Тема недели</th><th></th></tr>" + P.map((p, i) => {
      let h = ""; if (p.week !== lastW) { lastW = p.week; h = '<tr><td colspan="4" style="background:var(--bg2);font-weight:800">Неделя ' + p.week + " — " + esc(p.theme) + "</td></tr>"; }
      const d = new Date(p.date + "T12:00");
      return h + "<tr><td>" + D[d.getDay()] + " " + d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) + "</td><td>" + esc(p.rubric) + (p.note ? '<br><small style="color:var(--accent-d)">' + esc(p.note) + "</small>" : "") + "</td><td>" + esc(K.topics[p.topic].title) + '</td><td><button class="btn ghost sm" data-pl="' + i + '">Пост →</button></td></tr>';
    }).join("");
    $$("#planTable [data-pl]").forEach((b) => b.onclick = () => { const p = P[+b.dataset.pl]; $("#gFormat").value = p.format; $("#gTopic").value = p.topic; gSeed = p.seed; gPlanDate = p.date; gen(); openTab("gen"); });
  }
  /* ---------- генератор ---------- */
  let gSeed = 0, gPlanDate = "";
  function fillItemSelect() { if (!$("#gItem")) return; const v = $("#gItem").value; $("#gItem").innerHTML = '<option value="">— без привязки —</option>' + data.items.map((e) => '<option value="' + e.id + '">' + esc(e.title) + "</option>").join(""); $("#gItem").value = v; }
  function initGen() {
    $("#gFormat").innerHTML = Object.entries(K.formats).map(([k, v]) => '<option value="' + k + '">' + v + "</option>").join("");
    $("#gTopic").innerHTML = Object.entries(K.topics).map(([k, v]) => '<option value="' + k + '">' + v.emoji + " " + v.title + "</option>").join("");
    fillItemSelect();
    $("#gGo").onclick = gen; $("#gAgain").onclick = () => { gSeed++; gen(); };
    $("#gCopy").onclick = () => { copy($("#gOut").value); toast("Пост скопирован"); };
    $("#gSend").onclick = async () => {
      const tok = LS("tok"), chat = LS("chat") || "@koleso_uspeha"; if (!tok) { $("#gMsg").innerHTML = '<div class="kb-note">Укажите Bot Token во вкладке «Публикация». Бот должен быть администратором канала.</div>'; return; }
      if (!confirm("Опубликовать пост в " + chat + "?")) return;
      const r = await fetch("https://api.telegram.org/bot" + tok + "/sendMessage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chat, text: $("#gOut").value }) }).then((x) => x.json()).catch((e) => ({ ok: false, description: String(e) }));
      $("#gMsg").innerHTML = '<div class="kb-note ' + (r.ok ? "ok" : "") + '">' + (r.ok ? "✅ Опубликовано в канале" : "Ошибка: " + esc(r.description)) + "</div>";
    };
    $("#gQueue").onclick = () => { const q = queue(); const when = (gPlanDate || new Date().toISOString().slice(0, 10)) + "T19:00:00+03:00"; q.push({ id: "p" + Date.now().toString(36), publish_at: when, text: $("#gOut").value, approved: false }); LS("queue", JSON.stringify(q)); renderQueue(); toast("Добавлено в очередь (одобрите галочкой)"); };
    gen();
  }
  function gen() { const e = data.items.find((x) => x.id === $("#gItem").value); $("#gOut").value = K.generate({ format: $("#gFormat").value, topic: $("#gTopic").value, item: e, when: $("#gWhen").value, cta: $("#gCta").checked, seed: gSeed }); }
  function queue() { return JSON.parse(LS("queue") || "[]"); }
  function renderQueue() {
    const q = queue();
    $("#qList").innerHTML = q.length ? "<table>" + q.map((p, i) => '<tr><td style="white-space:nowrap"><input type="datetime-local" data-qt="' + i + '" value="' + p.publish_at.slice(0, 16) + '" style="margin:0"></td><td><small>' + esc(p.text.slice(0, 140)) + '…</small></td><td><label style="white-space:nowrap;display:flex;gap:6px"><input type="checkbox" data-qa="' + i + '"' + (p.approved ? " checked" : "") + ' style="width:auto;margin:0"> одобрен</label></td><td><button class="btn ghost sm" data-qd="' + i + '">🗑</button></td></tr>').join("") + "</table>" : "<p>Очередь пуста.</p>";
    const save = (q2) => { LS("queue", JSON.stringify(q2)); renderQueue(); };
    $$("[data-qa]").forEach((c) => c.onchange = () => { const q2 = queue(); q2[+c.dataset.qa].approved = c.checked; save(q2); });
    $$("[data-qt]").forEach((c) => c.onchange = () => { const q2 = queue(); q2[+c.dataset.qt].publish_at = c.value + ":00+03:00"; save(q2); });
    $$("[data-qd]").forEach((c) => c.onclick = () => { const q2 = queue(); q2.splice(+c.dataset.qd, 1); save(q2); });
  }
  const dl = (name, text) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name; a.click(); };
  $("#qDl").onclick = () => dl("queue.json", JSON.stringify(queue(), null, 1));
  $("#qPub").onclick = async () => { try { await ghPut("content/queue.json", JSON.stringify(queue(), null, 1), "Очередь постов из админки"); toast("Очередь опубликована"); } catch (e) { alert(e.message); } };

  /* ---------- Stories ---------- */
  function initStories() {
    $("#sTpl").innerHTML = Object.entries(S.templates).map(([k, v]) => '<option value="' + k + '">' + v.label + "</option>").join("");
    const load = () => { const t = S.templates[$("#sTpl").value]; $("#sKicker").value = t.kicker; $("#sTitle").value = t.title; $("#sText").value = t.text; $("#sFooter").value = t.footer; $("#sTheme").value = t.theme; drawStory(); };
    $("#sTpl").onchange = load; ["sKicker", "sTitle", "sText", "sFooter"].forEach((id) => $("#" + id).addEventListener("input", drawStory)); $("#sTheme").onchange = drawStory;
    $("#sDl").onclick = () => S.download($("#sCanvas"), "story-" + $("#sTpl").value + ".png");
    $("#sQuote").onclick = () => { $("#sTpl").value = "quote"; load(); $("#sText").value = K.quotes[Math.floor(Math.random() * K.quotes.length)]; drawStory(); };
    $("#sSend").onclick = async () => { const tok = LS("tok"), chat = LS("chat") || "@koleso_uspeha"; if (!tok) return alert("Укажите Bot Token во вкладке «Публикация»"); if (!confirm("Отправить картинку в " + chat + "?")) return;
      $("#sCanvas").toBlob(async (b) => { const fd = new FormData(); fd.append("chat_id", chat); fd.append("photo", b, "story.png"); const r = await fetch("https://api.telegram.org/bot" + tok + "/sendPhoto", { method: "POST", body: fd }).then((x) => x.json()); toast(r.ok ? "Отправлено" : "Ошибка: " + r.description); }); };
    load();
  }
  let drawT; function drawStory() { clearTimeout(drawT); drawT = setTimeout(() => S.draw($("#sCanvas"), { kicker: $("#sKicker").value, title: $("#sTitle").value, text: $("#sText").value, footer: $("#sFooter").value, theme: $("#sTheme").value }), 60); }
  /* ---------- обработка видео ---------- */
  function initVideo() { const upd = () => { $("#vCmd").textContent = "./scripts/process_video.sh \"" + $("#vIn").value + "\" \"ready/" + $("#vIn").value.split("/").pop().replace(/\.\w+$/, "") + "_KS.mp4\" --start " + $("#vS").value + " --end " + $("#vE").value; }; ["vIn", "vS", "vE"].forEach((i) => $("#" + i).oninput = upd); upd(); }

  /* ---------- публикация ---------- */
  async function ghPutB64(path, b64, msg) {
    const tok = LS("gh"); if (!tok) throw new Error("Укажите GitHub токен во вкладке «Публикация» → «Настройки»");
    const url = "https://api.github.com/repos/" + C.github.owner + "/" + C.github.repo + "/contents/" + path, h = { Authorization: "Bearer " + tok, Accept: "application/vnd.github+json" };
    const cur = await fetch(url + "?ref=" + C.github.branch, { headers: h }); const sha = cur.ok ? (await cur.json()).sha : undefined;
    const r = await fetch(url, { method: "PUT", headers: h, body: JSON.stringify({ message: msg, content: b64, sha, branch: C.github.branch }) });
    if (!r.ok) throw new Error("GitHub: " + r.status + " " + (await r.text()).slice(0, 200)); return r.json();
  }
  const ghPut = (path, text, msg) => ghPutB64(path, btoa(unescape(encodeURIComponent(text))), msg);
  function initPub() {
    $("#sGh").value = LS("gh"); $("#sTok").value = LS("tok"); $("#sChat").value = LS("chat") || "@koleso_uspeha"; $("#sMe").value = LS("me");
    $("#sSave").onclick = () => { LS("gh", $("#sGh").value.trim()); LS("tok", $("#sTok").value.trim()); LS("chat", $("#sChat").value.trim()); LS("me", $("#sMe").value.trim()); toast("Сохранено в этом браузере"); };
    $("#sTest").onclick = async () => { const r = await fetch("https://api.telegram.org/bot" + LS("tok") + "/sendMessage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: LS("me"), text: "🔔 Тест уведомлений с сайта «Код счастливой жизни»" }) }).then((x) => x.json()).catch((e) => ({ description: String(e) })); $("#sMsg").innerHTML = '<div class="kb-note ' + (r.ok ? "ok" : "") + '">' + (r.ok ? "Работает ✅" : "Ошибка: " + esc(r.description || "")) + "</div>"; };
    $("#pDl").onclick = () => dl("access.json", JSON.stringify(access, null, 1));
    $("#pPub").onclick = async () => { $("#pMsg").textContent = "Публикуем…"; try { await ghPut("data/access.json", JSON.stringify(access, null, 1), "Обновление закрытой базы/ключей из админки"); localStorage.removeItem("ksj_dirty"); localStorage.removeItem("ksj_draft"); dirty(false); $("#pMsg").innerHTML = '<div class="kb-note ok">Опубликовано ✅ Сайт обновится через 1–2 минуты.</div>'; } catch (e) { $("#pMsg").innerHTML = '<div class="kb-note">' + esc(e.message) + "</div>"; } };
    $("#mRotate").onclick = async () => { if (!confirm("Создать новый мастер-ключ? Старый перестанет работать после публикации.")) return; const key = V.genKey("MASTER"); await setMaster(key); $("#mOut").innerHTML = '<div class="kb-keybox" style="margin-top:12px">' + key + '</div><p class="kb-note">Сохраните ключ и нажмите «Опубликовать на GitHub».</p>'; renderKeys(); };
  }
})();
