/**
 * The form contact names are compared in, for uniqueness and lookup. It
 * starts from @voxsol/intents' normal form (NFKC, trimmed), so two names
 * equal there are equal here too, and goes further, because names are
 * spoken and heard: case is ignored ("Mom" and "mom" sound the same) and
 * runs of spaces count as one. Lower-casing is locale-independent, and the
 * result is normalized again in case lower-casing undid NFKC.
 */
export function contactNameKey(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase().normalize('NFKC');
}
