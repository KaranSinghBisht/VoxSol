import { z } from 'zod';
import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';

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

/** What reading a request came to, besides a fault. */
export type DetailsAnswer =
  | { readonly kind: 'screen'; readonly screen: ConsentScreen }
  /** Expired, decided, opened by someone else, or never existed. */
  | { readonly kind: 'unknown' }
  /** The user hasn't finished first use, which connecting needs. */
  | { readonly kind: 'onboarding' };

/** The fixed errors the consent routes answer with that the page explains. */
function knownRefusal(status: number, body: unknown): DetailsAnswer | null {
  const error = z.object({ error: z.string() }).safeParse(body);
  if (!error.success) return null;
  if (status === 404 && error.data.error === 'request_unknown') return { kind: 'unknown' };
  if (status === 403 && error.data.error === 'onboarding_required') return { kind: 'onboarding' };
  return null;
}

/** POST /api/mcp/consent/details: reads, and claims, the request. */
export function fetchDetails(
  handle: string,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<DetailsAnswer>> {
  return callApi<DetailsAnswer>(
    {
      path: '/api/mcp/consent/details',
      method: 'POST',
      body: { request: handle },
      signal,
      read: (body) => {
        const screen = ConsentScreen.safeParse(body);
        return screen.success ? ok({ kind: 'screen', screen: screen.data }) : unavailable();
      },
      readError: (status, body) => {
        const answer = knownRefusal(status, body);
        return answer === null ? null : ok(answer);
      },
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
  { readonly kind: 'redirect'; readonly url: string } | { readonly kind: 'unknown' };

const Decided = z.strictObject({ redirect: z.string().refine(isSafeRedirect) });

/** POST /api/mcp/consent: the user's tap. Only `read` is ever approved in this beta. */
export function sendDecision(
  handle: string,
  approve: boolean,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<DecisionAnswer>> {
  return callApi<DecisionAnswer>(
    {
      path: '/api/mcp/consent',
      method: 'POST',
      body: { request: handle, approve, scopes: approve ? ['read'] : [] },
      signal,
      read: (body) => {
        const decided = Decided.safeParse(body);
        return decided.success
          ? ok({ kind: 'redirect', url: decided.data.redirect })
          : unavailable();
      },
      readError: (status, body) => {
        const answer = knownRefusal(status, body);
        return answer?.kind === 'unknown' ? ok({ kind: 'unknown' }) : null;
      },
    },
    deps,
  );
}
