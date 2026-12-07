-- 0008: the accepted sanctions screening list (OFAC's SDN Solana addresses).
--
-- One row: the last list the refresh accepted (apps/web/src/features/
-- screening). Not about any user. `checksum` is SHA-256 over the canonical
-- JSON of everything else the row stores (src/sanctions/sanctions-list.ts),
-- so a damaged or hand-edited row reads as damaged, never as a list.

create table voxsol.sanctions_list (
  id smallint primary key default 1 check (id = 1),
  -- OFAC's publication date and the refresh's own fetch time, as the
  -- screening code gives them (it judges freshness by fetched_at).
  published_on date not null,
  fetched_at timestamptz not null,
  record_count integer not null check (record_count >= 0),
  digital_currency_address_count integer not null check (digital_currency_address_count >= 0),
  solana_addresses text[] not null check (cardinality(solana_addresses) <= 100000),
  -- The download's Last-Modified and ETag headers, for the next refresh.
  last_modified text check (char_length(last_modified) <= 64),
  etag text check (char_length(etag) <= 256),
  checksum bytea not null check (octet_length(checksum) = 32),
  stored_at timestamptz not null default voxsol.clock()
);

alter table voxsol.sanctions_list enable row level security;
create policy app_access on voxsol.sanctions_list to voxsol_app using (true) with check (true);
revoke all on table voxsol.sanctions_list from public;
grant select on table voxsol.sanctions_list to voxsol_app;
grant insert (
  published_on, fetched_at, record_count, digital_currency_address_count,
  solana_addresses, last_modified, etag, checksum
) on table voxsol.sanctions_list to voxsol_app;
grant update (
  published_on, fetched_at, record_count, digital_currency_address_count,
  solana_addresses, last_modified, etag, checksum, stored_at
) on table voxsol.sanctions_list to voxsol_app;

call voxsol.revoke_api_roles();
