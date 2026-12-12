import type { Address } from '@solana/kit';
import {
  findAssociatedTokenAccount,
  matchesPreset,
  type AllowancePreset,
  type AllowanceView,
  type ContactView,
  type RoleView,
  type TokenView,
} from '@voxsol/allowance';
import type { AllowanceBalances } from '../balances';
import { ALLOWANCE_TOKENS } from '../constants';
import { FEE_LOW_LAMPORTS } from './constants';

/** Whether the payee's token account exists. Owner and mint are the gate's check. */
export interface PayeeFacts {
  readonly exists: boolean;
}

export type SpendIntent =
  | {
      readonly kind: 'pay';
      readonly contact: Address;
      readonly mint: Address;
      readonly amount: bigint;
      readonly payee: PayeeFacts;
    }
  | {
      readonly kind: 'trade';
      readonly inputMint: Address;
      readonly outputMint: Address;
      readonly amount: bigint;
    };

/** A fresh read. The preset's device is the key this browser just loaded. */
export interface SpendSnapshot {
  readonly view: AllowanceView | null;
  readonly preset: AllowancePreset | null;
  readonly balances: AllowanceBalances | null;
  readonly feeLamports: bigint;
  readonly unfinished: boolean;
}

type Reason =
  | 'no_allowance'
  | 'not_this_browser'
  | 'not_a_contact'
  | 'token_not_covered'
  | 'over_today'
  | 'over_all'
  | 'more_than_held'
  | 'payee_no_account'
  | 'fee_low'
  | 'unfinished';

export type SpendAnswer =
  | {
      readonly ok: true;
      readonly role: 'pay' | 'trade';
      readonly roleId: number;
      /** What the window still holds today, for the offer. Not a second limit. */
      readonly left: bigint;
    }
  | {
      readonly ok: false;
      readonly reason: Reason;
      readonly left?: bigint;
      readonly risesAt?: bigint | null;
      readonly held?: bigint;
      readonly have?: bigint;
      readonly need?: bigint;
    };

function refuse(
  reason: Reason,
  figures: Omit<Extract<SpendAnswer, { ok: false }>, 'ok' | 'reason'> = {},
): SpendAnswer {
  return { ok: false, reason, ...figures };
}

function tokenRow(role: RoleView, mint: Address): TokenView | undefined {
  return role.tokens.find((token) => token.mint === mint);
}

function heldOf(balances: AllowanceBalances, mint: Address): bigint {
  const wrapped = ALLOWANCE_TOKENS.find((token) => token.symbol === 'SOL');
  if (wrapped !== undefined && mint === wrapped.mint) return balances.wrappedSol?.lamports ?? 0n;
  return balances.tokens.find((token) => token.mint === mint)?.amount ?? 0n;
}

function windowLeft(
  amount: bigint,
  available: bigint | null,
  risesAt: bigint | null,
): SpendAnswer | null {
  if (available === null || amount <= available) return null;
  return refuse('over_today', { left: available, risesAt });
}

function totalLeft(amount: bigint, total: bigint | null): SpendAnswer | null {
  if (total === null || amount <= total) return null;
  return refuse('over_all', { left: total });
}

function heldLeft(
  amount: bigint,
  balances: AllowanceBalances | null,
  mint: Address,
): SpendAnswer | null {
  if (balances === null) return refuse('more_than_held', { held: 0n });
  const held = heldOf(balances, mint);
  return amount > held ? refuse('more_than_held', { held }) : null;
}

function feeAndTail(
  snapshot: SpendSnapshot,
  role: 'pay' | 'trade',
  roleId: number,
  left: bigint,
): SpendAnswer {
  if (snapshot.feeLamports < FEE_LOW_LAMPORTS) {
    return refuse('fee_low', { have: snapshot.feeLamports, need: FEE_LOW_LAMPORTS });
  }
  if (snapshot.unfinished) return refuse('unfinished');
  return { ok: true, role, roleId, left };
}

/** What is left today: the window, not the all-time total. */
async function leftToday(intent: SpendIntent, role: RoleView): Promise<bigint> {
  if (intent.kind === 'trade') return tokenRow(role, intent.inputMint)?.window?.available ?? 0n;
  const contact = await contactRow(role, intent.contact, intent.mint);
  return contact?.window.available ?? 0n;
}

async function contactRow(
  role: RoleView,
  contact: Address,
  mint: Address,
): Promise<ContactView | null> {
  const destination = await findAssociatedTokenAccount(contact, mint);
  return role.contacts.find((row) => row.destination === destination) ?? null;
}

/**
 * The person and the token, before the destination row. Each branch is its own
 * refusal: an unknown uncovered token is not a contact, a known uncovered token
 * is not covered, and a covered token with no destination row is not a contact.
 */
export function payPersonCode(input: {
  readonly covered: boolean;
  readonly known: boolean;
  readonly listed: boolean;
}): 'not_a_contact' | 'token_not_covered' | null {
  if (!input.covered) return input.known ? 'token_not_covered' : 'not_a_contact';
  if (!input.known || !input.listed) return 'not_a_contact';
  return null;
}

/** A matched preset with no role for this kind. The pay and the trade say different things. */
export function roleCode(
  roleId: number | null,
  kind: 'pay' | 'trade',
): 'not_a_contact' | 'token_not_covered' | null {
  if (roleId !== null) return null;
  return kind === 'pay' ? 'not_a_contact' : 'token_not_covered';
}

/** The payee account the ask said was there is not. */
export function missingPayee(exists: boolean): 'payee_no_account' | null {
  return exists ? null : 'payee_no_account';
}

/** One of the three wallets this browser stored, whatever token the ask names. */
function knownPerson(preset: AllowancePreset, contact: Address): boolean {
  return preset.pay?.recipients.some((row) => row.owner === contact) ?? false;
}

async function payMoney(
  snapshot: SpendSnapshot,
  intent: Extract<SpendIntent, { kind: 'pay' }>,
  role: RoleView,
  preset: AllowancePreset,
): Promise<SpendAnswer | null> {
  const covered = tokenRow(role, intent.mint);
  const known = knownPerson(preset, intent.contact);
  if (covered === undefined) {
    const code = payPersonCode({ covered: false, known, listed: false });
    return code === null ? null : refuse(code);
  }
  const contact = await contactRow(role, intent.contact, intent.mint);
  const listed = payPersonCode({ covered: true, known, listed: contact !== null });
  if (listed !== null || contact === null) return refuse(listed ?? 'not_a_contact');
  const today = windowLeft(intent.amount, contact.window.available, contact.risesAt);
  if (today !== null) return today;
  const all = totalLeft(intent.amount, covered.total);
  if (all !== null) return all;
  const held = heldLeft(intent.amount, snapshot.balances, intent.mint);
  if (held !== null) return held;
  const missing = missingPayee(intent.payee.exists);
  if (missing !== null) return refuse(missing);
  return null;
}

function tradeMoney(
  snapshot: SpendSnapshot,
  intent: Extract<SpendIntent, { kind: 'trade' }>,
  role: RoleView,
): SpendAnswer | null {
  const covered = tokenRow(role, intent.inputMint);
  if (covered === undefined) return refuse('token_not_covered');
  const today = windowLeft(intent.amount, covered.window?.available ?? null, covered.risesAt);
  if (today !== null) return today;
  const all = totalLeft(intent.amount, covered.total);
  if (all !== null) return all;
  return heldLeft(intent.amount, snapshot.balances, intent.inputMint);
}

/**
 * Yes, with the role this browser's preset matched, or exactly one reason.
 * No clock and no network: the account read is the caller's.
 */
export async function canSpend(snapshot: SpendSnapshot, intent: SpendIntent): Promise<SpendAnswer> {
  if (snapshot.view === null) return refuse('no_allowance');
  if (snapshot.preset === null) return refuse('not_this_browser');
  const match = await matchesPreset(snapshot.view, snapshot.preset);
  if (!match.ok) return refuse('not_this_browser');
  const roleId = intent.kind === 'pay' ? match.roles.pay : match.roles.trade;
  if (roleId === null) return refuse(roleCode(null, intent.kind) ?? 'not_a_contact');
  const role = snapshot.view.roles.find((item) => item.id === roleId);
  if (role === undefined) return refuse('not_this_browser');
  const money =
    intent.kind === 'pay'
      ? await payMoney(snapshot, intent, role, snapshot.preset)
      : tradeMoney(snapshot, intent, role);
  if (money !== null) return money;
  return feeAndTail(snapshot, intent.kind, roleId, await leftToday(intent, role));
}
