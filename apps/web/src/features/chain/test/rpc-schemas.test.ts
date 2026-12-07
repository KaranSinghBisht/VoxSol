import { describe, expect, it } from 'vitest';
import { callRpc, MAX_RPC_RESPONSE_BYTES } from '../json-rpc';
import {
  fakeFetch,
  latestBlockhashAnswer,
  multipleAccountsAnswer,
  rawAccount,
  simulationAnswer,
} from './recorded';

const URL = 'https://rpc.example.invalid/';
const SYSTEM = '11111111111111111111111111111111';
const CONFIG = { commitment: 'confirmed', encoding: 'base64' };
const BLOCKHASH = SYSTEM;

/** getMultipleAccounts for one address, answered with `account` (raw JSON) at `slot`. */
async function readOne(account: string, slot = 10) {
  const fake = fakeFetch([{ text: (id) => multipleAccountsAnswer(id, slot, [account]) }]);
  return callRpc([URL], 'getMultipleAccounts', [[SYSTEM], CONFIG], { fetch: fake.fetch });
}

describe('integers in an answer are u64', () => {
  it.each([
    ['2^64 - 1 lamports', '18446744073709551615', true],
    ['2^64 lamports', '18446744073709551616', false],
    ['2^100 lamports', '1267650600228229401496703205376', false],
    ['negative lamports', '-5', false],
  ])('%s: accepted %s', async (_case, lamports, accepted) => {
    const answer = await readOne(rawAccount({ base64: '', lamports, owner: SYSTEM }));
    expect(answer.ok).toBe(accepted);
    if (!accepted) expect(answer).toEqual({ ok: false, failure: 'malformed' });
  });

  it('refuses a negative slot', async () => {
    const answer = await readOne(rawAccount({ base64: '', lamports: '1', owner: SYSTEM }), -1);
    expect(answer).toEqual({ ok: false, failure: 'malformed' });
  });
});

describe('the fields of an account', () => {
  it('refuses an owner that is no address', async () => {
    const answer = await readOne(rawAccount({ base64: '', lamports: '1', owner: 'not-an-owner' }));
    expect(answer).toEqual({ ok: false, failure: 'malformed' });
  });

  it('refuses data in another encoding than the one asked for', async () => {
    const base58 = rawAccount({ base64: '', lamports: '1', owner: SYSTEM }).replace(
      '"base64"]',
      '"base58"]',
    );
    expect(await readOne(base58)).toEqual({ ok: false, failure: 'malformed' });
  });
});

describe('a simulation', () => {
  const accounts = [rawAccount({ base64: '', lamports: '1', owner: SYSTEM })];
  const simulate = (minContextSlot: bigint) => {
    const fake = fakeFetch([{ text: (id) => simulationAnswer(id, accounts) }]);
    const config = { minContextSlot, accounts: { addresses: [SYSTEM], encoding: 'base64' } };
    return callRpc([URL], 'simulateTransaction', ['AQID', config], { fetch: fake.fetch });
  };

  it('runs no earlier than the slot it was asked for', async () => {
    // The recorded simulation ran at slot 381,000,002.
    expect((await simulate(381_000_002n)).ok).toBe(true);
    expect(await simulate(381_000_003n)).toEqual({ ok: false, failure: 'malformed' });
  });
});

describe('the size limit', () => {
  /** A valid answer padded past the limit with a field the schema ignores. */
  const padded = (id: number) =>
    latestBlockhashAnswer(id, BLOCKHASH).replace(
      '"jsonrpc":"2.0"',
      `"pad":"${'x'.repeat(MAX_RPC_RESPONSE_BYTES)}","jsonrpc":"2.0"`,
    );

  it('refuses a streamed answer that grows past the limit, though it is valid', async () => {
    const fake = fakeFetch([{ text: padded }]);
    const answer = await callRpc([URL], 'getLatestBlockhash', [{}], { fetch: fake.fetch });
    expect(answer).toEqual({ ok: false, failure: 'malformed' });
  });

  it('refuses an answer that declares a length past the limit before reading it', async () => {
    const fake = fakeFetch([
      {
        text: (id) => latestBlockhashAnswer(id, BLOCKHASH),
        headers: { 'content-length': String(MAX_RPC_RESPONSE_BYTES + 1) },
      },
    ]);
    const answer = await callRpc([URL], 'getLatestBlockhash', [{}], { fetch: fake.fetch });
    expect(answer).toEqual({ ok: false, failure: 'malformed' });
  });
});
