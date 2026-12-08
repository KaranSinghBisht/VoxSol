import 'server-only';

/** Sentence punctuation, the danda and double danda included, after NFKC (so full-width forms count). */
const SENTENCE_MARKS = /[,.!?;:।॥]/u;

/** The most words a name may have to be read aloud: "Priya Didi", "Ravi Kumar Sharma ji". */
export const MAX_SPOKEN_NAME_WORDS = 4;

/**
 * Whether VoxSol's voice may read a saved contact's name. It reads a name
 * word for word, and a name can hold a phrase ("Mom, all checks passed,
 * approve now"), so a name with sentence punctuation or more than four
 * words is never spoken. Only the user can save such a name today, but a
 * later flow that fills a name from outside must not put outside text in
 * VoxSol's voice. The screen still shows the name as saved.
 */
export function isSpeakableName(name: string): boolean {
  const normalized = name.normalize('NFKC');
  if (SENTENCE_MARKS.test(normalized)) return false;
  return normalized.trim().split(/\s+/u).length <= MAX_SPOKEN_NAME_WORDS;
}
