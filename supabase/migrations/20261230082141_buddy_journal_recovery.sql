-- Retain the existing midnight job. Retry incomplete days only.
do $migration$
begin
  if to_regclass('cron.job') is null then return; end if;
  if exists(select from cron.job where jobname='buddy-daily-character-journal') then
    perform cron.schedule('buddy-journal-retry','15,45 0,3,9,18 * * *',$retry$
select net.http_post(
  url := (select decrypted_secret from vault.decrypted_secrets where name='buddy_project_url') || '/functions/v1/buddy-journal',
  headers := jsonb_build_object('Content-Type','application/json','x-journal-secret',
    (select decrypted_secret from vault.decrypted_secrets where name='buddy_journal_cron_secret')),
  body := '{"action":"generate","backfillMaxDays":5}'::jsonb,timeout_milliseconds := 140000
) as request_id
where (select count(distinct character_id) from public.buddy_journal_entries
       where entry_date=(now() at time zone 'UTC')::date - 1) < 3
  and not exists (select from public.buddy_journal_runs where status='running' and started_at>now()-interval '4 minutes');
$retry$);
  end if;
end $migration$;
