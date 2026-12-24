import { onTestFinished } from 'vitest';
import { runHook, type RunningHook } from '@/testing/run-hook';
import type { Asked } from '@/testing/fake-server';
import { allowanceJournal, type JournalRead } from '../gate/journal';
import { useAllowanceOffer } from '../spend/offer-hook';
import type { OfferModel, Sentence } from '../spend/offer-model';
import type { OfferProps, PayOffer, TradeOffer } from '../spend/offer-props';
import { ASHA, type AllowanceBrowser } from './browser-world';

export type Sheet = Extract<OfferModel, { kind: 'sheet' }>;
export type Button = Extract<OfferModel, { kind: 'button' }>;

/** The routes the offer asks. */
export const SCREEN = '/api/allowance/screen';
export const CLAIM = '/api/allowance/claim';
export const ANSWERED = '/api/allowance/answered';
export const ROUTE = '/api/allowance/route';

/** The offer on a screen, with what a person can do to it. Each step waits for what it needs. */
export interface OfferPage {
  readonly hook: RunningHook<OfferProps, OfferModel>;
  /** The next request to a route that no earlier call here has taken. */
  readonly asked: (path: string) => Promise<Asked>;
  readonly button: () => Promise<Button>;
  readonly sheet: () => Sheet;
  /** Presses the button and waits for the sheet. */
  readonly open: () => Promise<Sheet>;
  /** Opens the sheet, and the payee's address comes back clear. */
  readonly openClear: () => Promise<Sheet>;
  readonly approve: () => Promise<void>;
  /** Waits for the words the offer ends with. */
  readonly says: (sentence: Sentence) => Promise<OfferModel>;
}

export function payOf(browser: AllowanceBrowser, over: Partial<PayOffer> = {}): PayOffer {
  const pay = { name: 'Mummy', token: 'USDC', value: '1.5', unit: 'token' } as const;
  return { contact: browser.friend, ...pay, ...over };
}

export function offerProps(
  browser: AllowanceBrowser,
  asks: { pay?: PayOffer | null; trade?: TradeOffer | null; requestId?: string | null },
): OfferProps {
  const { pay = null, trade = null, requestId = null } = asks;
  return { userId: ASHA, wallet: browser.beta.main.address, requestId, pay, trade };
}

export function sentenceOf(model: OfferModel): Sentence | null {
  return 'sentence' in model ? model.sentence : null;
}

/** Shows the offer for a payment or a swap, in this browser. */
export async function showOffer(browser: AllowanceBrowser, props: OfferProps): Promise<OfferPage> {
  const hook = await runHook(useAllowanceOffer, props, browser.around);
  onTestFinished(() => hook.leave());
  const taken = new Map<string, number>();
  const asked = async (path: string): Promise<Asked> => {
    const at = taken.get(path) ?? 0;
    const next = () => browser.server.filter((row) => row.path === path)[at];
    await hook.until(() => next() !== undefined);
    taken.set(path, at + 1);
    return next() as Asked;
  };
  const button = async () => {
    await hook.until((now) => now.kind === 'button' && !now.opening);
    return hook.now() as Button;
  };
  const sheet = () => {
    const now = hook.now();
    if (now.kind !== 'sheet') throw new Error(`There is no sheet: ${now.kind}`);
    return now;
  };
  const open = async () => {
    const { onOpen } = await button();
    await hook.act(onOpen);
    await hook.until((now) => now.kind === 'sheet');
    return sheet();
  };
  return {
    hook,
    asked,
    button,
    sheet,
    open,
    openClear: async () => {
      await open();
      const screened = await asked(SCREEN);
      await hook.act(() => {
        screened.answer(200, { outcome: 'clear' });
      });
      await hook.until((now) => now.kind === 'sheet' && now.machine.canApprove);
      return sheet();
    },
    approve: () => hook.act(sheet().onApprove),
    says: async (sentence) => {
      await hook.until((now) => sentenceOf(now) === sentence);
      return hook.now();
    },
  };
}

/** What this browser remembers of transactions not yet settled. */
export function journalNow(): Promise<JournalRead> {
  return allowanceJournal().get(ASHA);
}
