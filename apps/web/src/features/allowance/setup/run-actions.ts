import { isAddress, type Address } from '@solana/kit';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { BrowserChain } from '@/features/chain/browser-chain';
import type { BookEntry } from '@/features/contacts/verify-book';
import type { LatestPermit, SignedPermit } from '@/features/signing/sign-allowance';
import type { Signed } from '@/features/signing/prompt-then-sign';
import type { SigningFailure } from '@/features/signing/signing-failure';
import { gateMoveHome, gateStop, submitAllowance } from '../gate';
import { allowanceJournal } from '../gate/journal';
import type { AllowancePermit } from '../gate/permit';
import type { PermitSummary } from '../gate/summary';
import { openPresetStore, writePreset } from '../presets';
import { armSetup, presetRecord, type Drafted } from './arm';
import { setupPin } from './chain-pin';
import { exitFacts } from './exit-facts';
import { changedKeys, figuresFromPermit } from './figures';
import { followUntilSettled, waitMs } from './follow-step';
import { rescanLanding } from './landing-view';
import { sameShown } from './latest';
import type { SetupEvent } from './model';
import { parsedAmounts, type AmountText } from './amounts';
import { refusalScreen } from './refusal';
import { requestStep, type PermitAsk } from './request-step';
import { reviewOf, type Review } from './review';
import { sendSetup, type SendSetupResult } from './send';
import type { AmountBase } from './use-amount';

interface Refs {
  draft: Drafted | null;
  permit: AllowancePermit | null;
  shown: PermitSummary | null;
  pending: Uint8Array | null;
  previous: Uint8Array | null;
  stop: AllowancePermit | null;
  home: AllowancePermit | null;
  asked: boolean;
  signing: boolean;
}

export interface RunState {
  review: Review | null;
  quiet: boolean;
  summary: PermitSummary | null;
  exitArmed: boolean;
  exitNote: boolean;
  left: 'stopped' | 'home' | null;
  /**
   * A signed transaction is on its way and Solana has not settled it. The
   * screen says so and its buttons do nothing: on 14 Dec 2026 the approve
   * screen sat unchanged through the wait and every tap asked for the
   * passkey again.
   */
  sending: boolean;
}

export interface Bag {
  amounts: AmountText;
  contacts: readonly BookEntry[];
  base: AmountBase | null;
  chain: BrowserChain;
}

type Sign = (permit: AllowancePermit, latest: LatestPermit) => Promise<Signed<SignedPermit>>;
type SetRun = Dispatch<SetStateAction<RunState>>;
type RefsRef = RefObject<Refs>;

export function emptyRefs(): Refs {
  return {
    draft: null,
    permit: null,
    shown: null,
    pending: null,
    previous: null,
    stop: null,
    home: null,
    asked: false,
    signing: false,
  };
}

export function emptyRun(): RunState {
  return {
    review: null,
    quiet: false,
    summary: null,
    exitArmed: false,
    exitNote: false,
    left: null,
    sending: false,
  };
}

function sending(setRun: SetRun, now: boolean): void {
  setRun((run) => ({ ...run, sending: now }));
}

function quiet(setRun: SetRun): void {
  setRun((run) => ({ ...run, quiet: true }));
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
  const parsed = parsedAmounts(bag.amounts);
  if (!live() || bag.base === null || parsed === null || !isAddress(wallet)) {
    if (live()) quiet(setRun);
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
    if (live() && !armed.ok) quiet(setRun);
    return;
  }
  const wrote = await writePreset(await openPresetStore(), presetRecord(userId, armed.draft));
  if (!live() || !wrote.ok) {
    if (live()) quiet(setRun);
    return;
  }
  refs.current.draft = armed.draft;
  setRun((run) => ({
    ...run,
    quiet: false,
    review: reviewOf(armed.draft.input, armed.draft.plan, bag.contacts),
  }));
  dispatch({ type: 'preset', written: true, forgetKey: armed.draft.warning === 'may_be_cleared' });
}

function session(wallet: string): Address | null {
  return isAddress(wallet) ? wallet : null;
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
  setRun((run) => ({ ...run, summary: result.permit.summary, quiet: false }));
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
  else quiet(setRun);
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
  if (verdict !== 'final') {
    if (step > 0) dispatch({ type: 'halfway' });
    else quiet(setRun);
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
  return sign(permit, () => reload(shown, userId, wallet, step, chain, refs, dispatch, setRun))
    .then(async (signed) => {
      if (signed.ok) sending(setRun, true);
      await finishStep(signed, step, userId, chain, refs, dispatch, setRun, live, hooks);
    })
    .finally(() => {
      refs.current.signing = false;
      sending(setRun, false);
    });
}

async function oneExit(
  chain: BrowserChain,
  wallet: Address,
  config: Address | null,
  kind: 'stop' | 'home',
): Promise<AllowancePermit | null> {
  const read = () => exitFacts(chain, wallet, config);
  const deps = { chain, now: () => Date.now() };
  const choices = { unwrapSol: true, closeTokenAccounts: true };
  const result =
    kind === 'stop' ? await gateStop(read, deps) : await gateMoveHome(read, choices, deps);
  return result.ok ? result.permit : null;
}

export async function armExits(
  wallet: string,
  chain: BrowserChain,
  refs: RefsRef,
  setRun: SetRun,
  live: () => boolean,
): Promise<void> {
  const main = session(wallet);
  if (main === null) return;
  const config = refs.current.draft?.config ?? null;
  const stop = await oneExit(chain, main, config, 'stop');
  const home = await oneExit(chain, main, config, 'home');
  if (!live()) return;
  refs.current.stop = stop;
  refs.current.home = home;
  setRun((run) => ({ ...run, exitArmed: true, quiet: stop === null && home === null }));
}

async function reloadExit(
  kind: 'stop' | 'home',
  wallet: string,
  chain: BrowserChain,
  refs: RefsRef,
  setRun: SetRun,
): Promise<AllowancePermit | null> {
  const main = session(wallet);
  const current = kind === 'stop' ? refs.current.stop : refs.current.home;
  if (main === null || current === null) return null;
  const fresh = await oneExit(chain, main, refs.current.draft?.config ?? null, kind);
  if (fresh === null) return null;
  if (sameShown(current.summary, fresh) !== null) return fresh;
  if (kind === 'stop') refs.current.stop = fresh;
  else refs.current.home = fresh;
  refs.current.asked = true;
  setRun((run) => ({ ...run, exitNote: true, summary: fresh.summary }));
  return null;
}

async function finishExit(
  signed: Signed<SignedPermit>,
  kind: 'stop' | 'home',
  userId: string,
  chain: BrowserChain,
  refs: RefsRef,
  setRun: SetRun,
  live: () => boolean,
): Promise<void> {
  if (!signed.ok) {
    if (refs.current.asked) refs.current.asked = false;
    else quiet(setRun);
    return;
  }
  const sent = await submitAllowance({
    permit: signed.value.permit,
    signed: signed.value.bytes,
    userId,
    chain,
    journal: allowanceJournal(),
  });
  if (!sent.ok) {
    quiet(setRun);
    return;
  }
  const verdict = await followUntilSettled(chain, sent.sent, allowanceJournal(), waitMs, live);
  if (verdict === 'final')
    setRun((run) => ({ ...run, left: kind === 'stop' ? 'stopped' : 'home' }));
  else quiet(setRun);
}

/**
 * The passkey is the first call. Nothing is awaited before `sign`. The tap is
 * held until Solana has settled it.
 */
export function startExit(
  kind: 'stop' | 'home',
  userId: string,
  wallet: string,
  chain: BrowserChain,
  sign: Sign,
  refs: RefsRef,
  setRun: SetRun,
  live: () => boolean,
): void {
  const permit = kind === 'stop' ? refs.current.stop : refs.current.home;
  if (permit === null || refs.current.signing) return;
  refs.current.signing = true;
  void sign(permit, () => reloadExit(kind, wallet, chain, refs, setRun))
    .then(async (signed) => {
      if (signed.ok) sending(setRun, true);
      await finishExit(signed, kind, userId, chain, refs, setRun, live);
    })
    .finally(() => {
      refs.current.signing = false;
      sending(setRun, false);
    });
}
