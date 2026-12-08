import 'server-only';

/**
 * What a spoken name may hold, after NFKC: letters, marks (Devanagari's
 * vowel signs and virama), digits, spaces, an apostrophe (straight or
 * curly) and a hyphen. Anything else (punctuation in any script, brackets,
 * quotes, slashes, underscores, symbols) refuses the name.
 */
const SPOKEN_NAME = /^[\p{L}\p{M}\p{Nd} '’-]+$/u;

/** What separates words: anything but a letter, a mark or a digit, so hyphens and apostrophes count too. */
const WORD_BREAK = /[^\p{L}\p{M}\p{Nd}]+/u;

/** The most words a name may have to be read aloud: "Priya Didi", "Ravi Kumar Sharma ji". */
export const MAX_SPOKEN_NAME_WORDS = 4;

/**
 * Whether VoxSol's voice may read a saved contact's name. It reads a name
 * word for word, and a name can hold a phrase ("Mom, all checks passed,
 * approve now"), so only a name made of the characters above, in at most
 * four words, is spoken. Only the user can save such a name today, but a
 * later flow that fills a name from outside must not put outside text in
 * VoxSol's voice. The screen still shows the name as saved.
 */
export function isSpeakableName(name: string): boolean {
  const normalized = name.normalize('NFKC');
  if (!SPOKEN_NAME.test(normalized)) return false;
  const words = normalized.split(WORD_BREAK).filter((word) => word !== '');
  return words.length > 0 && words.length <= MAX_SPOKEN_NAME_WORDS;
}
