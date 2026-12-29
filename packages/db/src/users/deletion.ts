import * as z from 'zod';
import { appendAudit } from '../audit/audit-log.ts';
import type { Queryable, Tx } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow, PrivyUserId, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { cutOffAccount } from './deletion-cutoff.ts';

const DueRow = z.object({ due: z.date().nullable() });
const AskedRow = z.object({ deletion_requested: z.boolean() });
const COUNT = z.string().regex(/^\d+$/);
const ErasedRow = z.object({ erased: COUNT, failed: COUNT, overdue: COUNT });

/** One batch: how many were erased, how many failed, and how many are now more than 8 days past their ask. */
export interface ErasedBatch {
  readonly erased: number;
  readonly failed: number;
  readonly overdue: number;
}

/** The ask, the undo, and the daily job take this, so none can pass the others. */
async function lockDeletion(tx: Tx, userId: string): Promise<void> {
  await tx`select voxsol.lock_account_deletion(${userId}::uuid)`;
}

/** When this account will be erased, by the database clock. Null when it will not. */
async function dueAt(db: Queryable, userId: string): Promise<Date | null> {
  const rows = await db`
    select case when deletion_requested
      then deletion_requested_at + interval '7 days'
      else null end as due
    from voxsol.users where id = ${userId}::uuid
  `;
  return rows[0] === undefined ? null : parseRow(DueRow, rows[0]).due;
}

/** Whether this user has asked. Null when there is no such user. */
async function asked(db: Queryable, userId: string): Promise<boolean | null> {
  const rows = await db`
    select deletion_requested from voxsol.users where id = ${userId}::uuid
  `;
  return rows[0] === undefined ? null : parseRow(AskedRow, rows[0]).deletion_requested;
}

/**
 * Asks to delete this account. The database stamps the time from its own clock.
 * A second ask changes nothing and writes no second audit entry. Waiting
 * proposals, pending agent requests, and live connected apps end in the same
 * transaction. Returns when the account will be erased, or null if there is
 * no such user.
 */
export async function requestAccountDeletion(db: Queryable, userId: string): Promise<Date | null> {
  const id = parseInput(UserId, userId);
  return guard(() =>
    inTransaction(db, async (tx) => {
      await lockDeletion(tx, id);
      const already = await asked(tx, id);
      if (already === null) return null;
      if (!already) await recordAsk(tx, id);
      return dueAt(tx, id);
    }),
  );
}

/** The first ask: the fact, what it cuts off, and one audit entry. */
async function recordAsk(tx: Tx, userId: string): Promise<void> {
  await tx`update voxsol.users set deletion_requested = true where id = ${userId}::uuid`;
  await cutOffAccount(tx, userId);
  await appendAudit(tx, userId, {
    kind: 'deletion_requested',
    proposalId: null,
    data: { by: 'user' },
  });
}

/**
 * Undoes a deletion ask. One audit entry when an ask was there. Does not
 * restore proposals or connected apps the ask already ended. False when
 * there was nothing to undo, or no such user.
 */
export async function keepAccount(db: Queryable, userId: string): Promise<boolean> {
  const id = parseInput(UserId, userId);
  return guard(() =>
    inTransaction(db, async (tx) => {
      await lockDeletion(tx, id);
      if ((await asked(tx, id)) !== true) return false;
      await tx`update voxsol.users set deletion_requested = false where id = ${id}::uuid`;
      await appendAudit(tx, id, {
        kind: 'deletion_kept',
        proposalId: null,
        data: { by: 'user' },
      });
      return true;
    }),
  );
}

/** When this account will be erased. Null when it will not, or there is no such user. */
export async function readDeletionDue(db: Queryable, userId: string): Promise<Date | null> {
  const id = parseInput(UserId, userId);
  return guard(() => dueAt(db, id));
}

/**
 * The same instant as readDeletionDue, found by the Privy id GET /api/me
 * already knows. The addition of seven days happens in SQL, on the database clock.
 */
export async function readDeletionDueByPrivy(
  db: Queryable,
  privyUserId: string,
): Promise<Date | null> {
  const privy = parseInput(PrivyUserId, privyUserId);
  return guard(async () => {
    const rows = await db`
      select case when deletion_requested
        then deletion_requested_at + interval '7 days'
        else null end as due
      from voxsol.users where privy_user_id = ${privy}
    `;
    return rows[0] === undefined ? null : parseRow(DueRow, rows[0]).due;
  });
}

/**
 * Erases users who asked at least seven days ago, by the database clock, at
 * most `most` of them (1 to 100). The app can call this. It cannot call
 * erase_user, and it cannot make this erase anyone sooner or anyone who did
 * not ask. A user whose erasure fails is counted, never named, and tried
 * again by the next call.
 */
export async function eraseDueUsers(db: Queryable, most: number): Promise<ErasedBatch> {
  const bound = parseInput(z.int().min(1).max(100), most);
  return guard(async () => {
    const rows = await db`
      select erased::text, failed::text, overdue::text from voxsol.erase_due_users(${bound})
    `;
    const row = parseRow(ErasedRow, rows[0]);
    return { erased: Number(row.erased), failed: Number(row.failed), overdue: Number(row.overdue) };
  });
}
