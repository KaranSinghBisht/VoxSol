import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it, vi } from 'vitest';
import type { Fetch } from '@/features/portfolio/server/upstream';
import { urlOf } from '@/features/screening/test/fetch-helpers';
import { MINT_ACCOUNTS } from '@/features/token-policy/test/mint-fixtures';
import { heliusMintReader } from '../server/helius-mint-reader';

const HELIUS_KEY = '00000000-0000-4000-8000-000000000000';

function answering(body: unknown, status = 200) {
  return vi.fn<Fetch>(() => Promise.resolve(Response.json(body, { status })));
}

describe('heliusMintReader', () => {
  it('asks getAccountInfo for the mint, jsonParsed and finalized, with the key in a header', async () => {
    const fetchImpl = answering({ jsonrpc: '2.0', id: 1, result: { value: MINT_ACCOUNTS.usdc } });
    const read = heliusMintReader({ apiKey: HELIUS_KEY, fetch: fetchImpl });
    expect(await read(TOKENS.USDC.mint)).toEqual(MINT_ACCOUNTS.usdc);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(urlOf(url)).toBe('https://mainnet.helius-rpc.com/');
    expect(new Headers(init?.headers).get('x-api-key')).toBe(HELIUS_KEY);
    const body = typeof init?.body === 'string' ? init.body : '';
    expect(JSON.parse(body)).toMatchObject({
      method: 'getAccountInfo',
      params: [TOKENS.USDC.mint, { encoding: 'jsonParsed', commitment: 'finalized' }],
    });
  });

  it('gives null for an account that does not exist, which the check calls unreadable', async () => {
    const read = heliusMintReader({
      apiKey: HELIUS_KEY,
      fetch: answering({ jsonrpc: '2.0', id: 1, result: { value: null } }),
    });
    expect(await read(TOKENS.USDC.mint)).toBeNull();
  });

  it('throws a fixed error for an RPC error, an HTTP failure or an odd answer', async () => {
    const answers = [
      answering({ jsonrpc: '2.0', id: 1, error: { code: -32005, message: 'rate limited' } }),
      answering({ error: 'nope' }, 429),
      answering({ jsonrpc: '2.0', id: 1, result: 'not an object' }),
    ];
    for (const fetchImpl of answers) {
      const read = heliusMintReader({ apiKey: HELIUS_KEY, fetch: fetchImpl });
      await expect(read(TOKENS.USDC.mint)).rejects.toMatchObject({ name: 'UpstreamError' });
    }
  });
});
