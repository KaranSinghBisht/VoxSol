-- 0001: the voxsol schema, the role the app connects as, and users.
--
-- Run by the project's owner role (`postgres` on Supabase), which is not a
-- superuser there but has CREATEROLE and BYPASSRLS. Nothing in these files
-- needs more than that. The runner has already created the schema and its
-- bookkeeping table (src/migrate/runner.ts).
--
-- How a table stays out of reach of Supabase's public API, four ways over:
--   1. The schema is not one the Data API exposes (it exposes `public`).
--   2. anon, authenticated and service_role get no USAGE on the schema.
--   3. They hold no privilege on any table, sequence or function in it.
--   4. Every table has row level security on and no policies, so a role that
--      is neither the owner nor marked BYPASSRLS reads and writes nothing.
-- voxsol_app, the role the deployed app logs in as, is marked BYPASSRLS
-- and gets only the privileges each table grants it below.

revoke all on schema voxsol from public;

-- The app's role. NOLOGIN here: it gets a password once, by hand, so no
-- secret is ever in a file (see the package README). BYPASSRLS because the
-- tables have no policies; its reach is the grants below and nothing else.
do $$
begin
  if not exists (select from pg_catalog.pg_roles where rolname = 'voxsol_app') then
    create role voxsol_app nologin noinherit bypassrls;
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

-- Refuses any change: for rows that are never updated or deleted.
create function voxsol.refuse_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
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
  adult_confirmed_at timestamptz,
  terms_version text check (terms_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
  terms_accepted_at timestamptz,
  privacy_version text check (privacy_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
  privacy_accepted_at timestamptz,
  created_at timestamptz not null,
  last_seen_at timestamptz not null,
  constraint users_wallet_verified check ((wallet_address is null) = (wallet_verified_at is null)),
  constraint users_terms_accepted check ((terms_version is null) = (terms_accepted_at is null)),
  constraint users_privacy_accepted check ((privacy_version is null) = (privacy_accepted_at is null))
);

-- Once verified, a user's wallet never changes: Privy's embedded wallet is
-- fixed for the account, and a swapped address would redirect everything
-- the server reads or builds for this user.
create function voxsol.users_keep_wallet()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.wallet_address is not null and new.wallet_address is distinct from old.wallet_address then
    raise exception using errcode = 'VX007', message = 'the verified wallet can not change';
  end if;
  return new;
end
$$;
revoke all on function voxsol.users_keep_wallet() from public;

create trigger users_keep_wallet
  before update on voxsol.users
  for each row execute function voxsol.users_keep_wallet();

alter table voxsol.users enable row level security;
revoke all on table voxsol.users from public;
grant select, insert on table voxsol.users to voxsol_app;
grant update (
  wallet_address, wallet_verified_at, language, currency, adult_confirmed_at,
  terms_version, terms_accepted_at, privacy_version, privacy_accepted_at, last_seen_at
) on table voxsol.users to voxsol_app;

call voxsol.revoke_api_roles();
