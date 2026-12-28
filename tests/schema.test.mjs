import { test } from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite"; import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
const A="00000000-0000-0000-0000-00000000000a",B="00000000-0000-0000-0000-00000000000b",X="00000000-0000-0000-0000-00000000000c";
const db=new PGlite({extensions:{pgcrypto}});
await db.exec(`create role anon; create role authenticated; create role service_role;
create schema extensions; grant usage on schema extensions to public; create schema auth; create schema vault; grant usage on schema auth to public;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid',true),'')::uuid $$;
create table vault.secrets(name text, v text); create view vault.decrypted_secrets as select name, v as decrypted_secret from vault.secrets;
create function vault.create_secret(a text,b text) returns void language sql as $$ insert into vault.secrets values(b,a) $$;
create publication supabase_realtime;
alter default privileges in schema public grant all on functions to anon,authenticated,service_role;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
insert into auth.users values('${A}'),('${B}'),('${X}');`);
await db.exec(readFileSync(new URL("../supabase/schema.sql",import.meta.url),"utf8"));
await db.exec(`insert into public.voucher_members values('${A}'),('${B}')`);
async function as(uid,q,p=[],role="authenticated"){await db.exec(`select set_config('t.uid','${uid||""}',false); set role ${role}`);try{return (await db.query(q,p)).rows}finally{await db.exec("reset role")}}
const save=(u,o,f=false)=>as(u,"select public.voucher_save($1::jsonb,$2) r",[JSON.stringify(o),f]).then(r=>r[0].r);
const base={name:"יום הולדת",issuer:"BUYME",kind:"money",original_amount:"300",expires_on:"2027-06-01",link:"https://buyme.example/x?c=SECRET99"};
let id;
test("both members see it; outsider and anon do not",async()=>{
  const r=await save(A,base);assert.equal(r.status,"saved");id=r.id;
  assert.equal((await as(B,"select * from public.voucher_items")).length,1);
  assert.equal((await as(X,"select * from public.voucher_items")).length,0);
  await assert.rejects(save(X,base));
  await assert.rejects(as(null,"select * from public.voucher_items",[],"anon"));
  await assert.rejects(as(null,"select public.voucher_save('{}'::jsonb)",[],"anon"));
});
test("link is encrypted and only members open it",async()=>{
  const raw=(await db.query("select encode(link_enc,'escape') e from public.voucher_links")).rows[0].e;assert.ok(!raw.includes("SECRET99"));
  assert.equal((await as(B,"select public.voucher_open_link($1) l",[id]))[0].l,base.link);
  await assert.rejects(as(X,"select public.voucher_open_link($1)",[id]));
  await assert.rejects(as(A,"select * from public.voucher_links"));
  for(const f of ["_voucher_secret('voucher_link_key')","voucher_server_secret('voucher_cron_token')","_voucher_add_scanned('e30=')","voucher_due_reminders()"]) await assert.rejects(as(A,"select public."+f),f);
  await assert.rejects(save(A,{...base,link:"javascript:alert(1)"}));
});
test("duplicates warn and can be forced",async()=>{
  assert.equal((await save(B,{...base,name:"אחר",original_amount:"50"})).status,"duplicate");
  assert.equal((await save(B,{...base,link:""})).status,"duplicate");
  const r=await save(B,{...base,link:""},true);assert.equal(r.status,"saved");
  await as(A,"select public.voucher_delete($1)",[r.id]);
});
test("balance limits and simultaneous change",async()=>{
  const left=(u,v,b)=>as(u,"select public.voucher_set_left($1,$2,$3,null) r",[id,v,b]).then(r=>r[0].r);
  assert.equal((await left(A,1,"120")).status,"saved");assert.equal((await left(B,1,"200")).status,"conflict");
  await assert.rejects(left(A,2,"-1"));await assert.rejects(left(A,2,"301"));
  assert.equal(Number((await as(B,"select balance from public.voucher_items"))[0].balance),120);
  assert.equal((await save(A,{...base,id,version:2,balance:"120",link:undefined,name:"חדש"})).status,"saved");
  assert.equal((await as(B,"select public.voucher_open_link($1) l",[id]))[0].l,base.link);
});
test("scan path",async()=>{
  const b=Buffer.from(JSON.stringify({name:"סריקה'; drop",issuer:"הייטקזון",kind:"item",link:"https://h.example/1"})).toString("base64");
  assert.equal((await db.query("select public._voucher_add_scanned($1) r",[b])).rows[0].r.status,"saved");
  assert.equal((await as(B,"select * from public.voucher_items where has_link")).length,2);
});
test("reminders",async()=>{
  await db.exec("delete from public.voucher_items");
  const add=async(exp,created,bal=10)=>(await db.query(`insert into public.voucher_items(name,issuer,kind,original_amount,balance,expires_on,created_at) values('x','y','money',10,$1,$2,$3) returning id`,[bal,exp,created])).rows[0].id;
  const v=await add("2027-03-31","2027-01-01T10:00Z");await add("2027-03-31","2027-01-01T10:00Z",0);
  const late=await add("2027-03-31","2027-03-10T10:00Z");
  const due=async d=>(await as(null,"select voucher_id,days from public.voucher_due_reminders($1)",[d],"service_role"));
  assert.equal((await due("2027-02-28")).length,0);
  assert.deepEqual(await due("2027-03-01"),[{voucher_id:v,days:30}]);
  assert.equal((await due("2027-03-03")).length,1);
  await db.query("insert into public.voucher_reminders_sent values($1,30,'2027-03-31')",[v]);assert.equal((await due("2027-03-03")).length,0);
  const w=await due("2027-03-24");assert.deepEqual(w.map(r=>r.voucher_id).sort(),[v,late].sort());assert.ok(w.every(r=>r.days===7));
  assert.equal((await due("2027-04-01")).length,0);
});
