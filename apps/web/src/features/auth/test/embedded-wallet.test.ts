import type { EmailWithMetadata, WalletWithMetadata } from '@privy-io/react-auth';
import { describe, expect, it } from 'vitest';
import { findEmbeddedSolanaWallet } from '../embedded-wallet';

const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

/** An embedded Solana wallet as Privy reports it; override one field to change it. */
function wallet(overrides: Partial<WalletWithMetadata> = {}): WalletWithMetadata {
  return {
    type: 'wallet',
    address: ADDRESS,
    chainType: 'solana',
    walletClientType: 'privy',
    connectorType: 'embedded',
    imported: false,
    delegated: false,
    userCanSign: true,
    walletIndex: 0,
    firstVerifiedAt: null,
    latestVerifiedAt: null,
    ...overrides,
  };
}

const email: EmailWithMetadata = {
  type: 'email',
  address: 'user@example.com',
  firstVerifiedAt: null,
  latestVerifiedAt: null,
};

describe('findEmbeddedSolanaWallet', () => {
  it('finds the embedded Solana wallet', () => {
    expect(findEmbeddedSolanaWallet({ linkedAccounts: [email, wallet()] })?.address).toBe(ADDRESS);
  });

  it('returns null while the wallet is being created', () => {
    expect(findEmbeddedSolanaWallet({ linkedAccounts: [email] })).toBeNull();
  });

  it('returns null without a user', () => {
    expect(findEmbeddedSolanaWallet(null)).toBeNull();
  });

  it.each([
    ['an Ethereum embedded wallet', wallet({ chainType: 'ethereum' })],
    [
      'an outside Solana wallet',
      wallet({ walletClientType: 'phantom', connectorType: 'injected' }),
    ],
    ['an imported wallet', wallet({ imported: true })],
    ['a wallet the user cannot sign with', wallet({ userCanSign: false })],
    [
      "a 'privy-v2' wallet, which Privy's Solana signing hooks skip",
      wallet({ walletClientType: 'privy-v2' }),
    ],
    ['a wallet with no client type', wallet({ walletClientType: undefined })],
  ])('ignores %s', (_label, account) => {
    expect(findEmbeddedSolanaWallet({ linkedAccounts: [account] })).toBeNull();
  });

  it('uses the wallet at index 0, as Privy does', () => {
    const second = wallet({ address: 'second', walletIndex: 1 });
    const first = wallet({ address: 'first', walletIndex: 0 });
    expect(findEmbeddedSolanaWallet({ linkedAccounts: [second, first] })?.address).toBe('first');
  });

  it('returns null when no wallet sits at index 0', () => {
    const account = wallet({ walletIndex: 1 });
    expect(findEmbeddedSolanaWallet({ linkedAccounts: [account] })).toBeNull();
  });
});
