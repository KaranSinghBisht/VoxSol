import type { Address } from '@solana/kit';
import { findAllowanceTokenAccount, findSwigWalletAddress } from '@voxsol/allowance';
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from '@voxsol/solana/check';
import { parseTokenAccount, type RawAccount } from '@voxsol/solana/observe';
import { ALLOWANCE_TOKENS, type AllowanceToken } from './constants';

/**
 * Reading what one `ours` allowance account holds, from the browser's own
 * reads: the allowance's wallet address, its derived token accounts for
 * wrapped SOL, USDC and USDT, and the rent-exempt minimum for the wallet
 * account's data length.
 *
 * A holding is counted only when it can come home. The classic token program
 * must own the token account (Token-2022 is not counted). Wrapped SOL counts
 * only when the account is native. A frozen holding is listed on its own, is
 * not spendable, and can be left out of a plan so the rest can still come
 * home. The wallet counts only when it is a plain system account with no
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
    readonly lamports: bigint;
    readonly state: 'initialized';
  } | null;
  readonly tokens: readonly {
    readonly mint: Address;
    readonly decimals: number;
    readonly amount: bigint;
    readonly account: Address;
    readonly state: 'initialized';
  }[];
}

/** The reads balances makes, injected so tests can answer without a network. */
export interface BalancesRead {
  /** getAccountInfo for one address (the wallet). */
  account(address: Address): Promise<RawAccount | null>;
  /** getMultipleAccounts for the token accounts, with the slot they were read at. */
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

/** A frozen holding: reported, not spendable, and omissible from a later plan. */
export interface FrozenHolding {
  readonly mint: Address;
  readonly decimals: number;
  readonly amount: bigint;
  readonly account: Address;
  readonly state: 'frozen';
}

export type BalancesResult =
  | {
      readonly ok: true;
      readonly balances: AllowanceBalances;
      readonly unexpected: readonly UnexpectedAccount[];
      readonly frozen: readonly FrozenHolding[];
    }
  | { readonly ok: false; readonly problem: 'unavailable' };

interface Holdings {
  readonly tokens: AllowanceBalances['tokens'][number][];
  wrappedSol: AllowanceBalances['wrappedSol'];
  readonly unexpected: UnexpectedAccount[];
  readonly frozen: FrozenHolding[];
}

/** A plain wallet: System program, no data, not a program. */
function plainWallet(raw: RawAccount): boolean {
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
function counted(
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

function placeHolding(
  raw: RawAccount,
  account: Address,
  token: AllowanceToken,
  wallet: Address,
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
    holdings.frozen.push({ ...row, state: 'frozen' });
    return;
  }
  if (state !== TOKEN_INITIALIZED) {
    rememberUnexpected(holdings, account, token.mint);
    return;
  }
  if (token.symbol === 'SOL') {
    holdings.wrappedSol = { account, lamports: raw.lamports, state: 'initialized' };
    return;
  }
  holdings.tokens.push({ ...row, state: 'initialized' });
}

function holdingsOf(
  raws: readonly (RawAccount | null)[],
  accounts: readonly Address[],
  wallet: Address,
): Holdings | 'short' {
  const holdings: Holdings = { tokens: [], wrappedSol: null, unexpected: [], frozen: [] };
  for (const [index, token] of ALLOWANCE_TOKENS.entries()) {
    const account = accounts[index];
    const raw = raws[index];
    if (account === undefined || raw === undefined) return 'short';
    if (raw !== null) placeHolding(raw, account, token, wallet, holdings);
  }
  return holdings;
}

async function balancesOf(config: Address, read: BalancesRead): Promise<BalancesResult> {
  const wallet = await findSwigWalletAddress(config);
  const walletRead = walletOf(await read.account(wallet));
  const rentExemptMinimum = await read.rentExemption(walletRead.dataLength);
  const tokenAccounts = await Promise.all(
    ALLOWANCE_TOKENS.map((token) => findAllowanceTokenAccount(wallet, token.mint)),
  );
  const readResult = await read.accounts(tokenAccounts);
  if (readResult.accounts.length !== tokenAccounts.length) {
    return { ok: false, problem: 'unavailable' };
  }
  const held = holdingsOf(readResult.accounts, tokenAccounts, wallet);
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
    },
    unexpected: [...walletUnexpected, ...held.unexpected],
    frozen: held.frozen,
  };
}

/**
 * Reads an `ours` account's balances. The wallet account's data length is the
 * one just read; the rent-exempt minimum comes from that length, never a
 * compiled constant. A read that fails is unavailable, which is not an empty
 * allowance.
 */
export async function readBalances(config: Address, read: BalancesRead): Promise<BalancesResult> {
  try {
    return await balancesOf(config, read);
  } catch {
    return { ok: false, problem: 'unavailable' };
  }
}

/**
 * True when there is anything the AI could spend: a listed token amount above
 * zero, an initialized wrapped SOL account, or wallet lamports above the
 * rent-exempt minimum. Frozen holdings are not in those fields. The wallet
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
