// decodeSignV2 against the builder: what goes in comes out, accounts
// resolved as Swig resolves them (the wallet address signs, the rest keep
// their transaction flags), and every malformed byte refused.

import { AccountRole, generateKeyPairSigner, type Address } from '@solana/kit';
import type { DecodedInstruction } from '@voxsol/solana/decode';
import { getTransferCheckedInstruction } from '@solana-program/token';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  decodeSignV2,
  getRoleKeyCheckInstruction,
  getSignInstruction,
  SWIG_PROGRAM_ADDRESS,
} from '../src';
import { USDC } from './harness/tokens';

const SIGNERS: readonly AccountRole[] = [AccountRole.READONLY_SIGNER, AccountRole.WRITABLE_SIGNER];
const WRITABLE: readonly AccountRole[] = [AccountRole.WRITABLE, AccountRole.WRITABLE_SIGNER];

let config: Address;
let wallet: Address;
let device: Address;
let source: Address;
let destination: Address;

const key = async () => (await generateKeyPairSigner()).address;

beforeAll(async () => {
  config = await key();
  wallet = await key();
  device = await key();
  source = await key();
  destination = await key();
});

/** A SignV2 instruction as decodeTransaction would hand it over. */
function decoded(data?: Uint8Array): DecodedInstruction {
  const transfer = getTransferCheckedInstruction({
    source,
    mint: USDC,
    destination,
    authority: wallet,
    amount: 5n,
    decimals: 6,
  });
  const ix = getSignInstruction({
    swig: config,
    wallet,
    roleId: 2,
    authority: device,
    inner: [transfer],
  });
  return {
    programAddress: ix.programAddress,
    accounts: (ix.accounts ?? []).map((meta) => ({
      address: meta.address,
      signer: SIGNERS.includes(meta.role),
      writable: WRITABLE.includes(meta.role),
    })),
    data: data ?? Uint8Array.from(ix.data ?? []),
  };
}

/** The same instruction with one more byte inside the payload, after its instructions. */
function padded(ix: DecodedInstruction): DecodedInstruction {
  const data = Uint8Array.from([...ix.data.subarray(0, -1), 0, ...ix.data.subarray(-1)]);
  data[2] = (data[2] ?? 0) + 1;
  return { ...ix, data };
}

describe('decodeSignV2', () => {
  it('reads back the role, the accounts and the inner instruction', () => {
    const result = decodeSignV2(decoded());
    if (!result.ok) {
      expect.fail(result.reason);
    }
    const { inner, ...rest } = result.value;
    expect(rest).toEqual({ roleId: 2, config, wallet, authority: device });
    expect(inner).toHaveLength(1);
    expect(inner[0]?.accounts).toEqual([
      { address: source, signer: false, writable: true },
      { address: USDC, signer: false, writable: false },
      { address: destination, signer: false, writable: true },
      // Swig signs for the wallet address, so the inner instruction sees it as a signer.
      { address: wallet, signer: true, writable: true },
    ]);
    expect(inner[0]?.data).toEqual(Uint8Array.from([12, 5, 0, 0, 0, 0, 0, 0, 0, 6]));
  });

  it('reads the role-key check as SignV2 with nothing inside', () => {
    const check = getRoleKeyCheckInstruction({
      swig: config,
      wallet,
      roleId: 1,
      authority: device,
    });
    const result = decodeSignV2({
      programAddress: SWIG_PROGRAM_ADDRESS,
      accounts: (check.accounts ?? []).map((m) => ({
        address: m.address,
        signer: SIGNERS.includes(m.role),
        writable: WRITABLE.includes(m.role),
      })),
      data: Uint8Array.from(check.data ?? []),
    });
    expect(result).toMatchObject({ ok: true, value: { roleId: 1, inner: [] } });
  });

  it('refuses another program, another Swig instruction, and any byte out of place', () => {
    const good = decoded();
    const edit = (at: number, value: number) => {
      const data = Uint8Array.from(good.data);
      data[at] = value;
      return { ...good, data };
    };
    const last = good.data.length - 1;
    const cases: [DecodedInstruction, string][] = [
      [{ ...good, programAddress: USDC }, 'not_sign_v2'],
      [edit(0, 2), 'not_sign_v2'],
      [{ ...good, data: good.data.subarray(0, 6) }, 'malformed_sign_v2'],
      [edit(2, (good.data[2] ?? 0) + 1), 'malformed_sign_v2'],
      [edit(2, (good.data[2] ?? 0) - 1), 'malformed_sign_v2'],
      [{ ...good, data: Uint8Array.from([...good.data, 0]) }, 'malformed_sign_v2'],
      [edit(last, 40), 'malformed_sign_v2'],
      // The authority payload naming an account that did not sign.
      [edit(last, 0), 'malformed_sign_v2'],
      // The inner count says two; there is one.
      [edit(8, 2), 'malformed_sign_v2'],
      // The inner program index past the account list.
      [edit(9, 60), 'malformed_sign_v2'],
      // An inner account index past the account list.
      [edit(11, 60), 'malformed_sign_v2'],
      [padded(good), 'malformed_sign_v2'],
    ];
    for (const [ix, reason] of cases) {
      expect(decodeSignV2(ix)).toEqual({ ok: false, reason });
    }
  });
});
