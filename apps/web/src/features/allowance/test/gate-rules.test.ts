import { address, getAddressDecoder } from '@solana/kit';
import { mintOf, type RawAccount } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { tokenAccount, walletAccount } from '@/features/send/test/chain-fixtures';
import { configReady, pinReady } from '../gate/setup-landed';
import { payeeCode, payeeStill } from '../gate/spend-payee';

const nobody = (fill: number) => getAddressDecoder().decode(new Uint8Array(32).fill(fill));
const TOKEN_2022 = address('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
const LEFT = new Uint8Array([1, 2, 3]);

describe('configReady: which step of a setup may be signed', () => {
  it('signs the first step only while the account does not exist', () => {
    expect(configReady(0, null, null)).toBeNull();
    expect(configReady(0, null, LEFT)).toBe('step_not_landed');
    expect(configReady(0, LEFT, null)).toBe('step_not_landed');
  });

  it('signs a later step only on exactly what the step before it left', () => {
    expect(configReady(1, LEFT, Uint8Array.from(LEFT))).toBeNull();
    for (const found of [null, [], [1, 2], [1, 2, 4], [1, 2, 3, 4]]) {
      const onChain = found === null ? null : Uint8Array.from(found);
      expect(configReady(1, LEFT, onChain)).toBe('step_not_landed');
    }
    expect(configReady(1, null, LEFT)).toBe('step_not_landed');
  });
});

describe('pinReady: the reading that says Swig is the program we checked', () => {
  it('must match, and be no older than the accounts', () => {
    expect(pinReady({ ok: true, slot: 10n }, 10n)).toBeNull();
    expect(pinReady({ ok: true, slot: 9n }, 10n)).toBe('pin_mismatch');
    expect(pinReady({ ok: false, problem: 'pin_mismatch' }, 0n)).toBe('pin_mismatch');
    expect(pinReady({ ok: false, problem: 'unavailable' }, 0n)).toBe('chain_unavailable');
  });
});

describe('the account an allowance pays into', () => {
  const contact = nobody(1);
  const usdc = mintOf('USDC');
  const theirs = tokenAccount('USDC', contact, 5n);
  const cut: RawAccount = { ...theirs, data: theirs.data.slice(0, 80) };

  it('is a token account of this mint, owned by the contact', () => {
    expect(payeeCode(theirs, contact, usdc)).toBeNull();
    expect(payeeCode(null, contact, usdc)).toBe('payee_no_account');
    expect(payeeCode(walletAccount(1n), contact, usdc)).toBe('payee_program');
    expect(payeeCode(cut, contact, usdc)).toBe('payee_program');
    expect(payeeCode(tokenAccount('USDT', contact, 5n), contact, usdc)).toBe('payee_mint');
    expect(payeeCode(tokenAccount('USDC', nobody(2), 5n), contact, usdc)).toBe('payee_owner');
  });

  it('is the same one after the simulation, with only its balance changed', () => {
    const still = (after: RawAccount | null) => payeeStill(theirs, after, contact, usdc);
    expect(still(tokenAccount('USDC', contact, 9n))).toBeNull();
    const changed = [
      null,
      cut,
      { ...theirs, programOwner: TOKEN_2022 },
      tokenAccount('USDT', contact, 5n),
      tokenAccount('USDC', nobody(2), 5n),
    ];
    for (const after of changed) expect(still(after)).toBe('payee_changed');
  });
});
