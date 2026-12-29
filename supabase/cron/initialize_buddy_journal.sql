-- Run once after the v1 seed in the Anime Buddy project. Keep credentials in Vault.
update public.buddy_character_backstories
set status='approved',approved_by='anime-buddy-v1-release',approved_at=now()
where version=1 and status='draft' and created_by='draft_review';

do $$
begin
  if not exists(select 1 from vault.secrets where name='buddy_project_url') then
    perform vault.create_secret('https://kzagpsiqmpxohpwjlmuo.supabase.co','buddy_project_url');
  end if;
  if not exists(select 1 from vault.secrets where name='buddy_journal_cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'buddy_journal_cron_secret');
  end if;
end $$;

-- Only the service role can check a submitted digest. No secret leaves the database in the result.
create or replace function public.buddy_check_schedule(p_digest text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from vault.decrypted_secrets
    where name='buddy_journal_cron_secret' and length(decrypted_secret)>=32
    and encode(sha256(convert_to(decrypted_secret,'UTF8')),'hex')=p_digest)
$$;
revoke all on function public.buddy_check_schedule(text) from public, anon, authenticated;
grant execute on function public.buddy_check_schedule(text) to service_role;
