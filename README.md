# ארנק השוברים

A shared voucher and gift card wallet for two people: a static site on GitHub Pages, with data in Supabase.
No voucher data or passwords are in this repository. `config.js` holds only the public key.

- `app.js`, `logic.js`, `parse.js`, `data.js`: screens, rules, reading pasted messages, and database calls
- `supabase/`: tables and access rules, plus the function that sends reminders at 10:00 Israel time
- Tests: `npm i && npm test`

To give or remove access, change `voucher_members` in the database. Moving to another project also means moving
the `voucher_link_key` secret, or saved links cannot be opened.
