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

/** The send routes over callApi, with the session's token, aborted by `signal`. */
export function createSendApi(deps: ApiCallDeps, signal: AbortSignal): SendApi {
  const post = <T>(at: string, body: unknown, read: ReturnType<typeof reader<T>>) =>
    callApi<SendAnswer<T>>({ path: at, method: 'POST', body, signal, read, readError }, deps);
  return {
    plan: (request) => post('/api/sends', request, reader(PlanResponse)),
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
