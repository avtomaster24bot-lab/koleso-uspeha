#!/usr/bin/env node
/* Смена мастер-ключа админки «Код счастливой жизни» без старого ключа.
   Используется GitHub Actions workflow «Сменить мастер-ключ админки» (.github/workflows/set-master-key.yml).

   Переменные окружения:
     ADMIN_MASTER_KEY  — новый мастер-ключ (секрет репозитория ADMIN_MASTER_KEY)
     KOLESO_CEK_B64    — ключ контента базы (секрет репозитория KOLESO_CEK_B64)
     ACCESS_FILE       — путь к data/access.json (по умолчанию ../data/access.json)
     HASH_OUT          — необязательно: файл, куда записать PBKDF2-хеш нового ключа для воркера koleso-notify

   Скрипт ничего секретного не печатает. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
await import(path.join(dir, "../assets/kb/vault.js"));
const V = globalThis.KBVault;
const FILE = process.env.ACCESS_FILE || path.join(dir, "../data/access.json");

const fail = (msg) => { console.error("Ошибка: " + msg); process.exit(1); };
const mask = (s) => { if (process.env.GITHUB_ACTIONS && s) console.log("::add-mask::" + s); };

const newKey = String(process.env.ADMIN_MASTER_KEY || "").trim();
const cekB64 = String(process.env.KOLESO_CEK_B64 || "").trim();
mask(newKey); mask(cekB64);
if (!newKey) fail("секрет ADMIN_MASTER_KEY не задан. Откройте GitHub → репозиторий koleso-uspeha → Settings → Secrets and variables → Actions и задайте секрет ADMIN_MASTER_KEY с новым мастер-ключом.");
if (!cekB64) fail("секрет KOLESO_CEK_B64 не задан.");
const n = V.norm(newKey);
if (n.length < 8) fail("новый мастер-ключ слишком короткий: после нормализации (заглавные латинские буквы и цифры) получилось " + n.length + " знаков, нужно минимум 8.");
if (/^KS1/.test(n) || V.isInstant(newKey)) fail("мастер-ключ не должен начинаться с KS1 — так начинаются мгновенные ключи клиентов.");

let cek;
try { cek = await crypto.subtle.importKey("raw", V.unb64(cekB64), "AES-GCM", true, ["encrypt", "decrypt"]); }
catch { fail("KOLESO_CEK_B64 имеет неверный формат."); }

const access = JSON.parse(fs.readFileSync(FILE, "utf8"));
try { await V.decryptJSON(cek, access.payload); }
catch { fail("KOLESO_CEK_B64 не подходит к текущему data/access.json (ключ контента базы изменился). Нужно обновить секрет KOLESO_CEK_B64."); }

const before = {
  viewers: access.keys.filter((k) => k.role !== "admin").map((k) => k.id + ":" + k.ct).join("|"),
  recovery: access.keys.filter((k) => k.recovery).map((k) => k.id + ":" + k.ct).join("|"),
  payload: JSON.stringify(access.payload),
  instant: JSON.stringify(access.instant || null),
};

// Новый ключ не должен совпадать с общим/клиентским ключом или резервным кодом
for (const e of access.keys) {
  if (e.role === "admin" && !e.recovery) continue;
  try { await V.unwrap(e, newKey); fail("этот ключ уже используется как общий/клиентский ключ или резервный код — выберите другой."); } catch (err) { if (String(err && err.message).startsWith("этот ключ")) throw err; }
}

const oldAdmins = access.keys.filter((k) => k.role === "admin" && !k.recovery);
const idx = access.keys.findIndex((k) => k.role === "admin" && !k.recovery);
const entry = await V.wrap(cek, newKey, { label: "Мастер-ключ (админ)", role: "admin", expires: null });
access.keys = access.keys.filter((k) => k.role !== "admin" || k.recovery);
access.keys.splice(idx < 0 ? 0 : Math.min(idx, access.keys.length), 0, entry);
access.updated = new Date().toISOString();

// Самопроверка
const chk = await V.open(access, newKey, "admin");
if (!chk.cek || chk.entry.id !== entry.id) fail("самопроверка не прошла: новый ключ не открывает админку.");
const after = {
  viewers: access.keys.filter((k) => k.role !== "admin").map((k) => k.id + ":" + k.ct).join("|"),
  recovery: access.keys.filter((k) => k.recovery).map((k) => k.id + ":" + k.ct).join("|"),
  payload: JSON.stringify(access.payload),
  instant: JSON.stringify(access.instant || null),
};
for (const k of Object.keys(before)) if (before[k] !== after[k]) fail("самопроверка не прошла: изменились данные, которые меняться не должны (" + k + ").");

fs.writeFileSync(FILE, JSON.stringify(access, null, 1));

if (process.env.HASH_OUT) {
  // Тот же формат, что делает воркер koleso-notify (PBKDF2-SHA256, 100 000 итераций, нормализованный ключ)
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const base = await crypto.subtle.importKey("raw", enc.encode(n), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, base, 256);
  const rec = { salt: V.b64(salt), hash: V.b64(bits), iter: 100000 };
  mask(rec.hash);
  fs.writeFileSync(process.env.HASH_OUT, JSON.stringify({ master_hash: rec }), { mode: 0o600 });
}

console.log("Готово: мастер-ключ заменён (прежних записей мастер-ключа: " + oldAdmins.length + "). Клиентские ключи, мгновенные ключи и резервные коды не тронуты (резервных кодов: " + access.keys.filter((k) => k.recovery).length + ").");
