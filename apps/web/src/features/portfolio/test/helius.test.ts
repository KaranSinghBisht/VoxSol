import { address } from '@solana/kit';
import { describe, expect, it, vi } from 'vitest';
import { TOKENS } from '../tokens';
import { fetchWalletBalances } from '../server/helius';
import type { Fetch } from '../server/upstream';
import { jsonBodyOf, upstreamFailure as failure, urlOf } from './upstream-helpers';

const KEY = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const WALLET = address('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU');
const RPC_URL = 'https://mainnet.helius-rpc.com/';
const TRACKED = [TOKENS.SOL.mint, TOKENS.USDC.mint, TOKENS.USDT.mint];

function tokenAccount(mint: string, amount: string) {
  const tokenAmount = { amount, decimals: 6, uiAmount: null, uiAmountString: amount };
  return {
    pubkey: 'placeholder',
    account: {
      lamports: 2039280,
      owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      data: {
        program: 'spl-token',
        parsed: {
          type: 'account',
          info: { mint, owner: WALLET, state: 'initialized', tokenAmount },
        },
        space: 165,
      },
    },
  };
}

const SLOT = { context: { slot: 1 } };

interface RpcRequest {
  readonly method: string;
  readonly params: readonly unknown[];
}

/** Answers getBalance, and getTokenAccountsByOwner by the mint each call asks about. */
function heliusAnswering(answers: {
  balance: unknown;
  byMint?: Readonly<Record<string, unknown>>;
}) {
  return vi.fn<Fetch>((_url, init) => {
    const { method, params } = jsonBodyOf(init) as RpcRequest;
    if (method === 'getBalance') return Promise.resolve(Response.json(rpc(answers.balance)));
    const { mint } = params[1] as { mint: string };
    const result = answers.byMint?.[mint] ?? { ...SLOT, value: [] };
    return Promise.resolve(Response.json(rpc(result)));
  });
}

function rpc(result: unknown) {
  return { jsonrpc: '2.0', id: 1, result };
}

function headerOf(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

describe('fetchWalletBalances: what it reads', () => {
  it('reads the SOL balance and each tracked mint, as bigints', async () => {
    const fetchImpl = heliusAnswering({
      balance: { ...SLOT, value: 1_500_000_000 },
      byMint: {
        [TOKENS.USDC.mint]: { ...SLOT, value: [tokenAccount(TOKENS.USDC.mint, '12345678')] },
        [TOKENS.SOL.mint]: {
          ...SLOT,
          value: [tokenAccount(TOKENS.SOL.mint, '18446744073709551623')],
        },
      },
    });
    await expect(fetchWalletBalances(WALLET, { apiKey: KEY, fetch: fetchImpl })).resolves.toEqual({
      lamports: 1_500_000_000n,
      tokenAccounts: [
        { mint: TOKENS.SOL.mint, amount: 18_446_744_073_709_551_623n },
        { mint: TOKENS.USDC.mint, amount: 12_345_678n },
      ],
    });
  });

  it('asks Helius mainnet once for the balance and once per tracked mint, confirmed', async () => {
    const fetchImpl = heliusAnswering({ balance: { ...SLOT, value: 0 } });
    await fetchWalletBalances(WALLET, { apiKey: KEY, fetch: fetchImpl });

    const bodies = fetchImpl.mock.calls.map(([, init]) => jsonBodyOf(init));
    expect(bodies).toEqual([
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'getBalance',
        params: [WALLET, { commitment: 'confirmed' }],
      },
      ...TRACKED.map((mint) => ({
        jsonrpc: '2.0',
        id: 1,
        method: 'getTokenAccountsByOwner',
        params: [WALLET, { mint }, { commitment: 'confirmed', encoding: 'jsonParsed' }],
      })),
    ]);
  });

  it('accepts a balance past 2^53 lamports, which JSON can only approximate', async () => {
    const fetchImpl = heliusAnswering({ balance: { ...SLOT, value: 2 ** 60 } });
    const balances = await fetchWalletBalances(WALLET, { apiKey: KEY, fetch: fetchImpl });
    expect(balances.lamports).toBe(2n ** 60n);
  });
});

describe('fetchWalletBalances: the key', () => {
  it('sends the key in the x-api-key header and never in the URL', async () => {
    const fetchImpl = heliusAnswering({ balance: { ...SLOT, value: 0 } });
    await fetchWalletBalances(WALLET, { apiKey: KEY, fetch: fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(1 + TRACKED.length);
    for (const [url, init] of fetchImpl.mock.calls) {
      expect(urlOf(url)).toBe(RPC_URL);
      expect(init?.method).toBe('POST');
      expect(headerOf(init, 'x-api-key')).toBe(KEY);
    }
  });

  it('never puts the key in an error, even for a rejected key', async () => {
    const fetchImpl = vi.fn<Fetch>(() =>
      Promise.resolve(new Response(`invalid api-key=${KEY}`, { status: 401 })),
    );
    const error = await failure(fetchWalletBalances(WALLET, { apiKey: KEY, fetch: fetchImpl }));
    expect(error.message).toBe('helius status: HTTP 401');
    expect(String(error.stack)).not.toContain(KEY);
  });
});

describe('fetchWalletBalances: refusals', () => {
  it('reports a JSON-RPC error by its code alone', async () => {
    const fetchImpl = vi.fn<Fetch>(() =>
      Promise.resolve(
        Response.json({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32602, message: `Invalid param: ${WALLET} ${KEY}` },
        }),
      ),
    );
    const error = await failure(fetchWalletBalances(WALLET, { apiKey: KEY, fetch: fetchImpl }));
    expect(error.failure).toBe('rpc');
    expect(error.message).toMatch(
      /^helius rpc: (getBalance|getTokenAccountsByOwner) error -32602$/,
    );
  });

  it.each([
    ['a code outside the range JSON-RPC reserves', 123_456_789],
    ['a code that is not whole', -32000.5],
  ])('reports %s without the number', async (_label, code) => {
    const fetchImpl = vi.fn<Fetch>(() =>
      Promise.resolve(Response.json({ jsonrpc: '2.0', id: 1, error: { code } })),
    );
    const error = await failure(fetchWalletBalances(WALLET, { apiKey: KEY, fetch: fetchImpl }));
    expect(error.message).toMatch(
      /^helius rpc: (getBalance|getTokenAccountsByOwner) error outside the JSON-RPC range$/,
    );
  });

  it.each([
    ['a fractional balance', { ...SLOT, value: 1.5 }, undefined],
    ['a negative balance', { ...SLOT, value: -1 }, undefined],
    [
      'a token amount that is not digits',
      { ...SLOT, value: 0 },
      { [TOKENS.USDC.mint]: { ...SLOT, value: [tokenAccount(TOKENS.USDC.mint, '1.5')] } },
    ],
    [
      'an account that was not parsed',
      { ...SLOT, value: 0 },
      { [TOKENS.USDT.mint]: { ...SLOT, value: [{ account: { data: ['AAAA', 'base64'] } }] } },
    ],
  ])('refuses %s', async (_label, balance, byMint) => {
    const fetchImpl = heliusAnswering({ balance, byMint });
    const error = await failure(fetchWalletBalances(WALLET, { apiKey: KEY, fetch: fetchImpl }));
    expect(error.failure).toBe('shape');
  });
});
