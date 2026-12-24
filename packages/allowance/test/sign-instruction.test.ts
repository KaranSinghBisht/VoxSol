// What the instruction builders ask of each account: who signs, what may be
// written, and which role an account named twice ends up with. The program
// refuses a wrong one, but only after the person has approved.

import { AccountRole, generateKeyPairSigner, type AccountMeta, type Address } from '@solana/kit';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  getAddRoleInstruction,
  getRemoveRoleInstruction,
  getReplaceRoleKeyInstruction,
  getRoleKeyCheckInstruction,
  getSetRentClaimerInstruction,
  getSignInstruction,
  getUpdateRoleInstruction,
  type SwigInstructionWithSigners,
} from '../src';

const SYSTEM = '11111111111111111111111111111111';

let config: Address;
let wallet: Address;
let device: Address;
let main: Address;
let program: Address;
let other: Address;

const key = async () => (await generateKeyPairSigner()).address;

beforeAll(async () => {
  [config, wallet, device, main, program, other] = [
    await key(),
    await key(),
    await key(),
    await key(),
    await key(),
    await key(),
  ];
});

function rolesOf(ix: SwigInstructionWithSigners): [Address, AccountRole][] {
  return (ix.accounts ?? []).map((meta) => [meta.address, meta.role]);
}

function sign(accounts: readonly AccountMeta[], data?: Uint8Array) {
  const inner = [{ programAddress: program, accounts, ...(data === undefined ? {} : { data }) }];
  return getSignInstruction({ swig: config, wallet, roleId: 1, authority: device, inner });
}

describe('the instruction the AI’s key signs', () => {
  it('names the config and the wallet as written, and the AI’s key as a signer that is not', () => {
    const own: [Address, AccountRole][] = [
      [config, AccountRole.WRITABLE],
      [wallet, AccountRole.WRITABLE],
      [device, AccountRole.READONLY_SIGNER],
    ];
    expect(rolesOf(sign([]))).toEqual([...own, [program, AccountRole.READONLY]]);
    const check = getRoleKeyCheckInstruction({
      swig: config,
      wallet,
      roleId: 1,
      authority: device,
    });
    expect(rolesOf(check)).toEqual(own);
  });

  it('gives an account named twice the stronger of its two roles', () => {
    const twice = (first: AccountRole, second: AccountRole) =>
      rolesOf(
        sign([
          { address: other, role: first },
          { address: other, role: second },
        ]),
      ).filter(([address]) => address === other);
    const { READONLY, WRITABLE } = AccountRole;
    expect(twice(READONLY, WRITABLE)).toEqual([[other, WRITABLE]]);
    expect(twice(WRITABLE, READONLY)).toEqual([[other, WRITABLE]]);
    expect(twice(READONLY, READONLY)).toEqual([[other, READONLY]]);
  });

  it('asks nobody to sign for the wallet, and drops no one else’s signature', () => {
    const accounts = rolesOf(
      sign([
        { address: wallet, role: AccountRole.READONLY_SIGNER },
        { address: other, role: AccountRole.READONLY_SIGNER },
      ]),
    );
    expect(accounts).toContainEqual([wallet, AccountRole.WRITABLE]);
    expect(accounts).toContainEqual([other, AccountRole.READONLY_SIGNER]);
  });

  it('carries an instruction without data as one without data', () => {
    // Discriminator 2, payload length 2, role 4: then the count, the program, no accounts, no data.
    const ix = sign([]);
    expect([...(ix.data ?? [])].slice(8, -1)).toEqual([1, 3, 0, 0, 0]);
    expect(sign([], new Uint8Array(0))).toEqual(ix);
  });

  it('refuses more accounts than one byte can point at, and an instruction too long to state', async () => {
    const many = (count: number) =>
      Promise.all(
        Array.from({ length: count }, async () => ({
          address: await key(),
          role: AccountRole.READONLY,
        })),
      );
    // Three of its own and the program: 250 more make 254.
    const most = await many(250);
    expect(sign(most).accounts).toHaveLength(254);
    expect(() => sign([...most, { address: other, role: AccountRole.READONLY }])).toThrow(
      RangeError,
    );
    // The count, the program, the account count and the length take 5 bytes.
    expect(sign([], new Uint8Array(0xffff - 5)).data).toHaveLength(8 + 0xffff + 1);
    expect(() => sign([], new Uint8Array(0xffff - 4))).toThrow(RangeError);
  });
});

describe('the instructions the main wallet signs', () => {
  it('write the config, charge the payer, and only read the key that authorises them', () => {
    const acting = { swig: config, payer: main, actingRoleId: 0, actingAuthority: device };
    const four = [
      [config, AccountRole.WRITABLE],
      [main, AccountRole.WRITABLE_SIGNER],
      [SYSTEM, AccountRole.READONLY],
      [device, AccountRole.READONLY_SIGNER],
    ];
    const actions = [{ kind: 'program', programId: program }] as const;
    const built = {
      add: getAddRoleInstruction({ ...acting, authority: other, actions }),
      update: getUpdateRoleInstruction({ ...acting, roleId: 1, actions }),
      claimer: getSetRentClaimerInstruction({ ...acting, rentClaimer: other }),
      remove: getRemoveRoleInstruction({ ...acting, roleId: 1 }),
    };
    for (const [name, ix] of Object.entries(built)) {
      expect(rolesOf(ix).slice(0, 4), name).toEqual(four);
    }
    // Handing a role over moves no rent, so it names no payer.
    const replace = getReplaceRoleKeyInstruction({ ...acting, roleId: 1, authority: other });
    expect(rolesOf(replace)).toEqual([four[0], four[3]]);
  });
});
