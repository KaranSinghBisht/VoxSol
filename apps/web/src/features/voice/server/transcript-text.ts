import 'server-only';
import { holdsAddress as commandHoldsAddress } from '@voxsol/commands';

/** The zero-width joiner and non-joiner, which shape Devanagari inside a word: removed, not spaced. */
const JOINERS = /[‌‍]/gu;
/** Other control and format characters (bidi marks, NUL...), which never belong on screen. */
const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;

/**
 * The provider's transcript as text we may show: in NFC, with joiners
 * removed, other control and format characters made spaces, runs of white
 * space made one, trimmed. It is shown as text (never as markup) and never
 * stored.
 */
export function cleanTranscript(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(JOINERS, '')
    .replace(INVISIBLE, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Whether the transcript holds anything shaped like a Solana address: a
 * full one, a shortened one, one read out in chunks or hidden in a word,
 * by the parser's own check (@voxsol/commands). Such a transcript is never
 * shown, so speech can't put an address on the screen, and never resolved.
 */
export function holdsAddress(text: string): boolean {
  return commandHoldsAddress(text);
}
