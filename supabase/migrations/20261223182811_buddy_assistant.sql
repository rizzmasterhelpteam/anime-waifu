-- Expand existing notes in place, retaining all IDs and legacy history.
alter table public.buddy_notes drop constraint buddy_notes_note_check;
alter table public.buddy_notes add constraint buddy_notes_note_check check (length(note) between 1 and 320);

create or replace function public.buddy_memory(p_user uuid,p_action text,p_character text,p_data jsonb default '{}')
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
    perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
      update public.buddy_notes set greeted_at=now() where id=(
        select id from public.buddy_notes where user_id=p_user and scope=p_character
        and follow_up and greeted_at is null and updated_at>now()-interval '30 days'
        and not exists (select 1 from public.buddy_notes b where b.user_id=p_user and b.scope=p_character and b.greeted_at>now()-interval '1 day')
        order by updated_at desc limit 1 for update skip locked
      ) returning id::text into opener;
    end if;
    -- Compute the recap from source notes so edits and deletions take effect immediately.
    select jsonb_agg(jsonb_build_object('id',id,'note',note,'scope',scope,'followUp',follow_up)) into result
    from (
      select *,row_number() over(partition by scope order by (id=opener) desc,updated_at desc,id) as pos
      from public.buddy_history where user_id=p_user and scope in ('shared',p_character)
      and (not follow_up or updated_at>now()-interval '30 days')
    ) ranked where pos<=2;
    return jsonb_build_object('recap',coalesce(result,'[]'),'openingId',opener);
  elsif p_action='search' then
    with words as (
      select distinct w from regexp_split_to_table(lower(left(p_data->>'query',100)),'[^[:alnum:]]+') w
      where length(w)>1 and w not in ('the','and','with','that','this','what','about','have','you','your','was','for','are','how','did','can','tell','remember') limit 8
    ), matches as (
      select id,note,scope,follow_up,sum(case when lower(note) ~ ('(^|[^[:alnum:]])'||w||'([^[:alnum:]]|$)') then 3 else 1 end) score,updated_at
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
    if length(body) not between 1 and 320 or (pending and bucket='shared') then return '{"invalid":true}'; end if;
    if exists(select 1 from public.buddy_history where user_id=p_user and scope=bucket and lower(note)=lower(body) and id is distinct from target) then
      return jsonb_build_object('saved',target is null,'duplicate',true);
    end if;
  end if;
  if p_action='save' and target is null and (select count(*) from public.buddy_notes where user_id=p_user)>=240 then return '{"limit":true}'; end if;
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

-- Account-owned, one-shot reminders. All operations go through the authenticated Edge API.
create table public.buddy_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  character text not null check (character in ('seraphina','gothic_red','demon_queen')),
  message text not null check (length(message) between 1 and 180),
  kind text not null check (kind in ('reminder','follow_up','encouragement')),
  due_at timestamptz not null,
  updated_at timestamptz not null default now(),
  request_key text check (length(request_key)<=100),
  unique(user_id,request_key),
  unique(user_id,character,due_at,message)
);
create index buddy_reminders_user_due on public.buddy_reminders(user_id,due_at);
alter table public.buddy_reminders enable row level security;
revoke all on public.buddy_reminders from public,anon,authenticated;
grant all on public.buddy_reminders to service_role;

create function public.buddy_reminder(p_user uuid,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  entry public.buddy_reminders;
  reminder_id text := p_data->>'id';
  body text := trim(regexp_replace(coalesce(p_data->>'message',''),'\s+',' ','g'));
  character_id text := p_data->>'character';
  category text := coalesce(p_data->>'kind','reminder');
  due timestamptz;
  items jsonb;
begin
  if p_action='list' then
    select jsonb_agg(to_jsonb(r)-'user_id'-'request_key' order by due_at) into items
      from (select * from public.buddy_reminders where user_id=p_user and due_at>now()-interval '30 days' order by (due_at>now()) desc, due_at desc limit 100) r;
    return jsonb_build_object('reminders',coalesce(items,'[]'));
  end if;
  if p_action not in ('save','edit','delete') then raise exception 'Invalid action'; end if;
  perform pg_advisory_xact_lock(hashtextextended('reminders:'||p_user::text,0));
  if p_action in ('edit','delete') then
    select * into entry from public.buddy_reminders where user_id=p_user and id::text=reminder_id;
    if not found or entry.updated_at is distinct from (p_data->>'previous')::timestamptz then return '{"conflict":true}'; end if;
    if p_action='delete' then
      delete from public.buddy_reminders where id=entry.id;
      return '{"deleted":true}';
    end if;
    category:=entry.kind;
  else
    select * into entry from public.buddy_reminders where user_id=p_user and request_key=p_data->>'requestKey';
    if found then return jsonb_build_object('saved',true,'reminder',to_jsonb(entry)-'user_id'-'request_key'); end if;
  end if;
  begin due:=(p_data->>'dueAt')::timestamptz; exception when others then return '{"invalid":true}'; end;
  if due is null or due<=now() or due>now()+interval '366 days' or length(body) not between 1 and 180
    or character_id is null or character_id not in ('seraphina','gothic_red','demon_queen')
    or category not in ('reminder','follow_up','encouragement') then return '{"invalid":true}'; end if;
  if p_action='save' then
    delete from public.buddy_reminders where user_id=p_user and due_at<now()-interval '30 days';
    select * into entry from public.buddy_reminders where user_id=p_user and character=character_id and due_at=due and message=body;
    if found then return jsonb_build_object('saved',true,'reminder',to_jsonb(entry)-'user_id'-'request_key'); end if;
    if (select count(*) from public.buddy_reminders where user_id=p_user and due_at>now())>=50
      or (select count(*) from public.buddy_reminders where user_id=p_user and updated_at>now()-interval '1 day')>=20 then return '{"limit":true}'; end if;
    insert into public.buddy_reminders(user_id,character,message,kind,due_at,request_key)
      values(p_user,character_id,body,category,due,left(p_data->>'requestKey',100)) returning * into entry;
  else
    if exists(select 1 from public.buddy_reminders where user_id=p_user and id<>entry.id and character=character_id and due_at=due and message=body) then return '{"duplicate":true}'; end if;
    update public.buddy_reminders set character=character_id,message=body,due_at=due,updated_at=clock_timestamp()
      where id=entry.id returning * into entry;
  end if;
  return jsonb_build_object('saved',true,'reminder',to_jsonb(entry)-'user_id'-'request_key');
end $$;
revoke all on function public.buddy_reminder(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.buddy_reminder(uuid,text,jsonb) to service_role;

-- Text chat is a bounded premium fallback independent of connected voice minutes.
create table public.buddy_text_days (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  requests integer not null default 0 check(requests between 0 and 30),
  primary key(user_id,day)
);
alter table public.buddy_text_days enable row level security;
revoke all on public.buddy_text_days from public,anon,authenticated;
grant all on public.buddy_text_days to service_role;
create function public.buddy_reserve_text(p_user uuid,p_character text)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
declare allowance jsonb; remaining integer;
begin
  allowance:=public.android_commerce(p_user);
  if not coalesce((allowance->>'active')::boolean,false) or not coalesce(allowance->'ownedCharacters' ? p_character,false) then return false; end if;
  insert into public.buddy_text_days(user_id,day,requests) values(p_user,(now() at time zone 'UTC')::date,1)
    on conflict(user_id,day) do update set requests=buddy_text_days.requests+1 where buddy_text_days.requests<30
    returning requests into remaining;
  delete from public.buddy_text_days where user_id=p_user and day<(now() at time zone 'UTC')::date-7;
  return remaining is not null;
end $$;
revoke all on function public.buddy_reserve_text(uuid,text) from public,anon,authenticated;
grant execute on function public.buddy_reserve_text(uuid,text) to service_role;

-- Provider-reported usage, no chat or audio contents. Used for cost estimation.
create table public.buddy_ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  character text not null check (character in ('seraphina','gothic_red','demon_queen')),
  model text not null,
  mode text not null check(mode in ('voice','text')),
  reported jsonb not null default '{}',
  connected_ms bigint not null default 0 check(connected_ms>=0),
  recorded_at timestamptz not null default now()
);
create index buddy_ai_usage_user_date on public.buddy_ai_usage(user_id,recorded_at desc);
alter table public.buddy_ai_usage enable row level security;
revoke all on public.buddy_ai_usage from public,anon,authenticated;
grant all on public.buddy_ai_usage to service_role;

-- Administrator-only daily usage summaries for pricing analysis. The reported
-- token totals are estimates of provider activity, not invoice line items.
create view public.buddy_ai_usage_daily with (security_invoker=true) as
  select u.user_id, (u.recorded_at at time zone 'UTC')::date as day, u.character, u.model, u.mode,
    count(*) as calls, sum(u.connected_ms) as connected_ms,
    sum(t.prompt_tokens) as reported_input_tokens,
    sum(t.response_tokens) as reported_output_tokens,
    sum(t.thought_tokens) as reported_thinking_tokens
  from public.buddy_ai_usage u
  cross join lateral (
    select coalesce(sum((r->>'promptTokenCount')::bigint),0) as prompt_tokens,
      coalesce(sum(coalesce(r->>'responseTokenCount',r->>'candidatesTokenCount')::bigint),0) as response_tokens,
      coalesce(sum((r->>'thoughtsTokenCount')::bigint),0) as thought_tokens
    from jsonb_array_elements(case when u.mode='voice' then coalesce(u.reported->'reports','[]'::jsonb) else jsonb_build_array(u.reported) end) r
  ) t
  group by u.user_id,(u.recorded_at at time zone 'UTC')::date,u.character,u.model,u.mode;
revoke all on public.buddy_ai_usage_daily from public,anon,authenticated;
grant select on public.buddy_ai_usage_daily to service_role;
