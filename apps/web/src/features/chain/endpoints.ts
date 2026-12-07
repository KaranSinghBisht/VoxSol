// scripts/smoke.ts and scripts/rpc-shape.ts import this file under plain
// Node, which knows nothing of the "@/" alias: keep it free of imports.

/**
 * The browser's own Solana RPC endpoints: what the transaction check reads
 * accounts and lookup tables from and simulates on before any signature,
 * never VoxSol's server (PLAN.md section 2). Public configuration, read per
 * request on the server like the Privy app ID, passed down to the signed-in
 * view, and the only origins the Content-Security-Policy lets the page
 * connect to for it.
 */
export const SOLANA_RPC_URLS_ENV = 'NEXT_PUBLIC_SOLANA_RPC_URLS';

/**
 * PublicNode's keyless endpoint. Solana's own public RPC refuses requests
 * that carry a website's Origin, and Helius's browser-safe URLs need a paid
 * plan; this one answers a web page and served getMultipleAccounts and
 * simulateTransaction with an `accounts` list (checked 7 Dec 2026).
 */
export const DEFAULT_SOLANA_RPC_URLS: readonly string[] = ['https://solana-rpc.publicnode.com/'];

/** Each endpoint costs a timeout when it is down, so the list stays short. */
export const MAX_SOLANA_RPC_URLS = 3;

/** `process.env`, or a plain object in tests. */
export type RpcEnvSource = Readonly<Record<string, string | undefined>>;

/**
 * A host name of letters, digits, dots and dashes only. The URL parser lets
 * through characters such as ";" that would end a directive once the origin
 * is written into the Content-Security-Policy.
 */
const PLAIN_HOST = /^[a-z0-9.-]+$/;

/**
 * One endpoint as the browser will call it, or null. Only https to a plain
 * host name, and no user name, password or fragment: a key may sit in the
 * path or query only because it is locked to this site's domain and public
 * anyway.
 */
function endpointOf(entry: string): string | null {
  if (!URL.canParse(entry)) return null;
  const url = new URL(entry);
  const safe =
    url.protocol === 'https:' &&
    PLAIN_HOST.test(url.hostname) &&
    url.username === '' &&
    url.password === '' &&
    url.hash === '';
  return safe ? url.href : null;
}

/**
 * The endpoints to try, in order. Unset or blank: PublicNode's. A list:
 * comma-separated, at most three. Any malformed entry makes the whole list
 * empty, so a typo never sends the check to an endpoint nobody chose: with
 * no endpoint every check fails closed.
 */
export function readSolanaRpcUrls(env: RpcEnvSource): readonly string[] {
  const raw = env[SOLANA_RPC_URLS_ENV]?.trim() ?? '';
  if (raw === '') return DEFAULT_SOLANA_RPC_URLS;
  const entries = raw.split(',').map((entry) => entry.trim());
  if (entries.length > MAX_SOLANA_RPC_URLS) return [];
  const urls: string[] = [];
  for (const entry of entries) {
    const url = endpointOf(entry);
    if (url === null) return [];
    if (!urls.includes(url)) urls.push(url);
  }
  return urls;
}

/** The distinct origins of `urls`, in order: exactly what connect-src must allow. */
export function rpcOriginsOf(urls: readonly string[]): string[] {
  const origins: string[] = [];
  for (const url of urls) {
    const { origin } = new URL(url);
    if (!origins.includes(origin)) origins.push(origin);
  }
  return origins;
}
