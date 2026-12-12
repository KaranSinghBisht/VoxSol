import { getAddressDecoder, type Address } from '@solana/kit';
import { WRAPPED_SOL_MINT, type PlannedTransaction, type SetupInput } from '@voxsol/allowance';
import { SYSTEM_PROGRAM } from '@voxsol/solana/check';
import type { RawAccount } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { expectedSetupStep } from '../gate/setup-expected';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));

function account(lamports: bigint, data: Uint8Array): RawAccount {
  return { lamports, programOwner: SYSTEM_PROGRAM, executable: false, data };
}

describe('wrapped SOL already at the address', () => {
  it('credits the wrap plus lamports that were sitting beyond the rent', async () => {
    const rent = 1_000n;
    const config = addr(5);
    const wallet = addr(6);
    const wrapped = addr(7);
    const before = new Map<Address, RawAccount | null>([
      [config, null],
      [wrapped, account(rent + 7n, new Uint8Array())],
    ]);
    const after = new Map<Address, RawAccount | null>([
      [config, account(rent, new Uint8Array(8))],
      [wrapped, account(rent + 7n + 5n, new Uint8Array(8))],
    ]);
    const planned = {
      effects: [{ kind: 'wrap_sol', account: wrapped, lamports: 5n }],
    } as unknown as PlannedTransaction;
    const setup = { main: wallet, device: addr(8), id: new Uint8Array(32) } as SetupInput;
    const expected = await expectedSetupStep({
      planned,
      setup,
      config,
      wallet,
      before,
      after,
      chain: {
        getMinimumBalanceForRentExemption: () =>
          Promise.resolve({ ok: true as const, value: rent }),
      },
    });
    expect(expected?.tokens.find((token) => token.mint === WRAPPED_SOL_MINT)?.amount).toBe(12n);
  });
});
