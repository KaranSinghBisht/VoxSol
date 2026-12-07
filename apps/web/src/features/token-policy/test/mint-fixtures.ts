import { readFileSync } from 'node:fs';

/**
 * Mint accounts as Solana mainnet returned them on 7 Dec 2026: the `value`
 * of getAccountInfo with `encoding: "jsonParsed"` and `commitment:
 * "finalized"`, through the public RPC at api.mainnet-beta.solana.com.
 * PayPal USD is not a beta token; it is here as a real Token-2022 mint with
 * a permanent delegate, a transfer fee and a transfer hook.
 */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8'));
}

export const MINT_ACCOUNTS = {
  wsol: fixture('wsol-mint'),
  usdc: fixture('usdc-mint'),
  usdt: fixture('usdt-mint'),
  pyusd: fixture('pyusd-mint'),
} as const;

/** A copy of a fixture with `edit` applied to its parsed mint info. */
export function withInfo(account: unknown, edit: (info: Record<string, unknown>) => void): unknown {
  const copy = structuredClone(account) as { data: { parsed: { info: Record<string, unknown> } } };
  edit(copy.data.parsed.info);
  return copy;
}
