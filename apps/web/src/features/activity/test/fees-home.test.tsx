import { describe, expect, it } from 'vitest';
import { renderScreen, wordsOf } from '@/testing/render-screen';
import { ActivityItem } from '../activity-entry';
import { activityRows } from '../activity-view';
import { addressOf, receive, send } from './entries';

const AI_KEY = addressOf(9);
const words = (rows: ReturnType<typeof activityRows>['shown'], locale: 'en' | 'hi' = 'en') =>
  rows.map((row) => wordsOf(renderScreen(<ActivityItem row={row} />, locale))).join(' | ');

describe("the AI's leftover fee money", () => {
  const home = receive('SOL', 9_940_000n, AI_KEY);

  it('is money back from the allowance, with a link, when this phone sent it', () => {
    const { shown, hidden } = activityRows([home], [], [home.signature]);
    expect(hidden).toEqual([]);
    expect(shown[0]?.link).toBe(`https://explorer.solana.com/tx/${home.signature}`);
    expect(words(shown)).toContain(
      'Back from your AI allowance (not a sale) What your AI had left for network fees. In: 0.00994 SOL Moved, and final.',
    );
    expect(words(shown)).not.toContain('not in your contacts');
    expect(words(shown, 'hi')).toContain('आपके AI के पास नेटवर्क फ़ीस के लिए जो बचा था।');
  });

  it('is listed however little was left', () => {
    const dust = receive('SOL', 20_000n, AI_KEY);
    expect(activityRows([dust], [], [dust.signature]).shown).toHaveLength(1);
    expect(activityRows([dust], []).hidden).toHaveLength(1);
  });

  it("is told by the transaction alone: the same key's other transfers are a stranger's", () => {
    const other = receive('SOL', 9_940_000n, AI_KEY);
    const { shown } = activityRows([other, home], [], [home.signature]);
    expect(shown[0]?.counterparty.kind).toBe('unknown');
    expect(shown[0]?.link).toBeNull();
    expect(shown[1]?.counterparty.kind).toBe('ai_fees');
  });

  it('is never what left the wallet, whatever the phone kept', () => {
    const sent = send();
    const [row] = activityRows([sent], [], [sent.signature]).shown;
    expect(row?.entry).toBe(sent);
    expect(row?.counterparty.kind).toBe('unknown');
  });
});
