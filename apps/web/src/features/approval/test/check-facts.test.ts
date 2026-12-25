import { TOKENS } from '@voxsol/intents/tokens';
import type { BalanceDiff, TokenMovement } from '@voxsol/spoken-preview';
import { describe, expect, it } from 'vitest';
import { checkFacts, drawnRows, initialOf } from '../check-facts';

/** The public documentation address, not anyone's wallet. */
const CONTACT = {
  kind: 'contact',
  name: 'Mummy',
  address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
} as const;
const SWAP = { kind: 'swap', venue: 'Jupiter' } as const;
const PAID: TokenMovement = {
  direction: 'out',
  mint: TOKENS.USDC.mint,
  baseUnits: 1_500_001n,
  value: { amount: 135, currency: 'INR' },
  counterparty: CONTACT,
};
const BACK: TokenMovement = {
  direction: 'in',
  mint: TOKENS.SOL.mint,
  baseUnits: 99_740_230n,
  value: null,
};

const diff = (...movements: TokenMovement[]): BalanceDiff => ({
  movements,
  networkFee: { lamports: 5000n, value: null },
});

describe('what the check draws large', () => {
  it('is the exact amount, with rupees marked as an estimate, and the contact', () => {
    expect(checkFacts(diff(PAID))).toEqual({
      kind: 'send',
      gives: { symbol: 'USDC', exact: '1.500001 USDC', rupees: '≈ ₹135' },
      contact: CONTACT,
    });
  });

  it('is both sides of a swap, and no rupees where there is no price', () => {
    expect(checkFacts(diff({ ...PAID, counterparty: SWAP }, BACK))).toEqual({
      kind: 'swap',
      gives: { symbol: 'USDC', exact: '1.500001 USDC', rupees: '≈ ₹135' },
      gets: { symbol: 'SOL', exact: '0.09974023 SOL', rupees: null },
    });
  });

  it('is nothing for any other shape, so the sentence stays large', () => {
    const unknown = { ...PAID, mint: CONTACT.address };
    for (const odd of [
      diff(),
      diff(BACK),
      diff(PAID, PAID),
      diff(PAID, BACK),
      diff(unknown),
      diff({ ...PAID, counterparty: SWAP }),
      diff({ ...PAID, counterparty: SWAP }, BACK, BACK),
    ]) {
      expect(checkFacts(odd)).toBeNull();
    }
  });
});

describe('which rows may leave the list', () => {
  const swap = checkFacts(diff({ ...PAID, counterparty: SWAP }, BACK));
  const NONE = { gives: false, gets: false, contact: false };

  it('are the ones the check draws in the same words', () => {
    expect(drawnRows(checkFacts(diff(PAID)), { gives: '1.500001 USDC', contact: CONTACT })).toEqual(
      {
        ...NONE,
        gives: true,
        contact: true,
      },
    );
    expect(drawnRows(swap, { gives: '1.500001 USDC', gets: '0.09974023 SOL' })).toEqual({
      ...NONE,
      gives: true,
      gets: true,
    });
  });

  it('are none when nothing is drawn', () => {
    const rows = { gives: '1.500001 USDC', gets: '0.09974023 SOL', contact: CONTACT };
    expect(drawnRows(null, rows)).toEqual(NONE);
  });

  it('are not ones that say anything else', () => {
    expect(drawnRows(swap, { gives: '1.6 USDC', gets: '0.09 SOL' })).toEqual(NONE);
    const other = { ...CONTACT, name: 'Mummyji' };
    expect(drawnRows(checkFacts(diff(PAID)), { gives: '2 USDC', contact: other })).toEqual(NONE);
    const elsewhere = { ...CONTACT, address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM' };
    expect(drawnRows(checkFacts(diff(PAID)), { gives: '2 USDC', contact: elsewhere })).toEqual(
      NONE,
    );
  });
});

describe('the letter beside a name', () => {
  it('is its first, whole, in either script', () => {
    expect(initialOf(' mummy')).toBe('M');
    expect(initialOf('किशोर')).toBe('कि');
    expect(initialOf('')).toBe('');
  });
});
