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
import { HOLDINGS, type HoldingToken } from './tokens';

/** SPL token account state: 1 initialized, 2 frozen. */
const TOKEN_INITIALIZED = 1;
const TOKEN_FROZEN = 2;
const TOKEN_STATE_OFFSET = 108;

export interface AllowanceBalances {
  readonly wallet: Address;
  readonly walletLamports: bigint;
  readonly rentExemptMinimum: bigint;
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
  readonly stuck: readonly StuckHolding[];
}

export interface StuckHolding {
  readonly mint: Address;
  readonly decimals: number;
  readonly amount: bigint;
  readonly account: Address;
  readonly reason: 'frozen' | 'cannot_receive';
}

export interface BalancesRead {
  account(address: Address): Promise<RawAccount | null>;
  accounts(
    addresses: readonly Address[],
  ): Promise<{ readonly slot: bigint; readonly accounts: readonly (RawAccount | null)[] }>;
  rentExemption(dataLength: number): Promise<bigint>;
}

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

function counted(
  raw: RawAccount,
  token: HoldingToken,
  wallet: Address,
): { readonly amount: bigint } | 'unexpected' {
  if (raw.programOwner !== TOKEN_PROGRAM) return 'unexpected';
  const parsed = parseTokenAccount(raw);
  if (parsed === null || parsed.mint !== token.mint || parsed.owner !== wallet) return 'unexpected';
  if (token.symbol === 'SOL' && !parsed.isNative) return 'unexpected';
  return { amount: parsed.amount };
}

function takes(raw: RawAccount | null, token: HoldingToken, main: Address): boolean {
  if (raw === null || isUnopened(accountState(raw))) return true;
  if (counted(raw, token, main) === 'unexpected') return false;
  return raw.data[TOKEN_STATE_OFFSET] === TOKEN_INITIALIZED;
}

function placeHolding(
  raw: RawAccount,
  account: Address,
  token: HoldingToken,
  wallet: Address,
  comesHome: boolean,
  holdings: Holdings,
): void {
  const holding = counted(raw, token, wallet);
  if (holding === 'unexpected') {
    holdings.unexpected.push({ kind: 'token', account, mint: token.mint });
    return;
  }
  const row = { mint: token.mint, decimals: token.decimals, amount: holding.amount, account };
  const state = raw.data[TOKEN_STATE_OFFSET];
  if (state === TOKEN_FROZEN) {
    holdings.stuck.push({ ...row, reason: 'frozen' });
    return;
  }
  if (state !== TOKEN_INITIALIZED) {
    holdings.unexpected.push({ kind: 'token', account, mint: token.mint });
    return;
  }
  if (token.symbol === 'SOL') {
    holdings.wrappedSol = { account, lamports: raw.lamports, state: 'initialized' };
    return;
  }
  if (!comesHome && holding.amount > 0n) {
    holdings.stuck.push({ ...row, reason: 'cannot_receive' });
    return;
  }
  holdings.tokens.push({ ...row, state: 'initialized' });
}

interface TokenReads {
  readonly accounts: readonly Address[];
  readonly raws: readonly (RawAccount | null)[];
  readonly mainRaws: readonly (RawAccount | null)[];
}

function holdingsOf(reads: TokenReads, wallet: Address, main: Address): Holdings | 'short' {
  const holdings: Holdings = { tokens: [], wrappedSol: null, unexpected: [], stuck: [] };
  for (const [index, token] of HOLDINGS.entries()) {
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
    HOLDINGS.map((token) => findAllowanceTokenAccount(wallet, token.mint)),
  );
  const mainAccounts = await Promise.all(
    HOLDINGS.map((token) => associatedTokenAddress(main, token.mint)),
  );
  const { accounts: raws } = await read.accounts([...accounts, ...mainAccounts]);
  if (raws.length !== accounts.length + mainAccounts.length) {
    return { ok: false, problem: 'unavailable' };
  }
  const held = holdingsOf(
    { accounts, raws: raws.slice(0, accounts.length), mainRaws: raws.slice(accounts.length) },
    wallet,
    main,
  );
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

/** A failed read is unavailable. That is not the same as an empty allowance. */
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

/** True when the AI could still spend something. Stuck tokens are not included. Rent is not funds. */
export function hasSpendableFunds(balances: AllowanceBalances): boolean {
  return (
    balances.tokens.some((token) => token.amount > 0n) ||
    balances.wrappedSol !== null ||
    balances.walletLamports > balances.rentExemptMinimum
  );
}
