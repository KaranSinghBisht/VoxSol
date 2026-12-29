import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow, RowId, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { ListedGrantRow, LockedGrantRow, revokeLocked } from './oauth-rows.ts';
import type { ConnectionEvent, ListedGrant, OAuthStore } from './oauth-types.ts';

/** The user's live, connected grants: approvals that never completed are not apps. */
async function listGrants(db: Queryable, userId: string): Promise<readonly ListedGrant[]> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`
      select * from voxsol.oauth_grants
      where user_id = ${id} and connected and revoked_by is null and expires_at > voxsol.clock()
      order by number desc
    `;
    return rows.map((row) => parseRow(ListedGrantRow, row));
  });
}

/** One of the user's live grants, revoked by the user, audited in the same transaction. */
async function revokeGrantForUser(
  db: Queryable,
  userId: string,
  grantId: string,
): Promise<boolean> {
  const id = parseInput(UserId, userId);
  const grant = parseInput(RowId, grantId);
  return guard(() =>
    inTransaction(db, async (tx) => {
      const rows = await tx`
        select g.*, true as grant_live from voxsol.oauth_grants g
        where g.id = ${grant} and g.user_id = ${id}
          and g.revoked_by is null and g.expires_at > voxsol.clock()
        for update
      `;
      if (rows[0] === undefined) return false;
      await revokeLocked(tx, parseRow(LockedGrantRow, rows[0]), 'user');
      return true;
    }),
  );
}

const Base = { grantId: RowId, clientId: z.string() };

const EventRow = z
  .object({
    created_at: z.date(),
    entry: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('mcp_connect'),
        data: z.object({ ...Base, scope: z.enum(['read', 'read propose']) }),
      }),
      z.object({
        kind: z.literal('mcp_revoke'),
        data: z.object({
          ...Base,
          by: z.enum(['user', 'client', 'replaced', 'mismatch', 'operator']),
          connected: z.boolean(),
        }),
      }),
      z.object({
        kind: z.literal('mcp_reuse'),
        data: z.object({ ...Base, token: z.enum(['code', 'refresh']) }),
      }),
    ]),
  })
  .transform(({ created_at: createdAt, entry }): ConnectionEvent => {
    const base = { grantId: entry.data.grantId, clientId: entry.data.clientId };
    const at = createdAt.getTime();
    if (entry.kind === 'mcp_connect') {
      const scopes =
        entry.data.scope === 'read' ? ['read' as const] : (['read', 'propose'] as const);
      return { ...base, at, kind: 'connected', scopes };
    }
    if (entry.kind === 'mcp_revoke') {
      return { ...base, at, kind: 'revoked', by: entry.data.by, connected: entry.data.connected };
    }
    return { ...base, at, kind: 'reused', token: entry.data.token };
  });

const EventLimit = z.number().int().min(1).max(50);

/** The user's latest connection events, from their own audit chain. */
async function listConnectionEvents(
  db: Queryable,
  userId: string,
  limit: number,
): Promise<readonly ConnectionEvent[]> {
  const id = parseInput(UserId, userId);
  const count = parseInput(EventLimit, limit);
  return guard(async () => {
    const rows = await db`
      select created_at, jsonb_build_object('kind', kind, 'data', data) as entry
      from voxsol.audit_log
      where user_id = ${id} and kind in ('mcp_connect', 'mcp_revoke', 'mcp_reuse')
      order by seq desc
      limit ${count}
    `;
    return rows.map((row) => parseRow(EventRow, row));
  });
}

export function appsPart(
  db: Queryable,
): Pick<OAuthStore, 'listGrants' | 'revokeGrantForUser' | 'listConnectionEvents'> {
  return {
    listGrants: (userId) => listGrants(db, userId),
    revokeGrantForUser: (userId, grantId) => revokeGrantForUser(db, userId, grantId),
    listConnectionEvents: (userId, limit) => listConnectionEvents(db, userId, limit),
  };
}

/**
 * Ends every live connection, each audited (migration 0014,
 * voxsol.revoke_all_oauth_grants). Owner only: for an operator's script
 * with the owner's connection, when switching the connection off for good;
 * the app's role gets permission_denied. Returns how many it ended.
 */
export async function revokeAllOAuthGrants(db: Queryable): Promise<number> {
  return guard(async () => {
    const rows = await db`select voxsol.revoke_all_oauth_grants() as ended`;
    return Number(parseRow(z.object({ ended: z.string() }), rows[0]).ended);
  });
}

/**
 * Deletes the OAuth rows nobody can use any more (migration 0014,
 * voxsol.prune_oauth); returns how many. For the daily housekeeping job.
 */
export async function pruneOAuth(db: Queryable): Promise<number> {
  return guard(async () => {
    const rows = await db`select voxsol.prune_oauth() as pruned`;
    return Number(parseRow(z.object({ pruned: z.string() }), rows[0]).pruned);
  });
}
