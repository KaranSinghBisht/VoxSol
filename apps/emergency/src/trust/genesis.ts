import { fail, pass, type Check } from '../codes';
import { PUBLIC_NODE } from '../rpc/choose';

/** Mainnet's genesis hash. A pasted devnet node must not be treated as empty. */
export const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';

/** Refuses a missing answer and any genesis hash that is not mainnet. */
export function genesisDecision(hash: string | null): Check<true> {
  if (hash === null) return fail('chain_unavailable');
  if (hash !== MAINNET_GENESIS) return fail('wrong_network');
  return pass(true);
}

/** PublicNode is the free second opinion. The default node does not ask itself twice. */
export function asksPublicNode(url: string): boolean {
  return url !== PUBLIC_NODE;
}

/** The origin shown in a sentence. A second node is named beside the first. */
export function namedNodes(primary: string, second: string | null): string {
  const first = new URL(primary).origin;
  if (second === null) return first;
  return `${first} and ${new URL(second).origin}`;
}
