import { AccountRole, getBase64Encoder, type Address, type Instruction } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { checkSigners, confirmSignedTransaction, type SignerPolicy } from '../src/check/index';
import { decodeTransaction } from '../src/decode/index';
import { ATTACKER, FRIEND, WALLET, transferSol } from './helpers/instructions';
import { NO_TABLES, addressOf, base64, wireBytes, wireOf } from './helpers/transactions';

const MAKER = addressOf(70);
const SPONSOR = addressOf(71);
const SYSTEM = '11111111111111111111111111111111' as Address;

/** A transfer that also needs `others` to sign, as an RFQ fill needs the market maker. */
function withSigners(others: readonly Address[]): Instruction {
  const instruction = transferSol();
  return {
    ...instruction,
    accounts: [
      ...instruction.accounts,
      ...others.map((address) => ({ address, role: AccountRole.READONLY_SIGNER })),
    ],
  };
}

async function signersReason(feePayer: Address, instruction: Instruction, policy: SignerPolicy) {
  const decoded = await decodeTransaction(wireOf(feePayer, [instruction]), NO_TABLES);
  if (!decoded.ok) throw new Error(decoded.reason);
  const checked = checkSigners(decoded.value, policy);
  return checked.ok ? 'passes' : checked.reason;
}

describe('checkSigners', () => {
  it('passes the wallet as the only signer and the fee payer', async () => {
    expect(await signersReason(WALLET, transferSol(), { wallet: WALLET })).toBe('passes');
  });

  it('refuses a fee payer swap: someone else pays, the wallet still signs', async () => {
    expect(await signersReason(ATTACKER, transferSol(), { wallet: WALLET })).toBe(
      'unexpected_fee_payer',
    );
  });

  it('refuses an extra required signer', async () => {
    expect(await signersReason(WALLET, withSigners([ATTACKER]), { wallet: WALLET })).toBe(
      'unexpected_signer',
    );
  });

  it('refuses a transaction the wallet does not sign', async () => {
    const theirs: Instruction = {
      programAddress: SYSTEM,
      accounts: [
        { address: ATTACKER, role: AccountRole.WRITABLE_SIGNER },
        { address: FRIEND, role: AccountRole.WRITABLE },
      ],
      data: transferSol().data,
    };
    expect(await signersReason(ATTACKER, theirs, { wallet: WALLET })).toBe('unexpected_fee_payer');
    const policy = { wallet: WALLET, counterparties: [{ address: ATTACKER, mayPayFee: true }] };
    expect(await signersReason(ATTACKER, theirs, policy)).toBe('wallet_not_signer');
  });

  it('passes a market maker who pays the fee and has not signed yet', async () => {
    const policy = { wallet: WALLET, counterparties: [{ address: MAKER, mayPayFee: true }] };
    const decoded = await decodeTransaction(wireOf(MAKER, [transferSol()]), NO_TABLES);
    if (!decoded.ok) throw new Error(decoded.reason);
    expect(decoded.value.signers.map((each) => each.signed)).toEqual([false, false]);
    expect(checkSigners(decoded.value, policy)).toEqual({ ok: true, value: null });
  });

  it('passes a market maker and a gasless sponsor, both named', async () => {
    const policy = {
      wallet: WALLET,
      counterparties: [
        { address: MAKER, mayPayFee: true },
        { address: SPONSOR, mayPayFee: true },
      ],
    };
    expect(await signersReason(MAKER, withSigners([SPONSOR]), policy)).toBe('passes');
  });

  it('refuses a named counterparty as fee payer when it may not pay', async () => {
    const policy = { wallet: WALLET, counterparties: [{ address: MAKER, mayPayFee: false }] };
    expect(await signersReason(MAKER, transferSol(), policy)).toBe('unexpected_fee_payer');
    expect(await signersReason(WALLET, withSigners([MAKER]), policy)).toBe('passes');
  });
});

/** Wire bytes for `wire` with the signature slots replaced. */
function withSignatures(wire: string, signatures: readonly (number | null)[]): string {
  const bytes = Uint8Array.from(getBase64Encoder().encode(wire));
  const messageBytes = bytes.slice(1 + 64 * signatures.length);
  const filled = signatures.map((fill) => new Uint8Array(64).fill(fill ?? 0));
  return base64(wireBytes(filled, messageBytes));
}

describe('confirmSignedTransaction', () => {
  const checked = wireOf(WALLET, [transferSol()]);

  it('passes when only the wallet’s slot was filled in', () => {
    expect(confirmSignedTransaction(checked, withSignatures(checked, [7]), WALLET)).toEqual({
      ok: true,
      value: null,
    });
  });

  it('passes an RFQ transaction whose market maker slot stays empty', () => {
    const rfq = wireOf(MAKER, [transferSol()]);
    expect(confirmSignedTransaction(rfq, withSignatures(rfq, [null, 7]), WALLET).ok).toBe(true);
  });

  it.each([
    ['a changed blockhash', () => changedBlockhash(checked)],
    ['a changed fee payer', () => withSignatures(wireOf(MAKER, [transferSol()]), [null, 7])],
    [
      'an extra instruction',
      () => withSignatures(wireOf(WALLET, [transferSol(), transferSol(ATTACKER)]), [7]),
    ],
    ['bytes that do not decode', () => 'not a transaction'],
  ])('refuses %s', (_label, signed) => {
    expect(confirmSignedTransaction(checked, signed(), WALLET)).toEqual({
      ok: false,
      reason: 'signed_message_changed',
    });
  });

  it('refuses a signature in someone else’s slot', () => {
    const rfq = wireOf(MAKER, [transferSol()]);
    expect(confirmSignedTransaction(rfq, withSignatures(rfq, [9, 7]), WALLET)).toEqual({
      ok: false,
      reason: 'unexpected_signature',
    });
  });

  it('refuses when the wallet’s slot is still empty', () => {
    expect(confirmSignedTransaction(checked, checked, WALLET)).toEqual({
      ok: false,
      reason: 'signature_missing',
    });
  });

  it('refuses a signer the transaction does not need', () => {
    expect(confirmSignedTransaction(checked, withSignatures(checked, [7]), ATTACKER)).toEqual({
      ok: false,
      reason: 'unexpected_signature',
    });
  });
});

/** The same transaction, signed, with one byte of its blockhash changed. */
function changedBlockhash(wire: string): string {
  const bytes = Uint8Array.from(getBase64Encoder().encode(withSignatures(wire, [7])));
  // v0: signature count, signature, version, header (3), 3 accounts of 32 bytes, then the blockhash.
  const at = 1 + 64 + 1 + 3 + 1 + 3 * 32;
  bytes[at] = (bytes[at] ?? 0) ^ 0xff;
  return base64(bytes);
}

describe('the changed-blockhash fixture', () => {
  it('changes the blockhash and nothing else', async () => {
    const original = await decodeTransaction(wireOf(WALLET, [transferSol()]), NO_TABLES);
    const changed = await decodeTransaction(
      changedBlockhash(wireOf(WALLET, [transferSol()])),
      NO_TABLES,
    );
    if (!original.ok || !changed.ok) throw new Error('fixture does not decode');
    expect(changed.value.lifetimeToken).not.toBe(original.value.lifetimeToken);
    expect(changed.value.instructions).toEqual(original.value.instructions);
    expect(changed.value.feePayer).toBe(original.value.feePayer);
  });
});
