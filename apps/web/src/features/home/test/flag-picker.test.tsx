// The country colours under the landing page: tried on for as long as the
// page is open, and gone when it is left, so the wallet never wears them.

import { beforeEach, expect, it, vi } from 'vitest';
import { openPage } from '@/testing/open-page';
import { flagColours } from '@/theme/flag-colours';
import { FlagPicker } from '../flag-picker';

beforeEach(() => {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 844 }));
});

const TEXT = 'See the wave in a country’s colours:';
const picker = (detected: string | null) =>
  openPage(
    <FlagPicker
      text={TEXT}
      house="VoxSol's own"
      detected={detected}
      countries={[
        ['IN', 'India'],
        ['JP', 'Japan'],
      ]}
    />,
  );
// The test page keeps an inline style as plain names and values (page-dom.ts).
const wave = () => {
  const style = document.documentElement.style as unknown as Record<string, unknown>;
  return ['--wave-1', '--wave-2', '--wave-3'].map((name) => style[name]);
};

it('wears a country as soon as it is chosen, and VoxSol’s own again', async () => {
  const page = await picker(null);
  await page.choose(TEXT, 'Japan');
  expect(wave()).toEqual(flagColours('JP'));
  await page.choose(TEXT, "VoxSol's own");
  expect(wave()).toEqual(flagColours(null));
});

it.each([null, 'IN'])('puts back what the visitor had (%s) when the page is left', async (own) => {
  const page = await picker(own);
  await page.choose(TEXT, 'Japan');
  await page.leave();
  expect(wave()).toEqual(flagColours(own));
  expect(flagColours(own)).not.toEqual(flagColours('JP'));
});
