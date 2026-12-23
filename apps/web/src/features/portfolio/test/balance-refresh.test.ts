import { describe, expect, it, vi } from 'vitest';
import type { AccessTokenVerifier } from '@/features/auth/server/access-token';
import { sendStatus } from '@/features/send/server/status';
import { submitSend } from '@/features/send/server/submit';
import { plannedAndSigned } from '@/features/send/test/planned';
import { makeWorld, type World } from '@/features/send/test/server-world';
import type { UserBalances } from '../holdings';
import { handlePortfolioRequest } from '../server/portfolio-handler';
import { createRequestBudget } from '../server/request-budget';
import { cachedSources, type PortfolioSources } from '../server/sources';
import { TOKENS } from '../tokens';

const APP_ID = 'cmx5lad1k011p0gl5c9nqdy0i';
const HELIUS_KEY = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const JUPITER_KEY = 'jup-test-key-0123456789';

/** SOL in the wallet, and no AI allowance. */
function onlyWallet(lamports: bigint): UserBalances {
  return { wallet: { lamports, tokenAccounts: [] }, allowance: null };
}

async function submitted(world: World) {
  const { plan, signed } = await plannedAndSigned(world);
  await submitSend(world.user, plan.proposalId, { transaction: signed }, world.deps);
  return plan.proposalId;
}

function portfolio(world: World, balances: PortfolioSources['balances'], now: () => number) {
  const wallet = world.user.wallet;
  if (wallet === null) throw new Error('fixture has no wallet');
  const verify = vi.fn<AccessTokenVerifier>().mockResolvedValue({
    ok: true,
    userId: 'did:privy:cmx5user00000000000000000',
    sessionId: 'session-1',
  });
  const sources = cachedSources(
    {
      balances,
      usdPrices: vi
        .fn<PortfolioSources['usdPrices']>()
        .mockResolvedValue(new Map([[TOKENS.SOL.mint, { usdPrice: 200, change24hPct: 0 }]])),
      usdRates: vi.fn<PortfolioSources['usdRates']>(),
    },
    { now },
  );
  return {
    balances,
    deps: {
      env: {
        NEXT_PUBLIC_PRIVY_APP_ID: APP_ID,
        HELIUS_API_KEY: HELIUS_KEY,
        JUPITER_API_KEY: JUPITER_KEY,
      },
      verifierFor: () => verify,
      sources,
      budget: createRequestBudget({ burst: 10, perMinute: 30 }),
      log: vi.fn(),
      walletOf: () => Promise.resolve({ ok: true as const, address: wallet }),
    },
  };
}

function read(): Request {
  return new Request('http://localhost:3000/api/portfolio?currency=USD', {
    headers: { authorization: 'Bearer eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln' },
  });
}

async function solAmount(response: Response): Promise<string> {
  const body = (await response.json()) as { tokens: { symbol: string; amount: string }[] };
  return body.tokens.find((token) => token.symbol === 'SOL')?.amount ?? '';
}

describe("balances after the user's own send", () => {
  it('skips the cache once after a finalized send, and serves it on an ordinary read', async () => {
    const world = await makeWorld();
    const id = await submitted(world);
    let now = 1_000_000;
    const balances = vi
      .fn<PortfolioSources['balances']>()
      .mockResolvedValueOnce(onlyWallet(1_000_000_000n))
      .mockResolvedValue(onlyWallet(2_000_000_000n));
    const { deps } = portfolio(world, balances, () => now);

    expect(await solAmount(await handlePortfolioRequest(read(), deps))).toBe('1');
    expect(balances).toHaveBeenCalledTimes(1);

    now += 1_000;
    expect(await solAmount(await handlePortfolioRequest(read(), deps))).toBe('1');
    expect(balances).toHaveBeenCalledTimes(1);

    world.chain.statuses = [{ state: 'finalized', slot: 4_242n, failed: false }];
    const settled = await sendStatus(world.user, id, world.deps);
    expect(settled.ok && settled.value.status).toBe('finalized');

    now += 1_000;
    expect(await solAmount(await handlePortfolioRequest(read(), deps))).toBe('2');
    expect(balances).toHaveBeenCalledTimes(2);

    now += 1_000;
    expect(await solAmount(await handlePortfolioRequest(read(), deps))).toBe('2');
    expect(balances).toHaveBeenCalledTimes(2);
  });

  it('answers 400 for a client fresh flag and does not skip the cache', async () => {
    const world = await makeWorld();
    let now = 1_000_000;
    const balances = vi
      .fn<PortfolioSources['balances']>()
      .mockResolvedValue(onlyWallet(1_000_000_000n));
    const { deps } = portfolio(world, balances, () => now);
    await handlePortfolioRequest(read(), deps);
    now += 1_000;
    const flagged = await handlePortfolioRequest(
      new Request('http://localhost:3000/api/portfolio?currency=USD&fresh=1', {
        headers: { authorization: 'Bearer eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln' },
      }),
      deps,
    );
    expect(flagged.status).toBe(400);
    expect(balances).toHaveBeenCalledTimes(1);
  });
});
