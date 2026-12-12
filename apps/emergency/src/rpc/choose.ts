/** PublicNode's keyless mainnet endpoint. It answers a page, and it is the default. */
export const PUBLIC_NODE = 'https://solana-rpc.publicnode.com/';

export type RpcChoice =
  | { readonly ok: true; readonly url: string; readonly origin: string }
  | { readonly ok: false; readonly code: 'rpc_rejected' };

/**
 * The node the page will call. A blank field means PublicNode. Anything else
 * must be https, with no user name, password or fragment: a pasted key may
 * sit in the path or the query, and the page keeps it only in memory.
 */
export function chooseRpc(input: string): RpcChoice {
  const trimmed = input.trim();
  const candidate = trimmed.length === 0 ? PUBLIC_NODE : trimmed;
  if (!URL.canParse(candidate)) return { ok: false, code: 'rpc_rejected' };
  const url = new URL(candidate);
  const safe =
    url.protocol === 'https:' && url.username === '' && url.password === '' && url.hash === '';
  if (!safe) return { ok: false, code: 'rpc_rejected' };
  return { ok: true, url: url.toString(), origin: url.origin };
}
