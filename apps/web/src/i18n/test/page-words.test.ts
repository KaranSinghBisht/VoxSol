import { globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import { EVERY_PAGE } from '../page-words';
import { browserWords } from './browser-words';

const SRC = fileURLToPath(new URL('../../', import.meta.url));
/** The page for designing is never built (it answers 404), and holds every word. */
const pages = globSync('app/**/{page,error,not-found}.tsx', { cwd: SRC }).filter(
  (page) => !page.includes('/preview/'),
);
const everywhere: readonly string[] = EVERY_PAGE;

describe('the words a page gives the browser', () => {
  it.each(everywhere)('are read by some page everywhere: %s', (group) => {
    expect(pages.some((page) => browserWords(page).reads.includes(group))).toBe(true);
  });

  it('are looked up for every page', () => {
    expect(pages).toContain('app/[locale]/wallet/page.tsx');
    expect(pages.length).toBeGreaterThanOrEqual(9);
  });

  it.each(pages)('are the ones its code reads, and no others: %s', (page) => {
    const { reads, gives } = browserWords(page);
    expect(gives).toEqual(reads.filter((group) => !everywhere.includes(group)));
  });

  it('are a small part of the catalogue', () => {
    const { gives } = browserWords('app/[locale]/wallet/page.tsx');
    const given = new Set([...everywhere, ...gives]);
    const words = Object.entries(en).filter(([group]) => given.has(group));
    expect(JSON.stringify(words).length).toBeLessThan(JSON.stringify(en).length / 10);
  });
});
