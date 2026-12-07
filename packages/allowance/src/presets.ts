// The two roles the plan gives the device key, as Swig actions. What each can
// and cannot express is in this package's README; the short version:
// - Swig keeps one recurring limit per token per role (a second one for the
//   same mint is refused as DuplicateTokenLimit), so "daily and monthly" is a
//   daily recurring limit plus a one-off total that only the root can refill.
// - Caps count what leaves the wallet, per token. What arrives is not counted
//   and where a swap's output goes is not checked.
//
// Two addresses are never inputs. The trade role's program is Jupiter's,
// fixed here: a server-supplied program would become what the device key may
// sign for. A contact is a wallet; its token account for each token is
// derived (its associated token account), never taken from a caller, so a
// contact book entry cannot carry someone else's account.

import { address, type Address } from '@solana/kit';

import type { SwigAction } from './actions';
import { findAssociatedTokenAccount } from './program';

export const JUPITER_PROGRAM_ADDRESS = address('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4');
export const TOKEN_PROGRAM_ADDRESS = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
/** Wrapped SOL: the trade role's caps treat SOL as this token. */
export const WRAPPED_SOL_MINT = address('So11111111111111111111111111111111111111112');

export interface TradeCap {
  readonly mint: Address;
  /** Base units per window; refills on fixed slot boundaries. */
  readonly perWindow: bigint;
  /** Base units in total until the root raises it again. */
  readonly total: bigint;
}

/** The trade role. Its one program is always Jupiter's (JUPITER_PROGRAM_ADDRESS). */
export interface TradeRole {
  readonly windowSlots: bigint;
  /** One cap per token the role may spend. Wrapped SOL is a token here. */
  readonly caps: readonly TradeCap[];
}

export function tradeRoleActions(role: TradeRole): SwigAction[] {
  assertDistinct(
    role.caps.map((cap) => cap.mint),
    'mint',
  );
  const actions: SwigAction[] = [{ kind: 'program', programId: JUPITER_PROGRAM_ADDRESS }];
  for (const cap of role.caps) {
    actions.push(
      {
        kind: 'tokenRecurringLimit',
        mint: cap.mint,
        amount: cap.perWindow,
        window: role.windowSlots,
      },
      { kind: 'tokenLimit', mint: cap.mint, amount: cap.total },
    );
  }
  return actions;
}

export interface PayRecipient {
  /** The contact's wallet; at most three distinct ones. Its token account is derived. */
  readonly owner: Address;
  readonly mint: Address;
  readonly perWindow: bigint;
}

export interface PayTotal {
  readonly mint: Address;
  /** Base units the role may pay out in total, across all its contacts. */
  readonly total: bigint;
}

export interface PayRole {
  readonly windowSlots: bigint;
  readonly recipients: readonly PayRecipient[];
  /**
   * A total per token, charged across every contact (Swig's TokenLimit).
   * Without one, the pay role's only bound is a cap per contact per window.
   */
  readonly totals?: readonly PayTotal[];
}

export const MAX_PAY_CONTACTS = 3;

/**
 * Everything VoxSol sets up for one user: the main wallet is the root and
 * the rent claimer; the device key holds the trade role and, once the user
 * has a signed contact, the pay role. The app keeps this and refuses an
 * allowance whose chain state does not match it (`matchesPreset`).
 */
export interface AllowancePreset {
  readonly main: Address;
  readonly device: Address;
  readonly trade: TradeRole;
  readonly pay: PayRole | null;
}

/** A recipient with the token account Swig will match: the contact's associated account. */
export interface ResolvedRecipient extends PayRecipient {
  readonly tokenAccount: Address;
}

export async function resolveRecipients(
  recipients: readonly PayRecipient[],
): Promise<ResolvedRecipient[]> {
  return Promise.all(
    recipients.map(async (r) => ({
      ...r,
      tokenAccount: await findAssociatedTokenAccount(r.owner, r.mint),
    })),
  );
}

export async function payRoleActions(role: PayRole): Promise<SwigAction[]> {
  const owners = new Set(role.recipients.map((r) => r.owner));
  if (owners.size === 0 || owners.size > MAX_PAY_CONTACTS) {
    throw new RangeError('The pay role takes between 1 and 3 contacts');
  }
  assertDistinct(
    role.recipients.map((r) => `${r.owner}:${r.mint}`),
    'contact and token',
  );
  const actions: SwigAction[] = [{ kind: 'program', programId: TOKEN_PROGRAM_ADDRESS }];
  for (const r of await resolveRecipients(role.recipients)) {
    actions.push({
      kind: 'tokenRecurringDestinationLimit',
      mint: r.mint,
      destination: r.tokenAccount,
      amount: r.perWindow,
      window: role.windowSlots,
    });
  }
  const totals = role.totals ?? [];
  assertDistinct(
    totals.map((t) => t.mint),
    'total mint',
  );
  for (const t of totals) {
    actions.push({ kind: 'tokenLimit', mint: t.mint, amount: t.total });
  }
  return actions;
}

function assertDistinct(values: readonly string[], what: string): void {
  if (new Set(values).size !== values.length) {
    throw new RangeError(`Each ${what} may appear once`);
  }
}
