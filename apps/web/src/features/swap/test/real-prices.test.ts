import { afterAll, beforeAll, expect, it } from 'vitest';
import type { PricedSnapshot } from '@/features/send/server/deps';
import { testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { swapBody, swapCallsOf, swapRouteWorld } from './swap-route-world';

/**
 * Prices as Jupiter and the rupee rate really come: with fractions. The
 * other tests price SOL at 80 and the rupee at 90, which hid that the
 * stored answer for a retry refused every fraction, so on 14 Dec 2026 the
 * first real swap was "not available".
 */
const REAL: PricedSnapshot = {
  usdPrices: { SOL: 132.27, USDC: 0.99987, USDT: 1.00031 },
  inrPerUsd: 90.1534,
  pricedAt: Date.now() - 5_000,
};

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

it('plans a swap at prices with fractions, and replays the same answer to a retry', async () => {
  const world = await swapRouteWorld(database, privy);
  world.prices = REAL;
  const calls = swapCallsOf(world);
  const key = crypto.randomUUID();
  const [status, body] = await calls.plan(swapBody(world), key);
  expect(status, JSON.stringify(body)).toBe(201);
  expect(body).toMatchObject({ valuation: { inrPerUsd: 90.1534, usdPrices: REAL.usdPrices } });
  expect(await calls.plan(swapBody(world), key)).toEqual([201, body]);
});
