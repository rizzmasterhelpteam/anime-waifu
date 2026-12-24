-- The Android APIs authenticate the caller and supply the account id.
create table public.buddy_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  scope text not null check (scope in ('shared','seraphina','gothic_red','demon_queen')),
  note text not null check (length(note) between 1 and 160),
  follow_up boolean not null default false,
  updated_at timestamptz not null default now(),
  greeted_at timestamptz,
  check (not follow_up or scope <> 'shared')
);
create unique index buddy_notes_distinct on public.buddy_notes(user_id, scope, lower(note));
create index buddy_notes_recent on public.buddy_notes(user_id, scope, updated_at desc);
alter table public.buddy_notes enable row level security;
revoke all on public.buddy_notes from public, anon, authenticated;
grant all on public.buddy_notes to service_role;

-- Keep existing shared notes in place for older clients. Use content-based ids
-- so deleting one never shifts another note's id.
create view public.buddy_history with (security_invoker=true) as
  select user_id,id::text,scope,note,follow_up,updated_at,greeted_at from public.buddy_notes
  union all
  select user_id,'old-'||md5(n),'shared',n,false,'epoch'::timestamptz,null
    from public.companion_memory cross join lateral unnest(string_to_array(notes,E'\n')) n
    where trim(n)<>'';
revoke all on public.buddy_history from public, anon, authenticated;
grant select on public.buddy_history to service_role;
grant select,update on public.companion_memory to service_role;

create function public.buddy_memory(p_user uuid,p_action text,p_character text,p_data jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  target text := p_data->>'id';
  body text := trim(regexp_replace(coalesce(p_data->>'note',''),'\s+',' ','g'));
  bucket text := case when p_data->>'kind'='shared' then 'shared' else p_character end;
  pending boolean := coalesce(p_data->>'kind'='follow_up',false);
  old_row public.buddy_history;
  result jsonb;
  opener text;
begin
  if p_character is null or p_character not in ('seraphina','gothic_red','demon_queen') then
    raise exception 'Invalid character';
  end if;
  if p_action not in ('list','edit','delete') and not exists (
    select 1 from public.android_memberships where user_id=p_user and expires_at>now()
    and state in ('SUBSCRIPTION_STATE_ACTIVE','SUBSCRIPTION_STATE_CANCELED','SUBSCRIPTION_STATE_IN_GRACE_PERIOD')
  ) then return '{"denied":true}'; end if;

  if p_action='list' then
    select jsonb_agg(to_jsonb(h)-'user_id'-'greeted_at' order by updated_at desc,id) into result
      from public.buddy_history h where user_id=p_user;
    return jsonb_build_object('notes',coalesce(result,'[]'));
  elsif p_action in ('start','resume') then
    if p_action='start' then
      update public.buddy_notes set greeted_at=now() where id=(
        select id from public.buddy_notes where user_id=p_user and scope=p_character
        and follow_up and greeted_at is null and updated_at>now()-interval '7 days'
        order by updated_at desc limit 1 for update skip locked
      ) returning id::text into opener;
    end if;
    -- Compute the recap from source notes so edits and deletions take effect immediately.
    select jsonb_agg(jsonb_build_object('id',id,'note',note,'scope',scope,'followUp',follow_up)) into result
    from (
      select *,row_number() over(partition by scope order by (id=opener) desc,updated_at desc,id) as pos
      from public.buddy_history where user_id=p_user and scope in ('shared',p_character)
      and (not follow_up or updated_at>now()-interval '7 days')
    ) ranked where pos<=2;
    return jsonb_build_object('recap',coalesce(result,'[]'),'openingId',opener);
  elsif p_action='search' then
    with words as (
      select distinct w from regexp_split_to_table(lower(left(p_data->>'query',100)),'[^[:alnum:]]+') w
      where length(w)>1 limit 8
    ), matches as (
      select id,note,scope,follow_up,count(*) score,updated_at
      from public.buddy_history join words on strpos(lower(note),w)>0
      where user_id=p_user and scope in ('shared',p_character)
      group by id,note,scope,follow_up,updated_at order by score desc,updated_at desc limit 3
    ) select jsonb_agg(to_jsonb(m)-'score' order by score desc,updated_at desc) into result from matches m;
    return jsonb_build_object('matches',coalesce(result,'[]'));
  end if;

  if p_action is null or p_action not in ('edit','save','delete','forget') then raise exception 'Invalid action'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
  if p_action<>'save' or target is not null then
    select * into old_row from public.buddy_history where user_id=p_user and id=target
      and (p_action in ('edit','delete') or scope in ('shared',p_character));
    if not found or old_row.note is distinct from (p_data->>'previous') then return '{"conflict":true}'; end if;
    bucket:=old_row.scope;
    if p_action='edit' then pending:=old_row.follow_up; end if;
  end if;
  if p_action in ('save','edit') then
    if length(body) not between 1 and 160 or (pending and bucket='shared') then return '{"invalid":true}'; end if;
    if exists(select 1 from public.buddy_history where user_id=p_user and scope=bucket and lower(note)=lower(body) and id is distinct from target) then
      return jsonb_build_object('saved',target is null,'duplicate',true);
    end if;
  end if;
  if target like 'old-%' then
    update public.companion_memory set notes=coalesce(array_to_string(
      case when p_action in ('delete','forget') then array_remove(string_to_array(notes,E'\n'),old_row.note)
      else array_replace(string_to_array(notes,E'\n'),old_row.note,body) end,E'\n'),'')
    where user_id=p_user and old_row.note=any(string_to_array(notes,E'\n'));
    if not found then return '{"conflict":true}'; end if;
  elsif p_action in ('delete','forget') then
    delete from public.buddy_notes where user_id=p_user and id::text=target;
  elsif target is not null then
    update public.buddy_notes set note=body,follow_up=pending,updated_at=now(),greeted_at=null
      where user_id=p_user and id::text=target and (body<>note or pending<>follow_up);
  else
    insert into public.buddy_notes(user_id,scope,note,follow_up) values(p_user,bucket,body,pending);
  end if;
  return jsonb_build_object('saved',p_action in ('save','edit'),'deleted',p_action in ('delete','forget'));
end $$;
revoke all on function public.buddy_memory(uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.buddy_memory(uuid,text,text,jsonb) to service_role;
