import 'server-only';
import { z } from 'zod';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import { answerOk, refuse } from '@/server/route-answers';
import { readRoute, writeRoute, type UserRoute } from '@/server/user-route';
import { redirectHost } from './redirect-uri';
import type { OAuthStore } from './store';

/**
 * "Connected apps": the user's live grants, and Revoke. Revoking takes
 * effect on the next request the app makes: every access and refresh token
 * is looked up on every use, and a revoked grant's tokens are found dead.
 * Onboarding is not required, so a user can always disconnect.
 */
export const APPS_ERRORS = {
  ...KIT_ERRORS,
  /** No live grant of this user's with that ID. */
  app_unknown: 404,
} as const;
type AppsError = keyof typeof APPS_ERRORS;

export const RevokeApp = z.strictObject({ grantId: z.uuid() });

export function connectedAppsRoute(deps: { readonly store: OAuthStore }): UserRoute {
  return readRoute({
    name: 'mcp.apps',
    routePath: '/api/mcp/apps/route',
    errors: APPS_ERRORS,
    onboarding: 'not_required',
    handle: async (call) => {
      const grants = await deps.store.listGrants(call.user.id);
      const apps = grants.map((grant) => ({
        grantId: grant.id,
        host: new URL(grant.clientId).hostname,
        name: grant.clientName,
        redirectHost: redirectHost(grant.redirectUri),
        scopes: grant.scopes,
        connectedAt: new Date(grant.createdAt).toISOString(),
        expiresAt: new Date(grant.expiresAt).toISOString(),
      }));
      return answerOk({ apps });
    },
  });
}

export function revokeAppRoute(deps: { readonly store: OAuthStore }): UserRoute {
  return writeRoute<z.infer<typeof RevokeApp>, undefined, AppsError>({
    name: 'mcp.revoke',
    routePath: '/api/mcp/apps/route',
    errors: APPS_ERRORS,
    onboarding: 'not_required',
    input: RevokeApp,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) => {
      const revoked = await deps.store.revokeGrantForUser(call.user.id, call.input.grantId);
      return revoked ? answerOk({ revoked: true }) : refuse('app_unknown');
    },
  });
}
