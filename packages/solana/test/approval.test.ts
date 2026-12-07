import { describe, expect, it } from 'vitest';
import {
  SOL_RESERVE_LAMPORTS,
  validateApproval,
  type SendApproval,
  type SwapApproval,
} from '../src/verify/index';
import { addressOf } from './helpers/transactions';

const WALLET = addressOf(1);
const FRIEND = addressOf(2);

const SEND: SendApproval = {
  kind: 'send',
  wallet: WALLET,
  token: 'USDC',
  amount: 1n,
  recipient: FRIEND,
  maxNetworkFee: 0n,
  accountDeposit: 0n,
};

const SWAP: SwapApproval = {
  kind: 'swap',
  wallet: WALLET,
  input: { token: 'SOL', maxAmount: 1n },
  output: { token: 'USDC', minAmount: 1n },
  maxFeesAndTips: 0n,
  maxAccountDeposit: 0n,
  maxRoutingFeeBps: 0,
  counterparties: [{ address: FRIEND, mayPayFee: true }],
};

const reasonFor = (value: unknown) => {
  const result = validateApproval(value);
  return result.ok ? 'valid' : result.reason;
};

describe('validateApproval', () => {
  it('accepts a send and a swap', () => {
    expect(validateApproval(SEND)).toEqual({ ok: true, value: SEND });
    expect(validateApproval(SWAP)).toEqual({ ok: true, value: SWAP });
  });

  it('keeps the reserve at 0.005 SOL', () => {
    expect(SOL_RESERVE_LAMPORTS).toBe(5_000_000n);
  });

  it.each([
    ['a zero amount', { ...SEND, amount: 0n }],
    ['an amount above the u64 maximum', { ...SEND, amount: 2n ** 64n }],
    ['an amount as a number', { ...SEND, amount: 1 }],
    ['a token outside the registry', { ...SEND, token: 'BONK' }],
    ['a recipient that is not an address', { ...SEND, recipient: 'Mummy' }],
    ['a send to the wallet itself', { ...SEND, recipient: WALLET }],
    ['a SOL send with an account deposit', { ...SEND, token: 'SOL', accountDeposit: 1n }],
    ['a negative fee cap', { ...SEND, maxNetworkFee: -1n }],
    ['an extra field', { ...SEND, decimals: 6 }],
    ['a swap of a token for itself', { ...SWAP, output: { token: 'SOL', minAmount: 1n } }],
    ['a zero minimum', { ...SWAP, output: { token: 'USDC', minAmount: 0n } }],
    [
      'the wallet as a counterparty',
      { ...SWAP, counterparties: [{ address: WALLET, mayPayFee: true }] },
    ],
    [
      'three counterparties',
      {
        ...SWAP,
        counterparties: [1, 2, 3].map((n) => ({ address: addressOf(80 + n), mayPayFee: false })),
      },
    ],
    ['a routing fee cap above 10,000 bps', { ...SWAP, maxRoutingFeeBps: 10_001 }],
    ['a fractional routing fee cap', { ...SWAP, maxRoutingFeeBps: 1.5 }],
    ['an unknown kind', { ...SEND, kind: 'stake' }],
    ['nothing at all', null],
  ])('refuses %s', (_label, value) => {
    expect(reasonFor(value)).toBe('invalid_approval');
  });
});
