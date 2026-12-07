import { describe, expect, it } from 'vitest';
import { checkNewContact } from '../new-contact';
import { addressOf } from './helpers';

const WALLET = addressOf(1);
const FRIEND = addressOf(7);
const CONTEXT = { wallet: WALLET, namesInUse: ['Ravi Kumar', 'Mama'] };

describe('checkNewContact', () => {
  it('accepts a plain name and a pasted address, normalizing the name and trimming the paste', () => {
    expect(checkNewContact({ name: '  Ｍｕｍｍｙ ', address: ` ${FRIEND}\n` }, CONTEXT)).toEqual({
      ok: true,
      contact: { name: 'Mummy', address: FRIEND },
    });
  });

  it.each([
    ['', 'empty'],
    ['x'.repeat(65), 'too_long'],
    ['Mum\u200Bmy', 'hidden_character'],
    [`Mummy ${FRIEND}`, 'address'],
    ['Mummy 98765 43210', 'long_number'],
    ['Mummy\u2028Papa', 'hidden_character'],
    ['Mumm\u0443', 'mixed_scripts'],
    ['\u041c\u0430\u043c\u0430', 'taken'],
    ['RAVI  KUMAR', 'taken'],
    ['ravikumar', 'taken'],
  ])('refuses the name %j as %s', (name, problem) => {
    expect(checkNewContact({ name, address: FRIEND }, CONTEXT)).toEqual({
      ok: false,
      name: problem,
      address: null,
    });
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    [FRIEND.slice(0, -1), 'not_an_address'],
    [`${FRIEND.slice(0, 10)} ${FRIEND.slice(10)}`, 'not_an_address'],
    [FRIEND + String.fromCodePoint(0x200b), 'not_an_address'],
    ['0x52908400098527886E0F7030069857D2E4169EE7', 'not_an_address'],
    [WALLET, 'own_wallet'],
  ])('refuses the address %j as %s, never correcting it', (address, problem) => {
    expect(checkNewContact({ name: 'Mummy', address }, CONTEXT)).toEqual({
      ok: false,
      name: null,
      address: problem,
    });
  });

  it('reports both problems at once', () => {
    expect(checkNewContact({ name: '', address: '' }, CONTEXT)).toEqual({
      ok: false,
      name: 'empty',
      address: 'empty',
    });
  });
});
