import type { Address } from '@solana/kit';
import { JUPITER_PROGRAM_ADDRESS, Permission, type RoleView } from '@voxsol/allowance';
import { formatAmount, shortAddress } from './format';
import { tokenByMint } from './tokens';
import type { AllowanceBalances, StuckHolding } from './balances';

export interface RoleFact {
  readonly id: number;
  readonly root: boolean;
  readonly all: boolean;
  readonly manage: boolean;
  readonly programs: readonly string[];
  readonly tokens: readonly NamedAmount[];
  readonly contacts: readonly NamedPay[];
}

export interface NamedAmount {
  readonly name: string;
  readonly amount: string;
}

export interface NamedPay extends NamedAmount {
  readonly to: string;
}

export interface HoldingFact extends NamedAmount {
  readonly kind: 'sol' | 'token' | 'wrapped';
}

export interface StuckFact extends NamedAmount {
  readonly reason: StuckHolding['reason'];
}

function tokenName(mint: Address): { readonly name: string; readonly decimals: number } {
  const known = tokenByMint(mint);
  if (known !== null) return { name: known.symbol, decimals: known.decimals };
  return { name: shortAddress(mint), decimals: 0 };
}

function amountOf(mint: Address, amount: bigint): NamedAmount {
  const token = tokenName(mint);
  const text =
    token.decimals === 0 ? `${amount.toString()} base units` : formatAmount(amount, token.decimals);
  return { name: token.name, amount: text };
}

/** What one role can do, from the account. Amounts are what is left now. */
export function roleFact(role: RoleView): RoleFact {
  return {
    id: role.id,
    root: role.id === 0,
    all: role.otherPermissions.includes(Permission.All),
    manage: role.otherPermissions.includes(Permission.ManageAuthority),
    programs: role.programs.map((program) =>
      program === JUPITER_PROGRAM_ADDRESS ? 'Jupiter' : shortAddress(program),
    ),
    tokens: role.tokens.map((token) => amountOf(token.mint, token.leftNow)),
    contacts: role.contacts.map((contact) => ({
      ...amountOf(contact.mint, contact.leftNow),
      to: shortAddress(contact.destination),
    })),
  };
}

export function holdingFacts(balances: AllowanceBalances): readonly HoldingFact[] {
  const rows: HoldingFact[] = [
    { kind: 'sol', name: 'SOL', amount: formatAmount(balances.walletLamports, 9) },
  ];
  if (balances.wrappedSol !== null) {
    rows.push({
      kind: 'wrapped',
      name: 'SOL',
      amount: formatAmount(balances.wrappedSol.lamports, 9),
    });
  }
  for (const token of balances.tokens) {
    const named = amountOf(token.mint, token.amount);
    rows.push({ kind: 'token', name: named.name, amount: named.amount });
  }
  return rows;
}

export function stuckFacts(balances: AllowanceBalances): readonly StuckFact[] {
  return balances.stuck.map((stuck) => ({
    ...amountOf(stuck.mint, stuck.amount),
    reason: stuck.reason,
  }));
}

export function rentSol(balances: AllowanceBalances): string {
  return formatAmount(balances.rentExemptMinimum, 9);
}
