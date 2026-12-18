/* Универсальный плеер базы: YouTube, VK, Rutube, Kinescope, Google Drive, Телебосс, mp4/webm и аудио mp3 сайта.
   YouTube показывается через youtube-nocookie.com во встроенном плеере прямо на сайте;
   поверх — бейдж «© Марина Степанова · Код счастливой жизни» и прозрачные защитные зоны,
   которые закрывают кликабельные элементы YouTube (название/канал сверху, логотип YouTube и «Поделиться» снизу). */
window.KBPlayer = (function () {
  const YT_RE = /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|live\/|shorts\/|embed\/|v\/|e\/)|youtu\.be\/|youtube\.com\/attribution_link\?[^#]*v%3D)([\w-]{11})/i;
  function clean(src) {
    src = String(src || "").trim();
    const m = src.match(/<iframe[^>]+src=["']([^"']+)["']/i); if (m) src = m[1];
    return src.replace(/&amp;/g, "&");
  }
  function ytId(src) { const m = clean(src).match(YT_RE); return m ? m[1] : null; }
  function ytStart(src) {
    const m = clean(src).match(/[?&#](?:t|start)=(?:(\d+)h)?(?:(\d+)m)?(\d+)s?(?:&|$)/i);
    if (!m) return 0; return (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + (+(m[3] || 0));
  }
  function ytUrl(id, start) {
    return "https://www.youtube-nocookie.com/embed/" + id + "?rel=0&modestbranding=1&playsinline=1&iv_load_policy=3&color=white" + (start ? "&start=" + start : "");
  }
  function embed(src) {
    if (!src) return null; let m; src = clean(src);
    const id = ytId(src);
    if (id) { const st = ytStart(src); return { kind: "iframe", id, url: ytUrl(id, st), yt: true, shorts: /\/shorts\//i.test(src) }; }
    if (/youtube\.com|youtu\.be/i.test(src)) return { kind: "bad", url: src };
    if ((m = src.match(/vk(?:video)?\.(?:com|ru)\/video(-?\d+)_(\d+)/))) return { kind: "iframe", url: "https://vk.com/video_ext.php?oid=" + m[1] + "&id=" + m[2] + "&hd=2" };
    if ((m = src.match(/rutube\.ru\/(?:video|play\/embed)\/([\w]+)/))) return { kind: "iframe", url: "https://rutube.ru/play/embed/" + m[1] };
    if ((m = src.match(/kinescope\.io\/(?:embed\/)?([\w]+)/))) return { kind: "iframe", url: "https://kinescope.io/embed/" + m[1] };
    if ((m = src.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/))) return { kind: "iframe", url: "https://drive.google.com/file/d/" + m[1] + "/preview" };
    if (/teleboss\.ru\//.test(src)) return { kind: "iframe", url: src, external: src };
    if (/\.(mp3|m4a|ogg|wav|aac)(\?|$)/i.test(src)) return { kind: "audio", url: src };
    if (/\.(mp4|webm|m4v|mov)(\?|$)/i.test(src) || /^(assets|videos)\//.test(src) || /^blob:/.test(src)) return { kind: "video", url: src };
    return { kind: "iframe", url: src, external: src };
  }
  /* Чистая ссылка для хранения: для YouTube — https://www.youtube.com/watch?v=ID (с сохранением времени старта). */
  function normalize(src) {
    src = clean(src); const id = ytId(src); if (!id) return src;
    const st = ytStart(src); return "https://www.youtube.com/watch?v=" + id + (st ? "&t=" + st + "s" : "");
  }
  function seconds(t) { return String(t).split(":").reduce((a, x) => a * 60 + (+x || 0), 0); }
  const BADGE = '<div class="kb-badge"><span class="kb-mark"></span>© Марина Степанова · Код счастливой жизни</div>';
  const SHIELD = '<div class="kb-yt-guard kb-yt-top" aria-hidden="true"></div><div class="kb-yt-guard kb-yt-br" aria-hidden="true"></div>' +
    '<button type="button" class="kb-fs" title="На весь экран" aria-label="На весь экран">⛶</button>';
  function bindGuards(el) {
    el.querySelectorAll(".kb-player").forEach((p) => {
      p.addEventListener("contextmenu", (ev) => ev.preventDefault());
      p.querySelectorAll("video,audio").forEach((v) => { v.setAttribute("controlsList", "nodownload noremoteplayback"); v.setAttribute("disablepictureinpicture", ""); v.addEventListener("contextmenu", (ev) => ev.preventDefault()); });
    });
    el.querySelectorAll(".kb-fs").forEach((b) => b.onclick = () => {
      const p = b.closest(".kb-player");
      if (document.fullscreenElement) { document.exitFullscreen(); return; }
      const f = p.requestFullscreen || p.webkitRequestFullscreen; if (f) f.call(p);
    });
  }
  function render(el, item) {
    const esc = window.KB.esc, e = embed(item.video && item.video.src), a = item.audio ? { kind: "audio", url: item.audio } : null;
    let html = "";
    if (e && e.kind === "bad") html += '<div class="kb-player kb-empty"><div><div style="font-size:40px">🎬</div><b>Ссылка YouTube не распознана</b><br><small>Проверьте ссылку на видео.</small></div>' + BADGE + "</div>";
    else if (e && e.kind !== "audio") html += '<div class="kb-player' + (e.yt ? " kb-yt" : "") + (e.shorts ? " kb-shorts" : "") + '">' + (e.kind === "video" ? '<video controls playsinline controlsList="nodownload noremoteplayback" disablepictureinpicture oncontextmenu="return false" src="' + esc(e.url) + '"></video>' : '<iframe src="' + esc(e.url) + '" title="Видео" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen loading="lazy"></iframe>' + (e.yt ? SHIELD : "")) + BADGE + "</div>" + (e.external ? '<p class="kb-small"><a target="_blank" rel="noopener" href="' + esc(e.external) + '">Не открывается? Смотреть запись в новом окне ↗</a></p>' : "");
    else if (!a && !(e && e.kind === "audio")) html += '<div class="kb-player kb-empty"><div><div style="font-size:40px">🎬</div><b>Запись скоро появится</b><br><small>Марина добавит видео после обработки (заставка + финал).</small></div>' + BADGE + "</div>";
    const au = (e && e.kind === "audio") ? e : a;
    if (au) html += '<div class="kb-audio"><div class="kb-audio-h"><span class="kb-mark"></span><b>' + (e && e.kind !== "audio" ? "Аудио-объяснение" : "Слушать") + '</b><small>© Марина Степанова</small></div><audio controls preload="none" controlsList="nodownload" oncontextmenu="return false" src="' + esc(au.url) + '"></audio></div>';
    el.innerHTML = html;
    bindGuards(el);
    return { seek(t) { const v = el.querySelector("video") || el.querySelector("audio"); if (v && (el.querySelector("video") || !el.querySelector("iframe"))) { v.currentTime = seconds(t); v.play(); } else if (e && e.yt) { const f = el.querySelector("iframe"); if (f) f.src = e.url + "&start=" + seconds(t) + "&autoplay=1"; } else if (v) { v.currentTime = seconds(t); v.play().catch(function(){}); } } };
  }
  return { embed, render, seconds, normalize, ytId };
})();
