import { readFileSync } from 'node:fs';
import { getAddressDecoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { createBag, type Bag } from '../spend/offer-bag';
import { assignSheet, pinnedTarget } from '../spend/offer-actions';
import type { StoredAsk } from '../spend/offer-run';

const ASK = '11111111-1111-4111-8111-111111111111';
const CONTACT = getAddressDecoder().decode(new Uint8Array(32).fill(5));
const MINT = getAddressDecoder().decode(new Uint8Array(32).fill(6));

function opened(): StoredAsk {
  return {
    role: 'pay',
    pay: { contact: CONTACT, mint: MINT, amount: 2_222_222n },
    trade: null,
    contact: CONTACT,
    requestId: null,
    sol: null,
  };
}

function pinThen(change: (held: Bag) => void): Bag {
  const held = createBag();
  held.requestId = ASK;
  const requestId = held.requestId;
  change(held);
  assignSheet(held, opened(), requestId, null);
  return held;
}

describe('the ask id pinned when the sheet opens', () => {
  it('still claims the ask after Claude cancels it or it expires', () => {
    const held = pinThen((bag) => {
      bag.requestId = null;
    });
    expect(pinnedTarget(held)?.requestId).toBe(ASK);
  });

  it('still claims the opened amount after the form is edited', () => {
    const held = pinThen((bag) => {
      bag.requestId = null;
      bag.pay = { contact: CONTACT, name: 'Mummy', token: 'USDC', value: '9', unit: 'token' };
    });
    expect(pinnedTarget(held)?.requestId).toBe(ASK);
    expect(pinnedTarget(held)?.baseUnits).toBe(2_222_222n);
  });

  it('still claims the ask after the main wallet links it', () => {
    const held = pinThen((bag) => {
      bag.requestId = '22222222-2222-4222-8222-222222222222';
    });
    expect(pinnedTarget(held)?.requestId).toBe(ASK);
  });

  it('records that id before the sheet awaits anything', () => {
    const source = readFileSync(new URL('../spend/offer-actions.ts', import.meta.url), 'utf8');
    const body = source.slice(
      source.indexOf('async function openSheet'),
      source.indexOf('export async function begin'),
    );
    const pin = body.indexOf('const requestId = held.requestId');
    expect(pin).toBeGreaterThanOrEqual(0);
    expect(body.indexOf('await ')).toBeGreaterThan(pin);
    expect(source).toContain('pinnedTarget(held)');
    expect(source).not.toContain('sendSigned(deps, chain, signed, held.requestId');
  });
});
