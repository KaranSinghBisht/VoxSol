'use client';

import { useMfa, usePrivy } from '@privy-io/react-auth';
import {
  useSignMessage,
  useSignTransaction,
  useWallets,
  type ConnectedStandardSolanaWallet,
} from '@privy-io/react-auth/solana';
import { isAddress, type Address } from '@solana/kit';
import type { SignedMessage } from '@voxsol/solana/message';
import type { CheckedTransaction } from '@voxsol/solana/verify';
import type { AllowancePermit } from '@/features/allowance/gate/permit';
import { findEmbeddedSolanaWallet } from '@/features/auth/embedded-wallet';
import { mfaEnrolledOf } from './mfa-enrolled';
import {
  signAllowance as runSignAllowance,
  type LatestPermit,
  type SignedPermit,
} from './sign-allowance';
import {
  signMessageSteps,
  signTransactionSteps,
  type LatestCopy,
  type MessageSignature,
  type Signed,
  type WalletSigner,
} from './sign-steps';
import { useSignatureSupport, type SignatureSupport } from './use-signature-support';

/** The clock signing is timed with, read only when a step starts or ends. */
function monotonicNow(): number {
  return performance.now();
}

/** Our own screen is the approval surface: Privy's confirmation sheet stays hidden. */
const HIDE_PRIVY_SCREEN = { uiOptions: { showWalletUIs: false } } as const;

export interface Signer {
  /**
   * 'ready' once the browser can verify signatures, the embedded wallet can
   * sign and a passkey or authenticator app is enrolled ('no-mfa' until then).
   */
  readonly status: SignatureSupport | 'ready' | 'no-wallet' | 'no-mfa';
  /** The session's wallet, from Privy in this browser, or null while there is none. */
  readonly wallet: Address | null;
  /**
   * Call these straight from the tap that approves, with nothing awaited
   * before: each opens Privy's MFA prompt first (see below).
   */
  readonly signMessage: (message: SignedMessage) => Promise<Signed<MessageSignature>>;
  readonly signCheckedTransaction: (
    checked: CheckedTransaction,
    latest: LatestCopy,
  ) => Promise<Signed<string>>;
  /** Signs an allowance permit the gate minted, or the one `latest` hands over after the passkey. */
  readonly signAllowance: (
    permit: AllowancePermit,
    latest?: LatestPermit,
  ) => Promise<Signed<SignedPermit>>;
}

function statusOf(support: SignatureSupport, signer: WalletSigner | null): Signer['status'] {
  if (support !== 'supported') return support;
  if (signer === null) return 'no-wallet';
  return signer.mfaEnrolled ? 'ready' : 'no-mfa';
}

/** Privy's embedded wallet in the list of connected wallets: same address, and Privy's own. */
function connectedEmbedded(
  wallets: readonly ConnectedStandardSolanaWallet[],
  address: string | undefined,
): ConnectedStandardSolanaWallet | null {
  const match = wallets.find(
    (wallet) => wallet.address === address && 'privy:' in wallet.standardWallet.features,
  );
  return match ?? null;
}

/**
 * "Sign this message" and "sign this checked transaction" with the
 * session's embedded wallet, for our own approval screens.
 *
 * Nothing is signed unless a passkey or authenticator app is enrolled:
 * Privy 3.52.1's promptMfa returns at once without one. With one, each call
 * first runs promptMfa, which then always asks for a fresh passkey or code
 * (it is not skipped inside the 2-minute window), so every approval is a
 * passkey approval. Each step has a deadline (STEP_DEADLINE_MS). Privy's MFA screen starts the
 * passkey prompt by itself once it has asked Privy's API for a challenge;
 * no user gesture of ours reaches that far, so the prompt is started as the
 * first thing the tap does. A browser that refuses a passkey prompt without
 * a fresh tap shows it inside Privy's screen, whose retry button is one.
 * The signature itself then runs inside the MFA window, with Privy's sheet
 * hidden (`showWalletUIs: false`): of the transaction given, or of the copy
 * the caller hands over once the passkey has been given (`latest`).
 */
export function useSigner(): Signer {
  const { user } = usePrivy();
  const { promptMfa, cancel: cancelMfa } = useMfa();
  const { ready, wallets } = useWallets();
  const messageSigner = useSignMessage();
  const transactionSigner = useSignTransaction();
  const support = useSignatureSupport();

  const embedded = findEmbeddedSolanaWallet(user);
  const address = embedded !== null && isAddress(embedded.address) ? embedded.address : null;
  const connected = ready ? connectedEmbedded(wallets, address ?? undefined) : null;
  const mfaEnrolled = mfaEnrolledOf(user);
  const signer: WalletSigner | null =
    connected === null || address === null
      ? null
      : {
          wallet: address,
          mfaEnrolled,
          promptMfa,
          cancelMfa,
          signMessage: async (message) =>
            (
              await messageSigner.signMessage({
                message,
                wallet: connected,
                options: HIDE_PRIVY_SCREEN,
              })
            ).signature,
          signTransaction: async (transaction) =>
            (
              await transactionSigner.signTransaction({
                transaction,
                wallet: connected,
                chain: 'solana:mainnet',
                options: HIDE_PRIVY_SCREEN,
              })
            ).signedTransaction,
        };

  const deps = { signer, supported: support === 'supported', now: monotonicNow };
  const status = statusOf(support, signer);
  return {
    status,
    wallet: address,
    signMessage: (message) => signMessageSteps(deps, message),
    signCheckedTransaction: (checked, latest) => signTransactionSteps(deps, checked, latest),
    signAllowance: (permit, latest) => runSignAllowance(deps, permit, latest),
  };
}
