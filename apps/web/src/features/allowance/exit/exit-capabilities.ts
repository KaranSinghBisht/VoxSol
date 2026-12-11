import type { Address } from '@solana/kit';
import { Permission, type AllowanceView, type RoleView } from '@voxsol/allowance';
import { ALLOWANCE_TOKENS } from '../constants';

/**
 * What a role can do, from the allowance view the chain read produced.
 * Role 0 is the person's own key and is left out. A SOL limit has no amount
 * on the view, so none is invented. A token amount is `leftNow`.
 */

export type Capability =
  | { readonly kind: 'all' }
  | {
      readonly kind: 'spend';
      readonly symbol: 'SOL' | 'USDC' | 'USDT';
      readonly baseUnits: bigint | null;
    }
  | { readonly kind: 'program' }
  | { readonly kind: 'contact' }
  | { readonly kind: 'other' };

const LISTED: ReadonlySet<number> = new Set([
  Permission.All,
  Permission.SolLimit,
  Permission.SolRecurringLimit,
  Permission.Program,
  Permission.ProgramAll,
  Permission.TokenLimit,
  Permission.TokenRecurringLimit,
  Permission.TokenRecurringDestinationLimit,
]);

function spendsSol(role: RoleView): boolean {
  return (
    role.otherPermissions.includes(Permission.SolLimit) ||
    role.otherPermissions.includes(Permission.SolRecurringLimit)
  );
}

function tokenSpends(role: RoleView): Capability[] {
  const lines: Capability[] = [];
  for (const token of role.tokens) {
    const known = ALLOWANCE_TOKENS.find((item) => item.mint === token.mint);
    if (known === undefined || known.symbol === 'SOL') continue;
    lines.push({ kind: 'spend', symbol: known.symbol, baseUnits: token.leftNow });
  }
  return lines;
}

function fromRole(role: RoleView): Capability[] {
  if (role.id === 0) return [];
  if (role.otherPermissions.includes(Permission.All)) return [{ kind: 'all' }];
  const lines: Capability[] = [];
  if (spendsSol(role)) lines.push({ kind: 'spend', symbol: 'SOL', baseUnits: null });
  lines.push(...tokenSpends(role));
  if (role.programs.length > 0 || role.otherPermissions.includes(Permission.ProgramAll)) {
    lines.push({ kind: 'program' });
  }
  if (role.contacts.length > 0) lines.push({ kind: 'contact' });
  if (role.otherPermissions.some((permission) => !LISTED.has(permission))) {
    lines.push({ kind: 'other' });
  }
  return lines;
}

function keyOf(item: Capability): string {
  if (item.kind !== 'spend') return item.kind;
  const amount = item.baseUnits === null ? '' : item.baseUnits.toString();
  return `spend:${item.symbol}:${amount}`;
}

function unique(items: readonly Capability[]): Capability[] {
  const seen = new Set<string>();
  const lines: Capability[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(item);
  }
  return lines;
}

/** One line per distinct thing the non-root roles can do. `All` covers that whole role. */
export function capabilitiesOf(view: AllowanceView): readonly Capability[] {
  const lines: Capability[] = [];
  for (const role of view.roles) lines.push(...fromRole(role));
  return unique(lines);
}

/** One non-root role: whose key it is, and what that role can do. */
export interface RoleFact {
  readonly id: number;
  readonly authority: Address | null;
  readonly capabilities: readonly Capability[];
}

/** Non-root roles, each with its own key. Role 0 is the person's own key and is left out. */
export function roleFacts(view: AllowanceView): readonly RoleFact[] {
  const facts: RoleFact[] = [];
  for (const role of view.roles) {
    if (role.id === 0) continue;
    facts.push({ id: role.id, authority: role.authority, capabilities: fromRole(role) });
  }
  return facts;
}

/** True when one of these roles is signed by the key on this device. */
export function holdsDevice(roles: readonly RoleFact[], device: Address | null): boolean {
  if (device === null) return false;
  return roles.some((role) => role.authority === device);
}

/** What the roles this device does not hold can do. A matching role is left out. */
export function capabilitiesExcept(
  roles: readonly RoleFact[],
  device: Address | null,
): readonly Capability[] {
  const lines: Capability[] = [];
  for (const role of roles) {
    if (device !== null && role.authority === device) continue;
    lines.push(...role.capabilities);
  }
  return unique(lines);
}
