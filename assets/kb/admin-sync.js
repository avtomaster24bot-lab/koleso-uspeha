/* Синхронизация мастер-ключа и резервных кодов админки с воркером бота koleso-notify (вкладка «📝 Посты»).
   Воркер хранит только солёные PBKDF2-хеши. При отсутствии связи запрос сохраняется в localStorage
   и повторяется кнопкой «Повторить синхронизацию» или при следующем входе. */
(function () {
  const API = ((window.KB_CONFIG && window.KB_CONFIG.notifyEndpoint) || "https://koleso-notify.avtomaster24bot.workers.dev/").replace(/\/$/, "");
  const PEND = "ksj_sync_pending";
  const load = () => { try { return JSON.parse(localStorage.getItem(PEND) || "[]"); } catch { return []; } };
  const save = (q) => { try { if (q.length) localStorage.setItem(PEND, JSON.stringify(q)); else localStorage.removeItem(PEND); } catch {} };

  function banner() {
    let b = document.getElementById("syncBanner");
    if (!b) {
      b = document.createElement("div");
      b.id = "syncBanner";
      b.className = "kb-note";
      b.style.cssText = "display:none;margin:14px 0 0";
      const tabs = document.getElementById("tabs");
      if (tabs && tabs.parentNode) tabs.parentNode.insertBefore(b, tabs);
    }
    return b;
  }
  function show(html, bad) {
    const b = banner();
    if (!b) return;
    b.style.display = html ? "" : "none";
    b.style.background = bad ? "#fde9c9" : "#d9f2e3";
    b.innerHTML = html || "";
    const r = document.getElementById("syncRetry");
    if (r) r.onclick = () => flush(true);
  }

  async function send(item) {
    const r = await fetch(API + "/admin/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + item.auth },
      body: JSON.stringify(item.body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) {
      const e = new Error(j.error || ("Ошибка " + r.status));
      e.status = r.status;
      throw e;
    }
    return j;
  }

  let busy = false;
  async function flush(manual) {
    if (busy) return;
    busy = true;
    try {
      let q = load();
      while (q.length) {
        const item = q[0];
        try {
          await send(item);
        } catch (e) {
          const cur = sessionStorage.getItem("ksj_m") || "";
          if (e.status === 401 && cur && cur !== item.auth) {
            item.auth = cur;
            try { await send(item); } catch (e2) { throw e2; }
          } else {
            throw e;
          }
        }
        q.shift();
        save(q);
      }
      if (manual) show("✅ Ключи синхронизированы с ботом постов.", false);
      else show("", false);
    } catch (e) {
      show('⚠️ Не удалось передать обновление ключей боту постов (' + String(e.message || e) + '). Изменение сохранено — <button type="button" class="btn ghost sm" id="syncRetry" style="margin-left:8px">Повторить синхронизацию</button>', true);
    } finally {
      busy = false;
    }
  }

  function enqueue(body, authOverride) {
    const auth = authOverride || sessionStorage.getItem("ksj_m") || "";
    if (!auth) return;
    const q = load();
    q.push({ auth, body, at: Date.now() });
    save(q);
    flush(false);
  }

  window.KSJSync = {
    master(newKey, prevAuth) { enqueue({ new_master: newKey }, prevAuth); },
    recovery(codes, auth) { enqueue({ recovery_codes: codes }, auth); },
    recoveryKeep(kids, auth) { enqueue({ recovery_keep: kids }, auth); },
    flush() { if (load().length) flush(false); },
  };
})();
