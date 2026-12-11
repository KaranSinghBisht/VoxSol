import { describe, expect, it } from 'vitest';
import { swapUnitAccepted, swapUnits } from '../swap-units';

describe('a prefilled swap unit', () => {
  it('keeps rupees on the list for SOL and will not start that swap', () => {
    expect(swapUnits('SOL', null)).toEqual(['token']);
    expect(swapUnits('SOL', 'inr')).toEqual(['token', 'inr']);
    expect(swapUnitAccepted('SOL', 'inr')).toBe(false);
    expect(swapUnitAccepted('USDC', 'inr')).toBe(true);
    expect(swapUnits('USDC', null)).toEqual(['token', 'inr', 'usd']);
  });
});
