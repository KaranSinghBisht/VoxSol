// The check before the device signs a payment: one transaction that passes
// (and lands on the real program), then every single-field change of it,
// each refused with its own reason before anything is signed.

import {
  AccountRole,
  createNoopSigner,
  generateKeyPairSigner,
  type Address,
  type Instruction,
} from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';
import { getTransferCheckedInstruction, getTransferInstruction } from '@solana-program/token';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  checkAllowanceTransaction,
  computeBudgetInstructions,
  getRemoveRoleInstruction,
  getSignInstruction,
  planPay,
  type AllowanceRefusal,
  type ExpectedAllowanceTransaction,
} from '../src';
import { DOLLAR, expectOk } from './harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { decodeInstructions, decodePlanned, expectPlanned, sendPlanned } from './harness/plan';
import { PRIORITY_FEE } from './harness/svm';
import { ata, setTokenAccount, USDC, USDT } from './harness/tokens';

let beta: Beta;
let stranger: Address;
/** A USDC account the attacker owns: not the contact's associated account. */
let attackers: Address;

beforeAll(async () => {
  beta = await setUpBeta();
  stranger = (await generateKeyPairSigner()).address;
  attackers = (await generateKeyPairSigner()).address;
  setTokenAccount(beta.svm, attackers, USDC, stranger, 0n);
});

const AMOUNT = DOLLAR;

function firstContact() {
  const contact = beta.contacts[0];
  if (contact === undefined) {
    throw new Error('No contact');
  }
  return contact;
}

/** The first contact's USDC account (its associated account): where the payment goes. */
function contactUsdc(): Address {
  return firstContact().usdc;
}

function expected(): ExpectedAllowanceTransaction {
  return {
    kind: 'pay',
    config: beta.plan.accounts.config,
    device: beta.device.address,
    roleId: 2,
    maxPriorityFeeLamports: PRIORITY_FEE,
    mint: USDC,
    decimals: 6,
    contact: firstContact().owner.address,
    amount: AMOUNT,
  };
}

interface Fields {
  feePayer: Address;
  budget: Instruction[];
  extra: Instruction[];
  config: Address;
  wallet: Address;
  roleId: number;
  inner: Instruction[];
  /** Accounts appended to SignV2's list, unused by its instructions. */
  signV2Extra: { address: Address; role: AccountRole }[];
}

interface Transfer {
  source: Address;
  mint: Address;
  to: Address;
  authority: Address;
  amount: bigint;
  decimals: number;
}

async function transfer(change: Partial<Transfer> = {}): Promise<Instruction> {
  const wallet = beta.plan.accounts.wallet;
  const t: Transfer = {
    source: await ata(wallet, USDC),
    mint: USDC,
    to: contactUsdc(),
    authority: wallet,
    amount: AMOUNT,
    decimals: 6,
    ...change,
  };
  return getTransferCheckedInstruction({
    source: t.source,
    mint: t.mint,
    destination: t.to,
    authority: t.authority,
    amount: t.amount,
    decimals: t.decimals,
  });
}

async function fields(): Promise<Fields> {
  return {
    feePayer: beta.device.address,
    budget: computeBudgetInstructions(COMPUTE),
    extra: [],
    config: beta.plan.accounts.config,
    wallet: beta.plan.accounts.wallet,
    roleId: 2,
    inner: [await transfer()],
    signV2Extra: [],
  };
}

function signV2(f: Fields): Instruction {
  const sign = getSignInstruction({
    swig: f.config,
    wallet: f.wallet,
    roleId: f.roleId,
    authority: beta.device.address,
    inner: f.inner,
  });
  return { ...sign, accounts: [...(sign.accounts ?? []), ...f.signV2Extra] };
}

async function check(f: Fields) {
  const instructions = [...f.budget, signV2(f), ...f.extra];
  const decoded = await decodeInstructions(beta.svm, f.feePayer, instructions);
  return checkAllowanceTransaction(decoded, expected());
}

type Mutation = [string, (f: Fields) => Promise<void> | void, AllowanceRefusal];

const MUTATIONS: Mutation[] = [
  ['the main wallet pays the fee', (f) => void (f.feePayer = beta.main.address), 'fee_payer'],
  [
    'a second signer rides along',
    (f) => void f.signV2Extra.push({ address: stranger, role: AccountRole.READONLY_SIGNER }),
    'extra_signer',
  ],
  [
    'a SOL transfer from the device beside it',
    (f) =>
      void f.extra.push(
        getTransferSolInstruction({
          source: createNoopSigner(beta.device.address),
          destination: stranger,
          amount: 1n,
        }),
      ),
    'unexpected_instruction',
  ],
  ['a second SignV2', (f) => void f.extra.push(signV2(f)), 'swig_instruction_count'],
  ['a price with no limit', (f) => void f.budget.shift(), 'compute_budget_invalid'],
  [
    'a priority fee over the most',
    (f) =>
      void (f.budget = computeBudgetInstructions({
        ...COMPUTE,
        unitPrice: COMPUTE.unitPrice * 2n,
      })),
    'fee_too_high',
  ],
  ['another Swig account', (f) => void (f.config = stranger), 'wrong_swig'],
  ['another wallet address', (f) => void (f.wallet = stranger), 'wrong_wallet'],
  ['the trade role', (f) => void (f.roleId = 1), 'wrong_role'],
  ['two transfers inside', async (f) => void f.inner.push(await transfer()), 'inner_count'],
  [
    'a SOL transfer inside',
    (f) =>
      void (f.inner = [
        getTransferSolInstruction({
          source: createNoopSigner(f.wallet),
          destination: stranger,
          amount: 1n,
        }),
      ]),
    'inner_program',
  ],
  [
    'the transfer names the device key',
    async (f) => void (f.inner = [await transfer({ to: beta.device.address })]),
    'inner_names_device',
  ],
  [
    'a Transfer, not TransferChecked',
    async (f) =>
      void (f.inner = [
        getTransferInstruction({
          source: await ata(f.wallet, USDC),
          destination: contactUsdc(),
          authority: f.wallet,
          amount: AMOUNT,
        }),
      ]),
    'not_transfer_checked',
  ],
  [
    'USDT named as the mint',
    async (f) => void (f.inner = [await transfer({ mint: USDT })]),
    'wrong_token',
  ],
  [
    'from the allowance’s USDT account',
    async (f) => void (f.inner = [await transfer({ source: await ata(f.wallet, USDT) })]),
    'wrong_source',
  ],
  [
    'to a stranger',
    async (f) => void (f.inner = [await transfer({ to: stranger })]),
    'wrong_recipient',
  ],
  [
    'to the contact’s USDT account',
    async (f) => void (f.inner = [await transfer({ to: beta.contacts[0]?.usdt ?? stranger })]),
    'wrong_recipient',
  ],
  [
    'to the contact’s wallet, not its token account',
    async (f) =>
      void (f.inner = [await transfer({ to: beta.contacts[0]?.owner.address ?? stranger })]),
    'wrong_recipient',
  ],
  [
    'another authority',
    async (f) => void (f.inner = [await transfer({ authority: stranger })]),
    'wrong_owner',
  ],
  [
    'decimals of 9',
    async (f) => void (f.inner = [await transfer({ decimals: 9 })]),
    'wrong_decimals',
  ],
  [
    'one base unit more',
    async (f) => void (f.inner = [await transfer({ amount: AMOUNT + 1n })]),
    'wrong_amount',
  ],
  [
    'one base unit less',
    async (f) => void (f.inner = [await transfer({ amount: AMOUNT - 1n })]),
    'wrong_amount',
  ],
  [
    'TransferChecked with a byte more',
    async (f) => {
      const t = await transfer();
      f.inner = [{ ...t, data: Uint8Array.from([...(t.data ?? []), 0]) }];
    },
    'not_transfer_checked',
  ],
  [
    'to the attacker’s account the server said was the contact’s',
    async (f) => void (f.inner = [await transfer({ to: attackers })]),
    'wrong_recipient',
  ],
];

describe('checkAllowanceTransaction for a payment', () => {
  it('passes the planned payment, which then lands', async () => {
    const planned = expectPlanned(
      await planPay({
        config: beta.plan.accounts.config,
        device: beta.device.address,
        roleId: 2,
        mint: USDC,
        decimals: 6,
        contact: firstContact().owner.address,
        amount: AMOUNT,
        computeBudget: COMPUTE,
      }),
    );
    const checked = await checkAllowanceTransaction(
      await decodePlanned(beta.svm, planned),
      expected(),
    );
    expect(checked).toMatchObject({
      ok: true,
      value: { kind: 'pay', roleId: 2, priorityFee: PRIORITY_FEE },
    });
    expect((await check(await fields())).ok).toBe(true);
    expectOk(await sendPlanned(beta.svm, planned, beta.device));
  });

  it.each(MUTATIONS)('refuses %s', async (_name, mutate, reason) => {
    const f = await fields();
    await mutate(f);
    expect(await check(f)).toEqual({ ok: false, reason });
  });

  it('refuses a payment that uses a lookup table, whoever it names', async () => {
    const f = await fields();
    const tables = { [stranger]: [contactUsdc()] };
    const decoded = await decodeInstructions(
      beta.svm,
      f.feePayer,
      [...f.budget, signV2(f)],
      tables,
    );
    expect(decoded.lookupTables).toEqual([stranger]);
    expect(await checkAllowanceTransaction(decoded, expected())).toEqual({
      ok: false,
      reason: 'account_from_lookup_table',
    });
  });

  it('refuses a Swig instruction that is not SignV2', async () => {
    const remove = getRemoveRoleInstruction({
      swig: beta.plan.accounts.config,
      payer: beta.device.address,
      actingRoleId: 2,
      actingAuthority: beta.device.address,
      roleId: 2,
    });
    const budget = computeBudgetInstructions(COMPUTE);
    const decoded = await decodeInstructions(beta.svm, beta.device.address, [...budget, remove]);
    expect(await checkAllowanceTransaction(decoded, expected())).toEqual({
      ok: false,
      reason: 'not_sign_v2',
    });
  });

  it('refuses an approval with a zero amount or a contact that is not an address', async () => {
    const decoded = await decodeInstructions(beta.svm, beta.device.address, [
      ...computeBudgetInstructions(COMPUTE),
      signV2(await fields()),
    ]);
    const bad: ExpectedAllowanceTransaction[] = [
      { ...expected(), amount: 0n } as ExpectedAllowanceTransaction,
      { ...expected(), contact: 'Mom' } as ExpectedAllowanceTransaction,
      { ...expected(), roleId: 0 },
    ];
    for (const approval of bad) {
      expect(await checkAllowanceTransaction(decoded, approval)).toEqual({
        ok: false,
        reason: 'invalid_approval',
      });
    }
  });

  it('refuses SignV2 data with a byte out of place', async () => {
    const f = await fields();
    const sign = signV2(f);
    const data = Uint8Array.from(sign.data ?? []);
    data[2] = (data[2] ?? 0) - 1;
    const decoded = await decodeInstructions(beta.svm, f.feePayer, [
      ...f.budget,
      { ...sign, data },
    ]);
    expect(await checkAllowanceTransaction(decoded, expected())).toEqual({
      ok: false,
      reason: 'malformed_sign_v2',
    });
  });
});
