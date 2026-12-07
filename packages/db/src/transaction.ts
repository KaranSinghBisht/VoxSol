import type { Queryable, Tx } from './client.ts';
import { DbError, toDbError } from './errors.ts';

/**
 * Runs `work` in a transaction: a new one on a pool, or a savepoint inside
 * the caller's own transaction, so a function that needs atomicity still
 * composes with others in one outer transaction.
 */
export async function inTransaction<T>(db: Queryable, work: (tx: Tx) => Promise<T>): Promise<T> {
  if ('savepoint' in db) return db.savepoint<T>(work);
  return db.begin<T>(work);
}

/** What a failure outside `work` (BEGIN, COMMIT, ROLLBACK, the connection) becomes. */
function outsideWork(error: unknown): DbError {
  const mapped = toDbError(error);
  if (mapped.code === 'timeout' || mapped.code === 'unavailable') return mapped;
  return new DbError('unavailable', mapped.sqlState);
}

/**
 * A transaction for a route: whatever `work` throws comes out exactly as it
 * was thrown (a DbError from this package, or the caller's own error that
 * asks for a rollback), and any failure outside it (taking a connection,
 * BEGIN, COMMIT) comes out as a DbError `unavailable` or `timeout`, never a
 * driver error. A failed COMMIT leaves the outcome unknown to the caller:
 * a write that must not happen twice uses an idempotency key
 * (src/idempotency/idempotency.ts) in the same transaction.
 */
export async function transaction<T>(db: Queryable, work: (tx: Tx) => Promise<T>): Promise<T> {
  const thrown: { error?: unknown } = {};
  try {
    return await inTransaction(db, async (tx) => {
      try {
        return await work(tx);
      } catch (error) {
        thrown.error = error;
        throw error;
      }
    });
  } catch (error) {
    if ('error' in thrown && thrown.error === error) throw error;
    throw outsideWork(error);
  }
}
