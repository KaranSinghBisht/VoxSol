import { describe, expect, it } from 'vitest';
import { renderScreen, wordsOf } from '@/testing/render-screen';
import type { ActivityList, ChainNotices } from '../activity-list';
import { ActivityBody } from '../activity-section';

const QUIET: ChainNotices = {
  unavailable: false,
  cut: false,
  incomplete: false,
  otherTokensSkipped: 0,
  unreadableSkipped: 0,
};

function draw(list: ActivityList, locale: 'en' | 'hi' = 'en', refreshing = false): string {
  const nothing = () => undefined;
  return wordsOf(
    renderScreen(
      <ActivityBody
        list={list}
        refreshing={refreshing}
        book={null}
        reload={nothing}
        more={nothing}
      />,
      locale,
    ),
  );
}

function ready(cursor: string | null, notices: Partial<ChainNotices> = {}): ActivityList {
  const all = { ...QUIET, ...notices };
  return { phase: 'ready', entries: [], cursor, notices: all, more: 'idle' };
}

describe('the activity list with nothing in it', () => {
  it('says there is nothing only once everything has been looked at', () => {
    expect(draw(ready(null))).toContain('Nothing here yet.');
    expect(draw(ready('further'))).not.toContain('Nothing here yet.');
  });

  it('says so far, and offers to look further back, while there is more', () => {
    expect(draw(ready('further'))).toBe(
      'Nothing to list so far. Tap More to look further back. More Refresh',
    );
    expect(draw(ready('further'), 'hi')).toContain('और पीछे देखने के लिए "और दिखाएँ" दबाएँ।');
  });

  it('says first that a newer list is on its way, so an old one never passes for the latest', () => {
    expect(draw(ready(null), 'en', true)).toMatch(/^Loading your activity…/);
    expect(draw(ready(null))).not.toContain('Loading');
  });

  it('says what the first look leaves out', () => {
    const body = (
      <ActivityBody
        list={ready(null)}
        refreshing
        early
        book={null}
        reload={() => undefined}
        more={() => undefined}
      />
    );
    expect(wordsOf(renderScreen(body))).toMatch(/^Looking for money you received…/);
    expect(wordsOf(renderScreen(body, 'hi'))).toMatch(/^आपको मिले पैसे देखे जा रहे हैं…/);
  });

  it('says a read failed only when one did', () => {
    const failed = "Some transactions couldn't be read just now.";
    expect(draw(ready('further', { incomplete: true }))).toContain(failed);
    expect(draw(ready('further'))).not.toContain(failed);
  });
});
