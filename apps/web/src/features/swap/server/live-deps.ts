import 'server-only';
import {
  createJupiterClient,
  createRateLimiter,
  JupiterError,
  systemClock,
  type RateLimiter,
} from '@voxsol/solana/jupiter';
import type { EnvSource } from '@/features/auth/public-env';
import { createSwapServerChain } from '@/features/chain/server/swap-server-chain';
import { ServerRpcError } from '@/features/chain/server/server-rpc';
import { reportConfigProblem } from '@/features/portfolio/server/config-report';
import { readPortfolioKeys } from '@/features/portfolio/server/env';
import type { ServerLog } from '@/observability/server-log';
import type { SwapChain, SwapJupiter } from './deps';

/**
 * One limiter per server instance for Jupiter's Swap API (1 request a
 * second on the free plan), shared by every swap route call in it. The
 * portfolio's Price V3 calls don't go through it yet (README, follow-ups).
 */
let sharedLimiter: RateLimiter | null = null;

function limiter(): RateLimiter {
  sharedLimiter ??= createRateLimiter({ clock: systemClock });
  return sharedLimiter;
}

/** The same limiter the swap routes use, so a second client cannot double the rate. */
export function sharedJupiterLimiter(): RateLimiter {
  return limiter();
}

const fail = () => Promise.reject(new ServerRpcError('unreachable', 'none'));

function unusableChain(): SwapChain {
  return {
    observation: { getAccounts: fail, simulate: fail },
    loadLookupTables: fail,
    latestBlockhash: fail,
    blockHeight: fail,
    finalizedPoint: fail,
    sendTransaction: fail,
    signatureStatus: fail,
    archivedTransaction: fail,
    walletSignatures: fail,
    finalizedTransaction: fail,
  };
}

/** The server's RPC for swaps: Helius with HELIUS_API_KEY in a header; without one, every call fails. */
export function liveSwapChain(env: EnvSource, signal: AbortSignal, log: ServerLog): SwapChain {
  const keys = readPortfolioKeys(env);
  if (!keys.ok) {
    reportConfigProblem(log, 'swap.helius_key_unusable', { helius: keys.helius });
    return unusableChain();
  }
  return createSwapServerChain({ apiKey: keys.keys.helius, signal });
}

/**
 * Jupiter's Swap API with JUPITER_API_KEY in its header (never the URL).
 * Without a usable key every order fails as `unauthorized`, which the swap
 * routes answer as `quote_unavailable`.
 */
export function liveJupiter(env: EnvSource, log: ServerLog): SwapJupiter {
  const keys = readPortfolioKeys(env);
  const key = keys.ok ? keys.keys.jupiter : null;
  if (key === null) {
    reportConfigProblem(log, 'swap.jupiter_key_unusable', { jupiter: keys.jupiter });
    const refused = () => Promise.reject(new JupiterError('unauthorized', { detail: 'no key' }));
    return { order: refused, execute: refused };
  }
  return createJupiterClient({
    transport: fetch,
    apiKey: key,
    clock: systemClock,
    limiter: limiter(),
  });
}
