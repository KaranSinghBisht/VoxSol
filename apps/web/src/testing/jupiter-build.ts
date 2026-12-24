import {
  getBase58Encoder,
  getBase64Decoder,
  isSignerRole,
  isWritableRole,
  type Address,
  type Instruction,
} from '@solana/kit';
import { poolFor, setLookupTable, type Pool } from '@voxsol/allowance/testing';
import { tokenForMint } from '@voxsol/intents/tokens';
import type { LiteNode } from '@/features/allowance/test/lite-node';
import { priorityFee } from '@/features/swap/test/swap-fixtures';
import { less, mintOf, opening, quoteOf, routed, type Asked, type Terms } from './jupiter-order';

/** Where Jupiter keeps the pool's accounts, so that a route names them in a byte each. */
const TABLE = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' as Address;
/** Jupiter's own, when nobody says how far a price may move. */
const DEFAULT_SLIPPAGE_BPS = 50;
const ORDER_LIFE = 150n;

/** A swap whose instructions VoxSol asks for, to run them inside an allowance's limits. */
export interface BuildAsked extends Asked {
  readonly slippageBps: number;
  /** The exchanges it wants left out, by name. */
  readonly without: readonly string[];
}

/** An exchange a route can go through. */
export interface Exchange {
  readonly name: string;
  /** Changes what its route does, as one that steals or fails would. */
  readonly forge?: (swap: Instruction) => readonly Instruction[] | Promise<readonly Instruction[]>;
}

/** What a /build asks for. VoxSol keeps SOL wrapped and asks for a route that fits: no fee, no tip, no other payer. */
export function buildAskedBy(url: string): BuildAsked {
  const asked = Object.fromEntries(new URL(url).searchParams);
  const { inputMint = '', outputMint = '', amount = '', taker, ...options } = asked;
  const { slippageBps, maxAccounts, wrapAndUnwrapSol, excludeDexes = '', ...more } = options;
  const [from, to] = [tokenForMint(inputMint), tokenForMint(outputMint)];
  const known = maxAccounts === '34' && wrapAndUnwrapSol === 'false';
  if (from === null || to === null || !known || Object.keys(more).length > 0) {
    throw new Error(`Jupiter was asked for something else: ${url}`);
  }
  return {
    wallet: taker as Address,
    from,
    to,
    amount: BigInt(amount),
    slippageBps: slippageBps === undefined ? DEFAULT_SLIPPAGE_BPS : Number(slippageBps),
    without: excludeDexes.split(','),
  };
}

const asJson = ({ programAddress, accounts = [], data }: Instruction) => ({
  programId: programAddress,
  accounts: accounts.map(({ address, role }) => ({
    pubkey: address,
    isWritable: isWritableRole(role),
    isSigner: isSignerRole(role),
  })),
  data: getBase64Decoder().decode(data ?? new Uint8Array()),
});

/**
 * GET /build, as the live API answers it (read 24 Dec 2026): the route's
 * instructions rather than a transaction, and the table its accounts are in.
 * Null when no exchange is left to go through.
 */
export async function buildJson(
  node: LiteNode,
  pool: Pool,
  asked: BuildAsked,
  { below }: Pick<Terms, 'below'>,
  exchanges: readonly Exchange[],
) {
  const exchange = exchanges.find(({ name }) => !asked.without.includes(name));
  if (exchange === undefined) return null;
  const { slippageBps } = asked;
  const quoted = quoteOf(asked, below, 0);
  const sure = less(quoted, slippageBps);
  const honest = await routed(asked, pool, { quoted, feeBps: 0, slippageBps });
  const [swap = honest, ...other] = (await exchange.forge?.(honest)) ?? [honest];
  const shared = poolFor(pool, mintOf(asked.from), mintOf(asked.to));
  return {
    inputMint: mintOf(asked.from),
    outputMint: mintOf(asked.to),
    inAmount: asked.amount.toString(),
    outAmount: quoted.toString(),
    // Jupiter rounds this up where its own program rounds down (found 11 Dec 2026).
    otherAmountThreshold: (sure * 10_000n < quoted * BigInt(10_000 - slippageBps)
      ? sure + 1n
      : sure
    ).toString(),
    swapMode: 'ExactIn',
    slippageBps,
    routePlan: [{ swapInfo: { label: exchange.name } }],
    computeBudgetInstructions: priorityFee(20_000n).map(asJson),
    setupInstructions: [asJson(await opening(asked, asked.to))],
    swapInstruction: asJson(swap),
    cleanupInstruction: null,
    otherInstructions: other.map(asJson),
    addressesByLookupTableAddress: setLookupTable(node.svm, TABLE, shared),
    blockhashWithMetadata: {
      blockhash: [...getBase58Encoder().encode(node.svm.latestBlockhash())],
      lastValidBlockHeight: Number(node.svm.getClock().slot + ORDER_LIFE),
    },
  };
}
