import 'server-only';
import { isSolanaAddress } from '@voxsol/intents/address';
import { decodeEntities, stripInvisible } from './xml-text';

/**
 * A second reading that doesn't depend on the file's structure: every run
 * of base58 characters anywhere in the text that is a valid Solana address
 * (32 to 44 characters decoding to exactly 32 bytes). In the file of 2 Dec
 * 2026 there are exactly four, all inside <idNumber>, the same four the
 * parser finds. The list keeps the union of both readings (fetch-list.ts),
 * so a format change that hides an address from the parser (a renamed label
 * or element, a new wrapper) can't produce a list that is missing it.
 *
 * A run is taken whole: a longer run (a Monero address, say) is not cut up
 * into candidates, since some 32 to 44 character slice of almost any long
 * run decodes to 32 bytes. Comments and CDATA markers are removed, entities
 * decoded and invisible formatting characters removed first, as the parser
 * does, so an address written that way is seen too. A run inside another
 * chain's address can still decode to 32 bytes (a Stellar address split at
 * an I or an O, say); it then joins the list, which only blocks more.
 */

const BASE58_RUN = /[1-9A-HJ-NP-Za-km-z]{32,}/g;
const MARKUP_AROUND_TEXT = /<!--[\s\S]*?-->|<!\[CDATA\[|\]\]>/g;

/** Every Solana address in the text, sorted, without duplicates. */
export function documentSolanaKeys(xml: string): string[] {
  const text = stripInvisible(decodeEntities(xml.replace(MARKUP_AROUND_TEXT, '')));
  const keys = new Set<string>();
  for (const [run] of text.matchAll(BASE58_RUN)) {
    if (isSolanaAddress(run)) keys.add(run);
  }
  return [...keys].sort();
}

/** Both sorted lists merged: sorted, without duplicates. */
export function unionOfKeys(a: readonly string[], b: readonly string[]): string[] {
  return [...new Set([...a, ...b])].sort();
}

/** True when the two sorted lists hold the same addresses. */
export function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}
