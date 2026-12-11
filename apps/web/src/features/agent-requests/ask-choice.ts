import { isAddress } from '@solana/kit';
import { Amount } from '@voxsol/intents';
import type { SendChoice } from '@/features/send/approval';
import type { SendDraft } from '@/features/send/send-form';
import type { SwapChoice } from '@/features/swap/approval';
import type { AskFields } from './review-link';

/** The send form's choice, or null when the address or the amount is not one it can submit. */
export function sendChoiceOf(fields: AskFields): SendChoice | null {
  if (fields.kind !== 'send' || !isAddress(fields.contactAddress)) return null;
  const amount = Amount.safeParse({ value: fields.amount, unit: fields.unit });
  if (!amount.success) return null;
  return {
    contact: { name: fields.contactName, address: fields.contactAddress },
    token: fields.token,
    amount: amount.data,
  };
}

/** What the user currently has in the send form, compared against the ask. */
export function askFromSend(draft: SendDraft): AskFields | null {
  if (draft.contact === null) return null;
  return {
    kind: 'send',
    contactName: draft.contact.name,
    contactAddress: draft.contact.address,
    token: draft.token,
    amount: draft.value.trim(),
    unit: draft.unit,
  };
}

/** The swap form's choice, or null when the amount is not a plain decimal. */
export function swapChoiceOf(fields: AskFields): SwapChoice | null {
  if (fields.kind !== 'swap') return null;
  const amount = Amount.safeParse({ value: fields.amount, unit: fields.unit });
  if (!amount.success) return null;
  return { from: fields.from, to: fields.to, amount: amount.data };
}

/** What the user currently has in the swap form. */
export function askFromSwap(choice: SwapChoice): AskFields {
  return {
    kind: 'swap',
    from: choice.from,
    to: choice.to,
    amount: choice.amount.value.trim(),
    unit: choice.amount.unit,
  };
}
