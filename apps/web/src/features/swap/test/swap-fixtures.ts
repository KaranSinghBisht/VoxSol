import {
  AccountRole,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Instruction,
} from '@solana/kit';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import { associatedTokenAddress, mintOf } from '@voxsol/solana/observe';
import {
  BASE_FEE,
  bytesAddress,
  ONE_SOL,
  TOKEN_PROGRAM,
  tokenAccount,
  walletAccount,
  type Scenario,
} from '@/features/send/test/chain-fixtures';

/**
 * A USDC-to-USDT swap as Jupiter's /order would build it: one route_v2
 * instruction (the layout packages/solana binds, from Jupiter's IDL), the
 * wallet as its authority, the wallet's own token accounts on both sides.
 * Options make it hostile: another destination, swapped mints, a lower
 * on-chain floor, a fee, an extra instruction, a gas sponsor as payer.
 */

export const JUPITER = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4' as Address;
export const EVENT_AUTHORITY = 'D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf' as Address;
export const GAS_SPONSOR = 'gasTzr94Pmp4Gf8vknQnqxeYxdgwFjbgdJa4msYRpnB' as Address;
const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111' as Address;

/** 10 USDC in, 9.99 USDT quoted, at least 9.98 USDT (10 bps of slippage). */
export const AMOUNT = 10_000_000n;
export const QUOTED = 9_990_000n;
export const MINIMUM = 9_980_000n;
/** What the sheet promises of it: 2 bps less, between USDC and USDT (bounds.ts). */
export const PROMISED = MINIMUM - (MINIMUM * 2n) / 10_000n;
export const HELD_USDC = 100_000_000n;
export const HELD_USDT = 5_000_000n;

export interface SwapShape {
  readonly wallet: Address;
  readonly from?: TokenSymbol;
  readonly to?: TokenSymbol;
  readonly amount?: bigint;
  readonly quoted?: bigint;
  readonly slippageBps?: number;
  readonly platformFeeBps?: number;
  readonly payer?: 'wallet' | 'jupiter';
  /** Where the route sends the output: the wallet's own account unless a test says otherwise. */
  readonly destination?: Address;
  readonly swapMints?: boolean;
  /** Instructions ahead of the route. */
  readonly extra?: readonly Instruction[];
  readonly blockhash?: Blockhash;
  /** The message's version: 0 unless a test says otherwise. */
  readonly version?: 'legacy' | 0;
}

const u64 = (value: bigint) =>
  Array.from({ length: 8 }, (_, index) => Number((value >> BigInt(8 * index)) & 0xffn));
const u16 = (value: number) => [value & 0xff, value >> 8];
const hex = (text: string) => Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16));

/** route_v2's data: discriminator, the fixed arguments, a one-step route plan. */
function routeData(shape: SwapShape): Uint8Array {
  const amount = shape.amount ?? AMOUNT;
  return Uint8Array.from([
    ...hex('bb64facc31c4af14'),
    ...u64(amount),
    ...u64(shape.quoted ?? QUOTED),
    ...u16(shape.slippageBps ?? 10),
    ...u16(shape.platformFeeBps ?? 0),
    ...u16(0),
    ...[1, 0, 0, 0, 26, 0x10, 0x27, 0, 1],
  ]);
}

/** What an order adds to pay `lamports` to land sooner: a limit of a million units, and their price. */
export function priorityFee(lamports: bigint): readonly Instruction[] {
  return [
    { programAddress: COMPUTE_BUDGET, data: Uint8Array.from([2, 0x40, 0x42, 0x0f, 0]) },
    { programAddress: COMPUTE_BUDGET, data: Uint8Array.from([3, ...u64(lamports)]) },
  ];
}

const PYUSD = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo' as Address;
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' as Address;

/**
 * What Jupiter adds now and then when its route passes through PayPal's
 * dollar (seen on 25 Dec 2026): the wallet pays to open itself an account for it.
 */
export async function opensThirdAccount(wallet: Address): Promise<Instruction> {
  const account = await associatedTokenAddress(wallet, PYUSD, TOKEN_2022);
  return {
    programAddress: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL' as Address,
    accounts: [
      { address: wallet, role: AccountRole.WRITABLE_SIGNER },
      { address: account, role: AccountRole.WRITABLE },
      { address: wallet, role: AccountRole.READONLY },
      { address: PYUSD, role: AccountRole.READONLY },
      { address: '11111111111111111111111111111111' as Address, role: AccountRole.READONLY },
      { address: TOKEN_2022, role: AccountRole.READONLY },
    ],
    data: Uint8Array.from([1]),
  };
}

export async function walletAccounts(wallet: Address, from: TokenSymbol, to: TokenSymbol) {
  const [source, destination] = await Promise.all([
    associatedTokenAddress(wallet, mintOf(from)),
    associatedTokenAddress(wallet, mintOf(to)),
  ]);
  return { source, destination };
}

async function routeInstruction(shape: SwapShape): Promise<Instruction> {
  const from = shape.from ?? 'USDC';
  const to = shape.to ?? 'USDT';
  const own = await walletAccounts(shape.wallet, from, to);
  const input = TOKENS[from].mint as Address;
  const output = TOKENS[to].mint as Address;
  const [sourceMint, destinationMint] =
    shape.swapMints === true ? [output, input] : [input, output];
  const accounts = [
    { address: shape.wallet, role: AccountRole.READONLY_SIGNER },
    { address: own.source, role: AccountRole.WRITABLE },
    { address: shape.destination ?? own.destination, role: AccountRole.WRITABLE },
    { address: sourceMint, role: AccountRole.READONLY },
    { address: destinationMint, role: AccountRole.READONLY },
    { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
    { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
    { address: JUPITER, role: AccountRole.READONLY },
    { address: EVENT_AUTHORITY, role: AccountRole.READONLY },
    { address: JUPITER, role: AccountRole.READONLY },
    { address: bytesAddress(110), role: AccountRole.WRITABLE },
  ];
  return { programAddress: JUPITER, accounts, data: routeData(shape) };
}

/** The unsigned order transaction, base64, version 0 unless the shape says legacy. */
export async function swapWire(shape: SwapShape): Promise<string> {
  const payer = shape.payer === 'jupiter' ? GAS_SPONSOR : shape.wallet;
  const instructions = [...(shape.extra ?? []), await routeInstruction(shape)];
  const message = pipe(
    createTransactionMessage({ version: shape.version ?? 0 }),
    (draft) => setTransactionMessageFeePayer(payer, draft),
    (draft) =>
      setTransactionMessageLifetimeUsingBlockhash(
        {
          blockhash: shape.blockhash ?? (bytesAddress(9) as string as Blockhash),
          lastValidBlockHeight: 0n,
        },
        draft,
      ),
    (draft) => appendTransactionMessageInstructions(instructions, draft),
  );
  return getBase64EncodedWireTransaction(compileTransaction(message));
}

export interface ScenarioShape {
  readonly wallet: Address;
  readonly payer?: 'wallet' | 'jupiter';
  /** What the simulation shows arriving: the minimum unless a test says otherwise. */
  readonly arrives?: bigint;
  readonly walletSol?: bigint;
  readonly heldUsdc?: bigint;
}

/** The chain before and after the USDC-to-USDT swap, as the simulation reports it. */
export async function swapScenario(shape: ScenarioShape): Promise<Scenario> {
  const own = await walletAccounts(shape.wallet, 'USDC', 'USDT');
  const sol = shape.walletSol ?? ONE_SOL;
  const fee = shape.payer === 'jupiter' ? 0n : BASE_FEE;
  const held = shape.heldUsdc ?? HELD_USDC;
  return {
    before: new Map([
      [shape.wallet, walletAccount(sol)],
      [own.source, tokenAccount('USDC', shape.wallet, held)],
      [own.destination, tokenAccount('USDT', shape.wallet, HELD_USDT)],
      [GAS_SPONSOR, walletAccount(ONE_SOL)],
    ]),
    after: new Map([
      [shape.wallet, walletAccount(sol - fee)],
      // A wallet short of the input never gets as far as a simulation; its after-state stays put.
      [own.source, tokenAccount('USDC', shape.wallet, held >= AMOUNT ? held - AMOUNT : held)],
      [own.destination, tokenAccount('USDT', shape.wallet, HELD_USDT + (shape.arrives ?? QUOTED))],
      [GAS_SPONSOR, walletAccount(ONE_SOL - (shape.payer === 'jupiter' ? BASE_FEE * 2n : 0n))],
    ]),
  };
}
