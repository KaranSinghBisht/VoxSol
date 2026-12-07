import type { Address } from '@solana/kit';

/**
 * What checkTransaction passed, kept where no caller can reach it. The object
 * it returns is frozen, but a Uint8Array can't be frozen, and an object is
 * only as safe as its deepest field: so confirmSignedTransaction reads only
 * this record, never the returned object.
 */
export interface IssuedRecord {
  readonly wallet: Address;
  /** The checked transaction in base64. A string can't be changed in place. */
  readonly wire: string;
  /** The wallet's signature slot, and whether it was empty when checked. */
  readonly walletSlot: number;
  readonly walletSlotWasEmpty: boolean;
}

const ISSUED = new WeakMap<object, IssuedRecord>();

/** Records a passed check against the exact object handed back to the caller. */
export function recordIssued(checked: object, record: IssuedRecord): void {
  ISSUED.set(checked, Object.freeze({ ...record }));
}

/** The record of a passed check, or undefined for any object checkTransaction didn't return. */
export function issuedRecord(checked: object): IssuedRecord | undefined {
  return ISSUED.get(checked);
}

/**
 * Freezes a value and everything it holds. Typed arrays can't be frozen and
 * are left as they are: nothing reads them back for a decision.
 */
export function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  for (const field of Object.values(value)) deepFreeze(field);
  return Object.freeze(value);
}
