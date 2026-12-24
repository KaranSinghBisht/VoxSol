import type { Address } from '@solana/kit';
import type { SigningFailure } from '@/features/signing/signing-failure';
import { hasSpendableFunds, type AllowanceBalances } from '../balances';
import { ALLOWANCE_TOKENS } from '../constants';
import {
  capabilitiesExcept,
  holdsDevice,
  type Capability,
  type RoleFact,
} from './exit-capabilities';
import type { ExitCode } from './exit-sentences';
import type { SpendLeftLine } from '../spend/left-lines';
import type { SheetModel } from './sheet-lines';

/**
 * What the exit screen shows, from facts the state machine already gathered.
 * It does not read the chain, the journal, or the clock. A user with no
 * allowance sees nothing: no heading, no spinner, no empty state.
 */

export type ExitAsk = 'stop' | 'home' | 'both';

export type ScreenMode = 'quiet' | 'sheet' | 'busy' | 'paused';

export interface HoldingLine {
  readonly symbol: 'SOL' | 'USDC' | 'USDT';
  readonly wrapped: boolean;
  readonly baseUnits: bigint;
}

/** An account this wallet roots, with the balances read for it, or null when that read failed. */
export interface OursAccount {
  readonly kind: 'ours';
  readonly n: number;
  readonly config: Address;
  readonly hasRoles: boolean;
  readonly balances: AllowanceBalances | null;
  /** Non-root roles, each compared with this device's key on its own. */
  readonly roles: readonly RoleFact[];
  /** What non-root roles may still spend. Absent when the caller has no view. */
  readonly left?: readonly SpendLeftLine[];
  readonly slot?: bigint;
}

export interface OtherAccount {
  readonly kind: 'unreadable' | 'foreign';
  readonly n: number;
  readonly config: Address;
}

export type ViewAccount = OursAccount | OtherAccount;

/** A journal row the gate could still parse. A row it dropped has no signature here. */
export interface UnfinishedView {
  readonly signature: string;
  readonly operation: 'stop' | 'move_home' | 'stop_and_home' | 'pay' | 'trade' | 'setup' | 'sweep';
  readonly config: Address;
}

/**
 * The sentence for a signed step Solana has not confirmed. A setup row is
 * a setup step that was sent, not a stop or a payment.
 */
const UNFINISHED_KEY = {
  stop: 'unfinishedStop',
  move_home: 'unfinishedHome',
  stop_and_home: 'unfinishedBoth',
  pay: 'unfinishedPay',
  trade: 'unfinishedTrade',
  setup: 'unfinishedSetup',
  sweep: 'unfinishedSweep',
} as const satisfies Record<UnfinishedView['operation'], string>;

export function unfinishedKey(
  operation: UnfinishedView['operation'],
): (typeof UNFINISHED_KEY)[UnfinishedView['operation']] {
  return UNFINISHED_KEY[operation];
}

/** A pay or a trade is followed by the spend screen. An exit must not send it again. */
export function exitOwns(operation: string): boolean {
  return operation !== 'pay' && operation !== 'trade';
}

export type ExitStatus =
  | { readonly key: 'preparing' }
  | { readonly key: 'signing' }
  | { readonly key: 'sending' }
  | { readonly key: 'following' }
  | { readonly key: 'recheck' }
  | { readonly key: 'doneStop' }
  | { readonly key: 'donePermission' }
  | { readonly key: 'couldNotCheck' }
  | { readonly key: 'doneHome' }
  | { readonly key: 'failedNothing' }
  | { readonly key: 'failedFee' }
  | { readonly key: 'unknown' }
  | { readonly key: 'unknownStop' }
  | { readonly key: 'feeShort' }
  | { readonly key: 'tookAWhile' }
  | { readonly key: 'chain'; readonly code: ExitCode }
  | { readonly key: 'wouldFail'; readonly code: ExitCode }
  | { readonly key: 'keyNotRemoved' }
  | { readonly key: 'keyMayRemain' }
  | { readonly key: 'floatStayed'; readonly amount: string | null }
  | { readonly key: 'sweepUnknown' }
  | { readonly key: 'closeFailed' }
  | { readonly key: 'submit'; readonly code: ExitCode }
  | { readonly key: 'mfa' }
  | { readonly key: 'scanFailed' }
  | { readonly key: 'partial'; readonly done: number; readonly total: number }
  | { readonly key: 'partialNeutral'; readonly done: number; readonly total: number }
  | { readonly key: 'ourFault'; readonly code: string }
  | { readonly key: 'signingFailure'; readonly failure: SigningFailure };

export interface ExitScreenInput {
  readonly scan: 'pending' | 'failed' | 'ready';
  readonly enabled: boolean;
  /** This browser holds a device key, a preset, or a journal entry. */
  readonly remembers: boolean;
  /** This device's key address from the last scan. Null when there is no key, or the scan has not applied. */
  readonly deviceAddress: Address | null;
  /** Configs this browser started. `unknown` when that record could not be read. */
  readonly started: readonly Address[] | 'unknown';
  readonly accounts: readonly ViewAccount[];
  readonly unfinished: readonly UnfinishedView[];
  /**
   * The journal said a row was corrupt. That row is not in `unfinished`:
   * this screen does not follow a row it could not read, so there is no
   * signature a dismiss would need. Dismissal stays unreachable here.
   */
  readonly corrupt: boolean;
  /** Configs where moving money was refused, so Stop is the main button. */
  readonly stopPreferred: readonly Address[];
  /** Configs whose stop landed and the blockhash lifetime has not passed. */
  readonly proving: readonly Address[];
  readonly mode: ScreenMode;
  /** An exit was asked for, and can be asked for again. */
  readonly again: boolean;
  readonly statuses: readonly ExitStatus[];
  readonly sheet: SheetModel | null;
}

export type ExitHeading = 'aiOn' | 'moneyLeft' | 'checking' | 'permission' | 'notMade';

export type ExitButton = 'both' | 'stop' | 'home';

export interface ActiveBlock {
  readonly kind: 'active';
  readonly n: number;
  readonly config: Address;
  readonly heading: ExitHeading;
  readonly holdings: readonly HoldingLine[];
  readonly capabilities: readonly Capability[];
  readonly balancesUnknown: boolean;
  readonly primary: ExitButton;
  readonly secondary: 'stop' | null;
  readonly left: readonly SpendLeftLine[];
  readonly slot: bigint;
}

export interface UnreadableBlock {
  readonly kind: 'unreadable';
  readonly n: number;
  readonly config: Address;
}

/** Roles are off and the balance read failed, so the screen must not invent a heading. */
export interface UnreadBlock {
  readonly kind: 'unread';
  readonly n: number;
  readonly config: Address;
}

export type ExitBlock = ActiveBlock | UnreadableBlock | UnreadBlock;

export type ExitScreen =
  | { readonly kind: 'blank'; readonly retryOnFocus: boolean }
  | { readonly kind: 'looking' }
  | { readonly kind: 'unavailable' }
  | {
      readonly kind: 'shown';
      readonly blocks: readonly ExitBlock[];
      readonly unfinished: readonly UnfinishedView[];
      readonly corrupt: boolean;
      readonly statuses: readonly ExitStatus[];
      readonly actionsEnabled: boolean;
      /** Check again, and send the same signed bytes again, without hiding the other buttons. */
      readonly resume: boolean;
      /** The last exit can be started again from here. */
      readonly again: boolean;
      readonly sheet: SheetModel | null;
    };

function listed(configs: readonly Address[], config: Address): boolean {
  return configs.includes(config);
}

function pushHolding(
  lines: HoldingLine[],
  symbol: HoldingLine['symbol'],
  baseUnits: bigint,
  wrapped: boolean,
): void {
  if (baseUnits <= 0n) return;
  lines.push({ symbol, wrapped, baseUnits });
}

/** What is in the allowance. Rent-only lamports still show. Frozen holdings are not in these fields. */
function holdingsOf(balances: AllowanceBalances): readonly HoldingLine[] {
  const lines: HoldingLine[] = [];
  pushHolding(lines, 'SOL', balances.walletLamports, false);
  if (balances.wrappedSol !== null) {
    pushHolding(lines, 'SOL', balances.wrappedSol.lamports, true);
  }
  for (const token of balances.tokens) {
    const known = ALLOWANCE_TOKENS.find((item) => item.mint === token.mint);
    if (known === undefined || known.symbol === 'SOL') continue;
    pushHolding(lines, known.symbol, token.amount, false);
  }
  return lines;
}

function active(
  account: OursAccount,
  heading: ExitHeading,
  primary: ExitButton,
  secondary: 'stop' | null,
  balancesUnknown: boolean,
  capabilities: readonly Capability[],
): ActiveBlock {
  return {
    kind: 'active',
    n: account.n,
    config: account.config,
    heading,
    holdings: account.balances === null ? [] : holdingsOf(account.balances),
    capabilities,
    balancesUnknown,
    primary,
    secondary,
    left: account.left ?? [],
    slot: account.slot ?? 0n,
  };
}

/**
 * A stop on a role this device does not hold. Calling that role "the AI" is false.
 * No roles yet means the sheet is not asking to stop a permission.
 */
export function neutralStop(
  accounts: readonly ViewAccount[],
  config: Address | null,
  device: Address | null,
): boolean {
  if (config === null) return false;
  for (const account of accounts) {
    if (account.kind !== 'ours' || account.config !== config || !account.hasRoles) continue;
    return !holdsDevice(account.roles, device);
  }
  return false;
}

/**
 * Your AI when at least one role uses this device's key. Otherwise a permission
 * on the wallet. Capabilities are only the roles this device does not hold.
 */
function roleHeading(account: OursAccount, device: Address | null): ExitHeading {
  return holdsDevice(account.roles, device) ? 'aiOn' : 'permission';
}

/** Our key, or a config we started. An unread record is not called a stranger's. */
function made(account: OursAccount, input: ExitScreenInput): boolean {
  if (holdsDevice(account.roles, input.deviceAddress)) return true;
  if (input.started === 'unknown') return true;
  return input.started.includes(account.config);
}

function strangerBlock(
  account: OursAccount,
  input: ExitScreenInput,
): ActiveBlock | UnreadBlock | null {
  const money = account.balances !== null && hasSpendableFunds(account.balances);
  if (!account.hasRoles && account.balances === null) {
    return { kind: 'unread', n: account.n, config: account.config };
  }
  if (!account.hasRoles && !money) return null;
  if (!account.hasRoles) return active(account, 'notMade', 'home', null, false, []);
  const capabilities = capabilitiesExcept(account.roles, input.deviceAddress);
  const preferred = listed(input.stopPreferred, account.config);
  if (money && !preferred) return active(account, 'notMade', 'both', 'stop', false, capabilities);
  return active(account, 'notMade', 'stop', null, account.balances === null, capabilities);
}

/** Roles, money, a failed balance read, or a stop that is still being proved. */
function activeBlock(
  account: OursAccount,
  input: ExitScreenInput,
): ActiveBlock | UnreadBlock | null {
  if (!made(account, input)) return strangerBlock(account, input);
  const money = account.balances !== null && hasSpendableFunds(account.balances);
  const proving = listed(input.proving, account.config);
  if (!account.hasRoles && account.balances === null) {
    return { kind: 'unread', n: account.n, config: account.config };
  }
  if (!account.hasRoles && !money) return null;
  if (!account.hasRoles && proving) return active(account, 'checking', 'home', null, false, []);
  if (!account.hasRoles) return active(account, 'moneyLeft', 'home', null, false, []);
  const heading = roleHeading(account, input.deviceAddress);
  const capabilities = capabilitiesExcept(account.roles, input.deviceAddress);
  const preferred = listed(input.stopPreferred, account.config);
  if (money && !preferred) return active(account, heading, 'both', 'stop', false, capabilities);
  return active(account, heading, 'stop', null, account.balances === null, capabilities);
}

function blockOf(account: ViewAccount, input: ExitScreenInput): ExitBlock | null {
  if (account.kind === 'unreadable') {
    return { kind: 'unreadable', n: account.n, config: account.config };
  }
  if (account.kind !== 'ours') return null;
  return activeBlock(account, input);
}

/** One block per account that is ours or unreadable, newest id first. Foreign accounts are omitted. */
function blocksOf(input: ExitScreenInput): readonly ExitBlock[] {
  const blocks: ExitBlock[] = [];
  for (const account of input.accounts) {
    const block = blockOf(account, input);
    if (block !== null) blocks.push(block);
  }
  return blocks.sort((left, right) => right.n - left.n);
}

function withScanFailure(
  input: ExitScreenInput,
  statuses: readonly ExitStatus[],
): readonly ExitStatus[] {
  if (input.scan !== 'failed') return statuses;
  if (statuses.some((status) => status.key === 'scanFailed')) return statuses;
  return [{ key: 'scanFailed' }, ...statuses];
}

function shown(input: ExitScreenInput): ExitScreen {
  const quiet = input.mode === 'quiet' || input.mode === 'paused';
  return {
    kind: 'shown',
    blocks: blocksOf(input),
    unfinished: input.unfinished,
    corrupt: input.corrupt,
    statuses: withScanFailure(input, input.statuses),
    actionsEnabled: quiet,
    resume: input.unfinished.some((row) => exitOwns(row.operation)) || input.mode === 'paused',
    again: quiet && input.again,
    sheet: input.mode === 'sheet' ? input.sheet : null,
  };
}

function hasMatter(input: ExitScreenInput, blocks: readonly ExitBlock[]): boolean {
  return (
    blocks.length > 0 || input.unfinished.length > 0 || input.corrupt || input.statuses.length > 0
  );
}

/** A failed scan stays quiet unless the switch is on or this browser already remembers an allowance. */
function failedQuiet(input: ExitScreenInput, blocks: readonly ExitBlock[]): ExitScreen | null {
  if (input.scan !== 'failed' || hasMatter(input, blocks)) return null;
  if (!input.enabled && !input.remembers) return { kind: 'blank', retryOnFocus: true };
  return { kind: 'unavailable' };
}

function resting(input: ExitScreenInput): ExitScreen {
  if (input.scan === 'pending' && input.remembers) return { kind: 'looking' };
  if (input.scan === 'pending') return { kind: 'blank', retryOnFocus: false };
  const blocks = blocksOf(input);
  const failed = failedQuiet(input, blocks);
  if (failed !== null) return failed;
  if (!hasMatter(input, blocks)) return { kind: 'blank', retryOnFocus: false };
  return shown(input);
}

/** The screen for these facts. Busy and the sheet stay on screen even during the first scan. */
export function exitScreen(input: ExitScreenInput): ExitScreen {
  if (input.mode === 'busy' || input.mode === 'sheet' || input.mode === 'paused')
    return shown(input);
  return resting(input);
}
