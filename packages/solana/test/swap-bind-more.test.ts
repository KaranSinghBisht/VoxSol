import { getTransferSolInstruction } from '@solana-program/system';
import { getCreateAssociatedTokenIdempotentInstruction } from '@solana-program/token';
import { createNoopSigner, type Address, type Instruction } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { checkInstructions } from '../src/check/index';
import { decodeTransaction } from '../src/decode/index';
import { associatedTokenAddress } from '../src/derive';
import { simulationAnswer } from '../src/observe/index';
import { JUPITER_GAS_SPONSOR, JUPITER_ORDER_ENGINE, TOKEN_2022_PROGRAM } from '../src/programs';
import { verifySwapAuxiliary } from '../src/swap/bind-auxiliary';
import { swapAccountsOf, verifySwapRoute, type SwapAccounts } from '../src/swap/bind-route';
import type { SwapApproval } from '../src/verify/index';
import { SOL_MINT, USDC_MINT } from './helpers/accounts';
import { fillInstruction, routeV2 } from './helpers/routes';
import { NO_TABLES, addressOf, wireOf } from './helpers/transactions';

/**
 * Checks the signer check would otherwise hide, or the simulation would
 * catch later: each step is called directly, so each check must refuse on
 * its own.
 */
const WALLET = addressOf(1);
const MAKER = addressOf(70);
const ATTACKER = addressOf(66);
/** PayPal's dollar, a Token-2022 mint Jupiter's routes now and then pass through. */
const PYUSD_MINT = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo' as Address;

const USDC_FOR_SOL: SwapApproval = {
  kind: 'swap',
  wallet: WALLET,
  input: { token: 'USDC', maxAmount: 50_000_000n },
  output: { token: 'SOL', minAmount: 400_000_000n },
  maxFeesAndTips: 1_000_000n,
  maxAccountDeposit: 0n,
  maxRoutingFeeBps: 0,
};
const SOL_FOR_USDC: SwapApproval = {
  ...USDC_FOR_SOL,
  input: { token: 'SOL', maxAmount: 500_000_000n },
  output: { token: 'USDC', minAmount: 41_000_000n },
};

async function allowed(instructions: readonly Instruction[]) {
  const decoded = await decodeTransaction(wireOf(WALLET, instructions), NO_TABLES);
  if (!decoded.ok) throw new Error(decoded.reason);
  const result = checkInstructions(decoded.value, 'swap');
  if (!result.ok) throw new Error(result.reason);
  return result.value.instructions;
}

async function routeReason(instruction: Instruction, approval: SwapApproval) {
  const result = verifySwapRoute(
    await allowed([instruction]),
    approval,
    await swapAccountsOf(approval),
  );
  return result.ok ? 'passes' : result.reason;
}

/** The instruction with the account at `index` replaced. */
function replacing(instruction: Instruction, index: number, address: Address): Instruction {
  const accounts = instruction.accounts?.map((each, at) =>
    at === index ? { ...each, address } : each,
  );
  return { ...instruction, accounts };
}

async function fill(amounts = { input: 50_000_000n, output: 400_000_000n }) {
  const a = await swapAccountsOf(USDC_FOR_SOL);
  return fillInstruction(
    {
      taker: WALLET,
      maker: MAKER,
      takerInput: a.input,
      takerOutput: JUPITER_ORDER_ENGINE,
      inputMint: USDC_MINT,
      outputMint: SOL_MINT,
    },
    amounts,
  );
}

async function route() {
  const a = await swapAccountsOf(SOL_FOR_USDC);
  return routeV2(
    {
      authority: WALLET,
      source: a.input,
      destination: a.output,
      sourceMint: SOL_MINT,
      destinationMint: USDC_MINT,
    },
    { inAmount: 500_000_000n, quotedOutAmount: 41_000_000n, slippageBps: 0 },
  );
}

describe('verifySwapRoute: each binding refuses on its own', () => {
  it('passes the honest fill and route', async () => {
    expect(await routeReason(await fill(), USDC_FOR_SOL)).toBe('passes');
    expect(await routeReason(await route(), SOL_FOR_USDC)).toBe('passes');
  });

  it('refuses a fill taking one unit more input than approved', async () => {
    expect(
      await routeReason(await fill({ input: 50_000_001n, output: 400_000_000n }), USDC_FOR_SOL),
    ).toBe('input_too_high');
  });

  it('refuses a fill paying one unit less than the minimum', async () => {
    expect(
      await routeReason(await fill({ input: 50_000_000n, output: 399_999_999n }), USDC_FOR_SOL),
    ).toBe('output_too_low');
  });

  it.each([
    ['input', 7],
    ['output', 9],
  ])('refuses a fill naming another %s token program', async (_side, index) => {
    expect(
      await routeReason(replacing(await fill(), index, TOKEN_2022_PROGRAM), USDC_FOR_SOL),
    ).toBe('wrong_token');
  });

  it.each([
    ['source', 5],
    ['destination', 6],
  ])('refuses a route naming another %s token program', async (_side, index) => {
    expect(
      await routeReason(replacing(await route(), index, TOKEN_2022_PROGRAM), SOL_FOR_USDC),
    ).toBe('wrong_token');
  });

  it('refuses a route naming another program account', async () => {
    expect(await routeReason(replacing(await route(), 9, ATTACKER), SOL_FOR_USDC)).toBe(
      'instruction_not_allowed',
    );
  });

  it('holds the event authority, which signs only Jupiter’s log, to nothing', async () => {
    expect(await routeReason(replacing(await route(), 8, MAKER), SOL_FOR_USDC)).toBe('passes');
  });
});

describe('verifySwapAuxiliary: each shape refuses on its own', () => {
  async function auxiliaryReason(instruction: Instruction) {
    const accounts: SwapAccounts = await swapAccountsOf(SOL_FOR_USDC);
    const result = verifySwapAuxiliary(await allowed([instruction]), SOL_FOR_USDC, accounts, 0n);
    return result.ok ? 'passes' : result.reason;
  }

  it('refuses a wrapping transfer that does not come from the wallet', async () => {
    const { wrappedSol } = await swapAccountsOf(SOL_FOR_USDC);
    const theirs = getTransferSolInstruction({
      source: createNoopSigner(ATTACKER),
      destination: wrappedSol,
      amount: 1n,
    });
    const ours = getTransferSolInstruction({
      source: createNoopSigner(WALLET),
      destination: wrappedSol,
      amount: 1n,
    });
    expect(await auxiliaryReason(ours)).toBe('passes');
    expect(await auxiliaryReason(theirs)).toBe('unexpected_movement');
  });

  it('lets only the wallet or Jupiter’s gas sponsor pay for the wallet’s new account', async () => {
    const { output } = await swapAccountsOf(SOL_FOR_USDC);
    const create = (payer: Address) =>
      getCreateAssociatedTokenIdempotentInstruction({
        payer: createNoopSigner(payer),
        ata: output,
        owner: WALLET,
        mint: USDC_MINT,
      });
    expect(await auxiliaryReason(create(WALLET))).toBe('passes');
    expect(await auxiliaryReason(create(JUPITER_GAS_SPONSOR))).toBe('passes');
    expect(await auxiliaryReason(create(ATTACKER))).toBe('unexpected_movement');
  });

  it('refuses an account for a third token: as an odd route if the wallet’s own, else as money moving', async () => {
    const ata = await associatedTokenAddress(WALLET, PYUSD_MINT, TOKEN_2022_PROGRAM);
    const create = (owner: Address, payer: Address = WALLET) =>
      getCreateAssociatedTokenIdempotentInstruction({
        payer: createNoopSigner(payer),
        ata,
        owner,
        mint: PYUSD_MINT,
        tokenProgram: TOKEN_2022_PROGRAM,
      });
    expect(await auxiliaryReason(create(WALLET))).toBe('instruction_not_allowed');
    expect(await auxiliaryReason(create(ATTACKER))).toBe('unexpected_movement');
    expect(await auxiliaryReason(create(WALLET, ATTACKER))).toBe('unexpected_movement');
  });
});

describe('simulationAnswer', () => {
  it('refuses an answer that omits err, which the check then reports as unavailable', () => {
    expect(() => simulationAnswer({ value: { accounts: null } })).toThrow();
    expect(simulationAnswer({ value: { err: null, accounts: null } }).failed).toBe(false);
    expect(simulationAnswer({ value: { err: 'AccountNotFound', accounts: null } }).failed).toBe(
      true,
    );
  });
});
