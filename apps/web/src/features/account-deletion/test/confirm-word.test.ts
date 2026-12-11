import { describe, expect, it } from 'vitest';
import { confirmWord, confirmWordMatches } from '../confirm-word';

const CHANDRA = '\u0939\u091f\u093e\u090f\u0901';
const ANUSVARA = '\u0939\u091f\u093e\u090f\u0902';

describe('the confirmation word', () => {
  it('accepts DELETE with spaces at the ends, and rejects a lowercase spelling', () => {
    expect(confirmWord('en')).toBe('DELETE');
    expect(confirmWord('fr')).toBe('DELETE');
    expect(confirmWordMatches(' DELETE ', 'en')).toBe(true);
    expect(confirmWordMatches('delete', 'en')).toBe(false);
    expect(confirmWordMatches('Delete', 'en')).toBe(false);
  });

  it('shows the Hindi word with a chandrabindu, and accepts the anusvara spelling and DELETE too', () => {
    expect(confirmWord('hi')).toBe(CHANDRA);
    expect(confirmWordMatches(`  ${CHANDRA}  `, 'hi')).toBe(true);
    expect(confirmWordMatches(ANUSVARA, 'hi')).toBe(true);
    expect(confirmWordMatches('DELETE', 'hi')).toBe(true);
    expect(confirmWordMatches('हटा', 'hi')).toBe(false);
    expect(confirmWordMatches('delete', 'hi')).toBe(false);
  });
});
