alter table public.android_memberships add column plan text not null default 'plus' check (plan in ('plus','pro'));
create table public.android_wallets (
  user_id uuid primary key references auth.users on delete cascade,
  grandfathered boolean not null default false,
  session_id uuid,
  paid_until timestamptz,
  paid_from timestamptz,
  monthly_reserved bigint not null default 0,
  cycle_expiry timestamptz,
  item_reservations jsonb not null default '[]'
);
insert into public.android_wallets(user_id, grandfathered)
select user_id,true from public.android_memberships
where expires_at>now() and state in ('SUBSCRIPTION_STATE_ACTIVE','SUBSCRIPTION_STATE_CANCELED','SUBSCRIPTION_STATE_IN_GRACE_PERIOD');
create table public.android_items (
  token text primary key,
  user_id uuid not null references auth.users on delete cascade,
  product text not null,
  order_id text not null,
  credit_ms bigint not null default 0,
  spent_ms bigint not null default 0,
  revoked boolean not null default false,
  created_at timestamptz not null default now(),
  check (spent_ms between 0 and credit_ms)
);
create table public.android_void_items (token text primary key);
alter table public.android_void_items enable row level security;
revoke all on public.android_void_items from public,anon,authenticated;
grant all on public.android_void_items to service_role;
create index android_items_account on public.android_items(user_id, created_at);
create table public.android_plan_tokens (
  token text primary key,
  user_id uuid not null references auth.users on delete cascade
);
insert into public.android_plan_tokens select purchase_token,user_id from public.android_memberships;
create table public.android_relay_tickets (
  token uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  character text not null,
  session_id uuid not null,
  provider_token text not null,
  expires_at timestamptz not null default now()+interval '45 seconds'
);
alter table public.android_wallets enable row level security;
alter table public.android_items enable row level security;
alter table public.android_plan_tokens enable row level security;
alter table public.android_relay_tickets enable row level security;
revoke all on public.android_wallets,public.android_items,public.android_plan_tokens,public.android_relay_tickets from public,anon,authenticated;
grant all on public.android_wallets,public.android_items,public.android_plan_tokens,public.android_relay_tickets to service_role;

create function public.android_record_plan(p_user uuid,p_token text,p_linked text,p_order text,p_state text,p_expiry timestamptz,p_plan text)
returns void language plpgsql set search_path=public,pg_temp as $$
declare prior public.android_memberships;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
  select * into prior from public.android_memberships where user_id=p_user;
  if exists(select 1 from public.android_plan_tokens where token=p_token and user_id<>p_user) then
    raise exception 'Purchase belongs to another account';
  end if;
  if prior.purchase_token is distinct from p_token
    and exists(select 1 from public.android_plan_tokens where token=p_token)
    and prior.purchase_token is not null then return; end if;
  if prior.purchase_token is distinct from p_token and prior.expires_at>now()
    and p_linked is distinct from prior.purchase_token
    and not prior.purchase_token like 'complimentary:%'
    and prior.state in ('SUBSCRIPTION_STATE_ACTIVE','SUBSCRIPTION_STATE_CANCELED','SUBSCRIPTION_STATE_IN_GRACE_PERIOD')
    then raise exception 'Existing subscription must be replaced'; end if;
  insert into public.android_plan_tokens values(p_token,p_user) on conflict do nothing;
  if not exists(select 1 from public.android_plan_tokens where token=p_token and user_id=p_user) then
    raise exception 'Purchase belongs to another account';
  end if;
  insert into public.android_memberships(user_id,purchase_token,order_id,state,expires_at,plan)
    values(p_user,p_token,p_order,p_state,p_expiry,p_plan)
  on conflict(user_id) do update set
    used_ms=case when prior.order_id=p_order or (p_linked=prior.purchase_token and p_token<>prior.purchase_token) or p_expiry<=prior.expires_at
      then prior.used_ms else 0 end,
    purchase_token=p_token,order_id=p_order,state=p_state,expires_at=p_expiry,plan=p_plan,verified_at=now();
end $$;

create function public.android_record_item(p_user uuid,p_token text,p_order text,p_product text)
returns void language plpgsql set search_path=public,pg_temp as $$
declare credit bigint;
begin
  credit:=case p_product when 'buddy_voice_1h' then 3600000 when 'buddy_voice_3h' then 10800000
    when 'buddy_voice_6h' then 21600000 when 'buddy_crimson' then 0 when 'buddy_demon_queen' then 0 end;
  if credit is null then raise exception 'Unknown product'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
  perform pg_advisory_xact_lock(hashtextextended(p_token,1));
  if exists(select 1 from public.android_void_items where token=p_token) then
    raise exception 'Purchase was refunded';
  end if;
  insert into public.android_items(token,user_id,product,order_id,credit_ms)
    values(p_token,p_user,p_product,p_order,credit) on conflict do nothing;
  if not exists(select 1 from public.android_items where token=p_token and user_id=p_user
      and product=p_product and order_id=p_order and not revoked) then
    raise exception 'Purchase cannot be credited';
  end if;
end $$;

create function public.android_void_item(p_token text)
returns void language plpgsql set search_path=public,pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_token,1));
  insert into public.android_void_items values(p_token) on conflict do nothing;
  update public.android_items set revoked=true where token=p_token;
end $$;
revoke all on function public.android_void_item(text) from public,anon,authenticated;
grant execute on function public.android_void_item(text) to service_role;

create function public.android_commerce(p_user uuid,p_action text default 'status',p_call uuid default null,p_character text default 'seraphina')
returns jsonb language plpgsql set search_path=public,pg_temp as $$
declare
  membership public.android_memberships;
  wallet public.android_wallets;
  item public.android_items;
  active boolean;
  owned text[];
  monthly bigint;
  purchased bigint;
  debit bigint;
  portion bigint;
  step_ms bigint:=0;
  unused bigint;
  reserved_monthly bigint:=0;
  allocations jsonb:='[]';
  allocation jsonb;
  ts timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,0));
  ts:=clock_timestamp();
  select * into membership from public.android_memberships where user_id=p_user;
  select * into wallet from public.android_wallets where user_id=p_user;
  active:=coalesce(membership.expires_at>ts and membership.state in
    ('SUBSCRIPTION_STATE_ACTIVE','SUBSCRIPTION_STATE_CANCELED','SUBSCRIPTION_STATE_IN_GRACE_PERIOD'),false);
  owned:=array['seraphina'];
  if wallet.grandfathered or exists(select 1 from public.android_items where user_id=p_user and product='buddy_crimson' and not revoked)
    then owned:=array_append(owned,'gothic_red'); end if;
  if wallet.grandfathered or exists(select 1 from public.android_items where user_id=p_user and product='buddy_demon_queen' and not revoked)
    then owned:=array_append(owned,'demon_queen'); end if;
  monthly:=case when active then greatest(0,(case when membership.plan='pro' then 18000000 else 7200000 end)-membership.used_ms) else 0 end;
  select coalesce(sum(credit_ms-spent_ms),0) into purchased from public.android_items where user_id=p_user and not revoked;
  if p_action='release' and wallet.session_id=p_call then
    unused:=greatest(0,floor(extract(epoch from wallet.paid_until-ts)*1000)::bigint);
    -- Latest debits are purchased time, so restore those first.
    for allocation in select value from jsonb_array_elements(wallet.item_reservations) with ordinality e(value,pos) order by pos desc loop
      exit when unused=0;
      portion:=least(unused,(allocation->>'ms')::bigint);
      update public.android_items set spent_ms=spent_ms-portion
        where token=allocation->>'token' and user_id=p_user;
      unused:=unused-portion;
    end loop;
    if unused>0 and membership.expires_at=wallet.cycle_expiry then
      update public.android_memberships set used_ms=greatest(0,used_ms-least(unused,wallet.monthly_reserved)) where user_id=p_user;
    end if;
    update public.android_wallets set session_id=null,paid_from=null,paid_until=null,
      monthly_reserved=0,item_reservations='[]',cycle_expiry=null where user_id=p_user;
    return '{"released":true}';
  elsif p_action='reserve' then
    if p_call is null or not (p_character=any(owned)) then raise exception 'Character is locked'; end if;
    if wallet.paid_until>ts then
      if wallet.session_id is distinct from p_call then raise exception 'Voice is already connected on another device'; end if;
      return jsonb_build_object('authorizedMs',floor(extract(epoch from wallet.paid_until-ts)*1000),
        'paidUntil',wallet.paid_until,'monthlySeconds',ceil(monthly/1000.0),'purchasedSeconds',ceil(purchased/1000.0));
    end if;
    step_ms:=least(15000,monthly+purchased);
    if active and monthly>0 then
      step_ms:=least(step_ms,greatest(0,ceil(extract(epoch from membership.expires_at-ts)*1000)::bigint));
    end if;
    if step_ms>0 then
      debit:=least(step_ms,monthly);
      reserved_monthly:=debit;
      if debit>0 then
        update public.android_memberships set used_ms=used_ms+debit where user_id=p_user;
      end if;
      monthly:=monthly-debit;
      debit:=step_ms-debit;
      purchased:=purchased-debit;
      for item in select * from public.android_items where user_id=p_user and not revoked and spent_ms<credit_ms order by created_at,token loop
        exit when debit=0;
        portion:=least(debit,item.credit_ms-item.spent_ms);
        update public.android_items set spent_ms=spent_ms+portion where token=item.token;
        allocations:=allocations||jsonb_build_array(jsonb_build_object('token',item.token,'ms',portion));
        debit:=debit-portion;
      end loop;
      wallet.paid_until:=ts+step_ms*interval '1 millisecond';
      insert into public.android_wallets(user_id,session_id,paid_from,paid_until,monthly_reserved,cycle_expiry,item_reservations)
      values(p_user,p_call,ts,wallet.paid_until,reserved_monthly,membership.expires_at,allocations)
      on conflict(user_id) do update set session_id=p_call,paid_from=ts,paid_until=excluded.paid_until,
        monthly_reserved=excluded.monthly_reserved,cycle_expiry=excluded.cycle_expiry,item_reservations=excluded.item_reservations;
    end if;
  end if;
  return jsonb_build_object('active',active,'plan',case when active then membership.plan end,'expiresAt',membership.expires_at,
    'ownedCharacters',owned,'monthlySeconds',ceil(monthly/1000.0),'purchasedSeconds',ceil(purchased/1000.0),
    'remainingSeconds',ceil((monthly+purchased)/1000.0),'authorizedMs',step_ms,'paidUntil',wallet.paid_until);
end $$;

revoke all on function public.android_record_plan(uuid,text,text,text,text,timestamptz,text),
  public.android_record_item(uuid,text,text,text),public.android_commerce(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.android_record_plan(uuid,text,text,text,text,timestamptz,text),
  public.android_record_item(uuid,text,text,text),public.android_commerce(uuid,text,uuid,text) to service_role;
