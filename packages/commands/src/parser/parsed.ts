import type { Intent } from '@voxsol/intents';

/**
 * An intent and the words that made it, or a refusal. The caller checks
 * that every other word is one that may be left over (see accounting.ts).
 */
export type Parsed = Intent | { readonly intent: Intent; readonly used: ReadonlySet<number> };

export const isRefusal = (parsed: Parsed): parsed is Intent => !('used' in parsed);
