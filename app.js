import { parseVoucher, looksLikeCode } from "./parse.js";
import { todayIL, state, inWallet, totalLeft, byExpiry, money, niceDate, timeLeft, newBalance, toCsv } from "./logic.js";

const $ = (s, el = document) => el.querySelector(s);
const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const ISSUERS = ["BUYME", "הייטקזון"];
let data, list = [], loaded = false, tab = "wallet", query = "", issuer = "", openId = null, toastTimer, loadError = "";
const sheet = $("#sheet"), app = $("#app"), nav = $("#nav");

// ---------- small pieces ----------
function toast(text, action) {
  const t = $("#toast");
  clearTimeout(toastTimer);
  t.innerHTML = `<span>${h(text)}</span>${action ? `<button type="button">${h(action.label)}</button>` : ""}`;
  if (action) $("button", t).onclick = () => { t.hidden = true; action.run(); };
  t.hidden = false;
  (sheet.open ? sheet : document.body).append(t);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 7000 : 3500);
}
function openSheet(title, html) {
  document.body.append($("#toast"));
  sheet.innerHTML = `<header><h2 id="sheet-title">${h(title)}</h2><button type="button" class="icon" data-close aria-label="סגירה">✕</button></header><div class="body">${html}</div>`;
  $("[data-close]", sheet).onclick = () => sheet.close();
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
sheet.addEventListener("close", () => { if (sheet.open) return; openId = null; document.body.append($("#toast")); sheet.innerHTML = ""; });

// Runs an action from a button: blocks double taps and shows what went wrong.
async function busy(btn, fn) {
  if (btn.disabled) return;
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message); } finally { btn.disabled = false; }
}
async function refresh() {
  try { list = await data.load(); loaded = true; loadError = ""; } catch (e) { loadError = e.message; }
  render();
  if (openId && sheet.open && sheet.dataset.view === "detail") list.some((v) => v.id === openId) ? showDetail(openId) : sheet.close();
}
const find = (id) => list.find((v) => v.id === id);

// ---------- screens ----------
function showLogin() {
  nav.hidden = true;
  app.innerHTML = `<section class="login"><h1>ארנק השוברים</h1>
    <form><label>שם<input name="name" autocomplete="username" required></label>
    <label>סיסמה<input name="password" type="password" autocomplete="current-password" required></label>
    <p class="error" role="alert" hidden></p><button class="primary">כניסה</button></form></section>`;
  $("form", app).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, err = $(".error", f), btn = $("button", f);
    btn.disabled = true; err.hidden = true;
    try { await data.signIn(f.elements.name.value, f.password.value); enter(); }
    catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; }
  };
}

function ticket(v, today) {
  const s = state(v, today);
  return `<li><button type="button" class="ticket ${s}" data-id="${h(v.id)}">
    <span class="stub">${v.kind === "money" ? `<b>${money(v.balance)}</b>${Number(v.balance) < Number(v.original_amount) ? `<small>מתוך ${money(v.original_amount)}</small>` : ""}` : `<b class="word">${s === "used" ? "נוצל" : "מתנה"}</b>`}</span>
    <span class="info"><strong>${h(v.name)}</strong><span>${h(v.issuer)}</span><span class="when">${s === "used" ? "נוצל" : h(timeLeft(v, today))}</span></span></button></li>`;
}

function render() {
  const today = todayIL(), typing = document.activeElement?.id === "q";
  const shown = list.filter((v) => (tab === "wallet") === inWallet(v, today))
    .filter((v) => !issuer || v.issuer === issuer)
    .filter((v) => !query || [v.name, v.issuer, v.redeem_at, v.location, v.notes].join(" ").toLowerCase().includes(query.toLowerCase()))
    .sort(tab === "wallet" ? byExpiry : (a, b) => b.updated_at.localeCompare(a.updated_at));
  const issuers = [...new Set(list.map((v) => v.issuer))].sort((a, b) => a.localeCompare(b, "he"));
  const any = list.some((v) => (tab === "wallet") === inWallet(v, today));
  if (typing) return renderList(shown, any, today);
  app.innerHTML = `<header class="top"><div>${tab === "wallet" ? `<p>נשאר בשוברים</p><h1 class="total">${loaded ? money(totalLeft(list, today)) : "…"}</h1>` : "<h1>ארכיון</h1><p>שוברים שנוצלו או שפג תוקפם</p>"}</div>
    <button type="button" class="icon" id="settings" aria-label="הגדרות">⚙︎</button></header>
    <p class="error" role="alert" ${loadError ? "" : "hidden"}>${h(loadError)}</p>
    ${list.length > 3 ? `<input id="q" type="search" placeholder="חיפוש לפי שם או חנות" aria-label="חיפוש" value="${h(query)}">` : ""}
    ${issuers.length > 1 ? `<div class="chips" role="group" aria-label="סינון לפי מנפיק">${["", ...issuers].map((i) => `<button type="button" data-issuer="${h(i)}" aria-pressed="${i === issuer}">${h(i || "הכול")}</button>`).join("")}</div>` : ""}
    <ul class="list"></ul>`;
  renderList(shown, any, today);
  $("#settings").onclick = showSettings;
  if ($("#q")) $("#q").oninput = (e) => { query = e.target.value.trim(); render(); };
  app.querySelectorAll("[data-issuer]").forEach((b) => { b.onclick = () => { issuer = b.dataset.issuer; render(); }; });
  nav.hidden = false;
  nav.innerHTML = `<button type="button" data-tab="wallet" ${tab === "wallet" ? 'aria-current="page"' : ""}>הארנק</button>
    <button type="button" class="primary" id="add">הוספת שובר</button>
    <button type="button" data-tab="archive" ${tab === "archive" ? 'aria-current="page"' : ""}>ארכיון</button>`;
  $("#add").onclick = showAdd;
  nav.querySelectorAll("[data-tab]").forEach((b) => { b.onclick = () => { tab = b.dataset.tab; issuer = query = ""; render(); scrollTo(0, 0); }; });
}
function renderList(shown, any, today) {
  const ul = $(".list", app);
  ul.innerHTML = shown.map((v) => ticket(v, today)).join("") ||
    `<li class="empty">${!loaded ? (loadError ? "" : "טוען…") : any ? "לא נמצאו שוברים מתאימים." : tab === "wallet" ? "אין עדיין שוברים בארנק. אפשר להוסיף את הראשון." : "אין שוברים בארכיון."}</li>`;
  ul.querySelectorAll("[data-id]").forEach((b) => { b.onclick = () => showDetail(b.dataset.id); });
}

// ---------- one voucher ----------
function showDetail(id) {
  const v = find(id), today = todayIL();
  if (!v) return;
  const s = state(v, today), row = (k, x) => x ? `<div><dt>${k}</dt><dd>${h(x)}</dd></div>` : "";
  openSheet(v.name, `
    <div class="hero ${s}">${v.kind === "money" ? `<p>היתרה</p><b>${money(v.balance)}</b>${Number(v.balance) < Number(v.original_amount) ? `<p>מתוך ${money(v.original_amount)}</p>` : ""}` : `<b class="word">${v.used ? "נוצל" : "עוד לא נוצל"}</b>`}
      <p class="when">${s === "used" ? "" : h(timeLeft(v, today))}</p></div>
    ${s === "expired" ? `<p class="note">לפעמים אפשר להאריך תוקף, בעיקר בשובר עם סכום כספי. כדאי לבדוק עם ${h(v.issuer)}. אם האריכו, מעדכנים את התאריך בעריכה והשובר חוזר לארנק.</p>` : ""}
    <div class="actions">
      ${v.has_link ? '<button type="button" class="primary" data-a="open">פתיחת השובר</button>' : ""}
      ${v.kind === "money" ? `<button type="button" class="${v.has_link ? "" : "primary"}" data-a="balance">עדכון יתרה</button>` : v.used ? '<button type="button" data-a="unuse">החזרה לארנק</button>' : `<button type="button" class="${v.has_link ? "" : "primary"}" data-a="use">סימון כנוצל</button>`}
    </div>
    <dl>${row("מנפיק", v.issuer)}${row("תאריך פקיעה", niceDate(v.expires_on) || "לא ידוע")}${row("איפה מממשים", v.redeem_at)}${row("איפה השובר נמצא", v.location)}${row("הערות", v.notes)}${row("עודכן לאחרונה", niceDate(todayIL(new Date(v.updated_at))))}</dl>
    <div class="quiet"><button type="button" data-a="edit">עריכה</button><button type="button" class="danger" data-a="delete">מחיקה</button></div>`);
  openId = id; sheet.dataset.view = "detail";
  const on = (a, fn) => { const b = $(`[data-a="${a}"]`, sheet); if (b) b.onclick = () => fn(b); };
  on("balance", () => showBalance(find(id)));
  on("use", (b) => busy(b, () => setLeft(find(id), null, true)));
  on("unuse", (b) => busy(b, () => setLeft(find(id), null, false)));
  on("edit", () => showForm(find(id)));
  on("delete", () => confirmSheet(`למחוק את "${v.name}"?`, "השובר יימחק אצל שניכם, ואי אפשר לשחזר אותו.", "מחיקה", async () => {
    await data.remove(id); sheet.close(); toast("השובר נמחק"); await refresh();
  }));
  on("open", (b) => busy(b, async () => {
    const url = await data.openLink(id);
    if (!/^https?:\/\//i.test(url || "")) throw new Error("לא נמצא קישור לשובר.");
    // A real link, tapped by the person: iPhone blocks windows opened after waiting for the server.
    const a = document.createElement("a");
    a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.className = "button primary"; a.textContent = "מעבר לשובר ←";
    a.onclick = () => store.set("ask", { id, left: 2 });
    b.replaceWith(a); a.focus();
  }));
}

function confirmSheet(title, text, label, fn) {
  openSheet(title, `<p>${h(text)}</p><div class="actions"><button type="button" class="primary" data-ok>${h(label)}</button><button type="button" data-no>ביטול</button></div>`);
  sheet.dataset.view = "confirm";
  $("[data-ok]", sheet).onclick = (e) => busy(e.target, fn);
  $("[data-no]", sheet).onclick = () => sheet.close();
}

async function setLeft(v, balance, used, undoing) {
  const before = { ...v }, r = await data.setLeft(v, balance, used);
  if (r.status === "conflict") {
    await refresh();
    const now = find(v.id);
    if (!now) { sheet.close(); return toast("השובר כבר נמחק."); }
    return confirmSheet("השובר השתנה בינתיים", now.kind === "money"
      ? `היתרה עכשיו היא ${money(now.balance)}. לשמור ${money(balance ?? 0)} במקומה?` : `עכשיו הוא מסומן ${now.used ? "כנוצל" : "כלא נוצל"}. לשנות בכל זאת?`,
    "שמירה", () => setLeft(now, balance, used));
  }
  store.set("ask", null);
  sheet.close();
  await refresh();
  if (undoing) return toast("הוחזר לקדמותו");
  toast(v.kind === "money" ? `היתרה: ${money(balance)}` : used ? "סומן כנוצל" : "חזר לארנק", {
    label: "ביטול", run: async () => { try { await setLeft({ ...v, version: r.version }, before.balance, before.used, true); } catch (e) { toast(e.message); } },
  });
}

function showBalance(v, asking) {
  const isMoney = v.kind === "money";
  openSheet(asking ? "השתמשת בשובר?" : "עדכון יתרה", `<p>${h(v.name)}${isMoney ? `, היתרה הרשומה: ${money(v.balance)}` : ""}</p>
    ${isMoney ? `<form><div class="switch" role="group" aria-label="מה מקלידים"><button type="button" data-m="paid" aria-pressed="${!asking}">כמה שילמתי</button><button type="button" data-m="left" aria-pressed="${Boolean(asking)}">כמה נשאר</button></div>
    <label><span class="lbl"></span><input name="n" inputmode="decimal" autocomplete="off" dir="ltr"></label>
    <p class="result" aria-live="polite"></p><button class="primary">שמירה</button></form>` : ""}
    <div class="actions"><button type="button" data-all>${isMoney ? "נוצל עד הסוף" : "נוצל"}</button>${asking ? '<button type="button" data-none>לא השתמשתי</button>' : ""}</div>`);
  sheet.dataset.view = "balance";
  $("[data-all]", sheet).onclick = (e) => busy(e.target, () => setLeft(v, isMoney ? 0 : null, !isMoney));
  if (asking) $("[data-none]", sheet).onclick = () => { store.set("ask", null); sheet.close(); };
  if (!isMoney) return;
  let mode = asking ? "left" : "paid";
  const f = $("form", sheet), out = $(".result", f), lbl = $(".lbl", f);
  const show = () => {
    lbl.textContent = mode === "paid" ? "סכום ששולם מהשובר, בשקלים" : "סכום שנשאר בשובר, בשקלים";
    f.querySelectorAll("[data-m]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.m === mode));
    const r = f.n.value ? newBalance(v, mode, f.n.value) : null;
    out.textContent = r ? r.error || (mode === "paid" ? `יישארו ${money(r.balance)}` : "") : "";
    out.classList.toggle("bad", Boolean(r?.error));
  };
  f.querySelectorAll("[data-m]").forEach((b) => { b.onclick = () => { mode = b.dataset.m; show(); f.n.focus(); }; });
  f.n.oninput = show; show();
  f.onsubmit = (e) => {
    e.preventDefault();
    const r = newBalance(v, mode, f.n.value);
    if (r.error) { out.textContent = r.error; out.classList.add("bad"); return f.n.focus(); }
    busy($("button.primary", f), () => setLeft(v, r.balance, null));
  };
}

// After opening a voucher from here: ask how much is left, and once more if closed without an answer.
function maybeAsk() {
  const a = store.get("ask");
  if (!a || !loaded) return;
  const v = find(a.id);
  if (!v || !inWallet(v, todayIL())) return store.set("ask", null);
  if (sheet.open && !["detail", "confirm"].includes(sheet.dataset.view)) return;
  store.set("ask", a.left > 1 ? { id: a.id, left: a.left - 1 } : null);
  showBalance(v, true);
}

// ---------- add and edit ----------
function showAdd() {
  openSheet("הוספת שובר", `<form><label>הדבקת הודעה או מייל<textarea name="t" rows="6" placeholder="מדביקים כאן את כל ההודעה, והפרטים ימולאו לבד"></textarea></label>
    <button class="primary">מילוי הפרטים</button></form><div class="actions"><button type="button" data-manual>הקלדה ידנית</button></div>
    <p class="note">ההודעה עצמה לא נשמרת. קוד שמופיע בה לא נכנס לארנק.</p>`);
  sheet.dataset.view = "add";
  $("[data-manual]", sheet).onclick = () => showForm({});
  $("form", sheet).onsubmit = (e) => {
    e.preventDefault();
    if (!e.target.t.value.trim()) return e.target.t.focus();
    showForm(parseVoucher(e.target.t.value), true);
  };
}

function showForm(v, pasted) {
  const edit = Boolean(v.id), kind = v.kind || (pasted && !v.original_amount ? "" : "money");
  const miss = (x) => pasted && !x ? '<em>לא זוהה, כדאי להשלים</em>' : "";
  const known = [...new Set([...ISSUERS, ...list.map((x) => x.issuer)])];
  openSheet(edit ? "עריכת שובר" : "פרטי השובר", `<form novalidate>
    <label>שם<input name="name" maxlength="80" value="${h(v.name)}" placeholder="למשל: ביימי מיום ההולדת"></label>
    <label>מנפיק ${miss(v.issuer)}<input name="issuer" maxlength="40" list="issuers" value="${h(v.issuer)}"></label><datalist id="issuers">${known.map((i) => `<option value="${h(i)}">`).join("")}</datalist>
    <fieldset><legend>סוג</legend><label class="radio"><input type="radio" name="kind" value="money" ${kind === "money" ? "checked" : ""}>סכום כספי</label><label class="radio"><input type="radio" name="kind" value="item" ${kind === "item" ? "checked" : ""}>מוצר או חוויה</label></fieldset>
    <div class="two" data-money><label>סכום מקורי ${miss(v.original_amount)}<input name="original_amount" inputmode="decimal" dir="ltr" value="${h(v.original_amount)}"></label>
    <label>כמה נשאר<input name="balance" inputmode="decimal" dir="ltr" value="${h(v.balance)}" placeholder="כל הסכום"></label></div>
    <label>תאריך פקיעה ${miss(v.expires_on)}<input name="expires_on" type="date" value="${h(v.expires_on)}"></label>
    <label>קישור לשובר ${miss(v.link)}<input name="link" type="url" dir="ltr" autocomplete="off" value="${h(v.link)}" placeholder="${edit && v.has_link ? "שמור. הדבקת קישור חדש תחליף אותו" : "https://"}"></label>
    ${edit && v.has_link ? '<label class="radio"><input type="checkbox" name="unlink">הסרת הקישור השמור</label>' : ""}
    <label>איפה מממשים<input name="redeem_at" maxlength="300" value="${h(v.redeem_at)}" placeholder="שמות של חנויות או מסעדות"></label>
    <label>איפה השובר נמצא<input name="location" maxlength="200" value="${h(v.location)}" placeholder="למשל: כרטיס בארנק של שני"></label>
    <label>הערות<textarea name="notes" rows="2" maxlength="1000">${h(v.notes)}</textarea></label>
    <p class="error" role="alert" hidden></p><button class="primary">שמירה</button></form>`);
  sheet.dataset.view = "form";
  const f = $("form", sheet), err = $(".error", f), el = f.elements;
  const toggle = () => { $("[data-money]", f).hidden = el.kind.value === "item"; };
  f.addEventListener("change", toggle); toggle();
  const fail = (text, field) => { err.textContent = text; err.hidden = false; (field || err).scrollIntoView({ block: "center" }); field?.focus(); };
  let codeOk = false;
  f.onsubmit = (e) => {
    e.preventDefault();
    err.hidden = true;
    const num = (x) => x.value.replace(/[,₪\s]/g, ""), good = (x) => /^\d{1,8}(\.\d{1,2})?$/.test(x);
    const p = { id: v.id, version: v.version, kind: el.kind.value };
    for (const k of ["name", "issuer", "expires_on", "redeem_at", "location", "notes"]) p[k] = el[k].value.trim();
    if (!p.name) return fail("חסר שם לשובר.", el.name);
    if (!p.issuer) return fail("חסר מנפיק.", el.issuer);
    if (!p.kind) return fail("צריך לבחור סוג: סכום כספי, או מוצר וחוויה.");
    if (p.kind === "money") {
      p.original_amount = num(el.original_amount); p.balance = num(el.balance) || p.original_amount;
      if (!good(p.original_amount) || Number(p.original_amount) <= 0) return fail("חסר סכום מקורי.", el.original_amount);
      if (!good(p.balance) || Number(p.balance) > Number(p.original_amount)) return fail("מה שנשאר לא יכול להיות גדול מהסכום המקורי.", el.balance);
    }
    const link = el.link.value.trim();
    if (link && !/^https?:\/\/\S+$/i.test(link)) return fail("הקישור צריך להתחיל ב-https://", el.link);
    if (link) p.link = link; else if (el.unlink?.checked) p.link = "";
    const leak = ["name", "notes", "redeem_at", "location"].find((k) => looksLikeCode(p[k]));
    if (leak && !codeOk) { codeOk = true; return fail("נראה שיש כאן קוד או קישור. השדה הזה לא מוצפן, אז עדיף להסיר אותו. לשמירה בכל זאת לוחצים שוב.", el[leak]); }
    busy($("button.primary", f), () => save(p, false));
  };
  async function save(p, force) {
    const r = await data.save(p, force);
    if (r.status === "conflict") { await refresh(); fail("השובר השתנה בינתיים אצל מישהו אחר. כדאי לסגור, לפתוח אותו שוב ולערוך."); return; }
    if (r.status === "duplicate") {
      const twin = find(r.id);
      err.innerHTML = `נראה שהשובר כבר קיים${twin ? `: ${h(twin.name)}` : ""}. <button type="button">לשמור בכל זאת</button>`;
      err.hidden = false; err.scrollIntoView({ block: "center" });
      $("button", err).onclick = (e) => busy(e.target, () => save(p, true));
      return;
    }
    sheet.close(); toast(edit ? "השינויים נשמרו" : "השובר נוסף לארנק"); await refresh();
  }
}

// ---------- settings ----------
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;
async function currentSub() { try { return await (await navigator.serviceWorker.getRegistration())?.pushManager?.getSubscription() || null; } catch { return null; } }

async function showSettings() {
  const can = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window, sub = await currentSub();
  const push = !can ? `<p>${/iPhone|iPad/.test(navigator.userAgent) && !standalone() ? "כדי לקבל תזכורות באייפון: בספארי לוחצים על שיתוף, בוחרים \"הוספה למסך הבית\", ופותחים את האפליקציה משם." : "המכשיר הזה לא תומך בתזכורות. באייפון צריך iOS 16.4 ומעלה."}</p>`
    : Notification.permission === "denied" ? "<p>ההתראות חסומות. אפשר להפעיל אותן בהגדרות הטלפון, תחת התראות.</p>"
      : `<p>${sub ? "התזכורות פעילות במכשיר הזה." : "תזכורת לטלפון חודש ושבוע לפני ששובר פג."}</p><button type="button" class="${sub ? "" : "primary"}" data-push>${sub ? "כיבוי התזכורות" : "הפעלת תזכורות"}</button>`;
  openSheet("הגדרות", `<section><h3>תזכורות</h3>${push}</section>
    <section><h3>גיבוי</h3><p>קובץ עם כל השוברים, בלי הקישורים.</p><button type="button" data-export>ייצוא לקובץ</button></section>
    <section><h3>חשבון</h3><button type="button" data-out>יציאה</button></section>`);
  sheet.dataset.view = "settings";
  const pb = $("[data-push]", sheet);
  if (pb) pb.onclick = () => busy(pb, async () => {
    if (sub) { await data.pushOff(sub.endpoint); await sub.unsubscribe(); toast("התזכורות כובו במכשיר הזה"); return showSettings(); }
    if (await Notification.requestPermission() !== "granted") { toast("לא ניתן אישור להתראות"); return showSettings(); }
    const key = await data.pushKey();
    if (!key) throw new Error("התזכורות עוד לא מוכנות. נסו שוב מאוחר יותר.");
    const reg = await navigator.serviceWorker.ready;
    const raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    await data.pushOn(s.toJSON());
    toast("התזכורות פעילות"); showSettings();
  });
  $("[data-export]", sheet).onclick = async () => {
    const file = new File([toCsv(list)], `vouchers-${todayIL()}.csv`, { type: "text/csv" });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch { /* closed */ } return; }
    const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $("[data-out]", sheet).onclick = (e) => busy(e.target, async () => {
    if (sub) { await data.pushOff(sub.endpoint).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    await data.signOut();
  });
}

// ---------- start ----------
let watching = false;
async function enter() {
  render();
  await refresh();
  if (!watching) { data.watch(refresh); watching = true; }
  maybeAsk();
}
export async function start(source) {
  data = source;
  if (!data) { app.innerHTML = '<p class="empty">האפליקציה עוד לא חוברת למסד הנתונים.</p>'; return; }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  data.onSignOut(() => { list = []; loaded = false; store.set("ask", null); if (sheet.open) sheet.close(); showLogin(); });
  document.addEventListener("visibilitychange", async () => { if (!document.hidden && !nav.hidden) { await refresh(); maybeAsk(); } });
  if (await data.signedIn()) enter(); else showLogin();
}
