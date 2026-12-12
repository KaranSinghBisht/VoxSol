import type { Address } from '@solana/kit';
import type { RawAccount } from '@voxsol/solana/observe';
import { sameBytes } from './bytes';
import type { GateCode } from './constants';

/** The pin, as the gate hears it. The reader lives outside the gate. */
export type SetupPin =
  | { readonly ok: true; readonly slot: bigint }
  | { readonly ok: false; readonly problem: 'pin_mismatch' | 'unavailable' };

/** The config bytes in a snapshot, or null when that address has no account. */
export function onChainConfig(
  addresses: readonly Address[],
  accounts: readonly (RawAccount | null)[],
  config: Address,
): Uint8Array | null {
  const index = addresses.indexOf(config);
  const account = index < 0 ? null : (accounts[index] ?? null);
  return account === null ? null : Uint8Array.from(account.data);
}

/**
 * The first step needs an absent config. Every later step needs the bytes
 * the previous step left, so a skipped step is not signed.
 */
export function configReady(
  step: number,
  previous: Uint8Array | null,
  onChain: Uint8Array | null,
): GateCode | null {
  if (step === 0) return previous === null && onChain === null ? null : 'step_not_landed';
  if (previous === null || onChain === null) return 'step_not_landed';
  return sameBytes(previous, onChain) ? null : 'step_not_landed';
}

/**
 * A pin that does not match, or that is older than the account snapshot,
 * is not a pin for this simulation.
 */
export function pinReady(pin: SetupPin, snapshotSlot: bigint): GateCode | null {
  if (!pin.ok) return pin.problem === 'pin_mismatch' ? 'pin_mismatch' : 'chain_unavailable';
  return pin.slot < snapshotSlot ? 'pin_mismatch' : null;
}
