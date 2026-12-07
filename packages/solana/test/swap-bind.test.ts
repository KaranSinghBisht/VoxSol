import type { Instruction } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { checkInstructions } from '../src/check/index';
import { decodeTransaction } from '../src/decode/index';
import { associatedTokenAddress } from '../src/observe/index';
import { JUPITER_ORDER_ENGINE, SYSTEM_PROGRAM } from '../src/programs';
import { swapAccountsOf, verifySwapRoute } from '../src/swap/bind-route';
import type { SwapApproval } from '../src/verify/index';
import { SOL_MINT, USDC_MINT } from './helpers/accounts';
import { fillInstruction, routeV2, type FillParties } from './helpers/routes';
import { NO_TABLES, addressOf, wireOf } from './helpers/transactions';

const WALLET = addressOf(1);
const MAKER = addressOf(70);
const ATTACKER = addressOf(66);

/** USDC for SOL through a fill: the wallet gives up to 50 USDC for at least 0.4 SOL. */
const APPROVAL: SwapApproval = {
  kind: 'swap',
  wallet: WALLET,
  input: { token: 'USDC', maxAmount: 50_000_000n },
  output: { token: 'SOL', minAmount: 400_000_000n },
  maxFeesAndTips: 1_000_000n,
  maxAccountDeposit: 0n,
  maxRoutingFeeBps: 0,
  counterparties: [],
};

/** Binds the instruction directly, without the signer check that would refuse first. */
async function bindReason(instruction: Instruction, approval: SwapApproval = APPROVAL) {
  const decoded = await decodeTransaction(wireOf(WALLET, [instruction]), NO_TABLES);
  if (!decoded.ok) throw new Error(decoded.reason);
  const allowed = checkInstructions(decoded.value, 'swap');
  if (!allowed.ok) throw new Error(allowed.reason);
  const result = verifySwapRoute(
    allowed.value.instructions,
    approval,
    await swapAccountsOf(approval),
  );
  return result.ok ? result.value : result.reason;
}

async function fill(
  overrides: Partial<FillParties> = {},
  amounts = { input: 50_000_000n, output: 400_000_000n },
) {
  const usdc = await associatedTokenAddress(WALLET, USDC_MINT);
  return fillInstruction(
    {
      taker: WALLET,
      maker: MAKER,
      takerInput: usdc,
      takerOutput: JUPITER_ORDER_ENGINE,
      inputMint: USDC_MINT,
      outputMint: SOL_MINT,
      ...overrides,
    },
    amounts,
  );
}

describe('verifySwapRoute', () => {
  it('returns the maker a fill names, for the signer check', async () => {
    expect(await bindReason(await fill())).toEqual([MAKER]);
  });

  it('passes a fill paying SOL into the wallet’s wrapped SOL account', async () => {
    const wsol = await associatedTokenAddress(WALLET, SOL_MINT);
    expect(await bindReason(await fill({ takerOutput: wsol }))).toEqual([MAKER]);
  });

  it.each([
    ['another taker', { taker: ATTACKER }, 'unexpected_movement'],
    ['another input account', { takerInput: ATTACKER }, 'unexpected_movement'],
    [
      'no input account for a token input',
      { takerInput: JUPITER_ORDER_ENGINE },
      'unexpected_movement',
    ],
    ['another output account', { takerOutput: ATTACKER }, 'wrong_recipient'],
    ['another input mint', { inputMint: SOL_MINT }, 'wrong_token'],
    ['another output mint', { outputMint: USDC_MINT }, 'wrong_token'],
  ] as const)('refuses a fill with %s', async (_label, overrides, reason) => {
    expect(await bindReason(await fill(overrides))).toBe(reason);
  });

  it('refuses a fill whose System program slot is something else', async () => {
    const instruction = await fill();
    const accounts = instruction.accounts?.map((each, index) =>
      index === 10 ? { ...each, address: ATTACKER } : each,
    );
    expect(accounts?.[10]?.address).not.toBe(SYSTEM_PROGRAM);
    expect(await bindReason({ ...instruction, accounts })).toBe('instruction_not_allowed');
  });

  it('refuses a route whose transfer authority is not the wallet', async () => {
    const solForUsdc: SwapApproval = {
      ...APPROVAL,
      input: { token: 'SOL', maxAmount: 1_000n },
      output: { token: 'USDC', minAmount: 1n },
    };
    const accounts = await swapAccountsOf(solForUsdc);
    const route = routeV2(
      {
        authority: ATTACKER,
        source: accounts.input,
        destination: accounts.output,
        sourceMint: SOL_MINT,
        destinationMint: USDC_MINT,
      },
      { inAmount: 1_000n, quotedOutAmount: 10n, slippageBps: 0 },
    );
    expect(await bindReason(route, solForUsdc)).toBe('unexpected_movement');
  });
});
