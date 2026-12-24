// Every address of VoxSol's server, called with every method by a stranger on
// the internet: no token, no page, nothing sent. The route files themselves
// answer, set up as the deployment is. A new route has to say here if it
// answers anyone who is not signed in.

import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { openSite, ORIGIN } from '@/testing/site';

/** A stranger is turned away before anything is looked up about anyone. */
vi.mock('@voxsol/db', async (actual) => ({
  ...(await actual<object>()),
  createDb: () =>
    new Proxy(
      {},
      {
        get: (_db, name) => {
          throw new Error(`A stranger reached the database: ${String(name)}`);
        },
      },
    ),
}));

afterEach(() => vi.unstubAllEnvs());

const APP = fileURLToPath(new URL('../', import.meta.url));
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
type Method = (typeof METHODS)[number];
type RouteFile = Partial<
  Record<Method, (request: Request, context: object) => Response | Promise<Response>>
>;

const folders = readdirSync(APP, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('/route.ts'))
  .map((file) => file.replace('/route.ts', ''))
  .sort();

/** What answers strangers, and how: Claude's servers have no VoxSol session, and a report may be anyone's. */
const OPEN: Readonly<Record<string, string>> = {
  '.well-known/oauth-authorization-server': 'GET 200',
  '.well-known/oauth-protected-resource/mcp': 'GET 200',
  '.well-known/security.txt': 'GET 200',
  // A browser's report names its own type.
  'api/monitoring/csp': 'POST 415',
  'api/monitoring/events': 'POST 400',
  // Back to VoxSol's own page, which says what was wrong with the request.
  'oauth/authorize': 'GET 303',
  'oauth/revoke': 'POST 400',
  'oauth/token': 'POST 400',
};

/** Paths that do not exist, answered in JSON all the same. */
const NOWHERE = ['api/[[...rest]]', 'mcp/[...rest]', 'oauth/[[...rest]]'];

/** Calls each method a route file has. Next.js itself answers 405 to the others. */
async function answersOf(folder: string): Promise<ReadonlyMap<Method, Response>> {
  const file = (await import(/* @vite-ignore */ `${APP}${folder}/route.ts`)) as RouteFile;
  const id = crypto.randomUUID();
  const url = `${ORIGIN}/${folder.replace('[id]', id).replace(/\[+\.\.\.rest\]+/, 'nothing-here')}`;
  const context = { params: Promise.resolve({ id }) };
  const answers = new Map<Method, Response>();
  for (const method of METHODS) {
    const answer = await file[method]?.(new Request(url, { method }), context);
    if (answer !== undefined) answers.set(method, answer);
  }
  return answers;
}

/** Sets the site up as production is, with everything it can do turned on. */
function everythingOn(): void {
  openSite();
  vi.stubEnv('VOICE_ENABLED', '1');
  vi.stubEnv('ASK_MODEL_ENABLED', '1');
  vi.stubEnv('SARVAM_API_KEY', 'made-up-sarvam-key');
  vi.stubEnv('SENTRY_DSN', `https://${'0'.repeat(32)}@o1.ingest.sentry.io/1`);
}

it('finds the route files', () => {
  expect(folders.length).toBeGreaterThan(40);
  for (const folder of [...Object.keys(OPEN), ...NOWHERE]) expect(folders).toContain(folder);
});

it.each(folders)('turns a stranger away, whatever they call: %s', async (folder) => {
  everythingOn();
  const answers = await answersOf(folder);
  const taken = [...answers].filter(([, { status }]) => status !== 405);
  for (const [method, answer] of taken) {
    const said = `${method} ${String(answer.status)}`;
    if (NOWHERE.includes(folder)) expect(said).toBe(`${method} 404`);
    else expect(said).toBe(OPEN[folder] ?? `${method} 401`);
  }
  // Every other method is refused by name, never with a page or a failure.
  const allowed = taken.flatMap(([method]) => (method === 'GET' ? ['GET', 'HEAD'] : [method]));
  for (const { status, headers } of answers.values()) {
    if (status === 405) expect(headers.get('allow')).toBe(allowed.join(', '));
  }
});

it.each(folders.filter((folder) => OPEN[folder] === undefined))(
  'says only that it refused, and nothing is kept of the answer: %s',
  async (folder) => {
    everythingOn();
    for (const answer of (await answersOf(folder)).values()) {
      const said = await answer.text();
      expect(said).toMatch(/^(\{"error":"[a-z_]+"(,"error_description":"[^"\\]*")?\})?$/);
      expect(answer.headers.get('cache-control')).toContain('no-store');
      expect(answer.headers.get('content-type')).toMatch(/^application\/json/);
    }
  },
);

it('leaves no trace of voice, questions, Claude or reports where they are switched off', async () => {
  openSite();
  vi.stubEnv('MCP_ENABLED', '0');
  const off = folders.filter((folder) =>
    /^(mcp|oauth|api\/(voice|ask|monitoring)|\.well-known\/oauth)/.test(folder),
  );
  expect(off.length).toBeGreaterThan(12);
  for (const folder of off) {
    for (const [method, { status }] of await answersOf(folder)) {
      expect([folder, method, status]).toEqual([folder, method, 404]);
    }
  }
});
