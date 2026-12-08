import 'server-only';
import {
  getBase58Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  verifySignature,
  type Address,
} from '@solana/kit';
import { messageHashOf } from '@/features/send/server/issue';

/** A signed swap as posted, read and verified. */
export interface SignedSwap {
  readonly wire: string;
  /** The wallet's own signature, base58. The transaction's ID only when the wallet pays its fee. */
  readonly signature: string;
  readonly messageHash: string;
}

export type SignedSwapRead =
  | { readonly ok: true; readonly value: SignedSwap }
  | { readonly ok: false; readonly error: 'transaction_mismatch' | 'signature_invalid' };

const MISMATCH: SignedSwapRead = { ok: false, error: 'transaction_mismatch' };
const INVALID: SignedSwapRead = { ok: false, error: 'signature_invalid' };

/** The wire's message bytes and its required signers, or null when it doesn't decode. */
function read(wire: string) {
  try {
    const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
    const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
    const signers = message.staticAccounts.slice(0, message.header.numSignerAccounts);
    return { transaction, signers, messageBytes: Uint8Array.from(transaction.messageBytes) };
  } catch {
    return null;
  }
}

/**
 * Reads a signed swap: a transaction the wallet must sign (its required
 * signers are static keys, so lookup tables needn't be resolved), whose
 * wallet slot holds the wallet's valid Ed25519 signature over the exact
 * message bytes. Other signers (Jupiter's gas sponsor, a market maker) may
 * have signed already or sign at /execute. Whether it is one of the
 * transactions this server issued for the proposal is the caller's
 * question, by `messageHash`: only an exact message issued here passes.
 */
export async function readSignedSwap(wire: string, wallet: Address): Promise<SignedSwapRead> {
  const decoded = read(wire);
  if (decoded === null) return MISMATCH;
  const { transaction, signers, messageBytes } = decoded;
  if (!signers.includes(wallet)) return MISMATCH;
  const signature = transaction.signatures[wallet];
  if (!signature) return INVALID;
  try {
    const key = await getPublicKeyFromAddress(wallet);
    if (!(await verifySignature(key, signature, messageBytes))) return INVALID;
  } catch {
    // WebCrypto refusing the key or the signature: not a valid signature.
    return INVALID;
  }
  return {
    ok: true,
    value: {
      wire,
      signature: getBase58Decoder().decode(signature),
      messageHash: await messageHashOf(messageBytes),
    },
  };
}
