-- Enable after initialize_buddy_journal.sql and the authenticated buddy-journal deployment.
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
    timeout_milliseconds := 140000
  ) as request_id;
  $$
);
