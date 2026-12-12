-- A device-key payment claims the ask before broadcast, then marks it once
-- the chain calls that signature final. The signature is unique. The paid
-- time and the claim time are this database's clock, not a time the app
-- sends. Base units are the exact amount the screen settled on. A claim
-- can be cleared again: the ask is then waiting, or expired when its time
-- has passed. 0019 belongs to the follow-ups lane.

alter table voxsol.agent_requests
  add column allowance_signature text,
  add column allowance_paid_at timestamptz,
  add column allowance_claimed_at timestamptz,
  add column allowance_base_units text;

alter table voxsol.agent_requests
  add constraint agent_requests_allowance_signature_shape check (
    allowance_signature is null
    or allowance_signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'
  );

alter table voxsol.agent_requests
  add constraint agent_requests_allowance_paid_has_signature check (
    allowance_paid_at is null or allowance_signature is not null
  );

alter table voxsol.agent_requests
  add constraint agent_requests_allowance_base_units_shape check (
    allowance_base_units is null
    or allowance_base_units ~ '^[1-9][0-9]{0,19}$'
  );

-- A signature, its claim time and its base units are stored together, or
-- not at all. Clearing one of them has to clear the other two.
alter table voxsol.agent_requests
  add constraint agent_requests_allowance_claim_complete check (
    (
      allowance_signature is null
      and allowance_claimed_at is null
      and allowance_base_units is null
    )
    or (
      allowance_signature is not null
      and allowance_claimed_at is not null
      and allowance_base_units is not null
    )
  );

create unique index agent_requests_allowance_signature
  on voxsol.agent_requests (allowance_signature)
  where allowance_signature is not null;

create or replace function voxsol.agent_requests_check_transition()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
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
    and new.grant_id is not distinct from old.grant_id
    and new.allowance_signature is not distinct from old.allowance_signature
    and new.allowance_paid_at is not distinct from old.allowance_paid_at
    and new.allowance_claimed_at is not distinct from old.allowance_claimed_at
    and new.allowance_base_units is not distinct from old.allowance_base_units then
    raise exception using errcode = 'VX001', message = 'agent request did not change';
  end if;
  if new.status is distinct from old.status and new.proposal_id is distinct from old.proposal_id then
    raise exception using errcode = 'VX001', message = 'agent request cannot move and link together';
  end if;
  if new.status is distinct from old.status then
    if old.allowance_paid_at is not null then
      raise exception using errcode = 'VX001', message = 'agent request status can not move that way';
    end if;
    -- Releasing a claim may expire the ask in the same update, and only then.
    if old.allowance_signature is not null then
      if new.allowance_signature is not null
        or new.allowance_claimed_at is not null
        or new.allowance_base_units is not null
        or new.allowance_paid_at is not null
        or old.status <> 'pending'
        or new.status <> 'expired'
        or at < old.expires_at
        or old.proposal_id is not null
        or new.proposal_id is not null
      then
        raise exception using errcode = 'VX001', message = 'agent request status can not move that way';
      end if;
    elsif old.status <> 'pending' or new.status not in ('declined', 'cancelled', 'expired') then
      raise exception using errcode = 'VX001', message = 'agent request status can not move that way';
    elsif new.status = 'expired' and at < old.expires_at then
      raise exception using errcode = 'VX001', message = 'agent request has not expired yet';
    end if;
    new.status_changed_at := at;
  end if;
  if new.proposal_id is distinct from old.proposal_id and (
    old.proposal_id is not null or new.proposal_id is null
    or old.status <> 'pending' or at >= old.expires_at
    or old.allowance_signature is not null or old.allowance_paid_at is not null
  ) then
    raise exception using errcode = 'VX001', message = 'agent request cannot be linked now';
  end if;
  -- Setting a claim stores the signature and the base units once, while the
  -- ask is still pending, unlinked, unpaid and in time. The claim time is
  -- the clock, whatever the statement sent. Clearing all three, while unpaid
  -- and unlinked, releases the claim. Anything else is refused.
  if new.allowance_signature is distinct from old.allowance_signature
    or new.allowance_claimed_at is distinct from old.allowance_claimed_at
    or new.allowance_base_units is distinct from old.allowance_base_units
  then
    if old.allowance_signature is null and new.allowance_signature is not null then
      if old.allowance_claimed_at is not null
        or old.allowance_base_units is not null
        or new.allowance_base_units is null
        or old.status <> 'pending'
        or new.status is distinct from old.status
        or old.proposal_id is not null
        or new.proposal_id is distinct from old.proposal_id
        or new.grant_id is distinct from old.grant_id
        or old.allowance_paid_at is not null
        or new.allowance_paid_at is not null
        or at >= old.expires_at
      then
        raise exception using errcode = 'VX001', message = 'allowance signature cannot change that way';
      end if;
      new.allowance_claimed_at := at;
    elsif old.allowance_signature is not null
      and new.allowance_signature is null
      and new.allowance_claimed_at is null
      and new.allowance_base_units is null
      and old.allowance_paid_at is null
      and new.allowance_paid_at is null
      and old.proposal_id is null
      and new.proposal_id is null
      and old.status = 'pending'
      and new.status in ('pending', 'expired')
    then
      null;
    else
      raise exception using errcode = 'VX001', message = 'allowance signature cannot change that way';
    end if;
  end if;
  -- Once, after the signature is stored, and only while the ask stays
  -- pending and unlinked. The app may send any time; this writes the clock.
  if new.allowance_paid_at is distinct from old.allowance_paid_at then
    if old.allowance_paid_at is not null
      or new.allowance_paid_at is null
      or old.allowance_signature is null
      or new.allowance_signature is distinct from old.allowance_signature
      or old.status <> 'pending'
      or new.status is distinct from old.status
      or old.proposal_id is not null
      or new.proposal_id is distinct from old.proposal_id
      or new.grant_id is distinct from old.grant_id
    then
      raise exception using errcode = 'VX001', message = 'allowance paid mark cannot change that way';
    end if;
    new.allowance_paid_at := at;
  end if;
  return new;
end
$$;
revoke all on function voxsol.agent_requests_check_transition() from public;

grant update (
  allowance_signature, allowance_paid_at, allowance_claimed_at, allowance_base_units
) on table voxsol.agent_requests to voxsol_app;

-- REPLACED WHOLE, as 0010 warns: every kind the audit log takes, the new
-- ones last. The list must match AUDIT_KINDS in src/audit/audit-entry.ts.
alter table voxsol.audit_log drop constraint audit_log_kind_check;
alter table voxsol.audit_log add constraint audit_log_kind_check check (
  kind in (
    'intent', 'simulation', 'approval', 'signature', 'transcript', 'outcome',
    'first_use', 'contact_change', 'mcp_connect', 'mcp_revoke', 'mcp_reuse',
    'agent_request', 'agent_declined', 'agent_cancelled', 'agent_expired',
    'agent_pause', 'agent_resume', 'deletion_requested', 'deletion_kept',
    'allowance_paid', 'allowance_released'
  )
);

-- Claimed and paid asks stay pending, so 0016's prune never saw them.
-- Thirty days after they were asked, they go the same way as other decided asks.
create or replace function voxsol.prune_agent_requests()
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  pruned bigint;
begin
  delete from voxsol.agent_requests
  where created_at < voxsol.clock() - interval '30 days'
    and (
      status <> 'pending'
      or proposal_id is not null
      or allowance_signature is not null
      or allowance_paid_at is not null
    );
  get diagnostics pruned = row_count;
  return pruned;
end
$$;

call voxsol.revoke_api_roles();
