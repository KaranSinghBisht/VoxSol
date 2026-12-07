-- 0001: the voxsol schema, the role the app connects as, the database's
-- clock, and users.
--
-- Run by the project's owner role (`postgres` on Supabase), which is not a
-- superuser there but has CREATEROLE. Nothing in these files needs more.
-- The runner has already created the schema and its bookkeeping table
-- (src/migrate/runner.ts).
--
-- How a table stays out of reach of Supabase's public API, four ways over:
--   1. The schema is not one the Data API exposes (it exposes `public`).
--   2. anon, authenticated and service_role get no USAGE on the schema.
--   3. They hold no privilege on any table, sequence or function in it.
--   4. Every table has row level security on, and its only policy names
--      voxsol_app, so any other role that isn't the owner sees no rows.
-- voxsol_app, the role the deployed app logs in as, has no BYPASSRLS and
-- only the privileges each table grants it below.

revoke all on schema voxsol from public;

-- The app's role. NOLOGIN here: it gets a password once, by hand, so no
-- secret is ever in a file (see the package README).
do $$
begin
  if not exists (select from pg_catalog.pg_roles where rolname = 'voxsol_app') then
    create role voxsol_app nologin noinherit;
    -- Server-side limits for every session of the app, also through the
    -- pooler, which opens its server connections as this role.
    alter role voxsol_app set statement_timeout = '5s';
    alter role voxsol_app set lock_timeout = '3s';
    alter role voxsol_app set idle_in_transaction_session_timeout = '10s';
  end if;
end
$$;

grant usage on schema voxsol to voxsol_app;

-- Takes away every privilege Supabase's API roles could hold in this schema.
-- Each migration calls it last. The roles don't exist outside Supabase.
create procedure voxsol.revoke_api_roles()
language plpgsql
set search_path = ''
as $$
declare
  api_role text;
begin
  foreach api_role in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select from pg_catalog.pg_roles where rolname = api_role) then
      execute format('revoke all on schema voxsol from %I', api_role);
      execute format('revoke all on all tables in schema voxsol from %I', api_role);
      execute format('revoke all on all sequences in schema voxsol from %I', api_role);
      execute format('revoke all on all functions in schema voxsol from %I', api_role);
      execute format('revoke all on all procedures in schema voxsol from %I', api_role);
    end if;
  end loop;
end
$$;
revoke all on procedure voxsol.revoke_api_roles() from public;

-- The one clock every time in these tables comes from: the database's,
-- never a caller's, so a wrong or hostile clock in a function instance
-- can't stretch an expiry or a limit. It is the time the current statement
-- started, not the transaction (now()): a transaction held open across an
-- expiry still sees the expiry pass at its next statement. One statement
-- reads one time, so a row's defaults and checks agree. Milliseconds, the
-- precision a JavaScript Date carries, so a time read back compares equal.
create function voxsol.clock()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select pg_catalog.date_trunc('milliseconds', pg_catalog.statement_timestamp());
$$;
revoke all on function voxsol.clock() from public;
grant execute on function voxsol.clock() to voxsol_app;

-- True while voxsol.erase_user (0006) is erasing this user, in that one
-- transaction. Setting the flag by hand helps nobody: deleting still needs
-- DELETE, which the app role doesn't have.
create function voxsol.erasing(target uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(pg_catalog.current_setting('voxsol.erasing', true), '') = target::text;
$$;
revoke all on function voxsol.erasing(uuid) from public;
grant execute on function voxsol.erasing(uuid) to voxsol_app;

-- Refuses any change to a row that is never updated or deleted, except a
-- delete during voxsol.erase_user for that row's user.
create function voxsol.refuse_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Nested, so a statement-level (TRUNCATE) firing never reads `old`.
  if tg_op = 'DELETE' then
    if voxsol.erasing(old.user_id) then
      return old;
    end if;
  end if;
  raise exception using errcode = 'VX005', message = 'this row can not be changed';
end
$$;
revoke all on function voxsol.refuse_change() from public;

revoke all on table voxsol.schema_migrations from public;
alter table voxsol.schema_migrations enable row level security;

-- One row per Privy user. Nothing from the Google profile: no name, email or
-- picture. The wallet is the embedded Solana wallet the server has verified
-- for this user, so routes take it from here, not from the request.
create table voxsol.users (
  id uuid primary key default gen_random_uuid(),
  privy_user_id text not null unique
    check (privy_user_id ~ '^did:privy:[A-Za-z0-9]{1,128}$'),
  wallet_address text unique
    check (wallet_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  wallet_verified_at timestamptz,
  -- Null until the user picks one; the app falls back to the browser's.
  language text check (language in ('en', 'hi')),
  currency text check (currency ~ '^[A-Z]{3}$'),
  -- The facts the app may set. Each one's time is stamped by the trigger
  -- below, from the database's clock, never written by the app.
  adult_confirmed boolean not null default false,
  adult_confirmed_at timestamptz,
  terms_version text check (terms_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
  terms_accepted_at timestamptz,
  privacy_version text check (privacy_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
  privacy_accepted_at timestamptz,
  created_at timestamptz not null default voxsol.clock(),
  last_seen_at timestamptz not null default voxsol.clock(),
  -- Lets a contact name its signer as this user's own wallet (0003).
  unique (id, wallet_address),
  constraint users_wallet_verified check ((wallet_address is null) = (wallet_verified_at is null)),
  constraint users_adult_confirmed check (adult_confirmed = (adult_confirmed_at is not null)),
  constraint users_terms_accepted check ((terms_version is null) = (terms_accepted_at is null)),
  constraint users_privacy_accepted check ((privacy_version is null) = (privacy_accepted_at is null))
);

-- Stamps each fact's time when the fact changes, from the database's
-- clock, and every write to a user as a sighting (last_seen_at). Once
-- verified, a user's wallet never changes: Privy's embedded wallet is fixed
-- for the account, and a swapped address would redirect everything the
-- server reads or builds for this user. An 18+ confirmation can't be
-- taken back. (Tests that age a row switch this trigger off for one
-- transaction, as the owner.)
create function voxsol.users_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  at timestamptz := voxsol.clock();
begin
  if old.wallet_address is not null and new.wallet_address is distinct from old.wallet_address then
    raise exception using errcode = 'VX007', message = 'the verified wallet can not change';
  end if;
  if old.adult_confirmed and not new.adult_confirmed then
    raise exception using errcode = 'VX005', message = 'an 18+ confirmation stays';
  end if;
  new.last_seen_at := at;
  if new.wallet_address is distinct from old.wallet_address then new.wallet_verified_at := at; end if;
  if new.adult_confirmed and not old.adult_confirmed then new.adult_confirmed_at := at; end if;
  if new.terms_version is distinct from old.terms_version then new.terms_accepted_at := at; end if;
  if new.privacy_version is distinct from old.privacy_version then new.privacy_accepted_at := at; end if;
  return new;
end
$$;
revoke all on function voxsol.users_stamp() from public;

create trigger users_stamp
  before update on voxsol.users
  for each row execute function voxsol.users_stamp();

alter table voxsol.users enable row level security;
create policy app_access on voxsol.users to voxsol_app using (true) with check (true);
revoke all on table voxsol.users from public;
grant select on table voxsol.users to voxsol_app;
-- Facts only: every time comes from a column default or the trigger.
grant insert (privy_user_id) on table voxsol.users to voxsol_app;
grant update (
  wallet_address, language, currency, adult_confirmed, terms_version, privacy_version
) on table voxsol.users to voxsol_app;

call voxsol.revoke_api_roles();
