import 'server-only';
import {
  DbError,
  transaction,
  upsertUser,
  type Db,
  type IdempotencyLookup,
  type Tx,
  type User,
} from '@voxsol/db';
import { SCREENING_ERRORS, type ScreeningError } from '@/features/auth/api-errors';
import { onboardingStateOf } from '@/features/onboarding/server/onboarding-state';
import { reportServerError } from '@/observability/server/report-server-error';
import { logServerError, logServerInfo, type ServerLog } from '@/observability/server-log';
import { auditWriterFor, type AuditWriter } from './audit-trail';
import {
  clientGone,
  errorResponse,
  jsonResponse,
  KIT_ERRORS,
  type KitError,
  type RefusalFigures,
  type RouteAnswer,
} from './route-answers';
import { failureOf, type DbErrorMap, type ReportError } from './route-failure';
import { checkKey, replay, saveAnswer } from './route-idempotency';
import {
  screeningOutcome,
  screenWithStoredList,
  type Screened,
  type ScreenAddresses,
  type ScreeningRule,
} from './route-screening';
import type { RouteDeps } from './user-route';

/** A route's answer: one of its contract's codes, or a screening refusal. */
export type HandlerAnswer<Code extends string> = RouteAnswer<Code | ScreeningError>;

/** What a handler is a function of: the stored user, the parsed input, and its dependencies. */
export interface UserCall<Input, Params, Code extends string> {
  /** The user's row, from the verified access token only (created on first sight). */
  readonly user: User;
  /** The body (writes) or the query (reads), parsed by the route's schema. */
  readonly input: Input;
  /** The path parameters, parsed by the route's schema. */
  readonly params: Params;
  readonly db: Db;
  readonly now: () => number;
  /** The error log, for faults the handler handles itself. */
  readonly log: ServerLog;
  /** Aborts when the browser leaves or the route's time is up: pass it to upstream calls. */
  readonly signal: AbortSignal;
  /** Screens addresses under the route's declared rule (route-screening.ts). */
  readonly screen: (addresses: readonly string[]) => Promise<Screened>;
  /**
   * Runs `work` in one transaction. A refusal it returns rolls the
   * transaction back; a failure at BEGIN or COMMIT is 503, never 500; on an
   * idempotent route a successful answer is stored under the request's key
   * in the same transaction.
   */
  readonly transaction: (
    work: (tx: Tx) => Promise<HandlerAnswer<Code>>,
  ) => Promise<HandlerAnswer<Code>>;
  /**
   * Runs `work` in a transaction of its own that records a refusal (its
   * audit entry) and commits. It never stands for the route's answer: on
   * an idempotent route nothing is stored under the key, so a retry is
   * checked afresh. A failure at BEGIN or COMMIT is 503.
   */
  readonly recordRefusal: (work: (tx: Tx) => Promise<void>) => Promise<void>;
  /** Appends to this user's audit chain inside `tx` (audit-trail.ts). */
  readonly audit: AuditWriter;
}

/** What the kit's request stage hands to the handler stage. */
export interface CallSpec<Input, Params, Code extends string> {
  readonly name: string;
  readonly routePath: string;
  readonly errors: Readonly<Record<Code, number>>;
  readonly onboarding: 'required' | 'not_required';
  readonly dbErrors?: DbErrorMap<Code>;
  readonly screening: ScreeningRule;
  readonly timeoutMs?: number;
  readonly handle: (call: UserCall<Input, Params, Code>) => Promise<HandlerAnswer<Code>>;
}

export interface Parsed<Input, Params> {
  readonly privyUserId: string;
  readonly input: Input;
  readonly params: Params;
  /** Set on an idempotent route: the key, route and body hash. */
  readonly idempotency: IdempotencyLookup | null;
}

/** What fetch and other abortable calls throw once their signal aborts. */
function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

/** How long a handler's upstream calls may take before `signal` aborts them. */
export const DEFAULT_HANDLER_TIMEOUT_MS = 10_000;

/** Raised inside a transaction to roll back a refusal. */
class Refused<Code extends string> extends Error {
  override readonly name = 'Refused';
  constructor(readonly answer: HandlerAnswer<Code>) {
    super('refused');
  }
}

/**
 * A bug in an idempotent route: it stored a second answer, or answered
 * with something other than the one it stored, or answered ok without
 * storing. A retry would then replay the wrong thing, so the kit answers
 * internal_error and reports it instead.
 */
class IdempotencyMisuse extends Error {
  override readonly name = 'IdempotencyMisuse';
}

/** The answer an idempotent request stored under its key, once it has. */
interface StoredAnswer {
  answer: HandlerAnswer<string> | null;
}

/** The kit's error log and info log, from the deps or the server's own. */
function logsOf(deps: RouteDeps) {
  return { log: deps.log ?? logServerError, info: deps.logInfo ?? logServerInfo };
}

/** The refusal the kit sends for one of the route's codes, a screening code or its own. */
export function refusalResponse(
  spec: { readonly name: string; readonly errors: Readonly<Record<string, number>> },
  deps: RouteDeps,
  error: string,
  figures?: RefusalFigures,
): Response {
  logsOf(deps).info('api.refused', { route: spec.name, error });
  const status =
    spec.errors[error] ??
    (SCREENING_ERRORS as Readonly<Record<string, number>>)[error] ??
    (KIT_ERRORS as Readonly<Record<string, number>>)[error] ??
    500;
  return errorResponse(error, status, figures);
}

export function kitRefused(spec: { readonly name: string }, deps: RouteDeps, error: KitError) {
  return refusalResponse({ name: spec.name, errors: KIT_ERRORS }, deps, error);
}

function transactionFor<Code extends string>(
  db: Db,
  user: User,
  idempotency: IdempotencyLookup | null,
  stored: StoredAnswer,
): UserCall<unknown, unknown, Code>['transaction'] {
  return async (work) => {
    try {
      return await transaction(db, async (tx) => {
        const answer = await work(tx);
        if (!answer.ok) throw new Refused(answer);
        if (idempotency === null) return answer;
        if (stored.answer !== null) throw new IdempotencyMisuse('a second stored answer');
        await saveAnswer(tx, user.id, idempotency, answer);
        stored.answer = answer;
        return answer;
      });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      // A retry can overlap the first try and be refused because of what that
      // try has just done (the request it named is taken, say). Its answer is
      // the true one, and failed() below sends it.
      if (idempotency !== null && (await checkKey(db, user.id, idempotency)).kind === 'answered') {
        throw new DbError('idempotency_key_taken');
      }
      return error.answer;
    }
  };
}

/** On an idempotent route, the handler's answer must be exactly the one it stored. */
function checkStored<Code extends string>(
  parsed: Parsed<unknown, unknown>,
  stored: StoredAnswer,
  answer: HandlerAnswer<Code>,
): void {
  if (parsed.idempotency === null) return;
  if (stored.answer !== null && stored.answer !== answer) {
    throw new IdempotencyMisuse('answered other than it stored');
  }
  if (stored.answer === null && answer.ok) throw new IdempotencyMisuse('answered ok unstored');
}

function callFor<Input, Params, Code extends string>(
  spec: CallSpec<Input, Params, Code>,
  parsed: Parsed<Input, Params>,
  context: {
    readonly user: User;
    readonly db: Db;
    readonly signal: AbortSignal;
    readonly stored: StoredAnswer;
  },
  deps: RouteDeps,
): UserCall<Input, Params, Code> {
  const screen: ScreenAddresses = deps.screen ?? screenWithStoredList;
  const { user, db, signal } = context;
  return {
    user,
    db,
    signal,
    input: parsed.input,
    params: parsed.params,
    now: deps.now ?? Date.now,
    log: logsOf(deps).log,
    screen: async (addresses) => screeningOutcome(spec.screening, await screen(addresses)),
    transaction: transactionFor<Code>(db, user, parsed.idempotency, context.stored),
    recordRefusal: (work) => transaction(db, work),
    audit: auditWriterFor(user.id, logsOf(deps).info),
  };
}

function answerWith<Code extends string>(
  spec: { readonly name: string; readonly errors: Readonly<Record<string, number>> },
  deps: RouteDeps,
  answer: HandlerAnswer<Code>,
): Response {
  if (answer.ok) return jsonResponse(answer.body, answer.status);
  return refusalResponse(spec, deps, answer.error, answer.figures);
}

/** On an idempotent route: the answer to send without running the handler, or null to run it. */
async function earlierAnswer(
  spec: { readonly name: string },
  deps: RouteDeps,
  db: Db,
  user: User,
  lookup: IdempotencyLookup | null,
): Promise<Response | null> {
  if (lookup === null) return null;
  const check = await checkKey(db, user.id, lookup);
  if (check.kind === 'answered') return replay(check.answer);
  return check.kind === 'mismatch' ? kitRefused(spec, deps, 'idempotency_key_reused') : null;
}

/**
 * The steps after the request itself is accepted: the user's row
 * (upsertUser, with the Privy ID from the verified token), first use when
 * the route needs it (403 onboarding_required), an earlier answer under the
 * idempotency key, then the handler. Whatever is thrown is mapped below.
 */
export async function serveUser<Input, Params, Code extends string>(
  spec: CallSpec<Input, Params, Code>,
  parsed: Parsed<Input, Params>,
  context: { readonly db: Db; readonly request: Request },
  deps: RouteDeps,
): Promise<Response> {
  const timeout = AbortSignal.timeout(spec.timeoutMs ?? DEFAULT_HANDLER_TIMEOUT_MS);
  const signal = AbortSignal.any([context.request.signal, timeout]);
  try {
    const user = await upsertUser(context.db, parsed.privyUserId);
    if (spec.onboarding === 'required' && onboardingStateOf(user) !== 'done') {
      return kitRefused(spec, deps, 'onboarding_required');
    }
    const earlier = await earlierAnswer(spec, deps, context.db, user, parsed.idempotency);
    if (earlier !== null) return earlier;
    const stored: StoredAnswer = { answer: null };
    const call = callFor(spec, parsed, { user, db: context.db, signal, stored }, deps);
    // The clock started above, and the steps before this line take time. A
    // handler that only listens for "abort" would wait for ever on a signal
    // that has already fired, so an expired or abandoned call never starts.
    signal.throwIfAborted();
    const answer = await spec.handle(call);
    checkStored(parsed, stored, answer);
    return answerWith(spec, deps, answer);
  } catch (error) {
    return failed(spec, parsed, { ...context, timeout }, deps, error);
  }
}

async function failed<Input, Params, Code extends string>(
  spec: CallSpec<Input, Params, Code>,
  parsed: Parsed<Input, Params>,
  context: { readonly db: Db; readonly request: Request; readonly timeout: AbortSignal },
  deps: RouteDeps,
  error: unknown,
): Promise<Response> {
  const { log } = logsOf(deps);
  if (isAbort(error) && context.request.signal.aborted) return clientGone();
  if (isAbort(error) && context.timeout.aborted) {
    log('api.timed_out', { route: spec.name });
    return kitRefused(spec, deps, 'unavailable');
  }
  if (error instanceof DbError && error.code === 'idempotency_key_taken' && parsed.idempotency) {
    // Another request with this key committed first: send its answer.
    const user = await upsertUser(context.db, parsed.privyUserId).catch(() => null);
    const again = user && (await earlierAnswer(spec, deps, context.db, user, parsed.idempotency));
    if (again) return again;
  }
  const report: ReportError = deps.report ?? reportServerError;
  const context_ = { route: spec.name, routePath: spec.routePath, log, report };
  const failure = await failureOf(error, spec.dbErrors ?? {}, context_);
  if (failure.kind === 'kit') return kitRefused(spec, deps, failure.error);
  return refusalResponse(spec, deps, failure.error);
}
