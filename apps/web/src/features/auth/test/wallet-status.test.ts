import type { EmailWithMetadata, WalletWithMetadata } from '@privy-io/react-auth';
import { describe, expect, it } from 'vitest';
import { readWalletStatus } from '../wallet-status';

const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

/** An embedded Solana wallet VoxSol can use; override one field to change it. */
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

describe('readWalletStatus', () => {
  it('shows the wallet VoxSol uses', () => {
    const status = readWalletStatus({ linkedAccounts: [email, wallet()] }, false);
    expect(status.kind).toBe('ready');
    expect(status.kind === 'ready' && status.wallet.address).toBe(ADDRESS);
  });

  it('keeps showing a ready wallet after the deadline', () => {
    expect(readWalletStatus({ linkedAccounts: [wallet()] }, true).kind).toBe('ready');
  });

  it('says the wallet is being created until the deadline', () => {
    expect(readWalletStatus({ linkedAccounts: [email] }, false)).toEqual({ kind: 'creating' });
  });

  it('says it is slow once the deadline has passed', () => {
    expect(readWalletStatus({ linkedAccounts: [email] }, true)).toEqual({ kind: 'slow' });
  });

  it('waits for Privy without a user object yet', () => {
    expect(readWalletStatus(null, false)).toEqual({ kind: 'creating' });
    expect(readWalletStatus(null, true)).toEqual({ kind: 'slow' });
  });

  it('waits for Privy when the user has only an Ethereum wallet, which needs no Solana one', () => {
    const ethereum = wallet({ chainType: 'ethereum' });
    expect(readWalletStatus({ linkedAccounts: [ethereum] }, false)).toEqual({ kind: 'creating' });
  });

  it.each([
    ['an imported wallet', wallet({ imported: true })],
    ['a wallet the user cannot sign with', wallet({ userCanSign: false })],
    ['an outside wallet', wallet({ walletClientType: 'phantom', connectorType: 'injected' })],
    ['a wallet at index 1 only', wallet({ walletIndex: 1 })],
  ])('offers a new wallet at once for %s, which Privy never replaces', (_label, account) => {
    expect(readWalletStatus({ linkedAccounts: [email, account] }, false)).toEqual({
      kind: 'unusable',
    });
  });

  it('prefers the usable wallet when an unusable one sits beside it', () => {
    const accounts = [wallet({ imported: true, address: 'imported' }), wallet()];
    expect(readWalletStatus({ linkedAccounts: accounts }, true).kind).toBe('ready');
  });
});
