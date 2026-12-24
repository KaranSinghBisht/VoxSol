import { vi } from 'vitest';
import { COUNTRY_HEADER } from '@/features/onboarding/served-region';
import { APP_ID } from '@/server/test/support/route-requests';

export const ORIGIN = 'https://voxsol.app';

/** What the daily jobs answer to on this site. */
export const CRON_SECRET = 'made-up-cron-secret-of-forty-characters-0';

/** What the deployment sets, with made-up keys. The database is the test's own. */
const PRODUCTION = {
  VERCEL_ENV: 'production',
  VERCEL_PROJECT_PRODUCTION_URL: 'voxsol.app',
  SITE_ORIGIN: ORIGIN,
  NEXT_PUBLIC_PRIVY_APP_ID: APP_ID,
  HELIUS_API_KEY: '00000000-0000-4000-8000-000000000000',
  JUPITER_API_KEY: 'made-up-jupiter-key',
  DATABASE_URL: 'postgres://app:made-up@db.example.invalid:6543/postgres',
  CRON_SECRET,
  MCP_ENABLED: '1',
} as const;

type Handler = (
  request: Request,
  context: { readonly params: Promise<unknown> },
) => Response | Promise<Response>;

/** Every route file a signed-in page asks, and the daily job, by its folder under src/app/api, as Next.js finds them. */
const FILES: Readonly<Record<string, () => Promise<unknown>>> = {
  activity: () => import('@/app/api/activity/route'),
  agent: () => import('@/app/api/agent/route'),
  'agent/pause': () => import('@/app/api/agent/pause/route'),
  'agent/resume': () => import('@/app/api/agent/resume/route'),
  'agent/requests/[id]/decline': () => import('@/app/api/agent/requests/[id]/decline/route'),
  'allowance/answered': () => import('@/app/api/allowance/answered/route'),
  'allowance/claim': () => import('@/app/api/allowance/claim/route'),
  'allowance/route': () => import('@/app/api/allowance/route/route'),
  'allowance/screen': () => import('@/app/api/allowance/screen/route'),
  'ask/read': () => import('@/app/api/ask/read/route'),
  contacts: () => import('@/app/api/contacts/route'),
  'contacts/changes': () => import('@/app/api/contacts/changes/route'),
  'jobs/housekeeping': () => import('@/app/api/jobs/housekeeping/route'),
  'mcp/apps': () => import('@/app/api/mcp/apps/route'),
  'mcp/consent': () => import('@/app/api/mcp/consent/route'),
  'mcp/consent/open': () => import('@/app/api/mcp/consent/open/route'),
  me: () => import('@/app/api/me/route'),
  'me/deletion': () => import('@/app/api/me/deletion/route'),
  onboarding: () => import('@/app/api/onboarding/route'),
  portfolio: () => import('@/app/api/portfolio/route'),
  sends: () => import('@/app/api/sends/route'),
  'sends/[id]': () => import('@/app/api/sends/[id]/route'),
  'sends/[id]/cancel': () => import('@/app/api/sends/[id]/cancel/route'),
  'sends/[id]/submit': () => import('@/app/api/sends/[id]/submit/route'),
  'sends/[id]/transaction': () => import('@/app/api/sends/[id]/transaction/route'),
  swaps: () => import('@/app/api/swaps/route'),
  'swaps/[id]': () => import('@/app/api/swaps/[id]/route'),
  'swaps/[id]/cancel': () => import('@/app/api/swaps/[id]/cancel/route'),
  'swaps/[id]/submit': () => import('@/app/api/swaps/[id]/submit/route'),
  'swaps/[id]/transaction': () => import('@/app/api/swaps/[id]/transaction/route'),
  'voice/speak': () => import('@/app/api/voice/speak/route'),
  'voice/status': () => import('@/app/api/voice/status/route'),
  'voice/transcribe': () => import('@/app/api/voice/transcribe/route'),
};

/** The route files Claude asks, by path: its servers for the last two, the person's browser for the first. */
const FOR_CLAUDE: Readonly<Record<string, (() => Promise<unknown>) | undefined>> = {
  '/oauth/authorize': () => import('@/app/oauth/authorize/route'),
  '/oauth/token': () => import('@/app/oauth/token/route'),
  '/mcp': () => import('@/app/mcp/route'),
};

/** The file a path belongs to, and the id in the path when the file's folder has one. */
function fileOf(path: string): readonly [() => Promise<unknown>, string | null] {
  const claudes = FOR_CLAUDE[path];
  if (claudes !== undefined) return [claudes, null];
  const asked = path.replace('/api/', '').split('/');
  for (const [folder, load] of Object.entries(FILES)) {
    const parts = folder.split('/');
    const at = parts.indexOf('[id]');
    const fits = parts.every((part, index) => index === at || part === asked[index]);
    if (fits && parts.length === asked.length) return [load, asked[at] ?? null];
  }
  throw new Error(`The site has no ${path}.`);
}

/** One request as it reaches the server: a browser adds the page's origin, and Vercel the country. */
function arriving(path: string, init: RequestInit): Request {
  const request = new Request(ORIGIN + path, init);
  const fromPage = path.startsWith('/api/') && request.method !== 'GET';
  if (fromPage) request.headers.set('origin', ORIGIN);
  request.headers.set(COUNTRY_HEADER, 'IN');
  return request;
}

/**
 * For tests: VoxSol's own server in this process, set up as the deployment
 * is. The real route files answer, as Next.js calls them. What is outside
 * VoxSol, such as Privy's keys and the prices, the caller stands in for.
 */
export function openSite(): (path: string, init?: RequestInit) => Promise<Response> {
  for (const [name, value] of Object.entries(PRODUCTION)) vi.stubEnv(name, value);
  return async (path, init = {}) => {
    const request = arriving(path, init);
    const [load, id] = fileOf(new URL(request.url).pathname);
    const file = (await load()) as Readonly<Record<string, Handler | undefined>>;
    const handler = file[request.method];
    if (handler === undefined) throw new Error(`${path} has no ${request.method}.`);
    return handler(request, { params: Promise.resolve(id === null ? {} : { id }) });
  };
}
