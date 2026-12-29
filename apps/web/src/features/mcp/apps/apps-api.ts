import * as z from 'zod';
import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';

const Scope = z.enum(['read', 'propose']);
/** A name from the server's compiled list, or null for a client since removed from it. */
const ClientName = z.enum(['Claude', 'Claude Code']).nullable();
const Time = z.iso.datetime();

const App = z.object({
  grantId: z.uuid(),
  name: ClientName,
  host: z.string().max(253),
  scopes: z.array(Scope).max(2),
  connectedAt: Time,
  lastUsedAt: Time.nullable(),
});

const EventBase = { grantId: z.uuid(), name: ClientName, at: Time };

const AppEvent = z.discriminatedUnion('kind', [
  z.object({ ...EventBase, kind: z.literal('connected'), scopes: z.array(Scope).max(2) }),
  z.object({
    ...EventBase,
    kind: z.literal('revoked'),
    by: z.enum(['user', 'client', 'replaced', 'mismatch', 'operator']),
    connected: z.boolean(),
  }),
  z.object({ ...EventBase, kind: z.literal('reused'), token: z.enum(['code', 'refresh']) }),
]);

export const AppsResponse = z.object({
  /** Present only while the Claude connection is switched on. */
  offer: z.object({ connectorUrl: z.url({ protocol: /^https?$/ }) }).nullable(),
  apps: z.array(App).max(20),
  events: z.array(AppEvent).max(50),
});
export type AppsResponse = z.infer<typeof AppsResponse>;
export type ConnectedApp = z.infer<typeof App>;
export type AppEvent = z.infer<typeof AppEvent>;

export type AppsAnswer =
  { readonly kind: 'apps'; readonly apps: AppsResponse } | { readonly kind: 'not_available' };

/** GET /api/mcp/apps. A 404 or 503 (no route, or no database yet) means there is nothing to show. */
export function fetchApps(signal: AbortSignal, deps: ApiCallDeps): Promise<ApiOutcome<AppsAnswer>> {
  return callApi<AppsAnswer>(
    {
      path: '/api/mcp/apps',
      signal,
      read: (body) => {
        const parsed = AppsResponse.safeParse(body);
        return parsed.success ? ok({ kind: 'apps', apps: parsed.data }) : unavailable();
      },
      readError: (status) =>
        status === 404 || status === 503 ? ok({ kind: 'not_available' }) : null,
    },
    deps,
  );
}

/** POST /api/mcp/apps: disconnects one, at once. True when it was live and is now gone. */
export function disconnectApp(
  grantId: string,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<ApiOutcome<boolean>> {
  return callApi<boolean>(
    {
      path: '/api/mcp/apps',
      method: 'POST',
      body: { grantId },
      signal,
      read: (body) => ok(z.object({ revoked: z.literal(true) }).safeParse(body).success),
      // Already gone (another device, or it expired): the list just reloads.
      readError: (status) => (status === 404 ? ok(true) : null),
    },
    deps,
  );
}
