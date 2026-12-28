-- What ran once in the shared kids-bank project, after schema.sql: access for the two parents, and the hourly check.
insert into public.voucher_members select user_id from public.members;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('voucher-remind', '0 * * * *', $job$
  select net.http_post(
    url := 'https://plywfrfmidioxfkdibsp.supabase.co/functions/v1/voucher-remind',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-voucher-token', public._voucher_secret('voucher_cron_token')),
    body := '{}'::jsonb, timeout_milliseconds := 20000);
$job$);
