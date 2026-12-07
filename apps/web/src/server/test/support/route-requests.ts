import type { Db } from '@voxsol/db';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import { vi } from 'vitest';
import {
  createAccessTokenVerifier,
  type AccessTokenVerifier,
} from '@/features/auth/server/access-token';
import type { ServerLog } from '@/observability/server-log';
import type { AuditSink } from '../../audit-trail';
import type { RouteBudgets } from '../../route-budget';
import type { ReportError } from '../../route-failure';
import type { RouteDeps } from '../../user-route';

/** A made-up Privy app ID in the accepted shape: not a real app. */
export const APP_ID = 'cmx5lad1k011p0gl5c9nqdy0i';
const KID = 'route-test-key';

/** Where the tests' requests go: a laptop, so the request's own loopback origin is the site's. */
export const SITE = 'http://localhost:3000';
export const ENV = { NEXT_PUBLIC_PRIVY_APP_ID: APP_ID };

/** A test's own Privy: an ES256 key made here, and tokens it signs for any user. */
export async function testPrivy() {
  const pair = await generateKeyPair('ES256');
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: 'ES256', use: 'sig' };
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const verifierFor = (appId: string): AccessTokenVerifier =>
    createAccessTokenVerifier({ appId, jwks });
  const tokenFor = (userId: string): Promise<string> => {
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: 'privy.io', aud: APP_ID, sub: userId, sid: 'session-1' };
    return new SignJWT({ ...claims, iat: now, exp: now + 3600 })
      .setProtectedHeader({ alg: 'ES256', kid: KID, typ: 'JWT' })
      .sign(pair.privateKey);
  };
  return { verifierFor, tokenFor };
}

export type TestPrivy = Awaited<ReturnType<typeof testPrivy>>;

let users = 0;

/** A new Privy user ID, unique within the test run. */
export function newPrivyUserId(): string {
  users += 1;
  return `did:privy:route${String(process.pid)}x${String(users)}`;
}

/** Budgets that always allow, so only the tests about budgets meet a refusal. */
export function openBudgets(): RouteBudgets {
  const allow = vi.fn(() => ({ ok: true as const }));
  return { read: allow, write: allow };
}

/** Route deps over `db`, with stand-ins for every log, the audit trail and the reporter. */
export function routeDeps(privy: TestPrivy, db: Db | null, overrides: Partial<RouteDeps> = {}) {
  const log = vi.fn<ServerLog>();
  const logInfo = vi.fn<ServerLog>();
  const audit = vi.fn<AuditSink>();
  const report = vi.fn<ReportError>(() => Promise.resolve());
  const deps: RouteDeps = {
    env: ENV,
    verifierFor: privy.verifierFor,
    log,
    logInfo,
    audit,
    report,
    database: () => (db === null ? { ok: false, reason: 'url_missing' } : { ok: true, db }),
    budgets: openBudgets(),
    ...overrides,
  };
  return { deps, log, logInfo, audit, report };
}

export interface PostOptions {
  readonly token?: string;
  /** Defaults to the site's own origin; null sends none. */
  readonly origin?: string | null;
  readonly contentType?: string | null;
}

/** A POST with a JSON body, as the app's own page sends it unless options say otherwise. */
export function post(path: string, body: unknown, options: PostOptions = {}): Request {
  const headers = new Headers();
  if (options.token !== undefined) headers.set('authorization', `Bearer ${options.token}`);
  const origin = options.origin === undefined ? SITE : options.origin;
  if (origin !== null) headers.set('origin', origin);
  const contentType = options.contentType === undefined ? 'application/json' : options.contentType;
  if (contentType !== null) headers.set('content-type', contentType);
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request(SITE + path, { method: 'POST', headers, body: text });
}

/** A GET, with the token when given. */
export function get(path: string, token?: string): Request {
  const headers = new Headers();
  if (token !== undefined) headers.set('authorization', `Bearer ${token}`);
  return new Request(SITE + path, { headers });
}

/** The status, the JSON body and Cache-Control of an answer. */
export async function read(response: Response): Promise<[number, unknown, string | null]> {
  return [response.status, await response.json(), response.headers.get('cache-control')];
}
