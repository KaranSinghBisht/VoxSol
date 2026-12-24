import type { Address } from '@solana/kit';
import { describeBalanceDiff, type ContactCounterparty } from '@voxsol/spoken-preview';
import { describe, expect, it } from 'vitest';
import { toBalanceDiff, type ValueOf } from '../src/verify/index';
import {
  ONE_SOL,
  SOL_MINT,
  TOKEN_ACCOUNT_RENT as RENT,
  USDC_MINT,
  USDT_MINT,
  tokenAccount,
  usdcPrice,
  walletAccount,
} from './helpers/accounts';
import { observeScenario, type AccountChange } from './helpers/scenario';
import { addressOf } from './helpers/transactions';

const WALLET = addressOf(1);
const FRIEND = addressOf(2);
const SPONSOR = addressOf(71);
const WALLET_USDC = addressOf(41);
const WALLET_USDT = addressOf(42);
const FRIEND_USDC = addressOf(43);
const FEE = 5_000n;

/** A public example address, not anyone's wallet: the contact's own. */
const MUMMY: ContactCounterparty = {
  kind: 'contact',
  name: 'Mummy',
  address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
};

/** Rupee values: SOL at ₹7,000, the stablecoins at ₹90. */
const valueOf: ValueOf = (mint: Address, baseUnits: bigint) => usdcPrice(mint, baseUnits);

async function observed(changes: readonly AccountChange[], feePayer?: Address) {
  const result = await observeScenario({
    wallet: WALLET,
    changes,
    ...(feePayer ? { feePayer } : {}),
  });
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}

describe('toBalanceDiff', () => {
  it('states a USDC send apart from the deposit that opens the contact’s account', async () => {
    const change = await observed([
      {
        address: WALLET,
        before: walletAccount(ONE_SOL),
        after: walletAccount(ONE_SOL - RENT - FEE),
      },
      {
        address: WALLET_USDC,
        before: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 5_000_000n }),
        after: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 3_500_000n }),
      },
      {
        address: FRIEND_USDC,
        before: null,
        after: tokenAccount({ mint: USDC_MINT, owner: FRIEND, amount: 1_500_000n }),
      },
    ]);
    const diff = toBalanceDiff(change, { kind: 'send', contact: MUMMY }, valueOf);
    expect(diff.movements).toEqual([
      {
        mint: USDC_MINT,
        baseUnits: 1_500_000n,
        value: { amount: 135, currency: 'INR' },
        direction: 'out',
        counterparty: MUMMY,
      },
    ]);
    expect(diff.accountDeposit?.lamports).toBe(RENT);
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      "You send 1.5 USDC (about ₹135) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (about ₹0.04). Opening Mummy's USDC account costs 0.00148844 SOL (about ₹10), which stays in Mummy's account.",
    );
  });

  it('states a swap’s output as the approved minimum when more arrives', async () => {
    const change = await observed([
      {
        address: WALLET,
        before: walletAccount(ONE_SOL),
        after: walletAccount(ONE_SOL - 500_000_000n - RENT - FEE),
      },
      {
        address: WALLET_USDC,
        before: null,
        after: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 41_200_000n }),
      },
    ]);
    const context = {
      kind: 'swap' as const,
      venue: 'Jupiter',
      output: { mint: USDC_MINT, minimum: 41_000_000n },
    };
    const text = describeBalanceDiff(toBalanceDiff(change, context, valueOf), 'en', 'text');
    expect(text).toBe(
      'You swap 0.5 SOL (about ₹3,500) on Jupiter and receive at least 41 USDC (about ₹3,690). Network fee: 0.000005 SOL (about ₹0.04). Opening your USDC account costs 0.00148844 SOL (about ₹10), which stays in that account.',
    );
  });

  it('states the deposit of a swap between two stablecoins, in which no SOL is swapped', async () => {
    const change = await observed([
      {
        address: WALLET,
        before: walletAccount(ONE_SOL),
        after: walletAccount(ONE_SOL - RENT - FEE),
      },
      {
        address: WALLET_USDC,
        before: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 50_000_000n }),
        after: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 0n }),
      },
      {
        address: WALLET_USDT,
        before: null,
        after: tokenAccount({ mint: USDT_MINT, owner: WALLET, amount: 49_950_000n }),
      },
    ]);
    const context = {
      kind: 'swap' as const,
      venue: 'Jupiter',
      output: { mint: USDT_MINT, minimum: 49_900_000n },
    };
    const diff = toBalanceDiff(change, context, valueOf);
    expect(diff.accountDeposit).toMatchObject({ lamports: RENT, holder: 'you', mint: USDT_MINT });
    expect(diff.movements.map((each) => [each.mint, each.direction, each.baseUnits])).toEqual([
      [USDC_MINT, 'out', 50_000_000n],
      [USDT_MINT, 'in', 49_900_000n],
    ]);
  });

  it('states a swap’s routing fee', async () => {
    const change = await observed([
      {
        address: WALLET,
        before: walletAccount(ONE_SOL),
        after: walletAccount(ONE_SOL - 500_000_000n - FEE),
      },
    ]);
    const context = {
      kind: 'swap' as const,
      venue: 'Jupiter',
      output: { mint: USDC_MINT, minimum: 41_000_000n },
    };
    const routingFee = { mint: USDC_MINT, baseUnits: 41_000n, value: null };
    expect(toBalanceDiff(change, { ...context, routingFee }, valueOf).routingFee).toEqual(
      routingFee,
    );
    expect(toBalanceDiff(change, context, valueOf)).not.toHaveProperty('routingFee');
  });

  it('says no network fee and no deposit when a gasless sponsor pays both', async () => {
    const change = await observed(
      [
        {
          address: WALLET_USDC,
          before: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 50_000_000n }),
          after: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 0n }),
        },
        {
          address: WALLET_USDT,
          before: null,
          after: tokenAccount({ mint: USDT_MINT, owner: WALLET, amount: 49_950_000n }),
        },
      ],
      SPONSOR,
    );
    const context = {
      kind: 'swap' as const,
      venue: 'Jupiter',
      output: { mint: USDT_MINT, minimum: 49_900_000n },
    };
    const diff = toBalanceDiff(change, context, valueOf);
    expect(diff.accountDeposit).toBeUndefined();
    expect(diff.networkFee.lamports).toBe(0n);
    expect(diff.movements.map((each) => [each.mint, each.direction])).toEqual([
      [USDC_MINT, 'out'],
      [USDT_MINT, 'in'],
    ]);
    expect(describeBalanceDiff(diff, 'en', 'text')).toContain('No network fee');
  });

  it('calls nothing a deposit when lamports go into an account that already existed', async () => {
    const before = tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 0n });
    const change = await observed([
      {
        address: WALLET,
        before: walletAccount(ONE_SOL),
        after: walletAccount(ONE_SOL - 500_000_000n - 7n - FEE),
      },
      {
        address: WALLET_USDC,
        before,
        after: {
          ...tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 41_200_000n }),
          lamports: before.lamports + 7n,
        },
      },
    ]);
    const context = {
      kind: 'swap' as const,
      venue: 'Jupiter',
      output: { mint: USDC_MINT, minimum: 41_000_000n },
    };
    expect(change.deposits.intoOwnAccounts).toBe(7n);
    expect(toBalanceDiff(change, context, valueOf).accountDeposit).toBeUndefined();
  });

  it('never states native and wrapped SOL twice', async () => {
    const change = await observed([
      { address: WALLET, before: walletAccount(ONE_SOL), after: walletAccount(ONE_SOL - FEE) },
      {
        address: addressOf(40),
        before: tokenAccount({ mint: SOL_MINT, owner: WALLET, amount: 300n }),
        after: tokenAccount({ mint: SOL_MINT, owner: WALLET, amount: 0n }),
      },
      { address: FRIEND, before: null, after: walletAccount(300n + RENT) },
    ]);
    const diff = toBalanceDiff(change, { kind: 'send', contact: MUMMY }, valueOf);
    expect(diff.movements.filter((each) => each.mint === SOL_MINT)).toHaveLength(1);
  });
});
