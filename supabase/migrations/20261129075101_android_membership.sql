create table public.android_memberships (
  user_id uuid primary key references auth.users(id) on delete cascade,
  purchase_token text not null unique,
  order_id text not null,
  state text not null,
  expires_at timestamptz not null,
  verified_at timestamptz not null default now(),
  used_ms bigint not null default 0 check (used_ms >= 0),
  session_id uuid,
  last_tick timestamptz
);
alter table public.android_memberships enable row level security;
revoke all on public.android_memberships from public, anon, authenticated;
grant all on public.android_memberships to service_role;

create function public.record_android_purchase(p_user_id uuid, p_token text, p_order text, p_state text, p_expiry timestamptz)
returns void language plpgsql security invoker set search_path = public as $$
declare previous public.android_memberships;
begin
  if exists (select 1 from public.android_memberships where purchase_token=p_token and user_id<>p_user_id) then
    raise exception 'Purchase belongs to another account';
  end if;
  select * into previous from public.android_memberships where user_id=p_user_id for update;
  if found and previous.purchase_token<>p_token and previous.expires_at>p_expiry then return; end if;
  insert into public.android_memberships(user_id,purchase_token,order_id,state,expires_at)
  values(p_user_id,p_token,p_order,p_state,p_expiry)
  on conflict(user_id) do update set purchase_token=excluded.purchase_token,
    used_ms=case when android_memberships.order_id=excluded.order_id then android_memberships.used_ms else 0 end,
    session_id=case when android_memberships.order_id=excluded.order_id then android_memberships.session_id else null end,
    last_tick=case when android_memberships.order_id=excluded.order_id then android_memberships.last_tick else null end,
    order_id=excluded.order_id,state=excluded.state,expires_at=excluded.expires_at,verified_at=now();
end $$;

create function public.android_voice_access(p_user_id uuid, p_session_id uuid default null, p_meter boolean default false, p_end boolean default false)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare membership public.android_memberships; active boolean; elapsed bigint;
begin
  select * into membership from public.android_memberships where user_id=p_user_id for update;
  if not found then return jsonb_build_object('active',false,'remainingSeconds',0); end if;
  active := membership.expires_at>now() and membership.state in ('SUBSCRIPTION_STATE_ACTIVE','SUBSCRIPTION_STATE_CANCELED','SUBSCRIPTION_STATE_IN_GRACE_PERIOD');
  if p_meter or p_end then
    if membership.session_id is not null and membership.last_tick>now()-interval '45 seconds' and membership.session_id is distinct from p_session_id then
      raise exception 'Voice is already connected on another device';
    end if;
    if membership.last_tick is not null then
      elapsed := greatest(0,least(45000,floor(extract(epoch from (now()-membership.last_tick))*1000)::bigint));
      membership.used_ms := membership.used_ms+elapsed;
    end if;
    if p_end or not active or membership.used_ms>=7200000 then
      membership.session_id := null; membership.last_tick := null;
    else
      membership.session_id := coalesce(p_session_id,gen_random_uuid()); membership.last_tick := now();
    end if;
    update public.android_memberships set used_ms=membership.used_ms, session_id=membership.session_id,last_tick=membership.last_tick where user_id=p_user_id;
  end if;
  return jsonb_build_object('active',active,'remainingSeconds',greatest(0,(7200000-membership.used_ms)/1000),
    'sessionId',membership.session_id,'expiresAt',membership.expires_at);
end $$;
revoke all on function public.record_android_purchase(uuid,text,text,text,timestamptz) from public,anon,authenticated;
revoke all on function public.android_voice_access(uuid,uuid,boolean,boolean) from public,anon,authenticated;
grant execute on function public.record_android_purchase(uuid,text,text,text,timestamptz) to service_role;
grant execute on function public.android_voice_access(uuid,uuid,boolean,boolean) to service_role;
