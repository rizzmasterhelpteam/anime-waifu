-- DO NOT RUN UNTIL BACKSTORIES, SIMULATION RESULTS, AND COST ESTIMATE ARE APPROVED.
-- Schedules the global daily character journal run at 00:00 UTC to generate the
-- previous UTC day's fictional entries for Seraphina, Crimson, and Demon Queen.
--
-- Prerequisites (configure once in Supabase Dashboard / SQL Editor):
--   1. Deploy Edge Function `buddy-journal` with secret `JOURNAL_CRON_SECRET`
--      (random 32+ byte secret) and existing `GEMINI_API_KEY`.
--   2. Store Vault secrets (never commit real secrets to git):
--        select vault.create_secret('https://kzagpsiqmpxohpwjlmuo.supabase.co', 'buddy_project_url');
--        select vault.create_secret('<YOUR_RANDOM_JOURNAL_CRON_SECRET>', 'buddy_journal_cron_secret');
--   3. Insert and explicitly approve v1 backstories in public.buddy_character_backstories.
--   4. Ensure extensions `pg_cron` and `pg_net` are enabled in schema `extensions`.
--
-- Security note: using a dedicated `buddy_journal_cron_secret` (instead of the
-- Supabase service_role key) limits exposure while `net.http_request_queue` waits.

create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

-- Replace any existing schedule cleanly (idempotent).
select cron.unschedule('buddy-daily-character-journal')
where exists (
  select 1 from cron.job where jobname = 'buddy-daily-character-journal'
);

select cron.schedule(
  'buddy-daily-character-journal',
  '0 0 * * *', -- 00:00 UTC daily: generates previous UTC day
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'buddy_project_url')
           || '/functions/v1/buddy-journal',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Journal-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'buddy_journal_cron_secret')
    ),
    body := jsonb_build_object(
      'action', 'generate',
      'backfillMaxDays', 5
    ),
    timeout_milliseconds := 60000
  ) as request_id;
  $$
);
