/* Stories 1080×1920 (Telegram, Instagram, VK) в тёплом стиле «Кода счастливой жизни»: 5 шаблонов × 3 палитры */
window.KBStories = (function () {
  const W = 1080, H = 1920;
  const themes = {
    terracotta: { bg: ["#c8553d", "#6e2c1f"], text: "#FFFFFF", accent: "#f7d79a", soft: "rgba(247,215,154,.35)", btnText: "#2b2420" },
    cream:      { bg: ["#fbf6ef", "#f4ebdf"], text: "#2b2420", accent: "#c8553d", soft: "rgba(246,185,166,.55)", btnText: "#FFFFFF" },
    mint:       { bg: ["#cfe9df", "#2f5d50"], text: "#2b2420", accent: "#2f5d50", soft: "rgba(255,255,255,.5)", btnText: "#FFFFFF", textBottom: "#FFFFFF" }
  };
  const templates = {
    quote:    { label: "Цитата дня", kicker: "Цитата дня", title: "", text: "Самозванец — не враг. Это сигнал. И на него можно ответить иначе.", footer: "t.me/koleso_uspeha", theme: "terracotta" },
    announce: { label: "Анонс тренинга", kicker: "Тренинг онлайн", title: "Я вижу деньги", text: "Четверг · 19:00 МСК\nМодуль 1 «Танго с деньгами»", footer: "Запись — ссылка в профиле", theme: "cream" },
    mini:     { label: "Мини-тренинг", kicker: "Мини-тренинг · 1–1,5 часа", title: "Самозванец. Кто у руля?", text: "Увидеть свой сценарий и развернуть его в ресурс", footer: "Запись в закрытой базе", theme: "mint" },
    base:     { label: "Закрытая база", kicker: "Новое", title: "Закрытая база записей", text: "6 модулей · 8 мини-тренингов\nмарафоны · «Лила» · клуб\nДоступ по личному ключу", footer: "koleso-uspeha · baza", theme: "terracotta" },
    diag:     { label: "Диагностика / сессия", kicker: "Лично с Мариной", title: "Диагностика 1 на 1", text: "30 минут, чтобы увидеть, что тормозит именно вас\nСвободные окна — на сайте", footer: "Запись: ссылка в профиле", theme: "cream" }
  };
  function wrap(ctx, text, maxW) {
    const lines = []; String(text).split("\n").forEach((para) => { let line = ""; para.split(" ").forEach((w) => { const t = line ? line + " " + w : w; if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }); lines.push(line); }); return lines;
  }
  function wheel(ctx, x, y, r, hole) {
    const cols = ["#f6b9a6", "#f7d79a", "#cfe9df", "#f6b9a6", "#f7d79a", "#bccfdc"];
    cols.forEach((c, i) => { ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r, -Math.PI / 2 + i * Math.PI / 3, -Math.PI / 2 + (i + 1) * Math.PI / 3); ctx.closePath(); ctx.fillStyle = c; ctx.fill(); });
    ctx.beginPath(); ctx.arc(x, y, r * 0.42, 0, Math.PI * 2); ctx.fillStyle = hole; ctx.fill();
  }
  function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  async function draw(canvas, o) {
    canvas.width = W; canvas.height = H; const ctx = canvas.getContext("2d"), th = themes[o.theme] || themes.terracotta;
    try { await document.fonts.load("600 80px Lora"); await document.fonts.load("700 40px Manrope"); } catch (e) {}
    const g = ctx.createLinearGradient(0, 0, W * .4, H); g.addColorStop(0, th.bg[0]); g.addColorStop(1, th.bg[1]); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    [[920, 220, 460], [80, 1560, 560]].forEach(([x, y, r]) => { const rg = ctx.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, th.soft); rg.addColorStop(1, "rgba(255,255,255,0)"); ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H); });
    ctx.globalAlpha = .18; wheel(ctx, W + 60, -40, 380, "rgba(0,0,0,0)"); ctx.globalAlpha = 1;
    wheel(ctx, W / 2, 250, 86, th.bg[0]);
    ctx.textAlign = "center"; ctx.fillStyle = th.accent; ctx.font = "800 34px Manrope, sans-serif";
    ctx.fillText((o.kicker || "").toUpperCase(), W / 2, 430);
    let y = 640;
    if (o.title) { ctx.fillStyle = th.text; const big = o.title.length > 22 ? 92 : 112; ctx.font = "600 " + big + "px Lora, Georgia, serif"; const L = wrap(ctx, o.title, W - 180); L.forEach((l, i) => ctx.fillText(l, W / 2, y + i * (big + 12))); y += L.length * (big + 12) + 30;
      ctx.fillStyle = th.accent; ctx.fillRect(W / 2 - 60, y - 16, 120, 5); y += 90; }
    const bigT = !o.title; ctx.fillStyle = th.text; ctx.font = bigT ? "italic 500 80px Lora, Georgia, serif" : "600 50px Manrope, sans-serif";
    const L2 = wrap(ctx, o.text || "", W - 200), lh = bigT ? 100 : 72; if (bigT) y = Math.max(y, (H - L2.length * lh) / 2 + 20);
    L2.forEach((l, i) => ctx.fillText(l, W / 2, y + i * lh));
    ctx.fillStyle = th.textBottom || th.text; ctx.globalAlpha = .95; ctx.font = "600 46px Lora, Georgia, serif"; ctx.fillText("Марина Степанова", W / 2, H - 270);
    ctx.globalAlpha = .75; ctx.font = "600 28px Manrope, sans-serif"; ctx.fillText("Код счастливой жизни · трансформационные тренинги", W / 2, H - 222); ctx.globalAlpha = 1;
    if (o.footer) { ctx.font = "800 34px Manrope, sans-serif"; const tw = ctx.measureText(o.footer).width + 90; ctx.fillStyle = th.accent; roundRect(ctx, W / 2 - tw / 2, H - 180, tw, 76, 38); ctx.fill(); ctx.fillStyle = th.btnText; ctx.fillText(o.footer, W / 2, H - 130); }
    return canvas;
  }
  function download(canvas, name) { canvas.toBlob((b) => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = name || "story-ksj.png"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }, "image/png"); }
  return { templates, themes, draw, download, W, H };
})();
