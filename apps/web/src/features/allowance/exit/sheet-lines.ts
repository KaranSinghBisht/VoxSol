import type { Address } from '@solana/kit';
import type { LeftBehind } from '@voxsol/allowance';
import type { Movement, ObservedChange } from '@voxsol/solana/observe';
import {
  describeBalanceDiff,
  formatTokenAmount,
  type BalanceDiff,
  type IncomingMovement,
  type Language,
} from '@voxsol/spoken-preview';
import { tokenForMint } from '@voxsol/intents/tokens';
import { formatMoney, type CurrencyCode } from '@/features/portfolio/currencies';
import { ALLOWANCE_TOKENS } from '../constants';
import type { PermitSummary } from '../gate/summary';
import type { ExitChoices } from '../gate/types';

/**
 * The sheet, drawn from a permit summary. Amounts come from the simulation
 * the permit carries. A figure that is not on that summary is omitted, not
 * invented. The gate may turn a switch off. This never turns one on.
 */

export interface PriceBook {
  readonly currency: CurrencyCode;
  readonly locale: 'en' | 'hi';
  price(symbol: 'SOL' | 'USDC' | 'USDT'): number | null;
}

export interface SheetInput {
  readonly summary: PermitSummary;
  readonly choices: ExitChoices;
  readonly language: Language;
  readonly prices: PriceBook | null;
  /** What the device key holds, already formatted. Null when the chain read failed. */
  readonly floatAmount: string | null;
  /** The SOL kept for fees comes back to the wallet. Shown on a stop, including one that also brings money home. */
  readonly floatStays: boolean;
  readonly changed: boolean;
  readonly held: boolean;
  readonly refreshing: boolean;
  /** `now` is already past `summary.staleAtMs`. Confirm is not offered. */
  readonly pastStale: boolean;
  /** True when the block is a permission this phone did not give the AI. */
  readonly neutral: boolean;
}

export interface HomeAmount {
  readonly mint: string;
  readonly text: string;
  readonly beside: string | null;
}

export type StayLine =
  | { readonly key: 'account'; readonly amount: string | null }
  | { readonly key: 'minimum'; readonly amount: string | null }
  | { readonly key: 'open'; readonly symbol: string | null }
  | { readonly key: 'wrapped' }
  | { readonly key: 'stuck'; readonly amount: string | null }
  | { readonly key: 'other' };

export interface SheetModel {
  readonly operation: PermitSummary['operation'];
  readonly happens: 'stop' | 'home' | 'both';
  /** Which stop sentence. A permission this phone did not give the AI is not called the AI. */
  readonly stopLine: 'sheetStop' | 'sheetStopNeutral';
  readonly amounts: readonly HomeAmount[];
  readonly described: string | null;
  readonly fee: string;
  readonly stays: readonly StayLine[];
  readonly rentTo: Address | null;
  readonly floatAmount: string | null;
  readonly floatStays: boolean;
  readonly choices: ExitChoices;
  readonly changed: boolean;
  readonly held: boolean;
  readonly refreshing: boolean;
  readonly continues: boolean;
  readonly feeShort: boolean;
  /** Confirm is rendered. A held sheet still shows it, disabled, until the hold ends. */
  readonly offerConfirm: boolean;
}

function happens(operation: PermitSummary['operation']): SheetModel['happens'] {
  if (operation === 'stop') return 'stop';
  if (operation === 'move_home') return 'home';
  return 'both';
}

function knownToken(mint: string): (typeof ALLOWANCE_TOKENS)[number] | null {
  return ALLOWANCE_TOKENS.find((token) => token.mint === mint) ?? null;
}

function worth(mint: string, baseUnits: bigint, book: PriceBook | null): number | null {
  if (book === null) return null;
  const token = knownToken(mint);
  if (token === null) return null;
  const price = book.price(token.symbol);
  if (price === null) return null;
  const amount = (Number(baseUnits) / 10 ** token.decimals) * price;
  return Number.isFinite(amount) ? amount : null;
}

/** Rupees can sit inside the library's sentence. Any other currency is written beside it. */
function inrValue(
  mint: string,
  baseUnits: bigint,
  book: PriceBook | null,
): IncomingMovement['value'] {
  if (book === null || book.currency !== 'INR') return null;
  const amount = worth(mint, baseUnits, book);
  if (amount === null) return null;
  return { amount, currency: 'INR' };
}

function beside(mint: string, baseUnits: bigint, book: PriceBook | null): string | null {
  if (book === null) return null;
  const amount = worth(mint, baseUnits, book);
  if (amount === null) return null;
  return formatMoney(amount, book.currency, book.locale);
}

function amountText(mint: string, baseUnits: bigint): string | null {
  try {
    return formatTokenAmount({ mint, baseUnits });
  } catch {
    return null;
  }
}

function incoming(input: SheetInput): IncomingMovement[] {
  const rows: IncomingMovement[] = [];
  for (const movement of input.summary.observed.movements) {
    if (movement.arrives <= 0n) continue;
    rows.push({
      direction: 'in',
      mint: movement.mint,
      baseUnits: movement.arrives,
      value: inrValue(movement.mint, movement.arrives, input.prices),
    });
  }
  return rows;
}

function amountsOf(input: SheetInput): HomeAmount[] {
  const rows: HomeAmount[] = [];
  for (const movement of incoming(input)) {
    const text = amountText(movement.mint, movement.baseUnits);
    if (text === null) continue;
    rows.push({
      mint: movement.mint,
      text,
      beside: beside(movement.mint, movement.baseUnits, input.prices),
    });
  }
  return rows;
}

function describedOf(input: SheetInput): string | null {
  const movements = incoming(input);
  if (movements.length === 0) return null;
  // A non-rupee price cannot go into the library (it only values INR). Null would
  // read "price unavailable", which is untrue when the portfolio has a price.
  // The amount beside the figure carries that currency instead.
  if (input.prices !== null && input.prices.currency !== 'INR') return null;
  const lamports = input.summary.feeLamports;
  const sol = solToken();
  const value = sol === undefined ? null : inrValue(sol.mint, lamports, input.prices);
  const diff: BalanceDiff = { movements, networkFee: { lamports, value } };
  try {
    return describeBalanceDiff(diff, input.language, 'text');
  } catch {
    return null;
  }
}

function lamportsAt(observed: ObservedChange, account: Address): bigint | null {
  const row = observed.accounts.find((item) => item.address === account);
  if (row === undefined || row.after === null) return null;
  return row.after.lamports;
}

function solToken(): (typeof ALLOWANCE_TOKENS)[number] | undefined {
  return ALLOWANCE_TOKENS.find((token) => token.symbol === 'SOL');
}

function solText(lamports: bigint | null): string | null {
  if (lamports === null) return null;
  return solAmount(lamports);
}

/** SOL as the sheet writes it. Null when the amount cannot be formatted. */
export function solAmount(lamports: bigint): string | null {
  const sol = solToken();
  if (sol === undefined) return null;
  return amountText(sol.mint, lamports);
}

function stayOf(item: LeftBehind, observed: ObservedChange): StayLine {
  if (item.what === 'swig_account') {
    return { key: 'account', amount: solText(lamportsAt(observed, item.account)) };
  }
  if (item.what === 'wallet_minimum') {
    return { key: 'minimum', amount: solText(lamportsAt(observed, item.account)) };
  }
  if (item.what === 'token_account') return { key: 'open', symbol: tokenForMint(item.mint) };
  if (item.what === 'wrapped_sol') return { key: 'wrapped' };
  return { key: 'other' };
}

function stuckLine(item: PermitSummary['stuck'][number]): StayLine {
  return { key: 'stuck', amount: amountText(item.mint, item.amount) };
}

function staysOf(summary: PermitSummary): StayLine[] {
  return [
    ...summary.leftBehind.map((item) => stayOf(item, summary.observed)),
    ...summary.stuck.map(stuckLine),
  ];
}

function feeOf(summary: PermitSummary): string {
  const sol = solToken();
  if (sol === undefined) return '';
  return amountText(sol.mint, summary.feeLamports) ?? '';
}

/** The wallet in the simulation cannot cover the fee this permit names. */
export function feeShort(summary: PermitSummary): boolean {
  return summary.observed.wallet.lamportsBefore < summary.feeLamports;
}

/** The lines of the sheet, in the order the component renders them. */
export function sheetOf(input: SheetInput): SheetModel {
  const rentElsewhere = input.summary.rentTo !== input.summary.signer;
  const short = feeShort(input.summary);
  return {
    operation: input.summary.operation,
    happens: happens(input.summary.operation),
    stopLine: input.neutral ? 'sheetStopNeutral' : 'sheetStop',
    amounts: amountsOf(input),
    described: describedOf(input),
    fee: feeOf(input.summary),
    stays: staysOf(input.summary),
    rentTo: rentElsewhere ? input.summary.rentTo : null,
    floatAmount: input.floatAmount,
    floatStays: input.floatStays,
    choices: input.choices,
    changed: input.changed,
    held: input.held,
    refreshing: input.refreshing,
    continues: input.summary.continues,
    feeShort: short,
    offerConfirm: !input.pastStale && !short,
  };
}

/** The gate turned a switch off when the summary says that thing stays. It never turns one on. */
export function choicesKept(asked: ExitChoices, left: readonly LeftBehind[]): ExitChoices {
  return {
    unwrapSol: asked.unwrapSol && !left.some((item) => item.what === 'wrapped_sol'),
    closeTokenAccounts:
      asked.closeTokenAccounts && !left.some((item) => item.what === 'token_account'),
  };
}

function movementKey(movement: Movement): string {
  return `${movement.mint}:${movement.leaves.toString()}:${movement.arrives.toString()}`;
}

function leftKey(item: LeftBehind): string {
  if (item.what === 'swig_account') return `swig:${item.account}`;
  if (item.what === 'wallet_minimum') return `min:${item.account}`;
  if (item.what === 'token_account') return `token:${item.account}:${item.mint}`;
  if (item.what === 'wrapped_sol') return 'wrapped';
  return `unlisted:${item.owner}`;
}

function sameSorted(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((item, index) => item === b[index]);
}

function stuckKey(item: PermitSummary['stuck'][number]): string {
  return `${item.mint}:${item.amount.toString()}:${item.reason}:${item.account}`;
}

function idsKey(ids: readonly number[]): string {
  return [...ids].sort((left, right) => left - right).join(',');
}

function depositsKey(deposits: ObservedChange['deposits']): string {
  return JSON.stringify(deposits, (_key, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
}

/** True when anything the sheet shows has changed, including the operation, the roles, and deposits. */
export function summaryChanged(before: PermitSummary, after: PermitSummary): boolean {
  if (before.operation !== after.operation) return true;
  if (idsKey(before.removedRoleIds) !== idsKey(after.removedRoleIds)) return true;
  if (idsKey(before.remainingRoleIds) !== idsKey(after.remainingRoleIds)) return true;
  if (depositsKey(before.observed.deposits) !== depositsKey(after.observed.deposits)) return true;
  if (before.feeLamports !== after.feeLamports || before.rentTo !== after.rentTo) return true;
  if (before.continues !== after.continues) return true;
  const leftMoves = before.observed.movements.map(movementKey);
  const rightMoves = after.observed.movements.map(movementKey);
  if (!sameSorted(leftMoves, rightMoves)) return true;
  if (!sameSorted(before.stuck.map(stuckKey), after.stuck.map(stuckKey))) return true;
  return !sameSorted(before.leftBehind.map(leftKey), after.leftBehind.map(leftKey));
}
