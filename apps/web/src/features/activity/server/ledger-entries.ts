import 'server-only';
import type { LedgerEntry } from '@voxsol/db';
import { tokenForMint } from '@voxsol/intents/tokens';
import { isMoveBetweenOwnWallets } from '../between-wallets';
import type { ActivityEntry, ActivityLeg, EntryKind, FailureKind } from '../contract';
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

function kindOf(
  entry: LedgerEntry,
  counterparty: string | null,
  others: readonly string[],
): EntryKind {
  return isMoveBetweenOwnWallets(counterparty, others) ? 'between_wallets' : entry.kind;
}

/**
 * A ledger entry as an Activity entry, with the time and position the merge
 * pages by. `recipients` maps a send's proposal to the address it paid
 * (@voxsol/db sendRecipients); `others` is the user's other wallets
 * (between-wallets.ts).
 */
export function ledgerItemOf(
  entry: LedgerEntry,
  recipients: ReadonlyMap<string, string>,
  others: readonly string[],
): LedgerItem {
  const counterparty =
    entry.kind === 'send' && entry.proposalId !== null
      ? (recipients.get(entry.proposalId) ?? null)
      : null;
  const activity: ActivityEntry = {
    source: 'ledger',
    signature: entry.signature,
    kind: kindOf(entry, counterparty, others),
    status: entry.status,
    failure: failureOf(entry),
    at: entry.createdAt.toISOString(),
    legs: legsOf(entry),
    currency: entry.valuation?.currency ?? null,
    feeLamports: entry.feeLamports,
    counterparty,
  };
  const position = { createdAt: entry.createdAt.toISOString(), id: entry.id };
  return { entry: activity, position, atMs: entry.createdAt.getTime() };
}
