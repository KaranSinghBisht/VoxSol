import { describe, expect, it } from 'vitest';
import {
  EXPLORER_TX_URL,
  exactAmount,
  explorerUrl,
  feeInSol,
  statusKey,
  storedValue,
  titleKey,
} from '../activity-format';
import type { ActivityEntry } from '../contract';
import { receive, send, signatureOf } from './entries';

describe('how an entry is shown', () => {
  it('links a public explorer by signature, and nothing else', () => {
    const signature = signatureOf(5);
    expect(explorerUrl(signature)).toBe(`${EXPLORER_TX_URL}${signature}`);
    expect(EXPLORER_TX_URL).toBe('https://explorer.solana.com/tx/');
    expect(explorerUrl('javascript:alert(1)')).toBeNull();
    expect(explorerUrl(`${signature}?x=1`)).toBeNull();
  });

  it('shows token amounts exactly, to the last decimal', () => {
    const leg = {
      direction: 'in' as const,
      token: 'SOL' as const,
      amount: '1234567890123',
      valueThen: null,
    };
    expect(exactAmount(leg, 'en')).toBe('1,234.567890123');
    expect(exactAmount({ ...leg, amount: '1' }, 'en')).toBe('0.000000001');
    expect(exactAmount({ ...leg, token: 'USDC', amount: '123456789012' }, 'hi')).toBe(
      '1,23,456.789012',
    );
  });

  it('shows the value stored then, in its own currency, and none for a receive', () => {
    const entry = send();
    const [leg] = entry.legs;
    if (leg === undefined) throw new Error('fixture');
    expect(storedValue(leg, entry.currency, 'en')).toBe('₹138.75');
    const [chainLeg] = receive('USDC', 5_000_000n, null).legs;
    if (chainLeg === undefined) throw new Error('fixture');
    expect(storedValue(chainLeg, 'INR', 'en')).toBeNull();
    expect(storedValue(leg, null, 'en')).toBeNull();
  });

  it('shows the fee in SOL only when one was paid', () => {
    expect(feeInSol(send(), 'en')).toBe('0.000005');
    expect(feeInSol(send({ feeLamports: '0' }), 'en')).toBeNull();
    expect(feeInSol(receive('SOL', 1n, null), 'en')).toBeNull();
  });

  it('titles a move to or from the AI allowance by which way the money went', () => {
    const leg = (direction: 'in' | 'out') =>
      ({ direction, token: 'USDC', amount: '5', valueThen: null }) as const;
    const move = (...ways: ('in' | 'out')[]) =>
      titleKey(send({ kind: 'between_wallets', legs: ways.map(leg) }));
    expect(move('out', 'out')).toBe('to_allowance');
    expect(move('in')).toBe('from_allowance');
    // Neither way, or both: it says whose it was and doesn't guess.
    expect(move()).toBe('between_wallets');
    expect(move('in', 'out')).toBe('between_wallets');
    for (const kind of ['send', 'swap', 'outside', 'allowance_send', 'allowance_swap'] as const) {
      expect(titleKey(send({ kind }))).toBe(kind);
    }
  });

  it('never titles what failed as if it had been done', () => {
    const failed = (kind: ActivityEntry['kind'], failure: ActivityEntry['failure']) =>
      titleKey(send({ kind, status: 'failed', failure }));
    for (const failure of ['landed', 'never_landed', null] as const) {
      expect(failed('send', failure)).toBe('not_sent');
      expect(failed('swap', failure)).toBe('not_swapped');
      expect(failed('between_wallets', failure)).toBe('not_moved');
    }
    expect(titleKey(send({ status: 'submitted' }))).toBe('send');
  });

  it('words a failure by how it failed', () => {
    expect(statusKey(send())).toBe('final.send');
    expect(statusKey(send({ kind: 'swap' }))).toBe('final.swap');
    expect(statusKey(send({ status: 'submitted' }))).toBe('submitted');
    expect(statusKey(send({ status: 'failed', failure: 'landed' }))).toBe('failedLanded');
    expect(statusKey(send({ status: 'failed', failure: 'never_landed' }))).toBe(
      'failedNeverLanded',
    );
    expect(statusKey(send({ status: 'failed', failure: null }))).toBe('failedUnknown');
  });
});
