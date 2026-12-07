-- 0010: the signed first-use statement, account facts in the audit chain,
-- and idempotency keys for writes.
--
-- 1. first_use_statements keeps every first-use statement a user signed:
--    the wallet, both document versions, when they signed it and the
--    signature, with when it arrived from the database's clock. Written in
--    the same transaction as the facts it states on users (the wallet, the
--    18+ confirmation, the two acceptances) by recordFirstUse
--    (src/users/first-use.ts). Never changed or deleted, except by
--    voxsol.erase_user: the foreign key to users cascades, and the
--    immutability trigger lets that through while the user is being erased,
--    so erase_user itself needn't change.
-- 2. audit_log takes two account kinds: first_use and contact_change. The
--    check is replaced whole (see the statement below).
-- 3. idempotency_keys remembers the answer a write gave under a key the
--    client chose, so a retry after a commit of unknown outcome gets the
--    same answer instead of storing a second record. Written in the
--    transaction of the write it answers for. Kept a day: the app can't
--    delete, voxsol.prune_idempotency_keys() does, by the database's clock.

create table voxsol.first_use_statements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  -- The user's verified wallet: the foreign key below ties the two together.
  wallet_address text not null check (wallet_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  terms_version text not null check (terms_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
  privacy_version text not null check (privacy_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
  -- When the user signed (from the signed statement), and when we got it.
  signed_at timestamptz not null,
  -- Stored once only.
  signature text not null unique check (signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
  received_at timestamptz not null default voxsol.clock(),
  constraint first_use_statements_wallet foreign key (user_id, wallet_address)
    references voxsol.users (id, wallet_address) on delete cascade
);

create index first_use_statements_user on voxsol.first_use_statements (user_id);

create trigger first_use_statements_never_change
  before update or delete on voxsol.first_use_statements
  for each row execute function voxsol.refuse_change();

create trigger first_use_statements_never_truncate
  before truncate on voxsol.first_use_statements
  for each statement execute function voxsol.refuse_change();

alter table voxsol.first_use_statements enable row level security;
create policy app_access on voxsol.first_use_statements to voxsol_app
  using (true) with check (true);
revoke all on table voxsol.first_use_statements from public;
grant select on table voxsol.first_use_statements to voxsol_app;
-- Facts only: the id and received_at come from their defaults.
grant insert (
  user_id, wallet_address, terms_version, privacy_version, signed_at, signature
) on table voxsol.first_use_statements to voxsol_app;

-- REPLACED WHOLE. Any later migration that adds a kind must drop this check
-- and add it again listing ALL the kinds below as well as its own, or the
-- kinds it leaves out stop being accepted. The list must match AUDIT_KINDS
-- in src/audit/audit-entry.ts; test/account-audit.test.ts reads this check
-- back from the database and compares the two.
alter table voxsol.audit_log drop constraint audit_log_kind_check;
alter table voxsol.audit_log add constraint audit_log_kind_check check (
  kind in (
    'intent', 'simulation', 'approval', 'signature', 'transcript', 'outcome',
    'first_use', 'contact_change'
  )
);

create table voxsol.idempotency_keys (
  user_id uuid not null references voxsol.users (id) on delete cascade,
  -- A random UUID the client sent in Idempotency-Key.
  key uuid not null,
  -- The route's fixed name, such as contacts.change.
  route text not null
    check (char_length(route) <= 64 and route ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$'),
  -- SHA-256 of the request body: the same key with another body is refused.
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  status smallint not null check (status between 200 and 299),
  body jsonb not null
    check (jsonb_typeof(body) = 'object' and octet_length(body::text) <= 4096),
  created_at timestamptz not null default voxsol.clock(),
  primary key (user_id, key)
);

create index idempotency_keys_created_at on voxsol.idempotency_keys (created_at);

-- Deletes the keys older than a day by the database's clock and returns how
-- many. The app may call it but can't delete rows itself.
create function voxsol.prune_idempotency_keys()
returns bigint
language sql
security definer
set search_path = ''
as $$
  with pruned as (
    delete from voxsol.idempotency_keys
    where created_at < voxsol.clock() - interval '1 day'
    returning 1
  )
  select count(*) from pruned;
$$;
revoke all on function voxsol.prune_idempotency_keys() from public;
grant execute on function voxsol.prune_idempotency_keys() to voxsol_app;

alter table voxsol.idempotency_keys enable row level security;
create policy app_access on voxsol.idempotency_keys to voxsol_app using (true) with check (true);
revoke all on table voxsol.idempotency_keys from public;
grant select on table voxsol.idempotency_keys to voxsol_app;
grant insert (user_id, key, route, request_hash, status, body)
  on table voxsol.idempotency_keys to voxsol_app;

call voxsol.revoke_api_roles();
