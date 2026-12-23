import { vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import type { ToolDeps, ToolHoldings } from '../tools/tool-kit';

/** A wallet in the right shape; no key exists for it. */
export const WALLET = '7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar';

/** Holdings as the portfolio screen gets them: SOL and USDC, priced in INR. */
export const HOLDINGS: ToolHoldings = {
  currency: 'INR',
  fxDate: '2026-12-07',
  total: 21_234.5678,
  change24hPct: 1.2,
  partial: false,
  pricesUnavailable: false,
  asOf: '2026-12-07T12:00:00.000Z',
  perUsd: 85.3,
  tokens: [
    { symbol: 'SOL', amount: '1.5', price: 14_000, value: 21_000, change24hPct: 1.3 },
    { symbol: 'USDC', amount: '2.75', price: 85.3, value: 234.5678, change24hPct: 0 },
  ],
  allowance: { state: 'none' },
};

/** The read tools' data, in memory: no database, no network. */
export function testToolDeps(overrides: Partial<ToolDeps> = {}) {
  const log = vi.fn<ServerLog>();
  const deps: ToolDeps = {
    account: vi.fn(() => Promise.resolve({ wallet: WALLET, currency: 'INR' as const })),
    contacts: vi.fn(() =>
      Promise.resolve([
        {
          id: '00000000-0000-4000-8000-0000000000c1',
          name: 'Mom',
          address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
        },
      ]),
    ),
    holdings: vi.fn(() => Promise.resolve(HOLDINGS)),
    log,
    agent: {
      appPaused: () => false,
      createSwap: vi.fn(() =>
        Promise.resolve({
          id: '00000000-0000-4000-8000-0000000000a1',
          expiresAt: '2026-12-11T12:10:00.000Z',
          contactEnding: null,
          secondsLeft: 600,
        }),
      ),
      createSend: vi.fn(() =>
        Promise.resolve({
          id: '00000000-0000-4000-8000-0000000000a2',
          expiresAt: '2026-12-11T12:10:00.000Z',
          contactEnding: 'wNYB',
          secondsLeft: 600,
        }),
      ),
      cancel: vi.fn(() => Promise.resolve('cancelled' as const)),
      pause: vi.fn(() => Promise.resolve()),
      list: vi.fn(() => Promise.resolve([])),
      activity: vi.fn(() => Promise.resolve([])),
    },
    ...overrides,
  };
  return deps;
}
