import { describe, expect, it } from 'vitest';
import { MESSAGES } from '@/i18n/messages';
import { buildPrivyConfig, PRIVY_LOGIN_MESSAGE_MAX } from '../privy-config';

/**
 * Privy's types recommend a header of 35 characters or fewer. It is advice,
 * not a limit: Privy ellipsizes a header only when it is wider than the sheet.
 */
const LANDING_HEADER_RECOMMENDED = 35;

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

  it("hands Privy the page's nonce for its CAPTCHA loader", () => {
    const nonce = 'q2dVb3hTb2xOb25jZTEyMw==';
    expect(buildPrivyConfig(sheet, nonce).scriptNonce).toBe(nonce);
  });

  it('sets no nonce when the page has none', () => {
    expect(config).not.toHaveProperty('scriptNonce');
  });
});

describe('the sign-in sheet text', () => {
  it.each(Object.entries(MESSAGES))(
    'keeps the message within the 100 characters Privy shows (%s)',
    (_, catalog) => {
      expect(catalog.PrivySheet.message.length).toBeLessThanOrEqual(PRIVY_LOGIN_MESSAGE_MAX);
    },
  );

  it.each(Object.entries(MESSAGES))(
    "keeps the header within Privy's recommended 35 characters (%s)",
    (_, catalog) => {
      expect(catalog.PrivySheet.header.length).toBeLessThanOrEqual(LANDING_HEADER_RECOMMENDED);
    },
  );

  it('says what to tap on Hindi pages, where the guide beside "Sign in" is covered', () => {
    const { message } = MESSAGES.hi.PrivySheet;
    for (const way of ['Google', 'पासकी', 'ईमेल', '6 अंकों का कोड']) {
      expect(message).toContain(way);
    }
  });
});
