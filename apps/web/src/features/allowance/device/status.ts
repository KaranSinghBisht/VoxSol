import type { TransactionPartialSigner } from '@solana/kit';

/**
 * Why the device key is not usable here. The codes map to user-facing states
 * in later slices; nothing in this slice renders them.
 */
export type DeviceKeyProblem =
  | 'unsupported'
  | 'storage_unavailable'
  | 'extractable'
  | 'mismatched_pair'
  | 'absent'
  | 'invalid_user_id'
  | 'invalid_record';

/** Whether the browser has promised to keep the key, or may clear it. */
export type DeviceKeyPersistence = 'none' | 'may_be_cleared';

/**
 * The signer handed to later slices: an address and `signTransactions`, and
 * nothing else. No key pair and no `signMessages`. The signer has no way to
 * reach the CryptoKey. The store's `get` still returns that key pair to other
 * code on this origin.
 */
export type DeviceKeySigner = TransactionPartialSigner;

/** A usable device key signer, or the problem that stopped one being made. */
export type DeviceSignerResult =
  | {
      readonly ok: true;
      readonly signer: DeviceKeySigner;
      readonly persistence: DeviceKeyPersistence;
    }
  | { readonly ok: false; readonly problem: DeviceKeyProblem };

/** What a delete answers: it reports whether it actually deleted, and never throws. */
export type DeviceKeyDeleteResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly problem: 'invalid_user_id' | 'storage_unavailable' };
