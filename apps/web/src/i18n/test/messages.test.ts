import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import hi from '../../../messages/hi.json';

/** Every message by its whole name, such as "Landing.howTitle", with its words. */
function messagesIn(node: unknown, name = ''): (readonly [string, unknown])[] {
  if (typeof node !== 'object' || node === null) return [[name, node]];
  return Object.entries(node).flatMap(([key, held]) =>
    messagesIn(held, name === '' ? key : `${name}.${key}`),
  );
}

const names = (catalog: unknown) => messagesIn(catalog).map(([name]) => name);

describe("the app's words", () => {
  it('have the same names in English and Hindi', () => {
    const [english, hindi] = [new Set(names(en)), new Set(names(hi))];
    expect(english.size).toBeGreaterThan(0);
    expect({
      onlyInEnglish: [...english].filter((name) => !hindi.has(name)),
      onlyInHindi: [...hindi].filter((name) => !english.has(name)),
    }).toEqual({ onlyInEnglish: [], onlyInHindi: [] });
  });

  it.each([
    ['English', en],
    ['Hindi', hi],
  ])('say something under every name in %s', (_language, catalog) => {
    const empty = messagesIn(catalog).filter(
      ([, words]) => typeof words !== 'string' || words.trim() === '',
    );
    expect(empty).toEqual([]);
  });
});
