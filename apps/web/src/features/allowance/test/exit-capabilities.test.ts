import { Permission, type AllowanceView, type RoleView } from '@voxsol/allowance';
import { describe, expect, it } from 'vitest';
import { ALLOWANCE_TOKENS } from '../constants';
import { capabilitiesOf } from '../exit/exit-capabilities';

function role(over: Partial<RoleView> = {}): RoleView {
  return {
    id: 1,
    authorityType: 0,
    authority: null,
    programs: [],
    tokens: [],
    contacts: [],
    otherPermissions: [],
    ...over,
  };
}

function view(roles: readonly RoleView[]): AllowanceView {
  return {
    root: null,
    rentClaimer: null,
    nextRoleId: 1,
    roles,
    tailKinds: [],
    slot: 0n,
  };
}

describe('capabilitiesOf', () => {
  it('says All can do anything, and skips the root role', () => {
    expect(capabilitiesOf(view([role({ otherPermissions: [Permission.All] })]))).toEqual([
      { kind: 'all' },
    ]);
    expect(capabilitiesOf(view([role({ id: 0, otherPermissions: [Permission.All] })]))).toEqual([]);
  });

  it('names a token from what is left now, and does not invent a SOL amount', () => {
    const usdc = ALLOWANCE_TOKENS.find((token) => token.symbol === 'USDC');
    if (usdc === undefined) throw new Error('usdc');
    expect(
      capabilitiesOf(
        view([
          role({
            tokens: [{ mint: usdc.mint, window: null, total: 5n, leftNow: 5n, risesAt: null }],
          }),
        ]),
      ),
    ).toEqual([{ kind: 'spend', symbol: 'USDC', baseUnits: 5n }]);
    expect(capabilitiesOf(view([role({ otherPermissions: [Permission.SolLimit] })]))).toEqual([
      { kind: 'spend', symbol: 'SOL', baseUnits: null },
    ]);
  });
});
