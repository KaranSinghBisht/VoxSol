import { z } from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow, UserId } from '../schemas.ts';
import { PendingRequestInput, RequestRow, SecretHash } from './oauth-rows.ts';
import type { OAuthStore, PendingRequest } from './oauth-types.ts';

const RequestLifetime = z.number().int().min(1).max(600);

/** The columns a request is read back with. */
function requestOf(row: unknown): PendingRequest | null {
  return row === undefined ? null : parseRow(RequestRow, row);
}

/**
 * Keeps a request under the hash of its handle. The insert trigger stamps
 * its times and refuses it (`conflict`, from VX012) while 1,000 wait.
 */
async function savePendingRequest(
  db: Queryable,
  hash: string,
  request: PendingRequest,
  lifetimeSeconds: number,
): Promise<void> {
  const key = parseInput(SecretHash, hash);
  const input = parseInput(PendingRequestInput, request);
  const lifetime = parseInput(RequestLifetime, lifetimeSeconds);
  await guard(
    () => db`
      insert into voxsol.oauth_requests (
        handle_hash, client_id, client_name, redirect_uri, state, code_challenge, resource,
        offered, downgraded, lifetime_seconds
      ) values (
        ${key}, ${input.clientId}, ${input.clientName}, ${input.redirectUri}, ${input.state},
        ${input.codeChallenge}, ${input.resource}, ${input.offered}, ${input.downgraded}, ${lifetime}
      )
    `,
  );
}

/**
 * The first user to claim a request owns it. Two users claiming at once
 * both update the one row: the second waits for the first's row lock, then
 * finds the row no longer unclaimed and gets nothing.
 */
async function claimPendingRequest(
  db: Queryable,
  hash: string,
  userId: string,
): Promise<PendingRequest | null> {
  const key = parseInput(SecretHash, hash);
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`
      update voxsol.oauth_requests set user_id = coalesce(user_id, ${id})
      where handle_hash = ${key} and not taken and expires_at > voxsol.clock()
        and (user_id is null or user_id = ${id})
      returning *
    `;
    return requestOf(rows[0]);
  });
}

/** Decides a request once: of two decisions at once, the second finds it taken. */
async function takePendingRequest(
  db: Queryable,
  hash: string,
  userId: string,
): Promise<PendingRequest | null> {
  const key = parseInput(SecretHash, hash);
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`
      update voxsol.oauth_requests set taken = true
      where handle_hash = ${key} and user_id = ${id} and not taken
        and expires_at > voxsol.clock()
      returning *
    `;
    return requestOf(rows[0]);
  });
}

export function requestsPart(
  db: Queryable,
): Pick<OAuthStore, 'savePendingRequest' | 'claimPendingRequest' | 'takePendingRequest'> {
  return {
    savePendingRequest: (hash, request, lifetimeSeconds) =>
      savePendingRequest(db, hash, request, lifetimeSeconds),
    claimPendingRequest: (hash, userId) => claimPendingRequest(db, hash, userId),
    takePendingRequest: (hash, userId) => takePendingRequest(db, hash, userId),
  };
}
