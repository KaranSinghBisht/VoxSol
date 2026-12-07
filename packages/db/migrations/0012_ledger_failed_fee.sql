-- 0012: a failed entry says whether the network took its fee.
--
-- A transaction that landed and failed paid its network fee, in the slot it
-- landed in; one that never landed paid nothing. Until now both ended as
-- failed with the fee recorded when it was submitted and no slot, so the
-- user's activity couldn't say which. Now a failed entry may keep the slot
-- it landed in, and the move to failed may set the fee to 0 for one that
-- never landed. The fee changes on that move only, and only to 0: whatever
-- else was recorded stays as it was written.

alter table voxsol.ledger_entries drop constraint ledger_entries_slot;
alter table voxsol.ledger_entries add constraint ledger_entries_slot check (
  case status
    when 'finalized' then finalized_slot is not null
    when 'submitted' then finalized_slot is null
    else true
  end
);

create or replace function voxsol.ledger_check_transition()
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
  if new.fee_lamports is distinct from old.fee_lamports
    and not (new.status = 'failed' and new.fee_lamports = 0) then
    raise exception using errcode = 'VX005', message = 'the fee changes only to 0, on the move to failed';
  end if;
  new.status_changed_at := voxsol.clock();
  return new;
end
$$;
revoke all on function voxsol.ledger_check_transition() from public;

grant update (fee_lamports) on table voxsol.ledger_entries to voxsol_app;

call voxsol.revoke_api_roles();
