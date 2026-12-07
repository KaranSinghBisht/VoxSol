import { getTransferSolInstruction } from '@solana-program/system';
import {
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from '@solana-program/token';
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
} from '@solana/kit';
import type { LiteSVM } from 'litesvm';
import { describe, expect, it } from 'vitest';
import { checkInstructions } from '../src/check/index';
import { decodeTransaction } from '../src/decode/index';
import {
  associatedTokenAddress,
  observeTransaction,
  userTokenAccountsOf,
} from '../src/observe/index';
import { ONE_SOL, SOL_MINT, TOKEN_ACCOUNT_RENT, USDC_MINT } from './helpers/accounts';
import { limit, price } from './helpers/instructions';
import { addMint, addTokenAccount, blockhashOf, chainRpc, fund, newChain } from './helpers/litesvm';
import { NO_TABLES, addressOf } from './helpers/transactions';

const WALLET = addressOf(11);
const FRIEND = addressOf(12);
const ATTACKER = addressOf(66);
const signer = createNoopSigner(WALLET);

function wireOn(svm: LiteSVM, instructions: readonly Instruction[]): string {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (each) => setTransactionMessageFeePayer(WALLET, each),
    (each) => setTransactionMessageLifetimeUsingBlockhash(blockhashOf(svm), each),
    (each) => appendTransactionMessageInstructions(instructions, each),
  );
  return getBase64EncodedWireTransaction(compileTransaction(message));
}

async function observe(svm: LiteSVM, instructions: readonly Instruction[]) {
  const decoded = await decodeTransaction(wireOn(svm, instructions), NO_TABLES);
  if (!decoded.ok) throw new Error(decoded.reason);
  const allowed = checkInstructions(decoded.value, 'send');
  if (!allowed.ok) throw new Error(allowed.reason);
  const request = {
    transaction: decoded.value,
    computeBudget: allowed.value.computeBudget,
    wallet: WALLET,
    userTokenAccounts: await userTokenAccountsOf(WALLET),
  };
  return observeTransaction(request, chainRpc(svm));
}

async function usdcChain() {
  const svm = newChain();
  fund(svm, WALLET, ONE_SOL);
  addMint(svm, USDC_MINT, 6, ATTACKER);
  const walletUsdc = await associatedTokenAddress(WALLET, USDC_MINT);
  addTokenAccount(svm, walletUsdc, { mint: USDC_MINT, owner: WALLET, amount: 10_000_000n });
  return { svm, walletUsdc, friendUsdc: await associatedTokenAddress(FRIEND, USDC_MINT) };
}

function sendUsdc(walletUsdc: Address, friendUsdc: Address, amount: bigint): Instruction[] {
  return [
    limit(60_000),
    price(10_000n),
    getCreateAssociatedTokenIdempotentInstruction({
      payer: signer,
      ata: friendUsdc,
      owner: FRIEND,
      mint: USDC_MINT,
    }),
    getTransferCheckedInstruction({
      source: walletUsdc,
      mint: USDC_MINT,
      destination: friendUsdc,
      authority: signer,
      amount,
      decimals: 6,
    }),
  ];
}

describe('observeTransaction on LiteSVM', () => {
  it('sees a SOL transfer leave, with the fee apart', async () => {
    const svm = newChain();
    fund(svm, WALLET, ONE_SOL);
    const transfer = getTransferSolInstruction({
      source: signer,
      destination: FRIEND,
      amount: 250_000_000n,
    });
    const observed = await observe(svm, [limit(1_000), price(1_000_000n), transfer]);
    if (!observed.ok) throw new Error(observed.reason);
    expect(observed.value.movements).toEqual([
      { mint: SOL_MINT, leaves: 250_000_000n, arrives: 0n },
    ]);
    // 1,000 units at 1,000,000 micro-lamports is 1,000 lamports of priority fee.
    expect(observed.value.fee).toEqual({
      payer: WALLET,
      paidByUser: true,
      base: 5_000n,
      priority: 1_000n,
    });
    expect(observed.value.wallet).toEqual({
      lamportsBefore: ONE_SOL,
      lamportsAfter: ONE_SOL - 250_000_000n - 6_000n,
    });
    expect(observed.value.authorityChanges).toEqual([]);
  });

  it('sees USDC leave and the deposit that opens the friend’s account', async () => {
    const { svm, walletUsdc, friendUsdc } = await usdcChain();
    const observed = await observe(svm, sendUsdc(walletUsdc, friendUsdc, 1_500_000n));
    if (!observed.ok) throw new Error(observed.reason);
    const rent = svm.minimumBalanceForRentExemption(165n);
    expect(observed.value.movements).toEqual([
      { mint: SOL_MINT, leaves: rent, arrives: 0n },
      { mint: USDC_MINT, leaves: 1_500_000n, arrives: 0n },
    ]);
    expect(observed.value.deposits).toEqual({
      intoOwnAccounts: 0n,
      refundedFromOwnAccounts: 0n,
      openedForOthers: [{ address: friendUsdc, owner: FRIEND, mint: USDC_MINT, lamports: rent }],
      openedOwnAccounts: [],
    });
    expect(rent).toBe(TOKEN_ACCOUNT_RENT);
  });

  it('sees no deposit when the friend’s account already exists', async () => {
    const { svm, walletUsdc, friendUsdc } = await usdcChain();
    addTokenAccount(svm, friendUsdc, { mint: USDC_MINT, owner: FRIEND, amount: 0n });
    const observed = await observe(svm, sendUsdc(walletUsdc, friendUsdc, 1_500_000n));
    if (!observed.ok) throw new Error(observed.reason);
    expect(observed.value.movements).toEqual([
      { mint: USDC_MINT, leaves: 1_500_000n, arrives: 0n },
    ]);
    expect(observed.value.deposits.openedForOthers).toEqual([]);
  });

  it('refuses a transaction that fails on chain, with a fixed code', async () => {
    const { svm, walletUsdc, friendUsdc } = await usdcChain();
    const observed = await observe(svm, sendUsdc(walletUsdc, friendUsdc, 10_000_001n));
    expect(observed).toEqual({ ok: false, reason: 'simulation_failed' });
  });
});
