create table public.estimate_store_purchases (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('credit', 'pro')),
  eligible boolean not null default false,
  finalized boolean not null default false,
  expires_at timestamptz,
  redeemed_at timestamptz
);

create index estimate_store_purchases_user_idx
  on public.estimate_store_purchases(user_id);

create table public.estimate_results (
  user_id uuid not null references auth.users(id) on delete cascade,
  estimate_key text not null,
  free_month date,
  result jsonb not null,
  primary key (user_id, estimate_key)
);

create index estimate_results_month_idx
  on public.estimate_results(user_id, free_month)
  where free_month is not null;

alter table public.estimate_store_purchases enable row level security;
alter table public.estimate_results enable row level security;
revoke all on public.estimate_store_purchases, public.estimate_results from anon, authenticated;
grant select on public.estimate_store_purchases to service_role;

create function public.estimate_billing_quota(p_user uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with calendar as (
    select date_trunc('month', now() at time zone 'Europe/Istanbul') as month_start
  )
  select jsonb_build_object(
    'freeLeft', greatest(0, 5 - (
      select count(*) from public.estimate_results
      where user_id = p_user and free_month = calendar.month_start::date
    )),
    'paidLeft', (
      select count(*) from public.estimate_store_purchases
      where user_id = p_user and kind = 'credit' and finalized and eligible and redeemed_at is null
    ),
    'pro', exists (
      select 1 from public.estimate_store_purchases
      where user_id = p_user and kind = 'pro' and finalized and eligible and expires_at > now()
    ),
    'resetsAt', (calendar.month_start + interval '1 month') at time zone 'Europe/Istanbul'
  )
  from calendar;
$$;

create function public.estimate_register_purchase(
  p_user uuid, p_token text, p_kind text, p_eligible boolean, p_finalized boolean, p_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));

  insert into public.estimate_store_purchases as existing
    (token, user_id, kind, eligible, finalized, expires_at)
  values (p_token, p_user, p_kind, p_eligible, p_finalized, p_expires_at)
  on conflict (token) do update
  set eligible = excluded.eligible,
      finalized = existing.finalized or excluded.finalized,
      expires_at = excluded.expires_at
  where existing.user_id = excluded.user_id and existing.kind = excluded.kind;

  return found;
end;
$$;

create function public.estimate_use_quota(p_user uuid, p_key text, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  snapshot jsonb;
  prior_result jsonb;
  used_free_month date;
  next_credit text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));

  snapshot := public.estimate_billing_quota(p_user);
  select result into prior_result from public.estimate_results
    where user_id = p_user and estimate_key = p_key;
  if found then
    return jsonb_build_object('estimate', prior_result, 'quota', snapshot);
  end if;

  if (snapshot ->> 'pro')::boolean then
    used_free_month := null;
  elsif (snapshot ->> 'freeLeft')::integer > 0 then
    used_free_month := date_trunc('month', now() at time zone 'Europe/Istanbul')::date;
  else
    select token into next_credit from public.estimate_store_purchases
      where user_id = p_user and kind = 'credit' and finalized and eligible and redeemed_at is null
      order by token limit 1;
    if not found then
      return jsonb_build_object('estimate', null, 'quota', snapshot);
    end if;

    update public.estimate_store_purchases set redeemed_at = now() where token = next_credit;
  end if;

  insert into public.estimate_results (user_id, estimate_key, free_month, result)
    values (p_user, p_key, used_free_month, p_result);

  return jsonb_build_object('estimate', p_result, 'quota', public.estimate_billing_quota(p_user));
end;
$$;

revoke execute on function public.estimate_billing_quota(uuid) from public, anon, authenticated;
revoke execute on function public.estimate_register_purchase(uuid, text, text, boolean, boolean, timestamptz) from public, anon, authenticated;
revoke execute on function public.estimate_use_quota(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.estimate_billing_quota(uuid) to service_role;
grant execute on function public.estimate_register_purchase(uuid, text, text, boolean, boolean, timestamptz) to service_role;
grant execute on function public.estimate_use_quota(uuid, text, jsonb) to service_role;
