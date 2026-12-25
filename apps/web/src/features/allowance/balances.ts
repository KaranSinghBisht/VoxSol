import type { Address } from '@solana/kit';
import { findAllowanceTokenAccount, findSwigWalletAddress } from '@voxsol/allowance';
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from '@voxsol/solana/check';
import {
  accountState,
  associatedTokenAddress,
  isUnopened,
  parseTokenAccount,
  type RawAccount,
} from '@voxsol/solana/observe';
import { ALLOWANCE_TOKENS, type AllowanceToken } from './constants';

/**
 * Reading what one `ours` allowance account holds, from the browser's own
 * reads: the allowance's wallet address, its derived token accounts for
 * wrapped SOL, USDC and USDT, and the rent-exempt minimum for the wallet
 * account's data length.
 *
 * A holding is counted only when it can come home. The classic token program
 * must own the token account (Token-2022 is not counted). Wrapped SOL counts
 * only when the account is native. A holding that can't come home, because
 * it is frozen or because the main wallet's own account for that token
 * can't take it, is `stuck`: a plan leaves it out, so one bad token never
 * keeps the others in. The wallet counts only when it is a plain system account with no
 * data and is not executable. Anything else at these addresses is
 * unexpected, never read as a balance. No account there is not unexpected:
 * it is simply absent.
 *
 * A read that throws, or that answers the wrong number of token accounts, is
 * `{ ok: false, problem: 'unavailable' }`. That is a different answer from an
 * empty allowance, and this function does not throw.
 */

/** SPL token account state byte: 1 initialized, 2 frozen. */
const TOKEN_INITIALIZED = 1;
const TOKEN_FROZEN = 2;
const TOKEN_STATE_OFFSET = 108;

export interface AllowanceBalances {
  /** The allowance's wallet address (a system account that owns the token accounts). */
  readonly wallet: Address;
  /** Lamports of a plain system wallet, or 0 when the account is absent or not that. */
  readonly walletLamports: bigint;
  /** The rent-exempt minimum for the wallet account's data length. */
  readonly rentExemptMinimum: bigint;
  /** Native wrapped SOL this wallet owns, when it is initialized. */
  readonly wrappedSol: {
    readonly account: Address;
    /** Everything in the account, its own deposit included: what comes home when it is closed. */
    readonly lamports: bigint;
    /** What a swap can spend: the deposit stays while the account is open. */
    readonly amount: bigint;
    readonly state: 'initialized';
  } | null;
  readonly tokens: readonly {
    readonly mint: Address;
    readonly decimals: number;
    readonly amount: bigint;
    readonly account: Address;
    readonly state: 'initialized';
  }[];
  readonly stuck: readonly StuckHolding[];
}

/**
 * A token that stays where it is whatever we do: the issuer froze it here
 * (`frozen`), or the main wallet's own account for it is frozen, or is no
 * longer the main wallet's (`cannot_receive`).
 */
export interface StuckHolding {
  readonly mint: Address;
  readonly decimals: number;
  readonly amount: bigint;
  readonly account: Address;
  readonly reason: 'frozen' | 'cannot_receive';
}

/** How much of a token the allowance can pay out or swap. Its SOL is held wrapped. */
export function spendableOf(balances: AllowanceBalances, mint: Address): bigint {
  const sol = ALLOWANCE_TOKENS.find((token) => token.symbol === 'SOL');
  if (sol !== undefined && mint === sol.mint) return balances.wrappedSol?.amount ?? 0n;
  return balances.tokens.find((token) => token.mint === mint)?.amount ?? 0n;
}

/** The reads balances makes, injected so tests can answer without a network. */
export interface BalancesRead {
  /** getAccountInfo for one address (the wallet). */
  account(address: Address): Promise<RawAccount | null>;
  /** getMultipleAccounts, with the slot they were read at: the allowance's token accounts, then the main wallet's. */
  accounts(
    addresses: readonly Address[],
  ): Promise<{ readonly slot: bigint; readonly accounts: readonly (RawAccount | null)[] }>;
  /** getMinimumBalanceForRentExemption for a data length. */
  rentExemption(dataLength: number): Promise<bigint>;
}

/** A derived address that did not read as the account this slice can bring home. */
export type UnexpectedAccount =
  | { readonly kind: 'wallet'; readonly account: Address }
  | { readonly kind: 'token'; readonly account: Address; readonly mint: Address };

export type BalancesResult =
  | {
      readonly ok: true;
      readonly balances: AllowanceBalances;
      readonly unexpected: readonly UnexpectedAccount[];
    }
  | { readonly ok: false; readonly problem: 'unavailable' };

interface Holdings {
  readonly tokens: AllowanceBalances['tokens'][number][];
  wrappedSol: AllowanceBalances['wrappedSol'];
  readonly unexpected: UnexpectedAccount[];
  readonly stuck: StuckHolding[];
}

/** A plain wallet: System program, no data, not a program. */
export function plainWallet(raw: RawAccount): boolean {
  return raw.programOwner === SYSTEM_PROGRAM && raw.data.length === 0 && !raw.executable;
}

function walletOf(raw: RawAccount | null): {
  readonly lamports: bigint;
  readonly dataLength: number;
  readonly unexpected: boolean;
} {
  if (raw === null) return { lamports: 0n, dataLength: 0, unexpected: false };
  return {
    lamports: plainWallet(raw) ? raw.lamports : 0n,
    dataLength: raw.data.length,
    unexpected: !plainWallet(raw),
  };
}

/** Classic-program account, expected mint and owner, and native when it is wrapped SOL. */
export function counted(
  raw: RawAccount,
  token: AllowanceToken,
  wallet: Address,
): { readonly amount: bigint } | 'unexpected' {
  if (raw.programOwner !== TOKEN_PROGRAM) return 'unexpected';
  const parsed = parseTokenAccount(raw);
  if (parsed === null || parsed.mint !== token.mint || parsed.owner !== wallet) return 'unexpected';
  if (token.symbol === 'SOL' && !parsed.isNative) return 'unexpected';
  return { amount: parsed.amount };
}

function rememberUnexpected(holdings: Holdings, account: Address, mint: Address): void {
  holdings.unexpected.push({ kind: 'token', account, mint });
}

/** Whether the main wallet's own account for a token can take it: not open yet, or open and plainly its own. */
function takes(raw: RawAccount | null, token: AllowanceToken, main: Address): boolean {
  if (raw === null || isUnopened(accountState(raw))) return true;
  if (counted(raw, token, main) === 'unexpected') return false;
  return raw.data[TOKEN_STATE_OFFSET] === TOKEN_INITIALIZED;
}

function placeHolding(
  raw: RawAccount,
  account: Address,
  token: AllowanceToken,
  wallet: Address,
  comesHome: boolean,
  holdings: Holdings,
): void {
  const holding = counted(raw, token, wallet);
  if (holding === 'unexpected') {
    rememberUnexpected(holdings, account, token.mint);
    return;
  }
  const state = raw.data[TOKEN_STATE_OFFSET];
  const row = { mint: token.mint, decimals: token.decimals, amount: holding.amount, account };
  if (state === TOKEN_FROZEN) {
    holdings.stuck.push({ ...row, reason: 'frozen' });
    return;
  }
  if (state !== TOKEN_INITIALIZED) {
    rememberUnexpected(holdings, account, token.mint);
    return;
  }
  if (token.symbol === 'SOL') {
    const { amount } = holding;
    holdings.wrappedSol = { account, lamports: raw.lamports, amount, state: 'initialized' };
    return;
  }
  if (!comesHome && holding.amount > 0n) {
    holdings.stuck.push({ ...row, reason: 'cannot_receive' });
    return;
  }
  holdings.tokens.push({ ...row, state: 'initialized' });
}

/** The token accounts of an allowance, beside the main wallet's own for the same tokens. */
interface TokenReads {
  readonly accounts: readonly Address[];
  readonly raws: readonly (RawAccount | null)[];
  readonly mainRaws: readonly (RawAccount | null)[];
}

function holdingsOf(reads: TokenReads, wallet: Address, main: Address): Holdings | 'short' {
  const holdings: Holdings = { tokens: [], wrappedSol: null, unexpected: [], stuck: [] };
  for (const [index, token] of ALLOWANCE_TOKENS.entries()) {
    const account = reads.accounts[index];
    const raw = reads.raws[index];
    const mainRaw = reads.mainRaws[index];
    if (account === undefined || raw === undefined || mainRaw === undefined) return 'short';
    if (raw === null) continue;
    placeHolding(raw, account, token, wallet, takes(mainRaw, token, main), holdings);
  }
  return holdings;
}

async function balancesOf(
  config: Address,
  main: Address,
  read: BalancesRead,
): Promise<BalancesResult> {
  const wallet = await findSwigWalletAddress(config);
  const walletRead = walletOf(await read.account(wallet));
  const rentExemptMinimum = await read.rentExemption(walletRead.dataLength);
  const accounts = await Promise.all(
    ALLOWANCE_TOKENS.map((token) => findAllowanceTokenAccount(wallet, token.mint)),
  );
  const mainAccounts = await Promise.all(
    ALLOWANCE_TOKENS.map((token) => associatedTokenAddress(main, token.mint)),
  );
  const { accounts: raws } = await read.accounts([...accounts, ...mainAccounts]);
  if (raws.length !== accounts.length + mainAccounts.length) {
    return { ok: false, problem: 'unavailable' };
  }
  const reads = {
    accounts,
    raws: raws.slice(0, accounts.length),
    mainRaws: raws.slice(accounts.length),
  };
  const held = holdingsOf(reads, wallet, main);
  if (held === 'short') return { ok: false, problem: 'unavailable' };
  const walletUnexpected: UnexpectedAccount[] = walletRead.unexpected
    ? [{ kind: 'wallet', account: wallet }]
    : [];
  return {
    ok: true,
    balances: {
      wallet,
      walletLamports: walletRead.lamports,
      rentExemptMinimum,
      wrappedSol: held.wrappedSol,
      tokens: held.tokens,
      stuck: held.stuck,
    },
    unexpected: [...walletUnexpected, ...held.unexpected],
  };
}

/**
 * Reads an `ours` account's balances. The wallet account's data length is the
 * one just read; the rent-exempt minimum comes from that length, never a
 * compiled constant. A read that fails is unavailable, which is not an empty
 * allowance.
 */
export async function readBalances(
  config: Address,
  main: Address,
  read: BalancesRead,
): Promise<BalancesResult> {
  try {
    return await balancesOf(config, main, read);
  } catch {
    return { ok: false, problem: 'unavailable' };
  }
}

/**
 * True when there is anything the AI could spend: a listed token amount above
 * zero, an initialized wrapped SOL account, or wallet lamports above the
 * rent-exempt minimum. What is stuck is not in those fields. The wallet
 * account's own rent is not funds: treating it as funds would offer Move home
 * forever.
 */
export function hasSpendableFunds(balances: AllowanceBalances): boolean {
  return (
    balances.tokens.some((token) => token.amount > 0n) ||
    balances.wrappedSol !== null ||
    balances.walletLamports > balances.rentExemptMinimum
  );
}
