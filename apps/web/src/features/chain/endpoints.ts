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

/**
 * How far back each allowed endpoint answers getSignatureStatuses with the
 * history searched, in blocks past a transaction's last valid height: the
 * window in which "not found" proves a signed send never landed
 * (features/send/send-follow-view.ts). Further back a node may simply no
 * longer know, so "not found" proves nothing there. An origin without an
 * entry gets no window: a send it can't find is never called "nothing
 * left", only "couldn't confirm".
 *
 * PublicNode, measured 7 Dec 2026 with real signatures: found at 200,
 * 400, 1,500, 9,000 and 100,000 slots old; null at 2,000,000 and
 * 20,000,000 (which Solana's own RPC found); without history search, null
 * past about 200 slots. 10,000 blocks keeps well inside what it answered.
 * Re-measure with the rpc:history script (scripts/rpc-history.ts).
 */
export const RPC_HISTORY_BLOCKS: Readonly<Record<string, bigint>> = Object.freeze({
  'https://solana-rpc.publicnode.com': 10_000n,
});

/**
 * How far back each allowed endpoint lists an address's transactions
 * (getSignaturesForAddress) at `finalized`, in blocks past a transaction's
 * last valid height: the window in which a swap whose fee someone else paid
 * (its ID unknown to the browser) can be proven never to have landed, by
 * finding none of the wallet's transactions carrying its signature.
 * Empty today, so such a swap ends in "couldn't confirm" rather than
 * "nothing left your wallet". PublicNode, measured 8 Dec 2026 with
 * scripts/rpc-address-history.ts: found at 500, 5,000, 20,000, 100,000 and
 * 400,000 slots; not found at 2,000,000. Adding an origin turns that
 * verdict on, so it needs its own review (features/swap/README.md).
 */
export const RPC_ADDRESS_HISTORY_BLOCKS: Readonly<Record<string, bigint>> = Object.freeze({});

/** The address history window of the endpoint at `url`, or null when it states none. */
export function addressHistoryWindowOf(url: string): bigint | null {
  if (!URL.canParse(url)) return null;
  const { origin } = new URL(url);
  return Object.hasOwn(RPC_ADDRESS_HISTORY_BLOCKS, origin)
    ? (RPC_ADDRESS_HISTORY_BLOCKS[origin] ?? null)
    : null;
}

/** The history window of the endpoint at `url`, or null when it states none. */
export function historyWindowOf(url: string): bigint | null {
  if (!URL.canParse(url)) return null;
  const { origin } = new URL(url);
  return Object.hasOwn(RPC_HISTORY_BLOCKS, origin) ? (RPC_HISTORY_BLOCKS[origin] ?? null) : null;
}

/** How many accounts a node reads in one getMultipleAccounts (Agave's MAX_MULTIPLE_ACCOUNTS). */
const ACCOUNTS_PER_READ = 100;

/**
 * Endpoints that read fewer. PublicNode refuses more than 10 (HTTP 403, "A
 * maximum of 10 accounts is allowed", measured 11 Dec 2026), and most swaps
 * write to more. json-rpc.ts splits a longer read into calls it allows.
 */
const FEWER_ACCOUNTS_PER_READ: Readonly<Record<string, number>> = Object.freeze({
  'https://solana-rpc.publicnode.com': 10,
});

/** How many accounts the endpoint at `url` reads in one call. */
export function accountsPerRead(url: string): number {
  const origin = URL.canParse(url) ? new URL(url).origin : '';
  return Object.hasOwn(FEWER_ACCOUNTS_PER_READ, origin)
    ? (FEWER_ACCOUNTS_PER_READ[origin] ?? ACCOUNTS_PER_READ)
    : ACCOUNTS_PER_READ;
}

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
 * The configured list, or empty when it cannot be used: more than three
 * entries, or any entry that is not a safe https URL. One malformed entry
 * voids the whole configured list. A disallowed origin is dropped here, and
 * an empty result is not yet the fallback.
 */
function configuredRpcUrls(raw: string): readonly string[] {
  const entries = raw.split(',').map((entry) => entry.trim());
  if (entries.length > MAX_SOLANA_RPC_URLS) return [];
  if (entries.some((entry) => endpointOf(entry) === null)) return [];
  return allowedRpcUrls(entries);
}

/**
 * The endpoints to try, in order. Unset or blank: PublicNode's. A list is
 * comma-separated, at most three. Any malformed entry voids the configured
 * list, and a malformed entry is never itself included. An entry on an
 * origin outside ALLOWED_RPC_ORIGINS is dropped. When that leaves nothing,
 * the compiled default is used, so a bad variable cannot leave an exit with
 * no node to read. The variable's text is never logged: it can hold a key.
 */
export function readSolanaRpcUrls(env: RpcEnvSource): readonly string[] {
  const raw = env[SOLANA_RPC_URLS_ENV]?.trim() ?? '';
  if (raw === '') return DEFAULT_SOLANA_RPC_URLS;
  const configured = configuredRpcUrls(raw);
  return configured.length === 0 ? DEFAULT_SOLANA_RPC_URLS : configured;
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
