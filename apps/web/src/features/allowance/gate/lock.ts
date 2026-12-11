/**
 * One allowance operation at a time for a user. `ifAvailable` does not queue:
 * the second tab is told the allowance is busy, instead of waiting its turn.
 * A missing LockManager, or a SecurityError, is `locks_unavailable`. An exit
 * does not call this. A later operation does, before it mints a permit.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/LockManager/request
 * (`ifAvailable`, checked 11 Dec 2026: the callback receives null when the
 * name is already held, and the request does not wait).
 */
export async function allowanceLock<T>(
  locks: LockManager | null | undefined,
  userId: string,
  body: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; code: 'busy' | 'locks_unavailable' }> {
  if (locks === null || locks === undefined) return { ok: false, code: 'locks_unavailable' };
  try {
    return await locks.request(
      `voxsol-allowance:${userId}`,
      { mode: 'exclusive', ifAvailable: true },
      async (lock) => {
        if (lock === null) return { ok: false as const, code: 'busy' as const };
        return { ok: true as const, value: await body() };
      },
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError') {
      return { ok: false, code: 'locks_unavailable' };
    }
    throw error;
  }
}
