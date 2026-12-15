import { isAddress, type Address } from '@solana/kit';
import { findAssociatedTokenAccount } from '@voxsol/allowance';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { BrowserChain } from '@/features/chain/browser-chain';
import type { Holdings } from '@/features/portfolio/holdings';
import type { AmountUnit } from '@/features/send/form-choice';
import { ALLOWANCE_TOKENS } from '../constants';
import { allowanceJournal } from '../gate/journal';
import type { SpendLoaded } from '../gate/spend-types';
import { pricesFromHoldings, spendBaseUnits } from './amounts';
import { canSpend, type SpendAnswer, type SpendIntent, type SpendSnapshot } from './can-spend';
import { loadSpendSession, readSolPair } from './live-read';
import type { PayOffer, TradeOffer } from './offer-props';
import type { SolPricePair } from './sol-amount';

export interface LookInput {
  readonly chain: BrowserChain;
  readonly userId: string;
  readonly holdings: Holdings | null;
  readonly pay: PayOffer | null;
  readonly trade: TradeOffer | null;
  readonly signal: AbortSignal;
}

/** What the form would spend. Recomputed when the person asks, so a stale render is not the amount. */
export interface Prepared {
  readonly role: 'pay' | 'trade';
  readonly amount: bigint;
  readonly mint: Address;
  readonly decimals: number;
  readonly symbol: TokenSymbol;
  readonly outputMint: Address | null;
  readonly contact: Address | null;
  readonly name: string | null;
  /** The pair a SOL rupee amount used. Null for every other amount. */
  readonly sol: SolPricePair | null;
}

/**
 * Why the allowance can't pay, said under the main wallet's button:
 * - fee_low: the device key's fee money is low;
 * - payee_no_account: the person has no account for that token yet;
 * - paused: Swig's program on chain is not the build VoxSol checked (the
 *   pin), so the gate refuses every spend until the pin is moved on.
 */
export type OfferNote = 'fee_low' | 'payee_no_account' | 'paused';

export type ButtonLook =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'note'; readonly note: OfferNote }
  | {
      readonly kind: 'ready';
      readonly left: bigint;
      readonly symbol: TokenSymbol;
      readonly decimals: number;
    };

interface Asked {
  readonly role: 'pay' | 'trade';
  readonly token: TokenSymbol;
  readonly value: string;
  readonly unit: AmountUnit;
  readonly contact: Address | null;
  readonly name: string | null;
  readonly output: TokenSymbol | null;
}

function halted(signal: AbortSignal): boolean {
  return signal.aborted;
}

function meta(symbol: TokenSymbol): { mint: Address; decimals: number } | null {
  const token = ALLOWANCE_TOKENS.find((item) => item.symbol === symbol);
  if (token === undefined) return null;
  return { mint: token.mint, decimals: token.decimals };
}

function payAsked(pay: PayOffer): Asked | null {
  if (!isAddress(pay.contact)) return null;
  return {
    role: 'pay',
    token: pay.token,
    value: pay.value,
    unit: pay.unit,
    contact: pay.contact,
    name: pay.name,
    output: null,
  };
}

function tradeAsked(trade: TradeOffer): Asked | null {
  if (trade.from === trade.to) return null;
  return {
    role: 'trade',
    token: trade.from,
    value: trade.value,
    unit: trade.unit,
    contact: null,
    name: null,
    output: trade.to,
  };
}

function asked(input: LookInput): Asked | null {
  if ((input.pay === null) === (input.trade === null)) return null;
  if (input.pay !== null) return payAsked(input.pay);
  return input.trade === null ? null : tradeAsked(input.trade);
}

async function solPair(input: LookInput, ask: Asked): Promise<SolPricePair | null> {
  if (ask.token !== 'SOL' || ask.unit !== 'inr' || input.holdings === null) return null;
  return readSolPair(input.chain, input.holdings);
}

async function priced(
  input: LookInput,
  ask: Asked,
): Promise<{ readonly amount: bigint; readonly sol: SolPricePair | null } | null> {
  const prices = input.holdings === null ? null : pricesFromHoldings(input.holdings, ask.token);
  const sol = await solPair(input, ask);
  if (input.signal.aborted) return null;
  const amount = spendBaseUnits(ask.token, ask.value, ask.unit, prices, sol);
  if (amount === null) return null;
  return { amount, sol };
}

/** The form as it stands, in base units. Null when this form cannot name an amount. */
export async function prepareSpend(input: LookInput): Promise<Prepared | null> {
  const ask = asked(input);
  if (ask === null || input.signal.aborted) return null;
  const token = meta(ask.token);
  const output = ask.output === null ? null : meta(ask.output);
  if (token === null || (ask.output !== null && output === null)) return null;
  const settled = await priced(input, ask);
  if (settled === null || halted(input.signal)) return null;
  return {
    role: ask.role,
    amount: settled.amount,
    mint: token.mint,
    decimals: token.decimals,
    symbol: ask.token,
    outputMint: output === null ? null : output.mint,
    contact: ask.contact,
    name: ask.name,
    sol: settled.sol,
  };
}

function snapshot(loaded: SpendLoaded, unfinished: boolean): SpendSnapshot {
  return {
    view: loaded.view,
    preset: loaded.preset,
    balances: loaded.balances,
    feeLamports: loaded.feeLamports,
    unfinished,
  };
}

/** A damaged journal is unfinished: the gate would refuse, so the button stays hidden. */
async function stillOpen(userId: string): Promise<boolean> {
  try {
    const read = await allowanceJournal().get(userId);
    return read.status !== 'empty';
  } catch {
    return true;
  }
}

/** A failed read hides the button. A missing account is a note, decided by canSpend. */
async function payeeExists(input: LookInput, prepared: Prepared): Promise<boolean | null> {
  if (prepared.role !== 'pay' || prepared.contact === null) return true;
  try {
    const at = await findAssociatedTokenAccount(prepared.contact, prepared.mint);
    const read = await input.chain.getAccountInfo(at);
    if (!read.ok) return null;
    return read.value.value !== null;
  } catch {
    return null;
  }
}

function intent(prepared: Prepared, exists: boolean): SpendIntent | null {
  if (prepared.role === 'pay') {
    if (prepared.contact === null) return null;
    return {
      kind: 'pay',
      contact: prepared.contact,
      mint: prepared.mint,
      amount: prepared.amount,
      payee: { exists },
    };
  }
  if (prepared.outputMint === null) return null;
  return {
    kind: 'trade',
    inputMint: prepared.mint,
    outputMint: prepared.outputMint,
    amount: prepared.amount,
  };
}

function fromAnswer(answer: SpendAnswer, prepared: Prepared): ButtonLook {
  if (answer.ok) {
    return {
      kind: 'ready',
      left: answer.left,
      symbol: prepared.symbol,
      decimals: prepared.decimals,
    };
  }
  if (answer.reason === 'fee_low' || answer.reason === 'payee_no_account') {
    return { kind: 'note', note: answer.reason };
  }
  return { kind: 'hidden' };
}

/**
 * Whether this form can be paid from the allowance, from a fresh read.
 * A changed Swig program, fee-low and a missing payee account are notes.
 * Every other no stays quiet.
 */
export async function buttonLook(input: LookInput): Promise<ButtonLook> {
  const prepared = await prepareSpend(input);
  if (prepared === null) return { kind: 'hidden' };
  const loaded = await loadSpendSession(input.chain, input.userId);
  if (loaded === null || input.signal.aborted) return { kind: 'hidden' };
  // The gate refuses every spend on this; say so instead of offering a tap it will refuse.
  if (!loaded.pin.ok && loaded.pin.problem === 'pin_mismatch')
    return { kind: 'note', note: 'paused' };
  const exists = await payeeExists(input, prepared);
  if (exists === null || halted(input.signal)) return { kind: 'hidden' };
  const wanted = intent(prepared, exists);
  if (wanted === null) return { kind: 'hidden' };
  const answer = await canSpend(snapshot(loaded, await stillOpen(input.userId)), wanted);
  if (halted(input.signal)) return { kind: 'hidden' };
  return fromAnswer(answer, prepared);
}
