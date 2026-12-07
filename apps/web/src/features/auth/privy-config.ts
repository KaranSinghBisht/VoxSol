import type { PrivyClientConfig } from '@privy-io/react-auth';

/**
 * Privy's login cuts `loginMessage` to its first 100 characters (UTF-16 code
 * units, so each Devanagari letter and sign counts as one), per its types and
 * its 3.52.1 source. Tests keep every language's message within it.
 */
export const PRIVY_LOGIN_MESSAGE_MAX = 100;

/** The words on Privy's sign-in sheet, in the page's language. */
export interface PrivySheetText {
  /**
   * Replaces Privy's "Log in or sign up": access is by invitation. Privy
   * recommends 35 characters or fewer and ellipsizes one wider than the sheet.
   */
  readonly landingHeader: string;
  /**
   * Under the header: an invite-only beta, so use the invited account. On
   * Hindi pages it also says what to tap, because Privy's sheet is English
   * only and covers the guide shown beside "Sign in".
   */
  readonly loginMessage: string;
}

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
 *
 * `sheet` is the sign-in sheet's header and message in the page's language.
 *
 * `scriptNonce` is the page's CSP nonce (security/page-nonce.ts). Privy
 * 3.52.1 puts it on one script only, the Cloudflare Turnstile loader its
 * CAPTCHA adds once CAPTCHA is on in the dashboard, and leaves it out of
 * the config it reports to its own analytics. Without one, the loader goes
 * in without a nonce, which 'strict-dynamic' still admits in current browsers.
 */
export function buildPrivyConfig(sheet: PrivySheetText, scriptNonce?: string): PrivyClientConfig {
  return {
    ...(scriptNonce === undefined ? {} : { scriptNonce }),
    loginMethods: ['google', 'email', 'passkey'],
    appearance: {
      walletChainType: 'solana-only',
      walletList: [],
      landingHeader: sheet.landingHeader,
      loginMessage: sheet.loginMessage,
    },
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
