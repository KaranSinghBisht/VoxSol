import type { PrivyClientConfig } from '@privy-io/react-auth';

/**
 * The `config` for PrivyProvider. Sign-in is Google, email or a passkey, and
 * every user gets one embedded Solana wallet and no Ethereum wallet. Privy's
 * Solana RPC settings (`solana.rpcs`) come with its signing screens, not before.
 *
 * Outside wallets are off in three places, because each closes a different gap:
 * - the Privy dashboard, which removes wallet sign-in;
 * - `externalWallets`: otherwise Privy still sets up WalletConnect and its
 *   browser-extension connectors, and an injected wallet such as Phantom could
 *   be offered as a signer. Both options are marked experimental in Privy
 *   3.52.1, so re-check them on every Privy upgrade;
 * - an empty `walletList`: Privy fetches WalletConnect's wallet directory on
 *   startup whenever this list names an outside wallet, and its default list
 *   does. The CSP blocks that host, so the request would only log an error.
 */
export function buildPrivyConfig(): PrivyClientConfig {
  return {
    loginMethods: ['google', 'email', 'passkey'],
    appearance: { walletChainType: 'solana-only', walletList: [] },
    embeddedWallets: {
      solana: { createOnLogin: 'users-without-wallets' },
      ethereum: { createOnLogin: 'off' },
    },
    externalWallets: {
      disableAllExternalWallets: true,
      walletConnect: { enabled: false },
    },
    // Removing a passkey from MFA in Privy's modal keeps it as a sign-in method,
    // so tidying up approvals never also takes away a way into the account.
    passkeys: { shouldUnlinkOnUnenrollMfa: false },
  };
}
