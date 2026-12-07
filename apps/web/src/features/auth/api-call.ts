import { outcomeOfStatus, SIGNED_OUT, unavailable, type ApiOutcome } from './api-outcome';

/** How long a call may take, token refresh included, before it counts as unavailable. */
export const API_DEADLINE_MS = 10_000;

export interface ApiRequest<T> {
  /** A same-origin path with its query, such as "/api/me". */
  readonly path: string;
  /** GET unless given. */
  readonly method?: 'GET' | 'POST' | 'DELETE';
  /** Sent as JSON when given. */
  readonly body?: unknown;
  /** Aborted by the caller when it no longer wants the answer. */
  readonly signal: AbortSignal;
  /** Reads a 2xx body into the outcome to report: the value, or why it can't be used. */
  readonly read: (body: unknown) => ApiOutcome<T>;
  /**
   * Reads an error answer other than 401 (its status and JSON body, or null
   * when the body isn't JSON) for a route whose fixed error codes the caller
   * shows, such as "name already in use". Null leaves it to the default:
   * unavailable, or too many requests for a 429. A 401 always means the
   * session was refused.
   */
  readonly readError?: (status: number, body: unknown) => ApiOutcome<T> | null;
}

export interface ApiCallDeps {
  /**
   * Privy's getAccessToken: the session's token, refreshed when it is about
   * to expire, or null once the session is gone. It rejects on a fault.
   */
  readonly getToken: () => Promise<string | null>;
  /** `fetch`, or a stand-in in tests. */
  readonly fetch?: typeof fetch;
  /** The clock for an HTTP-date Retry-After. */
  readonly now?: () => number;
  readonly deadlineMs?: number;
}

/**
 * Calls one of VoxSol's API routes with the Privy session's bearer token and
 * says what came of it. It never rejects: every failure is an outcome. The
 * deadline covers the whole call, the token refresh included, because
 * getAccessToken takes no abort signal and can wait on the network too.
 */
export async function callApi<T>(
  request: ApiRequest<T>,
  deps: ApiCallDeps,
): Promise<ApiOutcome<T>> {
  const controller = new AbortController();
  const stop = () => {
    controller.abort();
  };
  const deadline = setTimeout(stop, deps.deadlineMs ?? API_DEADLINE_MS);
  request.signal.addEventListener('abort', stop);
  if (request.signal.aborted) stop();
  try {
    return await Promise.race([send(request, deps, controller.signal), onAbort(controller.signal)]);
  } catch {
    // The network failed, the body wasn't JSON, the deadline passed or the
    // caller moved on: nothing usable came back, and the caller shows that.
    return unavailable();
  } finally {
    clearTimeout(deadline);
    request.signal.removeEventListener('abort', stop);
  }
}

async function send<T>(
  request: ApiRequest<T>,
  deps: ApiCallDeps,
  signal: AbortSignal,
): Promise<ApiOutcome<T>> {
  const token = await deps.getToken();
  if (token === null) return SIGNED_OUT;

  const fetchImpl = deps.fetch ?? fetch;
  const hasBody = request.body !== undefined;
  const response = await fetchImpl(request.path, {
    ...(request.method === undefined ? {} : { method: request.method }),
    headers: {
      Authorization: `Bearer ${token}`,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(request.body) } : {}),
    cache: 'no-store',
    signal,
  });
  if (!response.ok) return readFailure(request, response, deps);
  return request.read(await response.json());
}

async function readFailure<T>(
  request: ApiRequest<T>,
  response: Response,
  deps: ApiCallDeps,
): Promise<ApiOutcome<T>> {
  if (response.status !== 401 && request.readError !== undefined) {
    const body: unknown = await response.json().catch(() => null);
    const answer = request.readError(response.status, body);
    if (answer !== null) return answer;
  }
  const now = (deps.now ?? Date.now)();
  return outcomeOfStatus(response.status, response.headers.get('Retry-After'), now);
}

/** Rejects once `signal` aborts, so the race above ends even while getToken still waits. */
function onAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    const fail = () => {
      reject(new Error('The API call was aborted.'));
    };
    if (signal.aborted) fail();
    else signal.addEventListener('abort', fail, { once: true });
  });
}
