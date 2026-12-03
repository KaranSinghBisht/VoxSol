import { describe, expect, it } from 'vitest';
import { buildPrivyConfig } from '../privy-config';

describe('buildPrivyConfig', () => {
  const config = buildPrivyConfig();

  it('offers exactly Google, email and passkey sign-in', () => {
    expect(config.loginMethods).toEqual(['google', 'email', 'passkey']);
  });

  it('is Solana only', () => {
    expect(config.appearance?.walletChainType).toBe('solana-only');
  });

  it('creates a Solana wallet for users without one', () => {
    expect(config.embeddedWallets?.solana?.createOnLogin).toBe('users-without-wallets');
  });

  it('never creates an Ethereum wallet', () => {
    expect(config.embeddedWallets?.ethereum?.createOnLogin).toBe('off');
  });

  it('turns off every outside wallet, including WalletConnect', () => {
    expect(config.externalWallets).toEqual({
      disableAllExternalWallets: true,
      walletConnect: { enabled: false },
    });
    expect(config.loginMethods).not.toContain('wallet');
  });

  it('lists no outside wallets, so Privy never fetches the WalletConnect directory', () => {
    // An omitted list falls back to Privy's default, which names outside wallets.
    expect(config.appearance?.walletList).toEqual([]);
  });

  it('keeps a passkey as a sign-in method when it is removed from MFA', () => {
    expect(config.passkeys).toEqual({ shouldUnlinkOnUnenrollMfa: false });
  });

  it('leaves Solana RPCs for the signing slice', () => {
    expect(config).not.toHaveProperty('solana');
  });
});
