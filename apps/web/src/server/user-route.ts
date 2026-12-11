import 'server-only';
import type { z } from 'zod';
import type { EnvSource } from '@/features/auth/public-env';
import type { AccessTokenVerifier } from '@/features/auth/server/access-token';
import { authenticateRequest } from '@/features/auth/server/request-auth';
import { reportConfigProblem } from '@/features/portfolio/server/config-report';
import { readDeadline } from '@/observability/server/read-body';
import { logServerError, type ServerLog } from '@/observability/server-log';
import { getDb, type DbAccess } from './db';
import { notConfiguredResponse } from './db-response';
import { rateLimitedResponse } from './route-answers';
import {
  hasNoBody,
  isJsonContentType,
  MAX_BODY_BYTES,
  readJsonInput,
  readQuery,
} from './route-body';
import { INSTANCE_BUDGETS, type RouteBudgets } from './route-budget';
import { kitRefused, refusalResponse, serveUser, type CallSpec, type Parsed } from './route-call';
import type { DbErrorMap, ReportError } from './route-failure';
import { idempotencyLookup } from './route-idempotency';
import { originCheck } from './route-origin';
import type { ScreenAddresses, ScreeningRule } from './route-screening';

export type { HandlerAnswer, UserCall } from './route-call';

/** What every user route takes: `process.env` in the route file, stand-ins in tests. */
export interface RouteDeps {
  readonly env: EnvSource;
  /** Builds the token verifier for an app ID. Defaults to Privy's published keys. */
  readonly verifierFor?: (appId: string) => AccessTokenVerifier;
  /** Faults: unreachable keys, a database error, a bug. Defaults to the server's error log. */
  readonly log?: ServerLog;
  /** Refusals after sign-in and audit lines. Defaults to the info log. */
  readonly logInfo?: ServerLog;
  /** Defaults to getDb (server/db.ts). */
  readonly database?: (env: EnvSource) => DbAccess;
  /** Defaults to this instance's in-memory budgets (route-budget.ts). */
  readonly budgets?: RouteBudgets;
  /** The server's clock, in milliseconds. */
  readonly now?: () => number;
  /** Defaults to the stored sanctions list (route-screening.ts). */
  readonly screen?: ScreenAddresses;
  readonly report?: ReportError;
  /** When reading the body gives up; defaults to 10 seconds from the call. */
  readonly bodyDeadline?: () => AbortSignal;
}

/** What Next.js passes a route handler as its second argument. */
export interface RouteContext {
  readonly params?: Promise<unknown>;
}

export type UserRoute = (
  request: Request,
  deps: RouteDeps,
  context?: RouteContext,
) => Promise<Response>;

interface RouteSpecBase<Input, Params, Code extends string> {
  /** A fixed name for log lines and idempotency keys, such as `contacts.change`. */
  readonly name: string;
  /** The route file as Next.js names it in error reports, such as /api/contacts/changes/route. */
  readonly routePath: string;
  /** The contract's fixed error codes and statuses (it includes KIT_ERRORS). */
  readonly errors: Readonly<Record<Code, number>>;
  /** `required`: answer onboarding_required (403) until the stored user has completed first use. */
  readonly onboarding: 'required' | 'not_required';
  /** DbError codes `handle` may throw that the contract names, such as a conflict to reload on. */
  readonly dbErrors?: DbErrorMap<NoInfer<Code>>;
  /** The path's dynamic segments, checked like the body: 400 invalid_request otherwise. */
  readonly params?: z.ZodType<Params>;
  /** How long `call.signal` waits before aborting upstream calls; 10 seconds by default. */
  readonly timeoutMs?: number;
  readonly handle: CallSpec<Input, Params, NoInfer<Code>>['handle'];
}

/** A GET route: the read budget, and the query string checked by `query` when given. */
export interface ReadRouteSpec<Query, Params, Code extends string> extends RouteSpecBase<
  Query,
  Params,
  Code
> {
  readonly query?: z.ZodType<Query>;
}

/** A state-changing route: same origin, the write budget, and these three decisions. */
export interface WriteRouteSpec<Input, Params, Code extends string> extends RouteSpecBase<
  Input,
  Params,
  Code
> {
  /** The JSON body's schema, or `none` for a write that takes no body. */
  readonly input: z.ZodType<Input> | 'none';
  /** The body's cap in bytes; 4 KiB by default. */
  readonly maxBodyBytes?: number;
  /** How screened addresses are judged (route-screening.ts). */
  readonly screening: ScreeningRule;
  /** `required`: an Idempotency-Key header, and the answer stored under it (route-idempotency.ts). */
  readonly idempotency: 'required' | 'none';
  /**
   * After the token and the budget, before the body. A contract code refuses
   * the call; null lets it continue. Only first use sets this. No other route
   * is blocked, so an existing account is not locked out of its money.
   * NoInfer keeps that one code from narrowing the rest of the contract.
   */
  readonly admit?: (request: Request) => NoInfer<Code> | null;
}

type Gate<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly response: Response };

/** Steps 1 and 2: the access token, then the budget, before anything else is read or logged. */
async function signedIn(
  request: Request,
  deps: RouteDeps,
  kind: keyof RouteBudgets,
): Promise<Gate<string>> {
  const auth = await authenticateRequest(request, { ...deps, log: deps.log ?? logServerError });
  if (!auth.ok) return auth;
  const decision = await (deps.budgets ?? INSTANCE_BUDGETS)[kind](auth.userId);
  if (!decision.ok) return { ok: false, response: rateLimitedResponse(decision.retryAfterSeconds) };
  return { ok: true, value: auth.userId };
}

/** The path's dynamic segments, checked by the route's schema; undefined for a route without. */
async function paramsOf<Params>(
  schema: z.ZodType<Params> | undefined,
  context: RouteContext | undefined,
): Promise<{ readonly ok: true; readonly value: Params } | { readonly ok: false }> {
  if (schema === undefined) return { ok: true, value: undefined as Params };
  const parsed = schema.safeParse(await context?.params);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
}

/** The last request step: a database (503 not_configured until one exists), then the handler stage. */
function withDatabase<Input, Params, Code extends string>(
  spec: CallSpec<Input, Params, Code>,
  parsed: Parsed<Input, Params>,
  request: Request,
  deps: RouteDeps,
): Promise<Response> {
  const access = (deps.database ?? getDb)(deps.env);
  if (!access.ok) {
    reportConfigProblem(deps.log ?? logServerError, 'api.not_configured', {
      reason: access.reason,
    });
    return Promise.resolve(notConfiguredResponse());
  }
  return serveUser(spec, parsed, { db: access.db, request }, deps);
}

/**
 * A read route. Checks, in order: the access token (401, or 503 when
 * Privy's keys are unreachable), the read budget (429), the path and query
 * (400), the database (503 not_configured), then the handler stage
 * (route-call.ts: the user's row, first use, the handler).
 */
export function readRoute<Query = undefined, Params = undefined, Code extends string = never>(
  spec: ReadRouteSpec<Query, Params, Code>,
): UserRoute {
  return async (request, deps, context) => {
    const user = await signedIn(request, deps, 'read');
    if (!user.ok) return user.response;
    const params = await paramsOf(spec.params, context);
    const query = spec.query === undefined ? null : readQuery(request.url, spec.query);
    if (!params.ok || query?.ok === false) return kitRefused(spec, deps, 'invalid_request');
    const input = (query === null ? undefined : query.value) as Query;
    const parsed = { privyUserId: user.value, input, params: params.value, idempotency: null };
    return withDatabase({ ...spec, screening: 'none' }, parsed, request, deps);
  };
}

/** Steps 3 to 6 of a write: Origin, content type, body, idempotency key. */
async function writeInput<Input, Params, Code extends string>(
  spec: WriteRouteSpec<Input, Params, Code>,
  request: Request,
  deps: RouteDeps,
): Promise<Gate<{ readonly input: Input; readonly bytes: Uint8Array }>> {
  const origin = originCheck(request, deps.env);
  if (origin !== true) {
    if (origin !== false)
      reportConfigProblem(deps.log ?? logServerError, 'api.site_origin_unusable', {
        problem: origin,
      });
    return { ok: false, response: kitRefused(spec, deps, 'forbidden_origin') };
  }
  const stop = AbortSignal.any([request.signal, (deps.bodyDeadline ?? readDeadline)()]);
  if (spec.input === 'none') {
    if (await hasNoBody(request, stop))
      return { ok: true, value: { input: undefined as Input, bytes: new Uint8Array(0) } };
    return { ok: false, response: kitRefused(spec, deps, 'invalid_request') };
  }
  if (!isJsonContentType(request))
    return { ok: false, response: kitRefused(spec, deps, 'invalid_request') };
  const maxBytes = spec.maxBodyBytes ?? MAX_BODY_BYTES;
  const body = await readJsonInput(request, spec.input, { maxBytes, stop });
  if (!body.ok) return { ok: false, response: kitRefused(spec, deps, 'invalid_request') };
  return { ok: true, value: { input: body.value, bytes: body.bytes } };
}

/**
 * A state-changing route. Checks, in order: the access token (401 or 503),
 * the write budget (429), `admit` when the route sets it, the Origin header
 * (403 forbidden_origin), the content type and the body: at most
 * `maxBodyBytes`, JSON, `spec.input` (400 invalid_request), the path (400),
 * an Idempotency-Key when required (400), the database (503 not_configured),
 * then the handler stage. Nothing is read or logged before the token and
 * the budget pass.
 */
export function writeRoute<Input = undefined, Params = undefined, Code extends string = never>(
  spec: WriteRouteSpec<Input, Params, Code>,
): UserRoute {
  return async (request, deps, context) => {
    const user = await signedIn(request, deps, 'write');
    if (!user.ok) return user.response;
    const admitted = admitCaller(spec, request, deps);
    if (admitted !== null) return admitted;
    const body = await writeInput(spec, request, deps);
    if (!body.ok) return body.response;
    const params = await paramsOf(spec.params, context);
    const idempotency =
      spec.idempotency === 'required'
        ? idempotencyLookup(request, spec.name, body.value.bytes)
        : null;
    if (!params.ok || (spec.idempotency === 'required' && idempotency === null)) {
      return kitRefused(spec, deps, 'invalid_request');
    }
    const parsed = {
      privyUserId: user.value,
      input: body.value.input,
      params: params.value,
      idempotency,
    };
    return withDatabase(spec, parsed, request, deps);
  };
}

/** The optional admit check. Null means the caller may continue. */
function admitCaller<Input, Params, Code extends string>(
  spec: WriteRouteSpec<Input, Params, Code>,
  request: Request,
  deps: RouteDeps,
): Response | null {
  const code = spec.admit?.(request) ?? null;
  if (code === null) return null;
  return refusalResponse(spec, deps, code);
}
