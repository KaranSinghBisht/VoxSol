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
import { findEmbeddedSolanaWallet } from '@/features/auth/embedded-wallet';
import {
  signMessageSteps,
  signTransactionSteps,
  type MessageSignature,
  type Signed,
  type WalletSigner,
} from './sign-steps';
import { useSignatureSupport, type SignatureSupport } from './use-signature-support';

/** Our own screen is the approval surface: Privy's confirmation sheet stays hidden. */
const HIDE_PRIVY_SCREEN = { uiOptions: { showWalletUIs: false } } as const;

export interface Signer {
  /** 'ready' once the browser can verify signatures and the embedded wallet can sign. */
  readonly status: SignatureSupport | 'ready' | 'no-wallet';
  /** The session's wallet, from Privy in this browser, or null while there is none. */
  readonly wallet: Address | null;
  /**
   * Call these straight from the tap that approves, with nothing awaited
   * before: each opens Privy's MFA prompt first (see below).
   */
  readonly signMessage: (message: SignedMessage) => Promise<Signed<MessageSignature>>;
  readonly signCheckedTransaction: (checked: CheckedTransaction) => Promise<Signed<string>>;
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
 * Each first calls Privy's promptMfa, which in Privy 3.52.1 always asks for
 * a fresh passkey or code (it is not skipped inside the 2-minute window), so
 * every approval is a passkey approval. Privy's MFA screen starts the
 * passkey prompt by itself once it has asked Privy's API for a challenge;
 * no user gesture of ours reaches that far, so the prompt is started as the
 * first thing the tap does. A browser that refuses a passkey prompt without
 * a fresh tap shows it inside Privy's screen, whose retry button is one.
 * The signature itself then runs inside the MFA window, with Privy's sheet
 * hidden (`showWalletUIs: false`).
 */
export function useSigner(): Signer {
  const { user } = usePrivy();
  const { promptMfa } = useMfa();
  const { ready, wallets } = useWallets();
  const messageSigner = useSignMessage();
  const transactionSigner = useSignTransaction();
  const support = useSignatureSupport();

  const embedded = findEmbeddedSolanaWallet(user);
  const address = embedded !== null && isAddress(embedded.address) ? embedded.address : null;
  const connected = ready ? connectedEmbedded(wallets, address ?? undefined) : null;
  const signer: WalletSigner | null =
    connected === null || address === null
      ? null
      : {
          wallet: address,
          promptMfa,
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

  const deps = { signer, supported: support === 'supported', now: () => performance.now() };
  const status = support !== 'supported' ? support : signer === null ? 'no-wallet' : 'ready';
  return {
    status,
    wallet: address,
    signMessage: (message) => signMessageSteps(deps, message),
    signCheckedTransaction: (checked) => signTransactionSteps(deps, checked),
  };
}
