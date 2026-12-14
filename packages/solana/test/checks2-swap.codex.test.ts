import { expect, it } from 'vitest';
import { sureMinimum } from '../src/jupiter/order-minimum';
import { checkQuotedSwap } from '../src/jupiter/pair';
import { associatedTokenAddress } from '../src/observe/index';
import { guaranteedOutput } from '../src/swap/index';
import { checkTransaction, type SwapApproval } from '../src/verify/index';
import { USDC_MINT, USDT_MINT, tokenAccount, walletAccount } from './helpers/accounts';
import { routeV2, sharedRouteV2 } from './helpers/routes';
import { scriptedRpc } from './helpers/scenario';
import { NO_TABLES, addressOf, wireOf } from './helpers/transactions';

const wallet = addressOf(11);
const args = {
  inAmount: 1_000_000n,
  quotedOutAmount: 1_000_001n,
  slippageBps: 1,
  platformFeeBps: 2,
  positiveSlippageBps: 0,
};

it('agrees across quote and route calculations when both divisions round down', () => {
  const request = {
    inputMint: USDC_MINT,
    outputMint: USDT_MINT,
    amount: args.inAmount,
    taker: wallet,
  };
  const quote = checkQuotedSwap(
    {
      ...request,
      inAmount: request.amount,
      outAmount: args.quotedOutAmount,
      otherAmountThreshold: 999_900n,
      swapMode: 'ExactIn',
    },
    request,
  );
  const minimum = sureMinimum(quote.output.minimum, 'metis', {
    mint: USDT_MINT,
    symbol: 'USDT',
    platform: { bps: '2', amount: null },
    total: { kind: 'rate_only', bps: '2' },
  });
  expect(minimum).toBe(999_700n);
  expect(guaranteedOutput(args)).toBe(minimum);
});

it.each([
  { name: 'direct', build: routeV2 },
  { name: 'shared', build: sharedRouteV2 },
])('checks a $name stablecoin swap at all four amount and fee bounds', async ({ build }) => {
  const source = await associatedTokenAddress(wallet, USDC_MINT);
  const destination = await associatedTokenAddress(wallet, USDT_MINT);
  const route = build(
    {
      source,
      destination,
      authority: wallet,
      sourceMint: USDC_MINT,
      destinationMint: USDT_MINT,
    },
    args,
  );
  const approval: SwapApproval = {
    kind: 'swap',
    wallet,
    input: { token: 'USDC', maxAmount: 1_000_000n },
    output: { token: 'USDT', minAmount: 999_700n },
    maxFeesAndTips: 5_000n,
    maxRoutingFeeBps: 2,
    maxAccountDeposit: 0n,
  };
  const rpc = scriptedRpc(
    [
      { address: wallet, before: walletAccount(10_000_000n), after: walletAccount(9_995_000n) },
      {
        address: source,
        before: tokenAccount({ mint: USDC_MINT, owner: wallet, amount: 1_000_000n }),
        after: tokenAccount({ mint: USDC_MINT, owner: wallet, amount: 0n }),
      },
      {
        address: destination,
        before: tokenAccount({ mint: USDT_MINT, owner: wallet, amount: 1n }),
        after: tokenAccount({ mint: USDT_MINT, owner: wallet, amount: 999_701n }),
      },
    ],
    { fee: 5_000n },
  );
  const checked = await checkTransaction(wireOf(wallet, [route]), approval, {
    rpc,
    loadLookupTables: NO_TABLES,
  });
  if (!checked.ok) throw new Error(checked.reason);
  const { observed } = checked.value;
  expect(observed.movements).toHaveLength(2);
  expect(observed.movements).toContainEqual({ mint: USDC_MINT, leaves: 1_000_000n, arrives: 0n });
  expect(observed.movements).toContainEqual({ mint: USDT_MINT, leaves: 0n, arrives: 999_700n });
  expect(observed.deposits.intoOwnAccounts).toBe(0n);
});
