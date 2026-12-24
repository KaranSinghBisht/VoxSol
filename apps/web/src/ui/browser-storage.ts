/**
 * This browser's storage, or null where there is none to use: reading it
 * throws where site data is blocked, and some in-app browsers give null.
 * A write can still fail later, when it is full.
 */
export function browserStorage(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    const storage = window[kind];
    // A trial read: it throws here if the storage is missing or refuses.
    storage.getItem('voxsol');
    return storage;
  } catch {
    return null;
  }
}
