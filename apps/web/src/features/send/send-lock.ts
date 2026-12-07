/**
 * Runs `work` holding the lock `name` across this browser's tabs, and
 * resolves once `work` has.
 */
export type SendLock = (name: string, work: () => Promise<void>) => Promise<void>;

/** The part of the Web Locks API the send uses: an exclusive lock by name. */
export interface LockRequester {
  request(name: string, callback: () => Promise<void>): Promise<void>;
}

/** The page's Web Locks API, or undefined where the browser (or the server's render) has none. */
function webLocks(): LockRequester | undefined {
  // The DOM types promise both; an older browser, or no browser at all, has neither.
  const page = globalThis as { readonly navigator?: Partial<Navigator> };
  return page.navigator?.locks;
}

/** No lock at all: `work` runs at once, as the send did before the lock. */
export const RUN_AT_ONCE: SendLock = (_name, work) => work();

/**
 * The Web Locks API (navigator.locks.request, exclusive by default), so two
 * tabs that signed the same proposal take turns: the second checks for the
 * first's signature only once the first has remembered it and posted.
 * Where the browser lacks the API (older browsers, some embedded views),
 * the send runs at once, as before: each tab still checks local storage for
 * the other's signature first, but two tabs signing in the same moment
 * could both post. An honest server's claim still sends only one.
 */
export function browserSendLock(locks: LockRequester | undefined = webLocks()): SendLock {
  if (locks === undefined) return RUN_AT_ONCE;
  return async (name, work) => {
    const run = { started: false };
    const held = () => {
      run.started = true;
      return work();
    };
    try {
      await locks.request(name, held);
    } catch (error) {
      // The work's own failure is the caller's; a refused request (a
      // SecurityError, say) must not leave a signed send unposted: it runs
      // without the lock, as where the API is missing.
      if (run.started) throw error;
      await work();
    }
  };
}
