import type { Address } from '@solana/kit';
import type { Dispatch } from 'react';
import type { BrowserChain } from '@/features/chain/browser-chain';
import type { SignedPermit } from '@/features/signing/sign-allowance';
import type { Signed } from '@/features/signing/prompt-then-sign';
import { gateMoveHome, gateStop, submitAllowance } from '../gate';
import { allowanceJournal } from '../gate/journal';
import type { AllowancePermit } from '../gate/permit';
import { exitFacts, leavingConfig } from './exit-facts';
import { followUntilSettled, waitMs } from './follow-step';
import { rescanLanding } from './landing-view';
import { sameShown } from './latest';
import { noteOf, type SetupEvent } from './model';
import {
  busyWith,
  noted,
  session,
  type ExitReady,
  type RefsRef,
  type SetRun,
  type Sign,
} from './run-state';

/** The ways out of a setup that stopped halfway: stop the AI, or bring the money home. */

type ExitKind = 'stop' | 'home';

interface OneExit {
  readonly ready: ExitReady;
  readonly permit: AllowancePermit | null;
}

async function oneExit(
  chain: BrowserChain,
  wallet: Address,
  config: Address,
  kind: ExitKind,
): Promise<OneExit> {
  const read = () => exitFacts(chain, wallet, config);
  const deps = { chain, now: () => Date.now() };
  const choices = { unwrapSol: true, closeTokenAccounts: true };
  const result =
    kind === 'stop' ? await gateStop(read, deps) : await gateMoveHome(read, choices, deps);
  if (result.ok) return { ready: 'ready', permit: result.permit };
  return { ready: result.code === 'nothing_to_do' ? 'nothing' : 'unread', permit: null };
}

const NOTHING: OneExit = { ready: 'nothing', permit: null };
const UNREAD: OneExit = { ready: 'unread', permit: null };

async function bothExits(
  chain: BrowserChain,
  userId: string,
  wallet: Address,
  drafted: Address | null,
): Promise<readonly [OneExit, OneExit]> {
  const config = drafted ?? (await leavingConfig(chain, userId, wallet));
  if (config === 'unread') return [UNREAD, UNREAD];
  if (config === null) return [NOTHING, NOTHING];
  const stop = await oneExit(chain, wallet, config, 'stop');
  return [stop, await oneExit(chain, wallet, config, 'home')];
}

/** Gets both ways out ready, so a tap can go straight to the passkey. With nothing left in either, the setup starts over. */
export async function armExits(
  userId: string,
  wallet: string,
  chain: BrowserChain,
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
  live: () => boolean,
): Promise<void> {
  const main = session(wallet);
  if (main === null) return;
  setRun((run) => ({ ...run, exits: null }));
  const [stop, home] = await bothExits(chain, userId, main, refs.current.draft?.config ?? null);
  if (!live()) return;
  refs.current.stop = stop.permit;
  refs.current.home = home.permit;
  setRun((run) => ({ ...run, exits: { stop: stop.ready, home: home.ready } }));
  if (stop.ready === 'nothing' && home.ready === 'nothing') dispatch({ type: 'emptied' });
}

/** The exit again, from what the chain says now. Null shows what changed, and signs nothing. */
async function reloadExit(
  kind: ExitKind,
  wallet: string,
  chain: BrowserChain,
  refs: RefsRef,
  setRun: SetRun,
): Promise<AllowancePermit | null> {
  const main = session(wallet);
  const current = kind === 'stop' ? refs.current.stop : refs.current.home;
  if (main === null || current === null) return null;
  const { permit } = await oneExit(chain, main, current.summary.config, kind);
  if (permit === null) return null;
  if (sameShown(current.summary, permit) !== null) return permit;
  if (kind === 'stop') refs.current.stop = permit;
  else refs.current.home = permit;
  refs.current.asked = true;
  setRun((run) => ({ ...run, exitNote: true, summary: permit.summary }));
  return null;
}

async function finishExit(
  signed: Signed<SignedPermit>,
  kind: ExitKind,
  userId: string,
  chain: BrowserChain,
  refs: RefsRef,
  setRun: SetRun,
  live: () => boolean,
): Promise<void> {
  if (!signed.ok) {
    const dismissed = signed.failure === 'cancelled' || signed.failure === 'timed_out';
    if (!refs.current.asked && !dismissed) noted(setRun, 'nothing');
    refs.current.asked = false;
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
    noted(setRun, 'nothing');
    return;
  }
  const verdict = await followUntilSettled(chain, sent.sent, allowanceJournal(), waitMs, live);
  if (verdict === 'stopped') return;
  if (verdict === 'final') {
    const left = kind === 'stop' ? 'stopped' : 'home';
    setRun((run) => ({ ...run, left, exitNote: false, summary: null }));
    rescanLanding();
    return;
  }
  noted(setRun, noteOf(verdict));
  if (verdict === 'unconfirmable') rescanLanding();
}

/**
 * The passkey is the first call. Nothing is awaited before `sign`. The tap is
 * held until Solana has settled it. Once it is signed the person has chosen a
 * way out, so the screen stays on them, whatever a scan finds meanwhile.
 */
export function startExit(
  kind: ExitKind,
  userId: string,
  wallet: string,
  chain: BrowserChain,
  sign: Sign,
  refs: RefsRef,
  dispatch: Dispatch<SetupEvent>,
  setRun: SetRun,
  live: () => boolean,
): void {
  const permit = kind === 'stop' ? refs.current.stop : refs.current.home;
  if (permit === null || refs.current.signing) return;
  refs.current.signing = true;
  busyWith(setRun, 'signing');
  void sign(permit, () => reloadExit(kind, wallet, chain, refs, setRun))
    .then(async (signed) => {
      if (signed.ok) {
        busyWith(setRun, 'sending');
        dispatch({ type: 'halfway' });
      }
      await finishExit(signed, kind, userId, chain, refs, setRun, live);
    })
    .finally(() => {
      refs.current.signing = false;
      busyWith(setRun, null);
    });
}
