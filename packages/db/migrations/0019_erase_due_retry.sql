-- One failing account used to consume a slot of `most`, so a run of failures
-- could keep a due account behind them from ever being reached in that call.
-- Each call now attempts up to three times `most` accounts and counts only
-- a successful erasure against `most`. It also stops starting attempts once
-- the call has run for more than a second, so a slow failure cannot push the
-- statement past the app role's five-second limit and roll the whole call
-- back (when others does not catch query_canceled). A recheck that finds the
-- ask was kept is an attempt, and it increments neither erased nor failed.
-- The signature, the out parameters and the search_path are unchanged.
-- Grants stay as 0017 left them: replace does not revoke them.
create or replace function voxsol.erase_due_users(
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
  examined integer := 0;
  ceiling integer;
begin
  erased := 0;
  failed := 0;
  if most is null or most < 1 or most > 100 then
    raise exception using errcode = 'VX008', message = 'the deletion batch size is not between 1 and 100';
  end if;
  ceiling := most * 3;
  for target in
    select id from voxsol.users
    where deletion_requested_at <= voxsol.clock() - interval '7 days'
    order by deletion_requested_at, id
  loop
    exit when erased >= most
      or examined >= ceiling
      or pg_catalog.clock_timestamp() - pg_catalog.statement_timestamp() > interval '1 second';
    examined := examined + 1;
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
