import { encodeActions, type PlannedTransaction, type SwigAction } from '@voxsol/allowance';

/** Swig's header, then each role, then the rent-claimer tail. */
const HEADER_BYTES = 48;
/** A role's position (16) and its Ed25519 authority (32), before the actions. */
const ROLE_PREFIX_BYTES = 48;
/** One tail entry: an 8-byte header and the 32-byte rent claimer. */
const RENT_CLAIMER_BYTES = 40;

function roleBytes(actions: readonly SwigAction[]): number {
  return ROLE_PREFIX_BYTES + encodeActions(actions).length;
}

/**
 * Data length of the finished config. The root is the All role the plan's
 * create instruction writes; every later role and the rent claimer come
 * from the plan. The length is not a measurement from one LiteSVM run.
 */
export function configBytesOf(transactions: readonly PlannedTransaction[]): number {
  let bytes = HEADER_BYTES + roleBytes([{ kind: 'all' }]);
  let claimer = false;
  for (const tx of transactions) {
    for (const effect of tx.effects) {
      if (effect.kind === 'add_role') bytes += roleBytes(effect.actions);
      if (effect.kind === 'set_rent_claimer') claimer = true;
    }
  }
  return claimer ? bytes + RENT_CLAIMER_BYTES : bytes;
}
