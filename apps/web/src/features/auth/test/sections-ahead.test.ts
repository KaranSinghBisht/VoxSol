// Which of the signed-in screens are fetched before anyone opens them, and when.

import { expect, it, onTestFinished, vi } from 'vitest';
import { publishPortfolio } from '@/features/portfolio/loaded-holdings';
import { openIdlePage, SPARING } from '@/testing/idle-page';
import { runHook } from '@/testing/run-hook';
import { settle } from '@/testing/settle';
import { useSectionsAhead } from '../later-sections';

const fetched = vi.hoisted(() => [] as string[]);
vi.mock('@/features/send/send-section', () => {
  fetched.push('send');
  return { SendSection: () => null };
});
vi.mock('@/features/swap/swap-section', () => {
  fetched.push('swap');
  return { SwapSection: () => null };
});
vi.mock('@/features/voice/voice-section', () => {
  fetched.push('voice');
  return { VoiceSection: () => null };
});
vi.mock('@/features/allowance/exit/exit-section', () => ({ ExitSection: () => null }));

async function home(voiceOn: boolean) {
  publishPortfolio({ status: 'pending' });
  const screen = await runHook((on: boolean) => {
    useSectionsAhead(on);
  }, voiceOn);
  onTestFinished(screen.leave);
  return screen;
}

/** The balances card has its answer, or knows it will not get one. */
const settled = () =>
  settle(() => {
    publishPortfolio({ status: 'pending' });
  });

it.each(SPARING)('fetches nothing for someone who %s', async (_who, connection) => {
  const page = openIdlePage(connection);
  await home(true);
  await settled();
  expect(page.waitsForIdle()).toBe(false);
});

it('waits for the balances, then for a moment when nobody is busy', async () => {
  const page = openIdlePage();
  const screen = await home(false);
  expect(page.waitsForIdle()).toBe(false);
  await settled();
  expect([page.waitsForIdle(), fetched]).toEqual([true, []]);
  await settle(page.idle);
  await vi.waitFor(() => {
    expect([...fetched].sort()).toEqual(['send', 'swap']);
  });
  // The server says a little later that Talk is on.
  await screen.render(true);
  await settle(page.idle);
  await vi.waitFor(() => {
    expect([...fetched].sort()).toEqual(['send', 'swap', 'voice']);
  });
});
