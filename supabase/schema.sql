-- ארנק השוברים: database part. Everything is prefixed voucher_, so it can live beside another app.
-- The public key in config.js is safe to publish: only people listed in voucher_members get in.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Key for encrypting voucher links. Created once, kept in Vault, apart from the data.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'voucher_link_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'voucher_link_key');
  end if;
  if not exists (select 1 from vault.secrets where name = 'voucher_cron_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'voucher_cron_token');
  end if;
end $$;

-- ---------- tables ----------
create table public.voucher_members (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create table public.voucher_items (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  issuer text not null check (char_length(btrim(issuer)) between 1 and 40),
  kind text not null check (kind in ('money', 'item')),
  original_amount numeric(10,2),
  balance numeric(10,2),
  used boolean not null default false,
  expires_on date,
  location text check (char_length(location) <= 200),
  redeem_at text check (char_length(redeem_at) <= 300),
  notes text check (char_length(notes) <= 1000),
  has_link boolean not null default false,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint voucher_amounts check (
    (kind = 'item' and original_amount is null and balance is null)
    or (kind = 'money' and original_amount > 0 and balance >= 0 and balance <= original_amount
        and original_amount is not null and balance is not null)
  )
);

-- Links live apart from the vouchers, encrypted, and no app user may read this table.
create table public.voucher_links (
  voucher_id uuid primary key references public.voucher_items (id) on delete cascade,
  link_enc bytea not null,
  link_mac bytea not null
);

create table public.voucher_push_subs (
  endpoint text primary key check (endpoint like 'https://%'),
  user_id uuid not null references auth.users (id) on delete cascade,
  p256dh text not null,
  auth text not null
);

create table public.voucher_reminders_sent (
  voucher_id uuid references public.voucher_items (id) on delete cascade,
  days int not null,
  expires_on date not null,
  sent_at timestamptz not null default now(),
  primary key (voucher_id, days, expires_on)
);

-- ---------- internals ----------
create function public.voucher_is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.voucher_members where user_id = auth.uid());
$$;

create function public._voucher_secret(p_name text) returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = p_name;
$$;

-- Saves a voucher. Returns {status: saved | duplicate | conflict, id}.
-- p.link: absent = leave as is, empty = remove.
create function public._voucher_save(p jsonb, p_force boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_kind text := p->>'kind';
  v_amount numeric := case when p->>'kind' = 'money' then nullif(p->>'original_amount', '')::numeric end;
  v_balance numeric := case when p->>'kind' = 'money' then coalesce(nullif(p->>'balance', '')::numeric, nullif(p->>'original_amount', '')::numeric) end;
  v_expires date := nullif(p->>'expires_on', '')::date;
  v_link text := btrim(coalesce(p->>'link', ''));
  v_mac bytea;
  v_dup uuid;
begin
  if v_link <> '' then
    if v_link !~* '^https?://[^\s<>"]+$' or char_length(v_link) > 2000 then
      raise exception 'הקישור לא תקין' using errcode = 'P0001';
    end if;
    v_mac := extensions.hmac(v_link, public._voucher_secret('voucher_link_key'), 'sha256');
  end if;

  if not coalesce(p_force, false) then
    select i.id into v_dup from public.voucher_items i
      left join public.voucher_links l on l.voucher_id = i.id
      where i.id is distinct from v_id
        and (l.link_mac = v_mac
          or (v_id is null and lower(btrim(i.issuer)) = lower(btrim(p->>'issuer')) and i.kind = v_kind
              and i.original_amount is not distinct from v_amount
              and i.expires_on is not distinct from v_expires
              and (v_kind = 'money' or lower(btrim(i.name)) = lower(btrim(p->>'name')))))
      limit 1;
    if v_dup is not null then return jsonb_build_object('status', 'duplicate', 'id', v_dup); end if;
  end if;

  if v_id is null then
    insert into public.voucher_items (name, issuer, kind, original_amount, balance, expires_on, location, redeem_at, notes)
    values (btrim(p->>'name'), btrim(p->>'issuer'), v_kind, v_amount, v_balance, v_expires,
            nullif(btrim(p->>'location'), ''), nullif(btrim(p->>'redeem_at'), ''), nullif(btrim(p->>'notes'), ''))
    returning id into v_id;
  else
    update public.voucher_items set
      name = btrim(p->>'name'), issuer = btrim(p->>'issuer'), kind = v_kind,
      original_amount = v_amount, balance = v_balance, expires_on = v_expires,
      used = case when v_kind = 'item' then used else false end,
      location = nullif(btrim(p->>'location'), ''), redeem_at = nullif(btrim(p->>'redeem_at'), ''),
      notes = nullif(btrim(p->>'notes'), ''), version = version + 1, updated_at = now()
    where id = v_id and version = (p->>'version')::int;
    if not found then return jsonb_build_object('status', 'conflict', 'id', v_id); end if;
  end if;

  if p ? 'link' then
    if v_link = '' then
      delete from public.voucher_links where voucher_id = v_id;
    else
      insert into public.voucher_links (voucher_id, link_enc, link_mac)
      values (v_id, extensions.pgp_sym_encrypt(v_link, public._voucher_secret('voucher_link_key'), 'cipher-algo=aes256'), v_mac)
      on conflict (voucher_id) do update set link_enc = excluded.link_enc, link_mac = excluded.link_mac;
    end if;
    update public.voucher_items set has_link = (v_link <> '') where id = v_id;
  end if;
  return jsonb_build_object('status', 'saved', 'id', v_id);
end $$;

-- Used by the private scan page only (through the owner's own database connection).
create function public._voucher_add_scanned(p_base64 text, p_force boolean default false) returns jsonb
language sql security definer set search_path = '' as $$
  select public._voucher_save((convert_from(decode(p_base64, 'base64'), 'utf8')::jsonb) - 'id', p_force);
$$;

-- ---------- what the app may call ----------
create function public.voucher_save(p jsonb, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.voucher_is_member() then raise exception 'permission denied' using errcode = '42501'; end if;
  return public._voucher_save(p, p_force);
end $$;

-- Sets what is left. If the other person changed the voucher meanwhile, nothing is saved.
create function public.voucher_set_left(p_id uuid, p_version int, p_balance numeric, p_used boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_version int;
begin
  if not public.voucher_is_member() then raise exception 'permission denied' using errcode = '42501'; end if;
  update public.voucher_items set
    balance = case when kind = 'money' then p_balance end,
    used = case when kind = 'item' then coalesce(p_used, false) else false end,
    version = version + 1, updated_at = now()
  where id = p_id and version = p_version returning version into v_version;
  if v_version is null then return jsonb_build_object('status', 'conflict'); end if;
  return jsonb_build_object('status', 'saved', 'version', v_version);
end $$;

create function public.voucher_open_link(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not public.voucher_is_member() then raise exception 'permission denied' using errcode = '42501'; end if;
  return (select extensions.pgp_sym_decrypt(link_enc, public._voucher_secret('voucher_link_key'))
          from public.voucher_links where voucher_id = p_id);
end $$;

create function public.voucher_delete(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.voucher_is_member() then raise exception 'permission denied' using errcode = '42501'; end if;
  delete from public.voucher_items where id = p_id;
end $$;

create function public.voucher_push_on(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.voucher_is_member() then raise exception 'permission denied' using errcode = '42501'; end if;
  insert into public.voucher_push_subs values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

create function public.voucher_push_off(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.voucher_push_subs where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- ---------- reminders (called only by the server function) ----------
-- 30 days and 7 days before expiry. A missed day is made up for; a voucher added late gets only what is still ahead.
create function public.voucher_due_reminders(p_today date default (now() at time zone 'Asia/Jerusalem')::date)
returns table (voucher_id uuid, name text, kind text, balance numeric, expires_on date, days int)
language sql stable security definer set search_path = '' as $$
  select i.id, i.name, i.kind, i.balance, i.expires_on, d.days
  from public.voucher_items i
  join (values (30, 8), (7, 0)) as d(days, until_days) on true
  where i.expires_on is not null
    and (case when i.kind = 'money' then i.balance > 0 else not i.used end)
    and i.expires_on - p_today between d.until_days and d.days
    and (i.created_at at time zone 'Asia/Jerusalem')::date <= i.expires_on - d.days
    and not exists (select 1 from public.voucher_reminders_sent s
                    where s.voucher_id = i.id and s.days = d.days and s.expires_on = i.expires_on);
$$;

create function public.voucher_server_secret(p_name text) returns text
language sql stable security definer set search_path = '' as $$
  select public._voucher_secret(p_name) where p_name in ('voucher_cron_token', 'voucher_vapid');
$$;

create function public.voucher_store_vapid(p_value text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public._voucher_secret('voucher_vapid') is null then perform vault.create_secret(p_value, 'voucher_vapid'); end if;
end $$;

create function public.voucher_push_public_key() returns text
language sql stable security definer set search_path = '' as $$
  select (public._voucher_secret('voucher_vapid')::jsonb)->>'publicKey' where public.voucher_is_member();
$$;

-- ---------- access ----------
alter table public.voucher_members enable row level security;
alter table public.voucher_items enable row level security;
alter table public.voucher_links enable row level security;
alter table public.voucher_push_subs enable row level security;
alter table public.voucher_reminders_sent enable row level security;

revoke all on public.voucher_members, public.voucher_items, public.voucher_links,
  public.voucher_push_subs, public.voucher_reminders_sent from public, anon, authenticated;
grant select on public.voucher_items to authenticated;
grant all on public.voucher_items, public.voucher_push_subs, public.voucher_reminders_sent to service_role;
create policy voucher_items_read on public.voucher_items for select to authenticated using ((select public.voucher_is_member()));

revoke execute on function public.voucher_is_member(), public._voucher_secret(text), public._voucher_save(jsonb, boolean),
  public._voucher_add_scanned(text, boolean), public.voucher_save(jsonb, boolean),
  public.voucher_set_left(uuid, int, numeric, boolean), public.voucher_open_link(uuid), public.voucher_delete(uuid),
  public.voucher_push_on(text, text, text), public.voucher_push_off(text), public.voucher_due_reminders(date),
  public.voucher_server_secret(text), public.voucher_store_vapid(text), public.voucher_push_public_key()
  from public, anon, authenticated, service_role;
grant execute on function public.voucher_is_member(), public.voucher_save(jsonb, boolean),
  public.voucher_set_left(uuid, int, numeric, boolean), public.voucher_open_link(uuid), public.voucher_delete(uuid),
  public.voucher_push_on(text, text, text), public.voucher_push_off(text), public.voucher_push_public_key() to authenticated;
grant execute on function public.voucher_due_reminders(date), public.voucher_server_secret(text),
  public.voucher_store_vapid(text) to service_role;

alter publication supabase_realtime add table public.voucher_items;
