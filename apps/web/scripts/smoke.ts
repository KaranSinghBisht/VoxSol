/**
 * HTTP smoke test of the production build. Run it after `next build`:
 *   pnpm --filter @voxsol/web smoke
 * or against a deployment, which it only reads from:
 *   pnpm --filter @voxsol/web smoke https://voxsol.app
 *
 * Without an origin it starts `next start` on a free local port. Either way
 * it checks what a browser gets back. Every HTML page must carry the
 * Content-Security-Policy that csp.ts builds, with a nonce that is new for
 * each request and present on every <script> tag; the CSP unit tests read the
 * policy string only, so this is what proves the pages receive it. API paths
 * must answer in JSON and never be cached, locale redirects must stay on this
 * site, and public files must be served as they are.
 *
 * In production, pages fail closed without a Privy app ID (see
 * features/auth/setup-notice.tsx), and CI has none. This run gives the server
 * a dummy ID in the right shape, so pages render as they do when deployed.
 * Nothing here signs in or runs Privy's script, so no real Privy app is used.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
// Node runs this file as it is, so the import names the .ts file.
import { buildContentSecurityPolicy } from '../src/security/csp.ts';

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
const NEXT_BIN = fileURLToPath(import.meta.resolve('next/dist/bin/next'));
/** 25 lowercase letters and digits, the shape public-env.ts accepts. Not a real app. */
const DUMMY_PRIVY_APP_ID = 'smoketest0000000000000000';
const STARTUP_TIMEOUT_MS = 30_000;
const SHUTDOWN_TIMEOUT_MS = 5_000;

interface Outcome {
  readonly detail: string;
  readonly problems: readonly string[];
}

interface Check {
  readonly name: string;
  readonly run: (origin: string) => Promise<Outcome>;
}

/** The nonce in a CSP's script-src, the directive Next.js reads it from. */
function cspNonce(csp: string | null): string | undefined {
  const scriptSrc = csp?.split(';').find((directive) => directive.trim().startsWith('script-src'));
  return /'nonce-([^']+)'/.exec(scriptSrc ?? '')?.[1];
}

/**
 * An HTML page: its status, the exact production policy csp.ts builds (so a
 * deployment that loosens it fails here), and its nonce on every script tag.
 */
function page(path: string, status: number, mustContain: readonly string[] = []): Check {
  return {
    name: `GET ${path}`,
    run: async (origin) => {
      const response = await fetch(origin + path, { redirect: 'manual' });
      const html = await response.text();
      const csp = response.headers.get('content-security-policy');
      const nonce = cspNonce(csp);
      const scripts = html.match(/<script\b[^>]*>/gi) ?? [];
      const tagged = scripts.filter(
        (tag) => nonce !== undefined && tag.includes(`nonce="${nonce}"`),
      );
      const problems = [
        ...expectStatus(response, status),
        ...expectType(response, 'text/html'),
        ...(nonce === undefined ? ['no Content-Security-Policy with a script nonce'] : []),
        ...(nonce !== undefined && csp !== buildContentSecurityPolicy(nonce, false)
          ? ['the Content-Security-Policy is not the one csp.ts builds for production']
          : []),
        ...(scripts.length === 0 ? ['no <script> tags, so the page did not render'] : []),
        ...(tagged.length < scripts.length
          ? [`${String(scripts.length - tagged.length)} <script> tags lack the CSP nonce`]
          : []),
        ...mustContain
          .filter((text) => !html.includes(text))
          .map((text) => `the page does not contain "${text}"`),
      ];
      const detail = `${String(response.status)}, CSP nonce on ${String(tagged.length)} of ${String(scripts.length)} scripts`;
      return { detail, problems };
    },
  };
}

/** What every response carries (next.config.ts), checked on a page. */
const EXPECTED_HEADERS: Readonly<Record<string, string>> = {
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

/** Two requests for a page must get two different nonces: a reused nonce protects nothing. */
function freshNonce(path: string): Check {
  return {
    name: `GET ${path} (twice)`,
    run: async (origin) => {
      const nonces: (string | undefined)[] = [];
      for (let request = 0; request < 2; request += 1) {
        const response = await fetch(origin + path, { redirect: 'manual' });
        await response.arrayBuffer();
        nonces.push(cspNonce(response.headers.get('content-security-policy')));
      }
      const [first, second] = nonces;
      const fresh = first !== undefined && second !== undefined && first !== second;
      return {
        detail: fresh ? 'a new nonce each time' : 'the nonce repeats or is missing',
        problems: fresh ? [] : ['two requests did not get two different nonces'],
      };
    },
  };
}

/** The security headers, and that the invite-only beta asks search engines to stay away. */
function hardening(path: string): Check {
  return {
    name: `GET ${path} (headers)`,
    run: async (origin) => {
      const response = await fetch(origin + path, { redirect: 'manual' });
      const html = await response.text();
      const wrong = Object.entries(EXPECTED_HEADERS).filter(
        ([name, value]) => response.headers.get(name) !== value,
      );
      const noindex = /<meta name="robots" content="noindex, nofollow"/.test(html);
      const problems = [
        ...wrong.map(([name]) => `${name} is ${String(response.headers.get(name))}`),
        ...(response.headers.has('x-powered-by') ? ['X-Powered-By is sent'] : []),
        ...(noindex ? [] : ['no robots meta tag with noindex, nofollow']),
      ];
      const sent = Object.keys(EXPECTED_HEADERS).length - wrong.length;
      const detail = `${String(sent)} of ${String(Object.keys(EXPECTED_HEADERS).length)} headers, ${noindex ? 'noindex' : 'indexable'}`;
      return { detail, problems };
    },
  };
}

/** An API answer: its status, a JSON error body, and Cache-Control: no-store. */
function api(method: string, path: string, status: number, error: string): Check {
  return {
    name: `${method} ${path}`,
    run: async (origin) => {
      const response = await fetch(origin + path, { method, redirect: 'manual' });
      const body = await response.text();
      const cacheControl = response.headers.get('cache-control');
      const problems = [
        ...expectStatus(response, status),
        ...expectType(response, 'application/json'),
        ...(cacheControl === 'no-store' ? [] : [`Cache-Control is ${String(cacheControl)}`]),
        ...(body === JSON.stringify({ error }) ? [] : [`body is ${body.slice(0, 80)}`]),
      ];
      return { detail: `${String(response.status)}, ${body.slice(0, 40)}`, problems };
    },
  };
}

/** A locale redirect, which only the proxy makes, so it also gets the CSP. It must stay on this site. */
function redirect(path: string, to: string): Check {
  return {
    name: `GET ${path}`,
    run: async (origin) => {
      const response = await fetch(origin + path, { redirect: 'manual' });
      await response.arrayBuffer();
      const location = response.headers.get('location');
      const readable = location !== null && URL.canParse(location, origin);
      const target = readable ? new URL(location, origin) : null;
      const arrives = target?.origin === origin && target.pathname === to;
      const hasCsp = response.headers.has('content-security-policy');
      const problems = [
        ...expectStatus(response, 307),
        ...(arrives ? [] : [`redirects to ${String(location)}, expected ${to} on this site`]),
        ...(hasCsp ? [] : ['no Content-Security-Policy']),
      ];
      const detail = `${String(response.status)} to ${String(location)}, ${hasCsp ? 'with' : 'no'} CSP`;
      return { detail, problems };
    },
  };
}

/** A public file, served as it is: never redirected to a locale. */
function file(path: string, type: string): Check {
  return {
    name: `GET ${path}`,
    run: async (origin) => {
      const response = await fetch(origin + path, { redirect: 'manual' });
      const bytes = (await response.arrayBuffer()).byteLength;
      const problems = [...expectStatus(response, 200), ...expectType(response, type)];
      return { detail: `${String(response.status)}, ${type}, ${String(bytes)} bytes`, problems };
    },
  };
}

const DAY_MS = 86_400_000;
/**
 * security.txt gets its expiry date when the site is built (security-txt.ts).
 * A deployment with less than this left has not been rebuilt in 11 months.
 */
const SECURITY_TXT_MIN_DAYS = 30;

/** security.txt: served as text, with a contact, and not about to expire. */
function securityTxt(): Check {
  const path = '/.well-known/security.txt';
  return {
    name: `GET ${path}`,
    run: async (origin) => {
      const response = await fetch(origin + path, { redirect: 'manual' });
      const text = await response.text();
      // RFC 9116 wants an RFC 3339 date; Date.parse alone would take "Dec 2027".
      const expires = /^Expires: (\d{4}-\d{2}-\d{2}T[\d:.]+Z)$/m.exec(text)?.[1];
      const daysLeft =
        expires === undefined ? Number.NaN : (Date.parse(expires) - Date.now()) / DAY_MS;
      const problems = [
        ...expectStatus(response, 200),
        ...expectType(response, 'text/plain'),
        ...(/^Contact: \S/m.test(text) ? [] : ['no Contact line']),
        ...(daysLeft > SECURITY_TXT_MIN_DAYS
          ? []
          : [`Expires is missing or under ${String(SECURITY_TXT_MIN_DAYS)} days away: redeploy`]),
      ];
      const detail = `${String(response.status)}, expires in ${String(Math.floor(daysLeft))} days`;
      return { detail, problems };
    },
  };
}

function expectStatus(response: Response, status: number): string[] {
  return response.status === status
    ? []
    : [`status ${String(response.status)}, expected ${String(status)}`];
}

function expectType(response: Response, type: string): string[] {
  const actual = response.headers.get('content-type');
  return actual?.startsWith(type) ? [] : [`Content-Type is ${String(actual)}, expected ${type}`];
}

/**
 * A legal page: the document's own heading, and the beta draft notice with its
 * date, in the page's language. (The notice and the heading come from the
 * message files and content/legal.)
 */
function legalPage(path: string, heading: string, notice: string): Check {
  return page(path, 200, [`<h1`, heading, notice]);
}

const EN_NOTICE =
  'beta draft dated 2 December 2026. It is still under legal review and may change. It describes VoxSol as planned for the beta';
const HI_NOTICE = '2 दिसंबर 2026 का बीटा ड्राफ़्ट है';

/** The legal documents the pages read at request time, which a serverless function needs traced. */
const LEGAL_FILES = ['terms', 'privacy', 'disclaimer'].flatMap((name) =>
  ['en', 'hi'].map((locale) => `${name}.${locale}.md`),
);

/**
 * Each legal route's file trace from `next build` must list all six
 * documents: without them the deployed page would fail on the first request.
 * A deployment has no build output here, so this runs against the local build only.
 */
function legalTraces(): Check {
  return {
    name: 'legal file traces',
    run: async (origin) => {
      if (!origin.startsWith('http://127.0.0.1')) {
        return { detail: 'skipped: a deployment has no local build output', problems: [] };
      }
      const problems: string[] = [];
      for (const route of ['terms', 'privacy', 'disclaimer']) {
        const trace = join(APP_DIR, '.next/server/app/[locale]', route, 'page.js.nft.json');
        const listed = await readFile(trace, 'utf8').catch(() => '');
        for (const file of LEGAL_FILES.filter(
          (name) => !listed.includes(`content/legal/${name}`),
        )) {
          problems.push(`the trace of /${route} does not list content/legal/${file}`);
        }
      }
      return { detail: `${String(LEGAL_FILES.length)} files in 3 traces`, problems };
    },
  };
}

const CHECKS: readonly Check[] = [
  page('/en', 200, ['href="/en/terms"', 'href="/en/privacy"', 'href="/en/disclaimer"']),
  page('/hi', 200, ['href="/hi/terms"', 'href="/hi/privacy"', 'href="/hi/disclaimer"']),
  legalPage('/en/terms', 'VoxSol Terms of Service', EN_NOTICE),
  legalPage('/hi/terms', 'VoxSol सेवा की शर्तें', HI_NOTICE),
  legalPage('/en/privacy', 'VoxSol Privacy Notice', EN_NOTICE),
  legalPage('/hi/privacy', 'VoxSol गोपनीयता सूचना', HI_NOTICE),
  legalPage('/en/disclaimer', 'Crypto products and NFTs are unregulated', EN_NOTICE),
  legalPage('/hi/disclaimer', 'क्रिप्टो उत्पाद और NFT अनियमित', HI_NOTICE),
  page('/en/no-such-page', 404),
  page('/en/missing.txt', 404),
  page('/missing.txt', 404),
  hardening('/en'),
  hardening('/hi/privacy'),
  freshNonce('/en'),
  api('GET', '/api/me', 401, 'unauthorized'),
  api('GET', '/api/portfolio', 401, 'unauthorized'),
  api('GET', '/api', 404, 'not_found'),
  api('GET', '/api/missing', 404, 'not_found'),
  api('POST', '/api/missing', 404, 'not_found'),
  redirect('/', '/en'),
  redirect('/apiary', '/en/apiary'),
  file('/icons/icon-192.png', 'image/png'),
  file('/manifest.webmanifest', 'application/manifest+json'),
  file('/icon.svg', 'image/svg+xml'),
  file('/apple-icon.png', 'image/png'),
  securityTxt(),
  legalTraces(),
];

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  probe.close();
  await once(probe, 'close');
  if (address === null || typeof address === 'string') throw new Error('No free port found.');
  return address.port;
}

function startServer(port: number): ChildProcess {
  const args = [NEXT_BIN, 'start', '--port', String(port), '--hostname', '127.0.0.1'];
  return spawn(process.execPath, args, {
    cwd: APP_DIR,
    env: {
      ...process.env,
      NEXT_PUBLIC_PRIVY_APP_ID: DUMMY_PRIVY_APP_ID,
      NEXT_TELEMETRY_DISABLED: '1',
    },
    // The server's own errors still show; its startup banner does not.
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

/** Polls until the server answers. Connection errors are expected while it starts. */
async function waitUntilReady(origin: string, server: ChildProcess): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(
        `next start exited with code ${String(server.exitCode)}. Run next build first.`,
      );
    }
    try {
      await (await fetch(`${origin}/api/me`)).arrayBuffer();
      return;
    } catch (error) {
      lastError = error;
      await delay(250);
    }
  }
  throw new Error(`next start did not answer within ${String(STARTUP_TIMEOUT_MS)} ms.`, {
    cause: lastError,
  });
}

async function stopServer(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, 'exit');
  server.kill('SIGTERM');
  const stopped = await Promise.race([exited.then(() => true), delay(SHUTDOWN_TIMEOUT_MS, false)]);
  if (!stopped) server.kill('SIGKILL');
}

async function runChecks(origin: string): Promise<number> {
  let failed = 0;
  for (const check of CHECKS) {
    const { detail, problems } = await check.run(origin);
    process.stdout.write(
      `${problems.length === 0 ? 'ok  ' : 'FAIL'}  ${check.name.padEnd(28)} ${detail}\n`,
    );
    for (const problem of problems) process.stdout.write(`      - ${problem}\n`);
    if (problems.length > 0) failed += 1;
  }
  process.stdout.write(
    `\n${String(CHECKS.length - failed)} of ${String(CHECKS.length)} checks passed.\n`,
  );
  return failed === 0 ? 0 : 1;
}

/** The deployment to test in place of a local server, when one is named. */
function deployedOrigin(argument: string | undefined): string | null {
  if (argument === undefined) return null;
  if (!URL.canParse(argument)) throw new Error(`${argument} is not a URL.`);
  const url = new URL(argument);
  if (url.protocol !== 'https:') throw new Error('A deployment is tested over https only.');
  return url.origin;
}

async function main(): Promise<number> {
  const deployed = deployedOrigin(process.argv[2]);
  if (deployed !== null) {
    process.stdout.write(`Smoke test against the deployment at ${deployed}\n\n`);
    return await runChecks(deployed);
  }
  const port = await freePort();
  const origin = `http://127.0.0.1:${String(port)}`;
  const server = startServer(port);
  try {
    await waitUntilReady(origin, server);
    process.stdout.write(`Smoke test against next start at ${origin}\n\n`);
    return await runChecks(origin);
  } finally {
    await stopServer(server);
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(
    `Smoke test failed to run: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
