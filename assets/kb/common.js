/* Закрытая база «Код счастливой жизни» — общие функции: уведомления, toast, буфер обмена, Telegram-ссылки */
window.KB = (function () {
  const C = window.KB_CONFIG || {};
  function toast(t) { let el = document.querySelector(".kb-toast"); if (!el) { el = document.createElement("div"); el.className = "kb-toast"; document.body.appendChild(el); } el.textContent = t; el.classList.add("show"); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("show"), 2600); }
  async function copy(t) { try { await navigator.clipboard.writeText(t); return true; } catch (e) { const a = document.createElement("textarea"); a.value = t; document.body.appendChild(a); a.select(); try { document.execCommand("copy"); } catch (_) {} a.remove(); return true; } }
  function tgLink(text) { return "https://t.me/" + C.contacts.telegramUser + (text ? "?text=" + encodeURIComponent(text) : ""); }
  function orderId() { const d = new Date(); return "KS-" + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0") + "-" + Math.random().toString(36).slice(2, 6).toUpperCase(); }
  /* Заявка: 1) прокси-бот (notifyEndpoint) → мгновенно в Telegram Марины; 2) иначе открываем Telegram Марины с готовым текстом */
  async function notify(type, text, payload) {
    if (C.notifyEndpoint) {
      try { const r = await fetch(C.notifyEndpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, text, payload, page: location.href }) });
        if (r.ok) return { via: "bot" }; } catch (e) {}
    }
    await copy(text); window.open(tgLink(text), "_blank"); return { via: "telegram" };
  }
  /* Цена тарифа: своя в KB_CONFIG → общая из assets/config.js сайта (по коду) → «Цена уточняется» */
  function price(p) { if (!p) return "Цена уточняется"; if (p.price && String(p.price).trim()) return p.price; const S = (window.SITE_CONFIG && window.SITE_CONFIG.prices) || {}; return (p.code && S[p.code]) || "Цена уточняется"; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
  function plural(n, a, b, c) { const m = n % 100, d = n % 10; return m > 10 && m < 15 ? c : d === 1 ? a : d > 1 && d < 5 ? b : c; }
  return { C, toast, copy, tgLink, orderId, notify, price, esc, plural };
})();
