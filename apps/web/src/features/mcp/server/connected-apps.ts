import 'server-only';
import type { Db } from '@voxsol/db';
import * as z from 'zod';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import { answerOk, refuse } from '@/server/route-answers';
import { readRoute, writeRoute, type UserRoute } from '@/server/user-route';
import { BETA_CLIENTS, registeredClient } from './clients';
import { redirectHost } from './redirect-uri';
import type { ConnectionEvent, ListedGrant, OAuthStore } from './store';

/**
 * "Connected apps": the user's live connections, the latest things that
 * happened to them, and Disconnect. Disconnecting takes effect on the next
 * request the app makes: every access and refresh token is looked up on
 * every use, and a revoked grant's tokens are found dead. Onboarding is not
 * required, and the list works with the Claude connection switched off, so
 * a user can always see and end a connection.
 */
export const APPS_ERRORS = {
  ...KIT_ERRORS,
  /** No live grant of this user's with that ID. */
  app_unknown: 404,
} as const;
type AppsError = keyof typeof APPS_ERRORS;

export const RevokeApp = z.strictObject({ grantId: z.uuid() });

/** How the signed-in view offers a new connection: present only while the switch is on. */
export interface ConnectOffer {
  /** The URL to paste into Claude as a custom connector: the MCP endpoint. */
  readonly connectorUrl: string;
}

export interface AppsDeps {
  /** The store over the route's own database pool (call.db): oauthStore in production. */
  readonly storeFor: (db: Db) => OAuthStore;
  /** Null when the Claude connection is switched off, or the site has no single origin. */
  readonly offer: ConnectOffer | null;
}

/** The newest events shown under the list. */
export const EVENTS_SHOWN = 10;

/** A client's name from the compiled list, never from anything stored; null for one since removed. */
function clientName(clientId: string): string | null {
  return registeredClient(clientId, BETA_CLIENTS)?.name ?? null;
}

function appOf(grant: ListedGrant) {
  return {
    grantId: grant.id,
    name: clientName(grant.clientId),
    host: new URL(grant.clientId).hostname,
    redirectHost: redirectHost(grant.redirectUri),
    scopes: grant.scopes,
    connectedAt: new Date(grant.connectedAt).toISOString(),
    lastUsedAt: grant.lastUsedAt === null ? null : new Date(grant.lastUsedAt).toISOString(),
    expiresAt: new Date(grant.expiresAt).toISOString(),
  };
}

function eventOf(event: ConnectionEvent) {
  const base = {
    grantId: event.grantId,
    name: clientName(event.clientId),
    at: new Date(event.at).toISOString(),
  };
  if (event.kind === 'connected') return { ...base, kind: event.kind, scopes: event.scopes };
  if (event.kind === 'reused') return { ...base, kind: event.kind, token: event.token };
  return { ...base, kind: event.kind, by: event.by, connected: event.connected };
}

export function connectedAppsRoute(deps: AppsDeps): UserRoute {
  return readRoute({
    name: 'mcp.apps',
    routePath: '/api/mcp/apps/route',
    errors: APPS_ERRORS,
    onboarding: 'not_required',
    handle: async (call) => {
      const store = deps.storeFor(call.db);
      const [grants, events] = await Promise.all([
        store.listGrants(call.user.id),
        store.listConnectionEvents(call.user.id, EVENTS_SHOWN),
      ]);
      return answerOk({
        offer: deps.offer,
        apps: grants.map(appOf),
        events: events.map(eventOf),
      });
    },
  });
}

export function revokeAppRoute(deps: Pick<AppsDeps, 'storeFor'>): UserRoute {
  return writeRoute<z.infer<typeof RevokeApp>, undefined, AppsError>({
    name: 'mcp.revoke',
    routePath: '/api/mcp/apps/route',
    errors: APPS_ERRORS,
    onboarding: 'not_required',
    input: RevokeApp,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) => {
      const store = deps.storeFor(call.db);
      const revoked = await store.revokeGrantForUser(call.user.id, call.input.grantId);
      return revoked ? answerOk({ revoked: true }) : refuse('app_unknown');
    },
  });
}
