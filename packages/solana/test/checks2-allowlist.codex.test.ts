import { describe, expect, it } from 'vitest';
import { ALLOWED_INSTRUCTIONS, checkInstructions } from '../src/check/index';
import { decodeTransaction } from '../src/decode/index';
import { WALLET, limit, price, transferSol } from './helpers/instructions';
import { NO_TABLES, wireOf } from './helpers/transactions';

describe('the documented instruction sets', () => {
  it('keeps the common instructions and the two action-specific sets explicit', () => {
    const common = [
      'compute_budget.set_compute_unit_limit',
      'compute_budget.set_compute_unit_price',
      'system.transfer',
      'associated_token.create_idempotent',
    ];
    expect([...ALLOWED_INSTRUCTIONS.send].sort()).toEqual(
      [...common, 'token.transfer_checked', 'token_2022.transfer_checked'].sort(),
    );
    expect([...ALLOWED_INSTRUCTIONS.swap].sort()).toEqual(
      [
        ...common,
        'token.sync_native',
        'token.close_account',
        'jupiter.route_v2',
        'jupiter.shared_accounts_route_v2',
        'order_engine.fill',
      ].sort(),
    );
  });

  it.each([
    { microLamports: 5n, expected: 7n },
    { microLamports: 6n, expected: 9n },
  ])(
    'prices the maximum compute limit at $microLamports micro-lamports',
    async ({ microLamports, expected }) => {
      const wire = wireOf(WALLET, [limit(1_400_000), price(microLamports), transferSol()]);
      const decoded = await decodeTransaction(wire, NO_TABLES);
      if (!decoded.ok) throw new Error(decoded.reason);
      const result = checkInstructions(decoded.value, 'send');
      if (!result.ok) throw new Error(result.reason);
      expect(result.value.computeBudget).toEqual({
        unitLimit: 1_400_000,
        unitPrice: microLamports,
        priorityFee: expected,
      });
    },
  );
});
