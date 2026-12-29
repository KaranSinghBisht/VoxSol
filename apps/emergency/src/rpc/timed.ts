import {
  createDefaultRpcTransport,
  createSolanaRpcFromTransport,
  mainnet,
  type RpcTransport,
} from '@solana/kit';

/** A node that has said nothing for this long will not: the page says so instead of waiting for ever. */
export const ANSWER_WITHIN_MS = 10_000;

/**
 * Solana's calls over this node, each given up after `within` milliseconds.
 * It rejects then, which the page reads as no answer. For a transaction that
 * was sent, that is never read as "not sent" (wallet/submit.ts).
 */
export function openRpc(url: string, within = ANSWER_WITHIN_MS) {
  const transport = createDefaultRpcTransport({ url: mainnet(url) });
  const timed: RpcTransport = (request) => {
    const limit = AbortSignal.timeout(within);
    const signal = request.signal === undefined ? limit : AbortSignal.any([request.signal, limit]);
    return transport({ ...request, signal });
  };
  // The type also says which cluster it is, which wrapping it does not change.
  return createSolanaRpcFromTransport(timed as typeof transport);
}
