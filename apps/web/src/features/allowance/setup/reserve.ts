import { SOL_RESERVE_LAMPORTS } from '@/features/limits/sol-reserve';
import { LAMPORTS_PER_SIGNATURE } from '@voxsol/solana/observe';
import { PASSKEY_PRIORITY_FEE } from '../gate/constants';
import { DEVICE_FLOAT_LAMPORTS } from '../sizing';

/** One setup signature: the base fee plus the priority cap the plan sets. */
const SETUP_TX_FEE = LAMPORTS_PER_SIGNATURE + PASSKEY_PRIORITY_FEE;

/**
 * Fees of every planned transaction except the last. The reserve check lets
 * the transaction in front of it pay its own fee out of the 0.005 SOL, so
 * the earlier fees have to be kept aside. Zero when the count is not a
 * positive number of transactions.
 */
export function earlierFees(transactions: number): bigint {
  if (!Number.isInteger(transactions) || transactions < 1) return 0n;
  return SETUP_TX_FEE * BigInt(transactions - 1);
}

/**
 * SOL the person can still put in, after the fee reserve, the rents, the
 * earlier setup fees, and the 0.01 SOL the device keeps. Never below zero.
 */
export function solRoom(walletLamports: bigint, rents: bigint, transactions: number): bigint {
  const room =
    walletLamports -
    SOL_RESERVE_LAMPORTS -
    rents -
    DEVICE_FLOAT_LAMPORTS -
    earlierFees(transactions);
  return room > 0n ? room : 0n;
}

/** The field's most: the ceiling, or what the wallet holds, whichever is less. */
export function maxFund(ceiling: bigint, held: bigint): bigint {
  return ceiling < held ? ceiling : held;
}
