import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { EnvSource } from '@/features/auth/public-env';

/**
 * CRON_SECRET: 32 to 256 characters that are safe in a header and survive
 * a paste (no spaces, no line breaks). `openssl rand -hex 32` makes one.
 * Vercel recommends at least 16 characters; a job that can replace the
 * sanctions list deserves more. A shorter or odd value counts as unset.
 */
const CRON_SECRET = /^[A-Za-z0-9+/=_.~-]{32,256}$/;

export type CronSecretState = 'ok' | 'missing' | 'malformed';

/** Whether CRON_SECRET is usable, for the server's own log. Never the secret. */
export function cronSecretState(env: EnvSource): CronSecretState {
  const secret = env.CRON_SECRET;
  if (secret === undefined || secret === '') return 'missing';
  return CRON_SECRET.test(secret) ? 'ok' : 'malformed';
}

/** Fixed-length digests, so the comparison takes the same time whatever was sent. */
function digest(text: string): Buffer {
  return createHash('sha256').update(text, 'utf8').digest();
}

/** Compared against when no usable secret is set: no header's digest matches it. */
const UNMATCHABLE = randomBytes(32);

/**
 * True only for `Authorization: Bearer <CRON_SECRET>`, which Vercel sends
 * to its cron routes when the variable is set (and the GitHub workflow
 * sends too). The header is hashed and compared in constant time, and the
 * same work is done whether or not a secret is set, so neither the answer
 * nor its timing says which. Without a usable secret, nothing passes.
 */
export function isCronAuthorized(headers: Headers, env: EnvSource): boolean {
  const usable = cronSecretState(env) === 'ok';
  const expected = usable ? digest(`Bearer ${env.CRON_SECRET ?? ''}`) : UNMATCHABLE;
  const matches = timingSafeEqual(digest(headers.get('authorization') ?? ''), expected);
  return usable && matches;
}
