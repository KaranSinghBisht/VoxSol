/**
 * A rehearsal of swaps on mainnet, with nothing signed and nothing sent:
 * the server's own plan (Jupiter's real quote, Helius), then everything the
 * browser does before it asks for a passkey (its own Solana node, the
 * check, the oracle, the preview). Only screening and the database are
 * stand-ins. This feature's tests run on made-up orders, and all of them
 * passed while no real swap did: that is why this exists.
 */
import type { TokenSymbol } from '@voxsol/intents/tokens';
import { checkTransaction } from '@voxsol/solana/verify';
import { describe, expect, it } from 'vitest';
import { createBrowserChain } from '@/features/chain/browser-chain';
import { DEFAULT_SOLANA_RPC_URLS } from '@/features/chain/endpoints';
import { lifeBoundOn } from '@/features/send/life-bound';
import { livePrices } from '@/features/send/server/live-deps';
import { PlanResponse } from '@/features/swap/contract';
import { prepareSwap } from '@/features/swap/prepare-swap';
import { liveJupiter, liveSwapChain } from '@/features/swap/server/live-deps';
import { planSwap } from '@/features/swap/server/plan';
import { MemorySwapStore } from '@/features/swap/test/memory-swap-store';
import { clear, say, serverWords, USER, WALLET } from './support';

/** What the beta's users would swap: from a few rupees to a few thousand. */
const SWAPS: readonly (readonly [string, TokenSymbol, TokenSymbol])[] = [
  ['0.001', 'SOL', 'USDC'],
  ['0.005', 'SOL', 'USDT'],
  ['0.02', 'SOL', 'USDC'],
  ['0.2', 'SOL', 'USDC'],
  ['1', 'USDC', 'SOL'],
  ['5', 'USDC', 'SOL'],
  ['50', 'USDC', 'SOL'],
  ['2', 'USDC', 'USDT'],
  ['50', 'USDC', 'USDT'],
];

const server = serverWords();

/** The server's plan for a swap, as the browser would receive it. */
async function planned(value: string, from: TokenSymbol, to: TokenSymbol) {
  const signal = AbortSignal.timeout(60_000);
  const intent = { type: 'swap', from, to, amount: { value, unit: 'token' } } as const;
  const answer = await planSwap(
    USER,
    { intent, wallet: WALLET, language: 'en' },
    {
      store: new MemorySwapStore(Date.now),
      chain: liveSwapChain(process.env, signal, server.log),
      jupiter: liveJupiter(process.env, server.log),
      screen: clear,
      prices: () => livePrices(process.env),
      clock: Date.now,
      log: server.log,
      info: server.log,
    },
  );
  const words = server.taken();
  if (!answer.ok) throw new Error(`The server refused: ${JSON.stringify(answer.body)} ${words}`);
  return PlanResponse.parse(answer.value);
}

/** What the browser makes of it: the sentence the user would approve. */
async function prepared(value: string, from: TokenSymbol, to: TokenSymbol): Promise<string> {
  const plan = await planned(value, from, to);
  const chain = createBrowserChain([...DEFAULT_SOLANA_RPC_URLS]);
  const { usdPrices, inrPerUsd } = plan.valuation;
  const offer = {
    proposalId: plan.proposalId,
    expiresAt: Date.parse(plan.expiresAt),
    transaction: plan.transaction,
    facts: plan.facts,
    prices: { usdPrices, inrPerUsd },
    language: 'en' as const,
  };
  const choice = { from, to, amount: { value, unit: 'token' as const } };
  const outcome = await prepareSwap(choice, offer, {
    wallet: WALLET,
    check: (wire, approval) => checkTransaction(wire, approval, chain.check),
    lifeBound: lifeBoundOn(chain),
    simulationSlot: () => chain.simulationSlot(),
    readOracle: (minContextSlot) => chain.readOracle(minContextSlot),
    now: Date.now,
  });
  if (!outcome.ok) throw new Error(`The browser refused: ${JSON.stringify(outcome.refusal)}`);
  return outcome.swap.preview.text;
}

describe('a swap, up to the passkey', () => {
  it.each(SWAPS)('%s %s to %s', async (value, from, to) => {
    const text = await prepared(value, from, to);
    say(`  ${text}`);
    expect(text).toContain(`${value} ${from}`);
  });
});
