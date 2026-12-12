import { getBase64Decoder, type Address } from '@solana/kit';
import {
  checkAllowanceOutcome,
  checkAllowanceTransaction,
  findAllowanceTokenAccount,
  findSwigWalletAddress,
  type ExpectedAllowanceTransaction,
  type PlannedTransaction,
} from '@voxsol/allowance';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { ComputeBudget } from '@voxsol/solana/check';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import type { ObservedChange, RawAccount } from '@voxsol/solana/observe';
import type { SolUsdPrice } from '@/features/chain/sol-usd-oracle';
import { checkRate } from '@/features/swap/rate-bound';
import { ALLOWANCE_TOKENS } from '../constants';
import { FRESH_PERMIT_MS, gateCode, type AllowanceOperation, type GateCode } from './constants';
import { compileExit, type CompiledExit } from './finalize';
import { issuePermit, type AllowancePermit } from './permit';
import { payeeStill } from './spend-payee';
import type { SpendChain, SpendLoaded, SpendRefusal, SpendResult } from './spend-types';
import type { SpendShown } from './summary';
import { watchSpend } from './spend-watch';

interface ReadyTransaction {
  readonly compiled: CompiledExit;
  readonly wire: string;
  readonly budget: ComputeBudget;
  readonly decoded: DecodedTransaction;
}

async function allowanceTokens(wallet: Address): Promise<Address[]> {
  const accounts: Address[] = [];
  for (const token of ALLOWANCE_TOKENS) {
    accounts.push(await findAllowanceTokenAccount(wallet, token.mint));
  }
  return accounts;
}

/** Compiled bytes, then the transaction check. A bad route never reaches simulation. */
async function readyTransaction(
  planned: PlannedTransaction,
  chain: SpendChain,
  expected: ExpectedAllowanceTransaction,
): Promise<{ readonly ok: true; readonly value: ReadyTransaction } | SpendRefusal> {
  const compiled = await compileExit(planned, chain);
  if (!compiled.ok) return compiled;
  const checked = await checkAllowanceTransaction(compiled.value.decoded, expected);
  if (!checked.ok) return { ok: false, code: gateCode(checked.reason) };
  const wire = getBase64Decoder().decode(compiled.value.bytes);
  return {
    ok: true,
    value: {
      compiled: compiled.value,
      wire,
      budget: checked.value.computeBudget,
      decoded: compiled.value.decoded,
    },
  };
}

async function outcomeCode(
  observed: ObservedChange,
  expected: ExpectedAllowanceTransaction,
): Promise<GateCode | null> {
  const outcome = await checkAllowanceOutcome(observed, expected);
  return outcome.ok ? null : gateCode(outcome.reason);
}

function symbolOf(mint: Address): TokenSymbol | null {
  return ALLOWANCE_TOKENS.find((token) => token.mint === mint)?.symbol ?? null;
}

/** A throw from the oracle reader is no price. The message is not kept. */
async function readPrice(chain: SpendChain, slot: bigint): Promise<SolUsdPrice | null> {
  try {
    return await chain.readOracle(slot);
  } catch {
    return null;
  }
}

/**
 * The route's own floor, judged at a fee of 0. The allowance takes no
 * Jupiter fee, so none of a gap can be explained as one.
 */
async function rateCode(
  chain: SpendChain,
  expected: ExpectedAllowanceTransaction,
  slot: bigint,
): Promise<GateCode | null> {
  if (expected.kind !== 'trade') return null;
  const from = symbolOf(expected.inputMint);
  const to = symbolOf(expected.outputMint);
  if (from === null || to === null) return 'token_not_covered';
  const sol = await readPrice(chain, slot);
  const reading = checkRate(
    { from, to, amount: expected.maxInAmount, minimum: expected.minOutAmount, feeBps: 0 },
    sol,
  );
  if (reading.verdict === 'oracle_needed') return 'oracle_needed';
  if (reading.verdict !== 'within') return 'rate_bound';
  return null;
}

function minted(input: {
  readonly loaded: SpendLoaded;
  readonly now: () => number;
  readonly operation: Extract<AllowanceOperation, 'pay' | 'trade'>;
  readonly ready: ReadyTransaction;
  readonly observed: ObservedChange;
  readonly shown: SpendShown;
  readonly slot: bigint;
}): AllowancePermit {
  const { loaded, ready, observed } = input;
  return issuePermit({
    summary: {
      operation: input.operation,
      config: loaded.config,
      signer: loaded.device,
      observed,
      feeLamports: observed.fee.base + observed.fee.priority,
      leftBehind: [],
      stuck: [],
      staleAtMs: input.now() + FRESH_PERMIT_MS,
      removedRoleIds: [],
      remainingRoleIds: [],
      rentTo: loaded.session,
      continues: false,
      spend: input.shown,
    },
    wire: ready.compiled.bytes,
    messageBytes: ready.compiled.messageBytes,
    operation: input.operation,
    signer: loaded.device,
    config: loaded.config,
    now: input.now,
    mintedAtMs: input.now(),
    lastValidBlockHeight: ready.compiled.lastValidBlockHeight,
    chainSlot: input.slot,
  });
}

export interface PayeeWatch {
  readonly before: RawAccount;
  readonly at: Address;
  readonly contact: Address;
  readonly mint: Address;
}

function payeeAfter(
  payee: PayeeWatch | undefined,
  after: ReadonlyMap<Address, RawAccount | null>,
): GateCode | null {
  if (payee === undefined) return null;
  return payeeStill(payee.before, after.get(payee.at) ?? null, payee.contact, payee.mint);
}

/** Simulate, compare the payee, the outcome, and for a swap the rate. A permit exists only after all of these. */
export async function finishSpend(input: {
  readonly chain: SpendChain;
  readonly loaded: SpendLoaded;
  readonly now: () => number;
  readonly operation: Extract<AllowanceOperation, 'pay' | 'trade'>;
  readonly planned: PlannedTransaction;
  readonly expected: ExpectedAllowanceTransaction;
  readonly shown: SpendShown;
  readonly payee?: PayeeWatch;
}): Promise<SpendResult> {
  const ready = await readyTransaction(input.planned, input.chain, input.expected);
  if (!ready.ok) return ready;
  const wallet = await findSwigWalletAddress(input.loaded.config);
  const watched = await watchSpend({
    chain: input.chain,
    transaction: ready.value.decoded,
    wire: ready.value.wire,
    wallet,
    userTokenAccounts: await allowanceTokens(wallet),
    computeBudget: ready.value.budget,
  });
  if (!watched.ok) return { ok: false, code: gateCode(watched.reason) };
  const changed = payeeAfter(input.payee, watched.value.after);
  if (changed !== null) return { ok: false, code: changed };
  const outcome = await outcomeCode(watched.value.observed, input.expected);
  if (outcome !== null) return { ok: false, code: outcome };
  const rate = await rateCode(input.chain, input.expected, watched.value.slot);
  if (rate !== null) return { ok: false, code: rate };
  return {
    ok: true,
    permit: minted({
      loaded: input.loaded,
      now: input.now,
      operation: input.operation,
      ready: ready.value,
      observed: watched.value.observed,
      shown: input.shown,
      slot: watched.value.slot,
    }),
  };
}
