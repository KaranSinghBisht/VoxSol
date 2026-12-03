import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';

/** Helius API keys are UUIDs. */
const HELIUS_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Jupiter's keys have no published format; this admits any plausible token and nothing that could break a header. */
const JUPITER_KEY = /^[A-Za-z0-9_.:-]{16,200}$/;

export interface PortfolioKeys {
  readonly helius: string;
  readonly jupiter: string;
}

/** Whether a key is usable, for the log line when one isn't. Never the key itself. */
export type KeyState = 'ok' | 'missing' | 'malformed';

export type PortfolioKeysResult =
  | { readonly ok: true; readonly keys: PortfolioKeys }
  | { readonly ok: false; readonly helius: KeyState; readonly jupiter: KeyState };

/**
 * The server-only keys the portfolio needs, read at request time. A blank
 * value counts as missing, because .env.example leaves them blank; a value
 * of the wrong shape (a pasted URL, a stray space) counts as malformed.
 */
export function readPortfolioKeys(env: EnvSource): PortfolioKeysResult {
  const helius = readKey(env.HELIUS_API_KEY, HELIUS_KEY);
  const jupiter = readKey(env.JUPITER_API_KEY, JUPITER_KEY);
  if (helius.state === 'ok' && jupiter.state === 'ok') {
    return { ok: true, keys: { helius: helius.key, jupiter: jupiter.key } };
  }
  return { ok: false, helius: helius.state, jupiter: jupiter.state };
}

type KeyRead =
  { readonly state: 'ok'; readonly key: string } | { readonly state: 'missing' | 'malformed' };

function readKey(value: string | undefined, pattern: RegExp): KeyRead {
  if (value === undefined || value === '') return { state: 'missing' };
  return pattern.test(value) ? { state: 'ok', key: value } : { state: 'malformed' };
}
