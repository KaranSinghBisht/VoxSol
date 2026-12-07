import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SOLANA_RPC_URLS,
  MAX_SOLANA_RPC_URLS,
  readSolanaRpcUrls,
  rpcOriginsOf,
} from '../endpoints';

const read = (value: string | undefined) =>
  readSolanaRpcUrls({ NEXT_PUBLIC_SOLANA_RPC_URLS: value });

describe('readSolanaRpcUrls', () => {
  it("uses PublicNode's keyless endpoint when the list is unset or blank", () => {
    expect(DEFAULT_SOLANA_RPC_URLS).toEqual(['https://solana-rpc.publicnode.com/']);
    expect(readSolanaRpcUrls({})).toEqual(DEFAULT_SOLANA_RPC_URLS);
    expect(read('')).toEqual(DEFAULT_SOLANA_RPC_URLS);
    expect(read('   ')).toEqual(DEFAULT_SOLANA_RPC_URLS);
  });

  it('reads a comma-separated list in order, normalized, without repeats', () => {
    expect(
      read(
        ' https://A.example.invalid/rpc , https://b.example.invalid/?key=x,https://a.example.invalid/rpc',
      ),
    ).toEqual(['https://a.example.invalid/rpc', 'https://b.example.invalid/?key=x']);
  });

  it(`keeps at most ${String(MAX_SOLANA_RPC_URLS)} endpoints: a longer list is refused whole`, () => {
    const four = ['a', 'b', 'c', 'd'].map((name) => `https://${name}.example.invalid`).join(',');
    expect(read(four)).toEqual([]);
  });

  it.each([
    ['plain http', 'http://rpc.example.invalid'],
    ['a user name', 'https://user@rpc.example.invalid'],
    ['a password', 'https://user:secret@rpc.example.invalid'],
    ['a fragment', 'https://rpc.example.invalid/#key'],
    ['a host that would break the policy', 'https://rpc;script-src.example.invalid'],
    ['an empty entry', 'https://rpc.example.invalid,,https://b.example.invalid'],
    ['something that is no URL', 'solana-rpc.publicnode.com'],
    ['a websocket URL', 'wss://rpc.example.invalid'],
  ])('refuses the whole list over %s, so the check fails closed', (_case, value) => {
    expect(read(`https://good.example.invalid,${value}`)).toEqual([]);
  });
});

describe('rpcOriginsOf', () => {
  it('gives each distinct origin once, in order, without path or query', () => {
    expect(
      rpcOriginsOf([
        'https://a.example.invalid/one?key=x',
        'https://a.example.invalid/two',
        'https://b.example.invalid:8443/',
      ]),
    ).toEqual(['https://a.example.invalid', 'https://b.example.invalid:8443']);
  });

  it('gives no origin for no endpoint', () => {
    expect(rpcOriginsOf([])).toEqual([]);
  });
});
