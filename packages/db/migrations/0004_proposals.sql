-- 0004: proposals, the approvals inbox.
--
-- A proposal is a swap or a send that the app, voice, chat or Claude (MCP)
-- put to the user: the typed intent, exactly what the user was shown and
-- told, and the bounds the user approves. Amounts are whole base units in
-- numeric(20,0), which holds every u64; never floating point.
--
-- The database enforces the lifecycle, by its own clock, so no code path
-- and no caller's clock can skip a step:
--   pending  -> approved -> submitted -> finalized
--                        \-> failed      \-> failed
--   pending  -> expired | cancelled
-- approved -> failed covers a signature that never happens (the browser
-- check refuses, or the quote can't be honoured). A status never moves back
-- and never repeats; approval after the 10 minutes is refused; and once a
-- transaction signature is recorded it never changes. It also enforces the
-- plan's limits: at most 3 pending proposals per user and 10 created in any
-- hour. Every time in this table comes from voxsol.clock().

create table voxsol.proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references voxsol.users (id),
  source text not null check (source in ('app', 'voice', 'chat', 'mcp')),
  kind text not null check (kind in ('swap', 'send')),
  intent jsonb not null check (jsonb_typeof(intent) = 'object'),
  language text not null check (language in ('en', 'hi')),
  preview_text text not null check (char_length(preview_text) between 1 and 2000),
  preview_speech text check (char_length(preview_speech) between 1 and 2000),
  -- The approved bounds.
  input_mint text not null check (input_mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  input_amount numeric(20, 0) not null
    check (input_amount between 1 and 18446744073709551615),
  output_mint text check (output_mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  min_output_amount numeric(20, 0)
    check (min_output_amount between 1 and 18446744073709551615),
  contact_id uuid,
  recipient_address text check (recipient_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  max_fee_lamports numeric(20, 0) not null
    check (max_fee_lamports between 0 and 18446744073709551615),
  -- The unsigned transaction (base64 wire format) or what rebuilds it.
  unsigned_transaction text
    check (char_length(unsigned_transaction) <= 2000 and unsigned_transaction ~ '^[A-Za-z0-9+/]+={0,2}$'),
  rebuild jsonb check (jsonb_typeof(rebuild) = 'object'),
  status text not null default 'pending' check (
    status in ('pending', 'approved', 'submitted', 'finalized', 'failed', 'expired', 'cancelled')
  ),
  transaction_signature text check (transaction_signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
  failure_code text check (failure_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  created_at timestamptz not null default voxsol.clock(),
  expires_at timestamptz not null default voxsol.clock() + interval '10 minutes',
  status_changed_at timestamptz not null default voxsol.clock(),
  unique (id, user_id),
  -- Lets a ledger entry name this user's proposal of its own kind (0005).
  unique (id, user_id, kind),
  -- A send names one of this user's own contacts, at that contact's address.
  constraint proposals_contact foreign key (contact_id, user_id, recipient_address)
    references voxsol.contacts (id, user_id, address),
  constraint proposals_ten_minutes check (expires_at = created_at + interval '10 minutes'),
  constraint proposals_kind_bounds check (
    (kind = 'swap' and output_mint is not null and min_output_amount is not null
      and contact_id is null and recipient_address is null)
    or (kind = 'send' and output_mint is null and min_output_amount is null
      and contact_id is not null and recipient_address is not null)
  ),
  constraint proposals_rebuildable check (unsigned_transaction is not null or rebuild is not null),
  constraint proposals_signature check (
    case status
      when 'submitted' then transaction_signature is not null
      when 'finalized' then transaction_signature is not null
      when 'failed' then true
      else transaction_signature is null
    end
  ),
  constraint proposals_failure_code check ((status = 'failed') = (failure_code is not null))
);

create index proposals_user_status on voxsol.proposals (user_id, status, expires_at);
create index proposals_user_created on voxsol.proposals (user_id, created_at);

-- Allowed moves only, timed by the database. Every update must be one of
-- them: the status never stays put or repeats. (Tests age a row as the
-- owner with this trigger switched off for one transaction.)
create function voxsol.proposals_check_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  at timestamptz := voxsol.clock();
begin
  if old.transaction_signature is not null
    and new.transaction_signature is distinct from old.transaction_signature then
    raise exception using errcode = 'VX005', message = 'the transaction signature is recorded for good';
  end if;
  if new.status = old.status then
    raise exception using errcode = 'VX001', message = 'proposal status can not repeat';
  end if;
  if new.status = 'approved'
    and (old.status = 'expired' or (old.status = 'pending' and at >= old.expires_at)) then
    raise exception using errcode = 'VX006', message = 'proposal expired';
  end if;
  if not ((old.status, new.status) in (
    ('pending', 'approved'), ('pending', 'expired'), ('pending', 'cancelled'),
    ('approved', 'submitted'), ('approved', 'failed'),
    ('submitted', 'finalized'), ('submitted', 'failed')
  )) then
    raise exception using errcode = 'VX001', message = 'proposal status can not move that way';
  end if;
  if new.status = 'expired' and at < old.expires_at then
    raise exception using errcode = 'VX001', message = 'proposal has not expired yet';
  end if;
  new.status_changed_at := at;
  return new;
end
$$;
revoke all on function voxsol.proposals_check_transition() from public;

create trigger proposals_check_transition
  before update on voxsol.proposals
  for each row execute function voxsol.proposals_check_transition();

-- At most 3 pending and 10 an hour per user, by the database's clock. The
-- lock serializes a user's inserts, so two racing requests can't both see
-- room for one more.
create function voxsol.proposals_check_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  at timestamptz := voxsol.clock();
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voxsol.proposals:' || new.user_id::text, 0)
  );
  if (
    select count(*) from voxsol.proposals
    where user_id = new.user_id and status = 'pending' and expires_at > at
  ) >= 3 then
    raise exception using errcode = 'VX002', message = 'too many pending proposals';
  end if;
  if (
    select count(*) from voxsol.proposals
    where user_id = new.user_id and created_at > at - interval '1 hour'
  ) >= 10 then
    raise exception using errcode = 'VX003', message = 'too many proposals this hour';
  end if;
  return new;
end
$$;
revoke all on function voxsol.proposals_check_limits() from public;

create trigger proposals_check_limits
  before insert on voxsol.proposals
  for each row execute function voxsol.proposals_check_limits();

alter table voxsol.proposals enable row level security;
create policy app_access on voxsol.proposals to voxsol_app using (true) with check (true);
revoke all on table voxsol.proposals from public;
grant select on table voxsol.proposals to voxsol_app;
-- No status, signature or time: a new proposal is always pending, from now.
grant insert (
  user_id, source, kind, intent, language, preview_text, preview_speech,
  input_mint, input_amount, output_mint, min_output_amount, contact_id, recipient_address,
  max_fee_lamports, unsigned_transaction, rebuild
) on table voxsol.proposals to voxsol_app;
-- Everything the user was shown and approved stays as it was written.
grant update (status, transaction_signature, failure_code) on table voxsol.proposals to voxsol_app;

call voxsol.revoke_api_roles();
