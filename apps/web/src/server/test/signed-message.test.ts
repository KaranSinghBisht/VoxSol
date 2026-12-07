import type { FirstUseStatement } from '@voxsol/solana/message';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  isRecentlySigned,
  isSignedBy,
  SIGNED_AT_MAX_AGE_MS,
  SIGNED_AT_MAX_AHEAD_MS,
} from '../signed-message';
import { signedBy, throwawayWallet, type TestWallet } from './support/test-wallet';

const NOW = Date.parse('2026-12-07T10:00:00.000Z');
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

describe('isRecentlySigned', () => {
  it('accepts a time up to 5 minutes old and up to 2 minutes ahead, inclusive', () => {
    expect(SIGNED_AT_MAX_AGE_MS).toBe(300_000);
    expect(SIGNED_AT_MAX_AHEAD_MS).toBe(120_000);
    expect(isRecentlySigned(at(0), NOW)).toBe(true);
    expect(isRecentlySigned(at(-SIGNED_AT_MAX_AGE_MS), NOW)).toBe(true);
    expect(isRecentlySigned(at(SIGNED_AT_MAX_AHEAD_MS), NOW)).toBe(true);
  });

  it('refuses a time a millisecond past either edge, or no time at all', () => {
    expect(isRecentlySigned(at(-SIGNED_AT_MAX_AGE_MS - 1), NOW)).toBe(false);
    expect(isRecentlySigned(at(SIGNED_AT_MAX_AHEAD_MS + 1), NOW)).toBe(false);
    expect(isRecentlySigned('not a time', NOW)).toBe(false);
  });
});

describe('isSignedBy', () => {
  let wallet: TestWallet;
  let other: TestWallet;
  let statement: FirstUseStatement;

  beforeAll(async () => {
    [wallet, other] = await Promise.all([throwawayWallet(), throwawayWallet()]);
    statement = {
      kind: 'first_use',
      wallet: wallet.address,
      userId: 'did:privy:abc123',
      termsVersion: '2026-12-02',
      privacyVersion: '2026-12-02',
      signedAt: at(0),
    };
  });

  it("accepts the wallet's signature over the bytes rebuilt from the fields", async () => {
    expect(await isSignedBy(statement, await signedBy(wallet, statement), wallet.address)).toBe(
      true,
    );
  });

  it('refuses a signature over other fields, by another key, or for another wallet', async () => {
    const signature = await signedBy(wallet, statement);
    const later = { ...statement, signedAt: at(1) };
    expect(await isSignedBy(later, signature, wallet.address)).toBe(false);
    const forOther = { ...statement, wallet: other.address };
    expect(await isSignedBy(forOther, await signedBy(wallet, forOther), other.address)).toBe(false);
    expect(await isSignedBy(statement, signature, other.address)).toBe(false);
  });
});
