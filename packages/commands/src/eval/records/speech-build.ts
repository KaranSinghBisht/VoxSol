import type { Intent } from '@voxsol/intents';
import type { CommandContext } from '../../context';
import type { EvalRecord, EvalTag, LangMix } from '../types';

/**
 * One transcript as a speech recogniser writes it (Sarvam Saaras in
 * codemix mode: Hindi words in Devanagari, English words in Latin script;
 * or Hinglish in Latin script): no punctuation, numbers as words or digits,
 * filler words, and the mis-hearings that happen to token and contact names.
 * Every record is `spoken`, `dev` (written with the parser open, 8 Dec
 * 2026) and tagged `speech-transcript`.
 */
export function heard(
  n: number,
  text: string,
  lang: LangMix,
  context: CommandContext,
  expected: Intent,
  tags: readonly EvalTag[],
  note?: string,
): EvalRecord {
  return {
    id: `s-${String(n).padStart(2, '0')}`,
    text,
    lang,
    channel: 'spoken',
    context,
    expected,
    tags: ['speech-transcript', ...tags],
    split: 'dev',
    ...(note === undefined ? {} : { note }),
  };
}
