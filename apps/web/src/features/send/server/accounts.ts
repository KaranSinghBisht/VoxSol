import 'server-only';
import type { Address } from '@solana/kit';
import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import {
  associatedTokenAddress,
  mintOf,
  parseTokenAccount,
  type RawAccount,
} from '@voxsol/solana/observe';
import { checkSolReserve } from '@/features/limits/sol-reserve';
import type { SendErrorBody } from '../contract';
import type { ServerChain } from './deps';
import { ChainFault, fromChain } from './result';

/** What the chain says about a send's accounts, read in one call at `confirmed`. */
export interface SendAccounts {
  /** The wallet's lamports (0 when it holds none). */
  readonly solBalance: bigint;
  /** The wallet's associated token account balance for a token send; null for SOL. */
  readonly tokenBalance: bigint | null;
  /** The recipient's own account, or null when nothing is there yet. */
  readonly recipientAccount: RawAccount | null;
  /** The recipient's associated token account for the token, or null for SOL. */
  readonly recipientTokenAccount: Address | null;
  /** The owner that account names on chain, when it exists. */
  readonly recipientTokenOwner: Address | null;
}

/** The recipient's associated token account for a token send; null for SOL. */
export async function recipientTokenAccountOf(
  recipient: Address,
  token: TokenSymbol,
): Promise<Address | null> {
  return token === 'SOL' ? null : associatedTokenAddress(recipient, mintOf(token));
}

/**
 * Reads the wallet, the recipient and, for a token, both associated token
 * accounts, over the server's RPC. Throws (as the chain's) on an outage or
 * an answer of the wrong length.
 */
export async function readSendAccounts(
  chain: ServerChain,
  wallet: Address,
  recipient: Address,
  token: TokenSymbol,
): Promise<SendAccounts> {
  const theirs = await recipientTokenAccountOf(recipient, token);
  const mine = token === 'SOL' ? null : await associatedTokenAddress(wallet, mintOf(token));
  const addresses = [
    wallet,
    recipient,
    ...(mine === null || theirs === null ? [] : [mine, theirs]),
  ];
  const snapshot = await fromChain(() => chain.observation.getAccounts(addresses));
  if (snapshot.accounts.length !== addresses.length) {
    throw new ChainFault(new RangeError('The RPC answered for another number of accounts.'));
  }
  const [walletAccount, recipientAccount, myTokens, theirTokens] = snapshot.accounts;
  const ownTokenAccount = myTokens ? parseTokenAccount(myTokens) : null;
  const recipientTokens = theirTokens ? parseTokenAccount(theirTokens) : null;
  return {
    solBalance: walletAccount?.lamports ?? 0n,
    tokenBalance: token === 'SOL' ? null : (ownTokenAccount?.amount ?? 0n),
    recipientAccount: recipientAccount ?? null,
    recipientTokenAccount: theirs,
    recipientTokenOwner: recipientTokens?.owner ?? null,
  };
}

const SOL_DECIMALS = 9;

/**
 * Whether the wallet can make this send, before anything is simulated: the
 * SOL reserve and the fee (limits/sol-reserve.ts) and, for a token, the
 * balance. A token send's deposit for the recipient's new account isn't
 * known yet; the simulation's check holds it to the reserve too.
 */
export function checkFunds(
  accounts: SendAccounts,
  token: TokenSymbol,
  amount: bigint,
  networkFee: bigint,
): SendErrorBody | null {
  if (accounts.tokenBalance !== null && accounts.tokenBalance < amount) {
    return { error: 'insufficient_balance' };
  }
  const outgoing = token === 'SOL' ? amount : 0n;
  const verdict = checkSolReserve({ balance: accounts.solBalance, outgoing, fee: networkFee });
  if (verdict.ok) return null;
  if (verdict.reason === 'fee_short') return { error: 'fee_short' };
  if (verdict.reason === 'fee_over_cap') return { error: 'check_refused' };
  return verdict.largestOutgoing === 0n
    ? { error: 'sol_reserve' }
    : { error: 'sol_reserve', maxSol: baseUnitsToDecimal(verdict.largestOutgoing, SOL_DECIMALS) };
}
