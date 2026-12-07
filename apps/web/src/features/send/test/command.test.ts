import { describe, expect, it } from 'vitest';
import { readCommand } from '../command';
import { formChoice, unitsFor } from '../form-choice';
import { bytesAddress } from './chain-fixtures';

const MUMMY = { name: 'Mummy', address: bytesAddress(2) };
const PAPA = { name: 'Papa', address: bytesAddress(3) };
const CONTACTS = [MUMMY, PAPA];

describe('readCommand', () => {
  it('reads a Hinglish send into the same choice the form makes, the address from the book', () => {
    expect(readCommand('Mummy ko 500 rupaye bhejo', CONTACTS)).toEqual({
      kind: 'send',
      choice: { contact: MUMMY, token: 'USDC', amount: { value: '500', unit: 'inr' } },
    });
    expect(readCommand('send 0.1 SOL to papa', CONTACTS)).toEqual({
      kind: 'send',
      choice: { contact: PAPA, token: 'SOL', amount: { value: '0.1', unit: 'token' } },
    });
  });

  it('refuses a near spelling of a saved name instead of guessing', () => {
    expect(readCommand('Mumy ko 500 rupaye bhejo', CONTACTS)).toEqual({
      kind: 'unknown',
      reason: 'unknown_contact',
    });
  });

  it('passes on the parser’s refusal for a command it doesn’t fully understand', () => {
    expect(readCommand('Mummy ko 500 rupaye kal bhejna', CONTACTS)).toEqual({
      kind: 'unknown',
      reason: 'unsupported_action',
    });
    expect(readCommand('Mummy ko 500 bhejo', CONTACTS)).toEqual({
      kind: 'unknown',
      reason: 'ambiguous',
    });
  });

  it('never carries an address out of a command', () => {
    const reading = readCommand(`send 1 SOL to ${PAPA.address}`, CONTACTS);
    expect(reading).toEqual({ kind: 'unknown', reason: 'unsupported_action' });
  });

  it('asks for the amount in SOL when a command gives rupees or dollars of SOL', () => {
    expect(readCommand('Mummy ko 500 rupaye ka SOL bhejo', CONTACTS)).toEqual({
      kind: 'token_amount_needed',
    });
    expect(readCommand('send $20 of SOL to Papa', CONTACTS)).toEqual({
      kind: 'token_amount_needed',
    });
  });

  it('clears on a cancel word, and says a swap is not a send', () => {
    expect(readCommand('ruko', CONTACTS)).toEqual({ kind: 'cancel' });
    expect(readCommand('1 SOL bech do', CONTACTS)).toEqual({ kind: 'not_a_send' });
  });

  it('knows only payable contacts: without any, every name is unknown', () => {
    expect(readCommand('Mummy ko 500 rupaye bhejo', [])).toEqual({
      kind: 'unknown',
      reason: 'unknown_contact',
    });
  });
});

describe('the form', () => {
  it('offers the display currency as a unit only for USDC and USDT, when an intent can carry it', () => {
    expect(unitsFor('INR', 'USDC')).toEqual(['token', 'inr']);
    expect(unitsFor('USD', 'USDT')).toEqual(['token', 'usd']);
    expect(unitsFor('EUR', 'USDC')).toEqual(['token']);
    expect(unitsFor('INR', 'SOL')).toEqual(['token']);
  });

  it('never makes a SOL choice in rupees or dollars', () => {
    expect(formChoice(MUMMY, 'SOL', '500', 'inr')).toBeNull();
    expect(formChoice(MUMMY, 'USDC', '500', 'inr')).not.toBeNull();
  });

  it('makes a choice of a plain decimal, trimmed, and nothing else', () => {
    expect(formChoice(MUMMY, 'SOL', ' 0.5 ', 'token')).toEqual({
      contact: MUMMY,
      token: 'SOL',
      amount: { value: '0.5', unit: 'token' },
    });
    expect(formChoice(MUMMY, 'SOL', '1,000', 'inr')).toBeNull();
    expect(formChoice(MUMMY, 'SOL', '-1', 'token')).toBeNull();
    expect(formChoice(MUMMY, 'SOL', '0', 'token')).toBeNull();
    expect(formChoice(undefined, 'SOL', '1', 'token')).toBeNull();
  });
});
