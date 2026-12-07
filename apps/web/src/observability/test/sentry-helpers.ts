import { vi } from 'vitest';
import type { ReportBudget } from '../server/report-budget';

/** A DSN in Sentry's shape. Not a real project: tests never reach the network. */
export const TEST_DSN =
  'https://0123456789abcdef0123456789abcdef@o123456.ingest.us.sentry.io/4507000000000001';

export const TEST_ENV = { SENTRY_DSN: TEST_DSN, VERCEL_ENV: 'production' };

/** A budget that never refuses, so a test sees only what it is about. */
export const UNLIMITED: ReportBudget = {
  client: () => ({ ok: true }),
  forward: () => ({ ok: true }),
};

/** A budget whose sender side refuses, saying to wait `seconds`. */
export function clientRefuses(seconds: number): ReportBudget {
  return {
    client: () => ({ ok: false, retryAfterSeconds: seconds }),
    forward: () => ({ ok: true }),
  };
}

export interface SentCall {
  readonly url: string;
  readonly init: RequestInit;
  /** The body as text. */
  readonly body: Promise<string>;
}

/** A stand-in for fetch that records each call and answers with `respond`. */
export function fakeFetch(respond: () => Response = () => new Response(null, { status: 200 })) {
  const calls: SentCall[] = [];
  // The code under test passes a URL string and a string or Blob body.
  const fetch = vi.fn((url: string, init: RequestInit = {}) => {
    const { body } = init;
    calls.push({
      url,
      init,
      body:
        body instanceof Blob ? body.text() : Promise.resolve(typeof body === 'string' ? body : ''),
    });
    return Promise.resolve(respond());
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}
