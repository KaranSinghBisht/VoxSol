// How instructions are packed into transactions: the size limit to the byte,
// a step that is too large wherever it stands, and accounts that come from a
// lookup table.

import { AccountRole, generateKeyPairSigner, type Address, type Instruction } from '@solana/kit';
import { beforeAll, describe, expect, it } from 'vitest';

import { packSegments, planTransaction, withoutSigners, type Segment } from '../src/plan/message';
import { TRANSACTION_SIZE_LIMIT } from '../src';
import { COMPUTE } from './harness/beta';
import { expectPlanned } from './harness/plan';

let payer: Address;
let program: Address;

beforeAll(async () => {
  payer = (await generateKeyPairSigner()).address;
  program = (await generateKeyPairSigner()).address;
});

const parts = () => ({
  signer: { kind: 'main' as const, address: payer },
  computeBudget: COMPUTE,
});

/** A step whose only instruction carries this many bytes. */
function step(bytes: number): Segment {
  const instruction: Instruction = {
    programAddress: program,
    data: new Uint8Array(bytes),
  };
  return { instructions: [instruction], effects: [] };
}

/** How many bytes of data fill a transaction exactly. */
function filling(): number {
  const { size } = expectPlanned(planTransaction({ ...parts(), ...step(1000) }));
  return 1000 + TRANSACTION_SIZE_LIMIT - size;
}

describe('planTransaction', () => {
  it('plans up to the network’s limit, and refuses the first byte past it', () => {
    const full = planTransaction({ ...parts(), ...step(filling()) });
    expect(expectPlanned(full).size).toBe(1232);
    expect(planTransaction({ ...parts(), ...step(filling() + 1) })).toEqual({
      ok: false,
      refusal: { code: 'too_large', size: 1233 },
    });
  });
});

describe('packSegments', () => {
  it('puts steps together while they fit, and in order when they do not', () => {
    const plan = expectPlanned(packSegments(parts(), [step(300), step(300), step(900), step(1)]));
    const lengths = plan.map(({ message }) =>
      message.instructions.slice(2).map((ix) => ix.data?.length),
    );
    expect(lengths).toEqual([
      [300, 300],
      [900, 1],
    ]);
    expect(expectPlanned(packSegments(parts(), []))).toEqual([]);
  });

  it('refuses a step too large on its own, first, last or in between', () => {
    const huge = step(filling() + 1);
    const small = step(1);
    for (const steps of [[huge], [huge, small], [small, huge], [small, huge, small]]) {
      expect(packSegments(parts(), steps)).toEqual({
        ok: false,
        refusal: { code: 'too_large', size: 1233 },
      });
    }
  });
});

describe('withoutSigners', () => {
  it('takes the signer’s object out, and leaves an account from a lookup table as it is', async () => {
    const signer = await generateKeyPairSigner();
    const looked = {
      address: program,
      role: AccountRole.READONLY,
      lookupTableAddress: payer,
      addressIndex: 3,
    } as const;
    const held = { address: signer.address, role: AccountRole.READONLY_SIGNER, signer } as const;
    const bare = withoutSigners({ programAddress: program, accounts: [held, looked] });
    expect(bare.accounts).toEqual([
      { address: signer.address, role: AccountRole.READONLY_SIGNER },
      looked,
    ]);
    expect(bare.accounts?.[0]).not.toHaveProperty('signer');
  });
});
