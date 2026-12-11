import { getAddressDecoder } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import type { ObservedChange } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { sameExit, type PermitSummary } from '../gate';

const at = (byte: number) => getAddressDecoder().decode(new Uint8Array(32).fill(byte));
const USDC = TOKENS.USDC.mint as ReturnType<typeof at>;

const OBSERVED = {
  movements: [{ mint: USDC, leaves: 0n, arrives: 5_000_000n }],
  fee: { lamports: 15_000n },
  deposits: {
    intoOwnAccounts: 0n,
    refundedFromOwnAccounts: 0n,
    openedForOthers: [],
    openedOwnAccounts: [],
  },
  authorityChanges: [],
  closedAccounts: [],
  wallet: { lamportsBefore: 1_000_000n, lamportsAfter: 985_000n },
  accounts: [],
} as unknown as ObservedChange;

const SHOWN: PermitSummary = {
  operation: 'stop_and_home',
  config: at(1),
  signer: at(2),
  observed: OBSERVED,
  feeLamports: 15_000n,
  leftBehind: [{ what: 'wallet_minimum', account: at(3), reason: 'rent_exempt_minimum' }],
  stuck: [],
  staleAtMs: 8_000,
  removedRoleIds: [1, 2],
  remainingRoleIds: [],
  rentTo: at(2),
  continues: false,
};

const observing = (change: Partial<ObservedChange>): Partial<PermitSummary> => ({
  observed: { ...OBSERVED, ...change },
});
const stuck = {
  mint: USDC,
  decimals: 6,
  amount: 1n,
  account: at(5),
  reason: 'frozen',
} as const;

describe('whether a fresh permit may be signed on the strength of another’s sheet', () => {
  it.each<[string, Partial<PermitSummary>]>([
    ['it is only newer', { staleAtMs: 20_000 }],
    [
      'the wallet holds something else now',
      observing({ wallet: { lamportsBefore: 7n, lamportsAfter: 6n } }),
    ],
  ])('yes, when %s', (_why, change) => {
    expect(sameExit(SHOWN, { ...SHOWN, ...change })).toBe(true);
  });

  it.each<[string, Partial<PermitSummary>]>([
    ['it only stops', { operation: 'stop' }],
    ['another account is emptied', { config: at(9) }],
    ['another wallet signs', { signer: at(9) }],
    ['the fee is higher', { feeLamports: 15_001n }],
    ['something more stays', { leftBehind: [] }],
    ['a token is stuck now', { stuck: [stuck] }],
    ['fewer roles go', { removedRoleIds: [1] }],
    ['a role stays', { remainingRoleIds: [3] }],
    ['the rent goes elsewhere', { rentTo: at(9) }],
    ['one more is needed', { continues: true }],
    ['less comes home', observing({ movements: [] })],
    [
      'an account of the user’s is closed',
      observing({ closedAccounts: [{ address: at(6), mint: USDC }] }),
    ],
    [
      'an account changes hands',
      observing({ authorityChanges: [{ address: at(6), change: 'owner' }] }),
    ],
    [
      'more is put into new accounts',
      observing({ deposits: { ...OBSERVED.deposits, intoOwnAccounts: 1n } }),
    ],
  ])('no, when %s', (_why, change) => {
    expect(sameExit(SHOWN, { ...SHOWN, ...change })).toBe(false);
  });
});
