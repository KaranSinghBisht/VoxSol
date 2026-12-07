-- 0009: what the scheduled jobs in apps/web/src/features/jobs need.
--
-- 1. The sanctions refresh remembers which warnings it last raised, and
--    when, so a warning that stands raises one alert, then a reminder once
--    a week, instead of one every run. Kept on the list's own row: the
--    warnings are about that list. Outside the row's checksum, which covers
--    the list and its download only.
-- 2. One call expires every user's overdue pending proposals, for the daily
--    housekeeping job.

alter table voxsol.sanctions_list
  -- The sorted, comma-separated warning names of the last alert raised
  -- about this list, '' after a run without warnings, null before any run.
  add column alert_warnings text
    check (alert_warnings ~ '^([a-z_]{1,64}(,[a-z_]{1,64}){0,15})?$'),
  -- When that alert, or its latest reminder, was raised.
  add column alerted_at timestamptz;

-- Records the warnings of a refresh that stored the list, and says whether
-- to raise them, by the database's clock:
-- - 'clear': no warnings; the memory is cleared
-- - 'new': warnings other than the last ones raised: raise them
-- - 'reminder': the same warnings, last raised 7 days ago or more: raise again
-- - 'repeat': the same warnings, raised less than 7 days ago: don't
-- - 'no_list': warnings, but no stored list to remember them on: raise them
-- The row lock makes two runs at once take turns, so one of them raises.
-- Security definer, so the app can't write these columns itself, and
-- alerted_at comes only from voxsol.clock().
create function voxsol.note_sanctions_warnings(warnings text)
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
  if warnings is null or warnings !~ '^([a-z_]{1,64}(,[a-z_]{1,64}){0,15})?$' then
    raise exception using errcode = 'VX008', message = 'warnings must be sorted names';
  end if;
  select l.alert_warnings, l.alerted_at into previous, raised_at
  from voxsol.sanctions_list l where l.id = 1 for update;
  if not found then
    return case when warnings = '' then 'clear' else 'no_list' end;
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
revoke all on function voxsol.note_sanctions_warnings(text) from public;
grant execute on function voxsol.note_sanctions_warnings(text) to voxsol_app;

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
