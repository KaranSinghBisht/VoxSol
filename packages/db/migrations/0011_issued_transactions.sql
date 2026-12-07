-- 0011: the transactions issued for a send proposal, and which one a submit
-- claimed.
--
-- The server builds a send's transaction, and it lives only as long as its
-- blockhash (about a minute), so one proposal can be issued several: the
-- first, then a fresh one each time the browser asks. Submit accepts only a
-- signed transaction whose message is one of these (by the SHA-256 of its
-- message bytes, in hex), and the status check reads the claimed one's last
-- valid block height to tell when it can no longer land.
--
-- Rows are written once: the app may insert and read, and triggers refuse
-- update, delete and truncate for every role (except voxsol.erase_user). An
-- issue is recorded only while its proposal is pending and inside its 10
-- minutes, checked under the proposal's row lock, so it takes turns with the
-- submit claim and with cancelling; and at most 20 per proposal, counted
-- on a counter row under the same lock, so the limit holds at every
-- isolation level. A row names its proposal and that proposal's user, so
-- one user's issued transactions can never hang off another's proposal.
--
-- The proposal records which issued transaction its submit claimed (its
-- hash and height), set once, with the claim, and only to one issued for
-- it. A send that has issued transactions must claim one of them, and a
-- send fails only once submitted (finalize already requires that).

create table voxsol.issued_transactions (
  id bigint generated always as identity primary key,
  proposal_id uuid not null,
  user_id uuid not null,
  message_hash text not null check (message_hash ~ '^[0-9a-f]{64}$'),
  last_valid_block_height numeric(20, 0) not null
    check (last_valid_block_height between 0 and 18446744073709551615),
  network_fee numeric(20, 0) not null check (network_fee between 0 and 18446744073709551615),
  account_deposit numeric(20, 0) not null
    check (account_deposit between 0 and 18446744073709551615),
  created_at timestamptz not null default voxsol.clock(),
  constraint issued_transactions_proposal foreign key (proposal_id, user_id)
    references voxsol.proposals (id, user_id),
  constraint issued_transactions_once unique (proposal_id, message_hash),
  -- What a claim names: this proposal's transaction with this hash and height.
  unique (proposal_id, message_hash, last_valid_block_height)
);

-- How many transactions each send proposal was issued: one row per
-- proposal, written only by the insert trigger below. Counting rows under
-- the proposal's lock holds only at read committed: at repeatable read a
-- second issue would count from its own older snapshot and slip a 21st in.
-- A counter row changes instead: two issues for the last place queue on
-- it, and at repeatable read or serializable the second fails to
-- serialize rather than read a stale count. The check holds it to 20
-- whatever reaches it. The app can neither read nor write it.
create table voxsol.issued_counts (
  proposal_id uuid primary key,
  user_id uuid not null,
  issued smallint not null check (issued between 1 and 20),
  constraint issued_counts_proposal foreign key (proposal_id, user_id)
    references voxsol.proposals (id, user_id)
);
alter table voxsol.issued_counts enable row level security;
revoke all on table voxsol.issued_counts from public;

-- Pending, inside its 10 minutes, a send, and fewer than 20 issued so far:
-- all read under the proposal's row lock, by the database's clock, and the
-- count moved on its own row (above). Security definer, so the counter
-- stays out of the app's reach. A proposal that isn't the user's is left to
-- the foreign key to refuse.
create function voxsol.issued_transactions_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  at timestamptz := voxsol.clock();
  current_status text;
  current_kind text;
  expires timestamptz;
  counted smallint;
begin
  select p.status, p.kind, p.expires_at into current_status, current_kind, expires
  from voxsol.proposals p
  where p.id = new.proposal_id and p.user_id = new.user_id
  for update;
  if not found then
    return new;
  end if;
  if current_kind <> 'send' then
    raise exception using errcode = 'VX008', message = 'only a send is issued transactions';
  end if;
  if current_status = 'expired' or (current_status = 'pending' and at >= expires) then
    raise exception using errcode = 'VX006', message = 'proposal expired';
  end if;
  if current_status <> 'pending' then
    raise exception using errcode = 'VX001', message = 'a transaction is issued only while pending';
  end if;
  insert into voxsol.issued_counts as c (proposal_id, user_id, issued)
  values (new.proposal_id, new.user_id, 1)
  on conflict (proposal_id) do update set issued = c.issued + 1 where c.issued < 20
  returning c.issued into counted;
  if counted is null then
    raise exception using errcode = 'VX011', message = 'too many transactions for one proposal';
  end if;
  new.created_at := at;
  return new;
end
$$;
revoke all on function voxsol.issued_transactions_check() from public;

create trigger issued_transactions_check
  before insert on voxsol.issued_transactions
  for each row execute function voxsol.issued_transactions_check();

create trigger issued_transactions_never_change
  before update or delete on voxsol.issued_transactions
  for each row execute function voxsol.refuse_change();

create trigger issued_transactions_never_truncate
  before truncate on voxsol.issued_transactions
  for each statement execute function voxsol.refuse_change();

alter table voxsol.issued_transactions enable row level security;
create policy app_access on voxsol.issued_transactions to voxsol_app
  using (true) with check (true);
revoke all on table voxsol.issued_transactions from public;
grant select on table voxsol.issued_transactions to voxsol_app;
-- No id or time: the database numbers and times each row.
grant insert (
  proposal_id, user_id, message_hash, last_valid_block_height, network_fee, account_deposit
) on table voxsol.issued_transactions to voxsol_app;

-- Which issued transaction the submit claim took.
alter table voxsol.proposals
  add column claimed_message_hash text check (claimed_message_hash ~ '^[0-9a-f]{64}$'),
  add column claimed_last_valid_block_height numeric(20, 0)
    check (claimed_last_valid_block_height between 0 and 18446744073709551615),
  add constraint proposals_claim_whole
    check ((claimed_message_hash is null) = (claimed_last_valid_block_height is null));

-- The claim is recorded once, with the move from approved to submitted, and
-- only as one of this proposal's own issued transactions. A send with issued
-- transactions must name one when it is claimed, and fails only from
-- submitted.
create function voxsol.proposals_check_claim()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  claiming boolean := new.status = 'submitted' and old.status = 'approved';
begin
  if new.claimed_message_hash is distinct from old.claimed_message_hash
    or new.claimed_last_valid_block_height is distinct from old.claimed_last_valid_block_height then
    if old.claimed_message_hash is not null or not claiming then
      raise exception using errcode = 'VX005', message = 'the claimed transaction is recorded once, with the claim';
    end if;
    if not exists (
      select 1 from voxsol.issued_transactions i
      where i.proposal_id = new.id and i.user_id = new.user_id
        and i.message_hash = new.claimed_message_hash
        and i.last_valid_block_height = new.claimed_last_valid_block_height
    ) then
      raise exception using errcode = 'VX008', message = 'the claim must name a transaction issued for it';
    end if;
  end if;
  if new.kind = 'send' and claiming and new.claimed_message_hash is null and exists (
    select 1 from voxsol.issued_transactions i where i.proposal_id = new.id
  ) then
    raise exception using errcode = 'VX008', message = 'a send claims one of its issued transactions';
  end if;
  if new.kind = 'send' and new.status = 'failed' and old.status <> 'submitted' then
    raise exception using errcode = 'VX001', message = 'a send fails only once submitted';
  end if;
  return new;
end
$$;
revoke all on function voxsol.proposals_check_claim() from public;

create trigger proposals_check_claim
  before update on voxsol.proposals
  for each row execute function voxsol.proposals_check_claim();

grant update (claimed_message_hash, claimed_last_valid_block_height)
  on table voxsol.proposals to voxsol_app;

-- Erasure deletes a user's issued transactions before their proposals.
create or replace function voxsol.erase_user(target uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform pg_catalog.set_config('voxsol.erasing', target::text, true);
  delete from voxsol.audit_log where user_id = target;
  delete from voxsol.transcript_keys where user_id = target;
  delete from voxsol.ledger_movements where user_id = target;
  delete from voxsol.ledger_entries where user_id = target;
  delete from voxsol.issued_transactions where user_id = target;
  delete from voxsol.issued_counts where user_id = target;
  delete from voxsol.proposals where user_id = target;
  delete from voxsol.contacts where user_id = target;
  delete from voxsol.contact_changes where user_id = target;
  delete from voxsol.invite_redemptions where user_id = target;
  delete from voxsol.users where id = target;
  perform pg_catalog.set_config('voxsol.erasing', '', true);
end
$$;
revoke all on function voxsol.erase_user(uuid) from public;

call voxsol.revoke_api_roles();
