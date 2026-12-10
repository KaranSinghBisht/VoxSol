import type { DeviceKeyPersistence } from './status';

/** What asks the browser to keep the allowance data. Injected so tests can fake it. */
export interface Persistence {
  persist(): Promise<boolean>;
  persisted(): Promise<boolean>;
}

/** The real `navigator.storage` requests, behind the testable interface. */
export const browserPersistence: Persistence = {
  persist: () => navigator.storage.persist(),
  persisted: () => navigator.storage.persisted(),
};

/**
 * `false` is a warning, never a refusal: the key still works, but the browser
 * may clear it when it needs the space. Only a failed store round trip refuses.
 */
export function persistenceWarning(persisted: boolean): DeviceKeyPersistence {
  return persisted ? 'none' : 'may_be_cleared';
}
