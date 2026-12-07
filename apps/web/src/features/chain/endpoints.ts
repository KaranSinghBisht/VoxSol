// scripts/smoke.ts and scripts/rpc-shape.ts import this file under plain
// Node, which knows nothing of the "@/" alias: keep it free of imports.

/**
 * The browser's own Solana RPC endpoints: what the transaction check reads
 * accounts and lookup tables from and simulates on before any signature,
 * never VoxSol's server (PLAN.md section 2).
 *
 * Which providers the check may trust is decided here, in code: a new one
 * is added to ALLOWED_RPC_ORIGINS by a reviewed commit. The environment
 * only picks among them (the order, a path or a domain-locked key), so
 * whoever can set a variable can't point the independent check, or the
 * Content-Security-Policy, at a node of their own. The list is read per
 * request on the server like the Privy app ID, passed down to the
 * signed-in view, and filtered against the same constant again there.
 */
export const SOLANA_RPC_URLS_ENV = 'NEXT_PUBLIC_SOLANA_RPC_URLS';

/**
 * The only origins the browser's Solana RPC may use. PublicNode's keyless
 * endpoint: Solana's own public RPC refuses requests that carry a website's
 * Origin, and Helius's browser-safe URLs need a paid plan; this one answers
 * a web page and served getMultipleAccounts and simulateTransaction with an
 * `accounts` list (checked 7 Dec 2026).
 */
export const ALLOWED_RPC_ORIGINS: readonly string[] = ['https://solana-rpc.publicnode.com'];

/** The endpoint used when nothing is configured. */
export const DEFAULT_SOLANA_RPC_URLS: readonly string[] = ['https://solana-rpc.publicnode.com/'];

/** Each endpoint costs a timeout when it is down, so the list stays short. */
export const MAX_SOLANA_RPC_URLS = 3;

/** `process.env`, or a plain object in tests. */
export type RpcEnvSource = Readonly<Record<string, string | undefined>>;

/**
 * One endpoint as the browser will call it, or null. Only https, and no
 * user name, password or fragment: a key may sit in the path or query only
 * because it is locked to this site's domain and public anyway.
 */
function endpointOf(entry: string): URL | null {
  if (!URL.canParse(entry)) return null;
  const url = new URL(entry);
  const safe =
    url.protocol === 'https:' && url.username === '' && url.password === '' && url.hash === '';
  return safe ? url : null;
}

/** The URLs among `entries` that are well formed and on an allowed origin, in order, once each. */
export function allowedRpcUrls(entries: readonly unknown[]): string[] {
  const urls: string[] = [];
  for (const entry of entries) {
    const url = typeof entry === 'string' ? endpointOf(entry) : null;
    if (url === null || !ALLOWED_RPC_ORIGINS.includes(url.origin)) continue;
    if (!urls.includes(url.href)) urls.push(url.href);
  }
  return urls;
}

/**
 * The endpoints to try, in order. Unset or blank: PublicNode's. A list:
 * comma-separated, at most three. Any malformed entry makes the whole list
 * empty, so a typo never sends the check somewhere unintended; an entry on
 * an origin outside ALLOWED_RPC_ORIGINS is dropped. With no endpoint left
 * every check fails closed.
 */
export function readSolanaRpcUrls(env: RpcEnvSource): readonly string[] {
  const raw = env[SOLANA_RPC_URLS_ENV]?.trim() ?? '';
  if (raw === '') return DEFAULT_SOLANA_RPC_URLS;
  const entries = raw.split(',').map((entry) => entry.trim());
  if (entries.length > MAX_SOLANA_RPC_URLS) return [];
  if (entries.some((entry) => endpointOf(entry) === null)) return [];
  return allowedRpcUrls(entries);
}

/**
 * The distinct allowed origins of `urls`, in order: exactly what connect-src
 * must allow. Anything outside ALLOWED_RPC_ORIGINS is left out.
 */
export function rpcOriginsOf(urls: readonly string[]): string[] {
  const origins: string[] = [];
  for (const url of allowedRpcUrls(urls)) {
    const { origin } = new URL(url);
    if (!origins.includes(origin)) origins.push(origin);
  }
  return origins;
}
