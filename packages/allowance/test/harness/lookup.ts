// An address lookup table written straight into LiteSVM, like the ones
// Jupiter's /build returns. Layout (Agave's address-lookup-table program):
// a u32 state tag (1 = lookup table), deactivation_slot u64 (u64::MAX while
// active), last_extended_slot u64, last_extended_slot_start_index u8, an
// Option<Pubkey> authority (here None: frozen), u16 padding; 56 bytes, then
// the addresses.

import {
  address,
  getAddressDecoder,
  lamports,
  type Address,
  type AddressesByLookupTableAddress,
} from '@solana/kit';
import type { LiteSVM } from 'litesvm';

import { addressBytes, concatBytes, u32, u64 } from '../../src/bytes';

const LOOKUP_TABLE_PROGRAM = address('AddressLookupTab1e1111111111111111111111111');
const META_LENGTH = 56;

export function setLookupTable(
  svm: LiteSVM,
  at: Address,
  addresses: readonly Address[],
): AddressesByLookupTableAddress {
  const meta = concatBytes([
    u32(1),
    u64((1n << 64n) - 1n),
    u64(0n),
    new Uint8Array(1),
    new Uint8Array(1 + 2),
  ]);
  const padded = new Uint8Array(META_LENGTH);
  padded.set(meta);
  const data = concatBytes([padded, ...addresses.map(addressBytes)]);
  svm.setAccount({
    address: at,
    programAddress: LOOKUP_TABLE_PROGRAM,
    data,
    executable: false,
    lamports: lamports(svm.minimumBalanceForRentExemption(BigInt(data.length))),
    space: BigInt(data.length),
  });
  // Addresses become usable the slot after they were added.
  if (svm.getClock().slot === 0n) {
    svm.warpToSlot(1n);
  }
  return { [at]: [...addresses] };
}

/** Deterministic stand-in addresses for a route's pools, vaults and oracles. */
export function routeAddresses(count: number, salt: number): Address[] {
  const decoder = getAddressDecoder();
  return Array.from({ length: count }, (_, i) => {
    const bytes = new Uint8Array(32);
    bytes[0] = salt;
    bytes[1] = i;
    bytes[31] = 7;
    return decoder.decode(bytes);
  });
}
