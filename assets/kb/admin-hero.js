/* Админка → «🎬 Видео и база знаний» → «🎬 Презентация на главной».
   Сохраняется на сервере koleso-notify и сразу применяется на index.html — публиковать на GitHub не нужно. */
(function () {
  "use strict";
  const root = document.getElementById("heroCard"); if (!root) return;
  const $ = (s) => root.querySelector(s), esc = window.KB.esc;
  const API = ((window.KB_CONFIG && window.KB_CONFIG.notifyEndpoint) || "https://koleso-notify.avtomaster24bot.workers.dev/").replace(/\/$/, "");
  const key = () => sessionStorage.getItem("ksj_m") || "";
  const SITE = new URL("./", location.href).href;
  let kind = "video", uploaded = null, current = { type: "default" };
  const msg = (html, ok) => { $("#hmMsg").innerHTML = html ? '<div class="kb-note' + (ok ? " ok" : "") + '">' + html + "</div>" : ""; };
  async function api(path, opt) {
    opt = opt || {};
    const r = await fetch(API + path, { method: opt.method || "GET", headers: Object.assign({ Authorization: "Bearer " + key() }, opt.headers || {}), body: opt.body, cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ("Ошибка " + r.status));
    return j;
  }
  const abs = (u) => /^\/public\/media\//.test(u || "") ? API + u : (/^assets\//.test(u || "") ? SITE + u : u);
  function detectLocal(s) {
    s = String(s || "").trim(); let m;
    const ifr = s.match(/<iframe[^>]+src=["']([^"']+)["']/i); if (ifr) s = ifr[1].replace(/&amp;/g, "&");
    if (!s) return null;
    if ((m = s.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|live\/|shorts\/|embed\/|v\/)|youtu\.be\/)([\w-]{11})/i))) return { kind: "iframe", provider: "YouTube", vertical: /\/shorts\//i.test(s), url: "https://www.youtube-nocookie.com/embed/" + m[1] + "?rel=0&modestbranding=1&playsinline=1" };
    if ((m = s.match(/(?:vk(?:video)?\.(?:com|ru)|vk\.ru)\/(?:video|clip)(-?\d+)_(\d+)/i))) return { kind: "iframe", provider: "VK Видео", vertical: /clip/i.test(s), url: "https://vk.com/video_ext.php?oid=" + m[1] + "&id=" + m[2] + "&hd=2" };
    if ((m = s.match(/rutube\.ru\/(?:video|shorts|play\/embed)\/([\w]+)/i))) return { kind: "iframe", provider: "RuTube", vertical: /\/shorts\//i.test(s), url: "https://rutube.ru/play/embed/" + m[1] };
    if ((m = s.match(/(?:player\.)?vimeo\.com\/(?:video\/)?(\d+)/i))) return { kind: "iframe", provider: "Vimeo", url: "https://player.vimeo.com/video/" + m[1] };
    if ((m = s.match(/tiktok\.com\/(?:@[\w.-]+\/video\/|embed\/(?:v2\/)?|v\/)(\d+)/i))) return { kind: "iframe", provider: "TikTok", vertical: true, url: "https://www.tiktok.com/embed/v2/" + m[1] };
    if ((m = s.match(/instagram\.com\/(?:[\w.-]+\/)?(reel|reels|p|tv)\/([\w-]+)/i))) return { kind: "iframe", provider: "Instagram", vertical: true, url: "https://www.instagram.com/" + (m[1] === "reels" ? "reel" : m[1]) + "/" + m[2] + "/embed/" };
    if (/\.(jpe?g|png|webp|gif|avif)(\?|#|$)/i.test(s)) return { kind: "image" };
    if (/\.(mp4|webm|mov|m4v|ogv|m3u8)(\?|#|$)/i.test(s) || /^\/public\/media\//.test(s) || /^assets\//.test(s) || /^blob:/.test(s)) return { kind: "video" };
    if (/^https:\/\//i.test(s)) return { kind: "iframe", provider: "Внешняя ссылка", url: s };
    return null;
  }
  function setKind(k) {
    kind = k; uploaded = null;
    root.querySelectorAll("[data-hk]").forEach((b) => b.className = "btn sm" + (b.dataset.hk === k ? "" : " ghost"));
    $("#hmVideo").style.display = k === "video" ? "" : "none";
    $("#hmImage").style.display = k === "image" ? "" : "none";
    $("#hmLink").style.display = k === "link" ? "" : "none";
    $("#hmUpInfo").textContent = ""; preview();
  }
  function draft() {
    const caption = $("#hmCaption").value.trim(), format = $("#hmFormat").value;
    if (kind === "video") {
      if (uploaded) return { type: "video", src: uploaded.url, caption, format };
      const u = $("#hmVideoUrl").value.trim();
      if (u) return { type: /\.(mp4|webm|mov|m4v|m3u8)(\?|#|$)/i.test(u) || /^assets\//.test(u) ? "video" : "link", src: u, caption, format };
      return { type: "default", caption, format };
    }
    if (kind === "image") {
      if (uploaded) return { type: "image", src: uploaded.url, caption, format };
      return { type: "image", src: $("#hmImageUrl").value.trim(), caption, format };
    }
    return { type: "link", src: $("#hmLinkUrl").value.trim(), caption, format };
  }
  function preview() {
    const m = draft(), p = $("#hmPrev");
    const stage = p.querySelector(".pv-stage"); stage.innerHTML = ""; p.className = "pres-video";
    const fmt = (f, dd) => { if (!f && dd && dd.vertical) f = "vertical"; if (!f) f = dd && dd.kind === "iframe" ? "horizontal" : "portrait"; p.classList.add("pv-" + f); };
    if (m.type === "default" || !m.src) {
      stage.innerHTML = '<video controls playsinline preload="metadata" poster="' + SITE + 'assets/video/prezentaciya-poster.webp" controlsList="nodownload" oncontextmenu="return false" src="' + SITE + 'assets/video/prezentaciya.mp4"></video>';
      fmt(m.format); $("#hmDetect").textContent = m.type === "default" ? "Стандартное видео Марины (файл на сайте)." : "Выберите файл или вставьте ссылку."; return;
    }
    const src = abs(m.src), dd0 = detectLocal(m.src.startsWith("assets/") ? m.src : src) || detectLocal(src);
    let dd = dd0;
    if (m.type === "image") dd = { kind: "image" };
    if (m.type === "video" && (!dd || dd.kind !== "video")) dd = { kind: "video" };
    if (!dd) { fmt(m.format); $("#hmDetect").textContent = "⚠️ Ссылка не распознана."; return; }
    if (dd.kind === "image") { stage.innerHTML = '<img class="pv-poster" alt="" src="' + esc(src) + '">'; $("#hmDetect").textContent = "🖼 Картинка"; }
    else if (dd.kind === "video") { stage.innerHTML = '<video controls playsinline preload="metadata" controlsList="nodownload" oncontextmenu="return false" src="' + esc(src) + '"></video>'; $("#hmDetect").textContent = "🎬 Видеофайл"; }
    else { stage.innerHTML = '<iframe src="' + esc(dd.url) + '" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe>'; $("#hmDetect").textContent = "▶️ " + dd.provider + " — откроется во встроенном плеере прямо на сайте"; }
    fmt(m.format, dd);
  }
  async function upload(file, wantVideo) {
    if (!file) return;
    const isVideo = /^video\//.test(file.type) || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    const isImage = /^image\//.test(file.type) || /\.(jpe?g|png|webp|gif)$/i.test(file.name);
    if (wantVideo ? !isVideo : !isImage) return msg(wantVideo ? "Выберите видеофайл (MP4, WebM, MOV)." : "Выберите картинку (JPG, PNG, WebP).");
    let ct = file.type;
    if (!ct || ct === "application/octet-stream") ct = isVideo ? (/\.webm$/i.test(file.name) ? "video/webm" : /\.mov$/i.test(file.name) ? "video/quicktime" : "video/mp4") : (/\.png$/i.test(file.name) ? "image/png" : /\.webp$/i.test(file.name) ? "image/webp" : "image/jpeg");
    if (file.size > 24 * 1048576) return msg("Файл " + (file.size / 1048576).toFixed(1) + " МБ — больше 24 МБ. Сожмите его или загрузите на YouTube и вставьте ссылку.");
    $("#hmUpInfo").textContent = "⏳ Загружаю " + file.name + " (" + (file.size / 1048576).toFixed(1) + " МБ)…";
    try {
      const j = await api("/admin/hero-upload", { method: "POST", headers: { "Content-Type": ct }, body: file });
      uploaded = { url: j.url, ct };
      $("#hmUpInfo").textContent = "✅ Загружено: " + file.name + " (" + (file.size / 1048576).toFixed(1) + " МБ). Теперь нажмите «💾 Сохранить на сайте».";
      preview();
    } catch (e) { $("#hmUpInfo").textContent = ""; msg("Не удалось загрузить: " + esc(e.message)); }
  }
  function describe(m) {
    if (!m || !m.type || m.type === "default") return "Сейчас на главной: <b>стандартное видео Марины</b>.";
    const t = m.type === "image" ? "картинка" : m.type === "video" ? "видео" : "ссылка";
    return "Сейчас на главной: <b>" + t + "</b> — <span class='kb-mono'>" + esc(String(m.src || "").slice(0, 120)) + "</span>" + (m.updated_at ? " <small>(изменено " + new Date(m.updated_at).toLocaleString("ru-RU") + ")</small>" : "");
  }
  async function load() {
    try { const j = await api("/admin/hero-media"); current = j.media || { type: "default" }; }
    catch (e) { $("#hmCur").textContent = "Не удалось получить текущую настройку: " + e.message; return; }
    $("#hmCur").innerHTML = describe(current);
    $("#hmCaption").value = current.caption || ""; $("#hmFormat").value = current.format || "";
    if (current.type === "image") { setKind("image"); if (/^\/public\//.test(current.src)) uploaded = { url: current.src }; else $("#hmImageUrl").value = current.src || ""; }
    else if (current.type === "video") { setKind("video"); if (/^\/public\//.test(current.src)) uploaded = { url: current.src }; else $("#hmVideoUrl").value = current.src || ""; }
    else if (current.type === "link") { setKind("link"); $("#hmLinkUrl").value = current.src || ""; }
    else setKind("video");
    preview();
  }
  root.querySelectorAll("[data-hk]").forEach((b) => b.onclick = () => setKind(b.dataset.hk));
  $("#hmVideoFile").onchange = (e) => upload(e.target.files[0], true);
  $("#hmImageFile").onchange = (e) => upload(e.target.files[0], false);
  ["#hmVideoUrl", "#hmImageUrl", "#hmLinkUrl"].forEach((s) => $(s).addEventListener("input", () => { uploaded = null; preview(); }));
  $("#hmFormat").onchange = () => preview();
  $("#hmSave").onclick = async () => {
    const m = draft();
    if (m.type !== "default" && !m.src) return msg("Сначала выберите файл или вставьте ссылку.");
    if (m.type !== "default" && !/^https:\/\//i.test(m.src) && !/^\/public\/media\//.test(m.src) && !/^assets\//.test(m.src) && !/^<iframe/i.test(m.src)) return msg("Ссылка должна начинаться с https://");
    if (/^<iframe/i.test(m.src)) { const x = m.src.match(/src=["']([^"']+)["']/i); if (x) m.src = x[1].replace(/&amp;/g, "&"); }
    $("#hmSave").disabled = true;
    try { const j = await api("/admin/hero-media", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(m) }); current = j.media; $("#hmCur").innerHTML = describe(current); msg("✅ Сохранено. На главной странице сайта это уже показывается — откройте <a href='./' target='_blank'>главную</a> и обновите её.", true); }
    catch (e) { msg("Не удалось сохранить: " + esc(e.message)); }
    finally { $("#hmSave").disabled = false; }
  };
  $("#hmReset").onclick = async () => {
    if (!confirm("Вернуть на главную стандартное видео Марины?")) return;
    try { const j = await api("/admin/hero-media", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "default" }) }); current = j.media; $("#hmCaption").value = ""; $("#hmFormat").value = ""; $("#hmVideoUrl").value = ""; $("#hmImageUrl").value = ""; $("#hmLinkUrl").value = ""; setKind("video"); $("#hmCur").innerHTML = describe(current); msg("↩️ Возвращено стандартное видео Марины.", true); }
    catch (e) { msg("Не удалось: " + esc(e.message)); }
  };
  let loaded = false;
  const once = () => { const adm = document.getElementById("adm"); if (!loaded && key() && adm && adm.style.display !== "none") { loaded = true; load(); } };
  const tab = document.querySelector('#tabs [data-p="base"]');
  if (tab) tab.addEventListener("click", once);
  const adm = document.getElementById("adm");
  if (adm) new MutationObserver(once).observe(adm, { attributes: true, attributeFilter: ["style"] });
  once();
})();
