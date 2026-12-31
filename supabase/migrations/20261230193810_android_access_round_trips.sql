-- Internal only. Keep payment verification outside the transaction and never
-- meter a stale receipt until Play has confirmed it.
create function public.android_checked_access(
  p_user_id uuid, p_session_id uuid, p_meter boolean, p_end boolean
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  receipt text;
  verified timestamptz;
begin
  select purchase_token, verified_at into receipt, verified
  from public.android_memberships where user_id = p_user_id for update;
  if not found then
    return jsonb_build_object('access', jsonb_build_object('active',false,'remainingSeconds',0));
  end if;
  if receipt <> 'complimentary:' || p_user_id::text and verified < now() - interval '2 minutes' then
    return jsonb_build_object('refreshToken', receipt);
  end if;
  return jsonb_build_object('access',
    public.android_voice_access(p_user_id, p_session_id, p_meter, p_end));
end;
$$;

-- Fail closed before consuming quota. Fish has a separate lease and commerce
-- sessions check wallet ownership instead.
create function public.android_start_voice(p_user_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  plan jsonb := public.android_voice_access(p_user_id);
begin
  if (plan->>'active')::boolean is not true
    or ((plan->>'expiresAt')::timestamptz > clock_timestamp()) is not true
    or ((plan->>'remainingSeconds')::bigint > 0) is not true then
    return jsonb_build_object('membershipRequired', true);
  end if;
  return public.consume_companion_voice_quota(p_user_id);
end;
$$;

revoke all on function public.android_checked_access(uuid,uuid,boolean,boolean),
  public.android_start_voice(uuid) from public, anon, authenticated;
grant execute on function public.android_checked_access(uuid,uuid,boolean,boolean),
  public.android_start_voice(uuid) to service_role;
