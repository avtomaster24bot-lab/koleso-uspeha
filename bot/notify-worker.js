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

function buttons(id) {
  return { inline_keyboard: [[
    { text: "✅ Опубликовать", callback_data: "pub:" + id },
    { text: "🔄 Переделать", callback_data: "redo:" + id },
    { text: "❌ Отменить", callback_data: "cancel:" + id },
  ], [
    { text: "✏️ Править", callback_data: "edit:" + id },
  ]] };
}

function modeButtons(auto) {
  return { inline_keyboard: [[
    auto
      ? { text: "🛡️ Переключить на «С одобрения»", callback_data: "mode:approval" }
      : { text: "⚡ Переключить на «Автоодобрение»", callback_data: "mode:auto" },
  ]] };
}

function modeText(auto) {
  return auto
    ? "⚡ Сейчас включено: **Одобрять автоматически**\nЕжедневные посты сразу публикуются в канал @koleso_uspeha без ожидания подтверждения."
    : "🛡️ Сейчас включено: **Публиковать с одобрения**\nЕжедневные посты сначала приходят сюда черновиком с кнопками «✅ Опубликовать», «✏️ Править», «🔄 Переделать», «❌ Отменить».";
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
    await tg(env, method, {
      chat_id: m.chat_id,
      message_id: m.message_id,
      [field]: (d.text + "\n\n" + suffix).slice(0, limit),
      parse_mode: d.parse_mode || undefined,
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
    const body = (suffix ? d.text + "\n\n" + suffix : d.text).slice(0, limit);
    await tg(env, method, {
      chat_id: m.chat_id,
      message_id: m.message_id,
      [field]: body,
      parse_mode: d.parse_mode || undefined,
      reply_markup: pending ? buttons(d.id) : { inline_keyboard: [] },
    });
  }
}

async function sendStoredDraft(env, d, chat_id) {
  const img = await env.KV.get("image:" + d.id, "arrayBuffer");
  if (!img) {
    if (d.media === "text") {
      const res = await tg(env, "sendMessage", {
        chat_id,
        text: d.text,
        parse_mode: d.parse_mode || undefined,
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
  fd.append("caption", d.text.slice(0, 1024));
  if (d.parse_mode) fd.append("parse_mode", d.parse_mode);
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
  const res = d.media === "video"
    ? await tg(env, "sendVideo", { chat_id, video: d.file_id, caption: d.text.slice(0, 1024), parse_mode: d.parse_mode || undefined, supports_streaming: true, reply_markup: buttons(d.id) })
    : await tg(env, "sendPhoto", { chat_id, photo: d.file_id, caption: d.text.slice(0, 1024), parse_mode: d.parse_mode || undefined, reply_markup: buttons(d.id) });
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
  return {
    id: d.id, day: d.day, topic: d.topic || "", text: d.text || "", status: d.status,
    media: d.media || "photo", image: d.image || "", created_at: d.created_at || "",
    link: d.link || "", publish_at: d.publish_at || "", delivery: d.delivery || "",
    manual: !!d.manual, replaces: d.replaces || null, edited_at: d.edited_at || "",
    recipients: (d.messages || []).length, has_media: !!(d.file_id || d.has_stored_media),
    has_audio: !!(d.has_audio || d.audio_file_id), audio_sent: !!d.channel_audio_message_id, audio_error: d.audio_error || "",
  };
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
  d.parse_mode = ""; // после ручной правки отправляем как обычный текст, чтобы теги не сломали разметку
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

  if (d.media === "text" && !d.file_id) {
    res = await tg(env, "sendMessage", { chat_id: channel, text: d.text, parse_mode: d.parse_mode || undefined });
  } else if (d.file_id) {
    res = d.media === "video"
      ? await tg(env, "sendVideo", { chat_id: channel, video: d.file_id, caption: d.text.slice(0, 1024), parse_mode: d.parse_mode || undefined, supports_streaming: true })
      : await tg(env, "sendPhoto", { chat_id: channel, photo: d.file_id, caption: d.text.slice(0, 1024), parse_mode: d.parse_mode || undefined });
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
    const audioMeta = {
      reply_to_message_id: mid,
      disable_notification: true,
      title: d.audio_title || d.topic || "Код счастливой жизни",
      performer: d.audio_performer || "Внутрикод · голос диктора",
      caption: d.audio_caption || "🎧 Послушать подробнее: что это, кому подходит и что даёт.",
    };
    let ar = { ok: false };
    if (d.audio_file_id) ar = await tg(env, "sendAudio", { chat_id: channel, audio: d.audio_file_id, ...audioMeta });
    if (!ar.ok && d.has_audio) {
      const abuf = await env.KV.get("audio:" + d.id, "arrayBuffer");
      if (abuf) {
        const afd = new FormData();
        afd.append("chat_id", channel);
        for (const [k, v] of Object.entries(audioMeta)) afd.append(k, String(v));
        afd.append("audio", new Blob([abuf], { type: "audio/mpeg" }), "vnutrikod.mp3");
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
  const day = new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10);
  const hasImg = !!spec.image_b64;
  const media = hasImg ? "photo" : "text";
  const d = {
    id, day,
    topic: spec.topic || "",
    text: String(spec.text || "").trim().slice(0, hasImg ? 1024 : 4096),
    source: "manual",
    media,
    has_stored_media: hasImg,
    manual: true,
    delivery: spec.delivery || "review",
    publish_at: spec.publish_at || "",
    status: spec.delivery === "schedule" ? "scheduled" : "created",
    messages: [],
    created_at: new Date().toISOString(),
  };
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
    await deliverToReviewers(env, d);
    await refreshDraftMessages(env, d, "⏰ Запланировано: " + fmtAlmaty(d.publish_at) + ". До этого времени можно изменить или отменить.");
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
    const d = {
      id, day, topic: spec.topic || "", text: String(spec.text).trim().slice(0, 1024),
      source: "manual", media: "photo", file_id: spec.tg_photo, has_stored_media: true,
      manual: true, delivery: spec.delivery || "review", publish_at: spec.publish_at || "",
      status: spec.delivery === "schedule" ? "scheduled" : "pending",
      messages: [], created_at: new Date().toISOString(),
    };
    await kvPut(env, "draft:" + id, d);
    await deliverToReviewers(env, d);
    return { ok: true, id, instant: true };
  }

  const id = "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  await kvPut(env, "req:" + id, { id, created_at: new Date().toISOString(), ...spec });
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

  const [action, id] = String(cq.data || "").split(":");

  if (action === "mode") {
    const auto = id === "auto";
    await setMode(env, auto, from.username || String(from.id));
    await tg(env, "editMessageText", {
      chat_id: chat.id,
      message_id: cq.message.message_id,
      text: modeText(auto).replace(/\*\*/g, ""),
      reply_markup: modeButtons(auto),
    });
    await answer(auto ? "Включено автоодобрение ⚡" : "Включена публикация с одобрения 🛡️");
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
  "Команды управления постами @koleso_uspeha:",
  "",
  "/mode — переключить режим: «⚡ Автоодобрение» или «🛡️ С одобрения»",
  "/drafts — показать все ожидающие черновики",
  "/new <тема> — бот напишет пост по теме и пришлёт на одобрение",
  "/new <ваш текст> — создать черновик со своим текстом",
  "Фото с подписью — сразу создать черновик с этим фото и текстом",
  "/cancel — отменить текущую правку",
  "/setkey — сменить мастер-ключ входа в админку (или /setkey <новый_ключ>)",
  "/id — показать ваш chat id",
  "",
  "Под каждым черновиком есть кнопки: «✅ Опубликовать», «🔄 Переделать», «❌ Отменить», «✏️ Править».",
  "Всё синхронизировано с вкладкой «📝 Посты» в админке сайта.",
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
    if (hadKey) { await reply("Смена мастер-ключа отменена."); return true; }
    await reply("Правка отменена.");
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

  if (/^\/help/.test(text)) { await reply(HELP); return true; }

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

  if (/^\/drafts/.test(text)) {
    const list = (await listDrafts(env)).filter((d) => ["pending", "scheduled", "waiting_reviewer", "redo_requested"].includes(d.status));
    if (!list.length) { await reply("Сейчас нет черновиков, ожидающих решения."); return true; }
    const names = { pending: "⏳ ждёт одобрения", scheduled: "⏰ ждёт своего часа", waiting_reviewer: "⏳ ждёт одобрения (проверяющий ещё не нажал /start)", redo_requested: "🔄 готовится новый вариант" };
    const stName = (d) => (names[d.status] || d.status) + (d.status === "scheduled" && d.publish_at ? " — выйдет автоматически " + fmtAlmaty(d.publish_at) : "");
    const lines = list.map((d) => "• " + d.day + " · " + (d.topic || "без темы") + " · " + stName(d) + (d.media === "video" ? " · видео" : "") + "\n  " + d.text.slice(0, 90).replace(/\n/g, " ") + "…");
    await reply("📝 Черновики:\n\n" + lines.join("\n") + "\n\nПод каждым черновиком ниже — кнопки «✅ Опубликовать», «✏️ Править», «🔄 Переделать», «❌ Отменить».");
    for (const d of list.slice(0, 10)) {
      if ((d.messages || []).some((m) => String(m.chat_id) === String(chat.id))) continue;
      if (d.file_id) await sendDraftTo(env, d, chat.id); else await sendStoredDraft(env, d, chat.id);
      await kvPut(env, "draft:" + d.id, d);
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
      reply_markup: who === "reviewer" ? modeButtons(m.auto_approve) : undefined,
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
      const t = url.searchParams.get("title"), pf = url.searchParams.get("performer"), cp = url.searchParams.get("caption");
      if (t) d.audio_title = t.slice(0, 120);
      if (pf) d.audio_performer = pf.slice(0, 120);
      if (cp) d.audio_caption = cp.slice(0, 200);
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
        .filter((d) => Date.now() - Date.parse(d.created_at || (d.day + "T00:00:00Z")) < 15 * 864e5)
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
      has_audio: !!body.has_audio,
      audio_title: body.audio_title || "",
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

async function adminApi(req, env, url) {
  const cors = {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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
  let body = {};
  if (req.method === "POST") { try { body = await req.json(); } catch {} }


  if (path === "/admin/sync" && req.method === "POST") return adminSync(env, body, cors);

  if (path === "/admin/drafts" && req.method === "GET") {
    const m = await getMode(env);
    return json({
      ok: true,
      auto_approve: m.auto_approve,
      mode_updated_at: m.updated_at || "",
      mode_updated_by: m.updated_by || "",
      bot_configured: !!env.BOT_TOKEN,
      gh_configured: !!env.GH_DISPATCH_TOKEN,
      channel: env.CHANNEL || "@koleso_uspeha",
      reviewers: await reviewerChats(env),
      drafts: (await listDrafts(env)).map(draftView),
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
    if (t.length < 5 || t.length > maxLen) return json({ ok: false, error: "Текст должен быть от 5 до " + maxLen + " символов" }, 400, cors);
    await applyEdit(env, d, t, "admin");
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
    };
    if (!spec.topic && !spec.text) return json({ ok: false, error: "Укажите тему или текст поста" }, 400, cors);
    const r = await createRequest(env, spec);
    return json(r, r.ok ? 200 : 400, cors);
  }

  return json({ ok: false, error: "unknown" }, 404, cors);
}

async function runScheduled(env) {
  const now = Date.now();
  for (const d of await listDrafts(env)) {
    if (d.status === "scheduled" && d.publish_at && Date.parse(d.publish_at) <= now) {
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
