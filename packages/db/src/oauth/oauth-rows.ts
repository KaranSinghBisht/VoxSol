import * as z from 'zod';
import type { Tx } from '../client.ts';
import { appendAudit } from '../audit/audit-log.ts';
import { parseRow, RowId, StorableText, UserId } from '../schemas.ts';
import {
  OAUTH_SCOPES,
  type Grant,
  type ListedGrant,
  type OAuthScope,
  type PendingRequest,
  type RevokedBy,
  type TokenRecord,
} from './oauth-types.ts';

/** A secret's SHA-256, as every OAuth table keys it: 64 lower-case hex digits. */
export const SecretHash = z.string().regex(/^[0-9a-f]{64}$/);

const Scopes = z.array(z.enum(OAUTH_SCOPES)).min(1).max(2);

/** What a caller may store; the database checks lengths and bounds again. */
export const PendingRequestInput = z.strictObject({
  clientId: StorableText.max(256),
  clientName: StorableText.min(1).max(64),
  redirectUri: StorableText.max(512),
  state: StorableText.max(512).nullable(),
  codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  resource: StorableText.max(256),
  offered: Scopes,
  downgraded: z.boolean(),
});

export const NewGrantInput = z.strictObject({
  userId: UserId,
  clientId: StorableText.max(256),
  clientName: StorableText.min(1).max(64),
  redirectUri: StorableText.max(512),
  scopes: Scopes,
  resource: StorableText.max(256),
  lifetimeSeconds: z.number().int().min(1).max(7_776_000),
});

export const CodeInput = z.strictObject({
  hash: SecretHash,
  redirectUri: StorableText.max(512),
  codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  lifetimeSeconds: z.number().int().min(1).max(600),
});

export const TokenInputs = z
  .array(
    z.strictObject({
      hash: SecretHash,
      kind: z.enum(['access', 'refresh']),
      lifetimeSeconds: z.number().int().min(1).max(2_592_000),
    }),
  )
  .min(1)
  .max(4);

/** The lifetime check the database also makes: an hour for access tokens, 30 days for refresh. */
export function tokenLifetimesFit(tokens: readonly TokenRecord[]): boolean {
  return tokens.every((token) => token.kind === 'refresh' || token.lifetimeSeconds <= 3600);
}

export const RequestRow = z
  .object({
    client_id: z.string(),
    client_name: z.string(),
    redirect_uri: z.string(),
    state: z.string().nullable(),
    code_challenge: z.string(),
    resource: z.string(),
    offered: Scopes,
    downgraded: z.boolean(),
  })
  .transform((row): PendingRequest => ({
    clientId: row.client_id,
    clientName: row.client_name,
    redirectUri: row.redirect_uri,
    state: row.state,
    codeChallenge: row.code_challenge,
    resource: row.resource,
    offered: row.offered,
    downgraded: row.downgraded,
  }));

const GrantColumns = z.object({
  id: RowId,
  user_id: UserId,
  client_id: z.string(),
  client_name: z.string(),
  redirect_uri: z.string(),
  scopes: Scopes,
  resource: z.string(),
  created_at: z.date(),
  expires_at: z.date(),
  connected: z.boolean(),
  connected_at: z.date().nullable(),
  last_used_at: z.date().nullable(),
  revoked_by: z.string().nullable(),
});

type GrantColumns = z.infer<typeof GrantColumns>;

/** A grant as the protocol sees it: what it is for, never how it is being used. */
function grantOf(row: GrantColumns): Grant {
  return {
    id: row.id,
    userId: row.user_id,
    clientId: row.client_id,
    clientName: row.client_name,
    redirectUri: row.redirect_uri,
    scopes: OAUTH_SCOPES.filter((scope) => row.scopes.includes(scope)),
    resource: row.resource,
    createdAt: row.created_at.getTime(),
    expiresAt: row.expires_at.getTime(),
  };
}

export const GrantRow = GrantColumns.transform(grantOf);

/** A grant row with whether it is live, as the locking reads compute it. */
export const LockedGrantRow = GrantColumns.extend({ grant_live: z.boolean() }).transform((row) => ({
  grant: grantOf(row),
  live: row.grant_live,
  connected: row.connected,
}));

export const ListedGrantRow = GrantColumns.transform((row): ListedGrant => ({
  ...grantOf(row),
  connectedAt: row.connected_at?.getTime() ?? row.created_at.getTime(),
  lastUsedAt: row.last_used_at?.getTime() ?? null,
}));

/** The scopes as the audit log writes them: space-separated, in a fixed order. */
function scopeText(scopes: readonly OAuthScope[]): 'read' | 'read propose' {
  return scopes.includes('propose') ? 'read propose' : 'read';
}

/** The audit entry for a grant that just connected. */
export async function auditConnect(tx: Tx, grant: Grant): Promise<void> {
  await appendAudit(tx, grant.userId, {
    kind: 'mcp_connect',
    proposalId: null,
    data: { grantId: grant.id, clientId: grant.clientId, scope: scopeText(grant.scopes) },
  });
}

/**
 * Revokes a grant whose row the caller holds locked and knows is live, and
 * audits it in the same transaction: a revocation by `by`, or, for a code
 * or refresh token seen twice, the reuse that caused it.
 */
export async function revokeLocked(
  tx: Tx,
  locked: { readonly grant: Grant; readonly connected: boolean },
  by: RevokedBy | 'code_reused' | 'refresh_reused',
): Promise<void> {
  const { grant, connected } = locked;
  await tx`update voxsol.oauth_grants set revoked_by = ${by} where id = ${grant.id}`;
  const connection = { grantId: grant.id, clientId: grant.clientId };
  if (by === 'code_reused' || by === 'refresh_reused') {
    const token = by === 'code_reused' ? 'code' : 'refresh';
    await appendAudit(tx, grant.userId, {
      kind: 'mcp_reuse',
      proposalId: null,
      data: { ...connection, token },
    });
    return;
  }
  await appendAudit(tx, grant.userId, {
    kind: 'mcp_revoke',
    proposalId: null,
    data: { ...connection, by, connected },
  });
}

/** Locks one grant's row for the rest of `tx`, with whether it is live by the database's clock. */
export async function lockGrant(tx: Tx, grantId: string) {
  const rows = await tx`
    select g.*, (g.revoked_by is null and g.expires_at > voxsol.clock()) as grant_live
    from voxsol.oauth_grants g where g.id = ${grantId}
    for update
  `;
  return rows[0] === undefined ? null : parseRow(LockedGrantRow, rows[0]);
}
