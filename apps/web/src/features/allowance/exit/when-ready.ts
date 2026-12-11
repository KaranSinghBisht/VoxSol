import type { PortfolioSnapshot } from '@/features/portfolio/loaded-holdings';

/**
 * Whether the exit may scan. The portfolio card publishes `pending` while it
 * loads, then `ready`, or `pending` again when the load failed. A parent
 * effect subscribes after that first publish, so the next event is the
 * settle. A snapshot that is already ready can scan at once. Signed out, the
 * caller does not subscribe and does not render the exit.
 */
export function scanOnPortfolio(
  snapshot: PortfolioSnapshot,
  event: PortfolioSnapshot | null,
): boolean {
  if (snapshot.status === 'ready') return true;
  return event !== null;
}
