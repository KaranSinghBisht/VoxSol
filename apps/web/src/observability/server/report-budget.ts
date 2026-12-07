import 'server-only';
import { createHmac, randomBytes } from 'node:crypto';
import { createRequestBudget, type BudgetDecision } from '@/security/request-budget';
import { clientNetwork } from './client-network';

/**
 * The monitoring routes' two budgets. A request is charged to its sender
 * before its body is read, whatever becomes of it. Only a report accepted
 * for forwarding is charged to the instance, so junk that is refused can't
 * use up the hour for everyone else.
 */
export interface ReportBudget {
  readonly client: (request: Request) => BudgetDecision;
  /** One unit for each report about to be forwarded. */
  readonly forward: () => BudgetDecision;
}

/** Each client: 10 requests back to back, then 6 a minute. Shared by both monitoring routes. */
const PER_CLIENT = { burst: 10, perMinute: 6 };
/** Each server instance: 60 forwarded reports an hour, from everyone together. */
const PER_INSTANCE_PER_HOUR = 60;
const INSTANCE = 'instance';

/**
 * The client's network as Vercel reports it (client-network.ts).
 * x-vercel-forwarded-for is the header Vercel's docs say a proxy in front
 * can't overwrite, and Vercel sets it itself, so a client can't choose its
 * own. Elsewhere (next start, CI) there is none, and every request shares
 * one budget.
 */
function clientKey(request: Request): string {
  const address = request.headers.get('x-vercel-forwarded-for')?.split(',')[0];
  return address === undefined ? 'unknown' : clientNetwork(address);
}

/**
 * The budgets, in this instance's memory. Clients are told apart by an HMAC
 * of their network under a key made when the instance starts and never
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
  return {
    client: (request) =>
      perClient(createHmac('sha256', key).update(clientKey(request)).digest('hex')),
    forward: () => perInstance(INSTANCE),
  };
}

let shared: ReportBudget | null = null;

/** The budget both monitoring routes share in this instance. */
export function reportBudget(): ReportBudget {
  shared ??= createReportBudget();
  return shared;
}
