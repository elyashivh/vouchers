// Voucher states and wording, with no screen or network code.
export const todayIL = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(now);
export const daysLeft = (v, today) => v.expires_on ? Math.round((Date.parse(v.expires_on) - Date.parse(today)) / 864e5) : null;

export function state(v, today) {
  if (v.kind === "money" ? Number(v.balance) <= 0 : v.used) return "used";
  const d = daysLeft(v, today);
  if (d === null) return "nodate";
  return d < 0 ? "expired" : d <= 30 ? "soon" : "active";
}
export const inWallet = (v, today) => !["used", "expired"].includes(state(v, today));
export const totalLeft = (list, today) => list.filter((v) => v.kind === "money" && inWallet(v, today)).reduce((s, v) => s + Math.round(Number(v.balance) * 100), 0) / 100;
export const byExpiry = (a, b) => (a.expires_on || "9999").localeCompare(b.expires_on || "9999") || a.name.localeCompare(b.name, "he");
export const money = (n) => "\u2066₪" + Number(n).toLocaleString("en-US", { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 }) + "\u2069";
export const niceDate = (d) => d ? `${Number(d.slice(8))}.${Number(d.slice(5, 7))}.${d.slice(0, 4)}` : "";

export function timeLeft(v, today) {
  const d = daysLeft(v, today);
  if (d === null) return "תוקף לא ידוע";
  if (d < 0) return `פג ב-${niceDate(v.expires_on)}`;
  if (d === 0) return "היום היום האחרון";
  if (d === 1) return "נשאר יום אחד";
  if (d <= 60) return `נשארו ${d} ימים`;
  return `בתוקף עד ${niceDate(v.expires_on)}`;
}

// Result of "I paid X" or "X is left". Returns {balance} or {error}.
export function newBalance(v, mode, input) {
  const s = String(input).replace(/[,₪\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return { error: "צריך להקליד סכום, למשל 45.90" };
  const n = Math.round(Number(s) * 100), now = Math.round(Number(v.balance) * 100), max = Math.round(Number(v.original_amount) * 100);
  const left = mode === "paid" ? now - n : n;
  if (left < 0) return { error: `ביתרה יש רק ${money(v.balance)}` };
  if (left > max) return { error: `היתרה לא יכולה לעלות על ${money(v.original_amount)}` };
  return { balance: left / 100 };
}

export function toCsv(list) {
  const cell = (x) => { let s = String(x ?? ""); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [["שם", "מנפיק", "סוג", "סכום מקורי", "יתרה", "נוצל", "תאריך פקיעה", "איפה השובר נמצא", "איפה מממשים", "הערות"],
    ...list.map((v) => [v.name, v.issuer, v.kind === "money" ? "סכום כספי" : "מוצר או חוויה", v.original_amount, v.balance, state(v, todayIL()) === "used" ? "כן" : "לא", v.expires_on, v.location, v.redeem_at, v.notes])];
  return "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
