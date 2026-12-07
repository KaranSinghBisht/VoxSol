import { describe, expect, it } from 'vitest';
import { createBrowserChain } from '../browser-chain';
import { fakeFetch, type FakeReply } from './recorded';

const URL = 'https://rpc.example.invalid/';
const SIGNATURE =
  '5RRZmRxsGNxPSLuBEXLAfUUYrSZg7xJb8mimMyJXWJ2LEo5HM4hBttG5EdaJ7rvLXKu1ApjMMfEKprYk2NDTX59W';

function chainWith(replies: FakeReply[]) {
  const fake = fakeFetch(replies);
  return { chain: createBrowserChain([URL], { fetch: fake.fetch }), calls: fake.calls };
}

/** getSignatureStatuses as Agave answers it: the context, then one status or null per signature. */
function statusesAnswer(id: number, statuses: string[]): string {
  return `{"jsonrpc":"2.0","result":{"context":{"apiVersion":"2.3.6","slot":381000010},"value":[${statuses.join(',')}]},"id":${String(id)}}`;
}

const FINALIZED_OK =
  '{"slot":381000001,"confirmations":null,"err":null,"status":{"Ok":null},"confirmationStatus":"finalized"}';
const FINALIZED_FAILED =
  '{"slot":381000001,"confirmations":null,"err":{"InstructionError":[1,{"Custom":1}]},"status":{"Err":{"InstructionError":[1,{"Custom":1}]}},"confirmationStatus":"finalized"}';
const CONFIRMED =
  '{"slot":381000001,"confirmations":3,"err":null,"status":{"Ok":null},"confirmationStatus":"confirmed"}';

describe('getSignatureStatus, on the browser’s own RPC', () => {
  it('asks with the history searched, and reads a finalized transaction without error', async () => {
    const { chain, calls } = chainWith([{ text: (id) => statusesAnswer(id, [FINALIZED_OK]) }]);
    expect(await chain.getSignatureStatus(SIGNATURE)).toEqual({
      ok: true,
      value: { state: 'finalized', failed: false },
    });
    expect(calls[0]?.body.method).toBe('getSignatureStatuses');
    expect(calls[0]?.body.params).toEqual([[SIGNATURE], { searchTransactionHistory: true }]);
  });

  it('tells a failed one from a confirmed one from one nobody knows', async () => {
    const { chain } = chainWith([
      { text: (id) => statusesAnswer(id, [FINALIZED_FAILED]) },
      { text: (id) => statusesAnswer(id, [CONFIRMED]) },
      { text: (id) => statusesAnswer(id, ['null']) },
    ]);
    expect(await chain.getSignatureStatus(SIGNATURE)).toEqual({
      ok: true,
      value: { state: 'finalized', failed: true },
    });
    expect(await chain.getSignatureStatus(SIGNATURE)).toEqual({
      ok: true,
      value: { state: 'pending' },
    });
    expect(await chain.getSignatureStatus(SIGNATURE)).toEqual({
      ok: true,
      value: { state: 'not_found' },
    });
  });

  it('refuses an answer for another number of signatures, or of the wrong shape', async () => {
    const { chain } = chainWith([
      { text: (id) => statusesAnswer(id, []) },
      {
        text: (id) =>
          statusesAnswer(id, ['{"slot":-1,"err":null,"confirmationStatus":"finalized"}']),
      },
      { text: (id) => statusesAnswer(id, ['{"slot":1,"err":null,"confirmationStatus":"rooted"}']) },
    ]);
    for (let call = 0; call < 3; call += 1) {
      expect(await chain.getSignatureStatus(SIGNATURE)).toEqual({
        ok: false,
        failure: 'malformed',
      });
    }
  });
});

describe('getFinalizedBlockHeight, on the browser’s own RPC', () => {
  it('reads the height at finalized, exactly', async () => {
    const { chain, calls } = chainWith([
      { text: (id) => `{"jsonrpc":"2.0","result":359000123,"id":${String(id)}}` },
    ]);
    expect(await chain.getFinalizedBlockHeight()).toEqual({ ok: true, value: 359_000_123n });
    expect(calls[0]?.body.params).toEqual([{ commitment: 'finalized' }]);
  });

  it('refuses a height that is not a u64, and says why when nobody answers', async () => {
    const { chain } = chainWith([
      { text: (id) => `{"jsonrpc":"2.0","result":-5,"id":${String(id)}}` },
      'network-error',
    ]);
    expect(await chain.getFinalizedBlockHeight()).toEqual({ ok: false, failure: 'malformed' });
    expect(await chain.getFinalizedBlockHeight()).toEqual({ ok: false, failure: 'unreachable' });
  });
});
