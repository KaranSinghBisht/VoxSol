import type { SendAsk } from '@/features/agent-requests/ask-fill';
import type { SwapAsk } from '@/features/agent-requests/ask-fill';
import { formChoice } from '@/features/send/form-choice';
import type { SendDraft } from '@/features/send/send-form';
import type { SwapChoice } from '@/features/swap/approval';
import type { PayOffer, TradeOffer } from './offer-props';

export function payOffer(draft: SendDraft): PayOffer | null {
  if (draft.contact === null || draft.value.trim() === '') return null;
  return {
    contact: draft.contact.address,
    name: draft.contact.name,
    token: draft.token,
    value: draft.value,
    unit: draft.unit,
  };
}

export function sendRequestId(ask: SendAsk | null, draft: SendDraft): string | null {
  if (ask === null || draft.contact === null) return null;
  const choice = formChoice(draft.contact, draft.token, draft.value, draft.unit);
  if (choice === null) return null;
  return ask.requestIdFor(choice) ?? null;
}

export function tradeOffer(choice: SwapChoice): TradeOffer | null {
  if (choice.amount.value.trim() === '' || choice.from === choice.to) return null;
  return {
    from: choice.from,
    to: choice.to,
    value: choice.amount.value,
    unit: choice.amount.unit,
  };
}

export function swapRequestId(ask: SwapAsk | null, choice: SwapChoice): string | null {
  if (ask === null) return null;
  return ask.requestIdFor(choice) ?? null;
}
