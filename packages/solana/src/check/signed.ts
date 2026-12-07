import type { Address } from '@solana/kit';
import { parseWireTransaction } from '../decode/wire';
import { passes, refuse, type Checked } from '../refusal';

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function isEmpty(signature: Uint8Array): boolean {
  return signature.every((byte) => byte === 0);
}

/**
 * For the app to call after signing, before sending: the transaction that
 * came back from the signer (Privy's embedded wallet signs through Privy's
 * API) must be the transaction that was checked, with only `signer`'s
 * signature slot filled in.
 *
 * - `signed_message_changed`: the message bytes differ in any way (another
 *   blockhash, fee payer, instruction or account), or the signed transaction
 *   doesn't decode.
 * - `signature_missing`: `signer`'s slot is still empty.
 * - `unexpected_signature`: any other slot differs from the checked
 *   transaction, or `signer` is not a required signer at all.
 *
 * It does not verify the signature itself: the network does that, and a bad
 * one only makes the transaction fail.
 */
export function confirmSignedTransaction(
  checkedWire: string,
  signedWire: string,
  signer: Address,
): Checked<null> {
  const checked = parseWireTransaction(checkedWire);
  const signed = parseWireTransaction(signedWire);
  if (!checked.ok) return checked;
  if (!signed.ok || !sameBytes(checked.value.messageBytes, signed.value.messageBytes)) {
    return refuse('signed_message_changed');
  }
  const signers = checked.value.message.staticAccounts.slice(0, checked.value.signatures.length);
  if (!signers.includes(signer)) return refuse('unexpected_signature');
  for (const [index, address] of signers.entries()) {
    const before = checked.value.signatures[index] ?? new Uint8Array();
    const after = signed.value.signatures[index] ?? new Uint8Array();
    if (address === signer) {
      if (isEmpty(after)) return refuse('signature_missing');
    } else if (!sameBytes(before, after)) {
      return refuse('unexpected_signature');
    }
  }
  return passes(null);
}
