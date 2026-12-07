import { AccountRole, type Address, type Instruction } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { checkSigners, type SignerPolicy } from '../src/check/index';
import { decodeTransaction } from '../src/decode/index';
import { ATTACKER, FRIEND, WALLET, transferSol } from './helpers/instructions';
import { NO_TABLES, addressOf, wireOf } from './helpers/transactions';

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
