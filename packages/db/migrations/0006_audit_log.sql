-- 0006: the hash-chained audit log, transcript keys, and erasure.
--
-- One chain per user. The database writes every chain field itself: on
-- insert a trigger takes the user's chain lock, reads the head, and sets
-- the next sequence number, the previous hash, the time (its own clock) and
-- the row's hash. The app supplies only the user, the kind, the proposal
-- and the data, so it can neither fork a chain nor write a wrong hash.
--
-- The hash is SHA-256 over the canonical JSON (RFC 8785) of
--   {"at","data","kind","prev","proposal","seq","user","v":1}
-- built by voxsol.audit_message below. src/audit/audit-hash.ts builds the
-- same text independently, and verifyAuditChain recomputes every hash with
-- it; a test checks both agree. The first row of a chain links to 32 zero
-- bytes. Rows never change: no UPDATE, DELETE or TRUNCATE privilege for the
-- app, and triggers refuse them for every role, except voxsol.erase_user.

-- RFC 8785 for the JSON the audit log stores: keys are short ASCII names
-- (so sorting them as bytes is sorting them by UTF-16 code units, as the
-- RFC asks), strings are escaped exactly as JSON.stringify escapes them
-- (to_json does the same), and numbers are integers only.
create function voxsol.canonical_json(value jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  result text;
begin
  case pg_catalog.jsonb_typeof(value)
    when 'object' then
      if exists (
        select from pg_catalog.jsonb_object_keys(value) as k(key)
        where k.key !~ '^[A-Za-z0-9_]{1,64}$'
      ) then
        raise exception using errcode = 'VX008', message = 'audit keys must be short ASCII names';
      end if;
      select '{' || coalesce(pg_catalog.string_agg(
          pg_catalog.to_json(e.key)::text || ':' || voxsol.canonical_json(e.value),
          ',' order by e.key collate "C"), '') || '}'
        into result
        from pg_catalog.jsonb_each(value) as e;
    when 'array' then
      select '[' || coalesce(pg_catalog.string_agg(
          voxsol.canonical_json(e.value), ',' order by e.ordinality), '') || ']'
        into result
        from pg_catalog.jsonb_array_elements(value) with ordinality as e(value, ordinality);
    when 'string' then
      result := pg_catalog.to_json(value #>> '{}')::text;
    when 'number' then
      result := value::text;
      if result !~ '^-?(0|[1-9][0-9]{0,15})$' then
        raise exception using errcode = 'VX008', message = 'audit numbers must be integers';
      end if;
    else
      result := value::text;
  end case;
  return result;
end
$$;
revoke all on function voxsol.canonical_json(jsonb) from public;
-- The insert trigger runs as the app's role, so the role may call it.
grant execute on function voxsol.canonical_json(jsonb) to voxsol_app;

-- The exact text a row's hash covers, version 1.
create function voxsol.audit_message(
  chain_user uuid, seq bigint, kind text, proposal uuid, written timestamptz, data jsonb, prev bytea
)
returns text
language sql
stable
set search_path = ''
as $$
  select '{"at":"' || pg_catalog.to_char(written at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    || '","data":' || voxsol.canonical_json(data)
    || ',"kind":' || pg_catalog.to_json(kind)::text
    || ',"prev":"' || pg_catalog.encode(prev, 'hex')
    || '","proposal":' || coalesce('"' || proposal::text || '"', 'null')
    || ',"seq":"' || seq::text
    || '","user":"' || chain_user::text
    || '","v":1}';
$$;
revoke all on function voxsol.audit_message(uuid, bigint, text, uuid, timestamptz, jsonb, bytea)
  from public;
grant execute on function voxsol.audit_message(uuid, bigint, text, uuid, timestamptz, jsonb, bytea)
  to voxsol_app;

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

-- One lock per user's chain, transaction-scoped, so it works through the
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

-- Writes the chain fields of a new row. Two inserts for one user queue on
-- the lock, and the second reads the head the first wrote.
create function voxsol.audit_log_link()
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
  new.seq := coalesce(head_seq, 0) + 1;
  new.prev_hash := coalesce(head_hash, pg_catalog.decode(pg_catalog.repeat('00', 32), 'hex'));
  new.created_at := voxsol.clock();
  new.hash := pg_catalog.sha256(pg_catalog.convert_to(voxsol.audit_message(
    new.user_id, new.seq, new.kind, new.proposal_id, new.created_at, new.data, new.prev_hash
  ), 'UTF8'));
  return new;
end
$$;
revoke all on function voxsol.audit_log_link() from public;

create trigger audit_log_link
  before insert on voxsol.audit_log
  for each row execute function voxsol.audit_log_link();

create trigger audit_log_never_change
  before update or delete on voxsol.audit_log
  for each row execute function voxsol.refuse_change();

create trigger audit_log_never_truncate
  before truncate on voxsol.audit_log
  for each statement execute function voxsol.refuse_change();

-- A random key per user for the HMAC of each transcript, so the log never
-- holds a plain hash of a short spoken command that could be guessed back.
-- Erasure deletes the key, and with it any way to test a guess.
create table voxsol.transcript_keys (
  user_id uuid primary key references voxsol.users (id),
  key bytea not null check (octet_length(key) = 32),
  created_at timestamptz not null default voxsol.clock()
);

-- Erases every row of one user, in an order the foreign keys allow, with
-- the immutability triggers letting these deletes through for this
-- transaction only. Owner only: the app role may not call it, and could
-- not delete these rows anyway.
create function voxsol.erase_user(target uuid)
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
  delete from voxsol.proposals where user_id = target;
  delete from voxsol.contacts where user_id = target;
  delete from voxsol.contact_changes where user_id = target;
  delete from voxsol.invite_redemptions where user_id = target;
  delete from voxsol.users where id = target;
  perform pg_catalog.set_config('voxsol.erasing', '', true);
end
$$;
revoke all on function voxsol.erase_user(uuid) from public;

alter table voxsol.audit_log enable row level security;
alter table voxsol.transcript_keys enable row level security;
create policy app_access on voxsol.audit_log to voxsol_app using (true) with check (true);
create policy app_access on voxsol.transcript_keys to voxsol_app using (true) with check (true);
revoke all on table voxsol.audit_log, voxsol.transcript_keys from public;
grant select on table voxsol.audit_log, voxsol.transcript_keys to voxsol_app;
-- The chain fields are the trigger's to write.
grant insert (user_id, kind, proposal_id, data) on table voxsol.audit_log to voxsol_app;
grant insert (user_id, key) on table voxsol.transcript_keys to voxsol_app;

call voxsol.revoke_api_roles();
