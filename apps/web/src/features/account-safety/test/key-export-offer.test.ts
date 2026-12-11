import { describe, expect, it } from 'vitest';
import { keyExportOffer } from '../key-export-offer';

const ADDRESS = 'So11111111111111111111111111111111111111112';

describe('keyExportOffer', () => {
  it('hides the key until a passkey or authenticator app is enrolled', () => {
    expect(keyExportOffer(ADDRESS, { mfaMethods: [] })).toBe('needs-mfa');
    expect(keyExportOffer(ADDRESS, { mfaMethods: ['sms'] })).toBe('needs-mfa');
    expect(keyExportOffer(ADDRESS, null)).toBe('needs-mfa');
  });

  it('offers the key once a passkey or authenticator app exists', () => {
    expect(keyExportOffer(ADDRESS, { mfaMethods: ['passkey'] })).toBe('ready');
    expect(keyExportOffer(ADDRESS, { mfaMethods: ['totp'] })).toBe('ready');
  });

  it('never offers a key when this browser has no embedded wallet address', () => {
    expect(keyExportOffer(null, { mfaMethods: ['passkey'] })).toBe('no-wallet');
    expect(keyExportOffer('', { mfaMethods: ['totp'] })).toBe('no-wallet');
  });
});
