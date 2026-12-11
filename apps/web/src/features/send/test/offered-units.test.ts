import type { Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { formChoice, unitsOffered } from '../form-choice';

const contact = {
  name: 'Ravi',
  address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' as Address,
};

describe('a prefilled unit', () => {
  it('keeps rupees on the list for SOL, and does not turn that amount into tokens', () => {
    expect(unitsOffered('INR', 'SOL', null)).toEqual(['token']);
    expect(unitsOffered('INR', 'SOL', 'inr')).toEqual(['token', 'inr']);
    expect(formChoice(contact, 'SOL', '500', 'inr')).toBeNull();
    expect(formChoice(contact, 'USDC', '500', 'inr')?.amount).toEqual({
      value: '500',
      unit: 'inr',
    });
  });
});
