-- 0016: requests Claude asks the user to approve, and the user's pause.
--
-- A request is not a proposal. It stores the typed intent (symbols, an exact
-- decimal amount, and for a send the contact's row id) and waits ten
-- minutes. Nothing here is a transaction, an address copied from the model,
-- or text the model wrote. Linking one to a proposal sets proposal_id once,
-- while it is still pending and unexpired, and does not change its status:
-- the proposal is created by the same code that creates any other proposal.
--
-- The three-pending cap counts pending rows that are not linked and not
-- expired, so a request the user has already started does not keep an ask
-- slot. The ten-an-hour cap counts every insert in the last hour. Both run
-- under one advisory lock per user. A pause row refuses new inserts and the
-- app cancels what is still pending and not linked, in that same transaction.
-- A request the user has opened stays pending: it is theirs to decide.
--
-- The app role cannot delete, and cannot write a time. Pruning rows older
-- than 30 days (a decided row, or a pending row that already has a proposal)
-- and lifting a pause are security definer. A request goes with its user, its
-- contact or its proposal, by cascade. A pruned grant sets grant_id null and
-- leaves the request, which is why the client name is copied onto the row.

create table voxsol.agent_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references voxsol.users (id) on delete cascade,
  -- Null after the grant is pruned. The insert trigger refuses a null.
  grant_id uuid references voxsol.oauth_grants (id) on delete set null,
  client_name text not null check (char_length(client_name) between 1 and 64),
  kind text not null check (kind in ('swap', 'send')),
  from_symbol text check (from_symbol in ('SOL', 'USDC', 'USDT')),
  to_symbol text check (to_symbol in ('SOL', 'USDC', 'USDT')),
  token_symbol text check (token_symbol in ('SOL', 'USDC', 'USDT')),
  amount text not null check (
    amount ~ '^(0|[1-9][0-9]{0,19})(\.[0-9]{1,18})?$' and amount ~ '[1-9]'
  ),
  unit text not null check (unit in ('token', 'inr', 'usd')),
  contact_id uuid,
  proposal_id uuid,
  status text not null default 'pending'
    check (status in ('pending', 'declined', 'cancelled', 'expired')),
  created_at timestamptz not null default voxsol.clock(),
  expires_at timestamptz not null default voxsol.clock() + interval '10 minutes',
  status_changed_at timestamptz not null default voxsol.clock(),
  check (
    (kind = 'swap' and from_symbol is not null and to_symbol is not null
      and from_symbol <> to_symbol and token_symbol is null and contact_id is null)
    or (kind = 'send' and token_symbol is not null and contact_id is not null
      and from_symbol is null and to_symbol is null)
  ),
  check (expires_at = created_at + interval '10 minutes'),
  constraint agent_requests_contact foreign key (contact_id, user_id)
    references voxsol.contacts (id, user_id) on delete cascade,
  constraint agent_requests_proposal foreign key (proposal_id, user_id, kind)
    references voxsol.proposals (id, user_id, kind) on delete cascade,
  -- Once the user has opened it, it stays as it is: the proposal says how it went.
  constraint agent_requests_opened check (proposal_id is null or status = 'pending')
);

create unique index agent_requests_one_per_proposal on voxsol.agent_requests (proposal_id)
  where proposal_id is not null;

create index agent_requests_waiting on voxsol.agent_requests (user_id)
  where status = 'pending' and proposal_id is null;
create index agent_requests_hourly on voxsol.agent_requests (user_id, created_at);
create index agent_requests_grant on voxsol.agent_requests (grant_id, created_at desc);
create index agent_requests_overdue on voxsol.agent_requests (expires_at)
  where status = 'pending' and proposal_id is null;

-- One pause per user. The app inserts it and cannot delete it; lift_agent_pause does.
create table voxsol.agent_pauses (
  user_id uuid primary key references voxsol.users (id) on delete cascade,
  set_by text not null check (set_by in ('user', 'client')),
  paused_at timestamptz not null default voxsol.clock()
);

-- Forward only, and the typed fields never change. grant_id may become null
-- when its grant is pruned, and nothing else about that update changes.
-- proposal_id is set once, from null, while pending and unexpired, and not
-- in the same update as a status change. Expired is only once the clock
-- says the ten minutes are up.
create function voxsol.agent_requests_check_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  at timestamptz := voxsol.clock();
begin
  if new.user_id is distinct from old.user_id
    or new.client_name is distinct from old.client_name
    or new.kind is distinct from old.kind
    or new.from_symbol is distinct from old.from_symbol
    or new.to_symbol is distinct from old.to_symbol
    or new.token_symbol is distinct from old.token_symbol
    or new.amount is distinct from old.amount
    or new.unit is distinct from old.unit
    or new.contact_id is distinct from old.contact_id
    or new.created_at is distinct from old.created_at
    or new.expires_at is distinct from old.expires_at
    or (
      new.status is not distinct from old.status
      and new.status_changed_at is distinct from old.status_changed_at
    )
  then
    raise exception using errcode = 'VX005', message = 'agent request fields are fixed';
  end if;
  if new.grant_id is distinct from old.grant_id
    and (new.grant_id is not null or old.grant_id is null) then
    raise exception using errcode = 'VX005', message = 'agent request grant can only be cleared';
  end if;
  if new.status is not distinct from old.status
    and new.proposal_id is not distinct from old.proposal_id
    and new.grant_id is not distinct from old.grant_id then
    raise exception using errcode = 'VX001', message = 'agent request did not change';
  end if;
  if new.status is distinct from old.status and new.proposal_id is distinct from old.proposal_id then
    raise exception using errcode = 'VX001', message = 'agent request cannot move and link together';
  end if;
  if new.status is distinct from old.status then
    if old.status <> 'pending' or new.status not in ('declined', 'cancelled', 'expired') then
      raise exception using errcode = 'VX001', message = 'agent request status can not move that way';
    end if;
    if new.status = 'expired' and at < old.expires_at then
      raise exception using errcode = 'VX001', message = 'agent request has not expired yet';
    end if;
    new.status_changed_at := at;
  end if;
  if new.proposal_id is distinct from old.proposal_id and (
    old.proposal_id is not null or new.proposal_id is null
    or old.status <> 'pending' or at >= old.expires_at
  ) then
    raise exception using errcode = 'VX001', message = 'agent request cannot be linked now';
  end if;
  return new;
end
$$;
revoke all on function voxsol.agent_requests_check_transition() from public;

create trigger agent_requests_check_transition
  before update on voxsol.agent_requests
  for each row execute function voxsol.agent_requests_check_transition();

-- The user's ask lock, a live propose grant, a live contact for a send, and
-- the two caps. The ask lock is the same one a pause takes, so a pause and
-- an insert cannot pass each other.
create function voxsol.agent_requests_check_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  at timestamptz := voxsol.clock();
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voxsol.agent_requests:' || new.user_id::text, 0)
  );
  if exists (select 1 from voxsol.agent_pauses where user_id = new.user_id) then
    raise exception using errcode = 'VX015', message = 'agent requests are paused';
  end if;
  -- Locked while it is checked: a disconnect waits for this ask, or this
  -- ask waits for the disconnect and is refused.
  perform 1 from voxsol.oauth_grants g
  where g.id = new.grant_id and g.user_id = new.user_id
    and g.connected and g.revoked_by is null and g.expires_at > at
    and 'propose' = any (g.scopes)
  for share;
  if not found then
    raise exception using errcode = 'VX016', message = 'agent request grant is not live';
  end if;
  -- The address book is not locked. The plan checks the contact again, and
  -- that lock before the audit chain's is the wrong way round for a plan.
  if new.kind = 'send' and not exists (
    select 1 from voxsol.contacts c
    where c.id = new.contact_id and c.user_id = new.user_id and c.removed_by is null
  ) then
    raise exception using errcode = 'VX010', message = 'contact not live';
  end if;
  if (
    select count(*) from voxsol.agent_requests
    where user_id = new.user_id and status = 'pending'
      and proposal_id is null and expires_at > at
  ) >= 3 then
    raise exception using errcode = 'VX013', message = 'too many waiting agent requests';
  end if;
  if (
    select count(*) from voxsol.agent_requests
    where user_id = new.user_id and created_at > at - interval '1 hour'
  ) >= 10 then
    raise exception using errcode = 'VX014', message = 'too many agent requests this hour';
  end if;
  return new;
end
$$;
revoke all on function voxsol.agent_requests_check_insert() from public;

create trigger agent_requests_check_insert
  before insert on voxsol.agent_requests
  for each row execute function voxsol.agent_requests_check_insert();

-- The app has no delete. Housekeeping calls this after it has expired what
-- is overdue and unlinked. A pending row with no proposal is never removed.
-- A linked row belongs to the user's proposal, so it goes after 30 days.
create function voxsol.prune_agent_requests()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  pruned bigint;
begin
  delete from voxsol.agent_requests
  where (status <> 'pending' or proposal_id is not null)
    and created_at < voxsol.clock() - interval '30 days';
  get diagnostics pruned = row_count;
  return pruned;
end
$$;
revoke all on function voxsol.prune_agent_requests() from public;
grant execute on function voxsol.prune_agent_requests() to voxsol_app;

-- The app has no delete, so only this lifts a pause. The caller writes the
-- audit entry in the same transaction and rolls this back with it.
create function voxsol.lift_agent_pause(target uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed bigint;
begin
  delete from voxsol.agent_pauses where user_id = target;
  get diagnostics removed = row_count;
  return removed > 0;
end
$$;
revoke all on function voxsol.lift_agent_pause(uuid) from public;
grant execute on function voxsol.lift_agent_pause(uuid) to voxsol_app;

alter table voxsol.agent_requests enable row level security;
create policy app_access on voxsol.agent_requests to voxsol_app using (true) with check (true);
revoke all on table voxsol.agent_requests from public;
grant select on table voxsol.agent_requests to voxsol_app;
grant insert (
  user_id, grant_id, client_name, kind, from_symbol, to_symbol, token_symbol, amount, unit, contact_id
) on table voxsol.agent_requests to voxsol_app;
grant update (status, proposal_id) on table voxsol.agent_requests to voxsol_app;

alter table voxsol.agent_pauses enable row level security;
create policy app_access on voxsol.agent_pauses to voxsol_app using (true) with check (true);
revoke all on table voxsol.agent_pauses from public;
grant select on table voxsol.agent_pauses to voxsol_app;
grant insert (user_id, set_by) on table voxsol.agent_pauses to voxsol_app;

-- REPLACED WHOLE, as 0010 warns: every kind the audit log takes, the new
-- ones last. The list must match AUDIT_KINDS in src/audit/audit-entry.ts.
alter table voxsol.audit_log drop constraint audit_log_kind_check;
alter table voxsol.audit_log add constraint audit_log_kind_check check (
  kind in (
    'intent', 'simulation', 'approval', 'signature', 'transcript', 'outcome',
    'first_use', 'contact_change', 'mcp_connect', 'mcp_revoke', 'mcp_reuse',
    'agent_request', 'agent_declined', 'agent_cancelled', 'agent_expired',
    'agent_pause', 'agent_resume'
  )
);

call voxsol.revoke_api_roles();
