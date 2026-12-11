import { getBase64Decoder, getBase64Encoder, type Address } from '@solana/kit';
import {
  buildSignedMessage,
  verifySignedMessage,
  type SignedMessage,
} from '@voxsol/solana/message';
import {
  confirmSignedTransaction,
  isCheckedAndUnsigned,
  type CheckedTransaction,
} from '@voxsol/solana/verify';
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
export function signerOf(deps: SigningDeps): WalletSigner | Signed<never> {
  if (!deps.supported) return fail('not_supported');
  if (deps.signer === null) return fail('wallet_unavailable');
  if (!deps.signer.mfaEnrolled) return fail('mfa_not_enrolled');
  return deps.signer;
}

/** The steps every signature shares: the prompt, the clock and the deadline. */
export function stepsFor(deps: SigningDeps, signer: WalletSigner) {
  return {
    promptMfa: signer.promptMfa,
    cancelMfa: signer.cancelMfa,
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
  const signed = await promptThenSign({
    ...stepsFor(deps, signer),
    bytes: () => Promise.resolve(bytes),
    sign: signer.signMessage,
  });
  if (!signed.ok) return signed;
  const expected = { kind: message.kind, wallet: signer.wallet };
  const verified = await verifySignedMessage(bytes, signed.value, expected);
  if (!verified.ok) return fail('changed_after_signing');
  return { ok: true, value: { bytes, signature: signed.value }, timing: signed.timing };
}

/**
 * Hands over the copy to sign, once the passkey has been given: the one on
 * the sheet, a fresh one the same check passed, or null to sign nothing
 * after all. A transaction lives about half a minute, and reading a sheet
 * and finding a finger can take longer.
 */
export type LatestCopy = () => Promise<CheckedTransaction | null>;

/**
 * Signs a transaction the browser check passed, and only such a one: the
 * one given, or the copy `latest` hands over after the passkey, checked the
 * same way. Privy returns the whole transaction (its servers sign TEE
 * wallets), so before it is used confirmSignedTransaction must find the
 * same message, only the wallet's slot changed, and the wallet's valid
 * signature in it. Returns the signed transaction as base64 wire bytes.
 */
export async function signTransactionSteps(
  deps: SigningDeps,
  checked: CheckedTransaction,
  latest: LatestCopy,
): Promise<Signed<string>> {
  const signer = signerOf(deps);
  if ('ok' in signer) return signer;
  // Synchronous, so nothing is awaited between the tap and the MFA prompt.
  if (!isCheckedAndUnsigned(checked, signer.wallet)) return fail('not_checked');
  const copy = { signed: checked };
  const signed = await promptThenSign({
    ...stepsFor(deps, signer),
    bytes: async () => {
      const handed = await latest();
      if (handed === null) return 'withheld';
      if (!isCheckedAndUnsigned(handed, signer.wallet)) return 'not_checked';
      copy.signed = handed;
      return Uint8Array.from(getBase64Encoder().encode(handed.transaction.wire));
    },
    sign: signer.signTransaction,
  });
  if (!signed.ok) return signed;
  const signedWire = getBase64Decoder().decode(signed.value);
  const confirmed = await confirmSignedTransaction(copy.signed, signedWire);
  if (!confirmed.ok) return fail('changed_after_signing');
  return { ok: true, value: signedWire, timing: signed.timing };
}
