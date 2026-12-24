import type { Address, Instruction } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { checkInstructions, type ApprovedAction } from '../src/check/index';
import { decodeTransaction } from '../src/decode/index';
import { JUPITER_AGGREGATOR_V6, JUPITER_ORDER_ENGINE, TOKEN_2022_PROGRAM } from '../src/programs';
import {
  HOSTILE,
  WALLET,
  closeAccount,
  createIdempotent,
  hex,
  jupiterRouteV2,
  limit,
  orderEngineFill,
  price,
  raw,
  syncNative,
  transferChecked,
  transferChecked2022,
  transferSol,
} from './helpers/instructions';
import { NO_TABLES, wireOf } from './helpers/transactions';

async function check(instructions: readonly Instruction[], action: ApprovedAction) {
  const decoded = await decodeTransaction(wireOf(WALLET, instructions), NO_TABLES);
  if (!decoded.ok) throw new Error(`could not decode: ${decoded.reason}`);
  return checkInstructions(decoded.value, action);
}

async function reasonFor(instructions: readonly Instruction[], action: ApprovedAction) {
  const checked = await check(instructions, action);
  return checked.ok ? 'passes' : checked.reason;
}

describe('the send allowlist', () => {
  it('passes a SOL transfer with a compute budget', async () => {
    const checked = await check([limit(), price(), transferSol()], 'send');
    if (!checked.ok) throw new Error(checked.reason);
    expect(checked.value.instructions.map((each) => each.kind)).toEqual([
      'compute_budget.set_compute_unit_limit',
      'compute_budget.set_compute_unit_price',
      'system.transfer',
    ]);
  });

  it('passes a token transfer that creates the recipient’s account', async () => {
    const checked = await check([limit(), price(), createIdempotent(), transferChecked()], 'send');
    if (!checked.ok) throw new Error(checked.reason);
    expect(checked.value.instructions.map((each) => each.kind)).toEqual([
      'compute_budget.set_compute_unit_limit',
      'compute_budget.set_compute_unit_price',
      'associated_token.create_idempotent',
      'token.transfer_checked',
    ]);
  });

  it('passes a Token-2022 TransferChecked', async () => {
    expect(await reasonFor([transferChecked2022()], 'send')).toBe('passes');
  });

  it.each([
    ['SyncNative', syncNative()],
    ['CloseAccount', closeAccount()],
    ['a Jupiter route', jupiterRouteV2()],
    ['an order-engine fill', orderEngineFill()],
  ])('refuses %s, which only a swap needs', async (_label, instruction) => {
    expect(await reasonFor([transferSol(), instruction], 'send')).toBe('instruction_not_allowed');
  });
});

describe('instructions refused by name, for every action', () => {
  describe.each(['send', 'swap'] as const)('in a %s', (action) => {
    it.each(HOSTILE)('refuses %s', async (_label, instruction) => {
      expect(await reasonFor([transferSol(), instruction], action)).toBe('instruction_not_allowed');
    });

    it.each([22, 25, 26, 27, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44])(
      'refuses Token-2022 extension instruction %i',
      async (discriminator) => {
        const extension = raw(TOKEN_2022_PROGRAM, [discriminator, 0, 0, 0, 0, 0, 0, 0, 0], 3);
        expect(await reasonFor([extension], action)).toBe('instruction_not_allowed');
      },
    );

    it.each([
      [
        'BPF Upgradeable Loader Upgrade',
        'BPFLoaderUpgradeab1e11111111111111111111111',
        [3, 0, 0, 0],
      ],
      [
        'BPF Upgradeable Loader SetAuthority',
        'BPFLoaderUpgradeab1e11111111111111111111111',
        [4, 0, 0, 0],
      ],
      ['BPF Loader 2', 'BPFLoader2111111111111111111111111111111111', [0, 0, 0, 0]],
      ['BPF Loader 1', 'BPFLoader1111111111111111111111111111111111', [0, 0, 0, 0]],
      ['Loader v4', 'LoaderV411111111111111111111111111111111111', [0, 0, 0, 0]],
      ['an unknown program', 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo', [104, 105]],
    ])('refuses %s as an unknown program', async (_label, program, data) => {
      const instruction = raw(program as Address, data, 2);
      expect(await reasonFor([transferSol(), instruction], action)).toBe('program_not_allowed');
    });
  });
});

describe('exact shapes', () => {
  it('refuses a System transfer with an extra account', async () => {
    const instruction = transferSol();
    const padded = { ...instruction, accounts: [...instruction.accounts, instruction.accounts[1]] };
    expect(await reasonFor([padded as Instruction], 'send')).toBe('instruction_not_allowed');
  });

  it('refuses a TransferChecked with trailing data', async () => {
    const instruction = transferChecked();
    const padded = { ...instruction, data: Uint8Array.from([...instruction.data, 0]) };
    expect(await reasonFor([padded], 'send')).toBe('instruction_not_allowed');
  });

  it('passes SyncNative with its account alone or with the Rent sysvar', async () => {
    const instruction = syncNative();
    const alone = { ...instruction, accounts: instruction.accounts.slice(0, 1) };
    expect(instruction.accounts[1].address).toBe('SysvarRent111111111111111111111111111111111');
    expect(await reasonFor([alone as Instruction], 'swap')).toBe('passes');
    expect(await reasonFor([instruction], 'swap')).toBe('passes');
  });

  it('refuses SyncNative whose second account is not the Rent sysvar', async () => {
    const instruction = syncNative();
    const other = {
      ...instruction,
      accounts: [instruction.accounts[0], { ...instruction.accounts[0], address: WALLET }],
    };
    expect(await reasonFor([other as Instruction], 'swap')).toBe('instruction_not_allowed');
  });

  it('refuses a TransferChecked with a multisig signer after the authority', async () => {
    const instruction = transferChecked();
    const padded = { ...instruction, accounts: [...instruction.accounts, instruction.accounts[0]] };
    expect(await reasonFor([padded as Instruction], 'send')).toBe('instruction_not_allowed');
  });
});

describe('the swap allowlist', () => {
  it('passes a Metis route that wraps and unwraps SOL', async () => {
    const instructions = [
      limit(),
      price(),
      createIdempotent(WALLET),
      transferSol(),
      syncNative(),
      jupiterRouteV2(),
      closeAccount(),
    ];
    expect(await reasonFor(instructions, 'swap')).toBe('passes');
  });

  it('passes an order-engine fill', async () => {
    expect(await reasonFor([limit(), price(), orderEngineFill()], 'swap')).toBe('passes');
  });

  it.each([
    ['route_v2', 'bb64facc31c4af14', 10, 26],
    ['shared_accounts_route_v2', 'd19853937cfed8e9', 12, 27],
  ])('passes Jupiter %s', async (_name, discriminator, accounts, bytes) => {
    const route = raw(
      JUPITER_AGGREGATOR_V6,
      [...hex(discriminator), ...new Array<number>(bytes).fill(0)],
      accounts,
    );
    expect(await reasonFor([route], 'swap')).toBe('passes');
  });

  it.each([
    ['route', 'e517cb977ae3ad2a'],
    ['shared_accounts_route', 'c1209b3341d69c81'],
  ])(
    'refuses Jupiter %s, whose fixed arguments follow the route plan',
    async (_name, discriminator) => {
      const route = raw(
        JUPITER_AGGREGATOR_V6,
        [...hex(discriminator), ...new Array<number>(40).fill(0)],
        16,
      );
      expect(await reasonFor([route], 'swap')).toBe('instruction_not_allowed');
    },
  );

  it.each([
    ['route_v2', 'bb64facc31c4af14', 25],
    ['shared_accounts_route_v2', 'd19853937cfed8e9', 26],
  ])(
    'refuses Jupiter %s too short to hold its fixed arguments',
    async (_name, discriminator, bytes) => {
      const route = raw(
        JUPITER_AGGREGATOR_V6,
        [...hex(discriminator), ...new Array<number>(bytes).fill(0)],
        12,
      );
      expect(await reasonFor([route], 'swap')).toBe('instruction_not_allowed');
    },
  );

  it.each([
    ['claim', '3ec6d6c1d59f6cd2'],
    ['close_token', '1a4aec976840b7f9'],
    ['set_token_ledger', 'e455b9704e4f4d02'],
    ['create_token_account', '93f17b64f484ae76'],
    ['route_with_token_ledger', '96564774a75d0e68'],
    ['exact_out_route_v2', '9d8ab85215f4f324'],
    ['route_with_attestation', 'a0752c34dc4d5140'],
  ])('refuses Jupiter %s', async (_name, discriminator) => {
    const instruction = raw(JUPITER_AGGREGATOR_V6, [...hex(discriminator), 0, 0], 16);
    expect(await reasonFor([instruction], 'swap')).toBe('instruction_not_allowed');
  });

  it('refuses a Jupiter route with fewer accounts than its IDL names', async () => {
    const route = raw(JUPITER_AGGREGATOR_V6, [...hex('bb64facc31c4af14'), 0], 9);
    expect(await reasonFor([route], 'swap')).toBe('instruction_not_allowed');
  });

  it('passes a fill with the temporary wrapped SOL account after its 11 accounts', async () => {
    expect(await reasonFor([orderEngineFill(12)], 'swap')).toBe('passes');
  });

  it('passes a fill whose Jupiter fee is not zero', async () => {
    expect(await reasonFor([orderEngineFill(11, [50, 0, 0, 0, 0])], 'swap')).toBe('passes');
  });

  it.each([
    ['too few accounts', orderEngineFill(10)],
    ['too many accounts', orderEngineFill(13)],
    ['no trailer', orderEngineFill(11, [])],
    ['an integrator fee of 1 bps', orderEngineFill(11, [10, 0, 0, 1, 0])],
    ['an integrator fee of 256 bps', orderEngineFill(11, [10, 0, 0, 0, 1])],
    ['the exact-out flag', orderEngineFill(11, [10, 0, 1, 0, 0])],
    ['a longer trailer', orderEngineFill(11, [10, 0, 0, 0, 0, 0])],
  ])('refuses a fill with %s', async (_label, fill) => {
    expect(await reasonFor([fill], 'swap')).toBe('instruction_not_allowed');
  });

  it('refuses an unknown order-engine instruction', async () => {
    const instruction = raw(JUPITER_ORDER_ENGINE, [...hex('0102030405060708')], 11);
    expect(await reasonFor([instruction], 'swap')).toBe('instruction_not_allowed');
  });

  it('refuses a Token-2022 TransferChecked, which a VoxSol order never needs', async () => {
    expect(await reasonFor([transferChecked2022()], 'swap')).toBe('instruction_not_allowed');
  });
});

describe('the compute budget', () => {
  it('reads the limit and price and rounds the priority fee up', async () => {
    const checked = await check([limit(200_001), price(3n), transferSol()], 'send');
    if (!checked.ok) throw new Error(checked.reason);
    // 200,001 units at 3 micro-lamports is 600,003 micro-lamports: 0.600003 lamports, so 1.
    expect(checked.value.computeBudget).toEqual({
      unitLimit: 200_001,
      unitPrice: 3n,
      priorityFee: 1n,
    });
  });

  it.each([
    [1, 1n],
    [1_000_000, 1n],
    [1_000_001, 2n],
  ])(
    'charges a whole lamport for any part of one: %d units at 1 micro-lamport',
    async (units, fee) => {
      const checked = await check([limit(units), price(1n), transferSol()], 'send');
      if (!checked.ok) throw new Error(checked.reason);
      expect(checked.value.computeBudget.priorityFee).toBe(fee);
    },
  );

  it('charges nothing without a price', async () => {
    const checked = await check([transferSol()], 'send');
    if (!checked.ok) throw new Error(checked.reason);
    expect(checked.value.computeBudget).toEqual({
      unitLimit: null,
      unitPrice: 0n,
      priorityFee: 0n,
    });
  });

  it.each([
    ['two limits', [limit(), limit(), transferSol()]],
    ['two prices', [limit(), price(), price(), transferSol()]],
    ['a price without a limit', [price(), transferSol()]],
    ['a limit above 1,400,000 units', [limit(1_400_001), transferSol()]],
  ])('refuses %s', async (_label, instructions) => {
    expect(await reasonFor(instructions, 'send')).toBe('compute_budget_invalid');
  });
});
