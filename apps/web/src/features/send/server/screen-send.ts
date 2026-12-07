import 'server-only';
import type { Address } from '@solana/kit';
import {
  screeningLogFields,
  type ScreenedParty,
  type ScreeningVerdict,
} from '@/features/screening/screen';
import type { SendError } from '../contract';
import type { SendServerDeps } from './deps';

type ScreenDeps = Pick<SendServerDeps, 'screen' | 'log'>;

/** The verdict, or "cannot say" when the screening itself fails. */
async function screened(
  deps: ScreenDeps,
  addresses: readonly Address[],
): Promise<ScreeningVerdict> {
  try {
    return await deps.screen(addresses);
  } catch {
    // The loader's own error could quote a connection string: the fixed reason is enough.
    return { outcome: 'cannot_say', reason: 'list_unavailable' };
  }
}

function refusalOf(
  verdict: ScreeningVerdict,
  party: ScreenedParty,
  deps: ScreenDeps,
): SendError | null {
  if (verdict.outcome === 'clear') return null;
  deps.log('send.screening_refused', screeningLogFields(party, verdict));
  if (verdict.outcome === 'cannot_say') return 'screening_unavailable';
  return party === 'own_wallet' ? 'own_wallet_blocked' : 'recipient_blocked';
}

/**
 * Screens a send (screening/screen.ts): the user's own wallet, then every
 * address it credits (the recipient, and for a token the account the
 * tokens are paid into and that account's owner). Anything but "clear"
 * refuses, and "cannot say" is its own reason. The log line names the
 * party and the list, never an address.
 */
export async function screenSend(
  deps: ScreenDeps,
  wallet: Address,
  credited: readonly Address[],
): Promise<SendError | null> {
  const own = refusalOf(await screened(deps, [wallet]), 'own_wallet', deps);
  if (own !== null) return own;
  return refusalOf(await screened(deps, credited), 'recipient', deps);
}
