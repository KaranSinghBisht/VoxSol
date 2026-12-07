import { getBase64Decoder, getBase64Encoder, type Address } from '@solana/kit';
import {
  buildSignedMessage,
  verifySignedMessage,
  type SignedMessage,
} from '@voxsol/solana/message';
import { confirmSignedTransaction, type CheckedTransaction } from '@voxsol/solana/verify';
import { signingFailureOf, type SigningFailure } from './signing-failure';

/** The session's embedded wallet, as Privy offers it to sign with. */
export interface WalletSigner {
  /** Its address, from the Privy session in this browser, never from a server. */
  readonly wallet: Address;
  /** Privy's MFA prompt: resolves once a passkey or code is verified. */
  readonly promptMfa: () => Promise<void>;
  /** Signs exactly these bytes, with Privy's own screen hidden. */
  readonly signMessage: (bytes: Uint8Array) => Promise<Uint8Array>;
  /** Signs this transaction, with Privy's own screen hidden, and returns the whole of it. */
  readonly signTransaction: (bytes: Uint8Array) => Promise<Uint8Array>;
}

export interface SigningDeps {
  /** Null while there is no embedded wallet to sign with. */
  readonly signer: WalletSigner | null;
  /** canVerifySignatures() at start-up: nothing is signed that couldn't be verified. */
  readonly supported: boolean;
  /** A monotonic clock in milliseconds, such as performance.now. */
  readonly now: () => number;
}

/** How long each step took: Privy's MFA prompt, then the signature itself. */
export interface SigningTiming {
  readonly mfaMs: number;
  readonly signMs: number;
}

export type Signed<T> =
  | { readonly ok: true; readonly value: T; readonly timing: SigningTiming }
  | { readonly ok: false; readonly failure: SigningFailure };

function fail<T>(failure: SigningFailure): Signed<T> {
  return { ok: false, failure };
}

/**
 * Privy's MFA prompt, then the signature, each timed. The prompt is the
 * first thing that waits, so a tap that starts signing also starts Privy's
 * passkey screen (see use-signer.ts). Every rejection becomes a fixed failure.
 */
async function promptThenSign(
  deps: SigningDeps & { readonly signer: WalletSigner },
  sign: () => Promise<Uint8Array>,
): Promise<Signed<Uint8Array>> {
  const started = deps.now();
  try {
    await deps.signer.promptMfa();
  } catch (error) {
    return fail(signingFailureOf(error));
  }
  const verified = deps.now();
  try {
    const value = await sign();
    return {
      ok: true,
      value,
      timing: { mfaMs: verified - started, signMs: deps.now() - verified },
    };
  } catch (error) {
    return fail(signingFailureOf(error));
  }
}

export interface MessageSignature {
  /** The exact bytes signed: `message` in its off-chain envelope. */
  readonly bytes: Uint8Array;
  readonly signature: Uint8Array;
}

/**
 * Signs one of VoxSol's own messages for the session's wallet, and nothing
 * else: a message for another wallet, or one that won't build, is refused
 * before the wallet is asked. What comes back must be the wallet's valid
 * signature over exactly those bytes.
 */
export async function signMessageSteps(
  deps: SigningDeps,
  message: SignedMessage,
): Promise<Signed<MessageSignature>> {
  if (!deps.supported) return fail('not_supported');
  const { signer } = deps;
  if (signer === null) return fail('wallet_unavailable');
  const built = buildSignedMessage(message);
  if (!built.ok || message.wallet !== signer.wallet) return fail('not_checked');
  const bytes = built.value;
  const signed = await promptThenSign({ ...deps, signer }, () => signer.signMessage(bytes));
  if (!signed.ok) return signed;
  const expected = { kind: message.kind, wallet: signer.wallet };
  const verified = await verifySignedMessage(bytes, signed.value, expected);
  if (!verified.ok) return fail('changed_after_signing');
  return { ok: true, value: { bytes, signature: signed.value }, timing: signed.timing };
}

/**
 * Whether `checked` is an object checkTransaction passed, for this wallet,
 * with the wallet's signature slot still empty. confirmSignedTransaction on
 * the unsigned bytes answers exactly that: `signature_missing` for a passed
 * check, `transaction_not_checked` for anything else. It reads no key and
 * calls no network, so it runs before the wallet is asked.
 */
async function isUnsignedCheck(checked: CheckedTransaction, wallet: Address): Promise<boolean> {
  if (checked.wallet !== wallet) return false;
  const before = await confirmSignedTransaction(checked, checked.transaction.wire);
  return !before.ok && before.reason === 'signature_missing';
}

/**
 * Signs a transaction the browser check passed, and only such a one. Privy
 * returns the whole transaction (its servers sign TEE wallets), so before it
 * is used confirmSignedTransaction must find the same message, only the
 * wallet's slot changed, and the wallet's valid signature in it. Returns the
 * signed transaction as base64 wire bytes.
 */
export async function signTransactionSteps(
  deps: SigningDeps,
  checked: CheckedTransaction,
): Promise<Signed<string>> {
  if (!deps.supported) return fail('not_supported');
  const { signer } = deps;
  if (signer === null) return fail('wallet_unavailable');
  if (!(await isUnsignedCheck(checked, signer.wallet))) return fail('not_checked');
  const unsigned = Uint8Array.from(getBase64Encoder().encode(checked.transaction.wire));
  const signed = await promptThenSign({ ...deps, signer }, () => signer.signTransaction(unsigned));
  if (!signed.ok) return signed;
  const signedWire = getBase64Decoder().decode(signed.value);
  const confirmed = await confirmSignedTransaction(checked, signedWire);
  if (!confirmed.ok) return fail('changed_after_signing');
  return { ok: true, value: signedWire, timing: signed.timing };
}
