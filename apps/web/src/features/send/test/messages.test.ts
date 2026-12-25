import { REFUSAL_REASONS } from '@voxsol/solana/verify';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { SIGNING_FAILURES } from '@/features/signing/signing-failure';
import { MISMATCHES, VALUATION_REFUSALS } from '../approval';
import { SEND_ERROR_CODES, type SendErrorBody } from '../contract';
import { SIGNED_FAILURES } from '../send-state';
import {
  CHECK_MESSAGES,
  checkMessageOf,
  refusalMessage,
  SEND_ERROR_MESSAGES,
  type RefusalMessage,
} from '../refusal-message';
import type { SendRefusal } from '../send-state';

const CATALOGS = { en, hi } as const;
const EM_DASH = String.fromCodePoint(0x2014);

/** The message a refusal names, looked up in a catalog: undefined when it is missing. */
function lookup(catalog: typeof en, message: RefusalMessage): unknown {
  const path: Record<RefusalMessage['namespace'], readonly string[]> = {
    SendErrors: ['Send', 'errors'],
    SendMismatch: ['Send', 'mismatch'],
    SendValuation: ['Send', 'valuation'],
    Send: ['Send'],
    CheckRefusal: ['CheckRefusal'],
    SigningFailure: ['SigningFailure'],
    Screening: ['Screening'],
    UnknownReason: ['UnknownReason'],
    Limits: ['Limits'],
    Auth: ['Auth'],
  };
  let node: unknown = catalog;
  for (const key of [...path[message.namespace], message.key]) {
    node =
      typeof node === 'object' && node !== null
        ? (node as Record<string, unknown>)[key]
        : undefined;
  }
  return node;
}

function everyRefusal(): SendRefusal[] {
  const server = SEND_ERROR_CODES.flatMap((error): SendRefusal[] => {
    const bodies: SendErrorBody[] = [{ error }];
    if (error === 'sol_reserve') bodies.push({ error, maxSol: '0.5' });
    if (error === 'new_wallet_minimum') bodies.push({ error, minSol: '0.0003296' });
    return bodies.map((body) => ({ kind: 'server', error: body }));
  });
  return [
    ...server,
    ...REFUSAL_REASONS.map((reason): SendRefusal => ({ kind: 'check', reason })),
    ...MISMATCHES.map((mismatch): SendRefusal => ({ kind: 'mismatch', mismatch })),
    ...VALUATION_REFUSALS.map((reason): SendRefusal => ({ kind: 'valuation', reason })),
    ...SIGNING_FAILURES.map((failure): SendRefusal => ({ kind: 'signing', failure })),
    { kind: 'preview' },
    { kind: 'signed_out' },
    { kind: 'unreachable', rateLimited: true },
    { kind: 'unreachable', rateLimited: false },
  ];
}

describe('the send messages', () => {
  it('have the same keys in English and Hindi', () => {
    const keys = (catalog: typeof en) =>
      JSON.stringify(
        [catalog.Send, catalog.Approval, catalog.CheckRefusal],
        (_key, value: unknown) => (typeof value === 'string' ? '' : value),
      );
    expect(keys(hi)).toBe(keys(en));
    expect(Object.keys(en.Sections)).toEqual(['label', 'home', 'send', 'swap', 'contacts']);
  });

  it('word every refusal there is, in both languages', () => {
    for (const refusal of everyRefusal()) {
      const message = refusalMessage(refusal);
      for (const catalog of Object.values(CATALOGS)) {
        expect(typeof lookup(catalog, message), JSON.stringify(refusal)).toBe('string');
      }
    }
  });

  it('word exactly the server codes no other namespace covers', () => {
    expect(Object.keys(en.Send.errors).sort()).toEqual([...SEND_ERROR_MESSAGES].sort());
    expect(Object.keys(en.Send.failed).sort()).toEqual([...SIGNED_FAILURES].sort());
    expect(Object.keys(en.CheckRefusal).sort()).toEqual([...CHECK_MESSAGES].sort());
  });

  it('name swaps as well as sends when three wait, and where to find them: the limit counts both', () => {
    // Send says this only when it has none of its own to offer: the three can all be swaps.
    for (const { Send, Swap, Sections } of Object.values(CATALOGS)) {
      const words = Send.errors.too_many_pending;
      expect(words).toContain(`“${Sections.send}”`);
      expect(words).toContain(`“${Sections.swap}”`);
      expect(Swap.errors.too_many_pending).toBe(words);
    }
  });

  it('reuse the existing sentences for the cap, the reserve, screening and an unknown contact', () => {
    const server = (error: SendErrorBody) => refusalMessage({ kind: 'server', error });
    expect(server({ error: 'over_cap', valueInr: '18500.00' })).toEqual({
      namespace: 'Limits',
      key: 'over_cap',
      value: 18_500,
    });
    expect(server({ error: 'sol_reserve', maxSol: '0.095' })).toEqual({
      namespace: 'Limits',
      key: 'sol_reserve',
      max: '0.095',
    });
    expect(server({ error: 'new_wallet_minimum', minSol: '0.0003296' })).toEqual({
      namespace: 'Limits',
      key: 'new_wallet_minimum',
      min: '0.0003296',
    });
    expect(server({ error: 'screening_unavailable' })).toEqual({
      namespace: 'Screening',
      key: 'check_unavailable',
    });
    expect(server({ error: 'unknown_contact' })).toEqual({
      namespace: 'UnknownReason',
      key: 'unknown_contact',
    });
  });

  it('say that the server sent something other than what was asked for, for a wrong recipient', () => {
    expect(checkMessageOf('wrong_recipient')).toEqual({
      namespace: 'CheckRefusal',
      key: 'mismatch',
    });
    expect(checkMessageOf('authority_changed')).toEqual({
      namespace: 'CheckRefusal',
      key: 'mismatch',
    });
    expect(checkMessageOf('simulation_unavailable')).toEqual({
      namespace: 'CheckRefusal',
      key: 'unreachable',
    });
  });

  it('fill every placeholder, and use no em dash', () => {
    for (const locale of ['en', 'hi'] as const) {
      const t = createTranslator({ locale, messages: CATALOGS[locale], namespace: 'Send' });
      expect(t('amountHint', { token: 'USDC' })).not.toMatch(/[{}]/u);
      expect(t('deposit', { name: 'Mummy', token: 'USDC' })).not.toMatch(/[{}]/u);
      const approval = createTranslator({
        locale,
        messages: CATALOGS[locale],
        namespace: 'Approval',
      });
      expect(approval('cap', { cap: '₹10,000' })).not.toMatch(/[{}]/u);
    }
    const text = JSON.stringify([
      en.Send,
      hi.Send,
      en.Approval,
      hi.Approval,
      en.CheckRefusal,
      hi.CheckRefusal,
    ]);
    expect(text).not.toContain(EM_DASH);
  });

  it('pin the outcome sentences that say whether anything left the wallet', () => {
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'Send' });
    expect(t('failed.expired_unlanded')).toBe(
      "The transaction didn't go through in time. Nothing left your wallet.",
    );
    expect(t('failed.transaction_failed')).toBe(
      'The transaction failed on the Solana network. Only the network fee was taken from your wallet.',
    );
    const h = createTranslator({ locale: 'hi', messages: hi, namespace: 'Send' });
    expect(h('sent')).toBe('भेज दिया गया, और यह पक्का है।');
    expect(h('failed.expired_unlanded')).toBe('ट्रांज़ैक्शन समय पर पूरा नहीं हुआ। आपके वॉलेट से कुछ नहीं गया।');
    expect(t('confirmingUnknown')).not.toMatch(/sent to the network/iu);
  });
});
