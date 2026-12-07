import 'server-only';
import { createHash } from 'node:crypto';
import {
  checkIdempotencyKey,
  saveIdempotentAnswer,
  type IdempotencyCheck,
  type IdempotencyLookup,
  type JsonObject,
  type Queryable,
} from '@voxsol/db';
import { jsonResponse, type JsonBody } from './route-answers';

/**
 * Idempotency keys, for a write that must never be stored twice (a send):
 * the route declares `idempotency: 'required'`, and the client sends
 * `Idempotency-Key: <a random UUID>` with the request and the same key
 * with any retry of it. The kit stores the successful answer under the key,
 * in @voxsol/db's idempotency_keys table, inside the same transaction as
 * the write (UserCall.transaction), so after a COMMIT of unknown outcome a
 * retry either finds the answer (the write happened: it is sent again,
 * with `Idempotent-Replayed: true`) or finds nothing (it didn't: the write
 * runs). The same key with another body or route is `idempotency_key_reused`.
 * Refusals aren't stored: a retry is checked afresh. Keys are kept a day.
 */
export const IDEMPOTENCY_HEADER = 'idempotency-key';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The request's key, route and body hash, or null when the header is missing or no UUID. */
export function idempotencyLookup(
  request: Request,
  route: string,
  body: Uint8Array,
): IdempotencyLookup | null {
  const key = request.headers.get(IDEMPOTENCY_HEADER)?.trim().toLowerCase();
  if (key === undefined || !UUID.test(key)) return null;
  const requestHash = createHash('sha256').update(body).digest('hex');
  return { key, route, requestHash };
}

/** What the user's key already holds. */
export function checkKey(
  db: Queryable,
  userId: string,
  lookup: IdempotencyLookup,
): Promise<IdempotencyCheck> {
  return checkIdempotencyKey(db, userId, lookup);
}

/** The stored answer, sent again exactly, marked as a replay. */
export function replay(answer: { readonly status: number; readonly body: JsonObject }): Response {
  return jsonResponse(answer.body, answer.status, { 'Idempotent-Replayed': 'true' });
}

/** Stores a successful answer under the key, in the write's own transaction. */
export async function saveAnswer(
  tx: Queryable,
  userId: string,
  lookup: IdempotencyLookup,
  answer: { readonly status: number; readonly body: JsonBody },
): Promise<void> {
  await saveIdempotentAnswer(tx, userId, lookup, {
    status: answer.status,
    // @voxsol/db checks it is plain JSON; an answer that isn't is our bug.
    body: answer.body as JsonObject,
  });
}
