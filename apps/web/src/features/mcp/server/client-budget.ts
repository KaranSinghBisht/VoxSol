import 'server-only';
import { createHmac, randomBytes } from 'node:crypto';
import { clientNetwork } from '@/observability/server/client-network';
import {
  createRequestBudget,
  type BudgetDecision,
  type RequestBudget,
} from '@/security/request-budget';

/**
 * Each network on /oauth/*: 30 requests back to back, then 60 a minute.
 * Generous on purpose: the token and revocation calls come from
 * Anthropic's servers, whose few address ranges every Claude user shares
 * (160.79.104.0/21 and 153.61.208.0/20), and a beta of 150 users refreshing
 * every ten minutes needs about 15 a minute. It stops a loop or a flood,
 * not a person. /authorize comes from the user's own browser.
 */
export const OAUTH_CLIENT_LIMITS = { burst: 30, perMinute: 60 } as const;

/** Charges a request to its sender's network. */
export type ClientBudget = (request: Request) => BudgetDecision | Promise<BudgetDecision>;

/**
 * The sender's network as Vercel reports it. Vercel overwrites
 * X-Forwarded-For with the address it saw, so a client can't choose it,
 * and sets x-vercel-forwarded-for to the same value, which a proxy in
 * front of Vercel can't overwrite (vercel.com/docs/headers/request-headers,
 * read 8 Dec 2026; the monitoring routes key on it the same way). Off
 * Vercel (next start, CI) there is none, and every request shares one key.
 */
function clientKey(request: Request): string {
  const address = request.headers.get('x-vercel-forwarded-for')?.split(',')[0];
  return address === undefined || address.trim() === '' ? 'unknown' : clientNetwork(address);
}

/**
 * A budget per network, keyed by an HMAC under a key made when the
 * instance starts and never kept, so no address is stored or logged. The
 * buckets are this instance's own (security/request-budget.ts): fine for
 * the beta. Pass a shared budget (Upstash, keyed the same way) to make the
 * limit hold across instances; nothing else changes.
 */
export function createClientBudget(
  budget: RequestBudget = createRequestBudget(OAUTH_CLIENT_LIMITS),
): ClientBudget {
  const key = randomBytes(32);
  return (request) => budget(createHmac('sha256', key).update(clientKey(request)).digest('hex'));
}

let instanceBudget: ClientBudget | null = null;

/** The budget every /oauth/* route shares in this instance. */
export function oauthClientBudget(): ClientBudget {
  instanceBudget ??= createClientBudget();
  return instanceBudget;
}
