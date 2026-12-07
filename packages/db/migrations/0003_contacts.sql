-- 0003: the signed address book.
--
-- The user's wallet signs each contact in the browser, so the server can't
-- slip an address in. The route verifies the signature over the exact
-- message bytes before it stores a contact (@voxsol/solana/message), and
-- the browser checks it again before it trusts the address. The database
-- makes sure the signer is this user's own verified wallet. A removed
-- contact keeps its row, marked removed for good, so the record of what was
-- approved stays whole.

create table voxsol.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references voxsol.users (id),
  -- As saved: NFKC and trimmed, and passing @voxsol/intents' name rule.
  name text not null check (char_length(name) between 1 and 64),
  -- The form names are compared in (src/contacts/contact-key.ts).
  name_key text not null check (char_length(name_key) between 1 and 256),
  address text not null check (address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  -- The wallet that signed: always the user's own verified wallet.
  signer text not null check (signer ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  -- The exact bytes the wallet signed, and its Ed25519 signature in base58.
  signed_message bytea not null check (octet_length(signed_message) between 1 and 1024),
  signature text not null check (signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
  created_at timestamptz not null default voxsol.clock(),
  removed_at timestamptz,
  -- Lets other tables point at a contact and its owner together, and a
  -- proposal at the contact's address too (0004).
  unique (id, user_id),
  unique (id, user_id, address),
  constraint contacts_signer foreign key (user_id, signer)
    references voxsol.users (id, wallet_address),
  constraint contacts_removed_after check (removed_at is null or removed_at >= created_at)
);

-- Names are unique among a user's contacts that are not removed.
create unique index contacts_live_name on voxsol.contacts (user_id, name_key)
  where removed_at is null;

-- Removal is for good: an old signature must not bring a contact back.
create function voxsol.contacts_stay_removed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.removed_at is not null and new.removed_at is distinct from old.removed_at then
    raise exception using errcode = 'VX005', message = 'a removed contact stays removed';
  end if;
  return new;
end
$$;
revoke all on function voxsol.contacts_stay_removed() from public;

create trigger contacts_stay_removed
  before update on voxsol.contacts
  for each row execute function voxsol.contacts_stay_removed();

alter table voxsol.contacts enable row level security;
create policy app_access on voxsol.contacts to voxsol_app using (true) with check (true);
revoke all on table voxsol.contacts from public;
grant select on table voxsol.contacts to voxsol_app;
grant insert (user_id, name, name_key, address, signer, signed_message, signature)
  on table voxsol.contacts to voxsol_app;
grant update (removed_at) on table voxsol.contacts to voxsol_app;

call voxsol.revoke_api_roles();
