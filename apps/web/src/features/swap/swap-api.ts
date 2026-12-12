import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import {
  OpenSwapsResponse,
  PlanResponse,
  RequoteResponse,
  SwapErrorBody,
  SwapStatusResponse,
  type PlanRequest,
  type SwapErrorBody as SwapErrorBodyType,
} from './contract';

/** What a swap route came to: its answer, one of its fixed refusals, or "not available". */
export type SwapAnswer<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'refused'; readonly error: SwapErrorBodyType }
  | { readonly kind: 'not_available' };

export type SwapCall<T> = Promise<ApiOutcome<SwapAnswer<T>>>;

/** The six swap routes, as the controller calls them. */
export interface SwapApi {
  plan(request: PlanRequest): SwapCall<PlanResponse>;
  list(): SwapCall<OpenSwapsResponse>;
  requote(proposalId: string): SwapCall<RequoteResponse>;
  submit(
    proposalId: string,
    transaction: string,
    minOutputAmount: string,
  ): SwapCall<SwapStatusResponse>;
  status(proposalId: string): SwapCall<SwapStatusResponse>;
  cancel(proposalId: string): SwapCall<SwapStatusResponse>;
}

const NOT_AVAILABLE = { kind: 'not_available' } as const;

function reader<T>(schema: { safeParse: (body: unknown) => { success: boolean; data?: T } }) {
  return (body: unknown): ApiOutcome<SwapAnswer<T>> => {
    const parsed = schema.safeParse(body);
    return parsed.success && parsed.data !== undefined
      ? ok({ kind: 'ok', value: parsed.data })
      : unavailable();
  };
}

function readError<T>(status: number, body: unknown): ApiOutcome<SwapAnswer<T>> | null {
  const parsed = SwapErrorBody.safeParse(body);
  if (parsed.success) {
    return ok(
      parsed.data.error === 'unavailable' ? NOT_AVAILABLE : { kind: 'refused', error: parsed.data },
    );
  }
  return status === 404 || status === 503 ? ok(NOT_AVAILABLE) : null;
}

function path(proposalId: string, action?: string): string {
  const base = `/api/swaps/${encodeURIComponent(proposalId)}`;
  return action === undefined ? base : `${base}/${action}`;
}

function withKey(deps: ApiCallDeps, key: string): typeof fetch {
  const fetchImpl = deps.fetch ?? fetch;
  return (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('Idempotency-Key', key);
    return fetchImpl(input, { ...init, headers });
  };
}

function noAnswer(outcome: ApiOutcome<unknown>): boolean {
  return (
    outcome.kind === 'unavailable' && !outcome.rateLimited && outcome.retryAfterSeconds === null
  );
}

/** POST /api/swaps with a fresh Idempotency-Key, asked once more with it when no answer came back. */
async function planOnce(
  deps: ApiCallDeps,
  signal: AbortSignal,
  request: PlanRequest,
  newKey: () => string,
): SwapCall<PlanResponse> {
  const keyed = { ...deps, fetch: withKey(deps, newKey()) };
  const call = () =>
    callApi<SwapAnswer<PlanResponse>>(
      {
        path: '/api/swaps',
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

/** The swap routes over callApi, with the session's token, aborted by `signal`. */
export function createSwapApi(
  deps: ApiCallDeps,
  signal: AbortSignal,
  newKey: () => string = () => crypto.randomUUID(),
): SwapApi {
  const post = <T>(at: string, body: unknown, read: ReturnType<typeof reader<T>>) =>
    callApi<SwapAnswer<T>>({ path: at, method: 'POST', body, signal, read, readError }, deps);
  return {
    plan: (request) => planOnce(deps, signal, request, newKey),
    requote: (id) => post(path(id, 'transaction'), {}, reader(RequoteResponse)),
    submit: (id, transaction, minOutputAmount) =>
      post(path(id, 'submit'), { transaction, minOutputAmount }, reader(SwapStatusResponse)),
    cancel: (id) => post(path(id, 'cancel'), {}, reader(SwapStatusResponse)),
    status: (id) =>
      callApi<SwapAnswer<SwapStatusResponse>>(
        { path: path(id), signal, read: reader(SwapStatusResponse), readError },
        deps,
      ),
    list: () =>
      callApi<SwapAnswer<OpenSwapsResponse>>(
        { path: '/api/swaps', signal, read: reader(OpenSwapsResponse), readError },
        deps,
      ),
  };
}
