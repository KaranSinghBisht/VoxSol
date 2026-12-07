-- 0005: the ledger of swaps, sends and receives.
--
-- One entry per transaction per user, with its token movements in whole base
-- units. A signature is unique per user, so a retried write can't record a
-- transaction twice; it is not unique across users, because a send from one
-- VoxSol user to another is a send in one ledger and a receive in the other.
-- A proposal is recorded at most once, as an entry of its own kind.
-- fiat_value is in the user's currency at the time, with the rates used:
-- usd_price is US dollars per whole token, usd_rate is units of the user's
-- currency per US dollar. These are numeric without a fixed scale, so a
-- value reads back exactly as it was written (a fixed scale would round it
-- or pad it with zeros); the checks bound them instead.

create table voxsol.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references voxsol.users (id),
  signature text not null check (signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
  kind text not null check (kind in ('swap', 'send', 'receive')),
  proposal_id uuid,
  status text not null check (status in ('submitted', 'finalized', 'failed')),
  finalized_slot numeric(20, 0) check (finalized_slot between 0 and 18446744073709551615),
  fee_lamports numeric(20, 0) check (fee_lamports between 0 and 18446744073709551615),
  currency text check (currency ~ '^[A-Z]{3}$'),
  usd_rate numeric check (usd_rate > 0 and usd_rate < 1e20 and scale(usd_rate) <= 18),
  created_at timestamptz not null default voxsol.clock(),
  status_changed_at timestamptz not null default voxsol.clock(),
  unique (user_id, signature),
  unique (id, user_id),
  -- Only this user's own proposal, and only one of the same kind.
  constraint ledger_entries_proposal foreign key (proposal_id, user_id, kind)
    references voxsol.proposals (id, user_id, kind),
  constraint ledger_entries_receive check (kind <> 'receive' or proposal_id is null),
  constraint ledger_entries_slot check ((status = 'finalized') = (finalized_slot is not null)),
  constraint ledger_entries_rate check ((currency is null) = (usd_rate is null))
);

create index ledger_entries_user_created on voxsol.ledger_entries (user_id, created_at desc, id desc);
-- Keyed with the user too (the foreign key makes it the same rule), so
-- another user's insert fails on the foreign key and learns nothing.
create unique index ledger_entries_one_per_proposal on voxsol.ledger_entries (user_id, proposal_id)
  where proposal_id is not null;

create table voxsol.ledger_movements (
  entry_id uuid not null,
  user_id uuid not null,
  ordinal smallint not null check (ordinal between 0 and 7),
  direction text not null check (direction in ('in', 'out')),
  mint text not null check (mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  amount numeric(20, 0) not null check (amount between 1 and 18446744073709551615),
  usd_price numeric check (usd_price >= 0 and usd_price < 1e20 and scale(usd_price) <= 18),
  fiat_value numeric check (fiat_value >= 0 and fiat_value < 1e26 and scale(fiat_value) <= 18),
  primary key (entry_id, ordinal),
  constraint ledger_movements_entry foreign key (entry_id, user_id)
    references voxsol.ledger_entries (id, user_id)
);

-- submitted -> finalized | failed, timed by the database. A receive read
-- from the chain is written as finalized and never moves.
create function voxsol.ledger_check_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = old.status then
    raise exception using errcode = 'VX001', message = 'ledger status can not repeat';
  end if;
  if not (old.status = 'submitted' and new.status in ('finalized', 'failed')) then
    raise exception using errcode = 'VX001', message = 'ledger status can not move that way';
  end if;
  new.status_changed_at := voxsol.clock();
  return new;
end
$$;
revoke all on function voxsol.ledger_check_transition() from public;

create trigger ledger_check_transition
  before update on voxsol.ledger_entries
  for each row execute function voxsol.ledger_check_transition();

create trigger ledger_movements_never_change
  before update or delete on voxsol.ledger_movements
  for each row execute function voxsol.refuse_change();

create trigger ledger_movements_never_truncate
  before truncate on voxsol.ledger_movements
  for each statement execute function voxsol.refuse_change();

alter table voxsol.ledger_entries enable row level security;
alter table voxsol.ledger_movements enable row level security;
create policy app_access on voxsol.ledger_entries to voxsol_app using (true) with check (true);
create policy app_access on voxsol.ledger_movements to voxsol_app using (true) with check (true);
revoke all on table voxsol.ledger_entries, voxsol.ledger_movements from public;
grant select on table voxsol.ledger_entries, voxsol.ledger_movements to voxsol_app;
grant insert (
  user_id, signature, kind, proposal_id, status, finalized_slot, fee_lamports, currency, usd_rate
) on table voxsol.ledger_entries to voxsol_app;
grant insert on table voxsol.ledger_movements to voxsol_app;
grant update (status, finalized_slot) on table voxsol.ledger_entries to voxsol_app;

call voxsol.revoke_api_roles();
