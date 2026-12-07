-- 0003: the signed address book.
--
-- The user's wallet signs each contact in the browser, so the server can't
-- slip an address in: the browser checks the signature against the exact
-- message stored here before it trusts the address. A removed contact keeps
-- its row, marked removed, so the record of what was approved stays whole.

create table voxsol.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references voxsol.users (id),
  -- As saved: NFKC and trimmed, and passing @voxsol/intents' name rule.
  name text not null check (char_length(name) between 1 and 64),
  -- The form names are compared in (src/contacts/contact-key.ts).
  name_key text not null check (char_length(name_key) between 1 and 128),
  address text not null check (address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  signed_message text not null check (char_length(signed_message) between 1 and 1000),
  signature text not null check (signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
  signed_at timestamptz not null,
  created_at timestamptz not null,
  removed_at timestamptz,
  -- Lets other tables point at a contact and its owner together.
  unique (id, user_id),
  constraint contacts_removed_after check (removed_at is null or removed_at >= created_at)
);

-- Names are unique among a user's contacts that are not removed.
create unique index contacts_live_name on voxsol.contacts (user_id, name_key)
  where removed_at is null;

alter table voxsol.contacts enable row level security;
revoke all on table voxsol.contacts from public;
grant select, insert on table voxsol.contacts to voxsol_app;
grant update (removed_at) on table voxsol.contacts to voxsol_app;

call voxsol.revoke_api_roles();
