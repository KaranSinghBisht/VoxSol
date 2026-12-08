import {
  getBase58Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from '@solana/kit';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { FinalizedTransaction } from '@/features/chain/swap-reads';

/**
 * Reading a landed swap back from the transaction itself, the same in the
 * browser and on the server: whether it carries the wallet's own signature
 * (how a swap whose fee someone else paid is found), its ID, and what it
 * did to the wallet's balances, for the ledger. Never Jupiter's figures.
 */

/** Jupiter's gas sponsor (packages/solana/src/programs.ts), which may fund the user's new accounts. */
const GAS_SPONSOR = 'gasTzr94Pmp4Gf8vknQnqxeYxdgwFjbgdJa4msYRpnB';
const WRAPPED_SOL = TOKENS.SOL.mint;

interface Decoded {
  readonly signatures: Readonly<Record<string, string | null>>;
  readonly feePayer: string;
  /** Every account key in meta order: the static keys, then the tables' writable and readonly. */
  readonly keys: readonly string[];
}

function decoded(transaction: FinalizedTransaction): Decoded | null {
  try {
    const wire = getTransactionDecoder().decode(
      getBase64Encoder().encode(transaction.transaction[0]),
    );
    const message = getCompiledTransactionMessageDecoder().decode(wire.messageBytes);
    const base58 = getBase58Decoder();
    const signatures = Object.fromEntries(
      Object.entries(wire.signatures).map(([key, bytes]) => [
        key,
        bytes === null ? null : base58.decode(bytes),
      ]),
    );
    const loaded = transaction.meta.loadedAddresses;
    const keys = [
      ...message.staticAccounts,
      ...(loaded?.writable ?? []),
      ...(loaded?.readonly ?? []),
    ];
    const feePayer = message.staticAccounts[0];
    return feePayer === undefined ? null : { signatures, feePayer, keys };
  } catch {
    return null;
  }
}

/** Whether the transaction carries `signature` as the wallet's own signature. */
export function carriesSignature(
  transaction: FinalizedTransaction,
  wallet: string,
  signature: string,
): boolean {
  return decoded(transaction)?.signatures[wallet] === signature;
}

/** The transaction's ID: its fee payer's signature, or null when unreadable. */
export function transactionIdOf(transaction: FinalizedTransaction): string | null {
  const read = decoded(transaction);
  return read === null ? null : (read.signatures[read.feePayer] ?? null);
}

/** Lamports of network fee the wallet paid: the meta's fee when the wallet is the fee payer, else 0. */
export function feePaidBy(transaction: FinalizedTransaction, wallet: string): bigint {
  return decoded(transaction)?.feePayer === wallet ? transaction.meta.fee : 0n;
}

/** What a landed swap did to the wallet: each leg in base units, the fee it paid and its deposits. */
export interface SwapLegs {
  /** Base units of the input that left. */
  readonly gave: bigint;
  /** Base units of the output that arrived. */
  readonly got: bigint;
  /** Lamports of network fee the wallet paid: 0 when someone else paid. */
  readonly feePaid: bigint;
  /** Lamports the wallet put into opening its own token accounts. */
  readonly deposit: bigint;
}

type TokenBalance = NonNullable<FinalizedTransaction['meta']['preTokenBalances']>[number];

function owned(balances: readonly TokenBalance[] | undefined, wallet: string, mint: string) {
  return (balances ?? []).filter((each) => each.owner === wallet && each.mint === mint);
}

/** The wallet's net change in `mint` across its token accounts. */
function tokenDelta(transaction: FinalizedTransaction, wallet: string, mint: string): bigint {
  const sum = (list: readonly TokenBalance[]) =>
    list.reduce((total, each) => total + BigInt(each.uiTokenAmount.amount), 0n);
  const { meta } = transaction;
  return (
    sum(owned(meta.postTokenBalances, wallet, mint)) -
    sum(owned(meta.preTokenBalances, wallet, mint))
  );
}

function lamportsDelta(transaction: FinalizedTransaction, index: number): bigint {
  const pre = transaction.meta.preBalances[index];
  const post = transaction.meta.postBalances[index];
  return pre === undefined || post === undefined ? 0n : post - pre;
}

/** Rent in the wallet's token accounts that didn't exist before (a wrapped SOL account's balance excluded). */
function openedRent(transaction: FinalizedTransaction, wallet: string): bigint {
  const { meta } = transaction;
  let rent = 0n;
  for (const each of (meta.postTokenBalances ?? []).filter((entry) => entry.owner === wallet)) {
    const index = Number(each.accountIndex);
    if ((meta.preBalances[index] ?? 1n) !== 0n) continue;
    const held = each.mint === WRAPPED_SOL ? BigInt(each.uiTokenAmount.amount) : 0n;
    rent += (meta.postBalances[index] ?? 0n) - held;
  }
  return rent;
}

/** Lamports Jupiter's gas sponsor put into the transaction beyond any fee it paid. */
function sponsorFunding(transaction: FinalizedTransaction, read: Decoded): bigint {
  const index = read.keys.indexOf(GAS_SPONSOR);
  if (index < 0) return 0n;
  const spent = -lamportsDelta(transaction, index);
  const fee = read.feePayer === GAS_SPONSOR ? transaction.meta.fee : 0n;
  return spent > fee ? spent - fee : 0n;
}

/**
 * The legs as the wallet's balances moved: tokens from its token accounts,
 * SOL from its own lamports and wrapped SOL together, the network fee kept
 * apart (counted only when the wallet paid it), and rent into its new
 * accounts kept apart as a deposit (less what Jupiter's sponsor funded).
 * Null when unreadable, or when the input didn't leave or the output didn't
 * arrive.
 */
export function legsOf(
  transaction: FinalizedTransaction,
  wallet: string,
  from: TokenSymbol,
  to: TokenSymbol,
): SwapLegs | null {
  const read = decoded(transaction);
  const walletIndex = read?.keys.indexOf(wallet) ?? -1;
  if (read === null || walletIndex < 0) return null;
  const feePaid = read.feePayer === wallet ? transaction.meta.fee : 0n;
  const rent = openedRent(transaction, wallet) - sponsorFunding(transaction, read);
  const deposit = rent > 0n ? rent : 0n;
  const sol =
    lamportsDelta(transaction, walletIndex) +
    feePaid +
    deposit +
    tokenDelta(transaction, wallet, WRAPPED_SOL);
  const delta = (token: TokenSymbol) =>
    token === 'SOL' ? sol : tokenDelta(transaction, wallet, TOKENS[token].mint);
  const gave = -delta(from);
  const got = delta(to);
  return gave > 0n && got > 0n ? { gave, got, feePaid, deposit } : null;
}
