import { afterAll, beforeAll, expect, it } from 'vitest';
import type { PricedSnapshot } from '../server/deps';
import { testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { callsOf, planBody, routeWorld } from './route-world';

/** Prices with fractions, as they really come (see swap/test/real-prices.test.ts). */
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

it('plans a send at prices with fractions, and replays the same answer to a retry', async () => {
  const world = await routeWorld(database, privy);
  world.prices = REAL;
  const calls = callsOf(world);
  const key = crypto.randomUUID();
  const [status, body] = await calls.plan(planBody(world), key);
  expect(status, JSON.stringify(body)).toBe(201);
  expect(await calls.plan(planBody(world), key)).toEqual([201, body]);
});
