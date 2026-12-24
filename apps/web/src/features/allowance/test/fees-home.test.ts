import { afterEach, describe, expect, it, vi } from 'vitest';
import { signatureOf } from '@/features/activity/test/entries';
import { feesHome, noteFeesHome } from '../fees-home';

afterEach(() => {
  vi.unstubAllGlobals();
});

function browser(kept: Record<string, string> = {}): Record<string, string> {
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => kept[key] ?? null,
      setItem: (key: string, value: string) => {
        kept[key] = value;
      },
    },
  });
  return kept;
}

describe('the fee money an AI key sent home', () => {
  it('is kept by its signature, newest first and once', () => {
    browser();
    expect(feesHome()).toEqual([]);
    noteFeesHome(signatureOf(1));
    noteFeesHome(signatureOf(2));
    noteFeesHome(signatureOf(1));
    expect(feesHome()).toEqual([signatureOf(1), signatureOf(2)]);
  });

  it('keeps the newest twenty', () => {
    browser();
    for (let each = 1; each <= 23; each += 1) noteFeesHome(signatureOf(each));
    expect(feesHome()).toHaveLength(20);
    expect(feesHome()[0]).toBe(signatureOf(23));
    expect(feesHome()).not.toContain(signatureOf(3));
  });

  it('takes only signatures from storage, whatever is there', () => {
    const key = Object.keys(browserAfterOne())[0] ?? '';
    for (const junk of ['{', 'null', '{"a":1}', '"text"', '[1,null,"not a signature"]']) {
      browser({ [key]: junk });
      expect(feesHome()).toEqual([]);
    }
    browser({ [key]: JSON.stringify(['x', signatureOf(9)]) });
    expect(feesHome()).toEqual([signatureOf(9)]);
  });

  it('never throws where the browser keeps nothing or is full', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      },
    });
    expect(() => {
      noteFeesHome(signatureOf(1));
    }).not.toThrow();
    vi.stubGlobal('window', {});
    expect(() => {
      noteFeesHome(signatureOf(1));
    }).not.toThrow();
    expect(feesHome()).toEqual([]);
  });
});

function browserAfterOne(): Record<string, string> {
  const kept = browser();
  noteFeesHome(signatureOf(1));
  return kept;
}
