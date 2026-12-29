-- 0022: an ask the AI allowance has taken no longer counts as waiting.
--
-- The cap is on what waits for the user: three asks at a time. 0020 let the
-- allowance pay an ask, which then stays pending to its end, so a paid ask
-- kept its place for the rest of its ten minutes. After three payments
-- Claude's next ask was refused as a fourth waiting one, with an empty inbox.
-- Now it is not counted, as the inbox does not list it
-- (src/agent-requests/reads.ts).
-- The ten-an-hour cap still counts every ask.
--
-- 0016's function whole, with that one condition added. It keeps its owner,
-- its grants and its trigger.
create or replace function voxsol.agent_requests_check_insert()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  at timestamptz := voxsol.clock();
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voxsol.agent_requests:' || new.user_id::text, 0)
  );
  if exists (select 1 from voxsol.agent_pauses where user_id = new.user_id) then
    raise exception using errcode = 'VX015', message = 'agent requests are paused';
  end if;
  -- Locked while it is checked: a disconnect waits for this ask, or this
  -- ask waits for the disconnect and is refused.
  perform 1 from voxsol.oauth_grants g
  where g.id = new.grant_id and g.user_id = new.user_id
    and g.connected and g.revoked_by is null and g.expires_at > at
    and 'propose' = any (g.scopes)
  for share;
  if not found then
    raise exception using errcode = 'VX016', message = 'agent request grant is not live';
  end if;
  -- The address book is not locked. The plan checks the contact again, and
  -- that lock before the audit chain's is the wrong way round for a plan.
  if new.kind = 'send' and not exists (
    select 1 from voxsol.contacts c
    where c.id = new.contact_id and c.user_id = new.user_id and c.removed_by is null
  ) then
    raise exception using errcode = 'VX010', message = 'contact not live';
  end if;
  if (
    select count(*) from voxsol.agent_requests
    where user_id = new.user_id and status = 'pending'
      and proposal_id is null and expires_at > at
      and allowance_signature is null and allowance_paid_at is null
  ) >= 3 then
    raise exception using errcode = 'VX013', message = 'too many waiting agent requests';
  end if;
  if (
    select count(*) from voxsol.agent_requests
    where user_id = new.user_id and created_at > at - interval '1 hour'
  ) >= 10 then
    raise exception using errcode = 'VX014', message = 'too many agent requests this hour';
  end if;
  return new;
end
$$;

call voxsol.revoke_api_roles();
