import { isAddress } from '@solana/kit';
import type { Dispatch } from 'react';
import type { BrowserChain } from '@/features/chain/browser-chain';
import type { BookEntry } from '@/features/contacts/verify-book';
import type { SignedPermit } from '@/features/signing/sign-allowance';
import type { Signed } from '@/features/signing/prompt-then-sign';
import type { SigningFailure } from '@/features/signing/signing-failure';
import { allowanceJournal } from '../gate/journal';
import type { AllowancePermit } from '../gate/permit';
import type { PermitSummary } from '../gate/summary';
import { openPresetStore, writePreset } from '../presets';
import { armSetup, presetRecord } from './arm';
import { setupPin } from './chain-pin';
import { changedKeys, figuresFromPermit } from './figures';
import { followUntilSettled, waitMs } from './follow-step';
import { rescanLanding } from './landing-view';
import { sameShown } from './latest';
import { noteOf, type SetupEvent } from './model';
import { parsedAmounts, type AmountText } from './amounts';
import { refusalScreen } from './refusal';
import { requestStep, type PermitAsk } from './request-step';
import { reviewOf } from './review';
import {
  busyWith,
  noted,
  session,
  startOver,
  type RefsRef,
  type SetRun,
  type Sign,
} from './run-state';
import { sendSetup, type SendSetupResult } from './send';
import type { AmountBase } from './use-amount';

export interface Bag {
  amounts: AmountText;
  contacts: readonly BookEntry[];
  base: AmountBase | null;
  chain: BrowserChain;
}

export async function storeArmed(
  userId: string,
  wallet: string,
  bag: Bag,
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
  live: () => boolean,
): Promise<void> {
  startOver(refs, setRun);
  const parsed = parsedAmounts(bag.amounts);
  if (!live() || bag.base === null || parsed === null || !isAddress(wallet)) {
    if (live()) noted(setRun, 'nothing');
    return;
  }
  const armed = await armSetup({
    chain: bag.chain,
    userId,
    wallet,
    contacts: bag.contacts,
    amounts: parsed,
    quote: bag.base.feed.quote,
    sol: bag.base.feed.sol,
  });
  if (!live() || !armed.ok) {
    if (live() && !armed.ok) noted(setRun, 'nothing');
    return;
  }
  const wrote = await writePreset(await openPresetStore(), presetRecord(userId, armed.draft));
  if (!live() || !wrote.ok) {
    if (live()) noted(setRun, 'nothing');
    return;
  }
  refs.current.draft = armed.draft;
  setRun((run) => ({
    ...run,
    note: null,
    review: reviewOf(armed.draft.input, armed.draft.plan, bag.contacts),
  }));
  dispatch({ type: 'preset', written: true, forgetKey: armed.draft.warning === 'may_be_cleared' });
}

export async function loadPermit<Chain>(
  userId: string,
  wallet: string,
  step: number,
  chain: Chain,
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
  live: () => boolean,
  ask: PermitAsk<Chain>,
): Promise<void> {
  const draft = refs.current.draft;
  const main = session(wallet);
  if (draft === null || main === null) return;
  const result = await ask(chain, userId, draft, step, refs.current.previous);
  if (!live()) return;
  if (!result.ok) {
    const screen = refusalScreen(step, result.code);
    dispatch({ type: screen === 'retry' ? 'failed' : 'halfway' });
    return;
  }
  refs.current.pending = result.configAfter;
  refs.current.permit = result.permit;
  refs.current.shown = result.permit.summary;
  setRun((run) => ({ ...run, summary: result.permit.summary, note: null }));
  dispatch({ type: 'permit', changes: [] });
}

async function reload(
  shown: PermitSummary,
  userId: string,
  wallet: string,
  step: number,
  chain: BrowserChain,
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
): Promise<AllowancePermit | null> {
  const draft = refs.current.draft;
  if (draft === null || session(wallet) === null) return null;
  const result = await requestStep(chain, userId, draft, step, refs.current.previous);
  if (!result.ok) return null;
  refs.current.pending = result.configAfter;
  const same = sameShown(shown, result.permit);
  if (same !== null) return same;
  refs.current.permit = result.permit;
  refs.current.shown = result.permit.summary;
  refs.current.asked = true;
  setRun((run) => ({ ...run, summary: result.permit.summary }));
  const changes = changedKeys(figuresFromPermit(shown), figuresFromPermit(result.permit.summary));
  dispatch({ type: 'permit', changes: changes.length > 0 ? changes : ['summary'] });
  return null;
}

export interface StepHooks {
  readonly send?: typeof sendSetup;
  readonly follow?: typeof followUntilSettled;
  readonly rescan?: () => void;
}

/**
 * A dismissal stays. When the sheet already said the permit changed, clear
 * that and stay on the same step. Nothing has moved at step 0, so any other
 * refusal there offers another try. The same three failures do that later
 * too: the signature was never sent.
 */
function afterRefusal(
  failure: SigningFailure,
  step: number,
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
): void {
  if (failure === 'cancelled' || failure === 'timed_out') {
    if (refs.current.asked) refs.current.asked = false;
    return;
  }
  if (refs.current.asked) {
    refs.current.asked = false;
    return;
  }
  const unsent =
    failure === 'withheld' || failure === 'not_checked' || failure === 'changed_after_signing';
  if (step === 0 || unsent) dispatch({ type: 'failed' });
  else noted(setRun, 'nothing');
}

async function afterSend(
  sent: SendSetupResult,
  step: number,
  chain: BrowserChain,
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
  live: () => boolean,
  continues: boolean,
  hooks: StepHooks | undefined,
): Promise<void> {
  if (!sent.ok) {
    const screen = refusalScreen(step, sent.code);
    dispatch({ type: screen === 'retry' ? 'failed' : 'halfway' });
    return;
  }
  const follow = hooks?.follow ?? followUntilSettled;
  const verdict = await follow(chain, sent.sent, allowanceJournal(), waitMs, live);
  if (verdict === 'unconfirmable') {
    (hooks?.rescan ?? rescanLanding)();
    dispatch({ type: 'uncertain' });
    return;
  }
  if (verdict === 'stopped') return;
  if (verdict !== 'final') {
    noted(setRun, noteOf(verdict));
    if (step > 0) dispatch({ type: 'halfway' });
    return;
  }
  refs.current.previous = refs.current.pending;
  refs.current.permit = null;
  refs.current.shown = null;
  refs.current.pending = null;
  setRun((run) => ({ ...run, summary: null }));
  dispatch({ type: 'landed', last: !continues });
  if (!continues) (hooks?.rescan ?? rescanLanding)();
}

async function finishStep(
  signed: Signed<SignedPermit>,
  step: number,
  userId: string,
  chain: BrowserChain,
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
  live: () => boolean,
  hooks?: StepHooks,
): Promise<void> {
  if (!signed.ok) {
    afterRefusal(signed.failure, step, refs, dispatch, setRun);
    return;
  }
  const send = hooks?.send ?? sendSetup;
  const sent = await send(
    {
      permit: signed.value.permit,
      signed: signed.value.bytes,
      userId,
      chain,
      journal: allowanceJournal(),
    },
    setupPin(chain),
    globalThis.navigator.locks,
  );
  await afterSend(
    sent,
    step,
    chain,
    refs,
    dispatch,
    setRun,
    live,
    signed.value.permit.summary.continues,
    hooks,
  );
}

/**
 * The passkey is the first call. Nothing is awaited before `sign`. The promise
 * is the step, and the step holds the tap until Solana has settled it.
 */
export function startApprove(
  step: number,
  userId: string,
  wallet: string,
  chain: BrowserChain,
  sign: Sign,
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
  live: () => boolean,
  hooks?: StepHooks,
): Promise<void> {
  const permit = refs.current.permit;
  const shown = refs.current.shown;
  if (permit === null || shown === null || refs.current.signing) return Promise.resolve();
  refs.current.signing = true;
  busyWith(setRun, 'signing');
  return sign(permit, () => reload(shown, userId, wallet, step, chain, refs, dispatch, setRun))
    .then(async (signed) => {
      if (signed.ok) busyWith(setRun, 'sending');
      await finishStep(signed, step, userId, chain, refs, dispatch, setRun, live, hooks);
    })
    .finally(() => {
      refs.current.signing = false;
      busyWith(setRun, null);
    });
}
