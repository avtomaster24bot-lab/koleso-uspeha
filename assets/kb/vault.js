/* Шифрование закрытой базы «Код счастливой жизни»: AES-GCM 256.
   Ключ контента (CEK) обёрнут каждым ключом доступа (PBKDF2-SHA256, 150 000 итераций).
   Ключ «по галочкам» оборачивает отдельный subCEK, которым зашифрован только выбранный поднабор материалов.
   Работает в браузере и в Node 18+ (globalThis.crypto.subtle). */
(function (root) {
  const C = (root.crypto && root.crypto.subtle) ? root.crypto : null;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const ITER = 150000;
  const b64 = (buf) => { const b = new Uint8Array(buf); let s = ""; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const rnd = (n) => C.getRandomValues(new Uint8Array(n));
  const norm = (k) => String(k || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  async function kid(key) { const h = await C.subtle.digest("SHA-256", enc.encode("ksj-kid:" + norm(key))); return Array.from(new Uint8Array(h)).slice(0, 3).map((x) => x.toString(16).padStart(2, "0")).join(""); }
  async function kek(key, salt) {
    const base = await C.subtle.importKey("raw", enc.encode(norm(key)), "PBKDF2", false, ["deriveKey"]);
    return C.subtle.deriveKey({ name: "PBKDF2", salt, iterations: ITER, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function newCEK() { return C.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]); }
  async function exportCEK(cek) { return new Uint8Array(await C.subtle.exportKey("raw", cek)); }
  async function importCEK(raw) { return C.subtle.importKey("raw", raw, "AES-GCM", true, ["encrypt", "decrypt"]); }
  async function wrap(cek, key, meta) {
    const salt = rnd(16), iv = rnd(12), k = await kek(key, salt);
    const ct = await C.subtle.encrypt({ name: "AES-GCM", iv }, k, await exportCEK(cek));
    return Object.assign({ id: "k" + b64(rnd(6)).replace(/[^a-zA-Z0-9]/g, ""), kid: await kid(key), created: new Date().toISOString().slice(0, 10) }, meta, { salt: b64(salt), iv: b64(iv), ct: b64(ct) });
  }
  async function unwrap(entry, key) {
    const k = await kek(key, unb64(entry.salt));
    const raw = await C.subtle.decrypt({ name: "AES-GCM", iv: unb64(entry.iv) }, k, unb64(entry.ct));
    return importCEK(new Uint8Array(raw));
  }
  async function encryptJSON(cek, obj) { const iv = rnd(12); const ct = await C.subtle.encrypt({ name: "AES-GCM", iv }, cek, enc.encode(JSON.stringify(obj))); return { iv: b64(iv), ct: b64(ct) }; }
  async function decryptJSON(cek, p) { const pt = await C.subtle.decrypt({ name: "AES-GCM", iv: unb64(p.iv) }, cek, unb64(p.ct)); return JSON.parse(dec.decode(pt)); }
  function genKey(prefix) { const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const r = rnd(12); let s = ""; for (let i = 0; i < 12; i++) { s += A[r[i] % A.length]; if (i % 4 === 3 && i < 11) s += "-"; } return (prefix ? prefix + "-" : "") + s; }
  function isExpired(e) { return !!(e.expires && new Date(e.expires + "T23:59:59") < new Date()); }
  /* Поднабор для ключа «по галочкам»: открытые материалы целиком + «витрина» закрытых (только название и описание,
     без ссылок), чтобы в базе было видно, что ещё можно открыть. */
  function subset(data, ids) {
    const set = new Set(ids), items = (data.items || []).filter((e) => set.has(e.id));
    const locked = (data.items || []).filter((e) => !set.has(e.id)).map((e) => ({ id: e.id, program: e.program, title: e.title, kind: e.kind, summary: String(e.summary || "").slice(0, 180) }));
    return { programs: data.programs || [], items, locked };
  }
  async function wrapScoped(cek, key, meta, ids, data) {
    const sub = await newCEK(); const entry = await wrap(sub, key, Object.assign({}, meta, { scope: ids.slice() }));
    entry.payload = await encryptJSON(sub, subset(data, ids));
    const iv = rnd(12); entry.adminWrap = { iv: b64(iv), ct: b64(await C.subtle.encrypt({ name: "AES-GCM", iv }, cek, await exportCEK(sub))) };
    return entry;
  }
  /* Пересобрать поднаборы всех ключей «по галочкам» после правки каталога (удалённые материалы убираются из scope) */
  async function refreshScoped(access, cek, data) {
    for (const e of access.keys) {
      if (!e.adminWrap || !Array.isArray(e.scope)) continue;
      const sub = await importCEK(new Uint8Array(await C.subtle.decrypt({ name: "AES-GCM", iv: unb64(e.adminWrap.iv) }, cek, unb64(e.adminWrap.ct))));
      const have = new Set((data.items || []).map((x) => x.id)); e.scope = e.scope.filter((id) => have.has(id));
      e.payload = await encryptJSON(sub, subset(data, e.scope));
    }
  }

  /* ===== Мгновенные ключи KS1.… — работают сразу после выдачи, без публикации data/access.json =====
     В access.instant лежит зашифрованная «витрина» (meta) и каждый материал, зашифрованный своим ключом (AES-128-GCM).
     Ключи детерминированы от CEK: programKey = H(CEK,"prog:"+id), itemKey = H(programKey,"item:"+id), metaKey = H(CEK,"meta").
     Ключ «по галочкам» содержит только ключи отмеченных материалов (или разделов целиком) — остальные им не расшифровать. */
  const b64u = (u8) => b64(u8).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64u = (s) => { s = String(s).replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return unb64(s); };
  const hex = (u8) => Array.from(u8).map((x) => x.toString(16).padStart(2, "0")).join("");
  async function hk(raw, label, n) { const l = enc.encode(label), m = new Uint8Array(raw.length + l.length); m.set(raw); m.set(l, raw.length); return new Uint8Array(await C.subtle.digest("SHA-256", m)).slice(0, n || 16); }
  const metaRaw = (cr) => hk(cr, "ksj-meta");
  const progRaw = (cr, pid) => hk(cr, "ksj-prog:" + pid);
  const itemRaw = (pr, id) => hk(pr, "ksj-item:" + id);
  const slotOf = async (ir) => hex(await hk(ir, "ksj-slot", 8));
  const k128 = (raw) => C.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  const stub = (e) => ({ id: e.id, program: e.program, title: e.title, kind: e.kind, summary: String(e.summary || "").slice(0, 180) });
  async function buildInstant(access, cek, data) {
    const cr = await exportCEK(cek), prev = access.instant || {}, items = {};
    const meta = await encryptJSON(await k128(await metaRaw(cr)), { programs: data.programs || [], locked: (data.items || []).map(stub) });
    for (const e of data.items || []) { const ir = await itemRaw(await progRaw(cr, e.program), e.id); items[await slotOf(ir)] = await encryptJSON(await k128(ir), e); }
    access.instant = { v: 1, meta, items, revoked: Array.isArray(prev.revoked) ? prev.revoked : [] };
    if (prev.log) access.instant.log = prev.log;
    return access.instant;
  }
  const DAY = 864e5;
  /* Выдать мгновенный ключ. opt: { all, ids, label, expires } */
  async function makeInstant(cek, data, opt) {
    const cr = await exportCEK(cek), jti = rnd(4);
    const exp = opt.expires ? Math.round(Date.parse(opt.expires + "T00:00:00Z") / DAY) : 0;
    let lb = String(opt.label || "").trim(); while (enc.encode(lb).length > 48) lb = lb.slice(0, -1);
    const L = enc.encode(lb), parts = [Uint8Array.of(1, opt.all ? 1 : 0), jti, Uint8Array.of(exp >> 8, exp & 255, L.length), L];
    let scope = null;
    if (opt.all) parts.push(cr);
    else {
      const set = new Set(opt.ids); scope = (data.items || []).filter((e) => set.has(e.id)).map((e) => e.id);
      parts.push(await metaRaw(cr));
      for (const p of data.programs || []) {
        const all = (data.items || []).filter((e) => e.program === p.id); if (!all.length) continue;
        const pr = await progRaw(cr, p.id);
        if (all.every((e) => set.has(e.id))) parts.push(Uint8Array.of(2), pr);
        else for (const e of all) if (set.has(e.id)) parts.push(Uint8Array.of(1), await itemRaw(pr, e.id));
      }
    }
    const n = parts.reduce((a, b) => a + b.length, 0), out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    const key = "KS1." + b64u(out);
    return { key, entry: { id: "i" + hex(jti), jti: hex(jti), instant: true, label: lb || "Клиент", role: "viewer", expires: opt.expires || null, created: new Date().toISOString().slice(0, 10), scope } };
  }
  const isInstant = (k) => /^KS1\./i.test(String(k || "").trim());
  function parseInstant(key) {
    const b = unb64u(String(key).trim().replace(/\s+/g, "").slice(4)); if (b[0] !== 1 || b.length < 9) throw new Error("bad");
    const all = !!(b[1] & 1), jti = hex(b.slice(2, 6)), exp = (b[6] << 8) | b[7], ll = b[8], label = dec.decode(b.slice(9, 9 + ll)); let o = 9 + ll;
    const r = { all, jti, label, expires: exp ? new Date(exp * DAY).toISOString().slice(0, 10) : null };
    if (all) { r.cek = b.slice(o, o + 32); if (r.cek.length !== 32) throw new Error("bad"); return r; }
    r.meta = b.slice(o, o + 16); o += 16; r.progs = []; r.items = [];
    while (o + 17 <= b.length) { (b[o] === 2 ? r.progs : r.items).push(b.slice(o + 1, o + 17)); o += 17; }
    return r;
  }
  async function openInstant(access, key) {
    let p; try { p = parseInstant(key); } catch (_) { return { error: "invalid" }; }
    const entry = { id: "i" + p.jti, jti: p.jti, instant: true, label: p.label || "Ваш ключ", role: "viewer", expires: p.expires };
    const ins = access.instant; if (!ins) return { error: "invalid" };
    if ((ins.revoked || []).includes(p.jti)) return { error: "revoked", entry };
    if (isExpired(entry)) return { error: "expired", entry };
    try {
      if (p.all) { const cek = await importCEK(p.cek); const data = await decryptJSON(cek, access.payload); return { data, entry, scoped: false }; }
      const meta = await decryptJSON(await k128(p.meta), ins.meta), items = [], got = new Set();
      const tryKey = async (ir, id) => { const c = ins.items[await slotOf(ir)]; if (!c || got.has(id)) return; try { const e = await decryptJSON(await k128(ir), c); if (e.id === id) { items.push(e); got.add(id); } } catch (_) {} };
      for (const s of meta.locked) {
        for (const pr of p.progs) await tryKey(await itemRaw(pr, s.id), s.id);
      }
      for (const ir of p.items) { const c = ins.items[await slotOf(ir)]; if (!c) continue; try { const e = await decryptJSON(await k128(ir), c); if (!got.has(e.id)) { items.push(e); got.add(e.id); } } catch (_) {} }
      const order = meta.locked.map((s) => s.id); items.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      entry.scope = items.map((e) => e.id);
      return { data: { programs: meta.programs, items, locked: meta.locked.filter((s) => !got.has(s.id)) }, entry, scoped: true };
    } catch (_) { return { error: "invalid" }; }
  }
  /* Открыть базу ключом. role: "viewer" | "admin" | undefined */
  async function open(access, key, role) {
    if (isInstant(key)) return role === "admin" ? { error: "invalid" } : openInstant(access, key);
    if (!norm(key)) return { error: "invalid" };
    const id = await kid(key);
    const cands = access.keys.filter((e) => e.kid === id && (!role || e.role === role || (role === "viewer" && e.role === "admin")));
    for (const e of cands) {
      try { const cek = await unwrap(e, key); if (isExpired(e)) return { error: "expired", entry: e };
        const data = await decryptJSON(cek, e.payload || access.payload); return { cek, data, entry: e, scoped: !!e.payload }; } catch (_) {}
    }
    return { error: "invalid" };
  }
  root.KBVault = { buildInstant, makeInstant, openInstant, parseInstant, isInstant, b64u, unb64u, subset, wrapScoped, refreshScoped, b64, unb64, norm, kid, newCEK, wrap, unwrap, encryptJSON, decryptJSON, genKey, isExpired, open };
})(typeof window !== "undefined" ? window : globalThis);
