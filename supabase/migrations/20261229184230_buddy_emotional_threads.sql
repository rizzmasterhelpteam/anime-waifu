-- A disagreement is independent of the five rotating call summaries.
-- Reuse existing owner-scoped RLS and the service-only memory RPC.
alter table public.buddy_continuity
  add column unresolved_reason text check(length(unresolved_reason) between 1 and 160),
  add column revision uuid not null default gen_random_uuid();

create or replace function public.buddy_memory(p_user uuid,p_action text,p_character text,p_data jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  target text := p_data->>'id';
  body text := trim(regexp_replace(coalesce(p_data->>'note',''),'\s+',' ','g'));
  bucket text := case when p_data->>'kind'='shared' then 'shared' else p_character end;
  pending boolean := coalesce(p_data->>'kind'='follow_up',false);
  old_row public.buddy_recall;
  result jsonb;
  opener text;
  continuity public.buddy_continuity;
  reason text := nullif(left(trim(regexp_replace(coalesce(p_data->>'reason',''),'\s+',' ','g')),160),'');
  repaired boolean := coalesce(p_data->>'cause'='reconciliation',false);
  mood_name text := p_data->>'mood';
  checkpoint text := trim(regexp_replace(coalesce(p_data->>'summary',''),'\s+',' ','g'));
  strength numeric;
  recent jsonb;
  session_key text := p_data->>'callId';
begin
  if p_character is null or p_character not in ('seraphina','gothic_red','demon_queen') then
    raise exception 'Invalid character';
  end if;
  if p_action not in ('list','edit','delete','clear') and not exists (
    select 1 from public.android_memberships where user_id=p_user and expires_at>now()
    and state in ('SUBSCRIPTION_STATE_ACTIVE','SUBSCRIPTION_STATE_CANCELED','SUBSCRIPTION_STATE_IN_GRACE_PERIOD')
  ) then return '{"denied":true}'; end if;

  if p_action in ('save','edit','delete','forget','checkpoint','clear','start') then
    perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
  end if;
  -- Edits invalidate delayed relay writes, including final call summaries.
  if p_action='checkpoint' and p_data ? 'revision' and not exists (
    select 1 from public.buddy_continuity where user_id=p_user and character_id=p_character
      and revision::text=p_data->>'revision'
  ) then return '{"conflict":true}'; end if;
  if p_action in ('edit','delete','forget') and target like 'mood-%' then
    if p_action='edit' and length(body) not between 1 and 160 then return '{"invalid":true}'; end if;
    update public.buddy_continuity
      set unresolved_reason=case when p_action='edit' then body end,
          mood=case when p_action='edit' then 'annoyed' else 'neutral' end,
          cause=case when p_action='edit' then 'disagreement' else 'reconciliation' end,
          revision=gen_random_uuid(),mood_at=now()
      where user_id=p_user and 'mood-'||character_id=target
        and unresolved_reason=p_data->>'previous' and (p_action<>'forget' or character_id=p_character);
    if not found then return '{"conflict":true}'; end if;
    return jsonb_build_object('saved',p_action='edit','deleted',p_action<>'edit');
  end if;
  if p_action='clear' then
    if p_data->'confirm' is distinct from 'true'::jsonb then return '{"invalid":true}'; end if;
    delete from public.buddy_notes where user_id=p_user;
    update public.companion_memory set notes='',recap='',recap_expires_at=now() where user_id=p_user;
    delete from public.buddy_continuity where user_id=p_user;
    delete from public.buddy_journal_user_state where user_id=p_user;
    return '{"cleared":true}';
  elsif p_action='checkpoint' then
    if repaired then mood_name:='neutral'; end if;
    if mood_name is null and p_data->>'cause'='disagreement' and reason is not null then mood_name:='annoyed'; end if;
    if (mood_name is null and checkpoint='' and body='') or length(checkpoint)>320 or length(body)>160 or
       (checkpoint<>'' and (session_key is null or session_key !~ '^[a-zA-Z0-9_-]{8,80}$')) or
       (mood_name is not null and mood_name not in ('neutral','warm','excited','proud','annoyed','concerned','shy')) then
      return '{"invalid":true}';
    end if;
    select * into continuity from public.buddy_continuity where user_id=p_user and character_id=p_character;
    -- A smile, different subject, scripted performance or arbitrary neutral
    -- reading must not silently repair an outstanding disagreement.
    if mood_name is not null and (continuity.unresolved_reason is null or repaired
        or (mood_name='annoyed' and p_data->>'cause'='disagreement' and reason is not null)) then
      if repaired then
        reason:=null;
        if mood_name='annoyed' then mood_name:='neutral'; end if;
      elsif mood_name='annoyed' and p_data->>'cause'='disagreement' then
        reason:=coalesce(reason,continuity.unresolved_reason,'An earlier disagreement is still unsettled. The details are uncertain.');
      else
        reason:=null;
      end if;
      insert into public.buddy_continuity(user_id,character_id,mood,cause,mood_at,unresolved_reason)
      values(p_user,p_character,mood_name,case when mood_name <> 'neutral' and p_data->>'cause'
        in ('banter','success','setback','surprise','kindness','disagreement','reconciliation') then p_data->>'cause' end,now(),reason)
      on conflict (user_id,character_id) do update set mood=excluded.mood,cause=excluded.cause,
        mood_at=now(),unresolved_reason=excluded.unresolved_reason;
    end if;
    if checkpoint<>'' and not exists (
      select 1 from public.buddy_notes where user_id=p_user and scope=p_character
        and lower(note)=lower(checkpoint) and call_key is distinct from session_key
    ) then
      insert into public.buddy_notes(user_id,scope,note,call_key,updated_at)
        values(p_user,p_character,checkpoint,session_key,clock_timestamp())
        on conflict (user_id,scope,call_key) where call_key is not null
        do update set note=excluded.note,updated_at=clock_timestamp() where buddy_notes.note<>excluded.note;
      delete from public.buddy_notes where id in (
        select id from public.buddy_notes where user_id=p_user and scope=p_character and call_key is not null
        order by updated_at desc,id offset 5);
    end if;
    -- Explicit requests missed by the live note tool stay character-local.
    -- Reuse the same limits, validation and duplicate protection as manual notes.
    if body<>'' then
      result:=public.buddy_memory(p_user,'save',p_character,jsonb_build_object('kind','personal','note',body));
    end if;
    return jsonb_build_object('saved',true,'noteSaved',result->'saved','unresolved',exists(
      select 1 from public.buddy_continuity where user_id=p_user and character_id=p_character and unresolved_reason is not null));
  elsif p_action='list' then
    select jsonb_agg((to_jsonb(h)-'user_id'-'greeted_at'-'is_summary') || jsonb_build_object('summary',is_summary) order by updated_at desc,id) into result
      from public.buddy_recall h where user_id=p_user;
    select jsonb_agg(jsonb_build_object('id','mood-'||character_id,'scope',character_id,
      'note',unresolved_reason,'unresolved',true,'updated_at',mood_at) order by mood_at desc) into recent
      from public.buddy_continuity where user_id=p_user and unresolved_reason is not null;
    return jsonb_build_object('notes',coalesce(recent,'[]')||coalesce(result,'[]'));
  elsif p_action in ('start','resume') then
    if p_action='start' then
      insert into public.buddy_continuity(user_id,character_id,opening)
        values(p_user,p_character,floor(random()*6)::integer)
        on conflict(user_id,character_id) do update set opening=(buddy_continuity.opening+1)%6;
      update public.buddy_notes set greeted_at=now() where id=(
        select id from public.buddy_notes where user_id=p_user and scope=p_character
        and follow_up and greeted_at is null and updated_at>now()-interval '30 days'
        and not exists (select 1 from public.buddy_notes b where b.user_id=p_user and b.scope=p_character and b.greeted_at>now()-interval '1 day')
        order by updated_at desc limit 1 for update skip locked
      ) returning id::text into opener;
    end if;
    if p_action='resume' then
      insert into public.buddy_continuity(user_id,character_id) values(p_user,p_character)
        on conflict(user_id,character_id) do nothing;
    end if;
    -- Compute the recap from source notes so edits and deletions take effect immediately.
    select jsonb_agg(jsonb_build_object('id',id,'note',note,'scope',scope,'followUp',follow_up)) into result
    from (
      select *,row_number() over(partition by scope order by (id=opener) desc,updated_at desc,id) as pos
      from public.buddy_recall where user_id=p_user and scope in ('shared',p_character)
      and not is_summary and (not follow_up or updated_at>now()-interval '30 days')
    ) ranked where pos<=6;
    select * into continuity from public.buddy_continuity where user_id=p_user and character_id=p_character;
    -- Use elapsed time, never number of reconnects, for mood decay.
    strength:=greatest(0,least(1,1-extract(epoch from (now()-continuity.mood_at))/
      (case when continuity.mood='annoyed' then 10800 else 43200 end)));
    select jsonb_agg(jsonb_build_object('id',id,'note',note,'date',updated_at) order by updated_at desc)
      into recent from public.buddy_recall where user_id=p_user and scope=p_character and is_summary
        and updated_at>now()-interval '30 days';
    return jsonb_build_object('revision',continuity.revision,'recap',coalesce(result,'[]'),'openingId',opener,'recent',coalesce(recent,'[]'),'opening',continuity.opening,
      'emotion',case when continuity.unresolved_reason is not null then
        jsonb_build_object('id','mood-'||p_character,'mood','annoyed','cause','disagreement',
          'reason',continuity.unresolved_reason,'unresolved',true,'intensity',greatest(.5,round(strength,2)))
        when strength>0.08 and continuity.mood<>'neutral' then jsonb_build_object('mood',continuity.mood,'cause',continuity.cause,'intensity',round(strength,2)) end);
  elsif p_action='search' then
    with words as (
      select distinct w from regexp_split_to_table(lower(left(p_data->>'query',100)),'[^[:alnum:]]+') w
      where length(w)>1 and w not in ('the','and','with','that','this','what','about','have','you','your','was','for','are','how','did','can','tell','remember') limit 8
    ), matches as (
      select id,note,scope,follow_up,sum(case when lower(note) ~ ('(^|[^[:alnum:]])'||w||'([^[:alnum:]]|$)') then 3 else 1 end) score,updated_at
      from public.buddy_recall join words on strpos(lower(note),w)>0
      where user_id=p_user and scope in ('shared',p_character)
      group by id,note,scope,follow_up,updated_at order by score desc,updated_at desc limit 3
    ) select jsonb_agg(to_jsonb(m)-'score' order by score desc,updated_at desc) into result from matches m;
    return jsonb_build_object('matches',coalesce(result,'[]'));
  end if;

  if p_action is null or p_action not in ('edit','save','delete','forget') then raise exception 'Invalid action'; end if;
  if p_action<>'save' or target is not null then
    select * into old_row from public.buddy_recall where user_id=p_user and id=target
      and (p_action in ('edit','delete') or scope in ('shared',p_character));
    if not found or old_row.note is distinct from (p_data->>'previous') then return '{"conflict":true}'; end if;
    bucket:=old_row.scope;
    if old_row.is_summary and p_action='save' then return '{"invalid":true}'; end if;
    if p_action='edit' then pending:=old_row.follow_up; end if;
  end if;
  if p_action in ('save','edit') then
    if length(body) not between 1 and 320 or (pending and bucket='shared') then return '{"invalid":true}'; end if;
    if exists(select 1 from public.buddy_recall where user_id=p_user and scope=bucket and lower(note)=lower(body) and id is distinct from target) then
      return jsonb_build_object('saved',target is null,'duplicate',true);
    end if;
  end if;
  -- Refuse overflow instead of silently erasing a user-edited note.
  if p_action='save' and (
    (select count(*) from public.buddy_recall where user_id=p_user and scope=bucket
      and not is_summary and not follow_up and not pending and id is distinct from target) >=
        case when bucket='shared' then 25 else 40 end
    or (pending and (select count(*) from public.buddy_notes where user_id=p_user
      and follow_up and id::text is distinct from target)>=15)
  ) then return '{"limit":true}'; end if;
  if p_action in ('edit','delete','forget') then
    update public.buddy_continuity set revision=gen_random_uuid()
      where user_id=p_user and (bucket='shared' or character_id=bucket);
  end if;
  -- A correction must not leave stale versions in generated recaps.
  if target is not null and not old_row.is_summary then
    delete from public.buddy_notes where user_id=p_user and call_key is not null
      and (bucket='shared' or scope=bucket) and strpos(lower(note),lower(old_row.note))>0;
    update public.companion_memory set recap='',recap_expires_at=now() where user_id=p_user;
  end if;
  if target like 'old-%' then
    if p_action in ('edit','save') and length(body)>160 then
      insert into public.buddy_notes(user_id,scope,note) values(p_user,'shared',body);
    end if;
    update public.companion_memory set notes=coalesce(array_to_string(
      case when p_action in ('delete','forget') or length(body)>160 then array_remove(string_to_array(notes,E'\n'),old_row.note)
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
