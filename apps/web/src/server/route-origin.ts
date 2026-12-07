import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';

/**
 * Where a state-changing request may come from: this deployment's own pages.
 *
 * Never from the request's Host or X-Forwarded-Host, which a caller writes.
 * Vercel's own system variables say where a deployment is served (checked
 * 7 Dec 2026 at
 * https://vercel.com/docs/environment-variables/system-environment-variables):
 * - production (`VERCEL_ENV=production`): `https://` + VERCEL_PROJECT_PRODUCTION_URL,
 *   the project's shortest production custom domain (voxsol.app)
 * - a preview (`VERCEL_ENV=preview`): `https://` + VERCEL_BRANCH_URL and VERCEL_URL
 * - anywhere else (`next dev`, `next start`, `vercel dev`): the request's own
 *   origin, only when its host is a loopback name (localhost, 127.0.0.1,
 *   [::1]); a rebound DNS name that resolves to this machine isn't one.
 *
 * SITE_ORIGIN (server only, optional) pins it: when set it must be an
 * origin and nothing more, and on Vercel it must be one of Vercel's own for
 * this deployment. If it isn't, every write is refused and the problem is
 * logged: adding a shorter production domain later (which moves
 * VERCEL_PROJECT_PRODUCTION_URL) then fails loudly instead of quietly
 * moving the site's origin. A deployment that can name no origin at all
 * refuses every write too: it fails closed.
 *
 * Every browser sends Origin with a POST, same-origin fetches included, so
 * a missing Origin is refused: it is not our page.
 */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A host name and optional port, as Vercel writes its domains: no scheme, path or credentials. */
const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::[0-9]{1,5})?$/i;

/** Why the site's origin can't be known: logged, never sent. */
export type OriginProblem = 'site_origin_malformed' | 'site_origin_disagrees';

export type SiteOrigins =
  | { readonly ok: true; readonly origins: readonly string[] }
  | { readonly ok: false; readonly problem: OriginProblem };

function httpsOrigins(hosts: readonly (string | undefined)[]): string[] {
  return hosts
    .filter((host): host is string => host !== undefined && HOST.test(host))
    .map((host) => new URL(`https://${host}`).origin);
}

/** Vercel's origins for this deployment, or null when not running on Vercel. */
function vercelOrigins(env: EnvSource): string[] | null {
  if (env.VERCEL_ENV === 'production') return httpsOrigins([env.VERCEL_PROJECT_PRODUCTION_URL]);
  if (env.VERCEL_ENV === 'preview') return httpsOrigins([env.VERCEL_BRANCH_URL, env.VERCEL_URL]);
  return null;
}

function isLoopback(url: URL): boolean {
  return LOOPBACK_HOSTS.has(url.hostname);
}

/** SITE_ORIGIN as an origin: https, or http on a loopback host; exactly its own origin. */
function configuredOrigin(value: string): string | null {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url));
  return secure && url.origin === value ? value : null;
}

/** The origins this deployment's pages are served from (see above). */
export function siteOrigins(env: EnvSource, requestUrl: string): SiteOrigins {
  const vercel = vercelOrigins(env);
  const setting = env.SITE_ORIGIN;
  if (setting !== undefined && setting !== '') {
    const configured = configuredOrigin(setting);
    if (configured === null) return { ok: false, problem: 'site_origin_malformed' };
    if (vercel !== null && !vercel.includes(configured)) {
      return { ok: false, problem: 'site_origin_disagrees' };
    }
    return { ok: true, origins: [configured] };
  }
  if (vercel !== null) return { ok: true, origins: vercel };
  if (!URL.canParse(requestUrl)) return { ok: true, origins: [] };
  const url = new URL(requestUrl);
  return { ok: true, origins: isLoopback(url) ? [url.origin] : [] };
}

/** Whether the request's Origin is one of this deployment's own, or the problem that stops any. */
export function originCheck(request: Request, env: EnvSource): boolean | OriginProblem {
  const site = siteOrigins(env, request.url);
  if (!site.ok) return site.problem;
  const origin = request.headers.get('origin');
  return origin !== null && site.origins.includes(origin);
}
