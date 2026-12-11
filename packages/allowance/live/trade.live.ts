/**
 * The AI's trades on a fork of mainnet: a real quote from Jupiter, run by
 * Jupiter's own program against real pools, inside the trade role on the
 * real Swig program, through the checks the browser runs before the device
 * key signs. The package's other tests use a stand-in for Jupiter, so only
 * this shows that a route fits inside SignV2 at all: its size, its accounts,
 * its depth, its compute. Nothing reaches mainnet.
 */
import { isAddress, type Address } from '@solana/kit';
import { createJupiterClient, createRateLimiter, systemClock } from '@voxsol/solana/jupiter';
import { describe, expect, it } from 'vitest';

import {
  checkAllowanceOutcome,
  checkAllowanceTransaction,
  planTrade,
  SWIG_PROGRAM_ADDRESS,
  TRADE_EXCLUDED_DEXES,
  TRADE_MAX_ACCOUNTS,
  type ExpectedAllowanceTransaction,
} from '../src';
import { DOLLAR, expectRefused, SOL } from '../test/harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from '../test/harness/beta';
import { runAndObserve } from '../test/harness/observe';
import { decodePlanned, expectPlanned, sendPlanned } from '../test/harness/plan';
import { PRIORITY_FEE, type Outcome } from '../test/harness/svm';
import { ata, USDC, USDT, WSOL } from '../test/harness/tokens';
import { copyFromMainnet } from './fork';

const jupiter = createJupiterClient({
  transport: fetch,
  apiKey: process.env.JUPITER_API_KEY ?? '',
  clock: systemClock,
  limiter: createRateLimiter({ clock: systemClock }),
});

/** The beta's caps are 3 USDC, 3 USDT and 0.02 SOL a window (test/harness/beta.ts). */
const TRADES: readonly (readonly [string, Address, Address, bigint])[] = [
  ['1 USDC to SOL', USDC, WSOL, DOLLAR],
  ['3 USDC to USDT', USDC, USDT, 3n * DOLLAR],
  ['1 USDT to USDC', USDT, USDC, DOLLAR],
  ['2 USDT to SOL', USDT, WSOL, 2n * DOLLAR],
  ['0.01 SOL to USDC', WSOL, USDC, SOL / 100n],
  ['0.02 SOL to USDT', WSOL, USDT, SOL / 50n],
];

/** Quotes asked for at most: a route through a program not read yet is no good until the next. */
const QUOTES_ASKED = 12;

function addressOf(text: string): Address {
  if (!isAddress(text)) throw new Error('not an address');
  return text;
}

/** A quote, with everything its route touches copied to the fork while it is still good. */
async function quoted(beta: Beta, inMint: Address, outMint: Address, amount: bigint) {
  for (let asked = 0; asked < QUOTES_ASKED; asked += 1) {
    const build = await jupiter.build({
      inputMint: inMint,
      outputMint: outMint,
      amount,
      taker: beta.plan.accounts.wallet,
      maxAccounts: TRADE_MAX_ACCOUNTS,
      excludeDexes: TRADE_EXCLUDED_DEXES,
      wrapAndUnwrapSol: false,
    });
    const { swap } = build.instructions;
    const touched = [
      swap.programAddress,
      ...swap.accounts.map((each) => each.address),
      ...Object.keys(build.addressLookupTables),
    ];
    if (await copyFromMainnet(beta.svm, touched.map(addressOf))) return build;
  }
  throw new Error('every quote went through a program not read before');
}

type Quoted = Awaited<ReturnType<typeof quoted>>;

/** The quote as the browser would plan it, and the transaction it would check. */
async function planned(beta: Beta, build: Quoted, expected: Trade) {
  const { swap, setup, cleanup, other } = build.instructions;
  const tables = Object.fromEntries(
    Object.entries(build.addressLookupTables).map(([at, held]) => [at, held.map(addressOf)]),
  );
  const copied = (each: typeof swap) => ({
    programAddress: addressOf(each.programAddress),
    accounts: each.accounts.map((one) => ({ ...one, address: addressOf(one.address) })),
    data: each.data,
  });
  const plan = expectPlanned(
    await planTrade({
      config: expected.config,
      device: expected.device,
      roleId: expected.roleId,
      quote: {
        inputMint: expected.inputMint,
        outputMint: expected.outputMint,
        inAmount: expected.maxInAmount,
        minOutAmount: expected.minOutAmount,
      },
      instructions: {
        swap: copied(swap),
        setup: setup.map(copied),
        cleanup: cleanup === null ? null : copied(cleanup),
        other: other.map(copied),
      },
      addressLookupTables: tables,
      computeBudget: COMPUTE,
    }),
  );
  return { plan, decoded: await decodePlanned(beta.svm, plan, tables) };
}

type Trade = Extract<ExpectedAllowanceTransaction, { kind: 'trade' }>;

function tradeOf(beta: Beta, build: Quoted, inMint: Address, outMint: Address): Trade {
  return {
    kind: 'trade',
    config: beta.plan.accounts.config,
    device: beta.device.address,
    roleId: 1,
    maxPriorityFeeLamports: PRIORITY_FEE,
    inputMint: inMint,
    outputMint: outMint,
    maxInAmount: build.input.amount,
    minOutAmount: build.output.minimum,
  };
}

/** The market or Swig turned the transaction down, so there is nothing to observe. */
class TurnedDown extends Error {
  readonly outcome: Outcome;

  constructor(outcome: Outcome) {
    super('turned down');
    this.outcome = outcome;
  }
}

async function tradedOnce(inMint: Address, outMint: Address, amount: bigint) {
  const beta = await setUpBeta();
  const build = await quoted(beta, inMint, outMint, amount);
  const expected = tradeOf(beta, build, inMint, outMint);
  const { plan, decoded } = await planned(beta, build, expected);
  const checked = await checkAllowanceTransaction(decoded, expected);
  const wallet = beta.plan.accounts.wallet;
  const send = async () => {
    const outcome = await sendPlanned(beta.svm, plan, beta.device);
    if (!outcome.ok) throw new TurnedDown(outcome);
    return outcome;
  };
  const tokenAccounts = await Promise.all([USDC, USDT, WSOL].map((mint) => ata(wallet, mint)));
  try {
    const run = await runAndObserve({ svm: beta.svm, send, decoded, wallet, tokenAccounts });
    return { build, expected, checked, ...run };
  } catch (error) {
    if (!(error instanceof TurnedDown)) throw error;
    return { build, expected, checked, outcome: error.outcome, observed: null };
  }
}

/** One trade, on a new quote if an exchange turns the first two down: prices move, and that is not the test. */
async function traded(inMint: Address, outMint: Address, amount: bigint) {
  for (let tried = 1; ; tried += 1) {
    const trade = await tradedOnce(inMint, outMint, amount);
    const { outcome } = trade;
    if (outcome.ok || outcome.program === SWIG_PROGRAM_ADDRESS || tried === 3) return trade;
  }
}

describe('a trade by the AI, on a fork of mainnet', () => {
  it.each(TRADES)('%s', async (name, inMint, outMint, amount) => {
    const { build, expected, checked, outcome, observed } = await traded(inMint, outMint, amount);
    const units = outcome.ok ? `${String(outcome.computeUnits)} units` : outcome.logs.join('\n');
    const size = `${String(outcome.size)} bytes, ${String(outcome.accounts)} accounts`;
    process.stdout.write(`  ${name} over ${build.venues.join(', ')}: ${size}, ${units}\n`);
    expect(checked).toMatchObject({ ok: true });
    expect(outcome.ok).toBe(true);
    if (observed === null) throw new Error('nothing observed');
    expect(await checkAllowanceOutcome(observed, expected)).toMatchObject({ ok: true });
  });

  it('is refused by Swig itself when it would spend more than the window allows', async () => {
    const { outcome } = await traded(USDC, USDT, 3n * DOLLAR + 1n);
    expectRefused(outcome, { builtin: 'InsufficientFunds' });
  });
});
