import type { BrowserChain } from '@/features/chain/browser-chain';
import type { GateCode } from '../gate/constants';
import type { JournalEntry } from '../gate/journal';
import { sentOf } from '../gate/journal';
import { loadDeviceSigner } from '../device/key';
import { openDeviceKeyStore } from '../device/store';
import type { DeviceKeySigner } from '../device/status';
import { gatePay } from '../gate/spend';
import type { PayAsk, SpendDeps, SpendResult } from '../gate/spend-types';
import { bookOf } from '../prices';
import { loadSpendSession, spendChain } from './live-read';
import { answerTap, applyFresh, resumeJournal, showSheet, spendLatest } from './machine';
import type { SpendMachine } from './machine';
import type { Armed, Bag, OfferSets } from './offer-bag';
import type { LookInput, Prepared } from './offer-look';
import { prepareSpend } from './offer-look';
import { notSentWords, type Sentence } from './offer-model';
import { fetchScreen } from './offer-post';
import { gateStored, openTrade, type StoredAsk } from './offer-run';
import {
  sendSigned,
  settleSignature,
  thrownAfterSend,
  type ClaimTarget,
  type Settled,
  type SignedSpend,
} from './offer-send';
import type { SolPricePair } from './sol-amount';

function current(held: Bag, generation: number): boolean {
  return held.live && held.generation === generation;
}

/** A flight that outlived its sheet must not leave the next person stuck on it. */
function leaveStale(held: Bag, sets: OfferSets, generation: number): boolean {
  if (current(held, generation)) return false;
  held.busy = false;
  if (held.machine?.phase === 'signing') sets.machine(null);
  return true;
}

/** A fresh read. A direct property check would stay narrowed across an await. */
function going(held: Bag, signal: AbortSignal): boolean {
  return held.live && !signal.aborted;
}

function arm(held: Bag): Armed {
  held.follow.abort();
  const follow = new AbortController();
  held.follow = follow;
  held.generation += 1;
  return { signal: follow.signal, generation: held.generation };
}

export function lookInput(held: Bag, signal: AbortSignal): LookInput | null {
  if (held.chain === null) return null;
  return {
    chain: held.chain,
    userId: held.userId,
    holdings: held.holdings,
    pay: held.pay,
    trade: held.trade,
    signal,
  };
}

export function depsFor(held: Bag): SpendDeps | null {
  const chain = held.chain;
  if (chain === null) return null;
  const userId = held.userId;
  return {
    userId,
    journal: held.journal,
    now: () => Date.now(),
    chain: spendChain(chain),
    load: () => loadSpendSession(chain, userId),
  };
}

async function signerOf(userId: string): Promise<DeviceKeySigner | null> {
  try {
    const store = await openDeviceKeyStore();
    const loaded = await loadDeviceSigner(store, userId);
    return loaded.ok ? loaded.signer : null;
  } catch {
    return null;
  }
}

function noteOrSent(code: GateCode, sets: OfferSets): void {
  if (code === 'fee_low' || code === 'payee_no_account') {
    sets.look({ kind: 'note', note: code });
    return;
  }
  sets.sentence(notSentWords(code));
}

function failClosed(held: Bag, sets: OfferSets): void {
  held.busy = false;
  held.stored = null;
  sets.sentence('notSent');
  sets.machine(null);
}

function sentenceOf(
  outcome: 'confirmed' | 'failed' | 'cannot_tell',
  role: 'pay' | 'trade',
): Sentence {
  if (outcome === 'confirmed') return 'confirmed';
  if (outcome === 'failed') return 'failed';
  return role === 'trade' ? 'cannotTellTrade' : 'cannotTellPay';
}

function settle(held: Bag, shot: TapShot, sets: OfferSets, outcome: Settled): void {
  if (outcome === 'left') return;
  if (outcome === 'not_sent') {
    failClosed(held, sets);
    return;
  }
  const role = shot.stored.role;
  sets.sentence(sentenceOf(outcome, role));
  if (outcome === 'failed') {
    sets.machine(null);
    return;
  }
  const next = resumeJournal(role);
  if (next !== null) sets.machine(next);
}

function hear(held: Bag, next: SpendResult, sets: OfferSets): void {
  const state = held.machine;
  if (state === null) return;
  const heard = applyFresh(state, next);
  if (state.signing && heard.phase === 'sheet') {
    sets.machine({
      ...heard,
      phase: 'signing',
      signing: true,
      canApprove: false,
      pending: state.pending,
    });
    return;
  }
  sets.machine(heard);
}

/**
 * The ask and the deps this tap will use. Read once, before the signature,
 * so a later edit of the sheet cannot change the claim or the send.
 */
interface TapShot {
  readonly deps: SpendDeps;
  readonly chain: BrowserChain | null;
  readonly stored: StoredAsk;
  readonly target: ClaimTarget | null;
  readonly onClaim: Bag['onClaim'];
  readonly userId: string;
}

function shotOf(held: Bag): TapShot | null {
  const deps = held.deps;
  const stored = held.stored;
  if (deps === null || stored === null) return null;
  return {
    deps,
    chain: held.chain,
    stored,
    target: pinnedTarget(held),
    onClaim: held.onClaim,
    userId: held.userId,
  };
}

/** The tap. Signing starts in this turn. Nothing is awaited before the shot is taken. */
export function tap(held: Bag, sets: OfferSets): void {
  if (held.busy || held.signer === null || held.deps === null || held.stored === null) return;
  const state = held.machine;
  if (state === null || state.permit === null) return;
  const shot = shotOf(held);
  if (shot === null) return;
  const sheet = state.permit;
  held.busy = true;
  const tapped = answerTap(
    state,
    held.signer,
    spendLatest(
      sheet,
      () => gateStored(shot.deps, shot.stored),
      (next) => {
        hear(held, next, sets);
      },
    ),
    Date.now,
  );
  sets.machine(tapped);
  if (!tapped.signing) {
    held.busy = false;
    if (tapped.phase === 'regate') void again(held, sets);
    return;
  }
  const pending = tapped.pending;
  if (pending === null) {
    held.busy = false;
    return;
  }
  void after(held, pending, sets, arm(held), shot);
}

function cannotTell(shot: TapShot, sets: OfferSets): void {
  const role = shot.stored.role === 'trade' ? 'trade' : 'pay';
  sets.sentence(sentenceOf('cannot_tell', role));
}

async function after(
  held: Bag,
  pending: NonNullable<SpendMachine['pending']>,
  sets: OfferSets,
  armed: Armed,
  shot: TapShot,
): Promise<void> {
  const flight = { posted: false };
  try {
    const signed = await pending;
    if (leaveStale(held, sets, armed.generation)) return;
    if (!signed.ok) {
      held.busy = false;
      if (signed.failure !== 'withheld') failClosed(held, sets);
      return;
    }
    await broadcast(held, sets, signed.value, armed, flight, shot);
  } catch {
    if (leaveStale(held, sets, armed.generation)) return;
    held.busy = false;
    if (thrownAfterSend(flight.posted) === 'cannot_tell') {
      cannotTell(shot, sets);
      return;
    }
    failClosed(held, sets);
  }
}

async function deviceKeyAddress(userId: string) {
  const signer = await signerOf(userId);
  return signer === null ? null : signer.address;
}

/** The ask, units, and SOL pair captured on the sheet. Null when no sheet is open. */
export function pinnedTarget(held: Bag): ClaimTarget | null {
  const stored = held.stored;
  if (stored === null) return null;
  return {
    requestId: stored.requestId,
    baseUnits: stored.pay?.amount ?? stored.trade?.amount ?? null,
    sol: stored.sol,
  };
}

/** Writes the sheet from the id captured before any await, not the id the form has now. */
export function assignSheet(
  held: Bag,
  opened: StoredAsk,
  requestId: string | null,
  sol: SolPricePair | null,
): void {
  held.stored = { ...opened, requestId, sol };
}

async function broadcast(
  held: Bag,
  sets: OfferSets,
  signed: SignedSpend,
  armed: Armed,
  flight: { posted: boolean },
  shot: TapShot,
): Promise<void> {
  const chain = shot.chain;
  if (chain === null) {
    held.busy = false;
    failClosed(held, sets);
    return;
  }
  const outcome = await sendSigned(shot.deps, chain, signed, shot.target, armed.signal, {
    deviceAddress: () => deviceKeyAddress(shot.userId),
    onClaim: shot.onClaim,
    onPosted: () => {
      flight.posted = true;
      if (!current(held, armed.generation) || held.machine === null) return;
      sets.machine({ ...held.machine, sent: true });
    },
  });
  if (leaveStale(held, sets, armed.generation)) return;
  held.busy = false;
  settle(held, shot, sets, outcome);
}

async function payGate(
  deps: SpendDeps,
  prepared: Prepared,
): Promise<{ result: SpendResult; stored: StoredAsk } | null> {
  if (prepared.contact === null) return null;
  const pay: PayAsk = { contact: prepared.contact, mint: prepared.mint, amount: prepared.amount };
  return {
    result: await gatePay(deps, pay),
    stored: {
      role: 'pay',
      pay,
      trade: null,
      contact: prepared.contact,
      requestId: null,
      sol: null,
    },
  };
}

async function tradeGate(
  held: Bag,
  deps: SpendDeps,
  prepared: Prepared,
  signal: AbortSignal,
): Promise<{ result: SpendResult; stored: StoredAsk } | null> {
  const chain = held.chain;
  if (chain === null || prepared.outputMint === null) return null;
  // The taker is the allowance wallet from this read, not the signed-in page wallet.
  const session = await loadSpendSession(chain, held.userId);
  if (session === null) return null;
  const opened = await openTrade(
    deps,
    session.balances.wallet,
    prepared.mint,
    prepared.outputMint,
    prepared.amount,
    signal,
  );
  return {
    result: opened.result,
    stored: {
      role: 'trade',
      pay: null,
      trade: opened.stored,
      contact: null,
      requestId: null,
      sol: null,
    },
  };
}

async function gated(
  held: Bag,
  prepared: Prepared,
  signal: AbortSignal,
): Promise<{ result: SpendResult; stored: StoredAsk } | null> {
  const deps = held.deps;
  if (deps === null) return null;
  if (prepared.role === 'pay') return payGate(deps, prepared);
  return tradeGate(held, deps, prepared, signal);
}

async function present(
  held: Bag,
  result: SpendResult,
  sets: OfferSets,
  signal: AbortSignal,
): Promise<void> {
  if (!result.ok || held.stored === null) return;
  if (held.stored.role === 'trade') {
    sets.machine(showTrade(result));
    return;
  }
  sets.machine(showPay(result, 'pending'));
  const contact = held.stored.contact;
  const outcome = contact === null ? 'cannot_say' : await fetchScreen(contact, signal);
  if (!held.live || signal.aborted || held.machine?.permit !== result.permit) return;
  sets.machine(showPay(result, outcome));
}

function showTrade(result: Extract<SpendResult, { ok: true }>): SpendMachine {
  return showSheet('trade', result.permit, 'none');
}

function showPay(
  result: Extract<SpendResult, { ok: true }>,
  screen: 'pending' | 'clear' | 'listed' | 'cannot_say',
): SpendMachine {
  return showSheet('pay', result.permit, screen);
}

async function again(held: Bag, sets: OfferSets): Promise<void> {
  const deps = held.deps;
  const stored = held.stored;
  if (deps === null || stored === null) {
    failClosed(held, sets);
    return;
  }
  held.work?.abort();
  const work = new AbortController();
  held.work = work;
  const result = await gateStored(deps, stored);
  if (!held.live || work.signal.aborted) return;
  if (!result.ok) {
    sets.machine(null);
    noteOrSent(result.code, sets);
    return;
  }
  await present(held, result, sets, work.signal);
}

async function readySigner(
  held: Bag,
  sets: OfferSets,
  signal: AbortSignal,
): Promise<LookInput | null> {
  const signer = await signerOf(held.userId);
  if (!held.live || signal.aborted) return null;
  if (signer === null || held.chain === null) {
    sets.sentence('notSent');
    return null;
  }
  held.signer = signer;
  held.deps = depsFor(held);
  const input = lookInput(held, signal);
  if (input === null || held.deps === null) {
    sets.sentence('notSent');
    return null;
  }
  return input;
}

async function openSheet(held: Bag, sets: OfferSets, signal: AbortSignal): Promise<void> {
  // The ask and the form are taken together, before the device key loads.
  // A later form would claim this ask for a payment the proof does not match.
  const requestId = held.requestId;
  const form = lookInput(held, signal);
  const ready = await readySigner(held, sets, signal);
  if (ready === null || form === null) return;
  const prepared = await prepareSpend(form);
  if (!going(held, signal)) return;
  if (prepared === null) {
    sets.sentence('notSent');
    return;
  }
  const opened = await gated(held, prepared, signal);
  if (!going(held, signal)) return;
  if (opened === null || (opened.stored.pay === null && opened.stored.trade === null)) {
    if (opened !== null && !opened.result.ok) noteOrSent(opened.result.code, sets);
    else sets.sentence('notSent');
    return;
  }
  if (!opened.result.ok) {
    noteOrSent(opened.result.code, sets);
    return;
  }
  assignSheet(held, opened.stored, requestId, prepared.sol);
  const prices = form.holdings === null ? null : bookOf(form.holdings);
  const { amount, mint, outputMint } = prepared;
  sets.label({ name: prepared.name, prices, asked: { amount, mint, outputMint } });
  await present(held, opened.result, sets, signal);
}

/** Cancel does nothing while a signature is in flight, even if an old sentence is still showing. */
export function cancelSheet(held: Bag, sets: OfferSets): void {
  if (held.busy) return;
  const phase = held.machine?.phase;
  if (held.sentence === null && (phase === 'signing' || phase === 'following')) return;
  held.busy = false;
  sets.machine(null);
  sets.label(null);
}

/** True while a signature is in flight, so a leftover sentence cannot clear the sheet. */
export function sheetLocked(
  machine: SpendMachine | null,
  sentence: Sentence | null,
  busy: boolean,
): boolean {
  if (busy) return true;
  const phase = machine?.phase;
  return (phase === 'signing' || phase === 'following') && sentence === null;
}

/** Load the device key before the sheet exists. The button's tap is not the signature. */
export async function begin(held: Bag, sets: OfferSets): Promise<void> {
  if (held.opening || held.busy || held.chain === null) return;
  const phase = held.machine?.phase;
  if (phase === 'signing' || phase === 'following') return;
  held.opening = true;
  held.work?.abort();
  const work = new AbortController();
  held.work = work;
  try {
    await openSheet(held, sets, work.signal);
  } catch {
    if (held.live) sets.sentence('notSent');
  } finally {
    held.opening = false;
  }
}

async function openEntry(held: Bag): Promise<JournalEntry | null> {
  try {
    const read = await held.journal.get(held.userId);
    if (!held.live || read.status === 'empty') return null;
    const found = read.entries.find((row) => row.operation === 'pay' || row.operation === 'trade');
    return found ?? null;
  } catch {
    return null;
  }
}

/** A reload follows the open pay or trade. It does not offer another tap. */
export async function resume(held: Bag, sets: OfferSets): Promise<void> {
  const entry = await openEntry(held);
  if (entry === null || held.chain === null || !held.live) return;
  const next = resumeJournal(entry.operation);
  if (next === null) return;
  sets.machine(next);
  const armed = arm(held);
  const outcome = await settleSignature(held.chain, held.journal, sentOf(entry), armed.signal);
  if (!current(held, armed.generation) || outcome === 'left') return;
  const role = entry.operation === 'trade' ? 'trade' : 'pay';
  sets.sentence(sentenceOf(outcome, role));
  if (outcome === 'failed') sets.machine(null);
}
