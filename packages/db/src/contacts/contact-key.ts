/**
 * The form contact names are compared in, for uniqueness and lookup. It
 * starts from @voxsol/intents' normal form (NFKC, trimmed), so two names
 * equal there are equal here too, and goes further, because names are
 * spoken and heard: runs of spaces count as one, and case is folded.
 *
 * JavaScript has no full Unicode case folding. Upper-casing first and then
 * lower-casing comes close: "Straße" and "STRASSE" both become "strasse",
 * and the final sigma in "ΟΔΟΣ" and "οδος" meets the ordinary one. Both
 * steps ignore the locale, and NFKC runs again at the end in case casing
 * undid it.
 *
 * What it does not catch: letters from different scripts that look alike
 * (a Cyrillic "а" for a Latin "a"). A full confusables check is a bigger
 * job than this rule; @voxsol/intents' name rule already refuses names
 * that look like addresses.
 */
export function contactNameKey(name: string): string {
  return name
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, ' ')
    .toUpperCase()
    .toLowerCase()
    .normalize('NFKC');
}
