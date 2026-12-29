import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { AnswerJsonObjectSchema, type JsonObject } from '../json.ts';
import { parseInput, parseRow, UserId } from '../schemas.ts';

/** A key the client chose: a UUID, lower case. */
const IdempotencyKey = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

const RouteName = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/);

const Hash = z.string().regex(/^[0-9a-f]{64}$/);

const Lookup = z.strictObject({ key: IdempotencyKey, route: RouteName, requestHash: Hash });

/** Which write a key names: the key, the route, and SHA-256 of the request body. */
export type IdempotencyLookup = z.input<typeof Lookup>;

const Answer = z.strictObject({
  status: z.int().min(200).max(299),
  body: AnswerJsonObjectSchema,
});

/** The answer a write gave: its status and JSON body. */
export interface IdempotentAnswer {
  readonly status: number;
  readonly body: JsonObject;
}

/**
 * - none: no write under this key yet: go ahead
 * - answered: the write under this key already succeeded: send this again
 * - mismatch: the key was used for another route or another body: refuse
 */
export type IdempotencyCheck =
  | { readonly kind: 'none' }
  | { readonly kind: 'answered'; readonly answer: IdempotentAnswer }
  | { readonly kind: 'mismatch' };

const StoredRow = z.object({
  route: z.string(),
  request_hash: z.string(),
  status: z.number(),
  body: AnswerJsonObjectSchema,
});

/** What the user's key holds, if anything. Kept a day (prune_idempotency_keys). */
export async function checkIdempotencyKey(
  db: Queryable,
  userId: string,
  lookup: IdempotencyLookup,
): Promise<IdempotencyCheck> {
  const id = parseInput(UserId, userId);
  const input = parseInput(Lookup, lookup);
  return guard(async () => {
    const rows = await db`
      select route, request_hash, status, body from voxsol.idempotency_keys
      where user_id = ${id} and key = ${input.key}
    `;
    if (rows[0] === undefined) return { kind: 'none' };
    const row = parseRow(StoredRow, rows[0]);
    if (row.route !== input.route || row.request_hash !== input.requestHash) {
      return { kind: 'mismatch' };
    }
    return { kind: 'answered', answer: { status: row.status, body: row.body } };
  });
}

/**
 * Stores a write's answer under its key. Call it inside the transaction of
 * the write itself, so both commit or neither does. Of two requests racing
 * with one key, the second fails with idempotency_key_taken and its whole
 * transaction rolls back; it can then read the first one's answer.
 */
export async function saveIdempotentAnswer(
  db: Queryable,
  userId: string,
  lookup: IdempotencyLookup,
  answer: IdempotentAnswer,
): Promise<void> {
  const id = parseInput(UserId, userId);
  const input = parseInput(Lookup, lookup);
  const stored = parseInput(Answer, answer);
  await guard(async () => {
    await db`
      insert into voxsol.idempotency_keys (user_id, key, route, request_hash, status, body)
      values (
        ${id}, ${input.key}, ${input.route}, ${input.requestHash}, ${stored.status},
        ${db.json(stored.body)}
      )
    `;
  });
}

/** Deletes keys older than a day; returns how many. For the daily housekeeping job. */
export async function pruneIdempotencyKeys(db: Queryable): Promise<number> {
  return guard(async () => {
    const rows = await db`select voxsol.prune_idempotency_keys() as pruned`;
    return Number(parseRow(z.object({ pruned: z.string() }), rows[0]).pruned);
  });
}
