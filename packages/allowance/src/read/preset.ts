// Is the allowance on the chain the one VoxSol set up for this user? The app
// refuses to use an allowance that is not: a root other than the main wallet,
// a missing rent claimer, a role it did not create, a device key it does not
// hold, a program, cap, window or contact it did not set, or a total above
// what was set. Counters may differ (spending lowers them); a total may be
// lower than the preset, never higher. The roles are found by what they
// hold, not by id: a role that was removed and added back has a new id.

import type { Address } from '@solana/kit';

import { Permission } from '../actions';
import {
  JUPITER_PROGRAM_ADDRESS,
  resolveRecipients,
  TOKEN_PROGRAM_ADDRESS,
  type AllowancePreset,
  type PayRole,
  type ResolvedRecipient,
  type TradeRole,
} from '../presets';
import { AuthorityType } from '../program';
import { decodeSwigState, TailKind, type SwigRole, type SwigState } from '../state';
import {
  readAllowance,
  type AllowanceView,
  type ContactView,
  type RoleView,
  type TokenView,
} from './allowance';
import { freshRoleCounters, setupByteDifference } from './setup-bytes';

export const PRESET_DIFFERENCES = [
  'root_key',
  'root_permissions',
  'rent_claimer',
  'unexpected_tail',
  'unexpected_role',
  'trade_role_missing',
  'pay_role_missing',
  'device_key',
  'unexpected_permission',
  'token_missing',
  'unexpected_token',
  'window_length',
  'window_cap',
  'total_missing',
  'total_above_preset',
  'contact_missing',
  'unexpected_contact',
  'counter_not_zero',
  'total_below_preset',
] as const;

export type PresetDifferenceCode = (typeof PRESET_DIFFERENCES)[number];

export interface PresetDifference {
  readonly code: PresetDifferenceCode;
  readonly roleId?: number;
  readonly mint?: Address;
  readonly destination?: Address;
}

export type PresetMatch =
  | { readonly ok: true; readonly roles: { readonly trade: number; readonly pay: number | null } }
  | { readonly ok: false; readonly difference: PresetDifference };

type Found = PresetDifference | null;

/** The pay role with each contact's token account derived from its wallet. */
type ResolvedPay = Omit<PayRole, 'recipients'> & {
  readonly recipients: readonly ResolvedRecipient[];
};

function checkRoot(view: AllowanceView, preset: AllowancePreset): Found {
  const root = view.roles.find((r) => r.id === 0);
  if (root?.authorityType !== AuthorityType.Ed25519 || root.authority !== preset.main) {
    return { code: 'root_key', roleId: 0 };
  }
  const onlyAll =
    root.otherPermissions.length === 1 &&
    root.otherPermissions[0] === Permission.All &&
    root.programs.length + root.tokens.length + root.contacts.length === 0;
  if (!onlyAll) {
    return { code: 'root_permissions', roleId: 0 };
  }
  if (view.rentClaimer !== preset.main) {
    return { code: 'rent_claimer' };
  }
  const tailOk = view.tailKinds.every((kind) => kind === TailKind.RentClaimer);
  return tailOk ? null : { code: 'unexpected_tail' };
}

/** The device's role: its key, and nothing beyond its one program and its limits. */
function checkKey(role: RoleView, preset: AllowancePreset): Found {
  if (role.authorityType !== AuthorityType.Ed25519 || role.authority !== preset.device) {
    return { code: 'device_key', roleId: role.id };
  }
  return role.otherPermissions.length === 0 && role.programs.length === 1
    ? null
    : { code: 'unexpected_permission', roleId: role.id };
}

function checkTotal(token: TokenView, preset: bigint, roleId: number): Found {
  if (token.total === null) {
    return { code: 'total_missing', roleId, mint: token.mint };
  }
  return token.total > preset ? { code: 'total_above_preset', roleId, mint: token.mint } : null;
}

function checkTradeToken(token: TokenView, trade: TradeRole, roleId: number): Found {
  const cap = trade.caps.find((c) => c.mint === token.mint);
  const mint = token.mint;
  if (cap === undefined) {
    return { code: 'unexpected_token', roleId, mint };
  }
  const window = token.window;
  if (window?.windowSlots !== trade.windowSlots) {
    return { code: 'window_length', roleId, mint };
  }
  if (window.limit !== cap.perWindow || window.available > window.limit) {
    return { code: 'window_cap', roleId, mint };
  }
  return checkTotal(token, cap.total, roleId);
}

function checkTrade(role: RoleView, preset: AllowancePreset): Found {
  const roleId = role.id;
  const found = checkKey(role, preset);
  if (found !== null) {
    return found;
  }
  if (role.contacts.length > 0) {
    return { code: 'unexpected_contact', roleId, destination: role.contacts[0]?.destination };
  }
  for (const token of role.tokens) {
    const difference = checkTradeToken(token, preset.trade, roleId);
    if (difference !== null) {
      return difference;
    }
  }
  const missing = preset.trade.caps.find((c) => !role.tokens.some((t) => t.mint === c.mint));
  return missing === undefined ? null : { code: 'token_missing', roleId, mint: missing.mint };
}

function checkContact(contact: ContactView, pay: ResolvedPay, roleId: number): Found {
  const { mint, destination } = contact;
  const set = pay.recipients.find((r) => r.mint === mint && r.tokenAccount === destination);
  if (set === undefined) {
    return { code: 'unexpected_contact', roleId, mint, destination };
  }
  const { window } = contact;
  if (window.windowSlots !== pay.windowSlots) {
    return { code: 'window_length', roleId, mint, destination };
  }
  const capOk = window.limit === set.perWindow && window.available <= window.limit;
  return capOk ? null : { code: 'window_cap', roleId, mint, destination };
}

function checkPayTotals(role: RoleView, pay: ResolvedPay): Found {
  const roleId = role.id;
  const totals = pay.totals ?? [];
  for (const token of role.tokens) {
    const set = totals.find((t) => t.mint === token.mint);
    if (set === undefined || token.window !== null) {
      return { code: 'unexpected_token', roleId, mint: token.mint };
    }
    const difference = checkTotal(token, set.total, roleId);
    if (difference !== null) {
      return difference;
    }
  }
  const missing = totals.find((t) => !role.tokens.some((x) => x.mint === t.mint));
  return missing === undefined ? null : { code: 'total_missing', roleId, mint: missing.mint };
}

function checkPay(role: RoleView, preset: AllowancePreset, pay: ResolvedPay): Found {
  const found = checkKey(role, preset);
  if (found !== null) {
    return found;
  }
  for (const contact of role.contacts) {
    const difference = checkContact(contact, pay, role.id);
    if (difference !== null) {
      return difference;
    }
  }
  const missing = pay.recipients.find(
    (r) => !role.contacts.some((c) => c.mint === r.mint && c.destination === r.tokenAccount),
  );
  if (missing !== undefined) {
    return {
      code: 'contact_missing',
      roleId: role.id,
      mint: missing.mint,
      destination: missing.tokenAccount,
    };
  }
  return checkPayTotals(role, pay);
}

interface Sorted {
  readonly trade: RoleView | null;
  readonly pay: RoleView | null;
  readonly unexpected: RoleView | null;
}

/** Sorts the non-root roles by the one program each may call: Jupiter's, or the token program's. */
function sortRoles(view: AllowanceView, preset: AllowancePreset): Sorted {
  let trade: RoleView | null = null;
  let pay: RoleView | null = null;
  for (const role of view.roles.filter((r) => r.id !== 0)) {
    const program = role.programs[0];
    if (program === JUPITER_PROGRAM_ADDRESS && trade === null) {
      trade = role;
    } else if (program === TOKEN_PROGRAM_ADDRESS && preset.pay !== null && pay === null) {
      pay = role;
    } else {
      return { trade, pay, unexpected: role };
    }
  }
  return { trade, pay, unexpected: null };
}

function firstDifference(
  view: AllowanceView,
  preset: AllowancePreset,
  pay: ResolvedPay | null,
  roles: Sorted,
): Found {
  const root = checkRoot(view, preset);
  if (root !== null) {
    return root;
  }
  if (roles.unexpected !== null) {
    return { code: 'unexpected_role', roleId: roles.unexpected.id };
  }
  if (roles.trade === null) {
    return { code: 'trade_role_missing' };
  }
  const trade = checkTrade(roles.trade, preset);
  if (trade !== null || pay === null) {
    return trade;
  }
  return roles.pay === null ? { code: 'pay_role_missing' } : checkPay(roles.pay, preset, pay);
}

/**
 * Whether the chain holds exactly what VoxSol set up, and if not, the first
 * difference. Each contact's token account is derived from its wallet here,
 * never read from the preset.
 */
export async function matchesPreset(
  view: AllowanceView,
  preset: AllowancePreset,
): Promise<PresetMatch> {
  const pay =
    preset.pay === null
      ? null
      : { ...preset.pay, recipients: await resolveRecipients(preset.pay.recipients) };
  const roles = sortRoles(view, preset);
  const difference = firstDifference(view, preset, pay, roles);
  if (difference !== null) {
    return { ok: false, difference };
  }
  return { ok: true, roles: { trade: roles.trade?.id ?? 0, pay: roles.pay?.id ?? null } };
}

export interface SetupStepRoles {
  readonly trade: boolean;
  readonly pay: boolean;
}

export type SetupStepMatch =
  | {
      readonly ok: true;
      readonly roles: { readonly trade: number | null; readonly pay: number | null };
    }
  | { readonly ok: false; readonly difference: PresetDifference };

function classifyStep(view: AllowanceView): Sorted {
  let trade: RoleView | null = null;
  let pay: RoleView | null = null;
  for (const role of view.roles) {
    if (role.id === 0) continue;
    const program = role.programs[0];
    if (program === JUPITER_PROGRAM_ADDRESS && trade === null) {
      trade = role;
      continue;
    }
    if (program === TOKEN_PROGRAM_ADDRESS && pay === null) {
      pay = role;
      continue;
    }
    return { trade, pay, unexpected: role };
  }
  return { trade, pay, unexpected: null };
}

function storedRole(state: SwigState, role: RoleView): SwigRole | null {
  return state.roles.find((item) => item.id === role.id) ?? null;
}

function tradeStep(role: RoleView, state: SwigState, preset: AllowancePreset): Found {
  const stored = storedRole(state, role);
  if (stored === null) return { code: 'unexpected_role', roleId: role.id };
  const fresh = freshRoleCounters(stored);
  if (fresh !== null) return fresh;
  const found = checkTrade(role, preset);
  if (found !== null) return found;
  for (const token of role.tokens) {
    const cap = preset.trade.caps.find((item) => item.mint === token.mint);
    const below = cap !== undefined && token.total !== null && token.total < cap.total;
    if (below) return belowTotal(role, token.mint);
  }
  return null;
}

function belowTotal(role: RoleView, mint: Address): PresetDifference {
  return { code: 'total_below_preset', roleId: role.id, mint };
}

function payStep(
  role: RoleView,
  preset: AllowancePreset,
  pay: ResolvedPay,
  state: SwigState,
): Found {
  const stored = storedRole(state, role);
  if (stored === null) return { code: 'unexpected_role', roleId: role.id };
  const fresh = freshRoleCounters(stored);
  if (fresh !== null) return fresh;
  const found = checkPay(role, preset, pay);
  if (found !== null) return found;
  const totals = pay.totals ?? [];
  for (const token of role.tokens) {
    const set = totals.find((item) => item.mint === token.mint);
    const below = set !== undefined && token.total !== null && token.total < set.total;
    if (below) return belowTotal(role, token.mint);
  }
  return null;
}

function unexpected(roleId: number): PresetDifference {
  return { code: 'unexpected_role', roleId };
}

function stepDifference(
  preset: AllowancePreset,
  expected: SetupStepRoles,
  pay: ResolvedPay | null,
  roles: Sorted,
  state: SwigState,
): Found {
  if (roles.unexpected !== null) return unexpected(roles.unexpected.id);
  if (!expected.trade && roles.trade !== null) return unexpected(roles.trade.id);
  if (expected.trade && roles.trade === null) return { code: 'trade_role_missing' };
  if (expected.trade && roles.trade !== null) {
    const trade = tradeStep(roles.trade, state, preset);
    if (trade !== null) return trade;
  }
  if (expected.pay && pay === null) return { code: 'pay_role_missing' };
  if (!expected.pay && roles.pay !== null) return unexpected(roles.pay.id);
  if (expected.pay && roles.pay === null) return { code: 'pay_role_missing' };
  if (expected.pay && roles.pay !== null && pay !== null) {
    const paid = payStep(roles.pay, preset, pay, state);
    if (paid !== null) return paid;
  }
  return null;
}

/**
 * Whether this setup transaction's post-state is the preset so far.
 * The account is read at slot 0, so available is the stored current and
 * windowStart is the stored lastReset. A role that should exist must store
 * current equal to its limit, lastReset 0, a window longer than zero, and
 * every total equal to the preset. A role that should not exist yet must not.
 * matchesPreset still allows a spent counter and a lower total; this does not.
 */
export async function matchesSetupStep(
  data: Uint8Array,
  preset: AllowancePreset,
  expected: SetupStepRoles,
): Promise<SetupStepMatch> {
  const shaped = setupByteDifference(data);
  if (shaped !== null) return { ok: false, difference: shaped };
  const view = readAllowance(data, 0n);
  const root = checkRoot(view, preset);
  if (root !== null) return { ok: false, difference: root };
  const pay =
    preset.pay === null
      ? null
      : { ...preset.pay, recipients: await resolveRecipients(preset.pay.recipients) };
  const roles = classifyStep(view);
  const difference = stepDifference(preset, expected, pay, roles, decodeSwigState(data));
  if (difference !== null) return { ok: false, difference };
  const tradeId = expected.trade ? (roles.trade?.id ?? null) : null;
  const payId = expected.pay ? (roles.pay?.id ?? null) : null;
  return { ok: true, roles: { trade: tradeId, pay: payId } };
}
