import type { BrowserChain } from '@/features/chain/browser-chain';
import { readSolUsd } from '@/features/chain/sol-usd-oracle';
import type { Holdings } from '@/features/portfolio/holdings';
import { portfolioFromHoldings, quoteFromHoldings } from './quote';
import type { SolFeed } from '../sizing';

export interface Feed {
  readonly quote: number;
  readonly sol: SolFeed;
}

/** The rupee quote the portfolio already shows, Pyth's SOL price, and the portfolio's own. */
export async function readFeed(chain: BrowserChain, holdings: Holdings): Promise<Feed | null> {
  const quote = quoteFromHoldings(holdings);
  const portfolio = portfolioFromHoldings(holdings);
  if (quote === null || portfolio === null) return null;
  const read = await chain.readOracle(chain.simulationSlot());
  if (!read.ok) return null;
  const priced = readSolUsd(read.value);
  if (!priced.ok) return null;
  return {
    quote,
    sol: { price: priced.price.price, conf: priced.price.conf, portfolio },
  };
}
