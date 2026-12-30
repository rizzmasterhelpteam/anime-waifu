-- Existing service-only tables keep their grants and RLS. Only compact
-- assistant-generated recaps rotate. Edited memories are protected.
alter table public.buddy_notes
  add column archived boolean not null default false,
  add column curated boolean not null default false,
  add column importance smallint not null default 2 check(importance between 1 and 4),
  add column takeaway text check(length(takeaway)<=160),
  add column due_date date,
  add column moment boolean not null default false;
create index buddy_notes_archive on public.buddy_notes(user_id,scope,importance desc,updated_at desc) where archived;
alter table public.buddy_continuity
  add column feelings jsonb not null default '{}',
  add column feelings_at timestamptz,
  add column greeting_patterns text[] not null default '{}';

-- Numeric acting directions, never a judgement about the caller. Decay toward
-- each character's own baseline. A genuine disagreement has a separate floor.
create function public.buddy_feelings(persona text, prior jsonb, elapsed numeric,
  reaction text, secondary text, unsettled boolean, repaired boolean)
returns jsonb language plpgsql immutable security invoker set search_path=pg_catalog as $$
declare
  labels text[]:=array['happiness','excitement','annoyance','embarrassment','sadness','curiosity','confidence','energy','familiarity'];
  base int[]:=case persona when 'gothic_red' then array[68,48,4,14,7,78,58,88,12]
    when 'demon_queen' then array[45,20,15,3,4,62,95,60,8] else array[65,32,3,7,5,76,80,70,18] end;
  weight numeric:=case persona when 'gothic_red' then 1.2 when 'demon_queen' then 1.05 else .85 end;
  half_life int[]:=array[120,30,75,18,130,60,240,60,43200];
  impulses jsonb:='{"annoyed":[-18,6,46,0,10,-7,0,4,0],"warm":[18,3,-14,3,-10,6,4,1,1],
    "excited":[18,44,-9,0,-8,14,7,24,1],"shy":[6,7,0,45,0,1,-10,-6,1],
    "concerned":[-13,-12,0,0,24,16,-4,-8,1],"proud":[12,13,-4,0,0,3,25,6,1],
    "sad":[-23,-18,0,0,40,-6,-8,-25,0],"curious":[3,8,0,0,0,28,0,6,1]}';
  result jsonb:='{}'; v numeric;
begin
  for i in 1..9 loop
    v:=base[i]+(coalesce((prior->>labels[i])::numeric,base[i])-base[i])*
       power(.5,least(40,greatest(0,elapsed)/half_life[i]));
    if reaction is not null then
      v:=v+(base[i]-v)*case when i=9 then 0 when reaction='neutral' then .45 else .25 end
        +weight*(coalesce((impulses->reaction->>(i-1))::int,0)
         +case when secondary is distinct from reaction then .55*coalesce((impulses->secondary->>(i-1))::int,0) else 0 end);
    end if;
    if i=3 and unsettled then v:=greatest(v,case persona when 'demon_queen' then 58 when 'gothic_red' then 48 else 38 end); end if;
    if i=3 and repaired then v:=base[i]; end if;
    if i=1 and repaired then v:=greatest(v,base[i]); end if;
    result:=result||jsonb_build_object(labels[i],round(greatest(0,least(100,v))));
  end loop;
  return result;
end $$;
revoke all on function public.buddy_feelings(text,jsonb,numeric,text,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.buddy_feelings(text,jsonb,numeric,text,text,boolean,boolean) to service_role;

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
  compact text:=nullif(left(trim(regexp_replace(coalesce(p_data->>'takeaway',''),'\s+',' ','g')),160),'');
  pattern text:=nullif(left(trim(p_data->>'openingPattern'),84),'');
  rank_value int:=case p_data->>'importance' when 'critical' then 4 when 'high' then 3 when 'low' then 1 else 2 end;
  due date;
  mix jsonb;
  topics jsonb;
  pick float:=random();
  recent jsonb;
  session_key text := p_data->>'callId';
begin
  if p_character is null or p_character not in ('seraphina','gothic_red','demon_queen') then
    raise exception 'Invalid character';
  end if;
  if pending and (p_data->>'dueDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    begin
      due:=(p_data->>'dueDate')::date;
      if due>current_date+365 then due:=null; end if;
    exception when datetime_field_overflow or invalid_datetime_format then due:=null; end;
  end if;
  if p_action not in ('list','edit','delete','clear','clear_recent') and not exists (
    select 1 from public.android_memberships where user_id=p_user and expires_at>now()
    and state in ('SUBSCRIPTION_STATE_ACTIVE','SUBSCRIPTION_STATE_CANCELED','SUBSCRIPTION_STATE_IN_GRACE_PERIOD')
  ) then return '{"denied":true}'; end if;

  if p_action in ('save','edit','delete','forget','checkpoint','clear','clear_recent','start','resume') then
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
          revision=gen_random_uuid(),mood_at=now(),feelings=case when p_action='edit' then feelings else '{}'::jsonb end
      where user_id=p_user and 'mood-'||character_id=target
        and unresolved_reason=p_data->>'previous' and (p_action<>'forget' or character_id=p_character);
    if not found then return '{"conflict":true}'; end if;
    return jsonb_build_object('saved',p_action='edit','deleted',p_action<>'edit');
  end if;
  if p_action='clear_recent' then
    if p_data->'confirm' is distinct from 'true'::jsonb then return '{"invalid":true}'; end if;
    delete from public.buddy_notes where user_id=p_user and call_key is not null;
    update public.buddy_continuity set revision=gen_random_uuid(),greeting_patterns='{}' where user_id=p_user;
    update public.companion_memory set recap='',recap_expires_at=now() where user_id=p_user;
    return '{"cleared":true}';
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
    if (mood_name is null and checkpoint='' and body='' and pattern is null) or length(checkpoint)>320 or length(body)>160 or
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
    if mood_name is not null or pattern is not null then
      update public.buddy_continuity set
        feelings=case when mood_name is null then feelings else public.buddy_feelings(p_character,feelings,
          extract(epoch from now()-coalesce(feelings_at,now()))/60,mood_name,p_data->>'secondary',unresolved_reason is not null,repaired) end,
        feelings_at=case when mood_name is null then feelings_at else now() end,
        greeting_patterns=case when pattern is null then greeting_patterns else (array_prepend(pattern,greeting_patterns))[1:15] end
      where user_id=p_user and character_id=p_character returning feelings into mix;
    end if;
    if checkpoint<>'' and not exists (
      select 1 from public.buddy_notes where user_id=p_user and scope=p_character
        and lower(note)=lower(checkpoint) and call_key is distinct from session_key
    ) then
      insert into public.buddy_notes(user_id,scope,note,call_key,updated_at,takeaway,importance)
        values(p_user,p_character,checkpoint,session_key,clock_timestamp(),compact,rank_value)
        on conflict (user_id,scope,call_key) where call_key is not null
        do update set note=excluded.note,updated_at=clock_timestamp(),importance=excluded.importance,
          takeaway=excluded.takeaway where buddy_notes.note<>excluded.note or buddy_notes.takeaway is distinct from excluded.takeaway;
      -- Collapse each evicted summary into a searchable, editable takeaway.
      -- Fall back to the compact recap if no separate takeaway was supplied.
      for target in select id::text from public.buddy_notes where user_id=p_user and scope=p_character and call_key is not null
        order by updated_at desc,id offset 5 loop
        begin
          update public.buddy_notes set call_key=null,archived=true,
            note=coalesce(takeaway,note),takeaway=null where id=target::uuid;
        exception when unique_violation then
          delete from public.buddy_notes where id=target::uuid;
        end;
      end loop;
      delete from public.buddy_notes where id in (select id from public.buddy_notes
        where user_id=p_user and scope=p_character and archived and not curated
        order by importance desc,updated_at desc,id offset 500);
    end if;
    -- Explicit requests missed by the live note tool stay character-local.
    -- Reuse the same limits, validation and duplicate protection as manual notes.
    if body<>'' then
      result:=public.buddy_memory(p_user,'save',p_character,jsonb_build_object('kind','personal','note',body));
    end if;
    return jsonb_build_object('saved',true,'noteSaved',result->'saved','feelings',mix,'unresolved',exists(
      select 1 from public.buddy_continuity where user_id=p_user and character_id=p_character and unresolved_reason is not null));
  elsif p_action='list' then
    select jsonb_agg((to_jsonb(h)-'user_id'-'greeted_at'-'is_summary') || jsonb_build_object('summary',is_summary,'archive',coalesce(n.archived,false),'moment',n.moment,
      'importance',n.importance,'dueDate',n.due_date) order by h.updated_at desc,h.id) into result
      from public.buddy_recall h left join public.buddy_notes n on n.id::text=h.id and n.user_id=p_user where h.user_id=p_user;
    select jsonb_agg(jsonb_build_object('id','mood-'||character_id,'scope',character_id,
      'note',unresolved_reason,'unresolved',true,'updated_at',mood_at) order by mood_at desc) into recent
      from public.buddy_continuity where user_id=p_user and unresolved_reason is not null;
    return jsonb_build_object('notes',coalesce(recent,'[]')||coalesce(result,'[]'));
  elsif p_action in ('start','resume') then
    -- Expired follow-ups remain searchable as completed personal history.
    update public.buddy_notes set follow_up=false,archived=true,importance=1
      where user_id=p_user and follow_up and coalesce(due_date+7,updated_at::date+30)<current_date;
    if p_action='start' then
      insert into public.buddy_continuity(user_id,character_id,opening)
        values(p_user,p_character,case when pick<.25 then 1 when pick<.45 then 5 when pick<.65 then 3
          when pick<.8 then 0 when pick<.9 then 2 else 4 end)
        on conflict(user_id,character_id) do update set opening=case when excluded.opening=buddy_continuity.opening then (excluded.opening+1+floor(random()*5)::int)%6 else excluded.opening end;
      update public.buddy_notes set greeted_at=now() where id=(
        select id from public.buddy_notes where user_id=p_user and scope=p_character
        and follow_up and greeted_at is null and (due_date is null or due_date<=current_date)
        and not exists(select from public.buddy_continuity where user_id=p_user and character_id=p_character and unresolved_reason is not null)
        and not exists (select 1 from public.buddy_notes b where b.user_id=p_user and b.scope=p_character and b.greeted_at>now()-interval '1 day')
        order by due_date asc nulls last,importance desc,updated_at desc limit 1 for update skip locked
      ) returning id::text into opener;
    end if;
    if p_action='resume' then
      insert into public.buddy_continuity(user_id,character_id) values(p_user,p_character)
        on conflict(user_id,character_id) do nothing;
    end if;
    -- Compute the recap from source notes so edits and deletions take effect immediately.
    select jsonb_agg(jsonb_build_object('id',id,'note',note,'scope',scope,'followUp',follow_up,
      'dueDate',due_date,'moment',moment,'archive',archived) order by pos,updated_at desc) into result
    from (
      select h.*,n.archived,n.due_date,n.moment,row_number() over(partition by h.scope,coalesce(n.archived,false)
        order by (h.id=opener) desc nulls last,
        (coalesce(n.importance,2)*12+greatest(0,30-extract(epoch from now()-h.updated_at)/86400)) desc,
        h.updated_at desc,h.id) as pos
      from public.buddy_recall h left join public.buddy_notes n on n.user_id=p_user and n.id::text=h.id
      where h.user_id=p_user and h.scope in ('shared',p_character) and not h.is_summary
    ) ranked where pos<=case when archived then 3 else 6 end;
    select jsonb_agg(topic order by updated_at desc) into topics from (
      select left(coalesce(takeaway,note),90) topic,updated_at from public.buddy_notes
        where user_id=p_user and scope=p_character and (archived or moment or call_key is not null)
        order by updated_at desc limit 10) recent_topics;
    select * into continuity from public.buddy_continuity where user_id=p_user and character_id=p_character;
    -- Use elapsed time, never number of reconnects, for mood decay.
    strength:=greatest(0,least(1,1-extract(epoch from (now()-continuity.mood_at))/
      (case when continuity.mood='annoyed' then 10800 else 43200 end)));
    select jsonb_agg(jsonb_build_object('id',id,'note',note,'date',updated_at) order by updated_at desc)
      into recent from public.buddy_recall where user_id=p_user and scope=p_character and is_summary
        and updated_at>now()-interval '30 days';
    mix:=public.buddy_feelings(p_character,continuity.feelings,extract(epoch from now()-coalesce(continuity.feelings_at,now()))/60,
      null,null,continuity.unresolved_reason is not null,false);
    return jsonb_build_object('feelings',mix,'avoidOpenings',continuity.greeting_patterns,'recentTopics',coalesce(topics,'[]'),
      'revision',continuity.revision,'recap',coalesce(result,'[]'),'openingId',opener,'recent',coalesce(recent,'[]'),'opening',continuity.opening,
      'emotion',case when continuity.unresolved_reason is not null then
        jsonb_build_object('id','mood-'||p_character,'mood','annoyed','cause','disagreement',
          'reason',continuity.unresolved_reason,'unresolved',true,'intensity',greatest(.5,round(strength,2)))
        when strength>0.08 and continuity.mood<>'neutral' then jsonb_build_object('mood',continuity.mood,'cause',continuity.cause,'intensity',round(strength,2)) end);
  elsif p_action='search' then
    with words as (
      select distinct w from regexp_split_to_table(lower(left(p_data->>'query',100)),'[^[:alnum:]]+') w
      where length(w)>1 and w not in ('the','and','with','that','this','what','about','have','you','your','was','for','are','how','did','can','tell','remember') limit 8
    ), matches as (
      select id,note,scope,follow_up,coalesce((select importance from public.buddy_notes n where n.id::text=h.id and n.user_id=p_user),2)*0.25+sum(case when lower(note) ~ ('(^|[^[:alnum:]])'||w||'([^[:alnum:]]|$)') then 3 else 1 end) score,updated_at
      from public.buddy_recall h join words on strpos(lower(note),w)>0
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
    (select count(*) from public.buddy_recall h where user_id=p_user and scope=bucket
      and not exists (select from public.buddy_notes n where n.user_id=p_user and n.id::text=h.id and n.archived)
      and not is_summary and not follow_up and not pending and id is distinct from target) >=
        case when bucket='shared' then 30 else 200 end
    or (pending and (select count(*) from public.buddy_notes where user_id=p_user
      and follow_up and coalesce(due_date+7,updated_at::date+30)>=current_date and id::text is distinct from target)>=30)
  ) then return '{"limit":true}'; end if;
  if p_action in ('edit','delete','forget') then
    update public.buddy_continuity set revision=gen_random_uuid(),greeting_patterns='{}'
      where user_id=p_user and (bucket='shared' or character_id=bucket);
  end if;
  -- A correction must not leave stale versions in generated recaps.
  if target is not null and not old_row.is_summary then
    delete from public.buddy_notes where user_id=p_user and (call_key is not null or archived and not curated) and id::text<>target
      and (bucket='shared' or scope=bucket) and (strpos(lower(note),lower(old_row.note))>0 or strpos(lower(takeaway),lower(old_row.note))>0);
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
    update public.buddy_notes set note=body,follow_up=pending,updated_at=now(),greeted_at=null,
      due_date=case when pending then coalesce(due,due_date) end,takeaway=null,curated=true,
      importance=case when p_data ? 'importance' then rank_value else importance end
      where user_id=p_user and id::text=target and (body<>note or pending<>follow_up or due is distinct from due_date);
  else
    insert into public.buddy_notes(user_id,scope,note,follow_up,due_date,importance,moment) values(p_user,bucket,body,pending,due,rank_value,coalesce(p_data->>'kind'='moment',false));
  end if;
  return jsonb_build_object('saved',p_action in ('save','edit'),'deleted',p_action in ('delete','forget'));
end $$;
revoke all on function public.buddy_memory(uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.buddy_memory(uuid,text,text,jsonb) to service_role;
