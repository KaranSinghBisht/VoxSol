import { describe, expect, it } from 'vitest';
import { onboardingRegion, regionDecision, type RegionDecision } from '../served-region';

const BLOCKED: readonly (readonly [string | null, string | null])[] = [
  ['CU', null],
  ['IR', ''],
  ['KP', '01'],
  ['SY', 'XX'],
  ['cu', '  '],
  [' ir ', null],
  ['UA', '43'],
  ['UA', '14'],
  ['UA', '09'],
  ['ua', '43'],
];

const ALLOWED: readonly (readonly [string | null, string | null])[] = [
  [null, null],
  [null, '43'],
  ['', ''],
  ['Cuba', 'Crimea'],
  ['UA-43', '43'],
  ['UA', 'UA-43'],
  ['UA', '30'],
  ['UA', '40'],
  ['UA', '9'],
  ['UA', null],
  ['US', '43'],
  ['!!', '\u0000'],
  ['XX', '9999'],
];

describe('regionDecision', () => {
  it.each(BLOCKED)('blocks %j / %j', (country, region) => {
    expect(regionDecision(country, region)).toBe('blocked');
  });

  it.each(ALLOWED)('allows %j / %j', (country, region) => {
    const decision: RegionDecision = regionDecision(country, region);
    expect(decision).toBe('allowed');
  });
});

describe('onboardingRegion', () => {
  it('returns the fixed code only when the headers are blocked', () => {
    const blocked = new Request('https://voxsol.example/api/onboarding', {
      headers: { 'x-vercel-ip-country': 'KP', 'x-vercel-ip-country-region': '01' },
    });
    const crimea = new Request('https://voxsol.example/api/onboarding', {
      headers: { 'x-vercel-ip-country': 'UA', 'x-vercel-ip-country-region': '43' },
    });
    const local = new Request('https://voxsol.example/api/onboarding');
    expect(onboardingRegion(blocked)).toBe('region_not_served');
    expect(onboardingRegion(crimea)).toBe('region_not_served');
    expect(onboardingRegion(local)).toBeNull();
  });
});
