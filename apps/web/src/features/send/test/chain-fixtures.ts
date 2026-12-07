import { AccountState, getTokenEncoder } from '@solana-program/token';
import {
  generateKeyPair,
  getAddressDecoder,
  getAddressFromPublicKey,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  signTransaction,
  type Address,
} from '@solana/kit';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import {
  associatedTokenAddress,
  mintOf,
  type ObservationRpc,
  type RawAccount,
} from '@voxsol/solana/observe';

export const SYSTEM_PROGRAM = '11111111111111111111111111111111' as Address;
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' as Address;
export const ONE_SOL = 1_000_000_000n;
/** Mainnet's rent for a 165-byte token account, read on 4 Dec 2026. */
export const TOKEN_ACCOUNT_RENT = 1_488_440n;
/** A send's fee with no priority fee: one signature. */
export const BASE_FEE = 5_000n;

/** A throwaway Ed25519 key made for the test: never anyone's wallet. */
export async function throwawayWallet() {
  const keys = await generateKeyPair();
  return { keys, address: await getAddressFromPublicKey(keys.publicKey) };
}

export type Wallet = Awaited<ReturnType<typeof throwawayWallet>>;

/** 32 bytes of `fill`, as an address or a blockhash: valid, and nobody's. */
export function bytesAddress(fill: number): Address {
  return getAddressDecoder().decode(new Uint8Array(32).fill(fill));
}

export function walletAccount(lamports: bigint): RawAccount {
  return { lamports, programOwner: SYSTEM_PROGRAM, executable: false, data: new Uint8Array() };
}

export function tokenAccount(token: TokenSymbol, owner: Address, amount: bigint): RawAccount {
  const data = getTokenEncoder().encode({
    mint: TOKENS[token].mint as Address,
    owner,
    amount,
    delegate: null,
    state: AccountState.Initialized,
    isNative: null,
    delegatedAmount: 0n,
    closeAuthority: null,
  });
  return {
    lamports: TOKEN_ACCOUNT_RENT,
    programOwner: TOKEN_PROGRAM,
    executable: false,
    data: Uint8Array.from(data),
  };
}

export type Accounts = Map<Address, RawAccount | null>;

/** The chain before and after one send: what the RPC answers, and what a simulation shows. */
export interface Scenario {
  readonly before: Accounts;
  readonly after: Accounts;
}

export interface ScenarioOptions {
  readonly wallet: Address;
  readonly recipient: Address;
  readonly token: TokenSymbol;
  readonly amount: bigint;
  readonly walletSol?: bigint;
  readonly walletTokens?: bigint;
  readonly recipientHasTokenAccount?: boolean;
  /** Where the simulated tokens actually arrive: a hostile transaction's destination. */
  readonly paidTo?: Address;
}

function solScenario(options: ScenarioOptions, walletSol: bigint): Scenario {
  const paidTo = options.paidTo ?? options.recipient;
  return {
    before: new Map([
      [options.wallet, walletAccount(walletSol)],
      [paidTo, walletAccount(ONE_SOL)],
    ]),
    after: new Map([
      [options.wallet, walletAccount(walletSol - options.amount - BASE_FEE)],
      [paidTo, walletAccount(ONE_SOL + options.amount)],
    ]),
  };
}

/** A send's accounts before and after, as a real chain would hold them (packages/solana's rules). */
export async function sendScenario(options: ScenarioOptions): Promise<Scenario> {
  const walletSol = options.walletSol ?? ONE_SOL;
  if (options.token === 'SOL') return solScenario(options, walletSol);
  const mint = mintOf(options.token);
  const mine = await associatedTokenAddress(options.wallet, mint);
  const theirs = await associatedTokenAddress(options.recipient, mint);
  const held = options.walletTokens ?? 1_000_000_000n;
  const opens = options.recipientHasTokenAccount !== true;
  const theirsBefore = opens ? null : tokenAccount(options.token, options.recipient, 0n);
  const deposit = opens ? TOKEN_ACCOUNT_RENT : 0n;
  // A wallet short of the token never gets as far as a simulation; its after-state stays put.
  const left = held >= options.amount ? held - options.amount : held;
  return {
    before: new Map([
      [options.wallet, walletAccount(walletSol)],
      [options.recipient, walletAccount(ONE_SOL)],
      [mine, tokenAccount(options.token, options.wallet, held)],
      [theirs, theirsBefore],
    ]),
    after: new Map([
      [options.wallet, walletAccount(walletSol - BASE_FEE - deposit)],
      [options.recipient, walletAccount(ONE_SOL)],
      [mine, tokenAccount(options.token, options.wallet, left)],
      [theirs, tokenAccount(options.token, options.paidTo ?? options.recipient, options.amount)],
    ]),
  };
}

export interface ScriptedRpc extends ObservationRpc {
  /** Make the next simulation report a failure. */
  failNextSimulation(): void;
  /** Make every call throw, as an outage would. */
  breakDown(): void;
}

/** An RPC that answers from a script: `before` for reads, `after` for a simulation's post-state. */
export function scriptedRpc(scenario: Scenario, slot = 100n): ScriptedRpc {
  let failNext = false;
  let broken = false;
  const read = (map: Accounts, addresses: readonly Address[]) =>
    addresses.map((each) => map.get(each) ?? null);
  return {
    failNextSimulation: () => {
      failNext = true;
    },
    breakDown: () => {
      broken = true;
    },
    getAccounts: (addresses) => {
      if (broken) return Promise.reject(new Error('rpc down'));
      return Promise.resolve({ slot, accounts: read(scenario.before, addresses) });
    },
    simulate: (_wire, addresses) => {
      if (broken) return Promise.reject(new Error('rpc down'));
      const failed = failNext;
      failNext = false;
      return Promise.resolve({
        failed,
        accounts: read(failed ? scenario.before : scenario.after, addresses),
        fee: null,
        preBalances: null,
        preTokenBalances: null,
        loadedAddresses: null,
      });
    },
  };
}

/** Signs a base64 wire transaction with the wallet's key, as the wallet would. */
export async function signWire(wire: string, wallet: Wallet): Promise<string> {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  return getBase64EncodedWireTransaction(await signTransaction([wallet.keys], transaction));
}
