import { getBase58Encoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import {
  MAX_AHEAD_S,
  MAX_PRICE_AGE_S,
  MAX_PRICE_AGE_SLOTS,
  PYTH_RECEIVER_PROGRAM,
  PYTH_SOL_USD_ACCOUNT,
  readSolUsd,
  SOL_USD_FEED_ID,
  type OracleAccount,
  type OracleRead,
} from '../sol-usd-oracle';

/** The values read from the account on 8 Dec 2026 (PublicNode, confirmed). */
const READ = {
  price: 6_008_524_263n,
  conf: 1_375_737n,
  exponent: -8,
  publishTime: 1_796_735_435n,
  postedSlot: 479_003_679n,
  contextSlot: 479_003_816n,
};

interface Fields {
  readonly discriminator?: string;
  readonly authority?: string;
  readonly level?: number;
  readonly feed?: string;
  readonly price?: bigint;
  readonly conf?: bigint;
  readonly exponent?: number;
  readonly postedSlot?: bigint;
  readonly publishTime?: bigint;
  readonly length?: number;
}

function hexBytes(hex: string): number[] {
  return Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

/** A PriceUpdateV2 account, Full, laid out as the receiver writes it. */
function accountData(fields: Fields = {}): string {
  const bytes = new Uint8Array(fields.length ?? 134);
  const view = new DataView(bytes.buffer);
  bytes.set(hexBytes(fields.discriminator ?? '22f123639d7ef4cd'), 0);
  bytes.set(getBase58Encoder().encode(fields.authority ?? PYTH_SOL_USD_ACCOUNT), 8);
  bytes[40] = fields.level ?? 1;
  bytes.set(hexBytes(fields.feed ?? SOL_USD_FEED_ID), 41);
  view.setBigInt64(73, fields.price ?? READ.price, true);
  view.setBigUint64(81, fields.conf ?? READ.conf, true);
  view.setInt32(89, fields.exponent ?? READ.exponent, true);
  view.setBigInt64(93, fields.publishTime ?? READ.publishTime, true);
  view.setBigUint64(125, fields.postedSlot ?? READ.postedSlot, true);
  return Buffer.from(bytes).toString('base64');
}

/** The Clock sysvar at `unixTime`: slot, epoch start, epoch, leader epoch, then the Unix time. */
function clockAccount(unixTime: bigint): OracleAccount {
  const bytes = new Uint8Array(40);
  new DataView(bytes.buffer).setBigInt64(32, unixTime, true);
  return {
    owner: 'Sysvar1111111111111111111111111111111111111',
    data: Buffer.from(bytes).toString('base64'),
  };
}

interface Overrides {
  readonly owner?: string;
  readonly data?: string;
  /** The chain's Unix time the Clock says; 10 seconds after the publish time unless given. */
  readonly clock?: bigint;
}

/** The feed and the Clock as one read returns them. */
function account(fields: Fields = {}, overrides: Overrides = {}): OracleRead {
  const feed = {
    owner: overrides.owner ?? PYTH_RECEIVER_PROGRAM,
    data: overrides.data ?? accountData(fields),
  };
  const clock = clockAccount(overrides.clock ?? READ.publishTime + 10n);
  return { feed, clock, contextSlot: READ.contextSlot };
}

describe('readSolUsd: SOL’s dollar price from Pyth’s feed account', () => {
  it('reads the account as it stood on 8 Dec: its price and its confidence', () => {
    expect(readSolUsd(account())).toEqual({
      ok: true,
      price: { price: READ.price, conf: READ.conf },
    });
  });

  it('refuses a price published more than 90 seconds before the chain’s clock, or ahead of it, with its ages', () => {
    const slots = READ.contextSlot - READ.postedSlot;
    expect(readSolUsd(account({}, { clock: READ.publishTime + 91n }))).toEqual({
      ok: false,
      reason: 'oracle_stale',
      ages: { slots, seconds: 91n },
    });
    expect(readSolUsd(account({}, { clock: READ.publishTime + MAX_PRICE_AGE_S })).ok).toBe(true);
    expect(readSolUsd(account({}, { clock: READ.publishTime - MAX_AHEAD_S })).ok).toBe(true);
    expect(readSolUsd(account({}, { clock: READ.publishTime - 31n }))).toEqual({
      ok: false,
      reason: 'oracle_stale',
      ages: { slots, seconds: -31n },
    });
  });

  it('takes an update 240 slots old whose price was published 52 seconds before, as one was seen', () => {
    const seen = account(
      { postedSlot: READ.contextSlot - 240n },
      { clock: READ.publishTime + 52n },
    );
    expect(readSolUsd(seen).ok).toBe(true);
  });

  it('refuses without the Clock sysvar, or with another account in its place', () => {
    const read = account();
    expect(readSolUsd({ ...read, clock: null })).toEqual({ ok: false, reason: 'oracle_invalid' });
    const fake = { ...read, clock: { owner: PYTH_RECEIVER_PROGRAM, data: read.clock?.data ?? '' } };
    expect(readSolUsd(fake)).toEqual({ ok: false, reason: 'oracle_invalid' });
    expect(readSolUsd({ ...read, feed: null })).toEqual({
      ok: false,
      reason: 'oracle_unavailable',
    });
  });

  it('refuses no account, another owner, size, discriminator, authority, level, feed or exponent', () => {
    expect(readSolUsd(null)).toEqual({ ok: false, reason: 'oracle_unavailable' });
    const invalid = [
      account({}, { owner: '11111111111111111111111111111111' }),
      account({ length: 135 }),
      account({ discriminator: '0000000000000000' }),
      account({ authority: PYTH_RECEIVER_PROGRAM }),
      account({ level: 0 }),
      account({ feed: '00'.repeat(32) }),
      account({ exponent: -6 }),
      account({}, { data: 'not base64!' }),
    ];
    for (const each of invalid)
      expect(readSolUsd(each)).toEqual({ ok: false, reason: 'oracle_invalid' });
  });

  it('refuses a price older than the bound by the chain’s own slots, or posted ahead of the read', () => {
    expect(MAX_PRICE_AGE_SLOTS).toBe(400n);
    const old = READ.contextSlot - MAX_PRICE_AGE_SLOTS - 1n;
    expect(readSolUsd(account({ postedSlot: old }))).toEqual({
      ok: false,
      reason: 'oracle_stale',
      ages: { slots: 401n, seconds: 10n },
    });
    const edge = READ.contextSlot - MAX_PRICE_AGE_SLOTS;
    expect(readSolUsd(account({ postedSlot: edge })).ok).toBe(true);
    const ahead = READ.contextSlot + 1n;
    expect(readSolUsd(account({ postedSlot: ahead }))).toMatchObject({
      ok: false,
      reason: 'oracle_stale',
      ages: { slots: -1n },
    });
  });

  it('refuses a confidence wider than 1% of the price, and a price outside SOL’s band', () => {
    const wide = account({ conf: READ.price / 100n + 1n });
    expect(readSolUsd(wide)).toEqual({ ok: false, reason: 'oracle_uncertain' });
    expect(readSolUsd(account({ conf: READ.price / 100n })).ok).toBe(true);
    expect(readSolUsd(account({ price: 50_000_000n }))).toEqual({
      ok: false,
      reason: 'oracle_invalid',
    });
    expect(readSolUsd(account({ price: -READ.price }))).toEqual({
      ok: false,
      reason: 'oracle_invalid',
    });
  });

  it('takes SOL from $1 to $100,000, and not a unit beyond either end', () => {
    const DOLLAR = 100_000_000n;
    const taken = (price: bigint) => readSolUsd(account({ price, conf: 0n })).ok;
    expect([taken(DOLLAR), taken(100_000n * DOLLAR)]).toEqual([true, true]);
    expect([taken(DOLLAR - 1n), taken(100_000n * DOLLAR + 1n)]).toEqual([false, false]);
  });
});
