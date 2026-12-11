import type { Address } from '@solana/kit';
import type { DecodedTransaction } from '../decode/types';
import { passes, refuse, type Checked } from '../refusal';
import { parseTokenAccount, type RawAccount } from './accounts';
import type { SimulationAnswer } from './types';

/** What the check read itself of the accounts its answer rests on, keyed by address. */
export type PreState = ReadonlyMap<Address, RawAccount | null>;

function sameList(a: readonly Address[], b: readonly Address[]): boolean {
  return a.length === b.length && a.every((address, index) => address === b[index]);
}

/**
 * The RPC loaded the same lookup-table addresses as the browser's loader. If
 * not, the decoded transaction (and every check on it) describes something
 * other than what the simulation ran.
 */
function sameLoadedAddresses(transaction: DecodedTransaction, answer: SimulationAnswer): boolean {
  const loaded = answer.loadedAddresses;
  if (loaded === null) return true;
  return (
    sameList(loaded.writable, transaction.loadedAddresses.writable) &&
    sameList(loaded.readonly, transaction.loadedAddresses.readonly)
  );
}

/** The simulation started from the lamports the check read as "before". */
function samePreBalances(
  transaction: DecodedTransaction,
  answer: SimulationAnswer,
  pre: PreState,
): boolean {
  const balances = answer.preBalances;
  if (balances === null) return true;
  if (balances.length !== transaction.accounts.length) return false;
  return transaction.accounts.every(({ address }, index) => {
    if (!pre.has(address)) return true;
    return balances[index] === (pre.get(address)?.lamports ?? 0n);
  });
}

/** The simulation started from the token amounts the check read as "before". */
function samePreTokenBalances(
  transaction: DecodedTransaction,
  answer: SimulationAnswer,
  pre: PreState,
): boolean {
  const balances = answer.preTokenBalances;
  if (balances === null) return true;
  return balances.every(({ accountIndex, amount }) => {
    const address = transaction.accounts[accountIndex]?.address;
    if (address === undefined) return false;
    if (!pre.has(address)) return true;
    const raw = pre.get(address) ?? null;
    return raw !== null && parseTokenAccount(raw)?.amount === amount;
  });
}

/**
 * The extras a newer RPC returns must agree with what the check read itself:
 * the lookup tables (`lookup_table_mismatch`), the starting balances of the
 * accounts its answer rests on (`state_changed`: one moved between the read
 * and the simulation; try again) and the fee (`fee_mismatch`). Missing
 * extras are skipped.
 */
export function checkConsistency(
  transaction: DecodedTransaction,
  answer: SimulationAnswer,
  pre: PreState,
  fee: bigint,
): Checked<null> {
  if (!sameLoadedAddresses(transaction, answer)) return refuse('lookup_table_mismatch');
  if (!samePreBalances(transaction, answer, pre)) return refuse('state_changed');
  if (!samePreTokenBalances(transaction, answer, pre)) return refuse('state_changed');
  if (answer.fee !== null && answer.fee !== fee) return refuse('fee_mismatch');
  return passes(null);
}
