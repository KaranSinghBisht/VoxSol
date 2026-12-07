import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';

/**
 * Where a state-changing request may come from: this deployment's own pages.
 *
 * The allowed origins come from Vercel's system variables, which Vercel sets
 * for each deployment at build and run time (checked 7 Dec 2026 at
 * https://vercel.com/docs/environment-variables/system-environment-variables),
 * never from the request's Host or X-Forwarded-Host, which a caller writes:
 * - production (`VERCEL_ENV=production`): `https://` + VERCEL_PROJECT_PRODUCTION_URL,
 *   the project's shortest production custom domain (voxsol.app)
 * - a preview (`VERCEL_ENV=preview`): `https://` + VERCEL_BRANCH_URL and
 *   VERCEL_URL, the branch's and the deployment's own generated domains
 * - anywhere else (`next dev` or `next start` on a laptop, `vercel dev`):
 *   the request's own origin, but only when its host is a loopback name
 *   (localhost, 127.0.0.1, [::1]). A browser always sends the Host it
 *   connects to, so a page elsewhere can't pass, and a rebound DNS name
 *   (a site whose name resolves to 127.0.0.1) isn't a loopback name.
 * A deployment without these variables (system variables switched off in
 * the project's settings) allows no origin: every write is refused, never
 * let through.
 *
 * Every browser sends Origin with a POST, same-origin fetches included, so a
 * missing Origin is refused too: it is not our page.
 */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A host name and optional port, as Vercel writes its domains: no scheme, path or credentials. */
const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::[0-9]{1,5})?$/i;

function httpsOrigins(hosts: readonly (string | undefined)[]): string[] {
  return hosts
    .filter((host): host is string => host !== undefined && HOST.test(host))
    .map((host) => new URL(`https://${host}`).origin);
}

/** The origins this deployment's pages are served from (see above). */
export function siteOrigins(env: EnvSource, requestUrl: string): readonly string[] {
  if (env.VERCEL_ENV === 'production') return httpsOrigins([env.VERCEL_PROJECT_PRODUCTION_URL]);
  if (env.VERCEL_ENV === 'preview') return httpsOrigins([env.VERCEL_BRANCH_URL, env.VERCEL_URL]);
  if (!URL.canParse(requestUrl)) return [];
  const url = new URL(requestUrl);
  return LOOPBACK_HOSTS.has(url.hostname) ? [url.origin] : [];
}

/** Whether the request names one of this deployment's own origins in its Origin header. */
export function isSameSiteRequest(request: Request, env: EnvSource): boolean {
  const origin = request.headers.get('origin');
  if (origin === null) return false;
  return siteOrigins(env, request.url).includes(origin);
}
