import type { Address } from '@solana/kit';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openChain, type Chain } from '../src/chain/client';

const NODE = 'https://node.example';
const ACCOUNT = '11111111111111111111111111111111' as Address;

let asked: string[];

/** A node that takes every question and answers none, until the page gives up. */
beforeEach(() => {
  asked = [];
  vi.stubGlobal('fetch', (_url: string, { body, signal }: RequestInit) => {
    asked.push((JSON.parse(body as string) as { method: string }).method);
    return new Promise((_answer, reject) => {
      signal?.addEventListener('abort', () => {
        reject(signal.reason as Error);
      });
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const QUESTIONS: readonly (readonly [method: string, ask: (chain: Chain) => Promise<unknown>])[] = [
  ['getGenesisHash', (chain) => chain.genesis()],
  ['getLatestBlockhash', (chain) => chain.latestBlockhash()],
  ['getMinimumBalanceForRentExemption', (chain) => chain.rent(165)],
  ['getMultipleAccounts', (chain) => chain.accounts([ACCOUNT])],
  ['sendTransaction', (chain) => chain.send('AQ==')],
  ['getEpochInfo', (chain) => chain.signature('1'.repeat(64))],
  ['getBlockHeight', (chain) => chain.finalizedHeight()],
];

it.each(QUESTIONS)('stops waiting for %s when the node says nothing', async (method, ask) => {
  expect(await ask(openChain(NODE, 20))).toBeNull();
  expect(asked[0]).toBe(method);
});

it('stops waiting for the check too, which then fails instead of hanging', async () => {
  const { observe } = openChain(NODE, 20);
  await expect(observe.getAccounts([ACCOUNT])).rejects.toThrow('unavailable');
  await expect(observe.simulate('AQ==', [ACCOUNT], 1n)).rejects.toThrow();
});
