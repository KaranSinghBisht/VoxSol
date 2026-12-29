import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import { parseInput, parseRow, StorableText } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { insertTokens } from './oauth-grants.ts';
import {
  GrantRow,
  LockedGrantRow,
  revokeLocked,
  SecretHash,
  TokenInputs,
  tokenLifetimesFit,
} from './oauth-rows.ts';
import type { AccessLookup, OAuthStore, RotatedRefresh, TokenRecord } from './oauth-types.ts';

const ClientId = StorableText.max(256);
const LockedToken = z.object({ retired: z.boolean(), token_live: z.boolean() });

/**
 * A refresh token of this client under a live grant, the token's row and
 * the grant's locked until the transaction ends, so two refreshes with one
 * token take turns: the second sees the first's `retired` and revokes the
 * grant (the race test in test/integration fails without this lock).
 */
async function lockRefreshToken(tx: Tx, hash: string, clientId: string) {
  const rows = await tx`
    select t.retired, t.expires_at > voxsol.clock() as token_live, g.*, true as grant_live
    from voxsol.oauth_tokens t
    join voxsol.oauth_grants g on g.id = t.grant_id
    where t.token_hash = ${hash} and t.kind = 'refresh' and g.client_id = ${clientId}
      and g.revoked_by is null and g.expires_at > voxsol.clock()
    for update of t, g
  `;
  if (rows[0] === undefined) return null;
  return { token: parseRow(LockedToken, rows[0]), locked: parseRow(LockedGrantRow, rows[0]) };
}

/**
 * Rotation (OAuth 2.1 4.3.1): retires the token and adds the next pair in
 * one transaction. A retired token coming back means two parties hold it:
 * the grant is revoked and the reuse audited. Another client's token, an
 * expired one, or one under a dead grant is invalid and changes nothing.
 */
async function rotateRefreshToken(
  db: Queryable,
  hash: string,
  clientId: string,
  next: readonly TokenRecord[],
): Promise<RotatedRefresh> {
  const key = parseInput(SecretHash, hash);
  const client = parseInput(ClientId, clientId);
  const records = parseInput(TokenInputs, next);
  if (!tokenLifetimesFit(records)) throw new DbError('invalid_input');
  return guard(() =>
    inTransaction(db, async (tx): Promise<RotatedRefresh> => {
      const found = await lockRefreshToken(tx, key, client);
      if (found === null) return { status: 'invalid' };
      const { token, locked } = found;
      if (token.retired) {
        await revokeLocked(tx, locked, 'refresh_reused');
        return { status: 'reused', grantId: locked.grant.id };
      }
      if (!token.token_live) return { status: 'invalid' };
      await tx`update voxsol.oauth_tokens set retired = true where token_hash = ${key}`;
      await insertTokens(tx, locked.grant.id, records);
      return { status: 'ok', grant: locked.grant };
    }),
  );
}

const FoundAccess = z.object({ expires_in: z.number().int() });

/**
 * Every request to /mcp: one statement, through the security definer
 * function that also notes the grant's last use (migration 0014).
 */
async function findAccessToken(db: Queryable, hash: string): Promise<AccessLookup | null> {
  const key = parseInput(SecretHash, hash);
  return guard(async () => {
    const rows = await db`
      select g.*, f.expires_in
      from voxsol.oauth_find_access_token(${key}) f
      join voxsol.oauth_grants g on g.id = f.grant_id
    `;
    if (rows[0] === undefined) return null;
    const grant = parseRow(GrantRow, rows[0]);
    return { grant, expiresInSeconds: parseRow(FoundAccess, rows[0]).expires_in };
  });
}

/**
 * RFC 7009: either token revokes its whole grant, but only for the client
 * that holds it; anything else changes nothing and says nothing.
 */
async function revokeByToken(db: Queryable, hash: string, clientId: string): Promise<void> {
  const key = parseInput(SecretHash, hash);
  const client = parseInput(ClientId, clientId);
  await guard(() =>
    inTransaction(db, async (tx) => {
      const rows = await tx`
        select g.*, true as grant_live
        from voxsol.oauth_tokens t
        join voxsol.oauth_grants g on g.id = t.grant_id
        where t.token_hash = ${key} and g.client_id = ${client}
          and g.revoked_by is null and g.expires_at > voxsol.clock()
        for update of g
      `;
      if (rows[0] !== undefined) {
        await revokeLocked(tx, parseRow(LockedGrantRow, rows[0]), 'client');
      }
    }),
  );
}

export function tokensPart(
  db: Queryable,
): Pick<OAuthStore, 'rotateRefreshToken' | 'findAccessToken' | 'revokeByToken'> {
  return {
    rotateRefreshToken: (hash, clientId, next) => rotateRefreshToken(db, hash, clientId, next),
    findAccessToken: (hash) => findAccessToken(db, hash),
    revokeByToken: (hash, clientId) => revokeByToken(db, hash, clientId),
  };
}
