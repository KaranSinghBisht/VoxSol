/**
 * The same rehearsal for what the home page reads: a public wallet's
 * portfolio, priced in rupees, and its activity, through the app's own
 * handlers over Helius, Jupiter and the exchange rates.
 */
import { address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { createChainCaches } from '@/features/activity/server/chain-reads';
import { FIRST_PAGE } from '@/features/activity/server/cursor';
import { liveActivityChain } from '@/features/activity/server/live-deps';
import {
  loadActivity,
  loadLedgerAlone,
  type ActivityStore,
} from '@/features/activity/server/load-activity';
import { INSTANCE_LIMITER, limitedChain } from '@/features/activity/server/rpc-limiter';
import { handlePortfolioRequest } from '@/features/portfolio/server/portfolio-handler';
import { say, serverWords, WALLET } from './support';

/** Public wallets of three exchanges, with other people's transfers of every kind into them. */
const WALLETS = [
  WALLET,
  address('FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5'),
  address('5VCwKtCXgCJ6kit5FybXjvriW3xELsFDhYrPSqtJNmcD'),
];
/** Sign-in is the only stand-in: any token is somebody's. */
const SIGNED_IN = { ok: true, userId: 'did:privy:rehearsal', sessionId: 'rehearsal' } as const;
/** The wallet has no ledger here, since nobody used VoxSol with it. */
const NO_LEDGER: ActivityStore = {
  ledgerPage: () => Promise.resolve([]),
  ledgerSignaturesAmong: () => Promise.resolve([]),
  submittedSwaps: () => Promise.resolve([]),
  sendRecipients: () => Promise.resolve([]),
};

const server = serverWords();

/** An answer, and how long it took to come. */
async function timed<T>(work: Promise<T>): Promise<{ readonly answer: T; readonly ms: number }> {
  const start = performance.now();
  const answer = await work;
  return { answer, ms: Math.round(performance.now() - start) };
}

describe('the home page’s reads', () => {
  it.each(WALLETS)('the portfolio of %s', async (wallet) => {
    const url = 'https://voxsol.app/api/portfolio?currency=INR';
    const asked = handlePortfolioRequest(
      new Request(url, { headers: { authorization: 'Bearer a.b.c' } }),
      {
        env: { ...process.env, NEXT_PUBLIC_PRIVY_APP_ID: 'cmx5lad1k011p0gl5c9nqdy0i' },
        verifierFor: () => () => Promise.resolve(SIGNED_IN),
        // The rehearsal reads a public wallet. Production takes it from the user record.
        walletOf: () => Promise.resolve({ ok: true, address: wallet }),
        log: server.log,
      },
    );
    const { answer: response, ms } = await timed(asked);
    say(`  the portfolio in ${String(ms)} ms`);
    const body = (await response.json()) as {
      total: unknown;
      pricesUnavailable?: boolean;
      allowance?: unknown;
    };
    say(`  ${wallet}: ${JSON.stringify(body).slice(0, 220)} ${server.taken()}`);
    expect(response.status).toBe(200);
    expect(body.pricesUnavailable).toBeFalsy();
    // Looked for and not there, rather than "unavailable": the server's scan works.
    expect(body.allowance).toEqual({ state: 'none' });
  });

  it.each(WALLETS)('the activity of %s', async (wallet) => {
    const signal = AbortSignal.timeout(20_000);
    const chain = limitedChain(
      liveActivityChain(process.env, signal, server.log),
      INSTANCE_LIMITER,
      signal,
    );
    const deps = { store: NO_LEDGER, chain, caches: createChainCaches(), log: server.log };
    // Both at once, as the browser asks.
    const [page, look] = await Promise.all([
      timed(loadActivity(wallet, FIRST_PAGE, deps)),
      timed(loadLedgerAlone(wallet, deps)),
    ]);
    say(`  first look ${String(look.ms)} ms, whole page ${String(page.ms)} ms`);
    const counts = `${String(page.answer.entries.length)} entries, chain ${page.answer.chain}`;
    const skipped = `${String(page.answer.otherTokensSkipped)} of other tokens, ${String(page.answer.unreadableSkipped)} unreadable`;
    say(`  ${wallet}: ${counts}, skipped ${skipped} ${server.taken()}`);
    expect(page.answer.chain).not.toBe('unavailable');
    expect(page.answer.unreadableSkipped).toBe(0);
  });
});
