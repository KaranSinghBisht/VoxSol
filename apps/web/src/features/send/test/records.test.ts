import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import type { StoredSend } from '../server/deps';
import { bandedPrices, ledgerEntry, readRebuild, rebuildJson } from '../server/records';
import { answer, refuse, toResponse } from '../server/result';
import { readStoredSend, type ProposalLike } from '../server/stored-proposal';
import { bytesAddress, TOKEN_ACCOUNT_RENT } from './chain-fixtures';

const PRICES = { usdPrices: { SOL: 80, USDC: 0.5, USDT: null }, inrPerUsd: 90 };

describe('the rebuild JSON', () => {
  it('keeps the prices under their bands, as decimal strings the database accepts, and reads them back', () => {
    const banded = bandedPrices(PRICES);
    expect(banded).toEqual({ usdPrices: { SOL: 80, USDC: 0.9, USDT: null }, inrPerUsd: 90 });
    const json = rebuildJson({ computeUnitPrice: 0n, prices: banded });
    expect(json).toEqual({
      v: 1,
      computeUnitPrice: '0',
      usdPrices: { SOL: '80', USDC: '0.9', USDT: null },
      inrPerUsd: '90',
    });
    expect(readRebuild(JSON.parse(JSON.stringify(json)))).toEqual({
      computeUnitPrice: 0n,
      prices: banded,
    });
  });

  it('refuses a rebuild this version didn’t write', () => {
    expect(readRebuild({ v: 2 })).toBeNull();
    expect(readRebuild({ v: 1, computeUnitPrice: '0', usdPrices: {}, inrPerUsd: '90' })).toBeNull();
    expect(readRebuild(null)).toBeNull();
  });
});

function proposalLike(overrides: Partial<ProposalLike> = {}): ProposalLike {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    status: 'pending',
    bounds: {
      kind: 'send',
      inputMint: TOKENS.USDC.mint,
      inputAmount: '5000000',
      maxFeeLamports: '1000000',
      contactId: 'c0ffee00-0000-4000-8000-000000000001',
      recipientAddress: bytesAddress(2),
    },
    rebuild: rebuildJson({ computeUnitPrice: 0n, prices: bandedPrices(PRICES) }),
    transactionSignature: null,
    failureCode: null,
    expiresAt: new Date('2026-12-07T10:10:00.000Z'),
    ...overrides,
  };
}

describe('readStoredSend', () => {
  it('reads a send proposal as @voxsol/db returns it', () => {
    expect(readStoredSend(proposalLike())).toMatchObject({
      token: 'USDC',
      amount: 5_000_000n,
      recipient: bytesAddress(2),
      maxFeeLamports: 1_000_000n,
      status: 'pending',
    });
  });

  it('refuses a swap, a mint outside the registry, and a foreign rebuild', () => {
    expect(
      readStoredSend(proposalLike({ bounds: { ...proposalLike().bounds, kind: 'swap' } })),
    ).toBeNull();
    expect(
      readStoredSend(
        proposalLike({ bounds: { ...proposalLike().bounds, inputMint: bytesAddress(9) } }),
      ),
    ).toBeNull();
    expect(readStoredSend(proposalLike({ rebuild: { v: 9 } }))).toBeNull();
  });
});

describe('ledgerEntry', () => {
  it('records the tokens sent and the deposit, valued in rupees with the plan’s prices', () => {
    const stored = readStoredSend(proposalLike()) as StoredSend;
    const issued = {
      messageHash: 'ab'.repeat(32),
      lastValidBlockHeight: 10n,
      networkFee: 5_000n,
      accountDeposit: TOKEN_ACCOUNT_RENT,
    };
    expect(ledgerEntry(stored, 'sig', issued)).toEqual({
      signature: 'sig',
      kind: 'send',
      proposalId: stored.id,
      status: 'submitted',
      finalizedSlot: null,
      feeLamports: '5000',
      valuation: { currency: 'INR', usdRate: '90' },
      movements: [
        {
          direction: 'out',
          mint: TOKENS.USDC.mint,
          amount: '5000000',
          usdPrice: '0.9',
          fiatValue: '405.00',
        },
        {
          direction: 'out',
          mint: TOKENS.SOL.mint,
          amount: String(TOKEN_ACCOUNT_RENT),
          usdPrice: '80',
          fiatValue: '10.72',
        },
      ],
    });
  });
});

describe('toResponse', () => {
  it('answers with the contract’s status, never cached, amounts as strings', async () => {
    const ok = toResponse(answer({ amount: 5n }, 201));
    expect(ok.status).toBe(201);
    expect(ok.headers.get('Cache-Control')).toBe('no-store');
    expect(await ok.json()).toEqual({ amount: '5' });
  });

  it('sends each refusal with its status, and Retry-After only for 502 and 503', async () => {
    const capped = toResponse(refuse('over_cap', { valueInr: '18500.00' }));
    expect(capped.status).toBe(422);
    expect(await capped.json()).toEqual({ error: 'over_cap', valueInr: '18500.00' });
    expect(capped.headers.get('Retry-After')).toBeNull();
    expect(toResponse(refuse('chain_unavailable')).headers.get('Retry-After')).toBe('30');
    expect(toResponse(refuse('unavailable')).status).toBe(503);
  });
});
