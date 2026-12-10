import type { Intent } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { commandTarget } from '../command-target';

describe('which screen a heard command is handed off to', () => {
  it('sends a send to Send and a swap to Swap', () => {
    expect(
      commandTarget({
        type: 'send',
        contact: 'Mom',
        token: 'USDC',
        amount: { value: '5', unit: 'token' },
      }),
    ).toBe('send');
    expect(
      commandTarget({
        type: 'swap',
        from: 'SOL',
        to: 'USDC',
        amount: { value: '1', unit: 'token' },
      }),
    ).toBe('swap');
  });

  it('offers neither for anything that is not a send or a swap', () => {
    const intents: readonly Intent[] = [
      { type: 'quote', from: 'SOL', to: 'USDC', amount: { value: '1', unit: 'token' } },
      { type: 'get_price', token: 'SOL' },
      { type: 'get_portfolio' },
      { type: 'cancel' },
      { type: 'unknown', reason: 'unknown_contact' },
    ];
    for (const intent of intents) expect(commandTarget(intent), intent.type).toBeNull();
  });
});
