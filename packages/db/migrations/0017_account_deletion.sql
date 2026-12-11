-- Asking to delete an account is a fact the app may set or clear. The time
-- is the database's clock, stamped here, and the app is not granted the column.
-- The check ties them: a request always has a time, and a kept account has neither.
alter table voxsol.users
  add column deletion_requested boolean not null default false,
  add column deletion_requested_at timestamptz,
  add constraint users_deletion_requested
    check (deletion_requested = (deletion_requested_at is not null));

-- The daily job looks up who is due. The flag and the time are the same fact.
create index users_deletion_due on voxsol.users (deletion_requested_at)
  where deletion_requested;

-- The same function as 0001, plus the deletion fact. The trigger is still
-- before update only, so old is always there. A flip stamps or clears the
-- time. Anything else, including an owner writing the column, is put back.
create or replace function voxsol.users_stamp()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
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
  if new.deletion_requested is distinct from old.deletion_requested then
    new.deletion_requested_at := case when new.deletion_requested then at else null end;
  else
    -- The fact did not change, so the time cannot move either.
    new.deletion_requested_at := old.deletion_requested_at;
  end if;
  return new;
end
$$;
revoke all on function voxsol.users_stamp() from public;

grant update (deletion_requested) on table voxsol.users to voxsol_app;

-- Shared by the ask, the undo, and the daily job, so they cannot pass each other.
-- Holding it only delays erasure. It does not erase anyone.
create function voxsol.lock_account_deletion(target uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voxsol.account_deletion:' || target::text, 0)
  );
end
$$;
revoke all on function voxsol.lock_account_deletion(uuid) from public;
grant execute on function voxsol.lock_account_deletion(uuid) to voxsol_app;

-- Every table that holds one user's rows, children before parents. spend_monthly
-- is the app-wide counter and is not touched. Cascades would remove some of
-- these when the user row goes; they are named anyway, so a missing cascade
-- still empties the table. The catalogue test is what keeps this list honest.
create or replace function voxsol.erase_user(target uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_catalog.set_config('voxsol.erasing', target::text, true);
  delete from voxsol.audit_log where user_id = target;
  delete from voxsol.transcript_keys where user_id = target;
  delete from voxsol.ledger_movements where user_id = target;
  delete from voxsol.ledger_entries where user_id = target;
  delete from voxsol.agent_requests where user_id = target;
  delete from voxsol.issued_transactions where user_id = target;
  delete from voxsol.issued_counts where user_id = target;
  delete from voxsol.swap_searches where user_id = target;
  delete from voxsol.proposals where user_id = target;
  delete from voxsol.contacts where user_id = target;
  delete from voxsol.contact_changes where user_id = target;
  delete from voxsol.oauth_tokens as token
    using voxsol.oauth_grants as grant_row
    where token.grant_id = grant_row.id and grant_row.user_id = target;
  delete from voxsol.oauth_codes as code
    using voxsol.oauth_grants as grant_row
    where code.grant_id = grant_row.id and grant_row.user_id = target;
  delete from voxsol.oauth_grants where user_id = target;
  delete from voxsol.oauth_requests where user_id = target;
  delete from voxsol.agent_pauses where user_id = target;
  delete from voxsol.spend_calls where user_id = target;
  delete from voxsol.spend_daily where user_id = target;
  delete from voxsol.first_use_statements where user_id = target;
  delete from voxsol.idempotency_keys where user_id = target;
  -- A single-use invite's note names the one person it was made for.
  update voxsol.invites as invite set note = 'deleted account'
    from voxsol.invite_redemptions as redemption
    where redemption.invite_id = invite.id
      and redemption.user_id = target
      and invite.max_uses = 1;
  delete from voxsol.invite_redemptions where user_id = target;
  delete from voxsol.users where id = target;
  perform pg_catalog.set_config('voxsol.erasing', '', true);
end
$$;
revoke all on function voxsol.erase_user(uuid) from public;

-- The daily job's call, made in small batches so each stays well inside the
-- app role's statement timeout. Security definer so it can run erase_user,
-- which stays owner-only. Each user is their own subtransaction: one failure
-- is caught, counted, and the rest continue; the next run tries it again.
-- overdue counts accounts asked for more than 8 days ago and still here, so
-- the job can raise the alarm. The pinned search_path keeps the session's
-- temporary schema last: a planted type must never run with these rights.
create function voxsol.erase_due_users(
  most integer,
  out erased integer,
  out failed integer,
  out overdue integer
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  target uuid;
begin
  erased := 0;
  failed := 0;
  if most is null or most < 1 or most > 100 then
    raise exception using errcode = 'VX008', message = 'the deletion batch size is not between 1 and 100';
  end if;
  for target in
    select id from voxsol.users
    where deletion_requested_at <= voxsol.clock() - interval '7 days'
    order by deletion_requested_at, id
    limit most
  loop
    begin
      perform voxsol.lock_account_deletion(target);
      -- Recheck after the lock. The person may have kept the account while this waited.
      if exists (
        select 1 from voxsol.users
        where id = target
          and deletion_requested_at <= voxsol.clock() - interval '7 days'
      ) then
        perform voxsol.erase_user(target);
        erased := erased + 1;
      end if;
    exception
      when others then
        -- One account must not stop the rest. The text stays unlogged: it can quote a row.
        failed := failed + 1;
    end;
  end loop;
  select pg_catalog.count(*)::integer into overdue from voxsol.users
    where deletion_requested_at <= voxsol.clock() - interval '8 days';
end
$$;
revoke all on function voxsol.erase_due_users(integer) from public;
grant execute on function voxsol.erase_due_users(integer) to voxsol_app;

-- REPLACED WHOLE, as 0010 warns: every kind the audit log takes, the new
-- ones last. The list must match AUDIT_KINDS in src/audit/audit-entry.ts.
alter table voxsol.audit_log drop constraint audit_log_kind_check;
alter table voxsol.audit_log add constraint audit_log_kind_check check (
  kind in (
    'intent', 'simulation', 'approval', 'signature', 'transcript', 'outcome',
    'first_use', 'contact_change', 'mcp_connect', 'mcp_revoke', 'mcp_reuse',
    'agent_request', 'agent_declined', 'agent_cancelled', 'agent_expired',
    'agent_pause', 'agent_resume', 'deletion_requested', 'deletion_kept'
  )
);

call voxsol.revoke_api_roles();
