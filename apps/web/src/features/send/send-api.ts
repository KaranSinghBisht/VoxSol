import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import {
  OpenSendsResponse,
  PlanResponse,
  ReissueResponse,
  SendErrorBody,
  SendStatusResponse,
  type PlanRequest,
  type SendErrorBody as SendErrorBodyType,
} from './contract';

/**
 * What a send route came to, past the session: its answer, one of its
 * fixed refusals, or "not available": a 404 that isn't ours (no route yet:
 * the catch-all's `not_found`) or a 503 (a route without its database).
 */
export type SendAnswer<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'refused'; readonly error: SendErrorBodyType }
  | { readonly kind: 'not_available' };

export type SendCall<T> = Promise<ApiOutcome<SendAnswer<T>>>;

/** The six send routes, as the controller calls them. */
export interface SendApi {
  plan(request: PlanRequest): SendCall<PlanResponse>;
  /** GET /api/sends: the user's open sends. */
  list(): SendCall<OpenSendsResponse>;
  reissue(proposalId: string): SendCall<ReissueResponse>;
  submit(proposalId: string, transaction: string): SendCall<SendStatusResponse>;
  status(proposalId: string): SendCall<SendStatusResponse>;
  cancel(proposalId: string): SendCall<SendStatusResponse>;
}

const NOT_AVAILABLE = { kind: 'not_available' } as const;

/** A schema's parse of a 2xx body, or unavailable: an answer of the wrong shape is never used. */
function reader<T>(schema: { safeParse: (body: unknown) => { success: boolean; data?: T } }) {
  return (body: unknown): ApiOutcome<SendAnswer<T>> => {
    const parsed = schema.safeParse(body);
    return parsed.success && parsed.data !== undefined
      ? ok({ kind: 'ok', value: parsed.data })
      : unavailable();
  };
}

function readError<T>(status: number, body: unknown): ApiOutcome<SendAnswer<T>> | null {
  const parsed = SendErrorBody.safeParse(body);
  if (parsed.success) {
    return ok(
      parsed.data.error === 'unavailable' ? NOT_AVAILABLE : { kind: 'refused', error: parsed.data },
    );
  }
  return status === 404 || status === 503 ? ok(NOT_AVAILABLE) : null;
}

function path(proposalId: string, action?: string): string {
  const base = `/api/sends/${encodeURIComponent(proposalId)}`;
  return action === undefined ? base : `${base}/${action}`;
}

/** `fetch` with the plan's Idempotency-Key on the request (the route requires one). */
function withKey(deps: ApiCallDeps, key: string): typeof fetch {
  const fetchImpl = deps.fetch ?? fetch;
  return (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('Idempotency-Key', key);
    return fetchImpl(input, { ...init, headers });
  };
}

/** No answer came back at all (the network, or the deadline): the server may have stored it. */
function noAnswer(outcome: ApiOutcome<unknown>): boolean {
  return (
    outcome.kind === 'unavailable' && !outcome.rateLimited && outcome.retryAfterSeconds === null
  );
}

/**
 * POST /api/sends with a fresh Idempotency-Key, asked once more with the
 * same key when no answer came back: if the first was stored, the server
 * sends its proposal again instead of planning a second one.
 */
async function planOnce(
  deps: ApiCallDeps,
  signal: AbortSignal,
  request: PlanRequest,
  newKey: () => string,
): SendCall<PlanResponse> {
  const keyed = { ...deps, fetch: withKey(deps, newKey()) };
  const call = () =>
    callApi<SendAnswer<PlanResponse>>(
      {
        path: '/api/sends',
        method: 'POST',
        body: request,
        signal,
        read: reader(PlanResponse),
        readError,
      },
      keyed,
    );
  const first = await call();
  return noAnswer(first) && !signal.aborted ? call() : first;
}

/**
 * The send routes over callApi, with the session's token, aborted by
 * `signal`. `newKey` makes each plan's Idempotency-Key (a random UUID).
 */
export function createSendApi(
  deps: ApiCallDeps,
  signal: AbortSignal,
  newKey: () => string = () => crypto.randomUUID(),
): SendApi {
  const post = <T>(at: string, body: unknown, read: ReturnType<typeof reader<T>>) =>
    callApi<SendAnswer<T>>({ path: at, method: 'POST', body, signal, read, readError }, deps);
  return {
    plan: (request) => planOnce(deps, signal, request, newKey),
    reissue: (id) => post(path(id, 'transaction'), {}, reader(ReissueResponse)),
    submit: (id, transaction) =>
      post(path(id, 'submit'), { transaction }, reader(SendStatusResponse)),
    cancel: (id) => post(path(id, 'cancel'), {}, reader(SendStatusResponse)),
    status: (id) =>
      callApi<SendAnswer<SendStatusResponse>>(
        { path: path(id), signal, read: reader(SendStatusResponse), readError },
        deps,
      ),
    list: () =>
      callApi<SendAnswer<OpenSendsResponse>>(
        { path: '/api/sends', signal, read: reader(OpenSendsResponse), readError },
        deps,
      ),
  };
}
