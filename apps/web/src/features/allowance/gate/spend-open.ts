import { checkStoredCaps, matchesPreset } from '@voxsol/allowance';
import type { GateCode } from './constants';
import { journalAllows } from './journal';
import { pinReady } from './setup-landed';
import type { SpendDeps, SpendLoaded, SpendRefusal } from './spend-types';

export interface OpenedSpend {
  readonly ok: true;
  readonly loaded: SpendLoaded;
  readonly roles: { readonly trade: number; readonly pay: number | null };
}

/** The account must be this browser's preset. The role ids come from that match. */
export async function openSpend(
  deps: SpendDeps,
  operation: 'pay' | 'trade',
): Promise<OpenedSpend | SpendRefusal> {
  const allowed = await journalAllows(deps.journal, deps.userId, operation, deps.delay);
  if (!allowed.ok) return { ok: false, code: allowed.code };
  const loaded = await deps.load();
  if (loaded === null) return { ok: false, code: 'chain_unavailable' };
  const pin = pinReady(loaded.pin, loaded.slot);
  if (pin !== null) return { ok: false, code: pin };
  const match = await matchesPreset(loaded.view, loaded.preset);
  if (!match.ok) return { ok: false, code: match.difference.code };
  const stored = checkStoredCaps(loaded.bytes);
  if (!stored.ok) return { ok: false, code: stored.difference.code };
  return { ok: true, loaded, roles: match.roles };
}

/** A caller or a server may name a role. It is refused when it is not the matched one. */
export function refuseClaim(roleId: number, claimedRole: number | undefined): GateCode | null {
  if (claimedRole !== undefined && claimedRole !== roleId) return 'wrong_role';
  return null;
}
