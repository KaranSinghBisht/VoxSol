-- 0006: the hash-chained audit log.
--
-- One chain per user. Each row's hash is SHA-256 over a canonical JSON form
-- of the row that includes the previous row's hash (src/audit/audit-hash.ts
-- defines it; the app computes it, and verifyAuditChain recomputes it).
-- The first row of a chain links to 32 zero bytes.
--
-- What the database guarantees on its own:
--   - a chain never forks or skips: an insert must carry the next sequence
--     number and the head's hash, checked under a per-user lock;
--   - rows never change: no UPDATE, DELETE or TRUNCATE privilege for the app,
--     and triggers refuse them for every role, the owner included, unless
--     the owner first switches the triggers off (see the README on erasure).

create table voxsol.audit_log (
  user_id uuid not null references voxsol.users (id),
  seq bigint not null check (seq >= 1),
  kind text not null
    check (kind in ('intent', 'simulation', 'approval', 'signature', 'transcript', 'outcome')),
  proposal_id uuid,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  created_at timestamptz not null,
  prev_hash bytea not null check (octet_length(prev_hash) = 32),
  hash bytea not null unique check (octet_length(hash) = 32),
  primary key (user_id, seq),
  constraint audit_log_proposal foreign key (proposal_id, user_id)
    references voxsol.proposals (id, user_id)
);

-- One lock per user's chain, taken by the app before it reads the head and
-- again by the insert trigger. Transaction-scoped, so it works through the
-- pooler in transaction mode and is released at commit or rollback.
create function voxsol.lock_audit_chain(chain_user_id uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voxsol.audit:' || chain_user_id::text, 0)
  );
$$;
revoke all on function voxsol.lock_audit_chain(uuid) from public;
grant execute on function voxsol.lock_audit_chain(uuid) to voxsol_app;

create function voxsol.audit_log_check_link()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  head_seq bigint;
  head_hash bytea;
begin
  perform voxsol.lock_audit_chain(new.user_id);
  select seq, hash into head_seq, head_hash
    from voxsol.audit_log
    where user_id = new.user_id
    order by seq desc
    limit 1;
  if head_seq is null then
    head_seq := 0;
    head_hash := '\x0000000000000000000000000000000000000000000000000000000000000000'::bytea;
  end if;
  if new.seq <> head_seq + 1 or new.prev_hash <> head_hash then
    raise exception using errcode = 'VX004', message = 'audit row does not follow the chain head';
  end if;
  return new;
end
$$;
revoke all on function voxsol.audit_log_check_link() from public;

create trigger audit_log_check_link
  before insert on voxsol.audit_log
  for each row execute function voxsol.audit_log_check_link();

create trigger audit_log_never_change
  before update or delete on voxsol.audit_log
  for each row execute function voxsol.refuse_change();

create trigger audit_log_never_truncate
  before truncate on voxsol.audit_log
  for each statement execute function voxsol.refuse_change();

alter table voxsol.audit_log enable row level security;
revoke all on table voxsol.audit_log from public;
grant select, insert on table voxsol.audit_log to voxsol_app;

call voxsol.revoke_api_roles();
