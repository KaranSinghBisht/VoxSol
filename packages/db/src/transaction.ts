import type { Queryable, Tx } from './client.ts';

/**
 * Runs `work` in a transaction: a new one on a pool, or a savepoint inside
 * the caller's own transaction, so a function that needs atomicity still
 * composes with others in one outer transaction.
 */
export async function inTransaction<T>(db: Queryable, work: (tx: Tx) => Promise<T>): Promise<T> {
  if ('savepoint' in db) return db.savepoint<T>(work);
  return db.begin<T>(work);
}
