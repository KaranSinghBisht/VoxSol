// checkRootLedger: what a simulation may show before the main wallet signs
// one allowance transaction. `expected` is what the plan's effects say, plus
// rents the caller computed; addresses this package can derive are checked
// again here. The netted movements are not read: they hide the fee and they
// cannot see an allowance account when the observation's wallet is the main
// wallet. Per-account before and after are.

import type { ObservedChange } from '@voxsol/solana/observe';

import { deltasOf, oneFee, scanHands, type Delta } from './root-balance';
import { consistentAddresses } from './root-ledger-addresses';
import { checkMove, checkStop } from './root-ledger-move';
import { checkSetup } from './root-ledger-setup';
import { ExpectedRootLedgerSchema, type ExpectedRootLedger } from './root-expected';
import { passes, refuse, type RootChecked, type RootRefusal } from './root-refusals';

export interface CheckedRootLedger {
  /** The fee the main wallet pays: one signature's base fee plus the priority fee. */
  readonly fee: bigint;
}

function body(
  deltas: readonly Delta[],
  expected: ExpectedRootLedger,
  fee: bigint,
): RootRefusal | null {
  if (expected.kind === 'setup') return checkSetup(deltas, expected, fee);
  if (expected.kind === 'stop') return checkStop(deltas, expected, fee);
  return checkMove(deltas, expected, fee);
}

/** The token accounts this operation says it opens. */
function openedBy(expected: ExpectedRootLedger): ReadonlySet<string> {
  if (expected.kind === 'stop') return new Set();
  const opens = expected.kind === 'setup' ? expected.createdTokenAccounts : expected.opens;
  return new Set(opens.map((open) => open.account));
}

/** An address observed twice would let one copy hide the other. */
function duplicateAccounts(observed: ObservedChange): RootRefusal | null {
  const seen = new Set<string>();
  for (const account of observed.accounts) {
    if (seen.has(account.address)) return 'invalid_expected';
    seen.add(account.address);
  }
  return null;
}

/** The observation was made for this main wallet: its own totals and the account's agree. */
function observedWallet(
  observed: ObservedChange,
  main: ExpectedRootLedger['main'],
): RootRefusal | null {
  const account = observed.accounts.find((item) => item.address === main);
  // Missing is account_not_observed, from the ledger that has to read it.
  if (account === undefined) return null;
  if (account.before === null) return 'fee_payer';
  if (account.after === null) return 'fee_payer';
  if (observed.wallet.lamportsBefore !== account.before.lamports) return 'fee_payer';
  if (observed.wallet.lamportsAfter !== account.after.lamports) return 'fee_payer';
  return null;
}

/**
 * Passes when the observation is exactly the approved operation: setup,
 * stop, move home, or stop and move home in one transaction. The fee payer
 * is the main wallet. Nothing outside the operation's accounts changes, and
 * nothing that existed before gains a new owner, delegate or close authority.
 */
export async function checkRootLedger(
  observed: ObservedChange,
  expected: ExpectedRootLedger,
): Promise<RootChecked<CheckedRootLedger>> {
  const parsed = ExpectedRootLedgerSchema.safeParse(expected);
  if (!parsed.success) return refuse('invalid_expected');
  const duplicates = duplicateAccounts(observed);
  if (duplicates !== null) return refuse(duplicates);
  const derived = await consistentAddresses(parsed.data);
  if (derived !== null) return refuse(derived);
  const wallet = observedWallet(observed, parsed.data.main);
  if (wallet !== null) return refuse(wallet);
  const fee = oneFee(observed, parsed.data.main, parsed.data.maxPriorityFeeLamports);
  if (!fee.ok) return refuse(fee.reason);
  const deltas = deltasOf(observed);
  const reason = body(deltas, parsed.data, fee.value);
  if (reason !== null) return refuse(reason);
  const hands = scanHands(observed, deltas, {
    config: parsed.data.config,
    configData: parsed.data.kind !== 'home',
    opens: openedBy(parsed.data),
  });
  if (hands !== null) return refuse(hands);
  return passes({ fee: fee.value });
}
