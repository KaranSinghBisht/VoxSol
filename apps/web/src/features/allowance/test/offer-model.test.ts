import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import type { GateCode } from '../gate/constants';
import { notSentWords } from '../spend/offer-model';

describe('why nothing was sent', () => {
  it.each<[GateCode | null, ReturnType<typeof notSentWords>]>([
    ['rate_bound', 'badPrice'],
    ['chain_unavailable', 'notReady'],
    ['observation_incomplete', 'notReady'],
    ['oracle_needed', 'notReady'],
    ['prices_disagree', 'notReady'],
    ['simulation_unavailable', 'notReady'],
    ['simulation_failed', 'wouldFail'],
    ['wrong_recipient', 'checkRefused'],
    ['route_fee', 'checkRefused'],
    ['unexpected_movement', 'checkRefused'],
    ['over_today', 'notSent'],
    ['device_unavailable', 'notSent'],
    [null, 'notSent'],
  ])('%s is told as %s', (code, words) => {
    expect(notSentWords(code)).toBe(words);
  });

  it.each(['notSent', 'badPrice', 'notReady', 'wouldFail', 'checkRefused'] as const)(
    '%s says that nothing moved, in both languages',
    (words) => {
      expect(en.Allowance.spend[words]).toMatch(/nothing was (sent|swapped)/i);
      expect(hi.Allowance.spend[words]).toMatch(/(कुछ नहीं भेजा गया|swap नहीं हुआ)/);
    },
  );
});
