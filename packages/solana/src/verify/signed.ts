import { getPublicKeyFromAddress, signatureBytes, verifySignature } from '@solana/kit';
import { parseWireTransaction } from '../decode/wire';
import { passes, refuse, type Checked } from '../refusal';
import { wasIssuedByCheck, type CheckedTransaction } from './check-transaction';

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function isEmpty(signature: Uint8Array): boolean {
  return signature.every((byte) => byte === 0);
}

/** The wallet's Ed25519 signature over the exact message bytes, checked with WebCrypto. */
async function signatureIsValid(
  checked: CheckedTransaction,
  signature: Uint8Array,
): Promise<boolean> {
  try {
    const key = await getPublicKeyFromAddress(checked.wallet);
    return await verifySignature(key, signatureBytes(signature), checked.transaction.messageBytes);
  } catch {
    // An address that is not a valid public key, or WebCrypto refusing: not a valid signature.
    return false;
  }
}

/**
 * For the app to call after signing, before sending. `checked` must be what
 * checkTransaction returned (anything else is `transaction_not_checked`), and
 * `signedWire` what came back from the signer: Privy's embedded wallet signs
 * through Privy's API and returns the whole transaction.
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
  if (!wasIssuedByCheck(checked)) return refuse('transaction_not_checked');
  const before = parseWireTransaction(checked.transaction.wire);
  const after = parseWireTransaction(signedWire);
  if (!before.ok) return before;
  if (!after.ok || !sameBytes(before.value.messageBytes, after.value.messageBytes)) {
    return refuse('signed_message_changed');
  }
  const slot = checked.transaction.signers.findIndex((each) => each.address === checked.wallet);
  if (slot < 0 || checked.transaction.signers[slot]?.signed !== false) {
    return refuse('unexpected_signature');
  }
  for (const [index, signature] of after.value.signatures.entries()) {
    if (
      index !== slot &&
      !sameBytes(before.value.signatures[index] ?? new Uint8Array(), signature)
    ) {
      return refuse('unexpected_signature');
    }
  }
  const signature = after.value.signatures[slot] ?? new Uint8Array(64);
  if (isEmpty(signature)) return refuse('signature_missing');
  return (await signatureIsValid(checked, signature)) ? passes(null) : refuse('signature_invalid');
}
