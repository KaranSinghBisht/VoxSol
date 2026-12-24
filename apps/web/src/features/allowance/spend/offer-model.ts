import type { Address } from '@solana/kit';
import { ALLOWANCE_REFUSALS } from '@voxsol/allowance';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { GateCode } from '../gate/constants';
import type { PriceBook } from '../prices';
import type { SpendMachine } from './machine';
import type { ButtonLook, OfferNote } from './offer-look';
import type { OfferProps, OfferStatus } from './offer-props';

/** Nothing was sent, and why, where there is more to say than that. */
type NotSent = 'notSent' | 'badPrice' | 'notReady' | 'wouldFail' | 'checkRefused';

export type Sentence = 'confirmed' | 'failed' | NotSent | 'cannotTellPay' | 'cannotTellTrade';

const WHY: Partial<Record<GateCode, NotSent>> = {
  ...Object.fromEntries(ALLOWANCE_REFUSALS.map((code) => [code, 'checkRefused'])),
  rate_bound: 'badPrice',
  chain_unavailable: 'notReady',
  observation_incomplete: 'notReady',
  oracle_needed: 'notReady',
  prices_disagree: 'notReady',
  simulation_unavailable: 'notReady',
  simulation_failed: 'wouldFail',
};

/** Why a payment or a swap was stopped, in the words for a person. */
export function notSentWords(code: GateCode | null): NotSent {
  return (code === null ? undefined : WHY[code]) ?? 'notSent';
}

/** Exactly what the sheet was opened for: what leaves, and what a swap is for. */
export interface AskedFor {
  readonly amount: bigint;
  readonly mint: Address;
  readonly outputMint: Address | null;
}

/** What the open sheet says besides its permit: who is paid, how much, and the first prices it had. */
export interface SheetLabel {
  readonly name: string | null;
  readonly prices: PriceBook | null;
  readonly asked: AskedFor;
}

export type OfferModel =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'looking' }
  | {
      readonly kind: 'note';
      readonly note: OfferNote;
      readonly sentence: Sentence | null;
    }
  | { readonly kind: 'sentence'; readonly sentence: Sentence }
  | {
      readonly kind: 'button';
      readonly left: bigint;
      readonly symbol: TokenSymbol;
      readonly decimals: number;
      readonly sentence: Sentence | null;
      /** The tap was taken and the sheet is being checked: the button waits. */
      readonly opening: boolean;
      readonly onOpen: () => void;
    }
  | {
      readonly kind: 'sheet';
      readonly machine: SpendMachine;
      readonly name: string | null;
      /** For the words once it is confirmed. Null for a payment picked up after a reload. */
      readonly asked: AskedFor | null;
      /** For the worths on the sheet. They do not move while it is open. */
      readonly prices: PriceBook | null;
      readonly sentence: Sentence | null;
      readonly onApprove: () => void;
      readonly onAck: () => void;
      readonly onCancel: () => void;
    };

export interface ViewState {
  readonly machine: SpendMachine | null;
  readonly sentence: Sentence | null;
  readonly look: ButtonLook;
  /** False until the first look has answered. */
  readonly settled: boolean;
  readonly opening: boolean;
  readonly label: SheetLabel | null;
  readonly onOpen: () => void;
  readonly onApprove: () => void;
  readonly onAck: () => void;
  readonly onCancel: () => void;
}

function heldBack(
  sentence: Sentence | null,
): sentence is 'confirmed' | 'cannotTellPay' | 'cannotTellTrade' {
  return sentence === 'confirmed' || sentence === 'cannotTellPay' || sentence === 'cannotTellTrade';
}

/** What to draw. A sheet wins. An unconfirmed result hides the button. */
export function offerView(state: ViewState): OfferModel {
  const machine = state.machine;
  if (machine !== null && machine.phase !== 'idle') return sheetOf(state, machine);
  if (heldBack(state.sentence)) return { kind: 'sentence', sentence: state.sentence };
  if (state.look.kind === 'note') {
    return { kind: 'note', note: state.look.note, sentence: state.sentence };
  }
  if (state.look.kind === 'ready') return buttonOf(state, state.look);
  if (state.sentence !== null) return { kind: 'sentence', sentence: state.sentence };
  if (!state.settled) return { kind: 'looking' };
  return { kind: 'hidden' };
}

/** What the screen around the offer needs to place its main-wallet button. */
export function statusOf(model: OfferModel): OfferStatus {
  if (model.kind === 'looking') return 'looking';
  if (model.kind === 'button') return 'offer';
  if (model.kind === 'hidden' || model.kind === 'note') return 'none';
  if (heldBack(model.sentence)) return 'settled';
  return model.kind === 'sheet' ? 'sheet' : 'none';
}

function sheetOf(state: ViewState, machine: SpendMachine): OfferModel {
  return {
    kind: 'sheet',
    machine,
    name: state.label?.name ?? null,
    asked: state.label?.asked ?? null,
    prices: state.label?.prices ?? null,
    sentence: state.sentence,
    onApprove: state.onApprove,
    onAck: state.onAck,
    onCancel: state.onCancel,
  };
}

function buttonOf(state: ViewState, look: Extract<ButtonLook, { kind: 'ready' }>): OfferModel {
  return {
    kind: 'button',
    left: look.left,
    symbol: look.symbol,
    decimals: look.decimals,
    sentence: state.sentence,
    opening: state.opening,
    onOpen: state.onOpen,
  };
}

/** Cancel stays off while a signature is in flight and the outcome is not known yet. */
export function canLeave(model: Extract<OfferModel, { kind: 'sheet' }>): boolean {
  if (model.sentence !== null) return true;
  const phase = model.machine.phase;
  return phase !== 'signing' && phase !== 'following';
}

/** Everything the form says. The ask it was filled from is not part of it: that ends on its own. */
export function formKey(props: OfferProps): string {
  const pay = props.pay;
  const trade = props.trade;
  return [
    props.userId,
    pay?.contact ?? '',
    pay?.name ?? '',
    pay?.token ?? '',
    pay?.value ?? '',
    pay?.unit ?? '',
    trade?.from ?? '',
    trade?.to ?? '',
    trade?.value ?? '',
    trade?.unit ?? '',
  ].join('\n');
}
