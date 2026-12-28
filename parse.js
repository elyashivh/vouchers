// Reads voucher details out of a pasted message. Anything uncertain stays empty: never guess.
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

function iso(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d && y >= 2020 && y < 2100 ? t.toISOString().slice(0, 10) : "";
}

export function parseVoucher(text) {
  const raw = String(text || "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  const out = { issuer: "", original_amount: "", expires_on: "", link: "" };
  const links = [...new Set((raw.match(/https?:\/\/[^\s<>"']+/gi) || []).map((u) => u.replace(/[.,;:!?)\]]+$/, "")))];
  if (links.length === 1) out.link = links[0];
  else out.link = (links.filter((u) => !/unsubscribe|terms|privacy|takanon|facebook|instagram|apple\.com|play\.google/i.test(u)).length === 1
    && links.find((u) => !/unsubscribe|terms|privacy|takanon|facebook|instagram|apple\.com|play\.google/i.test(u))) || "";
  const body = raw.replace(/https?:\/\/\S+/gi, " ");

  if (/buy\s?me|ביימי|ביי מי/i.test(raw)) out.issuer = "BUYME";
  else if (/הייטק\s?-?זון|hi-?\s?tech\s?-?zone/i.test(raw)) out.issuer = "הייטקזון";

  const num = "(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)", cur = "(?:₪|ש[\"״”']{1,2}ח|שח(?![א-ת])|שקל(?:ים)?|NIS|ILS)";
  const amounts = [...body.matchAll(new RegExp(`${cur}\\s?${num}|${num}\\s?${cur}`, "gi"))]
    .map((m) => ({ v: Number((m[1] || m[2]).replace(/,/g, "")), hint: /(בסך|על סך|בשווי|סכום|שווי|בגובה)[^\d₪]{0,12}$/.test(body.slice(Math.max(0, m.index - 25), m.index)) }))
    .filter((a) => a.v > 0);
  const pick = (list) => { const s = new Set(list.map((a) => a.v)); return s.size === 1 ? String([...s][0]) : ""; };
  out.original_amount = pick(amounts.filter((a) => a.hint)) || pick(amounts);

  const dates = [];
  for (const m of body.matchAll(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g)) dates.push([m.index, iso(m[1], m[2], m[3])]);
  for (const m of body.matchAll(/(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/g)) dates.push([m.index, iso(m[3], m[2], m[1])]);
  for (const m of body.matchAll(new RegExp(`(?<!\\d)(\\d{1,2})\\s+ב?(${MONTHS.join("|")})\\s+(\\d{4})`, "g"))) dates.push([m.index, iso(m[3], MONTHS.indexOf(m[2]) + 1, m[1])]);
  const near = new Set(dates.filter(([i, d]) => d && /(תוקף|בתוקף|עד|לממש|פג|יפוג|valid|expir\w*)[^\d]{0,25}$/i.test(body.slice(Math.max(0, i - 45), i))).map(([, d]) => d));
  if (near.size === 1) out.expires_on = [...near][0];
  return out;
}

// A long run of digits, or a mixed code, in a free text field.
export const looksLikeCode = (s) => /\d(?:[ -]?\d){7,}/.test(s || "") || /\b(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9-]{8,}\b/i.test(s || "") || /https?:\/\//i.test(s || "");
