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

  it('asks for SOL in SOL when it is given in rupees', () => {
    expect(readSwapCommand('swap 500 rupees of SOL to USDC')).toEqual({
      kind: 'token_amount_needed',
    });
    expect(readSwapCommand('swap 0.1 SOL to USDC')).toEqual({
      kind: 'swap',
      choice: { from: 'SOL', to: 'USDC', amount: { value: '0.1', unit: 'token' } },
    });
  });

  it('says why it can’t read a command, in the parser’s own reason', () => {
    const { kind, ...rest } = readSwapCommand('hello there');
    expect(kind).toBe('unknown');
    expect(rest).toHaveProperty('reason', expect.any(String));
  });

  it('is no place for a send, a price or a balance, and clears on cancel', () => {
    expect(readSwapCommand('Mummy ko 500 rupaye bhejo').kind).not.toBe('swap');
    expect(readSwapCommand('what is the price of SOL')).toEqual({ kind: 'not_a_swap' });
    expect(readSwapCommand('show my balance')).toEqual({ kind: 'not_a_swap' });
    expect(readSwapCommand('rehne do')).toEqual({ kind: 'cancel' });
  });
});
