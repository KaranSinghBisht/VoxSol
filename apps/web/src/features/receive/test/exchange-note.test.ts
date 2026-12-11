import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';

const EXCHANGE_KEYS = [
  'exchangeTitle',
  'exchangeWithdraw',
  'exchangeNetwork',
  'exchangeCheck',
  'exchangeCheckWhole',
  'exchangeTest',
  'exchangeSol',
  'exchangeWait',
  'exchangeFinal',
] as const;

describe('Receive messages', () => {
  it('no longer says money cannot be sent out of VoxSol', () => {
    expect(en.Receive).not.toHaveProperty('betaNote');
    expect(hi.Receive).not.toHaveProperty('betaNote');
    expect(JSON.stringify(en)).not.toContain("can't send money out of VoxSol");
    expect(JSON.stringify(hi)).not.toContain('पैसे बाहर नहीं भेज सकते');
  });

  it('has the same Receive keys in English and Hindi, including the exchange steps', () => {
    expect(Object.keys(en.Receive).sort()).toEqual(Object.keys(hi.Receive).sort());
    for (const key of EXCHANGE_KEYS) {
      expect(en.Receive[key].length).toBeGreaterThan(0);
      expect(hi.Receive[key].length).toBeGreaterThan(0);
    }
  });
});
