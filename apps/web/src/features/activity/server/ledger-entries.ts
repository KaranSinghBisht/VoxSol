import 'server-only';
import type { LedgerEntry } from '@voxsol/db';
import { tokenForMint } from '@voxsol/intents/tokens';
import type { ActivityEntry, ActivityLeg, FailureKind } from '../contract';
import type { LedgerItem } from './merge';

/**
 * How a failed ledger entry failed (packages/db, markLedgerFailed): one
 * that landed and failed keeps the slot it landed in and its fee; one that
 * never landed has neither slot nor fee.
 */
export function failureOf(entry: LedgerEntry): FailureKind | null {
  if (entry.status !== 'failed') return null;
  return entry.finalizedSlot === null ? 'never_landed' : 'landed';
}

/** The entry's movements of beta tokens. A mint outside the registry isn't shown. */
function legsOf(entry: LedgerEntry): ActivityLeg[] {
  return entry.movements.flatMap((movement) => {
    const token = tokenForMint(movement.mint);
    if (token === null) return [];
    return [
      {
        direction: movement.direction,
        token,
        amount: movement.amount,
        valueThen: entry.valuation === null ? null : movement.fiatValue,
      },
    ];
  });
}

/**
 * A ledger entry as an Activity entry, with the time and position the merge
 * pages by. `recipients` maps a send's proposal to the address it paid
 * (@voxsol/db sendRecipients). One that paid the user's own AI allowance
 * (`allowances`, by wallet address) is a move between their wallets, and
 * names no other side: there is none.
 */
export function ledgerItemOf(
  entry: LedgerEntry,
  recipients: ReadonlyMap<string, string>,
  allowances: ReadonlySet<string>,
): LedgerItem {
  const paid =
    entry.kind === 'send' && entry.proposalId !== null
      ? (recipients.get(entry.proposalId) ?? null)
      : null;
  const toOwn = paid !== null && allowances.has(paid);
  const activity: ActivityEntry = {
    source: 'ledger',
    signature: entry.signature,
    kind: toOwn ? 'between_wallets' : entry.kind,
    status: entry.status,
    failure: failureOf(entry),
    at: entry.createdAt.toISOString(),
    legs: legsOf(entry),
    currency: entry.valuation?.currency ?? null,
    feeLamports: entry.feeLamports,
    counterparty: toOwn ? null : paid,
  };
  const position = { createdAt: entry.createdAt.toISOString(), id: entry.id };
  return { entry: activity, position, atMs: entry.createdAt.getTime() };
}
