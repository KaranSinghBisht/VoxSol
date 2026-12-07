import { getTransferSolInstruction } from '@solana-program/system';
import {
  createNoopSigner,
  generateKeyPair,
  getAddressFromPublicKey,
  getBase64Encoder,
  signBytes,
  type Address,
} from '@solana/kit';
import type { LiteSVM } from 'litesvm';
import { describe, expect, it } from 'vitest';
import { associatedTokenAddress } from '../src/observe/index';
import { JUPITER_ORDER_ENGINE } from '../src/programs';
import { buildSolTransfer } from '../src/send/index';
import {
  checkTransaction,
  confirmSignedTransaction,
  isCheckedAndUnsigned,
  type CheckedTransaction,
  type SendApproval,
} from '../src/verify/index';
import { ONE_SOL, SOL_MINT, USDC_MINT, tokenAccount, walletAccount } from './helpers/accounts';
import { blockhashOf, chainRpc, fund, newChain, wireOn } from './helpers/litesvm';
import { fillInstruction } from './helpers/routes';
import { scriptedRpc } from './helpers/scenario';
import { NO_TABLES, addressOf, base64, wireBytes, wireOf } from './helpers/transactions';

const FRIEND = addressOf(12);
const MAKER = addressOf(70);

/** A throwaway Ed25519 key made for the test: never anyone's wallet. */
async function throwawayWallet() {
  const keys = await generateKeyPair();
  return { keys, address: await getAddressFromPublicKey(keys.publicKey) };
}

function approvalFor(wallet: Address, networkFee: bigint): SendApproval {
  return {
    kind: 'send',
    wallet,
    token: 'SOL',
    amount: 1_000_000n,
    recipient: FRIEND,
    maxNetworkFee: networkFee,
    accountDeposit: 0n,
  };
}

/** Splits wire bytes into signatures and message, so a test can refill the slots. */
function parts(wire: string): { signatures: Uint8Array[]; message: Uint8Array } {
  const bytes = Uint8Array.from(getBase64Encoder().encode(wire));
  const count = bytes[0] ?? 0;
  const signatures = Array.from({ length: count }, (_, index) =>
    bytes.slice(1 + 64 * index, 65 + 64 * index),
  );
  return { signatures, message: bytes.slice(1 + 64 * count) };
}

function withSlot(wire: string, index: number, signature: Uint8Array): string {
  const { signatures, message } = parts(wire);
  signatures[index] = signature;
  return base64(wireBytes(signatures, message));
}

interface Setup {
  readonly svm: LiteSVM;
  readonly wallet: Awaited<ReturnType<typeof throwawayWallet>>;
  readonly checked: CheckedTransaction;
}

async function checkedSend(prefill?: Uint8Array): Promise<Setup> {
  const wallet = await throwawayWallet();
  const svm = newChain();
  fund(svm, wallet.address, ONE_SOL);
  const lifetime = blockhashOf(svm);
  const send = buildSolTransfer({
    wallet: wallet.address,
    recipient: FRIEND,
    recipientAccount: null,
    amount: 1_000_000n,
    lifetime,
    computeUnitPrice: 0n,
  });
  if (!send.ok) throw new Error(send.reason);
  const wire = prefill === undefined ? send.value.wire : withSlot(send.value.wire, 0, prefill);
  const result = await checkTransaction(wire, approvalFor(wallet.address, send.value.networkFee), {
    loadLookupTables: NO_TABLES,
    rpc: chainRpc(svm),
  });
  if (!result.ok) throw new Error(result.reason);
  return { svm, wallet, checked: result.value };
}

async function signedBy(
  setup: Setup,
  keys: CryptoKeyPair,
  message = setup.checked.transaction.messageBytes,
) {
  return signBytes(keys.privateKey, message);
}

describe('confirmSignedTransaction', () => {
  it('passes the checked transaction with the wallet’s own valid signature', async () => {
    const setup = await checkedSend();
    const signed = withSlot(
      setup.checked.transaction.wire,
      0,
      await signedBy(setup, setup.wallet.keys),
    );
    expect(await confirmSignedTransaction(setup.checked, signed)).toEqual({
      ok: true,
      value: null,
    });
  });

  it('refuses 64 bytes of 0x01 in the wallet’s slot', async () => {
    const setup = await checkedSend();
    const signed = withSlot(setup.checked.transaction.wire, 0, new Uint8Array(64).fill(1));
    expect(await confirmSignedTransaction(setup.checked, signed)).toEqual({
      ok: false,
      reason: 'signature_invalid',
    });
  });

  it('refuses a valid signature by another key', async () => {
    const setup = await checkedSend();
    const other = await throwawayWallet();
    const signed = withSlot(setup.checked.transaction.wire, 0, await signedBy(setup, other.keys));
    expect(await confirmSignedTransaction(setup.checked, signed)).toEqual({
      ok: false,
      reason: 'signature_invalid',
    });
  });

  it('refuses an empty wallet slot', async () => {
    const setup = await checkedSend();
    expect(await confirmSignedTransaction(setup.checked, setup.checked.transaction.wire)).toEqual({
      ok: false,
      reason: 'signature_missing',
    });
  });

  it('refuses a transaction the wallet’s slot was already filled in when it was checked', async () => {
    const setup = await checkedSend(new Uint8Array(64).fill(9));
    const signed = withSlot(
      setup.checked.transaction.wire,
      0,
      await signedBy(setup, setup.wallet.keys),
    );
    expect(await confirmSignedTransaction(setup.checked, signed)).toEqual({
      ok: false,
      reason: 'unexpected_signature',
    });
  });

  it('refuses an object checkTransaction never returned, however alike', async () => {
    const setup = await checkedSend();
    const signed = withSlot(
      setup.checked.transaction.wire,
      0,
      await signedBy(setup, setup.wallet.keys),
    );
    const lookalike = { ...setup.checked };
    expect(await confirmSignedTransaction(lookalike, signed)).toEqual({
      ok: false,
      reason: 'transaction_not_checked',
    });
  });

  it('refuses a changed blockhash, though the wallet signed the changed message', async () => {
    const setup = await checkedSend();
    const { message } = parts(setup.checked.transaction.wire);
    // v0: version, header (3), the account count, the accounts, then the blockhash.
    const at = 1 + 3 + 1 + (message[4] ?? 0) * 32;
    message[at] = (message[at] ?? 0) ^ 0xff;
    const signature = await signedBy(setup, setup.wallet.keys, message);
    const signed = base64(wireBytes([signature], message));
    expect(await confirmSignedTransaction(setup.checked, signed)).toEqual({
      ok: false,
      reason: 'signed_message_changed',
    });
  });

  it.each([
    [
      'a changed fee payer',
      (setup: Setup) =>
        wireOn(setup.svm, FRIEND, [
          getTransferSolInstruction({
            source: createNoopSigner(setup.wallet.address),
            destination: FRIEND,
            amount: 1_000_000n,
          }),
        ]),
    ],
    [
      'an extra instruction',
      (setup: Setup) =>
        wireOn(setup.svm, setup.wallet.address, [
          getTransferSolInstruction({
            source: createNoopSigner(setup.wallet.address),
            destination: FRIEND,
            amount: 1_000_000n,
          }),
          getTransferSolInstruction({
            source: createNoopSigner(setup.wallet.address),
            destination: MAKER,
            amount: 1n,
          }),
        ]),
    ],
  ])('refuses %s', async (_label, build) => {
    const setup = await checkedSend();
    expect(await confirmSignedTransaction(setup.checked, build(setup))).toEqual({
      ok: false,
      reason: 'signed_message_changed',
    });
  });

  it('refuses a signature in someone else’s slot', async () => {
    const wallet = await throwawayWallet();
    const usdc = await associatedTokenAddress(wallet.address, USDC_MINT);
    const fill = fillInstruction(
      {
        taker: wallet.address,
        maker: MAKER,
        takerInput: usdc,
        takerOutput: JUPITER_ORDER_ENGINE,
        inputMint: USDC_MINT,
        outputMint: SOL_MINT,
      },
      { input: 50_000_000n, output: 410_000_000n },
    );
    const wire = wireOf(MAKER, [fill]);
    const approval = {
      kind: 'swap' as const,
      wallet: wallet.address,
      input: { token: 'USDC' as const, maxAmount: 50_000_000n },
      output: { token: 'SOL' as const, minAmount: 400_000_000n },
      maxFeesAndTips: 0n,
      maxAccountDeposit: 0n,
      maxRoutingFeeBps: 0,
    };
    const rpc = scriptedRpc([
      {
        address: wallet.address,
        before: walletAccount(ONE_SOL),
        after: walletAccount(ONE_SOL + 410_000_000n),
      },
      {
        address: usdc,
        before: tokenAccount({ mint: USDC_MINT, owner: wallet.address, amount: 50_000_000n }),
        after: tokenAccount({ mint: USDC_MINT, owner: wallet.address, amount: 0n }),
      },
    ]);
    const checked = await checkTransaction(wire, approval, { loadLookupTables: NO_TABLES, rpc });
    if (!checked.ok) throw new Error(checked.reason);
    const mine = await signBytes(wallet.keys.privateKey, checked.value.transaction.messageBytes);
    const walletSlot = checked.value.transaction.signers.findIndex(
      (each) => each.address === wallet.address,
    );
    const signed = withSlot(withSlot(wire, walletSlot, mine), 0, new Uint8Array(64).fill(3));
    expect(walletSlot).toBe(1);
    expect(await confirmSignedTransaction(checked.value, signed)).toEqual({
      ok: false,
      reason: 'unexpected_signature',
    });
    expect(await confirmSignedTransaction(checked.value, withSlot(wire, walletSlot, mine))).toEqual(
      { ok: true, value: null },
    );
  });
});

describe('isCheckedAndUnsigned', () => {
  it('answers at once: yes for a passed check of the wallet’s, with its slot empty', async () => {
    const { checked, wallet } = await checkedSend();
    expect(isCheckedAndUnsigned(checked, wallet.address)).toBe(true);
  });

  it('says no for another wallet, an object it never returned, and a slot filled when checked', async () => {
    const { checked } = await checkedSend();
    expect(isCheckedAndUnsigned(checked, FRIEND)).toBe(false);
    expect(isCheckedAndUnsigned({ ...checked }, checked.wallet)).toBe(false);
    const prefilled = await checkedSend(new Uint8Array(64).fill(1));
    expect(isCheckedAndUnsigned(prefilled.checked, prefilled.wallet.address)).toBe(false);
  });
});
