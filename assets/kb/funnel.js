/* Главная: витрина закрытой базы, тарифы, оплата в 3 шага (заявка → оплата → ключ) и онлайн-запись на консультацию */
(function () {
  const { C, toast, notify, price, esc, orderId } = window.KB;
  const $ = (s) => document.querySelector(s);
  if (!$("#kb-plans-base")) return;
  $("#kb-show").innerHTML = (C.showcase || []).map((t) => '<div class="kb-step"><div style="font-size:28px">' + t.icon + '</div><h3 style="margin:6px 0">' + esc(t.title) + '</h3><p class="small muted" style="margin:0">' + esc(t.text) + '</p><span class="kb-tag lk" style="margin-top:8px">🔒 по ключу</span></div>').join("");
  function planCard(p) { const pr = price(p);
    return '<div class="kb-plan' + (p.hot ? " hot" : "") + '"><h3>' + esc(p.title) + '</h3><div class="kb-price">' + esc(pr) + '</div><small class="muted">' + esc(p.period) + "</small><ul>" + p.features.map((f) => "<li>" + esc(f) + "</li>").join("") + '</ul><button class="btn' + (p.hot ? "" : " ghost") + '" data-order="' + p.id + '">' + (p.group === "base" ? "Получить доступ" : "Выбрать") + "</button></div>"; }
  $("#kb-plans-base").innerHTML = C.plans.filter((p) => p.group === "base").map(planCard).join("");
  $("#kb-plans-consult").innerHTML = C.plans.filter((p) => p.group === "consult").map(planCard).join("");
  document.querySelectorAll("[data-order]").forEach((b) => b.onclick = () => order(b.dataset.order));
  $("#kbBookPlan").innerHTML = C.plans.filter((p) => p.group === "consult").map((p) => '<option value="' + p.id + '">' + esc(p.title) + " — " + esc(price(p)) + "</option>").join("");
  /* ---- оформление: заявка → оплата → ключ ---- */
  let cur = null; const modal = $("#kbModal");
  const setStep = (n) => modal.querySelectorAll(".kb-path span").forEach((s, i) => s.classList.toggle("on", i < n));
  const body = (h) => { $("#kbOrderBody").innerHTML = h; };
  function order(id) {
    cur = { plan: C.plans.find((p) => p.id === id), id: orderId() }; setStep(1);
    const progSel = id === "kb-module" ? '<label>Какой модуль</label><select name="extra"><option>Модуль 1. Танго с деньгами</option><option>Модуль 2. Сквозь страхи и сомнения</option><option>Модуль 3</option><option>Модуль 4</option><option>Модуль 5</option><option>Модуль 6</option></select>' : id === "kb-part" ? '<label>Какая часть</label><select name="extra"><option>Часть 1 «Внутренняя опора» (модули 1–3)</option><option>Часть 2 «Проявленность и масштаб» (модули 4–6)</option></select>' : "";
    body('<span class="kicker">Шаг 1 из 3 · заявка</span><h3>' + esc(cur.plan.title) + '</h3><div class="kb-price">' + esc(price(cur.plan)) + '</div><form id="kbOf" style="margin-top:12px"><label>Ваше имя</label><input name="name" required><label>Telegram (@username) или телефон</label><input name="contact" required placeholder="@username — сюда придёт ключ">' + progSel + '<label>Страна (для способа оплаты)</label><input name="country" placeholder="Казахстан, Россия, Германия…"><button class="btn" style="width:100%">Перейти к оплате →</button></form>');
    modal.classList.add("open");
    $("#kbOf").onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target); cur.name = f.get("name"); cur.contact = f.get("contact"); cur.extra = f.get("extra") || ""; cur.country = f.get("country") || ""; payStep(); };
  }
  function payStep() {
    setStep(2); const P = C.payment, link = (C.paymentLinks || {})[cur.plan.id], has = link || P.kaspiPhone || P.card;
    let h = '<span class="kicker">Шаг 2 из 3 · оплата</span><h3>Оплата: ' + esc(price(cur.plan)) + "</h3><p>Номер заявки: <b>" + cur.id + "</b> — укажите его в комментарии к переводу.</p>";
    if (link) h += '<a class="btn" style="width:100%;margin-bottom:12px" target="_blank" rel="noopener" href="' + esc(link) + '">💳 Оплатить онлайн</a>';
    if (P.kaspiPhone) h += '<div class="kb-step" style="margin-bottom:10px"><b>Kaspi перевод</b><br><span class="kb-mono" style="font-size:18px">' + esc(P.kaspiPhone) + "</span> " + esc(P.kaspiName) + "</div>";
    if (P.card) h += '<div class="kb-step" style="margin-bottom:10px"><b>Карта / другой способ</b><br><span class="kb-mono">' + esc(P.card) + "</span></div>";
    if (!has) h += '<div class="kb-note">Реквизиты для оплаты из вашей страны Марина пришлёт в Telegram после заявки. Нажмите кнопку ниже — заявка уйдёт ей.</div>';
    h += '<p class="small muted">' + esc(P.note) + '</p><button class="btn" style="width:100%" id="kbPaid">' + (has ? "✅ Я оплатил(а) — сообщить Марине" : "📩 Отправить заявку Марине") + "</button>";
    body(h);
    $("#kbPaid").onclick = async () => {
      const text = "🧾 Заявка " + cur.id + "\nТариф: " + cur.plan.title + " (" + price(cur.plan) + ")" + (cur.extra ? "\nВыбор: " + cur.extra : "") + "\nИмя: " + cur.name + "\nКонтакт: " + cur.contact + (cur.country ? "\nСтрана: " + cur.country : "") + "\nСтатус: " + (has ? "клиент сообщил об оплате" : "ждёт реквизиты") + "\nС сайта «Код счастливой жизни»";
      const r = await notify("order", text, cur); doneStep(r.via);
    };
  }
  function doneStep(via) {
    setStep(3); const base = cur.plan.group === "base";
    body('<span class="kicker">Шаг 3 из 3 · ключ доступа</span><h3>Спасибо, ' + esc(cur.name) + "!</h3>" + (via === "bot" ? '<div class="kb-note ok">Заявка ' + cur.id + " отправлена Марине.</div>" : '<div class="kb-note">Открылся Telegram Марины с готовым текстом заявки (он также скопирован) — просто нажмите «Отправить».</div>') +
      '<ol style="margin-top:14px"><li>Марина проверит оплату.</li><li>' + (base ? "Вы получите персональный <b>ключ доступа</b> и ссылку для входа." : "Вы получите подтверждение времени встречи.") + "</li>" + (base ? '<li>Откройте <a href="baza.html">закрытую базу</a> и введите ключ.</li>' : "") + '</ol><button class="btn ghost" style="width:100%" id="kbClose2">Закрыть</button>');
    $("#kbClose2").onclick = close;
  }
  function close() { modal.classList.remove("open"); }
  $("#kbClose").onclick = close; modal.addEventListener("click", (e) => { if (e.target === modal) close(); });
  /* ---- онлайн-запись ---- */
  const B = C.booking; $("#kbTz").textContent = B.timezoneLabel;
  if (B.googleCalendarUrl) $("#kbGcal").innerHTML = '<div class="kb-box" style="margin-bottom:22px"><div class="kb-row"><div><h3 style="margin:0">Запись через Google Календарь</h3><p class="small muted" style="margin:4px 0 0">Свободные окна обновляются автоматически.</p></div><a class="btn" style="flex:0" target="_blank" rel="noopener" href="' + esc(B.googleCalendarUrl) + '">Открыть расписание</a></div><iframe src="' + esc(B.googleCalendarUrl) + '" style="width:100%;height:640px;border:0;margin-top:16px;border-radius:14px"></iframe></div>';
  const pad = (n) => String(n).padStart(2, "0"), ds = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const today = new Date(); today.setHours(0, 0, 0, 0); const last = new Date(today); last.setDate(last.getDate() + B.daysAhead);
  let view = new Date(today.getFullYear(), today.getMonth(), 1), selDate = null, selTime = null;
  function free(d) { const k = ds(d); if (d < today || d > last || !B.workDays.includes(d.getDay()) || B.blockedDates.includes(k)) return [];
    const now = Date.now(); return B.hours.filter((h) => { if (B.busy.includes(k + " " + h)) return false; const [hh, mm] = h.split(":"); const t = new Date(d); t.setHours(+hh, +mm); return t.getTime() > now + 3 * 3600e3; }); }
  function cal() {
    const M = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
    $("#kbCalT").textContent = M[view.getMonth()] + " " + view.getFullYear();
    let h = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((d) => '<div class="dow">' + d + "</div>").join("");
    for (let i = 0; i < (view.getDay() + 6) % 7; i++) h += "<div></div>";
    const days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
    for (let i = 1; i <= days; i++) { const d = new Date(view.getFullYear(), view.getMonth(), i), f = free(d).length; h += "<button " + (f ? "" : "disabled ") + 'class="' + (f ? "free" : "") + (selDate && ds(selDate) === ds(d) ? " sel" : "") + '" data-d="' + ds(d) + '">' + i + "</button>"; }
    $("#kbCal").innerHTML = h;
    $("#kbCal").querySelectorAll("button[data-d]").forEach((b) => b.onclick = () => { selDate = new Date(b.dataset.d + "T00:00"); selTime = null; cal(); slots(); });
  }
  function slots() { const fs = free(selDate); $("#kbSlotT").textContent = selDate.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });
    $("#kbSlots").innerHTML = fs.map((t) => '<button type="button" class="' + (t === selTime ? "sel" : "") + '">' + t + "</button>").join("");
    $("#kbSlots").querySelectorAll("button").forEach((b) => b.onclick = () => { selTime = b.textContent; slots(); }); }
  $("#kbPrev").onclick = () => { view.setMonth(view.getMonth() - 1); cal(); }; $("#kbNext").onclick = () => { view.setMonth(view.getMonth() + 1); cal(); };
  cal();
  $("#kbBook").onsubmit = async (e) => {
    e.preventDefault(); if (!selDate || !selTime) { toast("Выберите дату и время"); return; }
    const f = new FormData(e.target), plan = C.plans.find((p) => p.id === f.get("plan")), id = orderId();
    const text = "📅 Запись " + id + "\n" + plan.title + " (" + price(plan) + ")\nДата: " + selDate.toLocaleDateString("ru-RU") + " в " + selTime + " " + B.timezoneLabel + "\nИмя: " + f.get("name") + "\nКонтакт: " + f.get("contact") + (f.get("req") ? "\nЗапрос: " + f.get("req") : "") + "\nС сайта «Код счастливой жизни»";
    const r = await notify("booking", text, { id, plan: plan.id, date: ds(selDate), time: selTime });
    $("#kbBookOk").innerHTML = '<div class="kb-note ' + (r.via === "bot" ? "ok" : "") + '">' + (r.via === "bot" ? "Заявка " + id + " отправлена! Марина подтвердит время в Telegram." : "Открылся Telegram Марины с текстом заявки (он скопирован) — нажмите «Отправить», и Марина подтвердит время.") + "</div>";
    e.target.reset();
  };
})();
