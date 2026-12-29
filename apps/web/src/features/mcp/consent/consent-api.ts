import * as z from 'zod';
import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import type { FragmentRequest } from './request-fragment';

/**
 * The client names the page will show: the compiled list's (server
 * features/mcp/server/clients.ts). Anything else fails to parse, so the
 * page never renders a name it doesn't already know.
 */
export const KNOWN_CLIENTS = ['Claude', 'Claude Code'] as const;
export type KnownClient = (typeof KNOWN_CLIENTS)[number];

export const ConsentScreen = z.strictObject({
  client: z.strictObject({ host: z.string().max(253), name: z.enum(KNOWN_CLIENTS) }),
  redirectHost: z.string().max(253),
  loopback: z.boolean(),
  offered: z.array(z.enum(['read', 'propose'])).max(2),
  downgraded: z.boolean(),
});
export type ConsentScreen = z.infer<typeof ConsentScreen>;

/** The open call's answer: the stored request's handle, and its screen. */
const Opened = ConsentScreen.extend({ request: z.string().regex(/^vxs_rq_[A-Za-z0-9_-]{43}$/) });

/** What opening a request came to, besides a fault. */
export type OpenAnswer =
  | { readonly kind: 'screen'; readonly screen: ConsentScreen; readonly handle: string }
  /** The request didn't pass the server's checks: a damaged or forged link. */
  | { readonly kind: 'invalid' }
  /** The user already has 5 requests waiting. */
  | { readonly kind: 'too_many' }
  /** The user hasn't finished first use, which connecting needs. */
  | { readonly kind: 'onboarding' }
  /** The user has asked to delete this account. */
  | { readonly kind: 'deleting' };

/** A route's fixed error code, or null. */
function errorCode(body: unknown): string | null {
  const parsed = z.object({ error: z.string() }).safeParse(body);
  return parsed.success ? parsed.data.error : null;
}

/** The fixed errors of the open call that the page explains. */
function openRefusal(status: number, body: unknown): ApiOutcome<OpenAnswer> | null {
  const error = errorCode(body);
  if (status === 400 && error === 'request_invalid') return ok({ kind: 'invalid' });
  if (status === 409 && error === 'too_many_waiting') return ok({ kind: 'too_many' });
  if (status === 403 && error === 'onboarding_required') return ok({ kind: 'onboarding' });
  if (status === 409 && error === 'deletion_requested') return ok({ kind: 'deleting' });
  return null;
}

/** POST /api/mcp/consent/open: the server checks the request again and stores it as this user's. */
export function openRequest(
  request: FragmentRequest,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<OpenAnswer>> {
  return callApi<OpenAnswer>(
    {
      path: '/api/mcp/consent/open',
      method: 'POST',
      body: request,
      signal,
      read: (body) => {
        const opened = Opened.safeParse(body);
        if (!opened.success) return unavailable();
        const { request: handle, ...screen } = opened.data;
        return ok({ kind: 'screen', screen, handle });
      },
      readError: openRefusal,
    },
    deps,
  );
}

/**
 * Where the browser may be sent after a decision: https, or http on the
 * user's own machine (Claude Code's callback). Never a script URL, even if
 * the server were wrong.
 */
export function isSafeRedirect(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
}

export type DecisionAnswer =
  | { readonly kind: 'redirect'; readonly url: string }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'deleting' };

const Decided = z.strictObject({ redirect: z.string().refine(isSafeRedirect) });

/**
 * POST /api/mcp/consent: the user's tap. Allow grants `scopes`, which the
 * server checks against what it offered; left out, they are read only.
 */
export function sendDecision(
  handle: string,
  approve: boolean,
  signal: AbortSignal,
  deps: ApiCallDeps,
  scopes?: readonly ('read' | 'propose')[],
): Promise<ApiOutcome<DecisionAnswer>> {
  const granted = approve ? [...(scopes ?? ['read'])] : [];
  return callApi<DecisionAnswer>(
    {
      path: '/api/mcp/consent',
      method: 'POST',
      body: { request: handle, approve, scopes: granted },
      signal,
      read: (body) => {
        const decided = Decided.safeParse(body);
        return decided.success
          ? ok({ kind: 'redirect', url: decided.data.redirect })
          : unavailable();
      },
      readError: (status, body) => {
        const error = errorCode(body);
        if (status === 409 && error === 'deletion_requested') return ok({ kind: 'deleting' });
        return status === 404 && error === 'request_unknown' ? ok({ kind: 'unknown' }) : null;
      },
    },
    deps,
  );
}
