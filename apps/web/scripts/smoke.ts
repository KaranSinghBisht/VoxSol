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
 * must answer in JSON and never be cached, the scheduled jobs' routes must
 * refuse anyone without the cron secret, locale redirects must stay on this
 * site, and public files must be served as they are.
 *
 * Error reporting is on only where SENTRY_DSN is set, which only the server
 * knows. The policy of /en tells this test which state to expect, and every
 * page, header and monitoring route must then agree with it. A local run
 * checks the "off" state; with --reporting it gives the server a fake DSN
 * and checks the "on" state, with every outbound fetch refused
 * (no-outbound-fetch.ts), so nothing reaches Sentry:
 *   pnpm --filter @voxsol/web smoke --reporting
 *
 * In production, pages fail closed without a Privy app ID (see
 * features/auth/setup-notice.tsx), and CI has none. This run gives the server
 * a dummy ID in the right shape, so pages render as they do when deployed.
 * Nothing here signs in or runs Privy's script, so no real Privy app is used.
 *
 * The policy's connect-src also names the browser's own Solana RPC origins
 * (features/chain/endpoints.ts). This test expects the list in its own
 * NEXT_PUBLIC_SOLANA_RPC_URLS, PublicNode's by default, and gives a local
 * server exactly that, so a value in .env.local can't change what it checks.
 * Against a deployment with another list, set the same value here:
 *   NEXT_PUBLIC_SOLANA_RPC_URLS=<list> pnpm --filter @voxsol/web smoke <origin>
 *
 * The Claude connection (smoke-mcp.ts) is checked in the state the site is
 * in: off for a local server, read from /.well-known/ for a deployment. A
 * local run without --reporting then starts a second server with
 * MCP_ENABLED=1 and checks the connection switched on.
 *
 * Voice (features/voice) is off unless the server has VOICE_ENABLED=1 and a
 * Sarvam key, and then its routes answer 404 like any unknown /api path. A
 * local server always runs with it off, so .env.local can't change what this
 * checks. A deployment is expected off too; once voice is switched on there,
 * add --voice-on, and the routes must refuse a request without a token:
 *   pnpm --filter @voxsol/web smoke https://voxsol.app --voice-on
 * The model behind Ask (features/ask) works the same way, with --ask-on.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
// Node runs this file as it is, so the import names the .ts file.
import {
  readSolanaRpcUrls,
  rpcOriginsOf,
  SOLANA_RPC_URLS_ENV,
} from '../src/features/chain/endpoints.ts';
import { ALLOWANCE_ENABLED } from '../src/features/allowance/enabled.ts';
import { buildContentSecurityPolicy, REPORTING_ENDPOINTS } from '../src/security/csp.ts';
import { mcpChecks, mcpMode, type McpMode } from './smoke-mcp.ts';

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
const NEXT_BIN = fileURLToPath(import.meta.resolve('next/dist/bin/next'));
/** 25 lowercase letters and digits, the shape public-env.ts accepts. Not a real app. */
const DUMMY_PRIVY_APP_ID = 'smoketest0000000000000000';
/** A Sentry DSN in the accepted shape, for --reporting. Not a real project. */
const FAKE_SENTRY_DSN = 'https://00000000000000000000000000000001@o1.ingest.sentry.io/1';
const NO_OUTBOUND_FETCH = fileURLToPath(new URL('no-outbound-fetch.ts', import.meta.url));
/** The browser RPC list the site should use, as this process's environment says: blank is the default. */
const RPC_URLS_SETTING = process.env[SOLANA_RPC_URLS_ENV] ?? '';
const RPC_ORIGINS = rpcOriginsOf(readSolanaRpcUrls({ [SOLANA_RPC_URLS_ENV]: RPC_URLS_SETTING }));
const STARTUP_TIMEOUT_MS = 30_000;
const SHUTDOWN_TIMEOUT_MS = 5_000;

interface Outcome {
  readonly detail: string;
  readonly problems: readonly string[];
}

interface Check {
  readonly name: string;
  /** `reporting`: whether the site has a Sentry DSN, as its policy shows (see reportingMode). */
  readonly run: (origin: string, reporting: boolean) => Promise<Outcome>;
}

/** The nonce in a CSP's script-src, the directive Next.js reads it from. */
function cspNonce(csp: string | null): string | undefined {
  const scriptSrc = csp?.split(';').find((directive) => directive.trim().startsWith('script-src'));
  return /'nonce-([^']+)'/.exec(scriptSrc ?? '')?.[1];
}

/** The Reporting-Endpoints header a page must carry: csp.ts's value with a DSN, none without. */
function expectReportingEndpoints(response: Response, reporting: boolean): string[] {
  const header = response.headers.get('reporting-endpoints');
  const expected = reporting ? REPORTING_ENDPOINTS : null;
  return header === expected ? [] : [`Reporting-Endpoints is ${String(header)}`];
}

/**
 * What a page tells the browser about error reporting: whether it is on
 * (data-error-reporting on <html>), and never a Sentry DSN or host.
 */
function expectReportingMarkup(html: string, reporting: boolean): string[] {
  const marked = /<html\b[^>]*\bdata-error-reporting="on"/.test(html);
  return [
    ...(marked === reporting ? [] : [`data-error-reporting is ${marked ? 'on' : 'missing'}`]),
    ...(/sentry\.io/i.test(html) ? ['the page names a Sentry host'] : []),
  ];
}

/**
 * An HTML page: its status, the exact production policy csp.ts builds (so a
 * deployment that loosens it fails here), and its nonce on every script tag.
 */
function page(path: string, status: number, mustContain: readonly string[] = []): Check {
  return {
    name: `GET ${path}`,
    run: async (origin, reporting) => {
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
        ...(nonce !== undefined &&
        csp !== buildContentSecurityPolicy(nonce, false, reporting, RPC_ORIGINS)
          ? ['the Content-Security-Policy is not the one csp.ts builds for production']
          : []),
        ...expectReportingEndpoints(response, reporting),
        ...(status === 200 ? expectReportingMarkup(html, reporting) : []),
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
  // Voice records with the microphone and QR scanning uses the camera, both
  // for our own origin only and never for a frame; nothing else is allowed.
  // Pinned since voice landed, so a looser policy fails here.
  'permissions-policy': 'camera=(self), microphone=(self), geolocation=(), browsing-topics=()',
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

/** The card a shared link shows: its picture has a full address on this site, and it is a picture. */
function shareCard(path: string): Check {
  return {
    name: `GET ${path} (share card)`,
    run: async (origin) => {
      const page = await fetch(origin + path, { redirect: 'manual' });
      const image = /<meta property="og:image" content="([^"]+)"/.exec(await page.text())?.[1];
      if (image === undefined || !URL.canParse(image)) {
        return { detail: 'no picture', problems: ['no og:image with a full address'] };
      }
      // Built and served on this Mac or in CI, the page names Next.js's own default host.
      const local = new URL(origin).hostname === '127.0.0.1';
      const { origin: named, pathname } = new URL(image);
      const response = await fetch(origin + pathname, { redirect: 'manual' });
      const bytes = (await response.arrayBuffer()).byteLength;
      return {
        detail: `${pathname}, ${String(Math.round(bytes / 1024))} KB`,
        problems: [
          ...(local || named === origin ? [] : [`og:image is on ${named}`]),
          ...expectStatus(response, 200),
          ...expectType(response, 'image/jpeg'),
        ],
      };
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

/**
 * A monitoring route, given an empty body: without a DSN it doesn't exist
 * (a JSON 404, like any unknown /api path); with one it refuses the body
 * (400) before anything could reach Sentry.
 */
function monitoring(path: string, contentType: string): Check {
  return {
    name: `POST ${path}`,
    run: async (origin, reporting) => {
      const response = await fetch(origin + path, {
        method: 'POST',
        headers: { 'content-type': contentType },
        body: '',
        redirect: 'manual',
      });
      const body = await response.text();
      const [status, error] = reporting ? [400, 'bad_request'] : [404, 'not_found'];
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

/**
 * A state-changing route asked the way another site's page would: a foreign
 * Origin and a JSON body, but no token. It must answer 401 exactly as with
 * no Origin at all, so a request without a token learns nothing about the
 * origin check, the body or the database. Safe against production: nothing
 * is stored without a token.
 */
function foreignWrite(path: string): Check {
  return {
    name: `POST ${path} (foreign)`,
    run: async (origin) => {
      const response = await fetch(origin + path, {
        method: 'POST',
        headers: { origin: 'https://attacker.example', 'content-type': 'application/json' },
        body: '{}',
        redirect: 'manual',
      });
      const body = await response.text();
      const cacheControl = response.headers.get('cache-control');
      const problems = [
        ...expectStatus(response, 401),
        ...expectType(response, 'application/json'),
        ...(cacheControl === 'no-store' ? [] : [`Cache-Control is ${String(cacheControl)}`]),
        ...(body === JSON.stringify({ error: 'unauthorized' })
          ? []
          : [`body is ${body.slice(0, 80)}`]),
      ];
      return { detail: `${String(response.status)}, ${body.slice(0, 40)}`, problems };
    },
  };
}

/** A made-up proposal ID in the shape the send routes take: they refuse before reading it. */
const SOME_PROPOSAL = '00000000-0000-4000-8000-000000000000';

/** The user routes that change state: first use, the address book, sending and swapping. */
const WRITE_ROUTES = [
  '/api/onboarding',
  '/api/contacts/changes',
  '/api/sends',
  `/api/sends/${SOME_PROPOSAL}/transaction`,
  `/api/sends/${SOME_PROPOSAL}/submit`,
  `/api/sends/${SOME_PROPOSAL}/cancel`,
  '/api/swaps',
  `/api/swaps/${SOME_PROPOSAL}/transaction`,
  `/api/swaps/${SOME_PROPOSAL}/submit`,
  `/api/swaps/${SOME_PROPOSAL}/cancel`,
  '/api/agent/pause',
  '/api/agent/resume',
  '/api/me/deletion',
  `/api/agent/requests/${SOME_PROPOSAL}/decline`,
];

/** Allowance routes: 404 while its switch (a code constant) is off, as if they didn't exist. */
const ALLOWANCE_ROUTES = [
  '/api/allowance/route',
  '/api/allowance/screen',
  '/api/allowance/answered',
  '/api/allowance/claim',
] as const;

/** The voice routes (features/voice): 404 while voice is off, as if they didn't exist. */
const VOICE_ROUTES = [
  ['POST', '/api/voice/transcribe'],
  ['POST', '/api/voice/speak'],
  ['GET', '/api/voice/status'],
  ['GET', '/api/voice/transcribe'],
] as const;

/** The model behind Ask (features/ask): 404 while its switch is off; with --ask-on, 401 without a token, 405 for GET. */
function askChecks(askOn: boolean): Check[] {
  const path = '/api/ask/read';
  if (!askOn) return [api('POST', path, 404, 'not_found'), api('GET', path, 404, 'not_found')];
  return [api('POST', path, 401, 'unauthorized'), api('GET', path, 405, 'method_not_allowed')];
}

/** Each voice route answers 404 while voice is off; with --voice-on, 401 without a token (405 for a method it doesn't take). */
function voiceChecks(voiceOn: boolean): Check[] {
  return VOICE_ROUTES.map(([method, path]) => {
    if (!voiceOn) return api(method, path, 404, 'not_found');
    if (method === 'GET' && path.endsWith('transcribe')) {
      return api(method, path, 405, 'method_not_allowed');
    }
    return api(method, path, 401, 'unauthorized');
  });
}

/** Each allowance route answers 404 while it is off; while on, 401 without a token, a foreign write refused, and 405 for GET. */
function allowanceChecks(on: boolean): Check[] {
  return ALLOWANCE_ROUTES.flatMap((path) =>
    on
      ? [
          api('POST', path, 401, 'unauthorized'),
          foreignWrite(path),
          api('GET', path, 405, 'method_not_allowed'),
        ]
      : [api('POST', path, 404, 'not_found'), api('GET', path, 404, 'not_found')],
  );
}

/** Not a real secret: a deployment must refuse it like any other wrong one. */
const WRONG_CRON_SECRET = 'Bearer smoke-test-wrong-secret-0000000000000000';

const JOB_ROUTES = [
  '/api/jobs/sanctions-refresh',
  '/api/jobs/token-facts',
  '/api/jobs/housekeeping',
];

/**
 * A scheduled job's route, asked without the cron secret or with a wrong
 * one: it must refuse (401, JSON, never cached) in the same words either
 * way. Safe against production: neither request can start a job.
 */
function jobRoute(path: string, authorization?: string): Check {
  return {
    name: `GET ${path}${authorization === undefined ? '' : ' (bad key)'}`,
    run: async (origin) => {
      const headers = authorization === undefined ? undefined : { authorization };
      const response = await fetch(origin + path, { headers, redirect: 'manual' });
      const body = await response.text();
      const cacheControl = response.headers.get('cache-control');
      const problems = [
        ...expectStatus(response, 401),
        ...expectType(response, 'application/json'),
        ...(cacheControl === 'no-store' ? [] : [`Cache-Control is ${String(cacheControl)}`]),
        ...(body === JSON.stringify({ error: 'unauthorized' })
          ? []
          : [`body is ${body.slice(0, 80)}`]),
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

/** Seconds. The phone's pictures and the icons keep their names (next.config.ts). */
const A_DAY = 86_400;

/** A public file, served as it is: never redirected to a locale. `keptFor` is how long a browser may use its copy. */
function file(path: string, type: string, keptFor = 0): Check {
  return {
    name: `GET ${path}`,
    run: async (origin) => {
      const response = await fetch(origin + path, { redirect: 'manual' });
      const bytes = (await response.arrayBuffer()).byteLength;
      const problems = [...expectStatus(response, 200), ...expectType(response, type)];
      const cache = response.headers.get('cache-control') ?? 'nothing';
      if (keptFor > 0 && !cache.includes(`max-age=${String(keptFor)}`)) {
        problems.push(
          `a browser may keep it for ${String(keptFor)} s, but cache-control is ${cache}`,
        );
      }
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
 * A legal page: the document's own heading, the beta draft notice in the
 * page's language, and the day this checkout's document was last updated, so
 * a deployment still serving an older text fails. (The disclaimer has no day.)
 */
function legalPage(path: string, heading: string, notice: string): Check {
  return page(path, 200, [`<h1`, heading, notice, ...lastUpdated(path)]);
}

function lastUpdated(path: string): string[] {
  const [, locale, name] = path.split('/');
  if (name === 'disclaimer') return [];
  const file = join(APP_DIR, 'content', 'legal', `${String(name)}.${String(locale)}.md`);
  const line = /^(Last updated|अंतिम अपडेट): .*2026$/m.exec(readFileSync(file, 'utf8'));
  if (line === null) throw new Error(`${file} does not say when it was last updated`);
  return [line[0]];
}

const EN_NOTICE = 'This is a beta draft. It has not had its final legal review, and it may change.';
const HI_NOTICE = 'यह बीटा का ड्राफ़्ट है। इसकी अंतिम कानूनी समीक्षा अभी नहीं हुई है';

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

const BASE_CHECKS: readonly Check[] = [
  page('/en', 200, ['href="/en/terms"', 'href="/en/privacy"', 'href="/en/disclaimer"']),
  page('/hi', 200, ['href="/hi/terms"', 'href="/hi/privacy"', 'href="/hi/disclaimer"']),
  page('/en/wallet', 200, ['href="/en/terms"', 'href="/en/privacy"', 'href="/en/disclaimer"']),
  page('/hi/wallet', 200, ['href="/hi/terms"', 'href="/hi/privacy"', 'href="/hi/disclaimer"']),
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
  shareCard('/en'),
  shareCard('/hi/wallet'),
  hardening('/hi/privacy'),
  freshNonce('/en'),
  api('GET', '/api/me', 401, 'unauthorized'),
  api('GET', '/api/portfolio', 401, 'unauthorized'),
  api('GET', '/api/contacts', 401, 'unauthorized'),
  api('GET', '/api/sends', 401, 'unauthorized'),
  api('GET', `/api/sends/${SOME_PROPOSAL}`, 401, 'unauthorized'),
  api('GET', '/api/activity', 401, 'unauthorized'),
  // Connected apps answers with the switch off too, so a user can always disconnect.
  api('GET', '/api/mcp/apps', 401, 'unauthorized'),
  api('GET', '/api/agent', 401, 'unauthorized'),
  api('GET', '/api/swaps', 401, 'unauthorized'),
  api('GET', `/api/swaps/${SOME_PROPOSAL}`, 401, 'unauthorized'),
  ...WRITE_ROUTES.flatMap((path) => [api('POST', path, 401, 'unauthorized'), foreignWrite(path)]),
  ...allowanceChecks(ALLOWANCE_ENABLED),
  api('DELETE', '/api/me/deletion', 401, 'unauthorized'),
  api('GET', '/api', 404, 'not_found'),
  api('GET', '/api/missing', 404, 'not_found'),
  api('POST', '/api/missing', 404, 'not_found'),
  monitoring('/api/monitoring/events', 'application/x-sentry-envelope'),
  monitoring('/api/monitoring/csp', 'application/csp-report'),
  ...JOB_ROUTES.flatMap((path) => [jobRoute(path), jobRoute(path, WRONG_CRON_SECRET)]),
  redirect('/', '/en'),
  redirect('/apiary', '/en/apiary'),
  file('/icons/icon-192.png', 'image/png', A_DAY),
  file('/phone/hero-en.webp', 'image/webp', A_DAY),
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

/** The server's error reporting: off, or on with the fake DSN and no way out. */
function reportingEnv(reporting: boolean): Record<string, string> {
  if (!reporting) return { SENTRY_DSN: '' };
  const preload = `--import=${NO_OUTBOUND_FETCH}`;
  const nodeOptions = [process.env.NODE_OPTIONS, preload].filter(Boolean).join(' ');
  return { SENTRY_DSN: FAKE_SENTRY_DSN, NODE_OPTIONS: nodeOptions };
}

/**
 * The Claude connection's switch, set either way here, so neither the
 * shell nor .env.local can decide it; on, the site's one origin is this
 * server's own.
 */
function mcpEnv(mode: McpMode, port: number): Record<string, string> {
  if (mode === 'off') return { MCP_ENABLED: '' };
  return { MCP_ENABLED: '1', SITE_ORIGIN: `http://127.0.0.1:${String(port)}` };
}

function startServer(port: number, reporting: boolean, mcp: McpMode = 'off'): ChildProcess {
  const args = [NEXT_BIN, 'start', '--port', String(port), '--hostname', '127.0.0.1'];
  return spawn(process.execPath, args, {
    cwd: APP_DIR,
    env: {
      ...process.env,
      NEXT_PUBLIC_PRIVY_APP_ID: DUMMY_PRIVY_APP_ID,
      [SOLANA_RPC_URLS_ENV]: RPC_URLS_SETTING,
      // Voice off, whatever .env.local says: the voice routes must answer 404.
      VOICE_ENABLED: '',
      SARVAM_API_KEY: '',
      NEXT_TELEMETRY_DISABLED: '1',
      ...reportingEnv(reporting),
      ...mcpEnv(mcp, port),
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

/**
 * Whether the site reports errors to Sentry. Only the server knows its DSN,
 * so the policy of /en says: a report-to directive means a DSN is set. Every
 * check then expects that one state exactly (policy, header and routes), so
 * a site that is half on fails.
 */
async function reportingMode(origin: string): Promise<boolean> {
  const response = await fetch(`${origin}/en`, { redirect: 'manual' });
  await response.arrayBuffer();
  const csp = response.headers.get('content-security-policy') ?? '';
  return csp.split(';').some((directive) => directive.trim().startsWith('report-to '));
}

/**
 * `expected`: the state a local server was started in; a deployment's is read from it.
 * `on`: what the deployment has switched on (--voice-on, --ask-on).
 */
async function runChecks(
  origin: string,
  expected?: boolean,
  on: { readonly voice: boolean; readonly ask: boolean } = { voice: false, ask: false },
): Promise<number> {
  const checks = [...BASE_CHECKS, ...voiceChecks(on.voice), ...askChecks(on.ask)];
  const reporting = await reportingMode(origin);
  process.stdout.write(
    `Error reporting: ${reporting ? 'on (the policy asks for violation reports)' : 'off (no Sentry DSN)'}\n`,
  );
  process.stdout.write(
    `Browser Solana RPC origins expected: ${RPC_ORIGINS.join(' ') || 'none'}\n\n`,
  );
  if (expected !== undefined && reporting !== expected) {
    process.stdout.write(
      `FAIL  the server was started with reporting ${expected ? 'on' : 'off'}\n`,
    );
    return 1;
  }
  const mcp = expected === undefined ? await mcpMode(origin) : 'off';
  process.stdout.write(`Claude connection: ${mcp}\n\n`);
  return runList(origin, reporting, [...checks, ...mcpChecks(mcp, page)]);
}

/** Runs checks in order, one line each, and says how many passed. */
async function runList(
  origin: string,
  reporting: boolean,
  checks: readonly Check[],
): Promise<number> {
  let failed = 0;
  for (const check of checks) {
    const { detail, problems } = await check.run(origin, reporting);
    process.stdout.write(
      `${problems.length === 0 ? 'ok  ' : 'FAIL'}  ${check.name.padEnd(28)} ${detail}\n`,
    );
    for (const problem of problems) process.stdout.write(`      - ${problem}\n`);
    if (problems.length > 0) failed += 1;
  }
  process.stdout.write(
    `\n${String(checks.length - failed)} of ${String(checks.length)} checks passed.\n`,
  );
  return failed === 0 ? 0 : 1;
}

/** A local server's run in one state: started, checked, stopped. */
async function localRun(
  reporting: boolean,
  mcp: McpMode,
  run: (origin: string) => Promise<number>,
): Promise<number> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${String(port)}`;
  const server = startServer(port, reporting, mcp);
  try {
    await waitUntilReady(origin, server);
    process.stdout.write(`Smoke test against next start at ${origin}, MCP_ENABLED ${mcp}\n\n`);
    return await run(origin);
  } finally {
    await stopServer(server);
  }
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
  const args = process.argv.slice(2);
  const reporting = args.includes('--reporting');
  const on = { voice: args.includes('--voice-on'), ask: args.includes('--ask-on') };
  const deployed = deployedOrigin(args.find((arg) => !arg.startsWith('--')));
  if (deployed !== null) {
    if (reporting)
      throw new Error('--reporting is for a local server; a deployment is read as it is.');
    process.stdout.write(`Smoke test against the deployment at ${deployed}\n\n`);
    return await runChecks(deployed, undefined, on);
  }
  if (on.voice || on.ask)
    throw new Error('--voice-on and --ask-on are for a deployment; a local server has both off.');
  const off = await localRun(reporting, 'off', (origin) => runChecks(origin, reporting));
  if (reporting) return off;
  // The same build again with the connection switched on: its own checks only.
  const mcp = await localRun(false, 'on', (origin) =>
    runList(origin, false, mcpChecks('on', page)),
  );
  return off === 0 && mcp === 0 ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(
    `Smoke test failed to run: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
