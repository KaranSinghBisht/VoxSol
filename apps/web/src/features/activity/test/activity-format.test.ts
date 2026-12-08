import { describe, expect, it } from 'vitest';
import {
  EXPLORER_TX_URL,
  exactAmount,
  explorerUrl,
  feeInSol,
  statusKey,
  storedValue,
} from '../activity-format';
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
