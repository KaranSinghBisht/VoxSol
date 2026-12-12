import { readAllowance } from '@voxsol/allowance';
import { fail, pass, type Check } from '../codes';

function allowanceOf(data: Uint8Array) {
  try {
    return readAllowance(data, 0n);
  } catch {
    return null;
  }
}

function sameRoles(
  left: readonly { readonly id: number }[],
  right: readonly { readonly id: number }[],
): boolean {
  return left.length === right.length && left.every((role, index) => role.id === right[index]?.id);
}

/** The plan depends on the root, the rent claimer, and the role ids, not on a spend counter. */
export function configUnchanged(row: Uint8Array, before: Uint8Array): Check<true> {
  const left = allowanceOf(row);
  const right = allowanceOf(before);
  if (left === null || right === null) return fail('config_changed');
  const same =
    left.root === right.root &&
    left.rentClaimer === right.rentClaimer &&
    sameRoles(left.roles, right.roles);
  if (!same) return fail('config_changed');
  return pass(true);
}
