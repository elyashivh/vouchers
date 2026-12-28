import { config } from "./config.js";
import { createData } from "./data.js";
import { start } from "./app.js";
start(config.supabaseUrl ? createData(window.supabase.createClient(config.supabaseUrl, config.supabaseKey, { auth: { storageKey: "voucher-wallet-auth" } })) : null);
