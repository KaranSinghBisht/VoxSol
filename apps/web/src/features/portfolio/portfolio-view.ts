import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { CurrencyCode } from './currencies';
import type { Holdings } from './holdings';

/** Why a request brought no holdings: a fault, or too many requests (a 429). */
export type PortfolioProblem = 'error' | 'slow-down';

/**
 * - loading: no holdings yet for this address and currency
 * - failed: the last request got no usable answer; 'retrying' while it is asked again
 * - signed-out: the server refused the session
 * - ready: holdings to show; `problem` says why the latest refresh failed,
 *   when it did, while the holdings from before stay on screen
 * - refreshing: holdings to show while newer ones are on the way
 */
export type PortfolioView =
  | { readonly state: 'loading' | 'signed-out' }
  | { readonly state: 'failed' | 'retrying'; readonly problem: PortfolioProblem }
  | {
      readonly state: 'ready' | 'refreshing';
      readonly holdings: Holdings;
      /** When these balances were read from the chain, in milliseconds since the epoch. */
      readonly updatedAt: number;
      readonly problem: PortfolioProblem | null;
    };

/** One answer from GET /api/portfolio. */
export interface PortfolioAnswer {
  /** The address and currency asked about, from requestKey. */
  readonly key: string;
  readonly attempt: number;
  readonly outcome: ApiOutcome<Holdings>;
  /** When its balances were read from the chain, in milliseconds since the epoch. */
  readonly at: number;
}

interface GoodAnswer {
  readonly key: string;
  readonly holdings: Holdings;
  readonly updatedAt: number;
}

/** The latest answer, and the latest one that brought holdings. */
export interface PortfolioMemory {
  readonly latest: PortfolioAnswer | null;
  readonly lastGood: GoodAnswer | null;
}

export const NO_ANSWERS: PortfolioMemory = { latest: null, lastGood: null };

/** What a request asks about: one address in one currency. */
export function requestKey(address: string, currency: CurrencyCode): string {
  return `${address} ${currency}`;
}

/** The memory after one more answer. A failure keeps the last holdings. */
export function recordAnswer(memory: PortfolioMemory, answer: PortfolioAnswer): PortfolioMemory {
  const { key, outcome, at } = answer;
  const lastGood =
    outcome.kind === 'ok' ? { key, holdings: outcome.value, updatedAt: at } : memory.lastGood;
  return { latest: answer, lastGood };
}

/** The answer to the request now on screen, or null while it runs. */
export function currentOutcome(
  memory: PortfolioMemory,
  key: string,
  attempt: number,
): ApiOutcome<Holdings> | null {
  const { latest } = memory;
  return latest?.key === key && latest.attempt === attempt ? latest.outcome : null;
}

/**
 * What the portfolio shows for `key` on `attempt`. Holdings already shown
 * for this address and currency stay on screen while a refresh runs and
 * after one fails, with their own "Updated" time and the failure beside
 * them, so a failed refresh never takes away a readable balance.
 */
export function portfolioView(
  memory: PortfolioMemory,
  key: string,
  attempt: number,
): PortfolioView {
  const settled = currentOutcome(memory, key, attempt);
  if (settled?.kind === 'signed-out') return { state: 'signed-out' };

  const good = memory.lastGood?.key === key ? memory.lastGood : null;
  if (good !== null) {
    return {
      state: settled === null ? 'refreshing' : 'ready',
      holdings: good.holdings,
      updatedAt: good.updatedAt,
      problem: settled?.kind === 'unavailable' ? problemOf(settled) : null,
    };
  }

  const latest = memory.latest?.key === key ? memory.latest.outcome : null;
  if (latest?.kind !== 'unavailable') return { state: 'loading' };
  // An answer for an earlier attempt means a newer request is under way.
  return { state: settled === null ? 'retrying' : 'failed', problem: problemOf(latest) };
}

function problemOf(outcome: { readonly rateLimited: boolean }): PortfolioProblem {
  return outcome.rateLimited ? 'slow-down' : 'error';
}
