// Sends expiry reminders. Called hourly by the database; acts only at 10:00 Israel time.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const call = async (fn: string, args = {}) => {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
};

Deno.serve(async (req) => {
  const token = await call("voucher_server_secret", { p_name: "voucher_cron_token" });
  if (!token || req.headers.get("x-voucher-token") !== token) return new Response("forbidden", { status: 403 });

  let vapid = await call("voucher_server_secret", { p_name: "voucher_vapid" });
  if (!vapid) {
    await call("voucher_store_vapid", { p_value: JSON.stringify(webpush.generateVAPIDKeys()) });
    vapid = await call("voucher_server_secret", { p_name: "voucher_vapid" });
  }
  const keys = JSON.parse(vapid);

  const now = new Date();
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hour12: false }).format(now);
  if (hour !== "10") return Response.json({ ready: true, sent: 0 });

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(now);
  const due = await call("voucher_due_reminders", { p_today: today });
  const { data: subs, error } = await db.from("voucher_push_subs").select("*");
  if (error) throw error;
  let sent = 0;
  for (const v of due) {
    const left = Math.round((Date.parse(v.expires_on) - Date.parse(today)) / 864e5);
    const [y, m, d] = v.expires_on.split("-").map(Number);
    const amount = v.kind === "money" ? `נשארו בו ${Number(v.balance)} ₪. ` : "";
    const when = left === 0 ? "פג היום" : left === 1 ? "פג מחר" : `פג בעוד ${left} ימים`;
    const body = JSON.stringify({ title: `${v.name}: ${when}`, body: `${amount}בתוקף עד ${d}.${m}.${y}.`, tag: `${v.voucher_id}-${v.days}` });
    let ok = false;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
          TTL: 86400, vapidDetails: { subject: "https://github.com/elyashivh", ...keys },
        });
        ok = true; sent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) await db.from("voucher_push_subs").delete().eq("endpoint", s.endpoint);
        else console.error("push failed", e.statusCode ?? e.message);
      }
    }
    if (ok) await db.from("voucher_reminders_sent").insert({ voucher_id: v.voucher_id, days: v.days, expires_on: v.expires_on });
  }
  return Response.json({ due: due.length, sent });
});
