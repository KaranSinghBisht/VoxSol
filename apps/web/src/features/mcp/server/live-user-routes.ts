import 'server-only';
import { oauthStore } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { connectedAppsRoute, revokeAppRoute, type ConnectOffer } from './connected-apps';
import { consentOpenRoute } from './consent-open';
import { consentDecisionRoute } from './consent-routes';
import { mcpSite, notFound } from './switch';

/**
 * The consent page's two calls and Connected apps, as the app/api files
 * call them. The consent calls exist only while the switch is on (404 like
 * any unknown /api path otherwise). Connected apps always works, so a user
 * can see and end a connection with the switch off too; it offers a new
 * connection only while the switch is on.
 */
type Live = (request: Request, env: EnvSource) => Promise<Response>;

export const consentOpenLive: Live = (request, env) => {
  const site = mcpSite(env, request.url);
  if (!site.on) return Promise.resolve(notFound());
  return consentOpenRoute({ config: site.config, storeFor: oauthStore })(request, { env });
};

export const consentDecisionLive: Live = (request, env) => {
  const site = mcpSite(env, request.url);
  if (!site.on) return Promise.resolve(notFound());
  return consentDecisionRoute({ config: site.config, storeFor: oauthStore })(request, { env });
};

/** The "Connect to Claude" entry's address: only while the switch is on for this one origin. */
export function connectOffer(env: EnvSource, requestUrl: string): ConnectOffer | null {
  const site = mcpSite(env, requestUrl);
  return site.on ? { connectorUrl: site.config.resource } : null;
}

export const appsListLive: Live = (request, env) =>
  connectedAppsRoute({ storeFor: oauthStore, offer: connectOffer(env, request.url) })(request, {
    env,
  });

export const appsRevokeLive: Live = (request, env) =>
  revokeAppRoute({ storeFor: oauthStore })(request, { env });
