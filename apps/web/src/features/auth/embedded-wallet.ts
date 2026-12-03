import type { LinkedAccountWithMetadata, User, WalletWithMetadata } from '@privy-io/react-auth';

/**
 * The user's Privy embedded Solana wallet, or null while it is being created.
 *
 * This is exactly the test Privy's own Solana wallet list uses (3.52.1,
 * dist/esm/user-DONTX7Nb.mjs): a 'privy' wallet on Solana that the user can
 * sign with and didn't import, at HD index 0. Any other wallet is one Privy's
 * signing hooks won't use, so it must never be shown as "your wallet": a user
 * could fund it and then be unable to spend from it.
 *
 * It is read from the user's linked accounts, not from `useWallets()` in
 * `@privy-io/react-auth/solana`, which can also list browser-extension wallets.
 */
export function findEmbeddedSolanaWallet(
  user: Pick<User, 'linkedAccounts'> | null,
): WalletWithMetadata | null {
  const wallets = user?.linkedAccounts.filter(isEmbeddedSolanaWallet) ?? [];
  return wallets.find((wallet) => wallet.walletIndex === 0) ?? null;
}

function isEmbeddedSolanaWallet(account: LinkedAccountWithMetadata): account is WalletWithMetadata {
  return (
    account.type === 'wallet' &&
    account.walletClientType === 'privy' &&
    account.userCanSign &&
    !account.imported &&
    account.chainType === 'solana'
  );
}
