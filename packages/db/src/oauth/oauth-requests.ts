import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import { parseInput, parseRow, UserId } from '../schemas.ts';
import { PendingRequestInput, RequestRow, SecretHash } from './oauth-rows.ts';
import type { OAuthStore, PendingRequest } from './oauth-types.ts';

const RequestLifetime = z.number().int().min(1).max(600);

/** The columns a request is read back with. */
function requestOf(row: unknown): PendingRequest | null {
  return row === undefined ? null : parseRow(RequestRow, row);
}

/** The insert trigger's refusal when the user already has 5 waiting (VX012, migration 0014). */
function isTooMany(error: unknown): boolean {
  return error instanceof DbError && error.sqlState === 'VX012';
}

/**
 * Keeps a request the signed-in user opened. The insert trigger stamps its
 * times and, under the user's lock, refuses a sixth waiting one: answered
 * `too_many`, so one user can fill nobody's places but their own.
 */
async function savePendingRequest(
  db: Queryable,
  hash: string,
  request: PendingRequest,
  userId: string,
  lifetimeSeconds: number,
): Promise<'saved' | 'too_many'> {
  const key = parseInput(SecretHash, hash);
  const input = parseInput(PendingRequestInput, request);
  const id = parseInput(UserId, userId);
  const lifetime = parseInput(RequestLifetime, lifetimeSeconds);
  try {
    await guard(
      () => db`
        insert into voxsol.oauth_requests (
          handle_hash, client_id, client_name, redirect_uri, state, code_challenge, resource,
          offered, downgraded, user_id, lifetime_seconds
        ) values (
          ${key}, ${input.clientId}, ${input.clientName}, ${input.redirectUri}, ${input.state},
          ${input.codeChallenge}, ${input.resource}, ${input.offered}, ${input.downgraded},
          ${id}, ${lifetime}
        )
      `,
    );
    return 'saved';
  } catch (error) {
    if (isTooMany(error)) return 'too_many';
    throw error;
  }
}

/** The user's own waiting request, and nobody else's. */
async function readPendingRequest(
  db: Queryable,
  hash: string,
  userId: string,
): Promise<PendingRequest | null> {
  const key = parseInput(SecretHash, hash);
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`
      select * from voxsol.oauth_requests
      where handle_hash = ${key} and user_id = ${id} and not taken
        and expires_at > voxsol.clock()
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
): Pick<OAuthStore, 'savePendingRequest' | 'readPendingRequest' | 'takePendingRequest'> {
  return {
    savePendingRequest: (hash, request, userId, lifetimeSeconds) =>
      savePendingRequest(db, hash, request, userId, lifetimeSeconds),
    readPendingRequest: (hash, userId) => readPendingRequest(db, hash, userId),
    takePendingRequest: (hash, userId) => takePendingRequest(db, hash, userId),
  };
}
