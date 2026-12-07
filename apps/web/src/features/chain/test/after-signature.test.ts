import { describe, expect, it } from 'vitest';
import { createBrowserChain } from '../browser-chain';
import { RPC_HISTORY_BLOCKS } from '../endpoints';
import { fakeFetch, type FakeReply } from './recorded';

const URL = 'https://rpc.example.invalid/';
const SIGNATURE =
  '5RRZmRxsGNxPSLuBEXLAfUUYrSZg7xJb8mimMyJXWJ2LEo5HM4hBttG5EdaJ7rvLXKu1ApjMMfEKprYk2NDTX59W';

function chainWith(replies: FakeReply[], urls: readonly string[] = [URL]) {
  const fake = fakeFetch(replies);
  return { chain: createBrowserChain(urls, { fetch: fake.fetch }), calls: fake.calls };
}

/** getSignatureStatuses as Agave answers it: the context, then one status or null per signature. */
function statusesAnswer(id: number, statuses: string[]): string {
  return `{"jsonrpc":"2.0","result":{"context":{"apiVersion":"2.3.6","slot":381000010},"value":[${statuses.join(',')}]},"id":${String(id)}}`;
}

/** getEpochInfo as Agave answers it. */
function epochInfoAnswer(id: number, slot: string, height: string): string {
  return `{"jsonrpc":"2.0","result":{"absoluteSlot":${slot},"blockHeight":${height},"epoch":881,"slotIndex":12,"slotsInEpoch":432000,"transactionCount":null},"id":${String(id)}}`;
}

const FINALIZED_OK =
  '{"slot":381000001,"confirmations":null,"err":null,"status":{"Ok":null},"confirmationStatus":"finalized"}';
const FINALIZED_FAILED =
  '{"slot":381000001,"confirmations":null,"err":{"InstructionError":[1,{"Custom":1}]},"status":{"Err":{"InstructionError":[1,{"Custom":1}]}},"confirmationStatus":"finalized"}';
const CONFIRMED =
  '{"slot":381000001,"confirmations":3,"err":null,"status":{"Ok":null},"confirmationStatus":"confirmed"}';

const seen = (value: unknown) => ({
  ok: true,
  value: { value, contextSlot: 381_000_010n, source: URL },
});

describe('getSignatureStatus, on the browser’s own RPC', () => {
  it('asks with the history searched, and keeps the slot it answered at and who answered', async () => {
    const { chain, calls } = chainWith([{ text: (id) => statusesAnswer(id, [FINALIZED_OK]) }]);
    expect(await chain.getSignatureStatus(SIGNATURE)).toEqual(
      seen({ state: 'finalized', failed: false }),
    );
    expect(calls[0]?.body.method).toBe('getSignatureStatuses');
    expect(calls[0]?.body.params).toEqual([[SIGNATURE], { searchTransactionHistory: true }]);
  });

  it('tells a failed one from a confirmed one from one nobody knows', async () => {
    const { chain } = chainWith([
      { text: (id) => statusesAnswer(id, [FINALIZED_FAILED]) },
      { text: (id) => statusesAnswer(id, [CONFIRMED]) },
      { text: (id) => statusesAnswer(id, ['null']) },
    ]);
    expect(await chain.getSignatureStatus(SIGNATURE)).toEqual(
      seen({ state: 'finalized', failed: true }),
    );
    expect(await chain.getSignatureStatus(SIGNATURE)).toEqual(seen({ state: 'pending' }));
    expect(await chain.getSignatureStatus(SIGNATURE)).toEqual(seen({ state: 'not_found' }));
  });

  it('names the endpoint that answered when the first is down', async () => {
    const second = 'https://second.example.invalid/';
    const { chain } = chainWith(
      ['network-error', { text: (id) => statusesAnswer(id, ['null']) }],
      [URL, second],
    );
    const answer = await chain.getSignatureStatus(SIGNATURE);
    expect(answer.ok && answer.value.source).toBe(second);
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

describe('getFinalizedPoint, on the browser’s own RPC', () => {
  it('reads the finalized block height together with the slot it is true at', async () => {
    const { chain, calls } = chainWith([
      { text: (id) => epochInfoAnswer(id, '381000004', '359000123') },
    ]);
    expect(await chain.getFinalizedPoint()).toEqual({
      ok: true,
      value: { value: { height: 359_000_123n }, contextSlot: 381_000_004n, source: URL },
    });
    expect(calls[0]?.body.method).toBe('getEpochInfo');
    expect(calls[0]?.body.params).toEqual([{ commitment: 'finalized' }]);
  });

  it('refuses a height or slot that is not a u64, and says why when nobody answers', async () => {
    const { chain } = chainWith([
      { text: (id) => epochInfoAnswer(id, '381000004', '-5') },
      { text: (id) => epochInfoAnswer(id, '1.5', '359000123') },
      'network-error',
    ]);
    expect(await chain.getFinalizedPoint()).toEqual({ ok: false, failure: 'malformed' });
    expect(await chain.getFinalizedPoint()).toEqual({ ok: false, failure: 'malformed' });
    expect(await chain.getFinalizedPoint()).toEqual({ ok: false, failure: 'unreachable' });
  });
});

describe('historyWindow', () => {
  it('gives PublicNode its measured window, and an endpoint with none stated none', () => {
    const { chain } = chainWith([]);
    expect(chain.historyWindow('https://solana-rpc.publicnode.com/')).toBe(10_000n);
    expect(chain.historyWindow('https://solana-rpc.publicnode.com/some/path?k=1')).toBe(10_000n);
    expect(chain.historyWindow(URL)).toBeNull();
    expect(chain.historyWindow('not a url')).toBeNull();
    expect(chain.historyWindow('https://evil.example/constructor')).toBeNull();
    expect(Object.isFrozen(RPC_HISTORY_BLOCKS)).toBe(true);
  });
});
