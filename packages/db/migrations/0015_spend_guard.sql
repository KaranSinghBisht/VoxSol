-- 0015: the spend guard for paid AI calls (voice today: Sarvam's speech to
-- text and text to speech; a language model later, with its own kind).
--
-- Before every paid call the server reserves what the call can cost at
-- most, in one transaction under two row locks: the user's counter for the
-- day, then the app's counter for the month, always in that order, so
-- reservations take turns and never deadlock. The call runs only once the
-- reservation has committed, and is settled afterwards to what it really
-- cost, which can only lower the counters. So the sum of what was reserved
-- in a month, settled or not, is never above the monthly budget, however
-- many calls arrive at once: a call whose reservation would pass either
-- limit is refused before anything is spent.
--
-- The limits and prices are compiled into the functions below (and mirrored
-- in src/spend/spend-rules.ts, where a test compares them), never passed by
-- the app: the app names a kind and a number of the provider's own units
-- (whole seconds of audio, or characters), and the database prices them.
-- Amounts are micro-rupees (one millionth of a rupee), GST included,
-- kept as integers and always rounded up.
--
-- The app may read the counters and its calls, and reserve and settle
-- through the two functions. It can't insert, update or delete any of these
-- rows itself, so it can't raise a limit, reset a counter or delete a
-- record. Days and months are India's (UTC+05:30, which has no daylight
-- saving), by the database's clock.

-- Rs 10 a day for each user, and Rs 1,000 a month for the whole app.
create function voxsol.spend_daily_limit()
returns bigint
language sql
immutable
set search_path = ''
as $$ select 10000000::bigint $$;

create function voxsol.spend_monthly_budget()
returns bigint
language sql
immutable
set search_path = ''
as $$ select 1000000000::bigint $$;

-- Every rule in one row, for the app to read and a test to compare:
-- - stt_max_seconds: the longest recording one call may be charged for (the
--   app's own cap; Sarvam's REST endpoint takes at most 30 seconds);
-- - tts_max_characters: the longest text one call may speak (Sarvam takes
--   2,500 per request);
-- - stt_per_minute: Saaras, Rs 0.49 a minute billed per second, plus 18% GST;
-- - tts_per_thousand: Bulbul v4 Flash, Rs 2.00 per 1,000 characters, plus
--   18% GST. Sarvam's pricing page, checked 8 Dec 2026.
create function voxsol.spend_rules()
returns table (
  daily_limit bigint,
  monthly_budget bigint,
  stt_max_seconds integer,
  tts_max_characters integer,
  stt_per_minute bigint,
  tts_per_thousand bigint
)
language sql
immutable
set search_path = ''
as $$
  select voxsol.spend_daily_limit(), voxsol.spend_monthly_budget(), 15, 600,
    578200::bigint, 2360000::bigint;
$$;

-- What `units` of `kind` cost at most, rounded up: whole seconds of audio
-- for speech to text, characters for text to speech. Zero units cost
-- nothing (a call settled as not billed). Anything else is refused.
create function voxsol.spend_cost(kind text, units integer)
returns bigint
language plpgsql
immutable
set search_path = ''
as $$
declare
  rules record;
begin
  select * into rules from voxsol.spend_rules();
  if kind = 'speech_to_text' and units between 0 and rules.stt_max_seconds then
    return (units::bigint * rules.stt_per_minute + 59) / 60;
  end if;
  if kind = 'text_to_speech' and units between 0 and rules.tts_max_characters then
    return (units::bigint * rules.tts_per_thousand + 999) / 1000;
  end if;
  raise exception using errcode = 'VX008', message = 'a spend is a known kind within its cap';
end
$$;

-- India's day and month at a moment.
create function voxsol.spend_period(moment timestamptz)
returns table (day date, month date)
language sql
immutable
set search_path = ''
as $$
  select ((moment at time zone 'UTC') + interval '5 hours 30 minutes')::date,
    pg_catalog.date_trunc('month', (moment at time zone 'UTC') + interval '5 hours 30 minutes')::date;
$$;

create table voxsol.spend_daily (
  user_id uuid not null references voxsol.users (id) on delete cascade,
  day date not null,
  spent bigint not null check (spent between 0 and voxsol.spend_daily_limit()),
  primary key (user_id, day)
);

create table voxsol.spend_monthly (
  month date primary key,
  spent bigint not null check (spent between 0 and voxsol.spend_monthly_budget())
);

-- One row per paid call: what was reserved, and what it was settled to.
create table voxsol.spend_calls (
  id bigint generated always as identity primary key,
  user_id uuid not null references voxsol.users (id) on delete cascade,
  kind text not null check (kind in ('speech_to_text', 'text_to_speech')),
  units integer not null check (units >= 1),
  reserved bigint not null check (reserved >= 0),
  settled_units integer check (settled_units between 0 and units),
  settled bigint check (settled between 0 and reserved),
  day date not null,
  month date not null,
  created_at timestamptz not null,
  settled_at timestamptz,
  constraint spend_calls_settled_whole check (
    (settled is null) = (settled_units is null) and (settled is null) = (settled_at is null)
  )
);

create index spend_calls_user_day on voxsol.spend_calls (user_id, day);

-- A call is settled once, and nothing else about it ever changes.
create function voxsol.spend_calls_check()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.settled is not null or new.settled is null
    or (new.id, new.user_id, new.kind, new.units, new.reserved, new.day, new.month, new.created_at)
      is distinct from
      (old.id, old.user_id, old.kind, old.units, old.reserved, old.day, old.month, old.created_at) then
    raise exception using errcode = 'VX005', message = 'a spend is settled once, and only that';
  end if;
  return new;
end
$$;
revoke all on function voxsol.spend_calls_check() from public;

create trigger spend_calls_check
  before update on voxsol.spend_calls
  for each row execute function voxsol.spend_calls_check();

create trigger spend_calls_never_delete
  before delete on voxsol.spend_calls
  for each row execute function voxsol.refuse_change();

create trigger spend_calls_never_truncate
  before truncate on voxsol.spend_calls
  for each statement execute function voxsol.refuse_change();

-- Reserves what `units` of `kind` cost for the user, by the database's
-- clock, or says which limit refuses it: 'reserved' with the call's ID,
-- 'daily_limit' or 'monthly_budget' (nothing written then). Takes the
-- user's day row, then the month's row, each `for update`, so two
-- reservations take turns and the second sees what the first added.
-- Security definer: the counters are out of the app's reach.
create function voxsol.reserve_spend(target uuid, call_kind text, call_units integer)
returns table (outcome text, call_id bigint, cost bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  at timestamptz := voxsol.clock();
  price bigint;
  on_day date;
  in_month date;
  day_spent bigint;
  month_spent bigint;
  new_id bigint;
begin
  if call_units is null or call_units < 1 then
    raise exception using errcode = 'VX008', message = 'a spend reserves at least one unit';
  end if;
  price := voxsol.spend_cost(call_kind, call_units);
  select p.day, p.month into on_day, in_month from voxsol.spend_period(at) p;
  insert into voxsol.spend_daily (user_id, day, spent) values (target, on_day, 0)
    on conflict (user_id, day) do nothing;
  select d.spent into day_spent from voxsol.spend_daily d
    where d.user_id = target and d.day = on_day for update;
  insert into voxsol.spend_monthly (month, spent) values (in_month, 0)
    on conflict (month) do nothing;
  select m.spent into month_spent from voxsol.spend_monthly m where m.month = in_month for update;
  if day_spent + price > voxsol.spend_daily_limit() then
    return query select 'daily_limit'::text, null::bigint, price;
    return;
  end if;
  if month_spent + price > voxsol.spend_monthly_budget() then
    return query select 'monthly_budget'::text, null::bigint, price;
    return;
  end if;
  update voxsol.spend_daily d set spent = d.spent + price
    where d.user_id = target and d.day = on_day;
  update voxsol.spend_monthly m set spent = m.spent + price where m.month = in_month;
  insert into voxsol.spend_calls (user_id, kind, units, reserved, day, month, created_at)
    values (target, call_kind, call_units, price, on_day, in_month, at)
    returning id into new_id;
  return query select 'reserved'::text, new_id, price;
end
$$;
revoke all on function voxsol.reserve_spend(uuid, text, integer) from public;
grant execute on function voxsol.reserve_spend(uuid, text, integer) to voxsol_app;

-- Settles one of the user's reserved calls to the units it really used (at
-- most those reserved), and gives back the difference on the counters of
-- the day and month it was reserved in. Returns the settled cost. Takes the
-- same locks in the same order as a reservation, then the call's row, so a
-- second settle of the same call waits and is refused.
create function voxsol.settle_spend(target uuid, call bigint, actual_units integer)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  found_call record;
  price bigint;
begin
  select c.day, c.month into found_call from voxsol.spend_calls c
    where c.id = call and c.user_id = target;
  if not found then
    raise exception using errcode = 'VX008', message = 'no such call for this user';
  end if;
  perform 1 from voxsol.spend_daily d
    where d.user_id = target and d.day = found_call.day for update;
  perform 1 from voxsol.spend_monthly m where m.month = found_call.month for update;
  select c.kind, c.units, c.reserved, c.settled, c.day, c.month into found_call
    from voxsol.spend_calls c where c.id = call and c.user_id = target for update;
  if found_call.settled is not null or actual_units is null
    or actual_units < 0 or actual_units > found_call.units then
    raise exception using errcode = 'VX008', message = 'a call is settled once, within what it reserved';
  end if;
  price := voxsol.spend_cost(found_call.kind, actual_units);
  update voxsol.spend_calls c
    set settled_units = actual_units, settled = price, settled_at = voxsol.clock()
    where c.id = call;
  update voxsol.spend_daily d set spent = d.spent - (found_call.reserved - price)
    where d.user_id = target and d.day = found_call.day;
  update voxsol.spend_monthly m set spent = m.spent - (found_call.reserved - price)
    where m.month = found_call.month;
  return price;
end
$$;
revoke all on function voxsol.settle_spend(uuid, bigint, integer) from public;
grant execute on function voxsol.settle_spend(uuid, bigint, integer) to voxsol_app;

revoke all on function voxsol.spend_daily_limit() from public;
revoke all on function voxsol.spend_monthly_budget() from public;
revoke all on function voxsol.spend_rules() from public;
revoke all on function voxsol.spend_cost(text, integer) from public;
revoke all on function voxsol.spend_period(timestamptz) from public;
grant execute on function voxsol.spend_daily_limit() to voxsol_app;
grant execute on function voxsol.spend_monthly_budget() to voxsol_app;
grant execute on function voxsol.spend_rules() to voxsol_app;
grant execute on function voxsol.spend_cost(text, integer) to voxsol_app;
grant execute on function voxsol.spend_period(timestamptz) to voxsol_app;

alter table voxsol.spend_daily enable row level security;
alter table voxsol.spend_monthly enable row level security;
alter table voxsol.spend_calls enable row level security;
create policy app_access on voxsol.spend_daily to voxsol_app using (true) with check (true);
create policy app_access on voxsol.spend_monthly to voxsol_app using (true) with check (true);
create policy app_access on voxsol.spend_calls to voxsol_app using (true) with check (true);
revoke all on table voxsol.spend_daily, voxsol.spend_monthly, voxsol.spend_calls from public;
-- Read only: every write goes through reserve_spend and settle_spend.
grant select on table voxsol.spend_daily, voxsol.spend_monthly, voxsol.spend_calls to voxsol_app;

call voxsol.revoke_api_roles();
