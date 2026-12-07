import type { Db } from '@voxsol/db';
import {
  get,
  newPrivyUserId,
  post,
  routeDeps,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import { onboardedUser, throwawayWallet } from '@/server/test/support/test-wallet';
import { authorize } from '../authorize';
import { connectedAppsRoute, revokeAppRoute } from '../connected-apps';
import { consentDecisionRoute, consentDetailsRoute } from '../consent-routes';
import type { Scope } from '../scopes';
import { authorizeRequest, type OAuthParts, type TestClient } from './harness';
import { CONFIG, locationOf } from './support';

/** A user who has completed first use, and their Privy access token. */
export async function signedInUser(db: Db, privy: TestPrivy) {
  const privyUserId = newPrivyUserId();
  const wallet = await throwawayWallet();
  const user = await onboardedUser(db, privyUserId, wallet.address);
  return { user, token: await privy.tokenFor(privyUserId) };
}

/** Claude's authorization request, run: the handle on the consent page's URL. */
export async function consentHandle(
  parts: OAuthParts,
  client: TestClient,
  challenge: string,
  extra: Readonly<Record<string, string | undefined>> = {},
): Promise<string> {
  const response = await authorize(authorizeRequest(client, challenge, extra), parts.authorizeDeps);
  return locationOf(response).searchParams.get('request') ?? '';
}

/** The consent page and Connected apps, as the browser calls them with the user's Privy token. */
export function appCalls(parts: OAuthParts, db: Db, privy: TestPrivy) {
  const routes = {
    details: consentDetailsRoute({ config: CONFIG, store: parts.store }),
    decision: consentDecisionRoute({ config: CONFIG, store: parts.store }),
    apps: connectedAppsRoute({ store: parts.store }),
    revoke: revokeAppRoute({ store: parts.store }),
  };
  const { deps } = routeDeps(privy, db);
  return {
    details: (token: string | undefined, handle: string) =>
      routes.details(get(`/api/mcp/consent?request=${handle}`, token), deps),
    decide: (
      token: string | undefined,
      handle: string,
      approve: boolean,
      scopes: readonly Scope[],
      origin?: string,
    ) =>
      routes.decision(
        post(
          '/api/mcp/consent',
          { request: handle, approve, scopes },
          {
            ...(token === undefined ? {} : { token }),
            ...(origin === undefined ? {} : { origin }),
          },
        ),
        deps,
      ),
    apps: (token: string) => routes.apps(get('/api/mcp/apps', token), deps),
    revoke: (token: string, grantId: string) =>
      routes.revoke(post('/api/mcp/apps', { grantId }, { token }), deps),
  };
}

/** The decision's redirect, parsed. */
export async function redirectOf(response: Response): Promise<URL> {
  const body = (await response.json()) as { redirect: string };
  return new URL(body.redirect);
}
