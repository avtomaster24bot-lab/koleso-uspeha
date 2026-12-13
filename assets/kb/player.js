/* Универсальный плеер базы: YouTube, VK, Rutube, Kinescope, Google Drive, Телебосс, mp4/webm и аудио mp3 сайта.
   Поверх — бейдж «© Марина Степанова · Код счастливой жизни». */
window.KBPlayer = (function () {
  function embed(src) {
    if (!src) return null; let m;
    if ((m = src.match(/(?:youtube\.com\/(?:watch\?v=|live\/|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/))) return { kind: "iframe", url: "https://www.youtube.com/embed/" + m[1] + "?rel=0&modestbranding=1", yt: true };
    if ((m = src.match(/vk(?:video)?\.(?:com|ru)\/video(-?\d+)_(\d+)/))) return { kind: "iframe", url: "https://vk.com/video_ext.php?oid=" + m[1] + "&id=" + m[2] + "&hd=2" };
    if ((m = src.match(/rutube\.ru\/(?:video|play\/embed)\/([\w]+)/))) return { kind: "iframe", url: "https://rutube.ru/play/embed/" + m[1] };
    if ((m = src.match(/kinescope\.io\/(?:embed\/)?([\w]+)/))) return { kind: "iframe", url: "https://kinescope.io/embed/" + m[1] };
    if ((m = src.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/))) return { kind: "iframe", url: "https://drive.google.com/file/d/" + m[1] + "/preview" };
    if (/teleboss\.ru\//.test(src)) return { kind: "iframe", url: src, external: src };
    if (/\.(mp3|m4a|ogg|wav|aac)(\?|$)/i.test(src)) return { kind: "audio", url: src };
    if (/\.(mp4|webm|m4v|mov)(\?|$)/i.test(src) || /^(assets|videos)\//.test(src) || /^blob:/.test(src)) return { kind: "video", url: src };
    return { kind: "iframe", url: src, external: src };
  }
  function seconds(t) { return String(t).split(":").reduce((a, x) => a * 60 + (+x || 0), 0); }
  const BADGE = '<div class="kb-badge"><span class="kb-mark"></span>© Марина Степанова · Код счастливой жизни</div>';
  function render(el, item) {
    const esc = window.KB.esc, e = embed(item.video && item.video.src), a = item.audio ? { kind: "audio", url: item.audio } : null;
    let html = "";
    if (e && e.kind !== "audio") html += '<div class="kb-player">' + (e.kind === "video" ? '<video controls playsinline controlsList="nodownload" oncontextmenu="return false" src="' + esc(e.url) + '"></video>' : '<iframe src="' + esc(e.url) + '" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen loading="lazy"></iframe>') + BADGE + "</div>" + (e.external ? '<p class="kb-small"><a target="_blank" rel="noopener" href="' + esc(e.external) + '">Не открывается? Смотреть запись в новом окне ↗</a></p>' : "");
    else if (!a && !(e && e.kind === "audio")) html += '<div class="kb-player kb-empty"><div><div style="font-size:40px">🎬</div><b>Запись скоро появится</b><br><small>Марина добавит видео после обработки (заставка + финал).</small></div>' + BADGE + "</div>";
    const au = (e && e.kind === "audio") ? e : a;
    if (au) html += '<div class="kb-audio"><div class="kb-audio-h"><span class="kb-mark"></span><b>' + (e && e.kind !== "audio" ? "Аудио-объяснение" : "Слушать") + '</b><small>© Марина Степанова</small></div><audio controls preload="none" controlsList="nodownload" src="' + esc(au.url) + '"></audio></div>';
    el.innerHTML = html;
    return { seek(t) { const v = el.querySelector("video") || el.querySelector("audio"); if (v && (el.querySelector("video") || !el.querySelector("iframe"))) { v.currentTime = seconds(t); v.play(); } else if (e && e.yt) { el.querySelector("iframe").src = e.url + "&start=" + seconds(t) + "&autoplay=1"; } else if (v) { v.currentTime = seconds(t); v.play(); } } };
  }
  return { embed, render, seconds };
})();
