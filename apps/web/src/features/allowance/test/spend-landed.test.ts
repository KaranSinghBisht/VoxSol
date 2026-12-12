import { readFileSync } from 'node:fs';
import { getAddressDecoder } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { landedRefusal, type Landed, type ProvenAsk } from '../server/landed';
import { parseClaimedTransaction } from '../server/landed-parse';

const ROOT = getAddressDecoder().decode(new Uint8Array(32).fill(3));
const SWIG = getAddressDecoder().decode(new Uint8Array(32).fill(4));
const CONTACT = getAddressDecoder().decode(new Uint8Array(32).fill(5));
const OTHER = getAddressDecoder().decode(new Uint8Array(32).fill(6));
const USDC = address(TOKENS.USDC.mint);
const USDT = address(TOKENS.USDT.mint);
const SOL = address(TOKENS.SOL.mint);

function ask(patch: Partial<ProvenAsk> = {}): ProvenAsk {
  return {
    kind: 'send',
    amount: '1',
    unit: 'token',
    token: 'USDC',
    from: null,
    to: null,
    contact: CONTACT,
    wallet: ROOT,
    baseUnits: 1_000_000n,
    claimedAt: 0,
    ...patch,
  };
}

function landed(patch: Partial<Landed> = {}): Landed {
  return {
    succeeded: true,
    root: ROOT,
    swigWallet: SWIG,
    tokens: [],
    sol: [],
    blockTime: 0,
    ...patch,
  };
}

describe('a finalized signature', () => {
  it('refuses each way the chain can fail to be the ask', () => {
    expect(landedRefusal(ask(), landed({ succeeded: false }))).toBe('failed');
    expect(landedRefusal(ask(), landed({ swigWallet: null }))).toBe('not_swig');
    expect(landedRefusal(ask(), landed({ root: null }))).toBe('not_swig');
    expect(landedRefusal(ask(), landed({ root: OTHER }))).toBe('wrong_root');
    expect(landedRefusal(ask({ unit: 'inr' }), landed())).toBe('send_miss');
    expect(landedRefusal(ask({ unit: 'usd' }), landed())).toBe('send_miss');
    expect(landedRefusal(ask({ contact: null }), landed())).toBe('send_miss');
    expect(
      landedRefusal(
        ask(),
        landed({
          tokens: [
            { owner: CONTACT, mint: USDC, delta: 1_000_000n },
            { owner: SWIG, mint: USDC, delta: -999_999n },
          ],
        }),
      ),
    ).toBe('send_miss');
    expect(
      landedRefusal(
        ask({ kind: 'swap', token: null, from: 'USDC', to: 'USDT', contact: null }),
        landed({ tokens: [{ owner: SWIG, mint: USDC, delta: -1n }] }),
      ),
    ).toBe('swap_miss');
  });

  it('accepts a token send, a sol send, and a swap that moved the right way', () => {
    expect(
      landedRefusal(
        ask(),
        landed({
          tokens: [
            { owner: CONTACT, mint: USDC, delta: 1_000_000n },
            { owner: SWIG, mint: USDC, delta: -1_000_000n },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      landedRefusal(
        ask({ token: 'SOL', unit: 'inr', amount: '0.001', baseUnits: 1_000_000n }),
        landed({
          tokens: [
            { owner: CONTACT, mint: SOL, delta: 1_000_000n },
            { owner: SWIG, mint: SOL, delta: -1_000_000n },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      landedRefusal(
        ask({ token: 'SOL', baseUnits: 1_000_000n }),
        landed({
          sol: [{ account: SWIG, delta: -5_000n }],
          tokens: [
            { owner: CONTACT, mint: SOL, delta: 1_000_000n },
            { owner: SWIG, mint: SOL, delta: -1_000_000n },
          ],
        }),
      ),
    ).toBe('send_miss');
    expect(
      landedRefusal(
        ask({ unit: 'inr', amount: '200' }),
        landed({
          tokens: [
            { owner: CONTACT, mint: USDC, delta: 1_000_000n },
            { owner: SWIG, mint: USDC, delta: -1_000_000n },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      landedRefusal(
        ask({ unit: 'usd', amount: '1' }),
        landed({
          tokens: [
            { owner: CONTACT, mint: USDC, delta: 1_000_000n },
            { owner: SWIG, mint: USDC, delta: -1_000_000n },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      landedRefusal(
        ask({ kind: 'swap', token: null, from: 'SOL', to: 'USDC', contact: null, baseUnits: 2n }),
        landed({
          sol: [{ account: SWIG, delta: -1n }],
          tokens: [
            { owner: SWIG, mint: SOL, delta: -1n },
            { owner: SWIG, mint: USDC, delta: 2n },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      landedRefusal(
        ask({
          kind: 'swap',
          token: null,
          from: 'USDC',
          to: 'USDT',
          contact: null,
          baseUnits: 100_000_000n,
        }),
        landed({
          tokens: [
            { owner: SWIG, mint: USDC, delta: -1n },
            { owner: SWIG, mint: USDT, delta: 2n },
          ],
        }),
      ),
    ).toBe('swap_miss');
  });

  it('refuses a signature that landed before the claim, allowing two minutes of skew', () => {
    const claimedAt = 1_700_000_000;
    const paid = ask({ claimedAt });
    const moved = landed({
      blockTime: claimedAt,
      tokens: [
        { owner: CONTACT, mint: USDC, delta: 1_000_000n },
        { owner: SWIG, mint: USDC, delta: -1_000_000n },
      ],
    });
    expect(landedRefusal(paid, { ...moved, blockTime: claimedAt - 120 })).toBeNull();
    expect(landedRefusal(paid, { ...moved, blockTime: claimedAt - 121 })).toBe('too_old');
    expect(landedRefusal(paid, { ...moved, blockTime: null })).toBe('too_old');
  });

  it('keeps the landed block time for the chain check', () => {
    const source = readFileSync(new URL('../server/landed-read.ts', import.meta.url), 'utf8');
    expect(source.split('blockTime: parsed.blockTime').length - 1).toBe(2);
  });

  it('reads a version 1 transaction instead of calling it another version', () => {
    const body = {
      version: 1n,
      meta: {
        err: null,
        preBalances: [5_000n],
        postBalances: [0n],
        preTokenBalances: [],
        postTokenBalances: [],
        loadedAddresses: { writable: [], readonly: [] },
      },
      transaction: {
        message: {
          accountKeys: [ROOT],
          header: {
            numRequiredSignatures: 1n,
            numReadonlySignedAccounts: 0n,
            numReadonlyUnsignedAccounts: 0n,
          },
          instructions: [],
          transactionConfig: {},
        },
      },
    };
    const parsed = parseClaimedTransaction(body);
    expect(parsed?.version).toBe(1);
    expect(parseClaimedTransaction({ ...body, blockTime: 1_700_000_000n })?.blockTime).toBe(
      1_700_000_000,
    );
    expect(parsed?.blockTime).toBeNull();
    expect(parseClaimedTransaction({ ...body, version: 2n })).toBeNull();
  });
});
