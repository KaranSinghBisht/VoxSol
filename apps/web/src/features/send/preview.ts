import type { Address } from '@solana/kit';
import { describeBalanceDiff, type BalanceDiff, type Language } from '@voxsol/spoken-preview';
import type { ObservedChange } from '@voxsol/solana/observe';
import { toBalanceDiff } from '@voxsol/solana/verify';
import { valuationOf, type PriceSnapshot } from './amount';

/** The preview of one send: on screen, in words to speak, and the diff both come from. */
export interface SendPreview {
  readonly text: string;
  readonly speech: string;
  readonly diff: BalanceDiff;
}

/** The contact a send pays, as the verified address book holds it. */
export interface PreviewContact {
  readonly name: string;
  readonly address: Address;
}

/**
 * The preview of a send from what a simulation observed: what leaves, to
 * whom, the network fee, and any deposit that opens the contact's token
 * account, each with its value in rupees marked "about" (or "price
 * unavailable"). Sentences come from @voxsol/spoken-preview in `lang`.
 * Null when the preview library refuses the input (a name or amount it
 * can't read out): then there is nothing to approve, and the caller refuses.
 */
export function buildSendPreview(
  observed: ObservedChange,
  contact: PreviewContact,
  prices: PriceSnapshot,
  lang: Language,
): SendPreview | null {
  const diff = toBalanceDiff(
    observed,
    { kind: 'send', contact: { kind: 'contact', name: contact.name, address: contact.address } },
    (mint, baseUnits) => valuationOf(mint, baseUnits, prices),
  );
  try {
    return {
      diff,
      text: describeBalanceDiff(diff, lang, 'text'),
      speech: describeBalanceDiff(diff, lang, 'speech'),
    };
  } catch {
    // describeBalanceDiff throws only on input it won't read out; the caller refuses the send.
    return null;
  }
}

/** Whether two previews would show and say the same thing, every amount included. */
export function samePreview(a: SendPreview, b: SendPreview): boolean {
  return a.text === b.text && a.speech === b.speech;
}
