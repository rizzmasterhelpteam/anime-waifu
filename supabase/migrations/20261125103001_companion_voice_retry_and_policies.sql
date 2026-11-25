create function public.consume_companion_voice_quota(p_user_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  requested_at timestamptz := clock_timestamp();
  current_minute timestamptz := date_trunc('minute', requested_at);
  current_day date := (requested_at at time zone 'UTC')::date;
  granted boolean;
  limits companion_private.request_limits%rowtype;
  retry_at timestamptz := requested_at;
begin
  insert into companion_private.request_limits as q
    (user_id, minute_start, minute_count, day_start, day_count)
  values (p_user_id, current_minute, 1, current_day, 1)
  on conflict (user_id) do update set
    minute_start = current_minute,
    minute_count = case when q.minute_start = current_minute then q.minute_count + 1 else 1 end,
    day_start = current_day,
    day_count = case when q.day_start = current_day then q.day_count + 1 else 1 end
  where (q.minute_start <> current_minute or q.minute_count < 20)
    and (q.day_start <> current_day or q.day_count < 100)
  returning true into granted;

  if granted then
    return jsonb_build_object('allowed', true);
  end if;

  select * into strict limits from companion_private.request_limits where user_id = p_user_id;
  if limits.minute_start = current_minute and limits.minute_count >= 20 then
    retry_at := current_minute + interval '1 minute';
  end if;
  if limits.day_start = current_day and limits.day_count >= 100 then
    retry_at := greatest(retry_at, (current_day + 1)::timestamp at time zone 'UTC');
  end if;
  return jsonb_build_object('allowed', false, 'retry_after',
    greatest(1, ceil(extract(epoch from (retry_at - clock_timestamp())))::integer));
end;
$$;

revoke all on function public.consume_companion_voice_quota(uuid) from public, anon, authenticated;
grant execute on function public.consume_companion_voice_quota(uuid) to service_role;

create policy registered_companion_profile on public.profiles as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'is_anonymous') is distinct from 'true')
  with check ((select auth.jwt() ->> 'is_anonymous') is distinct from 'true');
create policy registered_companion_preferences on public.companion_preferences as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'is_anonymous') is distinct from 'true')
  with check ((select auth.jwt() ->> 'is_anonymous') is distinct from 'true');
create policy registered_companion_conversations on public.conversations as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'is_anonymous') is distinct from 'true')
  with check ((select auth.jwt() ->> 'is_anonymous') is distinct from 'true');
create policy registered_companion_messages on public.messages as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'is_anonymous') is distinct from 'true')
  with check ((select auth.jwt() ->> 'is_anonymous') is distinct from 'true');
