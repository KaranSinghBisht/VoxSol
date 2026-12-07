import 'server-only';
import { TOKEN_SYMBOLS, TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { EnvSource } from '@/features/auth/public-env';
import { createServerChain } from '@/features/chain/server/server-chain';
import { ServerRpcError } from '@/features/chain/server/server-rpc';
import { reportConfigProblem } from '@/features/portfolio/server/config-report';
import { readPortfolioKeys } from '@/features/portfolio/server/env';
import { LIVE_SOURCES, type PortfolioSources } from '@/features/portfolio/server/sources';
import type { UsdPrices } from '@/features/portfolio/holdings';
import type { ServerLog } from '@/observability/server-log';
import type { PricedSnapshot, ServerChain } from './deps';

/**
 * Micro-lamports per compute unit for a new send's priority fee: the most
 * the builder takes (packages/solana/src/send/build.ts), so at most 10
 * lamports on a SOL send and 600 on a token send. Paid to the network, not
 * to VoxSol; it can only help a send land when the network is busy.
 */
export const SEND_COMPUTE_UNIT_PRICE = 10_000n;

const MINTS: readonly string[] = TOKEN_SYMBOLS.map((symbol) => TOKENS[symbol].mint);

/**
 * Prices as the portfolio gets them (features/portfolio/server/sources.ts,
 * cached per instance): Jupiter's for each registry mint and Frankfurter's
 * rupees per dollar. Without a usable Jupiter key no token is priced, so
 * the cap can't be checked and a send is refused (`value_unknown`). A
 * failing source throws, which the plan counts as no prices at all.
 */
export async function livePrices(
  env: EnvSource,
  sources: PortfolioSources = LIVE_SOURCES,
  now: () => number = Date.now,
): Promise<PricedSnapshot> {
  const keys = readPortfolioKeys(env);
  const jupiter = keys.ok ? keys.keys.jupiter : null;
  const [prices, rates] = await Promise.all([
    jupiter === null ? Promise.resolve<UsdPrices>(new Map()) : sources.usdPrices(MINTS, jupiter),
    sources.usdRates(),
  ]);
  const usdPrices = Object.fromEntries(
    TOKEN_SYMBOLS.map((symbol) => [symbol, prices.get(TOKENS[symbol].mint)?.usdPrice ?? null]),
  ) as Record<TokenSymbol, number | null>;
  return { usdPrices, inrPerUsd: rates.rates.INR ?? null, pricedAt: now() };
}

/** A chain with no usable key: every call fails as unreachable, so nothing is planned or claimed. */
function unusableChain(): ServerChain {
  const fail = () => Promise.reject(new ServerRpcError('unreachable', 'none'));
  return {
    observation: { getAccounts: fail, simulate: fail },
    latestBlockhash: fail,
    blockHeight: fail,
    finalizedPoint: fail,
    sendTransaction: fail,
    signatureStatus: fail,
    archivedTransaction: fail,
  };
}

/**
 * The server's RPC for one request: Helius with HELIUS_API_KEY in a header
 * (features/chain/server). Reads stop with `signal`; a send never does.
 * Without a usable key every call fails, and the problem is logged at most
 * every 10 minutes per instance, as the portfolio does.
 */
export function liveChain(env: EnvSource, signal: AbortSignal, log: ServerLog): ServerChain {
  const keys = readPortfolioKeys(env);
  if (!keys.ok) {
    reportConfigProblem(log, 'send.helius_key_unusable', { helius: keys.helius });
    return unusableChain();
  }
  return createServerChain({ apiKey: keys.keys.helius, signal });
}
