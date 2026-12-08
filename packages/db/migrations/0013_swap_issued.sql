-- 0013: a swap's transactions are issued transactions too.
--
-- A swap's transaction comes from Jupiter's /order and lives about a
-- minute, like a send's blockhash, so one swap proposal can be issued
-- several: the first quote, then a fresh one each time the browser asks
-- (the re-quote rule). Submit accepts only a signed transaction whose
-- message is one of these, by the SHA-256 of its message bytes, and hands
-- it to Jupiter's /execute under the request ID that order carried. So a
-- swap's row names that request ID and the minimum output that quote
-- guaranteed (a fresh quote can guarantee another, and the approval the
-- claim records is the claimed one's), and a send's names neither.
--
-- Everything 0011 holds for a send now holds for a swap: insert-only, only
-- while pending and inside its 10 minutes under the proposal's row lock,
-- at most 20, a claim that must name one of its own issued transactions,
-- and a failure only once submitted.

alter table voxsol.issued_transactions
  add column order_request_id text
    check (order_request_id ~ '^[!-~]+$' and length(order_request_id) <= 256),
  add column min_output_amount numeric(20, 0)
    check (min_output_amount between 1 and 18446744073709551615),
  add constraint issued_transactions_order_whole
    check ((order_request_id is null) = (min_output_amount is null));

create or replace function voxsol.issued_transactions_check()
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
  if current_kind = 'swap' and new.order_request_id is null then
    raise exception using errcode = 'VX008', message = 'a swap transaction names its order';
  end if;
  if current_kind = 'send' and new.order_request_id is not null then
    raise exception using errcode = 'VX008', message = 'a send transaction names no order';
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

-- The claim is recorded once, with the move from approved to submitted, and
-- only as one of this proposal's own issued transactions. A proposal (send
-- or swap) with issued transactions must name one when it is claimed, and
-- fails only from submitted.
create or replace function voxsol.proposals_check_claim()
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
  if claiming and new.claimed_message_hash is null and exists (
    select 1 from voxsol.issued_transactions i where i.proposal_id = new.id
  ) then
    raise exception using errcode = 'VX008', message = 'a claim names one of its issued transactions';
  end if;
  if new.status = 'failed' and old.status <> 'submitted' and exists (
    select 1 from voxsol.issued_transactions i where i.proposal_id = new.id
  ) then
    raise exception using errcode = 'VX001', message = 'an issued proposal fails only once submitted';
  end if;
  if new.kind = 'send' and new.status = 'failed' and old.status <> 'submitted' then
    raise exception using errcode = 'VX001', message = 'a send fails only once submitted';
  end if;
  return new;
end
$$;
revoke all on function voxsol.proposals_check_claim() from public;

grant insert (order_request_id, min_output_amount)
  on table voxsol.issued_transactions to voxsol_app;

call voxsol.revoke_api_roles();
