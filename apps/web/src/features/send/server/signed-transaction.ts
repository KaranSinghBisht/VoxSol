import 'server-only';
import {
  getBase58Decoder,
  getBase64Encoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  verifySignature,
  type Address,
} from '@solana/kit';
import { decodeTransaction } from '@voxsol/solana/decode';
import { messageHashOf } from './issue';

/** A signed send as posted, read and verified. */
export interface SignedSend {
  readonly wire: string;
  /** The wallet's signature in base58: the transaction's ID on chain. */
  readonly signature: string;
  /** SHA-256 of the message bytes, to find among the issued transactions. */
  readonly messageHash: string;
}

export type SignedRead =
  | { readonly ok: true; readonly value: SignedSend }
  | { readonly ok: false; readonly error: 'transaction_mismatch' | 'signature_invalid' };

const MISMATCH: SignedRead = { ok: false, error: 'transaction_mismatch' };
const INVALID: SignedRead = { ok: false, error: 'signature_invalid' };

async function signatureIsValid(
  wallet: Address,
  signature: Parameters<typeof verifySignature>[1],
  message: Uint8Array,
): Promise<boolean> {
  try {
    return await verifySignature(await getPublicKeyFromAddress(wallet), signature, message);
  } catch {
    // WebCrypto refusing the key or the signature: not a valid signature.
    return false;
  }
}

/**
 * Reads a signed send: a canonical transaction (decodeTransaction refuses
 * anything else) whose only signer and fee payer is the user's wallet, and
 * whose one signature is the wallet's valid Ed25519 signature over the
 * exact message bytes. Whether it is a transaction this server issued for
 * the proposal is the caller's question, by `messageHash`.
 */
export async function readSignedTransaction(wire: string, wallet: Address): Promise<SignedRead> {
  const decoded = await decodeTransaction(wire, () => Promise.resolve({}));
  if (!decoded.ok) return MISMATCH;
  const { signers, feePayer, messageBytes } = decoded.value;
  if (signers.length !== 1 || feePayer !== wallet) return MISMATCH;
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const signature = transaction.signatures[wallet];
  if (!signature) return INVALID;
  if (!(await signatureIsValid(wallet, signature, messageBytes))) return INVALID;
  return {
    ok: true,
    value: {
      wire,
      signature: getBase58Decoder().decode(signature),
      messageHash: await messageHashOf(messageBytes),
    },
  };
}
