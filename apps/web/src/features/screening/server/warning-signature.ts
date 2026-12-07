import 'server-only';
import { createHash } from 'node:crypto';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { SanctionsList } from '../sanctions-list';
import type { RefreshWarning } from './refresh';

/**
 * A short fingerprint of a list's content: its publication, counts and
 * addresses, not its fetch time. 16 hex characters: enough to tell two
 * lists apart, too short to be mistaken for an address in a log.
 */
export function listFingerprint(list: SanctionsList): string {
  const content = JSON.stringify([
    list.publishedOn,
    list.recordCount,
    list.digitalCurrencyAddressCount,
    list.solanaAddresses,
  ]);
  return createHash('sha256').update(content, 'utf8').digest('hex').slice(0, 16);
}

/**
 * The warnings as the store remembers them, each with what it is about, so
 * a different instance of the same warning reads as new: which mints are
 * listed ("listed_mint:USDC+USDT"), and for removed keys how many and from
 * which list ("keys_removed:1:9f86d081884c7d65"). Never an address.
 */
export function warningSignature(
  warnings: readonly RefreshWarning[],
  mints: readonly TokenSymbol[],
  removed: number,
  list: SanctionsList,
): string[] {
  return warnings.map((warning) => {
    if (warning === 'listed_mint') return `listed_mint:${[...mints].sort().join('+')}`;
    if (warning === 'keys_removed')
      return `keys_removed:${String(removed)}:${listFingerprint(list)}`;
    return warning;
  });
}
