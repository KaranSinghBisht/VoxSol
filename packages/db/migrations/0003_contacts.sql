-- 0003: the signed address book.
--
-- The user signs the state of the whole book on every change, in the
-- browser (the message format is @voxsol/solana/message's). Each signed
-- change is a row of contact_changes, numbered 1, 2, 3 per user with no
-- gaps or repeats, and never changed. The contacts table is derived from
-- the changes by a trigger: an `add` makes a contact, a `remove` marks it
-- removed by pointing at the removing change. The app role can only insert
-- changes; it can't touch contacts at all. So the server can neither slip
-- an address in nor quietly bring a removed contact back: the browser
-- checks the latest change's signature and book hash against the contacts
-- it is served.
--
-- What the database checks of a change, and what it can't: it stores the
-- change number the route verified as part of the signed message, but it
-- doesn't parse the message, so the route and the browser are what tie the
-- number to the signature. The database makes sure the number is the next
-- one, and that a signature is stored once only, so an old signed change
-- can't be stored again under a new number.

-- The form the database compares names in: Postgres's NFKC, outer spaces
-- trimmed, runs of white space made one space, then upper- and lower-cased
-- (so both Greek sigmas meet). Upper and lower follow the database's
-- collation, character by character, so they don't expand "ß" to "ss"; the
-- application's stricter comparison (src/contacts/contact-key.ts) adds that
-- on top. Immutable, so it can define a generated column.
create function voxsol.contact_name_key(name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(upper(regexp_replace(btrim(normalize(name, NFKC)), '\s+', ' ', 'g')));
$$;
revoke all on function voxsol.contact_name_key(text) from public;
grant execute on function voxsol.contact_name_key(text) to voxsol_app;

create table voxsol.contact_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references voxsol.users (id),
  -- 1 for a user's first change, then exactly one more each time.
  change_number bigint not null check (change_number >= 1),
  action text not null check (action in ('add', 'remove')),
  -- As signed: NFKC and trimmed, and passing @voxsol/intents' name rule.
  name text not null check (char_length(name) between 1 and 64),
  -- Computed by the database, never sent by the app.
  name_key text generated always as (voxsol.contact_name_key(name)) stored,
  address text not null check (address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  -- Hex SHA-256 of the whole book after this change. The route computes
  -- and checks it before storing; the database keeps it as signed.
  book_hash text not null check (book_hash ~ '^[0-9a-f]{64}$'),
  -- The wallet that signed: always the user's own verified wallet.
  signer text not null check (signer ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  -- Stored once only: a signed change can't be replayed under a new number.
  signature text not null unique check (signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
  -- When the user signed (from the signed message), and when we got it.
  signed_at timestamptz not null,
  received_at timestamptz not null default voxsol.clock(),
  unique (user_id, change_number),
  unique (id, user_id),
  constraint contact_changes_signer foreign key (user_id, signer)
    references voxsol.users (id, wallet_address)
);

create table voxsol.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references voxsol.users (id),
  name text not null check (char_length(name) between 1 and 64),
  name_key text generated always as (voxsol.contact_name_key(name)) stored,
  address text not null check (address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  -- The change that added it, and the one that removed it (null while live).
  added_by uuid not null unique,
  removed_by uuid unique,
  created_at timestamptz not null default voxsol.clock(),
  -- Lets other tables point at a contact and its owner together, and a
  -- proposal at the contact's address too (0004).
  unique (id, user_id),
  unique (id, user_id, address),
  constraint contacts_added_by foreign key (added_by, user_id)
    references voxsol.contact_changes (id, user_id),
  constraint contacts_removed_by foreign key (removed_by, user_id)
    references voxsol.contact_changes (id, user_id)
);

-- Names are unique among a user's contacts that are not removed.
create unique index contacts_live_name on voxsol.contacts (user_id, name_key)
  where removed_by is null;

-- One lock per user's address book, transaction-scoped. Changes take it,
-- and so does a proposal that names a contact, so neither races the other.
create function voxsol.lock_address_book(book_user_id uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voxsol.contacts:' || book_user_id::text, 0)
  );
$$;
revoke all on function voxsol.lock_address_book(uuid) from public;
grant execute on function voxsol.lock_address_book(uuid) to voxsol_app;

-- A change must be the user's next one, by number, under the book's lock:
-- of two changes racing with the same number, one lands and the other is
-- refused (VX009), so the second device reloads the book and signs again.
create function voxsol.contact_changes_check_next()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  last_number bigint;
begin
  perform voxsol.lock_address_book(new.user_id);
  select max(change_number) into last_number
    from voxsol.contact_changes
    where user_id = new.user_id;
  if new.change_number <> coalesce(last_number, 0) + 1 then
    raise exception using errcode = 'VX009', message = 'not the next change of this address book';
  end if;
  new.received_at := voxsol.clock();
  return new;
end
$$;
revoke all on function voxsol.contact_changes_check_next() from public;

create trigger contact_changes_check_next
  before insert on voxsol.contact_changes
  for each row execute function voxsol.contact_changes_check_next();

-- Applies a change to the contacts, in the same statement, so a change
-- and its effect land together or not at all. Security definer because the
-- app role may not write contacts itself.
create function voxsol.contact_changes_apply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.action = 'add' then
    insert into voxsol.contacts (user_id, name, address, added_by)
    values (new.user_id, new.name, new.address, new.id);
    return null;
  end if;
  update voxsol.contacts set removed_by = new.id
    where user_id = new.user_id and name_key = new.name_key and address = new.address
      and removed_by is null;
  if not found then
    raise exception using errcode = 'VX010', message = 'no such contact to remove';
  end if;
  return null;
end
$$;
revoke all on function voxsol.contact_changes_apply() from public;

create trigger contact_changes_apply
  after insert on voxsol.contact_changes
  for each row execute function voxsol.contact_changes_apply();

-- Removal is for good: a removed contact never comes back as the same row.
create function voxsol.contacts_stay_removed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.removed_by is not null and new.removed_by is distinct from old.removed_by then
    raise exception using errcode = 'VX005', message = 'a removed contact stays removed';
  end if;
  return new;
end
$$;
revoke all on function voxsol.contacts_stay_removed() from public;

create trigger contacts_stay_removed
  before update on voxsol.contacts
  for each row execute function voxsol.contacts_stay_removed();

create trigger contact_changes_never_change
  before update or delete on voxsol.contact_changes
  for each row execute function voxsol.refuse_change();

create trigger contact_changes_never_truncate
  before truncate on voxsol.contact_changes
  for each statement execute function voxsol.refuse_change();

alter table voxsol.contact_changes enable row level security;
alter table voxsol.contacts enable row level security;
create policy app_access on voxsol.contact_changes to voxsol_app using (true) with check (true);
create policy app_access on voxsol.contacts to voxsol_app using (true) with check (true);
revoke all on table voxsol.contact_changes, voxsol.contacts from public;
grant select on table voxsol.contact_changes, voxsol.contacts to voxsol_app;
grant insert (
  user_id, change_number, action, name, address, book_hash, signer, signature, signed_at
) on table voxsol.contact_changes to voxsol_app;

call voxsol.revoke_api_roles();
