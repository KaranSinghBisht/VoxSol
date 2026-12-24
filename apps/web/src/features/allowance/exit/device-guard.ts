import type { Address } from '@solana/kit';
import { hasSpendableFunds } from '../balances';
import { SWEEP_FEE } from '../gate/sweep-check';
import type { ExitBox } from './exit-runtime';

/** A scan that has not finished is not evidence that the role is gone. */
export function scanReady(box: ExitBox): boolean {
  return box.memory.scan === 'ready';
}

/** True when this device key still holds a role on an account of this user. */
export function roleHeldByDevice(box: ExitBox, device: Address): boolean {
  return box.memory.accounts.some((account) => {
    if (account.kind !== 'ours') return false;
    return account.roles.some((role) => role.authority === device);
  });
}

/**
 * An account this version cannot read may still hold the key. So may any
 * role on an account we can read. A foreign account is someone else's.
 */
export function mayHoldKey(box: ExitBox, device: Address | null): boolean {
  return box.memory.accounts.some((account) => {
    if (account.kind === 'unreadable') return true;
    if (account.kind !== 'ours') return false;
    if (device === null) return account.roles.length > 0;
    return account.roles.some((role) => role.authority === device);
  });
}

/** A signed setup step that has not settled can still send this key its fee money. */
function setupOnItsWay(box: ExitBox): boolean {
  return box.memory.unfinished.some((row) => row.operation === 'setup');
}

/**
 * The sweep and the delete both need a ready scan that shows this key
 * holds no role, and no setup on its way to it. A scan that is not ready
 * keeps the key where it is.
 */
export function floatMayLeave(box: ExitBox, device: Address): boolean {
  return scanReady(box) && !mayHoldKey(box, device) && !setupOnItsWay(box);
}

/**
 * Fee money on this phone that no allowance needs: a setup that stopped
 * before the AI had a permission, once its own money is home. Null when there
 * is none, or while anything on this wallet could still use it.
 */
export function idleFloat(box: ExitBox): bigint | null {
  const { accounts, corrupt, deviceAddress, floatLamports, phase, unfinished } = box.memory;
  if (deviceAddress === null || floatLamports === null || floatLamports <= SWEEP_FEE) return null;
  if (phase !== 'idle' || corrupt || unfinished.length > 0) return null;
  if (!floatMayLeave(box, deviceAddress)) return null;
  const ours = accounts.filter((account) => account.kind === 'ours');
  const empty = ours.every(
    ({ hasRoles, balances }) => !hasRoles && balances !== null && !hasSpendableFunds(balances),
  );
  return ours.length > 0 && empty ? floatLamports : null;
}

/**
 * The key being on this phone is news only when no live role holds it.
 * Without an address, any role might be that key, so the sentence stays down.
 * An account we cannot read is treated the same way.
 */
export function keyRemainIsNews(box: ExitBox, device: Address | null): boolean {
  if (!scanReady(box)) return false;
  return !mayHoldKey(box, device);
}
