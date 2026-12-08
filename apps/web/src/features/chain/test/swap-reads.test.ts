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
