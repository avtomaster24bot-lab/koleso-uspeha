/* Раздел «🧘 Медитации» (аудио и видео) для главной страницы и закрытой базы.
   Загружает список из koleso-notify (GET /public/meditations). */
window.KBMeditations = (function () {
  "use strict";
  const KB = window.KB || {};
  const C = window.KB_CONFIG || {};
  const API = (C.notifyEndpoint || "https://koleso-notify.avtomaster24bot.workers.dev/").replace(/\/$/, "");
  const esc = KB.esc || ((s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
  const abs = (u) => /^\/public\/media\//.test(u || "") ? API + u : String(u || "");
  let activeAudio = null, activeCard = null;

  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) return "0:00";
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return m + ":" + String(s).padStart(2, "0");
  }

  function injectStyles() {
    if (document.getElementById("kbMedCss")) return;
    const st = document.createElement("style");
    st.id = "kbMedCss";
    st.textContent =
      "@keyframes kbMedPulse{0%,100%{box-shadow:0 0 0 0 rgba(200,85,61,.4),0 10px 26px -10px rgba(43,36,32,.35)}50%{box-shadow:0 0 0 12px rgba(200,85,61,0),0 12px 32px -8px rgba(168,65,44,.45)}}" +
      ".med-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}" +
      "@media(max-width:780px){.med-grid{grid-template-columns:1fr}}" +
      ".med-card{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:22px;display:flex;flex-direction:column;gap:12px;transition:transform .2s,box-shadow .2s,border-color .2s;box-shadow:var(--sh)}" +
      ".med-card.playing{border-color:rgba(200,85,61,.55);box-shadow:0 16px 42px -20px rgba(168,65,44,.38)}" +
      ".med-tags{display:flex;flex-wrap:wrap;gap:6px}" +
      ".med-tag{display:inline-block;padding:4px 10px;border-radius:999px;font-size:12.5px;font-weight:700;background:#f4ebdf;color:#5c3d28}" +
      ".med-tag.kind{background:#f7e4d8;color:var(--accent-d)}" +
      ".med-top{display:flex;align-items:center;gap:14px}" +
      ".med-orb{flex:0 0 56px;width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:20px;color:#2b2420;background:linear-gradient(135deg,#f7d79a,#e3ab63);box-shadow:0 8px 22px -10px rgba(200,140,60,.85);transition:transform .18s}" +
      ".med-orb:hover{transform:scale(1.05)}" +
      ".med-card.playing .med-orb{background:linear-gradient(135deg,#c8553d,#a8412c);color:#fff;animation:kbMedPulse 2.4s ease-in-out infinite}" +
      ".med-bar{display:flex;align-items:center;gap:10px;background:#f8f2ea;border-radius:14px;padding:10px 12px}" +
      ".med-range{flex:1;accent-color:#c8553d;cursor:pointer;height:6px;margin:0;padding:0;border:0;background:transparent}" +
      ".med-time{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap;min-width:74px;text-align:right}" +
      ".med-mute{background:none;border:0;cursor:pointer;font-size:16px;padding:2px 4px;opacity:.8}.med-mute:hover{opacity:1}" +
      ".med-vid-wrap{margin-top:8px}" +
      ".med-banner{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:20px 22px;margin-top:18px;display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap;box-shadow:var(--sh)}";
    document.head.appendChild(st);
  }

  function renderCard(m) {
    const isVid = m.format === "video";
    const src = abs(m.src);
    const meta = (m.tag ? '<span class="med-tag">' + esc(m.tag) + "</span>" : "") +
      '<span class="med-tag kind">' + (isVid ? "🎬 Видео" : "🎧 Аудио") + (m.duration ? " · " + esc(m.duration) : "") + "</span>";
    const body = isVid
      ? (src
        ? '<div><button type="button" class="btn sm" data-vid-open>▶ Смотреть практику</button><div class="med-vid-wrap" style="display:none"></div></div>'
        : '<p class="small muted" style="margin:0">⏳ Видеопрактика скоро появится.</p>')
      : (src
        ? '<div class="med-top"><button type="button" class="med-orb" data-play aria-label="Воспроизвести или пауза">▶</button><div style="flex:1;min-width:0"><div class="small muted">Нажмите, чтобы начать практику</div>' +
          '<div class="med-bar" style="margin-top:6px"><input type="range" class="med-range" min="0" max="1000" value="0" aria-label="Перемотка"><span class="med-time">0:00 / ' + esc(m.duration || "—") + '</span><button type="button" class="med-mute" data-mute aria-label="Звук">🔊</button></div></div></div><audio preload="metadata" controlsList="nodownload" src="' + esc(src) + '"></audio>'
        : '<p class="small muted" style="margin:0">⏳ Аудиозапись скоро появится.</p>');
    return '<div class="med-card" data-mid="' + esc(m.id) + '"><div class="med-tags">' + meta + '</div><h3 style="font-size:22px;margin:0">' + esc(m.title) + "</h3>" +
      (m.desc ? '<p style="margin:0;color:var(--muted);font-size:15px;line-height:1.55">' + esc(m.desc) + "</p>" : "") + body + "</div>";
  }

  function wireCards(root, list) {
    const byId = Object.fromEntries(list.map((m) => [m.id, m]));
    root.querySelectorAll(".med-card").forEach((card) => {
      const m = byId[card.dataset.mid]; if (!m) return;
      const src = abs(m.src);
      const audio = card.querySelector("audio");
      if (audio) {
        const btn = card.querySelector("[data-play]");
        const range = card.querySelector(".med-range");
        const time = card.querySelector(".med-time");
        const mute = card.querySelector("[data-mute]");
        const setUI = () => {
          const playing = !audio.paused && !audio.ended;
          card.classList.toggle("playing", playing);
          btn.textContent = playing ? "⏸" : "▶";
        };
        btn.onclick = () => {
          if (activeAudio && activeAudio !== audio) { activeAudio.pause(); if (activeCard) activeCard.classList.remove("playing"); }
          if (audio.paused) { audio.play().catch(() => {}); activeAudio = audio; activeCard = card; }
          else audio.pause();
          setUI();
        };
        audio.addEventListener("play", setUI);
        audio.addEventListener("pause", setUI);
        audio.addEventListener("ended", () => { range.value = 0; setUI(); });
        audio.addEventListener("loadedmetadata", () => { time.textContent = fmtTime(audio.currentTime) + " / " + fmtTime(audio.duration); });
        audio.addEventListener("timeupdate", () => {
          if (isFinite(audio.duration) && audio.duration > 0) {
            range.value = Math.round((audio.currentTime / audio.duration) * 1000);
            time.textContent = fmtTime(audio.currentTime) + " / " + fmtTime(audio.duration);
          }
        });
        range.addEventListener("input", () => { if (isFinite(audio.duration) && audio.duration > 0) audio.currentTime = (range.value / 1000) * audio.duration; });
        mute.onclick = () => { audio.muted = !audio.muted; mute.textContent = audio.muted ? "🔇" : "🔊"; };
      }
      const vbtn = card.querySelector("[data-vid-open]");
      if (vbtn) {
        const wrap = card.querySelector(".med-vid-wrap");
        vbtn.onclick = () => {
          if (wrap.style.display !== "none") { wrap.style.display = "none"; wrap.innerHTML = ""; vbtn.textContent = "▶ Смотреть практику"; return; }
          if (activeAudio) activeAudio.pause();
          wrap.style.display = ""; vbtn.textContent = "✕ Свернуть видео";
          if (window.KBPlayer) window.KBPlayer.render(wrap, { video: { src } });
          else wrap.innerHTML = '<div class="kb-pl"><video controls playsinline style="width:100%" src="' + esc(src) + '"></video></div>';
        };
      }
    });
  }

  async function mount(el, mode) {
    if (!el) return;
    injectStyles();
    try {
      const r = await fetch(API + "/public/meditations", { cache: "no-store" });
      if (!r.ok) throw new Error("http " + r.status);
      const j = await r.json();
      const all = (j.items || []).filter((m) => !m.hidden);
      const free = all.filter((m) => m.access !== "baza");
      const locked = all.filter((m) => m.access === "baza");
      const show = mode === "baza" ? all : free;
      if (mode === "baza" && !show.length) { el.style.display = "none"; return; }
      if (mode === "baza") el.style.display = "";
      if (!show.length && !locked.length) {
        el.innerHTML = '<div class="med-banner" style="margin-top:0"><div><b>🧘 Раздел медитаций наполняется</b><p class="small muted" style="margin:6px 0 0">Скоро здесь появятся авторские потоковые аудио- и видеопрактики от Марины Степановой. Живые медитации проходят каждый понедельник в закрытом клубе.</p></div><button type="button" class="btn sm" onclick="window.KBCommunity && KBCommunity.openClub()">✨ О закрытом клубе</button></div>';
        return;
      }
      let html = mode === "baza" ? '<h2 style="font-size:clamp(24px,3.6vw,34px);margin:40px 0 14px">🧘 Медитации и практики</h2>' : "";
      if (show.length) html += '<div class="med-grid">' + show.map(renderCard).join("") + "</div>";
      if (mode !== "baza" && locked.length) {
        const w = locked.length === 1 ? "практика" : (locked.length < 5 ? "практики" : "практик");
        html += '<div class="med-banner"><div><b>🔒 Ещё ' + locked.length + " " + w + ' в закрытой базе</b><p class="small muted" style="margin:6px 0 0">Глубокие аудио- и видеомедитации доступны участникам закрытой базы записей.</p></div><a class="btn sm" href="baza.html">Войти в базу →</a></div>';
      }
      el.innerHTML = html;
      wireCards(el, show);
    } catch (_) {
      if (mode !== "baza") {
        el.innerHTML = '<div class="med-banner" style="margin-top:0"><div><b>🧘 Медитации и практики состояния</b><p class="small muted" style="margin:6px 0 0">Раздел медитаций временно недоступен — обновите страницу чуть позже или загляните в закрытый клуб.</p></div><button type="button" class="btn ghost sm" onclick="window.KBCommunity && KBCommunity.openClub()">✨ Закрытый клуб</button></div>';
      }
    }
  }

  return { mount };
})();
