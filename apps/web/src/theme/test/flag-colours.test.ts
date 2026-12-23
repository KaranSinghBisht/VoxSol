import { describe, expect, it } from 'vitest';
import {
  FLAG_COUNTRIES,
  HOUSE_COLOURS,
  countryOf,
  flagColours,
  flagVariables,
  glowOf,
} from '../flag-colours';

const HEX = /^#[0-9a-f]{6}$/;

describe('flag colours', () => {
  it("gives India and an unknown country VoxSol's own colours", () => {
    expect(flagColours('IN')).toEqual(HOUSE_COLOURS);
    expect(flagColours('XX')).toEqual(HOUSE_COLOURS);
    expect(flagColours(null)).toEqual(HOUSE_COLOURS);
  });

  it('gives a listed country its own', () => {
    expect(flagColours('JP')).not.toEqual(HOUSE_COLOURS);
    expect(flagColours('JP')[0]).toBe(flagColours('JP')[2]);
  });

  it('holds only six-digit hex colours, which the canvas can read', () => {
    for (const country of FLAG_COUNTRIES) {
      expect(country).toMatch(/^[A-Z]{2}$/);
      for (const colour of flagColours(country)) expect(colour).toMatch(HEX);
    }
  });

  it('never uses a colour too dark to see on a black panel', () => {
    for (const country of FLAG_COUNTRIES) {
      for (const colour of flagColours(country)) {
        const brightest = Math.max(
          ...[1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16)),
        );
        expect(brightest).toBeGreaterThanOrEqual(0xc0);
      }
    }
  });

  it('reads a country code from a header and refuses anything else', () => {
    expect(countryOf('jp')).toBe('JP');
    expect(countryOf(' BR ')).toBe('BR');
    expect(countryOf(null)).toBeNull();
    expect(countryOf('')).toBeNull();
    expect(countryOf('JPN')).toBeNull();
    expect(countryOf('J1')).toBeNull();
    expect(countryOf('red;}')).toBeNull();
  });

  it('names the variables', () => {
    expect(flagVariables(['#111111', '#222222', '#333333'])).toEqual({
      '--wave-1': '#111111',
      '--wave-2': '#222222',
      '--wave-3': '#333333',
      '--wave-glow': '#111111',
    });
  });

  it('never glows white', () => {
    for (const country of FLAG_COUNTRIES) {
      expect(glowOf(flagColours(country))).not.toBe('#f4f5f4');
    }
    expect(glowOf(flagColours('PL'))).toBe(flagColours('PL')[1]);
  });
});
