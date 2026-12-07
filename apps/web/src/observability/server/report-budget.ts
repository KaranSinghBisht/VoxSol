import 'server-only';
import { createHmac, randomBytes } from 'node:crypto';
import { createRequestBudget, type BudgetDecision } from '@/security/request-budget';

/** Charges one report to its sender and to this server instance, or says how long to wait. */
export type ReportBudget = (request: Request) => BudgetDecision;

/** Each client: 10 reports back to back, then 6 a minute. Shared by both monitoring routes. */
const PER_CLIENT = { burst: 10, perMinute: 6 };
/** Each server instance: 60 an hour, from everyone together. */
const PER_INSTANCE_PER_HOUR = 60;
const INSTANCE = 'instance';

/**
 * The client's address as Vercel sets it. x-vercel-forwarded-for is the
 * one Vercel's docs say a proxy in front can't overwrite, and Vercel sets
 * it itself, so a client can't choose its own. Elsewhere (next start, CI)
 * there is none, and every request shares one budget.
 */
function clientAddress(request: Request): string {
  return request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
}

/**
 * The budgets, in this instance's memory. Clients are told apart by an HMAC
 * of their address under a key made when the instance starts and never
 * kept: the address itself is neither stored nor logged, and the HMAC can't
 * be turned back into it by trying every address. Each instance keeps its
 * own buckets, so the limits are per instance; a shared store (Upstash) can
 * make them global once it exists.
 */
export function createReportBudget(now?: () => number): ReportBudget {
  const key = randomBytes(32);
  const clock = now === undefined ? {} : { now };
  const perClient = createRequestBudget({ ...PER_CLIENT, ...clock });
  const perInstance = createRequestBudget({
    burst: PER_INSTANCE_PER_HOUR,
    perMinute: PER_INSTANCE_PER_HOUR / 60,
    ...clock,
  });
  return (request) => {
    const client = createHmac('sha256', key).update(clientAddress(request)).digest('hex');
    const decision = perClient(client);
    return decision.ok ? perInstance(INSTANCE) : decision;
  };
}

let shared: ReportBudget | null = null;

/** The budget both monitoring routes share in this instance. */
export function reportBudget(): ReportBudget {
  shared ??= createReportBudget();
  return shared;
}
