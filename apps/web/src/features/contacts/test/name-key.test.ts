import { describe, expect, it } from 'vitest';
import { contactNameKey, nameInUse } from '../name-key';

describe('contactNameKey', () => {
  it.each([
    ['Ravi Kumar', 'ravlkumar'],
    ['  RAVI   KUMAR ', 'ravlkumar'],
    ['Ｒａｖｉ', 'ravl'],
    ['माँ', 'माँ'],
  ])('reads %j as %j', (name, key) => {
    expect(contactNameKey(name)).toBe(key);
  });
});

describe('nameInUse', () => {
  const names = ['Ravi Kumar', 'Mummy'];

  it.each(['ravikumar', 'RAVI KUMAR', 'mum my', 'Ｍｕｍｍｙ'])(
    'finds %j already in use',
    (name) => {
      expect(nameInUse(name, names)).toBe(true);
    },
  );

  it.each(['Ravi', 'Mummy ji', 'Papa'])('lets %j through', (name) => {
    expect(nameInUse(name, names)).toBe(false);
  });
});
