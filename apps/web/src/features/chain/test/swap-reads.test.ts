import { describe, expect, it } from 'vitest';
import { CLOCK_SYSVAR } from '../sol-usd-oracle';
import { createSwapReads } from '../swap-reads';
import { fakeFetch, multipleAccountsAnswer, rawAccount } from './recorded';

const URL = 'https://rpc.example.invalid/';
const PYTH_RECEIVER = 'rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ';
const SYSVAR_OWNER = 'Sysvar1111111111111111111111111111111111111';

/** The oracle read answered by a node at `slot`. */
async function oracleAt(slot: number, minContextSlot: bigint | null) {
  const fake = fakeFetch([
    {
      text: (id) =>
        multipleAccountsAnswer(id, slot, [
          rawAccount({ base64: 'AAAA', lamports: '1', owner: PYTH_RECEIVER }),
          rawAccount({ base64: 'AAAA', lamports: '1', owner: SYSVAR_OWNER }),
        ]),
    },
  ]);
  const reads = createSwapReads([URL], { fetch: fake.fetch });
  return { read: await reads.readOracle(minContextSlot), calls: fake.calls };
}

const SIGNATURE = '5'.repeat(88);
const FULL_META = '{"err":null,"fee":5000,"preBalances":[1],"postBalances":[1]}';

/** getTransaction answered with this `version` field (raw JSON, or absent) and meta. */
async function transactionWith(version: string | null, meta = FULL_META) {
  const field = version === null ? '' : `"version":${version},`;
  const fake = fakeFetch([
    {
      text: (id) =>
        `{"jsonrpc":"2.0","result":{"slot":42,${field}"transaction":["AQ","base64"],"meta":${meta}},"id":${String(id)}}`,
    },
  ]);
  const reads = createSwapReads([URL], { fetch: fake.fetch });
  return { read: await reads.finalizedTransaction(SIGNATURE), calls: fake.calls };
}

describe('a transaction read in full', () => {
  it('asks for version 1 at most, and reads version 0, the version swaps are issued as, in full', async () => {
    const { read, calls } = await transactionWith('0');
    expect(calls[0]?.body.params).toEqual([
      SIGNATURE,
      { commitment: 'finalized', encoding: 'base64', maxSupportedTransactionVersion: 1 },
    ]);
    expect(read).toMatchObject({ ok: true, value: { value: { slot: 42n, meta: { fee: 5000n } } } });
  });

  it('answers version 1 and legacy as another version, never ours, without reading the rest', async () => {
    for (const version of ['1', '"legacy"']) {
      const { read } = await transactionWith(version, 'null');
      expect(read).toEqual({
        ok: true,
        value: { value: { otherVersion: version === '1' ? 1n : 'legacy' }, source: URL },
      });
    }
  });

  it('refuses an unknown or missing version as malformed, so the entry stays unread', async () => {
    for (const version of ['2', '"v1"', null]) {
      expect((await transactionWith(version)).read).toEqual({ ok: false, failure: 'malformed' });
    }
  });
});

describe('the oracle read', () => {
  it('asks the node to be at least at the simulation’s slot, for the feed and the Clock together', async () => {
    const { read, calls } = await oracleAt(401_000_000, 401_000_000n);
    expect(calls[0]?.body.params).toEqual([
      [expect.any(String), CLOCK_SYSVAR],
      { encoding: 'base64', commitment: 'confirmed', minContextSlot: 401_000_000 },
    ]);
    expect(read).toMatchObject({ ok: true, value: { contextSlot: 401_000_000n } });
  });

  it('refuses an answer from a node behind the slot it was asked to be at', async () => {
    const { read } = await oracleAt(400_999_999, 401_000_000n);
    expect(read).toEqual({ ok: false, failure: 'malformed' });
  });

  it('takes any slot when none was asked', async () => {
    const { read } = await oracleAt(1, null);
    expect(read.ok).toBe(true);
  });
});
