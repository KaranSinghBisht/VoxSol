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
import { consentOpenRoute } from '../consent-open';
import { consentDecisionRoute } from '../consent-routes';
import type { Scope } from '../scopes';
import { authorizeRequest, type OAuthParts, type TestClient } from './harness';
import { CONFIG, fragmentOf } from './support';

/** The user's token and the page's origin when given; the kit's own origin otherwise. */
function postOptions(token: string | undefined, origin: string | undefined) {
  return {
    ...(token === undefined ? {} : { token }),
    ...(origin === undefined ? {} : { origin }),
  };
}

/** A user who has completed first use, and their Privy access token. */
export async function signedInUser(db: Db, privy: TestPrivy) {
  const privyUserId = newPrivyUserId();
  const wallet = await throwawayWallet();
  const user = await onboardedUser(db, privyUserId, wallet.address);
  return { user, token: await privy.tokenFor(privyUserId) };
}

/** Claude's authorization request, run: the checked parameters in the consent page's fragment. */
export async function consentFragment(
  parts: Pick<OAuthParts, 'authorizeDeps'>,
  client: TestClient,
  challenge: string,
  extra: Readonly<Record<string, string | undefined>> = {},
): Promise<Record<string, string>> {
  const response = await authorize(authorizeRequest(client, challenge, extra), parts.authorizeDeps);
  return fragmentOf(response);
}

/** The consent page's first call for a signed-in user: the handle of the request it stored. */
export async function openedHandle(
  calls: AppCalls,
  token: string,
  fragment: Readonly<Record<string, string>>,
): Promise<string> {
  const response = await calls.open(token, fragment);
  const body = (await response.json()) as { request?: string };
  if (response.status !== 200 || body.request === undefined) {
    throw new Error(`open answered ${String(response.status)}`);
  }
  return body.request;
}

export type AppCalls = ReturnType<typeof appCalls>;

/** The consent page and Connected apps, as the browser calls them with the user's Privy token. */
export function appCalls(parts: Pick<OAuthParts, 'store'>, db: Db, privy: TestPrivy) {
  const storeFor = () => parts.store;
  const offer = { connectorUrl: CONFIG.resource };
  const routes = {
    open: consentOpenRoute({ config: CONFIG, storeFor }),
    decision: consentDecisionRoute({ config: CONFIG, storeFor }),
    apps: connectedAppsRoute({ storeFor, offer }),
    revoke: revokeAppRoute({ storeFor }),
  };
  const { deps } = routeDeps(privy, db);
  return {
    open: (token: string | undefined, fragment: unknown, origin?: string) =>
      routes.open(post('/api/mcp/consent/open', fragment, postOptions(token, origin)), deps),
    decide: (
      token: string | undefined,
      handle: string,
      approve: boolean,
      scopes: readonly Scope[],
      origin?: string,
    ) =>
      routes.decision(
        post('/api/mcp/consent', { request: handle, approve, scopes }, postOptions(token, origin)),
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
