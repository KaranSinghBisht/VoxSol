import { describe, expect, it } from 'vitest';
import {
  MAX_OPEN_SENDS,
  OpenSendsResponse,
  PlanRequest,
  ProposalId,
  SEND_ERRORS,
  SendErrorBody,
  SendStatusResponse,
  SubmitRequest,
  U64String,
  WireTransaction,
} from '../contract';
import { bytesAddress } from './chain-fixtures';

const WALLET = bytesAddress(1);

function request(overrides: Record<string, unknown> = {}) {
  return {
    intent: {
      type: 'send',
      contact: 'Mummy',
      token: 'SOL',
      amount: { value: '0.05', unit: 'token' },
    },
    wallet: WALLET,
    bookChange: 3,
    language: 'hi',
    ...overrides,
  };
}

describe('PlanRequest', () => {
  it('accepts a send intent with the wallet, the book change and the language', () => {
    expect(PlanRequest.safeParse(request()).success).toBe(true);
  });

  it('refuses an address in place of a name, a wallet that is not base58, and extra fields', () => {
    const addressAsName = request({
      intent: {
        type: 'send',
        contact: WALLET,
        token: 'SOL',
        amount: { value: '1', unit: 'token' },
      },
    });
    expect(PlanRequest.safeParse(addressAsName).success).toBe(false);
    expect(PlanRequest.safeParse(request({ wallet: '0OIl' + WALLET.slice(4) })).success).toBe(
      false,
    );
    expect(PlanRequest.safeParse(request({ recipient: WALLET })).success).toBe(false);
  });

  it('refuses amounts as numbers, with commas or signs, and a book never changed', () => {
    const asNumber = request({
      intent: {
        type: 'send',
        contact: 'Mummy',
        token: 'SOL',
        amount: { value: 0.05, unit: 'token' },
      },
    });
    expect(PlanRequest.safeParse(asNumber).success).toBe(false);
    const comma = request({
      intent: {
        type: 'send',
        contact: 'Mummy',
        token: 'USDC',
        amount: { value: '1,000', unit: 'inr' },
      },
    });
    expect(PlanRequest.safeParse(comma).success).toBe(false);
    expect(PlanRequest.safeParse(request({ bookChange: 0 })).success).toBe(false);
    expect(PlanRequest.safeParse(request({ language: 'fr' })).success).toBe(false);
  });
});

describe('the wire fields', () => {
  it('accepts canonical base64 up to 1,644 characters only', () => {
    expect(WireTransaction.safeParse('AQID').success).toBe(true);
    expect(WireTransaction.safeParse('AQI=').success).toBe(true);
    expect(WireTransaction.safeParse('AQ=I').success).toBe(false);
    expect(WireTransaction.safeParse('A'.repeat(1648)).success).toBe(false);
    expect(SubmitRequest.safeParse({ transaction: 'AQID', extra: 1 }).success).toBe(false);
  });

  it('reads amounts as u64 decimal strings', () => {
    expect(U64String.safeParse('18446744073709551615').success).toBe(true);
    expect(U64String.safeParse('18446744073709551616').success).toBe(false);
    expect(U64String.safeParse('01').success).toBe(false);
    expect(U64String.safeParse('-1').success).toBe(false);
  });

  it('takes proposal IDs as UUIDs, so a path can carry nothing else', () => {
    expect(ProposalId.safeParse('00000000-0000-4000-8000-000000000001').success).toBe(true);
    expect(ProposalId.safeParse('../contacts').success).toBe(false);
  });

  it('requires a signature in base58 once a status names one', () => {
    expect(
      SendStatusResponse.safeParse({ status: 'submitted', signature: 'abc', failure: null })
        .success,
    ).toBe(false);
    expect(
      SendStatusResponse.safeParse({ status: 'pending', signature: null, failure: null }).success,
    ).toBe(true);
  });
});

describe('OpenSendsResponse', () => {
  const open = {
    proposalId: '00000000-0000-4000-8000-000000000001',
    status: 'submitted',
    expiresAt: '2026-12-07T10:10:00.000Z',
    facts: { token: 'SOL', amount: '50000000', recipient: WALLET },
    prices: { usdPrices: { SOL: 80, USDC: 1, USDT: null }, inrPerUsd: 90 },
    signature: '5'.repeat(88),
    lastValidBlockHeight: '1000150',
  };

  it('accepts open sends only, with a base58 signature and a u64 height', () => {
    expect(OpenSendsResponse.safeParse({ sends: [open] }).success).toBe(true);
    for (const change of [
      { status: 'finalized' },
      { signature: 'not base58' },
      { lastValidBlockHeight: '-1' },
      { facts: { ...open.facts, amount: '0' } },
      { prices: { usdPrices: { SOL: -1, USDC: 1, USDT: 1 }, inrPerUsd: 90 } },
    ]) {
      expect(OpenSendsResponse.safeParse({ sends: [{ ...open, ...change }] }).success).toBe(false);
    }
  });

  it('lists at most MAX_OPEN_SENDS', () => {
    const sends = Array.from({ length: MAX_OPEN_SENDS + 1 }, () => open);
    expect(OpenSendsResponse.safeParse({ sends }).success).toBe(false);
  });
});

describe('the error codes', () => {
  it('give each code one status: 4xx for refusals, 502 upstream, 503 only for unavailable', () => {
    for (const [code, status] of Object.entries(SEND_ERRORS)) {
      expect(status === 503).toBe(code === 'unavailable');
      expect(status >= 400 && status < 600).toBe(true);
    }
    expect(SEND_ERRORS.proposal_not_found).toBe(404);
    expect(SEND_ERRORS.rate_limited).toBe(429);
    expect(SEND_ERRORS.send_in_flight).toBe(409);
  });

  it('carries a figure only as a decimal, and no free text', () => {
    expect(SendErrorBody.safeParse({ error: 'over_cap', valueInr: '18500.00' }).success).toBe(true);
    expect(SendErrorBody.safeParse({ error: 'over_cap', valueInr: 'lots' }).success).toBe(false);
    expect(SendErrorBody.safeParse({ error: 'not_found' }).success).toBe(false);
  });
});
