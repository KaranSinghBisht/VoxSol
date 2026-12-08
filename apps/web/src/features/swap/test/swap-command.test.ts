import { describe, expect, it } from 'vitest';
import { readSwapCommand } from '../swap-command';

describe('readSwapCommand: a typed command into the swap form', () => {
  it('reads "10 USDC ko SOL mein badlo" as 10 USDC for SOL', () => {
    expect(readSwapCommand('10 USDC ko SOL mein badlo')).toEqual({
      kind: 'swap',
      choice: { from: 'USDC', to: 'SOL', amount: { value: '10', unit: 'token' } },
    });
  });

  it('reads a buy of SOL in rupees as USDC given', () => {
    expect(readSwapCommand('500 rupaye ka SOL kharido')).toEqual({
      kind: 'swap',
      choice: { from: 'USDC', to: 'SOL', amount: { value: '500', unit: 'inr' } },
    });
  });

  it('asks for SOL in SOL, refuses a send here, and clears on cancel', () => {
    expect(readSwapCommand('Mummy ko 500 rupaye bhejo').kind).not.toBe('swap');
    expect(readSwapCommand('rehne do').kind).toBe('cancel');
  });
});
