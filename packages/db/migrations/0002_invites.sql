-- 0002: invite codes for the beta.
--
-- A code is stored only as the SHA-256 of its normalized form. Codes carry
-- 100 random bits (src/invites/invite-code.ts), so a leaked table can't be
-- turned back into codes by guessing. Whether a code has expired is the
-- database's call, by its own clock.

create table voxsol.invites (
  id uuid primary key default gen_random_uuid(),
  code_hash bytea not null unique check (octet_length(code_hash) = 32),
  -- Who it was made for, in a word or two ("Rohit, Lucknow testers").
  note text not null check (char_length(note) between 1 and 100),
  max_uses integer not null check (max_uses between 1 and 1000),
  use_count integer not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default voxsol.clock(),
  constraint invites_use_count check (use_count between 0 and max_uses),
  constraint invites_expiry check (expires_at > created_at)
);

-- Which user redeemed which code. One code per user.
create table voxsol.invite_redemptions (
  invite_id uuid not null references voxsol.invites (id),
  user_id uuid not null unique references voxsol.users (id),
  redeemed_at timestamptz not null default voxsol.clock(),
  primary key (invite_id, user_id)
);

alter table voxsol.invites enable row level security;
alter table voxsol.invite_redemptions enable row level security;
create policy app_access on voxsol.invites to voxsol_app using (true) with check (true);
create policy app_access on voxsol.invite_redemptions to voxsol_app using (true) with check (true);
revoke all on table voxsol.invites, voxsol.invite_redemptions from public;
grant select on table voxsol.invites, voxsol.invite_redemptions to voxsol_app;
grant insert (code_hash, note, max_uses, expires_at) on table voxsol.invites to voxsol_app;
grant update (use_count) on table voxsol.invites to voxsol_app;
grant insert (invite_id, user_id) on table voxsol.invite_redemptions to voxsol_app;

call voxsol.revoke_api_roles();
