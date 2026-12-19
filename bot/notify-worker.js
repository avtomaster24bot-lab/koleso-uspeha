/**
 * Cloudflare Worker для бота @Kod_uspex_bot (сайт «Код счастливой жизни», Марина Степанова).
 *
 * 1) Уведомления о заявках с сайта → в Telegram Марине (@MarinaNew).
 * 2) Вебхук Telegram (/tg): запоминает chat id всех, кто написал боту (/start),
 *    управляет режимом публикации (/mode: «Автоодобрение» или «С одобрения»),
 *    принимает новые посты (/new, фото с подписью), обрабатывает кнопки черновиков:
 *    «✅ Опубликовать», «🔄 Переделать», «❌ Отменить», «✏️ Править».
 * 3) API для админки (/admin/*): вкладка «📝 Посты», переключение режима, создание/правка/публикация,
 *    автосинхронизация мастер-ключа и резервных кодов (PBKDF2-SHA256 в KV).
 * 4) API для GitHub Actions (/job/*): проверка режима, регистрация черновиков и запросов.
 */
const json = (o, status = 200, headers = {}) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...headers } });

const lower = (s) => String(s || "").replace(/^@/, "").toLowerCase();
const normKey = (k) => String(k || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const chanSlug = (env) => String(env.CHANNEL || "@koleso_uspeha").replace(/^@/, "");

const AUTH_KV = "auth:keys";
const MODE_KV = "settings:mode";
const RL_MAX = 15;
const RL_WINDOW = 900; // 15 минут

const enc = new TextEncoder();
const b64 = (buf) => {
  const b = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
};
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function kidOf(key) {
  const h = await crypto.subtle.digest("SHA-256", enc.encode("ksj-kid:" + normKey(key)));
  return Array.from(new Uint8Array(h)).slice(0, 3).map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function makeHash(key) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const base = await crypto.subtle.importKey("raw", enc.encode(normKey(key)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, base, 256);
  return { salt: b64(salt), hash: b64(bits), iter: 100000 };
}

async function checkHash(key, rec) {
  if (!rec || !rec.salt || !rec.hash) return false;
  const base = await crypto.subtle.importKey("raw", enc.encode(normKey(key)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: unb64(rec.salt), iterations: rec.iter || 100000, hash: "SHA-256" }, base, 256);
  return timingSafeEqual(b64(bits), rec.hash);
}

const kvGet = async (env, k) => {
  const v = await env.KV.get(k);
  if (v == null) return null;
  try { return JSON.parse(v); } catch { return v; }
};
const kvPut = (env, k, v) => env.KV.put(k, typeof v === "string" ? v : JSON.stringify(v));

async function authState(env) {
  return (await kvGet(env, AUTH_KV)) || { master: null, recovery: [] };
}

async function verifyAdminKey(env, candidate, st) {
  const n = normKey(candidate);
  if (!n) return false;
  const state = st || (await authState(env));
  if (state.master) {
    if (await checkHash(candidate, state.master)) return true;
  } else if (env.ADMIN_KEY) {
    if (timingSafeEqual(n, normKey(env.ADMIN_KEY))) return true;
  }
  for (const r of state.recovery || []) {
    if (await checkHash(candidate, r)) return true;
  }
  return false;
}

function bearer(req) {
  const h = req.headers.get("Authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

async function rlGet(env, ip) {
  const r = await kvGet(env, "rl:" + ip);
  if (!r || Date.now() - r.start > RL_WINDOW * 1000) return { n: 0, start: Date.now() };
  return r;
}
async function rlFail(env, ip, r) {
  r.n += 1;
  await env.KV.put("rl:" + ip, JSON.stringify(r), { expirationTtl: RL_WINDOW });
}

async function getMode(env) {
  const m = await kvGet(env, MODE_KV);
  if (m && typeof m.auto_approve === "boolean") return m;
  return { auto_approve: false, updated_at: "", updated_by: "" };
}

async function setMode(env, auto_approve, who) {
  const m = { auto_approve: !!auto_approve, updated_at: new Date().toISOString(), updated_by: who || "" };
  await kvPut(env, MODE_KV, m);
  return m;
}

async function tg(env, method, body, isForm = false) {
  if (!env.BOT_TOKEN) return { ok: false, description: "BOT_TOKEN не задан" };
  const r = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: isForm ? undefined : { "Content-Type": "application/json" },
    body: isForm ? body : JSON.stringify(body),
  });
  try { return await r.json(); } catch { return { ok: false, description: "bad response " + r.status }; }
}

function reviewers(env) {
  return String(env.REVIEWERS || "MarinaNew,GrifRift555").split(",").map(lower).filter(Boolean);
}
function isReviewer(env, from) {
  if (!from) return false;
  if (reviewers(env).includes(lower(from.username))) return true;
  const extra = String(env.REVIEWER_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return extra.includes(String(from.id));
}


/* ---------- Кнопки-ссылки под постом в канале (inline URL-кнопки) ---------- */
const SITE_KOLESO = "https://avtomaster24bot-lab.github.io/koleso-uspeha/";
const SITE_VNUTRIKOD = "https://avtomaster24bot-lab.github.io/vnutrikod/";
const MARINA_TG = "https://t.me/MarinaNew";

function normalizeButtonUrl(u) {
  let s = String(u || "").trim().replace(/^[<([]+|[>)\],.]+$/g, "");
  if (!s) return "";
  if (/^@[A-Za-z0-9_]{4,32}$/.test(s)) return "https://t.me/" + s.slice(1);
  if (/^(t\.me|telegram\.me)\//i.test(s)) s = "https://" + s;
  if (!/^https?:\/\//i.test(s)) {
    if (/^[\w.-]+\.[a-z]{2,}([/:?#]|$)/i.test(s)) s = "https://" + s;
    else return "";
  }
  try {
    const url = new URL(s);
    if (!/^https?:$/.test(url.protocol) || !url.hostname || !url.hostname.includes(".")) return "";
    return url.toString().slice(0, 2000);
  } catch { return ""; }
}

// Приводит список кнопок / рядов / {inline_keyboard} к [{text, url, full_width}]
function normalizePostButtons(raw) {
  const out = [];
  const push = (b, pair) => {
    if (Array.isArray(b)) { b.forEach((x) => push(x, b.length > 1)); return; }
    if (!b || typeof b !== "object") return;
    const text = String(b.text || "").trim().slice(0, 64);
    const url = normalizeButtonUrl(b.url);
    if (!text || !url) return;
    const fw = b.full_width;
    const full = fw === undefined || fw === null ? !pair : !(fw === false || fw === "false" || fw === 0 || fw === "0");
    out.push({ text, url, full_width: full });
  };
  if (raw && !Array.isArray(raw) && Array.isArray(raw.inline_keyboard)) raw = raw.inline_keyboard;
  if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { raw = []; } }
  if (Array.isArray(raw)) raw.forEach((b) => push(b, false));
  return out.slice(0, 8);
}

// full_width: true (по умолчанию) — большая кнопка на своём ряду; две подряд full_width: false — рядом
function buttonsToKeyboard(list) {
  const rows = [];
  let pending = null;
  for (const b of normalizePostButtons(list)) {
    const cell = { text: b.text, url: b.url };
    if (b.full_width) {
      if (pending) { rows.push([pending]); pending = null; }
      rows.push([cell]);
    } else if (pending) { rows.push([pending, cell]); pending = null; }
    else pending = cell;
  }
  if (pending) rows.push([pending]);
  return rows;
}

function channelMarkup(d) {
  const rows = buttonsToKeyboard(d && d.buttons);
  return rows.length ? { inline_keyboard: rows } : null;
}

function buttonsListText(d) {
  const bs = normalizePostButtons(d && d.buttons);
  if (!bs.length) return "";
  return "🔘 Кнопки под постом:\n" + bs.map((b) => "• " + b.text + " → " + b.url + (b.full_width ? "" : " (2 в ряд)")).join("\n");
}

// Текст черновика для проверяющих: сам пост + статус + список кнопок под постом
function reviewerText(d, suffix, limit) {
  const bl = buttonsListText(d);
  const tail = (suffix ? "\n\n" + suffix : "") + (bl ? "\n\n" + bl : "");
  let body = String(d.text || "");
  if (body.length + tail.length > limit) body = body.slice(0, Math.max(0, limit - tail.length - 1)).trimEnd() + "…";
  return body + tail;
}

function buttonPresets(brand) {
  const k = normalizeBrand(brand, "koleso") === "koleso";
  const site = k ? SITE_KOLESO : SITE_VNUTRIKOD;
  return {
    consult: { text: "💬 Записаться на консультацию", url: MARINA_TG, full_width: true },
    training: { text: "🎓 Записаться на тренинг", url: site + "katalog/?format=trening", full_width: true },
    test: { text: "🧭 Пройти тест / диагностику", url: site + "diagnostika/", full_width: true },
    materials: k
      ? { text: "📥 Полезные материалы / База знаний", url: SITE_KOLESO + "baza.html", full_width: true }
      : { text: "📥 Полезные материалы", url: SITE_VNUTRIKOD + "podarki/", full_width: true },
  };
}

function topicUrlFor(t, brand) {
  if (!t) return "";
  const id = String(t.id || "");
  const ko = { lila: "igra/lila/", psihologam: "dlya-psihologov/" };
  if (brand === "koleso") {
    if (id.startsWith("znaniya-")) return "baza.html";
    if (ko[id]) return ko[id];
    if (id.startsWith("modul-")) {
      const m = { "modul-1": "modul/1-tango-s-dengami/", "modul-2": "modul/2-skvoz-strahi/", "modul-3": "modul/3-vyhod-iz-zamknutogo-kruga/", "modul-4": "modul/4-moj-produkt/", "modul-5": "modul/5-v-ritme-uspeha/", "modul-6": "modul/6-kvantovyj-skachok/" };
      return m[id] || "katalog/";
    }
  } else if (id.startsWith("modul-")) {
    const m = { "modul-1": "modul/1-tango-s-dengami/", "modul-2": "modul/2-skvoz-strahi/", "modul-3": "modul/3-vyhod-iz-zamknutogo-kruga/", "modul-4": "modul/4-moj-produkt/", "modul-5": "modul/5-v-ritme-uspeha/", "modul-6": "modul/6-kvantovyj-skachok/" };
    return m[id] || "";
  }
  const m = id.match(/^(znaniya|mini|trening|marafon)-(.+)$/);
  if (m) return m[1] + "/" + m[2] + "/";
  return id ? id + "/" : "";
}

function suggestPostButtons(brandRaw, topic, text) {
  const brand = normalizeBrand(brandRaw, "koleso");
  const site = brand === "koleso" ? SITE_KOLESO : SITE_VNUTRIKOD;
  let t = findTopic(topic);
  if (!t && topic) {
    const n = String(topic).trim().toLowerCase();
    t = TOPICS.find((x) => n.length > 6 && n.includes(x.title.toLowerCase().replace(/[«»]/g, ""))) || null;
  }
  const all = (String(topic || "") + " " + String(text || "").slice(0, 800)).toLowerCase();
  const kind = t ? t.kind : "";
  const rel = topicUrlFor(t, brand);
  let first;
  if (kind === "Диагностика" || (!t && /\bтест|диагност/.test(all))) {
    first = { text: "🧭 Пройти тест / диагностику", url: site + "diagnostika/" };
  } else if (["Тренинг", "Мини-тренинг", "Модуль", "Марафон", "Программа"].includes(kind) && rel) {
    first = { text: "🎓 Подробнее о тренинге", url: site + rel };
  } else if (kind === "Индивидуально") {
    first = { text: "🌿 Индивидуальная работа с Мариной", url: site + "individualno/" };
  } else if (kind === "Клуб") {
    first = { text: "🌿 Подробнее о клубе", url: site + "klub/" };
  } else if (/материал|скачать|чек-лист|база знани|полезн/.test(all) || (brand === "koleso" && (!t || kind === "Статья"))) {
    first = brand === "koleso"
      ? { text: "📥 Открыть базу знаний / материалы", url: SITE_KOLESO + "baza.html" }
      : { text: "📥 Полезные материалы", url: SITE_VNUTRIKOD + "podarki/" };
  } else if (rel) {
    first = { text: "🌿 Подробнее на сайте", url: site + rel };
  } else if (!t && /тренинг|записаться на|марафон|модуль/.test(all)) {
    first = { text: "🎓 Записаться на тренинг", url: site + "katalog/?format=trening" };
  } else {
    first = brand === "koleso"
      ? { text: "🌿 Подробнее на сайте «Код счастливой жизни»", url: site }
      : { text: "🌀 Подробнее на сайте «Внутрикод»", url: site };
  }
  const consult = { text: brand === "koleso" ? "💬 Записаться на консультацию к Марине" : "💬 Записаться к Марине", url: MARINA_TG };
  return normalizePostButtons([first, consult].map((b) => ({ ...b, full_width: true })));
}

function buttonsMenu(d) {
  const id = d.id;
  const p = buttonPresets(brandMeta(d).id);
  const rows = [
    [{ text: "➕ " + p.consult.text, callback_data: "badd:" + id + ":consult" }],
    [{ text: "➕ " + p.training.text, callback_data: "badd:" + id + ":training" }],
    [{ text: "➕ " + p.test.text, callback_data: "badd:" + id + ":test" }],
    [{ text: "➕ " + p.materials.text, callback_data: "badd:" + id + ":materials" }],
    [{ text: "✨ Подобрать кнопки", callback_data: "bsug:" + id }, { text: "✍️ Своя кнопка", callback_data: "bcust:" + id }],
  ];
  const bs = normalizePostButtons(d.buttons);
  if (bs.length) {
    rows.push(bs.map((b, i) => ({ text: "✕ " + (i + 1), callback_data: "bdel:" + id + ":" + i })).slice(0, 8));
    rows.push([{ text: "🗑 Убрать кнопки", callback_data: "bclr:" + id }]);
  }
  rows.push([{ text: "⬅️ Готово", callback_data: "bdone:" + id }]);
  return { inline_keyboard: rows };
}

function buttonsMenuText(d) {
  const bs = normalizePostButtons(d.buttons);
  return "🔘 Кнопки под постом «" + (d.topic || "без темы") + "» (" + brandMeta(d).tag + ")\n\n" +
    (bs.length ? bs.map((b, i) => (i + 1) + ". " + b.text + " → " + b.url + (b.full_width ? "" : " (2 в ряд)")).join("\n") : "Пока кнопок нет.") +
    "\n\nНажмите готовую кнопку, чтобы добавить её, или «✍️ Своя кнопка» и пришлите: Название | https://ссылка\nБольшие кнопки идут во всю ширину; сделать «2 в ряд» можно в админке.";
}

async function saveDraftButtons(env, d, buttons, who) {
  d.buttons = normalizePostButtons(buttons);
  d.buttons_edited_at = new Date().toISOString();
  d.buttons_edited_by = who || "";
  await kvPut(env, "draft:" + d.id, d);
  await refreshDraftMessages(env, d, d.status === "scheduled" && d.publish_at ? "⏰ Запланировано: " + fmtAlmaty(d.publish_at) : "");
}

function buttons(id) {
  return { inline_keyboard: [[
    { text: "✅ Опубликовать", callback_data: "pub:" + id },
    { text: "🔄 Переделать", callback_data: "redo:" + id },
    { text: "❌ Отменить", callback_data: "cancel:" + id },
  ], [
    { text: "✏️ Править", callback_data: "edit:" + id },
    { text: "🔘 Кнопки", callback_data: "btn:" + id },
  ]] };
}

const BRAND_INFO = {
  koleso: {
    id: "koleso",
    label: "Код счастливой жизни",
    tag: "🌿 Код счастливой жизни",
    site: "https://avtomaster24bot-lab.github.io/koleso-uspeha/",
    audio_performer: "Код счастливой жизни · голос диктора",
    audio_filename: "kod-zhizni.mp3",
  },
  vnutrikod: {
    id: "vnutrikod",
    label: "Внутрикод",
    tag: "🌀 Внутрикод",
    site: "https://avtomaster24bot-lab.github.io/vnutrikod/",
    audio_performer: "Внутрикод · голос диктора",
    audio_filename: "vnutrikod.mp3",
  },
};
function normalizeBrand(b, fallback = "koleso") {
  const s = String(b || "").trim().toLowerCase();
  if (s === "koleso" || s === "vnutrikod") return s;
  return fallback;
}
function brandMeta(d) {
  if (d && d.brand && BRAND_INFO[d.brand]) return BRAND_INFO[d.brand];
  return d && d.manual ? BRAND_INFO.koleso : BRAND_INFO.vnutrikod;
}

function reviewerKeyboard(auto) {
  return {
    keyboard: [
      [auto ? "⚡ Автопостинг: ВКЛ" : "🛡️ Режим: С одобрения", "📋 Черновики"],
      ["🌿 Новый: Код жизни", "🌀 Новый: Внутрикод"],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

function newBrandInline(brand) {
  return {
    inline_keyboard: [[
      { text: "🎲 Случайная тема", callback_data: "newrand:" + brand },
      { text: "✍️ Своя тема", callback_data: "newask:" + brand },
    ]],
  };
}

function modeButtons(auto) {
  return { inline_keyboard: [[
    auto
      ? { text: "🛡️ Переключить на «С одобрения»", callback_data: "mode:approval" }
      : { text: "⚡ Включить «Автопостинг»", callback_data: "mode:auto" },
  ]] };
}

function modeText(auto) {
  return auto
    ? "⚡ Сейчас включено: **Автопостинг (через день)**\nКаждый день в 09:00 (Алматы) по очереди собирается пост «🌿 Код счастливой жизни» или «🌀 Внутрикод» и автоматически выходит в @koleso_uspeha в 10:00 (до 10:00 его можно поправить или отменить)."
    : "🛡️ Сейчас включено: **Публиковать с одобрения**\nЕжедневные посты («🌿 Код счастливой жизни» и «🌀 Внутрикод» через день) приходят сюда черновиком и выходят только после нажатия «✅ Опубликовать».";
}

async function publishedHistory(env) {
  return (await kvGet(env, "history:published")) || [];
}

async function rememberUser(env, from, chat) {
  if (!from || !chat || chat.type !== "private") return;
  const rec = { id: chat.id, username: from.username || "", first_name: from.first_name || "", at: new Date().toISOString() };
  await kvPut(env, "chat:" + chat.id, rec);
  if (from.username) await kvPut(env, "user:" + lower(from.username), String(chat.id));
}

async function reviewerChats(env) {
  const out = [];
  for (const u of reviewers(env)) {
    const id = await env.KV.get("user:" + u);
    if (id) out.push({ username: u, chat_id: id });
  }
  for (const id of String(env.REVIEWER_IDS || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    if (!out.some((x) => String(x.chat_id) === id)) out.push({ username: "", chat_id: id });
  }
  return out;
}

async function marinaChat(env) {
  const id = await env.KV.get("user:" + lower(env.MARINA_USERNAME || "MarinaNew"));
  return id || env.CHAT_ID || "";
}

async function dispatchWorkflow(env, inputs) {
  if (!env.GH_DISPATCH_TOKEN) return { ok: false, error: "GH_DISPATCH_TOKEN не задан" };
  const repo = env.GH_REPO || "avtomaster24bot-lab/kod-zhizni-ai";
  const wf = env.GH_WORKFLOW || "daily-content.yml";
  const r = await fetch("https://api.github.com/repos/" + repo + "/actions/workflows/" + wf + "/dispatches", {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + env.GH_DISPATCH_TOKEN,
      "Accept": "application/vnd.github+json",
      "User-Agent": "koleso-notify-worker",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ref: "main", inputs }),
  });
  return { ok: r.status === 204, status: r.status };
}

function fmtAlmaty(iso) {
  try {
    return new Date(iso).toLocaleString("ru-RU", { timeZone: "Asia/Almaty", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " (Алматы)";
  } catch { return iso; }
}

async function editDraftCaption(env, d, suffix, keepButtons = false) {
  for (const m of d.messages || []) {
    const method = m.is_text ? "editMessageText" : "editMessageCaption";
    const field = m.is_text ? "text" : "caption";
    const limit = m.is_text ? 4096 : 1024;
    const bl = buttonsListText(d);
    await tg(env, method, {
      chat_id: m.chat_id,
      message_id: m.message_id,
      [field]: bl ? reviewerText(d, suffix, limit) : (d.text + "\n\n" + suffix).slice(0, limit),
      parse_mode: bl ? undefined : (d.parse_mode || undefined),
      reply_markup: keepButtons ? buttons(d.id) : { inline_keyboard: [] },
    });
  }
}

async function refreshDraftMessages(env, d, suffix = "") {
  const pending = d.status === "pending" || d.status === "scheduled";
  for (const m of d.messages || []) {
    const method = m.is_text ? "editMessageText" : "editMessageCaption";
    const field = m.is_text ? "text" : "caption";
    const limit = m.is_text ? 4096 : 1024;
    const body = buttonsListText(d) ? reviewerText(d, suffix, limit) : (suffix ? d.text + "\n\n" + suffix : d.text).slice(0, limit);
    const blist = !!buttonsListText(d);
    await tg(env, method, {
      chat_id: m.chat_id,
      message_id: m.message_id,
      [field]: body,
      parse_mode: blist ? undefined : (d.parse_mode || undefined),
      reply_markup: pending ? buttons(d.id) : { inline_keyboard: [] },
    });
  }
}

async function sendStoredDraft(env, d, chat_id) {
  const img = await env.KV.get("image:" + d.id, "arrayBuffer");
  if (!img) {
    if (d.media === "text") {
      const bl0 = !!buttonsListText(d);
      const res = await tg(env, "sendMessage", {
        chat_id,
        text: bl0 ? reviewerText(d, "", 4096) : d.text,
        parse_mode: bl0 ? undefined : (d.parse_mode || undefined),
        reply_markup: buttons(d.id),
      });
      if (res.ok) {
        d.messages = d.messages || [];
        d.messages.push({ chat_id: String(chat_id), message_id: res.result.message_id, is_text: true });
        if (d.status !== "scheduled") d.status = "pending";
        d.sent_at = new Date().toISOString();
        return true;
      }
    }
    return false;
  }
  const fd = new FormData();
  fd.append("chat_id", String(chat_id));
  const bl1 = !!buttonsListText(d);
  fd.append("caption", bl1 ? reviewerText(d, "", 1024) : d.text.slice(0, 1024));
  if (d.parse_mode && !bl1) fd.append("parse_mode", d.parse_mode);
  fd.append("reply_markup", JSON.stringify(buttons(d.id)));
  const isVideo = d.media === "video";
  if (isVideo) {
    fd.append("video", new Blob([img], { type: "video/mp4" }), "post.mp4");
    fd.append("supports_streaming", "true");
  } else {
    fd.append("photo", new Blob([img], { type: "image/jpeg" }), "post.jpg");
  }
  const res = await tg(env, isVideo ? "sendVideo" : "sendPhoto", fd, true);
  if (res.ok) {
    d.messages = d.messages || [];
    d.messages.push({ chat_id: String(chat_id), message_id: res.result.message_id });
    if (res.result.photo) d.file_id = res.result.photo[res.result.photo.length - 1].file_id;
    if (res.result.video) d.file_id = res.result.video.file_id;
    if (d.status !== "scheduled") d.status = "pending";
    d.sent_at = new Date().toISOString();
    return true;
  }
  return false;
}

async function sendDraftTo(env, d, chat_id) {
  if (d.media === "text" && !d.file_id) return sendStoredDraft(env, d, chat_id);
  const bl2 = !!buttonsListText(d);
  const res = d.media === "video"
    ? await tg(env, "sendVideo", { chat_id, video: d.file_id, caption: bl2 ? reviewerText(d, "", 1024) : d.text.slice(0, 1024), parse_mode: bl2 ? undefined : (d.parse_mode || undefined), supports_streaming: true, reply_markup: buttons(d.id) })
    : await tg(env, "sendPhoto", { chat_id, photo: d.file_id, caption: bl2 ? reviewerText(d, "", 1024) : d.text.slice(0, 1024), parse_mode: bl2 ? undefined : (d.parse_mode || undefined), reply_markup: buttons(d.id) });
  if (res.ok) {
    d.messages = d.messages || [];
    d.messages.push({ chat_id: String(chat_id), message_id: res.result.message_id });
    if (d.status !== "scheduled") d.status = "pending";
    d.sent_at = new Date().toISOString();
  }
  return res.ok;
}

async function deliverToReviewers(env, d) {
  const chats = await reviewerChats(env);
  if (!chats.length) {
    const waiting = (await kvGet(env, "drafts:waiting")) || [];
    if (!waiting.includes(d.id)) { waiting.push(d.id); await kvPut(env, "drafts:waiting", waiting); }
    if (d.status !== "scheduled") d.status = "waiting_reviewer";
    await kvPut(env, "draft:" + d.id, d);
    return 0;
  }
  let sent = 0;
  for (const c of chats) {
    if ((d.messages || []).some((m) => String(m.chat_id) === String(c.chat_id))) continue;
    const ok = d.file_id ? await sendDraftTo(env, d, c.chat_id) : await sendStoredDraft(env, d, c.chat_id);
    if (ok) sent++;
  }
  await kvPut(env, "draft:" + d.id, d);
  return sent;
}

async function listDrafts(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.KV.list({ prefix: "draft:", cursor });
    for (const k of page.keys) {
      const d = await kvGet(env, k.name);
      if (d && d.id) out.push(d);
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  out.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  return out;
}

function draftView(d) {
  const bm = brandMeta(d);
  return {
    id: d.id, day: d.day, topic: d.topic || "", text: d.text || "", status: d.status,
    brand: bm.id, brand_label: d.brand_label || bm.label, brand_tag: bm.tag,
    media: d.media || "photo", image: d.image || "", created_at: d.created_at || "",
    link: d.link || "", publish_at: d.publish_at || "", delivery: d.delivery || "",
    manual: !!d.manual, replaces: d.replaces || null, edited_at: d.edited_at || "",
    recipients: (d.messages || []).length, has_media: !!(d.file_id || d.has_stored_media),
    has_audio: !!(d.has_audio || d.audio_file_id), audio_sent: !!d.channel_audio_message_id, audio_error: d.audio_error || "",
    buttons: normalizePostButtons(d.buttons),
    respect_mode: !!d.respect_mode,
    planned: !!d.planned,
  };
}

// Очередь (pending/scheduled/...) — по времени выхода по возрастанию (20 дек, 21 дек, ...),
// остальные (опубликованные, отменённые) — как раньше, новые сверху.
function pluralPosts(n) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return "пост";
  if (a >= 2 && a <= 4 && (b < 10 || b >= 20)) return "поста";
  return "постов";
}
const QUEUE_STATUSES = ["pending", "scheduled", "waiting_reviewer", "redo_requested", "created"];
function draftWhen(d) {
  if (d.publish_at && !isNaN(Date.parse(d.publish_at))) return Date.parse(d.publish_at);
  if (d.day) { const t = Date.parse(d.day + "T08:00:00+05:00"); if (!isNaN(t)) return t; }
  return Date.parse(d.created_at || "") || 0;
}
function sortDraftsForList(list, limit = 200) {
  const q = list.filter((d) => QUEUE_STATUSES.includes(d.status)).sort((a, b) => draftWhen(a) - draftWhen(b) || String(a.created_at || "").localeCompare(String(b.created_at || "")));
  const rest = list.filter((d) => !QUEUE_STATUSES.includes(d.status));
  return q.concat(rest).slice(0, limit);
}

async function fetchTelegramFile(env, file_id) {
  const f = await tg(env, "getFile", { file_id });
  if (!f.ok) return null;
  const r = await fetch("https://api.telegram.org/file/bot" + env.BOT_TOKEN + "/" + f.result.file_path);
  if (!r.ok) return null;
  return { buf: await r.arrayBuffer(), path: f.result.file_path };
}

async function applyEdit(env, d, newText, who) {
  d.text = String(newText).trim().slice(0, d.media === "text" ? 4096 : 1024);
  d.parse_mode = /<\/?(b|strong|i|em|u|s)>/i.test(d.text) ? "HTML" : ""; // если в тексте есть разметка Telegram — сохраняем её
  d.edited_at = new Date().toISOString();
  d.edited_by = who || "";
  await kvPut(env, "draft:" + d.id, d);
  await refreshDraftMessages(env, d, d.status === "scheduled" && d.publish_at ? "⏰ Запланировано: " + fmtAlmaty(d.publish_at) : "");
}

async function publishDraft(env, d, who) {
  if (d.status === "published") return { ok: false, error: "Уже опубликован: " + (d.link || "") };
  if (d.status === "cancelled") return { ok: false, error: "Черновик отменён" };
  if (d.status === "superseded") return { ok: false, error: "Вариант заменён новым" };
  if (d.status === "publishing") return { ok: false, error: "Публикация уже идёт" };
  if (!d.manual && (await kvGet(env, "published:" + d.day))) return { ok: false, error: "В этот день пост уже опубликован" };
  if (!env.BOT_TOKEN) return { ok: false, error: "BOT_TOKEN не настроен на сервере уведомлений" };

  const prev = d.status;
  d.status = "publishing";
  await kvPut(env, "draft:" + d.id, d);
  const channel = env.CHANNEL || "@koleso_uspeha";
  let res;

  // Старые черновики (созданные до появления кнопок) получают подобранные кнопки при публикации
  if (!Array.isArray(d.buttons)) d.buttons = suggestPostButtons(brandMeta(d).id, d.topic, d.text);
  const postMarkup = channelMarkup(d);
  if (d.media === "text" && !d.file_id) {
    res = await tg(env, "sendMessage", { chat_id: channel, text: d.text, parse_mode: d.parse_mode || undefined, reply_markup: postMarkup || undefined });
  } else if (d.file_id) {
    res = d.media === "video"
      ? await tg(env, "sendVideo", { chat_id: channel, video: d.file_id, caption: d.text.slice(0, 1024), parse_mode: d.parse_mode || undefined, supports_streaming: true, reply_markup: postMarkup || undefined })
      : await tg(env, "sendPhoto", { chat_id: channel, photo: d.file_id, caption: d.text.slice(0, 1024), parse_mode: d.parse_mode || undefined, reply_markup: postMarkup || undefined });
  } else {
    const buf = await env.KV.get("image:" + d.id, "arrayBuffer");
    if (!buf) {
      d.status = prev; await kvPut(env, "draft:" + d.id, d);
      return { ok: false, error: "У черновика нет медиафайла" };
    }
    const fd = new FormData();
    fd.append("chat_id", channel);
    fd.append("caption", d.text.slice(0, 1024));
    if (d.parse_mode) fd.append("parse_mode", d.parse_mode);
    if (postMarkup) fd.append("reply_markup", JSON.stringify(postMarkup));
    if (d.media === "video") {
      fd.append("video", new Blob([buf], { type: "video/mp4" }), "post.mp4");
      fd.append("supports_streaming", "true");
    } else {
      fd.append("photo", new Blob([buf], { type: "image/jpeg" }), "post.jpg");
    }
    res = await tg(env, d.media === "video" ? "sendVideo" : "sendPhoto", fd, true);
    if (res.ok) {
      if (res.result.photo) d.file_id = res.result.photo[res.result.photo.length - 1].file_id;
      if (res.result.video) d.file_id = res.result.video.file_id;
    }
  }

  if (!res.ok) {
    d.status = prev === "publishing" ? "pending" : prev;
    await kvPut(env, "draft:" + d.id, d);
    return { ok: false, error: res.description || "ошибка Telegram" };
  }

  const mid = res.result.message_id;
  // Если к черновику привязано аудио (ежедневный пост с аудио-разбором), прикрепим ответом
  if (d.audio_file_id || d.has_audio) {
    const bm = brandMeta(d);
    const audioMeta = {
      reply_to_message_id: mid,
      disable_notification: true,
      title: d.audio_title || d.topic || bm.label,
      performer: d.audio_performer || bm.audio_performer,
      caption: d.audio_caption || "🎧 Послушать подробнее: что это, кому подходит и что даёт.",
    };
    const audioFilename = d.audio_filename || bm.audio_filename;
    let ar = { ok: false };
    if (d.audio_file_id) ar = await tg(env, "sendAudio", { chat_id: channel, audio: d.audio_file_id, ...audioMeta, reply_markup: postMarkup || undefined });
    if (!ar.ok && d.has_audio) {
      const abuf = await env.KV.get("audio:" + d.id, "arrayBuffer");
      if (abuf) {
        const afd = new FormData();
        afd.append("chat_id", channel);
        for (const [k, v] of Object.entries(audioMeta)) afd.append(k, String(v));
        if (postMarkup) afd.append("reply_markup", JSON.stringify(postMarkup));
        afd.append("audio", new Blob([abuf], { type: "audio/mpeg" }), audioFilename);
        ar = await tg(env, "sendAudio", afd, true);
      }
    }
    if (ar.ok) {
      d.channel_audio_message_id = ar.result.message_id;
      if (ar.result.audio && ar.result.audio.file_id) d.audio_file_id = ar.result.audio.file_id;
    } else {
      d.audio_error = (ar && ar.description) || "аудио-разбор не отправлен";
      console.log("audio reply failed", d.id, d.audio_error);
    }
  }

  d.status = "published";
  d.channel_message_id = mid;
  d.link = "https://t.me/" + chanSlug(env) + "/" + mid;
  d.published_at = new Date().toISOString();
  d.published_by = who || "";
  await kvPut(env, "draft:" + d.id, d);
  if (!d.manual) await kvPut(env, "published:" + d.day, d.link);

  const hist = await publishedHistory(env);
  hist.push({
    date: d.day, at: d.published_at, source: d.source || "", model: d.model || "",
    topic: d.topic || "", message_id: mid, link: d.link, text: d.text, draft_id: d.id,
    media: d.media || "photo",
  });
  await kvPut(env, "history:published", hist);
  await editDraftCaption(env, d, "✅ Опубликовано: " + d.link);
  return { ok: true, link: d.link };
}

async function cancelDraft(env, d, who) {
  if (d.status === "published") return { ok: false, error: "Пост уже опубликован" };
  if (d.status === "cancelled") return { ok: true };
  if (d.status === "superseded") return { ok: false, error: "Вариант уже заменён новым" };
  d.status = "cancelled";
  d.cancelled_at = new Date().toISOString();
  d.cancelled_by = who || "";
  await kvPut(env, "draft:" + d.id, d);
  await editDraftCaption(env, d, "❌ Отменено — в канал ничего не опубликовано.");
  return { ok: true };
}

async function redoDraft(env, d) {
  if (!["pending", "scheduled", "waiting_reviewer"].includes(d.status))
    return { ok: false, error: "Переделать можно только ожидающий черновик" };
  const prev = d.status;
  d.status = "redo_requested";
  await kvPut(env, "draft:" + d.id, d);
  const r = await dispatchWorkflow(env, {
    dry_run: "false",
    mode: "redo",
    draft_id: d.id,
    format: d.media === "video" ? "video" : "photo",
  });
  if (!r.ok) {
    d.status = prev;
    await kvPut(env, "draft:" + d.id, d);
    return { ok: false, error: "Не удалось запустить подготовку (" + (r.error || r.status) + ")" };
  }
  await editDraftCaption(env, d, "🔄 Готовлю новый вариант — он придёт через 1–3 минуты.");
  return { ok: true };
}

async function createDirectDraft(env, spec) {
  const id = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const day = spec.day || new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10);
  const hasImg = !!spec.image_b64;
  const media = hasImg ? "photo" : "text";
  const b = normalizeBrand(spec.brand, "koleso");
  const bm = BRAND_INFO[b];
  const d = {
    id, day,
    brand: bm.id,
    brand_label: bm.label,
    topic: spec.topic || "",
    text: String(spec.text || "").trim().slice(0, hasImg ? 1024 : 4096),
    source: spec.source || "manual",
    media,
    has_stored_media: hasImg,
    manual: true,
    delivery: spec.delivery || "review",
    publish_at: spec.publish_at || "",
    status: spec.delivery === "schedule" ? "scheduled" : "created",
    messages: [],
    created_at: new Date().toISOString(),
    buttons: Array.isArray(spec.buttons) ? normalizePostButtons(spec.buttons) : suggestPostButtons(bm.id, spec.topic, spec.text),
  };
  if (spec.source) d.source = spec.source;
  if (spec.respect_mode) d.respect_mode = true;
  if (spec.planned) d.planned = true;
  if (/<\/?(b|strong|i|em|u|s)>/i.test(d.text)) d.parse_mode = "HTML";
  if (hasImg) {
    const raw = unb64(spec.image_b64);
    await env.KV.put("image:" + id, raw);
  }
  await kvPut(env, "draft:" + id, d);

  if (spec.delivery === "now") {
    const r = await publishDraft(env, d, spec.by || "admin");
    return r.ok ? { ok: true, id, link: r.link, instant: true, draft: draftView(d) } : r;
  }
  if (spec.delivery === "schedule") {
    // silent: очередь на месяц — никому в Telegram не пишем, пост виден в админке и по /drafts.
    if (!spec.silent) {
      await deliverToReviewers(env, d);
      await refreshDraftMessages(env, d, "⏰ Запланировано: " + fmtAlmaty(d.publish_at) + ". До этого времени можно изменить или отменить.");
    }
    return { ok: true, id, scheduled: d.publish_at, instant: true, draft: draftView(d) };
  }
  await deliverToReviewers(env, d);
  return { ok: true, id, instant: true, draft: draftView(d) };
}

async function createRequest(env, spec) {
  // Если свой текст (без генерации ИИ и без видео) — создаём черновик мгновенно в воркере!
  if (spec.text && spec.format !== "video" && !spec.tg_photo) {
    return createDirectDraft(env, spec);
  }
  // Если пришло фото + текст из Telegram — тоже можем оформить мгновенно!
  if (spec.text && spec.tg_photo && spec.format !== "video") {
    const id = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const day = new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10);
    const b = normalizeBrand(spec.brand, "koleso");
    const bm = BRAND_INFO[b];
    const d = {
      id, day, brand: bm.id, brand_label: bm.label, topic: spec.topic || "", text: String(spec.text).trim().slice(0, 1024),
      source: "manual", media: "photo", file_id: spec.tg_photo, has_stored_media: true,
      manual: true, delivery: spec.delivery || "review", publish_at: spec.publish_at || "",
      status: spec.delivery === "schedule" ? "scheduled" : "pending",
      messages: [], created_at: new Date().toISOString(),
      buttons: Array.isArray(spec.buttons) ? normalizePostButtons(spec.buttons) : suggestPostButtons(bm.id, spec.topic, spec.text),
    };
    await kvPut(env, "draft:" + id, d);
    await deliverToReviewers(env, d);
    return { ok: true, id, instant: true };
  }

  const id = "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  await kvPut(env, "req:" + id, { id, created_at: new Date().toISOString(), ...spec, buttons: Array.isArray(spec.buttons) ? normalizePostButtons(spec.buttons) : undefined });
  const r = await dispatchWorkflow(env, {
    dry_run: "false",
    mode: "create",
    request_id: id,
    format: spec.format === "video" ? "video" : "photo",
  });
  if (!r.ok) return { ok: false, error: "Не удалось запустить подготовку ИИ (" + (r.error || r.status) + ")" };
  return { ok: true, request_id: id };
}

/* ---------- обработка кнопок Telegram ---------- */
async function onCallback(env, cq) {
  const from = cq.from || {};
  const answer = (text, alert = false) => tg(env, "answerCallbackQuery", { callback_query_id: cq.id, text, show_alert: alert });
  if (!isReviewer(env, from)) { await answer("Эта кнопка доступна только Марине и администратору.", true); return; }
  const chat = cq.message && cq.message.chat;
  if (!chat || chat.type !== "private") { await answer("Кнопки работают только в личном чате с ботом.", true); return; }

  const [action, id, extra] = String(cq.data || "").split(":");

  if (["btn", "badd", "bsug", "bcust", "bdel", "bclr", "bdone"].includes(action)) {
    const d = id ? await kvGet(env, "draft:" + id) : null;
    if (!d) { await answer("Черновик не найден.", true); return; }
    const editable = ["pending", "scheduled", "waiting_reviewer", "created"].includes(d.status);
    const showMenu = async (note) => {
      const text = (note ? note + "\n\n" : "") + buttonsMenuText(d);
      const r = await tg(env, "editMessageText", { chat_id: chat.id, message_id: cq.message.message_id, text, disable_web_page_preview: true, reply_markup: buttonsMenu(d) });
      if (!r.ok) await tg(env, "sendMessage", { chat_id: chat.id, text, disable_web_page_preview: true, reply_markup: buttonsMenu(d) });
    };
    if (action === "btn") {
      await tg(env, "sendMessage", { chat_id: chat.id, text: buttonsMenuText(d), disable_web_page_preview: true, reply_markup: editable ? buttonsMenu(d) : undefined });
      await answer(editable ? "Кнопки под постом" : "Этот черновик уже нельзя править");
      return;
    }
    if (action === "bdone") {
      await tg(env, "editMessageText", { chat_id: chat.id, message_id: cq.message.message_id, text: "✅ " + buttonsMenuText(d), disable_web_page_preview: true });
      await answer("Готово");
      return;
    }
    if (!editable) { await answer("Этот черновик уже нельзя править.", true); return; }
    const who = from.username || String(from.id);
    if (action === "badd") {
      const preset = buttonPresets(brandMeta(d).id)[extra];
      if (!preset) { await answer("Неизвестная кнопка", true); return; }
      const cur = normalizePostButtons(d.buttons);
      if (cur.some((b) => b.url === preset.url)) { await answer("Такая кнопка уже есть"); return; }
      if (cur.length >= 8) { await answer("Можно не больше 8 кнопок", true); return; }
      await saveDraftButtons(env, d, cur.concat([preset]), who);
      await showMenu("➕ Добавлено: " + preset.text);
      await answer("Добавлено");
      return;
    }
    if (action === "bsug") {
      await saveDraftButtons(env, d, suggestPostButtons(brandMeta(d).id, d.topic, d.text), who);
      await showMenu("✨ Кнопки подобраны под тему и бренд.");
      await answer("Подобрано");
      return;
    }
    if (action === "bdel") {
      const cur = normalizePostButtons(d.buttons);
      const i = Number(extra);
      if (!(i >= 0 && i < cur.length)) { await answer("Кнопка не найдена", true); return; }
      const removed = cur.splice(i, 1)[0];
      await saveDraftButtons(env, d, cur, who);
      await showMenu("✕ Убрано: " + removed.text);
      await answer("Убрано");
      return;
    }
    if (action === "bclr") {
      await saveDraftButtons(env, d, [], who);
      await showMenu("🗑 Кнопки убраны — пост выйдет без кнопок.");
      await answer("Кнопки убраны");
      return;
    }
    if (action === "bcust") {
      await kvPut(env, "await_button:" + chat.id, { draft_id: id, at: Date.now() });
      await tg(env, "sendMessage", { chat_id: chat.id, text: "✍️ Пришлите свою кнопку одним сообщением в виде:\nНазвание | https://ссылка\n\nНапример: 📥 Скачать памятку | https://avtomaster24bot-lab.github.io/koleso-uspeha/baza.html\nМожно и так: 💬 Написать Марине | @MarinaNew\nОтмена: /cancel", disable_web_page_preview: true });
      await answer("Жду кнопку");
      return;
    }
  }

  if (action === "mode") {
    const auto = id === "auto";
    await setMode(env, auto, from.username || String(from.id));
    await tg(env, "editMessageText", {
      chat_id: chat.id,
      message_id: cq.message.message_id,
      text: modeText(auto).replace(/\*\*/g, ""),
      reply_markup: modeButtons(auto),
    });
    await tg(env, "sendMessage", {
      chat_id: chat.id,
      text: auto
        ? "⚡ Автопостинг включён! Посты «🌿 Код счастливой жизни» и «🌀 Внутрикод» будут выходить по очереди через день в 10:00 (Алматы)."
        : "🛡️ Включён режим с одобрения — каждый пост будет ждать вашей кнопки «✅ Опубликовать».",
      reply_markup: reviewerKeyboard(auto),
    });
    await answer(auto ? "Автопостинг включён ⚡" : "Режим с одобрения 🛡️");
    return;
  }

  if (action === "newrand") {
    const brand = normalizeBrand(id, "koleso");
    const bm = BRAND_INFO[brand];
    await answer("Пишу пост (" + bm.label + ")…");
    const gen = await generateBrandPost(env, brand, { action: "create", topic: "" });
    if (!gen.ok) {
      await tg(env, "sendMessage", { chat_id: chat.id, text: "Не удалось сгенерировать пост: " + gen.error });
      return;
    }
    const r = await createDirectDraft(env, {
      brand, topic: gen.topic, text: gen.text, delivery: "review", source: "ai", by: from.username || String(from.id),
    });
    if (!r.ok) {
      await tg(env, "sendMessage", { chat_id: chat.id, text: "Ошибка сохранения черновика: " + (r.error || "") });
      return;
    }
    await tg(env, "sendMessage", { chat_id: chat.id, text: bm.tag + " · черновик создан на тему «" + gen.topic + "» (кнопки управления выше)." });
    return;
  }

  if (action === "newask") {
    const brand = normalizeBrand(id, "koleso");
    const bm = BRAND_INFO[brand];
    await kvPut(env, "await_topic:" + chat.id, { brand, at: Date.now() });
    await tg(env, "sendMessage", {
      chat_id: chat.id,
      text: bm.tag + "\n✍️ Напишите тему поста одним сообщением — я сразу напишу черновик в стиле «" + bm.label + "» и пришлю с кнопками.\nОтмена: /cancel",
    });
    await answer("Напишите тему");
    return;
  }

  const d = id ? await kvGet(env, "draft:" + id) : null;
  if (!d) { await answer("Черновик не найден.", true); return; }

  if (action === "pub") {
    const r = await publishDraft(env, d, from.username || String(from.id));
    await answer(r.ok ? "Опубликовано!" : (r.error || "Ошибка"), !r.ok);
    return;
  }
  if (action === "cancel") {
    const r = await cancelDraft(env, d, from.username || String(from.id));
    await answer(r.ok ? "Отменено" : (r.error || "Ошибка"), !r.ok);
    return;
  }
  if (action === "redo") {
    const r = await redoDraft(env, d);
    await answer(r.ok ? "Готовлю новый вариант" : (r.error || "Ошибка"), !r.ok);
    return;
  }
  if (action === "edit") {
    if (!["pending", "scheduled", "waiting_reviewer"].includes(d.status)) {
      await answer("Этот черновик уже нельзя править.", true); return;
    }
    await kvPut(env, "edit:" + chat.id, { draft_id: id, at: new Date().toISOString() });
    await tg(env, "sendMessage", {
      chat_id: chat.id,
      text: "✏️ Пришлите новый текст поста одним сообщением (до 1024 символов). Медиа останется прежним.\nОтменить правку: /cancel",
    });
    await answer("Жду новый текст");
    return;
  }
  await answer("Неизвестная кнопка");
}


/* ---------- Смена мастер-ключа админки через Telegram (/setkey) и из GitHub (workflow) ---------- */
const SITE_REPO = "avtomaster24bot-lab/koleso-uspeha";
const SETKEY_TTL = 600; // секунд ждём новый ключ после /setkey
const ghSiteToken = (env) => env.GH_TOKEN || "";

function masterKeyProblem(key) {
  const n = normKey(key);
  if (/^KS1/.test(n)) return "Мастер-ключ не должен начинаться с KS1 — так начинаются мгновенные ключи клиентов.";
  if (n.length < 8) return "Слишком короткий ключ: учитываются только латинские буквы и цифры, их получилось " + n.length + ", нужно минимум 8.";
  return "";
}

async function kekFor(key, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(normKey(key)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 150000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function unwrapRaw(entry, key) {
  const k = await kekFor(key, unb64(entry.salt));
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(entry.iv) }, k, unb64(entry.ct)));
}
// Формат записи тот же, что у assets/kb/vault.js → wrap()
async function wrapRaw(raw, key, meta) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await kekFor(key, salt);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, raw);
  const idr = crypto.getRandomValues(new Uint8Array(6));
  return Object.assign({ id: "k" + b64(idr).replace(/[^a-zA-Z0-9]/g, ""), kid: await kidOf(key), created: new Date().toISOString().slice(0, 10) }, meta, { salt: b64(salt), iv: b64(iv), ct: b64(ct) });
}

function b64ToUtf8(s) { return new TextDecoder().decode(unb64(String(s).replace(/\n/g, ""))); }
function utf8ToB64(str) { return b64(new TextEncoder().encode(str)); }

async function ghSite(env, method, body) {
  const r = await fetch("https://api.github.com/repos/" + SITE_REPO + "/contents/data/access.json" + (method === "GET" ? "?ref=main" : ""), {
    method,
    headers: {
      Authorization: "Bearer " + ghSiteToken(env),
      Accept: "application/vnd.github+json",
      "User-Agent": "koleso-notify-worker",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = null;
  try { j = await r.json(); } catch {}
  return { status: r.status, j };
}

/* Переписать data/access.json на GitHub: заменить запись мастер-ключа (role admin, не резервный код). */
async function rotateMasterOnGitHub(env, newKey) {
  if (!ghSiteToken(env)) return { ok: false, code: "no_token" };
  if (!env.KOLESO_CEK_B64) return { ok: false, code: "no_cek" };
  let raw;
  try { raw = unb64(String(env.KOLESO_CEK_B64).trim()); } catch { return { ok: false, code: "bad_cek" }; }
  for (let attempt = 0; attempt < 3; attempt++) {
    const g = await ghSite(env, "GET");
    if (g.status !== 200 || !g.j || !g.j.content) return { ok: false, code: "gh_read", status: g.status };
    const text = b64ToUtf8(g.j.content);
    let access;
    try { access = JSON.parse(text); } catch { return { ok: false, code: "bad_json" }; }
    // Проверяем, что ключ контента из секрета подходит к текущему файлу
    try {
      const cek = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(access.payload.iv) }, cek, unb64(access.payload.ct));
    } catch { return { ok: false, code: "cek_mismatch" }; }
    for (const e of access.keys || []) {
      if (e.role === "admin" && !e.recovery) continue;
      try { await unwrapRaw(e, newKey); return { ok: false, code: "in_use" }; } catch {}
    }
    const keys = access.keys || [];
    const idx = keys.findIndex((k) => k.role === "admin" && !k.recovery);
    const entry = await wrapRaw(raw, newKey, { label: "Мастер-ключ (админ)", role: "admin", expires: null });
    access.keys = keys.filter((k) => k.role !== "admin" || k.recovery);
    access.keys.splice(idx < 0 ? 0 : Math.min(idx, access.keys.length), 0, entry);
    access.updated = new Date().toISOString();
    const out = JSON.stringify(access, null, 1) + (text.endsWith("\n") ? "\n" : "");
    const put = await ghSite(env, "PUT", {
      message: "Смена мастер-ключа админки (через Telegram)",
      content: utf8ToB64(out),
      sha: g.j.sha,
      branch: "main",
    });
    if (put.status === 200 || put.status === 201) return { ok: true };
    if (put.status !== 409 && put.status !== 422) return { ok: false, code: "gh_write", status: put.status };
  }
  return { ok: false, code: "gh_conflict" };
}

async function applyNewMaster(env, chatId, key, reply) {
  const prob = masterKeyProblem(key);
  if (prob) { await reply("❌ " + prob + "\nПришлите другой ключ или /cancel."); return false; }
  if (!ghSiteToken(env)) {
    await reply([
      "⚠️ Пока не могу записать новый мастер-ключ на сайт: у сервера бота нет GitHub-токена GH_TOKEN (право Contents: Read and write на репозиторий koleso-uspeha).",
      "",
      "Сейчас мастер-ключ можно сменить через GitHub:",
      "1) https://github.com/avtomaster24bot-lab/koleso-uspeha/settings/secrets/actions → секрет ADMIN_MASTER_KEY → впишите новый ключ;",
      "2) https://github.com/avtomaster24bot-lab/koleso-uspeha/actions/workflows/set-master-key.yml → «Run workflow».",
      "",
      "Старый мастер-ключ пока продолжает работать.",
    ].join("\n"));
    return true;
  }
  const r = await rotateMasterOnGitHub(env, key);
  if (!r.ok) {
    const why = {
      no_cek: "на сервере бота нет ключа контента базы (KOLESO_CEK_B64)",
      bad_cek: "ключ контента базы на сервере повреждён",
      cek_mismatch: "ключ контента базы на сервере не подходит к текущему файлу сайта",
      in_use: "этот ключ уже используется как общий/клиентский ключ или резервный код — выберите другой",
      gh_read: "не удалось прочитать data/access.json на GitHub (HTTP " + r.status + ") — проверьте права токена GH_TOKEN",
      gh_write: "GitHub не принял запись (HTTP " + r.status + ") — у токена GH_TOKEN должно быть право Contents: Read and write на koleso-uspeha",
      gh_conflict: "файл на GitHub менялся одновременно, попробуйте ещё раз",
      bad_json: "файл data/access.json на GitHub повреждён",
    }[r.code] || "неизвестная ошибка";
    await reply("❌ Мастер-ключ не изменён: " + why + ".");
    return true;
  }
  const st = await authState(env);
  st.master = await makeHash(key);
  st.master_updated = new Date().toISOString();
  st.updated = st.master_updated;
  await kvPut(env, AUTH_KV, st);
  await reply("✅ Мастер-ключ обновлён и отправлен на сайт! Заработает через 1–2 минуты.\n\nПрежний мастер-ключ перестанет работать. Резервные коды, клиентские и мгновенные ключи сохранены. Вкладки «📝 Посты» и «🎬 Видео и база знаний» тоже принимают новый ключ.");
  return true;
}


const HELP = [
  "Управление постами @koleso_uspeha (оба сайта: 🌿 Код счастливой жизни и 🌀 Внутрикод):",
  "",
  "Кнопки внизу экрана:",
  "• «⚡ Автопостинг: ВКЛ» / «🛡️ Режим: С одобрения» — переключение в одно нажатие",
  "• «📋 Черновики» — все посты обоих брендов, ожидающие решения",
  "• «🌿 Новый: Код жизни» — новый пост с историей и практикой Марины (koleso-uspeha)",
  "• «🌀 Новый: Внутрикод» — новый пост в стиле сайта Внутрикод",
  "",
  "Команды: /menu, /mode, /drafts, /new <тема>, /cancel, /setkey, /id",
  "В авторежиме посты «Код счастливой жизни» и «Внутрикод» выходят через день в 10:00 (Алматы), сбор в 09:00.",
].join("\n");

async function handleCommand(env, msg) {
  const chat = msg.chat || {};
  if (!isReviewer(env, msg.from)) return false;
  const text = String(msg.text || msg.caption || "").trim();
  const reply = (t, extra = {}) => tg(env, "sendMessage", { chat_id: chat.id, text: t, disable_web_page_preview: true, ...extra });

  if (/^\/cancel/.test(text)) {
    const hadKey = await env.KV.get("setkey:" + chat.id);
    await env.KV.delete("setkey:" + chat.id);
    await env.KV.delete("edit:" + chat.id);
    await env.KV.delete("await_topic:" + chat.id);
    await env.KV.delete("await_button:" + chat.id);
    if (hadKey) { await reply("Смена мастер-ключа отменена."); return true; }
    await reply("Действие отменено.");
    return true;
  }

  const pendingKey = await kvGet(env, "setkey:" + chat.id);
  if (pendingKey && !text.startsWith("/")) {
    await tg(env, "deleteMessage", { chat_id: chat.id, message_id: msg.message_id });
    if (!text) { await reply("Пришлите новый мастер-ключ текстом или /cancel."); return true; }
    if (pendingKey.at && Date.now() - pendingKey.at > SETKEY_TTL * 1000) {
      await env.KV.delete("setkey:" + chat.id);
      await reply("Время ожидания истекло. Начните заново: /setkey");
      return true;
    }
    const done = await applyNewMaster(env, chat.id, text.trim(), reply);
    if (done) await env.KV.delete("setkey:" + chat.id);
    return true;
  }
  if (pendingKey && text.startsWith("/") && !/^\/(setkey|key)(@\w+)?(\s|$)/.test(text)) await env.KV.delete("setkey:" + chat.id);

  const state = await kvGet(env, "edit:" + chat.id);
  if (state && !text.startsWith("/") && text) {
    await env.KV.delete("edit:" + chat.id);
    const d = await kvGet(env, "draft:" + state.draft_id);
    if (!d) { await reply("Черновик не найден."); return true; }
    if (!["pending", "scheduled", "waiting_reviewer"].includes(d.status)) { await reply("Этот черновик уже нельзя править."); return true; }
    const maxLen = d.media === "text" ? 4096 : 1024;
    if (text.length < 5 || text.length > maxLen) {
      await reply("Текст должен быть от 5 до " + maxLen + " символов. Нажмите «✏️ Править» ещё раз.");
      return true;
    }
    await applyEdit(env, d, text, msg.from.username || String(msg.from.id));
    await reply("✏️ Текст обновлён и синхронизирован с админкой и проверяющими.");
    return true;
  }

  // Ожидание своей кнопки после «✍️ Своя кнопка»
  const waitBtn = await kvGet(env, "await_button:" + chat.id);
  if (waitBtn && !text.startsWith("/") && text && !/^📋\s*Черновики/i.test(text)) {
    const d = await kvGet(env, "draft:" + waitBtn.draft_id);
    if (!d) { await env.KV.delete("await_button:" + chat.id); await reply("Черновик не найден."); return true; }
    if (!["pending", "scheduled", "waiting_reviewer", "created"].includes(d.status)) { await env.KV.delete("await_button:" + chat.id); await reply("Этот черновик уже нельзя править."); return true; }
    let label = "", link = "";
    if (text.includes("|")) { const i = text.indexOf("|"); label = text.slice(0, i).trim(); link = text.slice(i + 1).trim(); }
    else { const m = text.match(/^(.*?)\s+(\S+)$/s); if (m) { label = m[1].trim(); link = m[2].trim(); } }
    const url = normalizeButtonUrl(link);
    if (!label || !url) { await reply("Не понял кнопку. Пришлите в виде: Название | https://ссылка\nНапример: 🎓 Записаться на тренинг | https://avtomaster24bot-lab.github.io/koleso-uspeha/katalog/?format=trening\nОтмена: /cancel"); return true; }
    await env.KV.delete("await_button:" + chat.id);
    const cur = normalizePostButtons(d.buttons);
    if (cur.length >= 8) { await reply("Можно не больше 8 кнопок. Сначала уберите лишние через «🔘 Кнопки»."); return true; }
    cur.push({ text: label.slice(0, 64), url, full_width: true });
    await saveDraftButtons(env, d, cur, msg.from.username || String(msg.from.id));
    await reply("✅ Кнопка добавлена.\n\n" + buttonsMenuText(d), { reply_markup: buttonsMenu(d) });
    return true;
  }

  // Кнопка автопостинга в одно нажатие
  if (/^(⚡\s*Автопостинг|🛡️\s*Режим:\s*С одобрения)/i.test(text)) {
    const cur = await getMode(env);
    const nextAuto = !cur.auto_approve;
    await setMode(env, nextAuto, msg.from.username || String(msg.from.id));
    await reply(
      nextAuto
        ? "⚡ Автопостинг включён! Теперь каждый день по очереди будут выходить посты «🌿 Код счастливой жизни» и «🌀 Внутрикод» в 10:00 (Алматы). С 09:00 черновик будет виден здесь и в админке, если захотите поправить."
        : "🛡️ Включён режим с одобрения — каждый пост будет ждать вашей кнопки «✅ Опубликовать» здесь или в админке.",
      { reply_markup: reviewerKeyboard(nextAuto) }
    );
    return true;
  }

  // Кнопки создания поста по бренду
  if (/^🌿\s*Новый/i.test(text)) {
    await reply("🌿 Новый пост от имени «Код счастливой жизни» (живая история → практика Марины + ссылка на koleso-uspeha). Выберите:", { reply_markup: newBrandInline("koleso") });
    return true;
  }
  if (/^🌀\s*Новый/i.test(text)) {
    await reply("🌀 Новый пост от имени «Внутрикод» (стиль и ссылка Внутрикода). Выберите:", { reply_markup: newBrandInline("vnutrikod") });
    return true;
  }

  // Ожидание темы после нажатия «✍️ Своя тема»
  const waitTopic = await kvGet(env, "await_topic:" + chat.id);
  if (waitTopic && !text.startsWith("/") && text && !/^📋\s*Черновики/i.test(text)) {
    await env.KV.delete("await_topic:" + chat.id);
    const brand = normalizeBrand(waitTopic.brand, "koleso");
    const bm = BRAND_INFO[brand];
    await reply("⏳ Пишу черновик (" + bm.tag + ") на тему «" + text.slice(0, 120) + "»…");
    const gen = await generateBrandPost(env, brand, { action: "create", topic: text.slice(0, 200) });
    if (!gen.ok) { await reply("Не получилось сгенерировать пост: " + gen.error); return true; }
    const r = await createDirectDraft(env, {
      brand, topic: gen.topic, text: gen.text, delivery: "review", source: "ai", by: msg.from.username || String(msg.from.id),
    });
    if (!r.ok) { await reply("Не удалось сохранить черновик: " + (r.error || "")); return true; }
    await reply(bm.tag + " · черновик готов (кнопки управления выше).");
    return true;
  }

  if (/^\/(help|menu)/.test(text)) {
    const m = await getMode(env);
    await reply(HELP, { reply_markup: reviewerKeyboard(m.auto_approve) });
    return true;
  }

  if (/^\/(setkey|key)(@\w+)?(\s|$)/.test(text)) {
    const arg = text.replace(/^\/(setkey|key)(@\w+)?/, "").trim();
    if (arg) {
      await tg(env, "deleteMessage", { chat_id: chat.id, message_id: msg.message_id });
      await env.KV.delete("setkey:" + chat.id);
      await applyNewMaster(env, chat.id, arg, reply);
      return true;
    }
    await env.KV.put("setkey:" + chat.id, JSON.stringify({ at: Date.now() }), { expirationTtl: SETKEY_TTL });
    await reply("🔑 Пришлите новый мастер-ключ одним сообщением (минимум 8 латинских букв или цифр). Сообщение с ключом сразу удалю из чата. Для отмены: /cancel.");
    return true;
  }

  if (/^\/mode/.test(text)) {
    const m = await getMode(env);
    await reply(modeText(m.auto_approve).replace(/\*\*/g, ""), { reply_markup: modeButtons(m.auto_approve) });
    return true;
  }

  if (/^\/drafts/.test(text) || /^📋\s*Черновики/i.test(text)) {
    const allOpen = (await listDrafts(env)).filter((d) => ["pending", "scheduled", "waiting_reviewer", "redo_requested"].includes(d.status));
    // Ближайшие по времени выхода — первыми; показываем не больше 5, чтобы очередь на месяц не засыпала чат.
    allOpen.sort((a, b) => draftWhen(a) - draftWhen(b));
    const list = allOpen.slice(0, 5);
    if (!list.length) {
      const m = await getMode(env);
      await reply("Сейчас нет черновиков, ожидающих решения.", { reply_markup: reviewerKeyboard(m.auto_approve) });
      return true;
    }
    const names = { pending: "⏳ ждёт одобрения", scheduled: "⏰ ждёт своего часа", waiting_reviewer: "⏳ ждёт одобрения (проверяющий ещё не нажал /start)", redo_requested: "🔄 готовится новый вариант" };
    const stName = (d) => (names[d.status] || d.status) + (d.status === "scheduled" && d.publish_at ? " — выйдет автоматически " + fmtAlmaty(d.publish_at) : "");
    const lines = list.map((d) => {
      const bs = normalizePostButtons(d.buttons);
      return "• " + brandMeta(d).tag + " · " + d.day + " · " + (d.topic || "без темы") + " · " + stName(d) + (d.media === "video" ? " · видео" : "") + "\n  " + d.text.slice(0, 90).replace(/\n/g, " ") + "…" +
        (bs.length ? "\n  🔘 Кнопки под постом: " + bs.map((b) => b.text).join(" | ") : "");
    });
    const m = await getMode(env);
    const more = allOpen.length > list.length ? "\n\nПоказаны ближайшие " + list.length + " из " + allOpen.length + "." : "";
    await reply("📝 Черновики:\n\n" + lines.join("\n") + more + "\n\nПод каждым черновиком ниже — кнопки «✅ Опубликовать», «✏️ Править», «🔘 Кнопки», «🔄 Переделать», «❌ Отменить».", { reply_markup: reviewerKeyboard(m.auto_approve) });
    for (const d of list) {
      if ((d.messages || []).some((m) => String(m.chat_id) === String(chat.id))) continue;
      if (d.file_id) await sendDraftTo(env, d, chat.id); else await sendStoredDraft(env, d, chat.id);
      await kvPut(env, "draft:" + d.id, d);
    }
    if (allOpen.length > 5) {
      const planned = allOpen.filter((d) => d.planned || d.respect_mode).length;
      await reply("📅 Всего в плане" + (planned ? " на месяц" : "") + ": " + allOpen.length + " " + pluralPosts(allOpen.length) + " (ближайшие 5 показаны выше, весь календарь — в админке).", { disable_web_page_preview: true });
    }
    return true;
  }

  if (/^\/new(@\w+)?(\s|$)/.test(text)) {
    const arg = text.replace(/^\/new(@\w+)?/, "").trim();
    if (!arg && !msg.photo) {
      await reply("Напишите тему: /new внутренний критик\nили свой текст: /new <текст поста>\nили пришлите фото с подписью.");
      return true;
    }
    const manual = !!msg.photo || arg.length > 200 || arg.includes("\n");
    if (manual && !arg) { await reply("Добавьте подпись к фото — это будет текст поста."); return true; }
    if (arg.length > 1024 && msg.photo) { await reply("Подпись к фото длиннее 1024 символов — сократите, пожалуйста."); return true; }
    const spec = {
      topic: manual ? "" : arg,
      text: manual ? arg : "",
      delivery: "review",
      format: "photo",
      by: msg.from.username || String(msg.from.id),
      reply_chat: String(chat.id),
    };
    if (msg.photo) spec.tg_photo = msg.photo[msg.photo.length - 1].file_id;
    const r = await createRequest(env, spec);
    await reply(r.ok ? (r.instant ? "✅ Черновик создан и отправлен ниже." : "⏳ Готовлю черновик — пришлю через 1–3 минуты.") : "Не получилось: " + r.error);
    return true;
  }

  if (msg.photo && msg.caption && !msg.caption.startsWith("/")) {
    const spec = {
      topic: "",
      text: String(msg.caption).trim().slice(0, 1024),
      delivery: "review",
      format: "photo",
      by: msg.from.username || String(msg.from.id),
      reply_chat: String(chat.id),
      tg_photo: msg.photo[msg.photo.length - 1].file_id,
    };
    const r = await createRequest(env, spec);
    await reply(r.ok ? "✅ Черновик с вашим фото создан и отправлен ниже." : "Не получилось: " + r.error);
    return true;
  }
  return false;
}

async function onMessage(env, msg) {
  const chat = msg.chat || {};
  await rememberUser(env, msg.from, chat);
  if (chat.type !== "private") return;
  if (await handleCommand(env, msg)) return;
  const text = String(msg.text || "");
  if (/^\/start/.test(text)) {
    const who = isReviewer(env, msg.from) ? "reviewer" : "guest";
    const m = await getMode(env);
    const greet = who === "reviewer"
      ? "Здравствуйте! 🌿\n\nЯ бот проекта «Код счастливой жизни» (Марина Степанова). Сюда будут приходить:\n• заявки и записи с сайта;\n• черновики постов для @koleso_uspeha с кнопками «✅ Опубликовать», «✏️ Править», «🔄 Переделать», «❌ Отменить».\n\n" + modeText(m.auto_approve).replace(/\*\*/g, "") + "\n\nКоманды: /mode, /drafts, /new, /help"
      : "Здравствуйте! 🌿\n\nЭто бот проекта «Код счастливой жизни» психолога Марины Степановой.\n\nСайт: https://avtomaster24bot-lab.github.io/koleso-uspeha/\nКанал: https://t.me/koleso_uspeha";
    await tg(env, "sendMessage", {
      chat_id: chat.id,
      text: greet,
      disable_web_page_preview: true,
      reply_markup: who === "reviewer" ? reviewerKeyboard(m.auto_approve) : undefined,
    });
    if (who === "reviewer") {
      const waiting = (await kvGet(env, "drafts:waiting")) || [];
      const left = [];
      for (const id of waiting) {
        const d = await kvGet(env, "draft:" + id);
        if (d && d.status === "waiting_reviewer" && d.file_id) await sendDraftTo(env, d, chat.id);
        else if (d && d.status === "waiting_reviewer" && (await sendStoredDraft(env, d, chat.id))) { /* sent */ }
        else if (d && d.status === "waiting_reviewer") left.push(id);
        if (d) await kvPut(env, "draft:" + id, d);
      }
      await kvPut(env, "drafts:waiting", left);
      for (const d of await listDrafts(env)) {
        if (!["pending", "scheduled"].includes(d.status)) continue;
        if ((d.messages || []).some((mm) => String(mm.chat_id) === String(chat.id))) continue;
        if (d.file_id) await sendDraftTo(env, d, chat.id); else await sendStoredDraft(env, d, chat.id);
        await kvPut(env, "draft:" + d.id, d);
      }
    }
  } else if (/^\/(id|myid)/.test(text)) {
    await tg(env, "sendMessage", { chat_id: chat.id, text: "Ваш chat id: " + chat.id });
  }
}

/* ---------- API для GitHub Actions (/job/*) ---------- */
async function syncMasterFromGitHub(req, env) {
  // Принимает только хеш нового мастер-ключа от workflow «Сменить мастер-ключ админки» (секрет KEY_ADMIN_SECRET)
  const got = bearer(req);
  if (!env.KEY_ADMIN_SECRET || !got || !timingSafeEqual(got, env.KEY_ADMIN_SECRET)) return json({ ok: false, error: "forbidden" }, 403);
  let body;
  try { body = await req.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }
  const h = body && body.master_hash;
  const okB64 = (x, len) => typeof x === "string" && x.length <= 200 && /^[A-Za-z0-9+/=]+$/.test(x) && (() => { try { return unb64(x).length === len; } catch { return false; } })();
  if (!h || !okB64(h.salt, 16) || !okB64(h.hash, 32) || ![100000].includes(Number(h.iter))) return json({ ok: false, error: "bad master_hash" }, 400);
  const st = await authState(env);
  st.master = { salt: h.salt, hash: h.hash, iter: Number(h.iter) };
  st.master_updated = new Date().toISOString();
  st.master_source = "github";
  st.updated = st.master_updated;
  await kvPut(env, AUTH_KV, st);
  return json({ ok: true, master_synced: true });
}

async function jobApi(req, env, url) {
  if (url.pathname === "/job/sync-master") {
    if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);
    return syncMasterFromGitHub(req, env);
  }
  if (!env.JOB_SECRET || bearer(req) !== env.JOB_SECRET) return json({ ok: false, error: "unauthorized" }, 401);
  const path = url.pathname;

  if (path === "/job/image" && req.method === "POST") {
    const id = url.searchParams.get("id") || "";
    if (!id) return json({ ok: false, error: "id required" }, 400);
    const buf = await req.arrayBuffer();
    await env.KV.put("image:" + id, buf);
    const d = await kvGet(env, "draft:" + id);
    if (d) { d.has_stored_media = true; await kvPut(env, "draft:" + id, d); }
    return json({ ok: true, bytes: buf.byteLength });
  }

  if (path === "/job/audio" && req.method === "POST") {
    const id = url.searchParams.get("id") || "";
    if (!id) return json({ ok: false, error: "id required" }, 400);
    const buf = await req.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > 20 * 1024 * 1024) return json({ ok: false, error: "bad audio size" }, 400);
    await env.KV.put("audio:" + id, buf);
    const d = await kvGet(env, "draft:" + id);
    if (d) {
      d.has_audio = true;
      const t = url.searchParams.get("title"), pf = url.searchParams.get("performer"), cp = url.searchParams.get("caption"), fn = url.searchParams.get("filename");
      if (t) d.audio_title = t.slice(0, 120);
      if (pf) d.audio_performer = pf.slice(0, 120);
      if (cp) d.audio_caption = cp.slice(0, 200);
      if (fn) d.audio_filename = fn.slice(0, 80);
      await kvPut(env, "draft:" + id, d);
    }
    return json({ ok: true, bytes: buf.byteLength });
  }

  if (path === "/job/audio" && req.method === "GET") {
    const a = await env.KV.get("audio:" + url.searchParams.get("id"), "arrayBuffer");
    if (!a) return new Response("not found", { status: 404 });
    return new Response(a, { headers: { "Content-Type": "audio/mpeg" } });
  }

  if (path === "/job/image" && req.method === "GET") {
    const img = await env.KV.get("image:" + url.searchParams.get("id"), "arrayBuffer");
    if (!img) return new Response("not found", { status: 404 });
    return new Response(img, { headers: { "Content-Type": "application/octet-stream" } });
  }

  let body = {};
  if (req.method === "POST") { try { body = await req.json(); } catch {} }

  if (path === "/job/state") {
    const day = url.searchParams.get("day") || "";
    const draftId = url.searchParams.get("draft_id") || "";
    const m = await getMode(env);
    const current = day ? await kvGet(env, "day:" + day) : null;
    return json({
      ok: true,
      auto_approve: m.auto_approve,
      bot_configured: !!env.BOT_TOKEN,
      reviewers: await reviewerChats(env),
      published_today: day ? (await kvGet(env, "published:" + day)) || null : null,
      current_draft: current ? await kvGet(env, "draft:" + current) : null,
      draft: draftId ? await kvGet(env, "draft:" + draftId) : null,
      history: await publishedHistory(env),
      recent_drafts: (await listDrafts(env))
        .filter((d) => Date.now() - Date.parse(d.created_at || (d.day + "T00:00:00Z")) < 15 * 864e5 || (d.day && d.day >= new Date(Date.now() - 864e5).toISOString().slice(0, 10)))
        .map((d) => ({ date: d.day, topic: d.topic || "", text: d.text || "", status: d.status, draft_id: d.id })),
      waiting: (await kvGet(env, "drafts:waiting")) || [],
    });
  }

  if (path === "/job/draft" && req.method === "POST") {
    const id = String(body.id || "");
    if (!id || !body.text || !body.day) return json({ ok: false, error: "id, day, text required" }, 400);
    const d = {
      id, day: body.day, text: String(body.text).slice(0, 1024), topic: body.topic || "",
      source: body.source || "", model: body.model || "", image: body.image || "",
      parse_mode: body.parse_mode || "",
      status: body.status || "created",
      link: body.link || "",
      channel_message_id: body.channel_message_id || null,
      file_id: body.file_id || "",
      audio_file_id: body.audio_file_id || "",
      has_stored_media: !!body.has_stored_media,
      brand: body.brand ? normalizeBrand(body.brand, "vnutrikod") : (body.manual ? "koleso" : "vnutrikod"),
      brand_label: body.brand_label || "",
      has_audio: !!body.has_audio,
      audio_title: body.audio_title || "",
      audio_performer: body.audio_performer || "",
      audio_filename: body.audio_filename || "",
      messages: body.messages || [],
      created_at: new Date().toISOString(),
      published_at: body.status === "published" ? new Date().toISOString() : "",
      published_by: body.published_by || "",
      replaces: body.replaces || null,
      media: body.media === "video" ? "video" : (body.media === "text" ? "text" : "photo"),
      manual: !!body.manual,
      delivery: body.delivery || "",
      publish_at: body.publish_at || "",
    };
    if (body.respect_mode) d.respect_mode = true;
    if (body.planned) d.planned = true;
    if (Array.isArray(body.buttons)) d.buttons = normalizePostButtons(body.buttons);
    else {
      const prevB = d.replaces ? await kvGet(env, "draft:" + d.replaces) : null;
      d.buttons = prevB && Array.isArray(prevB.buttons) ? normalizePostButtons(prevB.buttons) : suggestPostButtons(d.brand, d.topic, d.text);
    }
    if (d.replaces && !d.manual) {
      const prev = await kvGet(env, "draft:" + d.replaces);
      if (prev && prev.manual) d.manual = true;
    }
    await kvPut(env, "draft:" + id, d);
    if (d.status === "published" && !d.manual && d.link) {
      await kvPut(env, "published:" + d.day, d.link);
      const hist = await publishedHistory(env);
      hist.push({ date: d.day, at: d.published_at, source: d.source, model: d.model, topic: d.topic, message_id: d.channel_message_id, link: d.link, text: d.text, draft_id: d.id, media: d.media });
      await kvPut(env, "history:published", hist);
    }
    return json({ ok: true });
  }

  if (path === "/job/request") {
    const r = await kvGet(env, "req:" + url.searchParams.get("id"));
    if (!r) return json({ ok: false, error: "no request" }, 404);
    let photo_b64 = "";
    if (r.tg_photo && env.BOT_TOKEN) {
      const f = await fetchTelegramFile(env, r.tg_photo);
      if (f) {
        const b = new Uint8Array(f.buf);
        let s2 = "";
        for (let i = 0; i < b.length; i += 0x8000) s2 += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
        photo_b64 = btoa(s2);
      }
    }
    return json({ ok: true, request: { ...r, image_b64: r.image_b64 || photo_b64 } });
  }

  if (path === "/job/sent" && req.method === "POST") {
    const d = await kvGet(env, "draft:" + body.id);
    if (!d) return json({ ok: false, error: "no draft" }, 404);
    if (body.file_id) d.file_id = body.file_id;
    if (body.audio_file_id) d.audio_file_id = body.audio_file_id;
    if (body.messages) d.messages = body.messages;
    // Запланированный черновик (например, пост дня в авторежиме, собранный в 09:00) остаётся «scheduled»,
    // даже если проверяющим ещё некуда отправить сообщение — иначе cron в 10:00 его не опубликует.
    const keepScheduled = d.delivery === "schedule" && !!d.publish_at;
    d.status = keepScheduled ? "scheduled" : ((d.messages && d.messages.length) ? "pending" : "waiting_reviewer");
    d.sent_at = new Date().toISOString();
    await kvPut(env, "draft:" + d.id, d);
    if (!d.manual) await kvPut(env, "day:" + d.day, d.id);
    if (d.status === "waiting_reviewer") {
      const w = (await kvGet(env, "drafts:waiting")) || [];
      if (!w.includes(d.id)) { w.push(d.id); await kvPut(env, "drafts:waiting", w); }
    }
    if (d.replaces) {
      const old = await kvGet(env, "draft:" + d.replaces);
      if (old && old.status !== "published") {
        old.status = "superseded";
        await kvPut(env, "draft:" + old.id, old);
        await editDraftCaption(env, old, "🔁 Заменён новым вариантом ниже.");
      }
    }
    return json({ ok: true, status: d.status });
  }

  if (path === "/job/publish" && req.method === "POST") {
    const d = await kvGet(env, "draft:" + body.id);
    if (!d) return json({ ok: false, error: "no draft" }, 404);
    if (body.delivery === "schedule") {
      d.status = "scheduled"; d.publish_at = body.publish_at; d.delivery = "schedule";
      await kvPut(env, "draft:" + d.id, d);
      await deliverToReviewers(env, d);
      await refreshDraftMessages(env, d, "⏰ Запланировано: " + fmtAlmaty(d.publish_at) + ". До этого времени можно изменить или отменить.");
      return json({ ok: true, scheduled: d.publish_at });
    }
    const r = await publishDraft(env, d, "admin");
    return json(r, r.ok ? 200 : 400);
  }

  return json({ ok: false, error: "unknown" }, 404);
}

/* ---------- API для админки (/admin/*) ---------- */
async function adminSync(env, body, cors) {
  const st = await authState(env);
  let changed = false;
  if (typeof body.new_master === "string" && body.new_master.trim()) {
    if (normKey(body.new_master).length < 8) return json({ ok: false, error: "Новый мастер-ключ слишком короткий" }, 400, cors);
    st.master = await makeHash(body.new_master);
    st.master_updated = new Date().toISOString();
    changed = true;
  }
  if (Array.isArray(body.recovery_codes)) {
    const list = [];
    for (const c of body.recovery_codes.slice(0, 20)) {
      if (typeof c === "string" && normKey(c)) list.push({ ...(await makeHash(c)), kid: await kidOf(c) });
    }
    st.recovery = list;
    changed = true;
  }
  if (Array.isArray(body.recovery_keep)) {
    const keep = new Set(body.recovery_keep.map(String));
    st.recovery = (st.recovery || []).filter((r) => keep.has(r.kid));
    changed = true;
  }
  if (changed) {
    st.updated = new Date().toISOString();
    await kvPut(env, AUTH_KV, st);
  }
  return json({ ok: true, master_synced: !!st.master, recovery_count: (st.recovery || []).length }, 200, cors);
}

/* ---------- Презентация на главной (index.html): видео / картинка / ссылка из соцсетей ---------- */
const HERO_KV = "site:hero_media";
const HERO_MAX = 24 * 1024 * 1024; // лимит значения KV — 25 МБ
const heroCors = () => ({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Range",
  "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
});
async function heroPublic(req, env, url) {
  const cors = heroCors();
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("method", { status: 405, headers: cors });
  if (url.pathname === "/public/hero-media") {
    const v = (await kvGet(env, HERO_KV)) || { type: "default" };
    return json({ ok: true, media: v }, 200, { ...cors, "Cache-Control": "no-cache" });
  }
  if (url.pathname === "/public/community") {
    const saved = await kvGet(env, COMMUNITY_KV);
    return json({ ok: true, community: mergeCommunity(saved) }, 200, { ...cors, "Cache-Control": "no-cache" });
  }
  if (url.pathname === "/public/meditations") {
    const list = (await kvGet(env, MEDS_KV)) || [];
    const items = Array.isArray(list) ? list.filter((x) => x && !x.hidden) : [];
    return json({ ok: true, items }, 200, { ...cors, "Cache-Control": "no-cache" });
  }
  const m = url.pathname.match(/^\/public\/media\/([a-z0-9]{6,40})$/);
  if (!m) return new Response("not found", { status: 404, headers: cors });
  const meta = await kvGet(env, "hero:meta:" + m[1]);
  const buf = await env.KV.get("hero:media:" + m[1], "arrayBuffer");
  if (!buf) return new Response("not found", { status: 404, headers: cors });
  const size = buf.byteLength;
  const h = { ...cors, "Content-Type": (meta && meta.ct) || "application/octet-stream", "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" };
  const range = req.headers.get("Range");
  const rm = range && range.match(/bytes=(\d*)-(\d*)/);
  if (rm) {
    let start = rm[1] === "" ? null : parseInt(rm[1], 10), end = rm[2] === "" ? null : parseInt(rm[2], 10);
    if (start === null) { start = Math.max(0, size - (end || 0)); end = size - 1; }
    if (end === null || end >= size) end = size - 1;
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { ...h, "Content-Range": "bytes */" + size } });
    h["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
    h["Content-Length"] = String(end - start + 1);
    return new Response(req.method === "HEAD" ? null : buf.slice(start, end + 1), { status: 206, headers: h });
  }
  h["Content-Length"] = String(size);
  return new Response(req.method === "HEAD" ? null : buf, { headers: h });
}
function heroClean(body, origin) {
  const type = ["default", "video", "image", "link"].includes(body.type) ? body.type : null;
  if (!type) return { error: "Неизвестный тип" };
  const out = { type, caption: String(body.caption || "").trim().slice(0, 120), format: ["", "portrait", "vertical", "horizontal", "square"].includes(body.format) ? (body.format || "") : "", updated_at: new Date().toISOString() };
  if (type === "default") return { media: out };
  let src = String(body.src || "").trim().slice(0, 1000);
  if (!src) return { error: "Не указан файл или ссылка" };
  const local = /^\/public\/media\/[a-z0-9]{6,40}$/.test(src);
  if (!local && !/^https:\/\/[^\s"'<>]+$/i.test(src) && !/^assets\/[\w\-./]+\.(mp4|webm|mov|m4v|jpe?g|png|webp|gif)$/i.test(src)) return { error: "Ссылка должна начинаться с https://" };
  out.src = src;
  if (body.poster && /^(\/public\/media\/[a-z0-9]{6,40}|https:\/\/[^\s"'<>]+|assets\/[\w\-./]+)$/i.test(String(body.poster))) out.poster = String(body.poster);
  return { media: out };
}
async function heroAdmin(req, env, url, cors) {
  const path = url.pathname;
  if (path === "/admin/hero-media" && req.method === "GET") {
    const v = (await kvGet(env, HERO_KV)) || { type: "default" };
    return json({ ok: true, media: v }, 200, cors);
  }
  if (path === "/admin/hero-media" && req.method === "POST") {
    let body = {}; try { body = await req.json(); } catch {}
    const r = heroClean(body);
    if (r.error) return json({ ok: false, error: r.error }, 400, cors);
    await kvPut(env, HERO_KV, r.media);
    return json({ ok: true, media: r.media }, 200, cors);
  }
  if (path === "/admin/hero-upload" && req.method === "POST") {
    const ct = String(req.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    const okType = /^(video\/(mp4|webm|quicktime|x-m4v)|image\/(jpeg|png|webp|gif))$/.test(ct);
    if (!okType) return json({ ok: false, error: "Поддерживаются видео MP4/WebM/MOV и картинки JPG/PNG/WebP/GIF" }, 415, cors);
    const len = parseInt(req.headers.get("Content-Length") || "0", 10);
    if (len > HERO_MAX) return json({ ok: false, error: "Файл больше 24 МБ. Сожмите видео или загрузите его на YouTube и вставьте ссылку." }, 413, cors);
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return json({ ok: false, error: "Пустой файл" }, 400, cors);
    if (buf.byteLength > HERO_MAX) return json({ ok: false, error: "Файл больше 24 МБ. Сожмите видео или загрузите его на YouTube и вставьте ссылку." }, 413, cors);
    const id = Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(4))).map((x) => x.toString(16).padStart(2, "0")).join("");
    await env.KV.put("hero:media:" + id, buf);
    await kvPut(env, "hero:meta:" + id, { ct, size: buf.byteLength, at: new Date().toISOString() });
    return json({ ok: true, id, url: "/public/media/" + id, ct, size: buf.byteLength }, 200, cors);
  }
  return null;
}


/* ---------- Закрытый клуб, закрытая группа и медитации (KV) ---------- */
const COMMUNITY_KV = "site:community";
const MEDS_KV = "site:meditations";
const MED_MAX = 20 * 1024 * 1024;

const DEFAULT_COMMUNITY = {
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

function cleanUrl(u) {
  const s = String(u || "").trim().slice(0, 500);
  if (!s) return "";
  if (/^https?:\/\/[^\s"'<>]+$/i.test(s)) return s;
  return null;
}

function cleanBullets(arr, fallback) {
  if (!Array.isArray(arr)) return fallback.slice();
  return arr.map((x) => String(x || "").trim().slice(0, 260)).filter(Boolean).slice(0, 12);
}

function mergeCommunity(saved) {
  const s = (saved && typeof saved === "object") ? saved : {};
  const c = (s.club && typeof s.club === "object") ? s.club : {};
  const g = (s.group && typeof s.group === "object") ? s.group : {};
  return {
    club: {
      title: typeof c.title === "string" && c.title.trim() ? c.title.trim() : DEFAULT_COMMUNITY.club.title,
      subtitle: typeof c.subtitle === "string" ? c.subtitle : DEFAULT_COMMUNITY.club.subtitle,
      description: typeof c.description === "string" ? c.description : DEFAULT_COMMUNITY.club.description,
      bullets: Array.isArray(c.bullets) ? c.bullets : DEFAULT_COMMUNITY.club.bullets.slice(),
      url: typeof c.url === "string" ? c.url : DEFAULT_COMMUNITY.club.url,
      btnText: typeof c.btnText === "string" && c.btnText.trim() ? c.btnText.trim() : DEFAULT_COMMUNITY.club.btnText,
      note: typeof c.note === "string" ? c.note : DEFAULT_COMMUNITY.club.note,
    },
    group: {
      title: typeof g.title === "string" && g.title.trim() ? g.title.trim() : DEFAULT_COMMUNITY.group.title,
      subtitle: typeof g.subtitle === "string" ? g.subtitle : DEFAULT_COMMUNITY.group.subtitle,
      description: typeof g.description === "string" ? g.description : DEFAULT_COMMUNITY.group.description,
      bullets: Array.isArray(g.bullets) ? g.bullets : DEFAULT_COMMUNITY.group.bullets.slice(),
      url: typeof g.url === "string" ? g.url : DEFAULT_COMMUNITY.group.url,
      btnText: typeof g.btnText === "string" && g.btnText.trim() ? g.btnText.trim() : DEFAULT_COMMUNITY.group.btnText,
      marinaPrompt: typeof g.marinaPrompt === "string" ? g.marinaPrompt : DEFAULT_COMMUNITY.group.marinaPrompt,
    },
    updated_at: s.updated_at || null,
  };
}

async function communityAdmin(req, env, url, cors) {
  if (req.method === "GET") {
    const saved = await kvGet(env, COMMUNITY_KV);
    return json({ ok: true, community: mergeCommunity(saved) }, 200, cors);
  }
  if (req.method === "POST") {
    let body = {}; try { body = await req.json(); } catch {}
    if (body.reset) {
      await env.KV.delete(COMMUNITY_KV);
      return json({ ok: true, community: mergeCommunity(null) }, 200, cors);
    }
    const c = (body.club && typeof body.club === "object") ? body.club : {};
    const g = (body.group && typeof body.group === "object") ? body.group : {};
    const clubUrl = cleanUrl(c.url);
    if (clubUrl === null) return json({ ok: false, error: "Ссылка на закрытый клуб должна начинаться с https://" }, 400, cors);
    const groupUrl = cleanUrl(g.url);
    if (groupUrl === null) return json({ ok: false, error: "Ссылка на закрытую группу должна начинаться с https://" }, 400, cors);
    const out = {
      club: {
        title: String(c.title || DEFAULT_COMMUNITY.club.title).trim().slice(0, 140),
        subtitle: String(c.subtitle == null ? DEFAULT_COMMUNITY.club.subtitle : c.subtitle).trim().slice(0, 400),
        description: String(c.description == null ? DEFAULT_COMMUNITY.club.description : c.description).trim().slice(0, 2000),
        bullets: cleanBullets(c.bullets, DEFAULT_COMMUNITY.club.bullets),
        url: clubUrl,
        btnText: String(c.btnText || DEFAULT_COMMUNITY.club.btnText).trim().slice(0, 80),
        note: String(c.note == null ? DEFAULT_COMMUNITY.club.note : c.note).trim().slice(0, 400),
      },
      group: {
        title: String(g.title || DEFAULT_COMMUNITY.group.title).trim().slice(0, 140),
        subtitle: String(g.subtitle == null ? DEFAULT_COMMUNITY.group.subtitle : g.subtitle).trim().slice(0, 400),
        description: String(g.description == null ? DEFAULT_COMMUNITY.group.description : g.description).trim().slice(0, 2000),
        bullets: cleanBullets(g.bullets, DEFAULT_COMMUNITY.group.bullets),
        url: groupUrl,
        btnText: String(g.btnText || DEFAULT_COMMUNITY.group.btnText).trim().slice(0, 80),
        marinaPrompt: String(g.marinaPrompt == null ? DEFAULT_COMMUNITY.group.marinaPrompt : g.marinaPrompt).trim().slice(0, 500),
      },
      updated_at: new Date().toISOString(),
    };
    await kvPut(env, COMMUNITY_KV, out);
    return json({ ok: true, community: out }, 200, cors);
  }
  return null;
}

function cleanMeds(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 100).map((m, i) => {
    const src = String((m && m.src) || "").trim().slice(0, 1000);
    const okSrc = !src || /^\/public\/media\/[a-z0-9]{6,40}$/.test(src) || /^https?:\/\/[^\s"'<>]+$/i.test(src) || /^assets\/[\w\-./]+$/i.test(src);
    return {
      id: String((m && m.id) || ("med-" + Date.now().toString(36) + "-" + i)).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || ("med-" + i),
      title: String((m && m.title) || "Без названия").trim().slice(0, 140),
      format: (m && m.format) === "video" ? "video" : "audio",
      duration: String((m && m.duration) || "").trim().slice(0, 32),
      tag: String((m && m.tag) || "").trim().slice(0, 48),
      desc: String((m && m.desc) || "").trim().slice(0, 600),
      src: okSrc ? src : "",
      access: (m && m.access) === "baza" ? "baza" : "free",
      hidden: !!(m && m.hidden),
    };
  });
}

async function medsAdmin(req, env, url, cors) {
  const path = url.pathname;
  if (path === "/admin/meditations" && req.method === "GET") {
    const items = (await kvGet(env, MEDS_KV)) || [];
    return json({ ok: true, items: Array.isArray(items) ? items : [] }, 200, cors);
  }
  if (path === "/admin/meditations" && req.method === "POST") {
    let body = {}; try { body = await req.json(); } catch {}
    if (!Array.isArray(body.items)) return json({ ok: false, error: "Нет списка медитаций" }, 400, cors);
    const items = cleanMeds(body.items);
    await kvPut(env, MEDS_KV, items);
    return json({ ok: true, items }, 200, cors);
  }
  if (path === "/admin/meditations/upload" && req.method === "POST") {
    const ct = String(req.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    const okType = /^audio\/(mpeg|mp3|mp4|x-m4a|m4a|ogg|wav|x-wav|aac|webm)$/.test(ct) || ct === "application/octet-stream";
    if (!okType) return json({ ok: false, error: "Поддерживаются аудиофайлы MP3, M4A, OGG, WAV, AAC" }, 415, cors);
    const len = parseInt(req.headers.get("Content-Length") || "0", 10);
    if (len > MED_MAX) return json({ ok: false, error: "Файл больше 20 МБ. Сожмите аудио или вставьте прямую ссылку." }, 413, cors);
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return json({ ok: false, error: "Пустой файл" }, 400, cors);
    if (buf.byteLength > MED_MAX) return json({ ok: false, error: "Файл больше 20 МБ. Сожмите аудио или вставьте прямую ссылку." }, 413, cors);
    const id = Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(4))).map((x) => x.toString(16).padStart(2, "0")).join("");
    const safeCt = ct === "application/octet-stream" ? "audio/mpeg" : ct;
    await env.KV.put("hero:media:" + id, buf);
    await kvPut(env, "hero:meta:" + id, { ct: safeCt, size: buf.byteLength, kind: "meditation", at: new Date().toISOString() });
    return json({ ok: true, id, url: "/public/media/" + id, ct: safeCt, size: buf.byteLength }, 200, cors);
  }
  return null;
}

/* ---------- ИИ-тексты для админки (Agnes), v25 ----------
   POST /admin/generate-text { action: "create" | "revise" | "regenerate", topic, text, instruction, previous }
   Ничего не публикует и никому не пишет: только возвращает текст поста. */
const TOPICS = [{"id":"znaniya-sindrom-samozvanca","g":"strahi","kind":"Статья","title":"Синдром самозванца","hook":"Ощущение, что ваш успех — случайность, а вас вот-вот «разоблачат».","about":"Синдром самозванца — это устойчивое чувство, что вы не заслуживаете своих достижений, а окружающие переоценивают ваши способности. Термин появился в 1978 году: психологи Полин Клэнс и Сюзанна Аймс описали его у успешных женщин, которые объясняли свои достижени","pains":["Похвалу вы отмахиваете: «да ладно, это любой бы смог».","Перед важной задачей готовитесь втрое дольше, чем нужно, — или откладываете до последней ночи."],"practice":["Дневник доказательств: Заведите заметку «Факты, а не ощущения».","Каждый вечер запишите один факт, где вы сделали работу хорошо: что именно, кто это заметил, какой результат."]},{"id":"znaniya-vnutrennij-kritik","g":"samoocenka","kind":"Статья","title":"Внутренний критик и самосострадание","hook":"Голос, который ругает вас строже любого начальника.","about":"Внутренний критик — это голос, который комментирует каждый ваш шаг: «могла бы и лучше», «опять ты», «кому ты это показываешь». Голос критика обычно знакомый: в нём узнаются интонации родителей, учителей, первого строгого руководителя. Когда-то он помогал не по","pains":["Мысленно вы обращаетесь к себе грубее, чем к кому-либо.","Ошибка вызывает поток «я всегда…», «я никогда…»."],"practice":["Дать критику имя: Запишите 3 типичные фразы критика.","Дайте ему имя и образ (например, «Строгая Завуч»)."]},{"id":"znaniya-samocennost-i-samoocenka","g":"samoocenka","kind":"Статья","title":"Самоценность и самооценка: в чём разница","hook":"Самооценка колеблется от успехов и провалов.","about":"Самооценка отвечает на вопрос «насколько я хорош в этом?». Когда самоценности мало, человек «зарабатывает» право на существование: помогает всем, не умеет отказывать, ждёт благодарности и обижается, если её нет.","pains":["Вы помогаете, даже когда не просят, и ждёте признания.","Отказать — почти невозможно, а после отказа долго мучает вина."],"practice":["Письмо от друга: Вспомните недавнюю ситуацию, где вы себя ругали.","Напишите о ней письмо себе от лица доброго, мудрого друга."]},{"id":"znaniya-perfekcionizm","g":"samoocenka","kind":"Статья","title":"Перфекционизм: друг или надзиратель","hook":"Стремление к совершенству может быть топливом, а может — тормозом.","about":"Перфекционизм — это не просто «люблю, чтобы было хорошо». В 1990 году Рэнди Фрост с коллегами показали, что перфекционизм многомерен: в нём есть высокие личные стандарты, организованность — и беспокойство об ошибках, сомнения в своих действиях, ощущение завыше","pains":["Сложно начать без идеального плана.","Если результат не как в голове, вы его обесцениваете."],"practice":["Правило 80%: Выберите задачу, которую откладываете из-за «не идеально».","Запишите три критерия, при которых она «достаточно хороша»."]},{"id":"znaniya-prokrastinaciya","g":"samoocenka","kind":"Статья","title":"Прокрастинация: не лень, а эмоции","hook":"Почему мы откладываем важное, даже понимая последствия.","about":"Прокрастинация — это добровольное откладывание важного дела, несмотря на то что задержка, скорее всего, навредит. Метаанализ Пирса Стила (2007), объединивший сотни исследований, показал: прокрастинация сильнее всего связана с неприятностью задачи, импульсивнос","pains":["Есть дело, к которому вы никак не приступите.","Вместо важного обнаруживаете себя в рутине или помощи другим."],"practice":["Пять минут честности: Назовите задачу, которую откладываете.","Спросите: «Какое чувство я избегаю?» — назовите его."]},{"id":"znaniya-proyavlennost","g":"samoocenka","kind":"Статья","title":"Проявленность: страх быть замеченным","hook":"Почему так трудно рассказать о себе, выложить пост, выйти в эфир.","about":"Проявленность — это готовность быть видимым: говорить о своей работе, выкладывать контент, приглашать клиентов, выступать. Томас Гилович с коллегами описали «эффект прожектора»: нам кажется, что окружающие замечают нас и наши промахи гораздо сильнее, чем на са","pains":["Пост пишется неделю, а потом не публикуется.","На эфирах и встречах вы молчите, хотя есть что сказать."],"practice":["Полезный пост за 20 минут: Вспомните вопрос, который вам чаще всего задают клиенты.","Напишите ответ так, как сказали бы подруге, — 5–7 предложений."]},{"id":"mini-samozvanets","g":"strahi","kind":"Мини-тренинг","title":"Мини-тренинг «Самозванец. Кто у руля?»","hook":"Внутренний самозванец часто управляет твоими решениями?","about":"Мини-тренинг «Самозванец. Кто у руля?»: 1–1,5 часа онлайн в небольшой группе. Для предпринимателей, фрилансеров, экспертов и руководителей.","pains":["Сомневаешься в своих знаниях и откладываешь действия, потому что «ещё недостаточно хорош» или «вдруг ошибусь».","Не чувствуешь права брать за работу достойные деньги."],"practice":[]},{"id":"trening-samozvanets-strah-razoblacheniya","g":"strahi","kind":"Тренинг","title":"Тренинг «Самозванец! Страх разоблачения»","hook":"А что будет, когда все узнают, что я не так хорош, как кажется? Имею ли я право заявить о своих компетенциях?","about":"Тренинг «Самозванец! Страх разоблачения»: 2–3 часа онлайн, группа до 8 человек. А что будет, когда все узнают, что я не так хорош, как кажется? Имею ли я право заявить о своих компетенциях?","pains":["Ты считаешь, что твой успех связан с ошибкой, стечением обстоятельств или удачей.","Ты согласен с утверждением: «Если это могу я, то и любой другой тоже»."],"practice":[]},{"id":"trening-samoocenka","g":"samoocenka","kind":"Тренинг","title":"Тренинг «Самооценка. Зачем тебе ценник?»","hook":"Кто они — и кто я?!","about":"Тренинг «Самооценка. Зачем тебе ценник?»: 2–3 часа онлайн, группа до 8 человек. Кто они — и кто я?!","pains":["Ты часто сравниваешь свою жизнь с чужой не в свою пользу — и теряешь энергию.","Думаешь, что у тебя получится хуже, чем у «эталона», и не действуешь вообще."],"practice":[]},{"id":"trening-samotsennost","g":"samoocenka","kind":"Тренинг","title":"Тренинг «Самоценность. Нужный, полезный, хороший, ценный сам для себя!»","hook":"«Всем-всем-всем я помогу, по-другому не могу! Мне в ответ не много надо: лишь признание, похвалу!»","about":"Тренинг «Самоценность. Нужный, полезный, хороший, ценный сам для себя!»: 2–3 часа онлайн, группа до 8 человек. «Всем-всем-всем я помогу, по-другому не могу! Мне в ответ не много надо: лишь признание, похвалу!»","pains":["Ты отзывчивый и добрый человек, который всегда рядом, когда нужна помощь.","Видишь чужие недочёты, которые мог бы помочь исправить, — и хочешь этим поделиться."],"practice":[]},{"id":"trening-perfekcionizm","g":"samoocenka","kind":"Тренинг","title":"Тренинг «Перфекционизм — дружить, нельзя избавляться»","hook":"Как научиться видеть в перфекционизме верного друга и помощника и перестать обвинять его в своих проблемах?","about":"Тренинг «Перфекционизм — дружить, нельзя избавляться»: 2–3 часа онлайн, группа до 8 человек. Как научиться видеть в перфекционизме верного друга и помощника и перестать обвинять его в своих проблемах?","pains":["Ты любишь доводить всё до совершенства.","Считаешь: если делать, то хорошо — или никак."],"practice":[]},{"id":"trening-koroli-prokrastinacii","g":"samoocenka","kind":"Тренинг","title":"Тренинг «Короли прокрастинации!»","hook":"Это просто лень — или корень проблемы гораздо глубже?","about":"Тренинг «Короли прокрастинации!»: 2–3 часа онлайн, группа до 8 человек. Это просто лень — или корень проблемы гораздо глубже?","pains":["Есть дело, к которому ты никак не приступишь.","Мысль, что нужно ЭТО сделать, преследует, как гвоздь в голове."],"practice":[]},{"id":"trening-proyavlyajsya-legko","g":"proyavlennost","kind":"Тренинг","title":"Тренинг «Проявляйся легко»","hook":"А что, если проявляться так же естественно и гармонично, как дышать? Почему же ты себя тормозишь?","about":"Тренинг «Проявляйся легко»: 2–3 часа онлайн, группа до 8 человек. А что, если проявляться так же естественно и гармонично, как дышать? Почему же ты себя тормозишь?","pains":["Выявим глубинные потребности в проявлении себя миру.","Найдём блоки, которые мешают проявляться легко и гармонично."],"practice":[]},{"id":"trening-moj-produkt-krutoj","g":"proyavlennost","kind":"Тренинг","title":"Тренинг «Мой продукт крутой!»","hook":"Хочешь продавать что-то другим? Сначала продай это себе! А ты продал себе свой продукт?","about":"Тренинг «Мой продукт крутой!»: 2–3 часа онлайн, группа до 8 человек. Хочешь продавать что-то другим? Сначала продай это себе! А ты продал себе свой продукт?","pains":["Тебе есть что предложить: ты продаёшь свои товары/услуги или делаешь это в найме.","Периодически кажется, что твой продукт не так уж нужен тем, кому ты его предлагаешь."],"practice":[]},{"id":"trening-stoimost-uslugi","g":"proyavlennost","kind":"Тренинг","title":"Тренинг «Определение стоимости своей услуги»","hook":"Если вы никак не определитесь со стоимостью своей услуги или продукта и это тормозит продвижение, останавливает продажи и приводит к выгоранию — этот тренинг для вас!","about":"Тренинг «Определение стоимости своей услуги»: 2–3 часа онлайн, группа до 8 человек. Если вы никак не определитесь со стоимостью своей услуги или продукта и это тормозит продвижение, останавливает продажи и приводит к выгоранию — этот тренинг для вас!","pains":["Понять, какая стоимость услуги или продукта оптимальна для вас сейчас.","Увидеть, на какие деньги вы нацелены в будущем."],"practice":[]},{"id":"trening-kak-ozvuchivat-cenu","g":"proyavlennost","kind":"Тренинг","title":"Тренинг «Как озвучивать цену и брать деньги за свои услуги»","hook":"Как называть цену на свои услуги или продукт, не чувствуя себя грабителем или просителем?","about":"Тренинг «Как озвучивать цену и брать деньги за свои услуги»: 2–3 часа онлайн, группа до 8 человек. Как называть цену на свои услуги или продукт, не чувствуя себя грабителем или просителем?","pains":["Ты боишься назвать стоимость своих услуг.","Думаешь, что назовёшь высокую цену — и клиент уйдёт."],"practice":[]},{"id":"modul-4","g":"proyavlennost","kind":"Модуль","title":"Модуль 4 «Мой продукт — моя гордость»","hook":"Как заявить о себе и своей ценности: проявляться легко, «продать» свой продукт сначала себе, определить стоимость услуги и спокойно называть цену.","about":"Модуль 4 «Мой продукт — моя гордость»: месяц, 4 живых тренинга. Цель — проявленность.","pains":[],"practice":[]},{"id":"modul-5","g":"samoocenka","kind":"Модуль","title":"Модуль 5 «В ритме успеха: мастерство успевать важное без стресса»","hook":"Перфекционизм, прокрастинация, самооценка и баланс мужского и женского — то, что определяет ваш темп.","about":"Модуль 5 «В ритме успеха: мастерство успевать важное без стресса»: месяц, 4 живых тренинга. Цель — системность.","pains":[],"practice":[]},{"id":"koleso-uspeha","g":"celi","kind":"Программа","title":"Программа «Колесо успеха»","hook":"Почему вы упираетесь в одно и то же — в деньгах, страхах, отношениях?","about":"«Колесо успеха» — 6 модулей по месяцу: деньги, страхи, замкнутые круги, проявленность, ритм, цели. 24 живых онлайн-тренинга в группе до 8 человек.","pains":["Сил вкладываете много, а «колесо» едет с перекосом.","Одни и те же ограничения всплывают в разных сферах."],"practice":["Оцените 6 сфер по шкале от 1 до 10.","Самая низкая — ваша «короткая спица». С неё и стоит начать."]},{"id":"znaniya-dengi-scenarii","g":"dengi","kind":"Статья","title":"Денежные сценарии и финансовые установки","hook":"Как убеждения о деньгах, усвоенные в детстве, управляют вашими тратами, ценами и доходом — и как их увидеть.","about":"У каждого есть невидимая «инструкция» о деньгах: можно ли хотеть много, стыдно ли говорить о цене, надо ли экономить на себе. Финансовые психологи Брэд Клонц и коллеги в 2011 году описали четыре типичных группы «денежных сценариев»: избегание денег («деньги по","pains":["Вы чувствуете нехватку, даже когда доход стабилен.","Чтобы денег стало больше, первым делом режете расходы."],"practice":["Семейная денежная фраза: Вспомните 5 фраз о деньгах, которые часто звучали в семье.","Напротив каждой: как она влияет на мои решения сегодня?"]},{"id":"znaniya-finansovyj-potolok","g":"dengi","kind":"Статья","title":"Финансовый потолок","hook":"Доход год за годом стоит на одной отметке, сколько ни старайся.","about":"Финансовый потолок — это уровень дохода, выше которого человек годами не поднимается, хотя навыки и возможности растут. Первый механизм — «зона привычного». Каждому уровню дохода соответствует образ жизни, окружение и образ себя.","pains":["Доход год и более на одном уровне, независимо от усилий.","Рост доходов сразу «съедается» ростом расходов."],"practice":["Лестница сумм: Запишите текущий средний доход в месяц.","Ниже — суммы +20%, +50%, ×2, ×3."]},{"id":"znaniya-vyuchennaya-bespomoshchnost","g":"mozg","kind":"Статья","title":"Выученная беспомощность и её обратная сторона","hook":"«Всё равно ничего не изменится».","about":"Выученная беспомощность — состояние, когда человек перестаёт пытаться что-то изменить, потому что раньше его усилия ни на что не влияли. Исходная идея была такой: если существо долго сталкивается с неприятностями, которые не может контролировать, оно «учится»,","pains":["Мысль «а смысл пытаться?» звучит всё чаще.","Вы адаптировались к нехватке и не верите, что можно иначе."],"practice":["Дневник влияния: Каждый вечер записывайте одно действие, которое что-то изменило (даже мелочь).","Рядом — что именно изменилось."]},{"id":"znaniya-kak-nazyvat-cenu","g":"dengi","kind":"Статья","title":"Как называть цену и не оправдываться","hook":"Почему экспертам так трудно произнести стоимость своей работы.","about":"«Стоит пять тысяч… но если дорого, можно и подешевле». Цена кажется оценкой не услуги, а вас лично. Если внутри стоит знак равенства «моя цена = моя ценность как человека», каждый отказ ранит, и проще заранее занизить.","pains":["Называя цену, вы сразу объясняете, почему это «того стоит».","Легко соглашаетесь на скидку при первом же возражении."],"practice":["Цена вслух: Напишите стоимость своей услуги крупно на листе.","Произнесите вслух 10 раз: «Стоимость — … рублей». Без «всего», «лишь», «примерно»."]},{"id":"mini-finansovyj-strah","g":"strahi","kind":"Мини-тренинг","title":"Мини-тренинг «Финансовый страх. Денежная броня»","hook":"Много делаешь, но деньги словно проходят мимо?","about":"Мини-тренинг «Финансовый страх. Денежная броня»: 1–1,5 часа онлайн в небольшой группе. Для предпринимателей, фрилансеров, экспертов и руководителей, которые много делают, но деньги словно проходят мимо.","pains":["Прикладываешь усилия, но доход не растёт.","Боишься, что за большие деньги придётся дорого заплатить."],"practice":[]},{"id":"trening-ya-vizhu-dengi","g":"dengi","kind":"Тренинг","title":"Тренинг «Я вижу деньги»","hook":"Увидеть свои скрытые денежные барьеры и стратегию роста дохода.","about":"Тренинг «Я вижу деньги»: 2–3 часа онлайн, группа до 8 человек. Практический тренинг для всех, кто хочет улучшить своё взаимодействие с финансами.","pains":[],"practice":[]},{"id":"trening-dengi-iz-detstva","g":"dengi","kind":"Тренинг","title":"Тренинг «Деньги из детства»","hook":"Ваши деньги, ваши правила: освободитесь от финансовых сценариев детства.","about":"Тренинг «Деньги из детства»: 2–3 часа онлайн, группа до 8 человек. Ваши деньги, ваши правила: освободитесь от финансовых сценариев детства.","pains":["При уменьшении дохода появляется ощущение дискомфорта или тревоги.","Вы часто чувствуете, что денег «не хватает», даже если доходы стабильны."],"practice":[]},{"id":"trening-finansovyj-potolok","g":"dengi","kind":"Тренинг","title":"Тренинг «Финансовый потолок: как прорваться к новым доходам»","hook":"Увидеть сумму, на которой вы «застряли», и план выхода на новый уровень.","about":"Тренинг «Финансовый потолок: как прорваться к новым доходам»: 2–3 часа онлайн, группа до 8 человек. «Финансовый потолок» — не миф, а реальное ограничение, которое мешает расширить границы ваших финансовых возможностей. Создайте устойчивые изменения в мышлении,","pains":["У вас или вашей компании год и более доход на одном уровне, независимо от усилий.","Рост доходов всегда сопровождается ростом расходов — и финансово вы «застряли» на месте."],"practice":[]},{"id":"trening-moya-bogataya-zhizn","g":"dengi","kind":"Тренинг","title":"Тренинг «Моя богатая жизнь»","hook":"Ваша финансовая жизнь зависит от ваших стратегий. Но что, если они работают против вас?","about":"Тренинг «Моя богатая жизнь»: 2–3 часа онлайн, группа до 8 человек. Ваша финансовая жизнь зависит от ваших стратегий. Но что, если они работают против вас?","pains":["Чувствуете, что ваши финансовые возможности ограничены, но не понимаете почему.","Вы или компания в долговой яме из-за импульсивных трат, необдуманных вложений, сомнительных схем."],"practice":[]},{"id":"trening-finansovyj-strah-osvobozhdenie","g":"strahi","kind":"Тренинг","title":"Тренинг «Финансовый страх. Освобождение»","hook":"А что меня не пускает к моей финансовой цели?","about":"Тренинг «Финансовый страх. Освобождение»: 2–3 часа онлайн, группа до 8 человек. А что меня не пускает к моей финансовой цели?","pains":["Ты делаешь много, учишься финансовой грамотности, всё вроде правильно — но цель не приблизилась.","Несмотря на правильные мысли и действия, ожидаемый финансовый результат не приходит."],"practice":[]},{"id":"modul-1","g":"dengi","kind":"Модуль","title":"Модуль 1 «Танго с деньгами!»","hook":"Деньги — сложная система представлений, убеждений, ценностных ориентиров и принимаемых в соответствии с ними решений и действий.","about":"Модуль 1 «Танго с деньгами!»: месяц, 4 живых тренинга. Цель — осознание ограничений.","pains":[],"practice":[]},{"id":"znaniya-strah-uspeha","g":"strahi","kind":"Статья","title":"Страх успеха","hook":"Почему мы тормозим за шаг до цели.","about":"Страх успеха — это внутреннее сопротивление тому, чего вы сами хотите. В психологии о «мотиве избегания успеха» заговорили в начале 1970-х: Матина Хорнер изучала, почему способные студентки описывали успех героини в историях с тревогой — как будто за него прид","pains":["Цель как линия горизонта: на последнем шаге всё срывается.","Представляя успех, вы чувствуете не радость, а странную тревогу."],"practice":["Цена успеха: Напишите цель одним предложением.","Продолжите фразу 10 раз: «Когда я этого достигну, мне придётся…»"]},{"id":"znaniya-bazovyj-strah","g":"strahi","kind":"Статья","title":"Базовый страх и базовое доверие","hook":"Фоновая тревога, когда «вроде всё хорошо, но внутри ждёшь подвоха».","about":"Бывает так: внешне всё стабильно, а внутри — постоянное ожидание беды. Психоаналитик Эрик Эриксон описал первую задачу развития человека как выбор между базовым доверием и базовым недоверием.","pains":["Хорошие новости вызывают настороженность: «где подвох?»","Вы часто прокручиваете пугающие сценарии, которые не случились."],"practice":["Три опоры: Сядьте удобно, почувствуйте опору под стопами и спиной.","Назовите вслух три вещи, которые сейчас надёжны (стул держит, в комнате тепло, телефон заряжен)."]},{"id":"znaniya-zona-komforta","g":"celi","kind":"Статья","title":"Зона комфорта и зона роста","hook":"Почему расти лучше «на краю», а не в панике.","about":"«Выйди из зоны комфорта!» — один из самых популярных и самых неточных советов. В 1908 году Роберт Йеркс и Джон Додсон в опытах с мышами показали: умеренная стимуляция ускоряет научение, а слишком сильная — замедляет.","pains":["Вы годами планируете перемены, но не начинаете.","Или наоборот: берёте сразу слишком много и сгораете."],"practice":["Шаг на край: Нарисуйте три круга: комфорт, рост, паника.","Распределите по ним 10 действий, связанных с вашей целью."]},{"id":"mini-strah-uspeha","g":"strahi","kind":"Мини-тренинг","title":"Мини-тренинг «Страх успеха. Кто жмёт на тормоза?»","hook":"«Я хочу большего. Но почему-то не иду туда, где это большее меня ждёт».","about":"Мини-тренинг «Страх успеха. Кто жмёт на тормоза?»: 1–1,5 часа онлайн в небольшой группе. Для тех, кто работает в найме, развивает свой проект или команду, — предпринимателей, фрилансеров, экспертов и руководителей.","pains":["Знаешь, куда хочешь прийти, и путь вроде бы понятен…","…но постоянно откладываешь, отвлекаешься, меняешь приоритеты."],"practice":[]},{"id":"mini-bazovyj-strah","g":"strahi","kind":"Мини-тренинг","title":"Мини-тренинг «Базовый страх — скелет в шкафу успеха»","hook":"Внешне всё стабильно, а внутри — фон тревоги и ожидание «чего-то плохого»?","about":"Мини-тренинг «Базовый страх — скелет в шкафу успеха»: 1–1,5 часа онлайн в небольшой группе. Для всех, кто живёт с фоновой тревогой.","pains":["Внешне всё стабильно, но внутри — тревога и ожидание плохого.","Боишься, что за успехом может последовать что-то страшное."],"practice":[]},{"id":"trening-strah-uspeha","g":"strahi","kind":"Тренинг","title":"Тренинг «Страх успеха: побег от достижений»","hook":"Есть цель, есть план, вложены силы, время, ресурсы… но ты всё ещё не там! А что, если на пути стоит страх успеха?","about":"Тренинг «Страх успеха: побег от достижений»: 2–3 часа онлайн, группа до 8 человек. Есть цель, есть план, вложены силы, время, ресурсы… но ты всё ещё не там! А что, если на пути стоит страх успеха?","pains":["Цель как линия горизонта: на последнем шаге всё срывается — и снова горизонт.","Ты не задумывался, а что же дальше, за этим успехом."],"practice":[]},{"id":"trening-bazovyj-strah","g":"strahi","kind":"Тренинг","title":"Тренинг «Базовый страх: из неизвестности в радость жизни»","hook":"Неужели жизнь — всего лишь затяжной прыжок из утробы в неизвестность?! Раз так, пусть он будет самым прекрасным полётом, наполненным счастьем!","about":"Тренинг «Базовый страх: из неизвестности в радость жизни»: 2–3 часа онлайн, группа до 8 человек. Неужели жизнь — всего лишь затяжной прыжок из утробы в неизвестность?! Раз так, пусть он будет самым прекрасным полётом, наполненным счастьем!","pains":["Ты человек рассудительный, но порой внезапно обнаруживаешь себя в рискованных ситуациях.","Вроде всё нормально, а состояние — хоть ложись…"],"practice":[]},{"id":"modul-2","g":"strahi","kind":"Модуль","title":"Модуль 2 «Сквозь страхи и сомнения!»","hook":"Синдром самозванца, страх успеха, финансовый страх и базовый страх — четыре «тормоза», которые забирают энергию у ваших целей.","about":"Модуль 2 «Сквозь страхи и сомнения!»: месяц, 4 живых тренинга. Цель — освобождение энергии.","pains":[],"practice":[]},{"id":"znaniya-giperkontrol","g":"kontrol","kind":"Статья","title":"Гиперконтроль","hook":"Когда всё должно быть «по полочкам», а отпустить вожжи страшно.","about":"Гиперконтроль — привычка держать всё под личным надзором: задачи сотрудников, планы семьи, собственные чувства. Контроль сам по себе полезен: он помогает планировать и доводить дела до конца. Проблема начинается, когда он становится единственным способом справ","pains":["Вы перепроверяете за другими, иначе «будет катастрофа».","Делегировать страшно: «проще сделать самой»."],"practice":["Три круга: Нарисуйте три круга: «Зависит от меня», «Влияю частично», «Не зависит».","Разнесите по ним всё, что сейчас тревожит."]},{"id":"znaniya-giperotvetstvennost","g":"kontrol","kind":"Статья","title":"Гиперответственность: «тащу всё на себе»","hook":"Успеть за всех, подстраховать, доделать, помочь.","about":"«Без меня никто не справится» — фраза, которую произносят с гордостью и усталостью одновременно. В семейной психологии для этого есть понятие «сверхфункционирование»: один человек в системе берёт на себя больше, чем нужно, а другие, соответственно, функциониру","pains":["Люди привыкли, что с вами проще: вы решите, подскажете, сделаете.","Вы отвечаете за чужие ошибки и чувства."],"practice":["Инвентаризация чужого: Запишите все дела за неделю.","Пометьте буквой Ч те, что по сути чужие (вы взяли их, потому что «так быстрее»)."]},{"id":"znaniya-delegirovanie","g":"kontrol","kind":"Статья","title":"Делегирование и лидерство: лидер, а не нянька","hook":"Почему руководитель превращается в «няньку» и как выстроить команду, которая берёт ответственность.","about":"Руководитель-нянька решает за сотрудников, переделывает их работу и мотивирует то пряником, то кнутом. Теория самодетерминации Деси и Райана описывает три базовые психологические потребности: автономию, компетентность и связанность.","pains":["Вопросы, которые могли бы решиться без вас, всё равно приходят к вам.","Ошибку проще исправить самому, чем объяснить."],"practice":["Карточка делегирования: Выберите задачу, которую делаете сами, хотя могли бы передать.","Опишите: результат, срок, границы самостоятельности, точки сверки."]},{"id":"znaniya-treugolnik-karpmana","g":"konflikty","kind":"Статья","title":"Треугольник Карпмана: Жертва, Спасатель, Преследователь","hook":"Модель, которая объясняет, почему одни и те же конфликты повторяются с разными людьми, и как из неё выйти.","about":"В 1968 году психиатр Стивен Карпман предложил простую схему, которая до сих пор помогает понять затяжные конфликты: в них есть три роли — Жертва, Спасатель и… Жертва чувствует себя беспомощной: «со мной всегда так», «я ничего не могу». Спасатель бросается помо","pains":["Вы вкладываетесь в людей, а они не ценят и ещё обвиняют.","В переговорах на вас давят жалостью или обещаниями «потом»."],"practice":["Где я в треугольнике: Вспомните последний повторяющийся конфликт.","Нарисуйте треугольник и отметьте, в какой роли вы начали и в какой закончили."]},{"id":"znaniya-konflikty","g":"konflikty","kind":"Статья","title":"Конфликт как точка роста","hook":"Почему с одними людьми легко, а с другими — как на минном поле.","about":"Конфликт — это не поломка отношений, а сигнал: столкнулись чьи-то потребности, ожидания или ценности. В большинстве конфликтов есть «надводная» тема (кто не помыл посуду, кто сорвал срок) и «подводная» — потребность в уважении, признании, безопасности, свободе","pains":["Диалог превращается в перебранку и припоминание старого.","Вы копите раздражение, а потом «взрываетесь»."],"practice":["Айсберг конфликта: Запишите тему недавней ссоры одной строкой — это верхушка.","Ниже: что я чувствовал? Чего мне не хватало? Что для меня важно?"]},{"id":"znaniya-teoriya-privyazannosti","g":"konflikty","kind":"Статья","title":"Теория привязанности","hook":"Как ранний опыт близости влияет на отношения во взрослой жизни — и почему стиль привязанности можно изменить.","about":"Теория привязанности объясняет, почему одни легко сближаются и доверяют, а другие то цепляются за партнёра, то держат дистанцию. Боулби и Мэри Эйнсворт показали, что ребёнку для развития нужна надёжная фигура привязанности — взрослый, к которому можно вернутьс","pains":["Тишина партнёра вызывает сильную тревогу.","Или, наоборот, близость начинает душить и хочется отдалиться."],"practice":["Карта опор: Нарисуйте себя в центре листа.","Вокруг — люди, к которым вы обращаетесь в трудный момент. Чем ближе — тем надёжнее."]},{"id":"znaniya-psihologicheskie-zashchity","g":"konflikty","kind":"Статья","title":"Психологические защиты","hook":"Отрицание, рационализация, проекция, юмор.","about":"Психологические защиты — это автоматические способы, которыми психика снижает тревогу и боль. Понятие пришло из психоанализа: о защитах писали Зигмунд и Анна Фрейд. Американский психиатр Джордж Вейлант многие годы изучал защиты у взрослых и предложил делить их","pains":["Вы быстро находите логичное объяснение, почему не стоит что-то делать.","Шутите, когда разговор становится серьёзным."],"practice":["Стоп-кадр: Когда замечаете сильную реакцию — мысленно скажите «стоп-кадр».","Назовите, что вы делаете прямо сейчас: объясняю? шучу? обвиняю? убегаю в дела?"]},{"id":"znaniya-emocionalnyj-intellekt","g":"konflikty","kind":"Статья","title":"Эмоциональный интеллект","hook":"Умение замечать, понимать и использовать эмоции — свои и чужие.","about":"Эмоциональный интеллект — способность распознавать эмоции, понимать их причины и использовать эту информацию в мышлении и поведении. В модели Саловея и Майера четыре навыка: замечать эмоции (в лице, голосе, теле), использовать их для мышления (например, лёгкая","pains":["Вам трудно назвать, что вы чувствуете, кроме «нормально» и «плохо».","Эмоции «накрывают» внезапно."],"practice":["Три слова: Три раза в день остановитесь и спросите: «Что я сейчас чувствую?»","Подберите три точных слова (например: «спокойна, немного тревожна, любопытна»)."]},{"id":"mini-kontrol","g":"kontrol","kind":"Мини-тренинг","title":"Мини-тренинг «Зачем мне всё контролировать?»","hook":"Ты тоже всё контролируешь? И даже чувства у тебя — по расписанию?","about":"Мини-тренинг «Зачем мне всё контролировать?»: 1–1,5 часа онлайн в небольшой группе. Для тех, кто контролирует себя, других, бизнес, план и даже отдых.","pains":["Нельзя расслабиться — ведь без тебя всё развалится.","Всё должно быть по полочкам — иначе тревожно."],"practice":[]},{"id":"mini-bez-menya","g":"kontrol","kind":"Мини-тренинг","title":"Мини-тренинг «Без меня никто не справится!»","hook":"Успеть за всех, подстраховать, доделать, помочь, проконтролировать — а внутри тяжесть и усталость?","about":"Мини-тренинг «Без меня никто не справится!»: 1–1,5 часа онлайн в небольшой группе. Для тех, кто тащит всё на себе — дома и в бизнесе.","pains":["Ты не можешь расслабиться — если отпустишь, всё рухнет.","Вечно находишься «в ответе» за чужие ошибки."],"practice":[]},{"id":"mini-istoki-konfliktov","g":"konflikty","kind":"Мини-тренинг","title":"Мини-тренинг «Истоки конфликтов в команде (бизнес, партнёрство, семья)»","hook":"Почему с одними и теми же людьми вы снова и снова заходите в тупик?","about":"Мини-тренинг «Истоки конфликтов в команде (бизнес, партнёрство, семья)»: 1–1,5 часа онлайн в небольшой группе. Для руководителей, партнёров и всех, кто устал от повторяющихся конфликтов.","pains":["Партнёр соглашается, а потом откатывает договорённости.","Сотрудник обещает «сделать завтра», а потом виноват ты."],"practice":[]},{"id":"mini-svyaz-v-konfliktah","g":"konflikty","kind":"Мини-тренинг","title":"Мини-тренинг «Как не терять связь в конфликтах (бизнес, партнёрство, семья)»","hook":"Хочешь быть услышанным и понятым, а получается наоборот?","about":"Мини-тренинг «Как не терять связь в конфликтах (бизнес, партнёрство, семья)»: 1–1,5 часа онлайн в небольшой группе. Для всех, кто хочет быть услышанным и понятым.","pains":["Диалог из решения задачи превращается в перебранку и припоминание «промахов».","С одними людьми договориться получается, а с другими — нет."],"practice":[]},{"id":"diagnostika","g":"strahi","kind":"Диагностика","title":"Личная диагностика 30 минут","hook":"Ситуация повторяется, а вы не понимаете, что её запускает?","about":"Личная диагностика: 30 минут один на один с Мариной онлайн. Вы увидите, что стоит за историей, и какой шаг нужен дальше.","pains":["Хочется изменений, но непонятно, с чего начать.","Выбираете между сессией, тренингом и модулем."],"practice":["Пройдите бесплатный тест на сайте.","Принесите результат на диагностику."]},{"id":"trening-vsyo-pod-kontrolem","g":"kontrol","kind":"Тренинг","title":"Тренинг «Всё под контролем!»","hook":"Как отпустить натянутые вожжи и начать расти.","about":"Тренинг «Всё под контролем!»: 2–3 часа онлайн, группа до 8 человек. Как отпустить натянутые вожжи и начать расти.","pains":["Ты всё перепроверяешь, иначе «будет катастрофа».","Доверять другим? Слишком рискованно! «Сами наошибаются»."],"practice":[]},{"id":"trening-lider-a-ne-nyanka","g":"kontrol","kind":"Тренинг","title":"Тренинг «Лидер, а не нянька!»","hook":"Для руководителей, которые хотят, чтобы команда росла и достигала целей без постоянной подстраховки: мотивации, пинков, кнутов и пряников.","about":"Тренинг «Лидер, а не нянька!»: 2–3 часа онлайн, группа до 8 человек. Для руководителей, которые хотят, чтобы команда росла и достигала целей без постоянной подстраховки: мотивации, пинков, кнутов и пряников.","pains":["Вопросы, которые могли бы решиться без тебя.","Ошибки, которые проще исправить самому, чем объяснить."],"practice":[]},{"id":"trening-ne-daj-soboj-manipulirovat","g":"konflikty","kind":"Тренинг","title":"Тренинг «Не дай собой манипулировать! Вальс в треугольнике Карпмана»","hook":"Бизнес и команда: выход из круговорота конфликтов. Вместо борьбы, жертвенности или обвинений — осознанный выбор, как действовать.","about":"Тренинг «Не дай собой манипулировать! Вальс в треугольнике Карпмана»: 2–3 часа онлайн, группа до 8 человек. Бизнес и команда: выход из круговорота конфликтов. Вместо борьбы, жертвенности или обвинений — осознанный выбор, как действовать.","pains":["Постоянно решаешь за сотрудников, берёшь на себя их работу — и чувствуешь вину за их ошибки.","Клиенты, партнёры, сотрудники сначала требуют помощи, потом игнорируют договорённости, а в итоге недовольны."],"practice":[]},{"id":"trening-konflikty-v-rost","g":"konflikty","kind":"Тренинг","title":"Тренинг «Как конфликты превращаются в рост»","hook":"С одними людьми всё складывается легко, а с другими — будто на минном поле. А что, если конфликт — не враг, а дверь в развитие?","about":"Тренинг «Как конфликты превращаются в рост»: 2–3 часа онлайн, группа до 8 человек. С одними людьми всё складывается легко, а с другими — будто на минном поле. А что, если конфликт — не враг, а дверь в развитие?","pains":["Хочешь понять, почему одни и те же ссоры повторяются снова и снова, даже с разными людьми.","В паре, команде или семье тебя не слышат, хотя ты стараешься быть «правильным»."],"practice":[]},{"id":"trening-dejstvuj-kak","g":"samoocenka","kind":"Тренинг","title":"Тренинг «Действуй как… Баланс мужского и женского»","hook":"Как я хочу действовать — и как действую по факту? Все ли средства для меня хороши?","about":"Тренинг «Действуй как… Баланс мужского и женского»: 2–3 часа онлайн, группа до 8 человек. Как я хочу действовать — и как действую по факту? Все ли средства для меня хороши?","pains":["Ты готов действовать, но ощущаешь внутреннее сопротивление от того, КАК действуешь.","Хочется лёгкости и потока, а приходится «пахать» или «махать шашкой», пробивая путь."],"practice":[]},{"id":"modul-3","g":"kontrol","kind":"Модуль","title":"Модуль 3 «Выход из замкнутого круга внутренних ограничений»","hook":"Гиперконтроль, «нянька» вместо лидера, манипуляции и повторяющиеся конфликты — замкнутые круги, в которых теряются силы, деньги и отношения.","about":"Модуль 3 «Выход из замкнутого круга внутренних ограничений»: месяц, 4 живых тренинга. Цель — самоценность.","pains":[],"practice":[]},{"id":"individualno","g":"samoocenka","kind":"Индивидуально","title":"Индивидуальная сессия с Мариной","hook":"За каждой повторяющейся историей стоит система. Её можно увидеть — и перенастроить.","about":"Сессия один на один, 1–2 часа онлайн: сначала разбор архитектуры мышления — убеждений, эмоциональных волн, защит, — затем её перенастройка.","pains":["Запрос личный, и в группе о нём говорить не хочется.","Нужны глубина и полное внимание специалиста."],"practice":["Запишите ситуацию, которая повторяется.","Отметьте: что я чувствую перед ней и что делаю потом?"]},{"id":"znaniya-mechta-i-cel","g":"celi","kind":"Статья","title":"От мечты к цели: как не бросить на полпути","hook":"Мечта даёт энергию, цель — направление, план — движение.","about":"Мечта — это образ желаемого будущего. Психолог Петер Голлвитцер показал, что простые «планы реализации» в формате «если X — то я сделаю Y» заметно повышают шанс довести намерение до действия.","pains":["Мечта есть, но «сейчас не время».","Цели достигаются, но не приносят радости."],"practice":["Мечта — препятствие — план: Запишите желание одной фразой.","Представьте лучший результат и опишите его в деталях."]},{"id":"znaniya-detskie-scenarii","g":"mozg","kind":"Статья","title":"Детские сценарии: жизнь по чужой инструкции","hook":"Ещё в детстве мы получаем «инструкции»: кем быть, что можно и чего нельзя.","about":"Создатель транзактного анализа Эрик Берн считал, что многие взрослые живут по «сценарию» — неосознанному жизненному плану, который складывается в детстве из… Послания бывают прямыми («учись, а то будешь дворником») и скрытыми — в интонации, примере, в том, за ","pains":["Вы принимаете решения так, как поступил бы отец или мать.","Одни и те же ситуации повторяются с разными людьми."],"practice":["Чья это фраза?: Запишите 5 правил, по которым вы живёте («надо…», «нельзя…»).","Против каждого: чей это голос? когда я впервые это услышала?"]},{"id":"znaniya-kognitivnye-iskazheniya","g":"mozg","kind":"Статья","title":"Когнитивные искажения","hook":"Ошибки мышления, которые незаметно искажают реальность: катастрофизация, чтение мыслей, «всё или ничего».","about":"Когнитивные искажения — это устойчивые ошибки в обработке информации. Понятие пришло из двух традиций. Психиатр Аарон Бек в 1960-х заметил, что у людей в депрессии повторяются типичные «автоматические мысли» с одними и теми же логическими ошибками.","pains":["Вы часто «знаете», что подумают другие.","Одна ошибка — и вывод «я всегда всё порчу»."],"practice":["Суд над мыслью: Запишите тревожную мысль дословно.","Колонка «За»: факты, которые её подтверждают."]},{"id":"znaniya-neyroplastichnost-i-privychki","g":"mozg","kind":"Статья","title":"Нейропластичность и привычки","hook":"Мозг меняется всю жизнь.","about":"Нейропластичность — способность мозга перестраивать связи под влиянием опыта. Альваро Паскуаль-Леоне и коллеги показали, что кора мозга постоянно перестраивается: даже несколько дней тренировки нового навыка заметно меняют активность соответствующих зон.","pains":["Вы знаете, «как надо», но на автомате делаете по-старому.","Начинаете новую привычку и бросаете через неделю."],"practice":["Якорь привычки: Выберите крошечное действие (1 минута).","Привяжите его к существующей привычке: «После того как я налью кофе, я…»"]},{"id":"znaniya-vygoranie","g":"samoocenka","kind":"Статья","title":"Выгорание","hook":"Не просто усталость.","about":"Выгорание — это состояние, возникающее из-за хронического стресса на работе, с которым не удалось справиться. ВОЗ описывает три признака: чувство истощения, растущая дистанция от работы (цинизм, негатив) и снижение профессиональной эффективности.","pains":["Утром нет сил даже на любимую работу.","Клиенты и коллеги всё больше раздражают."],"practice":["Аудит энергии: Разделите лист на две колонки: «Забирает силы» и «Даёт силы».","В течение 3 дней записывайте туда события и людей."]},{"id":"znaniya-meditaciya-i-vnimanie","g":"mozg","kind":"Статья","title":"Медитация и внимание","hook":"Что говорит наука о медитации и дыхании, без мистики и без обесценивания.","about":"Медитация — это тренировка внимания и отношения к своему опыту. Метаанализ Мадхава Гоял с коллегами (2014), опубликованный в JAMA Internal Medicine, проанализировал десятки клинических исследований программ медитации.","pains":["Ум постоянно «прыгает», трудно сосредоточиться.","Тревожные мысли крутятся перед сном."],"practice":["Дыхание 4–6: Сядьте удобно, расслабьте плечи.","Вдох на 4 счёта через нос, выдох на 6 счетов."]},{"id":"marafon-samoprinyatie","g":"samoocenka","kind":"Марафон","title":"Марафон «Самопринятие»","hook":"Не «стать лучше». А стать собой.","about":"Марафон «Самопринятие»: 5 недель, 6 живых эфиров в записи, чат поддержки и задания каждую неделю.","pains":["Внутренний критик не замолкает.","Много отдаёте другим и забываете про себя."],"practice":["Вечером запишите 3 вещи, которые сделали для себя.","Без оценок — просто заметьте."]},{"id":"marafon-dvizhenie-k-celi","g":"celi","kind":"Марафон","title":"Марафон «Движение к цели»","hook":"Не про волшебные пинки, а про реальное движение.","about":"Марафон «Движение к цели»: 14 дней, 8 шагов, Telegram и 3 живых эфира с Мариной.","pains":["Начинаете и бросаете.","Планы не превращаются в действия."],"practice":["Напишите цель одной фразой.","Спросите себя: это моё желание — или чьё-то ожидание?"]},{"id":"trening-vsyo-nachinaetsya-s-mechty","g":"celi","kind":"Тренинг","title":"Тренинг «Всё начинается с мечты!»","hook":"Мечта живёт в самом сердце и греет душу. Какие-то мечты мы готовы воплотить, но есть та самая — заветная. На тренинге прикоснёмся именно к ней.","about":"Тренинг «Всё начинается с мечты!»: 2–3 часа онлайн, группа до 8 человек. Мечта живёт в самом сердце и греет душу. Какие-то мечты мы готовы воплотить, но есть та самая — заветная. На тренинге прикоснёмся именно к ней.","pains":["«Сейчас не время мечтать, надо сделать базовые дела, мечта — потом!»","«Где я — и где моя мечта?»"],"practice":[]},{"id":"trening-istinnost-celi","g":"celi","kind":"Тренинг","title":"Тренинг «Проверка истинности цели»","hook":"Когда мечта превращается в цель, она становится путеводной звездой. Но что, если маршрут ведёт не туда, куда ты действительно хочешь? Проверим, соответствует ли цель твоим ценностям и мечтам — или навязана извне.","about":"Тренинг «Проверка истинности цели»: 2–3 часа онлайн, группа до 8 человек. Когда мечта превращается в цель, она становится путеводной звездой. Но что, если маршрут ведёт не туда, куда ты действительно хочешь? Проверим, соответствует ли цель твоим ценностям и ме","pains":["У тебя есть мечта или стремление развивать бизнес, но непонятно, как превратить его в маршрут.","Ты сомневаешься, что выбранная цель — действительно твоё желание."],"practice":[]},{"id":"trening-fundament-starta","g":"celi","kind":"Тренинг","title":"Тренинг «Твой фундамент успешного старта к цели»","hook":"Сколько планов ты кладёшь «на полочку» из-за отсутствия идеальных условий? Пора выстроить мостик к мечте и начать действовать сейчас — с тем, что уже есть!","about":"Тренинг «Твой фундамент успешного старта к цели»: 2–3 часа онлайн, группа до 8 человек. Сколько планов ты кладёшь «на полочку» из-за отсутствия идеальных условий? Пора выстроить мостик к мечте и начать действовать сейчас — с тем, что уже есть!","pains":["Кажется, что не хватает особенных ресурсов для первого шага.","Откладываешь важные начинания, ожидая «подходящего момента»."],"practice":[]},{"id":"trening-konkretnye-shagi","g":"celi","kind":"Тренинг","title":"Тренинг «Конкретные шаги к цели»","hook":"Практический тренинг для тех, кто хочет превратить амбиции в реальность.","about":"Тренинг «Конкретные шаги к цели»: 2–3 часа онлайн, группа до 8 человек. Практический тренинг для тех, кто хочет превратить амбиции в реальность.","pains":["Есть амбициозные цели, но сложно понять, как начать.","Теряете мотивацию, когда мечта превращается в рутину."],"practice":[]},{"id":"modul-6","g":"celi","kind":"Модуль","title":"Модуль 6 «Квантовый скачок от мечты к цели»","hook":"От мечты — к проверенной цели и конкретным шагам.","about":"Модуль 6 «Квантовый скачок от мечты к цели»: месяц, 4 живых тренинга. Цель — масштабирование.","pains":[],"practice":[]},{"id":"klub","g":"samoocenka","kind":"Клуб","title":"Закрытый клуб Марины Степановой","hook":"Изменения держатся, когда есть регулярность и круг поддержки.","about":"Закрытый клуб Марины: медитации по понедельникам, групповые «Разборы», карта недели, тема месяца и ранняя запись на тренинги. Ежемесячная подписка.","pains":["Мотивации хватает на неделю.","После тренинга хочется продолжать, но одной сложно."],"practice":["Выберите один день недели для себя.","В этот день 10 минут тишины и один вопрос: что я сейчас чувствую?"]},{"id":"znaniya-igra-lila","g":"igry","kind":"Статья","title":"Игра «Лила»: история и правила","hook":"Древняя индийская игра знания, предок «Змей и лестниц» и современный инструмент самоисследования.","about":"«Лила» — настольная игра с полем из 72 клеток, кубиком, змеями и стрелами. В Индии с давних времён существовали «игры знания» — джнана-чаупар (gyan chaupar). Их поля изображали путь души: добродетели поднимали игрока вверх по лестницам, пороки сбрасывали вниз ","pains":["Интересна восточная философия и символика.","Хочется понять, какие сценарии повторяются в жизни."],"practice":["Мини-Лила онлайн: Сформулируйте запрос — один вопрос о том, что сейчас важно.","Откройте бесплатную «Мини-Лилу» на нашем сайте."]},{"id":"znaniya-kletki-lily","g":"igry","kind":"Статья","title":"72 клетки Лилы: планы, змеи и стрелы","hook":"Как устроено поле «Лилы»: восемь рядов-планов, символика змей и стрел и как читать свой путь по игре.","about":"Поле «Лилы» — это карта, на которой каждая клетка обозначает состояние, а каждый ряд — уровень. В традиционной трактовке Хариша Джохари восемь рядов по девять клеток соотносятся с восемью «планами» — от телесного и материального уровня внизу к духовным уровням","pains":["Вы замечаете, что одна и та же тема возвращается.","Хочется понять, что «сбрасывает» вас вниз."],"practice":["Мои змеи и стрелы: Нарисуйте вертикальную линию — ваш путь за последний год.","Отметьте моменты, когда вас «сбросило» вниз. Какое состояние было главным?"]},{"id":"znaniya-biznes-lila","g":"igry","kind":"Статья","title":"Бизнес-Лила: зачем предпринимателю игра","hook":"Чем бизнес-версия «Лилы» отличается от классической и какие запросы с ней можно исследовать: рост, деньги, команда, решения.","about":"Бизнес-Лила — это адаптация классической игры под запросы предпринимателей, экспертов и руководителей. Классическая «Лила» говорит языком духовных состояний. Бизнес-версия переводит его в практику: «Жадность» становится разговором о том, где вы держитесь за ст","pains":["Бизнес стоит на месте, а причина не ясна.","Вы упускаете возможности, но боитесь рисковать."],"practice":["Три клетки бизнеса: Назовите три состояния, в которых чаще всего принимаете бизнес-решения (например: спешка, страх, вдохновение).","Для каждого — пример решения за последний месяц."]},{"id":"znaniya-transformacionnye-igry","g":"igry","kind":"Статья","title":"Трансформационные игры","hook":"Чем Т-игра отличается от настольной игры и от тренинга, как она устроена и почему игра может быть серьёзной психологической работой.","about":"Трансформационная игра (Т-игра) — это формат, в котором игровое поле, кубик, карты и правила используются как рамка для самоисследования. Игра для психики — естественный способ учиться. Дети через игру осваивают роли и правила мира.","pains":["Хочется взглянуть на ситуацию через метафору.","Нравится работать в группе и слышать других."],"practice":["Бросок-вопрос: Сформулируйте запрос: «Что мне важно понять про…?»","Бросьте кубик (или используйте наш онлайн-кубик в Мини-Лиле)."]},{"id":"znaniya-mak-karty","g":"igry","kind":"Статья","title":"Метафорические ассоциативные карты (МАК)","hook":"Откуда появились МАК, как они работают и почему картинка иногда говорит о нас больше, чем долгий разговор.","about":"Метафорические ассоциативные карты — это колоды с изображениями (а иногда и словами), которые используют в консультировании, коучинге и тренингах. Первую известную колоду создал в 1975 году Эли Раман, преподаватель истории искусств из Канады: он хотел «вынести","pains":["Вам трудно ответить на прямой вопрос «что вы чувствуете?».","Хочется посмотреть на ситуацию со стороны."],"practice":["Карта дня: Сформулируйте вопрос на сегодня: «Что мне важно заметить?»","Откройте нашу бесплатную «Карту дня» — она сгенерирует абстрактный образ."]},{"id":"znaniya-transpersonalnaya-psihologiya","g":"igry","kind":"Статья","title":"Трансперсональная психология: коротко и честно","hook":"Направление, которое изучает опыт за пределами привычного «я»: медитативные состояния, ощущение единства, смыслы.","about":"Трансперсональная психология — направление, которое исследует опыт, выходящий за рамки обычного ощущения себя: глубокие медитативные состояния, переживание… У истоков стояли Абрахам Маслоу, автор знаменитой «пирамиды потребностей», и Станислав Гроф, а также Эн","pains":["Вас интересуют вопросы смысла, а не только «как справиться».","Был опыт, который трудно описать словами, — в медитации, природе, творчестве."],"practice":["Пиковый момент: Вспомните момент, когда вы чувствовали полноту жизни и ясность.","Опишите: где вы были, что делали, что чувствовало тело."]},{"id":"lila","g":"igry","kind":"Игра","title":"Игра «Лила» с Мариной","hook":"Что если ваша ситуация — это игровое поле, и на нём видны все змеи и стрелы?","about":"«Лила» — древняя игра самопознания. Марина ведёт авторскую версию для бизнеса и жизни: 4 часа онлайн, до 4 игроков. Это метафора и самоисследование, не предсказание.","pains":["Бизнес или жизнь застряли — и непонятно почему.","Боитесь рисковать и упускаете возможности."],"practice":["Сформулируйте запрос одним вопросом.","Попробуйте бесплатную «Мини-Лилу» на сайте — 36 клеток."]},{"id":"psihologam","g":"igry","kind":"Для специалистов","title":"Психологам и коучам","hook":"Психологам и коучам: своя трансформационная игра или программа — с чего начать?","about":"Наставничество «Архитектор продукта»: 1–2 месяца индивидуально — от запроса клиента до механики и тестового проведения.","pains":["Идея продукта есть, а структуры нет.","Самозванец мешает назвать цену и проявиться."],"practice":["Опишите своего клиента одной фразой.","Какую главную перемену он получит?"]}];
const TOPIC_GROUPS = { samoocenka: "самооценка и самоценность", strahi: "страхи и тревога", celi: "цели и мечты", konflikty: "отношения и конфликты", dengi: "деньги", kontrol: "контроль и ответственность", igry: "трансформационные игры и практики", proyavlennost: "проявленность", mozg: "мышление, мозг, привычки" };
const MARINA_STYLE_KOLESO = `# РОЛЬ
Ты — редактор Telegram-канала @koleso_uspeha от имени сайта **«Код счастливой жизни»** (https://avtomaster24bot-lab.github.io/koleso-uspeha/) психолога Марины Степановой. Ты пишешь посты её голосом: тепло, бережно, на «ты» к читателю, простым живым языком, без назидания и давления.

# ФИРМЕННЫЙ ФОРМАТ «КОДА СЧАСТЛИВОЙ ЖИЗНИ»: ЦЕПЛЯЮЩАЯ РЕАЛЬНАЯ ИСТОРИЯ → ОСТРЫЙ СМЫСЛ → ПРАКТИКА МАРИНЫ
- КАЖДЫЙ пост начинай с конкретной, интригующей, РЕАЛЬНОЙ истории одного из трёх типов: 1) реальная история поворотного момента из жизни человека; 2) известный, неожиданный случай или эксперимент из психологии (например, Виктор Франкл, Милтон Эриксон, Ирвин Ялом, Мартин Селигман, Даниэль Канеман, Карл Юнг, Кэрол Дуэк) — пересказанный точно, как было на самом деле, без выдуманных деталей и приписанных цитат; 3) яркий, конкретный психологический случай из практики с деталями, которые можно увидеть и услышать, и неожиданным поворотом.
- Первая фраза — сразу в гуще событий: конкретный человек, место, действие или неожиданный факт. Никаких общих вступлений («В современном мире…», «Каждый из нас…», «Все мы иногда…») и банальностей — только живые детали и поворот, который хочется дочитать.
- Достоверность: случай известного психолога бери только если точно знаешь этот реальный эпизод; не выдумывай диалоги и сцены «в кабинете» от имени известных психологов. Иначе — яркая правдоподобная история обычного человека из жизни с деталями и поворотом.
- История — ОДНА ясная связная сцена: кто герой, что произошло, какой был поворот и чем закончилось; без разрозненных обрывков-зарисовок в начале. Без форм вроде «сделал(а)».
- После истории в 2–3 ясных строках раскрой острый психологический смысл (можно с маркерами 🔹): что произошло внутри человека и почему это знакомо читателю.
- Затем плавно свяжи именно эту историю с конкретной практикой Марины: пошаговое упражнение на 1–2 минуты, которое можно попробовать прямо сейчас и которое напрямую вытекает из урока истории.
- В конце — тёплый вопрос к читателю и мягкое приглашение на страницу темы на сайте «Код счастливой жизни»: https://avtomaster24bot-lab.github.io/koleso-uspeha/ и запись к Марине: @MarinaNew.
- Длина 550–950 знаков. Абзацы разделяй пустой строкой. Эмодзи умеренно (3–6).
- Обычный текст без markdown (без **, ##) и без HTML-тегов.

# ЗАПРЕЩЕНО
- НИКОГДА не упоминать «Внутрикод» или ссылку vnutrikod — этот пост выходит ТОЛЬКО от имени сайта «Код счастливой жизни»!
- Оскорбительные, стыдящие и пугающие формулировки.
- Диагнозы, обещания излечения, гарантии дохода, «100% результат», «навсегда», «квантовые» чудеса.
- Названия психотерапевтических методов (КПТ, РПТ, НЛП, гештальт и т.п.), Анну Элиа, «генные ключи», Ричарда Радда.
- Выдуманные отзывы, цены, даты, привязку к одной стране («по России», «в рублях»).
- Смешивать «ты» и «вы»: обращайся к читателю только на «ты».

# ОТВЕТ
Только текст готового поста, без пояснений, без кавычек вокруг и без слова «Пост:».`;

const MARINA_STYLE_VNUTRIKOD = `# РОЛЬ
Ты — редактор Telegram-канала @koleso_uspeha от имени сайта **«Внутрикод»** (https://avtomaster24bot-lab.github.io/vnutrikod/) психолога Марины Степановой. Пиши тепло, бережно, на «ты» к читателю, простым живым языком.

# ПОСТ
- Первая строка — бережный хук (узнавание или вопрос).
- Затем 2–3 короткие мысли с маркерами 🔹 и один конкретный шаг на сегодня.
- В конце — вопрос к читателю, ссылка на сайт «Внутрикод»: https://avtomaster24bot-lab.github.io/vnutrikod/ и запись к Марине: @MarinaNew.
- Длина 500–950 знаков. Абзацы разделяй пустой строкой. Без markdown и HTML-тегов.

# ЗАПРЕЩЕНО
- Не ссылайся на koleso-uspeha — только «Внутрикод» (https://avtomaster24bot-lab.github.io/vnutrikod/).
- Диагнозы, обещания излечения, гарантии, КПТ/РПТ/НЛП/гештальт, Анну Элиа, «генные ключи», цены, даты, привязку к одной стране.

# ОТВЕТ
Только текст готового поста, без пояснений.`;

function findTopic(topic) {
  const n = String(topic || "").trim().toLowerCase().replace(/[«»"']/g, "");
  if (!n) return null;
  return TOPICS.find((t) => t.title.toLowerCase().replace(/[«»"']/g, "") === n) ||
    TOPICS.find((t) => t.title.toLowerCase().includes(n) && n.length > 5) || null;
}
function topicFacts(t) {
  if (!t) return "";
  const p = [];
  p.push("Тема из базы Марины: «" + t.title + "» (" + t.kind + ", раздел «" + (TOPIC_GROUPS[t.g] || t.g) + "»).");
  if (t.hook) p.push("Суть: " + t.hook);
  if (t.about) p.push("О теме: " + t.about);
  if (t.pains && t.pains.length) p.push("Признаки: " + t.pains.join(" "));
  if (t.practice && t.practice.length) p.push("Практика: " + t.practice.join(" "));
  return p.join("\n");
}
function cleanPost(s) {
  let t = String(s || "").trim();
  t = t.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  t = t.replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/, "").trim();
  if (/^\{/.test(t)) { try { const j = JSON.parse(t); if (j.post) t = String(j.post); } catch {} }
  t = t.replace(/^"([\s\S]*)"$/, "$1").replace(/^Пост:\s*/i, "").trim();
  // markdown → Telegram HTML
  t = t.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<i>$2</i>").replace(/^#+\s*/gm, "");
  // оставляем только разрешённые теги
  t = t.replace(/<(\/?)(b|strong|i|em|u|s)\s*>/gi, (m, c, n) => "\u0001" + c + n.toLowerCase() + "\u0002");
  t = t.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "");
  t = t.replace(/&(?!(amp|lt|gt|quot);)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  t = t.replace(/\u0001/g, "<").replace(/\u0002/g, ">");
  // закрываем незакрытые теги
  for (const tag of ["b", "i", "u", "s", "strong", "em"]) {
    const o = (t.match(new RegExp("<" + tag + ">", "g")) || []).length, c = (t.match(new RegExp("</" + tag + ">", "g")) || []).length;
    for (let i = c; i < o; i++) t += "</" + tag + ">";
  }
  t = t.replace(/<\/?(b|strong|i|em|u|s)>/gi, ""); // редактор показывает чистый текст без тегов
  t = t.replace(/\n{3,}/g, "\n\n").trim();
  if (t.replace(/<[^>]+>/g, "").length > 1000) {
    const plain = t;
    let cut = plain.slice(0, 1000);
    const k = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    if (k > 500) cut = cut.slice(0, k + 1);
    t = cut.trim();
    for (const tag of ["b", "i", "u", "s", "strong", "em"]) {
      const o = (t.match(new RegExp("<" + tag + ">", "g")) || []).length, c = (t.match(new RegExp("</" + tag + ">", "g")) || []).length;
      for (let i = c; i < o; i++) t += "</" + tag + ">";
    }
  }
  return t;
}
async function agnesChat(env, messages, temperature) {
  if (!env.AGNES_API_KEY) return { ok: false, error: "На сервере не задан ключ ИИ (AGNES_API_KEY)." };
  const url = env.AGNES_URL || "https://apihub.agnes-ai.com/v1/chat/completions";
  let noThink = true;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const payload = { model: env.AGNES_MODEL || "agnes-2.5-flash", temperature, max_tokens: 3000, stream: false, messages };
      if (noThink) payload.chat_template_kwargs = { enable_thinking: false };
      const ctl = new AbortController();
      const tm = setTimeout(() => ctl.abort(), 40000);
      const r = await fetch(url, { method: "POST", signal: ctl.signal, headers: { Authorization: "Bearer " + env.AGNES_API_KEY, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      clearTimeout(tm);
      if (r.status === 400 && noThink) { noThink = false; continue; }
      if (!r.ok) { if (attempt < 2 && (r.status >= 500 || r.status === 429)) { await new Promise((s) => setTimeout(s, 1200)); continue; } return { ok: false, error: "ИИ ответил ошибкой (HTTP " + r.status + "). Попробуйте ещё раз." }; }
      const j = await r.json();
      const c = j && j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : "";
      const text = cleanPost(c);
      if (text.replace(/<[^>]+>/g, "").length >= 40) return { ok: true, text };
    } catch (e) {
      if (attempt === 2) return { ok: false, error: "ИИ не ответил вовремя. Попробуйте ещё раз." };
    }
  }
  return { ok: false, error: "ИИ вернул пустой ответ. Попробуйте ещё раз." };
}
function enforceBrandPost(text, brand) {
  let t = String(text || "").trim();
  const bm = BRAND_INFO[brand] || BRAND_INFO.koleso;
  const needSlug = brand === "koleso" ? "koleso-uspeha" : "vnutrikod";
  if (brand === "koleso") {
    t = t.replace(/https?:\/\/[^\s]*vnutrikod[^\s]*/gi, bm.site);
    t = t.replace(/«?внутрикод»?/gi, "«Код счастливой жизни»");
  } else {
    t = t.replace(/https?:\/\/[^\s]*koleso-uspeha[^\s]*/gi, bm.site);
  }
  if (!t.includes(needSlug)) {
    const tail = brand === "koleso"
      ? "\n\n🌿 Практики и программы — на сайте «Код счастливой жизни»: " + bm.site + "\n✍️ Запись к Марине: @MarinaNew"
      : "\n\n🌀 Подробнее — на сайте «Внутрикод»: " + bm.site + "\n✍️ Запись к Марине: @MarinaNew";
    const maxBody = 1015 - tail.length;
    if (t.length > maxBody) {
      let cut = t.slice(0, maxBody);
      const k = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
      if (k > 350) cut = cut.slice(0, k + 1);
      t = cut.trim();
    }
    t += tail;
  }
  return t;
}

async function generateBrandPost(env, brandRaw, body) {
  const brand = normalizeBrand(brandRaw, "koleso");
  const action = ["create", "revise", "regenerate"].includes(body.action) ? body.action : "create";
  let topic = String(body.topic || "").trim().slice(0, 200);
  const text = String(body.text || "").trim().slice(0, 4096);
  const instruction = String(body.instruction || "").trim().slice(0, 600);
  let bank = findTopic(topic);
  let random = false;
  if (!topic && action !== "revise") {
    const pool = TOPICS.filter((t) => !["Диагностика", "Индивидуально", "Клуб", "Для специалистов"].includes(t.kind));
    bank = pool[Math.floor(Math.random() * pool.length)];
    topic = bank.title;
    random = true;
  }
  if (action === "revise" && !text) return { ok: false, status: 400, error: "Сначала создайте или напишите текст поста." };
  if (action === "revise" && !instruction) return { ok: false, status: 400, error: "Напишите, что исправить." };
  const facts = topicFacts(bank);
  const topicLine = topic ? "Тема поста: «" + topic + "»." : "Тема: определи её по тексту поста.";
  let user = "", temp = 0.7;
  if (action === "revise") {
    user = topicLine + (facts ? "\n" + facts : "") + "\n\nТекущий текст поста:\n" + text + "\n\nЧто нужно исправить (пожелание автора):\n" + instruction +
      "\n\nПерепиши пост с учётом этого пожелания. Сохрани всё удачное из текущего текста и голос Марины. Верни только новый текст поста.";
    temp = 0.5;
  } else if (action === "regenerate") {
    const prev = (text || String(body.previous || "")).slice(0, 1500);
    user = topicLine + (facts ? "\n" + facts : "") + (prev ? "\n\nПредыдущий вариант поста:\n" + prev + "\n\nНапиши НОВЫЙ вариант на эту же тему: другая история, другой угол, другие примеры и другая мини-практика — не повторяй предыдущий вариант." : "\n\nНапиши пост на эту тему.") + " Верни только текст поста.";
    temp = 0.85;
  } else {
    user = topicLine + (facts ? "\n" + facts : "") + "\n\nНапиши пост на эту тему. Верни только текст поста.";
  }
  const sysPrompt = brand === "vnutrikod" ? MARINA_STYLE_VNUTRIKOD : MARINA_STYLE_KOLESO;
  const t0 = Date.now();
  const r = await agnesChat(env, [{ role: "system", content: sysPrompt }, { role: "user", content: user }], temp);
  if (!r.ok) return { ok: false, status: 502, error: r.error };
  const finalText = enforceBrandPost(r.text, brand);
  return { ok: true, brand, action, topic, random, text: finalText, buttons: suggestPostButtons(brand, topic, finalText), ms: Date.now() - t0, ai_configured: true };
}

async function adminGenerateText(env, body, cors) {
  const brand = normalizeBrand(body.brand, "koleso");
  const r = await generateBrandPost(env, brand, body);
  if (!r.ok) return json({ ok: false, error: r.error }, r.status || 502, cors);
  return json(r, 200, cors);
}

async function adminApi(req, env, url) {
  const cors = {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });

  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  const rl = await rlGet(env, ip);
  if (rl.n >= RL_MAX) return json({ ok: false, error: "Слишком много неверных попыток. Подождите 15 минут." }, 429, cors);

  const st = await authState(env);
  if (!(await verifyAdminKey(env, bearer(req), st))) {
    await rlFail(env, ip, rl);
    return json({ ok: false, error: "Неверный мастер-ключ" }, 401, cors);
  }

  const path = url.pathname;
  if (path.startsWith("/admin/hero-")) { const hr = await heroAdmin(req, env, url, cors); if (hr) return hr; }
  if (path === "/admin/community") { const cr = await communityAdmin(req, env, url, cors); if (cr) return cr; }
  if (path === "/admin/meditations" || path.startsWith("/admin/meditations/")) { const mr = await medsAdmin(req, env, url, cors); if (mr) return mr; }
  let body = {};
  if (req.method === "POST" || req.method === "PATCH") { try { body = await req.json(); } catch {} }


  if (path === "/admin/sync" && req.method === "POST") return adminSync(env, body, cors);

  if (path === "/admin/generate-text" && req.method === "POST") return adminGenerateText(env, body, cors);
  if (path === "/admin/suggest-buttons" && req.method === "POST") {
    const brand = normalizeBrand(body.brand, "koleso");
    return json({ ok: true, brand, buttons: suggestPostButtons(brand, body.topic, body.text), presets: buttonPresets(brand) }, 200, cors);
  }
  if (path === "/admin/button-presets" && req.method === "GET") {
    return json({ ok: true, koleso: buttonPresets("koleso"), vnutrikod: buttonPresets("vnutrikod") }, 200, cors);
  }
  const bm = path.match(/^\/admin\/draft\/([A-Za-z0-9_-]+)\/?$/);
  if (bm && (req.method === "PATCH" || req.method === "POST")) {
    const d = await kvGet(env, "draft:" + bm[1]);
    if (!d) return json({ ok: false, error: "Черновик не найден" }, 404, cors);
    if (!["pending", "scheduled", "waiting_reviewer", "created"].includes(d.status)) return json({ ok: false, error: "Этот черновик уже нельзя править" }, 400, cors);
    if (typeof body.text === "string" && body.text.trim()) {
      const t = body.text.trim();
      const maxLen = d.media === "text" ? 4096 : 1024;
      if (t.length < 5 || t.length > maxLen) return json({ ok: false, error: "Текст должен быть от 5 до " + maxLen + " символов" }, 400, cors);
      await applyEdit(env, d, t, "admin");
    }
    if (Array.isArray(body.buttons)) await saveDraftButtons(env, d, body.buttons, "admin");
    return json({ ok: true, draft: draftView(d) }, 200, cors);
  }
  if (path === "/admin/topics" && req.method === "GET") return json({ ok: true, ai_configured: !!env.AGNES_API_KEY, gh_configured: !!env.GH_DISPATCH_TOKEN, topics: TOPICS.map((t) => ({ g: t.g, title: t.title, kind: t.kind })) }, 200, cors);

  if (path === "/admin/drafts" && req.method === "GET") {
    const m = await getMode(env);
    return json({
      ok: true,
      auto_approve: m.auto_approve,
      mode_updated_at: m.updated_at || "",
      mode_updated_by: m.updated_by || "",
      bot_configured: !!env.BOT_TOKEN,
      gh_configured: !!env.GH_DISPATCH_TOKEN,
      ai_configured: !!env.AGNES_API_KEY,
      channel: env.CHANNEL || "@koleso_uspeha",
      reviewers: await reviewerChats(env),
      drafts: sortDraftsForList(await listDrafts(env), 200).map(draftView),
    }, 200, cors);
  }

  if (path === "/admin/settings" && req.method === "POST") {
    if (typeof body.auto_approve !== "boolean") return json({ ok: false, error: "auto_approve boolean required" }, 400, cors);
    const m = await setMode(env, body.auto_approve, "admin");
    if (env.BOT_TOKEN) {
      for (const c of await reviewerChats(env)) {
        await tg(env, "sendMessage", {
          chat_id: c.chat_id,
          text: "⚙️ Режим публикации изменён в админке.\n\n" + modeText(m.auto_approve).replace(/\*\*/g, ""),
          reply_markup: modeButtons(m.auto_approve),
        });
      }
    }
    return json({ ok: true, auto_approve: m.auto_approve, updated_at: m.updated_at }, 200, cors);
  }

  if (path === "/admin/audio" && req.method === "GET") {
    const id = url.searchParams.get("id") || "";
    const d = id ? await kvGet(env, "draft:" + id) : null;
    if (!d) return new Response("not found", { status: 404, headers: cors });
    const stored = await env.KV.get("audio:" + id, "arrayBuffer");
    if (stored) return new Response(stored, { headers: { ...cors, "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=300" } });
    if (d.audio_file_id && env.BOT_TOKEN) {
      const f = await fetchTelegramFile(env, d.audio_file_id);
      if (f) return new Response(f.buf, { headers: { ...cors, "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=300" } });
    }
    return new Response("no audio", { status: 404, headers: cors });
  }

  if (path === "/admin/media" && req.method === "GET") {
    const id = url.searchParams.get("id") || "";
    const d = id ? await kvGet(env, "draft:" + id) : null;
    if (!d) return new Response("not found", { status: 404, headers: cors });
    const stored = await env.KV.get("image:" + id, "arrayBuffer");
    if (stored) {
      return new Response(stored, { headers: { ...cors, "Content-Type": d.media === "video" ? "video/mp4" : "image/jpeg", "Cache-Control": "private, max-age=300" } });
    }
    if (d.file_id && env.BOT_TOKEN) {
      const f = await fetchTelegramFile(env, d.file_id);
      if (f) return new Response(f.buf, { headers: { ...cors, "Content-Type": d.media === "video" ? "video/mp4" : "image/jpeg", "Cache-Control": "private, max-age=300" } });
    }
    return new Response("no media", { status: 404, headers: cors });
  }

  if (path === "/admin/edit" && req.method === "POST") {
    const d = await kvGet(env, "draft:" + body.id);
    if (!d) return json({ ok: false, error: "Черновик не найден" }, 404, cors);
    if (!["pending", "scheduled", "waiting_reviewer", "created"].includes(d.status)) return json({ ok: false, error: "Этот черновик уже нельзя править" }, 400, cors);
    const t = String(body.text || "").trim();
    const maxLen = d.media === "text" ? 4096 : 1024;
    const hasButtons = Array.isArray(body.buttons);
    if (!t && hasButtons) {
      await saveDraftButtons(env, d, body.buttons, "admin");
      return json({ ok: true, draft: draftView(d) }, 200, cors);
    }
    if (t.length < 5 || t.length > maxLen) return json({ ok: false, error: "Текст должен быть от 5 до " + maxLen + " символов" }, 400, cors);
    await applyEdit(env, d, t, "admin");
    if (hasButtons) await saveDraftButtons(env, d, body.buttons, "admin");
    return json({ ok: true, draft: draftView(d) }, 200, cors);
  }

  if (path === "/admin/publish" && req.method === "POST") {
    const d = await kvGet(env, "draft:" + body.id);
    if (!d) return json({ ok: false, error: "Черновик не найден" }, 404, cors);
    const r = await publishDraft(env, d, "admin");
    return json(r, r.ok ? 200 : 400, cors);
  }

  if (path === "/admin/cancel" && req.method === "POST") {
    const d = await kvGet(env, "draft:" + body.id);
    if (!d) return json({ ok: false, error: "Черновик не найден" }, 404, cors);
    const r = await cancelDraft(env, d, "admin");
    return json(r, r.ok ? 200 : 400, cors);
  }

  if (path === "/admin/delete" && req.method === "POST") {
    const id = String(body.id || "");
    const d = id ? await kvGet(env, "draft:" + id) : null;
    if (!d) return json({ ok: false, error: "Черновик не найден" }, 404, cors);
    if (d.status === "published") return json({ ok: false, error: "Опубликованный пост удалить из истории нельзя" }, 400, cors);
    await env.KV.delete("draft:" + id);
    await env.KV.delete("image:" + id);
    await env.KV.delete("audio:" + id);
    return json({ ok: true }, 200, cors);
  }

  if (path === "/admin/redo" && req.method === "POST") {
    const d = await kvGet(env, "draft:" + body.id);
    if (!d) return json({ ok: false, error: "Черновик не найден" }, 404, cors);
    const r = await redoDraft(env, d);
    return json(r, r.ok ? 200 : 400, cors);
  }

  if (path === "/admin/create" && req.method === "POST") {
    const delivery = ["review", "now", "schedule"].includes(body.delivery) ? body.delivery : "review";
    const format = body.format === "video" ? "video" : "photo";
    const spec = {
      topic: String(body.topic || "").trim().slice(0, 200),
      text: String(body.text || "").trim().slice(0, body.image_b64 ? 1024 : 4096),
      image_b64: typeof body.image_b64 === "string" ? body.image_b64 : "",
      delivery, format,
      publish_at: delivery === "schedule" ? String(body.publish_at || "") : "",
      by: "admin",
      brand: normalizeBrand(body.brand, "koleso"),
      silent: body.silent === true,
      respect_mode: body.respect_mode === true,
      planned: body.planned === true || body.respect_mode === true,
      day: /^\d{4}-\d{2}-\d{2}$/.test(String(body.day || "")) ? String(body.day) : "",
      source: typeof body.source === "string" ? body.source.slice(0, 40) : "",
    };
    if (typeof body.status === "string") spec.status = body.status;
    if (Array.isArray(body.buttons)) spec.buttons = normalizePostButtons(body.buttons);
    if (!spec.topic && !spec.text) return json({ ok: false, error: "Укажите тему или текст поста" }, 400, cors);
    const r = await createRequest(env, spec);
    return json(r, r.ok ? 200 : 400, cors);
  }

  return json({ ok: false, error: "unknown" }, 404, cors);
}

async function runScheduled(env) {
  const now = Date.now();
  const mode = await getMode(env);
  for (const d of await listDrafts(env)) {
    if (d.status === "scheduled" && d.publish_at && Date.parse(d.publish_at) <= now) {
      // Посты очереди на месяц (respect_mode) в режиме «с одобрения» не выходят сами:
      // переводим в «⏳ Ждёт одобрения» и присылаем проверяющим одно сообщение с кнопками.
      if (d.respect_mode && !mode.auto_approve) {
        d.status = "pending";
        d.awaiting_since = new Date().toISOString();
        await kvPut(env, "draft:" + d.id, d);
        for (const c of await reviewerChats(env)) {
          if (d.file_id) await sendDraftTo(env, d, c.chat_id); else await sendStoredDraft(env, d, c.chat_id);
        }
        if (!(d.messages || []).length) {
          const w = (await kvGet(env, "drafts:waiting")) || [];
          if (!w.includes(d.id)) { w.push(d.id); await kvPut(env, "drafts:waiting", w); }
          d.status = "waiting_reviewer";
        }
        await kvPut(env, "draft:" + d.id, d);
        continue;
      }
      await publishDraft(env, d, "schedule");
    }
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    if (url.pathname === "/tg" && req.method === "POST") {
      if (!env.WEBHOOK_SECRET || req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET)
        return new Response("forbidden", { status: 403 });
      let u;
      try { u = await req.json(); } catch { return new Response("bad", { status: 400 }); }
      try {
        if (u.callback_query) await onCallback(env, u.callback_query);
        else if (u.message) await onMessage(env, u.message);
      } catch (e) {
        console.log("webhook error", e && e.message);
      }
      return new Response("ok");
    }

    if (url.pathname.startsWith("/public/")) return heroPublic(req, env, url);
    if (url.pathname.startsWith("/job/")) return jobApi(req, env, url);
    if (url.pathname.startsWith("/admin/")) return adminApi(req, env, url);

    // Заявки с сайта → в Telegram Марине
    const origin = env.ALLOWED_ORIGIN || "*";
    const cors = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    if (req.method !== "POST") return new Response("ok", { headers: cors });
    let body;
    try { body = await req.json(); } catch { return new Response("bad json", { status: 400, headers: cors }); }
    const text = String(body.text || "").slice(0, 3500);
    if (!text) return new Response("empty", { status: 400, headers: cors });
    const chat = await marinaChat(env);
    if (!env.BOT_TOKEN || !chat) return new Response("not configured", { status: 503, headers: cors });
    const r = await tg(env, "sendMessage", { chat_id: chat, text: text + "\n\n🌐 " + (body.page || ""), disable_web_page_preview: true });
    return new Response(r.ok ? "sent" : "error", { status: r.ok ? 200 : 502, headers: cors });
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduled(env));
  },
};
