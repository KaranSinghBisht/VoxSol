import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { askFields, rowCopy, type RowCopy, type RowLine } from '../row-words';
import { OTHER, RAVI, book, entry, sendRequest, swapRequest } from './fixtures';

const NOW = 0;
const catalogs = { en, hi } as const;

function line(copy: RowCopy, locale: keyof typeof catalogs): string {
  const t = createTranslator({ locale, messages: catalogs[locale], namespace: 'AgentRequests' });
  const who = copy.who === 'claude' ? t('whoClaude') : t('whoApp');
  return t(copy.line.key, { who, ...values(copy.line) });
}

function values(row: RowLine): Record<string, string | number> {
  if (
    row.key === 'notInBook' ||
    row.key === 'unreadable' ||
    row.key === 'bookPending' ||
    row.key === 'solInMoney'
  ) {
    return {};
  }
  if (row.key === 'swapToken') return { amount: row.amount, from: row.from, to: row.to };
  if (row.key === 'swapMoney')
    return { symbol: row.symbol, amount: row.amount, from: row.from, to: row.to };
  if (row.key === 'sendToken') return { amount: row.amount, token: row.token, name: row.name };
  return { symbol: row.symbol, amount: row.amount, token: row.token, name: row.name };
}

function words(request: Parameters<typeof rowCopy>[0], entries = [entry('Ravi', RAVI)]): RowCopy {
  const copy = rowCopy(request, book(entries), NOW, NOW);
  expect(copy).not.toBeNull();
  if (copy === null) throw new Error('expected a row');
  return copy;
}

describe('what a row says', () => {
  it('says the swap in our words, in English and Hindi, and never a name we do not know', () => {
    const copy = words(swapRequest());
    expect(line(copy, 'en')).toBe('Claude asks: swap 10 USDC to SOL');
    expect(line(copy, 'hi')).toBe('Claude पूछता है: 10 USDC को SOL में बदलें');
    expect(copy.review).toBe(true);
    const stranger = words(swapRequest({ clientName: 'Claude Code' }));
    expect(stranger.who).toBe('app');
    expect(JSON.stringify(stranger)).not.toContain('Claude Code');
    expect(line(stranger, 'en').startsWith('A connected app asks:')).toBe(true);
  });

  it('says rupees and dollars of a swap, and of a send to the name in the book', () => {
    expect(line(words(swapRequest({ amount: '500', unit: 'inr' })), 'en')).toBe(
      'Claude asks: swap ₹500 of USDC to SOL',
    );
    expect(line(words(swapRequest({ amount: '5', unit: 'usd' })), 'hi')).toBe(
      'Claude पूछता है: $5 के USDC को SOL में बदलें',
    );
    const send = words(sendRequest());
    expect(line(send, 'en')).toBe('Claude asks: send 10 USDC to Ravi');
    expect(line(words(sendRequest({ amount: '500', unit: 'inr' })), 'en')).toBe(
      'Claude asks: send ₹500 of USDC to Ravi',
    );
    expect(line(send, 'hi')).toBe('Claude पूछता है: Ravi को 10 USDC भेजें');
  });

  it('waits eight more minutes from the seconds the answer carried, and leaves at zero', () => {
    const copy = words(swapRequest({ secondsLeft: 480 }));
    const t = createTranslator({ locale: 'en', messages: en, namespace: 'AgentRequests' });
    expect(copy.wait).toEqual({ key: 'waitsMinutes', count: 8 });
    const minutes = copy.wait.key === 'waitsMinutes' ? copy.wait.count : 0;
    expect(t('waitsMinutes', { count: minutes })).toBe('Waits 8 more minutes.');
    expect(t('reassurance')).toBe('Nothing moves unless you approve it.');
    expect(rowCopy(swapRequest({ secondsLeft: 0 }), book([]), 0, 0)).toBeNull();
  });

  it.each([
    ['renamed', [entry('Rahul', RAVI)], 'SecretPayee'],
    ['changed address', [entry('SecretPayee', OTHER)], 'SecretPayee'],
    ['removed', [], 'SecretPayee'],
  ] as const)(
    'does not review a %s contact and does not show the name the server sent',
    (_label, entries, name) => {
      const copy = rowCopy(sendRequest({ contactName: name }), book(entries), NOW, NOW);
      expect(copy?.review).toBe(false);
      expect(copy?.line.key).toBe('notInBook');
      expect(JSON.stringify(copy)).not.toContain(name);
      expect(askFields(sendRequest({ contactName: name }), book(entries))).toBeNull();
    },
  );

  it('does not review a book that has not loaded or one that failed to verify, and shows no server name', () => {
    const request = sendRequest({ contactName: 'SecretPayee' });
    for (const state of [{ state: 'loading' }, { state: 'not_available' }] as const) {
      const copy = rowCopy(request, state, NOW, NOW);
      expect(copy?.line.key).toBe('bookPending');
      expect(copy?.review).toBe(false);
      expect(line(copy ?? words(request), 'en')).toBe("This ask can't be reviewed yet.");
      expect(line(copy ?? words(request), 'hi')).not.toContain('कॉन्टैक्ट');
      expect(JSON.stringify(copy)).not.toContain('SecretPayee');
      expect(askFields(request, state)).toBeNull();
    }
    const failed = rowCopy(request, { state: 'failed' }, NOW, NOW);
    expect(failed?.line.key).toBe('notInBook');
    expect(failed?.review).toBe(false);
    expect(JSON.stringify(failed)).not.toContain('SecretPayee');
    const aside = rowCopy(request, book([entry('SecretPayee', RAVI, 'name_rule')]), NOW, NOW);
    expect(JSON.stringify(aside)).not.toContain('SecretPayee');
  });

  it('does not offer review for rupees or dollars of SOL, on a send or a swap', () => {
    const saved = book([entry('Ravi', RAVI)]);
    const why = 'Give the amount of SOL in SOL. Rupees and dollars work for USDC and USDT.';
    const refused = [
      swapRequest({ from: 'SOL', to: 'USDC', amount: '500', unit: 'inr' }),
      swapRequest({ from: 'SOL', to: 'USDT', amount: '5', unit: 'usd' }),
      sendRequest({ token: 'SOL', amount: '500', unit: 'inr' }),
      sendRequest({ token: 'SOL', amount: '5', unit: 'usd' }),
    ];
    for (const request of refused) {
      const copy = words(request, [entry('Ravi', RAVI)]);
      expect(copy.review).toBe(false);
      expect(copy.line.key).toBe('solInMoney');
      expect(line(copy, 'en')).toBe(why);
      expect(line(copy, 'hi')).toContain('SOL');
      expect(askFields(request, saved)).toBeNull();
    }
    const offered = [
      swapRequest({ from: 'USDC', to: 'SOL', amount: '500', unit: 'inr' }),
      swapRequest({ from: 'USDT', to: 'SOL', amount: '5', unit: 'usd' }),
      sendRequest({ token: 'USDC', amount: '500', unit: 'inr' }),
      sendRequest({ token: 'USDT', amount: '5', unit: 'usd' }),
    ];
    for (const request of offered) {
      expect(words(request, [entry('Ravi', RAVI)]).review).toBe(true);
    }
  });

  it('will not review a swap that has no tokens, and fills a matched send from the book', () => {
    const blank = words(swapRequest({ from: null }));
    expect(blank.line.key).toBe('unreadable');
    expect(blank.review).toBe(false);
    expect(askFields(sendRequest(), book([entry('Ravi', RAVI)]))).toEqual({
      kind: 'send',
      contactName: 'Ravi',
      contactAddress: RAVI,
      token: 'USDC',
      amount: '10',
      unit: 'token',
    });
  });
});
