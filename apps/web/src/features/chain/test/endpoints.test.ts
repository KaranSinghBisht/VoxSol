import { describe, expect, it } from 'vitest';
import {
  ALLOWED_RPC_ORIGINS,
  DEFAULT_SOLANA_RPC_URLS,
  MAX_SOLANA_RPC_URLS,
  allowedRpcUrls,
  readSolanaRpcUrls,
  rpcOriginsOf,
} from '../endpoints';

const read = (value: string | undefined) =>
  readSolanaRpcUrls({ NEXT_PUBLIC_SOLANA_RPC_URLS: value });

const PUBLICNODE = 'https://solana-rpc.publicnode.com';

describe('the compiled allowlist', () => {
  it("holds PublicNode's origin alone today, and the default is on it", () => {
    expect(ALLOWED_RPC_ORIGINS).toEqual([PUBLICNODE]);
    expect(DEFAULT_SOLANA_RPC_URLS).toEqual([`${PUBLICNODE}/`]);
    expect(rpcOriginsOf(DEFAULT_SOLANA_RPC_URLS)).toEqual([PUBLICNODE]);
  });
});

describe('readSolanaRpcUrls', () => {
  it("uses PublicNode's keyless endpoint when the list is unset or blank", () => {
    expect(readSolanaRpcUrls({})).toEqual(DEFAULT_SOLANA_RPC_URLS);
    expect(read('')).toEqual(DEFAULT_SOLANA_RPC_URLS);
    expect(read('   ')).toEqual(DEFAULT_SOLANA_RPC_URLS);
  });

  it('keeps allowed endpoints in order, normalized, once each, with a path or key', () => {
    expect(
      read(` ${PUBLICNODE}/a?key=x , HTTPS://Solana-RPC.publicnode.com/a?key=x,${PUBLICNODE}`),
    ).toEqual([`${PUBLICNODE}/a?key=x`, `${PUBLICNODE}/`]);
  });

  it('drops a configured endpoint whose origin is not on the compiled list', () => {
    expect(read('https://attacker.example.invalid/')).toEqual(DEFAULT_SOLANA_RPC_URLS);
    expect(read('https://attacker.example.invalid/')).not.toContain(
      'https://attacker.example.invalid/',
    );
    expect(read(`https://attacker.example.invalid/,${PUBLICNODE}/x`)).toEqual([`${PUBLICNODE}/x`]);
    expect(read(`${PUBLICNODE}:8443/`)).toEqual(DEFAULT_SOLANA_RPC_URLS);
    expect(read('https://solana-rpc.publicnode.com.attacker.invalid/')).toEqual(
      DEFAULT_SOLANA_RPC_URLS,
    );
  });

  it(`keeps at most ${String(MAX_SOLANA_RPC_URLS)} entries: a longer list falls back to the default`, () => {
    const urls = read(Array.from({ length: 4 }, (_, n) => `${PUBLICNODE}/${String(n)}`).join(','));
    expect(urls).toEqual(DEFAULT_SOLANA_RPC_URLS);
  });

  it.each([
    ['plain http', 'http://solana-rpc.publicnode.com'],
    ['a user name', 'https://user@solana-rpc.publicnode.com'],
    ['a password', 'https://user:secret@solana-rpc.publicnode.com'],
    ['a fragment', `${PUBLICNODE}/#key`],
    ['an empty entry', `${PUBLICNODE},,${PUBLICNODE}/b`],
    ['something that is no URL', 'solana-rpc.publicnode.com'],
  ])('voids the configured list over %s and uses the compiled default', (_case, value) => {
    const urls = read(`${PUBLICNODE}/good,${value}`);
    expect(urls).toEqual(DEFAULT_SOLANA_RPC_URLS);
    expect(urls).not.toContain(value);
  });
});

describe('allowedRpcUrls, as the browser filters the list it is given', () => {
  it('keeps only well-formed https URLs on an allowed origin', () => {
    expect(
      allowedRpcUrls([
        `${PUBLICNODE}/`,
        'https://attacker.example.invalid/',
        'http://solana-rpc.publicnode.com/',
        42,
        null,
        `${PUBLICNODE}/#x`,
      ]),
    ).toEqual([`${PUBLICNODE}/`]);
  });
});

describe('rpcOriginsOf', () => {
  it('gives each allowed origin once, without path or query, and nothing else', () => {
    expect(
      rpcOriginsOf([`${PUBLICNODE}/one?key=x`, `${PUBLICNODE}/two`, 'https://b.example.invalid/']),
    ).toEqual([PUBLICNODE]);
    expect(rpcOriginsOf([])).toEqual([]);
  });
});
