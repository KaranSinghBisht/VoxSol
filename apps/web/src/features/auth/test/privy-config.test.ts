import { describe, expect, it } from 'vitest';
import { MESSAGES } from '@/i18n/messages';
import { buildPrivyConfig, PRIVY_LOGIN_MESSAGE_MAX } from '../privy-config';

/** Privy ellipsizes a longer header; its types recommend 35 characters or fewer. */
const LANDING_HEADER_MAX = 35;

describe('buildPrivyConfig', () => {
  const sheet = { landingHeader: 'Header', loginMessage: 'Message' };
  const config = buildPrivyConfig(sheet);

  it("puts the page's header and message on the sign-in sheet", () => {
    expect(config.appearance?.landingHeader).toBe('Header');
    expect(config.appearance?.loginMessage).toBe('Message');
  });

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

describe('the sign-in sheet text', () => {
  it.each(Object.entries(MESSAGES))('fits what Privy shows in full (%s)', (_, catalog) => {
    expect(catalog.PrivySheet.message.length).toBeLessThanOrEqual(PRIVY_LOGIN_MESSAGE_MAX);
    expect(catalog.PrivySheet.header.length).toBeLessThanOrEqual(LANDING_HEADER_MAX);
  });

  it('says what to tap on Hindi pages, where the guide beside "Sign in" is covered', () => {
    const { message } = MESSAGES.hi.PrivySheet;
    for (const way of ['Google', 'पासकी', 'ईमेल', '6 अंकों का कोड']) {
      expect(message).toContain(way);
    }
  });
});
