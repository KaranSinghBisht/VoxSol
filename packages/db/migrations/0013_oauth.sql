-- 0013: the Claude connection's authorization server (apps/web/src/features/mcp).
--
-- Four tables: authorization requests waiting for the user's decision, the
-- grants users approved, each grant's one authorization code, and the
-- access and refresh tokens issued under a grant. Every secret is kept only
-- as the hex SHA-256 of 256 random bits, so a copy of these tables holds no
-- usable token, and there is no key anywhere that could mint one.
--
-- Every time comes from voxsol.clock(). The app says how long a row lasts
-- (lifetime_seconds, bounded here) and a trigger stamps created_at and
-- expires_at; the app can't write any time column. A grant ends at most 90
-- days after it was made, however often it is refreshed (the check on
-- oauth_grants), or earlier when it is revoked: revoked_by says who or what
-- ended it, and a trigger stamps revoked_at and refuses any later change.
--
-- A grant is connected from its first token exchange (connected, stamped
-- connected_at). Only then does it replace the user's other grants to the
-- same client, so an approval that is abandoned, or made on a link someone
-- forwarded, can't disconnect a connection that works.
--
-- Nothing is written before sign-in: /oauth/authorize only checks the
-- request and hands it to the consent page, and a request row is made by
-- the signed-in user's first consent call, already theirs. Each user has at
-- most 5 waiting, counted under a per-user lock by the insert trigger, so
-- nobody can fill the table for everyone else.
--
-- The app may insert and read these tables, and update only the columns
-- that move a row forward (a request's taken, a code's used, a token's
-- retired, a grant's connected and revoked_by), never back. It deletes
-- nothing: voxsol.prune_oauth() removes dead rows for the daily
-- housekeeping job. voxsol.revoke_all_oauth_grants() ends every connection
-- at once, for the owner switching the connection off for good; the app
-- role can't call it.
--
-- The audit log takes three new kinds, mcp_connect, mcp_revoke and
-- mcp_reuse, written by @voxsol/db in the same transaction as the change.

create table voxsol.oauth_requests (
  handle_hash text primary key check (handle_hash ~ '^[0-9a-f]{64}$'),
  client_id text not null check (char_length(client_id) between 1 and 256),
  -- The registered client's name (apps/web clients.ts), never the client's own claim.
  client_name text not null check (char_length(client_name) between 1 and 64),
  redirect_uri text not null check (char_length(redirect_uri) between 1 and 512),
  -- The client's own state, returned with the code untouched.
  state text check (char_length(state) <= 512),
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  resource text not null check (char_length(resource) between 1 and 256),
  offered text[] not null check (
    offered <@ array['read', 'propose']::text[] and 'read' = any (offered)
    and cardinality(offered) <= 2
  ),
  downgraded boolean not null,
  -- The signed-in user who opened it: nobody else can see or decide it.
  user_id uuid not null references voxsol.users (id) on delete cascade,
  -- Decided: a request is decided once.
  taken boolean not null default false,
  lifetime_seconds integer not null check (lifetime_seconds between 1 and 600),
  created_at timestamptz not null,
  expires_at timestamptz not null
);

create index oauth_requests_waiting on voxsol.oauth_requests (user_id, expires_at) where not taken;

create table voxsol.oauth_grants (
  id uuid primary key default gen_random_uuid(),
  -- Creation order, for listing newest first without ties.
  number bigint generated always as identity unique,
  user_id uuid not null references voxsol.users (id) on delete cascade,
  client_id text not null check (char_length(client_id) between 1 and 256),
  client_name text not null check (char_length(client_name) between 1 and 64),
  redirect_uri text not null check (char_length(redirect_uri) between 1 and 512),
  scopes text[] not null check (
    scopes <@ array['read', 'propose']::text[] and 'read' = any (scopes)
    and cardinality(scopes) <= 2
  ),
  resource text not null check (char_length(resource) between 1 and 256),
  -- At most 90 days (oauth_grants_absolute_lifetime, below), which no refresh extends.
  lifetime_seconds integer not null check (lifetime_seconds >= 1),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  connected boolean not null default false,
  connected_at timestamptz,
  -- Moved forward at most once a minute by voxsol.oauth_find_access_token.
  last_used_at timestamptz,
  revoked_by text check (
    revoked_by in (
      'user', 'client', 'replaced', 'mismatch', 'code_reused', 'refresh_reused', 'operator'
    )
  ),
  revoked_at timestamptz,
  constraint oauth_grants_absolute_lifetime
    check (expires_at <= created_at + interval '7776000 seconds'),
  constraint oauth_grants_connected check ((connected_at is not null) = connected),
  constraint oauth_grants_revoked check ((revoked_at is null) = (revoked_by is null))
);

create index oauth_grants_live on voxsol.oauth_grants (user_id, client_id)
  where revoked_by is null;

create table voxsol.oauth_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  -- One code per grant.
  grant_id uuid not null unique references voxsol.oauth_grants (id) on delete cascade,
  redirect_uri text not null check (char_length(redirect_uri) between 1 and 512),
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  lifetime_seconds integer not null check (lifetime_seconds between 1 and 600),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  used boolean not null default false
);

create table voxsol.oauth_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  grant_id uuid not null references voxsol.oauth_grants (id) on delete cascade,
  kind text not null check (kind in ('access', 'refresh')),
  -- An hour at most for an access token, 30 days for a refresh token.
  lifetime_seconds integer not null check (
    lifetime_seconds >= 1
    and lifetime_seconds <= case kind when 'access' then 3600 else 2592000 end
  ),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  -- A refresh token is retired when it is rotated; seen again, it revokes its grant.
  retired boolean not null default false,
  constraint oauth_tokens_retired check (not retired or kind = 'refresh')
);

create index oauth_tokens_grant on voxsol.oauth_tokens (grant_id);

-- Every OAuth row's times, by the database's clock: made now, and lasting
-- lifetime_seconds. Whatever the insert said about either is replaced.
create function voxsol.oauth_stamp_times()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_at := voxsol.clock();
  new.expires_at := new.created_at + pg_catalog.make_interval(secs => new.lifetime_seconds);
  return new;
end
$$;
revoke all on function voxsol.oauth_stamp_times() from public;

create trigger oauth_requests_stamp before insert on voxsol.oauth_requests
  for each row execute function voxsol.oauth_stamp_times();
create trigger oauth_grants_stamp before insert on voxsol.oauth_grants
  for each row execute function voxsol.oauth_stamp_times();
create trigger oauth_codes_stamp before insert on voxsol.oauth_codes
  for each row execute function voxsol.oauth_stamp_times();
create trigger oauth_tokens_stamp before insert on voxsol.oauth_tokens
  for each row execute function voxsol.oauth_stamp_times();

-- At most 5 requests waiting (neither decided nor expired) per user,
-- counted after taking that user's lock, so two inserts for the last place
-- queue and the second counts the first. Read committed (the app's level):
-- each statement after the lock sees what the last holder committed.
create function voxsol.oauth_requests_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  waiting integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voxsol.oauth_requests:' || new.user_id::text, 0)
  );
  select count(*) into waiting from voxsol.oauth_requests r
  where r.user_id = new.user_id and not r.taken and r.expires_at > voxsol.clock();
  if waiting >= 5 then
    raise exception using errcode = 'VX012', message = 'too many authorization requests waiting';
  end if;
  return new;
end
$$;
revoke all on function voxsol.oauth_requests_cap() from public;

create trigger oauth_requests_cap before insert on voxsol.oauth_requests
  for each row execute function voxsol.oauth_requests_cap();

-- A request is decided once.
create function voxsol.oauth_requests_move()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.taken and not new.taken then
    raise exception using errcode = 'VX005', message = 'a request is decided once';
  end if;
  return new;
end
$$;
revoke all on function voxsol.oauth_requests_move() from public;

create trigger oauth_requests_move before update on voxsol.oauth_requests
  for each row execute function voxsol.oauth_requests_move();

-- A code is used once and for good.
create function voxsol.oauth_codes_move()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.used and not new.used then
    raise exception using errcode = 'VX005', message = 'a used code stays used';
  end if;
  return new;
end
$$;
revoke all on function voxsol.oauth_codes_move() from public;

create trigger oauth_codes_move before update on voxsol.oauth_codes
  for each row execute function voxsol.oauth_codes_move();

-- A refresh token is retired once and for good.
create function voxsol.oauth_tokens_move()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.retired and not new.retired then
    raise exception using errcode = 'VX005', message = 'a retired token stays retired';
  end if;
  return new;
end
$$;
revoke all on function voxsol.oauth_tokens_move() from public;

create trigger oauth_tokens_move before update on voxsol.oauth_tokens
  for each row execute function voxsol.oauth_tokens_move();

-- A grant connects once, only while live, and is revoked once; each move
-- is timed here by the database's clock.
create function voxsol.oauth_grants_move()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  at timestamptz := voxsol.clock();
begin
  if new.connected is distinct from old.connected then
    if old.connected or old.revoked_by is not null or old.expires_at <= at then
      raise exception using errcode = 'VX001', message = 'only a live grant connects, once';
    end if;
    new.connected_at := at;
  end if;
  if new.revoked_by is distinct from old.revoked_by then
    if old.revoked_by is not null then
      raise exception using errcode = 'VX001', message = 'a grant is revoked once';
    end if;
    new.revoked_at := at;
  end if;
  return new;
end
$$;
revoke all on function voxsol.oauth_grants_move() from public;

create trigger oauth_grants_move before update on voxsol.oauth_grants
  for each row execute function voxsol.oauth_grants_move();

-- Every request to /mcp: the grant of a live access token under a live
-- grant, and the whole seconds it has left, rounded up. It also moves the
-- grant's last_used_at, at most once a minute, which the app can't write
-- itself (it writes no time column): so security definer, and nothing else.
create function voxsol.oauth_find_access_token(hash text)
returns table (grant_id uuid, expires_in integer)
language sql
security definer
set search_path = ''
as $$
  with found as (
    select g.id,
      pg_catalog.ceil(extract(epoch from t.expires_at - voxsol.clock()))::integer as seconds_left
    from voxsol.oauth_tokens t
    join voxsol.oauth_grants g on g.id = t.grant_id
    where t.token_hash = hash and t.kind = 'access' and t.expires_at > voxsol.clock()
      and g.revoked_by is null and g.expires_at > voxsol.clock()
  ), touched as (
    update voxsol.oauth_grants g set last_used_at = voxsol.clock()
    from found f
    where g.id = f.id
      and (g.last_used_at is null or g.last_used_at <= voxsol.clock() - interval '1 minute')
    returning g.id
  )
  select id, seconds_left from found;
$$;
revoke all on function voxsol.oauth_find_access_token(text) from public;
grant execute on function voxsol.oauth_find_access_token(text) to voxsol_app;

-- For the daily housekeeping job: requests decided or expired; grants
-- revoked or expired more than 30 days ago, and approvals never connected
-- after a day (their codes and tokens go with them); codes a day past
-- their expiry (a used code is kept that long, so a replay is still caught
-- and revokes its grant); expired tokens. Returns how many rows it deleted.
create function voxsol.prune_oauth()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  at timestamptz := voxsol.clock();
  pruned bigint := 0;
  deleted bigint;
begin
  delete from voxsol.oauth_requests where taken or expires_at <= at;
  get diagnostics deleted = row_count;
  pruned := pruned + deleted;
  delete from voxsol.oauth_grants
  where (revoked_at is not null and revoked_at < at - interval '30 days')
    or expires_at < at - interval '30 days'
    or (not connected and created_at < at - interval '1 day');
  get diagnostics deleted = row_count;
  pruned := pruned + deleted;
  delete from voxsol.oauth_codes where expires_at < at - interval '1 day';
  get diagnostics deleted = row_count;
  pruned := pruned + deleted;
  delete from voxsol.oauth_tokens where expires_at <= at;
  get diagnostics deleted = row_count;
  return pruned + deleted;
end
$$;
revoke all on function voxsol.prune_oauth() from public;
grant execute on function voxsol.prune_oauth() to voxsol_app;

-- Ends every live connection at once, each with its mcp_revoke entry (by
-- 'operator') in its user's chain: for the owner switching the connection
-- off for good, since unsetting MCP_ENABLED only stops answering, and
-- switching it back on would revive every refresh token under 30 days old.
-- Owner only: no grant to the app role. Returns how many it ended.
create function voxsol.revoke_all_oauth_grants()
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  live record;
  ended bigint := 0;
begin
  for live in
    select g.id, g.user_id, g.client_id, g.connected from voxsol.oauth_grants g
    where g.revoked_by is null and g.expires_at > voxsol.clock()
    order by g.number
    for update
  loop
    update voxsol.oauth_grants set revoked_by = 'operator' where id = live.id;
    insert into voxsol.audit_log (user_id, kind, proposal_id, data)
    values (
      live.user_id, 'mcp_revoke', null,
      pg_catalog.jsonb_build_object(
        'grantId', live.id::text, 'clientId', live.client_id, 'by', 'operator',
        'connected', live.connected
      )
    );
    ended := ended + 1;
  end loop;
  return ended;
end
$$;
revoke all on function voxsol.revoke_all_oauth_grants() from public;

-- REPLACED WHOLE, as 0010 warns: every kind the audit log takes, the three
-- new ones last. The list must match AUDIT_KINDS in src/audit/audit-entry.ts
-- (test/account-audit.test.ts reads this check back and compares).
alter table voxsol.audit_log drop constraint audit_log_kind_check;
alter table voxsol.audit_log add constraint audit_log_kind_check check (
  kind in (
    'intent', 'simulation', 'approval', 'signature', 'transcript', 'outcome',
    'first_use', 'contact_change', 'mcp_connect', 'mcp_revoke', 'mcp_reuse'
  )
);

alter table voxsol.oauth_requests enable row level security;
create policy app_access on voxsol.oauth_requests to voxsol_app using (true) with check (true);
revoke all on table voxsol.oauth_requests from public;
grant select on table voxsol.oauth_requests to voxsol_app;
grant insert (
  handle_hash, client_id, client_name, redirect_uri, state, code_challenge, resource, offered,
  downgraded, user_id, lifetime_seconds
) on table voxsol.oauth_requests to voxsol_app;
grant update (taken) on table voxsol.oauth_requests to voxsol_app;

alter table voxsol.oauth_grants enable row level security;
create policy app_access on voxsol.oauth_grants to voxsol_app using (true) with check (true);
revoke all on table voxsol.oauth_grants from public;
grant select on table voxsol.oauth_grants to voxsol_app;
grant insert (
  user_id, client_id, client_name, redirect_uri, scopes, resource, lifetime_seconds
) on table voxsol.oauth_grants to voxsol_app;
grant update (connected, revoked_by) on table voxsol.oauth_grants to voxsol_app;

alter table voxsol.oauth_codes enable row level security;
create policy app_access on voxsol.oauth_codes to voxsol_app using (true) with check (true);
revoke all on table voxsol.oauth_codes from public;
grant select on table voxsol.oauth_codes to voxsol_app;
grant insert (code_hash, grant_id, redirect_uri, code_challenge, lifetime_seconds)
  on table voxsol.oauth_codes to voxsol_app;
grant update (used) on table voxsol.oauth_codes to voxsol_app;

alter table voxsol.oauth_tokens enable row level security;
create policy app_access on voxsol.oauth_tokens to voxsol_app using (true) with check (true);
revoke all on table voxsol.oauth_tokens from public;
grant select on table voxsol.oauth_tokens to voxsol_app;
grant insert (token_hash, grant_id, kind, lifetime_seconds) on table voxsol.oauth_tokens
  to voxsol_app;
grant update (retired) on table voxsol.oauth_tokens to voxsol_app;

call voxsol.revoke_api_roles();
