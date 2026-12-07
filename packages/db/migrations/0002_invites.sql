-- 0002: invite codes for the beta.
--
-- A code is stored only as the SHA-256 of its normalized form. Codes carry
-- 100 random bits (src/invites/invite-code.ts), so a leaked table can't be
-- turned back into codes by guessing.

create table voxsol.invites (
  id uuid primary key default gen_random_uuid(),
  code_hash bytea not null unique check (octet_length(code_hash) = 32),
  -- Who it was made for, in a word or two ("Rohit, Lucknow testers").
  note text not null check (char_length(note) between 1 and 100),
  max_uses integer not null check (max_uses between 1 and 1000),
  use_count integer not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null,
  constraint invites_use_count check (use_count between 0 and max_uses),
  constraint invites_expiry check (expires_at > created_at)
);

-- Which user redeemed which code. One code per user.
create table voxsol.invite_redemptions (
  invite_id uuid not null references voxsol.invites (id),
  user_id uuid not null unique references voxsol.users (id),
  redeemed_at timestamptz not null,
  primary key (invite_id, user_id)
);

alter table voxsol.invites enable row level security;
alter table voxsol.invite_redemptions enable row level security;
revoke all on table voxsol.invites, voxsol.invite_redemptions from public;
grant select, insert on table voxsol.invites to voxsol_app;
grant update (use_count) on table voxsol.invites to voxsol_app;
grant select, insert on table voxsol.invite_redemptions to voxsol_app;

call voxsol.revoke_api_roles();
