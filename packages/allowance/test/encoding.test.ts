// The hand-built encoders against bytes from Swig's own TypeScript SDK
// (@swig-wallet/kit 3.0.0, captured on 7 Dec 2026 for fixed inputs; the SDK
// is not a dependency), plus the pure helpers.

import { address, getAddressDecoder, generateKeyPairSigner } from '@solana/kit';
import { describe, expect, it } from 'vitest';

import {
  decodeActions,
  encodeActions,
  getCreateSwigInstruction,
  JUPITER_PROGRAM_ADDRESS,
  payRoleActions,
  tradeRoleActions,
  windowSlots,
  type SwigAction,
} from '../src';

const decoder = getAddressDecoder();
const key = (fill: number) => decoder.decode(new Uint8Array(32).fill(fill));
const USDC = address('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const hex = (bytes: ArrayLike<number>) => Buffer.from(Uint8Array.from(bytes)).toString('hex');

const SDK_CREATE = '000001002000feff' + '07'.repeat(32) + '01'.repeat(32) + '0700000008000000';

const SDK_ACTIONS =
  '03002000280000000479d55bf231c06eee74c56ece681507fdb1b2dea3f48e5102b1cda256bc138f' +
  '0600400070000000c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61' +
  '6400000000000000050000000000000005000000000000000000000000000000' +
  '05002800a0000000c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61' +
  '3200000000000000' +
  '02002000c8000000070000000000000009000000000000000000000000000000' +
  '0700000000000000' +
  '1300600030010000c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61' +
  '03'.repeat(32) +
  '0b000000000000000d0000000000000000000000000000000b00000000000000';

const ACTIONS: SwigAction[] = [
  { kind: 'program', programId: JUPITER_PROGRAM_ADDRESS },
  { kind: 'tokenRecurringLimit', mint: USDC, amount: 5n, window: 100n },
  { kind: 'tokenLimit', mint: USDC, amount: 50n },
  { kind: 'solRecurringLimit', amount: 7n, window: 9n },
  {
    kind: 'tokenRecurringDestinationLimit',
    mint: USDC,
    destination: key(3),
    amount: 11n,
    window: 13n,
  },
];

describe('encoders match Swig’s SDK byte for byte', () => {
  it('CreateV1', async () => {
    const payer = await generateKeyPairSigner();
    const { instruction, accounts } = await getCreateSwigInstruction({
      payer,
      id: new Uint8Array(32).fill(7),
      root: key(1),
    });
    expect(hex(instruction.data ?? [])).toBe(SDK_CREATE);
    expect(accounts.config).toBe('3wm644fHe3ekULLCPov4vkDeVCJEaQmnCfn5k2HhMS4B');
  });

  it('an action list with every limit type VoxSol uses', () => {
    expect(hex(encodeActions(ACTIONS))).toBe(SDK_ACTIONS);
  });
});

describe('what the encoders refuse', () => {
  const cap = (amount: bigint): SwigAction => ({ kind: 'tokenLimit', mint: USDC, amount });

  it('an amount that does not fit in eight bytes, instead of cutting it', () => {
    const most = (1n << 64n) - 1n;
    expect(decodeActions(encodeActions([cap(most)]), 1)).toEqual([
      { kind: 'tokenLimit', mint: USDC, remaining: most },
    ]);
    for (const amount of [most + 1n, -1n]) {
      expect(() => encodeActions([cap(amount)])).toThrow(RangeError);
    }
  });

  it('a role with no rules, or with more than one byte can count', () => {
    const rules = (count: number) => Array.from({ length: count }, () => cap(1n));
    expect(() => encodeActions([])).toThrow(RangeError);
    expect(() => encodeActions(rules(256))).toThrow(RangeError);
    expect(decodeActions(encodeActions(rules(255)), 255)).toHaveLength(255);
  });
});

describe('decoding', () => {
  it('reads back what it wrote, counters included', () => {
    const decoded = decodeActions(encodeActions(ACTIONS), ACTIONS.length);
    expect(decoded).toEqual([
      { kind: 'program', programId: JUPITER_PROGRAM_ADDRESS },
      {
        kind: 'tokenRecurringLimit',
        mint: USDC,
        window: 100n,
        limit: 5n,
        current: 5n,
        lastReset: 0n,
      },
      { kind: 'tokenLimit', mint: USDC, remaining: 50n },
      { kind: 'solRecurringLimit', limit: 7n, window: 9n, current: 7n, lastReset: 0n },
      {
        kind: 'tokenRecurringDestinationLimit',
        mint: USDC,
        destination: key(3),
        limit: 11n,
        window: 13n,
        current: 11n,
        lastReset: 0n,
      },
    ]);
  });

  it('refuses a list whose boundaries do not line up', () => {
    const bytes = encodeActions(ACTIONS);
    bytes[4] = 0xff;
    expect(() => decodeActions(bytes, ACTIONS.length)).toThrow(RangeError);
  });

  it('refuses an action that runs past the end of the data', () => {
    // An action this decoder does not read the body of (permission 99, 8 bytes), cut to 4:
    // its header lines up, so only the check against the data's end can refuse it.
    const header = [99, 0, 8, 0, 16, 0, 0, 0];
    const cut = Uint8Array.from([...header, 1, 2, 3, 4]);
    expect(() => decodeActions(cut, 1)).toThrow(RangeError);
    expect(decodeActions(Uint8Array.from([...header, 1, 2, 3, 4, 5, 6, 7, 8]), 1)).toEqual([
      { kind: 'other', permission: 99 },
    ]);
  });
});

describe('presets', () => {
  it('refuse a fourth contact and a contact twice for one token', async () => {
    const recipient = (owner: number) => ({ owner: key(owner), mint: USDC, perWindow: 1n });
    const four = [recipient(10), recipient(11), recipient(12), recipient(13)];
    await expect(payRoleActions({ windowSlots: 1n, recipients: four })).rejects.toThrow(RangeError);
    const twice = [recipient(10), recipient(10)];
    await expect(payRoleActions({ windowSlots: 1n, recipients: twice })).rejects.toThrow(
      RangeError,
    );
  });

  it('refuse two caps for one token', () => {
    const cap = { mint: USDC, perWindow: 1n, total: 2n };
    expect(() => tradeRoleActions({ windowSlots: 1n, caps: [cap, cap] })).toThrow(RangeError);
  });

  it('turn hours into slots at a measured slot time', () => {
    // 213 ms was the mainnet average on 7 Dec 2026; 432,000 slots is then 25.6 hours.
    expect(windowSlots(24, 213)).toBe(405_634n);
    expect(windowSlots(24, 400)).toBe(216_000n);
    expect(() => windowSlots(0, 213)).toThrow(RangeError);
  });
});
