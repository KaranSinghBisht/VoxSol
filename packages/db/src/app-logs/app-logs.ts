import { containsAddressLike } from '@voxsol/intents';
import { z } from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { Moment, parseInput, parseRow, StorableText } from '../schemas.ts';

/** How long app logs are kept. The plan's rule, and the database function's. */
export const APP_LOG_RETENTION_DAYS = 180;

/** Looks like a JSON Web Token: a session token must never reach a log. */
const JWT_LIKE = /eyJ[A-Za-z0-9_-]{8,}/;

/**
 * A field value: a short fixed word or number, as in the server log. Text
 * that holds an address, a signature or a key (32 or more base58
 * characters) or a token is refused, so a careless caller can't log one.
 */
const FieldValue = z.union([
  StorableText.max(200).refine((text) => !containsAddressLike(text) && !JWT_LIKE.test(text)),
  z.number().refine(Number.isFinite),
  z.boolean(),
  z.null(),
]);

const NewAppLog = z.strictObject({
  level: z.enum(['info', 'warn', 'error']),
  /** Like the server log's event names: "portfolio.budget_store_unavailable". */
  event: z
    .string()
    .max(64)
    .regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/),
  fields: z
    .record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/), FieldValue)
    .refine((fields) => Object.keys(fields).length <= 16)
    .default({}),
});

export type NewAppLog = z.input<typeof NewAppLog>;

/** Writes one structured log line. Not tied to a user, and must never name one. */
export async function writeAppLog(db: Queryable, line: NewAppLog, now: Date): Promise<void> {
  const input = parseInput(NewAppLog, line);
  const at = parseInput(Moment, now);
  await guard(async () => {
    await db`
      insert into voxsol.app_logs (logged_at, level, event, fields)
      values (${at}, ${input.level}, ${input.event}, ${db.json(input.fields)})
    `;
  });
}

/**
 * Deletes app logs older than 180 days before `now` and returns how many.
 * The database never deletes past its own clock, whatever `now` says.
 * Meant for a daily job; the README shows how to schedule it in Postgres.
 */
export async function pruneAppLogs(db: Queryable, now: Date): Promise<number> {
  const at = parseInput(Moment, now);
  return guard(async () => {
    const rows = await db`select voxsol.prune_app_logs(${at}) as pruned`;
    return Number(parseRow(z.object({ pruned: z.string() }), rows[0]).pruned);
  });
}
