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
import { loadActivity, type ActivityStore } from '@/features/activity/server/load-activity';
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

describe('the home page’s reads', () => {
  it.each(WALLETS)('the portfolio of %s', async (wallet) => {
    const url = 'https://voxsol.app/api/portfolio?currency=INR';
    const response = await handlePortfolioRequest(
      new Request(url, { headers: { authorization: 'Bearer a.b.c' } }),
      {
        env: { ...process.env, NEXT_PUBLIC_PRIVY_APP_ID: 'cmx5lad1k011p0gl5c9nqdy0i' },
        verifierFor: () => () => Promise.resolve(SIGNED_IN),
        // The rehearsal reads a public wallet. Production takes it from the user record.
        walletOf: () => Promise.resolve({ ok: true, address: wallet }),
        log: server.log,
      },
    );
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
    const page = await loadActivity(wallet, FIRST_PAGE, {
      store: NO_LEDGER,
      chain,
      caches: createChainCaches(),
      log: server.log,
    });
    const counts = `${String(page.entries.length)} entries, chain ${page.chain}`;
    const skipped = `${String(page.otherTokensSkipped)} of other tokens, ${String(page.unreadableSkipped)} unreadable`;
    say(`  ${wallet}: ${counts}, skipped ${skipped} ${server.taken()}`);
    expect(page.chain).not.toBe('unavailable');
    expect(page.unreadableSkipped).toBe(0);
  });
});
