import { describe, expect, it } from 'vitest';
import { ASK_AGAIN_PAUSES_MS } from '../ask-again';
import { createServerChain } from '../server/server-chain';
import { createSwapServerChain } from '../server/swap-server-chain';
import { ServerRpcError, SERVER_RPC_URL } from '../server/server-rpc';
import { behindAnswer, fakeFetch, type FakeReply } from './recorded';

/** A made-up key in Helius's shape: not anyone's. */
const KEY = '00000000-0000-4000-8000-00000000beef';
const SIGNATURE = '5'.repeat(88);

const reply = (body: string, status = 200): FakeReply => ({
  status,
  text: (id) => body.replace('"id":ID', `"id":${String(id)}`),
});
const result = (value: string) => reply(`{"jsonrpc":"2.0","result":${value},"id":ID}`);
const error = (code: number, data?: string) =>
  reply(
    `{"jsonrpc":"2.0","error":{"code":${String(code)},"message":"secret text"${
      data === undefined ? '' : `,"data":${data}`
    }},"id":ID}`,
  );

function chainWith(replies: FakeReply[], signal?: AbortSignal) {
  const fake = fakeFetch(replies);
  // A 'hang' reply never answers, so only this timeout ends it: kept short.
  const options = { apiKey: KEY, fetch: fake.fetch, timeoutMs: 20 };
  const chain = createServerChain(signal === undefined ? options : { ...options, signal });
  return { chain, calls: fake.calls };
}

async function failureOf(promise: Promise<unknown>): Promise<string> {
  const thrown: unknown = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  return thrown instanceof ServerRpcError ? thrown.failure : 'no ServerRpcError';
}

describe('the server’s RPC', () => {
  it('sends the key in a header only, to the fixed Helius URL', async () => {
    const { chain, calls } = chainWith([result('{"absoluteSlot":500,"blockHeight":400}')]);
    expect(await chain.finalizedPoint()).toEqual({ height: 400n, slot: 500n });
    expect(calls[0]?.url).toBe(SERVER_RPC_URL);
    expect(calls[0]?.url).not.toContain(KEY);
    expect(new Headers(calls[0]?.init.headers).get('x-api-key')).toBe(KEY);
    expect(calls[0]?.body).toMatchObject({
      method: 'getEpochInfo',
      params: [{ commitment: 'finalized' }],
    });
  });

  it('fails with a fixed word that carries nothing the provider sent', async () => {
    const http = chainWith([reply('{"secret":"text"}', 500)]).chain.finalizedPoint();
    expect(await failureOf(http)).toBe('refused');
    const rpc = chainWith([error(-32005)]).chain.finalizedPoint();
    const thrown = await rpc.catch((reason: unknown) => reason);
    expect(thrown).toBeInstanceOf(ServerRpcError);
    expect((thrown as Error).message).not.toContain('secret');
    expect(await failureOf(chainWith(['network-error']).chain.finalizedPoint())).toBe(
      'unreachable',
    );
    expect(await failureOf(chainWith([result('{"blockHeight":1}')]).chain.finalizedPoint())).toBe(
      'malformed',
    );
    const otherId = reply('{"jsonrpc":"2.0","result":{"absoluteSlot":1,"blockHeight":1},"id":0}');
    expect(await failureOf(chainWith([otherId]).chain.finalizedPoint())).toBe('malformed');
  });
});

describe('signatureStatus', () => {
  const statuses = (entry: string) =>
    result(`{"context":{"apiVersion":"3.0.11","slot":9000},"value":[${entry}]}`);

  it('asks with the history searched, and says not found with the slot the node answered at', async () => {
    const { chain, calls } = chainWith([statuses('null')]);
    expect(await chain.signatureStatus(SIGNATURE)).toEqual({
      state: 'not_found',
      contextSlot: 9000n,
    });
    expect(calls[0]?.body.params).toEqual([[SIGNATURE], { searchTransactionHistory: true }]);
  });

  it('is finalized only at finalized: processed and confirmed are pending', async () => {
    for (const level of ['processed', 'confirmed']) {
      const entry = `{"slot":7,"confirmations":1,"err":null,"status":{"Ok":null},"confirmationStatus":"${level}"}`;
      expect(await chainWith([statuses(entry)]).chain.signatureStatus(SIGNATURE)).toEqual({
        state: 'pending',
      });
    }
    const ok = `{"slot":7,"confirmations":null,"err":null,"status":{"Ok":null},"confirmationStatus":"finalized"}`;
    expect(await chainWith([statuses(ok)]).chain.signatureStatus(SIGNATURE)).toEqual({
      state: 'finalized',
      slot: 7n,
      failed: false,
    });
    const failed = `{"slot":8,"confirmations":null,"err":{"InstructionError":[0,"Custom"]},"status":{"Err":{}},"confirmationStatus":"finalized"}`;
    expect(await chainWith([statuses(failed)]).chain.signatureStatus(SIGNATURE)).toEqual({
      state: 'finalized',
      slot: 8n,
      failed: true,
    });
  });
});

describe('a read whose answer is lost', () => {
  const height = result('{"absoluteSlot":20,"blockHeight":19}');

  it.each(['network-error', 'hang'] as const)('is asked for once more (%s)', async (lost) => {
    const { chain, calls } = chainWith([lost, height]);
    expect((await chain.finalizedPoint()).height).toBe(19n);
    expect(calls).toHaveLength(2);
  });

  it('is given up on when the second is lost too', async () => {
    const { chain, calls } = chainWith(['network-error', 'network-error', height]);
    expect(await failureOf(chain.finalizedPoint())).toBe('unreachable');
    expect(calls).toHaveLength(2);
  });

  it('is not asked for again once the request that wanted it has ended', async () => {
    const { chain, calls } = chainWith(['network-error', height], AbortSignal.abort());
    expect(await failureOf(chain.finalizedPoint())).toBe('unreachable');
    expect(calls).toHaveLength(1);
  });

  it('is the only thing asked for again: a send is never sent twice', async () => {
    const { chain, calls } = chainWith(['network-error', result(`"${SIGNATURE}"`)]);
    expect(await chain.sendTransaction('AQID')).toBe('unknown');
    expect(calls).toHaveLength(1);
  });
});

describe.each<[string, FakeReply]>([
  ['a node behind the slot it was asked to be at', { text: behindAnswer }],
  ['too many requests this second', { status: 429, text: () => 'slow down' }],
])('%s', (_name, notNow) => {
  const height = result('{"absoluteSlot":20,"blockHeight":19}');
  function patiently(replies: FakeReply[]) {
    const fake = fakeFetch(replies);
    const waits: number[] = [];
    const pause = (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    };
    return {
      chain: createServerChain({ apiKey: KEY, fetch: fake.fetch, pause }),
      calls: fake.calls,
      waits,
    };
  }

  it('is asked again after a moment', async () => {
    const { chain, calls, waits } = patiently([notNow, height]);
    expect((await chain.finalizedPoint()).height).toBe(19n);
    expect(calls).toHaveLength(2);
    expect(waits).toEqual(ASK_AGAIN_PAUSES_MS.slice(0, 1));
  });

  it('is a refusal once it has had every chance', async () => {
    const { chain, calls } = patiently([notNow, ...ASK_AGAIN_PAUSES_MS.map(() => notNow), height]);
    expect(await failureOf(chain.finalizedPoint())).toBe('refused');
    expect(calls).toHaveLength(ASK_AGAIN_PAUSES_MS.length + 1);
  });

  it.each<[string, FakeReply]>([
    ['a JSON-RPC error', error(-32005)],
    ['an HTTP error', reply('no', 403)],
  ])('is not how another refusal is met: %s', async (_refusal, refusal) => {
    const { chain, calls, waits } = patiently([refusal, height]);
    expect(await failureOf(chain.finalizedPoint())).toBe('refused');
    expect(calls).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it('never has a send sent twice', async () => {
    const { chain, calls, waits } = patiently([notNow, result(`"${SIGNATURE}"`)]);
    expect(await chain.sendTransaction('AQID')).toBe('unknown');
    expect(calls).toHaveLength(1);
    expect(waits).toEqual([]);
  });
});

describe('sendTransaction', () => {
  const WIRE = 'AQID';

  it('is accepted when the node returns the signature, posted once with preflight on', async () => {
    const { chain, calls } = chainWith([result(`"${SIGNATURE}"`)]);
    expect(await chain.sendTransaction(WIRE)).toBe('accepted');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body.params).toEqual([
      WIRE,
      { encoding: 'base64', preflightCommitment: 'confirmed' },
    ]);
  });

  it('is rejected only for a preflight failure carrying the simulation’s error', async () => {
    const preflight = error(-32002, '{"err":"BlockhashNotFound","logs":[],"accounts":null}');
    expect(await chainWith([preflight]).chain.sendTransaction(WIRE)).toBe('rejected');
    const custom = error(-32002, '{"err":{"InstructionError":[1,{"Custom":1}]},"logs":[]}');
    expect(await chainWith([custom]).chain.sendTransaction(WIRE)).toBe('rejected');
  });

  it('counts a node’s "already processed" as accepted', async () => {
    const processed = error(-32002, '{"err":"AlreadyProcessed","logs":[]}');
    expect(await chainWith([processed]).chain.sendTransaction(WIRE)).toBe('accepted');
  });

  it('is unknown after anything unclear, and is never posted twice', async () => {
    const unclear: FakeReply[][] = [
      [error(-32002)],
      [error(-32002, '{"err":null}')],
      [error(-32003)],
      [error(-32005)],
      [reply('{"jsonrpc":"2.0","error":{"code":-32002,"message":"x"},"id":null}', 503)],
      ['network-error'],
      ['hang'],
      [reply('not json')],
    ];
    for (const replies of unclear) {
      const { chain, calls } = chainWith(replies);
      expect(await chain.sendTransaction(WIRE)).toBe('unknown');
      expect(calls).toHaveLength(1);
    }
  });

  it('still sends when the request that asked has gone: the claim is already committed', async () => {
    const gone = AbortSignal.abort();
    const point = result('{"absoluteSlot":500,"blockHeight":400}');
    const { chain, calls } = chainWith([result(`"${SIGNATURE}"`), point], gone);
    expect(await chain.sendTransaction(WIRE)).toBe('accepted');
    expect(calls[0]?.init.signal?.aborted).toBe(false);
    // A read is stopped with the request: fetch gets the request's aborted signal.
    await chain.finalizedPoint();
    expect(calls[1]?.init.signal?.aborted).toBe(true);
  });
});

describe('the swap search’s transaction read', () => {
  const swapChainWith = (replies: FakeReply[]) => {
    const fake = fakeFetch(replies);
    const chain = createSwapServerChain({ apiKey: KEY, fetch: fake.fetch, timeoutMs: 20 });
    return { chain, calls: fake.calls };
  };

  it('asks for version 1 at most; another version than issued is never ours, an unknown one malformed', async () => {
    const other = result('{"slot":42,"version":1,"transaction":["AQ","base64"],"meta":null}');
    const { chain, calls } = swapChainWith([other]);
    expect(await chain.finalizedTransaction(SIGNATURE)).toEqual({ otherVersion: 1n });
    expect(calls[0]?.body.params).toEqual([
      SIGNATURE,
      { commitment: 'finalized', encoding: 'base64', maxSupportedTransactionVersion: 1 },
    ]);
    const unknown = result('{"slot":42,"version":2,"transaction":["AQ","base64"],"meta":null}');
    const failure = failureOf(swapChainWith([unknown]).chain.finalizedTransaction(SIGNATURE));
    expect(await failure).toBe('malformed');
  });
});

describe('archivedTransaction', () => {
  it('reads getTransaction at finalized: absent, or landed with whether it failed', async () => {
    const { chain, calls } = chainWith([result('null')]);
    expect(await chain.archivedTransaction(SIGNATURE)).toEqual({ state: 'absent' });
    expect(calls[0]?.body).toMatchObject({
      method: 'getTransaction',
      params: [
        SIGNATURE,
        { commitment: 'finalized', encoding: 'base64', maxSupportedTransactionVersion: 0 },
      ],
    });
    const landed = result(
      '{"slot":42,"blockTime":1,"meta":{"err":null,"fee":5000},"transaction":["AQ","base64"]}',
    );
    expect(await chainWith([landed]).chain.archivedTransaction(SIGNATURE)).toEqual({
      state: 'finalized',
      slot: 42n,
      failed: false,
    });
    const noMeta = result('{"slot":42,"meta":null}');
    expect(await failureOf(chainWith([noMeta]).chain.archivedTransaction(SIGNATURE))).toBe(
      'malformed',
    );
  });
});
