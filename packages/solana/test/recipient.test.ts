import { getTransferSolInstruction } from '@solana-program/system';
import {
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from '@solana-program/token';
import { createNoopSigner, type Address, type Instruction } from '@solana/kit';
import type { LiteSVM } from 'litesvm';
import { describe, expect, it } from 'vitest';
import { associatedTokenAddress } from '../src/observe/index';
import { TOKEN_PROGRAM } from '../src/programs';
import { buildSolTransfer } from '../src/send/index';
import { checkTransaction, type SendApproval } from '../src/verify/index';
import { ONE_SOL, USDC_MINT } from './helpers/accounts';
import {
  addMint,
  addTokenAccount,
  blockhashOf,
  chainRpc,
  fund,
  newChain,
  wireOn,
} from './helpers/litesvm';
import { NO_TABLES, addressOf } from './helpers/transactions';

const WALLET = addressOf(11);
/** On the curve, like any wallet. */
const FRIEND = addressOf(12);
/** Off the curve, like a program-derived address. */
const PDA = addressOf(2);
const ATTACKER = addressOf(66);
const signer = createNoopSigner(WALLET);

async function usdcChain(): Promise<LiteSVM> {
  const svm = newChain();
  fund(svm, WALLET, ONE_SOL);
  addMint(svm, USDC_MINT, 6, ATTACKER);
  addTokenAccount(svm, await associatedTokenAddress(WALLET, USDC_MINT), {
    mint: USDC_MINT,
    owner: WALLET,
    amount: 10_000_000n,
  });
  return svm;
}

const usdcApproval = (recipient: Address): SendApproval => ({
  kind: 'send',
  wallet: WALLET,
  token: 'USDC',
  amount: 1_500_000n,
  recipient,
  maxNetworkFee: 100_000n,
  accountDeposit: 1_488_440n,
});

async function usdcSend(recipient: Address): Promise<Instruction[]> {
  const [source, destination] = await Promise.all([
    associatedTokenAddress(WALLET, USDC_MINT),
    associatedTokenAddress(recipient, USDC_MINT),
  ]);
  return [
    getCreateAssociatedTokenIdempotentInstruction({
      payer: signer,
      ata: destination,
      owner: recipient,
      mint: USDC_MINT,
    }),
    getTransferCheckedInstruction({
      source,
      mint: USDC_MINT,
      destination,
      authority: signer,
      amount: 1_500_000n,
      decimals: 6,
    }),
  ];
}

async function reasonFor(
  svm: LiteSVM,
  instructions: readonly Instruction[],
  approval: SendApproval,
) {
  const result = await checkTransaction(wireOn(svm, WALLET, instructions), approval, {
    loadLookupTables: NO_TABLES,
    rpc: chainRpc(svm),
  });
  return result.ok ? 'passes' : result.reason;
}

describe('checkTransaction: the contact is classified on the browser’s own RPC', () => {
  it('passes a contact that is a fresh wallet address', async () => {
    const svm = await usdcChain();
    expect(await reasonFor(svm, await usdcSend(FRIEND), usdcApproval(FRIEND))).toBe('passes');
  });

  it('refuses a contact whose address is a token account', async () => {
    const svm = await usdcChain();
    addTokenAccount(svm, FRIEND, { mint: USDC_MINT, owner: ATTACKER, amount: 0n });
    expect(await reasonFor(svm, await usdcSend(FRIEND), usdcApproval(FRIEND))).toBe(
      'recipient_is_token_account',
    );
  });

  it('refuses a contact whose address is a program', async () => {
    const svm = await usdcChain();
    const send = getTransferSolInstruction({
      source: signer,
      destination: TOKEN_PROGRAM,
      amount: 1n,
    });
    const approval: SendApproval = {
      ...usdcApproval(TOKEN_PROGRAM),
      token: 'SOL',
      amount: 1n,
      accountDeposit: 0n,
    };
    expect(await reasonFor(svm, [send], approval)).toBe('recipient_is_program');
  });

  it('refuses a contact at a program-derived address, though nothing is stored there yet', async () => {
    const svm = await usdcChain();
    expect(await reasonFor(svm, await usdcSend(PDA), usdcApproval(PDA))).toBe(
      'recipient_not_wallet',
    );
  });

  it('refuses when the browser’s RPC cannot say what the contact is', async () => {
    const svm = await usdcChain();
    const rpc = chainRpc(svm);
    const failing = { ...rpc, getAccounts: () => Promise.reject(new Error('rpc text')) };
    const result = await checkTransaction(
      wireOn(svm, WALLET, await usdcSend(FRIEND)),
      usdcApproval(FRIEND),
      {
        loadLookupTables: NO_TABLES,
        rpc: failing,
      },
    );
    expect(result).toEqual({ ok: false, reason: 'simulation_unavailable' });
  });
});

describe('the builders refuse a program-derived recipient too', () => {
  it('refuses to build a send to an address off the curve', () => {
    const svm = newChain();
    const send = buildSolTransfer({
      wallet: WALLET,
      recipient: PDA,
      recipientAccount: null,
      amount: 1n,
      lifetime: blockhashOf(svm),
      computeUnitPrice: 0n,
    });
    expect(send).toEqual({ ok: false, reason: 'recipient_not_wallet' });
  });
});
