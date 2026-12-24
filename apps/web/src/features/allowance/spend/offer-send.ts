import type { Address } from '@solana/kit';
import type { BrowserChain } from '@/features/chain/browser-chain';
import type { ChainVerdict } from '@/features/send/send-follow-view';
import type { ClaimHold } from '../claim-hold';
import { followAllowance } from '../gate/follow';
import type { Journal } from '../gate/journal';
import { journalAnswer } from '../gate/journal-wait';
import type { AllowancePermit } from '../gate/permit';
import { readSignedPermit } from '../gate/permit';
import { submitSpend } from '../gate/spend-submit';
import type { SpendDeps } from '../gate/spend-types';
import type { SentAllowance } from '../gate/types';
import { rescanLanding } from '../setup/landing-view';
import { claimAsk, markPaid, type PaidOutcome } from './offer-post';
import type { SolPricePair } from './sol-amount';

export type Settled = 'confirmed' | 'failed' | 'cannot_tell' | 'not_sent' | 'left';

export interface SignedSpend {
  readonly permit: AllowancePermit;
  readonly bytes: Uint8Array;
}

type ClaimFn = (
  requestId: string,
  signature: string,
  baseUnits: string,
  sol: SolPricePair | null,
  signal: AbortSignal,
) => Promise<ClaimHold>;

/** The ask the sheet opened for. A null id is a payment that was not an ask. */
export interface ClaimTarget {
  readonly requestId: string | null;
  readonly baseUnits: bigint | null;
  readonly sol: SolPricePair | null;
}

type MarkFn = (signature: string, signal: AbortSignal) => Promise<PaidOutcome | null>;

type ReadFn = (
  permit: AllowancePermit,
  bytes: Uint8Array,
) => Promise<{ readonly signature: string } | null>;

/** Stand-ins for tests. Production omits them and uses the routes and the gate. */
export interface SendHooks {
  readonly claim?: ClaimFn;
  readonly submit?: typeof submitSpend;
  readonly mark?: MarkFn;
  readonly readSignature?: ReadFn;
  /** The device key loaded for this user. submitSpend compares it with the permit. */
  readonly deviceAddress?: () => Promise<Address | null>;
  /** Told what the server answered for the ask, whatever then becomes of the payment. */
  readonly onClaim?: (requestId: string, hold: ClaimHold) => void;
  /** Set once the signature is being followed, before the follow. */
  readonly onPosted?: () => void;
}

function wait(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(true);
      return;
    }
    const timer = setTimeout(() => {
      resolve(false);
    }, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve(true);
      },
      { once: true },
    );
  });
}

/** `never` is proof, as in Send: it can no longer land, so nothing left the allowance. */
function verdictOf(verdict: ChainVerdict): Exclude<Settled, 'left' | 'not_sent'> {
  if (verdict === 'final') return 'confirmed';
  if (verdict === 'landed_failed' || verdict === 'never') return 'failed';
  return 'cannot_tell';
}

/**
 * A throw after the send was accepted is not "nothing was sent". The money
 * may be on its way. A throw before that is.
 */
export function thrownAfterSend(posted: boolean): 'cannot_tell' | 'not_sent' {
  return posted ? 'cannot_tell' : 'not_sent';
}

/**
 * Poll until the signature settles. The first look is immediate. Later looks
 * wait the interval the follow result names, including zero, so a pending
 * signature yields.
 */
export async function followSettled(
  chain: BrowserChain,
  sent: SentAllowance,
  signal: AbortSignal,
): Promise<Exclude<Settled, 'not_sent'>> {
  let pause = 0;
  let opened = false;
  while (pause >= 0) {
    if (signal.aborted) return 'left';
    if (opened && (await wait(pause, signal))) return 'left';
    opened = true;
    const look = await followAllowance(chain, sent);
    if (look.pollAfterMs === null) return verdictOf(look.verdict);
    pause = look.pollAfterMs;
  }
  return 'left';
}

async function removeRow(journal: Journal, signature: string): Promise<void> {
  await journalAnswer(() => journal.remove(signature));
}

/**
 * The chain is final, so the journal row goes whatever the mark says.
 * Home and the screen both use this. The claim, not the row, stops a second payment.
 */
export async function finalHold(
  mark: (signature: string, signal: AbortSignal) => Promise<unknown>,
  signature: string,
  signal: AbortSignal,
): Promise<'drop'> {
  try {
    await mark(signature, signal);
  } catch {
    // A mark that throws still drops. The server proves the claim on the next read.
  }
  return 'drop';
}

/**
 * Mark by the signature, then drop the row. A proof that is refused does not
 * keep the row: the claim already stops a second payment of that ask.
 */
export async function settleSignature(
  chain: BrowserChain,
  journal: Journal,
  sent: SentAllowance,
  signal: AbortSignal,
  mark: MarkFn = markPaid,
): Promise<Exclude<Settled, 'not_sent'>> {
  const verdict = await followSettled(chain, sent, signal);
  if (verdict === 'left') return 'left';
  if (verdict === 'confirmed') await finalHold(mark, sent.signature, signal);
  if (!signal.aborted) await removeRow(journal, sent.signature);
  // The allowance's own card shows what is in it and what is left today.
  rescanLanding();
  return verdict;
}

function claimFor(
  target: ClaimTarget | null,
  signal: AbortSignal,
  { claim = claimAsk, onClaim }: SendHooks,
): ((signature: string) => Promise<ClaimHold>) | undefined {
  if (target === null || target.requestId === null || target.baseUnits === null) return undefined;
  const requestId = target.requestId;
  const units = target.baseUnits.toString();
  const sol = target.sol;
  return async (signature) => {
    const hold = await claim(requestId, signature, units, sol, signal);
    // Only words depend on this, so it can neither fail the payment nor hold it up.
    queueMicrotask(() => {
      onClaim?.(requestId, hold);
    });
    return hold;
  };
}

async function posted(
  deps: SpendDeps,
  chain: BrowserChain,
  signed: SignedSpend,
  target: ClaimTarget | null,
  signal: AbortSignal,
  hooks: SendHooks,
): Promise<Settled> {
  let sentOk = false;
  try {
    const submit = hooks.submit ?? submitSpend;
    const sent = await submit(globalThis.navigator.locks, {
      permit: signed.permit,
      signed: signed.bytes,
      userId: deps.userId,
      chain: deps.chain,
      journal: deps.journal,
      deviceAddress: hooks.deviceAddress,
      claim: claimFor(target, signal, hooks),
    });
    if (signal.aborted) return 'left';
    if (!sent.ok) return 'not_sent';
    sentOk = true;
    hooks.onPosted?.();
    return await settleSignature(chain, deps.journal, sent.sent, signal, hooks.mark);
  } catch {
    return thrownAfterSend(sentOk);
  }
}

/**
 * A sheet opened for an ask claims that ask after the journal write. A refused
 * claim sends nothing. A lost claim keeps the row and sends nothing. A payment
 * with no ask still broadcasts. A send the node did not accept is followed
 * the same way as one it did, so the sheet does not say nothing was sent.
 */
export async function sendSigned(
  deps: SpendDeps,
  chain: BrowserChain,
  signed: SignedSpend,
  target: ClaimTarget | null,
  signal: AbortSignal,
  hooks: SendHooks = {},
): Promise<Settled> {
  const read = hooks.readSignature ?? readSignedPermit;
  const opened = await read(signed.permit, signed.bytes);
  if (opened === null) return 'not_sent';
  if (target !== null && target.requestId !== null && target.baseUnits === null) return 'not_sent';
  return posted(deps, chain, signed, target, signal, hooks);
}
