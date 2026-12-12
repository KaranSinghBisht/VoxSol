import type { Address } from '@solana/kit';
import type { Chain } from '../chain/client';
import { fail, type Check } from '../codes';
import { confirmFinalStatus } from '../trust/final';
import { genesisDecision } from '../trust/genesis';
import { confirmFound, findAllowances, type Found } from './find';

async function agreedAccounts(
  session: Address,
  chain: Chain,
  second: Chain | null,
): Promise<Check<Found>> {
  const found = await findAllowances(session, chain);
  if (!found.ok) return fail('unconfirmed');
  if (second === null) return found;
  const again = await findAllowances(session, second);
  if (!again.ok) return fail('unconfirmed');
  return confirmFound(found.value, again.value);
}

/**
 * Before the page says final or stopped, both the signature and the accounts
 * have to agree. PublicNode, when it was asked, has to agree too.
 */
export async function confirmSettled(
  session: Address,
  chain: Chain,
  second: Chain | null,
  signature: string,
): Promise<Check<Found>> {
  const network = genesisDecision(await chain.genesis());
  if (!network.ok) return fail('unconfirmed');
  if (second !== null) {
    const otherNetwork = genesisDecision(await second.genesis());
    if (!otherNetwork.ok) return fail('unconfirmed');
  }
  const chosen = await chain.signature(signature);
  const other = second === null ? 'same' : await second.signature(signature);
  const final = confirmFinalStatus(chosen, other);
  if (!final.ok) return final;
  return agreedAccounts(session, chain, second);
}
