import { containsAddressLike } from '@voxsol/intents';
import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow, StorableText } from '../schemas.ts';

/** How long app logs are kept. The plan's rule, and the database function's. */
export const APP_LOG_RETENTION_DAYS = 180;

/** The most fields one line may carry. */
export const MAX_APP_LOG_FIELDS = 32;

/** The most bytes they may take as the table counts them: its own check (migration 0007). */
export const MAX_APP_LOG_BYTES = 4096;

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
    .refine((fields) => Object.keys(fields).length <= MAX_APP_LOG_FIELDS)
    .default({}),
});

export type NewAppLog = z.input<typeof NewAppLog>;

/** Writes one structured log line, timed by the database. Not tied to a user, and must never name one. */
export async function writeAppLog(db: Queryable, line: NewAppLog): Promise<void> {
  const input = parseInput(NewAppLog, line);
  await guard(async () => {
    await db`
      insert into voxsol.app_logs (level, event, fields)
      values (${input.level}, ${input.event}, ${db.json(input.fields)})
    `;
  });
}

/** The most lines one writeAppLogs call takes. */
export const MAX_APP_LOG_BATCH = 100;

/**
 * Writes several log lines in one statement, so a burst costs one round
 * trip and one pooled connection. Every line is checked as writeAppLog
 * checks it; one bad line refuses the whole batch (invalid_input).
 */
export async function writeAppLogs(db: Queryable, lines: readonly NewAppLog[]): Promise<void> {
  const inputs = parseInput(z.array(NewAppLog).max(MAX_APP_LOG_BATCH), lines);
  if (inputs.length === 0) return;
  const levels = inputs.map((line) => line.level);
  const events = inputs.map((line) => line.event);
  const fields = inputs.map((line) => JSON.stringify(line.fields));
  await guard(async () => {
    await db`
      insert into voxsol.app_logs (level, event, fields)
      select level, event, fields::jsonb
      from unnest(${levels}::text[], ${events}::text[], ${fields}::text[]) as t(level, event, fields)
    `;
  });
}

/**
 * Deletes app logs older than 180 days by the database's clock and returns
 * how many. Meant for a daily job; the README shows how to schedule it in
 * Postgres itself.
 */
export async function pruneAppLogs(db: Queryable): Promise<number> {
  return guard(async () => {
    const rows = await db`select voxsol.prune_app_logs() as pruned`;
    return Number(parseRow(z.object({ pruned: z.string() }), rows[0]).pruned);
  });
}
