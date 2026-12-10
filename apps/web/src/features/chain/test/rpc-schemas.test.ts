import { getBase58Decoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { callRpc, MAX_RPC_RESPONSE_BYTES } from '../json-rpc';
import {
  accountInfoAnswer,
  fakeFetch,
  latestBlockhashAnswer,
  multipleAccountsAnswer,
  performanceSamplesAnswer,
  rawAccount,
  rentExemptionAnswer,
  sendTransactionAnswer,
  simulationAnswer,
} from './recorded';

const URL = 'https://rpc.example.invalid/';
const SYSTEM = '11111111111111111111111111111111';
const CONFIG = { commitment: 'confirmed', encoding: 'base64' };
const BLOCKHASH = SYSTEM;
const SIGNATURE = getBase58Decoder().decode(new Uint8Array(64));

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

/** A documented performance sample (getRecentPerformanceSamples), all fields. */
const sample = (numSlots: string, samplePeriodSecs: string) =>
  `{"numSlots":${numSlots},"numTransactions":126,"numNonVoteTransactions":1,"samplePeriodSecs":${samplePeriodSecs},"slot":348125}`;

describe('the four new methods', () => {
  it('getAccountInfo accepts a documented account and null, and drops extra fields', async () => {
    const account = rawAccount({ base64: '', lamports: '890880', owner: SYSTEM });
    const fake = fakeFetch([{ text: (id) => accountInfoAnswer(id, 10, account) }]);
    const answer = await callRpc([URL], 'getAccountInfo', [SYSTEM, CONFIG], { fetch: fake.fetch });
    expect(answer).toEqual({
      ok: true,
      value: {
        context: { slot: 10n },
        value: {
          data: ['', 'base64'],
          executable: false,
          lamports: 890880n,
          owner: SYSTEM,
        },
      },
    });

    const none = fakeFetch([{ text: (id) => accountInfoAnswer(id, 10, 'null') }]);
    const missing = await callRpc([URL], 'getAccountInfo', [SYSTEM, CONFIG], { fetch: none.fetch });
    expect(missing).toEqual({ ok: true, value: { context: { slot: 10n }, value: null } });
  });

  it('getAccountInfo rejects an extra-large lamports and a missing owner', async () => {
    const large = rawAccount({ base64: '', lamports: '18446744073709551616', owner: SYSTEM });
    const fake = fakeFetch([{ text: (id) => accountInfoAnswer(id, 10, large) }]);
    expect(await callRpc([URL], 'getAccountInfo', [SYSTEM, CONFIG], { fetch: fake.fetch })).toEqual(
      {
        ok: false,
        failure: 'malformed',
      },
    );

    const account = rawAccount({ base64: '', lamports: '890880', owner: SYSTEM });
    const noOwner = (id: number) =>
      accountInfoAnswer(id, 10, account).replace(`"owner":"${SYSTEM}",`, '');
    const fake2 = fakeFetch([{ text: noOwner }]);
    expect(
      await callRpc([URL], 'getAccountInfo', [SYSTEM, CONFIG], { fetch: fake2.fetch }),
    ).toEqual({
      ok: false,
      failure: 'malformed',
    });

    const wrongType = (id: number) =>
      accountInfoAnswer(id, 10, account).replace('"executable":false', '"executable":"false"');
    const fake3 = fakeFetch([{ text: wrongType }]);
    expect(
      await callRpc([URL], 'getAccountInfo', [SYSTEM, CONFIG], { fetch: fake3.fetch }),
    ).toEqual({ ok: false, failure: 'malformed' });
  });

  it('getRecentPerformanceSamples accepts documented samples and rejects malformed ones', async () => {
    const fake = fakeFetch([{ text: (id) => performanceSamplesAnswer(id, [sample('126', '60')]) }]);
    const answer = await callRpc([URL], 'getRecentPerformanceSamples', [30], { fetch: fake.fetch });
    expect(answer).toEqual({
      ok: true,
      value: [{ slot: 348125n, numSlots: 126n, samplePeriodSecs: 60n }],
    });

    const missingField = fakeFetch([
      { text: (id) => performanceSamplesAnswer(id, ['{"samplePeriodSecs":60}']) },
    ]);
    expect(
      await callRpc([URL], 'getRecentPerformanceSamples', [30], { fetch: missingField.fetch }),
    ).toEqual({ ok: false, failure: 'malformed' });

    const tooLarge = fakeFetch([
      { text: (id) => performanceSamplesAnswer(id, [sample('18446744073709551616', '60')]) },
    ]);
    expect(
      await callRpc([URL], 'getRecentPerformanceSamples', [30], { fetch: tooLarge.fetch }),
    ).toEqual({ ok: false, failure: 'malformed' });

    const tooLongPeriod = fakeFetch([
      { text: (id) => performanceSamplesAnswer(id, [sample('126', '65536')]) },
    ]);
    expect(
      await callRpc([URL], 'getRecentPerformanceSamples', [30], { fetch: tooLongPeriod.fetch }),
    ).toEqual({ ok: false, failure: 'malformed' });

    const wrongType = fakeFetch([
      { text: (id) => performanceSamplesAnswer(id, [sample('"126"', '60')]) },
    ]);
    expect(
      await callRpc([URL], 'getRecentPerformanceSamples', [30], { fetch: wrongType.fetch }),
    ).toEqual({ ok: false, failure: 'malformed' });

    const notAnArray = fakeFetch([
      {
        text: (id) =>
          `{"jsonrpc":"2.0","result":{"numSlots":126,"samplePeriodSecs":60},"id":${String(id)}}`,
      },
    ]);
    expect(
      await callRpc([URL], 'getRecentPerformanceSamples', [30], { fetch: notAnArray.fetch }),
    ).toEqual({ ok: false, failure: 'malformed' });

    const tooMany = fakeFetch([
      {
        text: (id) =>
          performanceSamplesAnswer(
            id,
            Array.from({ length: 31 }, () => sample('126', '60')),
          ),
      },
    ]);
    expect(
      await callRpc([URL], 'getRecentPerformanceSamples', [30], { fetch: tooMany.fetch }),
    ).toEqual({ ok: false, failure: 'malformed' });

    const nullable = `{"numSlots":126,"numTransactions":126,"numNonVoteTransactions":null,"samplePeriodSecs":60,"slot":348125}`;
    const withNull = fakeFetch([{ text: (id) => performanceSamplesAnswer(id, [nullable]) }]);
    expect(
      await callRpc([URL], 'getRecentPerformanceSamples', [30], { fetch: withNull.fetch }),
    ).toEqual({ ok: true, value: [{ slot: 348125n, numSlots: 126n, samplePeriodSecs: 60n }] });

    const noSlot = `{"numSlots":126,"numTransactions":126,"numNonVoteTransactions":1,"samplePeriodSecs":60}`;
    const missingSlot = fakeFetch([{ text: (id) => performanceSamplesAnswer(id, [noSlot]) }]);
    expect(
      await callRpc([URL], 'getRecentPerformanceSamples', [30], { fetch: missingSlot.fetch }),
    ).toEqual({ ok: false, failure: 'malformed' });
  });

  it('getMinimumBalanceForRentExemption accepts a u64 and rejects a wrong type or extra-large value', async () => {
    const fake = fakeFetch([{ text: (id) => rentExemptionAnswer(id, '890880') }]);
    expect(
      await callRpc([URL], 'getMinimumBalanceForRentExemption', [0], { fetch: fake.fetch }),
    ).toEqual({
      ok: true,
      value: 890880n,
    });

    const wrongType = fakeFetch([{ text: (id) => rentExemptionAnswer(id, '"890880"') }]);
    expect(
      await callRpc([URL], 'getMinimumBalanceForRentExemption', [0], { fetch: wrongType.fetch }),
    ).toEqual({ ok: false, failure: 'malformed' });

    const tooLarge = fakeFetch([{ text: (id) => rentExemptionAnswer(id, '18446744073709551616') }]);
    expect(
      await callRpc([URL], 'getMinimumBalanceForRentExemption', [0], { fetch: tooLarge.fetch }),
    ).toEqual({ ok: false, failure: 'malformed' });
  });

  it('sendTransaction accepts a signature and rejects a wrong type or non-signature', async () => {
    const fake = fakeFetch([{ text: (id) => sendTransactionAnswer(id, SIGNATURE) }]);
    expect(await callRpc([URL], 'sendTransaction', ['AQID', {}], { fetch: fake.fetch })).toEqual({
      ok: true,
      value: SIGNATURE,
    });

    const wrongType = fakeFetch([{ text: (id) => sendTransactionAnswer(id, 'not-a-signature') }]);
    expect(
      await callRpc([URL], 'sendTransaction', ['AQID', {}], { fetch: wrongType.fetch }),
    ).toEqual({ ok: false, failure: 'malformed' });

    const number = fakeFetch([{ text: (id) => rentExemptionAnswer(id, '12345') }]);
    expect(await callRpc([URL], 'sendTransaction', ['AQID', {}], { fetch: number.fetch })).toEqual({
      ok: false,
      failure: 'malformed',
    });
  });
});
