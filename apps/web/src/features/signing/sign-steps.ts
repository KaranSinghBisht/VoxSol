import { getBase64Decoder, getBase64Encoder, type Address } from '@solana/kit';
import {
  buildSignedMessage,
  verifySignedMessage,
  type SignedMessage,
} from '@voxsol/solana/message';
import { confirmSignedTransaction, type CheckedTransaction } from '@voxsol/solana/verify';
import { fail, promptThenSign, STEP_DEADLINE_MS, type Signed } from './prompt-then-sign';

export { STEP_DEADLINE_MS, type Signed, type SigningTiming } from './prompt-then-sign';

/** The session's embedded wallet, as Privy offers it to sign with. */
export interface WalletSigner {
  /** Its address, from the Privy session in this browser, never from a server. */
  readonly wallet: Address;
  /**
   * Whether the user has a passkey or an authenticator app enrolled for
   * MFA. Privy 3.52.1's promptMfa returns at once without one, and with
   * Privy's sheet hidden the signature would then come back without any
   * prompt, so nothing is signed until one is enrolled.
   */
  readonly mfaEnrolled: boolean;
  /** Privy's MFA prompt: resolves once a passkey or code is verified. */
  readonly promptMfa: () => Promise<void>;
  /** Closes Privy's MFA prompt, for a prompt that ran out of time. */
  readonly cancelMfa: () => void;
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
  /** How long each step may take; STEP_DEADLINE_MS unless a test says otherwise. */
  readonly deadlineMs?: number;
}

/** The signer, or the failure that stops signing before the wallet is asked anything. */
function signerOf(deps: SigningDeps): WalletSigner | Signed<never> {
  if (!deps.supported) return fail('not_supported');
  if (deps.signer === null) return fail('wallet_unavailable');
  if (!deps.signer.mfaEnrolled) return fail('mfa_not_enrolled');
  return deps.signer;
}

function stepsFor(deps: SigningDeps, signer: WalletSigner, sign: () => Promise<Uint8Array>) {
  return {
    promptMfa: signer.promptMfa,
    cancelMfa: signer.cancelMfa,
    sign,
    now: deps.now,
    deadlineMs: deps.deadlineMs ?? STEP_DEADLINE_MS,
  };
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
  const signer = signerOf(deps);
  if ('ok' in signer) return signer;
  const built = buildSignedMessage(message);
  if (!built.ok || message.wallet !== signer.wallet) return fail('not_checked');
  const bytes = built.value;
  const signed = await promptThenSign(stepsFor(deps, signer, () => signer.signMessage(bytes)));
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
  const signer = signerOf(deps);
  if ('ok' in signer) return signer;
  if (!(await isUnsignedCheck(checked, signer.wallet))) return fail('not_checked');
  const unsigned = Uint8Array.from(getBase64Encoder().encode(checked.transaction.wire));
  const sign = () => signer.signTransaction(unsigned);
  const signed = await promptThenSign(stepsFor(deps, signer, sign));
  if (!signed.ok) return signed;
  const signedWire = getBase64Decoder().decode(signed.value);
  const confirmed = await confirmSignedTransaction(checked, signedWire);
  if (!confirmed.ok) return fail('changed_after_signing');
  return { ok: true, value: signedWire, timing: signed.timing };
}
