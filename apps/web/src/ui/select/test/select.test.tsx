// VoxSol's own drop-down list, used as a person uses it: by touch, and by
// keyboard alone. What it stands for is money (which token, whom to pay), so
// moving through it must never choose by itself.

import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { openPage, type Page } from '@/testing/open-page';
import { Select } from '../select';

const TOKENS = [
  { value: 'SOL', label: 'SOL' },
  { value: 'USDC', label: 'USDC' },
  { value: 'USDT', label: 'USDT' },
] as const;

const chose = vi.fn();
const escaped = vi.fn();
beforeEach(() => {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 844 }));
  chose.mockClear();
  escaped.mockClear();
});

/** The list in a form inside a sheet that Escape closes. */
function Sheet({ first }: { readonly first: string }) {
  const [token, setToken] = useState(first);
  return (
    <div
      onKeyDown={(event) => {
        if (event.key === 'Escape') escaped();
      }}
    >
      <label htmlFor="token">Token</label>
      <Select
        id="token"
        label="Token"
        value={token}
        options={TOKENS}
        placeholder="Choose a token"
        onChange={(next) => {
          chose(next);
          setToken(next);
        }}
      />
      <button type="button">Next</button>
    </div>
  );
}

const open = (page: Page) => page.words().includes('SOL USDC USDT');
const sheet = (first = 'USDC') => openPage(<Sheet first={first} />);

it('opens on a tap, chooses on a tap, and closes', async () => {
  const page = await sheet();
  expect(open(page)).toBe(false);
  await page.choose('Token', 'USDT');
  expect(page.holds('Token')).toBe('USDT');
  expect(chose.mock.calls).toEqual([['USDT']]);
  expect(open(page)).toBe(false);
});

it('says nothing changed when the same one is chosen again', async () => {
  const page = await sheet();
  await page.choose('Token', 'USDC');
  expect(page.holds('Token')).toBe('USDC');
  expect(chose).not.toHaveBeenCalled();
});

it('asks for a choice while there is none', async () => {
  const page = await sheet('');
  expect(page.holds('Token')).toBe('Choose a token');
  await page.choose('Token', 'SOL');
  expect(page.holds('Token')).toBe('SOL');
});

it('is used by keyboard alone: arrows move, and only Enter or Space choose', async () => {
  const page = await sheet();
  await page.focus('Token');
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowDown']) {
    await page.key(key);
    expect(open(page)).toBe(true);
    expect(page.holds('Token')).toBe('USDC');
  }
  expect(chose).not.toHaveBeenCalled();
  await page.key('Enter');
  expect(page.holds('Token')).toBe('USDT');
  expect(open(page)).toBe(false);
  await page.key(' ');
  await page.key('Home');
  await page.key(' ');
  expect(page.holds('Token')).toBe('SOL');
});

it('goes to a name typed in, and still chooses nothing until told', async () => {
  const page = await sheet('SOL');
  await page.focus('Token');
  await page.key('u');
  expect(open(page)).toBe(true);
  await page.key('u');
  expect(page.holds('Token')).toBe('SOL');
  await page.key('Enter');
  expect(page.holds('Token')).toBe('USDT');
});

it.each(['Tab', 'Escape'])('closes on %s with nothing chosen', async (key) => {
  const page = await sheet();
  await page.focus('Token');
  await page.key('ArrowDown');
  await page.key('ArrowDown');
  await page.key(key);
  expect(open(page)).toBe(false);
  expect(page.holds('Token')).toBe('USDC');
  expect(chose).not.toHaveBeenCalled();
});

it('takes the first Escape for itself, and leaves the second to the sheet', async () => {
  const page = await sheet();
  await page.focus('Token');
  await page.key('Enter');
  await page.key('Escape');
  expect(escaped).not.toHaveBeenCalled();
  await page.key('Escape');
  expect(escaped).toHaveBeenCalledTimes(1);
});

it('closes on a tap outside it, and when the page scrolls or turns', async () => {
  const page = await sheet();
  await page.focus('Token');
  await page.key('Enter');
  await page.press('Next');
  expect(open(page)).toBe(false);
  for (const moved of ['scroll', 'resize']) {
    await page.focus('Token');
    await page.key('Enter');
    expect(open(page)).toBe(true);
    await page.act(() => window.dispatchEvent(new Event(moved)));
    expect(open(page)).toBe(false);
  }
  expect(chose).not.toHaveBeenCalled();
});
