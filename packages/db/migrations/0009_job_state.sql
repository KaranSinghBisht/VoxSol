-- 0009: what the scheduled jobs in apps/web/src/features/jobs need.
--
-- 1. The sanctions refresh remembers which warnings it last raised about
--    the stored list, and when, so a warning that stands on an unchanged
--    list raises one alert, then a reminder once a week, instead of one
--    every run. Kept on the list's own row, outside its checksum (which
--    covers the list and its download only), and written in the same
--    transaction as the list (src/sanctions/sanctions-list.ts).
-- 2. One call expires every user's overdue pending proposals, for the daily
--    housekeeping job.

-- A warning signature: up to 16 sorted items, each a warning name and up to
-- two details saying what it is about, as in listed_mint:USDC+USDT or
-- keys_removed:1:9f86d081884c7d65.
alter table voxsol.sanctions_list
  -- The signature of the last alert raised about this list, '' after a run
  -- without warnings, null before any.
  add column alert_warnings text check (
    alert_warnings ~ '^([a-z_]{1,32}(:[A-Za-z0-9+]{1,64}){0,2}(,[a-z_]{1,32}(:[A-Za-z0-9+]{1,64}){0,2}){0,15})?$'
  ),
  -- When that alert, or its latest reminder, was raised.
  add column alerted_at timestamptz;

-- Records the warnings of a refresh that stored the list, and says whether
-- to raise them, by the database's clock:
-- - 'clear': no warnings; the memory is cleared
-- - 'new': a different signature from the last one raised, or a list whose
--   content just changed (list_changed), which starts the memory afresh
-- - 'reminder': the same signature, last raised 7 days ago or more
-- - 'repeat': the same signature, raised less than 7 days ago: don't
-- - 'no_list': warnings, but no stored list to remember them on
-- The row lock makes two runs at once take turns. Security definer, so the
-- app can't write these columns itself, and alerted_at comes only from
-- voxsol.clock().
create function voxsol.note_sanctions_warnings(warnings text, list_changed boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous text;
  raised_at timestamptz;
  at timestamptz := voxsol.clock();
begin
  if warnings is null or list_changed is null or warnings !~
    '^([a-z_]{1,32}(:[A-Za-z0-9+]{1,64}){0,2}(,[a-z_]{1,32}(:[A-Za-z0-9+]{1,64}){0,2}){0,15})?$' then
    raise exception using errcode = 'VX008', message = 'warnings must be a signature';
  end if;
  select l.alert_warnings, l.alerted_at into previous, raised_at
  from voxsol.sanctions_list l where l.id = 1 for update;
  if not found then
    return case when warnings = '' then 'clear' else 'no_list' end;
  end if;
  if list_changed then
    previous := null;
    raised_at := null;
  end if;
  if warnings = '' then
    update voxsol.sanctions_list set alert_warnings = '', alerted_at = null where id = 1;
    return 'clear';
  end if;
  if previous is distinct from warnings then
    update voxsol.sanctions_list set alert_warnings = warnings, alerted_at = at where id = 1;
    return 'new';
  end if;
  if raised_at is null or raised_at <= at - interval '7 days' then
    update voxsol.sanctions_list set alerted_at = at where id = 1;
    return 'reminder';
  end if;
  return 'repeat';
end
$$;
revoke all on function voxsol.note_sanctions_warnings(text, boolean) from public;
grant execute on function voxsol.note_sanctions_warnings(text, boolean) to voxsol_app;

-- Marks every user's pending proposals whose 10 minutes are up as expired,
-- by the database's clock, and returns how many. The transition trigger
-- checks each move as usual. Runs with the app's own rights: it may already
-- set a proposal's status.
create function voxsol.expire_all_overdue_proposals()
returns bigint
language sql
security invoker
set search_path = ''
as $$
  with expired as (
    update voxsol.proposals set status = 'expired'
    where status = 'pending' and expires_at <= voxsol.clock()
    returning 1
  )
  select count(*) from expired;
$$;
revoke all on function voxsol.expire_all_overdue_proposals() from public;
grant execute on function voxsol.expire_all_overdue_proposals() to voxsol_app;

call voxsol.revoke_api_roles();
