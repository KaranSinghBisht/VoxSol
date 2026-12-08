/**
 * The consent page's handle on a pending request: `vxs_rq_` and 43
 * base64url characters, which /oauth/authorize puts in the URL fragment
 * (`#request=`) so no server or log ever sees it. The page takes it from
 * the fragment once, keeps it in this tab's session storage so a sign-in
 * that leaves the page and comes back still finds it, and takes it out of
 * the address bar so it isn't copied or shared by accident.
 */
const HANDLE = /^vxs_rq_[A-Za-z0-9_-]{43}$/;
const KEY = 'voxsol.connect.request';

/** The handle in a fragment such as `#request=vxs_rq_...`, or null for anything else. */
export function handleFromFragment(hash: string): string | null {
  const value = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash).get('request');
  return value !== null && HANDLE.test(value) ? value : null;
}

/** Where the handle waits while the user signs in. */
export interface HandleMemory {
  readonly read: () => string | null;
  readonly write: (handle: string) => void;
  readonly clear: () => void;
}

/** This tab's session storage; a page that can't reach it remembers nothing. */
export function sessionHandleMemory(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  const memory: HandleMemory = {
    read: () => {
      const value = storage.getItem(KEY);
      return value !== null && HANDLE.test(value) ? value : null;
    },
    write: (handle) => {
      storage.setItem(KEY, handle);
    },
    clear: () => {
      storage.removeItem(KEY);
    },
  };
  return memory;
}

/**
 * The request this page is about: the fragment's, which replaces any
 * remembered one, or the one remembered from before a sign-in.
 */
export function takeHandle(hash: string, memory: HandleMemory): string | null {
  const fresh = handleFromFragment(hash);
  if (fresh !== null) {
    memory.write(fresh);
    return fresh;
  }
  return memory.read();
}
