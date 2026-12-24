create function public.append_companion_note(p_note text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  note text := btrim(regexp_replace(p_note, '[[:space:]]+', ' ', 'g'));
begin
  if account_id is null or (auth.jwt()->>'is_anonymous') is distinct from 'false'
     or note is null or char_length(note) not between 1 and 160 then
    return false;
  end if;

  insert into public.companion_memory as memory(user_id, notes)
  values (account_id, note)
  on conflict (user_id) do update
    set notes = concat_ws(E'\n', nullif(memory.notes, ''), excluded.notes)
  where cardinality(string_to_array(memory.notes, E'\n')) < 12
    and not (lower(note) = any(string_to_array(lower(memory.notes), E'\n')));

  return found;
end;
$$;

revoke all on function public.append_companion_note(text) from public, anon, authenticated;
grant execute on function public.append_companion_note(text) to authenticated;
