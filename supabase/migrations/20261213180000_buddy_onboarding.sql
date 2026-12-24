create table public.buddy_onboarding (
  user_id uuid primary key references auth.users on delete cascade,
  completed_at timestamptz,
  preview_day date,
  preview_count integer not null default 0,
  last_preview timestamptz
);
alter table public.buddy_onboarding enable row level security;
revoke all on public.buddy_onboarding from public, anon, authenticated;
grant select,insert,update on public.buddy_onboarding to service_role;

create function public.buddy_finish_onboarding(p_user uuid,p_answers text[],p_save boolean)
returns void language plpgsql set search_path=public,pg_temp as $$
declare position integer;
declare label text;
declare answer text;
begin
  if cardinality(p_answers) is distinct from 5 or exists(
    select 1 from unnest(p_answers) with ordinality item(text_value,position)
    where text_value is null or length(text_value)>case when item.position=1 then 32 else 80 end
  ) then raise exception 'Invalid answers'; end if;
  insert into public.buddy_onboarding(user_id,completed_at) values(p_user,now())
  on conflict(user_id) do update set completed_at=excluded.completed_at
  where buddy_onboarding.completed_at is null;
  if not found or not p_save then return; end if;
  for position in 1..5 loop
    answer:=trim(p_answers[position]);
    if answer='' then continue; end if;
    label:=(array['Preferred name','Conversation goal','Preferred tone','Recent accomplishment','Ask about next time'])[position];
    insert into public.buddy_notes(user_id,scope,note,follow_up)
    values(p_user,case when position=1 then 'shared' else 'seraphina' end,label||': '||answer,position=5)
    on conflict do nothing;
  end loop;
end $$;

create function public.buddy_reserve_intro(p_user uuid)
returns boolean language plpgsql set search_path=public,pg_temp as $$
declare today date:=(now() at time zone 'UTC')::date;
begin
  insert into public.buddy_onboarding(user_id,preview_day,preview_count,last_preview)
    values(p_user,today,1,now())
  on conflict(user_id) do update set
    preview_day=today,
    preview_count=case when buddy_onboarding.preview_day=today then buddy_onboarding.preview_count+1 else 1 end,
    last_preview=now()
  where (buddy_onboarding.preview_day is distinct from today or buddy_onboarding.preview_count<4)
    and (buddy_onboarding.last_preview is null or buddy_onboarding.last_preview<now()-interval '10 seconds')
    and buddy_onboarding.completed_at is null;
  return found;
end $$;

revoke all on function public.buddy_finish_onboarding(uuid,text[],boolean),public.buddy_reserve_intro(uuid) from public,anon,authenticated;
grant execute on function public.buddy_finish_onboarding(uuid,text[],boolean),public.buddy_reserve_intro(uuid) to service_role;
