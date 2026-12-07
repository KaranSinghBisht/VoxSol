import 'server-only';
import { getDb } from '@/server/db';
import { loadSanctionsList, type ListLoad } from '../sanctions-list';
import { postgresSanctionsStore } from './postgres-store';

/**
 * How long one server instance reuses the list it read. The list changes at
 * most a few times a day (a daily refresh and a retry every 6 hours), and
 * reading it on every screening would fetch up to 100,000 addresses each
 * time. A minute bounds how long an address OFAC has just listed can still
 * be cleared by an instance holding the older list: one minute after the
 * refresh stores it. Staleness is still judged on every screening, from the
 * list's own fetch time (screen.ts), so caching can't stretch the 72 hours.
 */
export const LIST_CACHE_MS = 60_000;

export interface ListCacheDeps {
  readonly load: () => Promise<ListLoad>;
  /** The clock, in milliseconds. Tests move it. */
  readonly now: () => number;
  readonly ttlMs?: number;
}

/**
 * A loader that keeps a good list for `ttlMs` and shares one read between
 * the screenings that ask at the same moment. A failure (no list, a
 * damaged row, an unreachable database) is never kept: the next screening
 * asks again, and meanwhile each answers "cannot say".
 */
export function createListCache(deps: ListCacheDeps): () => Promise<ListLoad> {
  const ttl = deps.ttlMs ?? LIST_CACHE_MS;
  let kept: { readonly load: ListLoad; readonly at: number } | null = null;
  let pending: Promise<ListLoad> | null = null;
  return () => {
    const now = deps.now();
    // A clock that stepped back can't say how old the copy is, so it reads again.
    if (kept !== null && now >= kept.at && now - kept.at < ttl) return Promise.resolve(kept.load);
    pending ??= deps
      .load()
      .catch((): ListLoad => ({ ok: false, reason: 'list_unavailable' }))
      .then((load) => {
        kept = load.ok ? { load, at: now } : null;
        return load;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
}

/** The list from the app's database, or "cannot say" when there is none to read. */
async function loadFromDatabase(): Promise<ListLoad> {
  const access = getDb();
  if (!access.ok) return { ok: false, reason: 'list_unavailable' };
  return loadSanctionsList(postgresSanctionsStore(access.db));
}

/**
 * The sanctions list for request-time screening (screen.ts's
 * screenAddresses), cached per server instance for a minute. Without a
 * configured database it is "list_unavailable", so screening refuses.
 */
export const loadScreeningList: () => Promise<ListLoad> = createListCache({
  load: loadFromDatabase,
  now: Date.now,
});
