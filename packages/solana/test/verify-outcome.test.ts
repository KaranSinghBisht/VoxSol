import type { Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import {
  sendAccountsOf,
  verifySendOutcome,
  verifySwapOutcome,
  type SendApproval,
  type SwapApproval,
} from '../src/verify/index';
import {
  ONE_SOL,
  SOL_MINT,
  TOKEN_ACCOUNT_RENT as RENT,
  USDC_MINT,
  USDT_MINT,
  tokenAccount,
  walletAccount,
} from './helpers/accounts';
import { observeScenario, type AccountChange } from './helpers/scenario';
import { addressOf } from './helpers/transactions';

const WALLET = addressOf(1);
const FRIEND = addressOf(2);
const ATTACKER = addressOf(66);
const SPONSOR = addressOf(71);
const WALLET_SOL = addressOf(40);
const WALLET_USDC = addressOf(41);
const WALLET_USDT = addressOf(42);
const FEE = 5_000n;

const usdc = (owner: Address, amount: bigint, extra: object = {}) =>
  tokenAccount({ mint: USDC_MINT, owner, amount, ...extra });
const usdt = (amount: bigint) => tokenAccount({ mint: USDT_MINT, owner: WALLET, amount });
const wsol = (amount: bigint) => tokenAccount({ mint: SOL_MINT, owner: WALLET, amount });
const wallet = (after: bigint, before = ONE_SOL): AccountChange => ({
  address: WALLET,
  before: walletAccount(before),
  after: walletAccount(after),
});

async function observed(changes: readonly AccountChange[], feePayer?: Address) {
  const result = await observeScenario({
    wallet: WALLET,
    changes,
    ...(feePayer ? { feePayer } : {}),
  });
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}

describe('verifySendOutcome: what the simulation shows', () => {
  const approval: SendApproval = {
    kind: 'send',
    wallet: WALLET,
    token: 'USDC',
    amount: 1_500_000n,
    recipient: FRIEND,
    maxNetworkFee: 100_000n,
    accountDeposit: RENT,
  };

  async function reasonFor(
    changes: (accounts: { source: Address; destination: Address }) => AccountChange[],
  ) {
    const accounts = await sendAccountsOf(approval);
    if (accounts.source === null || accounts.destination === null) throw new Error('token send');
    const result = verifySendOutcome(
      await observed(changes({ source: accounts.source, destination: accounts.destination })),
      approval,
      accounts,
    );
    return result.ok ? 'passes' : result.reason;
  }

  const honest = (a: { source: Address; destination: Address }): AccountChange[] => [
    wallet(ONE_SOL - RENT - FEE),
    { address: a.source, before: usdc(WALLET, 5_000_000n), after: usdc(WALLET, 3_500_000n) },
    { address: a.destination, before: null, after: usdc(FRIEND, 1_500_000n) },
  ];

  it('passes the honest outcome', async () => {
    expect(await reasonFor(honest)).toBe('passes');
  });

  it('refuses a delegate set on the user’s account', async () => {
    expect(
      await reasonFor((a) => [
        ...honest(a).slice(0, 1),
        {
          address: a.source,
          before: usdc(WALLET, 5_000_000n),
          after: usdc(WALLET, 3_500_000n, { delegate: ATTACKER, delegatedAmount: 1n }),
        },
        ...honest(a).slice(2),
      ]),
    ).toBe('authority_changed');
  });

  it('refuses a new owner for the user’s account', async () => {
    expect(
      await reasonFor((a) => [
        ...honest(a).slice(0, 1),
        { address: a.source, before: usdc(WALLET, 5_000_000n), after: usdc(ATTACKER, 3_500_000n) },
        ...honest(a).slice(2),
      ]),
    ).toBe('authority_changed');
  });

  it('refuses wrapped SOL drained on the side of a USDC send', async () => {
    expect(
      await reasonFor((a) => [
        ...honest(a),
        { address: WALLET_SOL, before: wsol(ONE_SOL), after: wsol(0n) },
      ]),
    ).toBe('unexpected_movement');
  });

  it('refuses another of the user’s accounts closed', async () => {
    expect(
      await reasonFor((a) => [
        ...honest(a),
        { address: WALLET_USDT, before: usdt(0n), after: null },
      ]),
    ).toBe('account_closed');
  });

  it('refuses a recipient account that belongs to someone else', async () => {
    expect(
      await reasonFor((a) => [
        ...honest(a).slice(0, 2),
        { address: a.destination, before: null, after: usdc(ATTACKER, 1_500_000n) },
      ]),
    ).toBe('wrong_recipient');
  });

  it('refuses when part of the amount goes elsewhere', async () => {
    const theirs = addressOf(67);
    expect(
      await reasonFor((a) => [
        ...honest(a).slice(0, 2),
        { address: a.destination, before: null, after: usdc(FRIEND, 1_400_000n) },
        { address: theirs, before: usdc(ATTACKER, 0n), after: usdc(ATTACKER, 100_000n) },
      ]),
    ).toBe('wrong_recipient');
  });
});

describe('verifySwapOutcome', () => {
  const solToUsdc: SwapApproval = {
    kind: 'swap',
    wallet: WALLET,
    input: { token: 'SOL', maxAmount: 500_000_000n },
    output: { token: 'USDC', minAmount: 41_000_000n },
    maxFeesAndTips: 1_000_000n,
    maxAccountDeposit: RENT,
    maxRoutingFeeBps: 0,
    counterparties: [],
  };
  const usdcToUsdt: SwapApproval = {
    ...solToUsdc,
    input: { token: 'USDC', maxAmount: 50_000_000n },
    output: { token: 'USDT', minAmount: 49_900_000n },
  };
  const usdcToSol: SwapApproval = {
    ...solToUsdc,
    input: { token: 'USDC', maxAmount: 50_000_000n },
    output: { token: 'SOL', minAmount: 400_000_000n },
  };

  async function reasonFor(
    approval: SwapApproval,
    changes: readonly AccountChange[],
    feePayer?: Address,
  ) {
    const result = verifySwapOutcome(await observed(changes, feePayer), approval);
    return result.ok ? 'passes' : result.reason;
  }

  const solSwap = (spent: bigint, received: bigint, before = ONE_SOL): AccountChange[] => [
    wallet(before - spent - FEE - RENT, before),
    { address: WALLET_USDC, before: null, after: usdc(WALLET, received) },
  ];
  const usdcSwap = (
    extra: readonly AccountChange[] = [],
    walletAfter = ONE_SOL - FEE,
  ): AccountChange[] => [
    wallet(walletAfter),
    { address: WALLET_USDC, before: usdc(WALLET, 50_000_000n), after: usdc(WALLET, 0n) },
    { address: WALLET_USDT, before: usdt(0n), after: usdt(49_950_000n) },
    ...extra,
  ];

  it('passes SOL for USDC, opening the user’s USDC account', async () => {
    expect(await reasonFor(solToUsdc, solSwap(500_000_000n, 41_200_000n))).toBe('passes');
  });

  it('passes USDC for SOL, unwrapped into the wallet', async () => {
    const changes = [
      wallet(ONE_SOL + 410_000_000n - FEE),
      { address: WALLET_USDC, before: usdc(WALLET, 50_000_000n), after: usdc(WALLET, 0n) },
    ];
    expect(await reasonFor(usdcToSol, changes)).toBe('passes');
  });

  it('passes the wrapped SOL account closed as the route unwraps', async () => {
    const changes = [
      wallet(ONE_SOL + 410_000_000n + RENT - FEE),
      { address: WALLET_USDC, before: usdc(WALLET, 50_000_000n), after: usdc(WALLET, 0n) },
      { address: WALLET_SOL, before: wsol(0n), after: null },
    ];
    expect(await reasonFor(usdcToSol, changes)).toBe('passes');
  });

  it('refuses a swap that returns one unit under the minimum', async () => {
    expect(await reasonFor(solToUsdc, solSwap(500_000_000n, 40_999_999n))).toBe('output_too_low');
  });

  it('passes a tip in SOL inside the cap, and refuses one lamport more', async () => {
    const allowance = solToUsdc.maxFeesAndTips - FEE;
    expect(await reasonFor(solToUsdc, solSwap(500_000_000n + allowance, 41_000_000n))).toBe(
      'passes',
    );
    expect(await reasonFor(solToUsdc, solSwap(500_000_001n + allowance, 41_000_000n))).toBe(
      'input_too_high',
    );
  });

  it('refuses more of a token input than approved', async () => {
    const changes = usdcSwap().map((change) =>
      change.address === WALLET_USDC
        ? { ...change, before: usdc(WALLET, 60_000_000n), after: usdc(WALLET, 9_999_999n) }
        : change,
    );
    expect(await reasonFor(usdcToUsdt, changes)).toBe('input_too_high');
  });

  it('refuses a tip above the cap when SOL is not swapped', async () => {
    expect(await reasonFor(usdcToUsdt, usdcSwap([], ONE_SOL - FEE - 995_000n))).toBe('passes');
    expect(await reasonFor(usdcToUsdt, usdcSwap([], ONE_SOL - FEE - 995_001n))).toBe(
      'fee_too_high',
    );
  });

  it('refuses wrapped SOL drained on the side of a USDC swap', async () => {
    const drained = { address: WALLET_SOL, before: wsol(ONE_SOL), after: wsol(0n) };
    expect(await reasonFor(usdcToUsdt, usdcSwap([drained]))).toBe('fee_too_high');
  });

  it('refuses a token account whose delegate changes', async () => {
    const delegated = {
      address: WALLET_USDC,
      before: usdc(WALLET, 50_000_000n),
      after: usdc(WALLET, 0n, { delegate: ATTACKER, delegatedAmount: 1n }),
    };
    const changes = usdcSwap().map((change) =>
      change.address === WALLET_USDC ? delegated : change,
    );
    expect(await reasonFor(usdcToUsdt, changes)).toBe('authority_changed');
  });

  it('refuses a token account whose owner changes', async () => {
    const taken = {
      address: WALLET_USDT,
      before: usdt(0n),
      after: tokenAccount({ mint: USDT_MINT, owner: ATTACKER, amount: 49_950_000n }),
    };
    const changes = usdcSwap().map((change) => (change.address === WALLET_USDT ? taken : change));
    expect(await reasonFor(usdcToUsdt, changes)).toBe('authority_changed');
  });

  it('refuses the user’s USDC account closed', async () => {
    const changes = usdcSwap().map((change) =>
      change.address === WALLET_USDC ? { ...change, after: null } : change,
    );
    expect(await reasonFor(usdcToUsdt, changes)).toBe('account_closed');
  });

  it('refuses another token moving', async () => {
    const changes = [
      ...solSwap(500_000_000n, 41_200_000n),
      { address: WALLET_USDT, before: usdt(5n), after: usdt(0n) },
    ];
    expect(await reasonFor(solToUsdc, changes)).toBe('unexpected_movement');
  });

  it('passes a gasless sponsor paying for the user’s new account, and no more', async () => {
    const opened = (lamports: bigint): AccountChange[] => [
      { address: WALLET_USDC, before: usdc(WALLET, 50_000_000n), after: usdc(WALLET, 0n) },
      {
        address: WALLET_USDT,
        before: null,
        after: tokenAccount({ mint: USDT_MINT, owner: WALLET, amount: 49_950_000n, lamports }),
      },
    ];
    expect(await reasonFor(usdcToUsdt, opened(RENT), SPONSOR)).toBe('passes');
    const gift = [
      ...opened(RENT),
      { address: WALLET, before: walletAccount(1_000n), after: walletAccount(2_000n) },
    ];
    expect(await reasonFor(usdcToUsdt, gift, SPONSOR)).toBe('unexpected_movement');
  });

  it('refuses a swap that drains the SOL reserve', async () => {
    expect(await reasonFor(solToUsdc, solSwap(500_000_000n, 41_200_000n, 505_000_000n))).toBe(
      'sol_reserve',
    );
  });

  it('passes a gasless swap below the reserve that spends no SOL', async () => {
    const low = [
      { address: WALLET, before: walletAccount(1_000_000n), after: walletAccount(1_000_000n) },
      { address: WALLET_USDC, before: usdc(WALLET, 50_000_000n), after: usdc(WALLET, 0n) },
      { address: WALLET_USDT, before: usdt(0n), after: usdt(49_950_000n) },
    ];
    expect(await reasonFor(usdcToUsdt, low, SPONSOR)).toBe('passes');
  });

  it('refuses a deposit above the cap', async () => {
    expect(
      await reasonFor(
        { ...solToUsdc, maxAccountDeposit: RENT - 1n },
        solSwap(500_000_000n, 41_200_000n),
      ),
    ).toBe('deposit_too_high');
  });

  it('refuses a network fee above the cap', async () => {
    expect(
      await reasonFor(
        { ...solToUsdc, maxFeesAndTips: FEE - 1n },
        solSwap(500_000_000n, 41_200_000n),
      ),
    ).toBe('fee_too_high');
  });
});
