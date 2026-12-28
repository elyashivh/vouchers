// All communication with Supabase. The app only talks to this object.
async function loginEmail(name) {
  const clean = String(name).normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(clean));
  return `u${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32)}@family.invalid`;
}

function friendly(error) {
  const msg = error?.message || String(error);
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(msg)) return new Error("אין חיבור לאינטרנט. נסו שוב כשהחיבור יחזור.");
  if (/invalid login credentials/i.test(msg)) return new Error("השם או הסיסמה שגויים.");
  if (/permission denied|row-level security|JWT/i.test(msg)) return new Error("אין הרשאה. כדאי לצאת ולהיכנס מחדש.");
  if (/rate limit|too many/i.test(msg)) return new Error("יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.");
  if (/[א-ת]/.test(msg)) return new Error(msg);
  console.error(msg);
  return new Error("הפעולה לא נשמרה. נסו שוב.");
}
async function run(promise) {
  let res;
  try { res = await promise; } catch (e) { throw friendly(e); }
  if (res.error) throw friendly(res.error);
  return res.data;
}

export function createData(sb) {
  return {
    async signedIn() { return Boolean((await sb.auth.getSession()).data.session); },
    async signIn(name, password) {
      await run(sb.auth.signInWithPassword({ email: await loginEmail(name), password }));
      if (await run(sb.rpc("voucher_is_member"))) return;
      await sb.auth.signOut({ scope: "local" });
      throw new Error("לחשבון הזה אין גישה לשוברים.");
    },
    signOut: () => sb.auth.signOut({ scope: "local" }),
    onSignOut: (cb) => sb.auth.onAuthStateChange((e) => { if (e === "SIGNED_OUT") cb(); }),
    load: () => run(sb.from("voucher_items").select("*")),
    save: (v, force) => run(sb.rpc("voucher_save", { p: v, p_force: Boolean(force) })),
    setLeft: (v, balance, used) => run(sb.rpc("voucher_set_left", { p_id: v.id, p_version: v.version, p_balance: balance, p_used: used })),
    openLink: (id) => run(sb.rpc("voucher_open_link", { p_id: id })),
    remove: (id) => run(sb.rpc("voucher_delete", { p_id: id })),
    pushKey: () => run(sb.rpc("voucher_push_public_key")),
    pushOn: (s) => run(sb.rpc("voucher_push_on", { p_endpoint: s.endpoint, p_p256dh: s.keys.p256dh, p_auth: s.keys.auth })),
    pushOff: (endpoint) => run(sb.rpc("voucher_push_off", { p_endpoint: endpoint })),
    watch(cb) {
      sb.channel("vouchers").on("postgres_changes", { event: "*", schema: "public", table: "voucher_items" }, cb).subscribe();
    },
  };
}
