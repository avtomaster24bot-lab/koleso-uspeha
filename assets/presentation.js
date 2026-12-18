/* Презентация Марины Степановой на главной (блок «Видео-презентация»).
   По умолчанию — видео Марины из index.html (assets/video/prezentaciya.mp4), работает сразу.
   Затем страница спрашивает сервер koleso-notify: GET /public/hero-media.
   Если в админке (вкладка «🎬 Видео и база знаний» → «🎬 Презентация на главной») задано другое —
   видео, картинка или ссылка из соцсетей — блок плавно заменяется на выбранное.
   Запасной вариант без сервера: assets/config.js → presentationVideo. */
(function () {
  "use strict";
  var box = document.getElementById("presVideo"); if (!box) return;
  var stage = box.querySelector(".pv-stage");
  var cap = box.querySelector(".pv-cap");
  var C = (window.SITE_CONFIG && window.SITE_CONFIG.presentationVideo) || {};
  var API = ((window.KB_CONFIG && window.KB_CONFIG.notifyEndpoint) || (window.SITE_CONFIG && window.SITE_CONFIG.notifyEndpoint) || "https://koleso-notify.avtomaster24bot.workers.dev/").replace(/\/$/, "");
  var DEF_CAP = (cap && cap.textContent) || "Видео-презентация · Марина Степанова";

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function abs(u) { u = String(u || ""); return /^\/public\/media\//.test(u) ? API + u : u; }

  /* Распознавание ссылок: возвращает {kind: "video"|"image"|"iframe", url, vertical, provider} */
  function detect(src) {
    var s = String(src || "").trim(), m;
    var ifr = s.match(/<iframe[^>]+src=["']([^"']+)["']/i); if (ifr) s = ifr[1].replace(/&amp;/g, "&");
    if (!s) return null;
    if ((m = s.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|live\/|shorts\/|embed\/|v\/)|youtu\.be\/)([\w-]{11})/i)))
      return { kind: "iframe", provider: "YouTube", vertical: /\/shorts\//i.test(s), url: "https://www.youtube-nocookie.com/embed/" + m[1] + "?rel=0&modestbranding=1&playsinline=1&iv_load_policy=3" };
    if ((m = s.match(/(?:vk(?:video)?\.(?:com|ru)|vk\.ru)\/(?:video|clip)(-?\d+)_(\d+)/i)))
      return { kind: "iframe", provider: "VK Видео", vertical: /clip/i.test(s), url: "https://vk.com/video_ext.php?oid=" + m[1] + "&id=" + m[2] + "&hd=2" };
    if ((m = s.match(/rutube\.ru\/(?:video|shorts|play\/embed)\/([\w]+)/i)))
      return { kind: "iframe", provider: "RuTube", vertical: /\/shorts\//i.test(s), url: "https://rutube.ru/play/embed/" + m[1] };
    if ((m = s.match(/(?:player\.)?vimeo\.com\/(?:video\/)?(\d+)/i)))
      return { kind: "iframe", provider: "Vimeo", url: "https://player.vimeo.com/video/" + m[1] };
    if ((m = s.match(/tiktok\.com\/(?:@[\w.-]+\/video\/|embed\/(?:v2\/)?|v\/)(\d+)/i)))
      return { kind: "iframe", provider: "TikTok", vertical: true, url: "https://www.tiktok.com/embed/v2/" + m[1] };
    if ((m = s.match(/instagram\.com\/(?:[\w.-]+\/)?(reel|reels|p|tv)\/([\w-]+)/i)))
      return { kind: "iframe", provider: "Instagram", vertical: true, url: "https://www.instagram.com/" + (m[1] === "reels" ? "reel" : m[1]) + "/" + m[2] + "/embed/" };
    if (/\.(jpe?g|png|webp|gif|avif)(\?|#|$)/i.test(s)) return { kind: "image", provider: "Картинка", url: s };
    if (/\.(mp4|webm|mov|m4v|ogv|m3u8)(\?|#|$)/i.test(s) || /^\/public\/media\//.test(s) || /^assets\//.test(s) || /^blob:/.test(s)) return { kind: "video", provider: "Видео", url: s };
    if (/^https:\/\//i.test(s)) return { kind: "iframe", provider: "Ссылка", url: s };
    return null;
  }

  function setFormat(fmt, media) {
    box.classList.remove("pv-vertical", "pv-horizontal", "pv-portrait", "pv-square");
    if (!fmt && media && media.vertical) fmt = "vertical";
    if (!fmt) fmt = media && media.kind === "iframe" ? "horizontal" : "portrait";
    box.classList.add("pv-" + fmt);
  }
  function protect(v) {
    v.setAttribute("controlsList", "nodownload noremoteplayback"); v.setAttribute("disablepictureinpicture", "");
    v.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  }
  function addPlay(v) {
    var pb = document.createElement("button");
    pb.type = "button"; pb.className = "pv-play"; pb.setAttribute("aria-label", "Смотреть видео-презентацию");
    pb.innerHTML = "<span>▶</span>"; stage.appendChild(pb);
    pb.addEventListener("click", function () { var p = v.play(); if (p && p.catch) p.catch(function () {}); });
    v.addEventListener("play", function () { box.classList.add("started"); });
    v.addEventListener("pause", function () { if (v.ended) box.classList.remove("started"); });
    v.addEventListener("ended", function () { box.classList.remove("started"); });
  }
  box.addEventListener("contextmenu", function (e) { if (e.target && (e.target.tagName === "VIDEO" || e.target.tagName === "IMG")) e.preventDefault(); });

  /* Видео по умолчанию уже стоит в разметке */
  var def = stage.querySelector("video");
  if (def) { protect(def); addPlay(def); }
  setFormat(["horizontal", "vertical", "portrait", "square"].indexOf(C.format) >= 0 ? C.format : "portrait");

  function render(media) {
    if (!media || !media.type || media.type === "default") return false;
    var src = abs(media.src), d = detect(src);
    if (!d) return false;
    if (media.type === "image") d = { kind: "image", provider: "Картинка", url: src };
    if (media.type === "video" && d.kind !== "video") d = { kind: "video", provider: "Видео", url: src };
    box.classList.remove("started", "pv-yt", "pv-image");
    stage.innerHTML = "";
    if (d.kind === "video") {
      var v = document.createElement("video");
      v.controls = true; v.playsInline = true; v.preload = "metadata"; v.setAttribute("playsinline", "");
      v.setAttribute("aria-label", "Видео-презентация Марины Степановой");
      if (media.poster) v.poster = abs(media.poster);
      v.src = src; protect(v); stage.appendChild(v); addPlay(v);
      v.addEventListener("loadedmetadata", function () { if (!media.format && v.videoWidth && v.videoHeight) setFormat(v.videoHeight > v.videoWidth * 1.5 ? "vertical" : v.videoHeight > v.videoWidth ? "portrait" : v.videoHeight === v.videoWidth ? "square" : "horizontal"); });
    } else if (d.kind === "image") {
      var im = document.createElement("img");
      im.src = src; im.alt = media.caption || "Марина Степанова"; im.className = "pv-poster"; im.setAttribute("oncontextmenu", "return false");
      stage.appendChild(im); box.classList.add("pv-image");
      im.addEventListener("load", function () { if (!media.format && im.naturalWidth) setFormat(im.naturalHeight > im.naturalWidth * 1.5 ? "vertical" : im.naturalHeight > im.naturalWidth ? "portrait" : im.naturalHeight === im.naturalWidth ? "square" : "horizontal"); });
    } else {
      var f = document.createElement("iframe");
      f.src = d.url; f.title = "Видео-презентация Марины Степановой"; f.loading = "lazy";
      f.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture"; f.allowFullscreen = true;
      f.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
      stage.appendChild(f); box.classList.add("started");
      if (/youtube/.test(d.url)) {
        box.classList.add("pv-yt");
        var t = document.createElement("div"); t.className = "pv-guard pv-guard-top"; t.setAttribute("aria-hidden", "true"); stage.appendChild(t);
        var b = document.createElement("div"); b.className = "pv-guard pv-guard-br"; b.setAttribute("aria-hidden", "true"); stage.appendChild(b);
      }
    }
    setFormat(media.format, d);
    if (cap) cap.textContent = media.caption || DEF_CAP;
    box.setAttribute("data-source", d.provider);
    return true;
  }
  window.KSJPresentation = { detect: detect, render: render };

  /* Настройка из админки (мгновенно, без публикации на GitHub) */
  try {
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 8000) : null;
    fetch(API + "/public/hero-media?t=" + Date.now(), { cache: "no-store", signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (timer) clearTimeout(timer); if (j && j.ok && j.media) render(j.media); })
      .catch(function () { /* сервер недоступен — остаётся видео Марины по умолчанию */ });
  } catch (e) {}
})();
