// Добавляет/пересобирает access.instant в data/access.json (мгновенные ключи KS1.…).
// Мастер-ключ берётся из переменной окружения KOLESO_ADMIN_MASTER_KEY и никуда не выводится.
// Запуск: node scripts/upgrade_instant.mjs
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
new Function(fs.readFileSync(path.join(root, "assets/kb/vault.js"), "utf8"))();
const V = globalThis.KBVault, file = path.join(root, "data/access.json");
const access = JSON.parse(fs.readFileSync(file, "utf8"));
const r = await V.open(access, process.env.KOLESO_ADMIN_MASTER_KEY || "", "admin");
if (!r.cek) { console.error("Мастер-ключ не подошёл"); process.exit(1); }
await V.buildInstant(access, r.cek, r.data);
access.updated = new Date().toISOString();
fs.writeFileSync(file, JSON.stringify(access, null, 1));
console.log("access.instant: материалов", Object.keys(access.instant.items).length, "· отозвано", access.instant.revoked.length);
