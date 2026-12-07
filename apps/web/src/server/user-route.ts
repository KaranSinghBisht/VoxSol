import 'server-only';
import { upsertUser, type Db, type User } from '@voxsol/db';
import type { z } from 'zod';
import type { EnvSource } from '@/features/auth/public-env';
import type { AccessTokenVerifier } from '@/features/auth/server/access-token';
import { authenticateRequest } from '@/features/auth/server/request-auth';
import { onboardingStateOf } from '@/features/onboarding/server/onboarding-state';
import { reportConfigProblem } from '@/features/portfolio/server/config-report';
import { readDeadline } from '@/observability/server/read-body';
import { reportServerError } from '@/observability/server/report-server-error';
import { logServerError, logServerInfo, type ServerLog } from '@/observability/server-log';
import { appLogAudit, type AuditFact, type AuditSink } from './audit-trail';
import { getDb, type DbAccess } from './db';
import { notConfiguredResponse } from './db-response';
import {
  errorResponse,
  jsonResponse,
  KIT_ERRORS,
  rateLimitedResponse,
  type KitError,
  type RouteAnswer,
} from './route-answers';
import { isJsonContentType, readJsonInput } from './route-body';
import { INSTANCE_BUDGETS, type RouteBudgets } from './route-budget';
import { failureOf, type DbErrorMap, type ReportError } from './route-failure';
import { isSameSiteRequest } from './route-origin';

/** What every user route takes: `process.env` in the route file, stand-ins in tests. */
export interface RouteDeps {
  readonly env: EnvSource;
  /** Builds the token verifier for an app ID. Defaults to Privy's published keys. */
  readonly verifierFor?: (appId: string) => AccessTokenVerifier;
  /** Faults: unreachable keys, a database error, a bug. Defaults to the server's error log. */
  readonly log?: ServerLog;
  /** Refusals after sign-in, so the owner can see why a save failed. Defaults to the info log. */
  readonly logInfo?: ServerLog;
  /** Defaults to getDb (server/db.ts). */
  readonly database?: (env: EnvSource) => DbAccess;
  /** Defaults to this instance's in-memory budgets (route-budget.ts). */
  readonly budgets?: RouteBudgets;
  /** The server's clock, in milliseconds. */
  readonly now?: () => number;
  readonly audit?: AuditSink;
  readonly report?: ReportError;
  /** When reading the body gives up; defaults to 10 seconds from the call. */
  readonly bodyDeadline?: () => AbortSignal;
}

/** What a handler is a function of: the stored user, the parsed input and its dependencies. */
export interface UserCall<Input> {
  /** The user's row, from the verified access token only (created on first sight). */
  readonly user: User;
  readonly input: Input;
  readonly db: Db;
  readonly now: () => number;
  /** Records one fact in this user's audit trail (audit-trail.ts). */
  readonly audit: (fact: AuditFact) => void;
  /** The error log, for faults the handler handles itself. */
  readonly log: ServerLog;
}

interface RouteSpecBase<Input, Code extends string> {
  /** A fixed name for log lines, such as `contacts.change`. */
  readonly name: string;
  /** The route file as Next.js names it in error reports, such as /api/contacts/changes/route. */
  readonly routePath: string;
  /** The contract's fixed error codes and statuses: every code `handle` may answer with. */
  readonly errors: Readonly<Record<Code, number>>;
  /** `required`: answer onboarding_required (403) until the stored user has completed first use. */
  readonly onboarding: 'required' | 'not_required';
  /** DbError codes `handle` may throw that the contract names, such as a conflict to reload on. */
  readonly dbErrors?: DbErrorMap<Code>;
  readonly handle: (call: UserCall<Input>) => Promise<RouteAnswer<Code>>;
}

/** A GET route: no body, the read budget. */
export type ReadRouteSpec<Code extends string> = RouteSpecBase<undefined, Code>;

/** A state-changing route: same origin, a JSON body checked with `input`, the write budget. */
export interface WriteRouteSpec<Input, Code extends string> extends RouteSpecBase<Input, Code> {
  readonly input: z.ZodType<Input>;
}

export type UserRoute = (request: Request, deps: RouteDeps) => Promise<Response>;

/**
 * A read route. Checks, in order: the access token (401, or 503 when
 * Privy's keys are unreachable), the read budget (429), then the steps of
 * `serveUser`.
 */
export function readRoute<Code extends string>(spec: ReadRouteSpec<Code>): UserRoute {
  return async (request, deps) => {
    const auth = await authenticateRequest(request, { ...deps, log: deps.log ?? logServerError });
    if (!auth.ok) return auth.response;
    const limited = await spend(deps, 'read', auth.userId);
    if (limited !== null) return limited;
    return serveUser(spec, auth.userId, undefined, deps);
  };
}

/**
 * A state-changing route. Checks, in order: the access token (401 or 503),
 * the Origin header (403 forbidden_origin), the content type (400), the
 * write budget (429), the body: at most 4 KiB, JSON, and `spec.input`
 * (400 invalid_request), then the steps of `serveUser`. Nothing is read
 * from the body before the token is checked, so a request without a valid
 * token learns nothing but 401.
 */
export function writeRoute<Input, Code extends string>(
  spec: WriteRouteSpec<Input, Code>,
): UserRoute {
  return async (request, deps) => {
    const auth = await authenticateRequest(request, { ...deps, log: deps.log ?? logServerError });
    if (!auth.ok) return auth.response;
    if (!isSameSiteRequest(request, deps.env)) return kitRefused(spec, deps, 'forbidden_origin');
    if (!isJsonContentType(request)) return kitRefused(spec, deps, 'invalid_request');
    const limited = await spend(deps, 'write', auth.userId);
    if (limited !== null) return limited;
    const deadline = (deps.bodyDeadline ?? readDeadline)();
    const input = await readJsonInput(request, spec.input, deadline);
    if (!input.ok) return kitRefused(spec, deps, 'invalid_request');
    return serveUser(spec, auth.userId, input.value, deps);
  };
}

async function spend(
  deps: RouteDeps,
  kind: keyof RouteBudgets,
  userId: string,
): Promise<Response | null> {
  const decision = await (deps.budgets ?? INSTANCE_BUDGETS)[kind](userId);
  return decision.ok ? null : rateLimitedResponse(decision.retryAfterSeconds);
}

/**
 * The steps after the request itself is accepted: the database (503
 * not_configured until one is set up), the user's row (upsertUser, with the
 * Privy ID from the verified token), first use when the route needs it (403
 * onboarding_required), then the handler. Whatever is thrown is mapped by
 * route-failure.ts.
 */
async function serveUser<Input, Code extends string>(
  spec: RouteSpecBase<Input, Code>,
  privyUserId: string,
  input: Input,
  deps: RouteDeps,
): Promise<Response> {
  const log = deps.log ?? logServerError;
  const access = (deps.database ?? getDb)(deps.env);
  if (!access.ok) {
    reportConfigProblem(log, 'api.not_configured', { reason: access.reason });
    return notConfiguredResponse();
  }
  try {
    const user = await upsertUser(access.db, privyUserId);
    if (spec.onboarding === 'required' && onboardingStateOf(user) !== 'done') {
      return kitRefused(spec, deps, 'onboarding_required');
    }
    return answerWith(spec, deps, await spec.handle(callFor(user, input, access.db, deps)));
  } catch (error) {
    const context = {
      route: spec.name,
      routePath: spec.routePath,
      log,
      report: deps.report ?? reportServerError,
    };
    const failure = await failureOf(error, spec.dbErrors ?? {}, context);
    if (failure.kind === 'kit') return kitRefused(spec, deps, failure.error);
    return routeRefused(spec, deps, failure.error);
  }
}

function callFor<Input>(user: User, input: Input, db: Db, deps: RouteDeps): UserCall<Input> {
  const audit = deps.audit ?? appLogAudit;
  return {
    user,
    input,
    db,
    now: deps.now ?? Date.now,
    log: deps.log ?? logServerError,
    audit: (fact: AuditFact) => {
      audit(user.id, fact);
    },
  };
}

/** The route's name and error table: all a refusal needs. */
interface RouteTable<Code extends string> {
  readonly name: string;
  readonly errors: Readonly<Record<Code, number>>;
}

function answerWith<Code extends string>(
  spec: RouteTable<Code>,
  deps: RouteDeps,
  answer: RouteAnswer<Code>,
): Response {
  if (answer.ok) return jsonResponse(answer.body, answer.status);
  return routeRefused(spec, deps, answer.error);
}

function routeRefused<Code extends string>(
  spec: RouteTable<Code>,
  deps: RouteDeps,
  error: Code,
): Response {
  (deps.logInfo ?? logServerInfo)('api.refused', { route: spec.name, error });
  return errorResponse(error, spec.errors[error]);
}

function kitRefused(spec: { readonly name: string }, deps: RouteDeps, error: KitError): Response {
  (deps.logInfo ?? logServerInfo)('api.refused', { route: spec.name, error });
  return errorResponse(error, KIT_ERRORS[error]);
}
