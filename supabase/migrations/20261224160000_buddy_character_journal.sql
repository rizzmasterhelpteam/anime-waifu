-- Shared fictional canon journal for Anime Buddy characters.
-- Strictly separate from personal user memory (companion_memory, buddy_notes),
-- conversations, messages, and reminders. All users share the same canon.
-- Production cron schedule is intentionally NOT created in this migration;
-- see supabase/cron/enable_buddy_journal_cron.sql after review and approval.

create table public.buddy_character_backstories (
  id uuid primary key default gen_random_uuid(),
  character_id text not null check (character_id in ('seraphina','gothic_red','demon_queen')),
  version integer not null check (version >= 1),
  status text not null default 'draft' check (status in ('draft','approved','archived')),
  canon_json jsonb not null check (jsonb_typeof(canon_json) = 'object'),
  protected_facts jsonb not null default '[]'::jsonb check (jsonb_typeof(protected_facts) = 'array'),
  summary_markdown text not null check (char_length(summary_markdown) between 50 and 16000),
  created_by text not null default 'draft_author',
  approved_by text,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (character_id, version),
  check (status <> 'approved' or (approved_by is not null and approved_at is not null))
);

create unique index buddy_backstories_one_approved
  on public.buddy_character_backstories (character_id)
  where status = 'approved';

create function public.protect_approved_backstory()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' and old.status = 'approved' then
    raise exception 'Approved backstory versions cannot be deleted';
  end if;
  if tg_op = 'UPDATE' and old.status = 'approved' then
    if new.character_id is distinct from old.character_id
       or new.version is distinct from old.version
       or new.canon_json is distinct from old.canon_json
       or new.protected_facts is distinct from old.protected_facts
       or new.summary_markdown is distinct from old.summary_markdown
       or new.created_by is distinct from old.created_by
       or new.approved_by is distinct from old.approved_by
       or new.approved_at is distinct from old.approved_at
       or new.created_at is distinct from old.created_at
       or new.status not in ('approved','archived') then
      raise exception 'Approved backstory facts are immutable; create a new version instead';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke execute on function public.protect_approved_backstory() from public, anon, authenticated;

create trigger guard_approved_backstory
  before update or delete on public.buddy_character_backstories
  for each row execute function public.protect_approved_backstory();

create table public.buddy_journal_entries (
  id uuid primary key default gen_random_uuid(),
  character_id text not null check (character_id in ('seraphina','gothic_red','demon_queen')),
  entry_date date not null,
  backstory_version integer not null,
  headline text not null check (char_length(headline) between 4 and 140),
  diary_entry text not null check (char_length(diary_entry) between 20 and 1600),
  compact_recap text not null check (char_length(compact_recap) between 10 and 260),
  structured_changes jsonb not null default '[]'::jsonb check (jsonb_typeof(structured_changes) = 'array'),
  keywords text[] not null default '{}',
  search_vector tsvector not null default ''::tsvector,
  model text not null default 'gemini-3.1-flash-lite',
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  thinking_tokens integer check (thinking_tokens is null or thinking_tokens >= 0),
  created_at timestamptz not null default now(),
  unique (character_id, entry_date),
  foreign key (character_id, backstory_version)
    references public.buddy_character_backstories (character_id, version)
);

create index buddy_journal_entries_char_date
  on public.buddy_journal_entries (character_id, entry_date desc);
create index buddy_journal_entries_search
  on public.buddy_journal_entries using gin (search_vector);
create index buddy_journal_entries_keywords
  on public.buddy_journal_entries using gin (keywords);

create function public.update_buddy_journal_search_vector()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  changes_text text;
begin
  select coalesce(string_agg(concat_ws(' ', c->>'subject', c->>'after', c->>'note'), ' '), '')
    into changes_text
    from jsonb_array_elements(coalesce(new.structured_changes, '[]'::jsonb)) c;

  new.search_vector :=
    setweight(to_tsvector('english', coalesce(new.headline, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(array_to_string(new.keywords, ' '), '')), 'A') ||
    setweight(to_tsvector('english', coalesce(new.compact_recap, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(changes_text, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(new.diary_entry, '')), 'C');
  return new;
end $$;
revoke execute on function public.update_buddy_journal_search_vector() from public, anon, authenticated;

create trigger sync_buddy_journal_search_vector
  before insert or update of headline, diary_entry, compact_recap, structured_changes, keywords
  on public.buddy_journal_entries
  for each row execute function public.update_buddy_journal_search_vector();

create function public.enforce_chronological_journal_entry()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  latest_date date;
begin
  if tg_op = 'UPDATE' then
    if new.character_id is distinct from old.character_id or new.entry_date is distinct from old.entry_date then
      raise exception 'Journal entry character and date are immutable';
    end if;
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('journal:' || new.character_id, 0));

  -- Let true duplicate retries reach ON CONFLICT DO NOTHING without triggering a gap error.
  if exists (
    select 1 from public.buddy_journal_entries
    where character_id = new.character_id and entry_date = new.entry_date
  ) then
    return new;
  end if;

  select max(entry_date) into latest_date
    from public.buddy_journal_entries
    where character_id = new.character_id;

  if latest_date is not null and new.entry_date <> latest_date + 1 then
    raise exception 'Journal entries must advance chronologically without gaps (expected %, got %)',
      latest_date + 1, new.entry_date;
  end if;
  return new;
end $$;
revoke execute on function public.enforce_chronological_journal_entry() from public, anon, authenticated;

create trigger guard_chronological_journal_entry
  before insert or update of character_id, entry_date
  on public.buddy_journal_entries
  for each row execute function public.enforce_chronological_journal_entry();

create table public.buddy_journal_commitments (
  id uuid primary key default gen_random_uuid(),
  character_id text not null check (character_id in ('seraphina','gothic_red','demon_queen')),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  summary text not null check (char_length(summary) between 5 and 160),
  importance integer not null default 2 check (importance between 1 and 3),
  status text not null default 'open' check (status in ('open','resolved','abandoned')),
  opened_date date not null,
  due_date date,
  opened_entry_id uuid references public.buddy_journal_entries (id) on delete set null,
  resolved_date date,
  resolved_entry_id uuid references public.buddy_journal_entries (id) on delete set null,
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 240),
  updated_at timestamptz not null default now(),
  unique (character_id, slug),
  check (status = 'open' or resolved_date is not null)
);

create index buddy_journal_commitments_open
  on public.buddy_journal_commitments (character_id, importance desc, opened_date asc)
  where status = 'open';

create table public.buddy_journal_state (
  character_id text primary key check (character_id in ('seraphina','gothic_red','demon_queen')),
  backstory_version integer not null,
  last_valid_entry_date date,
  last_valid_entry_id uuid references public.buddy_journal_entries (id) on delete set null,
  last_valid_recap text not null default '' check (char_length(last_valid_recap) <= 520),
  last_valid_recap_tokens_est integer not null default 0 check (last_valid_recap_tokens_est >= 0),
  evolving_state jsonb not null default '{}'::jsonb check (jsonb_typeof(evolving_state) = 'object'),
  updated_at timestamptz not null default now(),
  foreign key (character_id, backstory_version)
    references public.buddy_character_backstories (character_id, version)
);

create table public.buddy_journal_runs (
  id uuid primary key default gen_random_uuid(),
  target_date date not null,
  status text not null check (status in ('running','completed','partial','failed')),
  characters_completed text[] not null default '{}',
  attempt_count integer not null default 1 check (attempt_count >= 1),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  thinking_tokens integer not null default 0 check (thinking_tokens >= 0),
  error_summary text check (error_summary is null or char_length(error_summary) <= 600),
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create index buddy_journal_runs_date on public.buddy_journal_runs (target_date desc, started_at desc);

create table public.buddy_journal_user_state (
  user_id uuid not null references auth.users (id) on delete cascade,
  character_id text not null check (character_id in ('seraphina','gothic_red','demon_queen')),
  last_heard_entry_date date,
  heard_entry_ids uuid[] not null default '{}',
  last_greeted_at timestamptz,
  primary key (user_id, character_id)
);

alter table public.buddy_character_backstories enable row level security;
alter table public.buddy_journal_entries enable row level security;
alter table public.buddy_journal_commitments enable row level security;
alter table public.buddy_journal_state enable row level security;
alter table public.buddy_journal_runs enable row level security;
alter table public.buddy_journal_user_state enable row level security;

revoke all on public.buddy_character_backstories,
  public.buddy_journal_entries,
  public.buddy_journal_commitments,
  public.buddy_journal_state,
  public.buddy_journal_runs,
  public.buddy_journal_user_state
  from public, anon, authenticated;

grant all on public.buddy_character_backstories,
  public.buddy_journal_entries,
  public.buddy_journal_commitments,
  public.buddy_journal_state,
  public.buddy_journal_runs,
  public.buddy_journal_user_state
  to service_role;

-- Internal helper: builds the compact ~100-token recap string preserving
-- high-priority unresolved commitments even outside the 3-day window.
create function public.buddy_journal_build_recap(
  p_character text,
  p_highlight_id uuid default null,
  p_max_chars integer default 430
)
returns text language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  open_items text := '';
  recent_items text := '';
  rec record;
  piece text;
  header text;
  latest_date date;
  remaining integer;
  result text;
begin
  select max(entry_date) into latest_date
    from public.buddy_journal_entries
    where character_id = p_character;

  header := case
    when latest_date is not null then 'Canon (' || to_char(latest_date, 'YYYY-MM-DD') || '):'
    else 'Canon:'
  end;

  -- Priority 1: keep unresolved commitments visible indefinitely, ranked by importance then age.
  for rec in
    select slug, summary, due_date, importance
    from public.buddy_journal_commitments
    where character_id = p_character and status = 'open'
    order by importance desc, opened_date asc, slug asc
    limit 3
  loop
    piece := left(trim(rec.summary), 90) ||
      case when rec.due_date is not null then ' (due ' || to_char(rec.due_date, 'MM-DD') || ')' else '' end;
    if open_items = '' then
      open_items := piece;
    elsif char_length(open_items) + char_length(piece) + 2 <= 185 then
      open_items := open_items || '; ' || piece;
    else
      exit;
    end if;
  end loop;

  remaining := greatest(90, p_max_chars - char_length(header) -
    case when open_items <> '' then char_length(' Open: ' || open_items || '.') else 0 end - 9);

  -- Priority 2: most recent 2-3 days' compact recaps, trimmed on word boundaries.
  for rec in
    select id, entry_date, compact_recap
    from public.buddy_journal_entries
    where character_id = p_character
    order by entry_date desc
    limit 3
  loop
    piece := '[' || to_char(rec.entry_date, 'MM-DD') ||
      case when p_highlight_id is not null and rec.id = p_highlight_id then '*NEW' else '' end ||
      '] ' || case
        when char_length(trim(rec.compact_recap)) <= 105 then trim(rec.compact_recap)
        else regexp_replace(left(trim(rec.compact_recap), 105), '\s+\S*$', '')
      end;
    if recent_items = '' then
      recent_items := case
        when char_length(piece) <= remaining then piece
        else regexp_replace(left(piece, remaining), '\s+\S*$', '')
      end;
    elsif char_length(recent_items) + char_length(piece) + 3 <= remaining then
      recent_items := recent_items || ' | ' || piece;
    else
      exit;
    end if;
  end loop;

  if recent_items = '' and open_items = '' then
    return '';
  end if;

  result := header ||
    case when recent_items <> '' then ' Recent: ' || recent_items else '' end ||
    case when open_items <> '' then ' Open: ' || open_items || '.' else '' end;
  return left(result, p_max_chars);
end $$;

-- Internal helper: fetch approved backstory, recent entries, older relevant
-- entries, and all unresolved commitments for global daily generation.
-- Reads zero personal user data.
create function public.buddy_journal_context(
  p_character text,
  p_target_date date
)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  backstory public.buddy_character_backstories;
  state_row public.buddy_journal_state;
  recent jsonb;
  older jsonb;
  commitments jsonb;
  already_exists boolean;
begin
  if p_character not in ('seraphina','gothic_red','demon_queen') then
    raise exception 'Invalid character';
  end if;

  select exists(
    select 1 from public.buddy_journal_entries
    where character_id = p_character and entry_date = p_target_date
  ) into already_exists;

  select * into backstory
    from public.buddy_character_backstories
    where character_id = p_character and status = 'approved'
    limit 1;
  if not found then
    return jsonb_build_object('ready', false, 'reason', 'no_approved_backstory', 'exists', already_exists);
  end if;

  select * into state_row
    from public.buddy_journal_state
    where character_id = p_character;

  select jsonb_agg(jsonb_build_object(
    'entryDate', e.entry_date,
    'headline', e.headline,
    'diaryEntry', e.diary_entry,
    'compactRecap', e.compact_recap,
    'structuredChanges', e.structured_changes
  ) order by e.entry_date asc)
  into recent
  from (
    select * from public.buddy_journal_entries
    where character_id = p_character and entry_date < p_target_date
    order by entry_date desc
    limit 3
  ) e;

  -- Older relevant entries: match keywords from open commitments or highest-impact milestones.
  select jsonb_agg(jsonb_build_object(
    'entryDate', o.entry_date,
    'headline', o.headline,
    'compactRecap', o.compact_recap,
    'structuredChanges', o.structured_changes
  ) order by o.entry_date asc)
  into older
  from (
    select e.*,
      (select count(*) from public.buddy_journal_commitments c
        where c.character_id = p_character and c.status = 'open'
          and (c.opened_entry_id = e.id or strpos(lower(e.headline || ' ' || e.diary_entry), replace(c.slug, '-', ' ')) > 0)
      ) as rel_score
    from public.buddy_journal_entries e
    where e.character_id = p_character
      and e.entry_date < (p_target_date - 3)
    order by rel_score desc, jsonb_array_length(e.structured_changes) desc, e.entry_date desc
    limit 3
  ) o;

  select jsonb_agg(jsonb_build_object(
    'slug', slug,
    'summary', summary,
    'importance', importance,
    'status', status,
    'openedDate', opened_date,
    'dueDate', due_date
  ) order by importance desc, opened_date asc, slug asc)
  into commitments
  from public.buddy_journal_commitments
  where character_id = p_character and status = 'open';

  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
    into state_row.evolving_state
    from (
      select key as k, value as v
      from jsonb_each(coalesce(state_row.evolving_state, '{}'::jsonb))
      order by coalesce(value->>'entryDate', '') desc, key asc
      limit 12
    ) capped_state;

  return jsonb_build_object(
    'ready', true,
    'exists', already_exists,
    'character', p_character,
    'targetDate', p_target_date,
    'backstory', jsonb_build_object(
      'version', backstory.version,
      'canon', backstory.canon_json,
      'protectedFacts', backstory.protected_facts
    ),
    'evolvingState', coalesce(state_row.evolving_state, '{}'::jsonb),
    'lastValidEntryDate', state_row.last_valid_entry_date,
    'recentEntries', coalesce(recent, '[]'::jsonb),
    'olderRelevantEntries', coalesce(older, '[]'::jsonb),
    'openCommitments', coalesce(commitments, '[]'::jsonb)
  );
end $$;

-- Atomically records a validated journal entry, applies structured changes and
-- commitment transitions, and refreshes the cached compact recap.
create function public.buddy_journal_record_entry(
  p_character text,
  p_entry_date date,
  p_backstory_version integer,
  p_payload jsonb
)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  entry_id uuid;
  update_item jsonb;
  change_item jsonb;
  next_state jsonb;
  fresh_recap text;
  existing_last date;
  c_slug text;
  c_action text;
  c_summary text;
  c_importance integer;
  c_due date;
  c_note text;
  prev_status text;
  key_name text;
begin
  if p_character not in ('seraphina','gothic_red','demon_queen') then
    raise exception 'Invalid character';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('journal:' || p_character, 0));

  if not exists (
    select 1 from public.buddy_character_backstories
    where character_id = p_character and version = p_backstory_version and status = 'approved'
  ) then
    return jsonb_build_object('stored', false, 'reason', 'backstory_not_approved');
  end if;

  if exists (
    select 1 from public.buddy_journal_entries
    where character_id = p_character and entry_date = p_entry_date
  ) then
    return jsonb_build_object('stored', false, 'duplicate', true);
  end if;

  select max(entry_date) into existing_last
    from public.buddy_journal_entries
    where character_id = p_character;

  if existing_last is not null and p_entry_date <> existing_last + 1 then
    return jsonb_build_object(
      'stored', false,
      'reason', 'chronological_gap',
      'expectedDate', existing_last + 1
    );
  end if;

  insert into public.buddy_journal_entries (
    character_id, entry_date, backstory_version,
    headline, diary_entry, compact_recap, structured_changes, keywords,
    model, input_tokens, output_tokens, thinking_tokens
  ) values (
    p_character,
    p_entry_date,
    p_backstory_version,
    trim(p_payload->>'headline'),
    trim(p_payload->>'diaryEntry'),
    trim(p_payload->>'compactRecap'),
    coalesce(p_payload->'structuredChanges', '[]'::jsonb),
    coalesce(array(select jsonb_array_elements_text(coalesce(p_payload->'keywords', '[]'::jsonb))), '{}'),
    coalesce(nullif(p_payload->>'model', ''), 'gemini-3.1-flash-lite'),
    (p_payload->>'inputTokens')::integer,
    (p_payload->>'outputTokens')::integer,
    (p_payload->>'thinkingTokens')::integer
  )
  on conflict (character_id, entry_date) do nothing
  returning id into entry_id;

  if entry_id is null then
    return jsonb_build_object('stored', false, 'duplicate', true);
  end if;

  -- Apply commitment transitions.
  for update_item in
    select value from jsonb_array_elements(coalesce(p_payload->'commitmentUpdates', '[]'::jsonb))
  loop
    c_slug := lower(trim(update_item->>'slug'));
    c_action := update_item->>'action';
    c_summary := left(trim(coalesce(update_item->>'summary', '')), 160);
    c_importance := least(3, greatest(1, coalesce((update_item->>'importance')::integer, 2)));
    c_due := case when coalesce(update_item->>'dueDate', '') ~ '^\d{4}-\d{2}-\d{2}$'
      then (update_item->>'dueDate')::date else null end;
    c_note := left(nullif(trim(coalesce(update_item->>'resolutionNote', '')), ''), 240);

    select status into prev_status
      from public.buddy_journal_commitments
      where character_id = p_character and slug = c_slug;

    if c_action = 'open' then
      if prev_status is null and char_length(c_summary) >= 5 then
        insert into public.buddy_journal_commitments (
          character_id, slug, summary, importance, status, opened_date, due_date, opened_entry_id
        ) values (
          p_character, c_slug, c_summary, c_importance, 'open', p_entry_date, c_due, entry_id
        ) on conflict (character_id, slug) do nothing;
      end if;
    elsif c_action = 'update' and prev_status = 'open' then
      update public.buddy_journal_commitments set
        summary = case when char_length(c_summary) >= 5 then c_summary else summary end,
        importance = coalesce(c_importance, importance),
        due_date = coalesce(c_due, due_date),
        updated_at = now()
      where character_id = p_character and slug = c_slug and status = 'open';
    elsif c_action in ('resolve','abandon') and prev_status = 'open' then
      update public.buddy_journal_commitments set
        status = case when c_action = 'resolve' then 'resolved' else 'abandoned' end,
        resolved_date = p_entry_date,
        resolved_entry_id = entry_id,
        resolution_note = c_note,
        updated_at = now()
      where character_id = p_character and slug = c_slug and status = 'open';
    end if;
  end loop;

  -- Merge structured state changes derived ONLY from this recorded journal entry.
  select evolving_state, last_valid_entry_date
    into next_state, existing_last
    from public.buddy_journal_state
    where character_id = p_character;

  next_state := coalesce(next_state, '{}'::jsonb);
  for change_item in
    select value from jsonb_array_elements(coalesce(p_payload->'structuredChanges', '[]'::jsonb))
  loop
    key_name := lower(regexp_replace(concat_ws(':', change_item->>'kind', change_item->>'subject'), '[^a-z0-9:_-]+', '_', 'g'));
    if key_name <> '' and coalesce((next_state->key_name->>'entryDate')::date, p_entry_date) <= p_entry_date then
      next_state := jsonb_set(
        next_state,
        array[key_name],
        jsonb_build_object(
          'kind', change_item->>'kind',
          'subject', change_item->>'subject',
          'value', change_item->>'after',
          'note', change_item->>'note',
          'entryDate', p_entry_date,
          'entryId', entry_id
        ),
        true
      );
    end if;
  end loop;

  fresh_recap := public.buddy_journal_build_recap(p_character, null, 430);

  insert into public.buddy_journal_state (
    character_id, backstory_version, last_valid_entry_date, last_valid_entry_id,
    last_valid_recap, last_valid_recap_tokens_est, evolving_state, updated_at
  ) values (
    p_character, p_backstory_version, p_entry_date, entry_id,
    fresh_recap, ceil(char_length(fresh_recap) / 4.0)::integer, next_state, now()
  )
  on conflict (character_id) do update set
    backstory_version = case
      when buddy_journal_state.last_valid_entry_date is null or p_entry_date >= buddy_journal_state.last_valid_entry_date
      then excluded.backstory_version else buddy_journal_state.backstory_version end,
    last_valid_entry_date = greatest(coalesce(buddy_journal_state.last_valid_entry_date, p_entry_date), p_entry_date),
    last_valid_entry_id = case
      when buddy_journal_state.last_valid_entry_date is null or p_entry_date >= buddy_journal_state.last_valid_entry_date
      then excluded.last_valid_entry_id else buddy_journal_state.last_valid_entry_id end,
    last_valid_recap = fresh_recap,
    last_valid_recap_tokens_est = ceil(char_length(fresh_recap) / 4.0)::integer,
    evolving_state = next_state,
    updated_at = now();

  return jsonb_build_object(
    'stored', true,
    'entryId', entry_id,
    'entryDate', p_entry_date,
    'compactRecap', fresh_recap,
    'estimatedRecapTokens', ceil(char_length(fresh_recap) / 4.0)::integer
  );
end $$;

-- Read-only recap (never marks heard prematurely before confirmed playback/sharing).
-- Enforces server-side character ownership when p_user is supplied.
-- The membership-only installation predates the optional Play commerce RPC.
create function public.buddy_journal_access(p_user uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare allowance jsonb;
begin
  if to_regprocedure('public.android_commerce(uuid,text,uuid,text)') is not null then
    execute 'select public.android_commerce($1)' into allowance using p_user;
    return allowance;
  end if;
  if exists(select 1 from public.android_memberships where user_id=p_user and expires_at>now()
    and state in ('SUBSCRIPTION_STATE_ACTIVE','SUBSCRIPTION_STATE_CANCELED','SUBSCRIPTION_STATE_IN_GRACE_PERIOD')) then
    return '{"active":true,"ownedCharacters":["seraphina","gothic_red","demon_queen"]}';
  end if;
  return '{}';
end $$;
revoke all on function public.buddy_journal_access(uuid) from public,anon,authenticated;
grant execute on function public.buddy_journal_access(uuid) to service_role;

create function public.buddy_journal_recap(
  p_user uuid,
  p_character text,
  p_mark_heard boolean default false
)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  state_row public.buddy_journal_state;
  allowance jsonb;
  heard_ids uuid[] := '{}';
  opening_entry public.buddy_journal_entries;
  recap_text text;
  match_terms jsonb := '[]'::jsonb;
begin
  if p_character not in ('seraphina','gothic_red','demon_queen') then
    raise exception 'Invalid character';
  end if;

  if p_user is not null then
    allowance := public.buddy_journal_access(p_user);
    if not coalesce(allowance->'ownedCharacters' ? p_character, false)
       or not (coalesce((allowance->>'active')::boolean, false) or coalesce((allowance->>'remainingSeconds')::integer, 0) > 0) then
      return jsonb_build_object('denied', true, 'reason', 'character_locked', 'recap', '');
    end if;
  end if;

  select * into state_row
    from public.buddy_journal_state
    where character_id = p_character;

  if p_user is not null then
    select heard_entry_ids into heard_ids
      from public.buddy_journal_user_state
      where user_id = p_user and character_id = p_character;
    heard_ids := coalesce(heard_ids, '{}');
  end if;

  -- Select at most one unheard entry (most recent valid entry not yet greeted for this user).
  select * into opening_entry
    from public.buddy_journal_entries
    where character_id = p_character
      and not (id = any(heard_ids))
      and entry_date >= coalesce(state_row.last_valid_entry_date - 2, entry_date)
    order by entry_date desc
    limit 1;

  if p_mark_heard and p_user is not null and opening_entry.id is not null then
    perform pg_advisory_xact_lock(hashtextextended('juser:' || p_user::text || ':' || p_character, 0));
    select coalesce(heard_entry_ids, '{}') into heard_ids
      from public.buddy_journal_user_state
      where user_id = p_user and character_id = p_character;
    if opening_entry.id = any(heard_ids) then
      opening_entry := null;
    else
      insert into public.buddy_journal_user_state (
        user_id, character_id, last_heard_entry_date, heard_entry_ids, last_greeted_at
      ) values (
        p_user, p_character, opening_entry.entry_date, array[opening_entry.id], now()
      )
      on conflict (user_id, character_id) do update set
        last_heard_entry_date = greatest(coalesce(buddy_journal_user_state.last_heard_entry_date, opening_entry.entry_date), opening_entry.entry_date),
        heard_entry_ids = (
          select coalesce(array_agg(item order by ord), '{}')
          from (
            select item, ord from unnest(array_append(buddy_journal_user_state.heard_entry_ids, opening_entry.id))
              with ordinality as t(item, ord)
            order by ord desc
            limit 30
          ) trimmed
        ),
        last_greeted_at = now();
    end if;
  end if;

  if opening_entry.id is not null then
    select coalesce(jsonb_agg(distinct term), '[]'::jsonb) into match_terms
    from (
      select lower(w) as term
      from unnest(opening_entry.keywords) w
      where char_length(w) >= 4
      union all
      select distinct w
      from regexp_split_to_table(lower(opening_entry.headline || ' ' || opening_entry.compact_recap), '[^[:alnum:]]+') w
      where char_length(w) >= 5
        and w not in ('about','after','again','before','being','could','first','found','morning','night','quiet','quietly','spent','started','still','their','there','these','thing','things','today','tried','while','worked','would')
      limit 10
    ) terms;
  end if;

  recap_text := public.buddy_journal_build_recap(p_character, opening_entry.id, 430);
  if recap_text = '' and state_row.last_valid_recap <> '' then
    recap_text := state_row.last_valid_recap;
  end if;

  return jsonb_build_object(
    'character', p_character,
    'entryDate', state_row.last_valid_entry_date,
    'recap', recap_text,
    'estimatedTokens', ceil(char_length(recap_text) / 4.0)::integer,
    'openingEntryId', opening_entry.id,
    'openingDate', opening_entry.entry_date,
    'openingHeadline', opening_entry.headline,
    'openingMatchTerms', match_terms
  );
end $$;

create function public.buddy_journal_mark_heard(
  p_user uuid,
  p_character text,
  p_entry_date date
)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  target_id uuid;
  allowance jsonb;
begin
  if p_user is null or p_character not in ('seraphina','gothic_red','demon_queen') or p_entry_date is null then
    return jsonb_build_object('marked', false, 'reason', 'invalid');
  end if;

  allowance := public.buddy_journal_access(p_user);
  if not coalesce(allowance->'ownedCharacters' ? p_character, false)
     or not (coalesce((allowance->>'active')::boolean, false) or coalesce((allowance->>'remainingSeconds')::integer, 0) > 0) then
    return jsonb_build_object('denied', true, 'marked', false);
  end if;

  select id into target_id
    from public.buddy_journal_entries
    where character_id = p_character and entry_date = p_entry_date;
  if target_id is null then return jsonb_build_object('marked', false, 'reason', 'not_found'); end if;

  perform pg_advisory_xact_lock(hashtextextended('juser:' || p_user::text || ':' || p_character, 0));
  insert into public.buddy_journal_user_state (
    user_id, character_id, last_heard_entry_date, heard_entry_ids, last_greeted_at
  ) values (
    p_user, p_character, p_entry_date, array[target_id], now()
  )
  on conflict (user_id, character_id) do update set
    last_heard_entry_date = greatest(coalesce(buddy_journal_user_state.last_heard_entry_date, p_entry_date), p_entry_date),
    heard_entry_ids = case
      when target_id = any(buddy_journal_user_state.heard_entry_ids) then buddy_journal_user_state.heard_entry_ids
      else (
        select coalesce(array_agg(item order by ord), '{}')
        from (
          select item, ord from unnest(array_append(buddy_journal_user_state.heard_entry_ids, target_id))
            with ordinality as t(item, ord)
          order by ord desc
          limit 30
        ) trimmed
      )
    end,
    last_greeted_at = now();
  return jsonb_build_object('marked', true);
end $$;

-- Unconditional server-side character ownership check regardless of client label.
-- Searches BOTH full journal history AND approved backstory sections, returning at most ONE concise result.
create function public.buddy_journal_lookup(
  p_user uuid,
  p_character text,
  p_query text
)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  clean_query text := left(trim(coalesce(p_query, '')), 100);
  allowance jsonb;
  hit record;
begin
  if p_user is null or p_character not in ('seraphina','gothic_red','demon_queen') then
    return jsonb_build_object('denied', true, 'reason', 'invalid_character');
  end if;

  allowance := public.buddy_journal_access(p_user);
  if not coalesce(allowance->'ownedCharacters' ? p_character, false)
     or not (coalesce((allowance->>'active')::boolean, false) or coalesce((allowance->>'remainingSeconds')::integer, 0) > 0) then
    return jsonb_build_object('denied', true, 'reason', 'character_locked');
  end if;

  if char_length(clean_query) < 2 then
    return jsonb_build_object('match', null);
  end if;

  with tokens as (
    select distinct w
    from regexp_split_to_table(lower(clean_query), '[^[:alnum:]]+') w
    where length(w) > 2
      and w not in ('the','and','with','that','this','what','about','have','you','your','user','was','for','are','how','did','can','tell','remember','happened','earlier','last','day','days')
    limit 8
  ),
  tsq as (
    select nullif(string_agg(w, ' | '), '') as or_query
    from tokens
  ),
  journal_hits as (
    select
      'journal'::text as source,
      e.entry_date,
      null::text as section,
      e.headline,
      case
        when char_length(e.compact_recap || ' ' || split_part(e.diary_entry, '.', 1) || '.') <= 220
          then e.compact_recap || ' ' || split_part(e.diary_entry, '.', 1) || '.'
        else regexp_replace(left(e.compact_recap || ' ' || split_part(e.diary_entry, '.', 1) || '.', 220), '\s+\S*$', '')
      end as detail,
      coalesce(ts_rank(e.search_vector, to_tsquery('english', (select or_query from tsq))), 0) * 5 +
      coalesce((select count(*) from tokens t where strpos(lower(e.headline || ' ' || e.diary_entry || ' ' || e.compact_recap || ' ' || array_to_string(e.keywords, ' ')), t.w) > 0), 0) * 2
      as score
    from public.buddy_journal_entries e
    where e.character_id = p_character
      and (
        ((select or_query from tsq) is not null and e.search_vector @@ to_tsquery('english', (select or_query from tsq)))
        or exists (
          select 1 from tokens t
          where strpos(lower(e.headline || ' ' || e.diary_entry || ' ' || e.compact_recap || ' ' || array_to_string(e.keywords, ' ')), t.w) > 0
        )
      )
  ),
  backstory_sections as (
    select
      b.version,
      kv.key as section_key,
      case
        when jsonb_typeof(kv.value) = 'array' then (
          select string_agg(elem, ' ') from jsonb_array_elements_text(kv.value) elem
        )
        else kv.value #>> '{}'
      end as section_text
    from public.buddy_character_backstories b
    cross join lateral jsonb_each(b.canon_json) kv
    where b.character_id = p_character
      and b.status = 'approved'
      and kv.key not in ('voice_authority', 'fullName')
  ),
  backstory_hits as (
    select
      'backstory'::text as source,
      null::date as entry_date,
      bs.section_key as section,
      initcap(replace(bs.section_key, '_', ' ')) || ' (Canon Backstory v' || bs.version || ')' as headline,
      case
        when char_length(bs.section_text) <= 220 then bs.section_text
        else regexp_replace(left(bs.section_text, 220), '\s+\S*$', '')
      end as detail,
      coalesce((select count(*) from tokens t where strpos(lower(replace(bs.section_key, '_', ' ')), t.w) > 0), 0) * 4 +
      coalesce((select count(*) from tokens t where strpos(lower(bs.section_text), t.w) > 0), 0) * 2 +
      coalesce(ts_rank(to_tsvector('english', bs.section_key || ' ' || bs.section_text), to_tsquery('english', (select or_query from tsq))), 0) * 4
      as score
    from backstory_sections bs
    where exists (
      select 1 from tokens t
      where strpos(lower(replace(bs.section_key, '_', ' ') || ' ' || bs.section_text), t.w) > 0
    )
    or ((select or_query from tsq) is not null and to_tsvector('english', bs.section_key || ' ' || bs.section_text) @@ to_tsquery('english', (select or_query from tsq)))
  ),
  combined as (
    select * from journal_hits
    union all
    select * from backstory_hits
  )
  select * into hit
  from combined
  order by score desc, entry_date desc nulls last
  limit 1;

  if not found then
    return jsonb_build_object('match', null);
  end if;

  return jsonb_build_object(
    'match', jsonb_strip_nulls(jsonb_build_object(
      'source', hit.source,
      'entryDate', hit.entry_date,
      'section', hit.section,
      'headline', hit.headline,
      'detail', hit.detail
    ))
  );
end $$;

revoke all on function
  public.buddy_journal_build_recap(text, uuid, integer),
  public.buddy_journal_context(text, date),
  public.buddy_journal_record_entry(text, date, integer, jsonb),
  public.buddy_journal_recap(uuid, text, boolean),
  public.buddy_journal_mark_heard(uuid, text, date),
  public.buddy_journal_lookup(uuid, text, text)
  from public, anon, authenticated;

grant execute on function
  public.buddy_journal_build_recap(text, uuid, integer),
  public.buddy_journal_context(text, date),
  public.buddy_journal_record_entry(text, date, integer, jsonb),
  public.buddy_journal_recap(uuid, text, boolean),
  public.buddy_journal_mark_heard(uuid, text, date),
  public.buddy_journal_lookup(uuid, text, text)
  to service_role;

create index buddy_commitment_start on public.buddy_journal_commitments(opened_entry_id);
create index buddy_commitment_end on public.buddy_journal_commitments(resolved_entry_id);
create index buddy_entries_canon on public.buddy_journal_entries(character_id,backstory_version);
create index buddy_state_canon on public.buddy_journal_state(character_id,backstory_version);
create index buddy_state_last_entry on public.buddy_journal_state(last_valid_entry_id);
