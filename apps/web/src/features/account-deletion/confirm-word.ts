/** The English word, matched exactly, so "delete" does not pass. */
const DELETE_WORD = 'DELETE';

/** The Hindi word as the sheet shows it: ए with a chandrabindu. */
const HINDI_DELETE_WORD = 'हटाएँ';

/**
 * Also accepted in Hindi: ए with an anusvara, the spelling most keyboards
 * give, and DELETE itself. The word is there to slow a person down, not to
 * keep a secret, so a common spelling must not leave the button dead.
 */
const HINDI_ACCEPTED = [HINDI_DELETE_WORD, 'हटाएं', DELETE_WORD];

/** The word this locale asks the person to type. Hindi uses its own; every other locale uses DELETE. */
export function confirmWord(locale: string): string {
  return locale === 'hi' ? HINDI_DELETE_WORD : DELETE_WORD;
}

/** True when the typed text is an accepted word, with spaces at the ends ignored. */
export function confirmWordMatches(typed: string, locale: string): boolean {
  const word = typed.normalize('NFC').trim();
  return locale === 'hi' ? HINDI_ACCEPTED.includes(word) : word === DELETE_WORD;
}
