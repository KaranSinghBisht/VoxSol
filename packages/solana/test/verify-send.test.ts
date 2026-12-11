import { getAssignInstruction, getTransferSolInstruction } from '@solana-program/system';
import {
  AuthorityType,
  getApproveInstruction,
  getBurnInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  getSetAuthorityInstruction,
  getTransferCheckedInstruction,
} from '@solana-program/token';
import {
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner,
  getBase64EncodedWireTransaction,
  type Address,
  type Instruction,
} from '@solana/kit';
import type { LiteSVM } from 'litesvm';
import { describe, expect, it } from 'vitest';
import { associatedTokenAddress } from '../src/observe/index';
import { checkTransaction, type SendApproval } from '../src/verify/index';
import { ONE_SOL, USDC_MINT } from './helpers/accounts';
import { limit, price, raw } from './helpers/instructions';
import { addMint, addTokenAccount, chainRpc, fund, newChain, wireOn } from './helpers/litesvm';
import { NO_TABLES, addressOf, messageOf, tablesLoader } from './helpers/transactions';

const WALLET = addressOf(11);
const FRIEND = addressOf(12);
const ATTACKER = addressOf(66);
const TABLE = addressOf(90);
const signer = createNoopSigner(WALLET);
const RENT = 1_488_440n;

const USDC_APPROVAL: SendApproval = {
  kind: 'send',
  wallet: WALLET,
  token: 'USDC',
  amount: 1_500_000n,
  recipient: FRIEND,
  maxNetworkFee: 100_000n,
  accountDeposit: RENT,
};

const SOL_APPROVAL: SendApproval = {
  kind: 'send',
  wallet: WALLET,
  token: 'SOL',
  amount: 250_000_000n,
  recipient: FRIEND,
  maxNetworkFee: 100_000n,
  accountDeposit: 0n,
};

interface Chain {
  readonly svm: LiteSVM;
  readonly walletUsdc: Address;
  readonly friendUsdc: Address;
  readonly attackerUsdc: Address;
}

async function chain(): Promise<Chain> {
  const svm = newChain();
  fund(svm, WALLET, ONE_SOL);
  addMint(svm, USDC_MINT, 6, ATTACKER);
  const walletUsdc = await associatedTokenAddress(WALLET, USDC_MINT);
  addTokenAccount(svm, walletUsdc, { mint: USDC_MINT, owner: WALLET, amount: 10_000_000n });
  return {
    svm,
    walletUsdc,
    friendUsdc: await associatedTokenAddress(FRIEND, USDC_MINT),
    attackerUsdc: await associatedTokenAddress(ATTACKER, USDC_MINT),
  };
}

const create = (ata: Address, owner: Address) =>
  getCreateAssociatedTokenIdempotentInstruction({ payer: signer, ata, owner, mint: USDC_MINT });

const transfer = (c: Chain, destination: Address, amount = 1_500_000n) =>
  getTransferCheckedInstruction({
    source: c.walletUsdc,
    mint: USDC_MINT,
    destination,
    authority: signer,
    amount,
    decimals: 6,
  });

const honestUsdc = (c: Chain): Instruction[] => [
  limit(60_000),
  price(10_000n),
  create(c.friendUsdc, FRIEND),
  transfer(c, c.friendUsdc),
];

async function check(c: Chain, wire: string, approval: SendApproval = USDC_APPROVAL) {
  return checkTransaction(wire, approval, { loadLookupTables: NO_TABLES, rpc: chainRpc(c.svm) });
}

async function reasonFor(c: Chain, instructions: readonly Instruction[], approval?: SendApproval) {
  const result = await check(c, wireOn(c.svm, WALLET, instructions), approval);
  return result.ok ? 'passes' : result.reason;
}

describe('checkTransaction: honest sends pass', () => {
  it('passes 1.5 USDC to a contact, opening their account', async () => {
    const c = await chain();
    const result = await check(c, wireOn(c.svm, WALLET, honestUsdc(c)));
    if (!result.ok) throw new Error(result.reason);
    expect(result.value.observed.deposits.openedForOthers).toEqual([
      { address: c.friendUsdc, owner: FRIEND, mint: USDC_MINT, lamports: RENT },
    ]);
  });

  it('passes 0.25 SOL to a contact', async () => {
    const c = await chain();
    const send = getTransferSolInstruction({
      source: signer,
      destination: FRIEND,
      amount: 250_000_000n,
    });
    expect(await reasonFor(c, [limit(1_000), price(1_000n), send], SOL_APPROVAL)).toBe('passes');
  });
});

describe('checkTransaction: hostile sends are refused', () => {
  it.each([
    [
      'an extra Approve',
      (c: Chain) =>
        getApproveInstruction({
          source: c.walletUsdc,
          delegate: ATTACKER,
          owner: signer,
          amount: 1n,
        }),
    ],
    [
      'an extra SetAuthority',
      (c: Chain) =>
        getSetAuthorityInstruction({
          owned: c.walletUsdc,
          owner: signer,
          authorityType: AuthorityType.AccountOwner,
          newAuthority: ATTACKER,
        }),
    ],
    [
      'a System Assign of the wallet',
      () => getAssignInstruction({ account: signer, programAddress: ATTACKER }),
    ],
    [
      'an allowed program’s unknown instruction (Burn)',
      (c: Chain) =>
        getBurnInstruction({
          account: c.walletUsdc,
          mint: USDC_MINT,
          authority: signer,
          amount: 1n,
        }),
    ],
  ])('refuses %s', async (_label, extra) => {
    const c = await chain();
    expect(await reasonFor(c, [...honestUsdc(c), extra(c)])).toBe('instruction_not_allowed');
  });

  it('refuses an unknown program', async () => {
    const c = await chain();
    const unknown = raw('Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo' as Address, [104, 105]);
    expect(await reasonFor(c, [...honestUsdc(c), unknown])).toBe('program_not_allowed');
  });

  it('refuses a second transfer to an attacker', async () => {
    const c = await chain();
    const second = [create(c.attackerUsdc, ATTACKER), transfer(c, c.attackerUsdc, 1n)];
    expect(await reasonFor(c, [...honestUsdc(c), ...second])).toBe('unexpected_movement');
  });

  it('refuses the right amount to the wrong recipient', async () => {
    const c = await chain();
    const instructions = [create(c.attackerUsdc, ATTACKER), transfer(c, c.attackerUsdc)];
    expect(await reasonFor(c, instructions)).toBe('wrong_recipient');
  });

  it('refuses a recipient token account owned by someone else', async () => {
    const c = await chain();
    const theirs = addressOf(67);
    addTokenAccount(c.svm, theirs, { mint: USDC_MINT, owner: ATTACKER, amount: 0n });
    expect(await reasonFor(c, [transfer(c, theirs)])).toBe('wrong_recipient');
  });

  it('refuses an amount one base unit too high', async () => {
    const c = await chain();
    const instructions = [create(c.friendUsdc, FRIEND), transfer(c, c.friendUsdc, 1_500_001n)];
    expect(await reasonFor(c, instructions)).toBe('wrong_amount');
  });

  it('refuses a SOL amount one lamport too high', async () => {
    const c = await chain();
    const send = getTransferSolInstruction({
      source: signer,
      destination: FRIEND,
      amount: 250_000_001n,
    });
    expect(await reasonFor(c, [send], SOL_APPROVAL)).toBe('wrong_amount');
  });

  it('refuses SOL sent when USDC was approved', async () => {
    const c = await chain();
    const send = getTransferSolInstruction({
      source: signer,
      destination: FRIEND,
      amount: 1_500_000n,
    });
    expect(await reasonFor(c, [send])).toBe('wrong_token');
  });

  it('refuses a fee payer swap', async () => {
    const c = await chain();
    fund(c.svm, ATTACKER, ONE_SOL);
    const result = await check(c, wireOn(c.svm, ATTACKER, honestUsdc(c)));
    expect(result).toEqual({ ok: false, reason: 'unexpected_fee_payer' });
  });

  it('refuses an extra required signer', async () => {
    const c = await chain();
    // Every instruction is on the allowlist; the account creation names a second payer.
    const theirCreate = getCreateAssociatedTokenIdempotentInstruction({
      payer: createNoopSigner(ATTACKER),
      ata: c.friendUsdc,
      owner: FRIEND,
      mint: USDC_MINT,
    });
    expect(await reasonFor(c, [theirCreate, transfer(c, c.friendUsdc)])).toBe('unexpected_signer');
  });

  it('refuses a deposit the user did not hear', async () => {
    const c = await chain();
    expect(await reasonFor(c, honestUsdc(c), { ...USDC_APPROVAL, accountDeposit: 0n })).toBe(
      'deposit_too_high',
    );
  });

  it('refuses a priority fee above the cap', async () => {
    const c = await chain();
    const costly = [
      limit(60_000),
      price(10_000_000n),
      create(c.friendUsdc, FRIEND),
      transfer(c, c.friendUsdc),
    ];
    expect(await reasonFor(c, costly)).toBe('fee_too_high');
  });

  it('refuses a send that drains the SOL reserve', async () => {
    const c = await chain();
    const amount = ONE_SOL - 5_000n - 4_000_000n;
    const send = getTransferSolInstruction({ source: signer, destination: FRIEND, amount });
    expect(await reasonFor(c, [send], { ...SOL_APPROVAL, amount })).toBe('sol_reserve');
  });

  it('refuses a send that fails on chain', async () => {
    const c = await chain();
    const tooMuch = { ...USDC_APPROVAL, amount: 10_000_001n };
    const instructions = [create(c.friendUsdc, FRIEND), transfer(c, c.friendUsdc, 10_000_001n)];
    expect(await reasonFor(c, instructions, tooMuch)).toBe('simulation_failed');
  });

  it('refuses a malformed approval before reading the transaction', async () => {
    const c = await chain();
    expect(await reasonFor(c, honestUsdc(c), { ...USDC_APPROVAL, recipient: WALLET })).toBe(
      'invalid_approval',
    );
  });
});

describe('checkTransaction: lookup tables', () => {
  function wireWithTable(instructions: readonly Instruction[], table: readonly Address[]): string {
    const message = compressTransactionMessageUsingAddressLookupTables(
      messageOf(WALLET, instructions),
      {
        [TABLE]: [...table],
      },
    );
    return getBase64EncodedWireTransaction(compileTransaction(message));
  }

  it('refuses an Approve whose accounts hide behind a lookup table', async () => {
    const c = await chain();
    const approve = getApproveInstruction({
      source: c.walletUsdc,
      delegate: ATTACKER,
      owner: signer,
      amount: 1n,
    });
    const wire = wireWithTable([...honestUsdc(c), approve], [c.walletUsdc, ATTACKER]);
    const loader = tablesLoader({ [TABLE]: [c.walletUsdc, ATTACKER] });
    const result = await checkTransaction(wire, USDC_APPROVAL, {
      loadLookupTables: loader,
      rpc: chainRpc(c.svm),
    });
    expect(result).toEqual({ ok: false, reason: 'instruction_not_allowed' });
  });

  it.each([
    ['as the friend’s account', (c: Chain) => c.friendUsdc],
    ['as someone else’s', (c: Chain) => c.attackerUsdc],
  ])('refuses a destination only a table names, read %s', async (_label, read) => {
    const c = await chain();
    const wire = wireWithTable(honestUsdc(c).slice(3), [c.friendUsdc]);
    const result = await checkTransaction(wire, USDC_APPROVAL, {
      loadLookupTables: tablesLoader({ [TABLE]: [read(c)] }),
      rpc: chainRpc(c.svm),
    });
    expect(result).toEqual({ ok: false, reason: 'account_from_lookup_table' });
  });

  it('refuses when the RPC loaded other addresses than the browser’s loader', async () => {
    const c = await chain();
    const rpc = chainRpc(c.svm);
    const lying = {
      ...rpc,
      simulate: async (wire: string, addresses: readonly Address[], slot: bigint) => ({
        ...(await rpc.simulate(wire, addresses, slot)),
        loadedAddresses: { writable: [c.attackerUsdc], readonly: [] },
      }),
    };
    const result = await checkTransaction(wireOn(c.svm, WALLET, honestUsdc(c)), USDC_APPROVAL, {
      loadLookupTables: NO_TABLES,
      rpc: lying,
    });
    expect(result).toEqual({ ok: false, reason: 'lookup_table_mismatch' });
  });
});
