import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import { parseInput, parseRow, RowId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import {
  auditConnect,
  CodeInput,
  GrantRow,
  LockedGrantRow,
  lockGrant,
  NewGrantInput,
  revokeLocked,
  SecretHash,
  TokenInputs,
  tokenLifetimesFit,
} from './oauth-rows.ts';
import type {
  CodeRecord,
  Grant,
  NewGrant,
  OAuthStore,
  RedeemedCode,
  TokenRecord,
} from './oauth-types.ts';

/** The deletion lock, then a refusal when this account has already asked to be deleted. */
async function holdDeletion(tx: Tx, userId: string): Promise<void> {
  await tx`select voxsol.lock_account_deletion(${userId}::uuid)`;
  const rows = await tx`
    select deletion_requested from voxsol.users where id = ${userId}::uuid
  `;
  const row = parseRow(z.object({ deletion_requested: z.boolean() }), rows[0]);
  if (row.deletion_requested) throw new DbError('deletion_requested');
}

/**
 * Stores a grant and its one code, in one transaction. The deletion lock is
 * taken first: a deletion that has already been requested refuses the grant,
 * and one that is waiting cannot revoke the grants and then lose this race.
 * Nothing else changes yet: the user's earlier grant to this client is
 * replaced only when this one connects (saveTokens), so an approval nobody
 * completes disconnects nothing.
 */
async function createGrant(db: Queryable, grant: NewGrant, code: CodeRecord): Promise<Grant> {
  const input = parseInput(NewGrantInput, grant);
  const codeInput = parseInput(CodeInput, code);
  return guard(() =>
    inTransaction(db, async (tx) => {
      await holdDeletion(tx, input.userId);
      const rows = await tx`
        insert into voxsol.oauth_grants (
          user_id, client_id, client_name, redirect_uri, scopes, resource, lifetime_seconds
        ) values (
          ${input.userId}, ${input.clientId}, ${input.clientName}, ${input.redirectUri},
          ${input.scopes}, ${input.resource}, ${input.lifetimeSeconds}
        )
        returning *
      `;
      const created = parseRow(GrantRow, rows[0]);
      await tx`
        insert into voxsol.oauth_codes (
          code_hash, grant_id, redirect_uri, code_challenge, lifetime_seconds
        ) values (
          ${codeInput.hash}, ${created.id}, ${codeInput.redirectUri}, ${codeInput.codeChallenge},
          ${codeInput.lifetimeSeconds}
        )
      `;
      return created;
    }),
  );
}

const LockedCode = z.object({
  used: z.boolean(),
  code_live: z.boolean(),
  code_redirect_uri: z.string(),
  code_challenge: z.string(),
});

/**
 * The code and its grant, both rows locked until the transaction ends, so
 * two redemptions of one code take turns: the second sees the first's
 * `used` and revokes the grant (the race test in test/integration fails
 * without this lock).
 */
async function lockCode(tx: Tx, hash: string) {
  const rows = await tx`
    select c.used, c.expires_at > voxsol.clock() as code_live,
      c.redirect_uri as code_redirect_uri, c.code_challenge,
      g.*, (g.revoked_by is null and g.expires_at > voxsol.clock()) as grant_live
    from voxsol.oauth_codes c
    join voxsol.oauth_grants g on g.id = c.grant_id
    where c.code_hash = ${hash}
    for update of c, g
  `;
  if (rows[0] === undefined) return null;
  return { code: parseRow(LockedCode, rows[0]), locked: parseRow(LockedGrantRow, rows[0]) };
}

/**
 * Uses a code up, whatever follows. A code seen before revokes its grant (if
 * still live, audited as a reuse) and answers `reused`; an expired code, or
 * one whose grant no longer lives, is `invalid` and revokes nothing.
 */
async function redeemCode(db: Queryable, hash: string): Promise<RedeemedCode> {
  const key = parseInput(SecretHash, hash);
  return guard(() =>
    inTransaction(db, async (tx): Promise<RedeemedCode> => {
      const found = await lockCode(tx, key);
      if (found === null) return { status: 'invalid' };
      const { code, locked } = found;
      if (code.used) {
        if (locked.live) await revokeLocked(tx, locked, 'code_reused');
        return { status: 'reused', grantId: locked.grant.id };
      }
      await tx`update voxsol.oauth_codes set used = true where code_hash = ${key}`;
      if (!code.code_live || !locked.live) return { status: 'invalid' };
      return {
        status: 'ok',
        grant: locked.grant,
        redirectUri: code.code_redirect_uri,
        codeChallenge: code.code_challenge,
      };
    }),
  );
}

/** Inserts tokens under a grant: the database stamps their times. */
export async function insertTokens(
  tx: Tx,
  grantId: string,
  tokens: readonly TokenRecord[],
): Promise<void> {
  for (const token of tokens) {
    await tx`
      insert into voxsol.oauth_tokens (token_hash, grant_id, kind, lifetime_seconds)
      values (${token.hash}, ${grantId}, ${token.kind}, ${token.lifetimeSeconds})
    `;
  }
}

/** Revokes every other live grant of this user's to this client: the connection replaces them. */
async function replaceOthers(tx: Tx, grant: Grant): Promise<void> {
  const rows = await tx`
    select g.*, true as grant_live from voxsol.oauth_grants g
    where g.user_id = ${grant.userId} and g.client_id = ${grant.clientId} and g.id <> ${grant.id}
      and g.revoked_by is null and g.expires_at > voxsol.clock()
    order by g.number
    for update
  `;
  for (const row of rows) await revokeLocked(tx, parseRow(LockedGrantRow, row), 'replaced');
}

/**
 * Takes the lock every connection of this grant's user to its client takes
 * first, so two of them completing at once (two machines) take turns
 * instead of each holding its own row and waiting for the other's.
 */
async function lockUsersClient(tx: Tx, grantId: string): Promise<void> {
  await tx`
    select pg_advisory_xact_lock(hashtextextended('voxsol.oauth_grants:' || user_id || ':' || client_id, 0))
    from voxsol.oauth_grants where id = ${grantId}
  `;
}

/**
 * Adds tokens to a live grant, under its row lock, so a revocation at the
 * same moment comes wholly before (no tokens) or after (they die with it).
 * The first time, the grant connects: it replaces the user's other live
 * grants to the same client, and both are audited in this transaction.
 */
async function saveTokens(
  db: Queryable,
  grantId: string,
  tokens: readonly TokenRecord[],
): Promise<boolean> {
  const id = parseInput(RowId, grantId);
  const records = parseInput(TokenInputs, tokens);
  if (!tokenLifetimesFit(records)) throw new DbError('invalid_input');
  return guard(() =>
    inTransaction(db, async (tx) => {
      await lockUsersClient(tx, id);
      const locked = await lockGrant(tx, id);
      if (locked === null || !locked.live) return false;
      if (!locked.connected) {
        await replaceOthers(tx, locked.grant);
        await tx`update voxsol.oauth_grants set connected = true where id = ${id}`;
        await auditConnect(tx, locked.grant);
      }
      await insertTokens(tx, id, records);
      return true;
    }),
  );
}

/** A code exchange that failed its checks: the code's grant is revoked, audited as a mismatch. */
async function revokeForMismatch(db: Queryable, grantId: string): Promise<void> {
  const id = parseInput(RowId, grantId);
  await guard(() =>
    inTransaction(db, async (tx) => {
      const locked = await lockGrant(tx, id);
      if (locked?.live === true) await revokeLocked(tx, locked, 'mismatch');
    }),
  );
}

export function grantsPart(
  db: Queryable,
): Pick<OAuthStore, 'createGrant' | 'redeemCode' | 'saveTokens' | 'revokeForMismatch'> {
  return {
    createGrant: (grant, code) => createGrant(db, grant, code),
    redeemCode: (hash) => redeemCode(db, hash),
    saveTokens: (grantId, tokens) => saveTokens(db, grantId, tokens),
    revokeForMismatch: (grantId) => revokeForMismatch(db, grantId),
  };
}
