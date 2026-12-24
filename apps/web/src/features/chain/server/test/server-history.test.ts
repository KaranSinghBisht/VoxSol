import { describe, expect, it } from 'vitest';
import { SERVER_RPC_URL, ServerRpcError } from '../server-rpc';
import { signaturesForAddress, transactionForHistory } from '../server-history';
import { fakeFetch, type FakeReply } from '../../test/recorded';

/** A made-up key in Helius's shape: not anyone's. */
const KEY = '00000000-0000-4000-8000-00000000beef';
const ACCOUNT = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';
const SENDER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const SIGNATURE =
  '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW';
const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const result = (value: string): FakeReply => ({
  text: (id) => `{"jsonrpc":"2.0","result":${value},"id":${String(id)}}`,
});
const rpcError = (code: number): FakeReply => ({
  text: (id) =>
    `{"jsonrpc":"2.0","error":{"code":${String(code)},"message":"secret"},"id":${String(id)}}`,
});

function options(replies: FakeReply[]) {
  const fake = fakeFetch(replies);
  return { options: { apiKey: KEY, fetch: fake.fetch }, calls: fake.calls };
}

async function thrown(promise: Promise<unknown>): Promise<string> {
  const reason: unknown = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  return reason instanceof ServerRpcError ? reason.failure : 'no ServerRpcError';
}

describe('signaturesForAddress', () => {
  it('asks Helius, key in a header, for finalized signatures before a position, at most the limit', async () => {
    const entry = `{"signature":"${SIGNATURE}","slot":312000000,"err":null,"memo":null,"blockTime":1765190000,"confirmationStatus":"finalized"}`;
    const { options: rpc, calls } = options([result(`[${entry}]`)]);
    const list = await signaturesForAddress(rpc, ACCOUNT, { before: SIGNATURE, limit: 25 });
    expect(list).toEqual([
      { signature: SIGNATURE, slot: 312_000_000n, failed: false, blockTime: 1_765_190_000n },
    ]);
    expect(calls[0]?.url).toBe(SERVER_RPC_URL);
    expect(calls[0]?.url).not.toContain(KEY);
    expect(new Headers(calls[0]?.init.headers).get('x-api-key')).toBe(KEY);
    expect(calls[0]?.body).toMatchObject({
      method: 'getSignaturesForAddress',
      params: [ACCOUNT, { commitment: 'finalized', limit: 25, before: SIGNATURE }],
    });
  });

  it('marks a failed transaction and a missing block time', async () => {
    const entry = `{"signature":"${SIGNATURE}","slot":1,"err":{"InstructionError":[0,"Custom"]},"blockTime":null}`;
    const { options: rpc } = options([result(`[${entry}]`)]);
    expect(await signaturesForAddress(rpc, ACCOUNT, { before: null, limit: 1 })).toEqual([
      { signature: SIGNATURE, slot: 1n, failed: true, blockTime: null },
    ]);
  });

  it('refuses more entries than asked for, an error, or a malformed list', async () => {
    const entry = `{"signature":"${SIGNATURE}","slot":1,"err":null,"blockTime":1}`;
    expect(
      await thrown(
        signaturesForAddress(options([result(`[${entry},${entry}]`)]).options, ACCOUNT, {
          before: null,
          limit: 1,
        }),
      ),
    ).toBe('malformed');
    expect(
      await thrown(
        signaturesForAddress(options([rpcError(-32005)]).options, ACCOUNT, {
          before: null,
          limit: 1,
        }),
      ),
    ).toBe('refused');
    expect(
      await thrown(
        signaturesForAddress(options([result('[{"signature":"x"}]')]).options, ACCOUNT, {
          before: null,
          limit: 1,
        }),
      ),
    ).toBe('malformed');
    expect(
      await thrown(
        signaturesForAddress(options(['network-error']).options, ACCOUNT, {
          before: null,
          limit: 1,
        }),
      ),
    ).toBe('unreachable');
  });
});

/** A v0 USDC transfer to ACCOUNT's token account, as getTransaction answers at encoding json. */
const TRANSFER = `{
  "slot": 312000001, "blockTime": 1765190001, "version": 0,
  "meta": {
    "err": null, "fee": 5000,
    "preBalances": [100000000, 2039280, 2039280, 1],
    "postBalances": [99995000, 2039280, 2039280, 1],
    "preTokenBalances": [
      {"accountIndex": 1, "mint": "${MINT}", "owner": "${SENDER}", "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "uiTokenAmount": {"amount": "5000000", "decimals": 6, "uiAmount": 5.0, "uiAmountString": "5"}},
      {"accountIndex": 2, "mint": "${MINT}", "owner": "${ACCOUNT}", "uiTokenAmount": {"amount": "0", "decimals": 6, "uiAmount": null, "uiAmountString": "0"}}
    ],
    "postTokenBalances": [
      {"accountIndex": 1, "mint": "${MINT}", "owner": "${SENDER}", "uiTokenAmount": {"amount": "3500000", "decimals": 6, "uiAmount": 3.5, "uiAmountString": "3.5"}},
      {"accountIndex": 2, "mint": "${MINT}", "owner": "${ACCOUNT}", "uiTokenAmount": {"amount": "1500000", "decimals": 6, "uiAmount": 1.5, "uiAmountString": "1.5"}}
    ],
    "loadedAddresses": {"writable": [], "readonly": ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"]}
  },
  "transaction": {
    "signatures": ["${SIGNATURE}"],
    "message": {
      "accountKeys": ["${SENDER}", "${SENDER}", "${ACCOUNT}"],
      "header": {"numRequiredSignatures": 1, "numReadonlySignedAccounts": 0, "numReadonlyUnsignedAccounts": 0},
      "instructions": [], "recentBlockhash": "11111111111111111111111111111111"
    }
  }
}`;

describe('transactionForHistory', () => {
  it('asks for one finalized transaction, legacy, version 0 or 1, and reads its balances', async () => {
    const { options: rpc, calls } = options([result(TRANSFER)]);
    const read = await transactionForHistory(rpc, SIGNATURE);
    expect(calls[0]?.body).toMatchObject({
      method: 'getTransaction',
      params: [
        SIGNATURE,
        { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 1 },
      ],
    });
    expect(read).toEqual({
      kind: 'found',
      transaction: {
        slot: 312_000_001n,
        failed: false,
        fee: 5_000n,
        accounts: [SENDER, SENDER, ACCOUNT, 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'],
        signerCount: 1,
        signatures: [SIGNATURE],
        preBalances: [100_000_000n, 2_039_280n, 2_039_280n, 1n],
        postBalances: [99_995_000n, 2_039_280n, 2_039_280n, 1n],
        preTokenBalances: [
          { accountIndex: 1, mint: MINT, owner: SENDER, amount: 5_000_000n },
          { accountIndex: 2, mint: MINT, owner: ACCOUNT, amount: 0n },
        ],
        postTokenBalances: [
          { accountIndex: 1, mint: MINT, owner: SENDER, amount: 3_500_000n },
          { accountIndex: 2, mint: MINT, owner: ACCOUNT, amount: 1_500_000n },
        ],
      },
    });
  });

  it('says absent for null, and unreadable for a refusal or parts that don’t fit', async () => {
    expect(await transactionForHistory(options([result('null')]).options, SIGNATURE)).toEqual({
      kind: 'absent',
    });
    expect(await transactionForHistory(options([rpcError(-32015)]).options, SIGNATURE)).toEqual({
      kind: 'unreadable',
    });
    const short = TRANSFER.replace(
      '"postBalances": [99995000, 2039280, 2039280, 1]',
      '"postBalances": [1]',
    );
    expect(await transactionForHistory(options([result(short)]).options, SIGNATURE)).toEqual({
      kind: 'unreadable',
    });
    // Every signer signs: one signature for one signer, no more and no fewer.
    for (const signatures of ['[]', `["${SIGNATURE}", "${SIGNATURE}"]`, '["x"]']) {
      const odd = TRANSFER.replace(`"signatures": ["${SIGNATURE}"]`, `"signatures": ${signatures}`);
      expect(odd).not.toBe(TRANSFER);
      expect(await transactionForHistory(options([result(odd)]).options, SIGNATURE)).toEqual({
        kind: 'unreadable',
      });
    }
    const pastEnd = TRANSFER.replace('"accountIndex": 2,', '"accountIndex": 9,');
    expect(await transactionForHistory(options([result(pastEnd)]).options, SIGNATURE)).toEqual({
      kind: 'unreadable',
    });
  });

  it('throws only when no JSON-RPC answer came back', async () => {
    expect(await thrown(transactionForHistory(options(['network-error']).options, SIGNATURE))).toBe(
      'unreachable',
    );
    expect(
      await thrown(
        transactionForHistory(options([{ status: 500, text: () => '{}' }]).options, SIGNATURE),
      ),
    ).toBe('refused');
  });
});
