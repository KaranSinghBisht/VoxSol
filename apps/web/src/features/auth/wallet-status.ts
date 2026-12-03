import type { User, WalletWithMetadata } from '@privy-io/react-auth';
import { findEmbeddedSolanaWallet } from './embedded-wallet';

/** How long after sign-in "Creating your wallet…" may show before the app says it's slow. */
export const WALLET_DEADLINE_MS = 20_000;

/**
 * - ready: the wallet VoxSol uses (embedded-wallet.ts decides which that is)
 * - creating: no Solana wallet yet, and Privy may still be making one
 * - slow: still none once the deadline has passed: check again, or create one
 * - unusable: Solana wallets only of kinds VoxSol can't use; Privy creates
 *   none on sign-in when the user has any Solana wallet, so create one
 */
export type WalletStatus =
  | { readonly kind: 'ready'; readonly wallet: WalletWithMetadata }
  | { readonly kind: 'creating' | 'slow' | 'unusable' };

/**
 * What the wallet part of the signed-in screen should show. Privy creates a
 * Solana wallet at sign-in only for users with no Solana wallet at all (3.52.1,
 * dist/esm/index-Mbo1ttAw.mjs), so a user with only unusable ones would wait
 * forever, and an Ethereum wallet doesn't stop Privy from making one.
 */
export function readWalletStatus(
  user: Pick<User, 'linkedAccounts'> | null,
  deadlinePassed: boolean,
): WalletStatus {
  const wallet = findEmbeddedSolanaWallet(user);
  if (wallet) return { kind: 'ready', wallet };
  if (hasSolanaWallet(user)) return { kind: 'unusable' };
  return { kind: deadlinePassed ? 'slow' : 'creating' };
}

function hasSolanaWallet(user: Pick<User, 'linkedAccounts'> | null): boolean {
  return (
    user?.linkedAccounts.some(
      (account) => account.type === 'wallet' && account.chainType === 'solana',
    ) ?? false
  );
}
