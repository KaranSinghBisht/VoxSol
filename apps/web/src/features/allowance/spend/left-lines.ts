import type { AllowanceView, RoleView, TokenView } from '@voxsol/allowance';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import { ALLOWANCE_TOKENS } from '../constants';

/** One token on one non-root role. Pay and trade are not added together. */
export interface SpendLeftLine {
  readonly roleId: number;
  /** A role with contacts pays people; one without swaps. Said above its lines. */
  readonly use: 'pay' | 'trade';
  readonly symbol: TokenSymbol;
  readonly today: TokenView;
  readonly total: bigint | null;
  readonly decimals: number;
}

/** What each non-root role may still spend, one line per token on that role. */
export function spendLeft(view: AllowanceView): SpendLeftLine[] {
  const lines: SpendLeftLine[] = [];
  for (const role of view.roles) {
    if (role.id === 0) continue;
    pushRole(lines, role);
  }
  return lines;
}

function pushRole(lines: SpendLeftLine[], role: RoleView): void {
  for (const token of role.tokens) {
    const known = ALLOWANCE_TOKENS.find((item) => item.mint === token.mint);
    if (known === undefined) continue;
    lines.push({
      roleId: role.id,
      use: role.contacts.length > 0 ? 'pay' : 'trade',
      symbol: known.symbol,
      today: token,
      total: token.total,
      decimals: known.decimals,
    });
  }
}
