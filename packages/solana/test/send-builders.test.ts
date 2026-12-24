import { getBase64Encoder, getTransactionDecoder, type Address } from '@solana/kit';
import { FailedTransactionMetadata, type LiteSVM } from 'litesvm';
import { describe, expect, it } from 'vitest';
import { checkInstructions } from '../src/check/index';
import { decodeTransaction } from '../src/decode/index';
import { associatedTokenAddress, parseTokenAccount, type RawAccount } from '../src/observe/index';
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from '../src/programs';
import {
  SOL_TRANSFER_UNITS,
  TOKEN_TRANSFER_UNITS,
  buildSolTransfer,
  buildTokenTransfer,
  type SendRequest,
} from '../src/send/index';
import { checkTransaction, type SendApproval } from '../src/verify/index';
import {
  ONE_SOL,
  TOKEN_ACCOUNT_RENT as RENT,
  USDC_MINT,
  USDT_MINT,
  tokenAccount,
  walletAccount,
} from './helpers/accounts';
import { addMint, addTokenAccount, blockhashOf, chainRpc, fund, newChain } from './helpers/litesvm';
import { NO_TABLES, addressOf } from './helpers/transactions';

const WALLET = addressOf(11);
const FRIEND = addressOf(12);
const AUTHORITY = addressOf(66);
const PRICE = 1_000n;

async function chain(): Promise<LiteSVM> {
  const svm = newChain();
  fund(svm, WALLET, ONE_SOL);
  for (const mint of [USDC_MINT, USDT_MINT]) {
    addMint(svm, mint, 6, AUTHORITY);
    addTokenAccount(svm, await associatedTokenAddress(WALLET, mint), {
      mint,
      owner: WALLET,
      amount: 10_000_000n,
    });
  }
  return svm;
}

function request(svm: LiteSVM, amount: bigint, extra: Partial<SendRequest> = {}): SendRequest {
  return {
    wallet: WALLET,
    recipient: FRIEND,
    recipientAccount: null,
    amount,
    lifetime: blockhashOf(svm),
    computeUnitPrice: PRICE,
    ...extra,
  };
}

function built<T>(result: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!result.ok) throw new Error(`expected a transaction, got ${result.reason}`);
  return result.value;
}

/** Runs the wire on LiteSVM: the units it used, and whether it landed. */
function run(svm: LiteSVM, wire: string): bigint {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const simulated = svm.simulateTransaction(transaction);
  if (simulated instanceof FailedTransactionMetadata) throw new Error(simulated.toString());
  const units = simulated.meta().computeUnitsConsumed();
  const sent = svm.sendTransaction(transaction);
  if (sent instanceof FailedTransactionMetadata) throw new Error(sent.toString());
  return units;
}

describe('buildSolTransfer', () => {
  it('builds a transfer the checker passes for the matching approval', async () => {
    const svm = await chain();
    const send = built(buildSolTransfer(request(svm, 250_000_000n)));
    const approval: SendApproval = {
      kind: 'send',
      wallet: WALLET,
      token: 'SOL',
      amount: 250_000_000n,
      recipient: FRIEND,
      maxNetworkFee: send.networkFee,
      accountDeposit: 0n,
    };
    const checked = await checkTransaction(send.wire, approval, {
      loadLookupTables: NO_TABLES,
      rpc: chainRpc(svm),
    });
    expect(checked.ok).toBe(true);
  });

  it('lands on chain within its compute limit and moves exactly the amount', async () => {
    const svm = await chain();
    const send = built(buildSolTransfer(request(svm, 250_000_000n)));
    const units = run(svm, send.wire);
    expect(units).toBeLessThanOrEqual(BigInt(SOL_TRANSFER_UNITS));
    expect(svm.getBalance(FRIEND)).toBe(250_000_000n);
    expect(svm.getBalance(WALLET)).toBe(ONE_SOL - 250_000_000n - send.networkFee);
  });

  it('is an unsigned v0 transaction from the wallet with a compute budget', async () => {
    const svm = await chain();
    const send = built(buildSolTransfer(request(svm, 1n)));
    const decoded = await decodeTransaction(send.wire, NO_TABLES);
    if (!decoded.ok) throw new Error(decoded.reason);
    expect(decoded.value.version).toBe(0);
    expect(decoded.value.feePayer).toBe(WALLET);
    expect(decoded.value.signers).toEqual([{ address: WALLET, writable: true, signed: false }]);
    expect(decoded.value.lifetimeToken).toBe(blockhashOf(svm).blockhash);
    const allowed = checkInstructions(decoded.value, 'send');
    if (!allowed.ok) throw new Error(allowed.reason);
    expect(allowed.value.instructions.map((each) => each.kind)).toEqual([
      'compute_budget.set_compute_unit_limit',
      'compute_budget.set_compute_unit_price',
      'system.transfer',
    ]);
    expect(allowed.value.computeBudget.priorityFee).toBe(1n);
    expect(send.networkFee).toBe(5_001n);
  });

  it('quotes the fee the checker reads at the highest price it takes, and takes none above', async () => {
    const svm = await chain();
    const send = built(buildSolTransfer(request(svm, 1n, { computeUnitPrice: 10_000n })));
    const decoded = await decodeTransaction(send.wire, NO_TABLES);
    if (!decoded.ok) throw new Error(decoded.reason);
    const allowed = checkInstructions(decoded.value, 'send');
    if (!allowed.ok) throw new Error(allowed.reason);
    expect(allowed.value.computeBudget.priorityFee).toBe(10n);
    expect(send.networkFee).toBe(5_010n);
    expect(buildSolTransfer(request(svm, 1n, { computeUnitPrice: 10_001n }))).toEqual({
      ok: false,
      reason: 'invalid_request',
    });
  });

  it('leaves out the price instruction when the price is zero', async () => {
    const svm = await chain();
    const send = built(buildSolTransfer(request(svm, 1n, { computeUnitPrice: 0n })));
    const decoded = await decodeTransaction(send.wire, NO_TABLES);
    if (!decoded.ok) throw new Error(decoded.reason);
    expect(decoded.value.instructions).toHaveLength(2);
    expect(send.networkFee).toBe(5_000n);
  });
});

describe('buildTokenTransfer', () => {
  describe.each([
    ['USDC', USDC_MINT],
    ['USDT', USDT_MINT],
  ] as const)('%s', (token, mint) => {
    const approvalFor = (networkFee: bigint, accountDeposit: bigint): SendApproval => ({
      kind: 'send',
      wallet: WALLET,
      token,
      amount: 1_500_000n,
      recipient: FRIEND,
      maxNetworkFee: networkFee,
      accountDeposit,
    });

    it('builds a send that opens the contact’s account, which the checker passes', async () => {
      const svm = await chain();
      const send = built(await buildTokenTransfer({ ...request(svm, 1_500_000n), token }));
      const checked = await checkTransaction(send.wire, approvalFor(send.networkFee, RENT), {
        loadLookupTables: NO_TABLES,
        rpc: chainRpc(svm),
      });
      expect(checked.ok).toBe(true);
    });

    it('builds a send to an existing account, which the checker passes with no deposit', async () => {
      const svm = await chain();
      const friendAccount = await associatedTokenAddress(FRIEND, mint);
      addTokenAccount(svm, friendAccount, { mint, owner: FRIEND, amount: 0n });
      const send = built(await buildTokenTransfer({ ...request(svm, 1_500_000n), token }));
      const checked = await checkTransaction(send.wire, approvalFor(send.networkFee, 0n), {
        loadLookupTables: NO_TABLES,
        rpc: chainRpc(svm),
      });
      expect(checked.ok).toBe(true);
    });

    it('lands on chain within its compute limit', async () => {
      const svm = await chain();
      const send = built(await buildTokenTransfer({ ...request(svm, 1_500_000n), token }));
      const units = run(svm, send.wire);
      expect(units).toBeLessThanOrEqual(BigInt(TOKEN_TRANSFER_UNITS));
      const friendAccount = svm.getAccount(await associatedTokenAddress(FRIEND, mint));
      if (!friendAccount.exists) throw new Error('the account was not opened');
      const raw: RawAccount = {
        lamports: friendAccount.lamports,
        programOwner: friendAccount.programAddress,
        executable: false,
        data: Uint8Array.from(friendAccount.data),
      };
      expect(parseTokenAccount(raw)).toMatchObject({ owner: FRIEND, mint, amount: 1_500_000n });
    });
  });

  it('refuses SOL, which buildSolTransfer sends', async () => {
    const svm = await chain();
    expect(await buildTokenTransfer({ ...request(svm, 1n), token: 'SOL' })).toEqual({
      ok: false,
      reason: 'invalid_request',
    });
  });
});

describe('builders refuse a bad recipient or request', () => {
  const program: RawAccount = {
    lamports: 1n,
    programOwner: 'NativeLoader1111111111111111111111111111111' as Address,
    executable: true,
    data: new Uint8Array(),
  };
  const programData: RawAccount = {
    lamports: 1n,
    programOwner: 'BPFLoaderUpgradeab1e11111111111111111111111' as Address,
    executable: false,
    data: new Uint8Array(45),
  };
  const tokens = tokenAccount({ mint: USDC_MINT, owner: AUTHORITY, amount: 0n });
  const pda: RawAccount = {
    lamports: 1n,
    programOwner: AUTHORITY,
    executable: false,
    data: new Uint8Array(8),
  };

  it.each([
    [
      'the sender itself',
      { recipient: WALLET, recipientAccount: walletAccount(ONE_SOL) },
      'recipient_is_sender',
    ],
    ['a program', { recipient: SYSTEM_PROGRAM, recipientAccount: program }, 'recipient_is_program'],
    ['a program’s data', { recipientAccount: programData }, 'recipient_is_program'],
    ['a token account', { recipientAccount: tokens }, 'recipient_is_token_account'],
    ['another program’s account', { recipientAccount: pda }, 'recipient_not_wallet'],
    ['a zero amount', { amount: 0n }, 'invalid_request'],
    ['a recipient that is not an address', { recipient: 'Mummy' as Address }, 'invalid_request'],
    [
      'a blockhash that is not one',
      { lifetime: { blockhash: 'nope', lastValidBlockHeight: 1n } },
      'invalid_request',
    ],
    ['a price above 0.01 lamports a unit', { computeUnitPrice: 10_001n }, 'invalid_request'],
  ] as const)('refuses %s', async (_label, extra, reason) => {
    const svm = await chain();
    const input = { ...request(svm, 1n), ...extra };
    expect(buildSolTransfer(input)).toEqual({ ok: false, reason });
    expect(await buildTokenTransfer({ ...input, token: 'USDC' })).toEqual({ ok: false, reason });
  });

  it('passes a fresh address and a plain wallet', async () => {
    const svm = await chain();
    expect(buildSolTransfer(request(svm, 1n)).ok).toBe(true);
    expect(buildSolTransfer(request(svm, 1n, { recipientAccount: walletAccount(1n) })).ok).toBe(
      true,
    );
    expect(TOKEN_PROGRAM).not.toBe(SYSTEM_PROGRAM);
  });
});
