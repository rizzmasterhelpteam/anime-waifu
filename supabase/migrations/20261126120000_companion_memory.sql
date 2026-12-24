create table public.companion_memory (
  user_id uuid primary key references auth.users(id) on delete cascade,
  notes text not null default '' check (length(notes) <= 1931 and
    cardinality(string_to_array(notes, E'\n')) <= 12 and
    notes !~ E'[^\\n]{161}'),
  recap text not null default '' check (length(recap) <= 320),
  recap_expires_at timestamptz not null default (now() + interval '7 days')
);
alter table public.companion_memory enable row level security;
revoke all on public.companion_memory from public, anon, authenticated;
grant select, insert, update, delete on public.companion_memory to authenticated;
create policy own_companion_memory on public.companion_memory
  for all to authenticated
  using ((select auth.uid()) = user_id and (select auth.jwt()->>'is_anonymous') = 'false')
  with check ((select auth.uid()) = user_id and (select auth.jwt()->>'is_anonymous') = 'false');
