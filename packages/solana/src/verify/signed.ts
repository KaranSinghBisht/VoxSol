import {
  getPublicKeyFromAddress,
  signatureBytes,
  verifySignature,
  type Address,
} from '@solana/kit';
import { parseWireTransaction } from '../decode/wire';
import { passes, refuse, type Checked } from '../refusal';
import type { CheckedTransaction } from './check-transaction';
import { issuedRecord } from './issued';

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function isEmpty(signature: Uint8Array): boolean {
  return signature.every((byte) => byte === 0);
}

/** The wallet's Ed25519 signature over the exact message bytes, checked with WebCrypto. */
async function signatureIsValid(
  wallet: Address,
  messageBytes: Uint8Array,
  signature: Uint8Array,
): Promise<boolean> {
  try {
    const key = await getPublicKeyFromAddress(wallet);
    return await verifySignature(key, signatureBytes(signature), messageBytes);
  } catch {
    // An address that is not a valid public key, or WebCrypto refusing: not a valid signature.
    return false;
  }
}

/**
 * Whether `checked` is an object checkTransaction passed, for `wallet`, with
 * the wallet's signature slot empty when it was checked. Synchronous and
 * reads only the private record of the check, so a signer can call it in
 * the tap that approves, before the passkey prompt, with nothing awaited
 * between the tap and the prompt. It proves nothing about what comes back:
 * confirmSignedTransaction still checks that, after signing.
 */
export function isCheckedAndUnsigned(checked: CheckedTransaction, wallet: Address): boolean {
  const record = issuedRecord(checked);
  if (record === undefined) return false;
  return record.wallet === wallet && record.walletSlot >= 0 && record.walletSlotWasEmpty;
}

/**
 * For the app to call after signing, before sending. `checked` must be what
 * checkTransaction returned (anything else is `transaction_not_checked`), and
 * `signedWire` what came back from the signer: Privy's embedded wallet signs
 * through Privy's API and returns the whole transaction. Everything compared
 * comes from a private record of the check, never from `checked`'s fields.
 *
 * - `signed_message_changed`: the message bytes differ in any way, or the
 *   signed transaction doesn't decode.
 * - `unexpected_signature`: the wallet's slot was already filled in the
 *   checked transaction, or any other slot changed.
 * - `signature_missing`: the wallet's slot is still empty.
 * - `signature_invalid`: the wallet's slot doesn't hold the wallet's Ed25519
 *   signature over the exact message bytes.
 */
export async function confirmSignedTransaction(
  checked: CheckedTransaction,
  signedWire: string,
): Promise<Checked<null>> {
  const record = issuedRecord(checked);
  if (record === undefined) return refuse('transaction_not_checked');
  const before = parseWireTransaction(record.wire);
  const after = parseWireTransaction(signedWire);
  if (!before.ok) return before;
  if (!after.ok || !sameBytes(before.value.messageBytes, after.value.messageBytes)) {
    return refuse('signed_message_changed');
  }
  const slot = record.walletSlot;
  if (slot < 0 || !record.walletSlotWasEmpty) return refuse('unexpected_signature');
  for (const [index, signature] of after.value.signatures.entries()) {
    const was = before.value.signatures[index] ?? new Uint8Array();
    if (index !== slot && !sameBytes(was, signature)) return refuse('unexpected_signature');
  }
  const signature = after.value.signatures[slot] ?? new Uint8Array(64);
  if (isEmpty(signature)) return refuse('signature_missing');
  const valid = await signatureIsValid(record.wallet, before.value.messageBytes, signature);
  return valid ? passes(null) : refuse('signature_invalid');
}
