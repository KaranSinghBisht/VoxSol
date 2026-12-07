/**
 * Where the signed-in view keeps one wallet's send controller, above the
 * section switch, so a send that is signing, submitting or confirming goes
 * on while the user looks at Home or Contacts, and its "final" still
 * refreshes the balances. This file imports nothing: the signed-in view
 * holds the slot, and the controller itself loads with the Send section.
 */
export interface Disposable {
  readonly dispose: () => void;
}

export interface SendSlot<T extends Disposable> {
  /** The wallet this slot belongs to, or null signed out: a controller never outlives it. */
  readonly owner: string | null;
  /** The controller kept here, or a new one from `make`, kept from now on. */
  readonly obtain: (make: () => T) => T;
  /** Disposes what is kept and forgets it: the wallet changed, or the view is gone. */
  readonly empty: () => void;
}

export function createSendSlot<T extends Disposable>(owner: string | null): SendSlot<T> {
  let kept: T | null = null;
  return {
    owner,
    obtain: (make) => {
      kept ??= make();
      return kept;
    },
    empty: () => {
      kept?.dispose();
      kept = null;
    },
  };
}
