import {
  generateKeyPairSigner,
  getAddressEncoder,
  AccountRole,
  isSignerRole,
  isWritableRole,
  type Address,
} from '@solana/kit';
import {
  findAllowanceTokenAccount,
  findAssociatedTokenAccount,
  findSwigAccounts,
  getAddRoleInstruction,
  getRemoveRoleInstruction,
  getSignInstruction,
  JUPITER_PROGRAM_ADDRESS,
  SWIG_PROGRAM_ADDRESS,
} from '@voxsol/allowance';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from '@voxsol/solana/check';
import type { AccountRef, DecodedInstruction, DecodedTransaction } from '@voxsol/solana/decode';
import { associatedTokenAddress, mintOf } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { destinationsAreHome } from '../src/check/destinations';
import { guardBudget, guardPrograms, guardSigner, guardTransaction } from '../src/check/guard';

function budget(units = 200_000, price = 50_000n): DecodedInstruction[] {
  const limit = new Uint8Array(5);
  limit[0] = 2;
  new DataView(limit.buffer).setUint32(1, units, true);
  const unitPrice = new Uint8Array(9);
  unitPrice[0] = 3;
  new DataView(unitPrice.buffer).setBigUint64(1, price, true);
  return [
    { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data: limit },
    { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data: unitPrice },
  ];
}

function transaction(input: {
  session: Address;
  feePayer?: Address;
  signer?: Address;
  signed?: boolean;
  extra?: Address;
  instructions?: readonly DecodedInstruction[];
  lookup?: Address;
}): DecodedTransaction {
  const signer = input.signer ?? input.session;
  const signers = [{ address: signer, writable: true, signed: input.signed ?? false }];
  if (input.extra !== undefined)
    signers.push({ address: input.extra, writable: false, signed: false });
  return {
    version: 'legacy',
    feePayer: input.feePayer ?? input.session,
    signers,
    accounts: [],
    instructions: input.instructions ?? budget(),
    lookupTables: input.lookup === undefined ? [] : [input.lookup],
    loadedAddresses: { writable: [], readonly: [] },
    lifetimeToken: '11111111111111111111111111111111',
    messageBytes: new Uint8Array(),
    wire: '',
  };
}

function refs(accounts: readonly { address: Address; role: AccountRole }[]): AccountRef[] {
  return accounts.map((account) => ({
    address: account.address,
    signer: isSignerRole(account.role),
    writable: isWritableRole(account.role),
  }));
}

function asDecoded(ix: {
  programAddress: Address;
  accounts?: readonly { address: Address; role: AccountRole }[];
  data?: ArrayLike<number>;
}): DecodedInstruction {
  return {
    programAddress: ix.programAddress,
    accounts: refs(ix.accounts ?? []),
    data: Uint8Array.from(ix.data ?? []),
  };
}

function removeRoot(session: Address, config: Address): DecodedInstruction {
  return asDecoded(
    getRemoveRoleInstruction({
      swig: config,
      payer: session,
      actingRoleId: 0,
      actingAuthority: session,
      roleId: 1,
    }),
  );
}

function systemTransfer(from: Address, to: Address) {
  const data = new Uint8Array(12);
  new DataView(data.buffer).setUint32(0, 2, true);
  return {
    programAddress: SYSTEM_PROGRAM,
    accounts: [
      { address: from, role: AccountRole.WRITABLE },
      { address: to, role: AccountRole.WRITABLE },
    ],
    data,
  };
}

function transferChecked(source: Address, mint: Address, destination: Address, owner: Address) {
  const data = new Uint8Array(10);
  data[0] = 12;
  return {
    programAddress: TOKEN_PROGRAM,
    accounts: [
      { address: source, role: AccountRole.WRITABLE },
      { address: mint, role: AccountRole.READONLY },
      { address: destination, role: AccountRole.WRITABLE },
      { address: owner, role: AccountRole.READONLY },
    ],
    data,
  };
}

function closeAccount(account: Address, destination: Address, owner: Address) {
  return {
    programAddress: TOKEN_PROGRAM,
    accounts: [
      { address: account, role: AccountRole.WRITABLE },
      { address: destination, role: AccountRole.WRITABLE },
      { address: owner, role: AccountRole.READONLY },
    ],
    data: Uint8Array.of(9),
  };
}

function moveHome(
  session: Address,
  found: { config: Address; wallet: Address },
  inner: Parameters<typeof getSignInstruction>[0]['inner'],
): DecodedTransaction {
  return transaction({
    session,
    instructions: [
      ...budget(),
      asDecoded(
        getSignInstruction({
          swig: found.config,
          wallet: found.wallet,
          roleId: 0,
          authority: session,
          inner,
        }),
      ),
    ],
  });
}

describe('guards before a signature', () => {
  it('accepts the compute budget this page asks for', async () => {
    const session = (await generateKeyPairSigner()).address;
    const { config } = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const instructions = [...budget(), removeRoot(session, config)];
    const result = await guardTransaction(
      transaction({ session, instructions }),
      session,
      config,
      'stop',
    );
    expect(result.ok).toBe(true);
  });

  it('refuses a program that is not on the list', async () => {
    const session = (await generateKeyPairSigner()).address;
    const instructions = [
      ...budget(),
      { programAddress: JUPITER_PROGRAM_ADDRESS, accounts: [], data: new Uint8Array() },
    ];
    const result = guardPrograms(transaction({ session, instructions }), 'stop');
    expect(result).toEqual({ ok: false, code: 'program_not_allowed' });
  });

  it('refuses an inner program that is not on the list', async () => {
    const session = (await generateKeyPairSigner()).address;
    const swig = (await generateKeyPairSigner()).address;
    const wallet = (await generateKeyPairSigner()).address;
    const sign = getSignInstruction({
      swig,
      wallet,
      roleId: 1,
      authority: session,
      inner: [{ programAddress: JUPITER_PROGRAM_ADDRESS, accounts: [], data: new Uint8Array([1]) }],
    });
    const instructions = [
      ...budget(),
      {
        programAddress: sign.programAddress,
        accounts: refs(sign.accounts ?? []),
        data: Uint8Array.from(sign.data ?? []),
      },
    ];
    expect(guardPrograms(transaction({ session, instructions }), 'stop')).toEqual({
      ok: false,
      code: 'inner_program',
    });
  });

  it('refuses a fee payer that is not the connected wallet', async () => {
    const session = (await generateKeyPairSigner()).address;
    const other = (await generateKeyPairSigner()).address;
    expect(guardSigner(transaction({ session, feePayer: other }), session)).toEqual({
      ok: false,
      code: 'fee_payer',
    });
  });

  it('refuses a signer that is not the connected wallet', async () => {
    const session = (await generateKeyPairSigner()).address;
    const other = (await generateKeyPairSigner()).address;
    expect(guardSigner(transaction({ session, signer: other }), session)).toEqual({
      ok: false,
      code: 'extra_signer',
    });
  });

  it('refuses a second signer', async () => {
    const session = (await generateKeyPairSigner()).address;
    const other = (await generateKeyPairSigner()).address;
    expect(guardSigner(transaction({ session, extra: other }), session)).toEqual({
      ok: false,
      code: 'extra_signer',
    });
  });

  it('refuses a signature that is already present', async () => {
    const session = (await generateKeyPairSigner()).address;
    expect(guardSigner(transaction({ session, signed: true }), session)).toEqual({
      ok: false,
      code: 'signature_present',
    });
  });

  it('refuses a lookup table', async () => {
    const session = (await generateKeyPairSigner()).address;
    expect(guardPrograms(transaction({ session, lookup: session }), 'stop')).toEqual({
      ok: false,
      code: 'lookup_table',
    });
  });

  it('refuses a priority fee above the cap', async () => {
    const session = (await generateKeyPairSigner()).address;
    const result = guardBudget(transaction({ session, instructions: budget(200_000, 50_001n) }));
    expect(result).toEqual({ ok: false, code: 'fee_too_high' });
  });

  it('refuses a token sent to an account that is not this wallet', async () => {
    const session = (await generateKeyPairSigner()).address;
    const stranger = (await generateKeyPairSigner()).address;
    const accounts = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const mint = mintOf('USDC');
    const from = await findAllowanceTokenAccount(accounts.wallet, mint);
    const to = await findAssociatedTokenAccount(session, mint);
    const wrong = await destinationsAreHome(
      [{ kind: 'move_token', mint, from, to: stranger, amount: 1n }],
      session,
      accounts.config,
    );
    expect(wrong).toEqual({ ok: false, code: 'money_elsewhere' });
    const home = await destinationsAreHome(
      [{ kind: 'move_token', mint, from, to, amount: 1n }],
      session,
      accounts.config,
    );
    expect(home.ok).toBe(true);
  });

  it('refuses an outer System instruction on Stop', async () => {
    const session = (await generateKeyPairSigner()).address;
    const instructions = [
      ...budget(),
      removeRoot(session, session),
      { programAddress: SYSTEM_PROGRAM, accounts: [], data: Uint8Array.of(2, 0, 0, 0) },
    ];
    expect(guardPrograms(transaction({ session, instructions }), 'stop')).toEqual({
      ok: false,
      code: 'program_not_allowed',
    });
  });

  it('refuses an outer Token instruction on Stop', async () => {
    const session = (await generateKeyPairSigner()).address;
    const instructions = [
      ...budget(),
      removeRoot(session, session),
      { programAddress: TOKEN_PROGRAM, accounts: [], data: Uint8Array.of(3) },
    ];
    expect(guardPrograms(transaction({ session, instructions }), 'stop')).toEqual({
      ok: false,
      code: 'program_not_allowed',
    });
  });

  it('refuses a Stop with no Swig instruction', async () => {
    const session = (await generateKeyPairSigner()).address;
    expect(guardPrograms(transaction({ session, instructions: budget() }), 'stop')).toEqual({
      ok: false,
      code: 'malformed_transaction',
    });
  });

  it('refuses an Associated Token instruction inside SignV2', async () => {
    const session = (await generateKeyPairSigner()).address;
    const swig = (await generateKeyPairSigner()).address;
    const wallet = (await generateKeyPairSigner()).address;
    const sign = getSignInstruction({
      swig,
      wallet,
      roleId: 1,
      authority: session,
      inner: [
        { programAddress: ASSOCIATED_TOKEN_PROGRAM, accounts: [], data: new Uint8Array([1]) },
      ],
    });
    const instructions = [
      ...budget(),
      {
        programAddress: sign.programAddress,
        accounts: refs(sign.accounts ?? []),
        data: Uint8Array.from(sign.data ?? []),
      },
    ];
    expect(guardPrograms(transaction({ session, instructions }), 'home')).toEqual({
      ok: false,
      code: 'inner_program',
    });
  });

  it('refuses an outer Associated Token instruction on Stop and allows it on Move home', async () => {
    const session = (await generateKeyPairSigner()).address;
    const found = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const create: DecodedInstruction = {
      programAddress: ASSOCIATED_TOKEN_PROGRAM,
      data: Uint8Array.of(1),
      accounts: Array.from({ length: 6 }, () => ({
        address: session,
        signer: false,
        writable: false,
      })),
    };
    const sign = asDecoded(
      getSignInstruction({
        swig: found.config,
        wallet: found.wallet,
        roleId: 0,
        authority: session,
        inner: [systemTransfer(found.wallet, session)],
      }),
    );
    const stopTx = transaction({ session, instructions: [...budget(), create] });
    expect(guardPrograms(stopTx, 'stop')).toEqual({ ok: false, code: 'program_not_allowed' });
    const homeTx = transaction({ session, instructions: [...budget(), create, sign] });
    expect(guardPrograms(homeTx, 'home').ok).toBe(true);
  });

  it('refuses a Compute Budget or Swig instruction inside SignV2', async () => {
    const session = (await generateKeyPairSigner()).address;
    const swig = (await generateKeyPairSigner()).address;
    const wallet = (await generateKeyPairSigner()).address;
    for (const program of [COMPUTE_BUDGET_PROGRAM, SWIG_PROGRAM_ADDRESS]) {
      const sign = getSignInstruction({
        swig,
        wallet,
        roleId: 1,
        authority: session,
        inner: [{ programAddress: program, accounts: [], data: new Uint8Array([1]) }],
      });
      const instructions = [
        ...budget(),
        {
          programAddress: sign.programAddress,
          accounts: refs(sign.accounts ?? []),
          data: Uint8Array.from(sign.data ?? []),
        },
      ];
      expect(guardPrograms(transaction({ session, instructions }), 'home')).toEqual({
        ok: false,
        code: 'inner_program',
      });
    }
  });

  it('refuses a compute budget instruction this page cannot name', async () => {
    const session = (await generateKeyPairSigner()).address;
    const mystery = new Uint8Array(5);
    mystery[0] = 4;
    const instructions = [
      ...budget(),
      { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data: mystery },
    ];
    expect(guardBudget(transaction({ session, instructions }))).toEqual({
      ok: false,
      code: 'instruction_not_allowed',
    });
  });

  it('refuses a writable account outside the wallet, the config, and the listed token accounts', async () => {
    const session = (await generateKeyPairSigner()).address;
    const stranger = (await generateKeyPairSigner()).address;
    const { config } = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const instructions = [...budget(), removeRoot(session, config)];
    const tx = transaction({ session, instructions });
    const tampered = {
      ...tx,
      accounts: [{ address: stranger, signer: false, writable: true, fromLookupTable: false }],
    };
    expect(await guardTransaction(tampered, session, config, 'stop')).toEqual({
      ok: false,
      code: 'money_elsewhere',
    });
    const allowed = {
      ...tx,
      accounts: [{ address: config, signer: false, writable: true, fromLookupTable: false }],
    };
    expect((await guardTransaction(allowed, session, config, 'stop')).ok).toBe(true);
  });

  it('refuses an AddAuthority that acts as the root', async () => {
    const session = (await generateKeyPairSigner()).address;
    const stranger = (await generateKeyPairSigner()).address;
    const { config } = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const add = getAddRoleInstruction({
      swig: config,
      payer: session,
      actingRoleId: 0,
      actingAuthority: session,
      authority: stranger,
      actions: [{ kind: 'all' }],
    });
    const tx = transaction({ session, instructions: [...budget(), asDecoded(add)] });
    expect(await guardTransaction(tx, session, config, 'stop')).toEqual({
      ok: false,
      code: 'instruction_not_allowed',
    });
  });

  it('refuses a token authority change and a system assign inside SignV2', async () => {
    const session = (await generateKeyPairSigner()).address;
    const found = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const assign = new Uint8Array(36);
    new DataView(assign.buffer).setUint32(0, 1, true);
    const attacks = [
      { programAddress: TOKEN_PROGRAM, accounts: [], data: Uint8Array.of(6) },
      { programAddress: TOKEN_PROGRAM, accounts: [], data: Uint8Array.of(4) },
      { programAddress: SYSTEM_PROGRAM, accounts: [], data: assign },
    ];
    for (const inner of attacks) {
      const sign = getSignInstruction({
        swig: found.config,
        wallet: found.wallet,
        roleId: 0,
        authority: session,
        inner: [inner],
      });
      const tx = transaction({ session, instructions: [...budget(), asDecoded(sign)] });
      expect(await guardTransaction(tx, session, found.config, 'home')).toEqual({
        ok: false,
        code: 'instruction_not_allowed',
      });
    }
  });

  it('refuses a SignV2 that does not act as the root, and a move home with two of them', async () => {
    const session = (await generateKeyPairSigner()).address;
    const found = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const sign = (roleId: number) =>
      asDecoded(
        getSignInstruction({
          swig: found.config,
          wallet: found.wallet,
          roleId,
          authority: session,
          inner: [systemTransfer(found.wallet, session)],
        }),
      );
    const one = transaction({ session, instructions: [...budget(), sign(1)] });
    expect(await guardTransaction(one, session, found.config, 'home')).toEqual({
      ok: false,
      code: 'instruction_not_allowed',
    });
    const two = transaction({ session, instructions: [...budget(), sign(0), sign(0)] });
    expect(await guardTransaction(two, session, found.config, 'home')).toEqual({
      ok: false,
      code: 'malformed_transaction',
    });
  });

  it('refuses approve, set authority, and assign inside a move home', async () => {
    const session = (await generateKeyPairSigner()).address;
    const stranger = (await generateKeyPairSigner()).address;
    const found = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const usdc = await findAllowanceTokenAccount(found.wallet, mintOf('USDC'));
    const pubkey = new Uint8Array(getAddressEncoder().encode(stranger));
    const approveData = new Uint8Array(9);
    approveData[0] = 4;
    new DataView(approveData.buffer).setBigUint64(1, 1n, true);
    const authorityData = new Uint8Array(35);
    authorityData[0] = 6;
    authorityData[1] = 2;
    authorityData[2] = 1;
    authorityData.set(pubkey, 3);
    const assignData = new Uint8Array(36);
    new DataView(assignData.buffer).setUint32(0, 1, true);
    assignData.set(pubkey, 4);
    const attacks = [
      {
        programAddress: TOKEN_PROGRAM,
        accounts: [
          { address: usdc, role: AccountRole.WRITABLE },
          { address: stranger, role: AccountRole.READONLY },
          { address: found.wallet, role: AccountRole.READONLY },
        ],
        data: approveData,
      },
      {
        programAddress: TOKEN_PROGRAM,
        accounts: [
          { address: usdc, role: AccountRole.WRITABLE },
          { address: found.wallet, role: AccountRole.READONLY },
        ],
        data: authorityData,
      },
      {
        programAddress: SYSTEM_PROGRAM,
        accounts: [{ address: found.wallet, role: AccountRole.WRITABLE_SIGNER }],
        data: assignData,
      },
    ];
    for (const inner of attacks) {
      const sign = getSignInstruction({
        swig: found.config,
        wallet: found.wallet,
        roleId: 0,
        authority: session,
        inner: [inner],
      });
      const tx = transaction({ session, instructions: [...budget(), asDecoded(sign)] });
      expect(await guardTransaction(tx, session, found.config, 'home')).toEqual({
        ok: false,
        code: 'instruction_not_allowed',
      });
    }
  });

  it('refuses a token transfer that pays the allowance instead of this wallet', async () => {
    const session = (await generateKeyPairSigner()).address;
    const found = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const mint = mintOf('USDC');
    const allowance = await findAllowanceTokenAccount(found.wallet, mint);
    const home = await associatedTokenAddress(session, mint);
    const away = moveHome(session, found, [
      transferChecked(allowance, mint, allowance, found.wallet),
    ]);
    expect(await guardTransaction(away, session, found.config, 'home')).toEqual({
      ok: false,
      code: 'transfer_not_home',
    });
    const toward = moveHome(session, found, [transferChecked(allowance, mint, home, found.wallet)]);
    expect((await guardTransaction(toward, session, found.config, 'home')).ok).toBe(true);
  });

  it('refuses SOL that is sent to the allowance wallet', async () => {
    const session = (await generateKeyPairSigner()).address;
    const found = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const away = moveHome(session, found, [systemTransfer(found.wallet, found.wallet)]);
    expect(await guardTransaction(away, session, found.config, 'home')).toEqual({
      ok: false,
      code: 'sol_not_home',
    });
    const toward = moveHome(session, found, [systemTransfer(found.wallet, session)]);
    expect((await guardTransaction(toward, session, found.config, 'home')).ok).toBe(true);
  });

  it('refuses rent that is sent to the allowance wallet', async () => {
    const session = (await generateKeyPairSigner()).address;
    const found = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const account = await findAllowanceTokenAccount(found.wallet, mintOf('USDC'));
    const away = moveHome(session, found, [closeAccount(account, found.wallet, found.wallet)]);
    expect(await guardTransaction(away, session, found.config, 'home')).toEqual({
      ok: false,
      code: 'rent_not_home',
    });
    const toward = moveHome(session, found, [closeAccount(account, session, found.wallet)]);
    expect((await guardTransaction(toward, session, found.config, 'home')).ok).toBe(true);
  });

  it('refuses sync native on the allowance wrapped SOL account inside a move home', async () => {
    const session = (await generateKeyPairSigner()).address;
    const found = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const wrapped = await findAllowanceTokenAccount(found.wallet, mintOf('SOL'));
    const sign = getSignInstruction({
      swig: found.config,
      wallet: found.wallet,
      roleId: 0,
      authority: session,
      inner: [
        {
          programAddress: TOKEN_PROGRAM,
          accounts: [{ address: wrapped, role: AccountRole.WRITABLE }],
          data: Uint8Array.of(17),
        },
      ],
    });
    const tx = transaction({ session, instructions: [...budget(), asDecoded(sign)] });
    expect(await guardTransaction(tx, session, found.config, 'home')).toEqual({
      ok: false,
      code: 'instruction_not_allowed',
    });
  });

  it('refuses a non-idempotent associated token create on Move home', async () => {
    const session = (await generateKeyPairSigner()).address;
    const found = await findSwigAccounts(crypto.getRandomValues(new Uint8Array(32)));
    const sign = asDecoded(
      getSignInstruction({
        swig: found.config,
        wallet: found.wallet,
        roleId: 0,
        authority: session,
        inner: [systemTransfer(found.wallet, session)],
      }),
    );
    const kinds = [
      { disc: 0, accounts: 6 },
      { disc: 2, accounts: 7 },
    ];
    for (const kind of kinds) {
      const create: DecodedInstruction = {
        programAddress: ASSOCIATED_TOKEN_PROGRAM,
        data: Uint8Array.of(kind.disc),
        accounts: Array.from({ length: kind.accounts }, () => ({
          address: session,
          signer: false,
          writable: false,
        })),
      };
      const home = transaction({ session, instructions: [...budget(), create, sign] });
      expect(guardPrograms(home, 'home')).toEqual({ ok: false, code: 'instruction_not_allowed' });
    }
  });
});
