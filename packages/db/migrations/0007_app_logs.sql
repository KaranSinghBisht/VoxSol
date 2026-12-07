-- 0007: VoxSol's own structured server logs, kept 180 days in Mumbai.
--
-- Vercel's free plan keeps runtime logs for an hour, so lines that must
-- last are written here too. Same rule as the server log
-- (apps/web/src/observability/server-log.ts): an event name and fixed
-- fields, never a token, a secret, a response body, an error message or
-- anything that identifies a person.

create table voxsol.app_logs (
  id bigint generated always as identity primary key,
  logged_at timestamptz not null default voxsol.clock(),
  level text not null check (level in ('info', 'warn', 'error')),
  event text not null
    check (char_length(event) <= 64 and event ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$'),
  fields jsonb not null
    check (jsonb_typeof(fields) = 'object' and octet_length(fields::text) <= 4096)
);

create index app_logs_logged_at on voxsol.app_logs (logged_at);

-- Deletes the rows older than 180 days by the database's clock and returns
-- how many. The app may call it but can't delete rows itself. Schedule it
-- daily (the README shows pg_cron).
create function voxsol.prune_app_logs()
returns bigint
language sql
security definer
set search_path = ''
as $$
  with pruned as (
    delete from voxsol.app_logs
    where logged_at < voxsol.clock() - interval '180 days'
    returning 1
  )
  select count(*) from pruned;
$$;
revoke all on function voxsol.prune_app_logs() from public;
grant execute on function voxsol.prune_app_logs() to voxsol_app;

alter table voxsol.app_logs enable row level security;
create policy app_access on voxsol.app_logs to voxsol_app using (true) with check (true);
revoke all on table voxsol.app_logs from public;
grant insert (level, event, fields) on table voxsol.app_logs to voxsol_app;

call voxsol.revoke_api_roles();
